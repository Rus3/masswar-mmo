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
const fs = require('fs');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');
const { ShardManager } = require('./src/shard_manager');
const net = require('./src/net');
const { OP, PID_REGEX, MAX_PLAYERS } = require('./src/constants');
const bin = require('./src/protocol/binary');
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

// v0.6: parse `?v=2` to opt into the binary WebSocket frame path.
// v0.5 and earlier clients don't send this query — they keep using
// JSON text frames. The flag is per-socket; the same server happily
// serves legacy and v2 clients at the same time.
function parseProtocolVersion(reqUrl) {
  const u = parseRequestUrl(reqUrl);
  if (!u) return 1;
  const v = u.queryParams.v;
  if (v === '2' || v === '2.0' || v === 'binary') return 2;
  return 1;
}

const app = express();
app.use(express.json({ limit: '64kb' }));

// ─── v0.6: cache-bust so the browser always picks up the latest JS ───
//
// Without this, every code change required a manual Ctrl+F5 to bust
// the HTTP cache (the user complained: "а нельзя настроить игру так
// чтоб кэш сам сбрасывался?"). Two layers of defence:
//
//   1. index.html  — Cache-Control: no-store (browser MUST re-fetch
//      every time it loads the page, so the HTML is always fresh).
//
//   2. JS / CSS    — Cache-Control: no-cache + must-revalidate
//      (browser MAY cache, but MUST send a conditional GET on every
//      reload and accept a 304 or 200). Combined with the auto-injected
//      `?v=<buildId>` query string on the script src in the rewritten
//      HTML, the script URL is unique per server restart, so the
//      browser cannot reuse a cached copy from a previous build.
//
// `BUILD_ID` is set once at process start; it's the timestamp of the
// moment the server was launched. Any source change requires a
// restart, so this is a perfect per-build cache-bust key.
const BUILD_ID = String(Date.now());

// Middleware: set cache headers BEFORE the static-file middleware
// runs. We look at the request path and apply the right policy:
//   - /            → no-store (HTML)
//   - /js/ + /css/ → no-cache (JS/CSS, but with ETag so 304 is cheap)
//   - everything else (sprites, audio, items) → long max-age (immutable)
app.use((req, res, next) => {
  const p = req.path;
  if (p === '/' || p.endsWith('.html')) {
    res.setHeader('Cache-Control', 'no-store');
  } else if (p.startsWith('/js/') || p.startsWith('/css/')) {
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  }
  next();
});

// Middleware: rewrite index.html on the fly to inject the per-build
// cache-bust query into every <script src="..."> and <link href="...">.
// A static file with `?v=foo` is treated as a different resource by
// the browser's HTTP cache, so the user's "stuck old JS" problem
// disappears — every server restart gets a fresh buildId, every
// HTML response gets unique URLs, the browser MUST re-download.
const INDEX_HTML_PATH = path.join(__dirname, 'public', 'index.html');
let _indexHtmlSrc = '';
let _indexHtmlMtime = 0;
function loadIndexHtml() {
  const st = fs.statSync(INDEX_HTML_PATH);
  if (st.mtimeMs !== _indexHtmlMtime) {
    _indexHtmlSrc = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
    _indexHtmlMtime = st.mtimeMs;
  }
  return _indexHtmlSrc;
}
app.get('/', (req, res) => {
  let html = loadIndexHtml();
  // Append `?v=<buildId>` to every <script src="/..."> and
  // <link href="/..."> tag. The regex is intentionally narrow to
  // avoid touching any data-* attributes that might look like URLs.
  // We only rewrite paths that start with "/" (local assets), not
  // external ones.
  html = html
    .replace(/(<script\s+[^>]*\bsrc=")(\/[^"?#]+)(["])/g,
             (_m, pre, path, post) => `${pre}${path}?v=${BUILD_ID}${post}`)
    .replace(/(<link\s+[^>]*\bhref=")(\/[^"?#]+)(["])/g,
             (_m, pre, path, post) => `${pre}${path}?v=${BUILD_ID}${post}`);
  // v0.6: inject a small buildId badge in the bottom-left corner so
  // the user can confirm at a glance that they're on the latest JS
  // (especially useful during fast iteration). The badge is a plain
  // DOM div — no styling to keep it simple, no JS to wire it up, just
  // a string the user can read in the corner.
  const badge = `<div id="build-badge" style="position:fixed;bottom:4px;left:4px;font:10px/1.2 monospace;color:#888;background:rgba(0,0,0,0.55);padding:2px 5px;border-radius:3px;z-index:9999;pointer-events:none;user-select:none">build ${BUILD_ID}</div>`;
  html = html.replace('</body>', badge + '</body>');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(html);
});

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

// v0.6: expose the current buildId so the user (or a debug overlay)
// can confirm they're on the latest JS. BUILD_ID is set at process
// start; it changes every time the server restarts.
app.get('/api/version', (req, res) => {
  res.json({ buildId: BUILD_ID, startedAt: Number(BUILD_ID) });
});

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
  // v0.6: per-socket protocol mode. v0.5 clients don't send `?v=`
  // and stay on JSON text frames; v0.6 clients opt into the binary
  // path with `?v=2`. The flag is read by `net.attach` and by the
  // snapshot / welcome / event senders below.
  const protocolVersion = parseProtocolVersion(req.url);
  ws.binaryMode = protocolVersion >= 2;
  // TZ v11 F4: lite snapshots (no full static arrays) for the gl2 client.
  ws.liteMode = /[?&]lite=1/.test(req.url || '');
  // initial: client sends 'join' with name (and optional pid)
  let joined = false;
  ws.on('message', (raw, isBinary) => {
    if (joined) return; // protocol: first message MUST be join
    let msg;
    try {
      if (ws.binaryMode) {
        // v0.6 binary path: first message is a JOIN_BINARY frame
        // (op = 0x20 — outside the v1 opcode range 1..16 so it
        // cannot collide). The payload is the same {name, pid?}
        // shape as the v1 JSON join.
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
        const f = bin.decodeFrame(buf);
        if (f.op !== bin.OP_JOIN_BINARY) return;
        msg = f.payload;
        msg.op = 'join';
      } else {
        msg = JSON.parse(raw.toString('utf8'));
      }
    } catch { return; }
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
        net.sendWs(ws, OP.EVENT, { t: Date.now(), ev: { t: 'full' } });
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
      net.sendWs(ws, OP.EVENT, { t: Date.now(), ev: { t: 'full' } });
      ws.close();
      return;
    }
    joined = true;
    // WELCOME packet: my id, serverStart, world seed, pid, islandId.
    // `islandId` is additive — PROTOCOL_VERSION=1 unchanged.
    //
    // v0.6 binary mode: also include `protocolVersion: 2` so the
    // client can confirm the negotiated mode. PROTOCOL_VERSION in
    // src/constants.js still reads 1 to keep v0.5 clients happy.
    const welcome = {
      id: p.id,
      name: p.name,
      color: p.color,
      pid: p.pid,
      t: Date.now(),
      serverStart: island.game.startedAt,
      seed: island.seed,
      islandId: island.id,
      protocolVersion: ws.binaryMode ? 2 : 1,
    };
    net.sendWs(ws, OP.WELCOME, welcome);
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

// Snapshot push — one snapshot per (island, player) — each ws gets
// a frame filtered to the entities near its local player (v0.6
// "Interest management"). The filtering is in src/systems/interest.js;
// the server loop just calls `game.buildSnapshot(player)` with the
// per-socket player record. The first build (when the player has
// no live player object yet) falls back to a no-filter snapshot
// so the welcome / corner-modal path still gets a valid frame.
setInterval(() => {
  for (const isl of shards.islands.values()) {
    const sockets = isl.game.bySocket;
    if (sockets.size === 0) {
      isl.game.drainEvents();
      continue;
    }
    const evArr = isl.game.drainEvents();
    const t = Date.now();
    const evsJson = evArr.length > 0 ? JSON.stringify({ op: OP.EVENT, t, ev: evArr }) : null;
    const evsBin = evArr.length > 0 ? bin.encodeFrame(OP.EVENT, { t, ev: evArr }) : null;
    // Build snapshots once per unique player (not once per socket
    // — a single player can have multiple sockets during a
    // reconnect dance). Map playerId → pre-encoded frame. v0.6:
    // per-socket encoding — JSON for v1, binary for v2 — and the
    // cache is split so v1 and v2 sockets on the same island
    // don't accidentally share a buffer.
    const perPlayerJson = new Map();
    const perPlayerBin = new Map();
    for (const [ws, playerId] of sockets.entries()) {
      if (ws.readyState !== ws.OPEN) continue;
      const ckey = (playerId == null ? 'null' : playerId) + (ws.liteMode ? 'L' : 'N');
      if (ws.binaryMode) {
        let snap = perPlayerBin.get(ckey);
        if (snap === undefined) {
          const player = playerId != null ? isl.game.players.get(playerId) : null;
          const snapObj = isl.game.buildSnapshot(player, ws.liteMode ? { lite: true } : undefined);
          // TZ v10 M1: ack — последний обработанный seq ввода игрока.
          if (player && Number.isInteger(player.inputSeq)) snapObj.ack = player.inputSeq;
          snap = bin.encodeFrame(OP.SNAPSHOT, snapObj);
          perPlayerBin.set(ckey, snap);
        }
        ws.send(snap);
        if (evsBin) ws.send(evsBin);
      } else {
        let snap = perPlayerJson.get(ckey);
        if (snap === undefined) {
          const player = playerId != null ? isl.game.players.get(playerId) : null;
          const snapObj = isl.game.buildSnapshot(player, ws.liteMode ? { lite: true } : undefined);
          // TZ v10 M1: ack — последний обработанный seq ввода игрока.
          if (player && Number.isInteger(player.inputSeq)) snapObj.ack = player.inputSeq;
          snap = JSON.stringify(snapObj);
          perPlayerJson.set(ckey, snap);
        }
        ws.send(snap);
        if (evsJson && evsJson.length > 30) ws.send(evsJson);
      }
    }
  }
}, 1000 / 15);

// Server time ping (echoes client's st) — per-island.
setInterval(() => {
  const t = Date.now();
  for (const isl of shards.islands.values()) {
    for (const ws of isl.game.bySocket.keys()) {
      if (ws.readyState !== ws.OPEN) continue;
      if (ws.binaryMode) {
        ws.send(bin.encodeFrame(OP.PING, { t }));
      } else {
        ws.send(JSON.stringify({ op: OP.PING, t }));
      }
    }
  }
}, 5000);

server.listen(PORT, HOST, () => {
  const main = shards.get('main');
  console.log(`[MassWar] listening on http://${HOST}:${PORT}  (ws: /ws)`);
  console.log(`[MassWar] shard roster: ${shards.size()} island(s) — ${shards.list().map(s => s.id).join(', ')}`);
  console.log(`[MassWar] world ${require('./src/constants').WORLD_W}x${require('./src/constants').WORLD_H} (seed=${main.seed})`);
});
