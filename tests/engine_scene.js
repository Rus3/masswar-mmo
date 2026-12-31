// MassWar — TZ v11 F2: scene packing tests (tests-first, pure Node).
// Contract:
//   1. visibleChunks(cam) returns chunk coords intersecting the camera rect, clamped to world.
//   2. packDynamic(state, cam, view) → Float32Array 8 floats/instance:
//      [cx, cy, size, rot, r, g, b, shape(0=quad,1=tri,2=barrel)] in WORLD px.
//   3. Far entities outside camera rect + margin are culled; dead players skipped.
//   4. No allocations: packDynamic reuses the caller's buffer when given.

const path = require('path');
const { pathToFileURL } = require('url');

let exitCode = 0;
function check(cond, name, why) {
  if (cond) console.log('  PASS  ' + name);
  else { console.error('  FAIL  ' + name + (why ? ': ' + why : '')); exitCode = 1; }
}

(async () => {
  const M = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'engine', 'scene_pack.js')).href);
  const { CHUNK_PX, visibleChunks, packDynamic, FLOATS_PER_INSTANCE } = M;
  check(CHUNK_PX === 1024, 'chunk-px-1024');
  check(FLOATS_PER_INSTANCE === 8, '8-floats-instance');

  console.log('[engine_scene] visible chunks');
  const v1 = visibleChunks({ x: 100, y: 100, w: 800, h: 800 }, 391, 293);
  check(v1.length === 1 && v1[0].cx === 0 && v1[0].cy === 0, 'one-chunk');
  const v2 = visibleChunks({ x: 900, y: 100, w: 1024, h: 512 }, 391, 293);
  check(v2.length === 2, 'two-chunks-x', 'got ' + v2.length);
  const v3 = visibleChunks({ x: -500, y: -500, w: 200, h: 200 }, 391, 293);
  check(v3.length === 0, 'outside-world-empty');
  const v4 = visibleChunks({ x: 0, y: 0, w: 200, h: 200 }, 1, 1);
  check(v4.length === 1 && v4[0].cx === 0 && v4[0].cy === 0, 'clamped-small-world');

  console.log('[engine_scene] packDynamic');
  const cam = { x: 0, y: 0, w: 1024, h: 1024 };
  const players = new Map();
  players.set(1, { id: 1, x: 500, y: 500, size: 2, facing: 0, turret: 0, alive: true, branch: 'green' });
  players.set(2, { id: 2, x: 520, y: 500, size: 2, facing: 1, turret: 1, alive: true, branch: 'blue' });
  players.set(3, { id: 3, x: 99999, y: 99999, size: 2, alive: true });   // far
  players.set(4, { id: 4, x: 500, y: 500, size: 2, alive: false });     // dead
  const state = {
    myId: 1,
    players,
    bullets: [{ x: 400, y: 400, owner: 1, alive: true }],
    items: [{ x: 600, y: 500 }],
    worms: [{ x: 700, y: 700, alive: true, radius: 64 }],
  };
  const packed = packDynamic(state, cam);
  check(packed.count > 0, 'packed-something');
  check(packed.data instanceof Float32Array, 'returns-float32');
  check(packed.data.length >= packed.count * FLOATS_PER_INSTANCE, 'buffer-layout');
  // local player: body + barrel (+ maybe turret tri) — check first instance is body at 500,500
  check(packed.data[0] === 500 && packed.data[1] === 500, 'local-body-first');
  check(packed.data[2] === 64, 'body-size-2tiles-64px');
  // far player culled: no instance at 99999
  let hasFar = false;
  for (let i = 0; i < packed.count; i++) {
    if (Math.abs(packed.data[i * 8]) > 5000) hasFar = true;
    for (let k = 0; k < 8; k++) if (!Number.isFinite(packed.data[i * 8 + k])) exitCode = 1;
  }
  check(!hasFar, 'far-culled');
  // dead player culled: only one instance with cx=500,cy=500 and shape=0 (body)
  let bodies = 0;
  for (let i = 0; i < packed.count; i++) {
    if (packed.data[i * 8] === 500 && packed.data[i * 8 + 1] === 500 && packed.data[i * 8 + 7] === 0) bodies++;
  }
  check(bodies === 1, 'dead-culled-one-body', 'bodies=' + bodies);
  // bullet + item + worm present
  let hasBullet = false, hasItem = false, hasWorm = false;
  for (let i = 0; i < packed.count; i++) {
    const b = i * 8;
    if (packed.data[b] === 400 && packed.data[b + 1] === 400) hasBullet = true;
    if (packed.data[b] === 600 && packed.data[b + 1] === 500) hasItem = true;
    if (packed.data[b] === 700 && packed.data[b + 1] === 700) hasWorm = true;
  }
  check(hasBullet, 'bullet-packed');
  check(hasItem, 'item-packed');
  check(hasWorm, 'worm-packed');

  console.log('[engine_scene] buffer reuse');
  const buf = new Float32Array(8 * 256);
  const p1 = packDynamic(state, cam, buf);
  const p2 = packDynamic(state, cam, buf);
  check(p1.data === buf && p2.data === buf, 'reuses-caller-buffer');
  check(p1.count === p2.count, 'stable-count');

  console.log('[engine_scene] colors per branch');
  const p = packDynamic({ myId: 2, players: new Map([[2, { id: 2, x: 10, y: 10, size: 2, alive: true, branch: 'red' }]]), bullets: [], items: [], worms: [] }, { x: -500, y: -500, w: 2000, h: 2000 });
  let foundRed = false;
  for (let i = 0; i < p.count; i++) if (p.data[i * 8 + 4] > 0.8 && p.data[i * 8 + 5] < 0.5) foundRed = true;
  check(foundRed, 'red-branch-color');

  console.log(exitCode === 0 ? 'ENGINE_SCENE OK' : 'ENGINE_SCENE FAIL');
  process.exit(exitCode);
})().catch((e) => { console.error('  import/run error:', e && e.message); process.exit(1); });
