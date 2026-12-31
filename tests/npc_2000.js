// MassWar — TZ v11 perf: 2000 NPC tanks tick benchmark.
// Spawns 2000 bots on a fresh Game, ticks 60 times at 33 ms and reports
// avg/p95/max tick time. Budget: avg tick <= 33 ms (30 Hz server tick).
// Run: node tests/npc_2000.js

const { Game } = require('../src/game');

const N = Number(process.env.N) || 2000;
const TICKS = Number(process.env.TICKS) || 60;

const g = new Game({});
g.init();
const spawnT0 = Date.now();
g.spawnBots(N);
const spawnMs = Date.now() - spawnT0;

const times = [];
const base = Date.now();
for (let i = 0; i < TICKS; i++) {
  const t0 = process.hrtime.bigint();
  g.tick(base + (i + 1) * 33);
  times.push(Number(process.hrtime.bigint() - t0) / 1e6);
}
const sorted = times.slice().sort((a, b) => a - b);
const avg = times.reduce((a, b) => a + b, 0) / times.length;
const p50 = sorted[Math.floor(TICKS * 0.5)];
const p95 = sorted[Math.floor(TICKS * 0.95)];
const max = sorted[TICKS - 1];

console.log(`[npc_2000] bots=${N} players=${g.players.size} spawn=${spawnMs}ms`);
console.log(`[npc_2000] tick avg=${avg.toFixed(1)}ms p50=${p50.toFixed(1)}ms p95=${p95.toFixed(1)}ms max=${max.toFixed(1)}ms (budget 33ms)`);
const ok = g.players.size >= N && avg <= 33;
console.log(ok ? 'NPC_2000 OK' : 'NPC_2000 FAIL');
process.exit(ok ? 0 : 1);
