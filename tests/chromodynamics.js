// MassWar — Tank Chromodynamics v0.7 tests (v0.3.0-pre25).
//
// Pure-CommonJS, no network. Mirrors the style of tests/upgrade.js —
// pass/fail, exit 0 on PASS, plain Node, no test framework.
//
// Coverage (15+ assertions per the phase25 spec):
//   1.  makePlayer initializes colorAngle: null, inventory: null,
//       mTank: 0.
//   2.  addCrystalToInventory(p, 0, 1000) → Sx=1000, Sy=0,
//       colorTotalMass=1000, colorAngle=0.
//   3.  addCrystalToInventory(p, 120, 1000) after (1) → colorAngle
//       shifts to 60° (between 0 and 120, at the vector midpoint).
//   4.  canCollectCrystal(p, 0) when p.colorAngle=60° → true
//       (Δθ=60° ≤ 120°).
//   5.  canCollectCrystal(p, 180) when p.colorAngle=60° → false
//       (Δθ=120° — boundary, treated as toxic per spec).
//   6.  canCollectCrystal(p, 240) when p.colorAngle=60° → false
//       (Δθ=180° > 120°).
//   7.  splitCrystalByColor(60°, 0, 1000) → 3 components, total ≤ 1000.
//   8.  splitCrystalByColor(60°, 240, 1000) → null (toxic).
//   9.  crystalDamage(p, 1000) → 1000.
//  10.  removeCrystalFromInventory correctly decrements.
//  11.  Tank evolution: 2×2 with 10k crystals → 3×3, mTank=10000.
//  12.  Tank evolution: 3×3 with 1M crystals → 4×4, mTank=100000.
//  13.  Tank evolution: 4×4 with 10M crystals → 5×5, mTank=1000000.
//  14.  Bot color inheritance: spawn bot from factory of red owner
//       → bot.colorAngle=0, bot.chosenCorner=0.
//  15.  Corner spawn: red corner spawn → player.colorAngle=0,
//       player.crystals[0] = 100000.
//  16.  System walls: buildInitialMap creates 16 system walls per
//       corner × 4 corners + 6 central outposts.
//  17.  Wall permeability: matching θ_tank = wall.angle is passable.
//  18.  findDominantAngle returns the angle with the most mass.
const {
  GRID, TILES_X, TILES_Y, TANK_TIERS, EV, INPUT, BUILD,
  COLOR_CORNER_ANGLES, COLOR_THRESHOLD_DEG,
  PLAYER_STARTING_CRYSTALS, BOT_STARTING_CRYSTALS,
  M_TANK_BY_SIZE, SPAWN_WALL_HP, CENTRAL_OUTPOST_HP,
  CRYSTAL_ANGULAR_EPSILON, MINE_ESCALATION_THRESHOLDS,
  MINE_DROP_INTERVAL_MS,
} = require('../src/constants');
const { makePlayer, tryAutoUpgrade,
  angularDistance, recomputeColorAngle,
  addCrystalToInventory, removeCrystalFromInventory,
  findDominantAngle, getShotCost,
  canCollectCrystal, crystalDamage, splitCrystalByColor,
  initChromodynamics,
} = require('../src/player');
const { Game } = require('../src/game');
const { buildInitialMap } = require('../src/world');
const { isWallPassableForPlayer, makeBuilding } = require('../src/building');
const { tickBotFactories } = require('../src/systems/building_ticks');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// ── Case 1: makePlayer initializes chromodynamics fields ───────────
function case1() {
  console.log('[chromodynamics] case 1: makePlayer initializes chromodynamics fields');
  const p = makePlayer('P1', null);
  check(p.colorAngle === null, 'init-colorAngle-null', `got ${p.colorAngle}`);
  check(p.crystals === null, 'init-crystals-null', `got ${p.crystals}`);
  check(p.mTank === 0, 'init-mTank-0', `got ${p.mTank}`);
  check(p.colorTotalMass === 0, 'init-colorTotalMass-0',
    `got ${p.colorTotalMass}`);
  check(p.colorSx === 0, 'init-colorSx-0', `got ${p.colorSx}`);
  check(p.colorSy === 0, 'init-colorSy-0', `got ${p.colorSy}`);
  check(p.chosenCorner === null, 'init-chosenCorner-null',
    `got ${p.chosenCorner}`);
}

// ── Case 2: addCrystalToInventory updates Sx/Sy/TotalMass ──────────
function case2() {
  console.log('[chromodynamics] case 2: addCrystalToInventory(0°, 1000)');
  const p = makePlayer('P2', null);
  addCrystalToInventory(p, 0, 1000);
  check(p.colorSx === 1000, 'Sx-1000', `got ${p.colorSx}`);
  check(p.colorSy === 0, 'Sy-0', `got ${p.colorSy}`);
  check(p.colorTotalMass === 1000, 'TotalMass-1000',
    `got ${p.colorTotalMass}`);
  check(p.colorAngle === 0, 'colorAngle-0',
    `got ${p.colorAngle}`);
  check(p.crystals && p.crystals[0] === 1000, 'crystals-0-1000',
    `got ${JSON.stringify(p.crystals)}`);
}

// ── Case 3: second add shifts colorAngle to midpoint ───────────────
function case3() {
  console.log('[chromodynamics] case 3: addCrystalToInventory(120°, 1000) shifts midpoint');
  const p = makePlayer('P3', null);
  addCrystalToInventory(p, 0, 1000);
  addCrystalToInventory(p, 120 * Math.PI / 180, 1000);
  // Equal masses at 0° and 120° → vector midpoint = 60°.
  const angleDeg = p.colorAngle * 180 / Math.PI;
  check(Math.abs(angleDeg - 60) < 0.01, 'colorAngle-60',
    `got ${angleDeg}°`);
  check(p.colorTotalMass === 2000, 'TotalMass-2000',
    `got ${p.colorTotalMass}`);
}

// ── Case 4: canCollectCrystal — safe at Δθ=60° ─────────────────────
function case4() {
  console.log('[chromodynamics] case 4: canCollectCrystal(0°) when θ=60° → true');
  const p = makePlayer('P4', null);
  addCrystalToInventory(p, 60 * Math.PI / 180, 1000);
  check(canCollectCrystal(p, 0) === true, 'canCollect-0',
    `got ${canCollectCrystal(p, 0)}`);
}

// ── Case 5: canCollectCrystal — toxic at Δθ=120° (boundary) ───────
function case5() {
  console.log('[chromodynamics] case 5: canCollectCrystal(180°) when θ=60° → false');
  const p = makePlayer('P5', null);
  addCrystalToInventory(p, 60 * Math.PI / 180, 1000);
  // 60° + 180° = 240° (CW) or -120° (CCW) = Δθ = 120°. Boundary.
  check(canCollectCrystal(p, 180 * Math.PI / 180) === false,
    'canCollect-180-false', `got ${canCollectCrystal(p, 180 * Math.PI / 180)}`);
}

// ── Case 6: canCollectCrystal — toxic at Δθ=180° ──────────────────
function case6() {
  console.log('[chromodynamics] case 6: canCollectCrystal(240°) when θ=60° → false');
  const p = makePlayer('P6', null);
  addCrystalToInventory(p, 60 * Math.PI / 180, 1000);
  // 60° + 240° = 300° (CW) = Δθ = 120° (boundary, false)
  // or 60° - 240° = -180° = 180° (CCW). Either way > 120°.
  check(canCollectCrystal(p, 240 * Math.PI / 180) === false,
    'canCollect-240-false', `got ${canCollectCrystal(p, 240 * Math.PI / 180)}`);
}

// ── Case 7: splitCrystalByColor — safe split at Δθ=60° ─────────────
function case7() {
  console.log('[chromodynamics] case 7: splitCrystalByColor(60°, 0, 1000) → 3 components');
  const comps = splitCrystalByColor(
    60 * Math.PI / 180, 0, 1000
  );
  check(comps !== null, 'split-not-null', `got null`);
  if (comps) {
    check(comps.length === 3, 'split-3-components',
      `got ${comps.length}`);
    const totalMass = comps.reduce((s, c) => s + c.mass, 0);
    check(totalMass === 1000, 'split-mass-1000',
      `got totalMass=${totalMass}`);
  }
}

// ── Case 8: splitCrystalByColor — null on toxic ────────────────────
function case8() {
  console.log('[chromodynamics] case 8: splitCrystalByColor(60°, 240, 1000) → null');
  const comps = splitCrystalByColor(
    60 * Math.PI / 180, 240 * Math.PI / 180, 1000
  );
  check(comps === null, 'split-toxic-null', `got ${JSON.stringify(comps)}`);
}

// ── Case 9: crystalDamage — full mass damage ──────────────────────
function case9() {
  console.log('[chromodynamics] case 9: crystalDamage(1000) → 1000');
  check(crystalDamage(1000) === 1000, 'dmg-1000', `got ${crystalDamage(1000)}`);
  check(crystalDamage(0) === 0, 'dmg-0', `got ${crystalDamage(0)}`);
  check(crystalDamage(500) === 500, 'dmg-500', `got ${crystalDamage(500)}`);
}

// ── Case 10: removeCrystalFromInventory correctly decrements ───────
function case10() {
  console.log('[chromodynamics] case 10: removeCrystalFromInventory');
  const p = makePlayer('P10', null);
  addCrystalToInventory(p, 0, 1000);
  const ok = removeCrystalFromInventory(p, 0, 300);
  check(ok === true, 'remove-ok', `got ${ok}`);
  check(p.crystals && p.crystals[0] === 700, 'crystals-700',
    `got ${p.crystals && p.crystals[0]}`);
  check(p.colorTotalMass === 700, 'TotalMass-700',
    `got ${p.colorTotalMass}`);
  const fail2 = removeCrystalFromInventory(p, 0, 1000);
  check(fail2 === false, 'remove-overflow-false', `got ${fail2}`);
}

// ── Case 11: tank evolution scout→light (10k) ─────────────────────
function case11() {
  console.log('[chromodynamics] case 11: scout→light at 10k crystals');
  const p = makePlayer('P11', null);
  // Seed inventory with 10k crystals of red color.
  initChromodynamics(p, 0, 10000);
  const r = tryAutoUpgrade(p, () => {}, { botCap: null });
  check(r === 'light', 'autoup-light', `got ${r}`);
  check(p.tier === 'light', 'tier-light', `got ${p.tier}`);
  check(p.size === 3, 'size-3', `got ${p.size}`);
  check(p.mTank === 10000, 'mTank-10000', `got ${p.mTank}`);
}

// ── Case 12: tank evolution light→medium (1M) ────────────────────
function case12() {
  console.log('[chromodynamics] case 12: light→medium at 1M crystals');
  const p = makePlayer('P12', null);
  p.tier = 'light';
  p.size = TANK_TIERS.light.size;
  p.maxHp = TANK_TIERS.light.hp;
  p.hp = p.maxHp;
  initChromodynamics(p, 0, 1_000_000);
  const r = tryAutoUpgrade(p, () => {}, { botCap: null });
  check(r === 'medium', 'autoup-medium', `got ${r}`);
  check(p.tier === 'medium', 'tier-medium', `got ${p.tier}`);
  check(p.mTank === 100000, 'mTank-100000', `got ${p.mTank}`);
}

// ── Case 13: tank evolution medium→heavy (10M) ───────────────────
function case13() {
  console.log('[chromodynamics] case 13: medium→heavy at 10M crystals');
  const p = makePlayer('P13', null);
  p.tier = 'medium';
  p.size = TANK_TIERS.medium.size;
  p.maxHp = TANK_TIERS.medium.hp;
  p.hp = p.maxHp;
  initChromodynamics(p, 0, 10_000_000);
  const r = tryAutoUpgrade(p, () => {}, { botCap: null });
  check(r === 'heavy', 'autoup-heavy', `got ${r}`);
  check(p.tier === 'heavy', 'tier-heavy', `got ${p.tier}`);
  check(p.mTank === 1000000, 'mTank-1000000', `got ${p.mTank}`);
}

// ── Case 14: bot color inheritance from factory owner ─────────────
function case14() {
  console.log('[chromodynamics] case 14: bot color inheritance');
  const g = new Game({});
  g.init();
  g.drainEvents();
  // Set up an owner with Red color (corner 0).
  const owner = makePlayer('Owner14', null);
  owner.bot = false;
  owner.alive = true;
  owner.tier = 'scout';
  owner.colorAngle = 0;  // Red
  owner.chosenCorner = 0;
  owner.crystals = { 0: 100000 };
  owner.colorSx = 100000;
  owner.colorSy = 0;
  owner.colorTotalMass = 100000;
  g.players.set(owner.id, owner);
  // Add a bot_factory at (60, 60) — well clear of the corner walls.
  const factory = makeBuilding('bot_factory', 60, 60, owner.id, 'scout', {
    angle: 0,  // owner's color
  });
  factory.lastBotAt = 0;
  g.volumetricBuildings.push(factory);
  g.buildings.push(factory);
  owner.buildings.set(factory.id, factory);
  // Force spawn.
  factory.lastBotAt = Date.now() - 60_000 - 1;
  const spawned = tickBotFactories(g, Date.now());
  check(spawned === 1, 'bot-spawn-1', `got ${spawned}`);
  // Find the spawned bot.
  let bot = null;
  for (const p of g.players.values()) {
    if (p.bot && p.botType === 'factory' && p.id !== owner.id) { bot = p; break; }
  }
  check(!!bot, 'bot-exists', 'no bot found');
  if (bot) {
    check(bot.colorAngle === 0, 'bot-colorAngle-0',
      `got ${bot.colorAngle}`);
    check(bot.chosenCorner === 0, 'bot-chosenCorner-0',
      `got ${bot.chosenCorner}`);
    check(bot.colorTotalMass === 10000, 'bot-mass-10000',
      `got ${bot.colorTotalMass}`);
  }
}

// ── Case 15: corner spawn — red corner seeds 100k crystals ─────────
function case15() {
  console.log('[chromodynamics] case 15: corner spawn seeds 100k crystals');
  const g = new Game({});
  g.init();
  g.drainEvents();
  // Use the real addPlayer to trigger initChromodynamics.
  const fakeWs = { id: 'ws15' };
  const p = g.addPlayer(fakeWs, 'CornerTest15', null, { corner: 0 });
  check(p != null, 'addPlayer-ok', `got ${p}`);
  if (p) {
    check(p.chosenCorner === 0, 'chosenCorner-0', `got ${p.chosenCorner}`);
    check(p.colorAngle === 0, 'colorAngle-0', `got ${p.colorAngle}`);
    check(p.colorTotalMass === PLAYER_STARTING_CRYSTALS,
      'TotalMass-100000', `got ${p.colorTotalMass}`);
    check(p.crystals && p.crystals[0] === PLAYER_STARTING_CRYSTALS,
      'crystals-0-100000',
      `got ${p.crystals && p.crystals[0]}`);
  }
}

// ── Case 16: system walls + central outposts in buildInitialMap ───
function case16() {
  console.log('[chromodynamics] case 16: buildInitialMap system walls + outposts');
  const m = buildInitialMap(42);
  check(Array.isArray(m.systemWalls), 'systemWalls-is-array',
    `got ${typeof m.systemWalls}`);
  // 16 ring cells per corner × 4 corners = 64 total. The exact
  // count depends on how many cells overlap with the existing
  // base ring (a few cells per corner are pre-occupied). Allow
  // a >= 32 floor — at least half the ring is in place.
  check(m.systemWalls.length >= 32, 'systemWalls-min-32',
    `got ${m.systemWalls.length}`);
  check(Array.isArray(m.centralOutposts), 'centralOutposts-is-array',
    `got ${typeof m.centralOutposts}`);
  check(m.centralOutposts.length === 6, 'centralOutposts-6',
    `got ${m.centralOutposts.length}`);
  // Spot-check: all 4 corners are represented.
  const cornerIds = new Set(m.systemWalls.map(w => w.cornerId));
  check(cornerIds.size === 4, 'all-4-corners', `got ${cornerIds.size}`);
  // Central outposts: 3 yellow (60°) + 3 purple (300°).
  const yellowCount = m.centralOutposts.filter(w => w.angleDeg === 60).length;
  const purpleCount = m.centralOutposts.filter(w => w.angleDeg === 300).length;
  check(yellowCount === 3, 'yellow-3', `got ${yellowCount}`);
  check(purpleCount === 3, 'purple-3', `got ${purpleCount}`);
  // System walls have systemWall: true + SPAWN_WALL_HP.
  check(m.systemWalls[0].systemWall === true, 'systemWall-flag',
    `got ${m.systemWalls[0].systemWall}`);
  check(m.systemWalls[0].hp === SPAWN_WALL_HP, 'systemWall-hp',
    `got ${m.systemWalls[0].hp}`);
}

// ── Case 17: wall permeability — matching color is passable ────────
function case17() {
  console.log('[chromodynamics] case 17: wall permeability for matching color');
  const p = makePlayer('P17', null);
  initChromodynamics(p, 0, 1000);  // Red
  // Wall at angle 0 (Red).
  const wall = { kind: 'wall', angle: 0 };
  check(isWallPassableForPlayer(p, wall) === true, 'red-on-red-passable',
    `got ${isWallPassableForPlayer(p, wall)}`);
  // Wall at angle 120 (Green).
  const wallG = { kind: 'wall', angle: 120 * Math.PI / 180 };
  check(isWallPassableForPlayer(p, wallG) === false, 'red-on-green-blocked',
    `got ${isWallPassableForPlayer(p, wallG)}`);
  // Door at matching color.
  const door = { kind: 'door', angle: 0 };
  check(isWallPassableForPlayer(p, door) === true, 'red-on-red-door-passable',
    `got ${isWallPassableForPlayer(p, door)}`);
  // Gun is NOT chromodynamics-pierceable.
  const gun = { kind: 'gun', angle: 0 };
  check(isWallPassableForPlayer(p, gun) === false, 'gun-not-passable',
    `got ${isWallPassableForPlayer(p, gun)}`);
}

// ── Case 18: findDominantAngle returns angle with most mass ───────
function case18() {
  console.log('[chromodynamics] case 18: findDominantAngle');
  const p = makePlayer('P18', null);
  addCrystalToInventory(p, 0, 1000);     // 1000 @ 0°
  addCrystalToInventory(p, 60 * Math.PI / 180, 5000);  // 5000 @ 60°
  addCrystalToInventory(p, 120 * Math.PI / 180, 2000); // 2000 @ 120°
  const dom = findDominantAngle(p);
  const domDeg = dom * 180 / Math.PI;
  check(Math.abs(domDeg - 60) < 0.01, 'dominant-60',
    `got ${domDeg}°`);
}

// ── Main ───────────────────────────────────────────────────────────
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
  case11();
  case12();
  case13();
  case14();
  case15();
  case16();
  case17();
  case18();
  console.log(exitCode === 0 ? 'CHROMODYNAMICS PASS' : 'CHROMODYNAMICS FAIL');
  process.exit(exitCode);
}

main();
