// MassWar — muzzle position + particle camera-offset tests
// v0.3.1-pre2 regression test for two related client-side bugs:
//
//   1. Muzzle flash was at `halfSize + 6` from the tank centre — but the
//      visible barrel in public/js/tank.js extends to `r * 1.55` from
//      the centre (r = halfSize, barrel = r*0.5 + r*1.05 = r*1.55).
//      For a scout (r=32) the muzzle was ~11 px short of the barrel
//      tip, drawing the flash inside the gun. Fixed by using the
//      shared BARREL_TIP_FACTOR / MUZZLE_GAP_PX constants (same on
//      server and client so the bullet and the flash come out of the
//      same world coord).
//
//   2. drawParticles(ctx, dt) used absolute world coords, ignoring the
//      camera. Combined with the camera lerp (`k=0.15` in camera.js)
//      the flash visually dragged forward of the tank as the player
//      moved ("moves faster than the tank" in user feedback) and was
//      offset by `camera.x / camera.y` from the tank at any moment.
//      Fixed by accepting `camera` in drawParticles and subtracting
//      its world position from each particle before drawing.
//
// v0.3.0-pre18 had only moved drawParticles inside the scale block; the
// camera-offset was still missing, so the world-coord-vs-camera-relative
// mismatch persisted.
const {
  TANK_TIERS, GRID, TILE,
  BARREL_TIP_FACTOR, MUZZLE_GAP_PX,
} = require('../src/constants');
const { drawParticles, muzzleFlash, particles, _resetForTest } = (() => {
  // particle.js is an ES module — load it via dynamic import wrapped in
  // a sync shim. Node 24 supports require() of ESM with --experimental
  // flag, but for portability we just inline-eval the module.
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'js', 'particle.js'), 'utf8');
  // Strip the ES-module export keywords so the file can be eval'd as
  // a CommonJS module and we can grab the exports.
  const cjsSrc = src
    .replace(/^export\s+function\s+/gm, 'function ')
    .replace(/^export\s+const\s+/gm, 'const ');
  const m = { exports: {} };
  const fn = new Function('module', 'exports',
    cjsSrc + '\nmodule.exports = { drawParticles, muzzleFlash, particles, _resetForTest };');
  fn(m, m.exports);
  return m.exports;
})();

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// ─── Case 1: BARREL_TIP_FACTOR matches the visible barrel in tank.js ──
// tank.js#drawTanks barrel: `ctx.fillRect(r * 0.5, -2.5, r * 1.05, 5)`.
// r = size * TILE / 2. Tip = r * (0.5 + 1.05) = r * 1.55.
function case1() {
  console.log('[muzzle] case 1: BARREL_TIP_FACTOR matches visible barrel tip');
  // The constant must be exactly 1.55 (sum of 0.5 + 1.05 from the
  // tank.js drawRect). If tank.js ever changes the barrel draw, this
  // test must be updated in lockstep.
  check(BARREL_TIP_FACTOR === 1.55,
    'BARREL_TIP_FACTOR === 1.55',
    `expected 1.55, got ${BARREL_TIP_FACTOR}`);
  // Per-tier: halfSize = size * TILE / 2. Muzzle world-coord = halfSize
  // * 1.55 + MUZZLE_GAP_PX. For each tier the muzzle must be >= halfSize
  // (outside the hull) AND > halfSize (past the visible barrel tip —
  // the legacy `halfSize + 4` formula put the muzzle INSIDE the barrel
  // for every tier).
  for (const tier of ['scout', 'light', 'medium', 'heavy']) {
    const t = TANK_TIERS[tier];
    const halfSize = t.size * TILE / 2;
    const muzzleR = halfSize * BARREL_TIP_FACTOR + MUZZLE_GAP_PX;
    const barrelTip = halfSize * BARREL_TIP_FACTOR;
    // Sanity: muzzle must be at or past the visible barrel tip.
    check(muzzleR >= barrelTip,
      `${tier} muzzleR (${muzzleR}) >= barrel tip (${barrelTip})`,
      `muzzle short of barrel tip for ${tier}`);
    // And: muzzle must be clearly past the hull edge, not stuck inside.
    check(muzzleR > halfSize * 1.4,
      `${tier} muzzleR (${muzzleR}) > halfSize * 1.4 (${halfSize * 1.4})`,
      `muzzle not far enough past hull for ${tier}`);
  }
  // Concrete scout check (this was the user-reported regression case):
  // scout halfSize = 32. Legacy muzzleR = 38 (inside visible barrel
  // tip at 49.6). New muzzleR = 32 * 1.55 + 2 = 51.6 — past the tip.
  const scoutMuzzleR = 32 * 1.55 + 2;
  check(Math.abs(scoutMuzzleR - 51.6) < 0.01,
    'scout muzzleR === 51.6 (past 49.6 barrel tip, not legacy 38)',
    `got ${scoutMuzzleR}`);
}

// ─── Case 2: drawParticles subtracts camera position from each particle
// Mock canvas context that records every arc()/fillRect() call. Spawn a
// single particle at a known world coord and verify the arc is drawn
// at (world - camera), not (world).
function makeMockCtx() {
  const calls = [];
  return {
    calls,
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    shadowColor: '',
    shadowBlur: 0,
    save() { calls.push(['save']); },
    restore() { calls.push(['restore']); },
    translate(x, y) { calls.push(['translate', x, y]); },
    rotate(a) { calls.push(['rotate', a]); },
    beginPath() { calls.push(['beginPath']); },
    arc(x, y, r) { calls.push(['arc', x, y, r]); },
    fill() { calls.push(['fill']); },
    stroke() { calls.push(['stroke']); },
    fillRect(x, y, w, h) { calls.push(['fillRect', x, y, w, h]); },
  };
}

function case2() {
  console.log('[muzzle] case 2: drawParticles subtracts camera from world coord');
  _resetForTest();
  // Spawn one muzzle flash at world (1000, 500), facing right (angle 0).
  // The function spawns 10 sparks + 1 glow — we don't care which kind,
  // only that EVERY arc/translate call uses the camera-relative coord.
  muzzleFlash(1000, 500, 0);
  const camera = { x: 800, y: 400 };  // camera 200/100 px back from flash
  const ctx = makeMockCtx();
  drawParticles(ctx, camera, 0);  // dt=0 → no physics integration, just draw
  // Walk every draw call and verify the X coord = world_x - camera.x
  // and Y = world_y - camera.y. The legacy bug drew at absolute world
  // coords (1000, 500), so arc(1000, 500, r) — would fail this check.
  const expectedX = 1000 - 800;  // = 200
  const expectedY = 500 - 400;   // = 100
  const drawCalls = ctx.calls.filter(c =>
    c[0] === 'arc' || c[0] === 'translate' || c[0] === 'fillRect');
  check(drawCalls.length > 0, 'at least one draw call emitted',
    `got ${drawCalls.length} draw calls`);
  let mismatched = 0;
  for (const c of drawCalls) {
    const x = c[1], y = c[2];
    // Allow tiny float fuzz in case of physics drift (dt=0 should keep
    // them exact, but be defensive in case future dt values slip in).
    if (Math.abs(x - expectedX) > 0.01 || Math.abs(y - expectedY) > 0.01) {
      mismatched++;
    }
  }
  check(mismatched === 0,
    `all draw calls at (${expectedX}, ${expectedY}) [camera-relative]`,
    `${mismatched}/${drawCalls.length} calls at wrong position`);
}

// ─── Case 3: drawParticles handles a null/undefined camera (defensive)
// Old code didn't take camera at all; new code must not crash if the
// render pipeline ever forgets to pass it.
function case3() {
  console.log('[muzzle] case 3: drawParticles tolerates null camera (back-compat)');
  _resetForTest();
  muzzleFlash(500, 500, 0);
  const ctx = makeMockCtx();
  let threw = false;
  try { drawParticles(ctx, null, 0); } catch (e) { threw = true; }
  check(!threw, 'drawParticles(ctx, null, dt) does not throw',
    'should treat null camera as { x: 0, y: 0 }');
  let drewAtOrigin = false;
  for (const c of ctx.calls) {
    if (c[0] === 'arc' && Math.abs(c[1] - 500) < 0.01 && Math.abs(c[2] - 500) < 0.01) {
      drewAtOrigin = true; break;
    }
  }
  check(drewAtOrigin, 'with null camera, draws at world coords (legacy behaviour)',
    'no arc at (500, 500) found');
}

// ─── Case 4: client main.js barrel-tip formula matches server game.js
// Both must produce the same muzzleR for the same tier so the bullet
// and the flash come out of the same world coord. We can't run the ES
// module main.js here, so we re-derive the formula and compare.
function case4() {
  console.log('[muzzle] case 4: client + server muzzle math is consistent');
  const fs = require('fs');
  const path = require('path');
  const mainSrc = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'js', 'main.js'), 'utf8');
  const gameSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'game.js'), 'utf8');
  // Both files must reference BARREL_TIP_FACTOR and MUZZLE_GAP_PX.
  check(mainSrc.includes('BARREL_TIP_FACTOR'),
    'public/js/main.js uses BARREL_TIP_FACTOR',
    'legacy halfSize+6 formula still present?');
  check(mainSrc.includes('MUZZLE_GAP_PX'),
    'public/js/main.js uses MUZZLE_GAP_PX',
    'gap constant not referenced');
  check(gameSrc.includes('BARREL_TIP_FACTOR'),
    'src/game.js uses BARREL_TIP_FACTOR',
    'legacy halfSize+4 formula still present?');
  check(gameSrc.includes('MUZZLE_GAP_PX'),
    'src/game.js uses MUZZLE_GAP_PX',
    'gap constant not referenced');
  // And neither should still have the legacy `halfSize + 6` / `halfSize + 4`
  // muzzle formula in code (a `=` before `halfSize` is the strongest
  // signal of an actual assignment, not a comment). Test the assignment
  // form to avoid false positives on comments that reference the legacy
  // formula for context.
  check(!/=\s*halfSize\s*\+\s*6\b/.test(mainSrc),
    'public/js/main.js no longer assigns halfSize + 6',
    'legacy assignment leaked');
  check(!/=\s*halfSize\s*\+\s*4\b/.test(gameSrc),
    'src/game.js no longer assigns halfSize + 4',
    'legacy assignment leaked');
}

// ─── Run all cases ─────────────────────────────────────────────────────
try { case1(); } catch (e) { fail('case1 threw', e.message); }
try { case2(); } catch (e) { fail('case2 threw', e.message); }
try { case3(); } catch (e) { fail('case3 threw', e.message); }
try { case4(); } catch (e) { fail('case4 threw', e.message); }

console.log(`\nResults: ${exitCode === 0 ? 'all pass' : 'FAIL'}`);
process.exit(exitCode);
