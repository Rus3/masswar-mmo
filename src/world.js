// MassWar — map / world state
const {
  WORLD_W, WORLD_H, TILE, TILES_X, TILES_Y, BRICK_HP, TILE_SAND, SAND_FRACTION,
  // v0.3.0-pre25: chromodynamics — corner wall + outpost params.
  SPAWN_WALL_HP, SPAWN_WALL_COUNT_PER_CORNER_BASE, SPAWN_WALL_COUNT_PER_PLAYER,
  CENTRAL_OUTPOST_HP, CENTRAL_OUTPOST_COUNT, COLOR_CORNER_ANGLES,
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
  // v0.3.0-pre33: sparse Map<idx, value> storage. With a 4_000_000×3_000_000
  // world (TILES_X=125000, TILES_Y=93750 = 11.7 BILLION cells) a dense
  // Uint32Array would be 43.7 GB — way over V8's ArrayBuffer cap. The
  // procedural map only writes ~45K non-zero cells (border + clusters +
  // bases + system walls + central outposts), so sparse Map memory is
  // O(non_zero_cells) ≈ 720 KB regardless of WORLD_W/H. Read sites use
  // `tiles.get(idx) || 0` — a missing entry is treated as 0 (empty).
  // bhp mirrors the same pattern: only set at brick cells, `bhp.get(idx) || 0`
  // elsewhere (damageTile() already gates on `tiles[idx]===1`).
  const tiles = new Map();
  // Parallel HP array — only meaningful for brick tiles (value 1). Indexing
  // matches `tiles` so damageTile() can look up bhp[idx] directly.
  const bhp = new Map();
  // 0=empty, 1=brick, 2=steel, 3=water, 4=tree
  function set(x, y, v) {
    if (x < 0 || y < 0 || x >= TILES_X || y >= TILES_Y) return;
    const idx = y * TILES_X + x;
    if (v === 0) {
      tiles.delete(idx);
      bhp.delete(idx);
    } else {
      tiles.set(idx, v);
      if (v === 1) bhp.set(idx, BRICK_HP);
    }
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
    if (!tiles.has(cy * TILES_X + cx)) set(cx, cy, 4);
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

  // ─── v0.3.0-pre25: chromodynamics corner spawn walls ────────────
  // For each of the 4 corners, place a "ring" of system walls
  // around the corner's spawn point. The walls are 1×1 in the
  // grid (we use the existing tile=1 brick encoding — the per-cell
  // hp is huge so the wall is effectively indestructible by
  // a single scout but destructible by a long raid). The
  // `systemWalls[]` array carries the metadata (corner id,
  // angle in degrees, cell coords) so Game.init can convert each
  // into a real volumetric building with b.angle and
  // b.systemWall=true. We don't place them in the grid here
  // because the pre-existing `bases` ring already covers the
  // 12×12 corner; the chromodynamics system adds the OUTER
  // ring at a wider radius to give the corner a real "ring".
  //
  // v0.3.0-pre26: ring reduced from 16 cells (4 per side) to 12
  // cells (6 per side, two sides) per the spec. Total systemWalls
  // now: 12*4 (corners) + 3 (yellow outposts) + 3 (purple
  // outposts) = 54. The pre25 test in tests/chromodynamics.js
  // asserted `>= 32` which is still satisfied by 54. The new
  // pre26 test asserts the exact count of 54.
  //
  // v0.3.0-pre26: ring layout — 6 cells on the OUTSIDE of the
  // 12×12 base in the corner's direction, 6 cells on the adjacent
  // side. For corner 0 (NW): 6 cells at gx=1, gy=2..7 (left of
  // base) and 6 cells at gx=2..7, gy=1 (above base). Symmetric
  // layouts for the other 3 corners. None of the cells overlap
  // with the base (which is gx=2..13 for corners 0,2 and
  // gx=111..122 for corners 1,3) or the map border (gx=0,
  // gx=TILES_X-1, gy=0, gy=TILES_Y-1).
  const systemWalls = [];
  for (let bi = 0; bi < 4; bi++) {
    const cornerAngle = COLOR_CORNER_ANGLES[bi] || 0;
    // The base anchor for this corner. bi 0/2 use the left base
    // (gx=2..13); bi 1/3 use the right base (gx=111..122). The
    // gy anchor follows the same left/right pairing for the
    // TOP (gy=2..13) vs BOTTOM (gy=79..90) base row.
    const isLeft = (bi === 0 || bi === 2);
    const isTop = (bi === 0 || bi === 1);
    // The "outside" cell column is 1 cell beyond the base
    // (base goes gx=2..13 or gx=111..122; outside is gx=1 or
    // gx=123). Same for the row axis (gy=1 or gy=91).
    const outerCol = isLeft ? 1 : TILES_X - 2;
    const outerRow = isTop ? 1 : TILES_Y - 2;
    // The 6 cells along the OUTSIDE column (the side facing
    // AWAY from the map center).
    const baseRowStart = isTop ? 2 : TILES_Y - 14;
    const colRing = [
      [outerCol, baseRowStart],
      [outerCol, baseRowStart + 1],
      [outerCol, baseRowStart + 2],
      [outerCol, baseRowStart + 3],
      [outerCol, baseRowStart + 4],
      [outerCol, baseRowStart + 5],
    ];
    // The 6 cells along the OUTSIDE row (the side facing AWAY
    // from the map center).
    const baseColStart = isLeft ? 2 : TILES_X - 14;
    const rowRing = [
      [baseColStart,     outerRow],
      [baseColStart + 1, outerRow],
      [baseColStart + 2, outerRow],
      [baseColStart + 3, outerRow],
      [baseColStart + 4, outerRow],
      [baseColStart + 5, outerRow],
    ];
    const ringCells = colRing.concat(rowRing);
    for (let i = 0; i < ringCells.length; i++) {
      const [gx, gy] = ringCells[i];
      if (gx < 0 || gy < 0 || gx >= TILES_X || gy >= TILES_Y) continue;
      // Skip cells that already have the inner base ring.
      if (tiles.get(gy * TILES_X + gx) === 1) continue;
      set(gx, gy, 1);
      // v0.3.0-pre26: register the system wall in `baseWalls` so
      // `firstBlockingCell` (player_motion.js) treats it as
      // passable for players whose `homeBaseIdx === bi`. Without
      // this, the static-map brick at the system wall cell
      // blocks the player even though the system-wall BUILDING
      // record would be passable via `isWallPassableForPlayer`.
      // The map's `baseWalls` is the canonical source of truth
      // for "is this brick a base perimeter wall for player
      // motion". Adding the system wall cells here means a
      // player of the matching corner can exit the base
      // through the system ring (matching the pre25 spec: the
      // system walls are "passive for all players of matching
      // corner").
      baseWalls.set(gx + ',' + gy, bi);
      systemWalls.push({
        gridX: gx, gridY: gy,
        cornerId: bi,
        angleDeg: cornerAngle,
        hp: SPAWN_WALL_HP,
        hpMax: SPAWN_WALL_HP,
        kind: 'wall',
        systemWall: true,
      });
    }
  }
  // Central outposts: 3 yellow (60°) + 3 purple (300°) walls in
  // the central 30-50 cell ring. Each wall is 1 cell, 1M HP,
  // systemWall:false (player-buildable replacement? No, but
  // they're not "system" either — they're "natural" map feature).
  // Mark with kind='wall', angle = 60 or 300, systemWall: false
  // (player can theoretically destroy them with a long raid).
  const centralOutposts = [];
  const cxCenter = Math.floor(TILES_X / 2);
  const cyCenter = Math.floor(TILES_Y / 2);
  for (let i = 0; i < CENTRAL_OUTPOST_COUNT; i++) {
    // Yellow outposts at angle 60°.
    const yellowAngle = 60;
    const yellowCell = pickOutpostCell(tiles, cxCenter, cyCenter, 30, 50, i);
    if (yellowCell) {
      tiles.set(yellowCell.ty * TILES_X + yellowCell.tx, 1);
      centralOutposts.push({
        gridX: yellowCell.tx, gridY: yellowCell.ty,
        angleDeg: yellowAngle,
        hp: CENTRAL_OUTPOST_HP,
        hpMax: CENTRAL_OUTPOST_HP,
        kind: 'wall',
        systemWall: false,
      });
    }
    // Purple outposts at angle 300°.
    const purpleAngle = 300;
    const purpleCell = pickOutpostCell(tiles, cxCenter, cyCenter, 30, 50, CENTRAL_OUTPOST_COUNT + i);
    if (purpleCell) {
      tiles.set(purpleCell.ty * TILES_X + purpleCell.tx, 1);
      centralOutposts.push({
        gridX: purpleCell.tx, gridY: purpleCell.ty,
        angleDeg: purpleAngle,
        hp: CENTRAL_OUTPOST_HP,
        hpMax: CENTRAL_OUTPOST_HP,
        kind: 'wall',
        systemWall: false,
      });
    }
  }

  return { tiles, bhp, bases, baseWalls, systemWalls, centralOutposts };
}

// Pick a cell in the central ring that is currently empty.
// `tiles` is the in-progress map; cells with value != 0 are taken.
// `seedOffset` shifts the random walk so each call tends to find a
// distinct cell. Used by `buildInitialMap` to scatter the 3 yellow
// + 3 purple central outposts. Rejection-samples up to 200 times.
function pickOutpostCell(tiles, cx, cy, minR, maxR, seedOffset) {
  const r1 = rng((42 * 65537 + seedOffset * 131071) | 0);
  for (let attempt = 0; attempt < 200; attempt++) {
    const angle = r1() * 2 * Math.PI;
    const dist = minR + r1() * (maxR - minR);
    const tx = Math.floor(cx + Math.cos(angle) * dist);
    const ty = Math.floor(cy + Math.sin(angle) * dist);
    if (tx < 0 || ty < 0 || tx >= TILES_X || ty >= TILES_Y) continue;
    // v0.3.0-pre33: sparse Map — a missing key means the cell is empty.
    if (tiles.has(ty * TILES_X + tx)) continue;
    return { tx, ty };
  }
  return null;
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
//
// v0.3.0-pre26: after the sand pass, carve the 4 corner zones
// (12×12 each) into solid hard ground. The user feedback was
// "Start zone background is broken — checkerboard pattern of sand
// + hard ground" — the base perimeter is brick (tile=1) but the
// 10×10 interior was ~50% sand, which looked wrong to the player.
// The carve converts any sand (tile=5) cell in the 4 corner zones
// back to tile=0. Brick (tile=1) cells are preserved (the
// perimeter walls stay walls). Mirrors public/js/world.js and
// public/js/buildLocalMap_cjs.js.
function applySandLayer(map, seed = 42) {
  if (!map) return;
  // v0.3.0-pre27: drive the in-map sand coverage from
  // constants.SAND_FRACTION (default 0.0). The user feedback
  // «стартовая локация — от 0 0 до 10000 10000 там должна быть
  // твердая земля на уровне 0, а не песок» means the visible map
  // (the hard-ground zone, 4000×3000 px = 125×93 cells, fully
  // inside the requested 0..10000 box) should NOT carry any sand
  // pass — worms and the desert are now OOB-only (the
  // infinite-sand model still works because isSandCell OOB = true
  // and pickRandomSandCell uses the angle/distance fallback).
  // SAND_FRACTION=0 short-circuits the inner loop to a no-op.
  const r = rng((seed * 7919) | 0);  // different seed stream
  if (SAND_FRACTION > 0) {
    // v0.3.0-pre33: sparse Map — empty cells are the indices NOT in
    // the map. Iterating all 11.7B cells to randomly sprinkle sand is
    // prohibitive at the 4Mx3M world scale; sample random cells with
    // rejection instead. The distribution is uniform because each
    // candidate is selected independently.
    const N = TILES_X * TILES_Y;
    const total = Math.floor(N * SAND_FRACTION);
    for (let i = 0; i < total; i++) {
      const idx = Math.floor(r() * N);
      if (!map.tiles.has(idx)) map.tiles.set(idx, TILE_SAND);
    }
  }
  // v0.3.0-pre26: corner solid-ground carve.
  carveCornerSolidGround(map);
  // v0.6: force the 4 corner-base INTERIORS to be one solid hard-ground
  // (tile=0) area. The carve above only converts SAND cells back to
  // hard ground, but the procedural pass (trees=4, water=3, steel=2)
  // ran BEFORE the sand layer and could place a tree / water pond /
  // steel cell inside the base interior. The user feedback was
  // "песок посреди базы — односвязная область должна быть" (the hard
  // ground is supposed to be one connected region). The carve preserved
  // trees/water/steel inside the base, breaking the connected hard-
  // ground area AND looking visually broken (random tree inside a
  // military base). The brick perimeter (the 12×12 border) is
  // preserved by the `if (map.tiles[idx] !== 1)` check.
  solidifyBaseInteriors(map);
}

// v0.6: see comment above. The base interior is the 10×10 "floor" of
// each corner base, x=3..12 y=3..12 inside the 12×12 base footprint.
// Everything inside that's not already brick (tile=1) becomes hard
// ground (tile=0). After this + carveCornerSolidGround, the base
// interior is GUARANTEED to be one solid hard-ground region with
// brick walls around it.
function solidifyBaseInteriors(map) {
  if (!map || !map.tiles || !map.bases) return;
  for (const base of map.bases) {
    const bx = Math.floor(base.x / TILE);
    const by = Math.floor(base.y / TILE);
    for (let y = by + 1; y < by + 11; y++) {
      if (y < 0 || y >= TILES_Y) continue;
      for (let x = bx + 1; x < bx + 11; x++) {
        if (x < 0 || x >= TILES_X) continue;
        const idx = y * TILES_X + x;
        // v0.3.0-pre33: sparse Map — any non-brick cell inside the
        // base interior must become empty (0 = delete). Non-brick
        // entries (sand/tree/water/steel) get .delete(); bricks
        // (value=1) are preserved.
        if (map.tiles.get(idx) !== 1) map.tiles.delete(idx);
      }
    }
  }
}

// v0.3.0-pre26: convert any sand cell inside the 4 corner zones
// (12×12 each) to hard ground (tile=0). Brick cells are preserved
// (the base perimeter walls stay). Exported so the client
// `buildLocalMap` test can call it for parity assertions.
//
// The zone is inclusive of the end coord (x0..x1, y0..y1) so the
// full 12×12 area is covered — the base perimeter (at the zone's
// outer edge, e.g. gx=13 for the NW corner base) is already brick
// and is left untouched, the interior sand is carved to tile=0.
// An exclusive-end loop would miss the last row/column (the
// cells at the base perimeter's inner edge — e.g. gx=12, gy=12
// for the NW corner).
function carveCornerSolidGround(map) {
  if (!map || !map.tiles) return;
  const cornerMax = 12;  // inclusive end: 0..12 = 13 cells per side
  const corners = [
    { x0: 0,                       y0: 0,                       x1: cornerMax,            y1: cornerMax },
    { x0: TILES_X - 1 - cornerMax, y0: 0,                       x1: TILES_X - 1,           y1: cornerMax },
    { x0: 0,                       y0: TILES_Y - 1 - cornerMax, x1: cornerMax,             y1: TILES_Y - 1 },
    { x0: TILES_X - 1 - cornerMax, y0: TILES_Y - 1 - cornerMax, x1: TILES_X - 1,           y1: TILES_Y - 1 },
  ];
  for (const c of corners) {
    for (let y = c.y0; y <= c.y1; y++) {
      if (y < 0 || y >= TILES_Y) continue;
      for (let x = c.x0; x <= c.x1; x++) {
        if (x < 0 || x >= TILES_X) continue;
        const idx = y * TILES_X + x;
        // v0.3.0-pre33: sparse Map — .delete() the sand entry.
        if (map.tiles.get(idx) === TILE_SAND) map.tiles.delete(idx);
      }
    }
  }
}

// Phase 8 helpers — sand cell predicates + bulk-find + clamp.
// (a) isSandCell — true iff (tx, ty) is a sand tile.
// v0.3.0-pre14: cells outside the hard-ground zone are also sand
// (infinite-sand model). The world extends beyond [0, TILES_X) x
// [0, TILES_Y) in all four directions as pure sand. A worm or tank
// that drives there is still on sand — sand DOT/speed-mult apply,
// tanks can drive infinitely.
function isSandCell(map, tx, ty) {
  if (!map) return false;
  if (tx < 0 || ty < 0 || tx >= TILES_X || ty >= TILES_Y) return true;  // OOB = sand
  return map.tiles.get(ty * TILES_X + tx) === TILE_SAND;
}

// (b) findCellsByType — return [[tx, ty], ...] for every cell of the
// given tile type. Used by WormManager.spawn to pick a random sand cell.
// For a 125x93 map with ~50% of "empty" cells converted to sand, this
// is up to ~5800 entries — fine for an init-time pass; we copy it
// once and forget it.
// v0.3.0-pre33: tiles is now a sparse Map — iteration only covers
// non-zero entries. For type > 0 this is strictly faster than the
// dense scan; for type === 0 (empty cells) there are no entries in
// the sparse Map, so we return []. Callers that need to know "is
// there at least one empty cell" must check via isWalkable, not via
// findCellsByType. Memoization is dropped (sparse iteration is O(N_sand)
// and tests mutate the static map after init — a stale cache would
// return empty sand pools).
function findCellsByType(map, type) {
  if (type === 0) return [];  // sparse Map: no entry = empty
  const out = [];
  const tiles = map.tiles;
  // Use module-level TILES_X (procedural map doesn't set map.tilesX).
  for (const [idx, v] of tiles) {
    if (v !== type) continue;
    const x = idx % TILES_X;
    const y = (idx - x) / TILES_X;
    out.push([x, y]);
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
  // v0.3.0-pre14: OOB returns TILE_SAND (was brick=1). The infinite
  // sand plane beyond the static map is treated uniformly as sand —
  // isSolid() / isWater() both correctly return false for sand.
  if (x < 0 || y < 0 || x >= WORLD_W || y >= WORLD_H) return TILE_SAND;
  const tx = Math.floor(x / TILE);
  const ty = Math.floor(y / TILE);
  return map.tiles.get(ty * TILES_X + tx) || 0;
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
// v0.3.0-pre33: tiles/bhp are sparse Maps. .get(idx) returns 0
// (default) for missing keys; .set(idx, 0) on brick death removes
// both the tile entry and the bhp entry.
function damageTile(map, x, y, dmg) {
  if (x < 0 || y < 0 || x >= WORLD_W || y >= WORLD_H) return null;
  const tx = Math.floor(x / TILE);
  const ty = Math.floor(y / TILE);
  const idx = ty * TILES_X + tx;
  if (map.tiles.get(idx) !== 1) return null; // not a brick
  const newHp = Math.max(0, (map.bhp.get(idx) || 0) - dmg);
  if (newHp === 0) {
    map.tiles.delete(idx);
    map.bhp.delete(idx);
    return { broken: true, x, y, hp: 0, maxHp: BRICK_HP };
  }
  map.bhp.set(idx, newHp);
  return { broken: false, x, y, hp: newHp, maxHp: BRICK_HP };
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
      const t = staticMap.tiles.get(ty * TILES_X + tx);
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
// square whose top-left cell is (gridX, gridY)? Returns true if the
// map is missing (cold-start safe), false if size is invalid, true
// if the footprint is entirely in pure sand (OOB), or (for footprints
// overlapping the static map) true iff every in-map cell in the
// footprint is non-blocking. Trees and sand pass — they are visually
// busy but do not block grid movement.
//
// v0.3.0-pre14: infinite-sand model. The hard-ground zone is the
// existing [0, TILES_X) x [0, TILES_Y) static map. Outside that zone
// is pure sand (walkable). Footprints that straddle the boundary
// (e.g. a 5×5 heavy tank at x=3998) check only the in-map portion
// — the OOB portion is automatically walkable.
//
// `baseIdx` (optional): when >= 0, base-wall cells (corner-base
// perimeters tagged in `map.baseWalls`) of the matching base are
// passable. This is the "на флаге — стены двери" behaviour from the
// v0.3.0-pre12 user-feedback. Without `baseIdx` (or with -1), the
// base walls stay solid (safe default for the build/AI/spawn paths
// that don't have a per-player context).
function isWalkable(map, gridX, gridY, size, baseIdx) {
  if (!map || typeof size !== 'number' || size < 1) return false;
  // Compute the overlap of [gridX, gridX+size) x [gridY, gridY+size)
  // with the hard-ground zone [0, TILES_X) x [0, TILES_Y).
  const x0 = Math.max(0, gridX);
  const y0 = Math.max(0, gridY);
  const x1 = Math.min(TILES_X, gridX + size);
  const y1 = Math.min(TILES_Y, gridY + size);
  // No overlap → footprint is entirely in infinite sand → walkable.
  if (x0 >= x1 || y0 >= y1) return true;
  // Check the in-map overlap region only.
  const tiles = map.tiles;
  const baseWalls = map.baseWalls;
  for (let dy = 0; dy < y1 - y0; dy++) {
    const row = (y0 + dy) * TILES_X;
    for (let dx = 0; dx < x1 - x0; dx++) {
      // v0.3.0-pre33: sparse Map — .get(idx) || 0. Missing keys
      // are empty cells (the common case on a huge map).
      const t = tiles.get(row + x0 + dx) || 0;
      // 1 = brick, 2 = steel, 3 = water — all block. Sand (5), tree
      // (4) and empty (0) pass. (In v0.6 numbering sand=2/tree=1; the
      // current procedural map uses 0/1/2/3/4/5 so we explicitly
      // enumerate the blockers.)
      if (t === 1 || t === 2 || t === 3) {
        // Corner-base perimeter: passable when the player is inside
        // that same base (baseIdx is the player's home base, computed
        // once at the start of updatePlayer to avoid frame-edge jitter).
        if (t === 1 && baseIdx >= 0 && baseWalls) {
          const bi = baseWalls.get((x0 + dx) + ',' + (y0 + dy));
          if (bi === baseIdx) continue;
        }
        return false;
      }
    }
  }
  return true;
}

// v0.3.0-pre14: pick a random sand cell on the INFINITE plane.
// Replaces the bounded `findCellsByType(map, TILE_SAND)` for worm
// spawn (which only saw the in-map ~50% sand distribution). The new
// behaviour:
//   1) Try an in-map sand cell first (cheap, deterministic — the
//      procedural map's sand pool is well-distributed).
//   2) If the in-map pool is empty (degenerate seed) OR we just want
//      a far-sand spawn, sample a random (angle, distance) outside
//      the map bounds. All such cells are sand by the post-pre14
//      `isSandCell` definition.
//
// v0.3.0-pre19: new `outsideOnly = false` parameter. When true,
// skip the in-map pool step entirely and go straight to the OOB
// fallback (the angle/distance sampler). The hard-ground zone
// (the 125×93 in-map region) is reserved for tank play; worms
// now spawn only in the desert beyond it. The 2-arg signature
// (map, size) is preserved for backward compatibility — any
// caller that omits `outsideOnly` keeps the pre19 behaviour
// (in-map first, OOB fallback).
//
// Returns `{ gridX, gridY }` with `isSandCell(map, gridX, gridY) === true`.
function pickRandomSandCell(map, size = 1, outsideOnly = false) {
  if (map && !outsideOnly) {
    const inMap = findCellsByType(map, TILE_SAND);
    if (inMap.length > 0) {
      const cell = inMap[Math.floor(Math.random() * inMap.length)];
      return { gridX: cell[0], gridY: cell[1] };
    }
  }
  // Fallback: pick an OOB cell directly. v0.3.0-pre32 — the old
  // polar-projection formula `Math.cos(angle) * (TILES_X + 1 + ...)`
  // is BROKEN at the 100x world size: for `angle ∈ [π/2 - δ, π/2 + δ]`
  // (or near 3π/2) the cos() factor is near zero, so floor(cos*dist)
  // rounds back to a small gridX value and the resulting cell is
  // IN-MAP (not OOB). The isSandCell check then fails because the
  // in-map cell has tile=0 (hard ground), not sand. With a 125-cell
  // map the dist window was wide enough that cos*dist always
  // overshot the edge; at 12500×9375 the window is too narrow and
  // most polar picks land back in-map. Direct coordinate pick
  // (sign + magnitude on each axis) is always OOB and is just as
  // random for the worm-spawn use case — the distribution across
  // the desert doesn't matter to gameplay.
  const sideX = Math.random() < 0.5 ? -1 : 1;
  const sideY = Math.random() < 0.5 ? -1 : 1;
  const distX = 1 + Math.floor(Math.random() * TILES_X * 4);
  const distY = 1 + Math.floor(Math.random() * TILES_Y * 4);
  return {
    gridX: sideX < 0 ? -distX : TILES_X + distX,
    gridY: sideY < 0 ? -distY : TILES_Y + distY,
  };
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
      // v0.3.0-pre33: sparse Map — .get(idx) || 0. A missing key
      // is the empty/0 tile (buildable), the common case.
      const t = tiles.get(row + gridX + dx) || 0;
      // Tile 0 (ground/empty) is the only buildable cell in Phase 4a.
      // Brick/steel/water/tree are all blockers.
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
  applySandLayer, isSandCell, findCellsByType, clampToSand, pickRandomSandCell,
  getBaseIndexAt, solidifyBaseInteriors,
  // v0.3.0-pre26: exported so the test suite can call it directly
  // (the pre26 test asserts corner cells are tile=0). Also called
  // internally by `applySandLayer` so the carve is part of every
  // game's static map.
  carveCornerSolidGround,
};
