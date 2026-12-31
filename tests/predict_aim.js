// MassWar — TZ v11 F5: aim/camera must use the SAME displayed (predicted) position.
// Pure-Node tests on LocalPredictor: a small reconciliation correction must not
// yank the aim direction (camera/muzzle/turret all read getRenderPos).

const path = require('path');
const { pathToFileURL } = require('url');

let exitCode = 0;
function check(cond, name, why) {
  if (cond) console.log('  PASS  ' + name);
  else { console.error('  FAIL  ' + name + (why ? ': ' + why : '')); exitCode = 1; }
}

(async () => {
  const P = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'prediction.js')).href);
  const { LocalPredictor } = P;

  const p = new LocalPredictor({ speed: 210, snapThreshold: 96, errorHalfLifeMs: 80 });
  p.reset(500, 500);
  let t = 0;
  p.onInput(1, { dx: 1, dy: 0 });
  t += 100; p.step(100, { dx: 1, dy: 0 }, t); // pred x = 521

  const cursor = { x: 800, y: 500 };
  const before = p.getRenderPos(t);
  const aimBefore = Math.atan2(cursor.y - before.y, cursor.x - before.x);

  // Server is 8 px ahead — small correction (smoothed, not snapped).
  const r = p.reconcile({ x: 529, y: 500, ackSeq: 1 });
  check(r && r.snapped === false, 'small-correction-smoothed');

  // Immediately after reconcile the rendered position must be continuous:
  // camera, muzzle and aim all read getRenderPos → no jump in aim angle.
  const after = p.getRenderPos(t);
  check(Math.abs(after.x - before.x) < 1e-6 && Math.abs(after.y - before.y) < 1e-6, 'render-continuous');
  const aimAfter = Math.atan2(cursor.y - after.y, cursor.x - after.x);
  check(Math.abs(aimAfter - aimBefore) < 1e-9, 'aim-angle-unchanged-on-reconcile', aimBefore + ' vs ' + aimAfter);

  // After smoothing completes the aim converges to the server-truth direction.
  t += 400;
  const settled = p.getRenderPos(t);
  const aimSettled = Math.atan2(cursor.y - settled.y, cursor.x - settled.x);
  const aimTruth = Math.atan2(cursor.y - 500, cursor.x - 529);
  check(Math.abs(aimSettled - aimTruth) < 0.01, 'aim-converges-to-truth', aimSettled + ' vs ' + aimTruth);
  check(Math.abs(settled.x - 529) < 0.5, 'render-settled');

  // Large desync → snap; aim jumps exactly once to the authoritative line.
  const q = new LocalPredictor({ speed: 210, snapThreshold: 96 });
  q.reset(0, 0);
  q.onInput(1, { dx: 1, dy: 0 });
  q.step(100, { dx: 1, dy: 0 }, 100);
  const rb = q.reconcile({ x: 500, y: 0, ackSeq: 1 });
  check(rb.snapped === true, 'large-desync-snaps');
  check(Math.abs(q.getRenderPos(100).x - 500) < 1e-3, 'snap-pos');

  console.log(exitCode === 0 ? 'PREDICT_AIM OK' : 'PREDICT_AIM FAIL');
  process.exit(exitCode);
})().catch((e) => { console.error('  import/run error:', e && e.message); process.exit(1); });
