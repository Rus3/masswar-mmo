// MassWar — TZ v11 F1: layered cache model tests (tests-first).
// Pure-Node: imports public/js/engine/layers.js + lru_slots.js.
//
// Contract:
//   1. Chunk = 32×32 tiles, each layer = Uint8Array(1024).
//   2. L0 GROUND: hard/sand/water from the static map, immutable (applyPatch rejects layer 0).
//   3. L1 FLATS: brick/steel/tree from the static map + flat buildings (spawn/key_flag/conveyor/teleport).
//   4. L2 VOLUMETRIC: wall/door/factory/gun/mine/bot_factory.
//   5. Patch touches only its cell + returns affected chunk keys (dirty).
//   6. LRU slot manager: 25 slots, evicts least-recently-used, atlas = slots*3*1024 bytes.

const path = require('path');
const { pathToFileURL } = require('url');

let exitCode = 0;
function check(cond, name, why) {
  if (cond) console.log('  PASS  ' + name);
  else { console.error('  FAIL  ' + name + (why ? ': ' + why : '')); exitCode = 1; }
}

(async () => {
  const L = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'engine', 'layers.js')).href);
  const S = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'engine', 'lru_slots.js')).href);
  const {
    CHUNK_TILES, LAYER_BYTES, GROUND, FLAT, VOL, KIND_CODES,
    tileToGround, tileToFlat, buildChunkLayers, applyPatch, dirtyChunks, chunkKey,
  } = L;

  check(CHUNK_TILES === 32 && LAYER_BYTES === 1024, 'chunk-32-1024');
  check(GROUND.HARD === 1 && GROUND.SAND === 2 && GROUND.WATER === 3, 'ground-h,s,w');

  console.log('[engine_layers] tile mapping from server map values');
  check(tileToGround(0) === GROUND.HARD, 't0-hard');
  check(tileToGround(5) === GROUND.SAND, 't5-sand');
  check(tileToGround(3) === GROUND.WATER, 't3-water');
  check(tileToFlat(0) === 0 && tileToFlat(5) === 0 && tileToFlat(3) === 0, 'ground-not-flat');
  check(tileToFlat(1) === 1 && tileToFlat(2) === 2 && tileToFlat(4) === 4, 'flats-map');

  console.log('[engine_layers] buildChunkLayers from sparse map');
  const tilesX = 100, tilesY = 100;
  const tiles = new Map();
  const set = (x, y, v) => tiles.set(y * tilesX + x, v);
  set(0, 0, 5);  // sand at chunk (0,0) tile (0,0)
  set(1, 0, 1);  // brick
  set(2, 0, 2);  // steel
  set(33, 0, 1); // brick in chunk (1,0)
  const map = { tiles, tilesX, tilesY };
  const c0 = buildChunkLayers(map, 0, 0);
  check(c0.ground.length === LAYER_BYTES && c0.flats.length === LAYER_BYTES && c0.volumetric.length === LAYER_BYTES, 'layer-sizes');
  check(c0.ground[0] === GROUND.SAND, 'ground-sand-0');
  check(c0.ground[1 * 1 + 0] === GROUND.HARD, 'ground-hard-default');
  check(c0.flats[0] === 0, 'sand-has-no-flat');
  check(c0.flats[1] === 1 && c0.flats[2] === 2, 'brick-steel-flats');
  check(c0.volumetric.every(v => v === 0), 'vol-empty-initially');
  const c1 = buildChunkLayers(map, 1, 0);
  check(c1.flats[1] === 1 && c1.flats[0] === 0, 'neighbor-chunk-brick');
  const c0b = buildChunkLayers(map, 0, 0);
  let same = true; for (let i = 0; i < LAYER_BYTES; i++) if (c0.ground[i] !== c0b.ground[i] || c0.flats[i] !== c0b.flats[i]) same = false;
  check(same, 'deterministic');

  console.log('[engine_layers] patches: only changed cell + dirty chunk');
  const p = { cells: [{ tx: 1, ty: 0, flat: 0 }] }; // brick destroyed at (1,0)
  const d = dirtyChunks(p);
  check(d.length === 1 && d[0] === chunkKey(0, 0), 'dirty-one-chunk', JSON.stringify(d));
  const r = applyPatch(c0, p);
  check(r.ok === true, 'patch-ok');
  check(c0.flats[1] === 0, 'cell-cleared');
  check(c0.flats[2] === 2, 'neighbor-untouched');
  check(c0.ground[0] === GROUND.SAND, 'ground-not-touched');
  applyPatch(c0, p);
  check(c0.flats[1] === 0, 'patch-idempotent');

  console.log('[engine_layers] ground is immutable');
  let threw = false;
  try { applyPatch(c0, { cells: [{ tx: 0, ty: 0, ground: 1 }] }); } catch (e) { threw = true; }
  check(threw, 'ground-patch-rejected');
  check(c0.ground[0] === GROUND.SAND, 'ground-unchanged');

  console.log('[engine_layers] building build/destroy → volumetric/flat');
  const bp = { cells: [{ tx: 3, ty: 0, vol: KIND_CODES.wall }] };
  applyPatch(c0, bp);
  check(c0.volumetric[3] === KIND_CODES.wall, 'wall-placed');
  check(c0.flats[3] === 0, 'flat-untouched-by-vol');
  applyPatch(c0, { cells: [{ tx: 3, ty: 0, vol: 0 }] });
  check(c0.volumetric[3] === 0, 'wall-removed');
  // cross-chunk patch
  const p2 = { cells: [{ tx: 32, ty: 0, flat: 0 }, { tx: 1, ty: 0, flat: 1 }] };
  const d2 = dirtyChunks(p2);
  check(d2.length === 2 && d2.includes(chunkKey(0, 0)) && d2.includes(chunkKey(1, 0)), 'dirty-two-chunks', JSON.stringify(d2));
  // map values → flats also carry flat-building kind codes (>10)
  const flatKind = KIND_CODES.key_flag;
  applyPatch(c0, { cells: [{ tx: 5, ty: 5, flat: flatKind }] });
  check(c0.flats[5 * 32 + 5] === flatKind, 'flat-building-code');

  console.log('[engine_layers] LRU slots');
  const lru = new S.LruSlots(25);
  for (let i = 0; i < 25; i++) check(lru.ensure('c' + i) === i, 'slot-' + i);
  lru.touch('c0');
  const slot = lru.ensure('c25');
  check(slot === 1, 'evicts-lru-c1', 'got slot ' + slot);
  check(lru.has('c0') && !lru.has('c1') && lru.has('c25'), 'lru-membership');
  check(lru.ensure('c0') === 0, 'existing-slot-reused');
  check(S.ATLAS_SLOTS === 25, 'atlas-25-slots');
  check(S.atlasBytes() === 25 * 3 * LAYER_BYTES, 'atlas-bytes', String(S.atlasBytes()));

  console.log(exitCode === 0 ? 'ENGINE_LAYERS OK' : 'ENGINE_LAYERS FAIL');
  process.exit(exitCode);
})().catch((e) => { console.error('  import/run error:', e && e.message); process.exit(1); });
