// MassWar MMO — TZ v11 E2: procedural static-world chunk mesher (pure ESM, no DOM/GL).
// Chunk = 64×64 tiles (2048×2048 px). Each instance is a 16-byte record:
//   [0..1] x int16 (local px)   [2..3] y int16 (local px)
//   [4] type u8  [5] variant u8  [6] rot i8  [7] scale u8
//   [8] color u8 [9] flags u8    [10..15] reserved

export const TILE = 32;
export const CHUNK_TILES = 64;
export const CHUNK_PX = TILE * CHUNK_TILES;
export const INSTANCE_BYTES = 16;

export const TYPES = {
  GROUND: 1,
  SAND: 2,
  BRICK: 3,
  STEEL: 4,
  TRIANGLE: 5,
};

function hash32(a, b, c) {
  let h = (a | 0) ^ Math.imul(b | 0, 0x9E3779B1) ^ Math.imul(c | 0, 0x85EBCA77);
  h ^= h >>> 15; h = Math.imul(h, 0x2C1B3C6D);
  h ^= h >>> 12; h = Math.imul(h, 0x297A2D39);
  h ^= h >>> 15;
  return h >>> 0;
}

function mulberry32(seed) {
  let t = seed >>> 0;
  return function next() {
    t = (t + 0x6D2B79F5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function writeInstance(buf, off, x, y, type, variant, rot, scale, color, flags) {
  const dv = buf instanceof DataView ? buf : new DataView(buf);
  dv.setInt16(off, x, true);
  dv.setInt16(off + 2, y, true);
  dv.setUint8(off + 4, type);
  dv.setUint8(off + 5, variant & 0xFF);
  dv.setInt8(off + 6, rot);
  dv.setUint8(off + 7, scale & 0xFF);
  dv.setUint8(off + 8, color & 0xFF);
  dv.setUint8(off + 9, flags & 0xFF);
}

export function buildChunk(seed, cx, cy) {
  const rng = mulberry32(hash32(seed, cx, cy));
  const tiles = CHUNK_TILES * CHUNK_TILES;
  // Overlay budget: brick clusters (2×2), steel blocks (2×2), triangle spikes.
  const brickClusters = 5 + Math.floor(rng() * 5);
  const steelBlocks = 2 + Math.floor(rng() * 3);
  const triCount = 8 + Math.floor(rng() * 9);
  const overlay = brickClusters * 4 + steelBlocks * 4 + triCount;
  const count = tiles + overlay;
  const buf = new ArrayBuffer(count * INSTANCE_BYTES);
  const dv = new DataView(buf);
  let i = 0;

  // Ground layer in row-major order: index = ty*64 + tx (LOD relies on this).
  for (let ty = 0; ty < CHUNK_TILES; ty++) {
    for (let tx = 0; tx < CHUNK_TILES; tx++) {
      const sand = rng() < 0.12;
      const color = sand ? (150 + Math.floor(rng() * 20)) : (60 + Math.floor(rng() * 16));
      writeInstance(dv, i * INSTANCE_BYTES,
        tx * TILE + TILE / 2, ty * TILE + TILE / 2,
        sand ? TYPES.SAND : TYPES.GROUND, 0, 0, 64, color, 0);
      i++;
    }
  }
  const putBlock = (type, tx, ty, variant) => {
    const bx = tx * TILE, by = ty * TILE;
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        writeInstance(dv, i * INSTANCE_BYTES,
          bx + dx * TILE + TILE / 2, by + dy * TILE + TILE / 2,
          type, variant, 0, 64, 0, 0);
        i++;
      }
    }
  };
  for (let k = 0; k < brickClusters; k++) {
    const tx = Math.floor(rng() * (CHUNK_TILES - 2));
    const ty = Math.floor(rng() * (CHUNK_TILES - 2));
    putBlock(TYPES.BRICK, tx, ty, Math.floor(rng() * 4));
  }
  for (let k = 0; k < steelBlocks; k++) {
    const tx = Math.floor(rng() * (CHUNK_TILES - 2));
    const ty = Math.floor(rng() * (CHUNK_TILES - 2));
    putBlock(TYPES.STEEL, tx, ty, Math.floor(rng() * 2));
  }
  for (let k = 0; k < triCount; k++) {
    const tx = Math.floor(rng() * CHUNK_TILES);
    const ty = Math.floor(rng() * CHUNK_TILES);
    const rot = Math.floor(rng() * 8) * 16;
    writeInstance(dv, i * INSTANCE_BYTES,
      tx * TILE + TILE / 2, ty * TILE + TILE / 2,
      TYPES.TRIANGLE, Math.floor(rng() * 3), rot, 64, 0, 0);
    i++;
  }
  return { cx, cy, lod: 1, count: i, data: buf, triangles: triCount };
}

// LOD: fold a chunk into factor×factor-tile buckets (factor 4 → 16×16 = 256
// ground instances). Color = average of the bucket's ground cells; type is
// SAND when the majority of cells are sand, GROUND otherwise.
export function lodChunk(chunk, factor = 4) {
  const f = Math.max(1, factor | 0);
  const perSide = Math.ceil(CHUNK_TILES / f);
  const src = new DataView(chunk.data);
  const tiles = CHUNK_TILES * CHUNK_TILES;
  const buf = new ArrayBuffer(perSide * perSide * INSTANCE_BYTES);
  const dv = new DataView(buf);
  let i = 0;
  const bucketPx = TILE * f;
  for (let by = 0; by < perSide; by++) {
    for (let bx = 0; bx < perSide; bx++) {
      let sum = 0, n = 0, sand = 0;
      for (let dy = 0; dy < f; dy++) {
        const ty = by * f + dy;
        if (ty >= CHUNK_TILES) break;
        for (let dx = 0; dx < f; dx++) {
          const tx = bx * f + dx;
          if (tx >= CHUNK_TILES) break;
          const idx = ty * CHUNK_TILES + tx;
          if (idx >= tiles) break;
          const off = idx * INSTANCE_BYTES;
          if (src.getUint8(off + 4) === TYPES.SAND) sand++;
          sum += src.getUint8(off + 8);
          n++;
        }
      }
      const avg = n ? Math.round(sum / n) : 0;
      writeInstance(dv, i * INSTANCE_BYTES,
        bx * bucketPx + bucketPx / 2, by * bucketPx + bucketPx / 2,
        (n && sand * 2 >= n) ? TYPES.SAND : TYPES.GROUND, 0, 0, 64, avg, 0);
      i++;
    }
  }
  return { cx: chunk.cx, cy: chunk.cy, lod: f, count: i, data: buf, triangles: 0 };
}

// Chunks intersecting the camera rect (world px), clamped to the world size.
export function visibleChunks(rect, tilesX, tilesY) {
  const worldW = tilesX * TILE;
  const worldH = tilesY * TILE;
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(worldW, rect.x + rect.w);
  const y1 = Math.min(worldH, rect.y + rect.h);
  if (x1 <= x0 || y1 <= y0) return [];
  const maxCx = Math.ceil(tilesX / CHUNK_TILES) - 1;
  const maxCy = Math.ceil(tilesY / CHUNK_TILES) - 1;
  const cx0 = Math.max(0, Math.min(maxCx, Math.floor(x0 / CHUNK_PX)));
  const cy0 = Math.max(0, Math.min(maxCy, Math.floor(y0 / CHUNK_PX)));
  const cx1 = Math.max(0, Math.min(maxCx, Math.floor((x1 - 1e-6) / CHUNK_PX)));
  const cy1 = Math.max(0, Math.min(maxCy, Math.floor((y1 - 1e-6) / CHUNK_PX)));
  const out = [];
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) out.push({ cx, cy });
  }
  return out;
}

export function lodForChunk(cx, cy, cam) {
  const ccx = cam.x + cam.w / 2;
  const ccy = cam.y + cam.h / 2;
  const mx = cx * CHUNK_PX + CHUNK_PX / 2;
  const my = cy * CHUNK_PX + CHUNK_PX / 2;
  const dist = Math.hypot(mx - ccx, my - ccy);
  return dist > 1.5 * Math.max(cam.w, cam.h) ? 4 : 1;
}
