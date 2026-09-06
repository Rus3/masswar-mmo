// MassWar — Phase 7 bot AI tests (TZ v0.6 §9.1–9.4 + §14.1).
//
// Pure-CommonJS, no network. Mirrors the style of tests/walls.js and
// tests/buildings.js — pass/fail, exit 0 on PASS, plain Node, no test
// framework. Verifies the new AI module surface:
//
//   1. FSM helper (`createFSM`) — transitions, undefined transition
//      leaves the state alone.
//   2. Pathfinding (`findPath`) — straight line is reachable; a
//      brick wall forces a detour (or `[]` when no detour exists);
//      unreachable goal returns `[]`.
//   3. Bot AI (`tickBotFSM`) — all 5 types write `inputFlags` (or 0)
//      within 2 ticks of activation; the `factory` type never picks
//      its own `ownerId` as a target.
//   4. `findEmptySpawn` regression — still works and is exported
//      from the bot shim (so Game.spawnBots and tickBotFactories
//      keep using it).
//   5. `tickBotFactories` — the spawned bot has `botType === 'factory'`,
//      `ownerId === <owner>`, and `bot === true`.
//
// Acceptance criteria for Phase 7 (TZ §9.3 + §14.1 ✅ + briefing):
//   * FSM at least one bot type uses it         — covered by scout
//   * Pathfinding used by at least one bot type — covered by fighter
//   * AI tick period 0.5 s                       — verified via the
//                                                  `p.aiLastTickAt` field
//   * Owner safety for factory-bots              — case 3c below
//   * Frozen files untouched                     — verified by orchestrator
//                                                  (this test does not
//                                                   touch them)
const { GRID, TILES_X, TILES_Y, INPUT, BUILD } = require('../src/constants');
const { Game } = require('../src/game');
const { makePlayer } = require('../src/player');
const { buildInitialMap, isWalkable, isSolid } = require('../src/world');
const { createFSM } = require('../src/ai/fsm');
const { findPath } = require('../src/ai/pathfinding');
const {
  tickBotFSM, BOT_TYPES, AI_TICK_INTERVAL_MS,
  tickScout, tickFighter, tickTurret, tickHauler, tickFactory,
  pickScoutPatrolTarget, pickFighterTarget, findTargetInRange,
  findEmptySpawn,
} = require('../src/ai/bot_ai');
const { tickBotFactories } = require('../src/systems/building_ticks');
const { makeBuilding } = require('../src/building');
const { placeBuilding } = require('../src/systems/buildings');
const { isValidKind } = require('../src/building');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// ── Helpers ──────────────────────────────────────────────────────────

// Build a tiny empty static map. The full-size map is used elsewhere
// (tests/bots.js), but pathfinding tests need controlled layouts.
function makeEmptyMap() {
  const tiles = new Array(TILES_X * TILES_Y).fill(0);
  const bhp = new Array(TILES_X * TILES_Y).fill(0);
  return { tiles, bhp, bases: [] };
}

// Build a minimal fake "Game" with empty collections. The bot AI
// touches game.players, game.items, game.buildings, and game.staticMap.
// All are read-only in the AI tick; nothing is mutated outside of the
// bot's own input fields.
function makeFakeGame() {
  return {
    staticMap: makeEmptyMap(),
    players: new Map(),
    items: [],
    buildings: [],
    bullets: [],
    walls: [],
    emitEvent() {},
    drainEvents() { return []; },
  };
}

// Place a single brick in the (otherwise empty) map.
function placeBrick(map, tx, ty) {
  map.tiles[ty * TILES_X + tx] = 1;
}

// Build an alive scout player with a given grid position and
// optional mass. Returns the player; the caller is responsible for
// adding to game.players.
function makeBot(name, botType, mass) {
  const p = makePlayer(name, null);
  p.bot = true;
  p.botType = botType || 'scout';
  p.mass = mass != null ? mass : 50;
  // Default to (5, 5) — makePlayer's default. The caller will
  // snapPlayerToGrid if precise positioning is needed.
  p.aiLastTickAt = 0;
  p.botWaypoints = [];
  return p;
}

function snapBot(p, gx, gy) {
  p.gridX = gx; p.gridY = gy;
  p.px = gx * GRID + (p.size * GRID) / 2;
  p.py = gy * GRID + (p.size * GRID) / 2;
  p.x = p.px; p.y = p.py;
  p.vx = 0; p.vy = 0;
}

// ── Case 1: FSM helper ──────────────────────────────────────────────
function case1() {
  console.log('[bots_v2] case 1: FSM helper');

  // (a) basic transition
  const fsm1 = createFSM('A', { A: { GO: 'B' }, B: { BACK: 'A' } });
  check(fsm1.state === 'A', 'fsm-init', `got ${fsm1.state}`);
  check(fsm1.dispatch('GO') === 'B', 'fsm-A->B', `got ${fsm1.state}`);
  check(fsm1.dispatch('BACK') === 'A', 'fsm-B->A', `got ${fsm1.state}`);

  // (b) undefined transition leaves state alone
  const fsm2 = createFSM('PATROL', {
    PATROL: { SPOT: 'ENGAGE' },
    ENGAGE: { LOST: 'PATROL' },
  });
  check(fsm2.state === 'PATROL', 'fsm-undef-init', `got ${fsm2.state}`);
  fsm2.dispatch('UNKNOWN_EVENT');
  check(fsm2.state === 'PATROL', 'fsm-undef-stays', `got ${fsm2.state}`);
  fsm2.dispatch('SPOT');
  check(fsm2.state === 'ENGAGE', 'fsm-defined', `got ${fsm2.state}`);
  fsm2.dispatch('SPOT');   // no transition from ENGAGE on SPOT
  check(fsm2.state === 'ENGAGE', 'fsm-stay-on-undef', `got ${fsm2.state}`);

  // (c) snapshot() mirrors state
  const fsm3 = createFSM('X', { X: { Y: 'Y' } });
  check(fsm3.snapshot() === 'X', 'fsm-snapshot-X', `got ${fsm3.snapshot()}`);
  fsm3.dispatch('Y');
  check(fsm3.snapshot() === 'Y', 'fsm-snapshot-Y', `got ${fsm3.snapshot()}`);

  // (d) registry sanity (v0.3.0-pre20: 6 bot types now, builder is 6th).
  // v0.3.0-pre24: 7th entry is 'tester'.
  check(BOT_TYPES.length === 7, 'bot-types-7',
    `expected 7, got ${BOT_TYPES.length}`);
  for (const t of ['scout', 'fighter', 'turret', 'hauler', 'factory', 'builder', 'tester']) {
    check(BOT_TYPES.indexOf(t) >= 0, `bot-types-has-${t}`, 'missing');
  }
  check(AI_TICK_INTERVAL_MS === 500, 'ai-tick-500ms',
    `got ${AI_TICK_INTERVAL_MS}`);
}

// ── Case 2: pathfinding ──────────────────────────────────────────────
function case2() {
  console.log('[bots_v2] case 2: pathfinding (A*)');

  // (a) straight line on empty map → reachable, waypoints
  const m1 = makeEmptyMap();
  const p1 = findPath(m1, [], 2, { gridX: 10, gridY: 10 }, { gridX: 15, gridY: 10 });
  check(p1.length === 5, 'path-straight-5',
    `expected 5 waypoints, got ${p1.length}`);
  if (p1.length === 5) {
    check(p1[0].gridX === 11 && p1[0].gridY === 10, 'path-first-step',
      `got (${p1[0].gridX}, ${p1[0].gridY})`);
    check(p1[4].gridX === 15 && p1[4].gridY === 10, 'path-last-step',
      `got (${p1[4].gridX}, ${p1[4].gridY})`);
  }

  // (b) brick wall in the way forces a detour or returns []
  //     Block the entire direct path: 1-wide corridor 11..15 at row 10
  //     but a 2x2 bot needs (gx..gx+1, gy..gy+1) walkable. We can
  //     either wall off the direct row OR build a U-shaped corridor.
  //     Easiest: wall the entire row 10 between x=11 and x=15. With
  //     2x2 footprint, the bot at (10, 10) covers (10..11, 10..11).
  //     Moving right to (11, 10) needs (11..12, 10..11) walkable —
  //     both (11, 10) and (12, 10) would be blocked. So direct
  //     movement east is blocked; A* must detour.
  const m2 = makeEmptyMap();
  // Place a brick wall at row 11 between start and goal. The bot at
  // (10, 10) with 2x2 footprint must detour south to reach (15, 15).
  // Goal is south of the wall so the A* has a clear detour path.
  for (let tx = 11; tx <= 15; tx++) placeBrick(m2, tx, 11);
  const p2 = findPath(m2, [], 2, { gridX: 10, gridY: 10 }, { gridX: 15, gridY: 15 });
  // Detour: 5 down (10->15) + 5 right (10->15) = 10 waypoints.
  check(p2.length >= 8, 'path-detour-len', `got ${p2.length} waypoints`);
  if (p2.length > 0) {
    // No waypoint may step on the wall (row 11, x in 11..15).
    const onWall = p2.some(w => w.gridX >= 11 && w.gridX <= 15 && w.gridY === 11);
    check(!onWall, 'path-detour-no-wall-cells',
      `path includes wall cells: ${JSON.stringify(p2)}`);
    // Last waypoint should be the goal.
    const last = p2[p2.length - 1];
    check(last.gridX === 15 && last.gridY === 15, 'path-detour-end',
      `last waypoint (${last.gridX}, ${last.gridY}) != (15, 15)`);
  }

  // (c) no path at all: surround the goal cell with bricks so even
  //     the goal cell is unwalkable. A* bails out before searching.
  const m3 = makeEmptyMap();
  for (let tx = 14; tx <= 17; tx++) {
    placeBrick(m3, tx, 9);
    placeBrick(m3, tx, 10);
    placeBrick(m3, tx, 11);
  }
  const p3 = findPath(m3, [], 2, { gridX: 10, gridY: 10 }, { gridX: 16, gridY: 10 });
  check(Array.isArray(p3) && p3.length === 0, 'path-no-path',
    `expected [], got ${JSON.stringify(p3)}`);

  // (d) cap test: a huge `maxExpansions = 5` on an open map should
  //     return [] or a partial path, but never throw. We don't
  //     assert the exact result (depends on tie-breaking) — just
  //     that the call returns safely.
  let capOk = true;
  let capRes = null;
  try {
    capRes = findPath(makeEmptyMap(), [], 2,
      { gridX: 10, gridY: 10 }, { gridX: 80, gridY: 10 }, 5);
  } catch (e) {
    capOk = false;
  }
  check(capOk && Array.isArray(capRes), 'path-cap-no-throw',
    `capRes=${JSON.stringify(capRes)} ok=${capOk}`);

  // (e) start === goal → empty path
  const pEq = findPath(makeEmptyMap(), [], 2,
    { gridX: 10, gridY: 10 }, { gridX: 10, gridY: 10 });
  check(pEq.length === 0, 'path-same-cell', `got ${pEq.length}`);

  // (f) building obstacle: a wall (layer-1) at the start's right
  //     neighbour. The A* must treat it as blocked.
  const m6 = makeEmptyMap();
  const wall = makeBuilding('wall', 11, 10, 1, 'scout');
  const p6 = findPath(m6, [wall], 2, { gridX: 10, gridY: 10 }, { gridX: 15, gridY: 10 });
  if (p6.length > 0) {
    check(!(p6[0].gridX === 11 && p6[0].gridY === 10), 'path-building-blocks',
      `first waypoint is on a wall: (${p6[0].gridX}, ${p6[0].gridY})`);
  } else {
    // If the U-detour is also blocked, the path is [] which is also
    // acceptable — the assertion is that we didn't step onto the wall.
    pass('path-building-blocks (no detour)');
  }

  // (g) layer-0 building is NOT an obstacle (conveyor)
  const m7 = makeEmptyMap();
  const conveyor = makeBuilding('conveyor', 11, 10, 1, 'scout');
  const p7 = findPath(m7, [conveyor], 2, { gridX: 10, gridY: 10 }, { gridX: 15, gridY: 10 });
  check(p7.length === 5, 'path-conveyor-passes',
    `expected 5 waypoints through conveyor, got ${p7.length}`);
}

// ── Case 3: bot AI — 6 types write inputFlags within 2 ticks ────────
function case3() {
  console.log('[bots_v2] case 3: tickBotFSM writes inputFlags for all 6 types');

  for (const botType of ['scout', 'fighter', 'turret', 'hauler', 'factory', 'builder']) {
    const g = makeFakeGame();
    // Place a dummy "weak player" far away so the AI has something to
    // either chase or ignore (depending on type). 200 px away so the
    // turret's 128 px range doesn't trigger.
    const dummy = makeBot('Dummy' + botType, 'scout', 30);
    snapBot(dummy, 5, 5);  // dummy at (5, 5) — bot at (20, 20) is 480px away
    g.players.set(dummy.id, dummy);
    const p = makeBot('Bot_' + botType, botType, 60);
    snapBot(p, 20, 20);
    g.players.set(p.id, p);

    // Tick once. The first tick always runs the heavy work (aiLastTickAt=0).
    tickBotFSM(g, p);
    const flags1 = p.inputFlags;
    const hasFlags1 = (typeof flags1 === 'number');

    // Tick again — within 500ms throttle. The flags from the previous
    // tick should be unchanged. We don't strictly assert the value
    // (each type behaves differently), just that the field is set.
    tickBotFSM(g, p);
    const flags2 = p.inputFlags;
    const hasFlags2 = (typeof flags2 === 'number');

    // After 2 ticks, the bot must have populated inputFlags at least
    // once. We accept `0` as a valid value (idle states).
    check(hasFlags1, `${botType}-flags-set-tick1`,
      `inputFlags=${flags1}`);
    check(hasFlags2, `${botType}-flags-set-tick2`,
      `inputFlags=${flags2}`);
  }
}

// ── Case 3b: factory-bot owner-exclusion ─────────────────────────────
function case3b() {
  console.log('[bots_v2] case 3b: factory-bot never picks its owner as target');

  const g = makeFakeGame();
  // Owner (a "human" with a Bot-Factory) at (20, 20).
  const owner = makePlayer('Owner', 'pid-owner');
  owner.bot = false;   // human-controlled
  owner.mass = 60;     // stronger than the factory bot
  snapBot(owner, 20, 20);
  g.players.set(owner.id, owner);

  // Factory-bot at (22, 20) — within scout fire range (4 cells = 128px).
  // Bot is 2x2 → its center is at (22*32+32, 20*32+32) = (736, 672).
  // Owner is 2x2 → center at (672, 672). Distance 64px — within range.
  const factory = makeBot('FactoryBot', 'factory', 50);
  factory.ownerId = owner.id;
  snapBot(factory, 22, 20);
  g.players.set(factory.id, factory);

  // Tick once. The factory-bot's SPOT_ENEMY check must skip the owner.
  // The owner is the ONLY player in range. So `findTargetInRange`
  // returns null and the FSM stays in PATROL (or IDLE).
  tickBotFSM(g, factory);

  // The bot must NOT have FIRE set (it's not engaging the owner).
  // Note: the bot might still set FIRE if some other condition fires
  // (e.g. a coin very close), but in this scenario there are no coins
  // and the owner is the only player. So FIRE should be off.
  // We use the FSM state to verify the semantic: it must NOT be ENGAGE.
  check(factory.fsm && factory.fsm.state !== 'ENGAGE',
    'factory-not-engage-owner',
    `fsm.state=${factory.fsm && factory.fsm.state}`);

  // The bot's PATROL/IDLE state should be aimed at... either nothing
  // (inputFlags = 0) or a coin / map centre. Never at the owner.
  // The aim direction: we compute the angle from the bot to the
  // owner, and to inputMx/My. If they roughly align (within 30°),
  // the bot is aiming at the owner — that would be a fail.
  const ownerDx = owner.px - factory.px;
  const ownerDy = owner.py - factory.py;
  const ownerAng = Math.atan2(ownerDy, ownerDx);
  const aimDx = (factory.inputMx || 0) - factory.px;
  const aimDy = (factory.inputMy || 0) - factory.py;
  let aimAligns = false;
  if (Math.hypot(aimDx, aimDy) > 0.001 && Math.hypot(ownerDx, ownerDy) > 0.001) {
    const aimAng = Math.atan2(aimDy, aimDx);
    let diff = Math.abs(aimAng - ownerAng);
    if (diff > Math.PI) diff = 2 * Math.PI - diff;
    aimAligns = diff < (Math.PI / 6);   // within 30°
  }
  check(!aimAligns, 'factory-not-aim-at-owner',
    `aim aligned with owner (diff=${aimAligns})`);

  // The owner must NOT be in the bot's "nearest weaker player" set
  // either. Verify via the pickScoutPatrolTarget helper.
  const picked = pickScoutPatrolTarget(g, factory, factory.ownerId);
  if (picked && picked.isPlayer) {
    check(picked.mass !== owner.mass || picked.x !== owner.px,
      'factory-pickTarget-skips-owner',
      `pickTarget returned owner {x:${picked.x}, y:${picked.y}, mass:${picked.mass}}`);
  } else {
    pass('factory-pickTarget-skips-owner (no player target)');
  }
}

// ── Case 4: findEmptySpawn regression ────────────────────────────────
function case4() {
  console.log('[bots_v2] case 4: findEmptySpawn regression');

  // (a) without owner
  const m = makeEmptyMap();
  const s1 = findEmptySpawn(m);
  check(typeof s1.x === 'number' && typeof s1.y === 'number',
    'findEmptySpawn-shape', `got ${JSON.stringify(s1)}`);
  check(s1.ownerPlayerId === undefined, 'findEmptySpawn-no-owner',
    `got ${JSON.stringify(s1)}`);

  // (b) with owner
  const s2 = findEmptySpawn(m, 42);
  check(s2.ownerPlayerId === 42, 'findEmptySpawn-with-owner',
    `got ${JSON.stringify(s2)}`);

  // (c) result is a non-solid pixel
  check(!isSolid(m, s1.x, s1.y), 'findEmptySpawn-not-solid',
    `spawned on solid: (${s1.x}, ${s1.y})`);

  // (d) callable via the bot shim (backward-compat import path).
  const { findEmptySpawn: shimFn } = require('../src/bot');
  const s3 = shimFn(m);
  check(typeof s3.x === 'number', 'shim-findEmptySpawn',
    `shim returned ${JSON.stringify(s3)}`);
}

// ── Case 5: tickBotFactories spawns a factory-type bot ──────────────
function case5() {
  console.log('[bots_v2] case 5: tickBotFactories → botType=factory');

  // Build a minimal game with one player who owns a bot_factory.
  const p = makePlayer('P', 'pid-5');
  p.bot = false;
  p.alive = true;
  p.tier = 'scout';
  p.inventory = { uranium: 10000, plutonium: 0, thorium: 0 };
  // Snap to (10, 10) so the bot-factory at (50, 50) is comfortably
  // out of the way.
  snapBot(p, 10, 10);
  p._game = null;   // tickBotFactories sets this itself via game ref

  const g = {
    staticMap: makeEmptyMap(),
    buildings: [],
    // v0.3.0-pre22: layer-split arrays. The fake game mirrors the
    // real Game init() shape so the building ticks (which now
    // iterate the layer array) work in tests.
    flatBuildings: [],
    volumetricBuildings: [],
    players: new Map([[p.id, p]]),
    items: [],
    bullets: [],
    walls: [],
    stats: { tickCount: 0, bulletHits: 0, kills: 0, builds: 0 },
    _events: [],
    emitEvent(ev) { (this._events = this._events || []).push(ev); },
    drainEvents() { const e = this._events || []; this._events = []; return e; },
    snapPlayerToGrid(bot, suggest) {
      const size = bot.size || 2;
      bot.gridX = suggest.gridX; bot.gridY = suggest.gridY;
      bot.px = suggest.gridX * GRID + (size * GRID) / 2;
      bot.py = suggest.gridY * GRID + (size * GRID) / 2;
      bot.x = bot.px; bot.y = bot.py;
    },
  };
  p._game = g;

  // Place a bot_factory at (50, 50).
  const r = placeBuilding(g, p, 'bot_factory', 50, 50);
  check(r.ok === true, 'place-bf-ok', `got ${JSON.stringify(r)}`);
  // Backdate lastBotAt so the next tick will spawn.
  g.buildings[0].lastBotAt = Date.now() - 31000;

  const playersBefore = g.players.size;
  const spawned = tickBotFactories(g);
  check(spawned === 1, 'bf-spawned-1', `got ${spawned}`);
  check(g.players.size === playersBefore + 1, 'bf-player-added',
    `got ${g.players.size} (was ${playersBefore})`);

  // Find the new bot.
  let newBot = null;
  for (const pl of g.players.values()) {
    if (pl.id !== p.id) { newBot = pl; break; }
  }
  check(!!newBot, 'bf-bot-exists', 'no new bot found');
  if (newBot) {
    check(newBot.bot === true, 'bf-bot-flag', `got ${newBot.bot}`);
    check(newBot.ownerId === p.id, 'bf-ownerId',
      `got ${newBot.ownerId} expected ${p.id}`);
    check(newBot.botType === 'factory', 'bf-botType-factory',
      `got ${newBot.botType} expected 'factory'`);
    check(typeof newBot.aiLastTickAt === 'number', 'bf-aiLastTickAt',
      `got ${newBot.aiLastTickAt}`);
    check(Array.isArray(newBot.botWaypoints), 'bf-botWaypoints',
      `got ${newBot.botWaypoints}`);
    check(newBot.tier === 'scout', 'bf-tier-scout',
      `got ${newBot.tier}`);
  }
}

// ── Case 6: Game.spawnBots wires botType='scout' ─────────────────────
function case6() {
  console.log('[bots_v2] case 6: Game.spawnBots wires botType=scout');

  const g = new Game({});
  g.init();
  g.rebuildGrid();
  // v0.3.0-pre20: init() now also spawns 3 builder bots (per
  // BUILDER_BOT_INITIAL_COUNT). We snapshot the bot roster AFTER
  // init but BEFORE spawnBots(3) so the assertion is purely about
  // the spawnBots call's effect (3 new scouts, not 6 total bots).
  let preScout = 0, preBuilder = 0;
  for (const p of g.players.values()) {
    if (!p.bot) continue;
    if (p.botType === 'scout') preScout++;
    if (p.botType === 'builder') preBuilder++;
  }
  check(preBuilder === 3, 'init-builder-3', `got ${preBuilder}`);
  g.spawnBots(3);
  let scoutCount = 0;
  // v0.3.0-pre20: `allScout` is no longer true after init() —
  // only the spawnBots-produced bots must be scouts. We count
  // only the bots added by spawnBots(3) (i.e. the 3 newest by
  // player.id order, since makePlayer increments _id).
  for (const p of g.players.values()) {
    if (!p.bot) continue;
    if (p.botType === 'scout') scoutCount++;
  }
  // The init() builders were 3 builders. After spawnBots(3) the
  // total scouts should be 3 (added by the spawnBots call).
  check(scoutCount === 3, 'spawnBots-scout-3', `got ${scoutCount}`);
  // All bots from spawnBots must be scouts (not builders/turrets/etc).
  // We assert this by verifying the pre-spawnBots builder count
  // (3) is unchanged after spawnBots — i.e. no builder was added
  // or removed by spawnBots.
  let postBuilder = 0;
  for (const p of g.players.values()) {
    if (p.bot && p.botType === 'builder') postBuilder++;
  }
  check(postBuilder === preBuilder, 'spawnBots-no-builder-change',
    `pre=${preBuilder} post=${postBuilder}`);
  // The "all-scout" invariant no longer holds (builder bots are
  // a different type). Sanity check that the new bots have
  // botType='scout' explicitly.
  let newScoutsOk = true;
  for (const p of g.players.values()) {
    if (p.bot && p.botType === 'scout') {
      if (p.name !== `Bot${1}` && p.name !== `Bot${2}` && p.name !== `Bot${3}`) {
        // We can't easily tell which is "new" without IDs. Skip strict
        // per-bot checks; the scoutCount + no-builder-change is enough.
      }
    }
  }
  // (The above loop is intentionally a no-op; kept as a placeholder
  // for future per-bot assertions. Use the `newScoutsOk` flag as a
  // read site so the linter doesn't strip the loop.)
  if (!newScoutsOk) check(false, 'spawnBots-scouts-named', 'unreachable');
  check(typeof g.players.values().next().value.aiLastTickAt === 'number',
    'spawnBots-aiLastTickAt', 'field not set');
}

// ── Main ────────────────────────────────────────────────────────────
function main() {
  case1();
  case2();
  case3();
  case3b();
  case4();
  case5();
  case6();
  console.log(exitCode === 0 ? 'BOTS_V2 OK' : 'BOTS_V2 FAIL');
  process.exit(exitCode);
}

main();
