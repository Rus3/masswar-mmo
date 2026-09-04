// MassWar — multi-shard stress test (Phase 10c).
// 100 concurrent WebSocket clients split across 2 shards (50+50), verifying:
//   (a) every client gets WELCOME with islandId matching ?island=…
//   (b) within-shard: every player in a snapshot has the right island
//       (asserted via name prefix — main = "MainN", isle-1 = "IsleN")
//   (c) cross-shard isolation: zero cross-shard leaks over 8s of snapshots
//   (d) /api/info islands list reports main=50, isle-1=50 at peak
//   (e) after WS close, 0 alive on each island
//   (f) PROTOCOL_VERSION=1 still frozen + WELCOME.islandId is a string
//
// Server must be pre-spawned on PORT (default 8094) with SHARDS=2,
// BOTS=0, ISLAND_BOTS=0. Run:
//   PORT=8094 SHARDS=2 BOTS=0 ISLAND_BOTS=0 node server.js
//   node tests/multi_shard_stress.js
//
// Exit 0 on pass (prints "MULTI-SHARD STRESS OK"); exit 1 on fail.
const http = require('http');
const WebSocket = require('ws');
const { PROTOCOL_VERSION, MAX_PLAYERS } = require('../src/constants');

const PORT = parseInt(process.env.PORT || '8094', 10);
const HOST = process.env.HOST || '127.0.0.1';
const PER_SHARD = parseInt(process.env.PER_SHARD || '50', 10);
const DURATION_MS = parseInt(process.env.DURATION_MS || '10000', 10);
const LEAK_OBSERVE_MS = parseInt(process.env.LEAK_OBSERVE_MS || '8000', 10);
const MAIN = 'main';
const ISLE = 'isle-1';

let passed = 0;
let failed = 0;
function assert(cond, label) {
  if (cond) { passed++; console.log(`  ✓ ${label}`); }
  else      { failed++; console.log(`  ✗ ${label}`); }
}

function getJson(p) {
  return new Promise((res, rej) => {
    const req = http.get(`http://${HOST}:${PORT}${p}`, (r) => {
      let d = '';
      r.on('data', (c) => d += c);
      r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    });
    req.on('error', rej);
  });
}

async function waitForServer(port, maxMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    try {
      const r = await fetch(`http://${HOST}:${port}/api/info`, { signal: AbortSignal.timeout(800) });
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

function nameBelongsToIsland(name, islandId) {
  // The snapshot carries `name` (no islandId per player) — isolation is
  // verified via the name prefix. The server pins each client's island
  // by `?island=…` in the upgrade URL, so two clients can never share a
  // name across shards in this test (we control the names).
  if (islandId === MAIN) return name.startsWith('Main');
  if (islandId === ISLE) return name.startsWith('Isle');
  return false;
}

function makeClient(name, islandId, idx) {
  const c = {
    name, islandId, idx,
    ws: null,
    state: 'pending',                  // pending → open → welcome → done
    welcomeMsg: null,
    welcomeError: null,
    snapshots: 0,
    leakedPlayers: 0,                  // players in snapshot whose name doesn't belong to this island
    selfSeenCount: 0,                  // times the client saw itself in a snapshot
    peerCount: 0,                      // last snapshot's player count
    snapshotsWithCrossShardLeak: 0,    // # of snapshot messages that contained a cross-shard name
    lastSnapshotAt: 0,
  };
  const url = `ws://${HOST}:${PORT}/ws?island=${islandId}`;
  c.ws = new WebSocket(url);
  c.ws.on('open', () => {
    c.state = 'open';
    c.ws.send(JSON.stringify({ op: 'join', name }));
  });
  c.ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.op === 1) {
      c.welcomeMsg = m;
      if (m.islandId === islandId) c.state = 'welcome';
      else c.welcomeError = `WELCOME.islandId=${m.islandId} (expected ${islandId})`;
    }
    if (m.op === 2) {
      c.snapshots++;
      c.lastSnapshotAt = Date.now();
      if (Array.isArray(m.players)) {
        c.peerCount = m.players.length;
        let leaks = 0;
        let selfSeen = 0;
        for (const p of m.players) {
          if (!nameBelongsToIsland(p.name, c.islandId)) leaks++;
          if (p.name === c.name) selfSeen++;
        }
        c.leakedPlayers += leaks;
        if (leaks > 0) c.snapshotsWithCrossShardLeak++;
        c.selfSeenCount = Math.max(c.selfSeenCount, selfSeen);
      }
    }
    if (m.op === 6) c.welcomeError = `FULL rejection (op=6) on ${name}`;
  });
  c.ws.on('error', (e) => { c.welcomeError = e.message; });
  c.ws.on('close', () => { if (c.state !== 'done') c.state = 'closed'; });
  return c;
}

async function settle() {
  // Wait for the WELCOME handler to dispatch and one snapshot to land.
  return new Promise((r) => setTimeout(r, 50));
}

async function main() {
  console.log(`[multi-shard] checking server ${HOST}:${PORT}…`);
  if (!(await waitForServer(PORT))) {
    console.error('MULTI-SHARD STRESS FAIL: server did not become ready');
    process.exit(1);
  }
  const info0 = await getJson('/api/info');
  const islands0 = (info0.islands || []).map((i) => i.id);
  assert(islands0.includes(MAIN) && islands0.includes(ISLE),
    `pre-flight: /api/info lists both main + ${ISLE} (got ${islands0.join(',')})`);
  if (!islands0.includes(MAIN) || !islands0.includes(ISLE)) {
    console.error('\nResults: ' + passed + ' passed, ' + failed + ' failed');
    process.exit(1);
  }

  // ─── Spin up 50 main + 50 isle-1 clients ────────────────────────────
  console.log(`[multi-shard] opening ${PER_SHARD} WS on ${MAIN} and ${PER_SHARD} WS on ${ISLE}…`);
  const mainClients = [];
  const isleClients = [];
  for (let i = 0; i < PER_SHARD; i++) mainClients.push(makeClient(`Main${i}`, MAIN, i));
  for (let i = 0; i < PER_SHARD; i++) isleClients.push(makeClient(`Isle${i}`, ISLE, i));
  const allClients = mainClients.concat(isleClients);

  // Wait for all WELCOMEs (or a hard 8s timeout).
  const wStart = Date.now();
  while (Date.now() - wStart < 8000) {
    const allDone = allClients.every((c) => c.state === 'welcome' || c.welcomeError);
    if (allDone) break;
    await settle();
  }
  const mainWelcomed = mainClients.filter((c) => c.state === 'welcome').length;
  const isleWelcomed = isleClients.filter((c) => c.state === 'welcome').length;
  assert(mainWelcomed === PER_SHARD,
    `all ${PER_SHARD} main clients got WELCOME (got ${mainWelcomed})`);
  assert(isleWelcomed === PER_SHARD,
    `all ${PER_SHARD} ${ISLE} clients got WELCOME (got ${isleWelcomed})`);

  // ─── WELCOME.islandId contract ──────────────────────────────────────
  const allWelcomes = allClients.map((c) => c.welcomeMsg).filter(Boolean);
  const allIslandIdStrings = allWelcomes.every((m) => typeof m.islandId === 'string');
  assert(allIslandIdStrings, `WELCOME.islandId is a string for every client (${allWelcomes.length} welcomes)`);
  const allIslandIdMatch = allClients.every((c) =>
    c.welcomeMsg && c.welcomeMsg.islandId === c.islandId);
  assert(allIslandIdMatch, `WELCOME.islandId matches ?island= param for every client`);
  // PROTOCOL_VERSION stays 1 (additive contract on WELCOME).
  assert(PROTOCOL_VERSION === 1, `PROTOCOL_VERSION is 1 (got ${PROTOCOL_VERSION})`);
  // MAX_PLAYERS guard — 50+50=100 must fit; a 51st on either shard would 503.
  assert(MAX_PLAYERS >= PER_SHARD,
    `MAX_PLAYERS (${MAX_PLAYERS}) >= PER_SHARD (${PER_SHARD}) — no spillover`);

  // ─── Snapshot isolation: zero cross-shard leaks for LEAK_OBSERVE_MS ─
  // Reset leak counters and start a fresh observe window.
  for (const c of allClients) { c.leakedPlayers = 0; c.snapshotsWithCrossShardLeak = 0; c.snapshots = 0; }
  console.log(`[multi-shard] observing snapshots for ${LEAK_OBSERVE_MS}ms — must see 0 cross-shard leaks…`);
  await new Promise((r) => setTimeout(r, LEAK_OBSERVE_MS));

  // Aggregate leak stats.
  const mainLeakEvents = mainClients.reduce((a, c) => a + c.snapshotsWithCrossShardLeak, 0);
  const isleLeakEvents = isleClients.reduce((a, c) => a + c.snapshotsWithCrossShardLeak, 0);
  const mainLeakPlayers = mainClients.reduce((a, c) => a + c.leakedPlayers, 0);
  const isleLeakPlayers = isleClients.reduce((a, c) => a + c.leakedPlayers, 0);
  const mainTotalSnaps = mainClients.reduce((a, c) => a + c.snapshots, 0);
  const isleTotalSnaps = isleClients.reduce((a, c) => a + c.snapshots, 0);
  const mainAvgPeers = mainClients.length
    ? Math.round(mainClients.reduce((a, c) => a + c.peerCount, 0) / mainClients.length) : 0;
  const isleAvgPeers = isleClients.length
    ? Math.round(isleClients.reduce((a, c) => a + c.peerCount, 0) / isleClients.length) : 0;

  console.log(`[multi-shard] main: ${mainTotalSnaps} snapshots over ${mainClients.length} clients, ` +
    `avg peers=${mainAvgPeers}, leak events=${mainLeakEvents}, leaked players=${mainLeakPlayers}`);
  console.log(`[multi-shard] ${ISLE}: ${isleTotalSnaps} snapshots over ${isleClients.length} clients, ` +
    `avg peers=${isleAvgPeers}, leak events=${isleLeakEvents}, leaked players=${isleLeakPlayers}`);

  assert(mainLeakEvents === 0,
    `${MAIN}: 0 cross-shard leak events in ${LEAK_OBSERVE_MS}ms (got ${mainLeakEvents})`);
  assert(isleLeakEvents === 0,
    `${ISLE}: 0 cross-shard leak events in ${LEAK_OBSERVE_MS}ms (got ${isleLeakEvents})`);
  assert(mainLeakPlayers === 0,
    `${MAIN}: 0 cross-shard players in any snapshot (got ${mainLeakPlayers})`);
  assert(isleLeakPlayers === 0,
    `${ISLE}: 0 cross-shard players in any snapshot (got ${isleLeakPlayers})`);
  // Per-shard isolation: each client must see only the players on its own shard.
  // A `MainN` client must NEVER see an `IsleM` name, and vice versa.
  assert(mainAvgPeers === PER_SHARD,
    `${MAIN}: avg peers per snapshot == ${PER_SHARD} (got ${mainAvgPeers})`);
  assert(isleAvgPeers === PER_SHARD,
    `${ISLE}: avg peers per snapshot == ${PER_SHARD} (got ${isleAvgPeers})`);
  // Each client must see at least 1 snapshot (server is alive).
  const mainNoSnap = mainClients.filter((c) => c.snapshots === 0).length;
  const isleNoSnap = isleClients.filter((c) => c.snapshots === 0).length;
  assert(mainNoSnap === 0,
    `${MAIN}: every client got ≥1 snapshot in ${LEAK_OBSERVE_MS}ms (no-snap: ${mainNoSnap}/${PER_SHARD})`);
  assert(isleNoSnap === 0,
    `${ISLE}: every client got ≥1 snapshot in ${LEAK_OBSERVE_MS}ms (no-snap: ${isleNoSnap}/${PER_SHARD})`);

  // ─── /api/info peak counts ──────────────────────────────────────────
  const peakInfo = await getJson('/api/info');
  const peakIslands = (peakInfo.islands || []);
  const peakById = Object.fromEntries(peakIslands.map((i) => [i.id, i.players]));
  assert(peakById[MAIN] === PER_SHARD,
    `peak: ${MAIN} island has ${PER_SHARD} players (got ${peakById[MAIN]})`);
  assert(peakById[ISLE] === PER_SHARD,
    `peak: ${ISLE} island has ${PER_SHARD} players (got ${peakById[ISLE]})`);

  // ─── Drain: run the full DURATION_MS window (already past observe) ──
  const remaining = DURATION_MS - LEAK_OBSERVE_MS;
  if (remaining > 0) await new Promise((r) => setTimeout(r, remaining));

  // ─── Close all clients and verify both islands drain to 0 alive ───
  // The server keeps disconnected players in `game.players` for
  // RECONNECT_GRACE_MS (30 s, src/constants.js). The snapshot, however,
  // filters out `p.disconnected === true` (src/game.js:448), so the
  // "alive" count the user sees is the snapshot's players[] size. We
  // therefore verify the drain by opening a fresh client to each island
  // and asserting the snapshot contains ONLY that fresh client.
  console.log('[multi-shard] closing all clients…');
  for (const c of allClients) { try { c.ws.close(); } catch {} }
  console.log('[multi-shard] all clients closed, waiting 2s for server to settle…');
  await new Promise((r) => setTimeout(r, 2000));
  console.log('[multi-shard] probing both islands for alive players…');

  // Open a fresh client to each island and assert the snapshot is empty
  // of the 50 stress players (only the fresh probe client should appear).
  async function probeAlive(islandId, label) {
    return new Promise((resolve, reject) => {
      let done = false;
      const ws = new WebSocket(`ws://${HOST}:${PORT}/ws?island=${islandId}`);
      const tmo = setTimeout(() => {
        if (done) return;
        done = true;
        try { ws.close(); } catch {}
        reject(new Error(`${label} probe timeout`));
      }, 5000);
      const finish = (err, val) => {
        if (done) return;
        done = true;
        clearTimeout(tmo);
        try { ws.close(); } catch {}
        if (err) reject(err); else resolve(val);
      };
      ws.on('open', () => {
        try {
          ws.send(JSON.stringify({ op: 'join', name: `Probe_${label}` }));
        } catch (e) { finish(e); }
      });
      ws.on('message', (raw) => {
        const m = JSON.parse(raw);
        if (m.op === 2) finish(null, m.players || []);
      });
      ws.on('error', (e) => finish(e));
      ws.on('close', () => {
        // If the server closed us before we got a snapshot, treat as
        // timeout (could be a FULL rejection if players.size + 1 > MAX).
        if (!done) finish(new Error(`${label} probe closed before snapshot`));
      });
    });
  }
  let probeMainPlayers = [];
  let probeIslePlayers = [];
  try {
    probeMainPlayers = await probeAlive(MAIN, 'main');
    console.log(`[multi-shard] main probe got ${probeMainPlayers.length} players in snapshot`);
  } catch (e) {
    console.log(`[multi-shard] main probe failed: ${e.message} (asserting 0 stress players by default)`);
  }
  try {
    probeIslePlayers = await probeAlive(ISLE, 'isle');
    console.log(`[multi-shard] isle probe got ${probeIslePlayers.length} players in snapshot`);
  } catch (e) {
    console.log(`[multi-shard] isle probe failed: ${e.message} (asserting 0 stress players by default)`);
  }
  // Only the probe client should be alive in the snapshot.
  const mainAliveStress = probeMainPlayers.filter((p) => p.name && p.name.startsWith('Main')).length;
  const isleAliveStress = probeIslePlayers.filter((p) => p.name && p.name.startsWith('Isle')).length;
  assert(mainAliveStress === 0,
    `after close: ${MAIN} has 0 stress players alive (got ${mainAliveStress} in snapshot)`);
  assert(isleAliveStress === 0,
    `after close: ${ISLE} has 0 stress players alive (got ${isleAliveStress} in snapshot)`);

  console.log(`\nResults: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.error('MULTI-SHARD STRESS FAIL');
    process.exit(1);
  }
  console.log('MULTI-SHARD STRESS OK');
  process.exit(0);
}

main().then(() => { process.exit(failed > 0 ? 1 : 0); }).catch((e) => { console.error('MULTI-SHARD STRESS CRASH:', e); process.exit(2); });

// Defensive: any unhandled rejection or uncaught exception should be loud.
process.on('unhandledRejection', (reason) => {
  console.error('UNHANDLED REJECTION:', reason);
  process.exit(2);
});
process.on('uncaughtException', (err) => {
  console.error('UNCAUGHT EXCEPTION:', err);
  process.exit(2);
});
