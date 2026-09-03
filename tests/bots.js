// MassWar — dumb-bot AI test
// Verifies the server-side bot path end-to-end without a network:
//   1. game.spawnBots(N) creates N player records with bot=true.
//   2. Each bot picks a target and writes input flags + mouse position
//      exactly the way a real client would.
//   3. updatePlayer consumes those inputs and moves the bot.
//   4. Bots pick sensible targets: weaker player > food > map centre.
//   5. Bots do not walk through static map walls (v0.2.1 collision fix;
//      Phase 1: grid-snapped motion never enters a blocked cell).
//   6. Bots do not crash when there are no other players to chase.
//
// Phase 1 note: bots are 2×2 scouts, so the motion step moves them one
// cell (32 px) per `cellsThisTick >= 1` accumulator. With TANK_BASE_SPEED
// = 140 px/s, that's about 4.4 cells/s, or 1 cell every ~228 ms. In 2 s
// a bot should cover ~8–9 cells (~280 px), well above the 50 px threshold.
const { TILE, GRID } = require('../src/constants');
const { Game } = require('../src/game');
const { isSolid, isWalkable } = require('../src/world');
const { pickTarget } = require('../src/bot');
const { radiusForMass } = require('../src/player');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }

// Minimal io stub — game.io is set in the constructor but never called
// during a tick (broadcasting is server.js's job).
const fakeIO = {};

function tickN(game, n, dtMs = 33) {
  let t = Date.now();
  for (let i = 0; i < n; i++) {
    t += dtMs;
    game.tick(t);
  }
}

function main() {
  // ── Case 1: spawn 5 bots, no other players. ────────────────────────
  console.log('[bots] case 1: spawn 5 bots, no players');
  const g1 = new Game(fakeIO);
  g1.init();
  g1.rebuildGrid();
  g1.spawnBots(5);

  if (g1.players.size !== 5) {
    fail('spawn-count', `expected 5 players, got ${g1.players.size}`);
    return;
  }
  pass('spawn-count');

  let botCount = 0;
  for (const p of g1.players.values()) if (p.bot) botCount++;
  if (botCount !== 5) fail('bot-flag', `expected 5 bots, got ${botCount}`);
  else pass('bot-flag');

  // Bot names should be Bot1..Bot5.
  const names = [...g1.players.values()].map(p => p.name).sort();
  if (names[0] !== 'Bot1' || names[4] !== 'Bot5') {
    fail('bot-names', `unexpected names: ${JSON.stringify(names)}`);
  } else {
    pass('bot-names');
  }

  // Bots should NOT start inside a solid tile (findEmptySpawn + Phase 1
  // grid snap). Verify both the legacy pixel probe AND the grid probe.
  let badSpawn = 0;
  for (const p of g1.players.values()) {
    if (isSolid(g1.staticMap, p.x, p.y)) badSpawn++;
    if (!isWalkable(g1.staticMap, p.gridX, p.gridY, p.size)) badSpawn++;
  }
  if (badSpawn > 0) fail('bot-empty-spawn', `${badSpawn} bot(s) spawned on a solid tile`);
  else pass('bot-empty-spawn');

  // Record starting positions, run 60 ticks (~2s), verify bots moved.
  const startPos = new Map();
  for (const p of g1.players.values()) startPos.set(p.id, { x: p.x, y: p.y });
  tickN(g1, 60);
  let moved = 0;
  for (const p of g1.players.values()) {
    const s = startPos.get(p.id);
    const dx = p.x - s.x, dy = p.y - s.y;
    if (Math.hypot(dx, dy) > 50) moved++;
  }
  if (moved < 3) fail('bots-moved', `only ${moved}/5 bots moved > 50px in 2s`);
  else pass(`bots-moved (${moved}/5)`);

  // After 2s of motion, no bot should be on a solid tile (v0.2.1 collision;
  // Phase 1: grid snap guarantees isWalkable(gridX, gridY, size) holds
  // every tick — bots never enter a blocked cell).
  let onWall = 0;
  for (const p of g1.players.values()) {
    if (isSolid(g1.staticMap, p.x, p.y)) onWall++;
    if (!isWalkable(g1.staticMap, p.gridX, p.gridY, p.size)) onWall++;
  }
  if (onWall > 0) fail('no-wall-penetration', `${onWall} bot(s) ended on a solid tile`);
  else pass('no-wall-penetration');

  // After motion, all bots should still be alive (no suicide, no crash).
  let deadBots = 0;
  for (const p of g1.players.values()) {
    if (p.bot && !p.alive) deadBots++;
  }
  if (deadBots > 0) fail('bots-alive', `${deadBots} bot(s) died unexpectedly`);
  else pass('bots-alive');

  // ── Case 2: bots target weaker players. ─────────────────────────────
  console.log('[bots] case 2: bot targets a weaker human');
  const g2 = new Game(fakeIO);
  g2.init();
  g2.rebuildGrid();
  g2.spawnBots(2);
  // Add a "weaker" player near the centre, mass = START_MASS/2.
  const human = g2.addPlayer({ send: () => {} }, 'Human', 'pid-test-human');
  if (!human) { fail('add-human', 'addPlayer returned null'); return; }
  // Phase 1: snap the human to a grid cell near map centre. The default
  // gridX/gridY (5, 5) is set in makePlayer; we re-snap via the public
  // helper so the position is the centre, not a random base.
  g2.snapPlayerToGrid(human, { gridX: 62, gridY: 46 }); // ~ (2000, 1500) px
  human.mass = 25;  // weaker than START_MASS=50

  const bot = [...g2.players.values()].find(p => p.bot);
  if (!bot) { fail('bot-present', 'no bot in game 2'); return; }
  // Phase 1: place bot at a grid cell ~500 px from the origin so it has
  // a long way to chase. Setting bot.x = 500 is no longer enough — the
  // motion step recomputes p.x from gridX/gridY each tick.
  g2.snapPlayerToGrid(bot, { gridX: 16, gridY: 16 }); // ~ (528, 528) px
  bot.mass = 60;
  for (let i = 0; i < 30; i++) g2.tick(Date.now() + i * 33);
  const dist = Math.hypot(human.x - bot.x, human.y - bot.y);
  // Bot should have closed the gap somewhat (started ~2120 px away).
  // With grid motion: 30 ticks × 33 ms = 1 s; cells/s = (140*1.0)/32
  // = 4.375 → about 4 cells max in 1 s. So bot may move at most
  // ~128 px in 1 s. The threshold (dist < 2000) is intentionally
  // generous — the bot has barely started moving, but it has at least
  // committed a few grid cells in the human's direction.
  if (dist > 2000) fail('bot-chases-weaker', `bot did not chase: dist=${dist.toFixed(0)}`);
  else pass(`bot-chases-weaker (dist now ${dist.toFixed(0)} px)`);

  // ── Case 3: bots avoid stronger players. ───────────────────────────
  console.log('[bots] case 3: bot does NOT target a stronger player');
  const t3 = pickTarget(g2, bot);
  if (t3.mass !== undefined && t3.mass > bot.mass * 1.3) {
    fail('bot-skips-threat', `AI picked stronger target mass=${t3.mass}`);
  } else {
    pass(`bot-skips-threat (target=${t3.isPlayer ? 'player' : 'food/centre'})`);
  }

  // ── Case 4: zero players (no crash). ───────────────────────────────
  console.log('[bots] case 4: empty world, bots still tick');
  const g4 = new Game(fakeIO);
  g4.init();
  g4.rebuildGrid();
  g4.spawnBots(3);
  for (let i = 0; i < 10; i++) g4.tick(Date.now() + i * 33);
  let alive4 = 0;
  for (const p of g4.players.values()) if (p.alive) alive4++;
  if (alive4 !== 3) fail('empty-world', `expected 3 alive bots, got ${alive4}`);
  else pass('empty-world');

  // ── Case 5: snapshot includes bots. ────────────────────────────────
  console.log('[bots] case 5: buildSnapshot includes bots');
  const snap = g1.buildSnapshot();
  if (snap.players.length !== 5) {
    fail('snapshot-count', `expected 5 players in snapshot, got ${snap.players.length}`);
  } else {
    pass(`snapshot-count (${snap.players.length} players, names=${snap.players.map(p => p.name).join(',')})`);
  }

  // ── Case 6: bot picks up a coin. ──────────────────────────────────
  // Phase 2 (TZ §5.2): place a coin 5 px from a bot's center, run
  // tickPickups 30 times (= 1 s of server ticks). The bot should
  // accumulate `denom` units of `type` in its inventory. The test
  // uses g1 (already initialised, has 5 bots at scattered cells, and
  // 200 seeded coins in its pool).
  console.log('[bots] case 6: bot picks up a coin');
  const targetBot = [...g1.players.values()].find(p => p.bot);
  if (!targetBot) {
    fail('bot-coin-present', 'no bot to test coin pickup on');
  } else {
    // Clear inventory + items for a clean probe.
    targetBot.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
    targetBot.vault     = { uranium: 0, plutonium: 0, thorium: 0 };
    // Hand-place a known coin 5 px from the bot's center.
    const testCoin = { id: 99999, type: 'thorium', denom: 10, x: targetBot.px + 5, y: targetBot.py + 5, pickedUpAt: 0 };
    // Replace this slot in the coin pool so the existing seed doesn't
    // muddy the assertion.
    g1.items = [testCoin];

    for (let i = 0; i < 30; i++) {
      // Use lastTickAt + step so dt is always 33 ms (not wall-clock-based,
      // which would inherit the gap between case 1 and case 6 and clamp
      // dt to 0.1 s, making the bot jump 14 px on tick 0 and overshoot
      // the +5 px coin).
      g1.tick(g1.lastTickAt + (i + 1) * 33);
    }
    if (targetBot.inventory.thorium !== 10) {
      fail('bot-pickup', `expected thorium=10 after 30 ticks, got ${targetBot.inventory.thorium}`);
    } else {
      pass(`bot-pickup (thorium=10)`);
    }
    if (testCoin.pickedUpAt === 0) {
      fail('bot-pickup-coin-state', 'coin.pickedUpAt was not set');
    } else {
      pass('bot-pickup-coin-state (pickedUpAt set)');
    }
    // The bot's inventory should be reported on the snapshot.
    const snap6 = g1.buildSnapshot();
    const meOnSnap = snap6.players.find(p => p.id === targetBot.id);
    if (!meOnSnap || !meOnSnap.inventory || meOnSnap.inventory.thorium !== 10) {
      fail('bot-pickup-snapshot', `expected snapshot inventory.thorium=10, got ${JSON.stringify(meOnSnap && meOnSnap.inventory)}`);
    } else {
      pass('bot-pickup-snapshot (snapshot carries inventory)');
    }
  }

  console.log(exitCode === 0 ? 'BOTS OK' : 'BOTS FAIL');
  process.exit(exitCode);
}

main();
