// MassWar MMO — TZ v10 M1: local-tank prediction + reconciliation.
// Pure logic (no DOM): the local tank moves immediately from input;
// every server snapshot carries ack = last processed input seq, the
// client replays unacked inputs from the authoritative position and
// smooths small corrections instead of teleporting.

export const SNAP_THRESHOLD_PX = 96;
export const ERROR_HALF_LIFE_MS = 80;

export function normalizeDir(dx, dy) {
  const x = Number(dx) || 0;
  const y = Number(dy) || 0;
  const len = Math.hypot(x, y);
  if (!(len > 1e-9)) return { x: 0, y: 0, len: 0 };
  if (len > 1) return { x: x / len, y: y / len, len };
  return { x, y, len };
}

export function predictStep(pos, input, dtSec, speed) {
  const d = normalizeDir(input && input.dx, input && input.dy);
  const dt = Number(dtSec) || 0;
  const v = Number(speed) || 0;
  return { x: pos.x + d.x * v * dt, y: pos.y + d.y * v * dt };
}

export class LocalPredictor {
  constructor(opts = {}) {
    this.speed = opts.speed != null ? opts.speed : 210;
    this.snapThreshold = opts.snapThreshold != null ? opts.snapThreshold : SNAP_THRESHOLD_PX;
    this.errorHalfLifeMs = opts.errorHalfLifeMs != null ? opts.errorHalfLifeMs : ERROR_HALF_LIFE_MS;
    // TZ v11 F5b: optional collision callback (x,y)->bool. Prediction and
    // replay respect walls so the tank never runs into a wall and snaps back.
    this.canStand = typeof opts.canStand === 'function' ? opts.canStand : null;
    this.pred = { x: 0, y: 0 };
    this.offset = { x: 0, y: 0 };
    this.offsetAt = 0;
    this.pending = [];
    this._now = 0;
    this._lastInput = { dx: 0, dy: 0 };
  }

  reset(x, y) {
    this.pred = { x: x || 0, y: y || 0 };
    this.offset = { x: 0, y: 0 };
    this.pending = [];
    this._lastInput = { dx: 0, dy: 0 };
    this.offsetAt = this._now;
  }

  onInput(seq, input) {
    const dx = (input && input.dx) || 0;
    const dy = (input && input.dy) || 0;
    this._lastInput = { dx, dy };
    this.pending.push({ seq, input: { dx, dy }, dtMs: 0 });
  }

  step(dtMs, input, nowMs) {
    const dt = Math.max(0, Number(dtMs) || 0);
    const inp = input || this._lastInput;
    const next = predictStep(this.pred, inp, dt / 1000, this.speed);
    if (!this.canStand || this.canStand(next.x, next.y)) {
      this.pred.x = next.x;
      this.pred.y = next.y;
    }
    if (this.pending.length > 0) {
      this.pending[this.pending.length - 1].dtMs += dt;
    }
    if (typeof nowMs === 'number') this._now = nowMs;
    return { x: this.pred.x, y: this.pred.y };
  }

  reconcile(snap) {
    if (!snap || typeof snap.ackSeq !== 'number') return null;
    const ack = snap.ackSeq;
    // Drop acked inputs; keep in-flight ones for replay.
    this.pending = this.pending.filter((p) => p.seq > ack);
    let rx = Number(snap.x) || 0;
    let ry = Number(snap.y) || 0;
    for (const p of this.pending) {
      const n = predictStep({ x: rx, y: ry }, p.input, p.dtMs / 1000, this.speed);
      if (!this.canStand || this.canStand(n.x, n.y)) { rx = n.x; ry = n.y; }
    }
    const oldPred = { x: this.pred.x, y: this.pred.y };
    const errX = oldPred.x - rx;
    const errY = oldPred.y - ry;
    const error = Math.hypot(errX, errY);
    this.pred = { x: rx, y: ry };
    const snapped = error > this.snapThreshold;
    if (snapped) {
      this.offset = { x: 0, y: 0 };
    } else {
      this.offset = { x: errX, y: errY };
    }
    this.offsetAt = this._now;
    return { x: rx, y: ry, error, snapped, ackSeq: ack };
  }

  getRenderPos(nowMs) {
    const now = typeof nowMs === 'number' ? nowMs : this._now;
    const dt = Math.max(0, now - this.offsetAt);
    if (dt > 0) {
      const k = Math.exp(-Math.LN2 * dt / this.errorHalfLifeMs);
      this.offset.x *= k;
      this.offset.y *= k;
      this.offsetAt = now;
    }
    if (typeof nowMs === 'number') this._now = now;
    return { x: this.pred.x + this.offset.x, y: this.pred.y + this.offset.y };
  }
}
