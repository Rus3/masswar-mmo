// MassWar — wall collision test
// Verifies the server's circle-vs-terrain collision: a tank (circle of radius
// `radiusForMass`) must not pass through a brick or steel tile on the
// procedural map. Tests the building blocks directly so it can run without a
// live network.
//
// Pre-fix: tanks walked straight through the map's brick borders because
// player_motion only consulted game.gridObj (dynamic walls), not the static
// map. Post-fix: collideAndSlide also tests the static terrain.
const { TILE, TILES_X, TILES_Y, BRICK_HP, STEEL_HP, START_MASS } = require('../src/constants');
const {
  buildInitialMap, collideStaticCircle, isSolid, damageTile,
} = require('../src/world');
const { collideAndSlide } = require('../src/systems/player_motion');
const { radiusForMass } = require('../src/player');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }

// Build a minimal 5x5 staticMap: 1 brick at (2, 2), 1 steel at (2, 3), empty
// elsewhere. Borders are empty too so we can probe from outside.
function miniMap() {
  const tiles = new Array(TILES_X * TILES_Y).fill(0);
  const bhp = new Array(TILES_X * TILES_Y).fill(0);
  const tx = 2, ty = 2;
  tiles[ty * TILES_X + tx] = 1;                 // brick
  bhp[ty * TILES_X + tx] = BRICK_HP;
  tiles[3 * TILES_X + 2] = 2;                   // steel just below the brick
  return { tiles, bhp, bases: [] };
}

function main() {
  console.log('[walls] building static map (seed 42)…');
  const map = buildInitialMap(42);

  // 1. The procedural map must contain both brick and steel tiles — the
  //    collision code has nothing to test against otherwise.
  let bricks = 0, steels = 0;
  for (let i = 0; i < map.tiles.length; i++) {
    if (map.tiles[i] === 1) bricks++;
    else if (map.tiles[i] === 2) steels++;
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
    const tiles = new Array(TILES_X * TILES_Y).fill(0);
    const bhp = new Array(TILES_X * TILES_Y).fill(0);
    tiles[2 * TILES_X + 2] = 1;
    bhp[2 * TILES_X + 2] = BRICK_HP;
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
    const tiles = new Array(TILES_X * TILES_Y).fill(0);
    return { tiles, bhp: new Array(TILES_X * TILES_Y).fill(0), bases: [] };
  })();
  const steelTx = 5, steelTy = 5;
  mSteel.tiles[steelTy * TILES_X + steelTx] = 2;
  const steelCx = steelTx * TILE + TILE / 2;
  const steelCy = steelTy * TILE + TILE / 2;
  for (let i = 0; i < 30; i++) damageTile(mSteel, steelCx, steelCy, 100);
  const stillSteel = collideStaticCircle(mSteel, steelCx, steelCy, r);
  if (!stillSteel) fail('steel-still-solid', 'steel cleared after damage');
  else pass(`steel-still-solid (depth=${stillSteel.depth.toFixed(2)})`);

  // 6. collideAndSlide (player_motion) — driving into the brick from outside
  //    must slide the tank back, leaving it on a non-solid tile. The
  //    miniMap `m` has brick at (2,2) and steel at (2,3); we approach from
  //    the left (clear space at (1,2)).
  const fakeGame = { staticMap: m, gridObj: null };
  const p = { mass: START_MASS, x: 0, y: 0 };
  // Aim for a point just inside the brick's left edge. With r=17, a circle
  // centred at (60, 80) overlaps the brick (64..96) by 13 px on the X axis.
  // The slide should push it back to ~46.5 px.
  const targetX = 60, targetY = brickCy;
  const didCollide = collideAndSlide(fakeGame, p, targetX, targetY);
  if (!didCollide) fail('slide-block', 'collideAndSlide did not block movement into brick');
  else if (isSolid(m, p.x, p.y)) {
    fail('slide-no-penetrate', `tank snapped to (${p.x.toFixed(1)}, ${p.y.toFixed(1)}) still on solid tile`);
  } else {
    pass(`slide-block (snapped to ${p.x.toFixed(1)}, ${p.y.toFixed(1)})`);
  }

  // 7. collideAndSlide with no static map and no gridObj should be a no-op
  //    (covers the cold-start path when both are null).
  const empty = { staticMap: null, gridObj: null };
  const p2 = { mass: START_MASS, x: 100, y: 100 };
  const didCollideEmpty = collideAndSlide(empty, p2, 500, 500);
  if (didCollideEmpty) fail('empty-game', 'returned true with no game state');
  else if (p2.x !== 100 || p2.y !== 100) fail('empty-game', 'moved player with no game state');
  else pass('empty-game');

  console.log(exitCode === 0 ? 'WALLS OK' : 'WALLS FAIL');
  process.exit(exitCode);
}

main();
