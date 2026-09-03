// MassWar — server: spawn / respawn helpers.
//
// Phase 6 (TZ v0.6 §10): Spawn → Factory → Random hierarchy for
// respawn location, with vault → inventory transfer rates per TZ
// §10.3. The source of truth for owned buildings is the player
// record itself — `p.spawnBuildingId` (Phase 4a) and
// `p.factoryBuildingIds[]` (Phase 4a). If a referenced building is
// missing (destroyed/removed), it is silently skipped and the next
// tier is tried. Stale IDs are cleared on the player record so the
// next respawn attempt is fast.
//
// Legacy v0.2.x behaviour (4 corner bases from `staticMap.bases[]`)
// is removed — those bases were a different game. The very last
// "all else failed" fallback still consults `staticMap.bases[]` so
// the game doesn't deadlock on a degenerate map.
//
// PROTOCOL_VERSION=1 unchanged. The 30 s respawn timer, vault
// transfer, and location pick are all server-authoritative.
const { GRID, VAULT_TRANSFER_RATES, RESPAWN_RANDOM_MAX_ATTEMPTS } = require('../constants');
const { respawn, transferVaultToInventory } = require('../player');
const { findRandomWalkableCell } = require('../world');

// Pick the respawn location for `p` on `game` and return a
// `{ gridX, gridY, tier }` object. `tier` is one of
// 'spawn' / 'factory' / 'random' and maps to VAULT_TRANSFER_RATES
// for the vault → inventory transfer. Returns `null` if no
// respawn is possible (no walkable cell anywhere — the next
// respawn tick will retry, the player stays dead).
//
// Tier order is the spec's §10.2 hierarchy:
//   1. Player's Spawn building (1 per player, 1×1). If the
//      referenced building is gone, clear the stale ref and
//      fall through to tier 2.
//   2. Any of the player's surviving Factory buildings (2×2,
//      multi per player). Returned in array order (insertion
//      order = placement order). If all factory IDs are stale,
//      clear the array and fall through to tier 3.
//   3. Random walkable cell on solid ground (Dune-style 1%
//      ground / 99% sand — but currently the procedural map
//      is a richer terrain so the search is rejection-sampled
//      over isWalkable).
// Tier-3 last-ditch: if the random search exhausts its budget,
// fall back to one of the legacy v0.2 corner bases (offset 4
// cells in from the base corner to clear the brick border). This
// keeps the game alive on degenerate maps.
//
// Note: building.kind is a STRING ('spawn' / 'factory' / etc.),
// not the BUILD enum number. The BUILD enum (BUILD.SPAWN = 6) is
// for the client→server wire input mode, not the building record.
function pickSpawnLocation(game, p) {
  // Tier 1: player's Spawn (unique, 1×1)
  if (p.spawnBuildingId) {
    const b = game.buildings.find(x => x.id === p.spawnBuildingId);
    if (b && b.kind === 'spawn') {
      return { gridX: b.gridX, gridY: b.gridY, tier: 'spawn' };
    }
    p.spawnBuildingId = null; // stale ref, clear it
  }
  // Tier 2: any of player's surviving Factories (2×2)
  for (const fid of (p.factoryBuildingIds || [])) {
    const b = game.buildings.find(x => x.id === fid);
    if (b && b.kind === 'factory') {
      return { gridX: b.gridX, gridY: b.gridY, tier: 'factory' };
    }
  }
  p.factoryBuildingIds = []; // all stale, clear
  // Tier 3: random walkable cell on tverdой земле
  const size = (p.tier && p.size) ? p.size : 2;
  const cell = findRandomWalkableCell(game.staticMap, size,
                                      RESPAWN_RANDOM_MAX_ATTEMPTS);
  if (cell) return { ...cell, tier: 'random' };
  // Last-ditch fallback: existing 4 corner base (legacy v0.2 compat).
  // Keeps the game running even on a map with no walkable cells at all.
  const bases = (game.staticMap && game.staticMap.bases) || [];
  if (bases.length) {
    const base = bases[Math.floor(Math.random() * bases.length)];
    return { gridX: (base.x / GRID) + 4, gridY: (base.y / GRID) + 4,
             tier: 'random' };
  }
  return null;
}

// Actually respawn `p` on `game`. Picks a location via
// `pickSpawnLocation`, transfers the per-tier vault rate into the
// inventory, snaps the player to the resolved grid cell, and re-arms
// the player (hp, mass, invul, effects). Returns `true` on success,
// `false` when no respawn was possible (player stays dead; the
// tick loop will retry on the next respawnAt deadline).
//
// `p.base` (the legacy v0.2 corner-base ref) is explicitly cleared —
// Phase 6 ignores the v0.2 base system and any stale value would
// confuse the existing corner-base code paths. The phase 11 cleanup
// pass will remove the field entirely.
function actualRespawn(game, p) {
  const loc = pickSpawnLocation(game, p);
  if (!loc) {
    // No respawn possible — keep player dead until something changes
    // (next respawn timer will retry).
    return false;
  }
  // Vault transfer (per-type floor; additive to inventory)
  const rate = VAULT_TRANSFER_RATES[loc.tier] ?? 0;
  const moved = transferVaultToInventory(p, rate);
  // Snap to grid (handles walkability + sets px/py + x/y)
  game.snapPlayerToGrid(p, { gridX: loc.gridX, gridY: loc.gridY });
  respawn(p, p.gridX, p.gridY);
  // Clear legacy base reference — Phase 6 ignores v0.2 corner bases
  p.base = null;
  p.spectateId = null;
  // Optional: log via existing event system (do NOT spam events; just
  // one respawn event with location tier + moved vault for client HUD)
  if (game.emitEvent) {
    game.emitEvent({ t: 'respawn', by: p.id, tier: loc.tier,
                     moved: { u: moved.uranium, p: moved.plutonium,
                              t: moved.thorium } });
  }
  return true;
}

module.exports = { actualRespawn, pickSpawnLocation };
