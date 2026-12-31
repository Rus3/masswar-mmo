// MassWar — TZ v11 F4: chunk patch stream (broken bricks + buildings) → client layers.
// Tests server patch log (src/systems/chunk_patches.js) and its application
// to the client layered model (public/js/engine/layers.js).

const path = require('path');
const { pathToFileURL } = require('url');
const { Game } = require('../src/game');
const CP = require('../src/systems/chunk_patches');

let exitCode = 0;
function check(cond, name, why) {
  if (cond) console.log('  PASS  ' + name);
  else { console.error('  FAIL  ' + name + (why ? ': ' + why : '')); exitCode = 1; }
}

(async () => {
  const L = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'engine', 'layers.js')).href);

  console.log('[chunk_patches] kind codes match client');
  for (const [kind, code] of Object.entries(CP.KIND_CODES)) {
    check(L.KIND_CODES[kind] === code, 'code-' + kind, `${L.KIND_CODES[kind]} vs ${code}`);
  }

  console.log('[chunk_patches] building cells (size/layer)');
  const wallCells = CP.buildingCells({ kind: 'wall', gridX: 10, gridY: 20 });
  check(wallCells.length === 1 && wallCells[0].tx === 10 && wallCells[0].ty === 20 && wallCells[0].layer === 1 && wallCells[0].code === 20, 'wall-1x1-vol');
  const factory = CP.buildingCells({ kind: 'factory', gridX: 5, gridY: 5 });
  check(factory.length === 4, 'factory-2x2');
  const flag = CP.buildingCells({ kind: 'key_flag', gridX: 1, gridY: 1 });
  check(flag.length === 9 && flag[0].layer === 0 && flag[0].code === 9, 'flag-3x3-flat');

  console.log('[chunk_patches] Game hooks');
  const g = new Game({});
  g.init();
  const before = CP.listPatches(g).length;
  check(before === 0, 'fresh-game-no-patches', 'got ' + before);
  g.onBrokenBrick(4, 7, 4 * 32 + 1, 7 * 32 + 1);
  let list = CP.listPatches(g);
  const brick = list.find(p => p.tx === 4 && p.ty === 7);
  check(!!brick && brick.flat === 0, 'broken-brick-patch');
  g.recordBuildingPatch({ kind: 'wall', gridX: 20, gridY: 30 }, true);
  list = CP.listPatches(g);
  const wall = list.find(p => p.tx === 20 && p.ty === 30);
  check(!!wall && wall.vol === 20, 'building-add-patch');
  g.recordBuildingPatch({ kind: 'wall', gridX: 20, gridY: 30 }, false);
  const wall2 = CP.listPatches(g).find(p => p.tx === 20 && p.ty === 30);
  check(!!wall2 && wall2.vol === 0, 'building-remove-patch');

  console.log('[chunk_patches] lite snapshot carries patches, full does not');
  const lite = g.buildSnapshot(null, { lite: true });
  const full = g.buildSnapshot(null);
  check(Array.isArray(lite.patches) && lite.patches.length >= 2, 'lite-has-patches', 'n=' + (lite.patches || []).length);
  check(full.patches === undefined, 'full-no-patches');

  console.log('[chunk_patches] apply to client chunk layers');
  const chunk = L.buildChunkLayers({ tiles: new Map(), tilesX: 100, tilesY: 100 }, 0, 0);
  check(chunk.volumetric[30 * 32 + 20] === 0, 'vol-empty-before');
  L.applyPatch(chunk, { cells: lite.patches });
  check(chunk.volumetric[30 * 32 + 20] === 0, 'wall-removed-applied');
  check(chunk.ground.every(v => v === L.GROUND.HARD), 'ground-intact');
  // apply an add patch
  L.applyPatch(chunk, { cells: [{ tx: 21, ty: 30, vol: 20 }, { tx: 7, ty: 9, flat: 8 }] });
  check(chunk.volumetric[30 * 32 + 21] === 20, 'vol-set-applied');
  check(chunk.flats[9 * 32 + 7] === 8, 'flat-set-applied');
  // server patch flow: add wall at (21,30) → apply → layer reflects it
  g.recordBuildingPatch({ kind: 'wall', gridX: 21, gridY: 30 }, true);
  const p2 = g.buildSnapshot(null, { lite: true }).patches;
  L.applyPatch(chunk, { cells: p2 });
  check(chunk.volumetric[30 * 32 + 21] === 20, 'server-add-to-client');

  console.log(exitCode === 0 ? 'CHUNK_PATCHES OK' : 'CHUNK_PATCHES FAIL');
  process.exit(exitCode);
})().catch((e) => { console.error('  import/run error:', e && e.message); process.exit(1); });
