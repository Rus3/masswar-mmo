// MassWar — server bootstrap
// Port 8080 (frozen), express for static, ws for realtime.
// Phase 10a (TZ v0.6 §11.7): single port 8080 routes WebSocket
// upgrades to one of N in-process islands via the `?island=<id>`
// query param. Default (no param) → `pickLeastLoaded()`.
const path = require('path');
const http = require('http');
const url = require('url');
const express = require('express');
const { WebSocketServer } = require('ws');
const { ShardManager } = require('./src/shard_manager');
const net = require('./src/net');
const { OP, PID_REGEX } = require('./src/constants');
const crypto = require('crypto');

const PORT = parseInt(process.env.PORT || '8080', 10);
const HOST = process.env.HOST || '0.0.0.0';
const SHARDS = parseInt(process.env.SHARDS || '1', 10);
const ISLAND_BOTS = parseInt(process.env.ISLAND_BOTS || '0', 10);
const BOT_COUNT = parseInt(process.env.BOTS || '0', 10); // legacy: applies to 'main'

// Validate client-provided persistent id. Returns the trimmed pid or null.
// An invalid pid is treated the same as "no pid" — old clients keep working.
function validatePid(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  return PID_REGEX.test(s) ? s : null;
}

// Generate a server-side pid for clients that don't bring one.
function generatePid() {
  return 'srv-' + crypto.randomBytes(8).toString('hex');
}

// Parse `?island=<id>` from a request URL. Returns the island id or null.
function parseIslandId(reqUrl) {
  try {
    const parsed = url.parse(reqUrl, true);
    const id = parsed.query && parsed.query.island;
    if (typeof id !== 'string') return null;
    const trimmed = id.trim();
    if (!trimmed) return null;
    // Conservative id charset: letters, digits, dash, underscore. Limit length.
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(trimmed)) return null;
    return trimmed;
  } catch { return null; }
}

const app = express();
app.use(express.json({ limit: '64kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Multi-island orchestrator. Creates 'main' in the constructor.
const shards = new ShardManager();

// Pre-create N islands: 'main' (seed 42) + 'isle-1'..'isle-(N-1)' (43..).
if (SHARDS > 1) {
  for (let i = 1; i < SHARDS; i++) {
    shards.getOrCreate('isle-' + i, { seed: 42 + i, bots: ISLAND_BOTS });
  }
  console.log(`[MassWar] pre-created ${SHARDS} islands (SHARDS=${SHARDS}, ISLAND_BOTS=${ISLAND_BOTS})`);
}

// Legacy BOTS=N path — applies to 'main' for backward compatibility with
// scripts / docs that pre-date Phase 10a.
if (BOT_COUNT > 0) {
  const main = shards.get('main');
  if (main && main.game.players.size === 0 && main.botCount === 0) {
    main.game.spawnBots(BOT_COUNT);
    main.botCount = BOT_COUNT;
    console.log(`[MassWar] spawned ${BOT_COUNT} bots on 'main' (legacy BOTS env)`);
  }
} else if (ISLAND_BOTS > 0 && SHARDS <= 1) {
  // Apply ISLAND_BOTS to 'main' too when only 1 island is configured.
  const main = shards.get('main');
  if (main && main.botCount === 0) {
    main.game.spawnBots(ISLAND_BOTS);
    main.botCount = ISLAND_BOTS;
  }
}

app.get('/api/info', (req, res) => {
  const main = shards.get('main');
  // Backward-compatible single-island view: report 'main' stats.
  res.json({
    name: 'MassWar',
    version: require('./package.json').version,
    protocol: require('./src/constants').PROTOCOL_VERSION,
    players: main.game.players.size,
    capacity: require('./src/constants').MAX_PLAYERS,
    uptime: (Date.now() - main.createdAt) / 1000,
    // Phase 10a: additive field — clients ignore it.
    islands: shards.list(),
  });
});

// Phase 10a: dedicated multi-island endpoint. Returns the full shard roster.
app.get('/api/islands', (req, res) => {
  res.json({ islands: shards.list(), total: shards.size() });
});

app.get('/api/health', (req, res) => res.json({ ok: true, t: Date.now() }));

const server = http.createServer(app);

// noServer=true gives us manual control over the upgrade handshake so
// we can parse the `?island=<id>` query param and pick a shard.
const wss = new WebSocketServer({ noServer: true });

wss.on('connection', (ws, req, island) => {
  // initial: client sends 'join' with name (and optional pid)
  let joined = false;
  ws.on('message', (raw) => {
    if (joined) return; // protocol: first message MUST be join
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || msg.op !== 'join') return;
    const name = (msg.name || '').toString().slice(0, 20);
    // Optional persistent id for reconnect. Invalid → no pid (no re-attach).
    const providedPid = validatePid(msg.pid);
    const pid = providedPid || generatePid();
    const p = island.game.addPlayer(ws, name, pid);
    if (!p) {
      ws.send(JSON.stringify({ op: OP.EVENT, t: Date.now(), ev: { t: 'full' } }));
      ws.close();
      return;
    }
    joined = true;
    // WELCOME packet: my id, serverStart, world seed, pid, islandId.
    // `islandId` is additive — PROTOCOL_VERSION=1 unchanged.
    ws.send(JSON.stringify({
      op: OP.WELCOME,
      id: p.id,
      name: p.name,
      color: p.color,
      pid: p.pid,
      t: Date.now(),
      serverStart: island.game.startedAt,
      seed: island.seed,
      islandId: island.id,
    }));
  });
  net.attach(island.game, ws);
});

server.on('upgrade', (req, socket, head) => {
  // Only handle the canonical `/ws` path. Reject other paths (let
  // express handle them via a 400 close, or just terminate).
  const parsed = url.parse(req.url);
  if (parsed.pathname !== '/ws') {
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    socket.destroy();
    return;
  }
  // Resolve target island: explicit `?island=<id>` or least-loaded.
  let island = null;
  const requested = parseIslandId(req.url);
  if (requested && shards.has(requested)) {
    island = shards.get(requested);
  } else {
    island = shards.pickLeastLoaded();
  }
  if (!island) {
    socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req, island);
  });
});

// Heartbeat: kill dead sockets (per-WS — ws library tracks isAlive).
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  }
}, 30000);

// Game tick — one tick per island, in series (MVP: single process).
setInterval(() => {
  const now = Date.now();
  for (const isl of shards.islands.values()) isl.game.tick(now);
}, 1000 / 30);

// Snapshot push — one snapshot per island, sent only to that island's ws clients.
setInterval(() => {
  for (const isl of shards.islands.values()) {
    const sockets = isl.game.bySocket;
    if (sockets.size === 0) {
      isl.game.drainEvents();
      continue;
    }
    const snap = JSON.stringify(isl.game.buildSnapshot());
    const evs = JSON.stringify({ op: OP.EVENT, t: Date.now(), ev: isl.game.drainEvents() });
    for (const ws of sockets.keys()) {
      if (ws.readyState !== ws.OPEN) continue;
      ws.send(snap);
      if (evs.length > 30) ws.send(evs);
    }
  }
}, 1000 / 15);

// Server time ping (echoes client's st) — per-island.
setInterval(() => {
  for (const isl of shards.islands.values()) {
    for (const ws of isl.game.bySocket.keys()) {
      if (ws.readyState !== ws.OPEN) continue;
      ws.send(JSON.stringify({ op: OP.PING, t: Date.now() }));
    }
  }
}, 5000);

server.listen(PORT, HOST, () => {
  const main = shards.get('main');
  console.log(`[MassWar] listening on http://${HOST}:${PORT}  (ws: /ws)`);
  console.log(`[MassWar] shard roster: ${shards.size()} island(s) — ${shards.list().map(s => s.id).join(', ')}`);
  console.log(`[MassWar] world ${require('./src/constants').WORLD_W}x${require('./src/constants').WORLD_H} (seed=${main.seed})`);
});
