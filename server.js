// MassWar — server bootstrap
// Port 8080 (frozen), express for static, ws for realtime.
// Phase 10a (TZ v0.6 §11.7): single port 8080 routes WebSocket
// upgrades to one of N in-process islands via the `?island=<id>`
// query param. Default (no param) → `pickLeastLoaded()`.
//
// Phase 10b: WHATWG URL parsing (replaces the legacy `url.parse`,
// which is DEP0169-deprecated as of Node 24) + a new `POST /api/migrate`
// endpoint for in-process player transfer between islands.
const path = require('path');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');
const { ShardManager } = require('./src/shard_manager');
const net = require('./src/net');
const { OP, PID_REGEX, MAX_PLAYERS } = require('./src/constants');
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

// Parse a request URL using the WHATWG URL API. The legacy `url.parse()`
// emits DEP0169 in Node ≥ 18; `new URL(reqUrl, base)` is the modern
// replacement and is the canonical path in Node 24. Returns an object
// with `pathname` and `queryParams` (or null on malformed URLs).
//
// `reqUrl` may be a path-only string like "/ws?island=main" or a
// full URL — we pass the request's host as the base so the WHATWG
// parser is happy with the path-only form.
function parseRequestUrl(reqUrl) {
  try {
    const proto = (reqUrl && reqUrl.startsWith('wss://')) ? 'wss://' : 'http://';
    const u = new URL(reqUrl, proto + (HOST === '0.0.0.0' ? 'localhost' : HOST) + ':' + PORT);
    const qp = {};
    for (const [k, v] of u.searchParams) qp[k] = v;
    return { pathname: u.pathname, queryParams: qp };
  } catch { return null; }
}

// Parse `?island=<id>` from a request URL. Returns the island id or null.
function parseIslandId(reqUrl) {
  const u = parseRequestUrl(reqUrl);
  if (!u) return null;
  const id = u.queryParams.island;
  if (typeof id !== 'string') return null;
  const trimmed = id.trim();
  if (!trimmed) return null;
  // Conservative id charset: letters, digits, dash, underscore. Limit length.
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(trimmed)) return null;
  return trimmed;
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

// Phase 10b: in-process player migration between islands.
// Request body: { pid: string, from?: string, to?: string }
//   pid: the player's persistent id (required)
//   to:  target island id (required). If the target doesn't exist or
//        is full, the server auto-falls back to `pickLeastLoaded()`
//        and reports the chosen target back to the client.
//   from: source island id (optional; informational, helps the
//        server locate the player faster).
//
// Response (200): { ok: true, target: <islandId>, seed: <number>, from: <islandId>, pid }
// Response (400): { ok: false, reason: 'no-pid' | 'bad-target' | … }
// Response (404): { ok: false, reason: 'no-such-island' } (when `to` is
//                 specified explicitly and the server can't honour it)
// Response (503): { ok: false, reason: 'all-islands-full' }
//
// Server is authoritative on the target island. The client's `to` is
// honoured ONLY if (a) the island exists, (b) it has room for a new
// player. Otherwise the server falls back to `pickLeastLoaded()`.
app.post('/api/migrate', (req, res) => {
  const body = req.body || {};
  const pid = validatePid(body.pid);
  if (!pid) {
    return res.status(400).json({ ok: false, reason: 'no-pid' });
  }
  // Build the snapshot from the SOURCE island (or any island the
  // player is currently on). If the player isn't on any island we
  // still attempt a "new player on the target" — useful for clients
  // that want to seed themselves on a specific shard on first join.
  const snap = shards.getSnapshot(pid);
  // Decide the target island.
  const requestedTo = (typeof body.to === 'string') ? body.to.trim() : '';
  let target = null;
  if (requestedTo && /^[A-Za-z0-9_-]{1,32}$/.test(requestedTo) && shards.has(requestedTo)) {
    target = shards.get(requestedTo);
  } else if (requestedTo) {
    // Client asked for a specific island that doesn't exist (or
    // has an invalid id). Honour the explicit form with a 404.
    return res.status(404).json({ ok: false, reason: 'no-such-island', to: requestedTo });
  } else {
    target = shards.pickLeastLoaded();
  }
  if (!target) {
    return res.status(503).json({ ok: false, reason: 'no-islands' });
  }
  if (target.game.players.size >= MAX_PLAYERS) {
    // 503 is the right shape for "server can't accept more right now".
    return res.status(503).json({
      ok: false, reason: 'target-full', to: target.id,
      current: target.game.players.size, capacity: MAX_PLAYERS,
    });
  }
  // If we have a snapshot, restore it on the target. The player's
  // record is NOT inserted into `target.game.players` here — that
  // happens on the next `join` with the same `pid` (matched via
  // ShardManager.restoreSnapshot below). Storing the snapshot in
  // the migrationStore is the durable part of this request; the
  // HTTP response is just a "snapshot accepted" acknowledgement.
  let restoredPid = pid;
  if (snap) {
    const player = shards.restoreSnapshot(pid, target.id);
    if (player) {
      // Stash the restored player record on the target game so the
      // next `join(pid)` picks it up via the existing re-attach
      // path in Game.addPlayer. We use a small map on the game
      // object (game._pendingMigrations) so we don't disturb the
      // public Game API.
      if (!target.game._pendingMigrations) target.game._pendingMigrations = new Map();
      target.game._pendingMigrations.set(pid, player);
    }
  }
  return res.json({
    ok: true,
    target: target.id,
    seed: target.seed,
    from: snap ? snap.fromIslandId : null,
    pid: restoredPid,
  });
});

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
    // Phase 10b: if the migration store has a pending snapshot for
    // this `pid` (placed by POST /api/migrate), consume it and
    // attach the player record to the socket. This bypasses the
    // normal addPlayer path because the player record was already
    // built by `restorePlayer()`.
    let p = null;
    const pending = island.game._pendingMigrations && island.game._pendingMigrations.get(pid);
    if (pending) {
      // Insert the pending player into the target game.
      island.game._pendingMigrations.delete(pid);
      // Defensive: capacity check (in case the game filled up between
      // the HTTP request and the WS connect).
      if (island.game.players.size >= 100 /* MAX_PLAYERS */) {
        ws.send(JSON.stringify({ op: OP.EVENT, t: Date.now(), ev: { t: 'full' } }));
        ws.close();
        return;
      }
      pending.disconnected = false;
      pending.lastInputAt = Date.now();
      island.game.players.set(pending.id, pending);
      island.game.bySocket.set(ws, pending.id);
      island.game.rebuildGrid();
      p = pending;
    } else {
      p = island.game.addPlayer(ws, name, pid);
    }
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
  const parsed = parseRequestUrl(req.url);
  if (!parsed || parsed.pathname !== '/ws') {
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
