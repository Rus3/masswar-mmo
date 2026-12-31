// MassWar — TZ v11 F5b: end-to-end smoothness of local prediction vs real server sim.
// Simulates 60 Hz client + 30 Hz server tick + 15 Hz snapshots with ack;
// checks there is no rubber-band (snaps) and frame motion is smooth.

const path = require('path');
const { pathToFileURL } = require('url');
const { Game } = require('../src/game');
const { makePlayer } = require('../src/player');
const { INPUT } = require('../src/constants');

let exitCode = 0;
function check(cond, name, why) {
  if (cond) console.log('  PASS  ' + name);
  else { console.error('  FAIL  ' + name + (why ? ': ' + why : '')); exitCode = 1; }
}

(async () => {
  const P = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'prediction.js')).href);
  const { LocalPredictor } = P;

  const g = new Game({});
  g.init();
  // Open field: empty map at (50000, 50000) — no walls in the way.
  const tilesX = 12500, tilesY = 9375;
  g.staticMap = { tiles: new Map(), bhp: new Map(), tilesX, tilesY };
  const p = makePlayer('Tester', null);
  p.alive = true; p.px = 50000; p.py = 50000; p.x = p.px; p.y = p.py;
  p.gridX = Math.floor(p.px / 32); p.gridY = Math.floor(p.py / 32);
  g.players.set(p.id, p);

  const canStand = (x, y) => true;
  const pred = new LocalPredictor({ speed: 210, canStand });
  pred.reset(p.px, p.py);

  let now = Date.now();
  g.lastTickAt = now;
  let seq = 0, lastAckSnap = 0;
  let snaps = 0, maxErr = 0, frames = 0;
  const deltas = [];
  let prevX = p.px;

  for (let f = 0; f < 120; f++) { // 2 s @ 60 Hz
    now += 1000 / 60;
    // client: input changes at f=0, send INPUT with seq
    if (f === 0) {
      seq++;
      pred.onInput(seq, { dx: 1, dy: 0 });
      g.applyInput(p, { flags: INPUT.RIGHT, mx: p.px + 100, my: p.py, buildMode: 0, seq });
    }
    pred.step(1000 / 60, { dx: 1, dy: 0 }, now);
    const rp = pred.getRenderPos(now);
    deltas.push(rp.x - prevX);
    prevX = rp.x;

    // server tick 30 Hz
    if (f % 2 === 0) g.tick(now);
    // snapshot 15 Hz
    if (f % 4 === 0) {
      const r = pred.reconcile({ x: p.px, y: p.py, ackSeq: p.inputSeq || 0 });
      if (r) {
        if (r.snapped) snaps++;
        if (r.error > maxErr) maxErr = r.error;
      }
    }
    frames++;
  }

  const total = prevX - 50000;
  const avgDx = deltas.reduce((a, b) => a + b, 0) / deltas.length;
  const maxDx = Math.max(...deltas), minDx = Math.min(...deltas);
  console.log(`[predict_smooth] snapshots=${frames / 4} snaps=${snaps} maxErr=${maxErr.toFixed(2)} total=${total.toFixed(1)} avgDx=${avgDx.toFixed(2)} minDx=${minDx.toFixed(2)} maxDx=${maxDx.toFixed(2)}`);
  check(snaps === 0, 'no-snaps-rubberband', 'snaps=' + snaps);
  check(maxErr < 40, 'error-small', 'maxErr=' + maxErr.toFixed(1));
  check(total > 400, 'tank-moved', 'total=' + total.toFixed(1));
  check(maxDx / Math.max(0.001, avgDx) < 1.6, 'frame-deltas-smooth', `min=${minDx.toFixed(2)} max=${maxDx.toFixed(2)} avg=${avgDx.toFixed(2)}`);

  console.log(exitCode === 0 ? 'PREDICT_SMOOTH OK' : 'PREDICT_SMOOTH FAIL');
  process.exit(exitCode);
})().catch((e) => { console.error('  import/run error:', e && e.message); process.exit(1); });
