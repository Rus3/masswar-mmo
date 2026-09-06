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
// v0.3.0-pre25: chromodynamics v0.7 — respawn by corner (TZ §3.5.7).
// On death:
//   - If the death tile is INSIDE the chosen corner's ring, respawn
//     in the same corner with full inventory (100 000 crystals of
//     the corner color) and reset θ_tank to the corner color.
//   - Otherwise (death in the "field"), respawn in the NEAREST
//     corner (Manhattan distance). The penalty is 50 000 crystals
//     (instead of 100 000) — the "died in field" tax.
//
// PROTOCOL_VERSION=1 unchanged. The 30 s respawn timer, vault
// transfer, and location pick are all server-authoritative.
const { GRID, VAULT_TRANSFER_RATES, RESPAWN_RANDOM_MAX_ATTEMPTS,
  COLOR_CORNERS, COLOR_CORNER_ANGLES, PLAYER_STARTING_CRYSTALS, PLAYER_RESPAWN_PENALTY,
  TANK_TIERS,
} = require('../constants');
const { respawn, transferVaultToInventory, initChromodynamics, addCrystalToInventory,
  removeCrystalFromInventory, findDominantAngle, getShotCost, canCollectCrystal, crystalDamage,
  splitCrystalByColor, recomputeColorAngle,
} = require('../player');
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
  // v0.3.0-pre25: chromodynamics respawn by corner (TZ §3.5.7).
  // If the player has a chosenCorner, use the corner-based
  // respawn path (reset θ_tank + inventory, pick cell in the
  // corner's ring). Otherwise fall back to the legacy
  // Spawn/Factory/Random hierarchy.
  if (p.chosenCorner != null) {
    return chromodynamicsRespawn(game, p);
  }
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

// v0.3.0-pre25: chromodynamics respawn path. Picks a corner
// (chosen corner if death was inside its ring, else nearest by
// Manhattan distance). Resets the player's θ_tank + crystal bag
// to that corner's color, with PLAYER_STARTING_CRYSTALS (100k)
// or PLAYER_RESPAWN_PENALTY (50k) depending on the
// "died-in-field" flag. Spawns at a random walkable cell inside
// the corner's ring (within the static map's base zone + 1
// cell margin).
function chromodynamicsRespawn(game, p) {
  if (!p || p.chosenCorner == null) return false;
  const chosenCorner = p.chosenCorner;
  // Determine the death cell (where the player died). The
  // killPlayer path doesn't store this on the player record, so
  // we use the current gridX/Y if `p.alive` is false. (Both are
  // set to the last known position when the player dies — the
  // body doesn't move, and gridX/Y are only re-derived from
  // motion ticks.)
  const dx = (typeof p.gridX === 'number') ? p.gridX : 0;
  const dy = (typeof p.gridY === 'number') ? p.gridY : 0;
  // Was the death inside the chosen corner's ring? The ring is
  // the 12×12 base zone centered on the corner.
  const base = (game.staticMap && game.staticMap.bases) ? game.staticMap.bases[chosenCorner] : null;
  let inCorner = false;
  if (base) {
    const x0 = base.x / GRID;
    const y0 = base.y / GRID;
    if (dx >= x0 && dx < x0 + 12 && dy >= y0 && dy < y0 + 12) inCorner = true;
  }
  // Pick the respawn corner: chosen if inCorner, else nearest.
  let respawnCorner = chosenCorner;
  if (!inCorner) {
    respawnCorner = nearestCorner(dx, dy, game);
  }
  // Reset θ_tank + crystal bag to the respawn corner's color.
  // Penalty: PLAYER_RESPAWN_PENALTY (50k) if died in field, full
  // PLAYER_STARTING_CRYSTALS (100k) if died in own corner.
  const crystals = inCorner ? PLAYER_STARTING_CRYSTALS : PLAYER_RESPAWN_PENALTY;
  // Use initChromodynamics to reset the bag (overwrites any
  // existing fields). This is intentional — the user spec
  // says: "If the player died but their color shifted (e.g.
  // Red player picked up Blue crystals and became Purple):
  // respawn returns to Red corner, θ_tank resets to Red (0°),
  // inventory = 100k Red (loss of all that was collected)."
  initChromodynamics(p, respawnCorner, crystals);
  // Snap to a walkable cell inside the corner's ring. Reuse
  // the legacy findRandomWalkableCell (size = 2 for scout).
  const size = (p.tier && TANK_TIERS[p.tier] && TANK_TIERS[p.tier].size) || 2;
  const cell = findRandomWalkableCell(game.staticMap, size,
                                      RESPAWN_RANDOM_MAX_ATTEMPTS);
  if (!cell) {
    // No walkable cell — fall back to the base's interior.
    const fb = game.staticMap.bases[respawnCorner];
    game.snapPlayerToGrid(p, { gridX: (fb.x / GRID) + 1, gridY: (fb.y / GRID) + 1 });
  } else {
    // Constrain to the corner's ring (12×12 zone starting at base.x/base.y).
    const fb = game.staticMap.bases[respawnCorner];
    const x0 = fb.x / GRID;
    const y0 = fb.y / GRID;
    let gx = Math.max(x0, Math.min(x0 + 11, cell.gridX));
    let gy = Math.max(y0, Math.min(y0 + 11, cell.gridY));
    game.snapPlayerToGrid(p, { gridX: gx, gridY: gy });
  }
  respawn(p, p.gridX, p.gridY);
  p.base = null;
  p.spectateId = null;
  if (game.emitEvent) {
    game.emitEvent({
      t: 'respawn',
      by: p.id,
      corner: respawnCorner,
      diedInField: !inCorner,
      crystals,
      angle: p.colorAngle,
    });
  }
  return true;
}

// Manhattan-nearest corner to (x, y). Uses the 4 corner bases
// from the static map.
function nearestCorner(x, y, game) {
  if (!game.staticMap || !game.staticMap.bases) return 0;
  let best = 0, bestD = Infinity;
  for (let i = 0; i < game.staticMap.bases.length; i++) {
    const b = game.staticMap.bases[i];
    const bx = b.x / GRID;
    const by = b.y / GRID;
    const d = Math.abs(x - bx) + Math.abs(y - by);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

module.exports = { actualRespawn, pickSpawnLocation, chromodynamicsRespawn, nearestCorner };
