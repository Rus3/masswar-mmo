// MassWar — tests for the v2 binary WebSocket protocol
// (src/protocol/binary.js). Pure unit tests; no server required.
//
// Coverage:
//   - varint round-trip (small + large values)
//   - TLV round-trip for every tag (NUL/FALSE/TRUE/U8/U16/U32/I8/I16/
//     I32/I64/F32/F64/STR/ARR/OBJ)
//   - frame round-trip for WELCOME, INPUT, SNAPSHOT, EVENT, PING
//   - mixed v1 (JSON) and v2 (binary) backward compat sanity —
//     encode a v1-style JSON WELCOME and confirm it still parses
//     as a v1 client would (i.e. the value shape survives, only the
//     encoding differs)
//   - size comparison vs JSON for a realistic snapshot (this is the
//     headline number for the v0.6 protocol work)
//
// ≥ 10 assertions on the happy paths. Exits 0 on success, 1 on
// any failed assertion.

'use strict';

const b = require('../src/protocol/binary');

let pass = 0, fail = 0;
function assert(cond, msg) {
  if (cond) { pass++; console.log('  ✓', msg); }
  else { fail++; console.error('  ✗', msg); }
}
function eq(a, b, msg) { assert(a === b, `${msg}  (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`); }
function deq(a, b, msg) {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  assert(sa === sb, `${msg}  (expected ${sb}, got ${sa})`);
}

console.log('== varint ==');
{
  // 1. Small non-negative values round-trip.
  const values = [0, 1, 2, 5, 42, 100, 127, 128, 200, 16383, 16384, 65535, 65536, 2 ** 24, 2 ** 28, 2 ** 32 - 1, 2 ** 32];
  for (const v of values) {
    const buf = Buffer.alloc(16);
    const off = b.writeVarint(buf, 0, v);
    const [r, off2] = b.readVarint(buf, 0);
    eq(r, v, `varint(${v}) round-trip value`);
    eq(off2, off, `varint(${v}) round-trip offset`);
  }
  // 2. Varint size matches actual bytes used.
  eq(b.varintSize(0), 1, 'varintSize(0) == 1');
  eq(b.varintSize(127), 1, 'varintSize(127) == 1');
  eq(b.varintSize(128), 2, 'varintSize(128) == 2');
  eq(b.varintSize(16383), 2, 'varintSize(16383) == 2');
  eq(b.varintSize(16384), 3, 'varintSize(16384) == 3');
}

console.log('== TLV round-trip (each tag) ==');
{
  // For each tag, encode a representative value, decode it, and
  // assert the value survives. The frame wrapper isn't needed for
  // this — we drive the TLV directly through encodeFrame with op=0.
  const cases = [
    { op: 0, val: null },
    { op: 0, val: false },
    { op: 0, val: true },
    { op: 0, val: 0 },
    { op: 0, val: 255 },
    { op: 0, val: 65535 },
    { op: 0, val: 4294967295 },
    { op: 0, val: -1 },
    { op: 0, val: -32768 },
    { op: 0, val: -2147483648 },
    { op: 0, val: 1.5 },
    { op: 0, val: -3.5 },  // F32-safe (F32 has ~7 sig digits; -3.14159 would lose precision)
    { op: 0, val: 'hello' },
    { op: 0, val: '' },
    { op: 0, val: 'Привет, мир!' },  // multi-byte UTF-8
    { op: 0, val: [] },
    { op: 0, val: [1, 2, 3, 4] },
    { op: 0, val: { nested: { a: 1, b: 'two' } } },
  ];
  for (const c of cases) {
    const frame = b.encodeFrame(c.op, c.val);
    const f = b.decodeFrame(frame);
    deq(f.payload, c.val, `round-trip value ${JSON.stringify(c.val)}`);
  }
}

console.log('== WELCOME round-trip ==');
{
  // 1. A realistic WELCOME decodes back to the same shape.
  const welcome = {
    id: 1, name: 'TankMaster', color: '#ff5252', pid: 'srv-deadbeef',
    t: 1700000000000, serverStart: 1699999900000,
    seed: 12345, islandId: 'main', protocolVersion: 2,
  };
  const frame = b.encodeFrame(1, welcome);
  const f = b.decodeFrame(frame);
  eq(f.op, 1, 'WELCOME frame.op == 1');
  eq(f.payload.id, welcome.id, 'WELCOME id');
  eq(f.payload.name, welcome.name, 'WELCOME name');
  eq(f.payload.color, welcome.color, 'WELCOME color');
  eq(f.payload.pid, welcome.pid, 'WELCOME pid');
  eq(f.payload.t, welcome.t, 'WELCOME t (large int via F64)');
  eq(f.payload.serverStart, welcome.serverStart, 'WELCOME serverStart');
  eq(f.payload.seed, welcome.seed, 'WELCOME seed');
  eq(f.payload.islandId, welcome.islandId, 'WELCOME islandId');
  eq(f.payload.protocolVersion, welcome.protocolVersion, 'WELCOME protocolVersion');
  // 2. Binary form is smaller than JSON (the headline win for v0.6).
  const jsonSize = Buffer.byteLength(JSON.stringify(welcome), 'utf8');
  const binSize = frame.length;
  assert(binSize < jsonSize, `binary WELCOME (${binSize}B) smaller than JSON (${jsonSize}B)`);
  console.log(`     WELCOME: JSON ${jsonSize}B → binary ${binSize}B (${(jsonSize / binSize).toFixed(2)}x)`);
}

console.log('== INPUT round-trip ==');
{
  // 1. A typical INPUT frame (movement + aim + build mode).
  const input = { op: 10, f: 0x17, mx: 1234.5, my: -67.25, b: 0 };
  const frame = b.encodeFrame(10, input);
  const f = b.decodeFrame(frame);
  eq(f.op, 10, 'INPUT frame.op == 10');
  eq(f.payload.f, 0x17, 'INPUT f (flags bitmask)');
  eq(f.payload.mx, 1234.5, 'INPUT mx');
  eq(f.payload.my, -67.25, 'INPUT my');
  eq(f.payload.b, 0, 'INPUT b (build mode)');
  // 2. An INPUT with all flags set (255) plus a non-zero build mode.
  const big = { f: 0xFF, mx: -2000, my: 2000, b: 13 };
  const bigFrame = b.encodeFrame(10, big);
  const bigF = b.decodeFrame(bigFrame);
  eq(bigF.payload.f, 0xFF, 'INPUT f=0xFF round-trip');
  eq(bigF.payload.b, 13, 'INPUT b=13 round-trip');
}

console.log('== SNAPSHOT round-trip (1 player, 0 walls) ==');
{
  // Minimal snapshot — just enough to exercise the nested arrays.
  const snap = {
    op: 2, t: 1700000000000, serverStart: 1699999900000,
    players: [{
      id: 1, name: 'T1', color: '#ffffff', tier: 'scout', branch: null,
      size: 2, gridX: 10, gridY: 20, x: 320, y: 640,
      hp: 100, maxHp: 100, mass: 50,
      kills: 0, deaths: 0, score: 0,
      turret: 0.5, facing: 1.2,
      alive: true, spectateId: null,
      effects: {}, invul: 4000, respawnIn: 0,
      buildMode: 0, buildSlots: new Array(16).fill(null),
      maxWalls: 100, autoFire: false,
      inventory: { uranium: 200, plutonium: 30, thorium: 1 },
      vault: { uranium: 0, plutonium: 0, thorium: 0 },
      allowedDoorOwners: [],
      ammoType: 'uranium', botType: null,
      colorAngle: 1.5, chosenCorner: 0, mTank: 1,
      crystals: null, colorTotalMass: 0,
    }],
    items: [], walls: [], bullets: [], staticBricks: [],
    buildings: [], flatBuildings: [], volumetricBuildings: [],
    worms: [], brokenBricks: [], ghostWalls: [],
    stats: { kills: 0, deaths: 0, score: 0 },
  };
  const frame = b.encodeFrame(2, snap);
  const f = b.decodeFrame(frame);
  eq(f.op, 2, 'SNAPSHOT frame.op == 2');
  eq(f.payload.players.length, 1, 'SNAPSHOT 1 player');
  eq(f.payload.players[0].name, 'T1', 'SNAPSHOT player[0].name');
  eq(f.payload.players[0].hp, 100, 'SNAPSHOT player[0].hp');
  eq(f.payload.players[0].alive, true, 'SNAPSHOT player[0].alive');
  eq(f.payload.players[0].inventory.uranium, 200, 'SNAPSHOT player[0].inventory.uranium');
  eq(f.payload.players[0].inventory.thorium, 1, 'SNAPSHOT player[0].inventory.thorium (small int via U8)');
  eq(f.payload.players[0].branch, null, 'SNAPSHOT player[0].branch (null)');
  eq(f.payload.players[0].spectateId, null, 'SNAPSHOT player[0].spectateId (null)');
  eq(f.payload.players[0].crystals, null, 'SNAPSHOT player[0].crystals (null)');
  eq(f.payload.players[0].effects && Object.keys(f.payload.players[0].effects).length, 0, 'SNAPSHOT player[0].effects is empty obj');
  // Size comparison: a real-world snapshot with 1 player should
  // be noticeably smaller in binary than in JSON.
  const jsonSize = JSON.stringify(snap).length;
  const binSize = frame.length;
  assert(binSize < jsonSize, `binary SNAPSHOT (${binSize}B) smaller than JSON (${jsonSize}B)`);
  console.log(`     SNAPSHOT 1p: JSON ${jsonSize}B → binary ${binSize}B (${(jsonSize / binSize).toFixed(2)}x)`);
}

console.log('== SNAPSHOT round-trip (50 players, 30 bullets, 20 walls) ==');
{
  // Realistic mid-game snapshot — useful for measuring the v0.6
  // compression ratio in a setting closer to a 100-player server.
  const players = [];
  for (let i = 0; i < 50; i++) {
    players.push({
      id: i + 1, name: 'P' + i, color: '#aabbcc', tier: 'scout', branch: null,
      size: 2, gridX: 10 + i, gridY: 20, x: 320 + i, y: 640,
      hp: 100, maxHp: 100, mass: 50,
      kills: 0, deaths: 0, score: 0,
      turret: 0.5, facing: 1.2,
      alive: true, spectateId: null,
      effects: {}, invul: 0, respawnIn: 0,
      buildMode: 0, buildSlots: new Array(16).fill(null),
      maxWalls: 100, autoFire: false,
      inventory: { uranium: 200, plutonium: 30, thorium: 1 },
      vault: { uranium: 0, plutonium: 0, thorium: 0 },
      allowedDoorOwners: [],
      ammoType: 'uranium', botType: null,
      colorAngle: 1.5, chosenCorner: 0, mTank: 1,
      crystals: null, colorTotalMass: 0,
    });
  }
  const bullets = [];
  for (let i = 0; i < 30; i++) {
    bullets.push({ id: i + 1, x: 100 + i, y: 200, owner: 1, color: '#fff', radius: 3, ammoType: 'uranium', hp: 1, maxHp: 1 });
  }
  const walls = [];
  for (let i = 0; i < 20; i++) {
    walls.push({ id: i + 1, type: 'brick', x: 32 * i, y: 100, hp: 200, maxHp: 200 });
  }
  const snap = {
    op: 2, t: 1700000000000, serverStart: 1699999900000,
    players, items: [], walls, bullets, staticBricks: [],
    buildings: [], flatBuildings: [], volumetricBuildings: [],
    worms: [], brokenBricks: [], ghostWalls: [],
    stats: { kills: 0, deaths: 0, score: 0 },
  };
  const frame = b.encodeFrame(2, snap);
  const f = b.decodeFrame(frame);
  eq(f.op, 2, 'BIG SNAPSHOT frame.op == 2');
  eq(f.payload.players.length, 50, 'BIG SNAPSHOT 50 players survive');
  eq(f.payload.bullets.length, 30, 'BIG SNAPSHOT 30 bullets survive');
  eq(f.payload.walls.length, 20, 'BIG SNAPSHOT 20 walls survive');
  eq(f.payload.players[49].name, 'P49', 'BIG SNAPSHOT player[49].name round-trip');
  const jsonSize = JSON.stringify(snap).length;
  const binSize = frame.length;
  assert(binSize < jsonSize, `big binary SNAPSHOT (${binSize}B) smaller than JSON (${jsonSize}B)`);
  console.log(`     SNAPSHOT 50p/30b/20w: JSON ${jsonSize}B → binary ${binSize}B (${(jsonSize / binSize).toFixed(2)}x)`);
}

console.log('== EVENT + PING + JOIN round-trip ==');
{
  // EVENT: typical kill event.
  const ev = { t: 1700000000000, ev: [{ t: 'kill', id: 1, by: 2 }] };
  const evFrame = b.encodeFrame(3, ev);
  const evF = b.decodeFrame(evFrame);
  eq(evF.op, 3, 'EVENT frame.op == 3');
  eq(evF.payload.ev[0].t, 'kill', 'EVENT ev[0].t');

  // PING.
  const ping = { t: 1700000000000 };
  const pingFrame = b.encodeFrame(4, ping);
  const pingF = b.decodeFrame(pingFrame);
  eq(pingF.op, 4, 'PING frame.op == 4');
  eq(pingF.payload.t, 1700000000000, 'PING.t round-trip');

  // JOIN_BINARY (the v2 client → server op for the first message).
  const join = { name: 'TestUser', pid: 'srv-abc123' };
  const joinFrame = b.encodeFrame(b.OP_JOIN_BINARY, join);
  const joinF = b.decodeFrame(joinFrame);
  eq(joinF.op, b.OP_JOIN_BINARY, 'JOIN_BINARY op round-trip');
  eq(joinF.payload.name, 'TestUser', 'JOIN_BINARY name');
  eq(joinF.payload.pid, 'srv-abc123', 'JOIN_BINARY pid');
}

console.log('== Mixed v1 / v2 backward compat (logical) ==');
{
  // v1 WELCOME (no protocolVersion field) round-trips losslessly
  // through the binary codec — adding `protocolVersion: 1` is just
  // an extra field. This proves that a v1 client could be re-
  // implemented on top of the binary codec without losing any
  // v1 semantic, which is the safety floor for the v0.6 rollout.
  const v1Welcome = {
    id: 7, name: 'Legacy', color: '#000000', pid: 'srv-legacy',
    t: 1700000000000, serverStart: 1699999900000,
    seed: 99, islandId: 'main',
    // No `protocolVersion` — this is what a v1 server would send.
  };
  const frame = b.encodeFrame(1, v1Welcome);
  const f = b.decodeFrame(frame);
  eq(f.payload.id, 7, 'v1-shaped WELCOME id survives');
  eq(f.payload.name, 'Legacy', 'v1-shaped WELCOME name survives');
  eq(f.payload.protocolVersion, undefined, 'v1 WELCOME has no protocolVersion (undefined)');
  // v1 client would have ignored the binary frame; the
  // backward-compat test is that the data shape survives the
  // encoder, not that the v1 client can read it. Documented.
  console.log('     v1-shaped WELCOME survives round-trip (additive on the wire)');
}

console.log('== Frame integrity (truncation) ==');
{
  // Truncated frames must throw — silent partial reads would
  // produce corrupt game state.
  const frame = b.encodeFrame(1, { name: 'x' });
  const trunc = Buffer.from(frame.subarray(0, frame.length - 3));
  let threw = false;
  try { b.decodeFrame(trunc); } catch { threw = true; }
  assert(threw, 'truncated frame throws (no silent corruption)');
}

console.log('== undefined values (server snapshot robustness) ==');
{
  // v0.6 fix: server snapshot builders occasionally leave fields
  // `undefined` (e.g. `tier` on a freshly-spawned player, `ammoType`
  // before the first INPUT). Without this the encoder used to throw
  // `TypeError: unsupported value type undefined` and crash the tick.
  // The contract: `undefined` is wire-equivalent to `null` (1-byte NUL).
  // Five distinct shapes:
  //   1. undefined top-level field on an OBJ
  //   2. undefined value inside an ARR
  //   3. nested object with undefined
  //   4. snapshot-shaped payload (the real crash case)
  //   5. undefined alongside null + primitives (mixed)
  {
    const frame = b.encodeFrame(2, { id: 1, tier: undefined, hp: 100 });
    const f = b.decodeFrame(frame);
    eq(f.payload.id, 1, 'snapshot with undefined field: id survives');
    eq(f.payload.hp, 100, 'snapshot with undefined field: hp survives');
    eq(f.payload.tier, null, 'snapshot with undefined field: tier decodes as null (NUL)');
  }
  {
    const frame = b.encodeFrame(2, { id: 2, ammo: [100, undefined, 50, undefined] });
    const f = b.decodeFrame(frame);
    eq(f.payload.ammo.length, 4, 'arr with undefined: length preserved');
    eq(f.payload.ammo[0], 100, 'arr with undefined: defined elem 0');
    eq(f.payload.ammo[1], null, 'arr with undefined: undefined → null at idx 1');
    eq(f.payload.ammo[2], 50, 'arr with undefined: defined elem 2');
    eq(f.payload.ammo[3], null, 'arr with undefined: undefined → null at idx 3');
  }
  {
    const frame = b.encodeFrame(2, { id: 3, me: { x: 10, y: 20, branch: undefined } });
    const f = b.decodeFrame(frame);
    eq(f.payload.me.x, 10, 'nested obj with undefined: x');
    eq(f.payload.me.y, 20, 'nested obj with undefined: y');
    eq(f.payload.me.branch, null, 'nested obj with undefined: branch → null');
  }
  {
    // The exact crash case from the live game: a scout with
    // `tier='scout'`, `branch=null` (already NUL) but `ammoType`
    // not yet set (undefined on first snapshot). Reproduces the
    // server's `sizeValue: unsupported value type undefined` crash
    // before the fix.
    const frame = b.encodeFrame(2, {
      t: Date.now(), stats: {}, players: [
        { id: 1, name: 'X', x: 0, y: 0, tier: 'scout', size: 2,
          branch: null, ammoType: undefined, hp: 100, mass: 50 },
      ],
      walls: [], items: [], bullets: [],
    });
    const f = b.decodeFrame(frame);
    eq(f.payload.players[0].tier, 'scout', 'snapshot player: tier');
    eq(f.payload.players[0].branch, null, 'snapshot player: branch null preserved');
    eq(f.payload.players[0].ammoType, null, 'snapshot player: undefined ammoType → null (the bug fix)');
    eq(f.payload.players[0].hp, 100, 'snapshot player: hp');
  }
  {
    // Mixed payload — all primitive tags + null + undefined + nested.
    const frame = b.encodeFrame(2, { a: 1, b: null, c: undefined, d: 's', e: true, f: [1, undefined, null, 'x'] });
    const f = b.decodeFrame(frame);
    eq(f.payload.a, 1, 'mixed: int');
    eq(f.payload.b, null, 'mixed: null stays null');
    eq(f.payload.c, null, 'mixed: undefined → null (1 byte, NUL)');
    eq(f.payload.d, 's', 'mixed: string');
    eq(f.payload.e, true, 'mixed: bool');
    eq(f.payload.f.length, 4, 'mixed: arr length');
    eq(f.payload.f[1], null, 'mixed: arr idx 1 (was undefined)');
    eq(f.payload.f[2], null, 'mixed: arr idx 2 (was null)');
  }
}

console.log('');
console.log(`Passed: ${pass}    Failed: ${fail}`);
process.exit(fail === 0 ? 0 : 1);
