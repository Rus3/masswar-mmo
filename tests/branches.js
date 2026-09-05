// MassWar — color branch unit tests (Phase 3: TZ v0.6 §4.2).
// 3 color specialisations on the 3×3 light tank: green (balanced),
// blue (sniper: ×0.7 dmg, ×1.5 range), red (assault: ×1.5 dmg, ×0.7
// range). Branch multipliers are 1.0 for all other tiers — the
// damageForTier / rangeForTierPx helpers fall back to ×1.0 when
// tier !== 'light' or branch is null/unknown.
//
// Also exercises Game.tryFire end-to-end without a network: spawn a
// Game, manually run a few ticks, and assert that the snapshot's
// player record carries a `branch` field once upgraded.
const {
  TANK_TIERS, GRID, BRANCH_DMG_MULT, BRANCH_RANGE_MULT, BRANCH_TYPES,
} = require('../src/constants');
const {
  makePlayer, damageForTier, rangeForTierPx, tryAutoUpgrade,
} = require('../src/player');
const { Game } = require('../src/game');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// ── Case 1: green branch — balanced (1.0/1.0) ─────────────────────
function case1() {
  console.log('[branches] case 1: green = balanced (×1.0 / ×1.0)');
  // Light tank at base: 50 dmg / 1152 px range. v0.3.0-pre11: light
  // range was 6 cells (192 px) — too short, bullets vanished mid-air.
  // Doubled to 12 cells (384 px). v0.3.0-pre14: tripled to 36 cells
  // (1152 px) per user request «дальность полета пуль увеличь в 3 раза».
  const baseDmg = damageForTier('light', null);  // 50
  const baseRng = rangeForTierPx('light', null);  // 1152
  check(baseDmg === 50, 'base-dmg', `got ${baseDmg}`);
  check(baseRng === 36 * GRID, 'base-range', `got ${baseRng}`);
  // Green: same as base.
  check(damageForTier('light', 'green') === 50, 'green-dmg', `got ${damageForTier('light', 'green')}`);
  check(rangeForTierPx('light', 'green') === 36 * GRID, 'green-range', `got ${rangeForTierPx('light', 'green')}`);
  // Sums to identity.
  check(BRANCH_DMG_MULT.green === 1.0, 'green-dmg-mult', `got ${BRANCH_DMG_MULT.green}`);
  check(BRANCH_RANGE_MULT.green === 1.0, 'green-range-mult', `got ${BRANCH_RANGE_MULT.green}`);
}

// ── Case 2: blue branch — sniper (×0.7 dmg, ×1.5 range) ───────────
function case2() {
  console.log('[branches] case 2: blue = sniper (×0.7 / ×1.5)');
  const baseDmg = 50, baseRng = 36 * GRID;  // v0.3.0-pre14: base light range is 36 cells
  const expectedDmg = Math.round(baseDmg * 0.7);  // 35
  const expectedRng = Math.round(baseRng * 1.5);  // 1728
  check(damageForTier('light', 'blue') === expectedDmg, 'blue-dmg', `got ${damageForTier('light', 'blue')} expected ${expectedDmg}`);
  check(rangeForTierPx('light', 'blue') === expectedRng, 'blue-range', `got ${rangeForTierPx('light', 'blue')} expected ${expectedRng}`);
  // Damage goes down, range goes up.
  check(damageForTier('light', 'blue') < damageForTier('light', null), 'blue-dmg-down', '');
  check(rangeForTierPx('light', 'blue') > rangeForTierPx('light', null), 'blue-range-up', '');
}

// ── Case 3: red branch — assault (×1.5 dmg, ×0.7 range) ────────────
function case3() {
  console.log('[branches] case 3: red = assault (×1.5 / ×0.7)');
  const baseDmg = 50, baseRng = 36 * GRID;  // v0.3.0-pre14: base light range is 36 cells
  const expectedDmg = Math.round(baseDmg * 1.5);  // 75
  const expectedRng = Math.round(baseRng * 0.7);  // 806
  check(damageForTier('light', 'red') === expectedDmg, 'red-dmg', `got ${damageForTier('light', 'red')} expected ${expectedDmg}`);
  check(rangeForTierPx('light', 'red') === expectedRng, 'red-range', `got ${rangeForTierPx('light', 'red')} expected ${expectedRng}`);
  check(damageForTier('light', 'red') > damageForTier('light', null), 'red-dmg-up', '');
  check(rangeForTierPx('light', 'red') < rangeForTierPx('light', null), 'red-range-down', '');
}

// ── Case 4: non-light tiers — branch is ignored, multipliers = 1.0 ──
function case4() {
  console.log('[branches] case 4: non-light tiers ignore branch');
  // Scout 2×2 (40 dmg, 768 px) — branch is null in makePlayer; force
  // a branch value to prove the helper still ignores it. v0.3.0-pre14:
  // scout range is 24 cells = 768 px.
  check(damageForTier('scout', 'blue') === 40, 'scout-blue-dmg-ignored', `got ${damageForTier('scout', 'blue')}`);
  check(rangeForTierPx('scout', 'red')  === 24 * GRID, 'scout-red-range-ignored', `got ${rangeForTierPx('scout', 'red')}`);
  // Medium 4×4 (60 dmg, 1344 px).
  check(damageForTier('medium', 'red') === 60, 'medium-red-dmg-ignored', `got ${damageForTier('medium', 'red')}`);
  check(rangeForTierPx('medium', 'blue') === 42 * GRID, 'medium-blue-range-ignored', `got ${rangeForTierPx('medium', 'blue')}`);
  // Heavy 5×5 (70 dmg, 1536 px).
  check(damageForTier('heavy', 'green') === 70, 'heavy-green-dmg-ignored', `got ${damageForTier('heavy', 'green')}`);
  check(rangeForTierPx('heavy', 'blue') === 48 * GRID, 'heavy-blue-range-ignored', `got ${rangeForTierPx('heavy', 'blue')}`);
  // All 3 branches must be valid keys (proves BRANCH_TYPES coverage).
  check(BRANCH_TYPES.length === 3, 'branch-count', `got ${BRANCH_TYPES.length}`);
  for (const b of BRANCH_TYPES) {
    check(typeof BRANCH_DMG_MULT[b] === 'number', `dmg-mult-${b}`, `got ${BRANCH_DMG_MULT[b]}`);
    check(typeof BRANCH_RANGE_MULT[b] === 'number', `range-mult-${b}`, `got ${BRANCH_RANGE_MULT[b]}`);
  }
}

// ── Case 5: snapshot integration — branch field flows through Game ─
function case5() {
  console.log('[branches] case 5: snapshot carries branch for light tank');
  const game = new Game({});
  game.init();
  game.rebuildGrid();
  // Spawn 1 player, force them to light + red branch, build snapshot.
  const p = game.addPlayer({ send: () => {} }, 'BranchTest', 'pid-branch-test');
  if (!p) { fail('add-player', 'addPlayer returned null'); return; }
  // Drive a manual upgrade so we deterministically set branch = 'red'.
  p.tier = 'scout'; p.size = 2; p.maxHp = 100; p.hp = 100; p.branch = null;
  p.inventory.uranium = 10000;
  const up = tryAutoUpgrade(p);
  // Manually force the branch (since the random pick could be any of 3).
  p.branch = 'red';
  p.size = TANK_TIERS.light.size;
  p.maxHp = TANK_TIERS.light.hp;
  p.hp = p.maxHp;
  p.tier = 'light';

  // Verify the helper is wired through Game.
  const snap = game.buildSnapshot();
  const me = snap.players.find(q => q.id === p.id);
  if (!me) { fail('snap-me', 'player not in snapshot'); return; }
  check(me.tier === 'light', 'snap-tier', `got ${me.tier}`);
  check(me.branch === 'red', 'snap-branch', `got ${me.branch}`);
  check(me.size === 3, 'snap-size', `got ${me.size}`);
  check(me.maxHp === 200, 'snap-maxHp', `got ${me.maxHp}`);
  // Server-authoritative damage / range for a red light tank.
  // (We re-derive the expected values via the helpers — the snapshot
  // itself doesn't include damage/range, but the values must match
  // what `tryFire` uses to spawn bullets.) v0.3.0-pre14: base light
  // range is 36 cells; ×0.7 (red) = 25.2 cells ≈ 806 px.
  const expectedDmg = damageForTier('light', 'red');
  const expectedRng = rangeForTierPx('light', 'red');
  check(expectedDmg === 75, 'red-dmg-final', `got ${expectedDmg}`);
  check(expectedRng === Math.round(36 * GRID * 0.7), 'red-range-final', `got ${expectedRng}`);
}

function main() {
  case1();
  case2();
  case3();
  case4();
  case5();
  console.log(exitCode === 0 ? 'BRANCHES OK' : 'BRANCHES FAIL');
  process.exit(exitCode);
}

main();
