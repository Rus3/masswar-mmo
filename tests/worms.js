// MassWar — Phase 8 worm tests (TZ v0.6 §9).
//
// Pure-CommonJS, no network. Mirrors the style of tests/bots_v2.js
// and tests/death.js — pass/fail assertions, exit 0 on PASS, plain
// Node, no test framework.
//
// Coverage (15 cases / 19 assertions):
//   1. spawn(3, world) creates 3 worms, all on sand (in-map OR OOB —
//      pre19 made spawn always OOB, so case 1-3 still passes via
//      isSandCell returning true for OOB cells)
//   2. no worm is on a building / tank / water / ground (tile=0)
//   3. spawn count respects available sand cells
//   4. tick with no tanks → lastTarget === null
//   5. tick with 1 tank in 10 cells → lastTarget === thatPlayer
//   6. tick with tank in 20 cells (out of 15) → lastTarget === null
//   7. tick with tank in 2 cells → collision → alive=false, killsThisCycle++
//   8. tick no collision → tank alive=true, killsThisCycle=0
//   9. tick drop: now >= nextDropAt && killsThisCycle > 0 → coins, timer reset
//  10. tick no-drop: now < nextDropAt → no coins, timer unchanged
//  11. tick no-drop no-kills: killsThisCycle === 0 → no coins (lazy worm)
//  12. sand boundary: worm does NOT step onto land tile (tile=0)
//  13. v0.3.0-pre19: bullets HIT worms. One scout bullet (~40 dmg) on
//      a 500-HP worm reduces w.hp below WORM_HP but doesn't kill.
//      Eight heavy bullets (~70 dmg each = 560 total) kill a 500-HP
//      worm and remove it from the map.
//  14. snapshot: game.buildSnapshot() contains worms array with fields
//  15. v0.3.0-pre19: spawn places ALL worms OOB (outside the 125×93
//      hard-ground zone). The in-map sand pool is reserved for tank play.

const {
  TILE, GRID, TILES_X, TILES_Y,
  WORM_HP, WORM_SIZE_CELLS, WORM_RADIUS_PX, WORM_HIT_RADIUS_PX,
  WORM_DROP_AMOUNT, WORM_DROP_COOLDOWN_MS, WORM_DEATH_DROP,
  WORM_DAMAGE_SOURCE, TILE_SAND,
  WORM_DETECTION_RADIUS_CELLS,
  WORM_TARGET_SWITCH_INTERVAL_MS,
  COIN_DENOMS,
} = require('../src/constants');
const { buildInitialMap, applySandLayer, isSandCell, findCellsByType } = require('../src/world');
const { Game } = require('../src/game');
const { makePlayer } = require('../src/player');
const { WormManager, makeWorm } = require('../src/worm');
const { bulletsVsPlayers, bulletsVsWorms, stepBullets } = require('../src/systems/combat');
const { makeBullet } = require('../src/bullet');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// ── Helpers ──────────────────────────────────────────────────────────

// Build a tiny controlled map with a small sand patch in the middle.
// This gives us a deterministic layout for sand-boundary tests (case
// 12) without depending on the seed=42 procedural distribution.
function makeSandPatchMap() {
  // v0.3.0-pre33: sparse Map<idx, value>. Only the sand cells in
  // (5,5)..(10,10) are stored (36 entries); every other cell is
  // "empty" via missing key. Downstream code reads via .get(idx) ||
  // 0 or .has(idx), exactly as in production.
  const tiles = new Map();
  const bhp = new Map();
  // Sand patch from (5,5) to (10,10).
  for (let y = 5; y <= 10; y++) {
    for (let x = 5; x <= 10; x++) {
      tiles.set(y * TILES_X + x, TILE_SAND);
    }
  }
  return { tiles, bhp, bases: [] };
}

// Build a fake "Game" with a static map and minimal collections. The
// worm AI tick + combat step both read from game.worms, game.players,
// game.bullets, game.items, game.emitEvent, game.killPlayer, etc.
function makeFakeGame(staticMap) {
  return {
    staticMap,
    players: new Map(),
    items: [],
    bullets: [],
    walls: [],
    buildings: [],
    worms: new WormManager(),
    stats: { tickCount: 0, bulletHits: 0, kills: 0, builds: 0 },
    _events: [],
    emitEvent(ev) { (this._events = this._events || []).push(ev); },
    drainEvents() { const e = this._events || []; this._events = []; return e; },
    killPlayer(p, killer) {
      // Stub: just mark dead. Full killPlayer is in src/game.js
      // and we don't want to re-implement the 70/30 drop here.
      p.alive = false;
      p.deaths = (p.deaths || 0) + 1;
    },
  };
}

// Snap a player to a (gridX, gridY) cell. Mirrors the bots_v2 helper.
function snapPlayer(p, gx, gy) {
  p.gridX = gx; p.gridY = gy;
  p.px = gx * GRID + (p.size * GRID) / 2;
  p.py = gy * GRID + (p.size * GRID) / 2;
  p.x = p.px; p.y = p.py;
  p.vx = 0; p.vy = 0;
}

// ── Case 1-3: spawn ─────────────────────────────────────────────────
function caseSpawn() {
  console.log('[worms] case 1-3: spawn (OOB-only at SAND_FRACTION=0)');
  const world = buildInitialMap(42);
  applySandLayer(world, 42);
  // v0.3.0-pre27: SAND_FRACTION=0 → no in-map sand. The pre27
  // "spawn-sand-available" check (`sandCells.length >= 3`) is
  // removed — the in-map pool is empty, but spawn() falls back to
  // the OOB infinite-sand plane (see src/world.js#pickRandomSandCell
  // + the angle/distance sampler), so the spawn still places all 3
  // worms. We sanity-check the empty in-map pool below.
  const sandCells = findCellsByType(world, TILE_SAND);
  check(sandCells.length === 0, 'spawn-no-in-map-sand-at-pre27',
    `expected 0 in-map sand cells at SAND_FRACTION=0, got ${sandCells.length}`);
  const g = makeFakeGame(world);

  // (1) spawn(3) creates 3 worms (via OOB fallback).
  const placed = g.worms.spawn(3, world, [], g.players);
  check(placed === 3, 'spawn-3',
    `expected 3 worms placed, got ${placed}`);
  check(g.worms.worms.size === 3, 'spawn-map-3',
    `expected worms map size 3, got ${g.worms.worms.size}`);

  // (2) no worm is on water/ground/building/tank. All worms must be
  //     on a sand cell (OOB cells are sand by isSandCell's
  //     pre14 definition).
  let allOnSand = true;
  for (const w of g.worms.worms.values()) {
    const tx = Math.floor(w.x / TILE);
    const ty = Math.floor(w.y / TILE);
    if (!isSandCell(world, tx, ty)) {
      allOnSand = false;
      break;
    }
  }
  check(allOnSand, 'spawn-all-on-sand', 'a worm was spawned off-sand');

  // (3) replaced the pre27 `sandCells.length >= 3` with the explicit
  //     SAND_FRACTION=0 sanity check above. Worms come from the OOB
  //     plane, not the (now empty) in-map pool.

  // (3b) spawn(0) returns 0
  const g0 = makeFakeGame(world);
  const placed0 = g0.worms.spawn(0, world, [], g0.players);
  check(placed0 === 0, 'spawn-0-returns-0',
    `expected 0, got ${placed0}`);
}

// ── Case 4-6: target pick ───────────────────────────────────────────
function caseTargetPick() {
  console.log('[worms] case 4-6: target pick');

  // (4) no tanks → lastTarget null after 500 ms.
  const g = makeFakeGame(makeSandPatchMap());
  g.worms.worms.set(1, makeWorm(7 * TILE + TILE/2, 7 * TILE + TILE/2));
  const now1 = 1000;
  g.worms.tick(g, 0.033, now1 + WORM_TARGET_SWITCH_INTERVAL_MS + 10);
  const w1 = g.worms.worms.get(1);
  check(w1.lastTargetId === null, 'no-tanks-no-target',
    `got lastTargetId=${w1.lastTargetId}`);

  // (5) tank in 10 cells (320 px) → target picked.
  const g2 = makeFakeGame(makeSandPatchMap());
  const p2 = makePlayer('Tank5', null);
  snapPlayer(p2, 17, 7);  // 10 cells east of worm at (7,7)
  g2.players.set(p2.id, p2);
  g2.worms.worms.set(2, makeWorm(7 * TILE + TILE/2, 7 * TILE + TILE/2));
  g2.worms.tick(g2, 0.033, now1 + WORM_TARGET_SWITCH_INTERVAL_MS + 10);
  const w2 = g2.worms.worms.get(2);
  check(w2.lastTargetId === p2.id, 'tank-10cells-picked',
    `got lastTargetId=${w2.lastTargetId}, expected ${p2.id}`);

  // (6) tank in 20 cells (640 px) — out of 15-cell range → null.
  const g3 = makeFakeGame(makeSandPatchMap());
  const p3 = makePlayer('Tank6', null);
  snapPlayer(p3, 27, 7);  // 20 cells east
  g3.players.set(p3.id, p3);
  g3.worms.worms.set(3, makeWorm(7 * TILE + TILE/2, 7 * TILE + TILE/2));
  g3.worms.tick(g3, 0.033, now1 + WORM_TARGET_SWITCH_INTERVAL_MS + 10);
  const w3 = g3.worms.worms.get(3);
  check(w3.lastTargetId === null, 'tank-20cells-out-of-range',
    `got lastTargetId=${w3.lastTargetId}`);
}

// ── Case 7-8: contact kill + no-collision ───────────────────────────
function caseContact() {
  console.log('[worms] case 7-8: contact kill + no-collision');

  // (7) tank in 2 cells → collision → alive=false, killsThisCycle=1
  const g = makeFakeGame(makeSandPatchMap());
  const p = makePlayer('Tank7', null);
  // Put the tank on the same sand patch. The worm at (8,7) and the
  // tank at (10,7) are 2 cells = 64 px apart — well within the
  // 4-cell (worm) + 2-cell (tank) = 6 cell contact threshold when
  // divided by 2 = 3 cells = 96 px.
  snapPlayer(p, 10, 7);
  g.players.set(p.id, p);
  g.worms.worms.set(7, makeWorm(8 * TILE + TILE/2, 7 * TILE + TILE/2));
  g.worms.tick(g, 0.033, Date.now() + WORM_TARGET_SWITCH_INTERVAL_MS + 10);
  const w = g.worms.worms.get(7);
  check(p.alive === false, 'tank-2cells-killed',
    `p.alive=${p.alive}, expected false`);
  check(p.deathReason === WORM_DAMAGE_SOURCE, 'tank-2cells-reason',
    `p.deathReason=${p.deathReason}, expected '${WORM_DAMAGE_SOURCE}'`);
  check(w.killsThisCycle === 1, 'tank-2cells-kill-counter',
    `killsThisCycle=${w.killsThisCycle}, expected 1`);

  // (8) no collision (tank 5 cells away) → tank alive, counter=0
  const g2 = makeFakeGame(makeSandPatchMap());
  const p2 = makePlayer('Tank8', null);
  snapPlayer(p2, 12, 7);  // 4 cells east of worm at (8,7)
  g2.players.set(p2.id, p2);
  g2.worms.worms.set(8, makeWorm(8 * TILE + TILE/2, 7 * TILE + TILE/2));
  // Step a few times so the worm has a chance to close the gap.
  for (let i = 0; i < 5; i++) {
    g2.worms.tick(g2, 0.1, Date.now() + (i + 1) * 100);
  }
  // With the worm's 4 cells/sec, after 0.5s it's moved 2 cells, putting
  // it at (10,7) — 2 cells from the tank at (12,7) = 64 px. With the
  // contact threshold = (4+2)/2 = 3 cells = 96 px, the worm DID eat
  // the tank. To make this case 8 assert no-collision, push the tank
  // out further. Use (13, 7) instead = 5 cells = 160 px, which is
  // well outside the 96 px contact range.
  const p3 = makePlayer('Tank8b', null);
  snapPlayer(p3, 13, 7);
  g2.players.set(p3.id, p3);
  g2.worms.worms.get(8).x = 8 * TILE + TILE/2;
  g2.worms.worms.get(8).y = 7 * TILE + TILE/2;
  g2.worms.worms.get(8).lastTargetId = null;
  for (let i = 0; i < 5; i++) {
    g2.worms.tick(g2, 0.1, Date.now() + (i + 1) * 100);
  }
  check(p3.alive === true, 'tank-5cells-not-killed',
    `p3.alive=${p3.alive}, expected true`);
  check(g2.worms.worms.get(8).killsThisCycle === 0, 'tank-5cells-no-kill-counter',
    `killsThisCycle=${g2.worms.worms.get(8).killsThisCycle}, expected 0`);
}

// ── Case 9-11: drop cycle ───────────────────────────────────────────
function caseDrop() {
  console.log('[worms] case 9-11: drop cycle');

  // (9) now >= nextDropAt && killsThisCycle > 0 → coins dropped,
  //     timer reset, counter cleared.
  const g = makeFakeGame(makeSandPatchMap());
  const w = makeWorm(7 * TILE + TILE/2, 7 * TILE + TILE/2);
  w.killsThisCycle = 2;
  w.nextDropAt = 1000;  // 1 second after "now=2000"
  g.worms.worms.set(9, w);
  const beforeCount = g.items.length;
  g.worms.tick(g, 0.033, 2000);
  // tick() runs drop only if `now >= nextDropAt` AND killsThisCycle > 0.
  // 2000 >= 1000 && 2 > 0 → drop fires.
  check(g.items.length > beforeCount, 'drop-with-kills-adds-coins',
    `items count ${g.items.length} not > ${beforeCount}`);
  const totalDropped = g.items.slice(beforeCount).reduce((s, c) => s + c.denom, 0);
  check(totalDropped >= WORM_DROP_AMOUNT, 'drop-with-kills-30k',
    `total dropped ${totalDropped}, expected >= ${WORM_DROP_AMOUNT}`);
  check(w.killsThisCycle === 0, 'drop-resets-kills',
    `killsThisCycle=${w.killsThisCycle}, expected 0`);
  check(w.nextDropAt > 2000, 'drop-resets-timer',
    `nextDropAt=${w.nextDropAt}, expected > 2000`);

  // (10) now < nextDropAt → no drop, timer unchanged.
  const g2 = makeFakeGame(makeSandPatchMap());
  const w2 = makeWorm(7 * TILE + TILE/2, 7 * TILE + TILE/2);
  w2.killsThisCycle = 5;
  w2.nextDropAt = 10000;  // far in the future
  g2.worms.worms.set(10, w2);
  const before2 = g2.items.length;
  g2.worms.tick(g2, 0.033, 5000);
  check(g2.items.length === before2, 'no-drop-cooldown-active',
    `items count ${g2.items.length} != ${before2}`);
  check(w2.killsThisCycle === 5, 'no-drop-kills-untouched',
    `killsThisCycle=${w2.killsThisCycle}, expected 5`);
  check(w2.nextDropAt === 10000, 'no-drop-timer-untouched',
    `nextDropAt=${w2.nextDropAt}, expected 10000`);

  // (11) killsThisCycle === 0 → no drop (lazy worm).
  const g3 = makeFakeGame(makeSandPatchMap());
  const w3 = makeWorm(7 * TILE + TILE/2, 7 * TILE + TILE/2);
  w3.killsThisCycle = 0;
  w3.nextDropAt = 0;  // first window: would fire if kills > 0
  g3.worms.worms.set(11, w3);
  const before3 = g3.items.length;
  g3.worms.tick(g3, 0.033, 2000);
  check(g3.items.length === before3, 'no-drop-no-kills',
    `items count ${g3.items.length} != ${before3}`);
  check(w3.killsThisCycle === 0, 'no-drop-no-kills-counter',
    `killsThisCycle=${w3.killsThisCycle}, expected 0`);
}

// ── Case 12: sand boundary ──────────────────────────────────────────
function caseSandBoundary() {
  console.log('[worms] case 12: sand boundary clamp');
  // Worm in the middle of a 5×5 sand patch. Drive it east for 10
  // cells; it should stop at the sand boundary (cell 10 is the last
  // sand column; cell 11 is tile=0/land).
  const world = makeSandPatchMap();
  const g = makeFakeGame(world);
  const w = makeWorm(7 * TILE + TILE/2, 7 * TILE + TILE/2);  // center of patch
  g.worms.worms.set(12, w);
  // Add a target east of the sand patch so the worm chases east.
  // Place the target on the land cell so the worm tries to chase it
  // but the sand clamp blocks the move.
  const target = makePlayer('Beyond', null);
  // (15, 7) is well outside the sand patch.
  snapPlayer(target, 15, 7);
  g.players.set(target.id, target);
  // Pre-set lastTargetId so the worm chases on the first tick.
  w.lastTargetId = target.id;
  w.lastTargetSwitchMs = 0;
  // Step a lot of ticks. dt=0.1 → 4 cells/s × 0.1 = 0.4 cells per
  // tick. After 100 ticks (10 s) the worm would have moved 40 cells
  // — way more than enough to reach the sand edge.
  for (let i = 0; i < 100; i++) {
    g.worms.tick(g, 0.1, (i + 1) * 100);
    // The worm's lastTargetId gets cleared on the first kill, but
    // since the target is far away there's no kill. Re-set the
    // lastTargetId and lastTargetSwitchMs so the chase continues.
    w.lastTargetId = target.id;
    w.lastTargetSwitchMs = (i + 1) * 100;
  }
  // After all that, the worm must still be on a sand cell.
  const tx = Math.floor(w.x / TILE);
  const ty = Math.floor(w.y / TILE);
  check(isSandCell(world, tx, ty), 'sand-boundary-stays-on-sand',
    `worm at (${tx}, ${ty}) is not on sand`);
  // The worm's x should be at most 1 cell into the sand from the
  // east edge (cell 10). Allow a bit of slack: tx <= 10.
  check(tx <= 10, 'sand-boundary-not-past-east-edge',
    `worm tx=${tx} > 10 (sand patch ends at x=10)`);
}

// ── Case 13: v0.3.0-pre19 — bullets HIT worms (was "bullet immunity" pre8) ─
function caseBulletDamage() {
  console.log('[worms] case 13: bullet damage (pre19 hittable)');
  // (13a) One scout bullet (~40 dmg) on a 500-HP worm reduces w.hp
  //       below WORM_HP but doesn't kill. The worm stays in the map.
  {
    const world = makeSandPatchMap();
    // Widen the sand patch.
    for (let y = 45; y <= 55; y++) {
      for (let x = 45; x <= 55; x++) {
        world.tiles.set(y * TILES_X + x, TILE_SAND);
      }
    }
    const g = makeFakeGame(world);
    const w = makeWorm(50 * TILE + TILE/2, 50 * TILE + TILE/2);
    // Register under the worm's own id — killWorm looks the worm up
    // by w.id, not by a caller-supplied key. (Cases 7-8 use arbitrary
    // keys because they never call killWorm; we don't have that
    // luxury here.)
    g.worms.worms.set(w.id, w);
    // Bullet 10 cells west of the worm, moving east. dmg=40 (scout
    // base). hp=100 (test artifact — the bullet pierces walls), so
    // the worm takes the hit but the bullet doesn't die on it. We
    // only assert the worm took damage, not the bullet's fate.
    const b = makeBullet(
      { id: -1, color: '#fff' },
      40 * TILE + TILE/2, 50 * TILE + TILE/2, 0, 40, 100, 1000
    );
    b.owner = -1;  // shape-bullet owner; doesn't count toward stats.kills
    g.bullets.push(b);
    // Run enough ticks to let the bullet cover ~320 px.
    // BULLET_SPEED=520 px/s × 0.1 s = 52 px/tick; 320 / 52 ≈ 6.2 ticks.
    for (let i = 0; i < 20; i++) {
      stepBullets(g, 0.1);
      bulletsVsPlayers(g);
      bulletsVsWorms(g);
    }
    // The worm must have taken damage.
    check(w.hp < WORM_HP, 'bullet-damage-worm-took-damage',
      `worm.hp=${w.hp}, expected < ${WORM_HP}`);
    // One scout bullet (~40 dmg) on 500 HP must NOT kill the worm.
    check(w.hp > 0, 'bullet-damage-worm-survives-scout',
      `worm.hp=${w.hp}, expected > 0 (one scout bullet ~= 40 dmg vs 500 HP)`);
    // The worm is still in the manager's map.
    check(g.worms.worms.has(13), 'bullet-damage-worm-still-alive',
      `worm 13 was removed from the map (hp=${w.hp})`);
  }
  // (13b) Eight heavy bullets (~70 dmg each = 560 total) on a 500-HP
  //       worm kill it. Verify the worm is removed from the map and
  //       a WORM_DEATH event was emitted with the killing player id.
  {
    const world = makeSandPatchMap();
    for (let y = 45; y <= 55; y++) {
      for (let x = 45; x <= 55; x++) {
        world.tiles.set(y * TILES_X + x, TILE_SAND);
      }
    }
    const g = makeFakeGame(world);
    const w = makeWorm(50 * TILE + TILE/2, 50 * TILE + TILE/2);
    g.worms.worms.set(w.id, w);
    // Place 8 heavy bullets (dmg=70) in a ring around the worm. Each
    // bullet points TOWARD the worm so it converges in a few ticks.
    // hp=1 (one pierce) so each bullet dies on its single contact —
    // we don't want a single bullet to deliver multiple damage
    // events. Make each one a separate hit. Use owner = a real
    // player id (so game.stats.kills increments on death).
    const fakePlayerId = 999;
    g.players.set(fakePlayerId, {
      id: fakePlayerId, alive: true, name: 'Killer13', bot: false,
    });
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      // Start 100 px from the worm (just outside WORM_HIT_RADIUS_PX
      // ≈ 70 px), aim inward.
      const bx = w.x + Math.cos(angle) * 100;
      const by = w.y + Math.sin(angle) * 100;
      const b = makeBullet(
        { id: fakePlayerId, color: '#fff' },
        bx, by, angle + Math.PI, 70, 1, 1000
      );
      b.owner = fakePlayerId;
      g.bullets.push(b);
    }
    // Step until the bullets converge. 100 px → 30 px (WORM_HIT_RADIUS)
    // is 70 px at 52 px/tick = ~2 ticks. Run plenty to be safe.
    for (let i = 0; i < 10; i++) {
      stepBullets(g, 0.1);
      bulletsVsPlayers(g);
      bulletsVsWorms(g);
      // If the worm was killed, the map is now empty — early exit.
      if (g.worms.worms.size === 0) break;
    }
    // The worm should be dead.
    check(g.worms.worms.size === 0, 'heavy-bullets-kill-worm',
      `expected worms map size 0, got ${g.worms.worms.size}`);
    // A WORM_DEATH event was emitted with the killer's id.
    const events = g.drainEvents ? g.drainEvents() : (g._events || []);
    const deathEv = events.find(e => e.t === 'worm_death');
    check(!!deathEv, 'heavy-bullets-emit-worm-death-event',
      `no WORM_DEATH event in ${events.length} events`);
    if (deathEv) {
      check(deathEv.killerId === fakePlayerId, 'heavy-bullets-death-carries-killer',
        `WORM_DEATH.killerId=${deathEv.killerId}, expected ${fakePlayerId}`);
    }
    // Stats.kills incremented by 1 (single worm killed by a real player).
    check(g.stats.kills === 1, 'heavy-bullets-stats-kills-bumped',
      `game.stats.kills=${g.stats.kills}, expected 1`);
    // A coin pile was dropped.
    const totalCoins = g.items.reduce((s, c) => s + (c.denom || 0), 0);
    check(totalCoins >= WORM_DEATH_DROP, 'heavy-bullets-coins-dropped',
      `dropped ${totalCoins} coins, expected >= ${WORM_DEATH_DROP}`);
  }
  // (13c) Shape bullets (b.owner === -1) kill the worm but DON'T
  //       increment stats.kills. The death event still fires (so
  //       the client sees the death), but the shape-bullet is not
  //       a "player kill" by the spec.
  {
    const world = makeSandPatchMap();
    for (let y = 45; y <= 55; y++) {
      for (let x = 45; x <= 55; x++) {
        world.tiles.set(y * TILES_X + x, TILE_SAND);
      }
    }
    const g = makeFakeGame(world);
    const w = makeWorm(50 * TILE + TILE/2, 50 * TILE + TILE/2);
    g.worms.worms.set(w.id, w);
    // One thorium-tier bullet (dmg=700) to one-shot the worm. owner=-1
    // → shape bullet. game.players is empty (no real shooter).
    const b = makeBullet(
      { id: -1, color: '#fff' },
      w.x - 100, w.y, 0, 700, 1, 1000
    );
    b.owner = -1;
    g.bullets.push(b);
    for (let i = 0; i < 10; i++) {
      stepBullets(g, 0.1);
      bulletsVsWorms(g);
    }
    check(g.worms.worms.size === 0, 'shape-bullet-kills-worm',
      `expected worms map size 0, got ${g.worms.worms.size}`);
    check(g.stats.kills === 0, 'shape-bullet-no-stats-kills',
      `game.stats.kills=${g.stats.kills}, expected 0 (owner === -1)`);
  }
}

// ── Case 14: snapshot ───────────────────────────────────────────────
function caseSnapshot() {
  console.log('[worms] case 14: snapshot integration');
  // Spin up a real Game and verify buildSnapshot includes a worms
  // array with the expected field shape.
  const g = new Game({});
  g.init();
  // Re-apply sand + spawn (init already did this, but we want to be
  // explicit about the post-init state).
  g.rebuildGrid();
  // init() already calls spawnWorms(3). Verify.
  const snap = g.buildSnapshot();
  check(Array.isArray(snap.worms), 'snap-worms-array',
    `snap.worms=${typeof snap.worms}`);
  check(snap.worms.length > 0, 'snap-worms-nonempty',
    `snap.worms.length=${snap.worms.length}`);
  // Field check on the first worm.
  const w0 = snap.worms[0];
  const required = ['id', 'x', 'y', 'size', 'hp', 'killsThisCycle', 'nextDropAt'];
  let allFields = true;
  for (const f of required) {
    if (w0[f] === undefined) { allFields = false; break; }
  }
  check(allFields, 'snap-worm-fields', `missing fields on ${JSON.stringify(w0)}`);
  check(w0.hp === WORM_HP, 'snap-worm-hp-max',
    `snap worm hp=${w0.hp}, expected ${WORM_HP}`);
  check(w0.size === WORM_SIZE_CELLS, 'snap-worm-size',
    `snap worm size=${w0.size}, expected ${WORM_SIZE_CELLS}`);
}

// ── Case 15: v0.3.0-pre19 — spawn places worms only in the OOB desert ─
function caseSpawnOutsideOnly() {
  console.log('[worms] case 15: spawn outsideOnly (OOB desert)');
  const world = buildInitialMap(42);
  applySandLayer(world, 42);
  const g = makeFakeGame(world);
  // spawn(3) should now place 3 worms, all OUTSIDE [0, TILES_X) x
  // [0, TILES_Y). The in-map sand pool is reserved for tank play.
  const placed = g.worms.spawn(3, world, [], g.players);
  check(placed === 3, 'spawn-outsideonly-3',
    `expected 3 worms placed, got ${placed}`);
  check(g.worms.worms.size === 3, 'spawn-outsideonly-map-3',
    `expected worms map size 3, got ${g.worms.worms.size}`);
  // Every worm must be in the OOB desert (tx or ty outside the
  // hard-ground zone).
  let allOob = true;
  let oobCount = 0;
  for (const w of g.worms.worms.values()) {
    const tx = Math.floor(w.x / TILE);
    const ty = Math.floor(w.y / TILE);
    if (tx < 0 || ty < 0 || tx >= TILES_X || ty >= TILES_Y) oobCount++;
    else { allOob = false; break; }
  }
  check(allOob, 'spawn-outsideonly-all-oob',
    `at least one worm was spawned inside the hard-ground zone (oob=${oobCount}/3)`);
  // Sanity: all worms still satisfy isSandCell (OOB cells are sand by
  // the post-pre14 definition). This is the same predicate the pre19
  // in-map cases use, so a future change that hard-codes a "must be
  // inside" check would fail here.
  let allSand = true;
  for (const w of g.worms.worms.values()) {
    const tx = Math.floor(w.x / TILE);
    const ty = Math.floor(w.y / TILE);
    if (!isSandCell(world, tx, ty)) { allSand = false; break; }
  }
  check(allSand, 'spawn-outsideonly-all-sand',
    `at least one OOB worm failed isSandCell`);
  // Stress: spawn 10 worms and verify NONE is inside the hard-ground
  // zone. The 200-attempt rejection sampler should easily accommodate
  // this — every attempt picks an OOB cell directly.
  const g2 = makeFakeGame(world);
  const placed2 = g2.worms.spawn(10, world, [], g2.players);
  check(placed2 === 10, 'spawn-outsideonly-10',
    `expected 10 worms placed, got ${placed2}`);
  let allOob2 = true;
  for (const w of g2.worms.worms.values()) {
    const tx = Math.floor(w.x / TILE);
    const ty = Math.floor(w.y / TILE);
    if (!(tx < 0 || ty < 0 || tx >= TILES_X || ty >= TILES_Y)) {
      allOob2 = false; break;
    }
  }
  check(allOob2, 'spawn-outsideonly-10-all-oob',
    `at least one of 10 spawned worms was inside the hard-ground zone`);
}

// ── Main ────────────────────────────────────────────────────────────
function main() {
  caseSpawn();
  caseTargetPick();
  caseContact();
  caseDrop();
  caseSandBoundary();
  caseBulletDamage();
  caseSnapshot();
  caseSpawnOutsideOnly();
  console.log(exitCode === 0 ? 'WORMS OK' : 'WORMS FAIL');
  process.exit(exitCode);
}

main();
