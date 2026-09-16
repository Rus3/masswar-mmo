// MassWar v0.6 — client prediction Worker tests.
// Pure-Node, no DOM, no real Worker. We require() the worker
// module directly to access `predictOne` (its CommonJS export)
// and import the Host via dynamic ES import so the file is
// exercised in the same way the browser would import it.
//
// Run with: `node tests/client_prediction.js`
// Exit 0 on PASS, 1 on FAIL.
//
// Coverage:
//   1. The pure function `predictOne` returns curr when prev is missing
//      (a brand-new player with no history).
//   2. The pure function clamps alpha to [0, 1] at both ends (dt<0 and dt>ms).
//   3. The pure function returns curr when snapshotAt is 0 (cold start).
//   4. The pure function returns currX/currY when currX/currY is non-finite.
//   5. The pure function returns 0,0 for null/undefined item.
//   6. The pure function lerps linearly at the snapshot midpoint.
//   7. The pure function matches the existing main-thread getDisplayX/Y
//      math exactly at the same inputs (no regression in the visible result).
//   8. PredictorHost (no Worker in Node) is in fallback mode and
//      `predictSync` returns the same result as `predictOne`.
//   9. `batchPredict` on the fallback host resolves to an array of
//      the right length with positions matching the inline math.
//  10. A snapshot stream of 60 frames at 60 Hz over 10 NPC players
//      produces 600 monotonic x deltas when every NPC moves +1 px/frame
//      (smoothness check — no NaN, no jitter, no null in the stream).
//  11. The host is safe to import in Node (no `Worker` global → no throw).

const path = require('path');
const { pathToFileURL } = require('url');
const { predictOne, SNAPSHOT_MS_DEFAULT } = require(path.join(__dirname, '..', 'public', 'js', 'workers', 'predictor.worker.js'));

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why || '(no reason)'); }
function approxEq(a, b, eps) { return Math.abs(a - b) <= (eps || 1e-9); }

// ── Case 1: missing prev → return curr ──────────────────────────
function case1() {
  console.log('[client_prediction] case 1: missing prev → curr');
  const r = predictOne({ prevX: NaN, prevY: NaN, currX: 100, currY: 50, snapshotAt: 1000, now: 1033, snapshotMs: 66.67 });
  check(r.x === 100 && r.y === 50, 'missing-prev-snapshots',
    `expected (100, 50), got (${r.x}, ${r.y})`);
}

// ── Case 2: alpha clamp at dt<0 and dt>ms ───────────────────────
function case2() {
  console.log('[client_prediction] case 2: alpha clamp');
  // dt < 0 → alpha=0 → result == prev
  const before = predictOne({ prevX: 0, prevY: 0, currX: 100, currY: 50, snapshotAt: 1000, now: 990, snapshotMs: 66.67 });
  check(before.x === 0 && before.y === 0, 'alpha-clamp-dt-negative',
    `expected (0, 0) at dt<0, got (${before.x}, ${before.y})`);
  // dt > ms → alpha=1 → result == curr
  const after = predictOne({ prevX: 0, prevY: 0, currX: 100, currY: 50, snapshotAt: 1000, now: 2000, snapshotMs: 66.67 });
  check(after.x === 100 && after.y === 50, 'alpha-clamp-dt-overflow',
    `expected (100, 50) at dt>ms, got (${after.x}, ${after.y})`);
}

// ── Case 3: cold start (snapshotAt <= 0) → curr ────────────────
function case3() {
  console.log('[client_prediction] case 3: cold start');
  const r = predictOne({ prevX: 0, prevY: 0, currX: 200, currY: 300, snapshotAt: 0, now: 1033, snapshotMs: 66.67 });
  check(r.x === 200 && r.y === 300, 'cold-start-no-interp',
    `expected (200, 300) on cold start, got (${r.x}, ${r.y})`);
  // Also check negative snapshotAt (defensive)
  const r2 = predictOne({ prevX: 0, prevY: 0, currX: 200, currY: 300, snapshotAt: -5, now: 1033, snapshotMs: 66.67 });
  check(r2.x === 200 && r2.y === 300, 'cold-start-negative-snapshotAt',
    `expected (200, 300) on negative snapshotAt, got (${r2.x}, ${r2.y})`);
}

// ── Case 4: non-finite curr → return curr or 0 ─────────────────
function case4() {
  console.log('[client_prediction] case 4: non-finite curr');
  // Both curr non-finite → (0, 0).
  const r1 = predictOne({ prevX: 50, prevY: 60, currX: NaN, currY: NaN, snapshotAt: 1000, now: 1033, snapshotMs: 66.67 });
  check(r1.x === 0 && r1.y === 0, 'non-finite-curr-zero',
    `expected (0, 0) for NaN curr, got (${r1.x}, ${r1.y})`);
  // Only one of curr/prev non-finite → fall back to the finite one.
  // Non-finite prev + finite curr → return curr (no lerp possible).
  const r2 = predictOne({ prevX: NaN, prevY: NaN, currX: 100, currY: 50, snapshotAt: 1000, now: 1033, snapshotMs: 66.67 });
  check(r2.x === 100 && r2.y === 50, 'non-finite-prev-finite-curr',
    `expected (100, 50) for NaN prev, got (${r2.x}, ${r2.y})`);
  // Infinity is also non-finite.
  const r3 = predictOne({ prevX: Infinity, prevY: -Infinity, currX: 200, currY: 300, snapshotAt: 1000, now: 1033, snapshotMs: 66.67 });
  check(r3.x === 200 && r3.y === 300, 'infinity-prev-treats-as-missing',
    `expected (200, 300) for Infinity prev, got (${r3.x}, ${r3.y})`);
}

// ── Case 5: null/undefined item → (0, 0) ───────────────────────
function case5() {
  console.log('[client_prediction] case 5: null/undefined item');
  const r1 = predictOne(null);
  check(r1.x === 0 && r1.y === 0, 'null-item-zero',
    `expected (0, 0) for null, got (${r1.x}, ${r1.y})`);
  const r2 = predictOne(undefined);
  check(r2.x === 0 && r2.y === 0, 'undefined-item-zero',
    `expected (0, 0) for undefined, got (${r2.x}, ${r2.y})`);
  const r3 = predictOne();
  check(r3.x === 0 && r3.y === 0, 'no-arg-zero',
    `expected (0, 0) for no arg, got (${r3.x}, ${r3.y})`);
}

// ── Case 6: linear lerp at midpoint ────────────────────────────
function case6() {
  console.log('[client_prediction] case 6: linear lerp at midpoint');
  // alpha=0.5 → midpoint of prev/curr
  const r = predictOne({ prevX: 0, prevY: 0, currX: 200, currY: 100, snapshotAt: 1000, now: 1033.335, snapshotMs: 66.67 });
  check(approxEq(r.x, 100, 1e-6) && approxEq(r.y, 50, 1e-6), 'midpoint-lerp',
    `expected ~(100, 50) at alpha=0.5, got (${r.x}, ${r.y})`);
  // alpha=0.25 → quarter way from prev to curr
  const r2 = predictOne({ prevX: 0, prevY: 0, currX: 200, currY: 100, snapshotAt: 1000, now: 1016.6675, snapshotMs: 66.67 });
  check(approxEq(r2.x, 50, 1e-3) && approxEq(r2.y, 25, 1e-3), 'quarter-lerp',
    `expected ~(50, 25) at alpha=0.25, got (${r2.x}, ${r2.y})`);
}

// ── Case 7: matches main-thread getDisplayX/Y math ─────────────
// Replicates the exact math in public/js/main.js:
//   const dt = performance.now() - (state.lastSnapshotAt || 0);
//   const alpha = Math.min(1, Math.max(0, dt / SNAPSHOT_MS));
//   return p._prev.x + (p.x - p._prev.x) * alpha;
function case7() {
  console.log('[client_prediction] case 7: matches main-thread math');
  const SNAPSHOT_MS = SNAPSHOT_MS_DEFAULT;  // 1000/15
  // Simulate the snapshot pipeline: _prev carries the last snapshot,
  // p.x/p.y carry the current, lastSnapshotAt is when the snapshot
  // arrived, now is the current frame time.
  const cases = [
    { prev: { x: 100, y: 200 }, curr: { x: 110, y: 205 }, snapshotAt: 1000, now: 1000, expectedX: 100, expectedY: 200 },
    { prev: { x: 100, y: 200 }, curr: { x: 110, y: 205 }, snapshotAt: 1000, now: 1033.335, expectedX: 105, expectedY: 202.5 },
    { prev: { x: 100, y: 200 }, curr: { x: 110, y: 205 }, snapshotAt: 1000, now: 1066.67, expectedX: 110, expectedY: 205 },
    { prev: { x: 100, y: 200 }, curr: { x: 110, y: 205 }, snapshotAt: 1000, now: 2000, expectedX: 110, expectedY: 205 },
    { prev: { x: 100, y: 200 }, curr: { x: 110, y: 205 }, snapshotAt: 1000, now: 500, expectedX: 100, expectedY: 200 },
  ];
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    const mainThreadDt = c.now - c.snapshotAt;
    const mainThreadAlpha = Math.min(1, Math.max(0, mainThreadDt / SNAPSHOT_MS));
    const mainThreadX = c.prev.x + (c.curr.x - c.prev.x) * mainThreadAlpha;
    const mainThreadY = c.prev.y + (c.curr.y - c.prev.y) * mainThreadAlpha;

    const worker = predictOne({
      prevX: c.prev.x, prevY: c.prev.y,
      currX: c.curr.x, currY: c.curr.y,
      snapshotAt: c.snapshotAt, now: c.now,
      snapshotMs: SNAPSHOT_MS,
    });
    check(approxEq(worker.x, mainThreadX, 1e-9) && approxEq(worker.y, mainThreadY, 1e-9),
      `matches-main-thread-case${i}`,
      `worker=(${worker.x},${worker.y}) main=(${mainThreadX},${mainThreadY})`);
  }
}

// ── Case 8: PredictorHost in Node → fallback mode ──────────────
async function case8() {
  console.log('[client_prediction] case 8: PredictorHost Node import');
  // Import via dynamic ES import — this exercises the same path
  // the browser uses (`import { PredictorHost } from './PredictorHost.js'`).
  // On Windows, ESM dynamic import needs a `file://` URL (Node 24
  // rejects bare `Z:\...` paths with ERR_UNSUPPORTED_ESM_URL_SCHEME).
  const hostPath = pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'workers', 'PredictorHost.js')).href;
  const mod = await import(hostPath);
  check(typeof mod.PredictorHost === 'function', 'host-class-exported',
    `expected PredictorHost class, got ${typeof mod.PredictorHost}`);
  check(typeof mod.inlinePredict === 'function', 'inline-predict-exported',
    `expected inlinePredict fn, got ${typeof mod.inlinePredict}`);
  check(typeof mod.SNAPSHOT_MS_DEFAULT === 'number', 'snapshot-ms-default-exported',
    `expected number, got ${typeof mod.SNAPSHOT_MS_DEFAULT}`);

  const host = new mod.PredictorHost();
  check(host.fallback === true, 'host-in-fallback-when-no-worker',
    `expected fallback=true in Node, got ${host.fallback}`);
  check(host.isWorker === false, 'host-isWorker-false-in-node',
    `expected isWorker=false in Node, got ${host.isWorker}`);

  // Sync path must match predictOne. Use the exact midpoint of
  // SNAPSHOT_MS_DEFAULT (1000/15 / 2) so the expected alpha=0.5
  // result is exact, not a rounding artefact of the test author.
  const exactMid = 1000 + (1000 / 15) / 2;
  const r = host.predictSync(0, 0, 100, 50, 1000, exactMid);
  check(approxEq(r.x, 50, 1e-9) && approxEq(r.y, 25, 1e-9), 'host-predictSync-matches-pure',
    `expected ~(50, 25), got (${r.x}, ${r.y})`);
}

// ── Case 9: batchPredict resolves to right length + right values
async function case9() {
  console.log('[client_prediction] case 9: batchPredict in fallback mode');
  const hostPath = pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'workers', 'PredictorHost.js')).href;
  const mod = await import(hostPath);
  const host = new mod.PredictorHost();
  const items = [
    { prevX: 0, prevY: 0, currX: 100, currY: 50, snapshotAt: 1000, now: 1000 + (1000 / 15) / 2 },
    { prevX: 0, prevY: 0, currX: 100, currY: 50, snapshotAt: 1000, now: 1066.67 },
    { prevX: 0, prevY: 0, currX: 100, currY: 50, snapshotAt: 1000, now: 500 },
    null,
  ];
  const results = await host.batchPredict(items);
  check(Array.isArray(results) && results.length === 4, 'batch-length',
    `expected length 4, got ${results && results.length}`);
  check(approxEq(results[0].x, 50, 1e-9) && approxEq(results[0].y, 25, 1e-9), 'batch-item0-midpoint',
    `expected item0 ~(50, 25), got (${results[0].x}, ${results[0].y})`);
  check(results[1].x === 100 && results[1].y === 50, 'batch-item1-clamped',
    `expected item1 (100, 50), got (${results[1].x}, ${results[1].y})`);
  check(results[2].x === 0 && results[2].y === 0, 'batch-item2-prev',
    `expected item2 (0, 0) at dt<0, got (${results[2].x}, ${results[2].y})`);
  check(results[3].x === 0 && results[3].y === 0, 'batch-item3-null',
    `expected item3 (0, 0) for null, got (${results[3].x}, ${results[3].y})`);
}

// ── Case 10: 60-frame smoothness simulation over 10 NPCs ───────
// Build a synthetic game state: 10 NPCs that "jump" +4 px every
// 4 frames (the server's 15 Hz snapshot cadence). Run a 60-frame
// render loop. Each frame, batch-predict all 10 NPCs. Verify:
//   - no NaN, no null, no negative position
//   - all positions are non-decreasing across the run
//   - per-frame x delta is bounded (no >2 px/frame spikes)
//   - all 10 NPCs are in lockstep (same shape, offset by start x)
//   - the host's stats counter records 0 failures
async function case10() {
  console.log('[client_prediction] case 10: 60-frame smoothness, 10 NPCs');
  const hostPath = pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'workers', 'PredictorHost.js')).href;
  const mod = await import(hostPath);
  const host = new mod.PredictorHost();

  const NPC_COUNT = 10;
  const FRAME_COUNT = 60;
  const FRAME_MS = 16.67;

  // Each NPC starts at x = i*10 with a "fresh" snapshot in hand
  // (prevX = currX = i*10, snapshotAt = startTime). The first
  // snapshot of the simulation arrives 4 frames in, at f=3. This
  // mirrors what `net.snapshot` does in the real client.
  const startTime = 1000;
  let snapshotAt = startTime;
  const npcs = [];
  for (let i = 0; i < NPC_COUNT; i++) {
    npcs.push({
      id: i,
      prevX: i * 10, prevY: 0,
      currX: i * 10, currY: 0,
    });
  }

  const positions = [];   // [frame][npc] = {x, y}
  for (let f = 0; f < FRAME_COUNT; f++) {
    const now = startTime + f * FRAME_MS;
    // Snapshot every 4 frames. The "server" reports each NPC's new
    // x as prevX + 4 (one frame of motion at 1 px/frame, batched
    // over 4 frames). currX is what the client last heard from the
    // server; the live world has moved on, but we don't model that
    // — the renderer only ever shows the snapshot-interpolated
    // value.
    if (f % 4 === 3) {
      for (const n of npcs) {
        n.prevX = n.currX;
        n.currX = n.prevX + 4;
      }
      snapshotAt = now;
    }
    const items = npcs.map((n) => ({
      prevX: n.prevX, prevY: n.prevY,
      currX: n.currX, currY: n.currY,
      snapshotAt, now,
    }));
    const results = await host.batchPredict(items);
    positions.push(results);
  }

  // 1. No NaN, no null, no negative x.
  let badCount = 0;
  for (let f = 0; f < FRAME_COUNT; f++) {
    if (!positions[f] || positions[f].length !== NPC_COUNT) { badCount++; continue; }
    for (let n = 0; n < NPC_COUNT; n++) {
      const p = positions[f][n];
      if (!p || !isFinite(p.x) || !isFinite(p.y) || p.x < 0 || p.y < 0) badCount++;
    }
  }
  check(badCount === 0, '60x10-no-nan-no-null-no-neg',
    `expected 0 bad positions, got ${badCount}`);

  // 2. Non-decreasing x for every NPC (no backward jumps).
  //    At the snapshot frame the position resets to prevX (= old
  //    currX); old currX ≤ new currX so the trajectory is
  //    non-decreasing across the whole run.
  let nonDecrOk = true;
  for (let n = 0; n < NPC_COUNT; n++) {
    for (let f = 1; f < FRAME_COUNT; f++) {
      if (positions[f][n].x < positions[f-1][n].x) { nonDecrOk = false; break; }
    }
    if (!nonDecrOk) break;
  }
  check(nonDecrOk, 'all-npcs-non-decreasing-x',
    `some NPC's x decreased across frames`);

  // 3. Per-frame x delta is bounded. The renderer can never
  //    display a >4 px jump in a single frame (that's the
  //    snapshot window). Allow up to 2 px/frame to be safe.
  let maxDelta = 0;
  for (let n = 0; n < NPC_COUNT; n++) {
    for (let f = 1; f < FRAME_COUNT; f++) {
      const d = positions[f][n].x - positions[f-1][n].x;
      if (d > maxDelta) maxDelta = d;
    }
  }
  check(maxDelta <= 2, 'max-delta-bounded',
    `expected max delta ≤ 2 px/frame, got ${maxDelta.toFixed(4)}`);

  // 4. Total x advance for NPC 0 over 60 frames should be ~56 px
  //    (14 snapshot jumps × 4 px = 56; the 15th snapshot hasn't
  //    been "drawn" yet at f=59 because alpha=0 there). Allow
  //    1 px tolerance for float drift.
  const finalX = positions[FRAME_COUNT - 1][0].x;
  check(approxEq(finalX, 56, 1), 'npc0-final-x-near-56',
    `expected final x ~56, got ${finalX}`);

  // 5. All 10 NPCs are interpolated in lockstep (same shape, just
  //    offset by their starting x). At f=59, each NPC's x should
  //    be roughly n*10 + 56.
  let lockstepOk = true;
  for (let n = 0; n < NPC_COUNT; n++) {
    if (!approxEq(positions[FRAME_COUNT-1][n].x, n * 10 + 56, 1)) {
      lockstepOk = false;
      // eslint-disable-next-line no-console
      console.error(`    npc${n}: expected ~${n*10+56}, got ${positions[FRAME_COUNT-1][n].x}`);
    }
  }
  check(lockstepOk, 'all-npcs-lockstep-final-x',
    `some NPC's final x diverged from the n*10+56 expectation`);

  // 6. Stats: 60 batches in fallback mode should all complete
  //    with zero failures.
  const s = host.stats();
  check(s.failed === 0, 'host-stats-no-failures',
    `expected 0 failures, got ${s.failed}`);
}

// ── Case 11: import the host in Node doesn't throw ──────────────
async function case11() {
  console.log('[client_prediction] case 11: Node import safety');
  // The acceptance criterion is literally
  //   node -e "import('./public/js/workers/PredictorHost.js')"
  // which must not throw. We've already imported it in case8/9/10
  // successfully, so this is a no-throw assertion via a fresh import.
  const hostPath = pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'workers', 'PredictorHost.js')).href;
  let ok = true;
  try {
    await import(hostPath);
  } catch (e) {
    ok = false;
    // eslint-disable-next-line no-console
    console.error('  import error:', e && e.message);
  }
  check(ok, 'predictor-host-node-import-no-throw', 'import threw');
}

async function main() {
  case1();
  case2();
  case3();
  case4();
  case5();
  case6();
  case7();
  await case8();
  await case9();
  await case10();
  await case11();
  console.log(exitCode === 0 ? 'CLIENT_PREDICTION OK' : 'CLIENT_PREDICTION FAIL');
  process.exit(exitCode);
}

main();
