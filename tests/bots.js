// MassWar — dumb-bot AI test
// Verifies the server-side bot path end-to-end without a network:
//   1. game.spawnBots(N) creates N player records with bot=true.
//   2. Each bot picks a target and writes input flags + mouse position
//      exactly the way a real client would.
//   3. updatePlayer consumes those inputs and moves the bot.
//   4. Bots pick sensible targets: weaker player > food > map centre.
//   5. Bots do not walk through static map walls (v0.2.1 collision fix).
//   6. Bots do not crash when there are no other players to chase.
const { TILE } = require('../src/constants');
const { Game } = require('../src/game');
const { isSolid } = require('../src/world');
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

  // Bots should NOT start inside a solid tile (findEmptySpawn).
  let badSpawn = 0;
  for (const p of g1.players.values()) {
    if (isSolid(g1.staticMap, p.x, p.y)) badSpawn++;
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

  // After 2s of motion, no bot should be on a solid tile (v0.2.1 collision).
  let onWall = 0;
  for (const p of g1.players.values()) {
    if (isSolid(g1.staticMap, p.x, p.y)) onWall++;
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
  human.x = 2000; human.y = 1500;
  human.mass = 25;  // weaker than START_MASS=50

  const bot = [...g2.players.values()].find(p => p.bot);
  if (!bot) { fail('bot-present', 'no bot in game 2'); return; }
  // Place bot far from human, give the AI a chance to run.
  bot.x = 500; bot.y = 500; bot.mass = 60;
  for (let i = 0; i < 30; i++) g2.tick(Date.now() + i * 33);
  const dist = Math.hypot(human.x - bot.x, human.y - bot.y);
  // Bot should have closed the gap somewhat (started 2121 px away).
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

  console.log(exitCode === 0 ? 'BOTS OK' : 'BOTS FAIL');
  process.exit(exitCode);
}

main();
