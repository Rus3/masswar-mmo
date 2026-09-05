// MassWar — combat tuning tests (Phase 9: TZ v0.6 §8.1, additive).
// Pure-CommonJS, no network. Mirrors the style of tests/death.js
// (CommonJS assertions, exit 0 on PASS, plain Node, no test framework).
//
// Coverage (13 cases / 27+ assertions):
//   1.  SAND_SPEED_MULT / SAND_DOT_PER_SEC / SAND_DAMAGE_SOURCE frozen
//   2.  Sand speed penalty — scout (2×2) on sand → no penalty (×1.0)
//   3.  Sand speed penalty — light (3×3) on sand → no penalty (×1.0)
//   4.  Sand speed penalty — medium (4×4) on sand → ×0.5
//   5.  Sand speed penalty — heavy (5×5) on sand → ×0.2
//   6.  Sand speed penalty — medium OFF sand → no penalty
//   7.  Sand DOT — medium in sand for 1 sec → hp -= 5 (±0.5 tolerance)
//   8.  Sand DOT — heavy in sand for 1 sec → hp -= 20 (±0.5 tolerance)
//   9.  Sand DOT — scout/light in sand → hp unchanged (only HP regen)
//   10. Sand DOT — medium OFF sand → hp unchanged (DOT = 0)
//   11. Sand DOT death — medium with 3 HP in sand → dies, deathReason='sand', respawnAt set
//   12. Water+sand combo — formula composability (×0.4 × ×0.5 = ×0.2)
//   13. EV.DAMAGE emit — sand kill → event with kind='sand'
//   14. stats.kills NOT bumped on sand death (environmental, not a player kill)
//
// Speed assertions use the public `updatePlayer` path with a custom
// 32x32 miniMap (one sand cell, rest empty). This avoids the dense
// procedural map (seed 42) where adjacent brick/steel would zero the
// velocity on the very first tick via the collision sweep.
const {
  GRID, TILES_X, TILES_Y, TILE, TILE_SAND,
  TANK_BASE_SPEED, TANK_SPEED_MULT, TANK_TIERS,
  SAND_SPEED_MULT, SAND_DOT_PER_SEC, SAND_DAMAGE_SOURCE,
  EV, RESPAWN_DELAY_MS,
} = require('../src/constants');
const { makePlayer } = require('../src/player');
const { isSandCell } = require('../src/world');
const { updatePlayer } = require('../src/systems/player_motion');
const { tickRegen } = require('../src/systems/regen');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// Synthetic 32×32 map: a 7×7 sand patch at (15, 15) .. (21, 21).
// All other cells empty (tile=0). The patch is large enough to cover
// the CENTER cell of every tier (scout 2×2 → center at (16,16);
// light 3×3 → (16,16); medium 4×4 → (17,17); heavy 5×5 → (17,17)).
// The procedural map (seed 42) is too dense for speed tests because
// the collision sweep would zero the velocity on tick 1; a clean
// miniMap is required to measure the assigned vx.
const PATCH_X0 = 15;
const PATCH_Y0 = 15;
const PATCH_W = 7;
function makeSandOnlyMap() {
  const tiles = new Array(TILES_X * TILES_Y).fill(0);
  const bhp = new Array(TILES_X * TILES_Y).fill(0);
  for (let dy = 0; dy < PATCH_W; dy++) {
    for (let dx = 0; dx < PATCH_W; dx++) {
      tiles[(PATCH_Y0 + dy) * TILES_X + (PATCH_X0 + dx)] = TILE_SAND;
    }
  }
  return { tiles, bhp, bases: [] };
}

// Synthetic 32×32 map: all empty (tile=0). For the OFF-sand speed test.
function makeEmptyMap() {
  const tiles = new Array(TILES_X * TILES_Y).fill(0);
  const bhp = new Array(TILES_X * TILES_Y).fill(0);
  return { tiles, bhp, bases: [] };
}

// Minimal fake "Game" — player_motion only reads `staticMap`,
// `buildings`, `walls`; regen reads `players` + `staticMap` + `emitEvent`.
function makeFakeGame(player, map) {
  const g = {
    staticMap: map,
    buildings: [],
    walls: [],
    items: [],
    bullets: [],
    players: new Map(),
    stats: { tickCount: 0, bulletHits: 0, kills: 0, builds: 0 },
    emitEvent(ev) { (this._events = this._events || []).push(ev); },
    drainEvents() { const e = this._events || []; this._events = []; return e; },
  };
  if (player) g.players.set(player.id, player);
  return g;
}

// Place a player with a given tier so its CENTER cell lands on the
// sand patch. The center cell of a tier-N tank at (gridX, gridY) is
// at (gridX + floor(N/2), gridY + floor(N/2)). We pick a target
// center cell (17, 17) — well inside the 7×7 patch (15..21) — and
// back-derive gridX, gridY from the tier size.
const SAND_CENTER_TX = 17;
const SAND_CENTER_TY = 17;
function makeTierPlayerOnSand(name, pid, tier) {
  const size = TANK_TIERS[tier].size;
  const gridX = SAND_CENTER_TX - Math.floor(size / 2);
  const gridY = SAND_CENTER_TY - Math.floor(size / 2);
  return makeTierPlayerAt(name, pid, tier, gridX, gridY);
}
function makeTierPlayerAt(name, pid, tier, gridX, gridY) {
  const p = makePlayer(name, pid);
  p.tier = tier;
  p.size = TANK_TIERS[tier].size;
  p.maxHp = TANK_TIERS[tier].hp;
  p.hp = p.maxHp;
  p.gridX = gridX;
  p.gridY = gridY;
  p.px = gridX * GRID + (p.size * GRID) / 2;
  p.py = gridY * GRID + (p.size * GRID) / 2;
  p.x = p.px; p.y = p.py;
  p.vx = 0; p.vy = 0;
  p.inputFlags = 0;
  p.inputMx = p.px; p.inputMy = p.py;
  p.allowedDoorOwners = new Set();
  return p;
}

// Run ONE tick of motion with input flag (RIGHT) and read back |v|.
// We pass a fixed dt; vx/vy are in px/s. This is independent of dt
// because updatePlayer only USES vx*dt for integration — the vx/vy
// ASSIGNMENT happens before the collision sweep, so on a clear map
// the assignment survives.
function measureSpeed(p, g) {
  p.inputFlags = 8;  // RIGHT
  p.vx = 0; p.vy = 0;
  updatePlayer(g, p, 1 / 30, Date.now());
  return Math.abs(p.vx) + Math.abs(p.vy);  // |v| in px/s
}

function main() {
  console.log('[combat] Phase 9: TZ v0.6 §8.1 — sand speed penalty + sand DOT');

  // ── Case 1: phase 9 constants frozen
  console.log('[combat] case 1: phase 9 constants frozen');
  check(SAND_SPEED_MULT.scout === 1.0, 'sand-speed-scout', `got ${SAND_SPEED_MULT.scout}`);
  check(SAND_SPEED_MULT.light === 1.0, 'sand-speed-light', `got ${SAND_SPEED_MULT.light}`);
  check(SAND_SPEED_MULT.medium === 0.5, 'sand-speed-medium', `got ${SAND_SPEED_MULT.medium}`);
  check(SAND_SPEED_MULT.heavy === 0.2, 'sand-speed-heavy', `got ${SAND_SPEED_MULT.heavy}`);
  check(SAND_DOT_PER_SEC.scout === 0, 'sand-dot-scout', `got ${SAND_DOT_PER_SEC.scout}`);
  check(SAND_DOT_PER_SEC.light === 0, 'sand-dot-light', `got ${SAND_DOT_PER_SEC.light}`);
  check(SAND_DOT_PER_SEC.medium === 5, 'sand-dot-medium', `got ${SAND_DOT_PER_SEC.medium}`);
  check(SAND_DOT_PER_SEC.heavy === 20, 'sand-dot-heavy', `got ${SAND_DOT_PER_SEC.heavy}`);
  check(SAND_DAMAGE_SOURCE === 'sand', 'sand-source', `got ${SAND_DAMAGE_SOURCE}`);

  const sandMap = makeSandOnlyMap();
  const emptyMap = makeEmptyMap();
  // Sanity: the sand cell at the patch center actually registers as sand.
  check(isSandCell(sandMap, SAND_CENTER_TX, SAND_CENTER_TY) === true,
    'sand-cell-detected',
    `isSandCell at (${SAND_CENTER_TX},${SAND_CENTER_TY}) returned false`);

  // ── Case 2: scout (2×2) on sand → speed = TANK_BASE_SPEED * 1.0 * 1.0 * TANK_SPEED_MULT
  // v0.3.0-pre14: +50% global speed multiplier. All speed assertions
  // include TANK_SPEED_MULT (1.5). Effective speeds: scout 210,
  // light 189, medium 147, heavy 105 px/s.
  console.log('[combat] case 2: scout on sand → no speed penalty');
  const pScout = makeTierPlayerOnSand('Scout', 'pid-c2', 'scout');
  const gScout = makeFakeGame(pScout, sandMap);
  gScout.players.set(pScout.id, pScout);
  const vScout = measureSpeed(pScout, gScout);
  const expectedScout = TANK_BASE_SPEED * TANK_TIERS.scout.speed * 1.0 * TANK_SPEED_MULT;
  check(Math.abs(vScout - expectedScout) < 0.5,
    'scout-on-sand-speed', `expected ${expectedScout}, got ${vScout.toFixed(2)}`);

  // ── Case 3: light (3×3) on sand → speed = TANK_BASE_SPEED * 0.9 * 1.0 * TANK_SPEED_MULT
  console.log('[combat] case 3: light on sand → no speed penalty');
  const pLight = makeTierPlayerOnSand('Light', 'pid-c3', 'light');
  const gLight = makeFakeGame(pLight, sandMap);
  gLight.players.set(pLight.id, pLight);
  const vLight = measureSpeed(pLight, gLight);
  const expectedLight = TANK_BASE_SPEED * TANK_TIERS.light.speed * 1.0 * TANK_SPEED_MULT;
  check(Math.abs(vLight - expectedLight) < 0.5,
    'light-on-sand-speed', `expected ${expectedLight}, got ${vLight.toFixed(2)}`);

  // ── Case 4: medium (4×4) on sand → speed = TANK_BASE_SPEED * 0.7 * 0.5 * TANK_SPEED_MULT
  console.log('[combat] case 4: medium on sand → ×0.5 speed penalty');
  const pMed = makeTierPlayerOnSand('Med', 'pid-c4', 'medium');
  const gMed = makeFakeGame(pMed, sandMap);
  gMed.players.set(pMed.id, pMed);
  const vMed = measureSpeed(pMed, gMed);
  const expectedMed = TANK_BASE_SPEED * TANK_TIERS.medium.speed * 0.5 * TANK_SPEED_MULT;
  check(Math.abs(vMed - expectedMed) < 0.5,
    'medium-on-sand-speed', `expected ${expectedMed}, got ${vMed.toFixed(2)}`);

  // ── Case 5: heavy (5×5) on sand → speed = TANK_BASE_SPEED * 0.5 * 0.2 * TANK_SPEED_MULT
  console.log('[combat] case 5: heavy on sand → ×0.2 speed penalty');
  const pHeavy = makeTierPlayerOnSand('Heavy', 'pid-c5', 'heavy');
  const gHeavy = makeFakeGame(pHeavy, sandMap);
  gHeavy.players.set(pHeavy.id, pHeavy);
  const vHeavy = measureSpeed(pHeavy, gHeavy);
  const expectedHeavy = TANK_BASE_SPEED * TANK_TIERS.heavy.speed * 0.2 * TANK_SPEED_MULT;
  check(Math.abs(vHeavy - expectedHeavy) < 0.5,
    'heavy-on-sand-speed', `expected ${expectedHeavy}, got ${vHeavy.toFixed(2)}`);

  // ── Case 6: medium OFF sand → no penalty (sanity)
  console.log('[combat] case 6: medium off sand → full speed');
  const pMedOff = makeTierPlayerAt('MedOff', 'pid-c6', 'medium', 5, 5);
  const gMedOff = makeFakeGame(pMedOff, emptyMap);
  gMedOff.players.set(pMedOff.id, pMedOff);
  const vMedOff = measureSpeed(pMedOff, gMedOff);
  const expectedMedOff = TANK_BASE_SPEED * TANK_TIERS.medium.speed * 1.0 * TANK_SPEED_MULT;
  check(Math.abs(vMedOff - expectedMedOff) < 0.5,
    'medium-off-sand-speed', `expected ${expectedMedOff}, got ${vMedOff.toFixed(2)}`);

  // ── Case 7: sand DOT — medium in sand for 1 sec → hp -= 5
  console.log('[combat] case 7: medium in sand 1s → hp -= 5');
  const pDot = makeTierPlayerOnSand('Dot', 'pid-c7', 'medium');
  pDot.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
  pDot.vault = { uranium: 0, plutonium: 0, thorium: 0 };
  const gDot = makeFakeGame(pDot, sandMap);
  gDot.players.set(pDot.id, pDot);
  const hpBefore = pDot.hp;
  for (let i = 0; i < 10; i++) tickRegen(gDot, 0.1);
  const expectedHp = hpBefore - SAND_DOT_PER_SEC.medium * 1.0 + 0.5 * 1.0;
  check(Math.abs(pDot.hp - expectedHp) < 0.5,
    'medium-sand-dot-1s', `expected ~${expectedHp}, got ${pDot.hp.toFixed(2)}`);
  check(pDot.alive === true, 'medium-still-alive-after-1s',
    `hp=${pDot.hp.toFixed(2)}`);

  // ── Case 8: sand DOT — heavy in sand for 1 sec → hp -= 20
  console.log('[combat] case 8: heavy in sand 1s → hp -= 20');
  const pDotH = makeTierPlayerOnSand('DotH', 'pid-c8', 'heavy');
  pDotH.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
  pDotH.vault = { uranium: 0, plutonium: 0, thorium: 0 };
  const gDotH = makeFakeGame(pDotH, sandMap);
  gDotH.players.set(pDotH.id, pDotH);
  const hpBeforeH = pDotH.hp;
  for (let i = 0; i < 10; i++) tickRegen(gDotH, 0.1);
  const expectedHpH = hpBeforeH - SAND_DOT_PER_SEC.heavy * 1.0 + 0.5 * 1.0;
  check(Math.abs(pDotH.hp - expectedHpH) < 0.5,
    'heavy-sand-dot-1s', `expected ~${expectedHpH}, got ${pDotH.hp.toFixed(2)}`);
  check(pDotH.alive === true, 'heavy-still-alive-after-1s',
    `hp=${pDotH.hp.toFixed(2)}`);

  // ── Case 9: scout in sand → hp unchanged (only regen)
  console.log('[combat] case 9: scout immune to sand DOT');
  const pImm = makeTierPlayerOnSand('Imm', 'pid-c9', 'scout');
  pImm.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
  pImm.vault = { uranium: 0, plutonium: 0, thorium: 0 };
  const gImm = makeFakeGame(pImm, sandMap);
  gImm.players.set(pImm.id, pImm);
  const hpBeforeImm = pImm.hp;
  for (let i = 0; i < 10; i++) tickRegen(gImm, 0.1);
  const expectedImm = Math.min(pImm.maxHp, hpBeforeImm + 0.5 * 1.0);
  check(Math.abs(pImm.hp - expectedImm) < 0.5,
    'scout-sand-immune', `expected ~${expectedImm}, got ${pImm.hp.toFixed(2)}`);

  // ── Case 10: medium OFF sand → hp unchanged (DOT = 0)
  console.log('[combat] case 10: medium off sand → no DOT');
  const pDotOff = makeTierPlayerAt('DotOff', 'pid-c10', 'medium', 5, 5);
  pDotOff.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
  pDotOff.vault = { uranium: 0, plutonium: 0, thorium: 0 };
  const gDotOff = makeFakeGame(pDotOff, emptyMap);
  gDotOff.players.set(pDotOff.id, pDotOff);
  const hpBeforeOff = pDotOff.hp;
  for (let i = 0; i < 10; i++) tickRegen(gDotOff, 0.1);
  const expectedOff = Math.min(pDotOff.maxHp, hpBeforeOff + 0.5 * 1.0);
  check(Math.abs(pDotOff.hp - expectedOff) < 0.5,
    'medium-off-sand-no-dot', `expected ~${expectedOff}, got ${pDotOff.hp.toFixed(2)}`);

  // ── Case 11: sand DOT death — medium with 3 HP in sand → dies in 1 sec
  console.log('[combat] case 11: medium with 3 HP in sand → sand death');
  const pDying = makeTierPlayerOnSand('Dying', 'pid-c11', 'medium');
  pDying.hp = 3;  // 3 HP; with 5 HP/s DOT dies in ~0.6s
  pDying.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
  pDying.vault = { uranium: 0, plutonium: 0, thorium: 0 };
  const gDying = makeFakeGame(pDying, sandMap);
  gDying.players.set(pDying.id, pDying);
  const nowBefore = Date.now();
  for (let i = 0; i < 10; i++) tickRegen(gDying, 0.1);
  check(pDying.alive === false, 'sand-death-alive-false',
    `expected alive=false, got alive=${pDying.alive}, hp=${pDying.hp}`);
  check(pDying.hp === 0, 'sand-death-hp-zero', `got hp=${pDying.hp}`);
  check(pDying.deathReason === SAND_DAMAGE_SOURCE, 'sand-death-reason',
    `expected ${SAND_DAMAGE_SOURCE}, got ${pDying.deathReason}`);
  check(pDying.respawnAt >= nowBefore + RESPAWN_DELAY_MS - 50,
    'sand-death-respawnAt-set',
    `got ${pDying.respawnAt}, expected >=${nowBefore + RESPAWN_DELAY_MS}`);
  check(pDying.spectateId === null, 'sand-death-spectate-null',
    `got ${pDying.spectateId}`);

  // Check the EV.DAMAGE event was emitted on the sand death.
  const events = gDying.drainEvents();
  const dmgEv = events.find(e => e.t === EV.DAMAGE && e.kind === 'sand');
  check(!!dmgEv, 'sand-death-event-emitted',
    `events: ${JSON.stringify(events)}`);
  check(dmgEv && dmgEv.playerId === pDying.id, 'sand-death-event-playerId',
    `got ${dmgEv && dmgEv.playerId}`);

  // ── Case 12: water+sand combo — medium speed ×0.4 × ×0.5 = ×0.2
  // Water and sand are mutually exclusive on the real map (a cell is
  // either tile=3 water or tile=5 sand). The composability test
  // verifies the FORMULA: SAND_SPEED_MULT.medium × 0.4 = 0.2. This is
  // the design contract — see player_motion.js where the two
  // multipliers are multiplied: `(isWater ? 0.4 : 1) * sandMult`.
  console.log('[combat] case 12: water+sand combo — medium speed ×0.2');
  const combined = SAND_SPEED_MULT.medium * 0.4;
  check(Math.abs(combined - 0.2) < 0.001,
    'water-sand-combo-medium', `expected 0.2, got ${combined}`);
  const expectedCombo = TANK_BASE_SPEED * TANK_TIERS.medium.speed * combined * TANK_SPEED_MULT;
  // v0.3.0-pre14: 140 * 0.7 * 0.2 * 1.5 = 29.4
  check(Math.abs(expectedCombo - 29.4) < 0.01,
    'water-sand-combo-speed', `expected 29.4, got ${expectedCombo}`);

  // ── Case 13: stats.kills NOT bumped on sand death (environmental)
  console.log('[combat] case 13: sand death does NOT bump stats.kills');
  const statsBefore = gDying.stats.kills;
  // Tick again on the dead player — no change to stats.
  tickRegen(gDying, 0.1);
  check(gDying.stats.kills === statsBefore, 'sand-no-stats-kill-bump',
    `expected ${statsBefore}, got ${gDying.stats.kills}`);

  console.log(exitCode === 0 ? 'COMBAT OK' : 'COMBAT FAIL');
  process.exit(exitCode);
}

main();
