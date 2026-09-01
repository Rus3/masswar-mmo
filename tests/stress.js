// MassWar — stress test: spin up N fake clients, verify all get snapshots and see each other
const WebSocket = require('ws');
const http = require('http');

const PORT = parseInt(process.env.PORT || '8080', 10);
const HOST = process.env.HOST || '127.0.0.1';
const N = parseInt(process.env.N || '30', 10);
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
    const ws = new WebSocket(`ws://${HOST}:${PORT}/ws`);
    const c = { ws, name: names[i], id: null, snapshots: 0, peers: new Set(), errors: [] };
    clients.push(c);
    await new Promise((res) => {
      ws.on('open', () => ws.send(JSON.stringify({ op: 'join', name: c.name })));
      ws.on('message', (raw) => {
        const m = JSON.parse(raw);
        if (m.op === 1) c.id = m.id;
        if (m.op === 2) {
          c.snapshots++;
          for (const p of m.players) c.peers.add(p.id);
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
  for (const c of clients) {
    if (c.errors.includes('full')) withFull++;
    if (c.id && c.snapshots > 0) {
      ok++;
      avgPeers += c.peers.size;
      totalSnaps += c.snapshots;
    } else fail++;
  }
  avgPeers = ok ? Math.round(avgPeers / ok) : 0;
  console.log(`[stress] results:`);
  console.log(`  connected+got snaps: ${ok}/${N}`);
  console.log(`  failed:              ${fail}`);
  console.log(`  full-rejected:       ${withFull}`);
  console.log(`  avg peers seen:      ${avgPeers}`);
  console.log(`  total snapshots:     ${totalSnaps}`);

  for (const c of clients) try { c.ws.close(); } catch {}
  // wait a bit for cleanup
  await new Promise((r) => setTimeout(r, 200));

  const info2 = await getJson('/api/info');
  console.log(`[stress] final server: ${info2.players}/${info2.capacity} players`);

  // pass if at least N-2 connected and most saw other players
  if (ok < N - 2) { console.error('STRESS FAIL: too few clients connected'); process.exit(1); }
  if (avgPeers < Math.max(1, Math.floor(ok / 2))) { console.error('STRESS FAIL: clients do not see each other'); process.exit(1); }
  console.log('STRESS OK');
  process.exit(0);
}

main().catch((e) => { console.error('STRESS CRASH:', e); process.exit(2); });
