// MassWar — uniform-grid spatial hash (broadphase collision).
//
// Replaces the O(n²) `for (const b of bullets) for (const p of players)`
// loops in src/systems/combat.js#bulletsVsPlayers / #bulletsVsWorms with
// an O(n + k) sweep: a single rebuild pass over the players, then per
// bullet we query a small bucket of candidate ids and run the exact
// circle-circle test against only those.
//
// v0.3.0-pre30: ships the spatial hash that ROADMAP.md v0.6 promised
// (currently O(n²) bullets vs players). Defaults to 64-px cells (= 2
// TILE) — picked empirically. A scout (32 px radius) fits in 1 cell,
// a heavy (80 px radius) spans 1-3 cells, a bullet (3 px radius)
// fits in 1 cell. Per-cell candidate count is small (typically 0-4
// players per cell with 200 players on the map), so the broadphase
// prunes ~99% of the inner-loop work.
//
// Design contract (the public API, mirrors what combat.js uses):
//   - `insert(id, x, y, w, h)` — register an AABB.
//   - `remove(id)` — unregister (idempotent; safe to call on stale ids).
//   - `query(x, y, w, h)` — return unique ids whose AABB overlaps the
//     query AABB. The caller is responsible for the exact geometry
//     test (the grid is a broadphase filter, not a precise hit-test).
//   - `rebuild(items, getAabb)` — clear + bulk-insert from a
//     source-of-truth iterable. Use this at the start of each combat
//     phase so the grid mirrors `game.players` / `game.worms.worms`
//     without a separate increment / decrement bookkeeping loop.
//   - `clear()` — wipe both the cell buckets and the id→AABB map.
//   - `size()` — number of tracked entities.
//
// Rebuild-from-source-of-truth (vs. delta updates) is intentional:
//   - No "double bookkeeping" — the grid never lags behind the
//     canonical game state.
//   - One allocation per tick instead of one per motion update.
//   - The `entries` Map is just an internal cache used by `remove` so
//     we can scrub all cells an entity was added to without re-scanning
//     the world.
//
// Complexity:
//   - insert / remove: O(k) where k = number of cells the AABB spans
//     (≤ 4 for any AABB ≤ 2×2 cells; up to ~6 for a 5×5-cell entity).
//   - query: O(c) where c = number of candidates in the overlapping
//     cells (typically 0-8 with 200 players on a 64-px grid).
//   - rebuild: O(N) where N = number of source items.

class SpatialGrid {
  constructor(cellSize, worldW, worldH) {
    if (typeof cellSize !== 'number' || !(cellSize > 0)) {
      throw new TypeError('SpatialGrid: cellSize must be > 0');
    }
    if (typeof worldW !== 'number' || !(worldW > 0) ||
        typeof worldH !== 'number' || !(worldH > 0)) {
      throw new TypeError('SpatialGrid: worldW/worldH must be > 0');
    }
    this.cellSize = cellSize;
    this.cols = Math.max(1, Math.ceil(worldW / cellSize));
    this.rows = Math.max(1, Math.ceil(worldH / cellSize));
    // Sparse cell storage: only cells with at least one entity are
    // allocated. Each cell holds an array of entity ids.
    //   - O(activeCells) memory (not O(cols*rows)). With 200 players
    //     on a 64-px grid the typical active-cell count is ~200.
    //   - swap-remove on `remove` keeps buckets compact; if a bucket
    //     empties we drop the key so the Map stays small.
    this.cells = new Map();
    // id → {x, y, w, h, cellIds[]}: book-keeping for `remove` so we
    // can scrub all cells the entity was added to without re-scanning.
    // After `rebuild` the entries are consistent with the source.
    this.entries = new Map();
  }

  // Map a pixel coord to a cell key. Out-of-bounds coords are clamped
  // to the grid edge — entities partially off-map remain findable as
  // long as the query also overlaps the edge.
  _key(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return -1;
    const cx = Math.max(0, Math.min(this.cols - 1, Math.floor(x / this.cellSize)));
    const cy = Math.max(0, Math.min(this.rows - 1, Math.floor(y / this.cellSize)));
    return cy * this.cols + cx;
  }

  // Map an AABB to its inclusive cell range. Returns null for
  // degenerate AABBs (non-positive size or non-finite coords). The
  // range is clamped to the grid so a query that extends past the
  // world edge still finds the in-bounds entities.
  _range(x, y, w, h) {
    if (!Number.isFinite(x) || !Number.isFinite(y) ||
        !Number.isFinite(w) || !Number.isFinite(h)) return null;
    if (w <= 0 || h <= 0) return null;
    const x0 = Math.max(0, Math.floor(x / this.cellSize));
    const y0 = Math.max(0, Math.floor(y / this.cellSize));
    const x1 = Math.min(this.cols - 1, Math.floor((x + w - 1e-9) / this.cellSize));
    const y1 = Math.min(this.rows - 1, Math.floor((y + h - 1e-9) / this.cellSize));
    if (x1 < x0 || y1 < y0) return null;
    return { x0, y0, x1, y1 };
  }

  // Insert (or re-insert) an entity. Re-calling insert with a new AABB
  // removes the old entry first, so callers don't have to track their
  // own "did I move?" bit. Returns true iff the entity was registered
  // (false for null id or degenerate AABB).
  insert(id, x, y, w, h) {
    if (id == null) return false;
    if (this.entries.has(id)) this.remove(id);
    const range = this._range(x, y, w, h);
    if (!range) return false;
    const cellIds = [];
    for (let cy = range.y0; cy <= range.y1; cy++) {
      for (let cx = range.x0; cx <= range.x1; cx++) {
        const key = cy * this.cols + cx;
        let bucket = this.cells.get(key);
        if (!bucket) { bucket = []; this.cells.set(key, bucket); }
        bucket.push(id);
        cellIds.push(key);
      }
    }
    this.entries.set(id, { x, y, w, h, cellIds });
    return true;
  }

  // Remove an entity by id. Idempotent: returns false if the id was
  // not tracked (e.g. the entity was already removed or never
  // registered). Uses swap-remove on each cell bucket to keep the
  // per-cell array compact.
  remove(id) {
    const e = this.entries.get(id);
    if (!e) return false;
    for (let i = 0; i < e.cellIds.length; i++) {
      const key = e.cellIds[i];
      const bucket = this.cells.get(key);
      if (!bucket) continue;
      const idx = bucket.indexOf(id);
      if (idx < 0) continue;
      // Swap-remove. The order of ids in a bucket is not part of
      // the public contract; downstream callers iterate the returned
      // query array and don't rely on ordering.
      const last = bucket.length - 1;
      if (idx !== last) bucket[idx] = bucket[last];
      bucket.pop();
      if (bucket.length === 0) this.cells.delete(key);
    }
    this.entries.delete(id);
    return true;
  }

  // Return an array of unique entity ids whose AABB overlaps the query
  // AABB. The order is not guaranteed. An empty array is returned for
  // a degenerate query. The result is a fresh array on every call —
  // callers may mutate it freely.
  query(x, y, w, h) {
    const range = this._range(x, y, w, h);
    if (!range) return [];
    const out = [];
    // `seen` is a per-call Set so an entity that spans multiple cells
    // is reported exactly once. The Set is sized by the candidate
    // count, not by the total entity count, so the overhead is
    // bounded by the local bucket density.
    const seen = new Set();
    for (let cy = range.y0; cy <= range.y1; cy++) {
      for (let cx = range.x0; cx <= range.x1; cx++) {
        const bucket = this.cells.get(cy * this.cols + cx);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const id = bucket[i];
          if (seen.has(id)) continue;
          seen.add(id);
          out.push(id);
        }
      }
    }
    return out;
  }

  // Wipe all cells + entries. Cheaper than allocating a new grid when
  // the world dimensions and cell size are unchanged (e.g. between
  // combat phases within a single tick).
  clear() {
    this.cells.clear();
    this.entries.clear();
  }

  // Bulk rebuild from a source-of-truth iterable. Each item must have
  // a unique `id`; the AABB is resolved via `getAabb(item)` which
  // returns [x, y, w, h] or null to skip the item.
  //
  // Typical call site (combat.js):
  //   grid.rebuild(game.players.values(), (p) => {
  //     const r = radiusForMass(p.mass, p);
  //     return [p.x - r, p.y - r, 2*r, 2*r];
  //   });
  //
  // Items with `null` AABB (e.g. dead players we want to exclude) are
  // silently skipped — the rebuild is the canonical place to filter
  // the source.
  rebuild(items, getAabb) {
    this.clear();
    if (!items) return 0;
    const getter = getAabb || _defaultAabb;
    let n = 0;
    for (const it of items) {
      if (!it) continue;
      const aabb = getter(it);
      if (!aabb) continue;
      const x = aabb[0], y = aabb[1], w = aabb[2], h = aabb[3];
      if (this.insert(it.id, x, y, w, h)) n++;
    }
    return n;
  }

  // Number of tracked entities. Useful for tests / introspection.
  size() { return this.entries.size; }
}

// Default AABB getter: assumes the item itself carries `x, y, w, h`.
// combat.js supplies a custom getter to derive the AABB from the
// player's tier radius, so this default is mostly for the tests.
function _defaultAabb(it) {
  if (typeof it.x === 'number' && typeof it.y === 'number' &&
      typeof it.w === 'number' && typeof it.h === 'number') {
    return [it.x, it.y, it.w, it.h];
  }
  return null;
}

module.exports = { SpatialGrid };
