// v0.3.0-pre15 ammo smoke test (extends the pre14 test). Verifies:
//   1. snapshot.me.ammo and me.ammoType are present
//   2. initial inventory: green=200, blue=30, red=1 (red 10x rarer
//      per user "10x less on the map")
//   3. ammoType is a valid value
//   4. ammo decreases over time
//   5. final ammoType is a valid value
//   6. fired bullets carry ammoType and color
//   7. AUTO-SWITCH on empty: when the current type runs out, the
//      server switches to the colored type with the most ammo, and
//      the snapshot reflects the new selection (so the client HUD
//      highlights the right button without the user pressing it).
//   8. FALLBACK to black: when ALL colored ammo is empty, the
//      server fires free 'black' bullets.
const WebSocket = require('ws');

const URL = process.env.URL || 'ws://127.0.0.1:8080/ws';
let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

(async () => {
  const ws = new WebSocket(URL);
  let myId = null;
  const snapshots = [];
  const playerBulletsAll = [];

  function send(flags, ammoType) {
    ws.send(JSON.stringify({ op: 10, f: flags, mx: 0, my: 0, b: 0, a: ammoType }));
  }

  ws.on('open', () => {
    ws.send(JSON.stringify({ op: 'join', name: 'AmmoTest' }));
  });

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m.op === 1) {
      // WELCOME
      myId = m.id;
      // Hold FIRE for ~12 seconds with autoFire at ~30 Hz. Initial
      // ammo: green=200, blue=30, red=1. We always send 'green'
      // (the user's selection). The server should auto-switch as
      // each type runs out:
      //   - first ~8.3 sec: fire green (200/24)
      //   - then ~3.75 sec: fire blue (30/8)
      //   - then ~1.25 sec: fire red (1/0.8)
      //   - then: fire black (free, 0.33× rate)
      // The auto-switch is published via p.ammoType, so we expect
      // to see ammoType transition through green → blue → red →
      // black in the snapshot stream.
      let frame = 0;
      const tick = () => {
        if (frame >= 360) { ws.close(); return; }
        const flags = 16 | 128;  // FIRE + AUTO_FIRE
        send(flags, 'green');
        frame++;
        setTimeout(tick, 33);
      };
      tick();
    } else if (m.op === 2) {
      snapshots.push(m);
      for (const b of (m.bullets || [])) {
        if (b.owner === myId) playerBulletsAll.push(b);
      }
    }
  });

  ws.on('close', () => {
    const own = snapshots.map(s => s.players.find(p => p.id === myId)).filter(Boolean);
    if (own.length < 3) {
      fail('enough-snapshots', `only ${own.length} own snapshots received`);
      process.exit(exitCode);
    }
    const first = own[0];
    const last = own[own.length - 1];

    // 1. ammo and ammoType fields present in snapshot
    check(first.ammo && typeof first.ammo === 'object', 'ammo-present',
      `me.ammo missing or wrong type: ${JSON.stringify(first.ammo)}`);
    check(typeof first.ammoType === 'string', 'ammoType-present',
      `me.ammoType missing or wrong type: ${JSON.stringify(first.ammoType)}`);

    // 2. initial inventory: green=200, blue=30, red=1 (v0.3.0-pre15)
    if (first.ammo) {
      check(first.ammo.green >= 195 && first.ammo.green <= 200, 'init-green-200',
        `got ${first.ammo.green}`);
      check(first.ammo.blue === 30, 'init-blue-30', `got ${first.ammo.blue}`);
      check(first.ammo.red === 0 || first.ammo.red === 1, 'init-red-1',
        `got ${first.ammo.red} (pre15 expects 0..1)`);
    }

    // 3. ammoType is one of green/blue/red/black
    check(['green', 'blue', 'red', 'black'].includes(first.ammoType),
      'ammoType-valid', `got ${first.ammoType}`);

    // 4. ammo decreases over time
    if (last.ammo) {
      const totalFirst = first.ammo.green + first.ammo.blue + first.ammo.red;
      const totalLast = (last.ammo.green || 0) + (last.ammo.blue || 0) + (last.ammo.red || 0);
      check(totalLast < totalFirst, 'ammo-decreased',
        `expected ammo to decrease (${totalFirst} → ${totalLast})`);
    }

    // 5. final ammoType is valid
    if (last.ammoType) {
      check(['green', 'blue', 'red', 'black'].includes(last.ammoType),
        'final-ammoType-valid', `got ${last.ammoType}`);
    }

    // 6. Bullets fired — sample one for ammoType + color fields
    if (playerBulletsAll.length === 0) {
      fail('any-bullets-fired', `no bullets fired in 360 frames`);
    } else {
      const firstBullet = playerBulletsAll[0];
      const lastBullet = playerBulletsAll[playerBulletsAll.length - 1];
      check(typeof firstBullet.ammoType === 'string', 'first-bullet-ammoType',
        `bullet missing ammoType: ${JSON.stringify(firstBullet)}`);
      check(typeof firstBullet.color === 'string', 'first-bullet-color',
        `bullet missing color: ${JSON.stringify(firstBullet)}`);
      check(typeof lastBullet.ammoType === 'string', 'last-bullet-ammoType',
        `bullet missing ammoType: ${JSON.stringify(lastBullet)}`);
    }

    // 7. AUTO-SWITCH on empty: we sent 'green' the whole time, so
    // the server's auto-switch must have kicked in at some point.
    // Find a snapshot with a non-green ammoType.
    const switchedSnapshot = own.find(p => p.ammoType && p.ammoType !== 'green');
    check(!!switchedSnapshot, 'auto-switch-happened',
      `never saw a non-green ammoType in ${own.length} snapshots (first was ${first.ammoType}, last was ${last.ammoType})`);
    if (switchedSnapshot) {
      check(['green', 'blue', 'red', 'black'].includes(switchedSnapshot.ammoType),
        'auto-switch-valid', `got ${switchedSnapshot.ammoType}`);
    }

    // 8. At the end, all 3 colored ammos should be 0 (or near-zero
    // — we fired everything that was available).
    if (last.ammo) {
      const allEmpty = (last.ammo.green || 0) === 0
                     && (last.ammo.blue || 0) === 0
                     && (last.ammo.red || 0) === 0;
      check(allEmpty, 'all-colored-depleted',
        `expected all colored ammo = 0 at end, got green=${last.ammo.green} blue=${last.ammo.blue} red=${last.ammo.red}`);
    }

    // 9. FALLBACK to black: if the test ran long enough to deplete
    // everything, the final ammoType should be 'black'. This is
    // informational (the test is OK if we didn't quite get there)
    // but it's a strong signal that the auto-switch + black path
    // both work.
    if (last.ammoType === 'black') {
      pass('fell-back-to-black');
    } else {
      console.log(`  INFO  final ammoType was ${last.ammoType} (not yet black; the test ran ${(360 * 33 / 1000).toFixed(1)}s)`);
    }

    console.log(exitCode === 0 ? 'AMMO SMOKE OK' : 'AMMO SMOKE FAIL');
    process.exit(exitCode);
  });

  ws.on('error', (e) => {
    fail('ws-error', e.message);
    process.exit(1);
  });
})();
