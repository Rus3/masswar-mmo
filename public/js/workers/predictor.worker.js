// MassWar v0.6 — client prediction Web Worker.
// v0.3.0-pre23 already added sub-pixel interpolation on the main thread
// (`state.getDisplayX/Y` in public/js/main.js) — it's a 6-op lerp between
// the previous and current snapshot positions. v0.6 lifts that work
// out of the render thread so the render loop isn't paying the lerp
// cost on every tank, every frame, while a future "client-side
// prediction" of local-player movement (physics extrapolation) can be
// added on top of this scaffold without touching the main thread.
//
// The worker is intentionally **stateless** and **pure**: each
// `predict` message carries the full input, and the response carries
// the full output. There is no shared memory, no DOM, no closures
// over main-thread state. The worker is a function call you route
// through `postMessage`.
//
// Wire format (in):
//   {
//     type: 'predict',
//     reqId: <number>,                  // monotonic id, matches response
//     snapshotMs: <number> | undefined, // interpolation window (default 1000/15)
//     items: [
//       { prevX, prevY, currX, currY, snapshotAt, now } | null,
//       ...
//     ]
//   }
//
// Wire format (out):
//   { type: 'predicted', reqId: <number>, results: [{ x, y }, ...] }
//
// Robustness:
//   - Items that are null/undefined → result { x: 0, y: 0 }.
//   - Items with non-finite prev/curr → result { x: currX||0, y: currY||0 }.
//   - Items with snapshotAt <= 0 (cold start) → result is the current position (no lerp).
//   - Items with now - snapshotAt > snapshotMs → result is the current position (alpha=1).
//   - Items with now - snapshotAt < 0 → result is the previous position (alpha=0).
//
// The function is also exported via CommonJS so node-side tests can
// `require('./predictor.worker.js')` and call `predictOne` directly
// (no Worker needed). The `self.onmessage` handler is only installed
// when `self.postMessage` is a function (i.e. inside a real Worker
// context). In a Node `require` context, `self` exists but
// `self.postMessage` is `undefined`, so the handler is skipped —
// only the pure function is exported.

const SNAPSHOT_MS_DEFAULT = 1000 / 15;  // mirrors src/constants.js#SNAPSHOT_MS

function isFiniteNumber(n) {
  // typeof first to avoid `NaN` and `Infinity` slipping through
  // (they are `typeof 'number'` but not finite). A real number
  // passes both checks.
  return typeof n === 'number' && n === n && n !== Infinity && n !== -Infinity;
}

function predictOne(p) {
  // Defensive: a null/undefined item must not crash the worker.
  if (!p || typeof p !== 'object') return { x: 0, y: 0 };

  const prevX = p.prevX, prevY = p.prevY;
  const currX = p.currX, currY = p.currY;
  const snapshotAt = p.snapshotAt;
  const now = p.now;
  const ms = (typeof p.snapshotMs === 'number' && p.snapshotMs > 0)
    ? p.snapshotMs
    : SNAPSHOT_MS_DEFAULT;

  // Missing/NaN positions → fall back to curr or 0. We can't lerp
  // from a non-number, so we return the current value (or 0 if
  // curr is also bad). The render code's existing fallback chain
  // (`state.getDisplayX ? … : p.x`) would catch the same case; this
  // just makes the worker a faithful mirror.
  if (!isFiniteNumber(currX) || !isFiniteNumber(currY)) {
    return { x: isFiniteNumber(currX) ? currX : 0, y: isFiniteNumber(currY) ? currY : 0 };
  }
  if (!isFiniteNumber(prevX) || !isFiniteNumber(prevY)) {
    return { x: currX, y: currY };
  }

  // Cold start or missing snapshotAt → no interpolation; render at curr.
  if (typeof snapshotAt !== 'number' || snapshotAt <= 0) {
    return { x: currX, y: currY };
  }

  // Clamp alpha to [0, 1]. dt<0 means the snapshot is in the future
  // (e.g. the render loop ran before the snapshot handler's
  // `state.lastSnapshotAt` assignment landed) — show the previous
  // position. dt>ms means we're past the next snapshot — show the
  // current position.
  const dt = now - snapshotAt;
  let alpha = dt / ms;
  if (!(alpha >= 0)) alpha = 0;       // NaN-safe
  else if (alpha > 1) alpha = 1;

  return {
    x: prevX + (currX - prevX) * alpha,
    y: prevY + (currY - prevY) * alpha,
  };
}

// Worker self-registration. `self.postMessage` is only available
// inside a real Worker (or a SharedWorker) — in a plain Node
// `require()` context `self` is the global object, which doesn't
// have `postMessage` as a function. We gate on the function check
// so the file is importable from Node-side tests without errors.
if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof self.onmessage !== 'undefined') {
  self.onmessage = (e) => {
    const msg = e && e.data;
    if (!msg || msg.type !== 'predict') return;  // unknown shape, ignore
    const items = Array.isArray(msg.items) ? msg.items : [];
    const results = new Array(items.length);
    for (let i = 0; i < items.length; i++) {
      // Stamp the per-message snapshotMs onto each item before computing
      // — workers that process many items per message get a single
      // SNAPSHOT_MS_DEFAULT override rather than per-item mutation.
      const it = items[i];
      const merged = (it && typeof it === 'object' && typeof msg.snapshotMs === 'number')
        ? Object.assign({}, it, { snapshotMs: msg.snapshotMs })
        : it;
      results[i] = predictOne(merged);
    }
    try {
      self.postMessage({ type: 'predicted', reqId: msg.reqId, results });
    } catch (err) {
      // postMessage can throw if the worker is being torn down.
      // Swallow: the main thread will time out the request and
      // fall back to its own result.
      // eslint-disable-next-line no-console
      try { console.error('[predictor.worker] postMessage failed:', err && err.message); } catch {}
    }
  };
}

// CommonJS export for Node-side tests. The Worker entry point in a
// browser doesn't execute this branch (it has no `module`), so the
// runtime cost is one typeof check.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { predictOne, SNAPSHOT_MS_DEFAULT };
}
