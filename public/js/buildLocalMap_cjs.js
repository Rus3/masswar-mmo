// MassWar — v0.3.0-pre23: CommonJS mirror of public/js/world.js#buildLocalMap.
//
// Exists ONLY so tests/buildLocalMap.js can require() the procedural
// map generator without spinning up an ES-module loader (Node's
// experimental ESM in `node --experimental-vm-modules` is awkward
// from a plain `node tests/foo.js` invocation). The body of
// `buildLocalMap` is a 1:1 transcript of public/js/world.js — any
// change to the original MUST be reflected here, otherwise the
// parity test in tests/buildLocalMap.js becomes a false positive.
//
// The mirror also exports TILES_X, TILES_Y, TILE_SAND so the test
// can use the same constants the server uses (src/constants.js).

// Mirror of src/constants.js (server) — kept local to avoid requiring
// ../src/constants from a public/* file (it would work but the
// dependency graph gets confusing). Update both if constants change.
const TILE = 32;
const TILES_X = Math.floor(4000 / TILE);  // 125
const TILES_Y = Math.floor(3000 / TILE);  // 93
const TILE_SAND = 5;
// v0.3.0-pre27: mirror of src/constants.js#SAND_FRACTION. The
// CJS mirror exists ONLY for tests/buildLocalMap.js to require()
// the procedural map generator. 0.0 = no in-map sand; worms still
// spawn in the OOB desert (infinite-sand model).
const SAND_FRACTION = 0.0;

// Deterministic LCG (mirrors src/world.js#rng + public/js/world.js#rng).
function rng(seed) {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) / 0xffffffff);
  };
}

function buildLocalMap(seed = 42) {
  const r = rng(seed);
  const tilesX = TILES_X, tilesY = TILES_Y;
  // v0.3.0-pre33: sparse Map<idx, value>. The procedural map only
  // writes ~700 non-zero cells (border + clusters + bases + steel +
  // water + trees) out of 125×93 = 11625 — sparse Map memory is
  // trivial and the world size no longer affects init time.
  const tiles = new Map();
  const set = (x, y, v) => {
    if (x < 0 || y < 0 || x >= tilesX || y >= tilesY) return;
    const idx = y * tilesX + x;
    if (v === 0) tiles.delete(idx);
    else tiles.set(idx, v);
  };
  const has = (x, y) => tiles.has(y * tilesX + x);
  const get = (x, y) => tiles.get(y * tilesX + x) || 0;
  // Borders: 1-tile brick.
  for (let x = 0; x < tilesX; x++) { set(x, 0, 1); set(x, tilesY - 1, 1); }
  for (let y = 0; y < tilesY; y++) { set(0, y, 1); set(tilesX - 1, y, 1); }
  // Scattered brick clusters (3-5 bricks per cluster).
  for (let c = 0; c < 80; c++) {
    const cx = 2 + Math.floor(r() * (tilesX - 4));
    const cy = 2 + Math.floor(r() * (tilesY - 4));
    const len = 3 + Math.floor(r() * 4);
    const dir = r() < 0.5 ? 0 : 1;
    for (let i = 0; i < len; i++) {
      if (dir === 0) set(cx + i, cy, 1); else set(cx, cy + i, 1);
    }
  }
  // Scattered steel outcrops (rare).
  for (let c = 0; c < 12; c++) {
    const cx = 3 + Math.floor(r() * (tilesX - 6));
    const cy = 3 + Math.floor(r() * (tilesY - 6));
    set(cx, cy, 2);
  }
  // Water ponds (2x2).
  for (let c = 0; c < 10; c++) {
    const cx = 3 + Math.floor(r() * (tilesX - 6));
    const cy = 3 + Math.floor(r() * (tilesY - 6));
    set(cx, cy, 3); set(cx+1, cy, 3); set(cx, cy+1, 3); set(cx+1, cy+1, 3);
  }
  // Trees (visual cover, no collision).
  for (let c = 0; c < 60; c++) {
    const cx = 2 + Math.floor(r() * (tilesX - 4));
    const cy = 2 + Math.floor(r() * (tilesY - 4));
    if (!has(cx, cy)) set(cx, cy, 4);
  }
  // 4 corner bases.
  const bases = [
    { x: 2 * TILE, y: 2 * TILE, w: 12 * TILE, h: 12 * TILE, owner: -1 },
    { x: (tilesX - 14) * TILE, y: 2 * TILE, w: 12 * TILE, h: 12 * TILE, owner: -1 },
    { x: 2 * TILE, y: (tilesY - 14) * TILE, w: 12 * TILE, h: 12 * TILE, owner: -1 },
    { x: (tilesX - 14) * TILE, y: (tilesY - 14) * TILE, w: 12 * TILE, h: 12 * TILE, owner: -1 },
  ];
  for (const b of bases) {
    const bx = b.x / TILE, by = b.y / TILE;
    for (let y = by; y < by + 12; y++)
      for (let x = bx; x < bx + 12; x++)
        if (x === bx || x === bx + 11 || y === by || y === by + 11) set(x, y, 1);
  }
  // v0.3.0-pre23: mirror src/world.js#applySandLayer.
  // v0.3.0-pre27: SAND_FRACTION-driven. The user request «стартовая
  // локация — от 0 0 до 10000 10000 там должна быть твердая земля
  // на уровне 0, а не песок» means the visible map carries no in-map
  // sand pass at SAND_FRACTION=0. The hard-ground islands loop
  // below becomes a no-op (no in-map sand cells to anchor on), but
  // it's kept for future bumps of SAND_FRACTION and to mirror the
  // server exactly.
  const sandRng = (function() {
    let s = ((seed * 7919) | 0) | 0;
    return () => {
      s = (s * 1664525 + 1013904223) | 0;
      return ((s >>> 0) / 0xffffffff);
    };
  })();
  const TILE_SAND_LOCAL = TILE_SAND;
  if (SAND_FRACTION > 0) {
    // v0.3.0-pre33: sparse Map — sample random cells to add sand
    // (rejection-sample empty cells).
    const N = tilesX * tilesY;
    const total = Math.floor(N * SAND_FRACTION);
    for (let i = 0; i < total; i++) {
      const idx = Math.floor(sandRng() * N);
      if (!tiles.has(idx)) tiles.set(idx, TILE_SAND_LOCAL);
    }
  }
  // v0.3.0-pre23: hard-ground islands.
  const islandRng = (function() {
    let s = ((seed * 31 + 17) | 0) | 0;
    return () => {
      s = (s * 1664525 + 1013904223) | 0;
      return ((s >>> 0) / 0xffffffff);
    };
  })();
  const NUM_ISLANDS = 3;
  for (let k = 0; k < NUM_ISLANDS; k++) {
    const size = 3 + Math.floor(islandRng() * 3);
    for (let tries = 0; tries < 40; tries++) {
      const cx = 6 + Math.floor(islandRng() * (tilesX - 12));
      const cy = 6 + Math.floor(islandRng() * (tilesY - 12));
      if (get(cx, cy) !== TILE_SAND_LOCAL) continue;
      for (let dy = -Math.floor(size / 2); dy <= Math.floor(size / 2); dy++) {
        for (let dx = -Math.floor(size / 2); dx <= Math.floor(size / 2); dx++) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= tilesX || y >= tilesY) continue;
          set(x, y, 0);  // delete the sand entry
        }
      }
      break;
    }
  }
  // v0.3.0-pre26: corner solid-ground carve. Force the 4 corner
  // zones (12×12 each) to be solid hard ground. Mirrors the
  // public/js/world.js change in the pre26 phase. Inclusive
  // end coords so the full 12×12 area is covered (the base
  // perimeter at the outer edge is already brick; the carve
  // converts the interior sand to hard ground).
  const cornerMax = 12;  // inclusive end: 0..12 = 13 cells per side
  const corners = [
    { x0: 0,                       y0: 0,                       x1: cornerMax,             y1: cornerMax },
    { x0: tilesX - 1 - cornerMax,  y0: 0,                       x1: tilesX - 1,            y1: cornerMax },
    { x0: 0,                       y0: tilesY - 1 - cornerMax,   x1: cornerMax,             y1: tilesY - 1 },
    { x0: tilesX - 1 - cornerMax,  y0: tilesY - 1 - cornerMax,   x1: tilesX - 1,            y1: tilesY - 1 },
  ];
  for (const c of corners) {
    for (let y = c.y0; y <= c.y1; y++) {
      for (let x = c.x0; x <= c.x1; x++) {
        if (x < 0 || y < 0 || x >= tilesX || y >= tilesY) continue;
        if (get(x, y) === TILE_SAND_LOCAL) {
          set(x, y, 0);
        }
      }
    }
  }
  return { tiles, tilesX, tilesY, bases };
}

module.exports = { buildLocalMap, TILES_X, TILES_Y, TILE_SAND };
