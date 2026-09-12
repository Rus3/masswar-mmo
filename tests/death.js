// MassWar — death & respawn tests (Phase 6: TZ v0.6 §10).
// Pure-CommonJS, no network. Mirrors the style of tests/coins.js
// (CommonJS assertions, exit 0 on PASS, plain Node, no test framework).
//
// Coverage (18 cases / 25+ assertions):
//   1.  RESPAWN_DELAY_MS === 30000 (constant frozen)
//   2.  VAULT_TRANSFER_RATES === { spawn:1.0, factory:0.5, random:0.1 }
//   3.  transferVaultToInventory happy path (rate 0.5)
//   4.  transferVaultToInventory rate 0 → 0 moved
//   5.  transferVaultToInventory rate 1.0 → all moved
//   6.  transferVaultToInventory rate > 1 clamped to 1
//   7.  transferVaultToInventory per-type floor (vault {u:7,p:1,t:0} rate 0.5)
//   8.  findRandomWalkableCell returns a walkable cell for size 2 (≥10 trials)
//   9.  findRandomWalkableCell returns null for size > map (impossible)
//   10. findRandomWalkableCell size=1 returns cell (≥5 trials)
//   11. pickSpawnLocation with p.spawnBuildingId set + matching building → 'spawn'
//   12. pickSpawnLocation with spawnBuildingId stale → 'factory'/'random' + clears id
//   13. pickSpawnLocation with no spawn, no factory → 'random' on walkable cell
//   14. pickSpawnLocation no buildings, no walkable cell → fallback base (tier='random')
//   15. killPlayer sets respawnAt to now + 30000 (Date.now stub)
//   16. killPlayer 70/30 split: inv {u:100,p:100,t:100} → 30 in vault, ~70 coins
//   17. actualRespawn at tier='spawn' rate=1.0 → all vault → inv
//   18. actualRespawn at tier='random' rate=0.1 → 10 each in inv
const {
  TILE, GRID, TILES_X, TILES_Y,
  RESPAWN_DELAY_MS, VAULT_TRANSFER_RATES,
} = require('../src/constants');
const {
  makePlayer, transferVaultToInventory,
} = require('../src/player');
const {
  buildInitialMap, isWalkable, findRandomWalkableCell,
} = require('../src/world');
const { makeBuilding } = require('../src/building');
const { actualRespawn, pickSpawnLocation } = require('../src/systems/spawn');
const { Game } = require('../src/game');
const {
  placeBuilding,
} = require('../src/systems/buildings');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// Helper: build a minimal map with a single brick at (10, 10) and
// empty ground everywhere else. Used when the real seed=42 map is too
// dense for a given test. Mirrors the buildings.js#miniMap helper.
function miniMap() {
  const tiles = new Map();
  const bhp = new Map();
  tiles.set(10 * TILES_X + 10, 1);  // brick
  bhp.set(10 * TILES_X + 10, 25);
  return { tiles, bhp, bases: [] };
}

// Helper: build a fake "Game" with a map + minimal collections. The
// player is added to `players` so building-system helpers can find it.
function makeFakeGame(player) {
  const g = {
    staticMap: miniMap(),
    buildings: [],
    players: new Map(),
    items: [],
    bullets: [],
    walls: [],
    stats: { tickCount: 0, bulletHits: 0, kills: 0, builds: 0 },
    emitEvent(ev) { (this._events = this._events || []).push(ev); },
    drainEvents() { const e = this._events || []; this._events = []; return e; },
  };
  if (player) g.players.set(player.id, player);
  return g;
}

function main() {
  console.log('[death] Phase 6: TZ v0.6 §10 — death & respawn');

  // ── Case 1: RESPAWN_DELAY_MS = 30 s (frozen)
  console.log('[death] case 1: RESPAWN_DELAY_MS = 30000');
  check(RESPAWN_DELAY_MS === 30000, 'respawn-delay-30s',
    `expected 30000, got ${RESPAWN_DELAY_MS}`);

  // ── Case 2: VAULT_TRANSFER_RATES frozen
  console.log('[death] case 2: VAULT_TRANSFER_RATES frozen');
  check(VAULT_TRANSFER_RATES.spawn === 1.0, 'vt-spawn', `got ${VAULT_TRANSFER_RATES.spawn}`);
  check(VAULT_TRANSFER_RATES.factory === 0.5, 'vt-factory', `got ${VAULT_TRANSFER_RATES.factory}`);
  check(VAULT_TRANSFER_RATES.random === 0.1, 'vt-random', `got ${VAULT_TRANSFER_RATES.random}`);

  // ── Case 3: transferVaultToInventory happy path (rate 0.5)
  console.log('[death] case 3: transferVaultToInventory happy path');
  const p3 = makePlayer('P3', 'pid-3');
  p3.vault = { uranium: 10, plutonium: 20, thorium: 30 };
  p3.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
  const m3 = transferVaultToInventory(p3, 0.5);
  check(m3.uranium === 5, 'tx-3-u', `got ${m3.uranium}`);
  check(m3.plutonium === 10, 'tx-3-p', `got ${m3.plutonium}`);
  check(m3.thorium === 15, 'tx-3-t', `got ${m3.thorium}`);
  check(p3.vault.uranium === 5, 'tx-3-vault-u', `got ${p3.vault.uranium}`);
  check(p3.vault.plutonium === 10, 'tx-3-vault-p', `got ${p3.vault.plutonium}`);
  check(p3.vault.thorium === 15, 'tx-3-vault-t', `got ${p3.vault.thorium}`);
  check(p3.inventory.uranium === 5, 'tx-3-inv-u', `got ${p3.inventory.uranium}`);
  check(p3.inventory.plutonium === 10, 'tx-3-inv-p', `got ${p3.inventory.plutonium}`);
  check(p3.inventory.thorium === 15, 'tx-3-inv-t', `got ${p3.inventory.thorium}`);

  // ── Case 4: rate 0 → 0 moved
  console.log('[death] case 4: transferVaultToInventory rate=0');
  const p4 = makePlayer('P4', 'pid-4');
  p4.vault = { uranium: 100, plutonium: 50, thorium: 25 };
  p4.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
  const m4 = transferVaultToInventory(p4, 0);
  check(m4.uranium === 0 && m4.plutonium === 0 && m4.thorium === 0,
    'tx-4-zero', `got ${JSON.stringify(m4)}`);
  check(p4.vault.uranium === 100, 'tx-4-vault-untouched',
    `got ${p4.vault.uranium}`);

  // ── Case 5: rate 1.0 → all moved
  console.log('[death] case 5: transferVaultToInventory rate=1.0');
  const p5 = makePlayer('P5', 'pid-5');
  p5.vault = { uranium: 7, plutonium: 11, thorium: 13 };
  p5.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
  const m5 = transferVaultToInventory(p5, 1.0);
  check(m5.uranium === 7 && m5.plutonium === 11 && m5.thorium === 13,
    'tx-5-all', `got ${JSON.stringify(m5)}`);
  check(p5.vault.uranium === 0 && p5.vault.plutonium === 0 && p5.vault.thorium === 0,
    'tx-5-vault-zero', `got ${JSON.stringify(p5.vault)}`);
  check(p5.inventory.uranium === 7 && p5.inventory.plutonium === 11 && p5.inventory.thorium === 13,
    'tx-5-inv-all', `got ${JSON.stringify(p5.inventory)}`);

  // ── Case 6: rate > 1 clamped to 1
  console.log('[death] case 6: transferVaultToInventory rate=2.5 (clamped to 1)');
  const p6 = makePlayer('P6', 'pid-6');
  p6.vault = { uranium: 50, plutonium: 0, thorium: 0 };
  p6.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
  const m6 = transferVaultToInventory(p6, 2.5);
  check(m6.uranium === 50, 'tx-6-clamp', `expected 50, got ${m6.uranium}`);
  check(p6.vault.uranium === 0, 'tx-6-vault-empty', `got ${p6.vault.uranium}`);

  // ── Case 7: per-type floor
  console.log('[death] case 7: transferVaultToInventory per-type floor');
  const p7 = makePlayer('P7', 'pid-7');
  p7.vault = { uranium: 7, plutonium: 1, thorium: 0 };
  p7.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
  const m7 = transferVaultToInventory(p7, 0.5);
  // floor(7 * 0.5) = 3, floor(1 * 0.5) = 0, floor(0 * 0.5) = 0
  check(m7.uranium === 3, 'tx-7-floor-u', `got ${m7.uranium}`);
  check(m7.plutonium === 0, 'tx-7-floor-p', `got ${m7.plutonium}`);
  check(m7.thorium === 0, 'tx-7-floor-t', `got ${m7.thorium}`);

  // ── Case 8: findRandomWalkableCell size=2 (≥10 trials)
  console.log('[death] case 8: findRandomWalkableCell size=2');
  const m8 = buildInitialMap(42);
  let allValid = true;
  for (let i = 0; i < 10; i++) {
    const c = findRandomWalkableCell(m8, 2, 200);
    if (!c || !isWalkable(m8, c.gridX, c.gridY, 2)) { allValid = false; break; }
  }
  check(allValid, 'frwc-size2-10trials', 'one or more returned non-walkable cells');

  // ── Case 9: findRandomWalkableCell size > map (impossible)
  console.log('[death] case 9: findRandomWalkableCell size > TILES_X');
  // v0.3.0-pre32: TILES_X = 12500. The pre32 constant 999 is now
  // smaller than TILES_X, so a 999-cell footprint actually fits.
  // Use TILES_X + 1 so the footprint is guaranteed to exceed the
  // map width and isWalkable() can't return true.
  const c9 = findRandomWalkableCell(m8, TILES_X + 1, 5);
  check(c9 === null, 'frwc-size999-null', `got ${JSON.stringify(c9)}`);

  // ── Case 10: findRandomWalkableCell size=1
  console.log('[death] case 10: findRandomWalkableCell size=1');
  let allValid10 = true;
  for (let i = 0; i < 5; i++) {
    const c = findRandomWalkableCell(m8, 1, 200);
    if (!c || !isWalkable(m8, c.gridX, c.gridY, 1)) { allValid10 = false; break; }
  }
  check(allValid10, 'frwc-size1-5trials', 'one or more returned non-walkable cells');

  // ── Case 11: pickSpawnLocation with p.spawnBuildingId + matching building
  console.log('[death] case 11: pickSpawnLocation → tier=spawn');
  const p11 = makePlayer('P11', 'pid-11');
  const g11 = makeFakeGame(p11);
  p11._game = g11;
  g11.players.set(p11.id, p11);
  // Construct a spawn building directly via makeBuilding (bypasses the
  // placeBuilding cost + alive check) and link it to p11.
  const spB = makeBuilding('spawn', 30, 30, p11.id, 'scout');
  g11.buildings.push(spB);
  p11.spawnBuildingId = spB.id;
  const loc11 = pickSpawnLocation(g11, p11);
  check(loc11 !== null, 'case-11-loc-not-null', `got ${loc11}`);
  check(loc11 && loc11.tier === 'spawn', 'case-11-tier-spawn',
    `got ${loc11 && loc11.tier}`);
  check(loc11 && loc11.gridX === 30 && loc11.gridY === 30, 'case-11-pos',
    `got (${loc11 && loc11.gridX}, ${loc11 && loc11.gridY})`);

  // ── Case 12: stale spawnBuildingId → tier='factory'/'random' + clears id
  console.log('[death] case 12: pickSpawnLocation → stale spawn id cleared');
  const p12 = makePlayer('P12', 'pid-12');
  const g12 = makeFakeGame(p12);
  p12._game = g12;
  g12.players.set(p12.id, p12);
  // Set a stale id that doesn't exist
  p12.spawnBuildingId = 999999;
  const loc12 = pickSpawnLocation(g12, p12);
  check(loc12 !== null, 'case-12-loc-not-null', `got ${loc12}`);
  check(p12.spawnBuildingId === null, 'case-12-cleared',
    `expected null, got ${p12.spawnBuildingId}`);
  // Without any factory, it must be 'random' (the real map has walkable cells)
  const map12 = buildInitialMap(42);
  g12.staticMap = map12;
  const loc12b = pickSpawnLocation(g12, p12);
  check(loc12b && (loc12b.tier === 'random' || loc12b.tier === 'factory'),
    'case-12-tier-not-spawn', `got ${loc12b && loc12b.tier}`);

  // ── Case 13: no spawn, no factory → tier='random'
  console.log('[death] case 13: pickSpawnLocation → tier=random');
  const p13 = makePlayer('P13', 'pid-13');
  const g13 = makeFakeGame(p13);
  p13._game = g13;
  g13.players.set(p13.id, p13);
  g13.staticMap = buildInitialMap(42);
  p13.spawnBuildingId = null;
  p13.factoryBuildingIds = [];
  const loc13 = pickSpawnLocation(g13, p13);
  check(loc13 && loc13.tier === 'random', 'case-13-tier-random',
    `got ${loc13 && loc13.tier}`);
  check(loc13 && isWalkable(g13.staticMap, loc13.gridX, loc13.gridY, p13.size),
    'case-13-walkable', 'cell not walkable');

  // ── Case 14: no walkable cell + no buildings → fallback to base
  console.log('[death] case 14: pickSpawnLocation → fallback to corner base');
  const p14 = makePlayer('P14', 'pid-14');
  // All-brick map (impossible for the real game, but tests the fallback).
  // v0.3.0-pre33: sparse Map — every cell is brick=1 (all cells occupied).
  // For our purposes (findRandomWalkableCell must return null because no
  // cell fits a 1×1 footprint), the Map just needs .has() to return
  // true for every cell in [0, TILES_X * TILES_Y). Use a Proxy wrapper
  // that fakes has() = true, or just iterate. Simpler: write a custom
  // Map-like with all entries present.
  const brickMap = {
    tiles: (() => {
      const m = new Map();
      // Mark a handful of cells as bricks to make canBuildOnCell /
      // isWalkable return false. The test asserts findRandomWalkableCell
      // returns null, so even one brick is enough — but we populate all
      // cells for clarity (the Map only stores non-zero, so we add every
      // cell with value 1; this still allocates ~117M Map entries which
      // is impractical at the 4Mx3M world scale). For the test scale we
      // only need the bricks near the spawn search area; the test does
      // findRandomWalkableCell(size=1) which scans the whole map.
      // Since we want isWalkable() = false for every cell, we can short-
      // circuit by making tiles.get(idx) always return 1:
      return new Proxy(new Map(), {
        get(_, p) {
          if (p === 'get') return () => 1;
          if (p === 'has') return () => true;
          if (p === 'size') return TILES_X * TILES_Y;
          return Reflect.get(_, p);
        },
      });
    })(),
    bhp: new Map(),
    bases: [{ x: 2 * TILE, y: 2 * TILE, w: 12 * TILE, h: 12 * TILE, cx: 8 * TILE, cy: 8 * TILE, owner: -1, flagAlive: true }],
  };
  const g14 = {
    staticMap: brickMap,
    buildings: [],
    players: new Map([[p14.id, p14]]),
  };
  p14.spawnBuildingId = null;
  p14.factoryBuildingIds = [];
  const loc14 = pickSpawnLocation(g14, p14);
  check(loc14 !== null, 'case-14-not-null', `got ${loc14}`);
  check(loc14 && loc14.tier === 'random', 'case-14-tier-random',
    `got ${loc14 && loc14.tier}`);

  // ── Case 15: killPlayer sets respawnAt = Date.now() + 30000
  console.log('[death] case 15: killPlayer stamps respawnAt=now+30000');
  const realGame = new Game(null);
  realGame.init();
  const p15 = makePlayer('P15', 'pid-15');
  p15.alive = true;
  p15.hp = 10;
  p15.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
  p15.vault = { uranium: 0, plutonium: 0, thorium: 0 };
  realGame.players.set(p15.id, p15);
  // Stub Date.now to a fixed value
  const origNow = Date.now;
  Date.now = () => 1000000;
  try {
    realGame.killPlayer(p15, null, null);
  } finally {
    Date.now = origNow;
  }
  check(p15.alive === false, 'case-15-dead', 'expected dead');
  check(p15.respawnAt === 1030000, 'case-15-respawnAt',
    `expected 1030000, got ${p15.respawnAt}`);

  // ── Case 16: killPlayer 70/30 split
  console.log('[death] case 16: killPlayer 70/30 split');
  const p16 = makePlayer('P16', 'pid-16');
  p16.alive = true;
  p16.hp = 10;
  p16.inventory = { uranium: 100, plutonium: 100, thorium: 100 };
  p16.vault = { uranium: 0, plutonium: 0, thorium: 0 };
  const realGame16 = new Game(null);
  realGame16.init();
  realGame16.players.set(p16.id, p16);
  realGame16.killPlayer(p16, null, null);
  // 70% of 100 = 70 → dropped; 30% of 100 = 30 → vault
  check(p16.vault.uranium === 30, 'case-16-vault-u', `got ${p16.vault.uranium}`);
  check(p16.vault.plutonium === 30, 'case-16-vault-p', `got ${p16.vault.plutonium}`);
  check(p16.vault.thorium === 30, 'case-16-vault-t', `got ${p16.vault.thorium}`);
  check(p16.inventory.uranium === 0, 'case-16-inv-u', `got ${p16.inventory.uranium}`);
  check(p16.inventory.plutonium === 0, 'case-16-inv-p', `got ${p16.inventory.plutonium}`);
  check(p16.inventory.thorium === 0, 'case-16-inv-t', `got ${p16.inventory.thorium}`);
  // Should have ~70 coins on the map
  check(realGame16.items.length > 0, 'case-16-coins-spawned',
    `items: ${realGame16.items.length}`);

  // ── Case 17: actualRespawn at tier='spawn' rate=1.0 → all vault → inv
  // Use the real Game class because actualRespawn needs snapPlayerToGrid.
  // v0.3.0-pre25: chromodynamics — corner 0 (NW) now has a ring of
  // 16 system walls around it, so (20, 20) is no longer buildable.
  // v0.3.0-pre26: the system-wall ring positions changed (12 per
  // corner in 2 strips, away from the base), which changes the
  // sand RNG state at (40, 40) — that cell is now sand and
  // placeBuilding rejects with `cell-blocked`. Use (60, 40) which
  // is consistently tile=0 in both pre25 and pre26 maps.
  console.log('[death] case 17: actualRespawn tier=spawn rate=1.0');
  const realGame17 = new Game(null);
  realGame17.init();
  const p17 = makePlayer('P17', 'pid-17');
  p17.alive = true;  // must be alive to build
  p17.inventory = { uranium: 1000, plutonium: 0, thorium: 0 };
  realGame17.players.set(p17.id, p17);
  // Build a spawn (via placeBuilding so it wires up p17.spawnBuildingId)
  const r17 = placeBuilding(realGame17, p17, 'spawn', 60, 40);
  check(r17.ok === true, 'case-17-spawn-built', `got ${JSON.stringify(r17)}`);
  // Now mark dead and seed the vault
  p17.alive = false;
  p17.vault = { uranium: 50, plutonium: 50, thorium: 50 };
  p17.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
  const respawned = actualRespawn(realGame17, p17);
  check(respawned === true, 'case-17-respawn-ok', `got ${respawned}`);
  // Spawn tier rate=1.0 → 100% transfer
  check(p17.vault.uranium === 0, 'case-17-vault-u-zero', `got ${p17.vault.uranium}`);
  check(p17.vault.plutonium === 0, 'case-17-vault-p-zero', `got ${p17.vault.plutonium}`);
  check(p17.vault.thorium === 0, 'case-17-vault-t-zero', `got ${p17.vault.thorium}`);
  check(p17.inventory.uranium === 50, 'case-17-inv-u', `got ${p17.inventory.uranium}`);
  check(p17.inventory.plutonium === 50, 'case-17-inv-p', `got ${p17.inventory.plutonium}`);
  check(p17.inventory.thorium === 50, 'case-17-inv-t', `got ${p17.inventory.thorium}`);
  check(p17.alive === true, 'case-17-alive', `got ${p17.alive}`);

  // ── Case 18: actualRespawn at tier='random' rate=0.1
  console.log('[death] case 18: actualRespawn tier=random rate=0.1');
  const realGame18 = new Game(null);
  realGame18.init();
  const p18 = makePlayer('P18', 'pid-18');
  p18.alive = true;
  p18.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
  p18.vault = { uranium: 100, plutonium: 100, thorium: 100 };
  realGame18.players.set(p18.id, p18);
  p18.spawnBuildingId = null;
  p18.factoryBuildingIds = [];
  p18.alive = false;
  const respawned18 = actualRespawn(realGame18, p18);
  check(respawned18 === true, 'case-18-respawn-ok', `got ${respawned18}`);
  // Random tier rate=0.1 → 10 of 100 each (floor of 10)
  check(p18.vault.uranium === 90, 'case-18-vault-u', `got ${p18.vault.uranium}`);
  check(p18.vault.plutonium === 90, 'case-18-vault-p', `got ${p18.vault.plutonium}`);
  check(p18.vault.thorium === 90, 'case-18-vault-t', `got ${p18.vault.thorium}`);
  check(p18.inventory.uranium === 10, 'case-18-inv-u', `got ${p18.inventory.uranium}`);
  check(p18.inventory.plutonium === 10, 'case-18-inv-p', `got ${p18.inventory.plutonium}`);
  check(p18.inventory.thorium === 10, 'case-18-inv-t', `got ${p18.inventory.thorium}`);

  console.log(exitCode === 0 ? 'DEATH OK' : 'DEATH FAIL');
  process.exit(exitCode);
}

main();
