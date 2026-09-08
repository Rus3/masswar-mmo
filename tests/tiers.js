// MassWar — tier system unit tests (Phase 3: TZ v0.6 §4.1 + §4.3).
// Pure-CommonJS — no server, no network. Mirrors the style of tests/grid.js
// (10+ assertions, exit 0 on PASS, plain Node, no test framework).
//
// Covers:
//   1. TANK_TIERS has the 4 entries with the expected size/hp/speed/cost/range.
//   2. damageForTier for all 4 tiers (no branch).
//   3. rangeForTierPx for all 4 tiers (no branch).
//   4. tryAutoUpgrade threshold checks (scout→light, light→medium, medium→heavy).
//   5. tryAutoUpgrade preserves resources (does NOT subtract cost).
//   6. tryAutoUpgrade: scout→light sets a random branch from {green, blue, red}.
//   7. tryAutoUpgrade: heavy is terminal (no further upgrade).
//   8. consumeResourceForShot: empty inventory → false; first non-empty → consumes.
//   9. tryAutoUpgrade emits EV.UPGRADE via the provided emitFn.
//  10. makePlayer already seeds tier='scout', size=2, branch=null (Phase 1 sanity).
const {
  TANK_TIERS, DEFAULT_TANK_TIER, GRID, BRANCH_TYPES, EV,
} = require('../src/constants');
const {
  makePlayer, damageForTier, rangeForTierPx, consumeResourceForShot,
  tryAutoUpgrade, totalResources,
} = require('../src/player');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// ── Case 1: TANK_TIERS shape + range field ──────────────────────────
function case1() {
  console.log('[tiers] case 1: TANK_TIERS shape (with range)');
  for (const k of ['scout', 'light', 'medium', 'heavy']) {
    check(TANK_TIERS[k] !== undefined, `tier-${k}-exists`, `missing tier ${k}`);
  }
  // v0.3.0-pre14: range tripled (8/12/14/16 → 24/36/42/48) per user
  // request «дальность полета пуль увеличь в 3 раза».
  check(TANK_TIERS.scout.size  === 2 && TANK_TIERS.scout.hp === 100
        && TANK_TIERS.scout.speed === 1.0 && TANK_TIERS.scout.cost === 0
        && TANK_TIERS.scout.range === 24, 'scout-stats', `got ${JSON.stringify(TANK_TIERS.scout)}`);
  check(TANK_TIERS.light.size  === 3 && TANK_TIERS.light.hp === 200
        && TANK_TIERS.light.speed === 0.9 && TANK_TIERS.light.cost === 10000
        && TANK_TIERS.light.range === 36, 'light-stats', `got ${JSON.stringify(TANK_TIERS.light)}`);
  check(TANK_TIERS.medium.size === 4 && TANK_TIERS.medium.hp === 400
        && TANK_TIERS.medium.speed === 0.7 && TANK_TIERS.medium.cost === 100000
        && TANK_TIERS.medium.range === 42, 'medium-stats', `got ${JSON.stringify(TANK_TIERS.medium)}`);
  check(TANK_TIERS.heavy.size  === 5 && TANK_TIERS.heavy.hp === 800
        && TANK_TIERS.heavy.speed === 0.5 && TANK_TIERS.heavy.cost === 1000000
        && TANK_TIERS.heavy.range === 48, 'heavy-stats', `got ${JSON.stringify(TANK_TIERS.heavy)}`);
  check(DEFAULT_TANK_TIER === 'scout', 'default-tier', `got ${DEFAULT_TANK_TIER}`);
}

// ── Case 2: damageForTier (no branch) — TZ §4.3: 20 + size×10 ───────
function case2() {
  console.log('[tiers] case 2: damageForTier (no branch)');
  check(damageForTier('scout')  === 40, 'dmg-scout',  `got ${damageForTier('scout')}`);
  check(damageForTier('light')  === 50, 'dmg-light',  `got ${damageForTier('light')}`);
  check(damageForTier('medium') === 60, 'dmg-medium', `got ${damageForTier('medium')}`);
  check(damageForTier('heavy')  === 70, 'dmg-heavy',  `got ${damageForTier('heavy')}`);
  check(damageForTier('unknown') === 0, 'dmg-unknown', `got ${damageForTier('unknown')}`);
}

// ── Case 3: rangeForTierPx (no branch) — TZ §4.3: cells × TILE ──────
function case3() {
  console.log('[tiers] case 3: rangeForTierPx (no branch)');
  // v0.3.0-pre11: doubled (scout 4→8, light 6→12, medium 8→14, heavy 10→16).
  // v0.3.0-pre14: tripled to 24/36/42/48 cells = 768/1152/1344/1536 px.
  check(rangeForTierPx('scout')  === 24 * GRID, 'range-scout',  `got ${rangeForTierPx('scout')}`);
  check(rangeForTierPx('light')  === 36 * GRID, 'range-light',  `got ${rangeForTierPx('light')}`);
  check(rangeForTierPx('medium') === 42 * GRID, 'range-medium', `got ${rangeForTierPx('medium')}`);
  check(rangeForTierPx('heavy')  === 48 * GRID, 'range-heavy',  `got ${rangeForTierPx('heavy')}`);
  check(rangeForTierPx('scout', 'green')  === 24 * GRID, 'range-scout-branch-ignored', `got ${rangeForTierPx('scout', 'green')}`);
  check(rangeForTierPx('medium', 'blue') === 42 * GRID, 'range-medium-branch-ignored', `got ${rangeForTierPx('medium', 'blue')}`);
  check(rangeForTierPx('heavy', 'red')   === 48 * GRID, 'range-heavy-branch-ignored',  `got ${rangeForTierPx('heavy', 'red')}`);
}

// ── Case 4: tryAutoUpgrade — scout → light (with branch) ───────────
function case4() {
  console.log('[tiers] case 4: tryAutoUpgrade scout → light');
  // v0.3.0-pre17: makePlayer seeds inventory with AMMO_INITIAL_INVENTORY
  // (200/30/1). Zero it out so the upgrade thresholds (9999/10000)
  // aren't tipped over by the initial ammo.
  const p1 = makePlayer('T4a', 'pid-t4a');
  p1.inventory.uranium = 0;
  p1.inventory.plutonium = 0;
  p1.inventory.thorium = 0;
  // 4a. Just below threshold: no upgrade.
  p1.inventory.uranium = 9999;
  check(tryAutoUpgrade(p1) === null, 'scout-9999-no', `got ${tryAutoUpgrade(p1)}`);
  check(p1.tier === 'scout' && p1.size === 2, 'scout-9999-still-scout', `tier=${p1.tier} size=${p1.size}`);

  // 4b. Exactly at threshold: upgrade + branch assigned.
  p1.inventory.uranium = 10000;
  const evs = [];
  const result = tryAutoUpgrade(p1, (ev) => evs.push(ev));
  check(result === 'light', 'scout-10000-upgrades', `got ${result}`);
  check(p1.tier === 'light' && p1.size === 3, 'scout-10000-size3', `tier=${p1.tier} size=${p1.size}`);
  check(p1.maxHp === 200 && p1.hp === 200, 'scout-10000-hp', `hp=${p1.hp} maxHp=${p1.maxHp}`);
  check(BRANCH_TYPES.includes(p1.branch), 'scout-10000-branch', `branch=${p1.branch}`);
  check(evs.length === 1 && evs[0].t === EV.UPGRADE && evs[0].from === 'scout' && evs[0].to === 'light', 'scout-10000-event', `evs=${JSON.stringify(evs)}`);
}

// ── Case 5: tryAutoUpgrade — light → medium (no branch change) ──────
function case5() {
  console.log('[tiers] case 5: tryAutoUpgrade light → medium');
  const p = makePlayer('T5', 'pid-t5');
  p.inventory.uranium = 0;
  p.inventory.plutonium = 0;
  p.inventory.thorium = 0;
  p.tier = 'light'; p.size = 3; p.maxHp = 200; p.hp = 200; p.branch = 'blue';
  p.inventory.uranium = 99999;
  check(tryAutoUpgrade(p) === null, 'light-99999-no', `got ${tryAutoUpgrade(p)}`);
  p.inventory.uranium = 100000;
  const r = tryAutoUpgrade(p);
  check(r === 'medium', 'light-100k-upgrades', `got ${r}`);
  check(p.tier === 'medium' && p.size === 4, 'light-100k-size4', `tier=${p.tier} size=${p.size}`);
  check(p.maxHp === 400 && p.hp === 400, 'light-100k-hp', `hp=${p.hp} maxHp=${p.maxHp}`);
  // v0.3.0-pre30: light→medium clears the branch (TZ §4.2 — branch
  // is light-tier-only). The pre30 code kept the branch alive, which
  // violated the `branch !== null ⇒ tier === 'light'` invariant the
  // client uses for the body tint. Now a light→medium tank leaves
  // the branch system (medium/heavy don't branch).
  check(p.branch === null, 'light-100k-branch-cleared', `branch=${p.branch}`);
}

// ── Case 6: tryAutoUpgrade — medium → heavy ─────────────────────────
function case6() {
  console.log('[tiers] case 6: tryAutoUpgrade medium → heavy');
  const p = makePlayer('T6', 'pid-t6');
  p.inventory.uranium = 0;
  p.inventory.plutonium = 0;
  p.inventory.thorium = 0;
  p.tier = 'medium'; p.size = 4; p.maxHp = 400; p.hp = 400;
  p.inventory.uranium = 999999;
  check(tryAutoUpgrade(p) === null, 'medium-999999-no', `got ${tryAutoUpgrade(p)}`);
  p.inventory.uranium = 1000000;
  const r = tryAutoUpgrade(p);
  check(r === 'heavy', 'medium-1M-upgrades', `got ${r}`);
  check(p.tier === 'heavy' && p.size === 5, 'medium-1M-size5', `tier=${p.tier} size=${p.size}`);
  check(p.maxHp === 800 && p.hp === 800, 'medium-1M-hp', `hp=${p.hp} maxHp=${p.maxHp}`);
}

// ── Case 7: tryAutoUpgrade — heavy is terminal ──────────────────────
function case7() {
  console.log('[tiers] case 7: heavy is terminal');
  const p = makePlayer('T7', 'pid-t7');
  p.tier = 'heavy'; p.size = 5; p.maxHp = 800; p.hp = 800;
  p.inventory.uranium = 99999999;
  p.inventory.plutonium = 99999999;
  p.inventory.thorium = 99999999;
  const r = tryAutoUpgrade(p);
  check(r === null, 'heavy-no-upgrade', `got ${r}`);
  check(p.tier === 'heavy' && p.size === 5, 'heavy-still-heavy', `tier=${p.tier} size=${p.size}`);
}

// ── Case 8: tryAutoUpgrade preserves resources (does NOT subtract) ─
function case8() {
  console.log('[tiers] case 8: upgrade does NOT consume resources');
  const p = makePlayer('T8', 'pid-t8');
  // v0.3.0-pre17: makePlayer seeds inventory with AMMO_INITIAL_INVENTORY
  // (200/30/1). Zero it out so the test starts from a clean slate.
  p.inventory.uranium = 0;
  p.inventory.plutonium = 0;
  p.inventory.thorium = 0;
  p.inventory.uranium = 50000;  // 5× the cost of light
  const before = totalResources(p);
  tryAutoUpgrade(p);
  const after = totalResources(p);
  check(before === after, 'resources-unchanged', `before=${before} after=${after}`);
  // And on the second upgrade (light→medium needs 100k; we have 50k → no upgrade)
  p.inventory.uranium = 100000;  // now have 100k → light→medium fires
  const r2 = tryAutoUpgrade(p);
  check(r2 === 'medium' && totalResources(p) === 100000, 'resources-still-100k', `r2=${r2} total=${totalResources(p)}`);
}

// ── Case 9: consumeResourceForShot — order, empty, mixed ───────────
function case9() {
  console.log('[tiers] case 9: consumeResourceForShot order');
  // v0.3.0-pre17: makePlayer seeds inventory with AMMO_INITIAL_INVENTORY
  // (200/30/1). Zero it out so the consumption order tests start
  // from a known state (the order is U → P → T, so uranium would
  // always be consumed first if not zeroed).
  function resetInv(p) {
    p.inventory.uranium = 0;
    p.inventory.plutonium = 0;
    p.inventory.thorium = 0;
  }
  // 9a. Empty inventory → false.
  const a = makePlayer('T9a', 'pid-t9a');
  resetInv(a);
  const aRes = consumeResourceForShot(a);
  check(aRes === false, 'empty-false', `got ${aRes}`);
  // 9b. Only uranium → consumes uranium.
  const b = makePlayer('T9b', 'pid-t9b');
  resetInv(b);
  b.inventory.uranium = 5;
  const bRes = consumeResourceForShot(b);
  check(bRes === true, 'only-u-true', `got ${bRes}`);
  check(b.inventory.uranium === 4, 'only-u-decrement', `uranium=${b.inventory.uranium}`);
  // 9c. Only plutonium → consumes plutonium.
  const c = makePlayer('T9c', 'pid-t9c');
  resetInv(c);
  c.inventory.plutonium = 3;
  const cRes = consumeResourceForShot(c);
  check(cRes === true, 'only-p-true', `got ${cRes}`);
  check(c.inventory.plutonium === 2, 'only-p-decrement', `plutonium=${c.inventory.plutonium}`);
  // 9d. Only thorium → consumes thorium.
  const d = makePlayer('T9d', 'pid-t9d');
  resetInv(d);
  d.inventory.thorium = 1;
  const dRes = consumeResourceForShot(d);
  check(dRes === true, 'only-t-true', `got ${dRes}`);
  check(d.inventory.thorium === 0, 'only-t-decrement', `thorium=${d.inventory.thorium}`);
  const d2Res = consumeResourceForShot(d);
  check(d2Res === false, 'only-t-empty-false', `got ${d2Res}`);
  // 9e. All three: first non-empty wins (uranium).
  const e = makePlayer('T9e', 'pid-t9e');
  resetInv(e);
  e.inventory.uranium = 1; e.inventory.plutonium = 1; e.inventory.thorium = 1;
  const eRes = consumeResourceForShot(e);
  check(eRes === true, 'all-true', `got ${eRes}`);
  check(e.inventory.uranium === 0 && e.inventory.plutonium === 1 && e.inventory.thorium === 1, 'all-u-consumed', JSON.stringify(e.inventory));
  // 9f. Uranium empty, plutonium+thorium present: consumes plutonium.
  const f = makePlayer('T9f', 'pid-t9f');
  resetInv(f);
  f.inventory.uranium = 0; f.inventory.plutonium = 7; f.inventory.thorium = 2;
  const fRes = consumeResourceForShot(f);
  check(fRes === true, 'p-then-true', `got ${fRes}`);
  check(f.inventory.plutonium === 6 && f.inventory.thorium === 2, 'p-then-p-consumed', JSON.stringify(f.inventory));
}

// ── Case 10: makePlayer Phase 1 invariant (still scout by default) ──
function case10() {
  console.log('[tiers] case 10: makePlayer default state');
  const p = makePlayer('T10', 'pid-t10');
  check(p.tier === 'scout', 'p-tier', `got ${p.tier}`);
  check(p.size === 2, 'p-size', `got ${p.size}`);
  check(p.branch === null, 'p-branch-null', `got ${p.branch}`);
  check(p.maxHp === 100 && p.hp === 100, 'p-hp', `hp=${p.hp} maxHp=${p.maxHp}`);
  // damageForTier for the default scout must match the formula.
  check(damageForTier(p.tier) === 40, 'p-default-dmg', `got ${damageForTier(p.tier)}`);
  // v0.3.0-pre14: default scout range is 24 cells = 768 px (was 8).
  check(rangeForTierPx(p.tier) === 24 * GRID, 'p-default-range', `got ${rangeForTierPx(p.tier)}`);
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
  case10();
  console.log(exitCode === 0 ? 'TIERS OK' : 'TIERS FAIL');
  process.exit(exitCode);
}

main();
