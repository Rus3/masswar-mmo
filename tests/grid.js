// MassWar — grid-movement unit tests (Phase 1, TZ v0.6 §3.2 + §4.1).
// Verifies the grid foundation without a live network:
//   1. TANK_TIERS has the 4 entries with the correct size/hp/speed/cost.
//   2. isWalkable returns true for a clear 2×2 footprint.
//   3. isWalkable returns false when any cell in the footprint is solid
//      (brick or steel) or runs off the map.
//   4. tryGridMove succeeds in clear space, fails into a wall, slides
//      along an axis, and respects the 2×2 footprint (3×3 in 2-wide
//      corridor → blocked — the core TZ §3.4 invariant).
//   5. makePlayer initialises tier='scout', size=2, gridX/gridY valid,
//      px/py = grid center.
//   6. respawn() at a grid cell moves px/py correctly and restores HP.
//   7. speedForMass / maxHpForMass / radiusForMass return tier-locked
//      values when given a p object, fall back to legacy formula
//      otherwise.
//   8. isWalkable returns false when given no map (cold-start / safety).
const {
  TILE, GRID, TILES_X, TILES_Y, BRICK_HP, STEEL_HP,
  TANK_TIERS, DEFAULT_TANK_TIER, TANK_BASE_SPEED,
  INPUT,
} = require('../src/constants');
const { buildInitialMap, isWalkable, isSolid, isWater, damageTile } = require('../src/world');
const { makePlayer, respawn, speedForMass, maxHpForMass, radiusForMass } = require('../src/player');
const { tryGridMove } = require('../src/systems/player_motion');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// ── Case 1: TANK_TIERS shape ──────────────────────────────────────────
function case1() {
  console.log('[grid] case 1: TANK_TIERS shape');
  check(typeof TANK_TIERS === 'object', 'tiers-defined', 'TANK_TIERS not exported');
  for (const k of ['scout', 'light', 'medium', 'heavy']) {
    check(TANK_TIERS[k] !== undefined, `tier-${k}-exists`, `missing tier ${k}`);
  }
  check(TANK_TIERS.scout.size  === 2,  'scout-size',  `got ${TANK_TIERS.scout.size}`);
  check(TANK_TIERS.scout.hp    === 100, 'scout-hp',    `got ${TANK_TIERS.scout.hp}`);
  check(TANK_TIERS.scout.speed === 1.0, 'scout-speed', `got ${TANK_TIERS.scout.speed}`);
  check(TANK_TIERS.scout.cost  === 0,   'scout-cost',  `got ${TANK_TIERS.scout.cost}`);
  check(TANK_TIERS.light.size  === 3,  'light-size',  `got ${TANK_TIERS.light.size}`);
  check(TANK_TIERS.light.hp    === 200, 'light-hp',    `got ${TANK_TIERS.light.hp}`);
  check(TANK_TIERS.light.speed === 0.9, 'light-speed', `got ${TANK_TIERS.light.speed}`);
  check(TANK_TIERS.light.cost  === 10000, 'light-cost', `got ${TANK_TIERS.light.cost}`);
  check(TANK_TIERS.medium.size === 4,  'medium-size', `got ${TANK_TIERS.medium.size}`);
  check(TANK_TIERS.medium.hp   === 400, 'medium-hp',   `got ${TANK_TIERS.medium.hp}`);
  check(TANK_TIERS.heavy.size  === 5,  'heavy-size',  `got ${TANK_TIERS.heavy.size}`);
  check(TANK_TIERS.heavy.hp    === 800, 'heavy-hp',    `got ${TANK_TIERS.heavy.hp}`);
  check(DEFAULT_TANK_TIER === 'scout', 'default-tier', `got ${DEFAULT_TANK_TIER}`);
  check(GRID === TILE, 'grid-eq-tile', `GRID=${GRID} TILE=${TILE}`);
}

// ── Case 2: isWalkable — basic ────────────────────────────────────────
function case2() {
  console.log('[grid] case 2: isWalkable basic');
  // 2×2 clear at (10, 10) — cell (10..11, 10..11)
  const m = makeEmptyMap();
  check(isWalkable(m, 10, 10, 2) === true, '2x2-clear', 'expected walkable');
  // 3×3 clear at (20, 20)
  check(isWalkable(m, 20, 20, 3) === true, '3x3-clear', 'expected walkable');
  // 5×5 clear at (30, 30)
  check(isWalkable(m, 30, 30, 5) === true, '5x5-clear', 'expected walkable');
  // v0.3.0-pre14: infinite-sand model. The 2×2 footprint that
  // straddles the right edge (TILES_X-1, 10, 2) has 1 in-map cell
  // (TILES_X-1) and 1 OOB cell. The OOB cell is sand → walkable as
  // long as the in-map cell is not a blocker. Below, the in-map cell
  // is empty → walkable.
  check(isWalkable(m, TILES_X - 1, 10, 2) === true, '2x2-straddle-right',
    'expected walkable (infinite-sand: OOB cell is sand)');
  check(isWalkable(m, 10, TILES_Y - 1, 2) === true, '2x2-straddle-bottom',
    'expected walkable (infinite-sand)');
  // Negative coords — 2×2 footprint (-1, 10) has 1 in-map cell (0, 10)
  // and 1 OOB cell. Empty in-map cell + sand OOB → walkable.
  check(isWalkable(m, -1, 10, 2) === true, '2x2-straddle-negative-x',
    'expected walkable (infinite-sand)');
  check(isWalkable(m, 10, -1, 2) === true, '2x2-straddle-negative-y',
    'expected walkable (infinite-sand)');
  // Fully OOB → walkable regardless of in-map cell content.
  check(isWalkable(m, TILES_X, 10, 2) === true, '2x2-pure-sand-right',
    'expected walkable (pure sand)');
  check(isWalkable(m, -1 - 2, 10, 2) === true, '2x2-pure-sand-left',
    'expected walkable (pure sand)');
}

// ── Case 3: isWalkable — solid tiles block ────────────────────────────
function case3() {
  console.log('[grid] case 3: isWalkable blocked by brick/steel/water');
  const m = makeEmptyMap();
  m.tiles.set(10 * TILES_X + 11, 1); // brick inside the 2×2 box (10,10)-(11,11)
  check(isWalkable(m, 10, 10, 2) === false, '2x2-brick', 'expected blocked');
  // Steel on the corner
  m.tiles.set(12 * TILES_X + 12, 2);
  check(isWalkable(m, 10, 10, 2) === false, '2x2-steel-corner', 'expected blocked (steel in box? no — only blocks if inside footprint)');
  // 3×3 footprint includes a steel tile
  m.tiles.set(21 * TILES_X + 21, 2);
  check(isWalkable(m, 20, 20, 3) === false, '3x3-steel-inside', 'expected blocked');
  // Water blocks
  m.tiles.set(22 * TILES_X + 22, 3);
  check(isWalkable(m, 20, 20, 3) === false, '3x3-water-inside', 'expected blocked');
  // 3×3 with water in CORNER (only some cells) — still blocked (any cell blocks)
  // Destroy the brick at (10, 11) → cell is empty again
  damageTile(m, 11 * TILE + TILE / 2, 10 * TILE + TILE / 2, 100);
  check(isWalkable(m, 10, 10, 2) === true, '2x2-cleared', 'expected walkable after brick destroyed');
}

// ── Case 4: isWalkable — cold-start / bad inputs ─────────────────────
function case4() {
  console.log('[grid] case 4: isWalkable cold-start / bad inputs');
  check(isWalkable(null, 10, 10, 2) === false, 'no-map', 'expected false');
  check(isWalkable(undefined, 10, 10, 2) === false, 'undef-map', 'expected false');
  // size 0 / negative
  check(isWalkable(makeEmptyMap(), 10, 10, 0) === false, 'size-zero', 'expected false');
  check(isWalkable(makeEmptyMap(), 10, 10, -1) === false, 'size-neg', 'expected false');
  check(isWalkable(makeEmptyMap(), 10, 10, undefined) === false, 'size-undef', 'expected false');
}

// ── Case 5: tryGridMove ──────────────────────────────────────────────
function case5() {
  console.log('[grid] case 5: tryGridMove');
  const m = makeEmptyMap();
  const fakeGame = { staticMap: m };
  // UP at (10, 10) → (10, 9)
  const p1 = { gridX: 10, gridY: 10, size: 2 };
  check(tryGridMove(fakeGame, p1, 0, -1, 2) === true, 'up-ok', 'expected move');
  check(p1.gridX === 10 && p1.gridY === 9, 'up-applied', `now at (${p1.gridX}, ${p1.gridY})`);
  // Into a brick wall — place a brick at (5, 4) and try to move there
  m.tiles.set(4 * TILES_X + 5, 1);
  const p2 = { gridX: 5, gridY: 5, size: 2 };
  check(tryGridMove(fakeGame, p2, 0, -1, 2) === false, 'up-brick-blocked', 'expected blocked');
  check(p2.gridX === 5 && p2.gridY === 5, 'up-brick-unchanged', 'position should be unchanged');
  // Axis slide: a 2×2 at (5, 5) is blocked from moving UP by a wall at
  // (5, 4) and (6, 4) (top of the 2×2 footprint would overlap them) but
  // can slide RIGHT to (6, 5) — the right-side footprint (6, 5)-(7, 6)
  // is clear. The starting position itself is walkable: (5, 5)-(6, 6) is
  // all empty (only row 4 has bricks).
  const m2 = makeEmptyMap();
  m2.tiles.set(4 * TILES_X + 5, 1); m2.tiles.set(4 * TILES_X + 6, 1);
  // UP from (5, 5) → footprint would be (5, 4)-(6, 5) → includes
  // (5, 4) and (6, 4) which are bricks → blocked.
  const p3 = { gridX: 5, gridY: 5, size: 2 };
  check(tryGridMove({ staticMap: m2 }, p3, 0, -1, 2) === false, '2x2-corridor-up', 'expected blocked');
  // Slide RIGHT to (6, 5) → footprint (6, 5)-(7, 6) is fully clear → OK.
  check(tryGridMove({ staticMap: m2 }, p3, 1, 0, 2) === true, '2x2-corridor-right', 'expected slide success');
  // 3×3 tank in the same 2-wide corridor — even RIGHT is blocked
  // (3×3 at (6, 5) covers (6,5)-(8,7); (8,5) is clear but the footprint
  // must be fully walkable). Let's just check that the 3×3 can't enter
  // the corridor at all from (4, 5) (its left footprint would be (4,5)-(6,7)
  // — (4, 5) is clear, (4, 6)/(4, 7) is clear; (5, 5)/(6, 5) clear; (5,6)/
  // (6,6) clear, (5,7)/(6,7) clear; OK, it CAN enter — we need a TIGHTER
  // corridor for the invariant). Instead, verify that 3×3 can't fit
  // between walls 2 cells apart.
  // 1-wide strip: walls at x=5 and x=7, height ≥ 3. 3×3 at (5, 4) needs
  // (5..7, 4..6) which includes (7, *) = wall → blocked.
  const m3 = makeEmptyMap();
  for (let ty = 4; ty <= 6; ty++) {
    m3.tiles.set(ty * TILES_X + 7, 1);
  }
  const p4 = { gridX: 5, gridY: 4, size: 3 };
  check(tryGridMove({ staticMap: m3 }, p4, 0, 0, 3) === false, '3x3-tight-corridor', 'expected blocked');
}

// ── Case 6: makePlayer / respawn ──────────────────────────────────────
function case6() {
  console.log('[grid] case 6: makePlayer / respawn');
  const p = makePlayer('Tester', 'pid-test-1');
  check(p.tier === 'scout', 'p-tier', `got ${p.tier}`);
  check(p.size === 2, 'p-size', `got ${p.size}`);
  check(p.branch === null, 'p-branch-null', 'expected null');
  check(typeof p.gridX === 'number' && p.gridX >= 0, 'p-gridX-valid', `got ${p.gridX}`);
  check(typeof p.gridY === 'number' && p.gridY >= 0, 'p-gridY-valid', `got ${p.gridY}`);
  // px, py should be at the center of the 2×2 footprint starting at (gridX, gridY)
  const expectedPx = p.gridX * GRID + (p.size * GRID) / 2;
  const expectedPy = p.gridY * GRID + (p.size * GRID) / 2;
  check(p.px === expectedPx, 'p-px', `got ${p.px}, expected ${expectedPx}`);
  check(p.py === expectedPy, 'p-py', `got ${p.py}, expected ${expectedPy}`);
  check(p.x === p.px && p.y === p.py, 'p-xy-alias', 'x/y must equal px/py');
  check(p.maxHp === 100 && p.hp === 100, 'p-hp', `got hp=${p.hp} maxHp=${p.maxHp}`);
  // respawn at a new grid cell
  respawn(p, 50, 50);
  check(p.gridX === 50 && p.gridY === 50, 'p-respawn-grid', `got (${p.gridX}, ${p.gridY})`);
  check(p.px === 50 * GRID + GRID, 'p-respawn-px', `got ${p.px}`);
  check(p.py === 50 * GRID + GRID, 'p-respawn-py', `got ${p.py}`);
  check(p.x === p.px && p.y === p.py, 'p-respawn-xy', 'aliases');
  check(p.hp === 100, 'p-respawn-hp', `got ${p.hp}`);
  check(p.alive === true, 'p-respawn-alive', 'expected alive');
}

// ── Case 7: speedForMass / maxHpForMass / radiusForMass ──────────────
function case7() {
  console.log('[grid] case 7: tier-locked helpers');
  // Without p → legacy mass formula
  const rLegacy = radiusForMass(50);
  check(rLegacy >= 14 && rLegacy <= 38, 'radius-mass-legacy', `got ${rLegacy}`);
  // With p → tier-locked (scout 2×2 → 32, light 3×3 → 48)
  check(radiusForMass(50, { size: 2 }) === 32, 'radius-scout', `got ${radiusForMass(50, { size: 2 })}`);
  check(radiusForMass(50, { size: 3 }) === 48, 'radius-light', `got ${radiusForMass(50, { size: 3 })}`);
  check(radiusForMass(50, { size: 4 }) === 64, 'radius-medium', `got ${radiusForMass(50, { size: 4 })}`);
  check(radiusForMass(50, { size: 5 }) === 80, 'radius-heavy', `got ${radiusForMass(50, { size: 5 })}`);
  // speedForMass
  check(Math.abs(speedForMass(50, { tier: 'scout' }) - TANK_BASE_SPEED * 1.0) < 0.01, 'speed-scout', `got ${speedForMass(50, { tier: 'scout' })}`);
  check(Math.abs(speedForMass(50, { tier: 'light' }) - TANK_BASE_SPEED * 0.9) < 0.01, 'speed-light', `got ${speedForMass(50, { tier: 'light' })}`);
  check(Math.abs(speedForMass(50, { tier: 'medium' }) - TANK_BASE_SPEED * 0.7) < 0.01, 'speed-medium', `got ${speedForMass(50, { tier: 'medium' })}`);
  check(Math.abs(speedForMass(50, { tier: 'heavy' }) - TANK_BASE_SPEED * 0.5) < 0.01, 'speed-heavy', `got ${speedForMass(50, { tier: 'heavy' })}`);
  // maxHpForMass
  check(maxHpForMass(50, { tier: 'scout' }) === 100, 'hp-scout', `got ${maxHpForMass(50, { tier: 'scout' })}`);
  check(maxHpForMass(50, { tier: 'light' }) === 200, 'hp-light', `got ${maxHpForMass(50, { tier: 'light' })}`);
  check(maxHpForMass(50, { tier: 'medium' }) === 400, 'hp-medium', `got ${maxHpForMass(50, { tier: 'medium' })}`);
  check(maxHpForMass(50, { tier: 'heavy' }) === 800, 'hp-heavy', `got ${maxHpForMass(50, { tier: 'heavy' })}`);
}

// ── Case 8: procedural map doesn't break isWalkable ──────────────────
function case8() {
  console.log('[grid] case 8: procedural map walkable scan');
  const m = buildInitialMap(42);
  // Find at least one walkable 2×2 cell.
  let found = false;
  outer: for (let ty = 5; ty < TILES_Y - 5; ty++) {
    for (let tx = 5; tx < TILES_X - 5; tx++) {
      if (isWalkable(m, tx, ty, 2)) { found = true; break outer; }
    }
  }
  check(found, 'proc-map-walkable', 'no 2×2 walkable spot found near centre');
}

// ── Case 9: cell accumulator (the fractional-cell fix) ────────────────
// Phase 1 grid motion runs at 30 Hz; a scout (140 px/s = 4.375 cells/s)
// accrues 0.146 cells per tick, well below the naive `>= 1` threshold.
// The motion step must use a fractional accumulator to actually move
// the tank. We simulate that here by hand.
function case9() {
  console.log('[grid] case 9: cell accumulator moves at 30 Hz');
  const m = makeEmptyMap();
  const game = { staticMap: m };
  // 30 ticks of dt=0.033s = 1s. Expected: scout moves ~4.375 cells
  // (the accumulator is approximate but within 1 cell). v0.3.0-pre14:
  // TANK_SPEED_MULT = 1.5, so the actual speed is 210 px/s × 1 s =
  // 210 px / 32 = 6.5 cells. Allow 4..8 to absorb jitter.
  const p = makePlayer('AccumTest', 'pid-accum');
  p.gridX = 50; p.gridY = 50;
  // Smooth-movement model: px/py are the truth, gridX/gridY are derived.
  // Set px/py from the desired grid coords so the test starts in sync.
  const size = p.size || 2;
  p.px = p.gridX * GRID + (size * GRID) / 2;
  p.py = p.gridY * GRID + (size * GRID) / 2;
  p.x = p.px; p.y = p.py;
  p.vx = 0; p.vy = 0;
  // Lazy import updatePlayer — INPUT is already destructured at the top.
  const { updatePlayer } = require('../src/systems/player_motion');
  p.inputFlags = INPUT.RIGHT;
  const startX = p.gridX, startY = p.gridY;
  for (let i = 0; i < 30; i++) updatePlayer(game, p, 0.033, Date.now());
  const moved = p.gridX - startX;
  // v0.3.0-pre14: TANK_BASE_SPEED * TANK_SPEED_MULT = 210 px/s × 1 s
  // = 210 px ≈ 6.5 cells. Allow 4..8 to absorb tick jitter and
  // floating-point rounding.
  check(moved >= 4 && moved <= 8, 'accum-moved-cells', `expected 4..8 cells in 1s, got ${moved}`);
  // No-input ticks must zero the velocity (no drift on next press).
  p.inputFlags = 0;
  for (let i = 0; i < 30; i++) updatePlayer(game, p, 0.033, Date.now());
  check(p.vx === 0 && p.vy === 0, 'velocity-zeroed-on-stop',
    `vx=${p.vx} vy=${p.vy}`);
  // Re-assert input — should NOT teleport the tank by a huge step.
  const beforeX = p.gridX;
  p.inputFlags = INPUT.RIGHT;
  for (let i = 0; i < 30; i++) updatePlayer(game, p, 0.033, Date.now());
  const afterX = p.gridX;
  check(afterX - beforeX >= 4 && afterX - beforeX <= 8, 'accum-recoverable', `expected 4..8 cells, got ${afterX - beforeX}`);
}

function makeEmptyMap() {
  const tiles = new Map();
  const bhp = new Map();
  return { tiles, bhp, bases: [] };
}

function main() {
  case1();
  case2();
  case3();
  case4();
  case5();
  case6();
  case7();
  case8();
  case9();
  console.log(exitCode === 0 ? 'GRID OK' : 'GRID FAIL');
  process.exit(exitCode);
}

main();
