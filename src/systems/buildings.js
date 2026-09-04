// MassWar — server: building system (Phase 4a: TZ v0.6 §6.1, §6.3, §11.5).
//
// Wraps the pure data layer in src/building.js with the game-side
// operations: placeBuilding (cost + uniqueness + collision), damageBuilding
// (BigInt math), removeBuilding (clean-up), bulletsVsBuildings (combat
// integration), and a few collision helpers used by player_motion.
//
// All HP arithmetic on walls/doors goes through BigInt() — the wire
// format stores hp / hpMax as JSON strings (TZ §11.5), so we read them
// as BigInt, do the subtraction, and write back as a string.
//
// Uniqueness rules (TZ §6.3)
// ---------------------------
//   spawn   : 1 per player. New build removes the old one.
//   key_flag: 1 per player. Auto-created on first build (0 res cost).
//   factory : multi per player.
//   wall    : multi per player.
//   door    : multi per player.
//
// Cost rules (TZ §6.1)
// --------------------
//   wall  : 10 res × hp_max (hp_max by builder tier).
//   door  : 10× wall cost (×10 by BUILDING_COST_DOOR_MULT).
//   spawn : 100 res (fixed).
//   key_flag: 0 res (auto-create).
//   factory: 1000 res (fixed).
//
// Resources are consumed in the U → P → T order from the player's
// inventory (same as `consumeResourceForShot` in src/player.js).
const {
  TILE, GRID, TILES_X, TILES_Y,
  BUILDING_SIZE, BUILDING_LAYER, BUILDING_FIXED_COST,
  MAX_BUILDINGS_PER_PLAYER, BUILDING_COST_PER_HP, BUILDING_COST_DOOR_MULT,
  EV, RESOURCE_TYPES,
} = require('../constants');
const {
  isValidKind, buildingCost, makeBuilding,
  serializeBuilding, isBuildingBlocking, isFootprintBuildable,
  BUILDING_KINDS,
} = require('../building');
const { totalResources } = require('../player');

// ─── Placement preconditions ──────────────────────────────────────────

// True iff a brand-new building of `kind` at (gridX, gridY) is allowed
// by the *static* map (all size×size cells = ground/empty). This is
// the precondition for any new placement; uniqueness and cap checks
// happen in `placeBuilding` itself.
function canBuildOnCell(map, gridX, gridY, size) {
  return isFootprintBuildable(map, gridX, gridY, size);
}

// All `game.buildings` (and any kind in {wall, door, spawn, key_flag,
// factory}) whose footprint overlaps the size×size box at (gridX, gridY).
// Includes both layer-0 and layer-1 buildings (a key-flag's 3×3 blocks
// other layer-0 placements too).
function buildingsOverlapping(game, gridX, gridY, size) {
  const out = [];
  if (!game || !game.buildings) return out;
  for (const b of game.buildings) {
    if (b.destroyedAt) continue;
    if (b.gridX + b.size <= gridX) continue;
    if (b.gridY + b.size <= gridY) continue;
    if (b.gridX >= gridX + size) continue;
    if (b.gridY >= gridY + size) continue;
    out.push(b);
  }
  return out;
}

// Walkable / buildable cell predicate: combines `canBuildOnCell` (static
// map = ground) with no overlapping existing buildings. Returns true
// iff the (size×size) footprint is completely free.
function isCellBuildable(game, gridX, gridY, size) {
  if (!canBuildOnCell(game.staticMap, gridX, gridY, size)) return false;
  if (buildingsOverlapping(game, gridX, gridY, size).length > 0) return false;
  return true;
}

// ─── Resource consumption (mirrors consumeResourceForShot) ───────────

// Subtract `cost` units from `player.inventory` in the U → P → T order.
// All-or-nothing: if the player doesn't have enough, the inventory is
// NOT mutated and the function returns false. (We track the running
// total against a `before` snapshot and only commit on success.)
// `cost` is a regular Number — the maximum cost in Phase 4a is
// 10 × 10^10 = 10^11, safely within Number.MAX_SAFE_INTEGER (2^53).
function consumeResourcesForBuild(player, cost) {
  if (!player || !player.inventory) return false;
  if (cost <= 0) return true;
  // Snapshot the inventory so we can roll back on failure.
  const before = {
    uranium:   player.inventory.uranium   || 0,
    plutonium: player.inventory.plutonium || 0,
    thorium:   player.inventory.thorium   || 0,
  };
  let remaining = cost;
  for (const t of RESOURCE_TYPES) {
    if (remaining <= 0) break;
    const have = before[t] || 0;
    if (have <= 0) continue;
    const take = Math.min(have, remaining);
    before[t] = have - take;
    remaining -= take;
  }
  if (remaining !== 0) return false;  // not enough — leave inventory intact
  // Commit: write the deducted values back.
  player.inventory.uranium   = before.uranium;
  player.inventory.plutonium = before.plutonium;
  player.inventory.thorium   = before.thorium;
  return true;
}

// Remove the player's existing Spawn / Key-Flag (if any). Wired up to
// `placeBuilding` so a new Spawn/Key-Flag build replaces the old one.
// For other kinds, this is a no-op.
function removeOldUniqueBuilding(player, kind) {
  if (!player) return null;
  if (kind === 'spawn' && player.spawnBuildingId != null) {
    const old = player.buildings.get(player.spawnBuildingId);
    if (old) {
      removeBuildingByRecord(player._game, old);
    }
    player.spawnBuildingId = null;
    return old;
  }
  if (kind === 'key_flag' && player.keyFlagBuildingId != null) {
    const old = player.buildings.get(player.keyFlagBuildingId);
    if (old) {
      removeBuildingByRecord(player._game, old);
    }
    player.keyFlagBuildingId = null;
    return old;
  }
  return null;
}

// ─── placeBuilding (the main entry point) ────────────────────────────

// Attempt to place a new building. Returns { ok, building, reason }.
//   ok:       true iff a building was created
//   building: the new building (when ok=true) or null
//   reason:   human-readable failure reason (when ok=false)
//
// Steps:
//   1. Validate kind, alive player, max-buildings cap
//   2. Check the cell is buildable (no static map blocker, no overlap)
//   3. Compute the cost (BigInt-safe for tier, regular Number for total)
//   4. Subtract from inventory (U → P → T)
//   5. For unique kinds, remove the old Spawn/Key-Flag first
//   6. Create the building, push to game.buildings, link to player
//   7. Emit EV.PLACE_BUILDING (additive on the wire)
function placeBuilding(game, player, kind, gridX, gridY) {
  // 1. validation
  if (!game || !player) return { ok: false, reason: 'no-game' };
  if (!player.alive) return { ok: false, reason: 'dead' };
  if (!isValidKind(kind)) return { ok: false, reason: 'bad-kind' };
  if (!Number.isInteger(gridX) || !Number.isInteger(gridY)) {
    return { ok: false, reason: 'bad-coords' };
  }
  const size = BUILDING_SIZE[kind];
  if (!player.buildings) player.buildings = new Map();
  if (player.buildings.size >= MAX_BUILDINGS_PER_PLAYER) {
    return { ok: false, reason: 'cap' };
  }
  // 2. cell buildable
  if (!isCellBuildable(game, gridX, gridY, size)) {
    return { ok: false, reason: 'cell-blocked' };
  }
  // 3. cost
  const cost = buildingCost(kind, player.tier);
  if (cost < 0) return { ok: false, reason: 'bad-cost' };
  // 4. consume resources (no consume for key_flag — it auto-creates)
  if (cost > 0) {
    if (totalResources(player) < cost) {
      return { ok: false, reason: 'insufficient-resources' };
    }
    if (!consumeResourcesForBuild(player, cost)) {
      return { ok: false, reason: 'insufficient-resources' };
    }
  }
  // 5. uniqueness — old Spawn/Key-Flag is silently replaced
  // We attach _game on the player (idempotent) so removeOldUniqueBuilding
  // can call removeBuildingByRecord. This is server-side only; nothing
  // on the wire mentions _game.
  player._game = game;
  removeOldUniqueBuilding(player, kind);
  // 6. create the building
  const b = makeBuilding(kind, gridX, gridY, player.id, player.tier);
  game.buildings.push(b);
  player.buildings.set(b.id, b);
  if (kind === 'spawn')       player.spawnBuildingId = b.id;
  if (kind === 'key_flag')    player.keyFlagBuildingId = b.id;
  if (kind === 'factory')     player.factoryBuildingIds.push(b.id);
  // 7. emit
  if (typeof game.emitEvent === 'function') {
    game.emitEvent({
      t: EV.PLACE_BUILDING,
      id: b.id,
      kind: b.kind,
      owner: b.owner,
      gridX: b.gridX, gridY: b.gridY,
      size: b.size,
      hp: b.hp, hpMax: b.hpMax,
    });
  }
  return { ok: true, building: b, reason: null };
}

// ─── damageBuilding (BigInt arithmetic) ──────────────────────────────

// Apply `dmg` (Number) to a building's `hp`. Uses BigInt to stay exact
// for values > 2^53 (heavy wall 10B is well within 2^53, but a fully
// upgraded wall can exceed it — TZ §11.5 calls for BigInt throughout).
// Returns { dead, b } — `dead` is true when hp reaches 0n. `b.hp` is
// updated in place as a string. Side effect: emits BUILDING_DAMAGE
// (every hit) and, on death, BUILDING_DESTROY.
function damageBuilding(game, b, dmg, atX, atY) {
  if (!b || typeof dmg !== 'number' || dmg <= 0) return { dead: false, b };
  // Layer-0 buildings are functionally indestructible in Phase 4a —
  // bullets ignore them (Phase 5 will add the key-flag mechanic).
  if (BUILDING_LAYER[b.kind] !== 1) return { dead: false, b };
  let hpBig, dmgBig;
  try {
    hpBig = BigInt(b.hp || '0');
    dmgBig = BigInt(Math.floor(dmg));
  } catch {
    return { dead: false, b };
  }
  const newHp = hpBig > dmgBig ? hpBig - dmgBig : 0n;
  b.hp = newHp.toString();
  if (typeof game !== 'undefined' && game && typeof game.emitEvent === 'function') {
    game.emitEvent({
      t: EV.BUILDING_DAMAGE,
      id: b.id,
      kind: b.kind,
      owner: b.owner,
      // Impact position (px coords, screen space). Either the actual
      // bullet position (when atX/atY provided by caller) or the
      // building center as a fallback. Used by the client to spawn
      // the hit-spark at the right pixel. Phase 5 UX (snap 40).
      x: (typeof atX === 'number') ? atX : (b.px + (b.size || 1) * GRID / 2),
      y: (typeof atY === 'number') ? atY : (b.py + (b.size || 1) * GRID / 2),
      dmg: Math.floor(dmg),
      hp: b.hp,
      hpMax: b.hpMax,
    });
  }
  if (newHp === 0n) {
    if (typeof game !== 'undefined' && game && typeof game.emitEvent === 'function') {
      game.emitEvent({
        t: EV.BUILDING_DESTROY,
        id: b.id,
        kind: b.kind,
        owner: b.owner,
        gridX: b.gridX, gridY: b.gridY,
        size: b.size,
      });
    }
    return { dead: true, b };
  }
  return { dead: false, b };
}

// ─── removeBuilding ───────────────────────────────────────────────────

// Remove a building from the game (by reference). Cleans up the
// game.buildings array, the player.buildings map, and the player's
// uniqueness IDs (spawnBuildingId / keyFlagBuildingId / factoryBuildingIds).
// Idempotent: a no-op if `b` is already destroyed or unknown.
function removeBuilding(game, b) {
  if (!game || !b) return false;
  const idx = game.buildings.indexOf(b);
  if (idx < 0) return false;
  b.destroyedAt = Date.now();
  game.buildings.splice(idx, 1);
  // Clean up player records
  for (const p of game.players.values()) {
    if (!p || !p.buildings) continue;
    if (p.buildings.has(b.id)) {
      p.buildings.delete(b.id);
      if (p.spawnBuildingId === b.id)    p.spawnBuildingId = null;
      if (p.keyFlagBuildingId === b.id)  p.keyFlagBuildingId = null;
      if (Array.isArray(p.factoryBuildingIds)) {
        const i = p.factoryBuildingIds.indexOf(b.id);
        if (i >= 0) p.factoryBuildingIds.splice(i, 1);
      }
    }
  }
  return true;
}

// Internal alias used by removeOldUniqueBuilding (same behaviour, just
// called with a known building record).
function removeBuildingByRecord(game, b) { return removeBuilding(game, b); }

// ─── Combat integration: bullets vs buildings ───────────────────────

// Circle-vs-rect test (axis-aligned). A bullet has radius BULLET_RADIUS
// (server constant 3 px). Treat the building as a rect from (px, py) to
// (px + size*GRID, py + size*GRID). The bullet's center (bx, by) is
// considered overlapping if the distance to the closest point on the
// rect is < radius.
function bulletHitsBuilding(b, bx, by, r) {
  if (!b) return false;
  const left = b.px, top = b.py;
  const right = b.px + b.size * GRID;
  const bottom = b.py + b.size * GRID;
  const cx = Math.max(left, Math.min(bx, right));
  const cy = Math.max(top, Math.min(by, bottom));
  const dx = bx - cx, dy = by - cy;
  return (dx * dx + dy * dy) < (r * r);
}

// Process all bullets against all layer-1 buildings. Called from
// game.tick() right after bulletsVsWalls(). On hit:
//   - bullet.hp -= 1
//   - damageBuilding (BigInt math)
//   - if building died, removeBuilding (emits BUILDING_DESTROY)
//
// Bullet-vs-bullet: not implemented (Phase 9+).
// Bullet-vs-player: handled by `bulletsVsPlayers` in src/systems/combat.js.
function bulletsVsBuildings(game) {
  if (!game || !game.bullets || !game.buildings) return;
  // Filter layer-1 buildings (walls + doors). Layer-0 buildings are
  // bullet-immune in Phase 4a.
  const targets = game.buildings.filter(b => !b.destroyedAt && BUILDING_LAYER[b.kind] === 1);
  if (targets.length === 0) return;
  const bulletR = 3;  // BULLET_RADIUS; mirror of src/constants.js
  for (let i = game.bullets.length - 1; i >= 0; i--) {
    const bul = game.bullets[i];
    if (bul.dead) continue;
    for (const bld of targets) {
      if (!bulletHitsBuilding(bld, bul.x, bul.y, bulletR)) continue;
      // Hit. Damage the building and degrade the bullet.
      const dmg = bul.dmg || 0;
      const result = damageBuilding(game, bld, dmg, bul.x, bul.y);
      bul.hp = (bul.hp || 0) - 1;
      if (bul.hp <= 0) {
        game.bullets.splice(i, 1);
      }
      if (result.dead) {
        removeBuilding(game, bld);
      }
      break; // one building per bullet per tick
    }
  }
}

// ─── Collision: player vs building (called from player_motion) ───────

// Push-out correction for a player circle against a building rect. Used
// by player_motion for layer-1 buildings (the player can't enter a
// wall/door). Returns { nx, ny, depth } or null. Mirrors the
// `collideStaticCircle` shape from src/world.js.
function collideBuilding(b, cx, cy, r) {
  if (!b) return null;
  const left = b.px, top = b.py;
  const right = b.px + b.size * GRID;
  const bottom = b.py + b.size * GRID;
  const closestX = Math.max(left, Math.min(cx, right));
  const closestY = Math.max(top, Math.min(cy, bottom));
  const dx = cx - closestX, dy = cy - closestY;
  const d2 = dx * dx + dy * dy;
  if (d2 < r * r) {
    const d = Math.sqrt(d2) || 0.0001;
    return { nx: dx / d, ny: dy / d, depth: r - d, building: b };
  }
  return null;
}

// Resolve a player's center against ALL blocking buildings, picking
// the deepest hit. Used by player_motion before the next grid step.
function collideBuildings(game, cx, cy, r) {
  if (!game || !game.buildings) return null;
  let best = null;
  for (const b of game.buildings) {
    if (b.destroyedAt) continue;
    if (!isBuildingBlocking(b)) continue;
    const c = collideBuilding(b, cx, cy, r);
    if (c && (!best || c.depth > best.depth)) best = c;
  }
  return best;
}

// ─── Snapshot helper ─────────────────────────────────────────────────

// Build the `buildings` array for the SNAPSHOT message. Filters out
// destroyed (or never-finalised) buildings and returns the serialized
// wire form. Used by Game.buildSnapshot().
function snapshotBuildings(game) {
  if (!game || !game.buildings) return [];
  return game.buildings
    .filter(b => !b.destroyedAt)
    .map(serializeBuilding);
}

module.exports = {
  canBuildOnCell,
  buildingsOverlapping,
  isCellBuildable,
  consumeResourcesForBuild,
  placeBuilding,
  damageBuilding,
  removeBuilding,
  removeBuildingByRecord,
  bulletsVsBuildings,
  collideBuilding,
  collideBuildings,
  snapshotBuildings,
};
