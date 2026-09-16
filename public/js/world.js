// MassWar — render map tiles
// We get tiles from server snapshot (or we compute on first welcome from a generated seed).
// For simplicity: build tiles locally on welcome with same seed.

import { SAND_FRACTION, WORLD_W, WORLD_H } from './constants.js';

const TILE = 32;

// Deterministic tile generator (mirrors server world.js)
function rng(seed) {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) / 0xffffffff);
  };
}

export function buildLocalMap(seed = 42) {
  const r = rng(seed);
  // v0.3.0-pre34: tilesX/tilesY derive from WORLD_W/WORLD_H. Mirror of
  // src/constants.js. Dense array would be 117 MB at WORLD_W=400000;
  // use a sparse Map<idx, value> instead — only ~700 non-zero cells per
  // base × 4 bases are stored. Memory is O(non_zero_cells) regardless
  // of world size.
  const tilesX = Math.floor(WORLD_W / TILE);
  const tilesY = Math.floor(WORLD_H / TILE);
  const tiles = new Map();
  const set = (x, y, v) => {
    if (x < 0 || y < 0 || x >= tilesX || y >= tilesY) return;
    const idx = y * tilesX + x;
    if (v === 0) tiles.delete(idx);
    else tiles.set(idx, v);
  };
  const has = (x, y) => tiles.has(y * tilesX + x);
  // v0.3.0-pre34: 4 corner bases spread across the world. Pre33 had
  // them crammed into (0..4000, 0..3000) — at WORLD_W=400000 the bases
  // must be at the actual world corners.
  const bases = [
    { x: 2 * TILE,                       y: 2 * TILE,                       w: 12 * TILE, h: 12 * TILE, owner: -1, cornerId: 0, color: '#ff3d3d' },
    { x: WORLD_W - 14 * TILE,            y: 2 * TILE,                       w: 12 * TILE, h: 12 * TILE, owner: -1, cornerId: 1, color: '#3dd13d' },
    { x: 2 * TILE,                       y: WORLD_H - 14 * TILE,            w: 12 * TILE, h: 12 * TILE, owner: -1, cornerId: 2, color: '#3d7dff' },
    { x: WORLD_W - 14 * TILE,            y: WORLD_H - 14 * TILE,            w: 12 * TILE, h: 12 * TILE, owner: -1, cornerId: 3, color: '#3dd1d1' },
  ];
  // v0.3.0-pre34: scatter brick/steel/water/tree clusters near EACH
  // base (60×60 cell window around the base). Pre33 packed everything
  // into a 125×93 region; pre34 distributes 20/3/2/15 per base × 4 —
  // same total, spread across the world.
  for (let bIdx = 0; bIdx < bases.length; bIdx++) {
    const b = bases[bIdx];
    const bx0 = Math.max(0, Math.floor(b.x / TILE) - 30);
    const by0 = Math.max(0, Math.floor(b.y / TILE) - 30);
    const bx1 = Math.min(tilesX, Math.floor((b.x + b.w) / TILE) + 30);
    const by1 = Math.min(tilesY, Math.floor((b.y + b.h) / TILE) + 30);
    const w = bx1 - bx0;
    const h = by1 - by0;
    if (w < 5 || h < 5) continue;
    for (let c = 0; c < 20; c++) {
      const cx = bx0 + Math.floor(r() * (w - 4));
      const cy = by0 + Math.floor(r() * (h - 4));
      const len = 3 + Math.floor(r() * 4);
      const dir = r() < 0.5 ? 0 : 1;
      for (let i = 0; i < len; i++) {
        if (dir === 0) set(cx + i, cy, 1); else set(cx, cy + i, 1);
      }
    }
    for (let c = 0; c < 3; c++) {
      const cx = bx0 + Math.floor(r() * (w - 6));
      const cy = by0 + Math.floor(r() * (h - 6));
      set(cx, cy, 2);
    }
    for (let c = 0; c < 2; c++) {
      const cx = bx0 + Math.floor(r() * (w - 6));
      const cy = by0 + Math.floor(r() * (h - 6));
      set(cx, cy, 3); set(cx + 1, cy, 3); set(cx, cy + 1, 3); set(cx + 1, cy + 1, 3);
    }
    for (let c = 0; c < 15; c++) {
      const cx = bx0 + Math.floor(r() * (w - 4));
      const cy = by0 + Math.floor(r() * (h - 4));
      if (!has(cx, cy)) set(cx, cy, 4);
    }
  }
  // bases borders = brick
  for (const b of bases) {
    const bx = b.x / TILE, by = b.y / TILE;
    for (let y = by; y < by + 12; y++)
      for (let x = bx; x < bx + 12; x++)
        if (x === bx || x === bx + 11 || y === by || y === by + 11) set(x, y, 1);
  }
  // v0.3.0-pre23: mirror the server's applySandLayer (src/world.js:121-127)
  // so the client renders the same desert distribution. The server's
  // sand pass uses an independent RNG stream seeded with
  // `(seed * 7919) | 0` — a fresh stream from the procedural map's
  // `r` so the two distributions are independent. We replicate that
  // LCG byte-for-byte (1664525 / 1013904223 are the canonical
  // Numerical-Recipes constants). Cells that are still tile=0 after
  // the procedural map (i.e. not border, brick cluster, steel, water
  // or tree) get converted to sand with `SAND_FRACTION` probability
  // (default 0.0 — v0.3.0-pre27; the user request was «стартовая
  // локация — от 0 0 до 10000 10000 там должна быть твердая земля
  // на уровне 0, а не песок», so the visible map (4000×3000 px,
  // fully inside the requested 0..10000 box) carries NO sand pass
  // at all — the base interior is one solid hard-ground region, no
  // checkerboard). Worms still spawn in the OOB desert (the
  // infinite-sand model: isSandCell OOB = true).
  const sandRng = (function() {
    let s = ((seed * 7919) | 0) | 0;
    return () => {
      s = (s * 1664525 + 1013904223) | 0;
      return ((s >>> 0) / 0xffffffff);
    };
  })();
  const TILE_SAND_LOCAL = 5;  // mirrors src/constants.js#TILE_SAND
  if (SAND_FRACTION > 0) {
    // v0.3.0-pre34: sparse Map — sample random cells (rejection).
    const N = tilesX * tilesY;
    const total = Math.floor(N * SAND_FRACTION);
    for (let i = 0; i < total; i++) {
      const idx = Math.floor(sandRng() * N);
      if (!tiles.has(idx)) tiles.set(idx, TILE_SAND_LOCAL);
    }
  }

  // v0.3.0-pre23: carve 2-3 small "hard ground islands" out of the
  // desert so the player can see distant landmarks. Each island is
  // 3-5 cells per side of tile=0 (hard ground), placed in a cell
  // that is currently sand so the island is visible against the
  // sand-tan background. Uses a fresh RNG stream (seed*31+17) so
  // the sand distribution above is unaffected. If 40 attempts at
  // finding a sand cell fail (degenerate seed), the island is
  // silently skipped — better 2 islands than a hang.
  const islandRng = (function() {
    let s = ((seed * 31 + 17) | 0) | 0;
    return () => {
      s = (s * 1664525 + 1013904223) | 0;
      return ((s >>> 0) / 0xffffffff);
    };
  })();
  const NUM_ISLANDS = 3;
  for (let k = 0; k < NUM_ISLANDS; k++) {
    const size = 3 + Math.floor(islandRng() * 3);  // 3, 4, or 5
    for (let tries = 0; tries < 40; tries++) {
      const cx = 6 + Math.floor(islandRng() * (tilesX - 12));
      const cy = 6 + Math.floor(islandRng() * (tilesY - 12));
      if (tiles.get(cy * tilesX + cx) !== TILE_SAND_LOCAL) continue;
      // Carve the island centred on (cx, cy).
      for (let dy = -Math.floor(size / 2); dy <= Math.floor(size / 2); dy++) {
        for (let dx = -Math.floor(size / 2); dx <= Math.floor(size / 2); dx++) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= tilesX || y >= tilesY) continue;
          set(x, y, 0);  // delete the sand entry, leaving empty cell
        }
      }
      break;
    }
  }

  // v0.3.0-pre26: corner solid-ground carve. After the sand layer
  // + islands, force the 4 corner zones (12×12 each) to be solid
  // hard ground (tile=0). The user feedback was "Start zone
  // background is broken — checkerboard pattern of sand + hard
  // ground" — the base perimeter is brick (tile=1) but the 10×10
  // interior was ~50% sand, which looked wrong. The carve
  // converts any sand cell in the 4 corners back to tile=0.
  // Mirrors src/world.js#carveCornerSolidGround. Inclusive end
  // coords (0..12 = 13 cells per side) so the full 12×12 base
  // area is covered — the base perimeter is at the zone's
  // outer edge and is already brick, the interior sand is
  // carved to tile=0.
  // v0.3.0-pre34: corner solid-ground carve. Anchored to each base
  // (not world corners — at WORLD_W=400000 carving 12×12 at every
  // world corner is meaningless). 13×13 cell zone around each base.
  const cornerMax = 12;
  for (const b of bases) {
    const bx = Math.floor(b.x / TILE);
    const by = Math.floor(b.y / TILE);
    const x1 = Math.min(tilesX - 1, bx + cornerMax);
    const y1 = Math.min(tilesY - 1, by + cornerMax);
    for (let y = by; y <= y1; y++) {
      for (let x = bx; x <= x1; x++) {
        if (x < 0 || y < 0) continue;
        if (tiles.get(y * tilesX + x) === TILE_SAND_LOCAL) set(x, y, 0);
      }
    }
  }

  // v0.6: same as src/world.js — force the base interior to be one
  // solid hard-ground region. The carve above only handles sand; trees
  // and water (placed earlier in this function) can still be in the
  // base. Override them with hard ground.
  solidifyBaseInteriors(tiles, tilesX, tilesY, bases);

  return { tiles, tilesX, tilesY, bases };
}

// v0.6: see comment in src/world.js#solidifyBaseInteriors. The base
// interior (10×10 "floor" of the 12×12 base) must be one solid hard-
// ground region — no sand, no trees, no water. The carve above only
// converts sand, so we additionally force-set any non-brick cell in
// the base interior to tile=0 here too (client must produce the same
// map as the server, otherwise `aliveBricks` filters in drawWorld
// would skip server-authoritative bricks that the client thinks are
// sand/trees).
function solidifyBaseInteriors(tiles, tilesX, tilesY, bases) {
  for (const base of bases) {
    const bx = base.x / TILE;
    const by = base.y / TILE;
    for (let y = by + 1; y < by + 11; y++) {
      if (y < 0 || y >= tilesY) continue;
      for (let x = bx + 1; x < bx + 11; x++) {
        if (x < 0 || x >= tilesX) continue;
        const idx = y * tilesX + x;
        // v0.3.0-pre34: sparse Map — delete non-brick entries to leave
        // empty cells.
        if (tiles.get(idx) !== 1) tiles.delete(idx);
      }
    }
  }
}

let _map = null;
export function getMap(seed) {
  if (!_map || _map.seed !== seed) _map = { ...buildLocalMap(seed), seed };
  return _map;
}

const TILE_COLORS = {
  0: '#8B4513',      // v0.3.0-pre14: hard ground (saddle brown — was null)
  1: '#a0522d',      // brick
  2: '#5a5a5a',      // steel
  3: '#1976d2',      // water
  4: '#2e7d32',      // tree (visual cover)
  5: '#d2b48c',      // v0.3.0-pre14: sand (in-map cells converted to sand by the seed-42 layer)
};

// v0.3.0-pre27: pre-rendered static-map canvas cache. drawWorld used
// to iterate ~836 visible tiles per frame calling ctx.fillRect for
// each, plus per-tile detail paths for brick/steel/water/tree/sand.
// The user feedback «рендеринг все еще дерганый» pointed at exactly
// this loop. The fix: pre-render the entire static map (WORLD_W ×
// WORLD_H px = 4000×3000 = 12 MP) into an offscreen canvas ONCE per
// seed, then on every frame blit the visible viewport with a single
// drawImage() call. The pre-render includes ground, brick (base +
// outline + center cross), steel, water, tree, sand, and the 4 corner
// base perimeters + flags. Dynamic overlays (damage cracks, broken-
// brick X, ghost-wall dot) are drawn AFTER the blit so they stay
// correct. Dead bricks (no longer in state.staticBricks) are re-
// painted to TILE_COLORS[0] (hard ground) in drawStaticBricks,
// preserving the v0.3.0-pre27 invariant «под уничтоженной стеной —
// hard ground, не песок». v0.3.0-pre31: world is 10x bigger
// (40000x30000 = 1.2 GP) so the full pre-render would be 4.8 GB —
// impossible. The static map is now split into CHUNK_SIZE × CHUNK_SIZE
// (2048×2048 = 4 MB each) tiles that are pre-rendered lazily on
// first viewport-visible. The LRU cache holds up to MAX_CHUNKS (16
// = 64 MB max). Each chunk has a unique key `${chunkX},${chunkY}`;
// the cache is `Map<key, Canvas>` per m, keyed by the m object via
// a top-level WeakMap so buildLocalMap returns can be GC'd without
// leaking the chunks. drawWorld iterates the visible chunks and
// blits each one with a single drawImage.
// hard ground, не песок». The cache is keyed on the staticMap object
// (WeakMap) — when buildLocalMap returns a new map (new seed, or
// island reset), the old cache entry is GC'd automatically.
// v0.3.0-pre34-mobile (final): drop CHUNK_SIZE 2048 → 1024 (1 MB
// per chunk vs 16 MB) and MAX_CHUNKS 32 → 8 (8 MB max vs 512 MB).
//
// Chrome Task Manager showed MassWar eating 481 MB of RAM with CPU
// at 83.2 — even 16 MB × 32 chunks = 512 MB is way too much for a
// mobile browser tab. With 1024² = 1 MB per chunk, 8 chunks = 8 MB
// max, well within mobile budget.
//
// 1024² = 32 world tiles per chunk side = 1024 world px. At 0.5×
// world scale a 400-px mobile viewport sees ~800 world units = ~1
// chunk side. So one chunk is enough for the visible viewport, 8
// chunks gives plenty of LRU headroom as the player moves.
//
// On desktop, where memory is plentiful, 8 chunks is still fine —
// the chunk rebuild cost is dominated by canvas allocation, not by
// the size of an already-built chunk. Trades a tiny bit of CPU
// (more re-builds as player crosses chunk boundaries) for a 64×
// memory reduction.
const CHUNK_SIZE = 1024;
const CHUNK_TILES = CHUNK_SIZE / TILE;          // 32
const MAX_CHUNKS = 8;                           // LRU cap (~8 MB max)
export { CHUNK_SIZE, CHUNK_TILES, MAX_CHUNKS };
const staticChunkCache = new WeakMap();        // m → Map<key, Canvas>

export function getOrRenderChunk(m, chunkX, chunkY) {
  let perMap = staticChunkCache.get(m);
  if (!perMap) { perMap = new Map(); staticChunkCache.set(m, perMap); }
  const key = chunkX + ',' + chunkY;
  const hit = perMap.get(key);
  if (hit) {
    perMap.delete(key); perMap.set(key, hit);    // LRU touch
    return hit;
  }
  const tx0 = chunkX * CHUNK_TILES;
  const ty0 = chunkY * CHUNK_TILES;
  const txN = Math.min(tx0 + CHUNK_TILES, m.tilesX);
  const tyN = Math.min(ty0 + CHUNK_TILES, m.tilesY);
  const pxW = (txN - tx0) * TILE;
  const pxH = (tyN - ty0) * TILE;
  const cv = document.createElement('canvas');
  cv.width = pxW;
  cv.height = pxH;
  const cctx = cv.getContext('2d');
  cctx.fillStyle = TILE_COLORS[0];
  cctx.fillRect(0, 0, pxW, pxH);
  for (let ty = ty0; ty < tyN; ty++) {
    for (let tx = tx0; tx < txN; tx++) {
      const t = m.tiles.get(ty * m.tilesX + tx) || 0;
      if (t === 0) continue;
      const color = TILE_COLORS[t];
      if (!color) continue;
      const sx = (tx - tx0) * TILE;
      const sy = (ty - ty0) * TILE;
      cctx.fillStyle = color;
      cctx.fillRect(sx, sy, TILE, TILE);
      if (t === 1) {
        cctx.strokeStyle = '#6b3a1f';
        cctx.lineWidth = 1;
        cctx.strokeRect(sx + 0.5, sy + 0.5, TILE - 1, TILE - 1);
        cctx.beginPath();
        cctx.moveTo(sx, sy + TILE / 2); cctx.lineTo(sx + TILE, sy + TILE / 2);
        cctx.moveTo(sx + TILE / 2, sy); cctx.lineTo(sx + TILE / 2, sy + TILE / 2);
        cctx.stroke();
      } else if (t === 2) {
        cctx.strokeStyle = '#888';
        cctx.lineWidth = 1;
        cctx.beginPath();
        cctx.moveTo(sx + 4, sy + 4); cctx.lineTo(sx + TILE - 4, sy + TILE - 4);
        cctx.moveTo(sx + TILE - 4, sy + 4); cctx.lineTo(sx + 4, sy + TILE - 4);
        cctx.stroke();
      } else if (t === 3) {
        cctx.fillStyle = 'rgba(255,255,255,0.18)';
        cctx.fillRect(sx, sy, TILE, 4);
      } else if (t === 4) {
        cctx.fillStyle = '#388e3c';
        cctx.beginPath();
        cctx.arc(sx + 8, sy + 12, 7, 0, Math.PI * 2);
        cctx.arc(sx + 22, sy + 14, 8, 0, Math.PI * 2);
        cctx.arc(sx + 16, sy + 22, 7, 0, Math.PI * 2);
        cctx.fill();
      } else if (t === 5) {
        const seed = (tx * 31 + ty * 17) & 0xff;
        cctx.strokeStyle = 'rgba(150, 100, 50, 0.18)';
        cctx.lineWidth = 1;
        for (let i = 0; i < 3; i++) {
          const yOff = ((i * 10 + (seed & 0x7)) % TILE) | 0;
          const xOff = (((seed >> i) & 0x3)) | 0;
          cctx.beginPath();
          cctx.moveTo(sx + xOff, sy + yOff);
          cctx.lineTo(sx + xOff + 12, sy + yOff - 4);
          cctx.stroke();
        }
        cctx.fillStyle = 'rgba(120, 80, 40, 0.30)';
        for (let i = 0; i < 3; i++) {
          const px = sx + ((seed >> (i * 3)) & 0x1f);
          const py = sy + ((seed >> (i * 3 + 5)) & 0x1f);
          cctx.fillRect(px, py, 1, 1);
        }
      }
    }
  }
  // Corner-base flag/decoration, painted into any chunk that
  // overlaps a base. Drawn into each chunk once so we don't
  // recompute per-frame.
  for (const b of m.bases) {
    if (b.x + b.w < tx0 * TILE || b.x > txN * TILE) continue;
    if (b.y + b.h < ty0 * TILE || b.y > tyN * TILE) continue;
    const ox = b.x - tx0 * TILE;
    const oy = b.y - ty0 * TILE;
    if (b.color) {
      cctx.fillStyle = b.color;
      cctx.fillRect(ox, oy, b.w, TILE);
      cctx.fillRect(ox, oy + b.h - TILE, b.w, TILE);
      cctx.fillRect(ox, oy + TILE, TILE, b.h - 2 * TILE);
      cctx.fillRect(ox + b.w - TILE, oy + TILE, TILE, b.h - 2 * TILE);
    }
    cctx.strokeStyle = '#ffeb3b';
    cctx.lineWidth = 2;
    cctx.strokeRect(ox, oy, b.w, b.h);
    cctx.fillStyle = b.color || '#ff5252';
    cctx.beginPath();
    cctx.moveTo(ox + b.w/2, oy + b.h/2 - 12);
    cctx.lineTo(ox + b.w/2 + 14, oy + b.h/2 - 6);
    cctx.lineTo(ox + b.w/2, oy + b.h/2);
    cctx.fill();
    cctx.fillStyle = '#5d4037';
    cctx.fillRect(ox + b.w/2 - 1, oy + b.h/2 - 12, 2, 24);
  }
  // LRU eviction.
  if (perMap.size >= MAX_CHUNKS) {
    const oldestKey = perMap.keys().next().value;
    const oldest = perMap.get(oldestKey);
    perMap.delete(oldestKey);
    if (oldest && oldest.width) oldest.width = 0;
  }
  perMap.set(key, cv);
  return cv;
}

// v0.3.0-pre31: legacy stub. The Pixi renderer (pixi-renderer.js)
// used to call getStaticMapCanvas to wrap the pre-rendered canvas.
// Now that the map is chunked, callers should iterate visible
// chunks via drawWorld. Returning null here tells the Pixi path
// to use the chunk-based blit directly.
export function getStaticMapCanvas(m) {
  return null;
}

export function drawWorld(ctx, camera, state) {
  const m = getMap(state.worldSeed || 42);
  // v0.3.0-pre31: chunked blit. For each visible chunk
  // (CHUNK_SIZE px per side), get-or-render the chunk canvas and
  // blit it with one drawImage. The number of chunks visible at
  // any time is `(viewW/CHUNK_SIZE+1) × (viewH/CHUNK_SIZE+1)`,
  // which at 0.5x world scale and a 1216×704 viewport is at most
  // (1216/2048+1)² = 4 chunks. With CHUNK_SIZE=2048 each is
  // 4 MB → 16 MB peak instead of the 4.8 GB a single-canvas
  // pre-render would need for the whole 40000×30000 map.
  const camX0 = Math.max(0, Math.floor(camera.x));
  const camY0 = Math.max(0, Math.floor(camera.y));
  const camX1 = Math.min(m.tilesX * TILE, Math.ceil(camera.x + camera.viewW));
  const camY1 = Math.min(m.tilesY * TILE, Math.ceil(camera.y + camera.viewH));
  if (camX1 <= camX0 || camY1 <= camY0) return;
  const chunkX0 = Math.floor(camX0 / CHUNK_SIZE);
  const chunkY0 = Math.floor(camY0 / CHUNK_SIZE);
  const chunkX1 = Math.floor((camX1 - 1) / CHUNK_SIZE);
  const chunkY1 = Math.floor((camY1 - 1) / CHUNK_SIZE);
  for (let cy = chunkY0; cy <= chunkY1; cy++) {
    for (let cx = chunkX0; cx <= chunkX1; cx++) {
      const cv = getOrRenderChunk(m, cx, cy);
      // Source rect: intersect the chunk with the camera viewport.
      const chunkSrcX = Math.max(cx * CHUNK_SIZE, camX0);
      const chunkSrcY = Math.max(cy * CHUNK_SIZE, camY0);
      const chunkSrcW = Math.min((cx + 1) * CHUNK_SIZE, camX1) - chunkSrcX;
      const chunkSrcH = Math.min((cy + 1) * CHUNK_SIZE, camY1) - chunkSrcY;
      if (chunkSrcW <= 0 || chunkSrcH <= 0) continue;
      // Inside the chunk canvas, the source is offset by cx*CHUNK_SIZE.
      ctx.drawImage(
        cv,
        chunkSrcX - cx * CHUNK_SIZE, chunkSrcY - cy * CHUNK_SIZE,
        chunkSrcW, chunkSrcH,
        chunkSrcX - camera.x, chunkSrcY - camera.y,
        chunkSrcW, chunkSrcH
      );
    }
  }
  // v0.3.0-pre27: wall-hit flash. EV.DAMAGE (kind: 'wall') pushes
  // a {x, y, t} into state.wallHitFlashes in event_fx.js. We draw a
  // fading white disc at each (x, y) for ~150 ms after the hit, so
  // the player can see «попадание по стене» as a flash on the wall
  // itself, not just as a spark at the impact point (sparks die
  // fast on weak GPUs and the disc is a more durable cue). The
  // radius is 1.0 tile (32 world units, 16 px screen at 0.5x) so
  // the flash covers the cell the brick occupies. Culled to the
  // visible viewport; entries older than WALL_HIT_FLASH_MS are
  // dropped in-place so the list stays tiny in steady state.
  const flashes = state.wallHitFlashes;
  if (flashes && flashes.length > 0) {
    const WALL_HIT_FLASH_MS = 150;
    const now = performance.now();
    let writeIdx = 0;
    for (let i = 0; i < flashes.length; i++) {
      const f = flashes[i];
      const age = now - f.t;
      if (age >= WALL_HIT_FLASH_MS) continue;  // cull
      // Keep this entry (in-place compact).
      if (writeIdx !== i) flashes[writeIdx] = f;
      writeIdx++;
      const sx = f.x - camera.x;
      const sy = f.y - camera.y;
      if (sx < -40 || sy < -40 || sx > camera.viewW + 40 || sy > camera.viewH + 40) continue;
      // Linear fade: 1.0 at t=0, 0.0 at t=WALL_HIT_FLASH_MS.
      const k = 1 - age / WALL_HIT_FLASH_MS;
      const r = 32;  // 1 tile radius
      // Halo: warm yellow, low alpha, big.
      ctx.fillStyle = `rgba(255, 235, 59, ${0.35 * k})`;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
      // Core: bright white, sharp falloff.
      ctx.fillStyle = `rgba(255, 255, 255, ${0.85 * k})`;
      ctx.beginPath();
      ctx.arc(sx, sy, r * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
    // Trim the trailing stale entries.
    if (writeIdx < flashes.length) flashes.length = writeIdx;
  }
  // v0.3.0-pre20: broken-brick X markers. Each entry in
  // `state.brokenBricks` is `{tx, ty, x, y, brokenAt}` — a static-
  // map cell that was destroyed. We draw a small red X at the cell
  // center so the player can see where the builder bots are
  // headed. Cheap: 1 ctx.fillRect per cell + 1 stroke per cell,
  // culled to the visible viewport. The marker is intentionally
  // subtle (4 px arms) so a full map of broken cells doesn't
  // visually overwhelm the brick layout.
  if (state.brokenBricks && state.brokenBricks.length > 0) {
    ctx.strokeStyle = 'rgba(255, 82, 82, 0.85)';
    ctx.lineWidth = 2;
    for (const b of state.brokenBricks) {
      const sx = b.tx * TILE - camera.x;
      const sy = b.ty * TILE - camera.y;
      if (sx + TILE < 0 || sy + TILE < 0 || sx > camera.viewW || sy > camera.viewH) continue;
      const cx = sx + TILE / 2;
      const cy = sy + TILE / 2;
      ctx.beginPath();
      ctx.moveTo(cx - 6, cy - 6); ctx.lineTo(cx + 6, cy + 6);
      ctx.moveTo(cx + 6, cy - 6); ctx.lineTo(cx - 6, cy + 6);
      ctx.stroke();
    }
  }
  // v0.3.0-pre24: ghost-wall markers. Each entry in
  // `state.ghostWalls` is `{tx, ty, hp, hpMax, owner, builderTier,
  // buildAt}` for a cell that USED to have a wall (the wall may
  // or may not still be there). We draw a small red 4x4 px square
  // at the cell centre so the player can see "there used to be a
  // wall here, builder can restore it". The marker is intentionally
  // subtle (one tiny square per cell) so a full map of ghosts
  // doesn't visually overwhelm the brick layout — the broken-brick
  // X marker above is the more "active" cue.
  if (state.ghostWalls && state.ghostWalls.length > 0) {
    ctx.fillStyle = 'rgba(255, 82, 82, 0.55)';
    for (const g of state.ghostWalls) {
      const sx = g.tx * TILE - camera.x;
      const sy = g.ty * TILE - camera.y;
      if (sx + TILE < 0 || sy + TILE < 0 || sx > camera.viewW || sy > camera.viewH) continue;
      const cx = sx + TILE / 2;
      const cy = sy + TILE / 2;
      // 4x4 px dot. Drawn with a single fillRect — no path overhead.
      ctx.fillRect(cx - 2, cy - 2, 4, 4);
    }
  }
}

// Overlay server-authoritative brick HP/visual states on top of the local map.
// Called AFTER drawWorld. v0.3.0-pre14 optimisation: SKIP undamaged
// bricks entirely — the local map (drawWorld) already paints them in
// the normal brick color with the standard outline. Only damaged
// bricks (HP < maxHp) need a redraw to show the damage cracks. This
// is a massive perf win: with ~1000 alive bricks in the visible
// region, only the ~10..50 damaged ones get touched per frame.
// At 0.5x world scale the previous full-redraw was visible as a
// stutter on weak GPUs; this brings the per-frame brick work to
// near-zero in the common case.
// v0.3.0-pre27 (pre-render refactor): drawWorld no longer iterates
// per-tile to skip dead bricks; the pre-rendered canvas paints every
// brick as alive. drawStaticBricks now also repaints destroyed
// bricks to TILE_COLORS[0] (saddle brown hard ground) so the
// «под уничтоженной стеной — hard ground, не песок» invariant holds.
// Pre-snapshot fallback: if state.staticBricks hasn't arrived yet,
// the local pre-render shows the wall as alive (initial render OK to
// be "pre-destruction" — the first snapshot will reconcile via the
// dead-brick repaint below).
export function drawStaticBricks(ctx, camera, state) {
  const bricks = state.staticBricks;
  if (!bricks || !bricks.length) return;
  // v0.3.0-pre27: build alive-brick set ONCE per frame (was rebuilt
  // inside drawWorld). Reused both to detect dead bricks (cells in
  // the pre-render but not in state.staticBricks) and to skip
  // undamaged alive bricks (the perf win from pre14).
  const alive = new Set();
  for (let i = 0; i < bricks.length; i++) alive.add(bricks[i].tx + ',' + bricks[i].ty);
  const m = getMap(state.worldSeed || 42);
  // v0.3.0-pre27: dead-brick pass. For every brick cell in the local
  // map that's NOT in state.staticBricks, repaint it as hard ground.
  // This is the replacement for the per-frame tile-skip in the old
  // drawWorld. Culled to the visible viewport.
  const minTx = Math.max(0, Math.floor(camera.x / TILE) - 1);
  const maxTx = Math.min(m.tilesX - 1, Math.ceil((camera.x + camera.viewW) / TILE) + 1);
  const minTy = Math.max(0, Math.floor(camera.y / TILE) - 1);
  const maxTy = Math.min(m.tilesY - 1, Math.ceil((camera.y + camera.viewH) / TILE) + 1);
  for (let ty = minTy; ty <= maxTy; ty++) {
    for (let tx = minTx; tx <= maxTx; tx++) {
      if ((m.tiles.get(ty * m.tilesX + tx) || 0) !== 1) continue;  // only bricks
      if (alive.has(tx + ',' + ty)) continue;             // alive — leave as-is (pre-render is correct)
      // Dead brick: repaint to hard ground (saddle brown). The user
      // invariant «при уничтожении стены под ней не может оказаться
      // песок никак» is preserved by using TILE_COLORS[0] instead of
      // letting the OOB sand-tan pre-fill show through.
      const sx = tx * TILE - camera.x;
      const sy = ty * TILE - camera.y;
      ctx.fillStyle = TILE_COLORS[0];
      ctx.fillRect(sx, sy, TILE, TILE);
    }
  }
  for (const b of bricks) {
    // v0.3.0-pre14 perf: skip undamaged bricks (local map already
    // shows them as full HP). This is the single biggest win.
    if (typeof b.hp === 'number' && typeof b.maxHp === 'number' && b.hp >= b.maxHp) continue;
    const sx = b.tx * TILE - camera.x;
    const sy = b.ty * TILE - camera.y;
    if (sx + TILE < 0 || sy + TILE < 0 || sx > camera.viewW || sy > camera.viewH) continue;
    const ratio = (typeof b.hp === 'number' && b.maxHp > 0) ? b.hp / b.maxHp : 1;
    // base fill: brightness falls with damage
    let fill;
    if (ratio >= 0.66) fill = '#a0522d';      // normal brick
    else if (ratio >= 0.33) fill = '#8b4513'; // cracked
    else fill = '#5a2e0c';                     // critical
    ctx.fillStyle = fill;
    ctx.fillRect(sx, sy, TILE, TILE);
    // always draw the brick outline + center split
    ctx.strokeStyle = '#6b3a1f';
    ctx.lineWidth = 1;
    ctx.strokeRect(sx + 0.5, sy + 0.5, TILE - 1, TILE - 1);
    ctx.beginPath();
    ctx.moveTo(sx, sy + TILE / 2); ctx.lineTo(sx + TILE, sy + TILE / 2);
    ctx.moveTo(sx + TILE / 2, sy); ctx.lineTo(sx + TILE / 2, sy + TILE / 2);
    ctx.stroke();
    // damage cracks: more / darker as HP drops
    if (ratio < 1) {
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      if (ratio >= 0.66) {
        // hairline crack
        ctx.moveTo(sx + 4, sy + 4); ctx.lineTo(sx + 10, sy + 12);
        ctx.moveTo(sx + 18, sy + 22); ctx.lineTo(sx + 28, sy + 28);
      } else if (ratio >= 0.33) {
        // medium crack network
        ctx.moveTo(sx + 3, sy + 5); ctx.lineTo(sx + 14, sy + 14); ctx.lineTo(sx + 10, sy + 26);
        ctx.moveTo(sx + 22, sy + 6); ctx.lineTo(sx + 28, sy + 18);
        ctx.moveTo(sx + 18, sy + 16); ctx.lineTo(sx + 26, sy + 28);
      } else {
        // critical — full fracture
        ctx.moveTo(sx + 2, sy + 4); ctx.lineTo(sx + 12, sy + 12); ctx.lineTo(sx + 6, sy + 22); ctx.lineTo(sx + 14, sy + 30);
        ctx.moveTo(sx + 24, sy + 2); ctx.lineTo(sx + 16, sy + 12); ctx.lineTo(sx + 28, sy + 16);
        ctx.moveTo(sx + 16, sy + 12); ctx.lineTo(sx + 18, sy + 28);
        ctx.moveTo(sx + 4, sy + 18); ctx.lineTo(sx + 30, sy + 22);
      }
      ctx.stroke();
    }
  }
}

// v0.3.0-pre30: re-export getStaticMapCanvas (the legacy Pixi hook,
// now a stub that returns null since chunked rendering took over)
// so the Pixi import line `import { getStaticMapCanvas } from
// './world.js'` doesn't break. getMap is already exported above at
// its declaration site (export function getMap(seed)).
