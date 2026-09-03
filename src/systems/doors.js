// MassWar — server: Key-Flag / door-passability tracking (Phase 5).
//
// TZ v0.6 §6.1.1 + §6.2: each player may build a single 3×3 key_flag. When
// a tank's N×N footprint overlaps a foreign key_flag (kind === 'key_flag',
// owner !== player.id), the flag's owner is added to the player's
// `allowedDoorOwners` set. The tank may then pass through that owner's
// door buildings. Walking off the flag clears the allowance (next tick).
//
// Allowed owners are reset every tick, then re-added for whichever flags
// the player is currently overlapping. This is simpler than a timestamp-
// or movement-based invalidation and matches the TZ-stated "while on the
// flag" semantics exactly: a player can only be on a key_flag if the
// flag's footprint intersects the tank's footprint.
//
// `door` buildings (kind === 'door') block tank movement by default; the
// blocking check lives in player_motion.js#tryGridMove, which calls
// isDoorPassable() to honour the allowance.
const {
  TILE, GRID, TILES_X, TILES_Y, BUILDING_SIZE,
} = require('../constants');
const { isBuildingBlocking } = require('../building');

// True iff the (size×size) footprint at (gridX, gridY) overlaps the
// (bX, bY) anchor of `b`. Same shape as `buildingsOverlapping` in
// buildings.js but kept local to avoid a circular import (buildings.js
// imports tickDoors from this file).
function footprintContains(b, gridX, gridY, size) {
  if (!b) return false;
  if (b.gridX + b.size <= gridX) return false;
  if (b.gridY + b.size <= gridY) return false;
  if (b.gridX >= gridX + size) return false;
  if (b.gridY >= gridY + size) return false;
  return true;
}

// True iff the player's tank footprint overlaps a foreign key_flag.
function isOnForeignKeyFlag(game, p) {
  if (!game || !game.buildings || !p || !p.alive) return false;
  const size = p.size || 2;
  for (const b of game.buildings) {
    if (b.destroyedAt) continue;
    if (b.kind !== 'key_flag') continue;
    if (b.owner === p.id) continue;
    if (!footprintContains(b, p.gridX, p.gridY, size)) continue;
    return true;
  }
  return false;
}

// Collect every foreign key_flag the player is currently overlapping.
// Returns an array of { flag, owner } — the owners are added to the
// player's allowedDoorOwners. Empty array when not on any flag.
function collectKeyFlagsUnderPlayer(game, p) {
  const out = [];
  if (!game || !game.buildings || !p || !p.alive) return out;
  const size = p.size || 2;
  for (const b of game.buildings) {
    if (b.destroyedAt) continue;
    if (b.kind !== 'key_flag') continue;
    if (b.owner === p.id) continue;
    if (!footprintContains(b, p.gridX, p.gridY, size)) continue;
    out.push(b);
  }
  return out;
}

// Phase 5 core: refresh every player's allowedDoorOwners set. The set
// is rebuilt every tick from the player's current footprint. If the
// player drove off a flag last tick, the set shrinks (or empties). If
// they drove onto a new flag, the set grows.
//
// This function is idempotent and side-effect free aside from mutating
// p.allowedDoorOwners. No events are emitted from here — the snapshot's
// existing `buildings[]` array already reflects the current world state.
function tickDoors(game) {
  if (!game || !game.players) return;
  for (const p of game.players.values()) {
    if (!p) continue;
    // Lazy-init for legacy players (deserialised before Phase 5).
    if (!p.allowedDoorOwners) p.allowedDoorOwners = new Set();
    // Reset — we only care about owners whose flag the player is
    // CURRENTLY on. This naturally expires a stale allowance when
    // the player walks off the flag.
    p.allowedDoorOwners.clear();
    if (!p.alive) continue;
    for (const flag of collectKeyFlagsUnderPlayer(game, p)) {
      p.allowedDoorOwners.add(flag.owner);
    }
  }
}

// Phase 5: door passability check. `door` is a building record. Returns
// true iff the tank `p` may walk through this door. The rules are:
//   1. The door's own player (door.owner === p.id) is always allowed.
//   2. The door is destroyed (destroyedAt set) → walkable (effectively
//      not a door anymore; isBuildingBlocking() in player_motion
//      handles the layer-0 case, but the door footprint is still
//      occupied — be lenient and pass through).
//   3. The door's owner is in p.allowedDoorOwners (player is currently
//      standing on a foreign key_flag of that owner) → allowed.
//   4. Otherwise: door blocks.
function isDoorPassable(p, door) {
  if (!door) return true;
  if (door.destroyedAt) return true;
  if (door.kind !== 'door') return true;  // not a door — let other checks decide
  if (!p) return false;  // anonymous → blocks
  if (door.owner === p.id) return true;
  if (!p.allowedDoorOwners) return false;
  return p.allowedDoorOwners.has(door.owner);
}

// Enumerate all `door` buildings whose footprint overlaps the
// (size×size) box at (gridX, gridY). Mirrors `buildingsOverlapping` in
// buildings.js but filtered to doors. Returns the array (empty if no
// door overlaps the cell).
function doorsInFootprint(game, gridX, gridY, size) {
  const out = [];
  if (!game || !game.buildings) return out;
  for (const b of game.buildings) {
    if (b.destroyedAt) continue;
    if (b.kind !== 'door') continue;
    if (!footprintContains(b, gridX, gridY, size)) continue;
    out.push(b);
  }
  return out;
}

module.exports = {
  tickDoors,
  isOnForeignKeyFlag,
  collectKeyFlagsUnderPlayer,
  isDoorPassable,
  doorsInFootprint,
  footprintContains,
};
