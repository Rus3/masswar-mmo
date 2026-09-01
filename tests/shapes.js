// MassWar — shapes test: connect 1 client, wait for snapshot, count by kind
const WebSocket = require('ws');
const http = require('http');

const PORT = parseInt(process.env.PORT || '8080', 10);
const HOST = process.env.HOST || '127.0.0.1';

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
  console.log(`[shapes] checking server ${HOST}:${PORT}…`);
  const info = await getJson('/api/info');
  console.log(`[shapes] server up: ${info.players}/${info.capacity} players, protocol v${info.protocol}`);

  const ws = new WebSocket(`ws://${HOST}:${PORT}/ws`);
  const counts = { square: 0, triangle: 0, crasher: 0, pentagon: 0, alpha: 0, other: 0 };
  let crasherHasAngle = false;
  let firstSnapshot = null;
  await new Promise((res, rej) => {
    let resolved = false;
    const tmo = setTimeout(() => { if (!resolved) { resolved = true; rej(new Error('snapshot timeout')); } }, 8000);
    const finish = () => { if (!resolved) { resolved = true; res(); } };
    ws.on('open', () => ws.send(JSON.stringify({ op: 'join', name: 'ShapesBot' })));
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.op === 2) {
        if (!firstSnapshot) firstSnapshot = m;
        for (const it of m.items) {
          if (counts[it.k] != null) {
            counts[it.k]++;
            if (it.k === 'crasher' && typeof it.a === 'number') crasherHasAngle = true;
          } else {
            counts.other++;
          }
        }
        // We have one snapshot — good enough.
        clearTimeout(tmo);
        try { ws.close(); } catch {}
        // Give the close handshake a tick before resolving.
        setTimeout(finish, 50);
      }
    });
    ws.on('close', finish);
    ws.on('error', (e) => { if (!resolved) { resolved = true; clearTimeout(tmo); rej(e); } });
  });

  console.log(`[shapes] snapshot items:`, JSON.stringify(counts));

  // Acceptance: minimum counts (server may lag behind a few)
  const errs = [];
  if (counts.square < 250) errs.push(`squares=${counts.square} < 250`);
  if (counts.triangle < 50) errs.push(`triangles=${counts.triangle} < 50`);
  if (counts.crasher < 30) errs.push(`crashers=${counts.crasher} < 30`);
  if (counts.pentagon < 10) errs.push(`pentagons=${counts.pentagon} < 10`);
  // Alpha may be 0 if recently killed (respawn timer) — we just note it
  if (counts.alpha > 0) {
    // HP field must be present and > 0
    const alphaWithHp = firstSnapshot.items.find((i) => i.k === 'alpha');
    if (!alphaWithHp || typeof alphaWithHp.hp !== 'number' || alphaWithHp.hp <= 0) {
      errs.push('alpha has invalid hp');
    } else {
      console.log(`[shapes] alpha hp=${alphaWithHp.hp} at (${alphaWithHp.x},${alphaWithHp.y})`);
    }
  }
  if (counts.crasher > 0 && !crasherHasAngle) errs.push('crasher missing `a` field');

  if (errs.length) {
    console.error('SHAPES FAIL:');
    for (const e of errs) console.error('  -', e);
    process.exit(1);
  }
  console.log(`SHAPES OK: ${counts.square} squares, ${counts.triangle} triangles, ${counts.crasher} crashers, ${counts.pentagon} pentagons, ${counts.alpha} alphas (other=${counts.other})`);
  process.exit(0);
}

main().catch((e) => { console.error('SHAPES CRASH:', e); process.exit(2); });
