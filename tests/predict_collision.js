// MassWar — TZ v11 F5b: collision-aware prediction (no rubber-band into walls).
// canStand callback stops local prediction and replay at blockers.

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

  const wallAt150 = (x) => x <= 150;
  const p = new LocalPredictor({ speed: 300, canStand: wallAt150 });
  p.reset(100, 0);
  p.onInput(1, { dx: 1, dy: 0 });
  let t = 0;
  for (let i = 0; i < 30; i++) { t += 16.67; p.step(16.67, { dx: 1, dy: 0 }, t); }
  const pos = p.getRenderPos(t);
  check(pos.x <= 150 + 0.01 && pos.x > 140, 'stops-at-wall', 'x=' + pos.x);

  // Server agrees the tank is at the wall: reconcile must not push through it.
  const r = p.reconcile({ x: 150, y: 0, ackSeq: 1 });
  check(r && r.snapped === false, 'no-snap-at-wall');
  check(r.x <= 150.01, 'reconcile-respects-wall', 'x=' + r.x);

  // Free axis still works: moving in Y when X is blocked.
  p.onInput(2, { dx: 0, dy: 1 });
  for (let i = 0; i < 6; i++) { t += 16.67; p.step(16.67, { dx: 0, dy: 1 }, t); }
  const pos2 = p.getRenderPos(t);
  check(pos2.y > 20, 'slides-on-free-axis', 'y=' + pos2.y);

  // Without canStand the old behaviour is unchanged (hole through wall).
  const q = new LocalPredictor({ speed: 300 });
  q.reset(100, 0);
  q.onInput(1, { dx: 1, dy: 0 });
  q.step(400, { dx: 1, dy: 0 }, 400);
  check(q.getRenderPos(400).x > 200, 'no-callback-unchanged');

  console.log(exitCode === 0 ? 'PREDICT_COLLISION OK' : 'PREDICT_COLLISION FAIL');
  process.exit(exitCode);
})().catch((e) => { console.error('  import/run error:', e && e.message); process.exit(1); });
