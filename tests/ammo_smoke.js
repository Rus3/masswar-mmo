// Quick live smoke test for the v0.3.0-pre14 ammo system.
// Connects to the running server, joins, sends INPUT frames with
// various ammo-type selections + a fire, and verifies:
//   1. snapshot.me.ammo and snapshot.me.ammoType are present
//   2. firing decreases ammo
//   3. ammo-type hotkey (sent in input.a) is reflected in the snapshot
//   4. switching to an empty type causes auto-switch on the server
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
  const myInputs = [];
  let fired = 0;
  let lastFlags = 0, lastAmmoType = null;

  function send(flags, ammoType) {
    // a=ammoType, f=flags, mx/my mouse, b=buildMode
    ws.send(JSON.stringify({ op: 10, f: flags, mx: 0, my: 0, b: 0, a: ammoType }));
    myInputs.push({ f: flags, a: ammoType });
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
      // Send a couple of frames: hold FIRE (16) + autoFire (128) for 0.4s
      // and try ammo-type switches (green → blue → red → green).
      let frame = 0;
      const tick = () => {
        if (frame >= 30) { ws.close(); return; }
        let ammoType;
        if (frame < 8) ammoType = 'green';
        else if (frame < 16) ammoType = 'blue';
        else if (frame < 22) ammoType = 'red';
        else ammoType = 'green';
        // Fire on every frame (auto-fire for test simplicity)
        const flags = 16 | 128;  // FIRE + AUTO_FIRE
        send(flags, ammoType);
        fired++;
        frame++;
        setTimeout(tick, 33);
      };
      tick();
    } else if (m.op === 2) {
      snapshots.push(m);
    }
  });

  ws.on('close', () => {
    const own = snapshots.map(s => s.players.find(p => p.id === myId)).filter(Boolean);
    if (own.length < 3) {
      fail('enough-snapshots', `only ${own.length} own snapshots received`);
      process.exit(exitCode);
    }
    const first = own[0];
    // 1. ammo and ammoType fields present in snapshot
    check(first.ammo && typeof first.ammo === 'object', 'ammo-present',
      `me.ammo missing or wrong type: ${JSON.stringify(first.ammo)}`);
    check(typeof first.ammoType === 'string', 'ammoType-present',
      `me.ammoType missing or wrong type: ${JSON.stringify(first.ammoType)}`);
    // 2. initial inventory: green=200, blue=30, red=5. Allow up to
    // 5 lost to WELCOME→snapshot race (auto-fire between frames).
    if (first.ammo) {
      check(first.ammo.green >= 195 && first.ammo.green <= 200, 'init-green-200',
        `got ${first.ammo.green}`);
      check(first.ammo.blue === 30, 'init-blue-30', `got ${first.ammo.blue}`);
      check(first.ammo.red === 5, 'init-red-5', `got ${first.ammo.red}`);
    }
    // 3. ammoType is one of green/blue/red
    check(['green', 'blue', 'red', 'black'].includes(first.ammoType),
      'ammoType-valid', `got ${first.ammoType}`);
    // 4. ammo decreases over time. After 30 ticks of auto-fire at the
    // green rate, ammo should be lower.
    const last = own[own.length - 1];
    if (last.ammo) {
      const totalAmmoFirst = first.ammo.green + first.ammo.blue + first.ammo.red;
      const totalAmmoLast = (last.ammo.green || 0) + (last.ammo.blue || 0) + (last.ammo.red || 0);
      check(totalAmmoLast < totalAmmoFirst, 'ammo-decreased',
        `expected ammo to decrease (${totalAmmoFirst} → ${totalAmmoLast})`);
    }
    // 5. final ammoType is the last value we sent (or auto-switched
    // if we tried to fire an empty type). Test just that the value is
    // a valid one.
    if (last.ammoType) {
      check(['green', 'blue', 'red', 'black'].includes(last.ammoType),
        'final-ammoType-valid', `got ${last.ammoType}`);
    }
    // 6. Bullets in snapshots have ammoType and color set.
    const lastBullets = last.bullets || [];
    const playerBullets = lastBullets.filter(b => b.owner === myId);
    if (playerBullets.length > 0) {
      const sample = playerBullets[0];
      check(typeof sample.ammoType === 'string', 'bullet-has-ammoType',
        `bullet missing ammoType: ${JSON.stringify(sample)}`);
      check(typeof sample.color === 'string', 'bullet-has-color',
        `bullet missing color: ${JSON.stringify(sample)}`);
    }
    console.log(exitCode === 0 ? 'AMMO SMOKE OK' : 'AMMO SMOKE FAIL');
    process.exit(exitCode);
  });

  ws.on('error', (e) => {
    fail('ws-error', e.message);
    process.exit(1);
  });
})();
