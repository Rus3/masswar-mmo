// MassWar — stress test: spin up N fake clients, verify all get snapshots and see each other
// Phase 10c: default N=60 (was 30 in Phase 9; bumped for Phase 11 acceptance).
const WebSocket = require('ws');
const http = require('http');
const { damageForTier } = require('../src/player');

const PORT = parseInt(process.env.PORT || '8080', 10);
const HOST = process.env.HOST || '127.0.0.1';
const N = parseInt(process.env.N || '60', 10);
const DURATION = parseInt(process.env.DURATION || '8000', 10);

function getJson(path) {
  return new Promise((res, rej) => {
    http.get(`http://${HOST}:${PORT}${path}`, (r) => {
      let d = '';
      r.on('data', (c) => d += c);
      r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    }).on('error', rej);
  });
}

async function main() {
  console.log(`[stress] checking server ${HOST}:${PORT}…`);
  const info = await getJson('/api/info');
  console.log(`[stress] server: ${info.players}/${info.capacity} players, uptime ${info.uptime.toFixed(1)}s`);

  const clients = [];
  const names = [];
  for (let i = 0; i < N; i++) names.push(`Bot${i}`);

  for (let i = 0; i < N; i++) {
    // Phase 10a: pin to the 'main' island so the stress test exercises a
    // single, known shard (the old behaviour with no param would still
    // route to main via pickLeastLoaded, but we make the contract explicit).
    const ws = new WebSocket(`ws://${HOST}:${PORT}/ws?island=main`);
    const c = { ws, name: names[i], id: null, snapshots: 0, peers: new Set(), errors: [], gridChecked: 0, gridBad: 0, branchChecked: 0, branchBad: 0 };
    clients.push(c);
    await new Promise((res) => {
      ws.on('open', () => ws.send(JSON.stringify({ op: 'join', name: c.name })));
      ws.on('message', (raw) => {
        const m = JSON.parse(raw);
        if (m.op === 1) c.id = m.id;
        if (m.op === 2) {
          c.snapshots++;
          for (const p of m.players) c.peers.add(p.id);
          // Phase 1 + Phase 3 inline checks: every player in the snapshot
          // must have a valid gridX/gridY (in-bounds, integer, scout tier)
          // and a `branch` field (null for scout, one of {green,blue,red}
          // for any upgraded light tank — usually still null in this short
          // test, but the field MUST be present).
          for (const p of m.players) {
            // v0.6 "Interest management" partial-entity stubs (size: null,
            // minimal: true) are sent for players outside the local
            // viewer's radius. The full grid/tier/branch fields are
            // absent on the wire — we skip them here so the count
            // only reflects FULL player records.
            if (p.size == null || p.minimal === true) continue;
            c.gridChecked++;
            if (typeof p.gridX !== 'number' || typeof p.gridY !== 'number') { c.gridBad++; continue; }
            // v0.3.0-pre14: infinite-sand world — a 2×2 tank at the
            // right/bottom edge of the static map has gridX = TILES_X-1
            // = 124 (the 2nd cell of the footprint is OOB but the
            // infinite-sand model treats it as walkable). The bound
            // here uses TILES_X/TILES_Y from src/constants.js so the
            // check stays correct if the world size changes again.
            const { TILES_X, TILES_Y } = require('../src/constants');
            if (p.gridX < 0 || p.gridX > TILES_X - 1) { c.gridBad++; continue; }
            if (p.gridY < 0 || p.gridY > TILES_Y - 1) { c.gridBad++; continue; }
            // v0.3.0-pre21: bots can now upgrade to medium/heavy tiers
            // (BOT_MAX_TIER caps the auto-upgrade). The previous strict
            // 'tier === scout' check was added in pre10c when only
            // scout-tier bots existed. Now we accept any of the 4
            // tiers; `branch` is still restricted to light (per the
            // branch-tying invariant in TANK_TIERS).
            if (!['scout', 'light', 'medium', 'heavy'].includes(p.tier)) { c.gridBad++; continue; }
            // Phase 3: branch must be a defined field. null for scout;
            // one of {green, blue, red} only if light.
            c.branchChecked++;
            if (p.branch === undefined) { c.branchBad++; continue; }
            if (p.branch !== null && !['green', 'blue', 'red'].includes(p.branch)) {
              c.branchBad++; continue;
            }
            if (p.branch !== null && p.tier !== 'light') {
              c.branchBad++; continue;   // branch on non-light tier is illegal
            }
          }
        }
        if (m.op === 6) c.errors.push('full');
      });
      ws.on('error', (e) => c.errors.push(e.message));
      // Random movement
      setTimeout(() => {
        let dx = (Math.random() - 0.5) * 2;
        let dy = (Math.random() - 0.5) * 2;
        const m = Math.hypot(dx, dy) || 1;
        dx /= m; dy /= m;
        const send = () => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({
              op: 10,
              f: 1 + (Math.random() < 0.05 ? 16 : 0), // random W + sometimes fire
              mx: 2000 + Math.random() * 100,
              my: 1500 + Math.random() * 100,
              b: 0,
            }));
          }
        };
        const iv = setInterval(send, 80);
        ws.on('close', () => clearInterval(iv));
      }, 100 + i * 5);
      setTimeout(res, 50);
    });
  }
  console.log(`[stress] ${N} clients connected, running for ${DURATION}ms…`);

  // Shoot randomly between clients
  setTimeout(() => {
    let count = 0;
    const fireIv = setInterval(() => {
      for (const c of clients) {
        if (c.ws.readyState !== WebSocket.OPEN) continue;
        if (Math.random() < 0.3) {
          c.ws.send(JSON.stringify({
            op: 10,
            f: 16, // fire
            mx: Math.random() * 4000,
            my: Math.random() * 3000,
            b: 0,
          }));
          count++;
        }
      }
    }, 200);
    setTimeout(() => clearInterval(fireIv), DURATION - 1000);
  }, 2000);

  await new Promise((r) => setTimeout(r, DURATION));

  let ok = 0, fail = 0, withFull = 0;
  let avgPeers = 0, totalSnaps = 0;
  let totalGridChecked = 0, totalGridBad = 0;
  let totalBranchChecked = 0, totalBranchBad = 0;
  for (const c of clients) {
    if (c.errors.includes('full')) withFull++;
    if (c.id && c.snapshots > 0) {
      ok++;
      avgPeers += c.peers.size;
      totalSnaps += c.snapshots;
      totalGridChecked += c.gridChecked;
      totalGridBad += c.gridBad;
      totalBranchChecked += c.branchChecked;
      totalBranchBad += c.branchBad;
    } else fail++;
  }
  avgPeers = ok ? Math.round(avgPeers / ok) : 0;
  console.log(`[stress] results:`);
  console.log(`  connected+got snaps: ${ok}/${N}`);
  console.log(`  failed:              ${fail}`);
  console.log(`  full-rejected:       ${withFull}`);
  console.log(`  avg peers seen:      ${avgPeers}`);
  console.log(`  total snapshots:     ${totalSnaps}`);
  console.log(`  grid fields checked: ${totalGridChecked}`);
  console.log(`  grid fields bad:     ${totalGridBad}`);
  console.log(`  branch fields chk:   ${totalBranchChecked}`);
  console.log(`  branch fields bad:   ${totalBranchBad}`);

  for (const c of clients) try { c.ws.close(); } catch {}
  // wait a bit for cleanup
  await new Promise((r) => setTimeout(r, 200));

  const info2 = await getJson('/api/info');
  console.log(`[stress] final server: ${info2.players}/${info2.capacity} players`);

  // pass if at least N-2 connected and most saw other players
  if (ok < N - 2) { console.error('STRESS FAIL: too few clients connected'); process.exit(1); }
  if (avgPeers < Math.max(1, Math.floor(ok / 2))) { console.error('STRESS FAIL: clients do not see each other'); process.exit(1); }
  if (totalGridBad > 0) { console.error(`STRESS FAIL: ${totalGridBad} player snapshots had invalid grid fields (checked ${totalGridChecked})`); process.exit(1); }
  if (totalGridChecked < N) { console.error(`STRESS FAIL: only ${totalGridChecked} grid-field checks recorded (expected >= ${N})`); process.exit(1); }
  if (totalBranchBad > 0) { console.error(`STRESS FAIL: ${totalBranchBad} player snapshots had invalid branch fields (checked ${totalBranchChecked})`); process.exit(1); }
  if (totalBranchChecked < N) { console.error(`STRESS FAIL: only ${totalBranchChecked} branch-field checks recorded (expected >= ${N})`); process.exit(1); }
  // Phase 3: server-authoritative damageForTier for a scout must be 40.
  if (damageForTier('scout') !== 40) { console.error(`STRESS FAIL: damageForTier('scout') !== 40 (got ${damageForTier('scout')})`); process.exit(1); }

  // Phase 4b: BUILD enum exposes 5 new modes + EV has 3 new event types.
  // No snapshot field is mandatory for the new kinds (they don't appear
  // until a player builds one), so we just sanity-check that the enums
  // are populated. PROTOCOL_VERSION must still be 1.
  const { BUILD: BUILD_STRESS, EV: EV_STRESS, PROTOCOL_VERSION } = require('../src/constants');
  for (const modeName of ['CONVEYOR', 'TELEPORT', 'GUN', 'MINE_NEW', 'BOT_FACTORY']) {
    if (BUILD_STRESS[modeName] == null) { console.error(`STRESS FAIL: BUILD.${modeName} missing`); process.exit(1); }
  }
  for (const evName of ['TELEPORT', 'RESOURCE_GENERATED', 'BOT_SPAWN']) {
    if (EV_STRESS[evName] == null) { console.error(`STRESS FAIL: EV.${evName} missing`); process.exit(1); }
  }
  if (PROTOCOL_VERSION !== 1) { console.error(`STRESS FAIL: PROTOCOL_VERSION must stay 1 (got ${PROTOCOL_VERSION})`); process.exit(1); }

  // Phase 1 grid-field sanity: every player in the snapshot must have
  // a valid gridX/gridY inside map bounds. The 40 stress clients are
  // already closed at this point, so we open a fresh WebSocket to grab
  // a snapshot. Note that the previous "if clients[0].ws not OPEN" guard
  // was a bug — it silently resolved without doing the check. We now
  // always open a fresh WS for the GridCheck.
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${HOST}:${PORT}/ws?island=main`);
    const tmo = setTimeout(() => {
      try { ws.close(); } catch {}
      reject(new Error('grid check: no snapshot in 5s'));
    }, 5000);
    ws.on('open', () => {
      ws.send(JSON.stringify({ op: 'join', name: 'GridCheck' }));
    });
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.op !== 2) return;   // skip WELCOME (op 1) and others
      // Verify all currently-visible FULL players have valid gridX/gridY.
      // v0.3.0-pre14: infinite-sand world — gridX/gridY go up to
      // TILES_X-1 / TILES_Y-1 (a 2×2 tank at the right/bottom edge
      // has cells that straddle the static-map border; the OOB half
      // is treated as walkable sand). The hard limit is read from
      // src/constants.js so this test stays in sync if the world
      // size changes. v0.6 "Interest management" partial-entity
      // stubs (size: null, minimal: true) are skipped — they have
      // no gridX/gridY/tier fields on the wire by design.
      const { TILES_X, TILES_Y } = require('../src/constants');
      let bad = 0;
      for (const p of m.players) {
        if (p.size == null || p.minimal === true) continue;
        if (typeof p.gridX !== 'number' || typeof p.gridY !== 'number') { bad++; continue; }
        if (p.gridX < 0 || p.gridX > TILES_X - 1) { bad++; continue; }
        if (p.gridY < 0 || p.gridY > TILES_Y - 1) { bad++; continue; }
        if (!['scout', 'light', 'medium', 'heavy'].includes(p.tier)) { bad++; continue; }
        // Phase 3: branch field sanity.
        if (p.branch === undefined) { bad++; continue; }
        if (p.branch !== null && !['green', 'blue', 'red'].includes(p.branch)) { bad++; continue; }
        if (p.branch !== null && p.tier !== 'light') { bad++; continue; }
      }
      clearTimeout(tmo);
      try { ws.close(); } catch {}
      if (bad > 0) {
        reject(new Error(`grid check: ${bad} player(s) with invalid grid/branch fields`));
      } else {
        console.log(`[stress] grid + branch fields valid for all ${m.players.length} players`);
        resolve();
      }
    });
    ws.on('error', (e) => { clearTimeout(tmo); reject(e); });
  }).catch((e) => { console.error('STRESS FAIL:', e.message); process.exit(1); });

  console.log('STRESS OK');
  process.exit(0);
}

main().catch((e) => { console.error('STRESS CRASH:', e); process.exit(2); });
