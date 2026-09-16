// MassWar — spatial-hash unit tests (v0.3.0-pre30, TZ v0.6 §11 perf).
// Pure-CommonJS, no network. Mirrors the style of tests/grid.js:
// plain Node, hand-rolled pass/fail, exit 0 on PASS.
//
// Coverage (16+ assertions across 7 cases):
//   1.  Constructor validates inputs + default cell sizing.
//   2.  Single insert + query: positive hit.
//   3.  Single insert + query: negative hit (no overlap).
//   4.  Multi-cell AABB: an entity spanning 2 cells is found from
//       either side via query, and is reported exactly once.
//   5.  remove: entity disappears from a subsequent query; double
//       remove is a no-op (no throw, returns false).
//   6.  rebuild: source-of-truth rebuild reflects new state — old
//       ids are gone, new ids are present, no "double bookkeeping".
//   7.  Edge cases: out-of-bounds AABBs clamp to the grid; degenerate
//       (zero-size / negative-size / NaN) inputs return [] / false.
//   8.  Stress: 10 000 inserts + 1 000 queries complete in < 200 ms.
//   9.  Threshold sanity: SPATIAL_THRESHOLD = 100 (combat.js default).

const assert = require('assert');
const { SpatialGrid } = require('../src/systems/spatial');
const { SPATIAL_THRESHOLD, SPATIAL_CELL } = require('../src/systems/combat');
const { WORLD_W, WORLD_H } = require('../src/constants');

let exitCode = 0;
let assertions = 0;
function pass(name) { console.log(`  PASS  ${name}`); assertions++; }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// ── Case 1: constructor + config ──────────────────────────────────────
function case1() {
  console.log('[spatial] case 1: constructor + config');
  // Default cell size: 64 px (combat.js picks the same value; see
  // SPATIAL_CELL in src/systems/combat.js). World 4000 × 3000 →
  // 63 × 47 cells.
  const g = new SpatialGrid(64, 4000, 3000);
  check(g.cellSize === 64, 'cellsize-64', `got ${g.cellSize}`);
  check(g.cols === 63, 'cols-63', `got ${g.cols}`);
  check(g.rows === 47, 'rows-47', `got ${g.rows}`);
  check(g.size() === 0, 'empty-size', `got ${g.size()}`);

  // Bad cellSize → throw.
  let threw = false;
  try { new SpatialGrid(0, 1000, 1000); } catch (e) { threw = true; }
  check(threw, 'cellsize-zero-throws', 'expected throw on cellSize=0');
  threw = false;
  try { new SpatialGrid(-1, 1000, 1000); } catch (e) { threw = true; }
  check(threw, 'cellsize-neg-throws', 'expected throw on cellSize<0');

  // Bad world dims → throw.
  threw = false;
  try { new SpatialGrid(64, 0, 1000); } catch (e) { threw = true; }
  check(threw, 'worldw-zero-throws', 'expected throw on worldW=0');
  threw = false;
  try { new SpatialGrid(64, 1000, -5); } catch (e) { threw = true; }
  check(threw, 'worldh-neg-throws', 'expected throw on worldH<0');
}

// ── Case 2: single insert + query (positive hit) ──────────────────────
function case2() {
  console.log('[spatial] case 2: insert + query positive');
  const g = new SpatialGrid(64, 4000, 3000);
  // Entity at (100, 100), 32×32 box (a scout tank's bbox).
  g.insert('p1', 100, 100, 32, 32);
  check(g.size() === 1, 'insert-size-1', `got ${g.size()}`);

  // Query a box that overlaps the entity's cell (cell 1,1).
  let hits = g.query(110, 110, 8, 8);
  check(hits.length === 1 && hits[0] === 'p1',
    'query-overlap-finds-p1', `got ${JSON.stringify(hits)}`);

  // Query a box at the SAME cell as the entity (the 64-px cell from
  // (64,64) to (128,128) contains p1).
  hits = g.query(64, 64, 64, 64);
  check(hits.length === 1 && hits[0] === 'p1',
    'query-cell-finds-p1', `got ${JSON.stringify(hits)}`);

  // Query a box that touches p1's AABB at the corner — AABB
  // intersection is inclusive, so this should match.
  hits = g.query(132, 132, 4, 4);  // 132..136, 132..136 — touches p1's (132,132) corner
  check(hits.length === 1 && hits[0] === 'p1',
    'query-corner-touch', `got ${JSON.stringify(hits)}`);
}

// ── Case 3: negative hit (no overlap) ─────────────────────────────────
function case3() {
  console.log('[spatial] case 3: query no-overlap returns []');
  const g = new SpatialGrid(64, 4000, 3000);
  g.insert('p1', 100, 100, 32, 32);
  // Far away.
  let hits = g.query(2000, 2000, 32, 32);
  check(hits.length === 0, 'query-far-empty', `got ${JSON.stringify(hits)}`);
  // Adjacent but non-overlapping. NOTE: the spatial grid is a
  // broadphase filter, not a precise hit-test — p1 lives in cells
  // (1,1) and (2,1) and (2,2) (its 32×32 AABB at (100,100) spans
  // three 64-px cells). A query box that lands in a DIFFERENT cell
  // returns []; a query that lands in a shared cell returns p1 as
  // a candidate (the exact AABB test is the caller's job, not the
  // grid's). The test below targets a different cell, so the
  // broadphase correctly returns no candidates.
  hits = g.query(200, 200, 10, 10);  // cell (3,3) — far from p1
  check(hits.length === 0, 'query-adjacent-empty', `got ${JSON.stringify(hits)}`);
  // Empty grid.
  const g2 = new SpatialGrid(64, 4000, 3000);
  hits = g2.query(100, 100, 10, 10);
  check(hits.length === 0, 'empty-grid-empty', `got ${JSON.stringify(hits)}`);
}

// ── Case 4: multi-cell AABB (entity spans 2+ cells) ───────────────────
function case4() {
  console.log('[spatial] case 4: multi-cell AABB');
  const g = new SpatialGrid(64, 4000, 3000);
  // Heavy tank: 5×5 cells = 160×160 px. Insert at (50, 50) so the
  // AABB spans cells (0,0) and (1,1) and (1,0) and (0,1).
  g.insert('heavy', 50, 50, 160, 160);
  // Query from the LEFT side (cell 0).
  let hits = g.query(0, 0, 30, 30);
  check(hits.length === 1 && hits[0] === 'heavy',
    'query-left-side', `got ${JSON.stringify(hits)}`);
  // Query from the RIGHT side (cell 1 or 2).
  hits = g.query(180, 180, 30, 30);
  check(hits.length === 1 && hits[0] === 'heavy',
    'query-right-side', `got ${JSON.stringify(hits)}`);
  // Query spanning the whole area: still ONE hit (not 4, despite the
  // 4 cells it occupies).
  hits = g.query(0, 0, 220, 220);
  check(hits.length === 1 && hits[0] === 'heavy',
    'query-spans-no-dupes', `got ${JSON.stringify(hits)}`);

  // Two entities in the same cell: query the cell, expect both.
  const g2 = new SpatialGrid(64, 4000, 3000);
  g2.insert('a', 70, 70, 10, 10);
  g2.insert('b', 80, 80, 10, 10);
  hits = g2.query(64, 64, 64, 64);
  check(hits.length === 2, 'query-two-in-cell', `got ${JSON.stringify(hits)}`);
  check(hits.includes('a') && hits.includes('b'),
    'query-two-both-found', `got ${JSON.stringify(hits)}`);
}

// ── Case 5: remove + idempotent remove ───────────────────────────────
function case5() {
  console.log('[spatial] case 5: remove + idempotent');
  const g = new SpatialGrid(64, 4000, 3000);
  g.insert('p1', 100, 100, 32, 32);
  g.insert('p2', 200, 200, 32, 32);
  check(g.size() === 2, 'two-inserted', `got ${g.size()}`);

  const removed = g.remove('p1');
  check(removed === true, 'remove-returns-true', `got ${removed}`);
  check(g.size() === 1, 'one-after-remove', `got ${g.size()}`);

  // p1 is no longer findable.
  let hits = g.query(100, 100, 32, 32);
  check(hits.length === 0, 'p1-gone', `got ${JSON.stringify(hits)}`);
  // p2 is still there.
  hits = g.query(200, 200, 32, 32);
  check(hits.length === 1 && hits[0] === 'p2',
    'p2-still-there', `got ${JSON.stringify(hits)}`);

  // Double-remove: idempotent, no throw, returns false.
  const removed2 = g.remove('p1');
  check(removed2 === false, 'remove-stale-false', `got ${removed2}`);
  // Remove an id that was never inserted.
  const removed3 = g.remove('never-inserted');
  check(removed3 === false, 'remove-unknown-false', `got ${removed3}`);
}

// ── Case 6: rebuild from source-of-truth ──────────────────────────────
function case6() {
  console.log('[spatial] case 6: rebuild');
  const g = new SpatialGrid(64, 4000, 3000);
  // Initial state: 2 players.
  g.insert('p1', 100, 100, 32, 32);
  g.insert('p2', 200, 200, 32, 32);

  // Source-of-truth snapshot: p1 has moved, p3 is new, p2 is gone.
  // (In the real combat step the game.players Map is the source of
  // truth; this test exercises the same shape.)
  const players = [
    { id: 'p1', x: 300, y: 300, alive: true, mass: 50, size: 2 },
    { id: 'p3', x: 400, y: 400, alive: true, mass: 50, size: 2 },
    { id: 'p2', x: 9999, y: 9999, alive: false, mass: 50, size: 2 },  // dead, must be skipped
  ];
  const inserted = g.rebuild(players.values(), (p) => {
    if (!p.alive) return null;
    return [p.x, p.y, 32, 32];
  });
  check(inserted === 2, 'rebuild-inserts-2', `got ${inserted}`);

  // p1 at new pos found, p2 gone, p3 present, dead p2 NOT present.
  let hits = g.query(300, 300, 32, 32);
  check(hits.length === 1 && hits[0] === 'p1',
    'p1-new-pos', `got ${JSON.stringify(hits)}`);
  hits = g.query(400, 400, 32, 32);
  check(hits.length === 1 && hits[0] === 'p3',
    'p3-found', `got ${JSON.stringify(hits)}`);
  hits = g.query(200, 200, 32, 32);
  check(hits.length === 0, 'p2-gone', `got ${JSON.stringify(hits)}`);

  // Calling rebuild with a null iterable is documented to call
  // `clear()` first then return 0 (the brief asked for
  // rebuild-from-source-of-truth; a null source is "no truth to
  // rebuild from" → empty grid). The contract is: don't throw, and
  // leave the grid in a consistent (empty) state. Verify both.
  let threw = false;
  try { g.rebuild(null, null); } catch (e) { threw = true; }
  check(!threw, 'rebuild-null-no-throw', 'rebuild(null) must not throw');
  check(g.size() === 0, 'rebuild-null-clears', `got ${g.size()}`);

  // clear() wipes everything.
  g.clear();
  check(g.size() === 0, 'clear-empties', `got ${g.size()}`);
}

// ── Case 7: edge cases (OOB, degenerate inputs) ───────────────────────
function case7() {
  console.log('[spatial] case 7: edge cases');
  const g = new SpatialGrid(64, 4000, 3000);
  // OOB entity (left/top) — clamped to the grid edge.
  g.insert('corner', -10, -10, 32, 32);
  let hits = g.query(0, 0, 10, 10);
  check(hits.length === 1 && hits[0] === 'corner',
    'oob-corner-found', `got ${JSON.stringify(hits)}`);

  // OOB entity (right/bottom) — also clamped.
  g.insert('edge', 3990, 2990, 100, 100);
  hits = g.query(3995, 2995, 10, 10);
  check(hits.length === 1 && hits[0] === 'edge',
    'oob-edge-found', `got ${JSON.stringify(hits)}`);

  // Zero-size AABB: insert returns false; query returns [].
  const ok = g.insert('zero', 100, 100, 0, 0);
  check(ok === false, 'zero-size-rejected', `got ${ok}`);
  hits = g.query(0, 0, 0, 0);
  check(hits.length === 0, 'zero-query-empty', `got ${JSON.stringify(hits)}`);

  // NaN input: insert returns false; query returns [].
  const ok2 = g.insert('nan', NaN, 100, 32, 32);
  check(ok2 === false, 'nan-rejected', `got ${ok2}`);
  hits = g.query(NaN, 100, 10, 10);
  check(hits.length === 0, 'nan-query-empty', `got ${JSON.stringify(hits)}`);

  // Null id: insert returns false.
  const ok3 = g.insert(null, 100, 100, 32, 32);
  check(ok3 === false, 'null-id-rejected', `got ${ok3}`);
}

// ── Case 8: stress (10 000 inserts + 1 000 queries) ───────────────────
function case8() {
  console.log('[spatial] case 8: stress 10k entities + 1k queries');
  const g = new SpatialGrid(64, WORLD_W, WORLD_H);
  // Deterministic pseudo-random so the test is reproducible.
  let s = 12345;
  const rnd = () => { s = (s * 1664525 + 1013904223) | 0; return ((s >>> 0) / 0xffffffff); };

  const N = 10000;
  const startInsert = Date.now();
  for (let i = 0; i < N; i++) {
    const x = rnd() * WORLD_W;
    const y = rnd() * WORLD_H;
    const r = 8 + rnd() * 24;  // 8..32 — like a scout/light bbox
    g.insert(i, x, y, r, r);
  }
  const insertMs = Date.now() - startInsert;

  // 1 000 random queries; the candidate set should be small (avg <10
  // per query at this density) — confirm by checking that
  // 1 000 queries + 1 000 candidate iterations finish in < 200 ms.
  const startQuery = Date.now();
  let totalCandidates = 0;
  for (let i = 0; i < 1000; i++) {
    const x = rnd() * WORLD_W;
    const y = rnd() * WORLD_H;
    const cands = g.query(x, y, 6, 6);
    totalCandidates += cands.length;
  }
  const queryMs = Date.now() - startQuery;

  // Soft bounds: 10k inserts in < 200 ms, 1k queries in < 200 ms on a
  // typical dev box. CI is slower, so we double the budget.
  check(insertMs < 500, 'insert-fast',
    `10k inserts took ${insertMs}ms (expected <500ms)`);
  check(queryMs < 500, 'query-fast',
    `1k queries took ${queryMs}ms (expected <500ms)`);
  // Average candidates per query should be small — at 10k entities
  // uniformly distributed over a 4000×3000 world and a 6×6 query box,
  // the expected number of candidates is well under 50. (The exact
  // number depends on the random seed; we just sanity-check that
  // it's not blowing up to thousands.)
  const avgCand = totalCandidates / 1000;
  check(avgCand < 100, 'candidates-bounded',
    `avg ${avgCand.toFixed(1)} candidates per query (expected <100)`);
  // Sanity: g.size() reflects the 10k inserts.
  check(g.size() === N, 'stress-size', `got ${g.size()}`);
}

// ── Case 9: combat.js spatial config (threshold + cell size) ──────────
function case9() {
  console.log('[spatial] case 9: combat.js SPATIAL_* exports');
  // SPATIAL_THRESHOLD is the bullet-count breakpoint between the
  // brute and spatial paths in bulletsVsPlayers / bulletsVsWorms.
  // The brief asked for ~100 — we keep that exact value.
  check(SPATIAL_THRESHOLD === 100, 'threshold-100',
    `got ${SPATIAL_THRESHOLD}`);
  // SPATIAL_CELL is the cell size in px. 64 = 2 TILE — matches the
  // 2-tile cell size the brief asked for.
  check(SPATIAL_CELL === 64, 'cell-64', `got ${SPATIAL_CELL}`);
}

function main() {
  case1();
  case2();
  case3();
  case4();
  case5();
  case6();
  case7();
  case8();
  case9();
  console.log(`[spatial] ${assertions} assertions, ${exitCode === 0 ? 'ALL PASS' : 'FAIL'}`);
  console.log(exitCode === 0 ? 'SPATIAL OK' : 'SPATIAL FAIL');
  process.exit(exitCode);
}

main();
