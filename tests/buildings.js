// MassWar — building system tests (Phase 4a: TZ v0.6 §6.1, §6.3, §11.5).
// Pure-CommonJS, no network. Mirrors the style of tests/walls.js (8+
// assertions, exit 0 on PASS, plain Node, no test framework).
//
// Coverage:
//   1. makeBuilding shape — wall/heavy → hp=hpMax='10000000000' (BigInt wire)
//   2. makeBuilding shape — wall/scout → hp=hpMax='1000'
//   3. makeBuilding shape — door/heavy → hp='10000000000' (door is not ×10 hp)
//   4. makeBuilding shape — spawn → hp=hpMax='1', size=1, layer=0
//   5. makeBuilding shape — key_flag → hp='1', size=3, layer=0
//   6. makeBuilding shape — factory → hp='1', size=2, layer=0
//   7. serializeBuilding — BigInt as string, all fields present
//   8. buildingCost — wall/scout=10000, wall/medium=10000000, wall/heavy=100000000000
//   9. buildingCost — door is ×10 wall cost
//  10. buildingCost — fixed-cost buildings (spawn=100, key_flag=0, factory=1000)
//  11. placeBuilding happy path — wall/scout consumes 10000 res
//  12. placeBuilding rejection — insufficient resources
//  13. placeBuilding rejection — bad cell (brick / out of bounds / overlap)
//  14. placeBuilding Spawn uniqueness — 2nd build removes 1st
//  15. placeBuilding Key-Flag uniqueness — 2nd build removes 1st
//  16. damageBuilding BigInt math — 1000 HP - 50000 = 0 (dead), but defensive
//  17. damageBuilding BigInt math — 10B HP - 70 = 9999999930
//  18. damageBuilding BigInt math — dead → emits BUILDING_DESTROY
//  19. removeBuilding clears from game + player.buildings map
//  20. isBuildingBlocking — wall=true, door=true, spawn=false, key_flag=false, factory=false
//  21. canBuildOnCell on ground (tile=0) → true
//  22. canBuildOnCell on brick (tile=1) → false
//  23. canBuildOnCell on water (tile=3) → false
//  24. isCellBuildable — detects existing building overlap
//  25. bulletsVsBuildings — wall damaged, bullet loses 1 HP
//  26. isValidKind — wall/door/spawn/key_flag/factory all valid; "foo" invalid
//  27. BigInt integration — 10000000000n - 70n === 9999999930n (literal check)
//
// Phase 4b: 5 tick-driven building kinds (TZ v0.6 §6.1):
//  33. makeBuilding conveyor — direction default 'N', serialised
//  34. makeBuilding gun — BigInt hp = '500' (GUN_HP), layer=1
//  35. makeBuilding mine — BigInt hp = '1000' (MINE_HP), size=2
//  36. makeBuilding teleport/bot_factory — size + layer metadata
//  37. placeBuilding conveyor — 50 res, layer 0 (walkable)
//  38. placeBuilding teleport — 200 res, layer 0
//  39. placeBuilding gun — 500 res, BigInt hp
//  40. placeBuilding mine — 2000 res, 2×2 footprint
//  41. placeBuilding bot_factory — 10000 res, 3×3 footprint
//  42. placeBuilding 4b — insufficient resources
//  43. isBuildingBlocking 4b — gun/mine/bot_factory=true; conveyor/teleport=false
//  44. conveyor tick — applies impulse to player on cell
//  45. conveyor tick — no impulse when no player on cell
//  46. teleport tick — no warp with 0 or 1 teleports
//  47. teleport tick — warp between paired teleports
//  48. teleport tick — cooldown blocks re-warp
//  49. teleport tick — combat lock blocks warp
//  50. gun tick — fires bullet at enemy in range
//  51. gun tick — does NOT fire when cooldown not elapsed
//  52. mine tick — adds 1 res to owner after interval
//  53. mine tick — no income before interval
//  54. bot-factory tick — spawns bot for owner
//  55. bot-factory tick — respects soft cap
//  56. isValidKind 4b — conveyor/teleport/gun/mine/bot_factory valid
//  57. BUILDING_KINDS 4b — total 10 entries
//  58. damageBuilding 4b — gun hp=500, dies at 0
//  59. damageBuilding 4b — mine hp=1000, dies at 0
const {
  TILE, GRID, TILES_X, TILES_Y,
  TANK_TIER_WALL_HPMAX, BUILDING_COST_PER_HP, BUILDING_COST_DOOR_MULT,
  BUILDING_FIXED_COST, BUILDING_SIZE, BUILDING_LAYER,
  EV, GUN_HP, MINE_HP,
  CONVEYOR_PUSH_CELLS_PER_SEC,
  TELEPORT_COOLDOWN_MS, TELEPORT_COMBAT_LOCK_MS,
  GUN_RANGE_CELLS, GUN_FIRE_INTERVAL_MS, GUN_BULLET_DMG,
  MINE_INCOME_INTERVAL_MS, MINE_INCOME_AMOUNT,
  // v0.3.0-pre25: chromodynamics — mine now uses
  // MINE_DROP_INTERVAL_MS (per-minute crystal drop) and
  // MINE_ESCALATION_THRESHOLDS for the escalating ingot/diamond/
  // sphere/glowing_cube drops. The legacy MINE_INCOME_* constants
  // are kept for backward compat.
  MINE_DROP_INTERVAL_MS,
  BOT_FACTORY_SPAWN_INTERVAL_MS, MAX_BOT_FACTORY_BOTS_PER_OWNER,
} = require('../src/constants');
const {
  BUILDING_KINDS, isValidKind, buildingCost, buildingDef,
  makeBuilding, serializeBuilding, isBuildingBlocking, isFootprintBuildable,
} = require('../src/building');
const {
  canBuildOnCell, buildInitialMap, isWalkable,
} = require('../src/world');
const {
  placeBuilding, damageBuilding, removeBuilding,
  bulletsVsBuildings, isCellBuildable, buildingsOverlapping,
  snapshotBuildings, consumeResourcesForBuild,
} = require('../src/systems/buildings');
const {
  tickConveyors, tickTeleports, tickGuns,
  tickMines: tickMines4b, tickBotFactories,
  conveyorDirVec,
} = require('../src/systems/building_ticks');
const { makePlayer, addOwnedBot } = require('../src/player');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// Helper: build a minimal map with a single brick at (10, 10). All
// other cells are 0 (ground/empty). Returns the standard {tiles, bhp, bases}.
// v0.3.0-pre32: singleton. The full 117M-cell Uint32Array is 447 MB
// per allocation; with 38 test cases each calling makeFakeGame →
// miniMap(), that would be ~17 GB of cumulative ArrayBuffer —
// V8's ArrayBuffer cap (~4 GB on most platforms) is exceeded and
// case 39 fails with "Array buffer allocation failed". Tests are
// sequential and placeBuilding doesn't mutate staticMap.tiles (it
// uses g.buildings), so a single shared map is safe across cases.
// The cases that DO mutate the map (21, 23) only touch isolated
// cells — (10,10) for the brick init, (20,20) for test 23's water.
const _miniMapSingleton = (() => {
  const tiles = new Uint32Array(TILES_X * TILES_Y);
  const bhp = new Uint32Array(TILES_X * TILES_Y);
  tiles[10 * TILES_X + 10] = 1;  // brick
  bhp[10 * TILES_X + 10] = 25;
  return { tiles, bhp, bases: [] };
})();
function miniMap() {
  return _miniMapSingleton;
}

// Helper: build a fake "Game" with a map + minimal collections. The
// player is added to `players` so `removeBuilding` can clean up the
// player.buildings map. We pre-add it (rather than doing it inside
// `placeBuilding`) so the test stays focused on the building system.
function makeFakeGame(player) {
  const g = {
    staticMap: miniMap(),
    buildings: [],
    // v0.3.0-pre22: layer-split arrays. placeBuilding lazily
    // initialises them, but the tests assert `g.buildings.length`
    // AFTER placement, so we want the same shape as the real Game.
    flatBuildings: [],
    volumetricBuildings: [],
    players: new Map(),
    items: [],
    bullets: [],
    walls: [],
    stats: { tickCount: 0, bulletHits: 0, kills: 0, builds: 0 },
    emitEvent(ev) { (this._events = this._events || []).push(ev); },
    drainEvents() { const e = this._events || []; this._events = []; return e; },
  };
  if (player) g.players.set(player.id, player);
  return g;
}

// Helper: standard alive scout player with a given inventory.
function makeScout(name, pid, inventory) {
  const p = makePlayer(name, pid);
  p.alive = true;
  p.tier = 'scout';
  p.inventory = inventory || { uranium: 0, plutonium: 0, thorium: 0 };
  return p;
}

function main() {
  // ── Case 1: heavy wall
  console.log('[buildings] case 1: makeBuilding shape — heavy wall');
  const wHeavy = makeBuilding('wall', 50, 50, 1, 'heavy');
  check(wHeavy.kind === 'wall', 'wall-heavy-kind', `got ${wHeavy.kind}`);
  check(wHeavy.size === 1, 'wall-heavy-size', `got ${wHeavy.size}`);
  check(wHeavy.layer === 1, 'wall-heavy-layer', `got ${wHeavy.layer}`);
  check(wHeavy.hp === '10000000000', 'wall-heavy-hp-string', `got ${wHeavy.hp}`);
  check(wHeavy.hpMax === '10000000000', 'wall-heavy-hpMax-string', `got ${wHeavy.hpMax}`);
  check(wHeavy.builderTier === 'heavy', 'wall-heavy-tier', `got ${wHeavy.builderTier}`);
  check(wHeavy.color === '#3a3a3a', 'wall-heavy-color', `got ${wHeavy.color}`);
  check(wHeavy.px === 50 * GRID && wHeavy.py === 50 * GRID, 'wall-heavy-px', `got (${wHeavy.px}, ${wHeavy.py})`);

  // ── Case 2: scout wall
  console.log('[buildings] case 2: makeBuilding shape — scout wall');
  const wScout = makeBuilding('wall', 60, 60, 1, 'scout');
  check(wScout.hp === '1000', 'wall-scout-hp', `got ${wScout.hp}`);
  check(wScout.hpMax === '1000', 'wall-scout-hpMax', `got ${wScout.hpMax}`);

  // ── Case 3: door (heavy)
  console.log('[buildings] case 3: makeBuilding shape — door (heavy)');
  const dHeavy = makeBuilding('door', 70, 70, 1, 'heavy');
  check(dHeavy.kind === 'door', 'door-heavy-kind', `got ${dHeavy.kind}`);
  check(dHeavy.hp === '10000000000', 'door-heavy-hp', `got ${dHeavy.hp}`);
  check(dHeavy.layer === 1, 'door-heavy-layer', `got ${dHeavy.layer}`);

  // ── Case 4: spawn
  console.log('[buildings] case 4: makeBuilding shape — spawn');
  const sp = makeBuilding('spawn', 5, 5, 1, 'scout');
  check(sp.kind === 'spawn', 'spawn-kind', `got ${sp.kind}`);
  check(sp.hp === '1', 'spawn-hp', `got ${sp.hp}`);
  check(sp.hpMax === '1', 'spawn-hpMax', `got ${sp.hpMax}`);
  check(sp.size === 1, 'spawn-size', `got ${sp.size}`);
  check(sp.layer === 0, 'spawn-layer', `got ${sp.layer}`);

  // ── Case 5: key_flag (3×3)
  console.log('[buildings] case 5: makeBuilding shape — key_flag (3×3)');
  const kf = makeBuilding('key_flag', 30, 30, 1, 'scout');
  check(kf.kind === 'key_flag', 'kf-kind', `got ${kf.kind}`);
  check(kf.size === 3, 'kf-size', `got ${kf.size}`);
  check(kf.layer === 0, 'kf-layer', `got ${kf.layer}`);
  check(kf.hp === '1', 'kf-hp', `got ${kf.hp}`);

  // ── Case 6: factory (2×2) — v0.3.0-pre22 moved factory from L2 to
  //     L3 (volumetric). Real HP (FACTORY_HP='500') instead of '1'.
  console.log('[buildings] case 6: makeBuilding shape — factory (2×2, L3)');
  const fa = makeBuilding('factory', 40, 40, 1, 'scout');
  check(fa.kind === 'factory', 'fa-kind', `got ${fa.kind}`);
  check(fa.size === 2, 'fa-size', `got ${fa.size}`);
  // v0.3.0-pre22: factory is now L3 (layer=1) with real hp='500'.
  check(fa.layer === 1, 'fa-layer', `got ${fa.layer}`);
  check(fa.hp === '500', 'fa-hp', `got ${fa.hp}`);
  check(fa.hpMax === '500', 'fa-hpMax', `got ${fa.hpMax}`);

  // ── Case 7: serializeBuilding wire format
  console.log('[buildings] case 7: serializeBuilding wire format');
  const ser = serializeBuilding(wHeavy);
  const requiredFields = ['id', 'kind', 'layer', 'size', 'gridX', 'gridY',
    'px', 'py', 'owner', 'builderTier', 'hp', 'hpMax', 'color', 'buildAt', 'destroyedAt'];
  let missing = null;
  for (const f of requiredFields) {
    if (ser[f] === undefined) { missing = f; break; }
  }
  check(missing === null, 'serialize-fields', missing ? `missing ${missing}` : 'all present');
  check(ser.hp === '10000000000', 'serialize-hp-string', `got ${ser.hp}`);
  check(typeof ser.hp === 'string', 'serialize-hp-type', `got typeof ${typeof ser.hp}`);

  // ── Case 8: buildingCost — wall by tier
  console.log('[buildings] case 8: buildingCost — wall by tier');
  check(buildingCost('wall', 'scout') === 10000, 'cost-wall-scout', `got ${buildingCost('wall', 'scout')}`);
  check(buildingCost('wall', 'light') === 10000, 'cost-wall-light', `got ${buildingCost('wall', 'light')}`);
  check(buildingCost('wall', 'medium') === 10000000, 'cost-wall-medium', `got ${buildingCost('wall', 'medium')}`);
  check(buildingCost('wall', 'heavy') === 100000000000, 'cost-wall-heavy', `got ${buildingCost('wall', 'heavy')}`);

  // ── Case 9: buildingCost — door = ×10 wall
  console.log('[buildings] case 9: buildingCost — door = ×10 wall');
  check(buildingCost('door', 'scout') === 100000, 'cost-door-scout', `got ${buildingCost('door', 'scout')}`);
  check(buildingCost('door', 'heavy') === 1000000000000, 'cost-door-heavy', `got ${buildingCost('door', 'heavy')}`);

  // ── Case 10: buildingCost — fixed costs
  console.log('[buildings] case 10: buildingCost — fixed costs');
  check(buildingCost('spawn') === 100, 'cost-spawn', `got ${buildingCost('spawn')}`);
  check(buildingCost('key_flag') === 0, 'cost-key-flag', `got ${buildingCost('key_flag')}`);
  check(buildingCost('factory') === 1000, 'cost-factory', `got ${buildingCost('factory')}`);

  // ── Case 11: placeBuilding happy path — wall/scout
  console.log('[buildings] case 11: placeBuilding happy path — wall/scout');
  const p11 = makeScout('P11', 'pid-11', { uranium: 50000, plutonium: 0, thorium: 0 });
  const g11 = makeFakeGame(p11);
  p11._game = g11;
  const r11 = placeBuilding(g11, p11, 'wall', 50, 50);
  check(r11.ok === true, 'place-wall-ok', `got ${JSON.stringify(r11)}`);
  check(g11.buildings.length === 1, 'place-wall-count', `got ${g11.buildings.length}`);
  check(p11.inventory.uranium === 40000, 'place-wall-cost', `got ${p11.inventory.uranium}`);
  check(g11.buildings[0].hp === '1000', 'place-wall-hp', `got ${g11.buildings[0].hp}`);

  // ── Case 12: placeBuilding — insufficient resources
  console.log('[buildings] case 12: placeBuilding — insufficient resources');
  const p12 = makeScout('P12', 'pid-12', { uranium: 100, plutonium: 0, thorium: 0 });
  const g12 = makeFakeGame(p12);
  p12._game = g12;
  const r12 = placeBuilding(g12, p12, 'wall', 50, 50);
  check(r12.ok === false, 'place-wall-poor-reject', `got ${JSON.stringify(r12)}`);
  check(r12.reason === 'insufficient-resources', 'place-wall-poor-reason', `got ${r12.reason}`);
  check(g12.buildings.length === 0, 'place-wall-poor-count', `got ${g12.buildings.length}`);

  // ── Case 13: placeBuilding — bad cell
  console.log('[buildings] case 13: placeBuilding — bad cell (on a brick)');
  const p13 = makeScout('P13', 'pid-13', { uranium: 100000, plutonium: 0, thorium: 0 });
  const g13 = makeFakeGame(p13);
  p13._game = g13;
  const r13 = placeBuilding(g13, p13, 'wall', 10, 10);
  check(r13.ok === false, 'place-wall-brick-reject', `got ${JSON.stringify(r13)}`);
  check(r13.reason === 'cell-blocked', 'place-wall-brick-reason', `got ${r13.reason}`);
  const r13b = placeBuilding(g13, p13, 'wall', -1, 50);
  check(r13b.ok === false, 'place-wall-oob-reject', `got ${JSON.stringify(r13b)}`);

  // ── Case 14: Spawn uniqueness
  console.log('[buildings] case 14: placeBuilding — Spawn uniqueness');
  const p14 = makeScout('P14', 'pid-14', { uranium: 1000, plutonium: 0, thorium: 0 });
  const g14 = makeFakeGame(p14);
  p14._game = g14;
  const r14a = placeBuilding(g14, p14, 'spawn', 50, 50);
  check(r14a.ok === true, 'place-spawn-1', `got ${JSON.stringify(r14a)}`);
  check(g14.buildings.length === 1, 'spawn-1-count', `got ${g14.buildings.length}`);
  check(p14.spawnBuildingId === g14.buildings[0].id, 'spawn-1-id', `got ${p14.spawnBuildingId}`);
  const r14b = placeBuilding(g14, p14, 'spawn', 60, 60);
  check(r14b.ok === true, 'place-spawn-2', `got ${JSON.stringify(r14b)}`);
  check(g14.buildings.length === 1, 'spawn-2-count', `got ${g14.buildings.length}`);
  check(p14.spawnBuildingId === g14.buildings[0].id, 'spawn-2-id', `got ${p14.spawnBuildingId}`);
  check(g14.buildings[0].gridX === 60 && g14.buildings[0].gridY === 60, 'spawn-2-pos',
    `got (${g14.buildings[0].gridX}, ${g14.buildings[0].gridY})`);

  // ── Case 15: Key-Flag uniqueness
  console.log('[buildings] case 15: placeBuilding — Key-Flag uniqueness');
  const p15 = makeScout('P15', 'pid-15', { uranium: 0, plutonium: 0, thorium: 0 });
  const g15 = makeFakeGame(p15);
  p15._game = g15;
  const r15a = placeBuilding(g15, p15, 'key_flag', 30, 30);
  check(r15a.ok === true, 'place-kf-1', `got ${JSON.stringify(r15a)}`);
  check(g15.buildings.length === 1, 'kf-1-count', `got ${g15.buildings.length}`);
  const r15b = placeBuilding(g15, p15, 'key_flag', 50, 50);
  check(r15b.ok === true, 'place-kf-2', `got ${JSON.stringify(r15b)}`);
  check(g15.buildings.length === 1, 'kf-2-count', `got ${g15.buildings.length}`);
  check(g15.buildings[0].gridX === 50 && g15.buildings[0].gridY === 50, 'kf-2-pos',
    `got (${g15.buildings[0].gridX}, ${g15.buildings[0].gridY})`);
  check(p15.keyFlagBuildingId === g15.buildings[0].id, 'kf-2-id', `got ${p15.keyFlagBuildingId}`);

  // ── Case 16: damageBuilding BigInt math — overkill
  console.log('[buildings] case 16: damageBuilding BigInt math — overkill');
  const p16 = makeScout('P16', 'pid-16', { uranium: 10000, plutonium: 0, thorium: 0 });
  const g16 = makeFakeGame(p16);
  p16._game = g16;
  placeBuilding(g16, p16, 'wall', 50, 50);
  const w16 = g16.buildings[0];
  const r16 = damageBuilding(g16, w16, 50000);
  check(r16.dead === true, 'damage-overkill-dead', `got ${r16.dead}`);
  check(w16.hp === '0', 'damage-overkill-hp', `got ${w16.hp}`);

  // ── Case 17: damageBuilding BigInt math — 10B - 70
  console.log('[buildings] case 17: damageBuilding BigInt math — 10B - 70');
  const p17 = makeScout('P17', 'pid-17', { uranium: 1000000000000, plutonium: 0, thorium: 0 });
  p17.tier = 'heavy';
  const g17 = makeFakeGame(p17);
  p17._game = g17;
  placeBuilding(g17, p17, 'wall', 50, 50);
  const w17 = g17.buildings[0];
  check(w17.hp === '10000000000', '10B-init', `got ${w17.hp}`);
  const r17 = damageBuilding(g17, w17, 70);
  check(r17.dead === false, '10B-70-dead', `got ${r17.dead}`);
  check(w17.hp === '9999999930', '10B-70-hp', `got ${w17.hp}`);
  check((10000000000n - 70n) === 9999999930n, 'bigint-literal', 'BigInt math failed');

  // ── Case 18: damageBuilding dead emits BUILDING_DESTROY
  console.log('[buildings] case 18: damageBuilding dead emits BUILDING_DESTROY');
  const p18 = makeScout('P18', 'pid-18', { uranium: 10000, plutonium: 0, thorium: 0 });
  const g18 = makeFakeGame(p18);
  p18._game = g18;
  placeBuilding(g18, p18, 'wall', 50, 50);
  const w18 = g18.buildings[0];
  g18._events = [];
  damageBuilding(g18, w18, 99999);
  const events = g18._events;
  const destroyEv = events.find(e => e.t === EV.BUILDING_DESTROY);
  check(!!destroyEv, 'destroy-event-emitted', `events: ${JSON.stringify(events.map(e => e.t))}`);
  check(destroyEv && destroyEv.kind === 'wall', 'destroy-event-kind',
    `got ${destroyEv && destroyEv.kind}`);

  // ── Case 19: removeBuilding clears
  console.log('[buildings] case 19: removeBuilding clears from game + player');
  const p19 = makeScout('P19', 'pid-19', { uranium: 1000, plutonium: 0, thorium: 0 });
  const g19 = makeFakeGame(p19);
  p19._game = g19;
  placeBuilding(g19, p19, 'spawn', 50, 50);
  const w19 = g19.buildings[0];
  const removed = removeBuilding(g19, w19);
  check(removed === true, 'remove-ok', `got ${removed}`);
  check(g19.buildings.length === 0, 'remove-from-game', `got ${g19.buildings.length}`);
  check(!p19.buildings.has(w19.id), 'remove-from-player-map', `still has ${w19.id}`);
  check(p19.spawnBuildingId === null, 'remove-clears-spawn-id', `got ${p19.spawnBuildingId}`);

  // ── Case 20: isBuildingBlocking per kind
  // v0.3.0-pre22: factory moved to L3 → now blocks movement.
  console.log('[buildings] case 20: isBuildingBlocking per kind');
  check(isBuildingBlocking(makeBuilding('wall', 0, 0, 1, 'scout')) === true, 'block-wall', 'wall should block');
  check(isBuildingBlocking(makeBuilding('door', 0, 0, 1, 'scout')) === true, 'block-door', 'door should block');
  check(isBuildingBlocking(makeBuilding('spawn', 0, 0, 1, 'scout')) === false, 'block-spawn', 'spawn should not block');
  check(isBuildingBlocking(makeBuilding('key_flag', 0, 0, 1, 'scout')) === false, 'block-kf', 'key_flag should not block');
  check(isBuildingBlocking(makeBuilding('factory', 0, 0, 1, 'scout')) === true, 'block-factory', 'factory should now block (L3 in pre22)');

  // ── Case 21: canBuildOnCell on ground
  console.log('[buildings] case 21: canBuildOnCell on ground');
  const m21 = miniMap();
  check(canBuildOnCell(m21, 0, 0, 1) === true, 'can-build-ground-0-0', 'expected true');
  check(canBuildOnCell(m21, 50, 50, 3) === true, 'can-build-ground-50-50-3x3', 'expected true');

  // ── Case 22: canBuildOnCell on brick
  console.log('[buildings] case 22: canBuildOnCell on brick');
  check(canBuildOnCell(m21, 10, 10, 1) === false, 'can-build-brick', 'expected false');
  check(canBuildOnCell(m21, 9, 9, 3) === false, 'can-build-brick-in-3x3', 'expected false');

  // ── Case 23: canBuildOnCell on water
  console.log('[buildings] case 23: canBuildOnCell on water');
  // v0.3.0-pre32: clone the singleton tiles before mutation so test 47
  // (placeBuilding 'teleport' at (20, 20)) isn't blocked by leftover
  // water. Tests run sequentially; without cloning, m23's water at
  // (20, 20) would persist into the shared singleton and reject the
  // teleport placement in case 47.
  const m23base = miniMap();
  const m23 = { ...m23base, tiles: new Uint32Array(m23base.tiles) };
  m23.tiles[20 * TILES_X + 20] = 3;
  check(canBuildOnCell(m23, 20, 20, 1) === false, 'can-build-water', 'expected false');

  // ── Case 24: isCellBuildable overlap detection
  console.log('[buildings] case 24: isCellBuildable — overlap');
  const p24 = makeScout('P24', 'pid-24', { uranium: 100000, plutonium: 0, thorium: 0 });
  const g24 = makeFakeGame(p24);
  p24._game = g24;
  placeBuilding(g24, p24, 'wall', 50, 50);
  const r24 = placeBuilding(g24, p24, 'wall', 50, 50);
  check(r24.ok === false, 'overlap-reject', `got ${JSON.stringify(r24)}`);
  check(r24.reason === 'cell-blocked', 'overlap-reason', `got ${r24.reason}`);
  const r24b = placeBuilding(g24, p24, 'wall', 51, 50);
  check(r24b.ok === true, 'adjacent-ok', `got ${JSON.stringify(r24b)}`);

  // ── Case 25: bulletsVsBuildings
  console.log('[buildings] case 25: bulletsVsBuildings — wall damaged');
  const p25 = makeScout('P25', 'pid-25', { uranium: 100000, plutonium: 0, thorium: 0 });
  const g25 = makeFakeGame(p25);
  p25._game = g25;
  placeBuilding(g25, p25, 'wall', 50, 50);
  const w25 = g25.buildings[0];
  // Bullet at the wall center (1616, 1616) — inside the wall rect (1600..1632).
  g25.bullets.push({
    id: 1, x: 1616, y: 1616, vx: 0, vy: 0, dmg: 100, hp: 2, maxHp: 2, owner: p25.id,
  });
  bulletsVsBuildings(g25);
  check(w25.hp === '900', 'bullet-damages-wall', `got ${w25.hp}`);
  check(g25.bullets.length === 1, 'bullet-survives', `bullets: ${g25.bullets.length}`);
  check(g25.bullets[0].hp === 1, 'bullet-hp-decreased', `got ${g25.bullets[0].hp}`);

  // ── Case 26: isValidKind
  console.log('[buildings] case 26: isValidKind');
  for (const k of ['wall', 'door', 'spawn', 'key_flag', 'factory']) {
    check(isValidKind(k) === true, `valid-kind-${k}`, `expected true for ${k}`);
  }
  check(isValidKind('foo') === false, 'invalid-kind-foo', 'expected false');
  check(isValidKind('') === false, 'invalid-kind-empty', 'expected false');

  // ── Case 27: BigInt literal integration
  console.log('[buildings] case 27: BigInt literal integration');
  check(10000000000n - 70n === 9999999930n, 'bigint-heavy-damage', '10B - 70 should equal 9999999930');
  check(10000000000n - 1n === 9999999999n, 'bigint-heavy-minus1', '10B - 1 should equal 9999999999');
  check((10000000000n).toString() === '10000000000', 'bigint-tostring', 'toString should preserve digits');

  // ── Case 28: snapshotBuildings
  console.log('[buildings] case 28: snapshotBuildings — filters destroyed');
  const p28 = makeScout('P28', 'pid-28', { uranium: 100000, plutonium: 0, thorium: 0 });
  const g28 = makeFakeGame(p28);
  p28._game = g28;
  placeBuilding(g28, p28, 'wall', 50, 50);
  placeBuilding(g28, p28, 'wall', 51, 50);
  const all = snapshotBuildings(g28);
  check(all.length === 2, 'snap-all', `got ${all.length}`);
  removeBuilding(g28, g28.buildings[0]);
  const after = snapshotBuildings(g28);
  check(after.length === 1, 'snap-after-remove', `got ${after.length}`);

  // ── Case 29: buildingDef
  console.log('[buildings] case 29: buildingDef — per kind metadata');
  const defWall = buildingDef('wall');
  check(defWall.layer === 1, 'def-wall-layer', 'wall layer=1');
  check(defWall.size === 1, 'def-wall-size', 'wall size=1');
  const defKf = buildingDef('key_flag');
  check(defKf.size === 3, 'def-kf-size', 'kf size=3');
  check(buildingDef('unknown') === null, 'def-unknown-null', 'expected null');

  // ── Case 30: BUILDING_KINDS
  console.log('[buildings] case 30: BUILDING_KINDS — 10 entries (Phase 4a + 4b)');
  check(BUILDING_KINDS.length === 10, 'kinds-count', `got ${BUILDING_KINDS.length}`);

  // ── Case 31: consumeResourcesForBuild
  console.log('[buildings] case 31: consumeResourcesForBuild — U→P→T order');
  const pc = makeScout('PC', 'pid-c', { uranium: 5, plutonium: 5, thorium: 5 });
  const ok1 = consumeResourcesForBuild(pc, 3);
  check(ok1 === true, 'consume-3-ok', `got ${ok1}`);
  check(pc.inventory.uranium === 2, 'consume-3-u', `got ${pc.inventory.uranium}`);
  const ok2 = consumeResourcesForBuild(pc, 100);
  check(ok2 === false, 'consume-100-fail', `got ${ok2}`);
  // 7 left (2u + 5p) — can take 7
  const ok3 = consumeResourcesForBuild(pc, 7);
  check(ok3 === true, 'consume-7-ok', `got ${ok3}`);
  check(pc.inventory.uranium === 0 && pc.inventory.plutonium === 0 && pc.inventory.thorium === 5,
    'consume-7-drained', `u=${pc.inventory.uranium} p=${pc.inventory.plutonium} t=${pc.inventory.thorium}`);

  // ── Case 32: buildSnapshot integration (server-side smoke)
  console.log('[buildings] case 32: buildSnapshot includes buildings[]');
  // We don't have a real Game() here, but we can verify Game() builds
  // work (the game.js test path).
  const { Game } = require('../src/game');
  const gg = new Game();
  gg.init();
  const snap = gg.buildSnapshot();
  check(Array.isArray(snap.buildings), 'snap-has-buildings', `got ${typeof snap.buildings}`);
  // v0.3.0-pre25: chromodynamics — init() now spawns the 4 corner
  // wall rings + 3 yellow + 3 purple central outposts (60+ system
  // walls total). Check the count is non-zero (i.e. the spawn
  // ran) and that they're all system walls.
  check(snap.buildings.length > 0, 'snap-has-system-walls', `got ${snap.buildings.length}`);
  const systemCount = snap.buildings.filter(b => b.systemWall).length;
  check(systemCount > 0, 'snap-system-walls-flagged',
    `got systemCount=${systemCount}`);

  // ════════════════════════════════════════════════════════════════════
  // Phase 4b: 5 tick-driven building kinds (TZ v0.6 §6.1).
  // ════════════════════════════════════════════════════════════════════

  // ── Case 33: makeBuilding — conveyor (direction default 'N')
  console.log('[buildings] case 33: makeBuilding — conveyor (default direction N)');
  const c33 = makeBuilding('conveyor', 40, 40, 1, 'scout');
  check(c33.kind === 'conveyor', 'cv-kind', `got ${c33.kind}`);
  check(c33.size === 1, 'cv-size', `got ${c33.size}`);
  check(c33.layer === 0, 'cv-layer', `got ${c33.layer}`);
  check(c33.hp === '1' && c33.hpMax === '1', 'cv-hp', `hp=${c33.hp} hpMax=${c33.hpMax}`);
  check(c33.conveyorDirection === 'N', 'cv-default-dir-N', `got ${c33.conveyorDirection}`);
  // Serialised form should expose conveyorDirection
  const serC = serializeBuilding(c33);
  check(serC.conveyorDirection === 'N', 'cv-serialise-dir', `got ${serC.conveyorDirection}`);
  // Custom direction
  const c33b = makeBuilding('conveyor', 41, 41, 1, 'scout', { conveyorDirection: 'E' });
  check(c33b.conveyorDirection === 'E', 'cv-custom-dir-E', `got ${c33b.conveyorDirection}`);

  // ── Case 34: makeBuilding — gun (BigInt hp = GUN_HP)
  console.log('[buildings] case 34: makeBuilding — gun (BigInt hp)');
  const g34 = makeBuilding('gun', 50, 50, 1, 'scout');
  check(g34.kind === 'gun', 'gun-kind', `got ${g34.kind}`);
  check(g34.size === 1, 'gun-size', `got ${g34.size}`);
  check(g34.layer === 1, 'gun-layer', `got ${g34.layer}`);
  check(g34.hp === GUN_HP, 'gun-hp-GUN_HP', `got ${g34.hp} expected ${GUN_HP}`);
  check(g34.hpMax === GUN_HP, 'gun-hpMax-GUN_HP', `got ${g34.hpMax}`);
  check(g34.lastFireAt === 0, 'gun-initial-lastFireAt', `got ${g34.lastFireAt}`);

  // ── Case 35: makeBuilding — mine (BigInt hp = MINE_HP)
  console.log('[buildings] case 35: makeBuilding — mine (BigInt hp)');
  const m35 = makeBuilding('mine', 60, 60, 1, 'scout');
  check(m35.kind === 'mine', 'mine-kind', `got ${m35.kind}`);
  check(m35.size === 2, 'mine-size-2x2', `got ${m35.size}`);
  check(m35.layer === 1, 'mine-layer', `got ${m35.layer}`);
  check(m35.hp === MINE_HP, 'mine-hp-MINE_HP', `got ${m35.hp} expected ${MINE_HP}`);
  check(m35.hpMax === MINE_HP, 'mine-hpMax-MINE_HP', `got ${m35.hpMax}`);
  check(m35.lastIncomeAt === 0, 'mine-initial-lastIncomeAt', `got ${m35.lastIncomeAt}`);

  // ── Case 36: makeBuilding — teleport + bot_factory
  console.log('[buildings] case 36: makeBuilding — teleport + bot_factory');
  const t36 = makeBuilding('teleport', 30, 30, 1, 'scout');
  check(t36.kind === 'teleport', 'tp-kind', `got ${t36.kind}`);
  check(t36.size === 1, 'tp-size', `got ${t36.size}`);
  check(t36.layer === 0, 'tp-layer', `got ${t36.layer}`);
  const bf36 = makeBuilding('bot_factory', 70, 70, 1, 'scout');
  check(bf36.kind === 'bot_factory', 'bf-kind', `got ${bf36.kind}`);
  check(bf36.size === 3, 'bf-size-3x3', `got ${bf36.size}`);
  check(bf36.layer === 1, 'bf-layer', `got ${bf36.layer}`);
  // v0.3.0-pre22: bot_factory now has real HP (BOT_FACTORY_HP='1000'),
  // not the legacy indestructible '1'.
  check(bf36.hp === '1000', 'bf-hp-1000', `got ${bf36.hp}`);
  check(bf36.hpMax === '1000', 'bf-hpMax-1000', `got ${bf36.hpMax}`);
  check(bf36.lastBotAt === 0, 'bf-initial-lastBotAt', `got ${bf36.lastBotAt}`);

  // ── Case 37: placeBuilding conveyor — 50 res, layer 0
  console.log('[buildings] case 37: placeBuilding — conveyor (50 res)');
  const p37 = makeScout('P37', 'pid-37', { uranium: 100, plutonium: 0, thorium: 0 });
  const g37 = makeFakeGame(p37);
  p37._game = g37;
  const r37 = placeBuilding(g37, p37, 'conveyor', 50, 50);
  check(r37.ok === true, 'cv-place-ok', `got ${JSON.stringify(r37)}`);
  check(g37.buildings.length === 1, 'cv-place-count', `got ${g37.buildings.length}`);
  check(p37.inventory.uranium === 50, 'cv-place-cost-50', `got ${p37.inventory.uranium}`);
  check(g37.buildings[0].layer === 0, 'cv-place-layer', `got ${g37.buildings[0].layer}`);

  // ── Case 38: placeBuilding teleport — 200 res, layer 0
  console.log('[buildings] case 38: placeBuilding — teleport (200 res)');
  const p38 = makeScout('P38', 'pid-38', { uranium: 200, plutonium: 0, thorium: 0 });
  const g38 = makeFakeGame(p38);
  p38._game = g38;
  const r38 = placeBuilding(g38, p38, 'teleport', 50, 50);
  check(r38.ok === true, 'tp-place-ok', `got ${JSON.stringify(r38)}`);
  check(p38.inventory.uranium === 0, 'tp-place-cost-200', `got ${p38.inventory.uranium}`);
  check(g38.buildings[0].layer === 0, 'tp-place-layer', `got ${g38.buildings[0].layer}`);

  // ── Case 39: placeBuilding gun — 500 res, BigInt hp
  console.log('[buildings] case 39: placeBuilding — gun (500 res, BigInt hp)');
  const p39 = makeScout('P39', 'pid-39', { uranium: 500, plutonium: 0, thorium: 0 });
  const g39 = makeFakeGame(p39);
  p39._game = g39;
  const r39 = placeBuilding(g39, p39, 'gun', 50, 50);
  check(r39.ok === true, 'gun-place-ok', `got ${JSON.stringify(r39)}`);
  check(p39.inventory.uranium === 0, 'gun-place-cost-500', `got ${p39.inventory.uranium}`);
  check(g39.buildings[0].hp === GUN_HP, 'gun-place-hp', `got ${g39.buildings[0].hp}`);

  // ── Case 40: placeBuilding mine — 2000 res, 2×2 footprint
  console.log('[buildings] case 40: placeBuilding — mine (2000 res, 2×2)');
  const p40 = makeScout('P40', 'pid-40', { uranium: 2000, plutonium: 0, thorium: 0 });
  const g40 = makeFakeGame(p40);
  p40._game = g40;
  const r40 = placeBuilding(g40, p40, 'mine', 50, 50);
  check(r40.ok === true, 'mine-place-ok', `got ${JSON.stringify(r40)}`);
  check(p40.inventory.uranium === 0, 'mine-place-cost-2000', `got ${p40.inventory.uranium}`);
  check(g40.buildings[0].size === 2, 'mine-place-size-2x2', `got ${g40.buildings[0].size}`);

  // ── Case 41: placeBuilding bot_factory — 10000 res, 3×3 footprint
  console.log('[buildings] case 41: placeBuilding — bot_factory (10000 res, 3×3)');
  const p41 = makeScout('P41', 'pid-41', { uranium: 10000, plutonium: 0, thorium: 0 });
  const g41 = makeFakeGame(p41);
  p41._game = g41;
  const r41 = placeBuilding(g41, p41, 'bot_factory', 50, 50);
  check(r41.ok === true, 'bf-place-ok', `got ${JSON.stringify(r41)}`);
  check(p41.inventory.uranium === 0, 'bf-place-cost-10000', `got ${p41.inventory.uranium}`);
  check(g41.buildings[0].size === 3, 'bf-place-size-3x3', `got ${g41.buildings[0].size}`);

  // ── Case 42: placeBuilding 4b — insufficient resources
  console.log('[buildings] case 42: placeBuilding 4b — insufficient resources');
  const p42 = makeScout('P42', 'pid-42', { uranium: 49, plutonium: 0, thorium: 0 });
  const g42 = makeFakeGame(p42);
  p42._game = g42;
  const r42a = placeBuilding(g42, p42, 'conveyor', 60, 60);
  check(r42a.ok === false && r42a.reason === 'insufficient-resources', 'cv-poor',
    `got ${JSON.stringify(r42a)}`);
  const r42b = placeBuilding(g42, p42, 'bot_factory', 70, 70);
  check(r42b.ok === false && r42b.reason === 'insufficient-resources', 'bf-poor',
    `got ${JSON.stringify(r42b)}`);

  // ── Case 43: isBuildingBlocking 4b
  console.log('[buildings] case 43: isBuildingBlocking 4b — layer mapping');
  check(isBuildingBlocking(makeBuilding('conveyor', 0, 0, 1, 'scout')) === false, 'cv-not-block',
    'conveyor should not block');
  check(isBuildingBlocking(makeBuilding('teleport', 0, 0, 1, 'scout')) === false, 'tp-not-block',
    'teleport should not block');
  check(isBuildingBlocking(makeBuilding('gun', 0, 0, 1, 'scout')) === true, 'gun-blocks',
    'gun should block');
  check(isBuildingBlocking(makeBuilding('mine', 0, 0, 1, 'scout')) === true, 'mine-blocks',
    'mine should block');
  check(isBuildingBlocking(makeBuilding('bot_factory', 0, 0, 1, 'scout')) === true, 'bf-blocks',
    'bot_factory should block');

  // ── Case 44: conveyor tick — applies velocity impulse to player on cell
  // Smooth-movement model: the conveyor adds to p.vx / p.vy (not the legacy
  // cellAccum). Default direction is 'N' (dy=-1), and CONVEYOR_PUSH_CELLS_PER_SEC
  // * GRID = 4 * 32 = 128 px/sec → p.vy should drop to -128 after a 1 s tick.
  console.log('[buildings] case 44: conveyor tick — velocity impulse on cell');
  const p44 = makeScout('P44', 'pid-44', { uranium: 100, plutonium: 0, thorium: 0 });
  p44.gridX = 30; p44.gridY = 30; p44.px = 30 * GRID + GRID; p44.py = 30 * GRID + GRID;
  p44.x = p44.px; p44.y = p44.py; p44.vx = 0; p44.vy = 0;
  const g44 = makeFakeGame(p44);
  p44._game = g44;
  placeBuilding(g44, p44, 'conveyor', 30, 30);
  const applied = tickConveyors(g44, 1.0);  // 1 second dt
  check(applied === 1, 'cv-impulse-applied-1', `got ${applied}`);
  // Direction 'N' → (dx=0, dy=-1). Expected impulse on vy:
  //   p.vy = 0 + (-1) * CONVEYOR_PUSH_CELLS_PER_SEC * GRID = -128.
  const expectedImpulse = -CONVEYOR_PUSH_CELLS_PER_SEC * GRID;
  check(Math.abs(p44.vy - expectedImpulse) < 0.001, 'cv-impulse-vy',
    `vy=${p44.vy} expected ${expectedImpulse}`);
  check(p44.vx === 0, 'cv-impulse-vx-unchanged', `vx=${p44.vx}`);

  // ── Case 45: conveyor tick — no impulse when no player on cell
  console.log('[buildings] case 45: conveyor tick — no impulse off cell');
  const p45 = makeScout('P45', 'pid-45', { uranium: 100, plutonium: 0, thorium: 0 });
  p45.gridX = 30; p45.gridY = 30; p45.px = 30 * GRID + GRID; p45.py = 30 * GRID + GRID;
  p45.x = p45.px; p45.y = p45.py; p45.vx = 0; p45.vy = 0;
  const g45 = makeFakeGame(p45);
  p45._game = g45;
  placeBuilding(g45, p45, 'conveyor', 50, 50);  // conveyor far away
  const applied45 = tickConveyors(g45, 1.0);
  check(applied45 === 0, 'cv-no-impulse', `got ${applied45}`);
  check(p45.vx === 0 && p45.vy === 0, 'cv-velocity-unchanged',
    `vx=${p45.vx} vy=${p45.vy}`);

  // ── Case 46: teleport tick — no warp with < 2 teleports
  console.log('[buildings] case 46: teleport tick — no warp with 0 or 1 teleport');
  const p46 = makeScout('P46', 'pid-46', { uranium: 200, plutonium: 0, thorium: 0 });
  p46.gridX = 20; p46.gridY = 20; p46.px = 20 * GRID + GRID; p46.py = 20 * GRID + GRID;
  p46.x = p46.px; p46.y = p46.py;
  const g46 = makeFakeGame(p46);
  p46._game = g46;
  placeBuilding(g46, p46, 'teleport', 20, 20);
  const warped46 = tickTeleports(g46);
  check(warped46 === 0, 'tp-no-warp-1', `got ${warped46}`);

  // ── Case 47: teleport tick — warp between paired teleports
  console.log('[buildings] case 47: teleport tick — warp on paired teleports');
  const p47 = makeScout('P47', 'pid-47', { uranium: 500, plutonium: 0, thorium: 0 });
  p47.gridX = 20; p47.gridY = 20; p47.px = 20 * GRID + GRID; p47.py = 20 * GRID + GRID;
  p47.x = p47.px; p47.y = p47.py; p47.vx = 0; p47.vy = 0;
  p47.teleportCooldownAt = 0; p47.lastCombatAt = 0;
  const g47 = makeFakeGame(p47);
  p47._game = g47;
  placeBuilding(g47, p47, 'teleport', 20, 20);
  placeBuilding(g47, p47, 'teleport', 50, 50);
  const warped47 = tickTeleports(g47);
  check(warped47 === 1, 'tp-warp-1', `got ${warped47}`);
  check(p47.gridX === 50 && p47.gridY === 50, 'tp-warp-pos',
    `got (${p47.gridX}, ${p47.gridY}) expected (50, 50)`);
  // Cooldown should be set
  check(p47.teleportCooldownAt > 0, 'tp-cooldown-set', `got ${p47.teleportCooldownAt}`);

  // ── Case 48: teleport tick — cooldown blocks re-warp
  console.log('[buildings] case 48: teleport tick — cooldown blocks re-warp');
  const p48 = makeScout('P48', 'pid-48', { uranium: 500, plutonium: 0, thorium: 0 });
  // Place the player on the SECOND teleport, so the warp would go back
  // to the first one. Cooldown is set, so warp is blocked.
  p48.gridX = 50; p48.gridY = 50; p48.px = 50 * GRID + GRID; p48.py = 50 * GRID + GRID;
  p48.x = p48.px; p48.y = p48.py; p48.vx = 0; p48.vy = 0;
  p48.teleportCooldownAt = Date.now() + TELEPORT_COOLDOWN_MS;  // future
  p48.lastCombatAt = 0;
  const g48 = makeFakeGame(p48);
  p48._game = g48;
  placeBuilding(g48, p48, 'teleport', 20, 20);
  placeBuilding(g48, p48, 'teleport', 50, 50);
  const warped48 = tickTeleports(g48);
  check(warped48 === 0, 'tp-cd-blocks', `got ${warped48}`);
  check(p48.gridX === 50 && p48.gridY === 50, 'tp-cd-pos-unchanged',
    `got (${p48.gridX}, ${p48.gridY})`);

  // ── Case 49: teleport tick — combat lock blocks warp
  console.log('[buildings] case 49: teleport tick — combat lock blocks warp');
  const p49 = makeScout('P49', 'pid-49', { uranium: 500, plutonium: 0, thorium: 0 });
  p49.gridX = 20; p49.gridY = 20; p49.px = 20 * GRID + GRID; p49.py = 20 * GRID + GRID;
  p49.x = p49.px; p49.y = p49.py; p49.vx = 0; p49.vy = 0;
  p49.teleportCooldownAt = 0;
  p49.lastCombatAt = Date.now() - 100;  // 100ms ago — within lock
  const g49 = makeFakeGame(p49);
  p49._game = g49;
  placeBuilding(g49, p49, 'teleport', 20, 20);
  placeBuilding(g49, p49, 'teleport', 50, 50);
  const warped49 = tickTeleports(g49);
  check(warped49 === 0, 'tp-combat-blocks', `got ${warped49}`);
  check(p49.gridX === 20 && p49.gridY === 20, 'tp-combat-pos-unchanged',
    `got (${p49.gridX}, ${p49.gridY})`);

  // ── Case 50: gun tick — fires bullet at enemy in range
  console.log('[buildings] case 50: gun tick — fires at enemy in range');
  const p50 = makeScout('P50', 'pid-50', { uranium: 500, plutonium: 0, thorium: 0 });
  const enemy = makeScout('E50', 'pid-e50', { uranium: 0, plutonium: 0, thorium: 0 });
  // Position enemy within GUN_RANGE_CELLS cells of the gun.
  // Gun is at (50, 50) → center (1616, 1616). Enemy at gridX=52 → center (1696, 1616).
  enemy.gridX = 52; enemy.gridY = 50; enemy.px = 52 * GRID + GRID; enemy.py = 50 * GRID + GRID;
  enemy.x = enemy.px; enemy.y = enemy.py;
  const g50 = makeFakeGame(p50);
  p50._game = g50;
  g50.players.set(enemy.id, enemy);
  placeBuilding(g50, p50, 'gun', 50, 50);
  const gun = g50.buildings[0];
  // Backdate the gun's lastFireAt so the cooldown has elapsed.
  gun.lastFireAt = Date.now() - GUN_FIRE_INTERVAL_MS - 10;
  const beforeBullets = g50.bullets.length;
  const fired50 = tickGuns(g50);
  check(fired50 === 1, 'gun-fires-1', `got ${fired50}`);
  check(g50.bullets.length === beforeBullets + 1, 'gun-bullet-pushed',
    `got ${g50.bullets.length} (was ${beforeBullets})`);
  const bul = g50.bullets[g50.bullets.length - 1];
  check(bul.dmg === GUN_BULLET_DMG, 'gun-bullet-dmg', `got ${bul.dmg}`);
  check(bul.owner === gun.id, 'gun-bullet-owner-is-building', `got ${bul.owner}`);

  // ── Case 51: gun tick — does NOT fire when cooldown not elapsed
  console.log('[buildings] case 51: gun tick — cooldown gates fire');
  const p51 = makeScout('P51', 'pid-51', { uranium: 500, plutonium: 0, thorium: 0 });
  const enemy2 = makeScout('E51', 'pid-e51', { uranium: 0, plutonium: 0, thorium: 0 });
  enemy2.gridX = 52; enemy2.gridY = 50; enemy2.px = 52 * GRID + GRID; enemy2.py = 50 * GRID + GRID;
  enemy2.x = enemy2.px; enemy2.y = enemy2.py;
  const g51 = makeFakeGame(p51);
  p51._game = g51;
  g51.players.set(enemy2.id, enemy2);
  placeBuilding(g51, p51, 'gun', 50, 50);
  // lastFireAt = Date.now() (just fired) → cooldown NOT elapsed
  g51.buildings[0].lastFireAt = Date.now();
  const fired51 = tickGuns(g51);
  check(fired51 === 0, 'gun-no-fire-cd', `got ${fired51}`);

  // ── Case 52: mine tick — adds 1 res to owner after interval
  // v0.3.0-pre25: chromodynamics — mine now drops a CRYSTAL
  // (mass=100, angle=mine color) instead of incrementing the
  // owner's U/P/T inventory. The drop lands in an adjacent cell
  // (N/E/S/W) and the spawned item is on game.items. The
  // emitted event carries amount=100.
  console.log('[buildings] case 52: mine tick — drops crystal after interval');
  const p52 = makeScout('P52', 'pid-52', { uranium: 2000, plutonium: 0, thorium: 0 });
  const g52 = makeFakeGame(p52);
  p52._game = g52;
  placeBuilding(g52, p52, 'mine', 50, 50);
  // Backdate lastSpawnAt so the interval has elapsed.
  g52.buildings[0].lastSpawnAt = Date.now() - MINE_DROP_INTERVAL_MS - 10;
  const generated52 = tickMines4b(g52);
  check(generated52 === 1, 'mine-generated-1', `got ${generated52}`);
  // v0.3.0-pre25: a crystal item was pushed onto game.items.
  const crystals = (g52.items || []).filter(it => it.type === 'crystal');
  check(crystals.length >= 1, 'mine-crystal-dropped',
    `crystals=${crystals.length}`);
  check(crystals[0] && crystals[0].mass === 100, 'mine-crystal-mass-100',
    `got mass=${crystals[0] && crystals[0].mass}`);
  // Event should be emitted
  const ev52 = (g52._events || []).find(e => e.t === EV.RESOURCE_GENERATED);
  check(!!ev52, 'mine-event-emitted', `events: ${JSON.stringify((g52._events || []).map(e => e.t))}`);
  check(ev52 && ev52.amount === 100, 'mine-event-amount',
    `got ${ev52 && ev52.amount}`);

  // ── Case 53: mine tick — no income before interval
  console.log('[buildings] case 53: mine tick — no income before interval');
  const p53 = makeScout('P53', 'pid-53', { uranium: 2000, plutonium: 0, thorium: 0 });
  const g53 = makeFakeGame(p53);
  p53._game = g53;
  placeBuilding(g53, p53, 'mine', 50, 50);
  // Set lastSpawnAt to "now + half interval" so the next tick is
  // still within the wait window. (lastSpawnAt=0 would trigger
  // immediately because Date.now() is huge — see makeBuilding init.)
  g53.buildings[0].lastSpawnAt = Date.now() + (MINE_DROP_INTERVAL_MS / 2);
  const generated53 = tickMines4b(g53);
  check(generated53 === 0, 'mine-no-income-yet', `got ${generated53}`);
  check(p53.inventory.uranium === 0, 'mine-inv-unchanged', `got ${p53.inventory.uranium}`);

  // ── Case 54: bot-factory tick — spawns bot for owner
  console.log('[buildings] case 54: bot-factory tick — spawns bot');
  const p54 = makeScout('P54', 'pid-54', { uranium: 10000, plutonium: 0, thorium: 0 });
  const g54 = makeFakeGame(p54);
  p54._game = g54;
  placeBuilding(g54, p54, 'bot_factory', 50, 50);
  // Backdate lastBotAt
  g54.buildings[0].lastBotAt = Date.now() - BOT_FACTORY_SPAWN_INTERVAL_MS - 10;
  const playersBefore = g54.players.size;
  const spawned54 = tickBotFactories(g54);
  check(spawned54 === 1, 'bf-spawned-1', `got ${spawned54}`);
  check(g54.players.size === playersBefore + 1, 'bf-player-added',
    `got ${g54.players.size} (was ${playersBefore})`);
  // Check the new bot has ownerId = p54.id
  let newBot = null;
  for (const pl of g54.players.values()) {
    if (pl.id !== p54.id) newBot = pl;
  }
  check(!!newBot, 'bf-bot-exists', 'no new bot found');
  check(newBot && newBot.bot === true, 'bf-is-bot', `got ${newBot && newBot.bot}`);
  check(newBot && newBot.ownerId === p54.id, 'bf-ownerId',
    `got ${newBot && newBot.ownerId}`);
  // Event should be emitted
  const ev54 = (g54._events || []).find(e => e.t === EV.BOT_SPAWN);
  check(!!ev54, 'bf-event-emitted', `events: ${JSON.stringify((g54._events || []).map(e => e.t))}`);

  // ── Case 55: bot-factory tick — respects soft cap
  console.log('[buildings] case 55: bot-factory tick — soft cap');
  const p55 = makeScout('P55', 'pid-55', { uranium: 10000, plutonium: 0, thorium: 0 });
  const g55 = makeFakeGame(p55);
  p55._game = g55;
  placeBuilding(g55, p55, 'bot_factory', 50, 50);
  // Pre-fill the cap with MAX_BOT_FACTORY_BOTS_PER_OWNER owned bots.
  for (let i = 0; i < MAX_BOT_FACTORY_BOTS_PER_OWNER; i++) {
    const fake = makePlayer(`FakeBot${i}`, null);
    fake.bot = true; fake.ownerId = p55.id;
    g55.players.set(fake.id, fake);
    addOwnedBot(p55, fake.id);
  }
  g55.buildings[0].lastBotAt = Date.now() - BOT_FACTORY_SPAWN_INTERVAL_MS - 10;
  const spawned55 = tickBotFactories(g55);
  check(spawned55 === 0, 'bf-cap-blocks', `got ${spawned55}`);

  // ── Case 56: isValidKind 4b — 5 new kinds
  console.log('[buildings] case 56: isValidKind 4b — 5 new kinds');
  for (const k of ['conveyor', 'teleport', 'gun', 'mine', 'bot_factory']) {
    check(isValidKind(k) === true, `valid-4b-${k}`, `expected true for ${k}`);
  }

  // ── Case 57: BUILDING_KINDS 4b — total 10 entries
  console.log('[buildings] case 57: BUILDING_KINDS — total 10');
  check(BUILDING_KINDS.length === 10, 'kinds-total-10', `got ${BUILDING_KINDS.length}`);
  for (const k of ['conveyor', 'teleport', 'gun', 'mine', 'bot_factory']) {
    check(BUILDING_KINDS.indexOf(k) >= 0, `kinds-has-${k}`, `missing ${k}`);
  }

  // ── Case 58: damageBuilding 4b — gun hp=500
  console.log('[buildings] case 58: damageBuilding 4b — gun dies at 0');
  const p58 = makeScout('P58', 'pid-58', { uranium: 1000, plutonium: 0, thorium: 0 });
  const g58 = makeFakeGame(p58);
  p58._game = g58;
  placeBuilding(g58, p58, 'gun', 50, 50);
  const gun58 = g58.buildings[0];
  check(gun58.hp === '500', 'gun-hp-500', `got ${gun58.hp}`);
  const r58a = damageBuilding(g58, gun58, 200);
  check(r58a.dead === false, 'gun-200-not-dead', `got ${r58a.dead}`);
  check(gun58.hp === '300', 'gun-hp-300', `got ${gun58.hp}`);
  const r58b = damageBuilding(g58, gun58, 1000);
  check(r58b.dead === true, 'gun-overkill-dead', `got ${r58b.dead}`);
  check(gun58.hp === '0', 'gun-hp-0', `got ${gun58.hp}`);

  // ── Case 59: damageBuilding 4b — mine hp=1000
  console.log('[buildings] case 59: damageBuilding 4b — mine dies at 0');
  const p59 = makeScout('P59', 'pid-59', { uranium: 2000, plutonium: 0, thorium: 0 });
  const g59 = makeFakeGame(p59);
  p59._game = g59;
  placeBuilding(g59, p59, 'mine', 50, 50);
  const mine59 = g59.buildings[0];
  check(mine59.hp === '1000', 'mine-hp-1000', `got ${mine59.hp}`);
  const r59 = damageBuilding(g59, mine59, 1000);
  check(r59.dead === true, 'mine-1000-dead', `got ${r59.dead}`);
  check(mine59.hp === '0', 'mine-hp-0', `got ${mine59.hp}`);

  console.log(exitCode === 0 ? 'BUILDINGS OK' : 'BUILDINGS FAIL');
  process.exit(exitCode);
}

main();
