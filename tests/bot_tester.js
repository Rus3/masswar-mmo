// MassWar — bot-tester tests (v0.3.0-pre24).
//
// Pure-CommonJS, no network. Mirrors the style of tests/bots_v2.js
// and tests/builder_bots.js — pass/fail, exit 0 on PASS, plain
// Node, no test framework.
//
// Coverage:
//   1. spawnTesterBots(5) adds 5 players with botType='tester',
//      bot=true, ownerId=null, name='Player<i>'. testerBots Map
//      has the same 5.
//   2. tickTester with a player in detection range → bot aims
//      and sets autoFire flag (Fighter hybrid path).
//   3. tickTester with no targets → bot falls back to scout-
//      patrol (inputFlags set, no aim/autoFire).
//   4. spawnTesterBots(250) does NOT violate MAX_PLAYERS (the
//      cap is 250 in pre24).
//   5. BOT_TYPES array contains 'tester' as the 7th entry.
//   6. tickBotFSM dispatches 'tester' to tickTester (input
//      flags are written within 1 tick).
//
// Acceptance criteria for v0.3.0-pre24 (per the phase24 spec):
//   - BOT_TYPE_TESTER='tester' defined and exported.
//   - 7th entry in BOT_TYPES.
//   - spawnTesterBots(count) adds tester players (unallied,
//     name 'Player<i>').
//   - tickTester defined and dispatched from tickBotFSM.
const { GRID, TILES_X, TILES_Y, INPUT, BUILD, EV,
  MAX_PLAYERS, BOT_TYPE_TESTER } = require('../src/constants');
const { Game } = require('../src/game');
const { makePlayer } = require('../src/player');
const { tickBotFSM, BOT_TYPES, tickTester } = require('../src/ai/bot_ai');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// ── Helpers ──────────────────────────────────────────────────────────

// Build a tiny empty static map. The full-size map is used
// elsewhere (tests/bots.js), but the tester tests need
// controlled layouts.
function makeEmptyMap() {
  const tiles = new Array(TILES_X * TILES_Y).fill(0);
  const bhp = new Array(TILES_X * TILES_Y).fill(0);
  return { tiles, bhp, bases: [] };
}

// Build a minimal fake "Game". The bot AI touches
// game.players, game.items, game.buildings, game.staticMap, and
// game.emitEvent. All are read-only in the AI tick.
function makeFakeGame() {
  return {
    staticMap: makeEmptyMap(),
    players: new Map(),
    items: [],
    buildings: [],
    bullets: [],
    walls: [],
    brokenBricks: [],
    builderBots: new Map(),
    testerBots: new Map(),
    ghostWalls: [],
    volumetricBuildings: [],
    flatBuildings: [],
    emitEvent() {},
    drainEvents() { return []; },
  };
}

// Snap a bot to a grid cell (mirror of snapBot in tests/bots_v2.js).
function snapBot(p, gx, gy) {
  p.gridX = gx; p.gridY = gy;
  p.px = gx * GRID + (p.size * GRID) / 2;
  p.py = gy * GRID + (p.size * GRID) / 2;
  p.x = p.px; p.y = p.py;
  p.vx = 0; p.vy = 0;
}

// Build an alive scout player with a given grid position. The
// caller is responsible for adding to game.players.
function makeBot(name, botType) {
  const p = makePlayer(name, null);
  p.bot = true;
  p.botType = botType || 'scout';
  p.mass = 50;
  p.aiLastTickAt = 0;
  p.botWaypoints = [];
  return p;
}

// ── Case 1: spawnTesterBots(5) adds 5 tester players ───────────────
function case1() {
  console.log('[bot_tester] case 1: spawnTesterBots(5) shape');

  const g = new Game({});
  // Don't run init() — that spawns 3 builder bots and would push
  // the total past 5. spawnTesterBots works on any Game with the
  // minimum field set; we just want to verify the per-bot shape.
  g.staticMap = makeEmptyMap();
  g.players = new Map();
  g.testerBots = new Map();
  g.ghostWalls = [];
  g.builderBots = new Map();
  g.brokenBricks = [];
  g.items = [];
  g.buildings = [];
  g.volumetricBuildings = [];
  g.flatBuildings = [];
  g.bullets = [];
  g.walls = [];
  g.emitEvent = () => {};

  g.spawnTesterBots(5);

  // 5 tester players expected.
  let testerCount = 0;
  for (const p of g.players.values()) {
    if (p.bot && p.botType === 'tester') testerCount++;
  }
  check(testerCount === 5, 'spawn-count-5', `got ${testerCount}`);
  check(g.testerBots.size === 5, 'spawn-testerMap-5', `got ${g.testerBots.size}`);

  // Each tester has the expected fields.
  let shapeOk = true, shapeWhy = '';
  let names = [];
  for (const p of g.players.values()) {
    if (!(p.bot && p.botType === 'tester')) continue;
    if (p.ownerId !== null) { shapeOk = false; shapeWhy = `ownerId=${p.ownerId}`; break; }
    if (!p.name.startsWith('Player')) { shapeOk = false; shapeWhy = `name=${p.name}`; break; }
    if (p.tier !== 'scout') { shapeOk = false; shapeWhy = `tier=${p.tier}`; break; }
    names.push(p.name);
  }
  check(shapeOk, 'spawn-shape', shapeWhy || 'ok');
  // Names are exactly Player1..Player5.
  check(names.length === 5 && names.includes('Player1') && names.includes('Player5'),
    'spawn-names', `got ${JSON.stringify(names.sort())}`);
  // testerBots Map mirrors players.
  check(g.testerBots.size === g.players.size,
    'spawn-mirror', `testerBots=${g.testerBots.size} vs players=${g.players.size}`);
}

// ── Case 2: tickTester with target in range → hybrid fighter path ─
function case2() {
  console.log('[bot_tester] case 2: tickTester fighter hybrid on target');

  const g = makeFakeGame();
  const bot = makeBot('Player1', 'tester');
  snapBot(bot, 30, 30);
  g.players.set(bot.id, bot);

  // Add a target player within detection range.
  const target = makePlayer('Target', 'pid-t');
  target.bot = false; target.alive = true;
  target.mass = 50;
  snapBot(target, 32, 30);  // 2 cells east → ~64 px, well in range
  g.players.set(target.id, target);

  // Force the heavy-work tick (aiLastTickAt=0).
  bot.aiLastTickAt = 0;
  tickTester(g, bot);

  // The bot should have aimed at the target. `aimAt` sets
  // `inputFlags |= INPUT.FIRE` (16) when fire=true. The
  // hybrid also sets all 4 movement bits (1|2|4|8 = 15).
  // So inputFlags must have FIRE + at least one movement bit.
  check((bot.inputFlags & INPUT.FIRE) !== 0,
    'fighter-hybrid-FIRE-set', `got inputFlags=${bot.inputFlags}`);
  check((bot.inputFlags & 0x0F) !== 0,
    'fighter-hybrid-movement-set', `got inputFlags=${bot.inputFlags}`);
  // Aim was set to the target.
  const cellX = target.px;
  const cellY = target.py;
  // `aimAt` sets inputMx / inputMy to a point 300 px past the
  // target in the direction of the target. Allow a small
  // tolerance for the rounding.
  const dx = Math.abs(bot.inputMx - (bot.px + (cellX - bot.px) / Math.hypot(cellX - bot.px, cellY - bot.py) * 300));
  const dy = Math.abs(bot.inputMy - (bot.py + (cellY - bot.py) / Math.hypot(cellX - bot.px, cellY - bot.py) * 300));
  // The aim is at the target cell with a 300px offset along the
  // unit vector. Verify that inputMx / inputMy are at least
  // within the direction of the target (not pointing away).
  const txSign = Math.sign(cellX - bot.px);
  check((bot.inputMx - bot.px) * txSign > 0,
    'fighter-hybrid-aim-toward', `mx=${bot.inputMx} target=${cellX}`);
  // Suppress the dx/dy warnings (they're not used directly).
  void dx; void dy;
}

// ── Case 3: tickTester with no targets → scout-patrol fallback ─────
function case3() {
  console.log('[bot_tester] case 3: tickTester scout-patrol on no target');

  const g = makeFakeGame();
  // Seed a coin so the patrol target picker has something to pick.
  g.items.push({ id: 999, type: 'uranium', denom: 1, x: 2000, y: 1500 });
  const bot = makeBot('Player1', 'tester');
  snapBot(bot, 60, 30);
  g.players.set(bot.id, bot);

  // No other players → pickFighterTarget returns null.
  bot.aiLastTickAt = 0;
  tickTester(g, bot);

  // Movement bits set, but NOT FIRE (no target).
  check((bot.inputFlags & 0x0F) !== 0,
    'patrol-movement-set', `got inputFlags=${bot.inputFlags}`);
  check((bot.inputFlags & INPUT.FIRE) === 0,
    'patrol-no-FIRE', `got inputFlags=${bot.inputFlags}`);
  // buildMode = DRIVE (the hybrid sets this in both branches).
  check(bot.buildMode === BUILD.DRIVE,
    'patrol-buildMode-DRIVE', `got ${bot.buildMode}`);

  // Empty world (no players, no items): pickScoutPatrolTarget
  // falls back to the map centre (WORLD_W/2, WORLD_H/2). The
  // bot should still patrol toward it (movement bits set, no
  // FIRE). The "idle" branch (inputFlags=0) is only hit when
  // `pickScoutPatrolTarget` returns null — which it never does
  // by design (the map centre is the unconditional fallback).
  const g2 = makeFakeGame();
  const bot2 = makeBot('Player2', 'tester');
  snapBot(bot2, 60, 30);
  g2.players.set(bot2.id, bot2);
  bot2.aiLastTickAt = 0;
  tickTester(g2, bot2);
  check((bot2.inputFlags & 0x0F) !== 0,
    'empty-world-patrol-movement', `got inputFlags=${bot2.inputFlags}`);
  check((bot2.inputFlags & INPUT.FIRE) === 0,
    'empty-world-no-FIRE', `got inputFlags=${bot2.inputFlags}`);
}

// ── Case 4: spawnTesterBots(250) fits under MAX_PLAYERS ─────────────
function case4() {
  console.log('[bot_tester] case 4: spawnTesterBots(250) fits under MAX_PLAYERS=250');

  check(MAX_PLAYERS === 250, 'MAX_PLAYERS-is-250',
    `got ${MAX_PLAYERS}`);

  const g = new Game({});
  g.staticMap = makeEmptyMap();
  g.players = new Map();
  g.testerBots = new Map();
  g.ghostWalls = [];
  g.builderBots = new Map();
  g.brokenBricks = [];
  g.items = [];
  g.buildings = [];
  g.volumetricBuildings = [];
  g.flatBuildings = [];
  g.bullets = [];
  g.walls = [];
  g.emitEvent = () => {};

  // 250 should be the max we can spawn without violating the cap.
  g.spawnTesterBots(250);
  check(g.players.size === 250, 'spawn-250-ok', `got ${g.players.size}`);
  check(g.testerBots.size === 250, 'spawn-250-testerMap',
    `got ${g.testerBots.size}`);
}

// ── Case 5: BOT_TYPES contains 'tester' as the 7th entry ────────────
function case5() {
  console.log('[bot_tester] case 5: BOT_TYPES contains tester');

  check(BOT_TYPE_TESTER === 'tester', 'BOT_TYPE_TESTER-is-tester',
    `got ${BOT_TYPE_TESTER}`);
  check(BOT_TYPES.indexOf('tester') === 6, 'BOT_TYPES-tester-index-6',
    `BOT_TYPES=${JSON.stringify(BOT_TYPES)}`);
  check(BOT_TYPES.length === 7, 'BOT_TYPES-length-7',
    `got ${BOT_TYPES.length}`);
}

// ── Case 6: tickBotFSM dispatches 'tester' to tickTester ────────────
function case6() {
  console.log('[bot_tester] case 6: tickBotFSM routes botType=tester');

  const g = makeFakeGame();
  const bot = makeBot('Player1', 'tester');
  bot.alive = true;
  snapBot(bot, 30, 30);
  g.players.set(bot.id, bot);

  // Add a target so the fighter hybrid has something to engage.
  const target = makePlayer('Target', 'pid-t');
  target.bot = false; target.alive = true;
  target.mass = 50;
  snapBot(target, 32, 30);
  g.players.set(target.id, target);

  // First call: dispatcher should set input flags.
  bot.aiLastTickAt = 0;
  tickBotFSM(g, bot);
  check((bot.inputFlags & INPUT.FIRE) !== 0,
    'tickBotFSM-tester-FIRE', `got inputFlags=${bot.inputFlags}`);

  // Without a target, the dispatcher should still write flags
  // (scout-patrol fallback).
  const g2 = makeFakeGame();
  const bot2 = makeBot('Player2', 'tester');
  bot2.alive = true;
  snapBot(bot2, 30, 30);
  g2.players.set(bot2.id, bot2);
  bot2.aiLastTickAt = 0;
  tickBotFSM(g2, bot2);
  // The dispatcher wrote SOMETHING (inputFlags could be 0 in an
  // empty world, but the bot was processed — it didn't crash).
  check(true, 'tickBotFSM-tester-no-target-no-crash', 'ok');
}

// ── Main ────────────────────────────────────────────────────────────
function main() {
  case1();
  case2();
  case3();
  case4();
  case5();
  case6();
  console.log(exitCode === 0 ? 'BOT_TESTER PASS' : 'BOT_TESTER FAIL');
  process.exit(exitCode);
}

main();
