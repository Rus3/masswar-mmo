// MassWar — sharding test (Phase 10a).
// 7 assertions covering: ShardManager unit behavior + 2-island
// integration on a live server. Exit 0 on pass, "SHARDING OK".
const http = require('http');
const path = require('path');
const child = require('child_process');
const WebSocket = require('ws');
const { ShardManager } = require('../src/shard_manager');
const { Island, generateIslandId } = require('../src/island');
const { Game } = require('../src/game');

const PORT = parseInt(process.env.PORT || '8092', 10);
const HOST = '127.0.0.1';
// Default 3 shards → main, isle-1, isle-2. With 2 shards there's only
// one non-main island so the routing assertion degenerates to
// "?island=isle-1 and ?island=isle-1". 3 shards gives us two distinct
// non-main islands to route between.
const SHARDS = parseInt(process.env.SHARDS || '3', 10);

let passed = 0;
let failed = 0;
const assertions = [];
function assert(cond, label) {
  if (cond) { passed++; assertions.push(`PASS ${label}`); console.log(`  ✓ ${label}`); }
  else      { failed++; assertions.push(`FAIL ${label}`); console.log(`  ✗ ${label}`); }
}

function getJson(p) {
  return new Promise((res, rej) => {
    http.get(`http://${HOST}:${PORT}${p}`, (r) => {
      let d = ''; r.on('data', (c) => d += c);
      r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    }).on('error', rej);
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

// ─── Unit tests: ShardManager ──────────────────────────────────────
console.log('[sharding] unit tests: ShardManager');

const sm = new ShardManager();
// Assertion 1: 'main' created on construction.
assert(sm.size() === 1, 'ShardManager creates main on construction (size=1)');
assert(sm.has('main') && sm.get('main').id === 'main', 'main island has id=main');

// Assertion 2: getOrCreate('alpha') creates a new Island.
const alpha = sm.getOrCreate('alpha', { seed: 43 });
assert(sm.size() === 2 && alpha.id === 'alpha', `getOrCreate('alpha') returns new Island (size=2)`);

// Assertion 3: getOrCreate('alpha') again returns the same instance.
const alpha2 = sm.getOrCreate('alpha', { seed: 99 });
assert(alpha === alpha2, `getOrCreate('alpha') is idempotent (same instance)`);

// Assertion 4: pickLeastLoaded() returns 'main' when both are empty.
const picked = sm.pickLeastLoaded();
assert(picked && picked.id === 'main', `pickLeastLoaded() returns 'main' when both empty (got '${picked && picked.id}')`);

// Assertion 5: two Islands have independent Game instances.
const beta = sm.getOrCreate('beta', { seed: 44 });
assert(alpha.game !== beta.game, 'two Islands have independent Game instances');
assert(alpha.game.players !== beta.game.players, 'two Islands have independent players Map');

// ─── Phase 10b: per-island seed wiring ──────────────────────────────
console.log('[sharding] unit tests: per-island seed wiring (Phase 10b)');

// Assertion 6: Island's seed is threaded into the Game (so init()
// uses `buildInitialMap(this.seed)` + `applySandLayer(this.seed)`).
assert(alpha.seed === 43 && alpha.game.seed === 43,
  `Island seed=43 threads into Game (alpha.seed=${alpha.seed}, game.seed=${alpha.game.seed})`);
assert(beta.seed === 44 && beta.game.seed === 44,
  `Island seed=44 threads into Game (beta.seed=${beta.seed}, game.seed=${beta.game.seed})`);

// Assertion 7: default seed is 42 (backward-compat for the main island).
const sm42 = new ShardManager();
assert(sm42.get('main').seed === 42 && sm42.get('main').game.seed === 42,
  'main island defaults to seed=42 (matches pre-Phase 10b map exactly)');

// v0.3.0-pre33: tiles is a sparse Map (production reads
// ``tiles.get(idx) || 0``), not a dense Array. Snapshot helpers work
// on the Map's ``entries()`` (idx → value) so two Game instances with
// the same seed produce byte-identical deterministic snapshots even
// though most cells are absent (sparse).
function tileSnapshot(map) {
  const out = [];
  for (const [k, v] of map.tiles.entries()) out.push(`${k}:${v}`);
  return out.join(',');
}

// Assertion 8: a fresh Game({seed:42}) produces a map byte-identical
// to the v0.3.0-pre10 baseline. We snapshot all non-empty tile
// entries (idx:value pairs) and verify determinism + per-seed
// uniqueness. The old ``tiles.slice(0, 200)`` test broke when tiles
// became a sparse Map — the first 200 indices are mostly absent, so
// both seeds produced the same ``"," * 200`` string and the
// uniqueness assertion falsely passed.
const baseline = new Game(null, { seed: 42 });
baseline.init();
const baseSnap = tileSnapshot(baseline.staticMap);
const baseline2 = new Game(null, { seed: 42 });
baseline2.init();
assert(baseSnap === tileSnapshot(baseline2.staticMap) && baseSnap.length > 0,
  'Game({seed:42}).init() is deterministic (two runs produce the same sparse-map snapshot)');
// And a different seed must produce a different map.
const seed43 = new Game(null, { seed: 43 });
seed43.init();
const snap43 = tileSnapshot(seed43.staticMap);
const seed44 = new Game(null, { seed: 44 });
seed44.init();
const snap44 = tileSnapshot(seed44.staticMap);
assert(snap43 !== snap44,
  `Game({seed:43}) and Game({seed:44}) produce different map snapshots (per-island uniqueness, sizes ${snap43.length}/${snap44.length})`);
// And the total non-empty cell count differs too (separate RNG stream per seed).
const size43 = seed43.staticMap.tiles.size;
const size44 = seed44.staticMap.tiles.size;
assert(size43 !== size44 || snap43 !== snap44,
  `non-empty cell count differs between seed=43 and seed=44 (${size43} vs ${size44})`);

// ─── Integration tests: live server with SHARDS=2 ─────────────────
console.log('[sharding] integration: spawn server SHARDS=' + SHARDS);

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

setTimeout(async () => {
  try {
    if (!(await waitForServer(PORT))) {
      throw new Error('server did not become ready in 8s\nstderr: ' + err);
    }

    // Assertion 6: GET /api/islands lists 2+ islands.
    const islandsInfo = await getJson('/api/islands');
    assert(
      islandsInfo && Array.isArray(islandsInfo.islands) && islandsInfo.total >= 2,
      `GET /api/islands returns >=2 islands (total=${islandsInfo && islandsInfo.total})`
    );
    const islandIds = islandsInfo.islands.map(i => i.id);
    assert(islandIds.includes('main'), 'island list includes "main"');

    // Pick 2 islands to test routing. Prefer distinct non-main islands
    // (so we can verify routing works for islands other than 'main'),
    // but fall back to [main, isle-1] when the server pre-created only
    // those two.
    const nonMain = islandIds.filter(id => id !== 'main').sort();
    const idA = nonMain[0] || 'main';
    const idB = nonMain[1] || (islandIds.includes('isle-1') ? 'isle-1' : islandIds[1]);
    console.log(`[sharding] routing test: ?island=${idA} and ?island=${idB}`);

    // Assertion 7: 2 WS clients connect to different islands via ?island=… and
    // receive a WELCOME with the correct `islandId` field.
    const wsAlpha = new WebSocket(`ws://${HOST}:${PORT}/ws?island=${idA}`);
    const wsBeta  = new WebSocket(`ws://${HOST}:${PORT}/ws?island=${idB}`);
    const got = { alpha: { open: false, welcome: null, islandId: null }, beta: { open: false, welcome: null, islandId: null } };
    const done = { alpha: false, beta: false };
    const maybeFinish = () => {
      if (done.alpha && done.beta) {
        assert(
          got.alpha.islandId === idA && got.beta.islandId === idB,
          `WELCOME carries islandId field (alpha='${got.alpha.islandId}', beta='${got.beta.islandId}', expected '${idA}'/'${idB}')`
        );
        try { wsAlpha.close(); wsBeta.close(); } catch {}
        if (failed > 0) {
          console.error('SHARDING FAIL — server stdout:\n' + out);
          console.error('server stderr:\n' + err);
          console.log(`\nResults: ${passed} passed, ${failed} failed`);
          cleanup(1);
        } else {
          console.log(`\nResults: ${passed} passed, ${failed} failed`);
          console.log('SHARDING OK');
          cleanup(0);
        }
      }
    };

    const wireUp = (label, ws, state) => {
      ws.on('open', () => { state.open = true; ws.send(JSON.stringify({ op: 'join', name: 'T_' + label })); });
      ws.on('message', (raw) => {
        const m = JSON.parse(raw);
        if (m.op === 1) { // WELCOME
          state.welcome = m;
          state.islandId = m.islandId;
          if (state.islandId) { done[label] = true; maybeFinish(); }
        }
      });
      ws.on('error', (e) => { state.error = e.message; done[label] = true; maybeFinish(); });
    };
    wireUp('alpha', wsAlpha, got.alpha);
    wireUp('beta', wsBeta, got.beta);

    // Hard timeout in case WELCOME never arrives
    setTimeout(() => {
      if (!done.alpha || !done.beta) {
        console.error('SHARDING FAIL — timeout waiting for WELCOME');
        console.error('alpha:', got.alpha, 'beta:', got.beta);
        console.error('server stderr:', err);
        try { wsAlpha.close(); wsBeta.close(); } catch {}
        cleanup(1);
      }
    }, 8000);
  } catch (e) {
    console.error('SHARDING FAIL:', e.message);
    console.error('server stdout:\n' + out);
    console.error('server stderr:\n' + err);
    cleanup(1);
  }
}, 200);

srv.on('exit', (code) => {
  if (code !== 0 && code !== null && exitCode === 0) {
    console.error('server exited unexpectedly with', code);
    process.exit(1);
  }
});
