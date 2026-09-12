// MassWar — building module (Phase 4a + 4b: TZ v0.6 §6.1 + §11.5).
//
// The legacy wall system in src/wall.js (TYPE_BRICK/STEEL/MINE) stays
// frozen for v0.1 wire clients and the v0.2.x regression tests. This
// module introduces a NEW building system — server-authoritative, with
// HP = BigInt and the wire format carrying `hp` / `hpMax` as JSON
// strings (per TZ §11.5). Old walls (src/wall.js) and new buildings
// (this module) coexist on the server; the snapshot emits them as
// separate arrays (`walls` and `buildings`).
//
// Building kinds in Phase 4a + 4b + pre22
// ---------------------------------------
//   wall        1×1  layer=1  BigInt hp_max = TANK_TIER_WALL_HPMAX[builderTier]
//   door        1×1  layer=1  BigInt hp_max = TANK_TIER_WALL_HPMAX[builderTier]
//   spawn       1×1  layer=0  hp = 1 (indestructible except overlap)
//   key_flag    3×3  layer=0  hp = 1 (auto-created on first build)
//   factory     2×2  layer=1  BigInt hp = 500 (FACTORY_HP, v0.3.0-pre22: was L0/indestructible)
//   conveyor    1×1  layer=0  hp = 1, has conveyorDirection (N/S/E/W)
//   teleport    1×1  layer=0  hp = 1, warps tanks to nearest unpaired peer
//   gun         1×1  layer=1  BigInt hp = 500 (GUN_HP), auto-fires
//   mine        2×2  layer=1  BigInt hp = 1000 (MINE_HP), +1 res/60s
//   bot_factory 3×3  layer=1  BigInt hp = 1000 (BOT_FACTORY_HP, v0.3.0-pre22: was hp=1)
//
// Cost
// ----
//   wall  : 10 res × hp_max  (initial = 10 res × tier hp_max)
//   door  : wall cost × BUILDING_COST_DOOR_MULT (=×10)
//   spawn : 100 res (fixed)
//   key_flag : 0 res (auto-create on first build)
//   factory : 1000 res (fixed)
//   conveyor : 50 res, teleport : 200 res, gun : 500 res,
//   mine : 2000 res, bot_factory : 10000 res — all fixed.
//
// Repair (v0.3.0-pre22)
// ---------------------
//   Only L3 (volumetric) buildings can be repaired. The owner pays
//   1 res per 1 hp (REPAIR_COST_PER_HP), in the same U → P → T
//   cascade as build / fire. See `repairBuilding` in
//   src/systems/buildings.js.
//
// Serialization (wire)
// --------------------
// hp / hpMax are JSON strings. Server stores BigInt as string in
// `hp` / `hpMax` fields; client parses with BigInt() for arithmetic
// and converts to Number only for the HP-bar (TZ §11.5).
const {
  TILE, GRID, TILES_X, TILES_Y,
  TANK_TIER_WALL_HPMAX, TANK_TIERS,
  BUILDING_COST_PER_HP, BUILDING_COST_DOOR_MULT,
  BUILDING_FIXED_COST, BUILDING_SIZE, BUILDING_LAYER, BUILDING_FLAT_HP,
  BUILDING_COLORS,
  GUN_HP, MINE_HP, CONVEYOR_DIRECTIONS,
  FACTORY_HP, BOT_FACTORY_HP,
} = require('./constants');

let _id = 0;
function nextId() { return ++_id; }

// All building kinds supported across Phase 4a + 4b. The legacy 0..3
// modes stay in the BUILD enum but route to the old placeWall path.
const BUILDING_KINDS = [
  'wall', 'door', 'spawn', 'key_flag', 'factory',
  'conveyor', 'teleport', 'gun', 'mine', 'bot_factory',
];

// Validate a kind string. Returns the kind or null. Used by placeBuilding
// to reject unknown / misspelled kinds.
function isValidKind(kind) {
  return BUILDING_KINDS.indexOf(kind) >= 0;
}

// Cost of placing a brand-new building (HP = hp_max on first build).
// Returns a Number (the regular `res` is integer; BigInt isn't needed
// here because the cost is always small — the BIG tier is 10^10 HP, but
// the *cost* is also 10^10 res which is well within Number.MAX_SAFE).
//
// For wall/door: cost = 10 res × hp_max (hp_max from TANK_TIER_WALL_HPMAX).
// For door: multiply by BUILDING_COST_DOOR_MULT (= 10).
// For spawn/key_flag/factory: fixed cost from BUILDING_FIXED_COST.
function buildingCost(kind, builderTier) {
  if (!isValidKind(kind)) return -1;
  if (kind === 'wall' || kind === 'door') {
    const hpMax = BigInt(TANK_TIER_WALL_HPMAX[builderTier] || TANK_TIER_WALL_HPMAX.scout);
    let cost = BigInt(BUILDING_COST_PER_HP) * hpMax;
    if (kind === 'door') cost = cost * BigInt(BUILDING_COST_DOOR_MULT);
    // Convert to Number — safe because max cost is 10 × 10 × 10^10 = 10^12
    // (well within Number.MAX_SAFE_INTEGER = 2^53 ≈ 9×10^15).
    return Number(cost);
  }
  return BUILDING_FIXED_COST[kind];
}

// Static definition table — for the renderer / hotkey display.
function buildingDef(kind) {
  if (!isValidKind(kind)) return null;
  return {
    kind,
    layer: BUILDING_LAYER[kind],
    size: BUILDING_SIZE[kind],
    color: BUILDING_COLORS[kind],
    cost: kind === 'wall' || kind === 'door'
      ? buildingCost(kind, 'scout')  // baseline (display)
      : BUILDING_FIXED_COST[kind],
  };
}

// Make a new Building record. `gridX, gridY` is the top-left cell. For
// wall/door/gun/mine/factory/bot_factory the `hp` and `hpMax` start
// equal (the TZ-stated initial state); for the remaining layer-0
// buildings (spawn/key_flag/conveyor/teleport) hp = hpMax = '1'
// (string, indestructible except via removeBuilding). Returns the new
// object. `extras` is an optional bag of per-kind fields (conveyorDirection,
// …) — unknown fields pass through into the building record.
//
// v0.3.0-pre22: factory and bot_factory are now L3 buildings with real
// BigInt HP (FACTORY_HP='500' / BOT_FACTORY_HP='1000'). They can be
// damaged by bullets and repaired via OP.REPAIR. The "indestructible
// hp=1" branch only applies to the true flat kinds (spawn/key_flag/
// conveyor/teleport).
//
// v0.3.0-pre25: chromodynamics v0.7. The `extras` bag now accepts:
//   - `angle`  (radians) — wall/gun/door color. Drives the wall
//             permeability check (TZ §4.5: passable when player
//             θ_tank == wall.angle). Defaults to 0.
//   - `hp` / `hpMax` — override the per-tier default. Used for
//             system walls (corner spawn walls, central outposts)
//             which always start at SPAWN_WALL_HP / CENTRAL_OUTPOST_HP.
//   - `systemWall` (boolean) — mark this wall as a "system" wall
//             (corner-spawn or central outpost). Currently
//             informational; future phases will use it for
//             auto-repair / indestructibility rules.
function makeBuilding(kind, gridX, gridY, ownerId, builderTier, extras) {
  if (!isValidKind(kind)) throw new Error(`invalid building kind: ${kind}`);
  const size = BUILDING_SIZE[kind];
  const layer = BUILDING_LAYER[kind];
  let hp, hpMax;
  if (kind === 'wall' || kind === 'door') {
    const hpMaxStr = TANK_TIER_WALL_HPMAX[builderTier] || TANK_TIER_WALL_HPMAX.scout;
    hp = (extras && extras.hp) || hpMaxStr;
    hpMax = (extras && extras.hpMax) || hpMaxStr;
  } else if (kind === 'gun') {
    hp = GUN_HP;
    hpMax = GUN_HP;
  } else if (kind === 'mine') {
    hp = MINE_HP;
    hpMax = MINE_HP;
  } else if (kind === 'factory') {
    // v0.3.0-pre22: factory moved from L2 to L3, real HP.
    hp = FACTORY_HP;
    hpMax = FACTORY_HP;
  } else if (kind === 'bot_factory') {
    // v0.3.0-pre22: bot_factory gets a real HP value (was '1' in 4a/4b).
    hp = BOT_FACTORY_HP;
    hpMax = BOT_FACTORY_HP;
  } else {
    // Flat layer-0 buildings (spawn/key_flag/conveyor/teleport) are
    // functionally indestructible except via removeBuilding or being
    // overwritten by a volumetric (L1) build. hp = 1 in BigInt.
    hp = '1';
    hpMax = '1';
  }
  // v0.3.0-pre25: chromodynamics — wall/gun/door take an `angle`
  // (radians). For walls, this drives permeability. For guns,
  // it drives bullet color. For doors, also passability. Default
  // 0 (red) for backward compat.
  const angle = (extras && typeof extras.angle === 'number') ? extras.angle : 0;
  const b = {
    id: nextId(),
    kind,
    layer,
    size,
    gridX,
    gridY,
    px: gridX * GRID,            // top-left px (renderer uses size*GRID)
    py: gridY * GRID,
    owner: ownerId,
    builderTier: builderTier || 'scout',
    hp,
    hpMax,
    color: BUILDING_COLORS[kind],
    buildAt: Date.now(),
    // v0.3.0-pre25: chromodynamics — wall/door/gun angle (radians).
    angle,
  };
  // v0.3.0-pre25: systemWall flag (corner spawn + central outpost
  // walls). Informational; clients use it to render in saturated
  // color without team overlay. Server can read it to gate
  // damage / repair rules.
  if (extras && extras.systemWall) b.systemWall = true;
  // v0.3.0-pre26: cornerId for system walls. The corner-spawn
  // walls form a ring around the corner base (corner 0..3). The
  // `isWallPassableForPlayer` helper uses this to make the wall
  // passable for players whose `homeBaseIdx` matches — i.e. the
  // player spawned in this corner. This is the same match as
  // `p.colorAngle == b.angle` (a player who just spawned has
  // colorAngle matching the corner's angle), but it also works
  // BEFORE the player picks up their first crystal (when
  // colorAngle is null). Without this, a freshly-spawned player
  // is trapped inside the corner base by the system-wall ring.
  if (extras && Number.isInteger(extras.cornerId)) {
    b.cornerId = extras.cornerId;
  }
  // Phase 4b: per-kind tick fields. `extras` overrides any defaults.
  if (kind === 'conveyor') {
    const dir = (extras && extras.conveyorDirection) || 'N';
    b.conveyorDirection = CONVEYOR_DIRECTIONS.indexOf(dir) >= 0 ? dir : 'N';
  } else if (kind === 'gun') {
    // Per-building fire accumulator. Initialised so the first shot fires
    // after GUN_FIRE_INTERVAL_MS, not immediately on placement.
    b.lastFireAt = (extras && extras.lastFireAt) || 0;
  } else if (kind === 'mine') {
    // Per-building income accumulator (ms). First income fires after
    // MINE_INCOME_INTERVAL_MS.
    b.lastIncomeAt = (extras && extras.lastIncomeAt) || 0;
  } else if (kind === 'bot_factory') {
    // Per-building bot spawn accumulator.
    b.lastBotAt = (extras && extras.lastBotAt) || 0;
  } else if (kind === 'mine') {
    // v0.3.0-pre25: mine escalating — accumulator + last spawn time.
    // `accumMass` is the running total of dropped masses. The
    // escalation thresholds (10k/100k/1M/10M) are checked each
    // tick in `tickMines`. `lastSpawnAt` throttles the per-minute
    // spawn to MINE_DROP_INTERVAL_MS.
    b.accumMass = (extras && typeof extras.accumMass === 'number') ? extras.accumMass : 0;
    b.lastSpawnAt = (extras && typeof extras.lastSpawnAt === 'number') ? extras.lastSpawnAt : 0;
  }
  return b;
}

// Serialize a Building to its wire shape. BigInt-safe — `hp` and `hpMax`
// are written as strings (TZ §11.5). All other fields are JSON-native.
// Includes `destroyedAt: null` so the client can spot a soft-deleted
// building even if the server forgets to filter it (defensive). Per-kind
// fields (conveyorDirection) are emitted only when present so the wire
// stays minimal for the common case.
function serializeBuilding(b) {
  const out = {
    id: b.id,
    kind: b.kind,
    layer: b.layer,
    size: b.size,
    gridX: b.gridX,
    gridY: b.gridY,
    px: b.px,
    py: b.py,
    owner: b.owner,
    builderTier: b.builderTier,
    hp: b.hp,           // string (BigInt wire format)
    hpMax: b.hpMax,     // string
    color: b.color,
    buildAt: b.buildAt,
    destroyedAt: b.destroyedAt || null,
    // v0.3.0-pre25: chromodynamics — wall/door/gun color angle
    // (radians). Walls with a player's θ_tank are passable; guns
    // fire bullets in this color. Always present on the wire so
    // the client can read it without a kind check.
    angle: b.angle || 0,
  };
  if (b.conveyorDirection) out.conveyorDirection = b.conveyorDirection;
  // v0.3.0-pre25: systemWall flag (corner spawn + central outpost).
  if (b.systemWall) out.systemWall = true;
  return out;
}

// Is this building kind a layer-1 volumetric obstacle? Wall + door + gun
// + mine + bot_factory block movement; layer-0 (spawn / key_flag /
// factory / conveyor / teleport) are walkable. Phase 5 will add the
// key-flag allowance to the door blocking check.
function isBuildingBlocking(b) {
  if (!b) return false;
  return BUILDING_LAYER[b.kind] === 1;
}

// v0.3.0-pre25: chromodynamics wall permeability (TZ §4.5).
// A wall is passable for a player iff:
//   1. the player's θ_tank STRICTLY EQUALS the wall's angle
//      (modulo 2π), OR
//   2. the wall is a system wall (corner spawn / central outpost)
//      AND the player's θ_tank matches its angle (same rule).
// Doors use the same predicate (a door of matching color is
// automatically passable, no key_flag needed). All other
// volumetric buildings (gun, mine, bot_factory, factory) use the
// regular `isBuildingBlocking` check — they don't have the
// color-resonance property.
// Returns true if the wall/door is passable for the player. The
// angular equality test uses a small epsilon (1e-6 rad) so
// floating-point round-trip from the snapshot doesn't break
// equality.
const ANGLE_EPSILON = 1e-6;
function isWallPassableForPlayer(p, b) {
  if (!p || !b) return false;
  if (b.kind !== 'wall' && b.kind !== 'door') return false;
  if (typeof b.angle !== 'number') return false;
  // Strict angular equality modulo 2π. The `p.colorAngle ===
  // b.angle` check is the canonical chromodynamics rule
  // (TZ §4.5): a tank can pass through a wall iff θ_tank
  // exactly matches the wall's angle.
  if (typeof p.colorAngle === 'number') {
    let d = Math.abs(p.colorAngle - b.angle) % (2 * Math.PI);
    if (d > Math.PI) d = 2 * Math.PI - d;
    return d < ANGLE_EPSILON;
  }
  // v0.3.0-pre26: fallback for system walls. A player who just
  // spawned in a corner has colorAngle === null (the angle
  // hasn't been computed yet — they have 0 crystals). The
  // system walls form a ring around the corner base; without
  // this fallback the player would be TRAPPED inside the base
  // by their own corner's walls. We treat homeBaseIdx as a
  // proxy for the corner color: if the player's home base is
  // the same corner as the system wall's cornerId, the wall
  // is passable. Central outposts (cornerId = undefined) fall
  // through to the false return — they're never passable for
  // a colorAngle-null player.
  if (b.systemWall && Number.isInteger(b.cornerId) &&
      p.homeBaseIdx === b.cornerId) {
    return true;
  }
  return false;
}

// Sanity-check the grid footprint of `b` against the static map. A
// "buildable" cell is one that is tile=0 (ground/empty). Returns true
// if ALL cells in the size×size footprint are tile=0. The map argument
// must have `.tiles` and the standard `TILES_X × TILES_Y` shape (the
// same shape `buildInitialMap` returns).
function isFootprintBuildable(map, gridX, gridY, size) {
  if (!map || !map.tiles) return false;
  if (size < 1) return false;
  if (gridX < 0 || gridY < 0) return false;
  if (gridX + size > TILES_X || gridY + size > TILES_Y) return false;
  for (let dy = 0; dy < size; dy++) {
    const row = (gridY + dy) * TILES_X;
    for (let dx = 0; dx < size; dx++) {
      // v0.3.0-pre33: sparse Map — .get(idx) || 0. Missing keys are
      // empty (0) = walkable = buildable.
      const t = map.tiles.get(row + gridX + dx) || 0;
      if (t !== 0) return false;  // 0 = empty/ground; anything else blocks
    }
  }
  return true;
}

module.exports = {
  nextId,
  BUILDING_KINDS,
  isValidKind,
  buildingCost,
  buildingDef,
  makeBuilding,
  serializeBuilding,
  isBuildingBlocking,
  // v0.3.0-pre25: chromodynamics wall permeability.
  isWallPassableForPlayer,
  isFootprintBuildable,
};
