// MassWar — server bootstrap
// Port 8080, express for static, ws for realtime.
const path = require('path');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');
const { Game } = require('./src/game');
const net = require('./src/net');
const { OP, PID_REGEX } = require('./src/constants');
const crypto = require('crypto');

const PORT = parseInt(process.env.PORT || '8080', 10);
const HOST = process.env.HOST || '0.0.0.0';
const BOT_COUNT = parseInt(process.env.BOTS || '0', 10);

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

const app = express();
app.use(express.json({ limit: '64kb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/info', (req, res) => {
  res.json({
    name: 'MassWar',
    version: require('./package.json').version,
    protocol: require('./src/constants').PROTOCOL_VERSION,
    players: game.players.size,
    capacity: require('./src/constants').MAX_PLAYERS,
    uptime: (Date.now() - game.startedAt) / 1000,
  });
});

app.get('/api/health', (req, res) => res.json({ ok: true, t: Date.now() }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const game = new Game();
game.init();
game.rebuildGrid();
if (BOT_COUNT > 0) {
  game.spawnBots(BOT_COUNT);
  console.log(`[MassWar] spawned ${BOT_COUNT} bots (set BOTS=0 to disable)`);
}

wss.on('connection', (ws) => {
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
    const p = game.addPlayer(ws, name, pid);
    if (!p) {
      ws.send(JSON.stringify({ op: OP.EVENT, t: Date.now(), ev: { t: 'full' } }));
      ws.close();
      return;
    }
    joined = true;
    // WELCOME packet: my id, serverStart, world seed, pid
    ws.send(JSON.stringify({
      op: OP.WELCOME,
      id: p.id,
      name: p.name,
      color: p.color,
      pid: p.pid,
      t: Date.now(),
      serverStart: game.startedAt,
      seed: 42,
    }));
  });
  net.attach(game, ws);
});

// Heartbeat: kill dead sockets
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  }
}, 30000);

// Game tick
setInterval(() => game.tick(Date.now()), 1000 / 30);

// Snapshot push
setInterval(() => {
  if (wss.clients.size === 0) {
    game.drainEvents();
    return;
  }
  const snap = JSON.stringify(game.buildSnapshot());
  const evs = JSON.stringify({ op: OP.EVENT, t: Date.now(), ev: game.drainEvents() });
  for (const ws of wss.clients) {
    if (ws.readyState !== ws.OPEN) continue;
    ws.send(snap);
    if (evs.length > 30) ws.send(evs);
  }
}, 1000 / 15);

// Server time ping (echoes client's st)
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.readyState !== ws.OPEN) continue;
    ws.send(JSON.stringify({ op: OP.PING, t: Date.now() }));
  }
}, 5000);

server.listen(PORT, HOST, () => {
  console.log(`[MassWar] listening on http://${HOST}:${PORT}  (ws: /ws)`);
  console.log(`[MassWar] game initialized — seed 42, world ${require('./src/constants').WORLD_W}x${require('./src/constants').WORLD_H}`);
});
