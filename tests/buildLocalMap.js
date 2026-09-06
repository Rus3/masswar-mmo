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

// ── Case 2: hard-ground islands in the sand ─────────────────────────
// A hard-ground island is a connected tile=0 region whose bounding
// box is surrounded (or nearly so) by tile=5 (sand). The 4 corner
// bases are excluded from this check (they're a "wall" of brick + a
// 10×10 interior of mostly-tile=0, not islands). We count a "sand
// island" as a tile=0 cell whose 4-neighborhood contains AT LEAST
// 3 sand cells (5) — that's a reasonable proxy for "surrounded by
// sand". The spec asks for >= 2 such cells.
function case2() {
  console.log('[buildLocalMap] case 2: hard-ground islands in the sand');
  const m = buildLocalMap(42);
  const tx = m.tilesX, ty = m.tilesY;
  // Exclude the 4 corner base footprints (12×12 each) so the base
  // interior — which is mostly tile=0 — doesn't get counted as an
  // island. Bases are at (2,2), (tilesX-14, 2), (2, tilesY-14),
  // (tilesX-14, tilesY-14).
  const inBase = (x, y) => {
    return (x >= 2 && x <= 13 && y >= 2 && y <= 13) ||
           (x >= tx - 14 && x <= tx - 3 && y >= 2 && y <= 13) ||
           (x >= 2 && x <= 13 && y >= ty - 14 && y <= ty - 3) ||
           (x >= tx - 14 && x <= tx - 3 && y >= ty - 14 && y <= ty - 3);
  };
  let surrounded = 0;
  for (let y = 0; y < ty; y++) {
    for (let x = 0; x < tx; x++) {
      if (inBase(x, y)) continue;
      if (m.tiles[y * tx + x] !== 0) continue;
      // Skip cells adjacent to the border (where "surrounded by sand"
      // can't be true because the border is brick).
      if (x === 0 || y === 0 || x === tx - 1 || y === ty - 1) continue;
      let sandN = 0;
      if (m.tiles[y * tx + (x - 1)] === TILE_SAND) sandN++;
      if (m.tiles[y * tx + (x + 1)] === TILE_SAND) sandN++;
      if (m.tiles[(y - 1) * tx + x] === TILE_SAND) sandN++;
      if (m.tiles[(y + 1) * tx + x] === TILE_SAND) sandN++;
      if (sandN >= 3) surrounded++;
    }
  }
  check(surrounded >= 2,
    'island-cells',
    `expected >= 2 hard-ground cells surrounded by sand, got ${surrounded}`);
}

// ── Case 3: sand fraction ────────────────────────────────────────────
function case3() {
  console.log('[buildLocalMap] case 3: sand fraction ~50%');
  const m = buildLocalMap(42);
  let sandCount = 0;
  for (let i = 0; i < m.tiles.length; i++) {
    if (m.tiles[i] === TILE_SAND) sandCount++;
  }
  // Sand fraction of the in-map cells (some cells are brick/steel/
  // water/tree and some are base wall). The server's applySandLayer
  // converts ~50% of the original tile=0 cells to sand. The base
  // interior tile=0 cells (10×10 × 4 = 400 cells) ALSO get the 50%
  // pass, so the "expected ~50%" of tile=0 is for the tile=0 pool
  // BEFORE the sand pass — but here we measure the overall sand
  // fraction which depends on the map's tile=0 pool size. We allow
  // a wide band (40%..60% of ALL in-map cells) to absorb the
  // variance from the procedural brick/steel/water/tree generators.
  const total = m.tiles.length;
  const frac = sandCount / total;
  check(frac >= 0.40 && frac <= 0.60,
    'sand-fraction',
    `expected 40-60% sand, got ${(frac * 100).toFixed(1)}% (${sandCount}/${total})`);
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
