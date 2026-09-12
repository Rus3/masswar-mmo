// MassWar — v0.3.0-pre14: infinite-sand world bounds tests.
// Pure-CommonJS, no network. Mirrors the style of tests/grid.js
// (8+ assertions, exit 0 on PASS, plain Node, no test framework).
//
// Covers the 5 hot-path functions that changed in pre14:
//   1. isWalkable — OOB footprints are walkable (pure sand)
//   2. isWalkable — straddling footprints check only the in-map portion
//   3. isSandCell — OOB is sand
//   4. tileAt — OOB is TILE_SAND
//   5. canBuildOnCell — OOB is rejected (not buildable)
//   6. pickRandomSandCell — returns a valid sand cell (in-map or far)
//   7. stepBullets — bullet beyond map bounds is NOT culled by OOB
const {
  TILE, TILES_X, TILES_Y, WORLD_W, WORLD_H, TILE_SAND,
} = require('../src/constants');
const {
  isWalkable, isSandCell, tileAt, canBuildOnCell,
  pickRandomSandCell, buildInitialMap,
} = require('../src/world');
const { Game } = require('../src/game');
const { stepBullets } = require('../src/systems/combat');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// 32×32 miniMap (all empty). For OOB cells we use values that are
// clearly outside [0, TILES_X) × [0, TILES_Y).
function makeEmptyMap() {
  const tiles = new Map();
  const bhp = new Map();
  return { tiles, bhp, bases: [] };
}

// ── Case 1: isWalkable — OOB footprints are walkable (pure sand) ────
function case1() {
  console.log('[world_bounds] case 1: isWalkable pure-sand OOB');
  const m = makeEmptyMap();
  // 2×2 fully off the right edge
  check(isWalkable(m, TILES_X, 10, 2) === true, 'right-edge-pure-sand',
    'expected walkable (pure sand OOB)');
  // 2×2 fully off the bottom edge
  check(isWalkable(m, 10, TILES_Y, 2) === true, 'bottom-edge-pure-sand',
    'expected walkable (pure sand OOB)');
  // 2×2 fully off the left edge (negative gridX)
  check(isWalkable(m, -1, 10, 2) === true, 'left-edge-pure-sand',
    'expected walkable (pure sand OOB)');
  // 2×2 fully off the top edge
  check(isWalkable(m, 10, -1, 2) === true, 'top-edge-pure-sand',
    'expected walkable (pure sand OOB)');
  // 5×5 fully off the map
  check(isWalkable(m, TILES_X, TILES_Y, 5) === true, '5x5-far-OOB',
    'expected walkable (pure sand)');
  check(isWalkable(m, -100, -100, 5) === true, '5x5-far-negative',
    'expected walkable (pure sand)');
}

// ── Case 2: isWalkable — straddling footprint checks in-map portion ─
function case2() {
  console.log('[world_bounds] case 2: isWalkable straddling boundary');
  const m = makeEmptyMap();
  // v0.3.0-pre31: 10x world. The right-edge straddling footprint is
  // at (TILES_X - 2, TILES_Y - 2) and overlaps only the last 2 cols
  // / rows of the in-map region. The brick must be placed inside
  // that overlap (not at the absolute corner 124/92 from the
  // pre31 small map).
  check(isWalkable(m, TILES_X - 2, TILES_Y - 2, 5) === true,
    '5x5-corner-straddling-clear', 'expected walkable (in-map portion clear)');
  // Place a brick at the right-bottom in-map corner of the overlap.
  // Overlap = (TILES_X-2 .. TILES_X-1) x (TILES_Y-2 .. TILES_Y-1),
  // so the brick at (TILES_X-1, TILES_Y-1) is in-map and inside the
  // overlap → blocked.
  m.tiles.set((TILES_Y - 1) * TILES_X + (TILES_X - 1), 1);
  check(isWalkable(m, TILES_X - 2, TILES_Y - 2, 5) === false,
    '5x5-corner-straddling-brick', 'expected blocked (brick in in-map portion)');
  // Heavy at far-negative: footprint (-100, -100, 5) → in-map portion empty.
  const m2 = makeEmptyMap();
  check(isWalkable(m2, -100, -100, 5) === true, '5x5-far-negative-clear',
    'expected walkable (no in-map portion)');
}

// ── Case 3: isSandCell — OOB is sand ────────────────────────────────
function case3() {
  console.log('[world_bounds] case 3: isSandCell OOB');
  const m = makeEmptyMap();
  check(isSandCell(m, -1, -1) === true, 'isSandCell-negative-corner',
    'OOB corner must be sand (infinite-sand)');
  check(isSandCell(m, TILES_X, TILES_Y) === true, 'isSandCell-beyond-corner',
    'OOB corner must be sand (infinite-sand)');
  check(isSandCell(m, -1, 10) === true, 'isSandCell-left-edge',
    'OOB left must be sand');
  check(isSandCell(m, 1e6, 1e6) === true, 'isSandCell-far-far',
    'Far OOB must be sand');
  // In-map sand cell (we patch one cell with TILE_SAND)
  m.tiles.set(5 * TILES_X + 5, TILE_SAND);
  check(isSandCell(m, 5, 5) === true, 'isSandCell-in-map-sand',
    'expected true for in-map sand cell');
  // In-map ground (not sand)
  check(isSandCell(m, 6, 6) === false, 'isSandCell-in-map-ground',
    'expected false for in-map ground cell');
}

// ── Case 4: tileAt — OOB is TILE_SAND ───────────────────────────────
function case4() {
  console.log('[world_bounds] case 4: tileAt OOB');
  const m = makeEmptyMap();
  check(tileAt(m, -1, -1) === TILE_SAND, 'tileAt-negative-corner',
    `OOB must be TILE_SAND (${TILE_SAND}), got ${tileAt(m, -1, -1)}`);
  check(tileAt(m, TILES_X * TILE, TILES_Y * TILE) === TILE_SAND,
    'tileAt-just-beyond', 'OOB must be TILE_SAND');
  check(tileAt(m, 1e7, 1e7) === TILE_SAND, 'tileAt-far-far',
    'Far OOB must be TILE_SAND');
  // In-map empty cell returns 0 (ground)
  check(tileAt(m, TILE, TILE) === 0, 'tileAt-in-map-empty',
    'expected 0 for empty in-map cell');
}

// ── Case 5: canBuildOnCell — OOB is rejected ────────────────────────
function case5() {
  console.log('[world_bounds] case 5: canBuildOnCell OOB');
  const m = makeEmptyMap();
  check(canBuildOnCell(m, -1, -1, 1) === false, 'canBuildOnCell-OOB-neg',
    'OOB cell must be rejected (sand, not buildable)');
  check(canBuildOnCell(m, TILES_X, TILES_Y, 1) === false, 'canBuildOnCell-OOB-beyond',
    'OOB cell must be rejected');
  // In-map ground (tile=0) IS buildable
  check(canBuildOnCell(m, 10, 10, 1) === true, 'canBuildOnCell-in-map-ground',
    'expected buildable on in-map ground');
}

// ── Case 6: pickRandomSandCell — returns valid sand cell ────────────
function case6() {
  console.log('[world_bounds] case 6: pickRandomSandCell');
  // With a fresh map, should return sand cells (some in-map, possibly
  // some far if the in-map pool is degenerate).
  const m = buildInitialMap(42);
  // applySandLayer is called by game.init(), not buildInitialMap. Patch
  // some cells with sand manually.
  m.tiles.set(10 * TILES_X + 10, TILE_SAND);
  m.tiles.set(11 * TILES_X + 11, TILE_SAND);
  for (let i = 0; i < 100; i++) {
    const cell = pickRandomSandCell(m, 1);
    check(isSandCell(m, cell.gridX, cell.gridY) === true,
      `pickRandomSandCell-${i}-is-sand`,
      `returned (${cell.gridX}, ${cell.gridY}) which is not sand`);
  }
  // With no map → fallback path. Returned cell is far outside.
  const farCell = pickRandomSandCell(null, 1);
  const dist = Math.hypot(farCell.gridX, farCell.gridY);
  check(dist >= TILES_X, 'pickRandomSandCell-null-fallback',
    `fallback cell should be at distance >= ${TILES_X} from origin, got (${farCell.gridX}, ${farCell.gridY})`);
}

// ── Case 7: stepBullets — bullet beyond map bounds is NOT culled ───
function case7() {
  console.log('[world_bounds] case 7: stepBullets no OOB cull');
  // Minimal Game with a single bullet beyond the map bounds. After
  // stepBullets, the bullet must still be alive (no OOB cull path).
  const game = new Game({});
  game.init();
  game.bullets = [
    { id: 1, x: 5000, y: 5000, vx: 0, vy: 0, dmg: 0, hp: 1, maxHp: 1,
      maxDist: null, dist: 0, bornAt: Date.now(), dead: false }
  ];
  stepBullets(game, 0.001);
  // Bullet should NOT have been culled by the OOB check (which is gone).
  // The bullet is still alive because bornAt - now is 1ms (well under BULLET_LIFE_MS=1400).
  // The OOB cull in pre-pre14 would have spliced this bullet; post-pre14 it stays.
  check(game.bullets.length === 1, 'bullet-not-culled-OOB',
    `expected 1 bullet (no OOB cull), got ${game.bullets.length}`);
}

function main() {
  case1();
  case2();
  case3();
  case4();
  case5();
  case6();
  case7();
  console.log(exitCode === 0 ? 'WORLD_BOUNDS OK' : 'WORLD_BOUNDS FAIL');
  process.exit(exitCode);
}

main();
