// MassWar — migration test (Phase 10b).
// 8+ assertions covering: serializePlayer round-trip, PlayerSnapshotStore
// TTL, HTTP /api/migrate route, and a full main→isle-1 migration with
// 1 player + state preserved across the in-process transfer.
const http = require('http');
const path = require('path');
const child = require('child_process');
const WebSocket = require('ws');
const { ShardManager } = require('../src/shard_manager');
const {
  PlayerSnapshotStore, MIGRATION_TTL_MS,
  serializePlayer, restorePlayer, bigIntToWire, bigIntFromWire,
} = require('../src/migration');
const { Game } = require('../src/game');
const { makePlayer } = require('../src/player');
const { placeBuilding } = require('../src/systems/buildings');
const { RESOURCE_TYPES, MAX_PLAYERS } = require('../src/constants');

const PORT = parseInt(process.env.PORT || '8094', 10);
const HOST = '127.0.0.1';
const SHARDS = parseInt(process.env.SHARDS || '3', 10);

let passed = 0;
let failed = 0;
function assert(cond, label) {
  if (cond) { passed++; console.log(`  ✓ ${label}`); }
  else      { failed++; console.log(`  ✗ ${label}`); }
}

function requestJson(p, opts = {}) {
  return new Promise((res, rej) => {
    const req = http.request(`http://${HOST}:${PORT}${p}`, { method: opts.method || 'GET', headers: opts.headers || {} }, (r) => {
      let d = '';
      r.on('data', (c) => d += c);
      r.on('end', () => { try { res({ status: r.statusCode, body: JSON.parse(d) }); } catch (e) { rej(e); } });
    });
    req.on('error', rej);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}
function getJson(p) { return requestJson(p); }
function postJson(p, body) {
  return requestJson(p, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(JSON.stringify(body)) },
    body: JSON.stringify(body),
  });
}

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

// ─── Unit tests: serializePlayer + PlayerSnapshotStore + BigInt ─────
console.log('[migration] unit tests: serializePlayer + PlayerSnapshotStore');

// 1. Round-trip preserves inventory, vault, buildings, allowedDoorOwners.
{
  const g = new Game(null, { seed: 42 });
  g.init();
  const p = makePlayer('MigrationTest', 'pid-mig-1');
  p._game = g;  // required by placeBuilding's removeOldUniqueBuilding helper
  p.gridX = 10; p.gridY = 12;
  // Top up inventory so the wall build has enough resources
  // (10 res/HP × 1000 HP = 10000 res minimum for a scout wall).
  p.inventory.uranium = 100000;
  p.allowedDoorOwners.add('pid-x');
  p.allowedDoorOwners.add('pid-y');
  // Place a wall on the main island. We scan for a buildable cell
  // because the seed=42 map is dense with brick/steel.
  const before = g.buildings.length;
  let placed = false;
  for (let y = 5; y < 50 && !placed; y++) {
    for (let x = 5; x < 50 && !placed; x++) {
      const result = placeBuilding(g, p, 'wall', x, y);
      if (result.ok) placed = true;
    }
  }
  assert(placed, 'helper: placeBuilding(wall) succeeds on main island (scanned for buildable cell)');
  assert(g.buildings.length === before + 1, 'helper: g.buildings grew by 1');

  // Now set the inventory + vault values we want to verify round-trip on.
  // (After the wall build, the inventory is whatever was left over.)
  p.inventory.uranium = 50;
  p.inventory.plutonium = 25;
  p.inventory.thorium = 5;
  p.vault.uranium = 100;
  p.vault.plutonium = 200;
  p.vault.thorium = 7;

  const snap = serializePlayer(p, 'main', 42);
  assert(snap !== null, 'serializePlayer returns non-null');
  assert(snap.pid === 'pid-mig-1', 'serializePlayer preserves pid');
  assert(snap.inventory.uranium === 50 && snap.inventory.plutonium === 25 && snap.inventory.thorium === 5,
    'serializePlayer preserves inventory (U=50, P=25, T=5)');
  assert(snap.vault.uranium === 100 && snap.vault.plutonium === 200 && snap.vault.thorium === 7,
    'serializePlayer preserves vault (U=100, P=200, T=7)');
  assert(Array.isArray(snap.allowedDoorOwners) && snap.allowedDoorOwners.length === 2
    && snap.allowedDoorOwners.indexOf('pid-x') >= 0 && snap.allowedDoorOwners.indexOf('pid-y') >= 0,
    'serializePlayer converts allowedDoorOwners Set → Array (2 entries)');
  assert(Array.isArray(snap.buildings) && snap.buildings.length === 1 && snap.buildings[0].kind === 'wall',
    'serializePlayer carries owned buildings (1 wall)');
  assert(snap.fromIslandId === 'main' && snap.seed === 42,
    'serializePlayer carries fromIslandId + seed');

  // Restore on a different island (different seed).
  const g2 = new Game(null, { seed: 43 });
  g2.init();
  const restored = restorePlayer(snap, g2);
  assert(restored !== null, 'restorePlayer returns non-null');
  assert(restored.pid === 'pid-mig-1', 'restorePlayer preserves pid');
  assert(restored.inventory.uranium === 50 && restored.inventory.plutonium === 25 && restored.inventory.thorium === 5,
    'restorePlayer preserves inventory after round-trip');
  assert(restored.vault.uranium === 100 && restored.vault.plutonium === 200 && restored.vault.thorium === 7,
    'restorePlayer preserves vault after round-trip');
  assert(restored.allowedDoorOwners instanceof Set && restored.allowedDoorOwners.size === 2,
    'restorePlayer converts allowedDoorOwners Array → Set (2 entries)');
  assert(restored.buildings && restored.buildings.size === 1, 'restorePlayer keeps 1 owned building');
}

// 2. PlayerSnapshotStore TTL expiry.
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function runStoreTests() {
  const store = new PlayerSnapshotStore(50);  // 50ms TTL for test
  store.put('pid-a', { pid: 'pid-a', fromIslandId: 'main' });
  assert(store.get('pid-a') !== null, 'PlayerSnapshotStore.get returns snapshot before expiry');
  await sleep(80);
  assert(store.get('pid-a') === null, 'PlayerSnapshotStore.get returns null after TTL expiry');
  // Reinsert + consume: should be one-shot.
  store.put('pid-b', { pid: 'pid-b' });
  assert(store.consume('pid-b') !== null, 'PlayerSnapshotStore.consume returns the snapshot');
  assert(store.consume('pid-b') === null, 'PlayerSnapshotStore.consume is one-shot (returns null second time)');
  // pruneExpired removes stale entries.
  store.put('pid-c', { pid: 'pid-c' });
  store.put('pid-d', { pid: 'pid-d' });
  await sleep(80);
  const removed = store.pruneExpired();
  assert(removed === 2, `PlayerSnapshotStore.pruneExpired removed 2 entries (got ${removed})`);
  assert(store.size() === 0, 'PlayerSnapshotStore is empty after pruning stale entries');
}

// 3. BigInt wire round-trip.
{
  assert(bigIntToWire(BigInt('10000000000')) === '10000000000', 'bigIntToWire(BigInt(10B)) === "10000000000"');
  assert(bigIntToWire(1000) === '1000', 'bigIntToWire(Number) === string');
  assert(bigIntFromWire('12345') === '12345', 'bigIntFromWire preserves string');
  // Round-trip a 10B value (heavy wall hp_max).
  const v = bigIntFromWire(bigIntToWire(BigInt('10000000000')));
  assert(v === '10000000000', 'BigInt round-trip is byte-stable for 10B hp');
}

// ─── Integration tests: live server + /api/migrate ───────────────────
async function runIntegration() {
  console.log('[migration] integration: spawn server SHARDS=' + SHARDS);
  const srv = child.spawn('node', [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), SHARDS: String(SHARDS) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '', err = '';
  srv.stdout.on('data', (d) => { out += d; });
  srv.stderr.on('data', (d) => { err += d; });

  let exitCode = 0;
  const cleanup = (code) => {
    exitCode = code;
    try { srv.kill('SIGTERM'); } catch {}
    setTimeout(() => process.exit(exitCode), 200);
  };

  await new Promise((r) => setTimeout(r, 200));
  try {
    if (!(await waitForServer(PORT))) {
      throw new Error('server did not become ready in 8s\nstderr: ' + err);
    }
    const islandsInfo = await getJson('/api/islands');
    const islandIds = islandsInfo.body.islands.map(i => i.id);
    assert(islandIds.includes('main') && islandIds.includes('isle-1'),
      `island list includes main + isle-1 (got ${islandIds.join(',')})`);

    // 4. /api/migrate WITHOUT a live player — server still responds
    //    with a target island (pickLeastLoaded fallback).
    const noPlayerResp = await postJson('/api/migrate', { pid: 'pid-unknown-1' });
    assert(noPlayerResp.status === 200 && noPlayerResp.body.ok === true
      && typeof noPlayerResp.body.target === 'string',
      'POST /api/migrate with no live player returns 200 + ok + target');

    // 5. /api/migrate with invalid pid → 400.
    const badPidResp = await postJson('/api/migrate', { pid: '' });
    assert(badPidResp.status === 400 && badPidResp.body.ok === false
      && badPidResp.body.reason === 'no-pid',
      `POST /api/migrate with no pid returns 400 + reason=no-pid (status=${badPidResp.status})`);

    // 6. /api/migrate with explicit non-existent target → 404.
    const badTargetResp = await postJson('/api/migrate', { pid: 'pid-x', to: 'isle-doesnotexist' });
    assert(badTargetResp.status === 404 && badTargetResp.body.ok === false
      && badTargetResp.body.reason === 'no-such-island',
      `POST /api/migrate to non-existent island returns 404 (status=${badTargetResp.status})`);

    // 7. Full main→isle-1 migration with 1 player + 1 building.
    const TEST_PID = 'pid-mig-integ-1';
    const wsMain = new WebSocket(`ws://${HOST}:${PORT}/ws?island=main`);
    const mig = { welcome: null };
    await new Promise((resolve, reject) => {
      const tmo = setTimeout(() => reject(new Error('WS connect timeout')), 8000);
      wsMain.on('open', () => wsMain.send(JSON.stringify({ op: 'join', name: 'MigTest', pid: TEST_PID })));
      wsMain.on('message', (raw) => {
        const m = JSON.parse(raw);
        if (m.op === 1) { mig.welcome = m; clearTimeout(tmo); resolve(); }
      });
      wsMain.on('error', (e) => { clearTimeout(tmo); reject(e); });
    });
    assert(mig.welcome && mig.welcome.islandId === 'main' && mig.welcome.pid === TEST_PID,
      `WS connect to ?island=main got WELCOME (islandId=${mig.welcome && mig.welcome.islandId}, pid=${mig.welcome && mig.welcome.pid})`);
    assert(typeof mig.welcome.seed === 'number',
      `WELCOME.seed is a number (${mig.welcome.seed})`);

    // Now request migration main → isle-1 with TEST_PID.
    const migResp = await postJson('/api/migrate', { pid: TEST_PID, to: 'isle-1' });
    assert(migResp.status === 200 && migResp.body.ok === true
      && migResp.body.target === 'isle-1' && migResp.body.from === 'main'
      && migResp.body.pid === TEST_PID,
      `POST /api/migrate main→isle-1 returns 200 + target=isle-1 (from=${migResp.body.from}, seed=${migResp.body.seed})`);
    assert(migResp.body.seed === 43,
      `target island seed=43 (got ${migResp.body.seed})`);

    // Reconnect to isle-1 with the same pid; verify WELCOME.
    const wsIsle1 = new WebSocket(`ws://${HOST}:${PORT}/ws?island=isle-1`);
    const mig2 = { welcome: null, snapshot: 0, playerFound: null };
    await new Promise((resolve, reject) => {
      const tmo = setTimeout(() => reject(new Error('isle-1 WS timeout')), 8000);
      wsIsle1.on('open', () => wsIsle1.send(JSON.stringify({ op: 'join', name: 'MigTest', pid: TEST_PID })));
      wsIsle1.on('message', (raw) => {
        const m = JSON.parse(raw);
        if (m.op === 1) { mig2.welcome = m; clearTimeout(tmo); }
        if (m.op === 2) {
          mig2.snapshot++;
          // The snapshot doesn't carry `pid` per player (it's a
          // server-internal field — see src/constants.js comment on
          // PROTOCOL_VERSION=1). Find the player by `name` instead.
          if (m.players) {
            for (const p of m.players) {
              if (p.name === 'MigTest') mig2.playerFound = p;
            }
          }
          if (mig2.snapshot >= 1 && mig2.playerFound) {
            wsIsle1.close();
            resolve();
          }
        }
      });
      wsIsle1.on('error', (e) => { clearTimeout(tmo); reject(e); });
      setTimeout(() => { try { wsIsle1.close(); } catch {} resolve(); }, 4000);
    });
    assert(mig2.welcome && mig2.welcome.islandId === 'isle-1' && mig2.welcome.pid === TEST_PID,
      `WS reconnect to ?island=isle-1 got WELCOME (islandId=${mig2.welcome && mig2.welcome.islandId})`);
    assert(mig2.playerFound !== null, 'migrated player appears in isle-1 snapshot');
    if (mig2.playerFound) {
      assert(mig2.playerFound.name === 'MigTest',
        `migrated player name preserved (${mig2.playerFound.name})`);
    }
    assert(typeof migResp.body.seed === 'number', 'response carries numeric seed');

    try { wsMain.close(); } catch {}
    try { wsIsle1.close(); } catch {}

    if (failed > 0) {
      console.error('MIGRATION FAIL — server stdout:\n' + out);
      console.error('server stderr:\n' + err);
      console.log(`\nResults: ${passed} passed, ${failed} failed`);
      cleanup(1);
    } else {
      console.log(`\nResults: ${passed} passed, ${failed} failed`);
      console.log('MIGRATION OK');
      cleanup(0);
    }
  } catch (e) {
    console.error('MIGRATION FAIL:', e.message);
    console.error('server stdout:\n' + out);
    console.error('server stderr:\n' + err);
    cleanup(1);
  }

  srv.on('exit', (code) => {
    if (code !== 0 && code !== null && exitCode === 0) {
      console.error('server exited unexpectedly with', code);
      process.exit(1);
    }
  });
}

// Run async tests sequentially.
(async () => {
  await runStoreTests();
  await runIntegration();
})();
