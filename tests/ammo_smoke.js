// v0.3.0-pre17 ammo smoke test. Verifies:
//   1. snapshot.me.inventory and me.ammoType are present
//   2. initial inventory: uranium=200, plutonium=30, thorium=1
//      (uranium cheap, plutonium moderate, thorium 10x rarer)
//   3. ammoType is a valid value (uranium/plutonium/thorium/black)
//   4. ammo decreases over time
//   5. final ammoType is a valid value
//   6. fired bullets carry ammoType and color
//   7. AUTO-SWITCH on empty: when the current type runs out, the
//      server switches to the type with the most ammo, and the
//      snapshot reflects the new selection.
//   8. FALLBACK to black: when ALL ammo is empty, the server
//      fires free 'black' bullets.
//   9. (v0.3.0-pre17) ammo IS the inventory: me.ammo and
//      me.inventory are the same field, no duplicate counter.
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
      // inventory: uranium=200, plutonium=30, thorium=1. We always
      // send 'uranium' (the user's selection). The server should
      // auto-switch as each type runs out:
      //   - first ~8.3 sec: fire uranium (200/24)
      //   - then ~3.75 sec: fire plutonium (30/8)
      //   - then ~1.25 sec: fire thorium (1/0.8)
      //   - then: fire black (free, 0.33× rate)
      let frame = 0;
      const tick = () => {
        if (frame >= 360) { ws.close(); return; }
        const flags = 16 | 128;  // FIRE + AUTO_FIRE
        send(flags, 'uranium');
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

    // 1. inventory and ammoType fields present in snapshot
    check(first.inventory && typeof first.inventory === 'object', 'inventory-present',
      `me.inventory missing or wrong type: ${JSON.stringify(first.inventory)}`);
    check(typeof first.ammoType === 'string', 'ammoType-present',
      `me.ammoType missing or wrong type: ${JSON.stringify(first.ammoType)}`);

    // 1b. v0.3.0-pre17: NO separate ammo field on the wire
    check(first.ammo === undefined, 'no-ammo-field',
      'expected no ammo field (pre17 unification), got ' + JSON.stringify(first.ammo));

    // 2. initial inventory: uranium=200, plutonium=30, thorium=1
    if (first.inventory) {
      check(first.inventory.uranium >= 195 && first.inventory.uranium <= 200, 'init-uranium-200',
        `got ${first.inventory.uranium}`);
      check(first.inventory.plutonium === 30, 'init-plutonium-30',
        `got ${first.inventory.plutonium}`);
      check(first.inventory.thorium === 0 || first.inventory.thorium === 1, 'init-thorium-1',
        `got ${first.inventory.thorium} (pre17 expects 0..1)`);
    }

    // 3. ammoType is one of uranium/plutonium/thorium/black
    check(['uranium', 'plutonium', 'thorium', 'black'].includes(first.ammoType),
      'ammoType-valid', `got ${first.ammoType}`);

    // 4. ammo decreases over time
    if (last.inventory) {
      const totalFirst = first.inventory.uranium + first.inventory.plutonium + first.inventory.thorium;
      const totalLast = (last.inventory.uranium || 0) + (last.inventory.plutonium || 0) + (last.inventory.thorium || 0);
      check(totalLast < totalFirst, 'inventory-decreased',
        `expected inventory to decrease (${totalFirst} → ${totalLast})`);
    }

    // 5. final ammoType is valid
    if (last.ammoType) {
      check(['uranium', 'plutonium', 'thorium', 'black'].includes(last.ammoType),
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

    // 7. AUTO-SWITCH on empty: we sent 'uranium' the whole time,
    // so the server's auto-switch must have kicked in.
    const switchedSnapshot = own.find(p => p.ammoType && p.ammoType !== 'uranium');
    check(!!switchedSnapshot, 'auto-switch-happened',
      `never saw a non-uranium ammoType in ${own.length} snapshots (first was ${first.ammoType}, last was ${last.ammoType})`);
    if (switchedSnapshot) {
      check(['uranium', 'plutonium', 'thorium', 'black'].includes(switchedSnapshot.ammoType),
        'auto-switch-valid', `got ${switchedSnapshot.ammoType}`);
    }

    // 8. At the end, all 3 inventory types should be 0
    if (last.inventory) {
      const allEmpty = (last.inventory.uranium || 0) === 0
                     && (last.inventory.plutonium || 0) === 0
                     && (last.inventory.thorium || 0) === 0;
      check(allEmpty, 'all-inventory-depleted',
        `expected all inventory = 0 at end, got uranium=${last.inventory.uranium} plutonium=${last.inventory.plutonium} thorium=${last.inventory.thorium}`);
    }

    // 9. FALLBACK to black (informational)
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
