// MassWar — ghost-wall memory tests (v0.3.0-pre24).
//
// Pure-CommonJS, no network. Mirrors the style of tests/buildings.js
// — pass/fail, exit 0 on PASS, plain Node, no test framework.
//
// Coverage:
//   1. placeBuilding wall → ghost appears in game.ghostWalls with
//      the right hp / hpMax / owner / builderTier / buildAt.
//   2. damageBuilding wall to 0 → wall removed from
//      volumetricBuildings, ghost remains with hp='0' and
//      destroyedAt stamped.
//   3. placeBuilding wall on a cell with a ghost → ghost removed
//      (consumed by the new wall).
//   4. placeBuilding L2 (spawn) on a cell with a ghost → ghost
//      removed ("if there was a building there, no need to restore").
//   5. placeBuilding L1 (gun) on a cell with a ghost → ghost removed
//      (L1 is a building too; the spec says L1 also wipes ghosts).
//   6. repairBuilding wall → ghost.hp updated to match the new hp.
//   7. Snapshot includes `ghostWalls: [...]`.
//   8. getGhostWallAt(tx, ty) returns the right ghost (or null).
//   9. consumeGhostWallAt returns true if a ghost was consumed, false
//      otherwise.
//  10. GHOST_WALL_MAX=128 cap: pushing 130 ghosts keeps only 128.
//  11. placeBuildingRestored happy path: creates a new wall with the
//      ghost's recorded hp.
//  12. placeBuildingRestored failure path (cell blocked) → returns
//      false, no new wall.
//
// Acceptance criteria for v0.3.0-pre24 (per the phase24 spec):
//   - game.ghostWalls[] exists, populated by placeBuilding for kind='wall'.
//   - placeBuilding L1 (any) or L2 (any) on a cell with a ghost
//     consumes the ghost.
//   - damageBuilding dead wall → ghost.hp='0' + destroyedAt stamped.
//   - repairBuilding wall → ghost.hp updated.
//   - placeBuildingRestored re-creates a wall at ghost.hp.
//   - GHOST_WALL_MAX=128 cap.
//   - Snapshot has ghostWalls: [...].
const { GRID, TILES_X, TILES_Y, INPUT, BUILD, EV,
  GHOST_WALL_MAX, BOT_TYPE_TESTER } = require('../src/constants');
const { Game } = require('../src/game');
const { makePlayer } = require('../src/player');
const {
  placeBuilding, damageBuilding, repairBuilding,
  recordGhostWall, consumeGhostWallAt,
} = require('../src/systems/buildings');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// ── Helpers ──────────────────────────────────────────────────────────

// Build a minimal empty map. Used by the building tests to avoid
// depending on the real procedurally-generated map.
function makeEmptyMap() {
  const tiles = new Array(TILES_X * TILES_Y).fill(0);
  const bhp = new Array(TILES_X * TILES_Y).fill(0);
  return { tiles, bhp, bases: [] };
}

// A real Game is convenient (it brings `emitEvent` + `placeBuilding`
// + `damageBuilding` + the layer-split arrays + the snapshot helper),
// so most cases use it. `new Game({})` doesn't run init() — that
// keeps the test fast and avoids the side effect of spawning
// builder bots.
function makeGame() {
  const g = new Game({});
  // Replicate init()'s state setup WITHOUT the builder-bot spawn
  // (we want a clean per-test roster). The Game ctor sets most
  // fields; init() adds the static map, coins, worms, builder bots.
  g.staticMap = makeEmptyMap();
  g.items = [];
  g.buildings = [];
  g.flatBuildings = [];
  g.volumetricBuildings = [];
  g.players = new Map();
  g.brokenBricks = [];
  g.builderBots = new Map();
  g.ghostWalls = [];
  g.testerBots = new Map();
  g.bullets = [];
  g.walls = [];
  g.stats = { tickCount: 0, bulletHits: 0, kills: 0, builds: 0 };
  g.emitEvent = function (ev) { (g._events = g._events || []).push(ev); };
  g._events = [];
  g.drainEvents = function () { const e = g._events || []; g._events = []; return e; };
  return g;
}

// A "fake player" with infinite resources (for placing walls
// without caring about inventory).
function makeFakeOwner(id, tier) {
  tier = tier || 'scout';
  const p = makePlayer(`Owner${id}`, null);
  p.alive = true;
  p.tier = tier;
  p.buildings = new Map();
  p.inventory = { uranium: 1e9, plutonium: 1e9, thorium: 1e9 };
  p.vault = { uranium: 0, plutonium: 0, thorium: 0 };
  return p;
}

// ── Case 1: placeBuilding wall → ghost appears ──────────────────────
function case1() {
  console.log('[ghost_walls] case 1: placeBuilding wall → ghost appears');
  const g = makeGame();
  const owner = makeFakeOwner(1);
  g.players.set(owner.id, owner);

  const result = placeBuilding(g, owner, 'wall', 50, 30);
  check(result.ok, 'placeWall-ok', `got ${JSON.stringify(result)}`);
  check(g.ghostWalls.length === 1, 'placeWall-ghost-1', `got ${g.ghostWalls.length}`);

  const g0 = g.ghostWalls[0];
  check(g0.tx === 50 && g0.ty === 30, 'placeWall-ghost-cell',
    `got (${g0.tx}, ${g0.ty})`);
  check(g0.kind === 'wall', 'placeWall-ghost-kind', `got kind=${g0.kind}`);
  check(g0.hp === '1000' && g0.hpMax === '1000',
    'placeWall-ghost-hp', `got hp=${g0.hp} hpMax=${g0.hpMax}`);
  check(g0.owner === owner.id, 'placeWall-ghost-owner',
    `got owner=${g0.owner}`);
  check(g0.builderTier === 'scout', 'placeWall-ghost-builderTier',
    `got builderTier=${g0.builderTier}`);
  check(typeof g0.buildAt === 'number' && g0.buildAt > 0,
    'placeWall-ghost-buildAt', `got buildAt=${g0.buildAt}`);
  // Stat incremented.
  check(g.stats.wallsBuilt === 1, 'placeWall-stat-wallsBuilt',
    `got ${g.stats.wallsBuilt}`);
}

// ── Case 2: damageBuilding dead wall → ghost marked dead ────────────
function case2() {
  console.log('[ghost_walls] case 2: damageBuilding dead wall → ghost.hp=0 + destroyedAt');
  const g = makeGame();
  const owner = makeFakeOwner(1);
  g.players.set(owner.id, owner);

  const r1 = placeBuilding(g, owner, 'wall', 50, 30);
  check(r1.ok, 'setup-place-ok', `got ${r1.ok}`);
  const w = r1.building;

  // Damage to 0.
  const dr = damageBuilding(g, w, 1000, w.px, w.py);
  check(dr.dead === true, 'damage-dead', `got ${dr.dead}`);

  // The combat step (bulletsVsBuildings) calls removeBuilding on
  // dead — we simulate that.
  const { removeBuilding } = require('../src/systems/buildings');
  removeBuilding(g, w);
  check(g.volumetricBuildings.length === 0, 'removeBuilding-vb-empty',
    `got ${g.volumetricBuildings.length}`);

  // Ghost still in memory, but marked dead.
  check(g.ghostWalls.length === 1, 'damage-ghost-still-1',
    `got ${g.ghostWalls.length}`);
  const g0 = g.ghostWalls[0];
  check(g0.hp === '0', 'damage-ghost-hp-0', `got hp=${g0.hp}`);
  check(typeof g0.destroyedAt === 'number' && g0.destroyedAt > 0,
    'damage-ghost-destroyedAt', `got destroyedAt=${g0.destroyedAt}`);

  // Stat incremented.
  check(g.stats.wallsDestroyed === 1, 'damage-stat-wallsDestroyed',
    `got ${g.stats.wallsDestroyed}`);
}

// ── Case 3: placeBuilding wall on a cell with a ghost → consumed ───
function case3() {
  console.log('[ghost_walls] case 3: placeBuilding wall replaces ghost');
  const g = makeGame();
  const owner = makeFakeOwner(1);
  g.players.set(owner.id, owner);

  // Manually record a ghost at (50, 30) with non-default hp.
  const fakeWall = {
    kind: 'wall', gridX: 50, gridY: 30,
    hp: '400', hpMax: '1000',
    owner: owner.id, builderTier: 'scout',
  };
  recordGhostWall(g, fakeWall);
  check(g.ghostWalls.length === 1, 'setup-ghost-1', `got ${g.ghostWalls.length}`);

  // Place a new wall on the same cell.
  const r = placeBuilding(g, owner, 'wall', 50, 30);
  check(r.ok, 'place-new-wall-ok', `got ${r.ok}`);

  // Old ghost consumed; new ghost written. Should be exactly 1.
  check(g.ghostWalls.length === 1, 'place-new-ghost-replaced',
    `got ${g.ghostWalls.length}`);
  const g0 = g.ghostWalls[0];
  // The new wall has fresh hp (1000), not the old ghost's 400.
  check(g0.hp === '1000' && g0.hpMax === '1000',
    'place-new-ghost-fresh-hp', `got hp=${g0.hp} hpMax=${g0.hpMax}`);
}

// ── Case 4: L2 (spawn) on a cell with a ghost → ghost consumed ─────
function case4() {
  console.log('[ghost_walls] case 4: L2 (spawn) on a cell with a ghost → consumed');
  const g = makeGame();
  const owner = makeFakeOwner(1);
  g.players.set(owner.id, owner);

  // Manually record a ghost at (60, 30).
  const fakeWall = {
    kind: 'wall', gridX: 60, gridY: 30,
    hp: '500', hpMax: '1000',
    owner: owner.id, builderTier: 'scout',
  };
  recordGhostWall(g, fakeWall);
  check(g.ghostWalls.length === 1, 'setup-ghost-1', `got ${g.ghostWalls.length}`);

  // Place a spawn (L2) at the same cell. The user spec says
  // "if there was a building there, no need to restore" — an L2
  // is a building, so the ghost dies.
  const r = placeBuilding(g, owner, 'spawn', 60, 30);
  check(r.ok, 'place-spawn-ok', `got ${r.ok}`);
  check(g.ghostWalls.length === 0, 'place-spawn-ghost-consumed',
    `got ${g.ghostWalls.length}`);

  // FLAT_DESTROYED was NOT emitted (we didn't overwrite an L2).
  // But buildingsDestroyed was NOT incremented either — there was
  // no L2 to destroy. This is the "no L2 → no counter bump" path.
  const events = g.drainEvents();
  const flatDestroyed = events.filter(e => e.t === EV.FLAT_DESTROYED);
  check(flatDestroyed.length === 0, 'place-spawn-no-flatDestroyed',
    `got ${flatDestroyed.length}`);
}

// ── Case 5: L1 (gun) on a cell with a ghost → ghost consumed ───────
function case5() {
  console.log('[ghost_walls] case 5: L1 (gun) on a cell with a ghost → consumed');
  const g = makeGame();
  const owner = makeFakeOwner(1);
  g.players.set(owner.id, owner);

  // Manually record a ghost at (70, 30).
  const fakeWall = {
    kind: 'wall', gridX: 70, gridY: 30,
    hp: '500', hpMax: '1000',
    owner: owner.id, builderTier: 'scout',
  };
  recordGhostWall(g, fakeWall);
  check(g.ghostWalls.length === 1, 'setup-ghost-1', `got ${g.ghostWalls.length}`);

  // Place a gun (L1) at the same cell. The gun is a new building
  // on the cell, so the ghost dies. No new ghost is written
  // (only walls produce ghosts).
  const r = placeBuilding(g, owner, 'gun', 70, 30);
  check(r.ok, 'place-gun-ok', `got ${r.ok}`);
  check(g.ghostWalls.length === 0, 'place-gun-ghost-consumed',
    `got ${g.ghostWalls.length}`);
}

// ── Case 6: repairBuilding wall → ghost.hp updated ─────────────────
function case6() {
  console.log('[ghost_walls] case 6: repairBuilding wall → ghost.hp mirrors');
  const g = makeGame();
  const owner = makeFakeOwner(1);
  g.players.set(owner.id, owner);

  const r1 = placeBuilding(g, owner, 'wall', 80, 30);
  const w = r1.building;
  // Damage to half. Note: the ghost is NOT updated on non-death
  // damage per the v0.3.0-pre24 spec — only on death (`hp='0'` +
  // `destroyedAt`). The repair path IS the one that mirrors.
  damageBuilding(g, w, 500, w.px, w.py);
  check(w.hp === '500', 'setup-hp-500', `got hp=${w.hp}`);
  // Ghost was recorded at construction (1000), still 1000 after damage.
  const g0 = g.ghostWalls[0];
  check(g0.hp === '1000', 'setup-ghost-unchanged-on-damage',
    `got ghost hp=${g0.hp}`);

  // Repair 200 hp.
  const r2 = repairBuilding(g, owner, w.id, 200);
  check(r2.ok, 'repair-ok', `got ${r2.ok}`);
  check(w.hp === '700', 'repair-hp-700', `got hp=${w.hp}`);
  check(g0.hp === '700', 'repair-ghost-hp-700',
    `got ghost hp=${g0.hp}`);

  // Stat incremented.
  check(g.stats.wallsRepaired === 1, 'repair-stat-wallsRepaired',
    `got ${g.stats.wallsRepaired}`);
}

// ── Case 7: snapshot includes ghostWalls ────────────────────────────
function case7() {
  console.log('[ghost_walls] case 7: snapshot includes ghostWalls');
  const g = new Game({});
  g.init();
  // init() spawns 3 builder bots; drain those events.
  g.drainEvents();
  // Add a ghost manually.
  g.ghostWalls.push({
    tx: 42, ty: 42, hp: '600', hpMax: '1000',
    owner: 1, builderTier: 'scout', buildAt: Date.now(), kind: 'wall',
  });
  const snap = g.buildSnapshot();
  check(Array.isArray(snap.ghostWalls), 'snap-ghostWalls-is-array',
    `typeof ${typeof snap.ghostWalls}`);
  check(snap.ghostWalls.length === 1, 'snap-ghostWalls-1',
    `got ${snap.ghostWalls.length}`);
  check(snap.ghostWalls[0].tx === 42 && snap.ghostWalls[0].ty === 42,
    'snap-ghostWalls-tx-ty',
    `got (${snap.ghostWalls[0].tx}, ${snap.ghostWalls[0].ty})`);
}

// ── Case 8: getGhostWallAt lookup ───────────────────────────────────
function case8() {
  console.log('[ghost_walls] case 8: getGhostWallAt returns the right ghost');
  const g = new Game({});
  g.init();
  g.ghostWalls = [
    { tx: 10, ty: 10, hp: '500', hpMax: '1000', owner: 1, builderTier: 'scout', buildAt: 1, kind: 'wall' },
    { tx: 20, ty: 20, hp: '600', hpMax: '1000', owner: 1, builderTier: 'scout', buildAt: 2, kind: 'wall' },
  ];
  const g0 = g.getGhostWallAt(10, 10);
  check(g0 && g0.hp === '500', 'getGhostWallAt-found-1', `got ${JSON.stringify(g0)}`);
  const g1 = g.getGhostWallAt(20, 20);
  check(g1 && g1.hp === '600', 'getGhostWallAt-found-2', `got ${JSON.stringify(g1)}`);
  const g2 = g.getGhostWallAt(99, 99);
  check(g2 === null, 'getGhostWallAt-missing', `got ${JSON.stringify(g2)}`);
}

// ── Case 9: consumeGhostWallAt return value ────────────────────────
function case9() {
  console.log('[ghost_walls] case 9: consumeGhostWallAt returns true iff ghost existed');
  const g = new Game({});
  g.init();
  g.ghostWalls = [
    { tx: 10, ty: 10, hp: '500', hpMax: '1000', owner: 1, builderTier: 'scout', buildAt: 1, kind: 'wall' },
  ];
  const a = consumeGhostWallAt(g, 10, 10);
  check(a === true, 'consume-existing-true', `got ${a}`);
  check(g.ghostWalls.length === 0, 'consume-existing-list-empty',
    `got ${g.ghostWalls.length}`);
  const b = consumeGhostWallAt(g, 10, 10);
  check(b === false, 'consume-missing-false', `got ${b}`);
}

// ── Case 10: GHOST_WALL_MAX=128 cap ────────────────────────────────
function case10() {
  console.log('[ghost_walls] case 10: GHOST_WALL_MAX=128 cap');
  check(GHOST_WALL_MAX === 128, 'GHOST_WALL_MAX-is-128',
    `got ${GHOST_WALL_MAX}`);
  const g = new Game({});
  g.init();
  g.ghostWalls = [];
  // Push 130 ghosts at distinct cells. tx wraps at 125 (TILES_X)
  // and ty increments, so the cell at i=129 is (tx=4, ty=1).
  // recordGhostWall removes any pre-existing ghost at the cell
  // (defensive), so each i in the loop must land on a unique
  // cell. 130 distinct cells fit in a 125×93 grid (the full map
  // is much larger — we just need unique (tx,ty) pairs).
  for (let i = 0; i < 130; i++) {
    const fake = {
      kind: 'wall', gridX: i % 125, gridY: Math.floor(i / 125),
      hp: '1000', hpMax: '1000',
      owner: 1, builderTier: 'scout',
    };
    recordGhostWall(g, fake);
  }
  check(g.ghostWalls.length === GHOST_WALL_MAX,
    'cap-keeps-128', `got ${g.ghostWalls.length}`);
  // The oldest 2 (i=0, i=1) should be gone; the newest (i=129)
  // is at the end. tx for i=129 = 129 % 125 = 4.
  check(g.ghostWalls[0].tx === 2, 'cap-oldest-dropped',
    `got first tx=${g.ghostWalls[0].tx}`);
  const last = g.ghostWalls[g.ghostWalls.length - 1];
  check(last.tx === 4 && last.ty === 1, 'cap-newest-stays',
    `got last (${last.tx}, ${last.ty})`);
}

// ── Case 11: placeBuildingRestored happy path ───────────────────────
function case11() {
  console.log('[ghost_walls] case 11: placeBuildingRestored creates wall at ghost.hp');
  const g = makeGame();   // empty map → all cells buildable
  // Record a ghost at (33, 33) with hp=300 (a damaged wall).
  const owner = makeFakeOwner(1);
  g.players.set(owner.id, owner);
  const fakeWall = {
    kind: 'wall', gridX: 33, gridY: 33,
    hp: '300', hpMax: '1000',
    owner: owner.id, builderTier: 'scout',
  };
  recordGhostWall(g, fakeWall);
  // The ghost record is the actual entry pushed to game.ghostWalls
  // (with `tx` / `ty`, not `gridX` / `gridY`). Use it for the
  // restore call so `placeBuildingRestored` reads the right fields.
  const ghost = g.ghostWalls[0];
  const beforeWalls = g.volumetricBuildings.length;

  const ok = g.placeBuildingRestored(owner, ghost);
  check(ok === true, 'restored-ok', `got ${ok}`);

  // A new wall was created.
  check(g.volumetricBuildings.length === beforeWalls + 1,
    'restored-new-wall', `got ${g.volumetricBuildings.length}`);
  const newWall = g.volumetricBuildings[g.volumetricBuildings.length - 1];
  check(newWall.hp === '300', 'restored-hp-300', `got hp=${newWall.hp}`);

  // Ghost was consumed by the new wall (placeBuilding calls
  // consumeGhostWallAt, then recordGhostWall for the new wall).
  // The count stays at 1 (the new ghost for the restored wall,
  // with the same hp we restored to).
  check(g.ghostWalls.length === 1, 'restored-ghost-replaced',
    `got ${g.ghostWalls.length}`);
  check(g.ghostWalls[0].hp === '300',
    'restored-ghost-new-hp', `got hp=${g.ghostWalls[0].hp}`);

  // Stat incremented.
  check(g.stats.wallsGhostRestored === 1, 'restored-stat',
    `got ${g.stats.wallsGhostRestored}`);

  // Event emitted.
  const events = g.drainEvents();
  const restoreEvents = events.filter(e => e.t === EV.BUILDING_RESTORE);
  check(restoreEvents.length === 1, 'restored-event',
    `got ${restoreEvents.length}`);
  if (restoreEvents.length > 0) {
    const e0 = restoreEvents[0];
    check(e0.id === newWall.id, 'restored-event-id',
      `got id=${e0.id} vs newWall.id=${newWall.id}`);
    check(e0.hp === '300' && e0.hpMax === '1000',
      'restored-event-hp', `got hp=${e0.hp} hpMax=${e0.hpMax}`);
  }
}

// ── Case 12: placeBuildingRestored failure path ─────────────────────
function case12() {
  console.log('[ghost_walls] case 12: placeBuildingRestored returns false on cell-blocked');
  const g = makeGame();
  const owner = makeFakeOwner(1);
  g.players.set(owner.id, owner);

  // Pre-place a wall at (44, 44) so the cell is blocked.
  const r0 = placeBuilding(g, owner, 'wall', 44, 44);
  check(r0.ok, 'setup-block-ok', `got ${r0.ok}`);
  // The placeBuilding already consumed any ghost and wrote a new
  // one. Now manually push a "stale" ghost at the same cell so
  // placeBuildingRestored has a ghost to use.
  g.ghostWalls.push({
    tx: 44, ty: 44, hp: '500', hpMax: '1000',
    owner: owner.id, builderTier: 'scout', buildAt: Date.now(), kind: 'wall',
  });
  const ghost = g.ghostWalls[g.ghostWalls.length - 1];
  const beforeWalls = g.volumetricBuildings.length;
  const beforeGhosts = g.ghostWalls.length;

  const ok = g.placeBuildingRestored(owner, ghost);
  // The restore SHOULD fail (the cell already has a wall —
  // placeBuilding will reject with cell-blocked).
  check(ok === false, 'restored-fail-ok', `got ${ok}`);
  check(g.volumetricBuildings.length === beforeWalls, 'restored-fail-no-new-wall',
    `got ${g.volumetricBuildings.length} vs before ${beforeWalls}`);

  // Ghost should still be there (it was just a stale push — not
  // consumed by the failed restore).
  check(g.ghostWalls.length === beforeGhosts, 'restored-fail-ghost-still',
    `got ${g.ghostWalls.length} vs before ${beforeGhosts}`);
}

// ── Main ────────────────────────────────────────────────────────────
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
  case10();
  case11();
  case12();
  console.log(exitCode === 0 ? 'GHOST_WALLS PASS' : 'GHOST_WALLS FAIL');
  process.exit(exitCode);
}

main();
