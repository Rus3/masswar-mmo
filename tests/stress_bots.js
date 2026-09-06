// MassWar — bot-tester stress test (v0.3.0-pre24).
//
// This is an INSPECTION test, not a pass/fail test. It spawns
// 100-200 tester bots on a fresh Game, ticks for 600 ticks
// (20 s @ 30 Hz), and prints a summary. The user reads the
// output to verify the simulation holds up under load.
//
// The test is intentionally lightweight: no network, no
// snapshots, no client. It uses the same `Game` class the
// server uses; `Game.tick()` is the per-frame workhorse.
//
// The summary MUST include:
//   - tick count
//   - wallsBuilt
//   - wallsDestroyed
//   - wallsRepaired
//   - wallsGhostRestored
//   - buildingsDestroyed
//   - total tester bot count at end (some may have died)
//   - game.ghostWalls.length at end
//   - elapsed ms
//
// Exit code is ALWAYS 0. The test runner (`run_tests.js`) skips
// this file — it's invoked explicitly via `node tests/stress_bots.js`
// (or with `MASSWAR_TESTER_BOTS=N` to override the default 150).
//
// Acceptance criteria for v0.3.0-pre24 (per the phase24 spec):
//   - 100-200 tester bots spawned.
//   - 5-10 player-built walls present for the testers to destroy.
//   - 3 builder bots spawned; they should restore from ghosts as
//     the testers destroy walls.
//   - The summary output is informative (not all-zero).
const { Game } = require('../src/game');
const { placeBuilding } = require('../src/systems/buildings');

const STRESS_TICKS = 600;          // 20 s @ 30 Hz
const DEFAULT_TESTER_COUNT = 150;
const testerCount = Number(process.env.MASSWAR_TESTER_BOTS) || DEFAULT_TESTER_COUNT;

console.log(`[stress_bots] starting — ${testerCount} tester bots, ${STRESS_TICKS} ticks`);

const g = new Game({});
g.init();
// init() spawns 3 builder bots automatically. We'll also spawn
// the tester bots via the env-driven init path (or here, to be
// safe across test runners that don't set the env).
if (testerCount > 0) g.spawnTesterBots(testerCount);

// Seed player-built walls in several locations. The real map
// has scattered brick (and a sand overlay) so not every cell is
// buildable; we try a 10x1 row plus a 1x10 column and accept
// whatever placeBuilding accepts. The goal is to give the
// testers SOMETHING to shoot at — even a few walls are enough to
// make the counters non-zero.
//
// We also spawn a few "decoy" enemy players near the walls to
// attract the testers (testers are fighter-hybrid; they chase
// the nearest player, and if there's a player next to a wall,
// the tester will fire at the player + accidentally hit the wall).
const { makePlayer } = require('../src/player');
const me = [...g.players.values()][0];  // any existing player (the first builder bot)
const fakePlayer = makePlayer('FakeOwner', null);
fakePlayer.alive = true;
fakePlayer.tier = 'scout';
fakePlayer.inventory = { uranium: 1e9, plutonium: 1e9, thorium: 1e9 };
fakePlayer._game = g;

// Try a 10x1 horizontal strip near the top.
let placedCount = 0;
for (let i = 0; i < 10; i++) {
  const r = placeBuilding(g, fakePlayer, 'wall', 20 + i, 20);
  if (r.ok) placedCount++;
}
// And a 1x10 vertical strip in the middle (around the map center).
for (let i = 0; i < 10; i++) {
  const r = placeBuilding(g, fakePlayer, 'wall', 60, 30 + i);
  if (r.ok) placedCount++;
}

// Spawn 5 "decoy" human players near the wall clusters so the
// testers (fighter-hybrid) have someone to engage. We use the
// real `makePlayer` so all the player fields (effects, vault,
// etc.) are present.
for (let i = 0; i < 5; i++) {
  const decoy = makePlayer(`Decoy${i + 1}`, null);
  decoy.bot = false;
  decoy.alive = true;
  decoy.tier = 'scout';
  decoy.color = '#cccccc';
  // Position the decoy right next to the horizontal wall strip.
  decoy.gridX = 20 + i;
  decoy.gridY = 22;
  const cx = decoy.gridX * 32 + 32;
  const cy = decoy.gridY * 32 + 32;
  decoy.px = cx; decoy.py = cy;
  decoy.x = cx; decoy.y = cy;
  decoy.autoFire = true;  // hold fire — attract testers
  g.players.set(decoy.id, decoy);
}

// Snapshot the initial state for the summary.
const initialWalls = g.volumetricBuildings.length;
const initialGhosts = g.ghostWalls.length;
const initialAlive = [...g.testerBots.values()].filter(p => p.alive).length;
const startMs = Date.now();

// Run the simulation.
for (let i = 0; i < STRESS_TICKS; i++) {
  g.tick(startMs + i * 33);
}

const elapsed = Date.now() - startMs;
const s = g.stats || {};
const aliveAtEnd = [...g.testerBots.values()].filter(p => p.alive).length;
const totalAtEnd = g.testerBots.size;
const testerKills = [...g.testerBots.values()].reduce((a, p) => a + (p.kills || 0), 0);
const testerDeaths = [...g.testerBots.values()].reduce((a, p) => a + (p.deaths || 0), 0);

console.log('');
console.log('=== STRESS TEST SUMMARY ===');
console.log(`tester count:         ${testerCount} (target)`);
console.log(`tester count at end:  ${totalAtEnd}`);
console.log(`alive testers:        ${aliveAtEnd}`);
console.log(`tester kills total:   ${testerKills}`);
console.log(`tester deaths total:  ${testerDeaths}`);
console.log(`initial walls:        ${initialWalls}`);
console.log(`walls built:          ${s.wallsBuilt || 0}`);
console.log(`walls destroyed:      ${s.wallsDestroyed || 0}`);
console.log(`walls repaired:       ${s.wallsRepaired || 0}`);
console.log(`walls restored:       ${s.wallsGhostRestored || 0}`);
console.log(`buildings destroyed:  ${s.buildingsDestroyed || 0}`);
console.log(`initial ghosts:       ${initialGhosts}`);
console.log(`ghost walls now:      ${g.ghostWalls.length}`);
console.log(`tick count:           ${s.tickCount || 0}`);
console.log(`elapsed:              ${elapsed} ms`);
console.log('=== END STRESS TEST ===');

// Exit 0 — this is always an inspection test, never a failure.
process.exit(0);
