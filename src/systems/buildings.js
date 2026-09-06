// MassWar — server: building system (Phase 4a: TZ v0.6 §6.1, §6.3, §11.5).
//
// Wraps the pure data layer in src/building.js with the game-side
// operations: placeBuilding (cost + uniqueness + collision), damageBuilding
// (BigInt math), repairBuilding (v0.3.0-pre22: owner-only, 1 res = 1 hp),
// removeBuilding (clean-up), bulletsVsBuildings (combat integration), and
// a few collision helpers used by player_motion.
//
// All HP arithmetic on walls/doors goes through BigInt() — the wire
// format stores hp / hpMax as JSON strings (TZ §11.5), so we read them
// as BigInt, do the subtraction, and write back as a string.
//
// v0.3.0-pre22: layer split. The world has 5 layers (per user spec):
//   L0 — base hardness/sand/water (immutable, walks-on).
//   L1 — base hardness only (buildable, either empty OR has a flat).
//   L2 — flat buildings on L1 (spawn/key_flag/factory in 4a; in pre22
//         factory moved to L3, so L2 is now spawn/key_flag/conveyor/
//         teleport). Either empty or has a flat. L1 on top of L2
//         destroys the L2 (EV.FLAT_DESTROYED).
//   L3 — volumetric buildings (wall/door/gun/mine/bot_factory/factory).
//   L4 — mobile objects (tanks, bots).
//   L5 — ghost objects (coins).
//
// placeBuilding routing:
//   L0 kind (flat) on a buildable L1 cell with no L2/L3 overlap →
//     place. If there's an L3, reject `cell-blocked`.
//   L1 kind (volumetric) on a buildable L1 cell → place. If there's
//     an L2 (flat) in the footprint, destroy it (emit
//     EV.FLAT_DESTROYED) and place. If there's an L3, reject
//     `cell-blocked`.
//   L0 on L0 (flat on flat) → reject `cell-blocked` (L0-on-L0 is
//     NOT a "destroy" — only L1-on-L0 is, per user spec).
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
//   repair: 1 res per 1 hp (REPAIR_COST_PER_HP, L3 only, owner only).
//
// Resources are consumed in the U → P → T order from the player's
// inventory (same as `consumeResourceForShot` in src/player.js).
const {
  TILE, GRID, TILES_X, TILES_Y,
  BUILDING_SIZE, BUILDING_LAYER, BUILDING_FIXED_COST,
  MAX_BUILDINGS_PER_PLAYER, BUILDING_COST_PER_HP, BUILDING_COST_DOOR_MULT,
  EV, RESOURCE_TYPES, REPAIR_COST_PER_HP,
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

// All `game.flatBuildings` and `game.volumetricBuildings` whose footprint
// overlaps the size×size box at (gridX, gridY). Includes both layer-0
// and layer-1 buildings (a key-flag's 3×3 blocks other layer-0
// placements too). The legacy `game.buildings` array is kept as a
// mirror for back-compat (read-only here) — we explicitly iterate
// the two new arrays so the overlap check matches the placement
// destination.
function buildingsOverlapping(game, gridX, gridY, size) {
  const out = [];
  if (!game) return out;
  // v0.3.0-pre22: scan both new arrays. The legacy `game.buildings`
  // is a mirror that contains the same objects, so iterating it
  // would double-count. Use the source of truth.
  const scan = (arr) => {
    if (!arr) return;
    for (const b of arr) {
      if (b.destroyedAt) continue;
      if (b.gridX + b.size <= gridX) continue;
      if (b.gridY + b.size <= gridY) continue;
      if (b.gridX >= gridX + size) continue;
      if (b.gridY >= gridY + size) continue;
      out.push(b);
    }
  };
  scan(game.flatBuildings);
  scan(game.volumetricBuildings);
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
//   2. Check the static map (the cell is buildable ground)
//   3. v0.3.0-pre22 "build on flat destroys flat":
//      - If the new kind is L1 (volumetric) and an L0 (flat) building
//        shares the cell, remove the flat(s) FIRST and emit
//        EV.FLAT_DESTROYED for each.
//      - If the new kind is L0 and an L1 (volumetric) is in the cell,
//        reject with `cell-blocked` (don't destroy volumetrics).
//      - If the new kind is L1 and an L1 is in the cell, reject
//        `cell-blocked` (the existing L1 check).
//      - L0 on L0 is rejected as `cell-blocked` (only L1 destroys L0
//        per the user spec).
//   4. Compute the cost (BigInt-safe for tier, regular Number for total)
//   5. Subtract from inventory (U → P → T)
//   6. For unique kinds, remove the old Spawn/Key-Flag first
//   7. Create the building, push to the right array + legacy mirror,
//      link to player
//   8. Emit EV.PLACE_BUILDING (additive on the wire)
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
  // v0.3.0-pre22: lazy init of the layer-split arrays. Older game
  // objects (e.g. ones created in tests) may not have these yet.
  if (!game.flatBuildings) game.flatBuildings = [];
  if (!game.volumetricBuildings) game.volumetricBuildings = [];
  if (!game.buildings) game.buildings = [];  // legacy mirror
  // 2. static map check (the cell must be on ground — tile=0).
  if (!canBuildOnCell(game.staticMap, gridX, gridY, size)) {
    return { ok: false, reason: 'cell-blocked' };
  }
  // 3. v0.3.0-pre22: per-layer overlap check. isCellBuildable
  // (which combines static map + no-overlap) is intentionally NOT
  // called here — we need a finer signal to decide whether to
  // destroy-the-flat or reject.
  const newLayer = BUILDING_LAYER[kind];
  const overlapping = buildingsOverlapping(game, gridX, gridY, size);
  const hasFlat = overlapping.some(b => BUILDING_LAYER[b.kind] === 0);
  const hasVolumetric = overlapping.some(b => BUILDING_LAYER[b.kind] === 1);
  if (newLayer === 1 && hasFlat) {
    // L1 on L0 → destroy the L0 building(s) FIRST, then place.
    for (const old of overlapping) {
      if (BUILDING_LAYER[old.kind] !== 0) continue;
      // Remove from both the layer-specific array and the legacy mirror.
      removeBuildingByRecord(game, old);
      if (typeof game.emitEvent === 'function') {
        game.emitEvent({
          t: EV.FLAT_DESTROYED,
          id: old.id, kind: old.kind,
          gridX, gridY,
          by: player.id,
        });
      }
    }
  } else if (newLayer === 1 && hasVolumetric) {
    // L1 on L1 → reject (volumetric blocks volumetric).
    return { ok: false, reason: 'cell-blocked' };
  } else if (newLayer === 0 && hasVolumetric) {
    // L0 on L1 → reject (don't destroy volumetrics).
    return { ok: false, reason: 'cell-blocked' };
  } else if (newLayer === 0 && hasFlat) {
    // L0 on L0 → reject (only L1 destroys L0, per user spec).
    return { ok: false, reason: 'cell-blocked' };
  }
  // 4. cost
  const cost = buildingCost(kind, player.tier);
  if (cost < 0) return { ok: false, reason: 'bad-cost' };
  // 5. consume resources (no consume for key_flag — it auto-creates)
  if (cost > 0) {
    if (totalResources(player) < cost) {
      return { ok: false, reason: 'insufficient-resources' };
    }
    if (!consumeResourcesForBuild(player, cost)) {
      return { ok: false, reason: 'insufficient-resources' };
    }
  }
  // 6. uniqueness — old Spawn/Key-Flag is silently replaced
  // We attach _game on the player (idempotent) so removeOldUniqueBuilding
  // can call removeBuildingByRecord. This is server-side only; nothing
  // on the wire mentions _game.
  player._game = game;
  removeOldUniqueBuilding(player, kind);
  // 7. create the building
  const b = makeBuilding(kind, gridX, gridY, player.id, player.tier);
  // v0.3.0-pre22: layer-split storage. The building goes into the
  // layer-specific array AND the legacy `game.buildings` mirror.
  // The mirror is read-only-ish: placeBuilding and removeBuilding
  // keep all three in sync. Combat and snapshot helpers iterate
  // the layer-specific array.
  if (newLayer === 0) {
    game.flatBuildings.push(b);
  } else {
    game.volumetricBuildings.push(b);
  }
  game.buildings.push(b);
  player.buildings.set(b.id, b);
  if (kind === 'spawn')       player.spawnBuildingId = b.id;
  if (kind === 'key_flag')    player.keyFlagBuildingId = b.id;
  if (kind === 'factory')     player.factoryBuildingIds.push(b.id);
  // 8. emit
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
// game.buildings array, the layer-specific arrays (flatBuildings /
// volumetricBuildings), the player.buildings map, and the player's
// uniqueness IDs (spawnBuildingId / keyFlagBuildingId / factoryBuildingIds).
// Idempotent: a no-op if `b` is already destroyed or unknown.
//
// v0.3.0-pre22: layer-split arrays are kept in sync. A removed
// building disappears from ALL three arrays (and the player map).
function removeBuilding(game, b) {
  if (!game || !b) return false;
  const idx = game.buildings.indexOf(b);
  if (idx < 0) return false;
  b.destroyedAt = Date.now();
  game.buildings.splice(idx, 1);
  // v0.3.0-pre22: also splice from the layer-specific array. Use
  // indexOf — the building record is the same object in all three.
  if (Array.isArray(game.flatBuildings)) {
    const fi = game.flatBuildings.indexOf(b);
    if (fi >= 0) game.flatBuildings.splice(fi, 1);
  }
  if (Array.isArray(game.volumetricBuildings)) {
    const vi = game.volumetricBuildings.indexOf(b);
    if (vi >= 0) game.volumetricBuildings.splice(vi, 1);
  }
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
//
// v0.3.0-pre22: iterate `game.volumetricBuildings` (the L3 array).
// The `BUILDING_LAYER[b.kind] === 1` filter is kept as defensive
// belt-and-braces (in case a stray record has the wrong layer), but
// the source of truth is now the array itself.
function bulletsVsBuildings(game) {
  if (!game || !game.bullets) return;
  const arr = game.volumetricBuildings;
  if (!arr) return;
  // v0.3.0-pre22: L3 array is the source of truth. The legacy
  // `game.buildings` mirror would also work, but using the layer
  // array makes the L3-only semantics explicit.
  const targets = arr.filter(b => !b.destroyedAt && BUILDING_LAYER[b.kind] === 1);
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
//
// v0.3.0-pre22: iterate `game.volumetricBuildings` (the L3 array).
// Only L3 buildings block movement (L2 are walkable, by definition).
function collideBuildings(game, cx, cy, r) {
  if (!game) return null;
  const arr = game.volumetricBuildings;
  if (!arr) return null;
  let best = null;
  for (const b of arr) {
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
//
// v0.3.0-pre22: `game.buildings` is the legacy mirror of the
// layer-split arrays. It contains the same objects as
// `flatBuildings + volumetricBuildings`; iterating it here gives
// the same result as concatenating the two layer arrays. Kept for
// back-compat.
function snapshotBuildings(game) {
  if (!game || !game.buildings) return [];
  return game.buildings
    .filter(b => !b.destroyedAt)
    .map(serializeBuilding);
}

// v0.3.0-pre22: build a per-layer snapshot. `snapshotFlatBuildings`
// and `snapshotVolumetricBuildings` walk the new arrays. The wire
// format is identical to `snapshotBuildings` (each entry is the
// serialized building); the only difference is the source array.
// Pre22 clients ignore the new fields; new clients can choose to
// render layer-split or merged.
function snapshotFlatBuildings(game) {
  if (!game || !Array.isArray(game.flatBuildings)) return [];
  return game.flatBuildings
    .filter(b => !b.destroyedAt)
    .map(serializeBuilding);
}
function snapshotVolumetricBuildings(game) {
  if (!game || !Array.isArray(game.volumetricBuildings)) return [];
  return game.volumetricBuildings
    .filter(b => !b.destroyedAt)
    .map(serializeBuilding);
}

// ─── Repair (v0.3.0-pre22) ─────────────────────────────────────────

// Subtract `totalRes` units from `player.inventory` in the U → P → T
// order. All-or-nothing: if the player doesn't have enough, the
// inventory is NOT mutated and the function returns null. Returns
// the actual breakdown paid on success, or null on failure.
//
// `totalRes` is a regular Number — the cost of a single repair tick
// is bounded by the building's missing hp (max 10^10 for a heavy wall
// in the worst case; well within Number.MAX_SAFE_INTEGER = 2^53 ≈
// 9×10^15). The function is a thin wrapper around the same logic as
// `consumeResourcesForBuild` but returns the breakdown instead of
// just a boolean (so the repair event can carry "you paid 50U + 0P +
// 0T for 50 hp" detail).
function consumeResourcesForRepair(player, totalRes) {
  if (!player || !player.inventory) return null;
  if (totalRes <= 0) return { uranium: 0, plutonium: 0, thorium: 0 };
  // Snapshot the inventory so we can roll back on failure.
  const before = {
    uranium:   player.inventory.uranium   || 0,
    plutonium: player.inventory.plutonium || 0,
    thorium:   player.inventory.thorium   || 0,
  };
  // Track per-type delta (how much we actually took from each).
  const paid = { uranium: 0, plutonium: 0, thorium: 0 };
  let remaining = totalRes;
  for (const t of RESOURCE_TYPES) {
    if (remaining <= 0) break;
    const have = before[t] || 0;
    if (have <= 0) continue;
    const take = Math.min(have, remaining);
    before[t] = have - take;
    paid[t] = take;
    remaining -= take;
  }
  if (remaining !== 0) return null;  // not enough — leave inventory intact
  // Commit: write the deducted values back.
  player.inventory.uranium   = before.uranium;
  player.inventory.plutonium = before.plutonium;
  player.inventory.thorium   = before.thorium;
  return paid;
}

// Repair a volumetric (L3) building. The owner of the building
// spends `hpDelta` resources from their inventory (1 res = 1 hp, same
// U → P → T cascade as the build / fire path). Only the owner can
// repair. L2 (flat) buildings are rejected with `flat-building`.
//
// Returns one of:
//   { ok: true, hpBefore, hpAfter, costPaid, actualDelta } on success.
//     `hpBefore` / `hpAfter` are strings (BigInt wire format).
//     `costPaid` is the {uranium, plutonium, thorium} breakdown.
//     `actualDelta` may be LESS than the requested `hpDelta` if the
//     building was already close to full (clamped to missing hp).
//   { ok: false, reason: 'not-found' | 'not-owner' | 'no-hp-needed'
//                     | 'flat-building' | 'insufficient-res' }
//     on any rejection. No event is emitted, no state is mutated.
//
// Side effects on success:
//   - player.inventory deducted (costPaid breakdown)
//   - b.hp updated (string)
//   - EV.BUILDING_REPAIR emitted
function repairBuilding(game, player, buildingId, hpDelta) {
  if (!game || !player) return { ok: false, reason: 'not-found' };
  if (!Array.isArray(game.volumetricBuildings)) {
    return { ok: false, reason: 'not-found' };
  }
  // 1. find the building in the L3 array.
  const b = game.volumetricBuildings.find(x => x.id === buildingId);
  if (!b) return { ok: false, reason: 'not-found' };
  // 2. flat (L2) buildings can't be repaired. The L3 array only
  //    contains L1 (volumetric) kinds per the pre22 layer split, but
  //    we double-check via BUILDING_LAYER (defensive, in case a stray
  //    record got into the array).
  if (BUILDING_LAYER[b.kind] !== 1) return { ok: false, reason: 'flat-building' };
  // 3. owner check.
  if (b.owner !== player.id) return { ok: false, reason: 'not-owner' };
  // 4. already at full hp?
  if (BigInt(b.hp) >= BigInt(b.hpMax)) return { ok: false, reason: 'no-hp-needed' };
  // 5. clamp hpDelta to missing hp.
  const missing = Number(BigInt(b.hpMax) - BigInt(b.hp));
  const actualDelta = Math.max(0, Math.min(Math.floor(Number(hpDelta) || 0), missing));
  if (actualDelta === 0) return { ok: false, reason: 'no-hp-needed' };
  // 6. consume resources (1 res = 1 hp).
  const paid = consumeResourcesForRepair(player, actualDelta);
  if (!paid) return { ok: false, reason: 'insufficient-res' };
  // 7. apply.
  const hpBefore = b.hp;
  b.hp = (BigInt(b.hp) + BigInt(actualDelta)).toString();
  // 8. emit event.
  if (typeof game.emitEvent === 'function') {
    game.emitEvent({
      t: EV.BUILDING_REPAIR,
      id: b.id, kind: b.kind, owner: player.id,
      hpBefore, hpAfter: b.hp, hpDelta: actualDelta,
      costPaid: paid,
    });
  }
  return {
    ok: true,
    hpBefore, hpAfter: b.hp,
    costPaid: paid,
    actualDelta,
  };
}

module.exports = {
  canBuildOnCell,
  buildingsOverlapping,
  isCellBuildable,
  consumeResourcesForBuild,
  consumeResourcesForRepair,
  placeBuilding,
  damageBuilding,
  removeBuilding,
  removeBuildingByRecord,
  bulletsVsBuildings,
  collideBuilding,
  collideBuildings,
  snapshotBuildings,
  snapshotFlatBuildings,
  snapshotVolumetricBuildings,
  repairBuilding,
};
