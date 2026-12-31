// MassWar MMO — TZ v11 E2: static world chunk mesher + culling tests (tests-first).
// Pure-Node: imports public/js/gl2/chunk_mesh.js as the browser does.

const path = require('path');
const { pathToFileURL } = require('url');

let exitCode = 0;
function check(cond, name, why) {
  if (cond) console.log('  PASS  ' + name);
  else { console.error('  FAIL  ' + name + (why ? ': ' + why : '')); exitCode = 1; }
}

(async () => {
  const M = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'gl2', 'chunk_mesh.js')).href);
  const {
    TILE, CHUNK_TILES, CHUNK_PX, INSTANCE_BYTES, TYPES,
    buildChunk, lodChunk, visibleChunks, lodForChunk,
  } = M;

  console.log('[render_mesh] constants');
  check(TILE === 32 && CHUNK_TILES === 64 && CHUNK_PX === 2048, 'dims');
  check(INSTANCE_BYTES === 16, 'instance-16-bytes');
  check(TYPES && TYPES.GROUND === 1 && TYPES.BRICK === 3 && TYPES.TRIANGLE === 5, 'types');

  console.log('[render_mesh] case 1: deterministic');
  const a = buildChunk(42, 0, 0);
  const b = buildChunk(42, 0, 0);
  const c = buildChunk(42, 1, 0);
  const da = new Uint8Array(a.data), db = new Uint8Array(b.data), dc = new Uint8Array(c.data);
  check(a.count === b.count, 'same-count');
  let same = da.length === db.length;
  for (let i = 0; same && i < da.length; i++) if (da[i] !== db[i]) same = false;
  check(same, 'same-bytes');
  let diff = false;
  for (let i = 0; i < Math.min(da.length, dc.length); i++) if (da[i] !== dc[i]) { diff = true; break; }
  check(diff, 'different-chunk-different-data');

  console.log('[render_mesh] case 2: layout / instance size');
  check(a.data.byteLength === a.count * INSTANCE_BYTES, 'buffer-size', a.data.byteLength + ' vs ' + a.count * INSTANCE_BYTES);
  const i16 = new Int16Array(a.data, 0, a.count * 8);
  let inRange = true;
  for (let i = 0; i < a.count; i++) {
    const x = i16[i * 8], y = i16[i * 8 + 1];
    if (x < 0 || x >= CHUNK_PX || y < 0 || y >= CHUNK_PX) { inRange = false; break; }
  }
  check(inRange, 'local-coords-in-chunk');
  check(a.count >= CHUNK_TILES * CHUNK_TILES, 'ground-covered', 'count=' + a.count);

  console.log('[render_mesh] case 3: has squares and triangles');
  const types = new Set();
  const aBytes = new Uint8Array(a.data);
  for (let i = 0; i < a.count; i++) types.add(aBytes[i * INSTANCE_BYTES + 4]);
  check(types.has(TYPES.BRICK), 'has-bricks');
  check(types.has(TYPES.STEEL), 'has-steel');
  check(types.has(TYPES.TRIANGLE), 'has-triangles');

  console.log('[render_mesh] case 4: LOD x16');
  const lod = lodChunk(a, 4);
  check(lod.count === 256, 'lod-count-256', 'got ' + lod.count);
  check(lod.data.byteLength === lod.count * INSTANCE_BYTES, 'lod-buffer-size');
  check(lod.lod === 4, 'lod-flag');

  console.log('[render_mesh] case 5: visibility');
  const v1 = visibleChunks({ x: 0, y: 0, w: 2048, h: 2048 }, 100, 100);
  check(v1.length === 1 && v1[0].cx === 0 && v1[0].cy === 0, 'one-chunk', JSON.stringify(v1));
  const v2 = visibleChunks({ x: 2047, y: 0, w: 2048, h: 100 }, 100, 100);
  check(v2.length === 2, 'two-chunks-on-border', 'got ' + v2.length);
  const v3 = visibleChunks({ x: -50, y: -50, w: 100, h: 100 }, 100, 100);
  check(v3.length === 1 && v3[0].cx === 0 && v3[0].cy === 0, 'clamped-negative');
  const v4 = visibleChunks({ x: 0, y: 0, w: 500, h: 500 }, 1, 1);
  check(v4.length === 1, 'clamped-world-size');

  console.log('[render_mesh] case 6: LOD selection');
  const cam = { x: 0, y: 0, w: 1600, h: 900 };
  check(lodForChunk(0, 0, cam) === 4 ? false : true, 'near-full-detail');
  check(lodForChunk(0, 0, cam) === 1, 'near-is-1');
  check(lodForChunk(20, 20, cam) === 4, 'far-is-4');

  console.log(exitCode === 0 ? 'RENDER_MESH OK' : 'RENDER_MESH FAIL');
  process.exit(exitCode);
})().catch((e) => { console.error('  import/run error:', e && e.message); process.exit(1); });
