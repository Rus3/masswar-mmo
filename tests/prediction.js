// MassWar MMO — TZ v10 M1: local-tank prediction + reconciliation tests (tests-first).
// Pure-Node: imports public/js/prediction.js as the browser does.
//
// Contract covered:
//   1. predictStep moves by speed * dt along normalized input; diagonals don't speed up.
//   2. Zero input keeps position.
//   3. Reconcile with matching server state → zero error, no snap.
//   4. Small error → no snap, render position continuous and converges to server.
//   5. Large error → immediate snap.
//   6. Packet loss: inputs after ack are replayed exactly once.
//   7. Reconcile is idempotent for the same ack; missing ack is ignored.
//   8. Smoothing has no overshoot and monotonic approach.

const path = require('path');
const { pathToFileURL } = require('url');

let exitCode = 0;
function check(cond, name, why) {
  if (cond) console.log('  PASS  ' + name);
  else { console.error('  FAIL  ' + name + (why ? ': ' + why : '')); exitCode = 1; }
}
function approx(a, b, eps) { return Math.abs(a - b) <= (eps == null ? 1e-6 : eps); }

(async () => {
  const P = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'prediction.js')).href);
  const { predictStep, normalizeDir, LocalPredictor, SNAP_THRESHOLD_PX, ERROR_HALF_LIFE_MS } = P;
  check(typeof SNAP_THRESHOLD_PX === 'number' && SNAP_THRESHOLD_PX > 0, 'exports-threshold');
  check(typeof ERROR_HALF_LIFE_MS === 'number' && ERROR_HALF_LIFE_MS > 0, 'exports-half-life');

  console.log('[prediction] case 1: predictStep');
  const s = predictStep({ x: 100, y: 100 }, { dx: 1, dy: 0 }, 1, 200);
  check(approx(s.x, 300) && approx(s.y, 100), 'straight-right', JSON.stringify(s));
  const d = normalizeDir(1, 1);
  const sd = predictStep({ x: 0, y: 0 }, { dx: 1, dy: 1 }, 1, 100);
  check(approx(Math.hypot(sd.x, sd.y), 100, 1e-6), 'diagonal-normalized', JSON.stringify(sd));
  check(approx(d.x, Math.SQRT1_2, 1e-9), 'normalize-dir');

  console.log('[prediction] case 2: zero input');
  const z = predictStep({ x: 5, y: 6 }, { dx: 0, dy: 0 }, 0.5, 300);
  check(approx(z.x, 5) && approx(z.y, 6), 'idle-stays');

  console.log('[prediction] case 3: predictor matches simulation without correction');
  const p = new LocalPredictor({ speed: 300 });
  p.reset(0, 0);
  let now = 0;
  for (let i = 1; i <= 30; i++) {
    now += 1000 / 30;
    p.onInput(i, { dx: 1, dy: 0 });
    p.step(1000 / 30, { dx: 1, dy: 0 }, now);
  }
  const pr = p.getRenderPos(now);
  check(approx(pr.x, 300, 0.5) && approx(pr.y, 0, 0.5), 'advances-at-speed', JSON.stringify(pr));

  console.log('[prediction] case 4: matching snapshot → no snap, zero error');
  const r0 = p.reconcile({ x: pr.x, y: pr.y, ackSeq: 30 });
  check(r0 && r0.snapped === false, 'no-snap');
  check(approx(r0.error, 0, 0.5), 'zero-error', 'err=' + (r0 && r0.error));
  check(approx(r0.x, pr.x, 0.5) && approx(r0.y, 0, 0.5), 'reconciled-pos');

  console.log('[prediction] case 5: small error → smooth convergence');
  const q = new LocalPredictor({ speed: 300, snapThreshold: 100, errorHalfLifeMs: 100 });
  q.reset(0, 0);
  let t = 0;
  q.onInput(1, { dx: 1, dy: 0 });
  t += 100; q.step(100, { dx: 1, dy: 0 }, t); // pred = 30
  const before = q.getRenderPos(t);
  const rq = q.reconcile({ x: 40, y: 0, ackSeq: 1 }); // server ahead by 10
  check(rq.snapped === false, 'small-no-snap');
  check(approx(rq.error, 10, 1e-3), 'small-error-value', 'err=' + rq.error);
  const justAfter = q.getRenderPos(t);
  check(approx(justAfter.x, before.x, 1e-3), 'render-continuous', 'before=' + before.x + ' after=' + justAfter.x);
  let prev = justAfter.x;
  let monotonic = true;
  for (let i = 0; i < 30; i++) {
    t += 16.6667;
    const cur = q.getRenderPos(t).x;
    if (cur < prev - 1e-6 || cur > 40 + 1e-6) monotonic = false;
    prev = cur;
  }
  check(monotonic, 'monotonic-no-overshoot');
  check(approx(prev, 40, 0.5), 'converges-to-server', 'x=' + prev);

  console.log('[prediction] case 6: large error → snap');
  const big = new LocalPredictor({ speed: 300, snapThreshold: 100 });
  big.reset(0, 0);
  big.onInput(1, { dx: 1, dy: 0 });
  big.step(100, { dx: 1, dy: 0 }, 100);
  const rb = big.reconcile({ x: 500, y: 0, ackSeq: 1 });
  check(rb.snapped === true, 'big-snap');
  const posB = big.getRenderPos(100);
  check(approx(posB.x, 500, 1e-3), 'snap-instant', 'x=' + posB.x);

  console.log('[prediction] case 7: packet loss replays inputs after ack');
  const pl = new LocalPredictor({ speed: 300 });
  pl.reset(0, 0);
  let tt = 0;
  for (let i = 1; i <= 5; i++) {
    pl.onInput(i, { dx: 1, dy: 0 });
    tt += 100 / 3;
    pl.step(100 / 3, { dx: 1, dy: 0 }, tt); // 10 px each, total 50
  }
  const rpl = pl.reconcile({ x: 20, y: 0, ackSeq: 2 }); // server applied seq 1..2 = 20 px, 3..5 lost
  check(rpl.snapped === false, 'loss-no-snap');
  check(approx(rpl.x, 50, 0.01), 'loss-replayed', 'x=' + rpl.x);
  check(approx(rpl.error, 0, 0.01), 'loss-zero-error', 'err=' + rpl.error);

  console.log('[prediction] case 8: idempotent + missing ack ignored');
  const idem = pl.reconcile({ x: 20, y: 0, ackSeq: 2 });
  check(idem && approx(idem.x, 50, 0.01), 'idempotent');
  const none = pl.reconcile({ x: 999, y: 999 });
  check(none === null, 'no-ack-ignored');
  check(approx(pl.getRenderPos(tt).x, 50, 0.5), 'no-ack-state-untouched');

  console.log(exitCode === 0 ? 'PREDICTION OK' : 'PREDICTION FAIL');
  process.exit(exitCode);
})().catch((e) => { console.error('  import/run error:', e && e.message); process.exit(1); });
