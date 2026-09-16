// MassWar — smoke test: start server, hit /api/health, open/close ws, exit
const http = require('http');
const WebSocket = require('ws');

const PORT = 8090; // separate from main port

process.env.PORT = String(PORT);

const path = require('path');
const child = require('child_process');
const srv = child.spawn('node', [path.join(__dirname, '..', 'server.js')], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '', err = '';
srv.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
srv.stderr.on('data', (d) => { err += d; process.stderr.write(d); });

let exitCode = 0;
const cleanup = (code) => {
  exitCode = code;
  try { srv.kill('SIGTERM'); } catch {}
  setTimeout(() => process.exit(exitCode), 200);
};

async function waitForServer(port, maxMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/info`, { signal: AbortSignal.timeout(800) });
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

setTimeout(async () => {
  try {
    if (!(await waitForServer(PORT))) throw new Error('server did not become ready');

    // 1. /api/info
    // v0.3.0-pre20: the world now spawns 3 builder bots at init
    // (BUILDER_BOT_INITIAL_COUNT) on every island, so the player
    // count is never 0 even on a fresh boot. The smoke test used
    // to assert `=== 0`; the modern contract is "no HUMAN players
    // yet" (i.e. a non-negative integer). Bot counts are visible
    // on /api/info but don't break the JSON wire path used below.
    const info = await fetch(`http://127.0.0.1:${PORT}/api/info`).then(r => r.json());
    console.log('INFO:', JSON.stringify(info));
    if (!Number.isInteger(info.players) || info.players < 0) throw new Error('expected non-negative integer player count, got ' + info.players);

    // 2. /api/health
    const health = await fetch(`http://127.0.0.1:${PORT}/api/health`).then(r => r.json());
    console.log('HEALTH:', JSON.stringify(health));
    if (!health.ok) throw new Error('health not ok');

    // 3. WS connect + join + receive welcome + receive 1 snapshot
    // Phase 10a: route to the 'main' island explicitly. Without the
    // query param the server still works (default = pickLeastLoaded),
    // but we pin the smoke test to a known island to make the contract
    // explicit.
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?island=main`);
    const got = { welcome: false, snapshot: 0, full: false, closed: false, welcomeMsg: null };
    await new Promise((resolve, reject) => {
      const tmo = setTimeout(() => reject(new Error('timeout')), 8000);
      ws.on('open', () => {
        ws.send(JSON.stringify({ op: 'join', name: 'TestUser' }));
      });
      ws.on('message', (raw) => {
        const m = JSON.parse(raw);
        if (m.op === 1) { got.welcome = true; got.welcomeMsg = m; }
        if (m.op === 2) got.snapshot++;
        if (m.op === 6) got.full = true;
        if (got.welcome && got.snapshot >= 1) {
          clearTimeout(tmo);
          ws.close();
        }
      });
      ws.on('close', () => { got.closed = true; resolve(); });
      ws.on('error', (e) => { clearTimeout(tmo); reject(e); });
    });

    console.log('WS:', JSON.stringify({ welcome: got.welcome, snapshot: got.snapshot, full: got.full, islandId: got.welcomeMsg && got.welcomeMsg.islandId, seed: got.welcomeMsg && got.welcomeMsg.seed }));
    if (!got.welcome) throw new Error('no welcome');
    if (got.snapshot < 1) throw new Error('no snapshot');
    // Phase 10b: assert WELCOME.islandId is a string and WELCOME.seed is a number.
    if (typeof got.welcomeMsg.islandId !== 'string') throw new Error(`WELCOME.islandId not a string: ${got.welcomeMsg.islandId}`);
    if (typeof got.welcomeMsg.seed !== 'number') throw new Error(`WELCOME.seed not a number: ${got.welcomeMsg.seed}`);

    // Phase 1: capture the first snapshot's player list and verify the
    // new grid-movement fields are present and sane. Old clients don't
    // read these fields; the server emits them additively.
    const ws2 = new WebSocket(`ws://127.0.0.1:${PORT}/ws?island=main`);
    let firstSnapshotPlayers = null;
    await new Promise((resolve, reject) => {
      const tmo = setTimeout(() => reject(new Error('snapshot timeout')), 8000);
      ws2.on('open', () => ws2.send(JSON.stringify({ op: 'join', name: 'GridTest' })));
      ws2.on('message', (raw) => {
        const m = JSON.parse(raw);
        if (m.op === 2 && !firstSnapshotPlayers) {
          firstSnapshotPlayers = m.players;
          clearTimeout(tmo);
          ws2.close();
          resolve();   // <-- snapshot received; we can move on
        }
      });
      ws2.on('error', (e) => { clearTimeout(tmo); reject(e); });
    });
    if (!firstSnapshotPlayers || firstSnapshotPlayers.length < 1) {
      throw new Error('no players in first snapshot');
    }
    // v0.3.0-pre20: 3 builder bots are spawned at world init
    // (BUILDER_BOT_INITIAL_COUNT) on every island. The first
    // player in the snapshot may therefore be a builder bot
    // (maxHp=300, botType='builder'), not the human we just
    // joined. The snapshot serialises `botType` (not `bot`) so we
    // filter on that — a human player has `botType === null`.
    const me = firstSnapshotPlayers.find(p => !p.botType) || firstSnapshotPlayers[0];
    const required = ['tier', 'size', 'gridX', 'gridY', 'maxHp', 'branch'];
    for (const f of required) {
      if (me[f] === undefined) throw new Error(`snapshot missing field: ${f}`);
    }
    if (me.tier !== 'scout') throw new Error(`expected tier=scout, got ${me.tier}`);
    if (me.size !== 2) throw new Error(`expected size=2, got ${me.size}`);
    if (!Number.isInteger(me.gridX) || me.gridX < 0) throw new Error(`bad gridX: ${me.gridX}`);
    if (!Number.isInteger(me.gridY) || me.gridY < 0) throw new Error(`bad gridY: ${me.gridY}`);
    if (me.maxHp !== 100) throw new Error(`expected maxHp=100 (scout), got ${me.maxHp}`);
    // Phase 3: scout tank must report branch=null (only 3×3 light has branch).
    if (me.branch !== null) throw new Error(`expected branch=null for scout, got ${me.branch}`);
    // Phase 3: damageForTier for the default scout must equal 40 (TZ §4.3).
    // damageForTier is server-authoritative; the snapshot itself doesn't
    // carry the value, but the constant + helper exist. We assert the
    // formula directly via a require (smoke runs from the same checkout).
    const { damageForTier } = require('../src/player');
    if (damageForTier('scout') !== 40) throw new Error(`damageForTier('scout') !== 40`);
    if (damageForTier('light') !== 50) throw new Error(`damageForTier('light') !== 50`);
    if (damageForTier('medium') !== 60) throw new Error(`damageForTier('medium') !== 60`);
    if (damageForTier('heavy') !== 70) throw new Error(`damageForTier('heavy') !== 70`);
    console.log('GRID + BRANCH FIELDS OK: ' + JSON.stringify({ tier: me.tier, size: me.size, branch: me.branch, gridX: me.gridX, gridY: me.gridY, maxHp: me.maxHp }));

    // Phase 4b: BUILD enum exposes 5 new modes (9..13) and the event
    // bus has TELEPORT / RESOURCE_GENERATED / BOT_SPAWN. The wire
    // format is unchanged (PROTOCOL_VERSION=1); these are additive.
    const { BUILD: BUILD_SMOKE, EV: EV_SMOKE } = require('../src/constants');
    for (const modeName of ['CONVEYOR', 'TELEPORT', 'GUN', 'MINE_NEW', 'BOT_FACTORY']) {
      if (BUILD_SMOKE[modeName] == null) throw new Error(`BUILD enum missing ${modeName}`);
    }
    for (const evName of ['TELEPORT', 'RESOURCE_GENERATED', 'BOT_SPAWN']) {
      if (EV_SMOKE[evName] == null) throw new Error(`EV enum missing ${evName}`);
    }
    console.log('PHASE 4B ENUMS OK: ' + JSON.stringify({
      CONVEYOR: BUILD_SMOKE.CONVEYOR, TELEPORT: BUILD_SMOKE.TELEPORT,
      GUN: BUILD_SMOKE.GUN, MINE_NEW: BUILD_SMOKE.MINE_NEW, BOT_FACTORY: BUILD_SMOKE.BOT_FACTORY,
      EV_TELEPORT: EV_SMOKE.TELEPORT, EV_RG: EV_SMOKE.RESOURCE_GENERATED, EV_BS: EV_SMOKE.BOT_SPAWN,
    }));

    if (!got.closed) throw new Error('no close');
    console.log('SMOKE OK');
    cleanup(0);
  } catch (e) {
    console.error('SMOKE FAIL:', e.message);
    console.error('server stdout:', out);
    console.error('server stderr:', err);
    cleanup(1);
  }
}, 200);

srv.on('exit', (code) => {
  if (code !== 0 && code !== null) {
    console.error('server exited with', code);
    process.exit(1);
  }
});
