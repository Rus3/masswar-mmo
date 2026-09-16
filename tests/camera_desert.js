// MassWar — camera follow: desert (OOB) edge case.
//
// Bug: when the player drives into the OOB desert (outside the
// hard-ground world bounds), the camera used to clamp to the world
// edge and the tank walked off-screen. The server allows the
// player to enter the OOB (isWalkable returns true for fully-OOB
// footprints, infinite-sand model), so the camera must follow.
//
// What this test exercises:
//   1. Player inside the world (center, near edges) — camera
//      clamped to world bounds as before (regression).
//   2. Player outside the world (positive and negative OOB) —
//      camera follows freely, no clamp.
//   3. Symmetric behaviour on the Y axis.
//
// We import the camera module directly (it has no DOM deps).
// public/js/camera.js uses ES-module syntax; we re-load it through
// a tiny `.mjs` wrapper that re-exports the Camera class. This
// keeps the test in CommonJS while pulling the same source the
// browser uses.

const path = require('path');
const { pathToFileURL } = require('url');

(async () => {
  // Load the ES-module Camera class via a dynamic import.
  const camUrl = pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'camera.js')).href;
  const { Camera } = await import(camUrl);

  const WORLD_W = 4000;
  const WORLD_H = 3000;
  const VW = 1600;   // arbitrary viewport, e.g. 800px / 0.5 scale
  const VH = 1200;

  let failed = 0;
  function check(cond, name, detail) {
    if (cond) {
      console.log('  PASS  ' + name);
    } else {
      console.log('  FAIL  ' + name + (detail ? '  ' + detail : ''));
      failed++;
    }
  }

  // ── Case 1: player at world center — clamp is no-op, camera centred
  console.log('[camera-desert] case 1: player at world center');
  {
    const c = new Camera();
    c.setWorldBounds(WORLD_W, WORLD_H);
    c.follow(2000, 1500, VW, VH);
    // target = 2000 - 800 = 1200, 1500 - 600 = 900; clamp is no-op.
    // (Note: c.x/c.y lerp toward targetX/targetY with k=0.15, so we
    // read targetX/targetY to test the clamp logic directly.)
    check(Math.abs(c.targetX - 1200) < 0.5, 'camera X centred on player (2000)',
          `got ${c.targetX}`);
    check(Math.abs(c.targetY - 900) < 0.5, 'camera Y centred on player (1500)',
          `got ${c.targetY}`);
  }

  // ── Case 2: player at world right edge — clamp pins to worldW - vw
  console.log('[camera-desert] case 2: player at world right edge (4000, 1500)');
  {
    const c = new Camera();
    c.setWorldBounds(WORLD_W, WORLD_H);
    c.follow(WORLD_W, 1500, VW, VH);
    // target X = 4000 - 800 = 3200, clamp keeps it at 3200.
    check(Math.abs(c.targetX - (WORLD_W - VW)) < 0.5,
          'camera X pinned to worldW - vw (3200) when player at right edge',
          `got ${c.targetX}`);
  }

  // ── Case 3: player past world right edge (OOB desert, x = 5500) — free follow
  console.log('[camera-desert] case 3: player past right edge (5500, 1500) — OOB desert');
  {
    const c = new Camera();
    c.setWorldBounds(WORLD_W, WORLD_H);
    c.follow(5500, 1500, VW, VH);
    // Target X = 5500 - 800 = 4700. Old code clamped to 3200 and the
    // tank went off-screen. New code lets the camera follow: tank at
    // world 5500, camera at 4700, screen X = 800 (centre).
    check(Math.abs(c.targetX - 4700) < 0.5,
          'camera X follows OOB player (no clamp)',
          `got ${c.targetX}, expected 4700 (was 3200 pre-fix)`);
  }

  // ── Case 4: player past world left edge (x = -500) — free follow
  console.log('[camera-desert] case 4: player past left edge (-500, 1500) — OOB desert');
  {
    const c = new Camera();
    c.setWorldBounds(WORLD_W, WORLD_H);
    c.follow(-500, 1500, VW, VH);
    // Target X = -500 - 800 = -1300. Old code clamped to 0.
    // New code: free follow at -1300.
    check(Math.abs(c.targetX - (-1300)) < 0.5,
          'camera X follows negative-OOB player (no clamp)',
          `got ${c.targetX}, expected -1300 (was 0 pre-fix)`);
  }

  // ── Case 5: Y axis symmetry — player below the world (y = 4000)
  console.log('[camera-desert] case 5: player below world (2000, 4000) — OOB desert (Y)');
  {
    const c = new Camera();
    c.setWorldBounds(WORLD_W, WORLD_H);
    c.follow(2000, 4000, VW, VH);
    // Target Y = 4000 - 600 = 3400. Old code clamped to 1800.
    check(Math.abs(c.targetY - 3400) < 0.5,
          'camera Y follows OOB player (no clamp)',
          `got ${c.targetY}, expected 3400 (was 1800 pre-fix)`);
  }

  // ── Case 6: player crosses back into the world — clamp re-engages
  console.log('[camera-desert] case 6: player re-enters world (3900, 1500) — clamp re-engages');
  {
    const c = new Camera();
    c.setWorldBounds(WORLD_W, WORLD_H);
    // First park the camera out in the OOB desert.
    c.follow(5500, 1500, VW, VH);
    check(Math.abs(c.targetX - 4700) < 0.5, 'parked at 4700 in OOB', `got ${c.targetX}`);
    // Then move the player back inside the world near the right edge.
    c.follow(3900, 1500, VW, VH);
    // Target X = 3900 - 800 = 3100. Clamp [0, 2400] gives 2400.
    check(Math.abs(c.targetX - (WORLD_W - VW)) < 0.5,
          'clamp re-engages when player is back inside world',
          `got ${c.targetX}, expected ${WORLD_W - VW}`);
  }

  if (failed) {
    console.log(`\nResults: ${failed} FAILED`);
    process.exit(1);
  } else {
    console.log('\nResults: all pass');
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
