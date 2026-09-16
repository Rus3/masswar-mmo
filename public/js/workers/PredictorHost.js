// MassWar v0.6 — main-thread wrapper for the prediction Worker.
// See ./predictor.worker.js for the protocol. This module is the
// "Host" that the main thread talks to: it owns the Worker, the
// request queue, the timeout, and the inline fallback for browsers
// without Worker support (or in the rare case the Worker file
// fails to load).
//
// The host exposes three call shapes:
//
//   1. `predictSync(prevX, prevY, currX, currY, snapshotAt, now)`
//      — runs the pure function on the main thread. Used for the
//      local player: no round-trip lag, no async. The result is
//      available immediately for the same RAF tick that issued it.
//
//   2. `batchPredict(items)` — fires one Worker `predict` message
//      with N items and resolves to an N-length array of {x,y}.
//      Used for the NPC loop. The render frame reads from a cache
//      (state._npcDisplay) that `batchPredict` populates.
//
//   3. `predictAsync(item)` — convenience wrapper for a single
//      item. Same wire cost as `batchPredict([item])`.
//
// Fallback: if the global `Worker` constructor is missing (Node test
// import, very old browser, CSP blocks the file, …) the host stays
// in `fallback = true` mode and every call resolves synchronously
// with the inline pure function. The render code is identical
// either way — it just reads `state._npcDisplay` (or computes
// inline) and never branches on Worker availability.
//
// Stability:
//   - One in-flight batch at a time per host. If a second
//     `batchPredict` lands while the first is still pending, the
//     second SUPERSEDES the first (cancels it) — the host doesn't
//     queue, because at 60 Hz a stale prediction is worse than no
//     prediction (the next frame's result will be ≤1 RAF off).
//   - Pending requests time out at 200 ms (12 frames @ 60 Hz). On
//     timeout the host resolves with the inline result so the
//     render path keeps producing frames even when the Worker
//     hangs.

export const SNAPSHOT_MS_DEFAULT = 1000 / 15;  // mirrors src/constants.js#SNAPSHOT_MS

const DEFAULT_TIMEOUT_MS = 200;
const DEFAULT_WORKER_URL = '/js/workers/predictor.worker.js';

export class PredictorHost {
  /**
   * @param {object} [opts]
   * @param {string} [opts.workerUrl] absolute or root-relative URL to the worker.
   * @param {number} [opts.snapshotMs] SNAPSHOT_MS override (default 1000/15).
   * @param {number} [opts.timeoutMs] in-flight batch timeout (default 200).
   * @param {Worker} [opts.worker] inject a pre-built Worker (testing).
   */
  constructor(opts = {}) {
    this.snapshotMs = (typeof opts.snapshotMs === 'number' && opts.snapshotMs > 0)
      ? opts.snapshotMs
      : SNAPSHOT_MS_DEFAULT;
    this.timeoutMs = (typeof opts.timeoutMs === 'number' && opts.timeoutMs > 0)
      ? opts.timeoutMs
      : DEFAULT_TIMEOUT_MS;
    this.workerUrl = opts.workerUrl || DEFAULT_WORKER_URL;
    this.fallback = true;
    this.worker = null;
    this._reqSeq = 0;
    this._pending = null;       // { reqId, resolve, reject, timer }
    this._inFlight = 0;
    this._completed = 0;
    this._failed = 0;
    this._lastError = null;

    if (opts.worker) {
      // Test injection — use as-is and don't try to construct another.
      this.worker = opts.worker;
      this.fallback = false;
      this._wireWorker();
    } else {
      this._initWorker();
    }
  }

  _initWorker() {
    // `Worker` is a browser global. In Node (or in a Worker
    // context itself, where `Worker` is undefined) we stay in
    // fallback mode.
    if (typeof Worker === 'undefined') {
      this.fallback = true;
      return;
    }
    try {
      const w = new Worker(this.workerUrl);
      this.worker = w;
      this.fallback = false;
      this._wireWorker();
    } catch (e) {
      // CSP, file missing, syntax error in worker, etc.
      this.worker = null;
      this.fallback = true;
      this._lastError = (e && e.message) || String(e);
    }
  }

  _wireWorker() {
    if (!this.worker) return;
    this.worker.onmessage = (e) => {
      const m = e && e.data;
      if (!m || m.type !== 'predicted') return;
      if (!this._pending || m.reqId !== this._pending.reqId) return;
      const { resolve, timer } = this._pending;
      this._pending = null;
      if (timer) clearTimeout(timer);
      this._completed++;
      try {
        resolve(m.results);
      } catch (_) { /* ignore resolver throw */ }
    };
    this.worker.onerror = (e) => {
      // Worker crashed or threw on init. Promote to fallback so the
      // next batchPredict() takes the sync path immediately.
      this._lastError = (e && (e.message || e.toString())) || 'worker error';
      this._failed++;
      try { this.worker.terminate(); } catch {}
      this.worker = null;
      this.fallback = true;
      if (this._pending) {
        const { resolve, reject, timer } = this._pending;
        this._pending = null;
        if (timer) clearTimeout(timer);
        // Demote to inline rather than reject — render path
        // should never see an unhandled rejection from here.
        try { resolve(this._batchSync(this._pendingItems || [])); } catch {}
        try { reject(new Error('worker error: ' + this._lastError)); } catch {}
      }
    };
  }

  /** True iff a real Worker is in use. False in fallback mode. */
  get isWorker() { return !this.fallback && !!this.worker; }

  /** Stats for the v0.6 perf gate. */
  stats() {
    return {
      fallback: this.fallback,
      inFlight: this._inFlight,
      completed: this._completed,
      failed: this._failed,
      lastError: this._lastError,
    };
  }

  // ── Sync (inline) path — local player ─────────────────────────
  // Used by the main render thread for the local player. The
  // function is identical to the worker's; we keep a copy here
  // (mirrored from predictor.worker.js#predictOne) so the main
  // thread never blocks on postMessage for the player you control.
  predictSync(prevX, prevY, currX, currY, snapshotAt, now) {
    return inlinePredict(prevX, prevY, currX, currY, snapshotAt, now, this.snapshotMs);
  }

  // ── Async (Worker) path — NPCs ────────────────────────────────
  // `items` is an array of { prevX, prevY, currX, currY, snapshotAt, now }.
  // Returns Promise<Array<{x, y}>>.
  // Cancels any in-flight batch — the new batch supersedes the old.
  batchPredict(items) {
    if (this.fallback || !this.worker) {
      // Sync path. Wrap in Promise.resolve so callers can stay
      // uniform (`await host.batchPredict(...)`).
      return Promise.resolve(this._batchSync(items));
    }
    // Cancel in-flight by resolving the previous request with the
    // current call's sync result. The new batch is then posted.
    let prevPending = null;
    if (this._pending) {
      prevPending = this._pending;
      this._pending = null;
      if (prevPending.timer) clearTimeout(prevPending.timer);
    }
    const reqId = ++this._reqSeq;
    this._inFlight++;
    const doPost = (resolve, reject) => {
      const timer = setTimeout(() => {
        if (this._pending && this._pending.reqId === reqId) {
          this._pending = null;
          this._failed++;
          // Timeout: resolve with sync fallback so render still has
          // a position to draw. The promise doesn't reject — the
          // main render thread is on the hot path, an unhandled
          // rejection would just spam the console.
          try { resolve(this._batchSync(items)); } catch {}
        }
      }, this.timeoutMs);
      this._pending = { reqId, resolve, reject, timer, items };
      try {
        this.worker.postMessage({
          type: 'predict',
          reqId,
          snapshotMs: this.snapshotMs,
          items: items.map((it) => ({
            prevX: it.prevX, prevY: it.prevY,
            currX: it.currX, currY: it.currY,
            snapshotAt: it.snapshotAt,
            now: it.now,
          })),
        });
      } catch (e) {
        // postMessage can throw if the worker is being torn down.
        // Demote to fallback, resolve with sync results.
        this._pending = null;
        clearTimeout(timer);
        this._failed++;
        try { this.worker.terminate(); } catch {}
        this.worker = null;
        this.fallback = true;
        this._lastError = (e && e.message) || String(e);
        try { resolve(this._batchSync(items)); } catch {}
      }
    };
    const p = new Promise(doPost);
    if (prevPending) {
      // Resolve the previous one with its own sync fallback.
      // We don't have its items here cleanly — re-run the post
      // path so the in-flight gets a definite answer. Simpler:
      // just resolve with the new items' sync result (caller will
      // have moved on; the value is only used to release the
      // promise, not to draw).
      try { prevPending.resolve(this._batchSync(items)); } catch {}
    }
    return p;
  }

  // Single-item wrapper. Convenience for tests / one-off calls.
  predictAsync(item) {
    return this.batchPredict([item]).then((r) => r[0]);
  }

  _batchSync(items) {
    const out = new Array(items.length);
    for (let i = 0; i < items.length; i++) {
      const it = items[i] || {};
      out[i] = inlinePredict(
        it.prevX, it.prevY,
        it.currX, it.currY,
        it.snapshotAt, it.now,
        this.snapshotMs,
      );
    }
    return out;
  }

  /** Cleanly tear down the Worker. Safe to call multiple times. */
  terminate() {
    if (this._pending) {
      const { timer } = this._pending;
      this._pending = null;
      if (timer) clearTimeout(timer);
    }
    if (this.worker) {
      try { this.worker.terminate(); } catch {}
    }
    this.worker = null;
    this.fallback = true;
  }
}

// ── Inline pure function ──────────────────────────────────────
// Mirrors predictor.worker.js#predictOne. Kept here as a literal
// copy (rather than a shared module import) so this file is
// self-contained for the render path — no await on a dynamic
// import, no module-graph dependency for the hot path.
function isFiniteNumber(n) {
  // typeof first to avoid `NaN`/`Infinity` slipping through.
  return typeof n === 'number' && n === n && n !== Infinity && n !== -Infinity;
}

export function inlinePredict(prevX, prevY, currX, currY, snapshotAt, now, ms) {
  if (!isFiniteNumber(currX) || !isFiniteNumber(currY)) {
    return { x: isFiniteNumber(currX) ? currX : 0, y: isFiniteNumber(currY) ? currY : 0 };
  }
  if (!isFiniteNumber(prevX) || !isFiniteNumber(prevY)) {
    return { x: currX, y: currY };
  }
  if (typeof snapshotAt !== 'number' || snapshotAt <= 0) {
    return { x: currX, y: currY };
  }
  const dt = now - snapshotAt;
  let alpha = dt / ms;
  if (!(alpha >= 0)) alpha = 0;
  else if (alpha > 1) alpha = 1;
  return {
    x: prevX + (currX - prevX) * alpha,
    y: prevY + (currY - prevY) * alpha,
  };
}
