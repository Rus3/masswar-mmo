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
const {
  TILE, GRID, TILES_X, TILES_Y,
  TANK_TIER_WALL_HPMAX, BUILDING_COST_PER_HP, BUILDING_COST_DOOR_MULT,
  BUILDING_FIXED_COST, BUILDING_SIZE, BUILDING_LAYER,
  EV,
} = require('../src/constants');
const {
  BUILDING_KINDS, isValidKind, buildingCost, buildingDef,
  makeBuilding, serializeBuilding, isBuildingBlocking, isFootprintBuildable,
} = require('../src/building');
const {
  canBuildOnCell, buildInitialMap,
} = require('../src/world');
const {
  placeBuilding, damageBuilding, removeBuilding,
  bulletsVsBuildings, isCellBuildable, buildingsOverlapping,
  snapshotBuildings, consumeResourcesForBuild,
} = require('../src/systems/buildings');
const { makePlayer } = require('../src/player');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// Helper: build a minimal map with a single brick at (10, 10). All
// other cells are 0 (ground/empty). Returns the standard {tiles, bhp, bases}.
function miniMap() {
  const tiles = new Array(TILES_X * TILES_Y).fill(0);
  const bhp = new Array(TILES_X * TILES_Y).fill(0);
  tiles[10 * TILES_X + 10] = 1;  // brick
  bhp[10 * TILES_X + 10] = 25;
  return { tiles, bhp, bases: [] };
}

// Helper: build a fake "Game" with a map + minimal collections. The
// player is added to `players` so `removeBuilding` can clean up the
// player.buildings map. We pre-add it (rather than doing it inside
// `placeBuilding`) so the test stays focused on the building system.
function makeFakeGame(player) {
  const g = {
    staticMap: miniMap(),
    buildings: [],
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

  // ── Case 6: factory (2×2)
  console.log('[buildings] case 6: makeBuilding shape — factory (2×2)');
  const fa = makeBuilding('factory', 40, 40, 1, 'scout');
  check(fa.kind === 'factory', 'fa-kind', `got ${fa.kind}`);
  check(fa.size === 2, 'fa-size', `got ${fa.size}`);
  check(fa.layer === 0, 'fa-layer', `got ${fa.layer}`);
  check(fa.hp === '1', 'fa-hp', `got ${fa.hp}`);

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
  console.log('[buildings] case 20: isBuildingBlocking per kind');
  check(isBuildingBlocking(makeBuilding('wall', 0, 0, 1, 'scout')) === true, 'block-wall', 'wall should block');
  check(isBuildingBlocking(makeBuilding('door', 0, 0, 1, 'scout')) === true, 'block-door', 'door should block');
  check(isBuildingBlocking(makeBuilding('spawn', 0, 0, 1, 'scout')) === false, 'block-spawn', 'spawn should not block');
  check(isBuildingBlocking(makeBuilding('key_flag', 0, 0, 1, 'scout')) === false, 'block-kf', 'key_flag should not block');
  check(isBuildingBlocking(makeBuilding('factory', 0, 0, 1, 'scout')) === false, 'block-factory', 'factory should not block');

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
  const m23 = miniMap();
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
  console.log('[buildings] case 30: BUILDING_KINDS — 5 entries');
  check(BUILDING_KINDS.length === 5, 'kinds-count', `got ${BUILDING_KINDS.length}`);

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
  check(snap.buildings.length === 0, 'snap-empty-buildings', `got ${snap.buildings.length}`);

  console.log(exitCode === 0 ? 'BUILDINGS OK' : 'BUILDINGS FAIL');
  process.exit(exitCode);
}

main();
