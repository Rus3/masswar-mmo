// MassWar — v0.3.0-pre23: client-side buildLocalMap parity test.
//
// Verifies that `public/js/buildLocalMap_cjs.js` (a CommonJS mirror
// of the ES module `public/js/world.js#buildLocalMap` — the mirror
// exists ONLY so this test can require() the generator without
// spinning up an ES-module loader) produces:
//
//   1. A `tiles` Uint8Array of size 125*93 (TILES_X * TILES_Y from
//      src/constants.js, mirrored as constants here).
//   2. After the sand pass + island carving, at least 2 cells with
//      `tile === 0` that are surrounded by `tile === 5` (sand) —
//      this proves the island pass actually placed some islands in
//      the sand.
//   3. The sand fraction is approximately 50% (between 40% and 60%
//      of the in-map cells after the procedural pass).
//   4. The result is deterministic — calling buildLocalMap(42) twice
//      gives byte-identical output. (Catches any accidental
//      Math.random() leak or unseeded RNG.)
//
// We test the mirror, not the original — the mirror is a 1:1
// transcript of the pre23 buildLocalMap body. The risk of a
// drift-induced false positive is mitigated by case 4 (determinism)
// plus the fact that the procedural map passes were already covered
// by tests/grid.js#case8 (procedural map walkable scan) which
// exercises the same `buildInitialMap(42)` from the server side.

const { buildLocalMap, TILES_X, TILES_Y, TILE_SAND } = require('../public/js/buildLocalMap_cjs.js');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// ── Case 1: shape + size ─────────────────────────────────────────────
function case1() {
  console.log('[buildLocalMap] case 1: tiles array size');
  const m = buildLocalMap(42);
  check(m.tiles && m.tiles.length === TILES_X * TILES_Y,
    'tiles-length',
    `expected ${TILES_X * TILES_Y}, got ${m.tiles ? m.tiles.length : 'no tiles'}`);
  check(m.tilesX === 125, 'tilesX', `got ${m.tilesX}`);
  check(m.tilesY === 93, 'tilesY', `got ${m.tilesY}`);
  check(Array.isArray(m.bases) && m.bases.length === 4, 'bases-count',
    `got ${m.bases ? m.bases.length : 'no bases'}`);
}

// ── Case 2: no in-map sand (v0.3.0-pre27) ────────────────────────────
// Replaces the pre27 "hard-ground islands in the sand" test. With
// SAND_FRACTION=0 the visible map carries no sand at all, so the
// concept of an "island surrounded by sand" is vacuous. We assert
// the map is a single solid hard-ground region (modulo the brick
// border + scattered brick/steel/water/tree + 4 base walls).
function case2() {
  console.log('[buildLocalMap] case 2: no in-map sand (v0.3.0-pre27)');
  const m = buildLocalMap(42);
  const tx = m.tilesX, ty = m.tilesY;
  // Count cells by tile type outside the brick border so we can
  // verify "no sand anywhere" + "there IS hard ground (tile=0)
  // outside the bases" (the desert floor the player drives on).
  const counts = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (let y = 1; y < ty - 1; y++) {
    for (let x = 1; x < tx - 1; x++) {
      counts[m.tiles[y * tx + x]] = (counts[m.tiles[y * tx + x]] || 0) + 1;
    }
  }
  check(counts[5] === 0, 'no-in-map-sand',
    `expected 0 in-map sand cells, got ${counts[5]}`);
  check(counts[0] > 0, 'has-hard-ground',
    `expected hard-ground (tile=0) cells outside the bases, got 0`);
}

// ── Case 3: sand fraction ────────────────────────────────────────────
function case3() {
  console.log('[buildLocalMap] case 3: sand fraction = 0 (v0.3.0-pre27)');
  const m = buildLocalMap(42);
  let sandCount = 0;
  for (let i = 0; i < m.tiles.length; i++) {
    if (m.tiles[i] === TILE_SAND) sandCount++;
  }
  // v0.3.0-pre27: SAND_FRACTION=0 → no in-map sand pass. The user
  // request «стартовая локация — от 0 0 до 10000 10000 там должна
  // быть твердая земля на уровне 0, а не песок» means the visible
  // map carries no sand. Worms still spawn in the OOB desert
  // (infinite-sand model: isSandCell OOB = true, pickRandomSandCell
  // uses the angle/distance fallback). The pre27 40-60% band is
  // replaced with a strict "no in-map sand" assertion.
  const total = m.tiles.length;
  const frac = sandCount / total;
  check(sandCount === 0,
    'sand-fraction-zero',
    `expected 0 in-map sand cells, got ${sandCount} (${(frac * 100).toFixed(1)}% of ${total})`);
}

// ── Case 4: determinism ──────────────────────────────────────────────
function case4() {
  console.log('[buildLocalMap] case 4: deterministic output');
  const a = buildLocalMap(42);
  const b = buildLocalMap(42);
  // Compare every byte of the tiles array. Uint8Array comparison via
  // length + element-wise loop (Buffer.compare would also work but
  // this is clearer).
  check(a.tiles.length === b.tiles.length, 'length-eq',
    `${a.tiles.length} vs ${b.tiles.length}`);
  let diffs = 0;
  for (let i = 0; i < a.tiles.length; i++) {
    if (a.tiles[i] !== b.tiles[i]) diffs++;
  }
  check(diffs === 0, 'tiles-byte-identical', `${diffs} cells differ`);
  // Also assert same seed gives same islands, by sampling a few
  // pre-island-pass cells. (Indirect — if the underlying RNG
  // streams differ, the islands land in different cells, which
  // would have shown up in the byte-identical check above.)
}

function main() {
  case1();
  case2();
  case3();
  case4();
  console.log(exitCode === 0 ? 'BUILDLOCALMAP OK' : 'BUILDLOCALMAP FAIL');
  process.exit(exitCode);
}

main();
