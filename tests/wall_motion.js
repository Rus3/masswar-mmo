// MassWar — player-built wall motion-blocking test
// Phase 5 hotfix regression (snap 39): the smooth-motion sweep in
// src/systems/player_motion.js must check BOTH the static map AND
// player-built walls (game.buildings with kind='wall' / 'door' /
// 'gun' / 'mine' / 'bot_factory') AND legacy v0.1 walls (game.walls).
//
// Before this fix, only the static map was checked, so a tank could
// drive straight through another player's wall. The user reported
// this as "walls are transparent after driving onto a key_flag".
//
// This test builds a minimal game with one static-map obstacle and
// one player-built wall, then exercises the sweep primitives directly
// (firstBlockingCell / firstBlockingBuilding / firstBlockingLegacyWall)
// plus the public updatePlayer path (tryGridMove snap-by-1 helper).
const { Game } = require('../src/game');
const { makePlayer } = require('../src/player');
const {
  updatePlayer, tryGridMove, firstBlockingCell,
  firstBlockingBuilding, firstBlockingLegacyWall,
} = require('../src/systems/player_motion');
const { makeBuilding } = require('../src/building');
// v0.3.0-pre31: 10x world. Tests now derive edge positions from
// TILES_X / TILES_Y instead of hardcoded values.
const { TILES_X } = require('../src/constants');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }

// 10×10 walkable map (no static-map blockers).
function emptyMap() {
  const TILES_X = 125, TILES_Y = 94;
  const tiles = new Array(TILES_X * TILES_Y).fill(0);
  const bhp = new Array(TILES_X * TILES_Y).fill(0);
  return { tiles, bhp, bases: [] };
}

function main() {
  // ── 1. firstBlockingBuilding: kind=wall in game.buildings blocks. ─
  console.log('[wall-motion] case 1: firstBlockingBuilding detects player wall');
  const g1 = { staticMap: emptyMap(), buildings: [] };
  // Add a wall at cell (5, 5) owned by a different player.
  g1.buildings.push(makeBuilding('wall', 5, 5, 999, 'scout'));
  // Footprint covering cells 5..6 should be blocked.
  const blocker = firstBlockingBuilding(g1, makePlayer('p1', 'pid-1'),
    5, 6, 5, 6);
  if (blocker && blocker.kind === 'wall' && blocker.gridX === 5) {
    pass('firstBlockingBuilding-wall');
  } else {
    fail('firstBlockingBuilding-wall', `expected wall blocker, got ${JSON.stringify(blocker)}`);
  }

  // ── 2. firstBlockingBuilding: empty game returns null. ──────────────
  console.log('[wall-motion] case 2: firstBlockingBuilding null on empty');
  const g2 = { staticMap: emptyMap(), buildings: [] };
  if (firstBlockingBuilding(g2, makePlayer('p2', 'pid-2'), 0, 9, 0, 9) === null) {
    pass('firstBlockingBuilding-null');
  } else {
    fail('firstBlockingBuilding-null', 'expected null');
  }

  // ── 3. firstBlockingBuilding: door with allowance is passable. ─────
  console.log('[wall-motion] case 3: firstBlockingBuilding — passable door');
  const g3 = { staticMap: emptyMap(), buildings: [] };
  g3.buildings.push(makeBuilding('door', 5, 5, 999, 'scout'));
  const me = makePlayer('p3', 'pid-3');
  me.allowedDoorOwners = new Set();   // no allowance
  // Foreign door (no allowance) should block → firstBlockingBuilding
  // returns non-null.
  if (firstBlockingBuilding(g3, me, 5, 5, 5, 5) !== null) {
    pass('door-blocked');
  } else {
    fail('door-blocked', 'foreign door should block (no allowance)');
  }
  // Own door is always passable.
  const own = makePlayer('p4', 'pid-4');
  const g3own = { staticMap: emptyMap(), buildings: [makeBuilding('door', 5, 5, own.id, 'scout')] };
  if (firstBlockingBuilding(g3own, own, 5, 5, 5, 5) === null) {
    pass('own-door');
  } else {
    fail('own-door', 'own door should be passable');
  }

  // ── 4. firstBlockingLegacyWall: game.walls with hp>0 blocks. ───────
  console.log('[wall-motion] case 4: firstBlockingLegacyWall');
  const g4 = {
    staticMap: emptyMap(),
    buildings: [],
    walls: [{ id: 100, type: 1, x: 5 * 32, y: 5 * 32, hp: 25, maxHp: 25 }],
  };
  const blocker4 = firstBlockingLegacyWall(g4, 5, 5, 5, 5);
  if (blocker4 && blocker4.x === 5 && blocker4.y === 5) {
    pass('legacy-wall-blocks');
  } else {
    fail('legacy-wall-blocks', `expected blocker at (5,5), got ${JSON.stringify(blocker4)}`);
  }
  // Destroyed (hp=0) is passable.
  g4.walls[0].hp = 0;
  if (firstBlockingLegacyWall(g4, 5, 5, 5, 5) === null) {
    pass('legacy-wall-destroyed-passable');
  } else {
    fail('legacy-wall-destroyed-passable', 'expected null');
  }

  // ── 5. tryGridMove: blocked by player wall (snaps back). ───────────
  console.log('[wall-motion] case 5: tryGridMove respects player wall');
  const fakeGame = { staticMap: emptyMap(), buildings: [] };
  const p5 = { gridX: 4, gridY: 5, size: 2, allowedDoorOwners: new Set() };
  fakeGame.buildings.push(makeBuilding('wall', 5, 5, 999, 'scout'));
  // Try to step RIGHT from (4, 5) into (5, 5) — would overlap the wall.
  const moved = tryGridMove(fakeGame, p5, 1, 0, 2);
  if (moved === false && p5.gridX === 4) {
    pass('tryGridMove-blocked-by-wall');
  } else {
    fail('tryGridMove-blocked-by-wall', `moved=${moved}, pos=${p5.gridX},${p5.gridY}`);
  }

  // ── 6. tryGridMove: also blocked by legacy wall. ──────────────────
  console.log('[wall-motion] case 6: tryGridMove respects legacy wall');
  const fakeGame2 = { staticMap: emptyMap(), buildings: [], walls: [{ id: 1, type: 1, x: 5 * 32, y: 5 * 32, hp: 25, maxHp: 25 }] };
  const p6 = { gridX: 4, gridY: 5, size: 2, allowedDoorOwners: new Set() };
  const moved2 = tryGridMove(fakeGame2, p6, 1, 0, 2);
  if (moved2 === false && p6.gridX === 4) {
    pass('tryGridMove-blocked-by-legacy-wall');
  } else {
    fail('tryGridMove-blocked-by-legacy-wall', `moved=${moved2}, pos=${p6.gridX},${p6.gridY}`);
  }

  // ── 7. updatePlayer integration: tank stops at player wall. ───────
  console.log('[wall-motion] case 7: updatePlayer stops at player wall (full integration)');
  const game = new Game({ send: () => {} });
  game.init();
  game.rebuildGrid();
  // Replace the seeded items + map with a clean empty state. The
  // procedural map (seed 42) has walls inside the corner bases that
  // would interfere with the smooth-motion footprint when the tank
  // straddles a 2-cell boundary, so we override it with an empty
  // walkable map.
  game.items = [];
  game.buildings = [];
  game.walls = [];
  game.staticMap = emptyMap();
  // Spawn a player at (4, 5) heading right.
  const p7 = makePlayer('p7', 'pid-7');
  p7.gridX = 4; p7.gridY = 5;
  p7.size = 2;
  p7.px = 4 * 32 + 32;
  p7.py = 5 * 32 + 32;
  p7.x = p7.px; p7.y = p7.py;
  p7.vx = 0; p7.vy = 0;
  p7.allowedDoorOwners = new Set();
  game.players.set(p7.id, p7);
  // Place a wall at (6, 5) — two cells to the right of the tank.
  // makeBuilding(kind, gridX, gridY, ownerId, builderTier, extras)
  game.buildings.push(makeBuilding('wall', 6, 5, 999, 'scout'));
  // Drive right for 1 second.
  p7.inputFlags = 8;  // RIGHT
  for (let i = 0; i < 30; i++) {
    updatePlayer(game, p7, 0.033, Date.now() + i * 33);
  }
  // Tank should have advanced, but not past the wall.
  if (p7.px > 192) {
    fail('updatePlayer-penetrated-wall', `tank passed through wall: px=${p7.px}`);
  } else if (p7.px < 100) {
    fail('updatePlayer-stuck-too-early', `tank didn't move at all: px=${p7.px}`);
  } else {
    pass(`updatePlayer-stopped-at-wall (px=${p7.px.toFixed(1)}, blocked by wall at x=224)`);
  }

  // ── 8. updatePlayer: tank CAN pass through own door. ──────────────
  console.log('[wall-motion] case 8: updatePlayer passes through own door');
  game.buildings = [];
  game.walls = [];
  const p8 = makePlayer('p8', 'pid-8');
  p8.gridX = 4; p8.gridY = 5;
  p8.size = 2;
  p8.px = 4 * 32 + 32;
  p8.py = 5 * 32 + 32;
  p8.x = p8.px; p8.y = p8.py;
  p8.vx = 0; p8.vy = 0;
  p8.allowedDoorOwners = new Set();
  game.players.set(p8.id, p8);
  // Place the player's own door in front.
  game.buildings.push(makeBuilding('door', 6, 5, p8.id, 'scout'));
  p8.inputFlags = 8;
  for (let i = 0; i < 30; i++) {
    updatePlayer(game, p8, 0.033, Date.now() + i * 33);
  }
  // Own door is passable: tank should be past x=192 (past the door cell).
  if (p8.px > 192) {
    pass(`updatePlayer-passed-own-door (px=${p8.px.toFixed(1)})`);
  } else {
    fail('updatePlayer-blocked-by-own-door', `tank blocked by own door: px=${p8.px}`);
  }

  // ── 9. updatePlayer: foreign door blocks when not on flag. ────────
  console.log('[wall-motion] case 9: updatePlayer blocked by foreign door (no flag)');
  game.buildings = [];
  game.walls = [];
  const p9 = makePlayer('p9', 'pid-9');
  p9.gridX = 4; p9.gridY = 5;
  p9.size = 2;
  p9.px = 4 * 32 + 32;
  p9.py = 5 * 32 + 32;
  p9.x = p9.px; p9.y = p9.py;
  p9.vx = 0; p9.vy = 0;
  p9.allowedDoorOwners = new Set();
  game.players.set(p9.id, p9);
  // Place a door owned by a DIFFERENT player.
  game.buildings.push(makeBuilding('door', 6, 5, 999, 'scout'));
  p9.inputFlags = 8;
  for (let i = 0; i < 30; i++) {
    updatePlayer(game, p9, 0.033, Date.now() + i * 33);
  }
  if (p9.px <= 192) {
    pass(`updatePlayer-blocked-by-foreign-door (px=${p9.px.toFixed(1)})`);
  } else {
    fail('updatePlayer-blocked-by-foreign-door', `tank passed foreign door: px=${p9.px}`);
  }

  // ── 10. updatePlayer: foreign door passable when on owner's flag. ──
  console.log('[wall-motion] case 10: updatePlayer passes through foreign door when on flag');
  game.buildings = [];
  game.walls = [];
  const p10 = makePlayer('p10', 'pid-10');
  p10.gridX = 4; p10.gridY = 5;
  p10.size = 2;
  p10.px = 4 * 32 + 32;
  p10.py = 5 * 32 + 32;
  p10.x = p10.px; p10.y = p10.py;
  p10.vx = 0; p10.vy = 0;
  p10.allowedDoorOwners = new Set([999]);   // <-- standing on owner=999's flag
  game.players.set(p10.id, p10);
  game.buildings.push(makeBuilding('door', 6, 5, 999, 'scout'));
  p10.inputFlags = 8;
  for (let i = 0; i < 30; i++) {
    updatePlayer(game, p10, 0.033, Date.now() + i * 33);
  }
  if (p10.px > 192) {
    pass(`updatePlayer-passed-foreign-door-on-flag (px=${p10.px.toFixed(1)})`);
  } else {
    fail('updatePlayer-passed-foreign-door-on-flag', `tank blocked despite flag: px=${p10.px}`);
  }

  // ── 11. v0.3.0-pre12: corner-base wall is passable when the player
  // is INSIDE that same base. v0.3.0 user feedback: "выехать с базы" —
  // the brick perimeter around the 4 corner bases was solid and there
  // was no way to leave. isWalkable(map, gx, gy, size, player) now
  // returns true for the base-wall tile when the player's center pixel
  // is inside the base.
  console.log('[wall-motion] case 11: corner-base wall passable from inside');
  const { buildInitialMap } = require('../src/world');
  const baseGame = new Game();
  // Game() with default seed=42 builds the 4 corner bases.
  const mapWithBases = baseGame.staticMap;
  // Find the top-left base: bx=2, by=2, 12×12. Perimeter wall cells
  // are at gx=2, 3, ..., 13 / gy=2 or 13, and gx=2 or 13 / gy=2..13.
  // The left wall is at gx=2, gy=2..13.
  const baseInside = { x: 3 * 32 + 16, y: 3 * 32 + 16 }; // cell (3, 3) — inside top-left base
  const baseOutside = { x: 0 * 32 + 16, y: 0 * 32 + 16 }; // cell (0, 0) — outside any base
  // Try the LEFT wall of the top-left base (gx=2, gy=3).
  const leftWallGX = 2, leftWallGY = 3;
  // Make a fake player at the inside position.
  const p11in = { id: 'p11in', px: baseInside.x, py: baseInside.y,
                  gridX: 3, gridY: 3, size: 2, allowedDoorOwners: new Set() };
  const p11out = { id: 'p11out', px: baseOutside.x, py: baseOutside.y,
                   gridX: 0, gridY: 0, size: 2, allowedDoorOwners: new Set() };
  // isWalkable is a closure inside player_motion.js — exercise it via
  // firstBlockingCell + updatePlayer instead. Build a sandbox game
  // whose staticMap is the real one and drive the player toward the
  // left wall.
  const sandbox = new Game();
  sandbox.init();   // build staticMap (the 4 corner bases)
  const p11A = makePlayer('p11A', 'pid-11A');
  p11A.gridX = 3; p11A.gridY = 3;
  p11A.px = 3 * 32 + 32; p11A.py = 3 * 32 + 32;
  p11A.x = p11A.px; p11A.y = p11A.py;
  p11A.vx = 0; p11A.vy = 0;
  p11A.size = 2; p11A.allowedDoorOwners = new Set();
  // homeBaseIdx is the top-left base (index 0). Player is in the
  // top-left base → its left wall is passable.
  p11A.homeBaseIdx = 0;
  sandbox.players.set(p11A.id, p11A);
  p11A.inputFlags = 4; // LEFT
  for (let i = 0; i < 60; i++) {
    updatePlayer(sandbox, p11A, 0.033, Date.now() + i * 33);
  }
  // After 60 frames moving LEFT from gx=3, the player should have
  // passed THROUGH the left wall (gx=2) and reached the world edge /
  // sand boundary at gx=0..1. The key assertion is that the player
  // crossed the wall (px ≤ 64 = the wall's right edge) and is no
  // longer trapped inside the base. The exact final gx depends on
  // the surrounding sand/edge layout (the corner bases are surrounded
  // by sand which blocks scouts at 100% speed per TZ §8.1).
  if (p11A.gridX <= 2) {
    pass(`base-wall-passable-from-inside (gx=${p11A.gridX}, px=${p11A.px.toFixed(1)})`);
  } else {
    fail('base-wall-passable-from-inside', `tank blocked by base wall: gx=${p11A.gridX}, px=${p11A.px.toFixed(1)}`);
  }

  // ── 12. corner-base wall is BLOCKING from the outside (a player not
  // inside any base cannot pass through a base wall).
  console.log('[wall-motion] case 12: corner-base wall blocks from outside');
  const sandbox2 = new Game();
  sandbox2.init();
  const p12 = makePlayer('p12', 'pid-12');
  // v0.3.0-pre31: world is 10x bigger (TILES_X=1250). The top-right
  // base sits at gridX = TILES_X - 14, so we park the player just
  // to the left of the base's left wall (gridX = TILES_X - 16,
  // gridY = 3 to stay near the top edge). All other geometry
  // (homeBaseIdx = 2 = bottom-left base, etc.) is unchanged.
  p12.gridX = TILES_X - 16; p12.gridY = 3;
  p12.px = p12.gridX * 32 + 32; p12.py = p12.gridY * 32 + 32;
  p12.x = p12.px; p12.y = p12.py;
  p12.vx = 0; p12.vy = 0;
  p12.size = 2; p12.allowedDoorOwners = new Set();
  // homeBaseIdx is the BOTTOM-LEFT base (index 2) — not the top-right
  // (index 1). The player is in front of the top-right base, so the
  // top-right base walls should NOT be passable for them.
  p12.homeBaseIdx = 2;
  sandbox2.players.set(p12.id, p12);
  p12.inputFlags = 8; // RIGHT — toward the base wall at gx=1236..1247
  for (let i = 0; i < 30; i++) {
    updatePlayer(sandbox2, p12, 0.033, Date.now() + i * 33);
  }
  // The base wall (TILES_X - 14 is the left wall of the top-right
  // base) should block. The player starts at gx = TILES_X - 16 and
  // should not move past the wall (the 2-cell scout footprint has its
  // right edge at gx + 2 = TILES_X - 14, which IS the wall column
  // — collision means gx never advances past TILES_X - 16).
  if (p12.gridX <= TILES_X - 16) {
    pass(`base-wall-blocks-from-outside (gx=${p12.gridX}, px=${p12.px.toFixed(1)})`);
  } else {
    fail('base-wall-blocks-from-outside', `tank passed base wall from outside: gx=${p12.gridX}, px=${p12.px.toFixed(1)}`);
  }

  console.log(exitCode === 0 ? 'WALL_MOTION OK' : 'WALL_MOTION FAIL');
  process.exit(exitCode);
}

main();
