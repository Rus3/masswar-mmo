// MassWar — tank-upgrade tests (v0.3.0-pre21).
//
// Pure-CommonJS, no network. Mirrors the style of tests/builder_bots.js —
// pass/fail, exit 0 on PASS, plain Node, no test framework.
//
// Coverage (per the phase21 spec, 13 cases / 13+ assertions):
//   1. tryAutoUpgrade with botCap='light' promotes scout→light and
//      STOPS at light (does not continue to medium).
//   2. tryAutoUpgrade with botCap=null on a player with 200k res
//      promotes scout→light AND light→medium in a single call.
//   3. tryAutoUpgrade with branch='red' (explicit) sets
//      player.branch === 'red'.
//   4. tryAutoUpgrade without branch → player.branch is one of
//      ['green', 'blue', 'red'] (random pick).
//   5. tryManualUpgrade kind='tier' to='light' for a scout with
//      50k resources → promotes to light, emits EV.UPGRADE.
//   6. tryManualUpgrade kind='tier' to='light' for a scout with
//      5k resources → returns null (insufficient).
//   7. tryManualUpgrade kind='tier' for a heavy player → returns
//      null (already max).
//   8. tryManualUpgrade kind='tier' for a bot at light (cap) → null.
//   9. tryManualUpgrade kind='branch' to='red' for a light player
//      → player.branch === 'red', emits EV.UPGRADE.
//  10. tryManualUpgrade kind='branch' for a scout → returns null.
//  11. tryManualUpgrade kind='branch' to='orange' for a light
//      player → returns null (invalid branch).
//  12. Bot-factory-spawned bot inherits owner.tier (heavy owner →
//      heavy bot).
//  13. Bot-factory-spawned bot.size === TANK_TIERS[bot.tier].size
//      (footprint matches tier).
const {
  TILE, GRID, TILES_X, TILES_Y,
  TANK_TIERS, BRANCH_TYPES, BRANCH_COLORS,
  EV, BOT_MAX_TIER, BOT_FACTORY_SPAWN_INTERVAL_MS,
} = require('../src/constants');
const { makePlayer, tryAutoUpgrade } = require('../src/player');
const { Game } = require('../src/game');
const { tickBotFactories } = require('../src/systems/building_ticks');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// ── Helpers ──────────────────────────────────────────────────────────

// Build a minimal empty map. All cells = 0 (walkable). Bases = [].
function makeEmptyMap() {
  const tiles = new Map();
  const bhp = new Map();
  return { tiles, bhp, bases: [] };
}

// Build a fake "Game" with empty collections + the helpers the
// `tickBotFactories` and `tryManualUpgrade` paths expect. The real
// Game has more state; the tests don't need any of it.
function makeFakeGame(opts) {
  const g = {
    staticMap: makeEmptyMap(),
    players: new Map(),
    items: [],
    buildings: [],
    // v0.3.0-pre22: layer-split arrays. The fake game mirrors the
    // real Game init() shape so the building ticks (which now
    // iterate the layer array) work in tests.
    flatBuildings: [],
    volumetricBuildings: [],
    bullets: [],
    walls: [],
    _events: [],
    emitEvent(ev) { (this._events = this._events || []).push(ev); },
    drainEvents() { const e = this._events || []; this._events = []; return e; },
    // tickBotFactories calls `findEmptySpawn(staticMap, owner.id)`.
    // We don't exercise that path here (we use `snapPlayerToGrid`
    // via a faked `snapPlayerToGrid`), so a minimal no-op shim is
    // enough. The real `findEmptySpawn` lives in src/bot.js.
    snapPlayerToGrid(bot, suggest) {
      const size = bot.size || 2;
      const gx = Math.max(0, Math.floor((suggest && suggest.gridX) || 0));
      const gy = Math.max(0, Math.floor((suggest && suggest.gridY) || 0));
      bot.gridX = gx; bot.gridY = gy;
      bot.px = gx * GRID + (size * GRID) / 2;
      bot.py = gy * GRID + (size * GRID) / 2;
      bot.x = bot.px; bot.y = bot.py;
    },
  };
  return g;
}

// Build a scout player with the given total inventory resources.
// `total` is spread evenly across the 3 ammo types; passing
// `{ uranium: x, plutonium: y, thorium: z }` overrides per-type.
function makeScout(name, total) {
  const p = makePlayer(name, null);
  p.alive = true;
  if (typeof total === 'object' && total !== null) {
    p.inventory = { ...total };
  } else {
    const each = Math.floor((total || 0) / 3);
    p.inventory = { uranium: each, plutonium: each, thorium: (total || 0) - 2 * each };
  }
  return p;
}

// ── Case 1: tryAutoUpgrade with botCap='light' stops at light ──────
function case1() {
  console.log('[upgrade] case 1: botCap=light stops at 3×3 (no medium)');

  const bot = makeScout('BotCapTest', 100000);
  bot.bot = true;   // mark as bot for the pickup path
  // 1st call: scout → light (cost 10 000, have 100 000)
  const r1 = tryAutoUpgrade(bot, () => {}, { botCap: 'light' });
  check(r1 === 'light', 'autoup-cap-promote-light',
    `expected 'light', got ${r1}`);
  check(bot.tier === 'light', 'autoup-cap-tier-light', `got ${bot.tier}`);
  // 2nd call: would be light → medium (cost 100 000), but cap stops it
  const r2 = tryAutoUpgrade(bot, () => {}, { botCap: 'light' });
  check(r2 === null, 'autoup-cap-stop', `expected null, got ${r2}`);
  check(bot.tier === 'light', 'autoup-cap-stays-light', `got ${bot.tier}`);
}

// ── Case 2: tryAutoUpgrade botCap=null on a player cascades ────────
function case2() {
  console.log('[upgrade] case 2: botCap=null cascades scout→light→medium');

  // Player with 200 000 resources — enough for scout→light (10 000)
  // AND light→medium (100 000) in two passes. The pickup-path loop
  // calls tryAutoUpgrade in a tight loop; here we just call it twice.
  const player = makeScout('PlayerCascade', 200000);
  player.bot = false;
  const r1 = tryAutoUpgrade(player, () => {}, { botCap: null });
  check(r1 === 'light', 'autoup-noCap-1-light', `got ${r1}`);
  check(player.tier === 'light', 'autoup-noCap-1-tier', `got ${player.tier}`);
  const r2 = tryAutoUpgrade(player, () => {}, { botCap: null });
  check(r2 === 'medium', 'autoup-noCap-2-medium', `got ${r2}`);
  check(player.tier === 'medium', 'autoup-noCap-2-tier', `got ${player.tier}`);
}

// ── Case 3: tryAutoUpgrade with explicit branch='red' ──────────────
function case3() {
  console.log('[upgrade] case 3: explicit branch= honoured on scout→light');

  const player = makeScout('PlayerBranch', 50000);
  player.bot = false;
  const r = tryAutoUpgrade(player, () => {}, { botCap: null, branch: 'red' });
  check(r === 'light', 'autoup-branch-promoted', `got ${r}`);
  check(player.branch === 'red', 'autoup-branch-red', `got ${player.branch}`);
}

// ── Case 4: tryAutoUpgrade without branch → random pick ─────────────
function case4() {
  console.log('[upgrade] case 4: no-branch opt falls back to random');

  const player = makeScout('PlayerRandom', 50000);
  player.bot = false;
  // Run 20 times; expect at least one of each branch across the runs
  // (very high probability with 3 × 20 = 60 picks). We just need
  // to confirm the value is one of the three valid branches.
  let valid = 0;
  for (let i = 0; i < 20; i++) {
    const p = makeScout(`P${i}`, 50000);
    p.bot = false;
    tryAutoUpgrade(p, () => {}, { botCap: null });
    if (BRANCH_TYPES.includes(p.branch)) valid++;
  }
  check(valid === 20, 'autoup-random-all-valid', `got ${valid}/20 valid`);
}

// ── Case 5: tryManualUpgrade kind='tier' to='light' with 50k res ───
function case5() {
  console.log('[upgrade] case 5: manual tier→light with 50k res');

  const g = new Game({});
  g.init();
  const p = makeScout('ManTier', 50000);
  p.bot = false;
  p.alive = true;
  g.players.set(p.id, p);
  // Drain the init-time events so we only see the manual-upgrade emit.
  g.drainEvents();

  const r = g.tryManualUpgrade(p, 'tier', 'light');
  check(r === 'light', 'manual-tier-light-ok', `got ${r}`);
  check(p.tier === 'light', 'manual-tier-light-tier', `got ${p.tier}`);
  check(p.size === 3, 'manual-tier-light-size', `got ${p.size}`);
  check(p.hp === 200 && p.maxHp === 200, 'manual-tier-light-hp',
    `hp=${p.hp} maxHp=${p.maxHp}`);
  // Drain the events emitted during the manual upgrade. The
  // emitEvent path overrides `t` with Date.now(), so we filter by
  // payload (from/to/kind) instead of the EV.UPGRADE discriminator.
  const upgradeEvs = g.drainEvents().filter(e =>
    e.from === 'scout' && e.to === 'light' && e.kind === 'manual'
    && e.playerId === p.id
  );
  check(upgradeEvs.length >= 1, 'manual-tier-emits-upgrade',
    `got ${upgradeEvs.length} manual UPGRADE events`);
  // Branch was set (scout→light) — either to a random pick or
  // preserved from a prior call. Here `p.branch` is null on entry,
  // so it should be one of the 3.
  check(BRANCH_TYPES.includes(p.branch), 'manual-tier-branch-set',
    `got ${p.branch}`);
}

// ── Case 6: tryManualUpgrade insufficient resources → null ─────────
function case6() {
  console.log('[upgrade] case 6: manual tier→light with 5k res → null');

  const g = new Game({});
  g.init();
  const p = makeScout('ManPoor', 5000);
  p.bot = false;
  p.alive = true;
  g.players.set(p.id, p);
  g.drainEvents();

  const r = g.tryManualUpgrade(p, 'tier', 'light');
  check(r === null, 'manual-tier-poor-null', `got ${r}`);
  check(p.tier === 'scout', 'manual-tier-poor-stays-scout', `got ${p.tier}`);
}

// ── Case 7: tryManualUpgrade for a heavy player → null ──────────────
function case7() {
  console.log('[upgrade] case 7: manual tier on heavy → null');

  const g = new Game({});
  g.init();
  const p = makeScout('ManHeavy', 10000000);
  p.bot = false;
  p.alive = true;
  g.players.set(p.id, p);
  // Skip the 3 promotion steps by directly setting tier to heavy.
  p.tier = 'heavy';
  p.size = TANK_TIERS.heavy.size;
  p.maxHp = TANK_TIERS.heavy.hp;
  p.hp = p.maxHp;
  g.drainEvents();

  const r = g.tryManualUpgrade(p, 'tier', null);
  check(r === null, 'manual-tier-heavy-null', `got ${r}`);
  check(p.tier === 'heavy', 'manual-tier-heavy-stays', `got ${p.tier}`);
}

// ── Case 8: tryManualUpgrade for a bot at light (cap) → null ───────
function case8() {
  console.log('[upgrade] case 8: manual tier on bot at cap → null');

  const g = new Game({});
  g.init();
  const p = makeScout('ManBotCap', 10000000);
  p.bot = true;   // ← key
  p.alive = true;
  g.players.set(p.id, p);
  // Skip directly to light (a bot at light is AT the cap).
  p.tier = 'light';
  p.size = TANK_TIERS.light.size;
  p.maxHp = TANK_TIERS.light.hp;
  p.hp = p.maxHp;
  g.drainEvents();

  const r = g.tryManualUpgrade(p, 'tier', null);
  check(r === null, 'manual-tier-botcap-null', `got ${r}`);
  check(p.tier === 'light', 'manual-tier-botcap-stays', `got ${p.tier}`);
}

// ── Case 9: tryManualUpgrade kind='branch' to='red' → success ──────
function case9() {
  console.log('[upgrade] case 9: manual branch→red on light tank');

  const g = new Game({});
  g.init();
  const p = makeScout('ManBranch', 1000);
  p.bot = false;
  p.alive = true;
  p.tier = 'light';
  p.size = TANK_TIERS.light.size;
  p.maxHp = TANK_TIERS.light.hp;
  p.hp = p.maxHp;
  p.branch = 'green';
  g.players.set(p.id, p);
  g.drainEvents();

  const r = g.tryManualUpgrade(p, 'branch', 'red');
  check(r === 'red', 'manual-branch-red-ok', `got ${r}`);
  check(p.branch === 'red', 'manual-branch-red-set', `got ${p.branch}`);
  // The event was emitted (filter by payload; emitEvent overrides t).
  const evs = g.drainEvents().filter(e =>
    e.kind === 'branch' && e.from === 'green' && e.to === 'red'
    && e.playerId === p.id
  );
  check(evs.length >= 1, 'manual-branch-emits', `got ${evs.length} branch events`);
}

// ── Case 10: tryManualUpgrade kind='branch' on a scout → null ──────
function case10() {
  console.log('[upgrade] case 10: manual branch on scout → null');

  const g = new Game({});
  g.init();
  const p = makeScout('ManScoutBranch', 0);
  p.bot = false;
  p.alive = true;
  g.players.set(p.id, p);
  g.drainEvents();

  const r = g.tryManualUpgrade(p, 'branch', 'red');
  check(r === null, 'manual-branch-scout-null', `got ${r}`);
  check(p.branch === null, 'manual-branch-scout-stays', `got ${p.branch}`);
}

// ── Case 11: tryManualUpgrade kind='branch' with invalid value ─────
function case11() {
  console.log('[upgrade] case 11: manual branch to=orange → null');

  const g = new Game({});
  g.init();
  const p = makeScout('ManBadBranch', 0);
  p.bot = false;
  p.alive = true;
  p.tier = 'light';
  p.size = TANK_TIERS.light.size;
  p.maxHp = TANK_TIERS.light.hp;
  p.hp = p.maxHp;
  p.branch = 'green';
  g.players.set(p.id, p);
  g.drainEvents();

  const r = g.tryManualUpgrade(p, 'branch', 'orange');
  check(r === null, 'manual-branch-orange-null', `got ${r}`);
  check(p.branch === 'green', 'manual-branch-orange-stays', `got ${p.branch}`);
}

// ── Case 12: bot-factory-spawned bot inherits owner tier ───────────
function case12() {
  console.log('[upgrade] case 12: factory bot inherits owner.tier (heavy)');

  // We need to invoke the factory-spawn path. The cleanest way is
  // to add a real bot_factory building to a fake game and call
  // tickBotFactories. But `tickBotFactories` calls `findEmptySpawn`
  // from src/bot.js — that helper walks the real map. For a
  // minimal map it would still find a walkable cell. We seed a
  // small walkable area and add the building.
  const g = makeFakeGame();
  // Build a minimal walkable area. v0.3.0-pre33: with sparse Map,
  // walkable cells are simply those NOT in the map — no need to set
  // every cell to 0 (which would allocate 117M Map entries). The
  // buildInitialMap() above already produces a map with bricks at
  // known coordinates; we only need to delete any blockers in the
  // search area. For this test we just leave the procedural map
  // as-is (findRandomWalkableCell scans until it finds a walkable
  // cell, and the procedural map has plenty of empty cells).

  // Add the owner (a heavy human player).
  const owner = makePlayer('HeavyOwner', null);
  owner.bot = false;
  owner.alive = true;
  owner.tier = 'heavy';
  owner.size = TANK_TIERS.heavy.size;
  owner.maxHp = TANK_TIERS.heavy.hp;
  owner.hp = owner.maxHp;
  owner.branch = null;
  g.players.set(owner.id, owner);

  // Add a bot_factory building owned by the heavy player.
  // v0.3.0-pre22: push to BOTH the legacy `g.buildings` mirror
  // AND `g.volumetricBuildings` (the L3 array that the new
  // tickBotFactories iterates).
  const b = {
    id: 1, kind: 'bot_factory', owner: owner.id, destroyedAt: 0,
    gridX: 6, gridY: 6, size: 3, layer: 1, lastBotAt: 0,
  };
  g.buildings.push(b);
  g.volumetricBuildings.push(b);

  // Force the spawn to fire by setting lastBotAt to long ago.
  b.lastBotAt = Date.now() - BOT_FACTORY_SPAWN_INTERVAL_MS - 1000;

  const spawned = tickBotFactories(g, Date.now());
  check(spawned === 1, 'factory-spawn-1', `got ${spawned}`);

  // Find the spawned bot.
  let bot = null;
  for (const p of g.players.values()) {
    if (p.bot && p.botType === 'factory' && p.id !== owner.id) { bot = p; break; }
  }
  check(!!bot, 'factory-spawn-bot-exists', 'no factory bot found');
  if (bot) {
    check(bot.tier === 'heavy', 'factory-spawn-inherit-tier',
      `got ${bot.tier}`);
  }
}

// ── Case 13: factory-spawned bot.size matches tier table ───────────
function case13() {
  console.log('[upgrade] case 13: factory bot.size === TANK_TIERS[tier].size');

  // Re-use the fake game from case 12 (a heavy owner's factory).
  // We rebuild a fresh fake to keep the test cases independent.
  // v0.3.0-pre33: sparse Map — walkable cells are missing keys, no
  // need to set every cell to 0 (would allocate TILES_X*TILES_Y Map
  // entries). The makeFakeGame() map already has plenty of empty
  // cells for findRandomWalkableCell to succeed.
  const g = makeFakeGame();
  const owner = makePlayer('Owner13', null);
  owner.bot = false; owner.alive = true;
  owner.tier = 'heavy';
  owner.size = TANK_TIERS.heavy.size;
  owner.maxHp = TANK_TIERS.heavy.hp;
  owner.hp = owner.maxHp;
  g.players.set(owner.id, owner);
  const b = {
    id: 1, kind: 'bot_factory', owner: owner.id, destroyedAt: 0,
    gridX: 6, gridY: 6, size: 3, layer: 1, lastBotAt: 0,
  };
  g.buildings.push(b);
  g.volumetricBuildings.push(b);
  b.lastBotAt = Date.now() - BOT_FACTORY_SPAWN_INTERVAL_MS - 1000;
  tickBotFactories(g, Date.now());

  let bot = null;
  for (const p of g.players.values()) {
    if (p.bot && p.botType === 'factory' && p.id !== owner.id) { bot = p; break; }
  }
  check(!!bot, 'case13-bot-exists', 'no factory bot');
  if (bot) {
    const expected = TANK_TIERS[bot.tier].size;
    check(bot.size === expected, 'factory-spawn-size-matches',
      `got size=${bot.size}, expected ${expected} for tier=${bot.tier}`);
    // Footprint = size × size grid cells.
    check(bot.size === 5, 'factory-spawn-size-5', `got ${bot.size}`);
  }
}

// ── Main ────────────────────────────────────────────────────────────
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
  console.log(exitCode === 0 ? 'UPGRADE PASS' : 'UPGRADE FAIL');
  process.exit(exitCode);
}

main();
