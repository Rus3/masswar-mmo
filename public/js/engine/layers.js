// MassWar — TZ v11 F1: layered world cache model (pure ESM, no DOM/GL).
// Chunk = 32×32 tiles. Three 1-byte-per-tile layers:
//   L0 GROUND      — hard / sand / water; immutable (generated from the map, never patched)
//   L1 FLATS       — bricks / steel / tree + flat buildings (spawn, key_flag, conveyor, teleport)
//   L2 VOLUMETRIC  — walls, doors, factory, gun, mine, bot_factory

export const CHUNK_TILES = 32;
export const LAYER_BYTES = CHUNK_TILES * CHUNK_TILES;

export const GROUND = { HARD: 1, SAND: 2, WATER: 3 };

// Static-map tile values (mirror of src/constants.js): 0 hard, 1 brick, 2 steel, 3 water, 4 tree, 5 sand.
export function tileToGround(v) {
  if (v === 3) return GROUND.WATER;
  if (v === 5) return GROUND.SAND;
  return GROUND.HARD;
}

export function tileToFlat(v) {
  return (v === 1 || v === 2 || v === 4) ? v : 0;
}

export const KIND_CODES = {
  spawn: 8, key_flag: 9, conveyor: 10, teleport: 11,
  wall: 20, door: 21, factory: 22, gun: 23, mine: 24, bot_factory: 25,
};

export function chunkKey(cx, cy) {
  return cx + ',' + cy;
}

export function buildChunkLayers(map, cx, cy) {
  const ground = new Uint8Array(LAYER_BYTES);
  const flats = new Uint8Array(LAYER_BYTES);
  const volumetric = new Uint8Array(LAYER_BYTES);
  const tiles = map && map.tiles;
  const tilesX = (map && map.tilesX) | 0;
  const tilesY = (map && map.tilesY) | 0;
  const tx0 = cx * CHUNK_TILES;
  const ty0 = cy * CHUNK_TILES;
  for (let y = 0; y < CHUNK_TILES; y++) {
    const wy = ty0 + y;
    for (let x = 0; x < CHUNK_TILES; x++) {
      const wx = tx0 + x;
      let v = 0;
      if (tiles && wx >= 0 && wy >= 0 && wx < tilesX && wy < tilesY) {
        v = tiles.get(wy * tilesX + wx) || 0;
      }
      const i = y * CHUNK_TILES + x;
      ground[i] = tileToGround(v);
      flats[i] = tileToFlat(v);
    }
  }
  return { cx, cy, ground, flats, volumetric };
}

// Patch: { cells: [{ tx, ty, flat?, vol? }] }. Ground is immutable — a
// patch carrying `ground` throws. Cells outside the chunk are ignored.
export function applyPatch(chunk, patch) {
  const cells = (patch && patch.cells) || [];
  for (const c of cells) {
    if (c.ground !== undefined) throw new Error('ground layer is immutable');
    const lx = c.tx - chunk.cx * CHUNK_TILES;
    const ly = c.ty - chunk.cy * CHUNK_TILES;
    if (lx < 0 || ly < 0 || lx >= CHUNK_TILES || ly >= CHUNK_TILES) continue;
    const i = ly * CHUNK_TILES + lx;
    if (c.flat !== undefined) chunk.flats[i] = c.flat & 0xFF;
    if (c.vol !== undefined) chunk.volumetric[i] = c.vol & 0xFF;
  }
  return { ok: true };
}

export function dirtyChunks(patch) {
  const seen = new Set();
  const cells = (patch && patch.cells) || [];
  for (const c of cells) {
    seen.add(chunkKey(Math.floor(c.tx / CHUNK_TILES), Math.floor(c.ty / CHUNK_TILES)));
  }
  return Array.from(seen);
}
