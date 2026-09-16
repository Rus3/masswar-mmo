// MassWar — spawn tier selection unit tests
//
// Covers src/systems/spawn.js#pickSpawnLocation. Tier order (TZ §10.2):
//   1. Player's Spawn building (if alive, else stale ref cleared)
//   2. Player's Factory buildings (in insertion order)
//   3. Random walkable cell (last-ditch: legacy corner base)
//
// We mock the `game` object: { buildings: [...], staticMap: {bases: [...]} }.
// `pickSpawnLocation(game, player)` is the only function we exercise;
// actualRespawn would require a full Game + EventEmitter.

const { pickSpawnLocation } = require('../src/systems/spawn');
const { buildInitialMap } = require('../src/world');
const { TILES_X, TILES_Y } = require('../src/constants');

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; }
  else { failed++; console.log('  FAIL', msg); }
}
// (note: we removed the eq() helper's only user — keep for symmetry)
function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
void eq;

function makeGame(opts) {
  opts = opts || {};
  const base = {
    buildings: [],
    staticMap: buildInitialMap(42),
  };
  // If opts has its own staticMap (object), use it.
  // If opts.staticMap === true, keep the default (real map).
  if (opts.staticMap && opts.staticMap !== true) {
    base.staticMap = opts.staticMap;
  }
  // buildings override
  if (opts.buildings) base.buildings = opts.buildings;
  return base;
}

console.log('[spawn] case 1: tier 1 — Spawn building used when alive');
{
  const game = makeGame({
    buildings: [
      { id: 'sp1', kind: 'spawn', gridX: 10, gridY: 20, owner: 'p1' },
    ],
  });
  const p = { spawnBuildingId: 'sp1' };
  const loc = pickSpawnLocation(game, p);
  assert(loc && loc.tier === 'spawn', 'tier = spawn');
  assert(loc.gridX === 10 && loc.gridY === 20, 'grid at (10, 20)');
  assert(p.spawnBuildingId === 'sp1', 'stale ref NOT cleared when alive');
}

console.log('[spawn] case 2: tier 1 — stale Spawn ref → cleared, fall through');
{
  const game = makeGame({ buildings: [] });  // sp1 destroyed
  const p = { spawnBuildingId: 'sp1', factoryBuildingIds: [] };
  // No tier 2/3 fallback will produce walkable either (empty staticMap)
  // — expect either factory/random (null) or last-ditch. We just need
  // to verify the stale-ref clear.
  pickSpawnLocation(game, p);
  assert(p.spawnBuildingId === null, 'stale spawn ref cleared');
}

console.log('[spawn] case 3: tier 1 — wrong kind (not spawn) → fall through');
{
  // A wall with the same id as the spawn ref — pickSpawnLocation
  // checks `b.kind === 'spawn'`, so a non-spawn building shouldn't
  // satisfy tier 1.
  const game = makeGame({
    buildings: [{ id: 'sp1', kind: 'wall', gridX: 5, gridY: 5, owner: 'p1' }],
  });
  const p = { spawnBuildingId: 'sp1', factoryBuildingIds: [] };
  pickSpawnLocation(game, p);
  assert(p.spawnBuildingId === null, 'non-spawn building with same id → cleared');
}

console.log('[spawn] case 4: tier 2 — first surviving Factory');
{
  const game = makeGame({
    buildings: [
      { id: 'f1', kind: 'factory', gridX: 30, gridY: 40, owner: 'p1' },
      { id: 'f2', kind: 'factory', gridX: 50, gridY: 60, owner: 'p1' },
    ],
  });
  const p = { spawnBuildingId: null, factoryBuildingIds: ['f1', 'f2'] };
  const loc = pickSpawnLocation(game, p);
  assert(loc && loc.tier === 'factory', 'tier = factory');
  assert(loc.gridX === 30 && loc.gridY === 40, 'first factory used (insertion order)');
}

console.log('[spawn] case 5: tier 2 — skip destroyed Factories, find survivor');
{
  const game = makeGame({
    buildings: [
      { id: 'f1', kind: 'factory', gridX: 1, gridY: 1, owner: 'p1' },
      { id: 'f2', kind: 'factory', gridX: 50, gridY: 60, owner: 'p1' },
    ],
  });
  const p = { spawnBuildingId: null, factoryBuildingIds: ['gone', 'f2'] };
  const loc = pickSpawnLocation(game, p);
  assert(loc && loc.tier === 'factory', 'tier = factory (skip missing)');
  assert(loc.gridX === 50 && loc.gridY === 60, 'second factory used (f1 missing)');
}

console.log('[spawn] case 6: tier 2 — all Factories destroyed → clear array, tier 3');
{
  // No buildings, real map. Should fall to tier 3 (random walkable).
  const game = makeGame({ buildings: [] });
  const p = { spawnBuildingId: null, factoryBuildingIds: ['gone1', 'gone2'] };
  pickSpawnLocation(game, p);
  assert(eq(p.factoryBuildingIds, []), 'all stale → array cleared');
  // tier 3 returns random — we just check no crash.
}

console.log('[spawn] case 7: tier 3 — random walkable cell');
{
  // Use a real staticMap so findRandomWalkableCell has actual data.
  const game = makeGame({ staticMap: true });
  const p = { spawnBuildingId: null, factoryBuildingIds: [] };
  const loc = pickSpawnLocation(game, p);
  assert(loc && loc.tier === 'random', 'tier = random');
  assert(typeof loc.gridX === 'number' && typeof loc.gridY === 'number', 'random cell returned');
  // TILES_X / TILES_Y imported from src/constants (12500 × 9375 after the
  // pre34 world-size bump; old hardcoded 125 × 93 was 100× too small).
  assert(loc.gridX >= 0 && loc.gridX + 2 <= TILES_X, 'within map X bounds (size-2 footprint)');
  assert(loc.gridY >= 0 && loc.gridY + 2 <= TILES_Y, 'within map Y bounds (size-2 footprint)');
}

console.log('[spawn] case 8: tier 3 — no walkable, no bases → null');
{
  // All-sand staticMap (tile=5) → no walkable cells for size-2 tank.
  // v0.3.0-pre33: tiles is a sparse Map (production code uses
  // ``tiles.get(idx) || 0``), not a dense Array. Build the equivalent
  // Map so isWalkable() reads it correctly.
  const allSandTiles = new Map();
  for (let i = 0; i < 16; i++) allSandTiles.set(i, 5);
  const staticMap = {
    tilesX: 4, tilesY: 4,
    tiles: allSandTiles,
    bases: [],
  };
  const game = makeGame({ staticMap });
  const p = { spawnBuildingId: null, factoryBuildingIds: [] };
  // findRandomWalkableCell may or may not exhaust budget on a 4×4
  // map. We're mainly testing that the call doesn't crash and that
  // the tier is consistent (random or null).
  try {
    const loc = pickSpawnLocation(game, p);
    if (loc) {
      assert(loc.tier === 'random', 'tier is random, not spawn/factory');
    } else {
      assert(loc === null, 'returns null gracefully');
    }
  } catch (e) {
    // Acceptable if the impl crashed on malformed map; report so.
    // (We expect it to handle gracefully — fail if it does.)
    failed++; console.log('  FAIL pickSpawnLocation threw on all-sand:', e.message);
  }
}

console.log('[spawn] case 9: tier 1 priority over tier 2');
{
  // Player has both Spawn and Factory — Spawn wins.
  const game = makeGame({
    buildings: [
      { id: 'sp1', kind: 'spawn', gridX: 1, gridY: 1, owner: 'p1' },
      { id: 'f1', kind: 'factory', gridX: 50, gridY: 50, owner: 'p1' },
    ],
  });
  const p = { spawnBuildingId: 'sp1', factoryBuildingIds: ['f1'] };
  const loc = pickSpawnLocation(game, p);
  assert(loc.tier === 'spawn', 'Spawn takes priority over Factory');
  assert(loc.gridX === 1 && loc.gridY === 1, 'uses Spawn location');
}

console.log('[spawn] case 10: no spawnBuildingId, no factoryBuildingIds');
{
  // Player with NO buildings — should not crash, falls to tier 3 / fallback.
  const game = makeGame({ staticMap: true });
  const p = { spawnBuildingId: null, factoryBuildingIds: null };
  const loc = pickSpawnLocation(game, p);
  // null OR random is acceptable. We just check no crash and that
  // we don't return spawn/factory tier.
  if (loc) {
    assert(loc.tier === 'random', 'fallback tier is random');
  }
  // If loc is null, that's also fine (no respawn possible).
}

console.log('passed:', passed, 'failed:', failed);
process.exit(failed === 0 ? 0 : 1);
