// MassWar — wall collision test
// Verifies the server's collision primitives: bricks/steel block movement,
// destroyed bricks clear, and (Phase 1) grid-snapped motion respects the
// procedural map. Tests the building blocks directly so it can run without
// a live network.
//
// Pre-fix (v0.2.1): tanks walked straight through the map's brick borders
// because player_motion only consulted game.gridObj (dynamic walls), not
// the static map. Post-fix: collideStaticCircle + isWalkable are used by
// the motion step (pixel circle for bullets, grid cell for tanks).
const { TILE, GRID, TILES_X, TILES_Y, BRICK_HP, STEEL_HP, START_MASS } = require('../src/constants');
const {
  buildInitialMap, collideStaticCircle, isSolid, isWalkable, damageTile,
} = require('../src/world');
const { tryGridMove } = require('../src/systems/player_motion');
const { radiusForMass } = require('../src/player');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }

// Build a minimal 5x5 staticMap: 1 brick at (2, 2), 1 steel at (2, 3), empty
// elsewhere. Borders are empty too so we can probe from outside.
function miniMap() {
  const tiles = new Map();
  const bhp = new Map();
  const tx = 2, ty = 2;
  tiles.set(ty * TILES_X + tx, 1);                 // brick
  bhp.set(ty * TILES_X + tx, BRICK_HP);
  tiles.set(3 * TILES_X + 2, 2);                   // steel just below the brick
  return { tiles, bhp, bases: [] };
}

function main() {
  console.log('[walls] building static map (seed 42)…');
  const map = buildInitialMap(42);

  // 1. The procedural map must contain both brick and steel tiles — the
  //    collision code has nothing to test against otherwise.
  let bricks = 0, steels = 0;
  // v0.3.0-pre33: sparse Map iteration — only non-zero cells.
  for (const [idx, v] of map.tiles) {
    if (v === 1) bricks++;
    else if (v === 2) steels++;
  }
  console.log(`[walls] map tiles: ${bricks} brick, ${steels} steel`);
  if (bricks < 50) fail('map-bricks', `expected ≥50 bricks, got ${bricks}`);
  else pass('map-bricks');
  if (steels < 5) fail('map-steels', `expected ≥5 steel, got ${steels}`);
  else pass('map-steels');

  // 2. collideStaticCircle — circle sitting inside the (isolated) brick must
  //    report a non-zero hit. circle sits at the brick's center.
  const m = miniMap();
  const brickCx = 2 * TILE + TILE / 2;     // (2*32 + 16) = 80
  const brickCy = 2 * TILE + TILE / 2;
  const r = radiusForMass(START_MASS);     // ~17 px (50 mass)
  const inside = collideStaticCircle(m, brickCx, brickCy, r);
  if (!inside) fail('inside-brick', 'no hit reported for circle inside brick');
  else if (!(inside.depth > 0)) fail('inside-brick', `depth=${inside.depth} not > 0`);
  else pass(`inside-brick (depth=${inside.depth.toFixed(2)})`);

  // 3. collideStaticCircle — circle sitting fully outside the brick AND its
  //    steel neighbour must not report a hit. Place the tank 1.5 tiles
  //    diagonally away in clear space.
  const far = collideStaticCircle(
    m,
    brickCx + 2 * TILE,
    brickCy + 2 * TILE,
    r
  );
  if (far) fail('outside-brick', `unexpected hit: depth=${far.depth}`);
  else pass('outside-brick');

  // 4. collideStaticCircle — a brick destroyed by damageTile() must no longer
  //    block. Use a separate map with only the brick — no steel neighbour, so
  //    re-probing the brick's center is unambiguous once it's gone.
  const mBrick = (() => {
    const tiles = new Map();
    const bhp = new Map();
    tiles.set(2 * TILES_X + 2, 1);
    bhp.set(2 * TILES_X + 2, BRICK_HP);
    return { tiles, bhp, bases: [] };
  })();
  for (let i = 0; i < 30; i++) {
    const r2 = damageTile(mBrick, brickCx, brickCy, 100);
    if (r2 && r2.broken) break;
  }
  // Probe the brick's center: should now be empty, circle is fully in clear
  // space (r=17, brick cell was 32×32 → circle stays inside the empty cell).
  const afterDestroy = collideStaticCircle(mBrick, brickCx, brickCy, r);
  if (afterDestroy) fail('destroyed-brick', `hit reported on destroyed brick: depth=${afterDestroy.depth}`);
  else pass('destroyed-brick');

  // 5. collideStaticCircle — steel must remain solid even after heavy damage.
  //    Use an isolated cell (no brick above it this time).
  const mSteel = (() => {
    const tiles = new Map();
    return { tiles, bhp: new Map(), bases: [] };
  })();
  const steelTx = 5, steelTy = 5;
  mSteel.tiles.set(steelTy * TILES_X + steelTx, 2);
  const steelCx = steelTx * TILE + TILE / 2;
  const steelCy = steelTy * TILE + TILE / 2;
  for (let i = 0; i < 30; i++) damageTile(mSteel, steelCx, steelCy, 100);
  const stillSteel = collideStaticCircle(mSteel, steelCx, steelCy, r);
  if (!stillSteel) fail('steel-still-solid', 'steel cleared after damage');
  else pass(`steel-still-solid (depth=${stillSteel.depth.toFixed(2)})`);

  // 6. Phase 1: tryGridMove — driving into the brick from outside must
  //    fail (the tank's 2×2 footprint would overlap the brick). The
  //    miniMap `m` has brick at (2, 2) and steel at (2, 3). Start the
  //    tank at (3, 2) so its 2×2 footprint (3..4, 2..3) is fully clear.
  const fakeGame = { staticMap: m };
  const p = { gridX: 3, gridY: 2, size: 2 };
  // Try to move LEFT to (2, 2) — would overlap brick (2, 2) and steel
  // (2, 3) → blocked.
  const movedIntoBrick = tryGridMove(fakeGame, p, -1, 0, 2);
  if (movedIntoBrick) {
    fail('grid-move-blocked', 'tryGridMove allowed move onto brick cell');
  } else if (p.gridX !== 3 || p.gridY !== 2) {
    fail('grid-move-unchanged', `position changed to (${p.gridX}, ${p.gridY}) on blocked move`);
  } else {
    pass('grid-move-blocked');
  }
  // Slide UP: (3, 1) → footprint (3..4, 1..2) is clear → success.
  const slidUp = tryGridMove(fakeGame, p, 0, -1, 2);
  if (!slidUp) {
    fail('grid-slide', 'tryGridMove did not slide UP into clear space');
  } else if (p.gridX !== 3 || p.gridY !== 1) {
    fail('grid-slide', `unexpected final position (${p.gridX}, ${p.gridY})`);
  } else {
    pass(`grid-slide (slid UP to (${p.gridX}, ${p.gridY}))`);
  }

  // 7. tryGridMove with no static map should be a no-op (cold-start path).
  const empty = { staticMap: null };
  const p2 = { gridX: 100, gridY: 100, size: 2 };
  const movedEmpty = tryGridMove(empty, p2, 1, 0, 2);
  if (movedEmpty) fail('empty-game', 'tryGridMove returned true with no map');
  else if (p2.gridX !== 100 || p2.gridY !== 100) fail('empty-game', 'moved player with no map');
  else pass('empty-game');

  console.log(exitCode === 0 ? 'WALLS OK' : 'WALLS FAIL');
  process.exit(exitCode);
}

main();
