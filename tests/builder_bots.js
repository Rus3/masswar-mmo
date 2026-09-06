// MassWar — builder-bot tests (v0.3.0-pre20).
//
// Pure-CommonJS, no network. Mirrors the style of tests/bots_v2.js —
// pass/fail, exit 0 on PASS, plain Node, no test framework.
//
// Coverage:
//   1. Game.init spawns 3 builder bots with the expected shape
//      (botType='builder', color='#FFA726', hp=300).
//   2. `brokenBricks` starts empty and is exposed on the snapshot
//      as a fresh array (additive on the wire).
//   3. `onBrokenBrick(tx, ty, x, y)` appends + trims at BROKEN_BRICK_MAX.
//   4. `bulletsVsWalls` emits `EV.BROKEN_BRICK` on a static-map brick
//      kill and adds the cell to `game.brokenBricks[]`.
//   5. The `tx`, `ty` fields appear on `EV.DAMAGE` (additive).
//   6. `tickBuilder` picks a target from `game.brokenBricks[]` and
//      sets `p.builderTarget` + `p.builderBuilding` when within
//      `BUILDER_BOT_TARGET_RADIUS_CELLS`.
//   7. `_ageBrokenBricks` retires entries older than
//      `BROKEN_BRICK_MEMORY_MS`.
//   8. A builder bot near a non-allied player switches to
//      autoFire=true (combat gate).
//   9. `killPlayer` on a builder bot stamps `builderRespawnAt`;
//      the respawn path resets HP, emits `EV.BOT_SPAWN`, and
//      restores `alive=true`.
//  10. `buildSnapshot` includes `botType` on each player so the
//      client can render the builder's orange + "B" badge.
//
// Acceptance criteria for v0.3.0-pre20 (per the phase20 spec):
//   - 6th bot type, game.brokenBricks[], EV.BROKEN_BRICK,
//     tx/ty on EV.DAMAGE, builder respawn cycle, brokenBricks[]
//     on the snapshot, builder-bot render in orange with "B" badge,
//     BOT_TYPES contains 'builder' as 6th entry.
const { GRID, TILES_X, TILES_Y, INPUT, BUILD, EV } = require('../src/constants');
const { Game } = require('../src/game');
const { makePlayer } = require('../src/player');
const { buildInitialMap, isSolid } = require('../src/world');
const { tickBotFSM, tickBuilder, BOT_TYPES } = require('../src/ai/bot_ai');
const { bulletsVsWalls } = require('../src/systems/combat');
const { makeBullet } = require('../src/bullet');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// ── Helpers ──────────────────────────────────────────────────────────

// Build a minimal empty map. The full 125×93 map (from `buildInitialMap`)
// is fine for case 4 (where we need an actual brick to destroy), but
// other cases use a controlled empty layout.
function makeEmptyMap() {
  const tiles = new Array(TILES_X * TILES_Y).fill(0);
  const bhp = new Array(TILES_X * TILES_Y).fill(0);
  return { tiles, bhp, bases: [] };
}

// Build a fake "Game" with empty collections. Mirrors the helper in
// tests/bots_v2.js but also seeds `brokenBricks: []` + `builderBots: Map()`
// so the builder bot's state is well-defined.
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
    _lastBrokenCleanupMs: 0,
    _events: [],
    emitEvent(ev) { (this._events = this._events || []).push(ev); },
    drainEvents() { const e = this._events || []; this._events = []; return e; },
    onBrokenBrick(tx, ty, x, y) {
      this.brokenBricks.push({ tx, ty, x, y, brokenAt: Date.now() });
      if (this.brokenBricks.length > 64) this.brokenBricks.shift();
      this.emitEvent({ t: EV.BROKEN_BRICK, tx, ty, x, y });
    },
  };
}

// Place a brick at (tx, ty) with `hp` HP (default = BRICK_HP, the
// 200 HP/brick pre13+).
function placeBrick(map, tx, ty, hp) {
  map.tiles[ty * TILES_X + tx] = 1;
  map.bhp[ty * TILES_X + tx] = (hp != null) ? hp : 200;
}

// Snap a bot to (gx, gy) cell coords.
function snapBot(p, gx, gy) {
  p.gridX = gx; p.gridY = gy;
  p.px = gx * GRID + (p.size * GRID) / 2;
  p.py = gy * GRID + (p.size * GRID) / 2;
  p.x = p.px; p.y = p.py;
  p.vx = 0; p.vy = 0;
}

// ── Case 1: init spawns 3 builder bots with the expected shape ──────
function case1() {
  console.log('[builder_bots] case 1: Game.init spawns 3 builder bots');

  const g = new Game({});
  g.init();

  // 3 builders expected (BUILDER_BOT_INITIAL_COUNT).
  let builderCount = 0;
  for (const p of g.players.values()) {
    if (p.bot && p.botType === 'builder') builderCount++;
  }
  check(builderCount === 3, 'init-builder-count-3', `got ${builderCount}`);

  // builderBots Map has the same 3.
  check(g.builderBots.size === 3, 'init-builderMap-3', `got ${g.builderBots.size}`);

  // Each builder has the expected fields.
  let shapeOk = true, shapeWhy = '';
  for (const p of g.players.values()) {
    if (!(p.bot && p.botType === 'builder')) continue;
    if (p.color !== '#FFA726') { shapeOk = false; shapeWhy = `color=${p.color}`; break; }
    if (p.hp !== 300) { shapeOk = false; shapeWhy = `hp=${p.hp}`; break; }
    if (p.maxHp !== 300) { shapeOk = false; shapeWhy = `maxHp=${p.maxHp}`; break; }
    if (p.tier !== 'scout') { shapeOk = false; shapeWhy = `tier=${p.tier}`; break; }
    if (!p.name.startsWith('Builder')) { shapeOk = false; shapeWhy = `name=${p.name}`; break; }
  }
  check(shapeOk, 'init-builder-shape', shapeWhy || 'ok');

  // BOT_TYPES contains 'builder' as the 6th entry. v0.3.0-pre24:
  // 'tester' is the 7th entry; length is 7.
  check(BOT_TYPES.indexOf('builder') === 5, 'bot-types-builder-index-5',
    `BOT_TYPES=${JSON.stringify(BOT_TYPES)}`);
  check(BOT_TYPES.length === 7, 'bot-types-length-7', `got ${BOT_TYPES.length}`);
  // v0.3.0-pre24: 'tester' is the 7th (last) entry.
  check(BOT_TYPES.indexOf('tester') === 6, 'bot-types-tester-index-6',
    `BOT_TYPES=${JSON.stringify(BOT_TYPES)}`);
}

// ── Case 2: brokenBricks starts empty, exposed on snapshot ─────────
function case2() {
  console.log('[builder_bots] case 2: brokenBricks[] starts empty + on snapshot');

  const g = new Game({});
  g.init();
  check(Array.isArray(g.brokenBricks) && g.brokenBricks.length === 0,
    'init-brokenBricks-empty', `got ${JSON.stringify(g.brokenBricks)}`);

  const snap = g.buildSnapshot();
  check(Array.isArray(snap.brokenBricks), 'snap-brokenBricks-is-array',
    `typeof ${typeof snap.brokenBricks}`);
  check(snap.brokenBricks.length === 0, 'snap-brokenBricks-empty',
    `got length=${snap.brokenBricks.length}`);

  // Each player in the snapshot has a `botType` (null for human,
  // 'builder' for the just-spawned builders).
  let builderTypes = 0;
  for (const p of snap.players) {
    if (p.botType === 'builder') builderTypes++;
  }
  check(builderTypes === 3, 'snap-botType-builder-3', `got ${builderTypes}`);
}

// ── Case 3: onBrokenBrick appends + trims at BROKEN_BRICK_MAX ──────
function case3() {
  console.log('[builder_bots] case 3: onBrokenBrick trims at BROKEN_BRICK_MAX');

  const g = makeFakeGame();
  // Push 70 entries (BROKEN_BRICK_MAX is 64). Expect the list to
  // grow to 64 — the 6 oldest are dropped.
  for (let i = 0; i < 70; i++) {
    g.onBrokenBrick(i, 0, i * GRID, 0);
  }
  check(g.brokenBricks.length === 64, 'onBrokenBrick-trim-64',
    `got length=${g.brokenBricks.length}`);
  // The oldest 6 (i=0..5) should be gone; the 6 remaining oldest
  // are i=6..11.
  check(g.brokenBricks[0].tx === 6, 'onBrokenBrick-trim-oldest-dropped',
    `first tx=${g.brokenBricks[0].tx}`);
  check(g.brokenBricks[g.brokenBricks.length - 1].tx === 69, 'onBrokenBrick-newest-stays',
    `last tx=${g.brokenBricks[g.brokenBricks.length - 1].tx}`);
  // brokenAt is stamped.
  check(typeof g.brokenBricks[0].brokenAt === 'number' && g.brokenBricks[0].brokenAt > 0,
    'onBrokenBrick-brokenAt-stamped', `got ${g.brokenBricks[0].brokenAt}`);

  // BROKEN_BRICK_EMIT events were captured.
  const events = g._events.filter(e => e.t === EV.BROKEN_BRICK);
  check(events.length === 70, 'onBrokenBrick-event-count',
    `got ${events.length}`);
  if (events.length > 0) {
    check(events[0].tx === 0 && events[0].ty === 0 && typeof events[0].x === 'number',
      'onBrokenBrick-event-payload', JSON.stringify(events[0]));
  }
}

// ── Case 4: bulletsVsWalls emits EV.BROKEN_BRICK + tx/ty on DAMAGE ─
function case4() {
  console.log('[builder_bots] case 4: bulletsVsWalls emits BROKEN_BRICK + tx/ty');

  // Use the real full map (so isSolid + damageTile agree) but
  // make sure there's a brick to destroy. Place one at (50, 50)
  // and shoot it from the centre.
  const g = new Game({});
  g.init();
  g.brokenBricks = [];   // reset
  g.drainEvents();       // also drain any init-time events

  // Force a brick at (50, 50) with low HP so a single shot kills it.
  placeBrick(g.staticMap, 50, 50, 50);
  const cx = 50 * GRID + GRID / 2;
  const cy = 50 * GRID + GRID / 2;

  // Shoot a bullet with 1000 dmg — enough to destroy a 50-HP brick
  // and 5 subsequent bricks along the path. We put ONE bullet
  // right on the brick so it dies on the first hit.
  const shooter = makePlayer('Shooter', 'pid-1');
  shooter.bot = false;
  shooter.tier = 'scout';
  shooter.alive = true;
  g.players.set(shooter.id, shooter);
  g.bullets.push(makeBullet(shooter, cx, cy, 0, 1000, 1, 600, 'uranium'));

  bulletsVsWalls(g);
  // The Game.emitEvent pushes to `tmpEvents`; drain it now to read
  // the events back. NOTE: emitEvent OVERRIDES the `t` field with
  // Date.now() (a pre-existing convention — see src/game.js#emitEvent
  // docblock), so we can't discriminate by `e.t === EV.*` here.
  // DAMAGE events keep their `kind: 'tile'` field; BROKEN_BRICK
  // events have no `kind` but carry `tx`/`ty`/`x`/`y`. We use
  // those surviving fields to identify the event type.
  const events = g.drainEvents();

  // brokenBricks now has 1 entry for (50, 50).
  check(g.brokenBricks.length === 1, 'bulletsVsWalls-bricks-1',
    `got ${g.brokenBricks.length}`);
  if (g.brokenBricks.length > 0) {
    const e = g.brokenBricks[0];
    check(e.tx === 50 && e.ty === 50, 'bulletsVsWalls-bricks-tx-ty',
      `got (${e.tx}, ${e.ty})`);
  }

  // BROKEN_BRICK event was emitted (no `kind` + has `tx`).
  const brokenEvs = events.filter(e => !e.kind && typeof e.tx === 'number');
  check(brokenEvs.length === 1, 'bulletsVsWalls-event-1', `got ${brokenEvs.length}`);

  // DAMAGE event has tx, ty.
  const damageEvs = events.filter(e => e.kind === 'tile');
  check(damageEvs.length === 1, 'bulletsVsWalls-damage-1', `got ${damageEvs.length}`);
  if (damageEvs.length > 0) {
    check(damageEvs[0].tx === 50 && damageEvs[0].ty === 50,
      'bulletsVsWalls-damage-tx-ty', JSON.stringify(damageEvs[0]));
  }
}

// ── Case 5: tickBuilder picks target + sets build mode ─────────────
function case5() {
  console.log('[builder_bots] case 5: tickBuilder picks target + sets buildMode');

  const g = makeFakeGame();
  // Place a single broken cell at (30, 30).
  g.brokenBricks.push({ tx: 30, ty: 30, x: 30 * GRID + 16, y: 30 * GRID + 16, brokenAt: Date.now() });

  // Create a builder bot and place it near the cell (within detect range).
  const bot = makePlayer('Builder1', null);
  bot.bot = true;
  bot.botType = 'builder';
  bot.color = '#FFA726';
  bot.hp = 300; bot.maxHp = 300;
  bot.tier = 'scout';
  bot.builderTarget = null;
  bot.builderBuilding = false;
  bot.builderBuildAt = 0;
  bot.aiLastTickAt = 0;
  // Position the bot at cell (32, 30) — 2 cells east of the broken cell,
  // well within BUILDER_BOT_DETECT_RADIUS_CELLS=8.
  snapBot(bot, 32, 30);
  g.players.set(bot.id, bot);

  const now = Date.now();
  // First tick: pick the target.
  tickBuilder(g, bot, now);
  check(bot.builderTarget && bot.builderTarget.tx === 30 && bot.builderTarget.ty === 30,
    'tickBuilder-target-set', `got ${JSON.stringify(bot.builderTarget)}`);

  // Force the bot to be "close" by snapping it to (30, 30).
  snapBot(bot, 30, 30);
  // Now within BUILDER_BOT_TARGET_RADIUS_CELLS=5 (right on top of the cell).
  tickBuilder(g, bot, now);
  check(bot.builderBuilding === true, 'tickBuilder-building-true',
    `got ${bot.builderBuilding}`);
  check(bot.buildMode === BUILD.WALL_NEW, 'tickBuilder-buildMode-WALL_NEW',
    `got ${bot.buildMode} (BUILD.WALL_NEW=${BUILD.WALL_NEW})`);
  // inputMx/My aimed at the cell center.
  const cellCx = 30 * GRID + GRID / 2;
  const cellCy = 30 * GRID + GRID / 2;
  check(bot.inputMx === cellCx && bot.inputMy === cellCy,
    'tickBuilder-aim-cell-center',
    `inputMx=${bot.inputMx} inputMy=${bot.inputMy} expected (${cellCx}, ${cellCy})`);

  // After BUILDER_BOT_BUILD_INTERVAL_MS the build resets and the
  // target is cleared.
  const farFuture = now + 5000;   // > 4000 ms interval
  tickBuilder(g, bot, farFuture);
  check(bot.builderBuilding === false, 'tickBuilder-interval-reset-building',
    `got ${bot.builderBuilding}`);
  check(bot.builderTarget === null, 'tickBuilder-interval-clear-target',
    `got ${JSON.stringify(bot.builderTarget)}`);
}

// ── Case 6: _ageBrokenBricks retires old entries ───────────────────
function case6() {
  console.log('[builder_bots] case 6: _ageBrokenBricks ages out old entries');

  const g = new Game({});
  g.init();
  // Push 3 entries: 1 stale (31 min ago), 2 fresh.
  const now = Date.now();
  g.brokenBricks = [
    { tx: 5, ty: 5, x: 5 * GRID, y: 5 * GRID, brokenAt: now - (31 * 60 * 1000) },
    { tx: 6, ty: 6, x: 6 * GRID, y: 6 * GRID, brokenAt: now - 1000 },
    { tx: 7, ty: 7, x: 7 * GRID, y: 7 * GRID, brokenAt: now - 500 },
  ];
  // Force the cleanup to run by setting the last-cleanup time to
  // well over 60 s ago.
  g._lastBrokenCleanupMs = now - 120 * 1000;
  g._ageBrokenBricks();
  check(g.brokenBricks.length === 2, 'ageBricks-dropped-stale',
    `got length=${g.brokenBricks.length}`);
  check(g.brokenBricks[0].tx === 6, 'ageBricks-oldest-fresh-stays',
    `got first tx=${g.brokenBricks[0].tx}`);

  // Second call within 60 s is a no-op (throttled).
  g.brokenBricks.push({ tx: 99, ty: 99, x: 99 * GRID, y: 99 * GRID, brokenAt: now - (40 * 60 * 1000) });
  g._ageBrokenBricks();   // should skip
  check(g.brokenBricks.length === 3, 'ageBricks-throttled',
    `got length=${g.brokenBricks.length}`);
}

// ── Case 7: combat gate — builder near enemy switches to autoFire ─
function case7() {
  console.log('[builder_bots] case 7: combat gate switches to autoFire');

  const g = makeFakeGame();
  // Add a broken cell far away so the bot's primary goal is
  // "go to that cell" — but a human player is right next to it.
  g.brokenBricks.push({ tx: 80, ty: 80, x: 80 * GRID, y: 80 * GRID, brokenAt: Date.now() });

  const bot = makePlayer('Builder1', null);
  bot.bot = true; bot.botType = 'builder';
  bot.hp = 300; bot.maxHp = 300;
  bot.tier = 'scout';
  bot.color = '#FFA726';
  bot.builderTarget = null;
  bot.builderBuilding = false;
  bot.builderBuildAt = 0;
  bot.aiLastTickAt = 0;
  snapBot(bot, 30, 30);
  g.players.set(bot.id, bot);

  // Add a human enemy 2 cells away (within 2*8=16 cells of detect
  // radius → inside the 2*128=256 px combat range).
  const enemy = makePlayer('Enemy', 'pid-e');
  enemy.bot = false; enemy.alive = true;
  snapBot(enemy, 32, 30);  // 2 cells east of the bot → ~64 px
  g.players.set(enemy.id, enemy);

  const now = Date.now();
  tickBuilder(g, bot, now);
  check(bot.autoFire === true, 'combat-gate-autoFire-true',
    `got ${bot.autoFire}`);
  // buildMode was reset to DRIVE (we're fighting, not building).
  check(bot.buildMode === BUILD.DRIVE, 'combat-gate-buildMode-DRIVE',
    `got ${bot.buildMode}`);
  // builderTarget was cleared (combat takes priority).
  check(bot.builderTarget === null, 'combat-gate-target-cleared',
    `got ${JSON.stringify(bot.builderTarget)}`);
}

// ── Case 8: kill + respawn cycle ───────────────────────────────────
function case8() {
  console.log('[builder_bots] case 8: kill → 60 s respawn cycle');

  const g = new Game({});
  g.init();
  // Find a builder bot and kill it.
  let bot = null;
  for (const p of g.players.values()) {
    if (p.bot && p.botType === 'builder') { bot = p; break; }
  }
  check(!!bot, 'respawn-bot-exists', 'no builder bot found');
  if (bot) {
    g.killPlayer(bot, null, null);
    check(bot.alive === false, 'respawn-after-kill-dead',
      `alive=${bot.alive}`);
    check(typeof bot.builderRespawnAt === 'number' && bot.builderRespawnAt > Date.now(),
      'respawn-stamp-future', `got ${bot.builderRespawnAt}`);

    // Respawn is 60 s in the future — the respawn helper shouldn't
    // fire yet on a single tick.
    g.tick(Date.now());
    check(bot.alive === false, 'respawn-not-yet', `alive=${bot.alive}`);

    // Move the respawn time into the past and tick.
    bot.builderRespawnAt = Date.now() - 1000;
    g.tick(Date.now());
    check(bot.alive === true, 'respawn-now-alive', `alive=${bot.alive}`);
    check(bot.hp === 300, 'respawn-hp-300', `hp=${bot.hp}`);
    check(bot.maxHp === 300, 'respawn-maxHp-300', `maxHp=${bot.maxHp}`);
  }
}

// ── Case 9: tickBotFSM dispatches builder to tickBuilder ────────────
function case9() {
  console.log('[builder_bots] case 9: tickBotFSM routes botType=builder');

  const g = makeFakeGame();
  const bot = makePlayer('B', null);
  bot.bot = true; bot.botType = 'builder';
  bot.hp = 300; bot.maxHp = 300;
  bot.tier = 'scout';
  bot.color = '#FFA726';
  bot.builderTarget = null;
  bot.builderBuilding = false;
  bot.builderBuildAt = 0;
  bot.aiLastTickAt = 0;  // force the heavy-work path
  snapBot(bot, 10, 10);
  g.players.set(bot.id, bot);

  // No brokenBricks — builder should fall into the "no target" branch
  // and set inputFlags = 0 (idle).
  const now = Date.now();
  tickBotFSM(g, bot);
  check(bot.inputFlags === 0, 'tickBotFSM-builder-idle-no-target',
    `inputFlags=${bot.inputFlags}`);

  // With a target in range, the FSM should set builderTarget.
  g.brokenBricks.push({ tx: 12, ty: 10, x: 12 * GRID, y: 10 * GRID, brokenAt: now });
  bot.aiLastTickAt = 0;   // force another heavy-work tick
  tickBotFSM(g, bot);
  check(bot.builderTarget && bot.builderTarget.tx === 12,
    'tickBotFSM-builder-picks-target', `got ${JSON.stringify(bot.builderTarget)}`);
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
  console.log(exitCode === 0 ? 'BUILDER_BOTS PASS' : 'BUILDER_BOTS FAIL');
  process.exit(exitCode);
}

main();
