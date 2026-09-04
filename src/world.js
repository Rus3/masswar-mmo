// MassWar — map / world state
const {
  WORLD_W, WORLD_H, TILE, TILES_X, TILES_Y, BRICK_HP, TILE_SAND,
} = require('./constants');

// Pre-baked map: brick border + scattered brick/steel/water/tree.
// The map is procedural: deterministic seeded random.

function rng(seed) {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) / 0xffffffff);
  };
}

function buildInitialMap(seed = 42) {
  const r = rng(seed);
  const tiles = new Array(TILES_X * TILES_Y).fill(0);
  // Parallel HP array — only meaningful for brick tiles (value 1). Indexing
  // matches `tiles` so damageTile() can look up bhp[idx] directly. Steel has
  // effectively-infinite HP via STEEL_HP, but we only damage bricks, so we
  // leave bhp=0 for non-bricks and check tiles[idx]===1 first.
  const bhp = new Array(TILES_X * TILES_Y).fill(0);
  // 0=empty, 1=brick, 2=steel, 3=water, 4=tree
  function set(x, y, v) {
    if (x < 0 || y < 0 || x >= TILES_X || y >= TILES_Y) return;
    tiles[y * TILES_X + x] = v;
    if (v === 1) bhp[y * TILES_X + x] = BRICK_HP;
  }

  // Borders: 1-tile brick
  for (let x = 0; x < TILES_X; x++) {
    set(x, 0, 1); set(x, TILES_Y - 1, 1);
  }
  for (let y = 0; y < TILES_Y; y++) {
    set(0, y, 1); set(TILES_X - 1, y, 1);
  }

  // Scattered brick clusters (3-5 bricks per cluster)
  for (let c = 0; c < 80; c++) {
    const cx = 2 + Math.floor(r() * (TILES_X - 4));
    const cy = 2 + Math.floor(r() * (TILES_Y - 4));
    const len = 3 + Math.floor(r() * 4);
    const dir = r() < 0.5 ? 0 : 1;
    for (let i = 0; i < len; i++) {
      if (dir === 0) set(cx + i, cy, 1);
      else set(cx, cy + i, 1);
    }
  }

  // Scattered steel outcrops (rare)
  for (let c = 0; c < 12; c++) {
    const cx = 3 + Math.floor(r() * (TILES_X - 6));
    const cy = 3 + Math.floor(r() * (TILES_Y - 6));
    set(cx, cy, 2);
  }

  // Water ponds (2x2)
  for (let c = 0; c < 10; c++) {
    const cx = 3 + Math.floor(r() * (TILES_X - 6));
    const cy = 3 + Math.floor(r() * (TILES_Y - 6));
    set(cx, cy, 3); set(cx+1, cy, 3); set(cx, cy+1, 3); set(cx+1, cy+1, 3);
  }

  // Trees (visual cover, no collision)
  for (let c = 0; c < 60; c++) {
    const cx = 2 + Math.floor(r() * (TILES_X - 4));
    const cy = 2 + Math.floor(r() * (TILES_Y - 4));
    if (tiles[cy * TILES_X + cx] === 0) set(cx, cy, 4);
  }

  // 4 corner bases (12x12 with eagle in center)
  const bases = [];
  const corners = [
    [2, 2], [TILES_X - 14, 2], [2, TILES_Y - 14], [TILES_X - 14, TILES_Y - 14],
  ];
  // Map<"gx,gy", baseIndex> — identifies which corner base owns a given
  // perimeter wall cell. Used by `isWalkable(map, gx, gy, size, player)`
  // to make the base walls passable for the player currently inside
  // the base. v0.3.0-pre12 user-feedback: player couldn't drive out of
  // the corner base because the brick walls are static-map tiles
  // (not player buildings, so the door system doesn't apply). Now the
  // walls of a base are passable for any player whose center pixel
  // is inside that base (the flag area or anywhere in the interior).
  const baseWalls = new Map();
  for (let bi = 0; bi < corners.length; bi++) {
    const [bx, by] = corners[bi];
    for (let y = by; y < by + 12; y++) {
      for (let x = bx; x < bx + 12; x++) {
        if (x === bx || x === bx + 11 || y === by || y === by + 11) {
          set(x, y, 1);
          baseWalls.set(x + ',' + y, bi);
        }
      }
    }
    bases.push({
      x: bx * TILE,
      y: by * TILE,
      w: 12 * TILE,
      h: 12 * TILE,
      cx: (bx + 6) * TILE,
      cy: (by + 6) * TILE,
      owner: -1,
      flagAlive: true,
    });
  }

  return { tiles, bhp, bases, baseWalls };
}

// Phase 8 (TZ v0.6 §9): worms spawn in sand. The v0.3.0 procedural
// map predates sand — tiles are 0=empty, 1=brick, 2=steel, 3=water,
// 4=tree. The TZ v0.6 §3.4 table lists 2=sand; we're not there yet
// (Phase 11 will regen the map with the 1% ground / 99% sand split).
// For Phase 8 we INTRODUCE sand as tile=5 (a new id) and convert
// ~50% of the current empty cells to sand using a deterministic
// seeded pass so the same seed gives the same sand distribution.
// Worm spawn + movement both use this map. Sand is walkable for all
// tank tiers (TZ §3.4), trees/empty cells stay walkable too.
function applySandLayer(map, seed = 42) {
  if (!map) return;
  const r = rng((seed * 7919) | 0);  // different seed stream
  for (let i = 0; i < map.tiles.length; i++) {
    if (map.tiles[i] === 0 && r() < 0.5) map.tiles[i] = TILE_SAND;
  }
}

// Phase 8 helpers — sand cell predicates + bulk-find + clamp.
// (a) isSandCell — true iff (tx, ty) is a sand tile.
function isSandCell(map, tx, ty) {
  if (!map || tx < 0 || ty < 0 || tx >= TILES_X || ty >= TILES_Y) return false;
  return map.tiles[ty * TILES_X + tx] === TILE_SAND;
}

// (b) findCellsByType — return [[tx, ty], ...] for every cell of the
// given tile type. Used by WormManager.spawn to pick a random sand cell.
// For a 125x93 map with ~50% of "empty" cells converted to sand, this
// is up to ~5800 entries — fine for an init-time pass; we copy it
// once and forget it.
function findCellsByType(map, type) {
  if (!map) return [];
  const out = [];
  for (let ty = 0; ty < TILES_Y; ty++) {
    for (let tx = 0; tx < TILES_X; tx++) {
      if (map.tiles[ty * TILES_X + tx] === type) out.push([tx, ty]);
    }
  }
  return out;
}

// (c) clampToSand — clamp (newX, newY) so a sand-bound entity (worm)
// doesn't leave the sand region. Tries X+Y first, then X-only, then
// Y-only, then full-block. Returns the clamped pixel position.
// Caller is responsible for keeping halfSize out of the math (worm
// centers are tracked; the cell check uses tx=Math.floor(x/TILE)).
function clampToSand(map, curX, curY, newX, newY) {
  if (!map) return { x: newX, y: newY };
  const curTX = Math.floor(curX / TILE);
  const curTY = Math.floor(curY / TILE);
  const newTX = Math.floor(newX / TILE);
  const newTY = Math.floor(newY / TILE);
  // Both new cells are sand → accept the move.
  if (isSandCell(map, newTX, newTY)) return { x: newX, y: newY };
  // Try X-only move.
  if (isSandCell(map, newTX, curTY)) return { x: newX, y: curY };
  // Try Y-only move.
  if (isSandCell(map, curTX, newTY)) return { x: curX, y: newY };
  // Blocked on both axes → don't move.
  return { x: curX, y: curY };
}

function tileAt(map, x, y) {
  if (x < 0 || y < 0 || x >= WORLD_W || y >= WORLD_H) return 1;
  const tx = Math.floor(x / TILE);
  const ty = Math.floor(y / TILE);
  return map.tiles[ty * TILES_X + tx] || 0;
}

function isSolid(map, x, y) {
  const t = tileAt(map, x, y);
  return t === 1 || t === 2; // brick + steel block movement
}

function isWater(map, x, y) {
  return tileAt(map, x, y) === 3;
}

// Damage a brick tile at (x, y) by `dmg`. Returns one of:
//   - null                                  — out of bounds, steel, water, tree or empty
//   - { broken: false, x, y, hp, maxHp }    — brick damaged but still alive
//   - { broken: true,  x, y, hp: 0, maxHp } — brick just died (tile is now empty)
// Steel is indestructible (still returns null). Water/trees never hold HP.
function damageTile(map, x, y, dmg) {
  if (x < 0 || y < 0 || x >= WORLD_W || y >= WORLD_H) return null;
  const tx = Math.floor(x / TILE);
  const ty = Math.floor(y / TILE);
  const idx = ty * TILES_X + tx;
  if (map.tiles[idx] !== 1) return null; // not a brick (steel/empty/water/tree)
  map.bhp[idx] = Math.max(0, map.bhp[idx] - dmg);
  if (map.bhp[idx] === 0) {
    map.tiles[idx] = 0;
    return { broken: true, x, y, hp: 0, maxHp: BRICK_HP };
  }
  return { broken: false, x, y, hp: map.bhp[idx], maxHp: BRICK_HP };
}

// Circle-vs-static-terrain collision (tank against the procedural map).
// Tests the tank's circle (cx, cy, r) against every solid tile (brick=1,
// steel=2) in the bounding box. Returns { nx, ny, depth } for the first hit
// (closest penetration) or null. Bricks destroyed via damageTile() drop to
// tile=0 and stop being solid, so the collision naturally clears as walls
// are shot out.
function collideStaticCircle(staticMap, cx, cy, r) {
  if (!staticMap) return null;
  const minTX = Math.floor((cx - r) / TILE);
  const maxTX = Math.floor((cx + r) / TILE);
  const minTY = Math.floor((cy - r) / TILE);
  const maxTY = Math.floor((cy + r) / TILE);
  let best = null;
  for (let ty = minTY; ty <= maxTY; ty++) {
    if (ty < 0 || ty >= TILES_Y) continue;
    for (let tx = minTX; tx <= maxTX; tx++) {
      if (tx < 0 || tx >= TILES_X) continue;
      const t = staticMap.tiles[ty * TILES_X + tx];
      if (t !== 1 && t !== 2) continue; // not brick/steel — water/tree/empty pass
      const wX = tx * TILE, wY = ty * TILE;
      const closestX = Math.max(wX, Math.min(cx, wX + TILE));
      const closestY = Math.max(wY, Math.min(cy, wY + TILE));
      const dx = cx - closestX;
      const dy = cy - closestY;
      const d2 = dx*dx + dy*dy;
      if (d2 < r*r) {
        const d = Math.sqrt(d2) || 0.0001;
        const depth = r - d;
        // Pick the deepest hit (most-into-wall) so we resolve multi-tile
        // corners cleanly. Tie-break: prefer the tile with the smaller depth
        // — i.e. the one whose surface the circle is barely crossing.
        if (!best || depth > best.depth) {
          best = { nx: dx / d, ny: dy / d, depth };
        }
      }
    }
  }
  return best;
}

// Phase 1: can a tank of the given `size` (cells per side, e.g. 2 for
// scout, 3 for light, 4/5 for medium/heavy) occupy the (size × size)
// square whose top-left cell is (gridX, gridY)? Returns false if the
// map is missing, the square would run off the map, or any cell inside
// the square is a blocking tile (brick=1, steel=2, water=3). Trees and
// sand pass — they are visually busy but do not block grid movement.
// This is the core grid-movement primitive used by player_motion.js
// (and later by build-place for the 3×3 key-flag in Phase 3).
//
// `baseIdx` (optional): when >= 0, base-wall cells (corner-base
// perimeters tagged in `map.baseWalls`) of the matching base are
// passable. This is the "на флаге — стены двери" behaviour from the
// v0.3.0-pre12 user-feedback. Without `baseIdx` (or with -1), the
// base walls stay solid (safe default for the build/AI/spawn paths
// that don't have a per-player context).
function isWalkable(map, gridX, gridY, size, baseIdx) {
  if (!map || typeof size !== 'number' || size < 1) return false;
  if (gridX < 0 || gridY < 0) return false;
  if (gridX + size > TILES_X || gridY + size > TILES_Y) return false;
  const tiles = map.tiles;
  const baseWalls = map.baseWalls;
  for (let dy = 0; dy < size; dy++) {
    const row = (gridY + dy) * TILES_X;
    for (let dx = 0; dx < size; dx++) {
      const t = tiles[row + gridX + dx];
      // 1 = brick, 2 = steel, 3 = water — all block. (Tree=4 / sand=2 in
      // the v0.6 numbering would be tile=2 / 1; current procedural map
      // uses 0/1/2/3/4 so we explicitly enumerate the blockers.)
      if (t === 1 || t === 2 || t === 3) {
        // Corner-base perimeter: passable when the player is inside
        // that same base (baseIdx is the player's home base, computed
        // once at the start of updatePlayer to avoid frame-edge jitter).
        if (t === 1 && baseIdx >= 0 && baseWalls) {
          const bi = baseWalls.get((gridX + dx) + ',' + (gridY + dy));
          if (bi === baseIdx) continue;
        }
        return false;
      }
    }
  }
  return true;
}

// Returns the index of the corner base whose interior contains the
// given pixel (x, y), or -1 if outside every base. The interior of
// a 12×12 base is the 10×10 cell area in the middle (the perimeter
// wall is the outer ring of cells).
function getBaseIndexAt(map, x, y) {
  if (!map || !map.bases) return -1;
  for (let i = 0; i < map.bases.length; i++) {
    const b = map.bases[i];
    if (x >= b.x + TILE && x < b.x + b.w - TILE &&
        y >= b.y + TILE && y < b.y + b.h - TILE) {
      return i;
    }
  }
  return -1;
}

// Phase 4a: building-system "is this cell buildable?" predicate.
// Same shape as `isWalkable` but stricter — bricks/steel/water block
// (same as movement), AND tree=4 blocks (trees are visual cover only
// for movement, but a wall can't be built on top of one). Returns true
// only if every cell in the size×size footprint is `tile === 0`
// (ground/empty).
//
// Note: buildings also must not overlap with existing buildings; that
// check lives in src/systems/buildings.js#isCellBuildable, which calls
// this function as its first stage. This standalone helper mirrors the
// predicate on the static map only — useful for tests / debug.
function canBuildOnCell(map, gridX, gridY, size) {
  if (!map || typeof size !== 'number' || size < 1) return false;
  if (gridX < 0 || gridY < 0) return false;
  if (gridX + size > TILES_X || gridY + size > TILES_Y) return false;
  const tiles = map.tiles;
  for (let dy = 0; dy < size; dy++) {
    const row = (gridY + dy) * TILES_X;
    for (let dx = 0; dx < size; dx++) {
      const t = tiles[row + gridX + dx];
      // Tile 0 (ground/empty) is the only buildable cell in Phase 4a.
      // Brick/steel/water/tree are all blockers. Phase 11 will allow
      // sand tiles once the procedural map is regenerated to the
      // 1%-ground / 99%-sand split (TZ §3.2).
      if (t !== 0) return false;
    }
  }
  return true;
}

// Phase 6 (TZ v0.6 §10.2): rejection-sampled random cell that fits a
// (size × size) tank. Returns `{ gridX, gridY }` of the top-left cell
// of the footprint, or `null` if `maxAttempts` fails (e.g. too small
// map or fully-blocked cells). Uses `isWalkable` so it respects the
// same blockers as movement (brick/steel/water). Trees and the
// procedural border bases are walkable for this helper — we want a
// spawn cell that the tank can actually stand on, not a "ground
// only" predicate. The random-cell fallback is the "no Spawn, no
// Factory, just throw me on the ground" tier-3 respawn location.
function findRandomWalkableCell(map, size, maxAttempts = 200) {
  if (!map || typeof size !== 'number' || size < 1) return null;
  for (let i = 0; i < maxAttempts; i++) {
    const gx = Math.floor(Math.random() * (TILES_X - size + 1));
    const gy = Math.floor(Math.random() * (TILES_Y - size + 1));
    if (isWalkable(map, gx, gy, size)) return { gridX: gx, gridY: gy };
  }
  return null;
}

module.exports = {
  buildInitialMap, tileAt, isSolid, isWater, damageTile, collideStaticCircle,
  isWalkable, canBuildOnCell, findRandomWalkableCell,
  applySandLayer, isSandCell, findCellsByType, clampToSand,
  getBaseIndexAt,
};
