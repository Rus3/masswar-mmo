// MassWar — player / tank
const {
  TANK_W, TANK_H, TANK_RADIUS, TANK_BASE_SPEED, TURRET_TURN_RATE,
  GRID,
  START_MASS, START_HP, MAX_HP_FROM_MASS, HP_REGEN_PER_SEC,
  MASS_RADIUS_MIN, MASS_RADIUS_PER_MASS, MASS_RADIUS_MAX,
  MASS_SPEED_PENALTY_PER, RESPAWN_INVUL_MS, RESPAWN_MASS, BUILD,
  TANK_TIERS, DEFAULT_TANK_TIER,
  BRANCH_DMG_MULT, BRANCH_RANGE_MULT, BRANCH_TYPES,
  BULLET_DMG_BASE_TIER, BULLET_DMG_PER_SIZE,
  RESOURCE_TYPES, EMPTY_INVENTORY, RESOURCE_PER_SHOT, EV,
  AMMO_INITIAL_INVENTORY, AMMO_DEFAULT_TYPE,
  // v0.3.0-pre25: chromodynamics v0.7. M_TANK_BY_SIZE drives the
  // tier-based color inertia; CRYSTAL_ANGULAR_EPSILON protects
  // splitCrystalByColor from division by zero; COLOR_THRESHOLD_DEG
  // is the 120° safe-pickup angle.
  M_TANK_BY_SIZE, CRYSTAL_ANGULAR_EPSILON, COLOR_THRESHOLD_DEG,
  COLOR_BASES_RAD,
} = require('./constants');

let _id = 0;
const nextId = () => ++_id;

const NAMES = [
  'Странник', 'Бешеный Пёс', 'Гром', 'Сибиряк', 'Снежинка', 'Уголёк', 'Ястреб',
  'Атом', 'Импульс', 'Вихрь', 'Титан', 'Барон', 'Шахтёр', 'Пехотинец',
  'Одиночка', 'Скала', 'Гравицапа', 'Рыцарь', 'Снайпер', 'Мясник',
  'Стальной Шар', 'Царь Пушка', 'Ураган', 'Шторм', 'Буран', 'Тайфун', 'Циклон',
  'Шёпот', 'Сирена', 'Череп', 'Смерч', 'Доминатор', 'Кондор', 'Сокол', 'Беркут',
  'Кабан', 'Волк', 'Медведь', 'Лис', 'Коршун', 'Кобра', 'Гюрза', 'Питон',
  'Анаконда', 'Гризли', 'Варан', 'Химера', 'Фантом', 'Призрак', 'Тень',
  'Силуэт', 'Контур', 'Барьер', 'Щит', 'Стена', 'Бастион', 'Цитадель',
  'Крепость', 'Башня', 'Донжон', 'Маяк', 'Страж', 'Стражник', 'Часовой',
  'Ветеран', 'Рекрут', 'Сержант', 'Капитан', 'Генерал', 'Маршал', 'Адмирал',
  'Полковник', 'Лейтенант', 'Рядовой', 'Солдат', 'Ополченец', 'Ратник', 'Витязь',
  'Богатырь', 'Дружинник', 'Лучник', 'Арбалетчик', 'Копейщик', 'Мечник', 'Топорщик',
  'Кирасир', 'Улан', 'Гусар', 'Драгун', 'Кавалерист', 'Всадник', 'Наездник',
  'Берсерк', 'Варвар', 'Викинг', 'Норд', 'Норманн', 'Сакс', 'Англ', 'Скотт',
  'Кельт', 'Галл', 'Римлянин', 'Легионер', 'Центурион', 'Трибун', 'Консул',
];

function randomName() {
  return NAMES[Math.floor(Math.random() * NAMES.length)] + Math.floor(Math.random() * 100);
}

const COLORS = [
  '#ff5252', '#ff9800', '#ffeb3b', '#66bb6a', '#29b6f6', '#5c6bc0', '#ab47bc',
  '#ec407a', '#26a69a', '#9ccc65', '#ffa726', '#8d6e63', '#78909c', '#ef5350',
  '#42a5f5', '#7e57c2', '#26c6da', '#d4e157', '#ffca28', '#8d6e63',
];

function randomColor() {
  return COLORS[Math.floor(Math.random() * COLORS.length)];
}

function makePlayer(name, pid) {
  const id = nextId();
  const tier = DEFAULT_TANK_TIER;
  const tierData = TANK_TIERS[tier];
  // Default to (5, 5) as a safe-ish spawn cell. Game.addPlayer / actualRespawn
  // re-snap to a valid walkable cell near the assigned base before the first
  // tick, so this initial value only matters for the brief moment between
  // makePlayer() and the first grid-snap pass.
  const gridX = 5;
  const gridY = 5;
  const size = tierData.size;
  const px = gridX * GRID + (size * GRID) / 2;
  const py = gridY * GRID + (size * GRID) / 2;
  return {
    id,
    name: (name && String(name).slice(0, 18)) || randomName(),
    // Body visual color (hex). Used by the client sprite; server stores it
    // and re-emits on WELCOME. Distinct from `branch` (the 3×3 specialisation
    // — see TZ §4.2; null in Phase 1, set in Phase 3).
    color: randomColor(),
    // 3×3 color branch (green / blue / red — TZ §4.2). null while the tank
    // is a 2×2 scout. Phase 3 sets this when a player upgrades to light.
    branch: null,
    // persistent id (optional, server-side only — used for reconnect slot)
    pid: pid || undefined,
    // Phase 1: tier + size (cells per side). `size` is duplicated on the
    // object for hot-path access; the canonical source is TANK_TIERS[tier].
    tier,
    size,
    // Phase 1: grid-snapped position. `px` / `py` are the pixel center of
    // the tank; `x` / `y` are kept as legacy aliases for the existing
    // collision / combat code paths. Grid movement mutates only gridX/Y
    // then re-derives px/py + x/y each tick.
    gridX, gridY,
    px, py,
    x: px, y: py,    // legacy aliases (kept for combat / collision in Phase 1)
    vx: 0, vy: 0,
    facing: 0,             // body facing: 0=up,1=right,2=down,3=left (rad)
    turret: 0,             // turret angle (rad)
    // combat
    hp: tierData.hp,        // initial HP from tier
    maxHp: tierData.hp,     // tier-locked; legacy mass scaling no longer used
    mass: START_MASS,       // kept for legacy mass-based items / fire-cost
    // Smooth motion is now velocity-based (vx, vy). The legacy
    // `cellAccum` field is gone — tanks glide across cells instead of
    // snapping one cell at a time. (Initialised to 0 here, mutated
    // by updatePlayer on every tick.)
    kills: 0,
    deaths: 0,
    score: 0,
    damageDealt: 0,
    damageTaken: 0,
    lastShotAt: 0,
    // state
    alive: true,
    spawnAt: Date.now(),
    invulUntil: Date.now() + RESPAWN_INVUL_MS,
    lastInputAt: Date.now(),
    disconnected: false,
    // internal: disconnect-grace timer handle (cleared on re-attach)
    _disconnectTimer: null,
    // powerups (effectName -> expiresAt)
    effects: {},
    // building
    buildMode: BUILD.DRIVE,
    buildSlots: 0,         // current total walls placed (limits spam)
    maxWalls: 80,          // hard cap per player
    // diep.io-style auto-fire toggle (last value from client's AUTO_FIRE bit).
    // Server-authoritative: combat step fires at FIRE_RATE_HZ cooldown whenever
    // this is true OR the FIRE bit is set in the current input frame.
    autoFire: false,
    // lastDamage flag (for HUD)
    lastHitAt: 0,
    // nickname
    pname: '',
    // v0.3.0-pre17: ammo is now the same as inventory. The U/P/T
    // counts the player picks up on the map ARE the ammo (uranium=
    // cheap/green, plutonium=long-range/blue, thorium=heavy/red).
    // Initial ammo = AMMO_INITIAL_INVENTORY so the player starts
    // with bullets loaded. Coin pickups still add to this counter
    // (via addToInventory); firing deducts from it (via tryFire).
    // Vault is per-base stash (Phase 6 future); not used as ammo.
    inventory: { ...AMMO_INITIAL_INVENTORY },
    vault:     { ...EMPTY_INVENTORY },
    // Phase 4a (TZ v0.6 §6.3): building system bookkeeping.
    //   buildings           — id → building (for fast owner lookup, cap counting)
    //   spawnBuildingId    — 1 per player (the Spawn); null until first build
    //   keyFlagBuildingId  — 1 per player (the Key-Flag); null until first build
    //   factoryBuildingIds — multi per player (array of ids)
    //   maxBuildings       — hard cap mirror of MAX_BUILDINGS_PER_PLAYER
    // These fields stay on the server only — the snapshot doesn't
    // re-emit them (the snapshot's `buildings[]` is the canonical
    // truth and is keyed by `id` + `owner`).
    buildings: new Map(),
    spawnBuildingId: null,
    keyFlagBuildingId: null,
    factoryBuildingIds: [],
    maxBuildings: 200,
    // Phase 4b: per-player tick-driven state.
    //   teleportCooldownAt — ms timestamp; blocked until Date.now() >= this
    //   lastCombatAt       — ms timestamp of the last shot fired or damage
    //                        taken; used to enforce the 5 s combat lock on
    //                        teleport warps.
    //   ownedBots          — Set<botId> of bot-factory-spawned bots owned
    //                        by this player. Soft cap
    //                        MAX_BOT_FACTORY_BOTS_PER_OWNER; new spawns
    //                        are rejected when the cap is reached.
    teleportCooldownAt: 0,
    lastCombatAt: 0,
    ownedBots: new Set(),
    // Phase 5: key-flag allowance. When the player's tank footprint
    // overlaps a foreign key_flag building, the key_flag's owner is
    // added to this set. The tank can pass through that owner's doors
    // while standing on the flag. Allowed owners are reset every tick
    // (see src/systems/doors.js#tickDoors) so leaving the flag re-locks
    // the doors. Initialised lazily to an empty Set for legacy players.
    allowedDoorOwners: new Set(),
    // v0.3.0-pre14/15/17: ammo system. The inventory (set above) IS
    // the ammo source — no separate `p.ammo` field. ammoType is
    // the player's current selection (one of 'uranium',
    // 'plutonium', 'thorium' from AMMO_TYPES, or 'black' as the
    // free fallback when all 3 are empty). When the selected
    // resource is empty, the server auto-switches to the type
    // with the most ammo (and updates ammoType in the snapshot).
    // Bots use AMMO_DEFAULT_TYPE ('uranium') and skip the cost.
    ammoType: AMMO_DEFAULT_TYPE,
    // ─── v0.3.0-pre25: chromodynamics v0.7 (TZ §4) ────────────────
    // Continuous color circle. The player's current θ_tank is the
    // vector sum of all crystals in the `crystals` bag, weighted
    // by mass at each angle. The Sx/Sy/TotalMass fields are the
    // incremental O(1) update path (TZ §5.6) — they avoid
    // re-summing the bag on every pickup. `crystals` is a sparse
    // {angleDeg → mass} map (integer angle in degrees, mass in
    // crystals). `colorAngle` is the atan2 result in radians,
    // normalised to [0, 2π); null when totalMass is 0.
    // `chosenCorner` is the 0..3 id of the spawn corner (set
    // once on first addPlayer). `mTank` is the tier's inertia
    // threshold — the new color has to reach this mass before
    // θ_tank shifts toward it.
    colorAngle: null,            // θ_tank, radians, [0, 2π); null if no mass
    colorSx: 0,                  // Σ m_i · cos(θ_i) — incremental
    colorSy: 0,                  // Σ m_i · sin(θ_i)
    colorTotalMass: 0,           // Σ m_i
    crystals: null,              // { 0: m0, 60: m60, 120: m120, ... }
    chosenCorner: null,          // 0..3, set on first join
    mTank: 0,                    // = M_TANK_BY_SIZE[DEFAULT_TANK_TIER]
  };
}

// Phase 4a: does `p` own the building `b`? Pure helper for the
// combat step (bullets fired by a player should ignore that player's
// own buildings if desired) and for the HUD (highlight own walls).
// `p` is the player object; `b` is a building record. Returns false
// for null inputs to keep the helper safe in array.filter chains.
function playerOwnsBuilding(p, b) {
  if (!p || !b) return false;
  if (b.owner == null) return false;
  return p.id === b.owner;
}

// Phase 4b: track a bot-factory-spawned bot on its owner. Initialises
// `ownedBots` lazily for legacy / deserialised players that came up
// before the Set was added. Idempotent — adding the same id twice is
// a no-op. The Set keeps strong refs to bot objects in the natural
// game.players map; we just need the count for the cap check.
function addOwnedBot(p, botId) {
  if (!p || botId == null) return false;
  if (!p.ownedBots) p.ownedBots = new Set();
  if (p.ownedBots.has(botId)) return false;
  p.ownedBots.add(botId);
  return true;
}

// Phase 4b: drop a bot from the owner's tracker (used when the bot
// dies or the factory is destroyed). Returns true if the id was
// present, false otherwise.
function removeOwnedBot(p, botId) {
  if (!p || !p.ownedBots || botId == null) return false;
  return p.ownedBots.delete(botId);
}

// Phase 1: tank size drives the visual radius. scout 2×2 → r=32 px,
// light 3×3 → 48 px, medium 4×4 → 64 px, heavy 5×5 → 80 px. `p` is
// optional — when omitted, falls back to the legacy mass formula
// (used by tests that construct bare p objects without a tier).
function radiusForMass(mass, p) {
  if (p && p.size) return p.size * GRID / 2;
  return Math.min(MASS_RADIUS_MAX, MASS_RADIUS_MIN + mass * MASS_RADIUS_PER_MASS);
}

// Phase 1: speed comes from the tier multiplier, not from mass. Heavy
// tanks (5×5) are 50% of TANK_BASE_SPEED, scout 100%, etc. `p` optional.
function speedForMass(mass, p) {
  if (p && p.tier && TANK_TIERS[p.tier]) {
    return TANK_BASE_SPEED * TANK_TIERS[p.tier].speed;
  }
  const penalty = mass * MASS_SPEED_PENALTY_PER;
  return TANK_BASE_SPEED * Math.max(0.4, 1 - penalty);
}

// Phase 1: max HP is tier-locked. `p` optional for legacy callers.
function maxHpForMass(mass, p) {
  if (p && p.tier && TANK_TIERS[p.tier]) {
    return TANK_TIERS[p.tier].hp;
  }
  return START_HP + mass * MAX_HP_FROM_MASS;
}

// Effective speed: tier-locked, with powerup modifiers from `effects`.
// (Powerup speeds are still on the table — see TZ §11.4 for the v0.6
// list; they are additive on the tier speed.)
function effectiveSpeed(player) {
  let s = speedForMass(player.mass, player);
  if (player.effects.speed && player.effects.speed > Date.now()) s *= 1.45;
  if (player.effects.shield && player.effects.shield > Date.now()) s *= 0.85;
  return s;
}

function isInvul(player) {
  return player.invulUntil > Date.now();
}

function applyDamage(player, dmg) {
  if (isInvul(player)) return 0;
  if (player.effects.shield && player.effects.shield > Date.now()) {
    dmg *= 0.4;
  }
  const taken = Math.min(player.hp, dmg);
  player.hp -= taken;
  player.damageTaken += taken;
  player.lastHitAt = Date.now();
  // Phase 4b: combat-lock tracking for the teleport gate. The teleport
  // step refuses to warp any player who fired a shot OR took damage
  // within the last TELEPORT_COMBAT_LOCK_MS (default 5 s). Updating
  // here is the "took damage" half of that check; the firing half
  // lives in Game.tryFire.
  player.lastCombatAt = Date.now();
  return taken;
}

function addMass(player, m) {
  player.mass = Math.max(START_MASS * 0.5, player.mass + m);
  // cap HP to current max
  const maxHp = maxHpForMass(player.mass, player);
  if (player.hp > maxHp) player.hp = maxHp;
}

// Phase 1: respawn takes a grid cell (top-left of the tank's N×N box) and
// recomputes the pixel center. The caller is responsible for picking a
// walkable cell (Game.actualRespawn / Game.addPlayer both do an
// isWalkable() scan before calling). `gridX, gridY` are the top-left cell;
// `p.px, p.py` become the center, and `p.x, p.y` are kept as legacy aliases.
function respawn(player, gridX, gridY) {
  const size = player.size || TANK_TIERS[player.tier || DEFAULT_TANK_TIER].size;
  player.gridX = gridX;
  player.gridY = gridY;
  player.px = gridX * GRID + (size * GRID) / 2;
  player.py = gridY * GRID + (size * GRID) / 2;
  player.x = player.px;
  player.y = player.py;
  player.vx = 0; player.vy = 0;
  player.hp = player.maxHp;
  player.mass = RESPAWN_MASS;
  player.alive = true;
  player.invulUntil = Date.now() + RESPAWN_INVUL_MS;
  player.spawnAt = Date.now();
  player.effects = {};
  // Zero velocity so a freshly-respawned tank doesn't drift away from
  // the spawn cell on the first motion step.
  player.vx = 0;
  player.vy = 0;
}

// Phase 2: sum of all three resource counters in `player.inventory`.
function totalResources(player) {
  if (!player || !player.inventory) return 0;
  const inv = player.inventory;
  return (inv.uranium || 0) + (inv.plutonium || 0) + (inv.thorium || 0);
}

function addToInventory(player, type, amount) {
  if (!player || !type) return;
  if (!player.inventory) player.inventory = { ...EMPTY_INVENTORY };
  player.inventory[type] = (player.inventory[type] || 0) + (amount || 0);
}

function addToVault(player, type, amount) {
  if (!player || !type) return;
  if (!player.vault) player.vault = { ...EMPTY_INVENTORY };
  player.vault[type] = (player.vault[type] || 0) + (amount || 0);
}

// Take a fraction of every resource in `player.inventory`. Returns
// {uranium, plutonium, thorium} of the taken amounts (floored so we
// never hand out fractional coins) and decrements inventory by the
// returned values. `fraction >= 1.0` returns and zeros everything.
function takeInventoryFraction(player, fraction) {
  const out = { ...EMPTY_INVENTORY };
  if (!player || !player.inventory) return out;
  const f = Math.max(0, Math.min(1, Number(fraction) || 0));
  for (const t of Object.keys(out)) {
    const have = player.inventory[t] || 0;
    const taken = Math.floor(have * f);
    out[t] = taken;
    player.inventory[t] = have - taken;
  }
  return out;
}

// Phase 6 (TZ v0.6 §10.3): transfer a fraction of each vault resource
// into the player's inventory. `rate` is one of VAULT_TRANSFER_RATES
// values (0.0 .. 1.0; values > 1 are clamped to 1, and non-finite or
// non-positive values short-circuit to a no-op). Per-type floor (no
// fractional coins). The vault counter is decremented; the inventory
// counter is incremented. Returns the transferred amounts as
// `{uranium, plutonium, thorium}` for logging / event emission.
// Safe for null / missing players and missing vault / inventory bags.
function transferVaultToInventory(player, rate) {
  const out = { ...EMPTY_INVENTORY };
  if (!player || !player.vault || !player.inventory) return out;
  if (!Number.isFinite(rate) || rate <= 0) return out;
  const r = Math.min(1, rate);
  for (const t of Object.keys(out)) {
    const have = player.vault[t] || 0;
    const moved = Math.floor(have * r);
    if (moved <= 0) continue;
    out[t] = moved;
    player.vault[t] = have - moved;
    player.inventory[t] = (player.inventory[t] || 0) + moved;
  }
  return out;
}

// ─── Phase 3: tier-locked combat + auto-upgrade ───────────────────────
//
// The legacy code path used `damageFromMass(mass)` (agar.io style) and
// `BULLET_LIFE_MS` as a proxy for bullet range. Phase 3 replaces both
// with tier-locked formulas from TZ v0.6 §4.3:
//   damage = 20 + (size × 10)              [× branchDmgMult if light]
//   range  = tier.range cells * TILE       [× branchRangeMult if light]
//
// Bots have infinite ammo and skip `consumeResourceForShot` (TZ §9.1).

// Damage per bullet at the given tier / branch. Rounded to integer so
// the wire format stays small. Branch multiplier only applies to the
// 3×3 'light' tier; scout/medium/heavy ignore it (1.0 effective).
function damageForTier(tier, branch) {
  const data = TANK_TIERS[tier];
  if (!data) return 0;
  const base = BULLET_DMG_BASE_TIER + data.size * BULLET_DMG_PER_SIZE;
  const mult = (tier === 'light' && branch && BRANCH_DMG_MULT[branch] != null)
    ? BRANCH_DMG_MULT[branch] : 1.0;
  return Math.round(base * mult);
}

// Range in PIXELS for a bullet at the given tier / branch. Cells come
// from TANK_TIERS[tier].range (scout=4, light=6, medium=8, heavy=10).
// Branch multiplier only applies to the 3×3 'light' tier.
function rangeForTierPx(tier, branch) {
  const data = TANK_TIERS[tier];
  if (!data) return 0;
  const cells = data.range || 0;
  const mult = (tier === 'light' && branch && BRANCH_RANGE_MULT[branch] != null)
    ? BRANCH_RANGE_MULT[branch] : 1.0;
  return Math.round(cells * GRID * mult);
}

// Consume 1 unit of any resource for a shot (TZ v0.6 §4.3). Order:
// uranium → plutonium → thorium — the first non-empty counter that
// has at least RESOURCE_PER_SHOT units. Returns true if a unit was
// deducted; false if the player has no resources of any type (tryFire
// must skip the shot). Bots have infinite ammo and always return true
// (TZ §9.1) — `tryFire` short-circuits before calling this for bots.
function consumeResourceForShot(player) {
  if (!player || !player.inventory) return false;
  const inv = player.inventory;
  for (const t of RESOURCE_TYPES) {
    if ((inv[t] || 0) >= RESOURCE_PER_SHOT) {
      inv[t] -= RESOURCE_PER_SHOT;
      return true;
    }
  }
  return false;
}

// ─── v0.3.0-pre25: chromodynamics v0.7 — pure helpers ─────────────
//
// These are kept in src/player.js (not a new file) because they're
// small, called from many systems, and have no I/O. All take/return
// plain Numbers (radians + integer mass) so they can be unit-tested
// without a Game.
//
// `angularDistance(a, b)` — shortest angular distance in radians
// between two angles, in [0, π]. Wraps around 2π.
function angularDistance(a, b) {
  if (typeof a !== 'number' || typeof b !== 'number') return Math.PI;
  let d = Math.abs(a - b) % (2 * Math.PI);
  if (d > Math.PI) d = 2 * Math.PI - d;
  return d;
}

// `normalizeAngle(a)` — wrap an angle to [0, 2π). Used by every
// chromodynamics helper to keep the bag keys in a consistent range.
// Non-finite inputs collapse to 0.
function normalizeAngle(a) {
  if (!Number.isFinite(a)) return 0;
  let r = a % (2 * Math.PI);
  if (r < 0) r += 2 * Math.PI;
  return r;
}

// `recomputeColorAngle(player)` — sets player.colorAngle from the
// current Sx/Sy vector. Called on every crystal add/remove. Safe
// when totalMass is 0 (sets colorAngle to null).
function recomputeColorAngle(player) {
  if (!player) return;
  if (!player.colorTotalMass || player.colorTotalMass <= 0) {
    player.colorAngle = null;
    return;
  }
  player.colorAngle = normalizeAngle(Math.atan2(player.colorSy || 0, player.colorSx || 0));
}

// `addCrystalToInventory(player, angleRad, mass)` — adds `mass`
// units at `angleRad` to the player's crystal bag. Updates the
// incremental Sx/Sy/TotalMass fields and recomputes colorAngle.
// Angle is quantised to 1° resolution for the storage key
// (TZ §4.1: "stored at 1° resolution"). Negative masses are
// silently ignored.
function addCrystalToInventory(player, angleRad, mass) {
  if (!player || !Number.isFinite(mass) || mass <= 0) return;
  if (!player.crystals) player.crystals = {};
  const a = normalizeAngle(angleRad);
  // Storage key: integer degrees. 0..359.
  const key = Math.round(a * 180 / Math.PI) % 360;
  player.crystals[key] = (player.crystals[key] || 0) + mass;
  player.colorSx = (player.colorSx || 0) + mass * Math.cos(a);
  player.colorSy = (player.colorSy || 0) + mass * Math.sin(a);
  player.colorTotalMass = (player.colorTotalMass || 0) + mass;
  recomputeColorAngle(player);
}

// `removeCrystalFromInventory(player, angleRad, mass)` — removes
// `mass` units at `angleRad`. Returns true if the removal was
// successful, false if the bag had less than `mass` at that
// angle. Updates the incremental fields.
function removeCrystalFromInventory(player, angleRad, mass) {
  if (!player || !player.crystals || !Number.isFinite(mass) || mass <= 0) return false;
  const a = normalizeAngle(angleRad);
  const key = Math.round(a * 180 / Math.PI) % 360;
  const have = player.crystals[key] || 0;
  if (have < mass) return false;
  player.crystals[key] = have - mass;
  if (player.crystals[key] === 0) delete player.crystals[key];
  player.colorSx = (player.colorSx || 0) - mass * Math.cos(a);
  player.colorSy = (player.colorSy || 0) - mass * Math.sin(a);
  player.colorTotalMass = (player.colorTotalMass || 0) - mass;
  if (player.colorTotalMass < 0) player.colorTotalMass = 0;
  recomputeColorAngle(player);
  return true;
}

// `findDominantAngle(player)` — returns the angle (radians) of
// the crystal entry with the most mass. Falls back to the
// player's current colorAngle if the bag is empty/null. This is
// the angle a shot consumes from (TZ §4.6).
function findDominantAngle(player) {
  if (!player) return 0;
  if (!player.crystals) return player.colorAngle || 0;
  let bestAngle = player.colorAngle || 0;
  let bestMass = -1;
  for (const k of Object.keys(player.crystals)) {
    const m = player.crystals[k];
    if (m > bestMass) { bestMass = m; bestAngle = Number(k) * Math.PI / 180; }
  }
  return bestAngle;
}

// `getShotCost(player)` — returns { angle, mass } for the next
// shot. Always 1 unit (TZ §4.6). Bots return null (free ammo).
// v0.3.0-pre25: chromodynamics — dominant angle, not random.
function getShotCost(player) {
  if (!player) return null;
  if (player.bot) return null;  // bots: free ammo
  if (!player.crystals || player.colorTotalMass <= 0) {
    return null;  // No crystals — caller should fall back to legacy U/P/T
  }
  return { angle: findDominantAngle(player), mass: 1 };
}

// `canCollectCrystal(player, crystalAngleRad)` — TZ §4.2:
// |Δθ| ≤ 120° (safe split) | |Δθ| > 120° (toxic). When
// player.colorAngle is null (no crystals yet) the pickup is
// always safe (the crystal sets the initial θ_tank).
function canCollectCrystal(player, crystalAngleRad) {
  if (!player) return false;
  if (player.colorAngle == null) return true;
  const d = angularDistance(player.colorAngle, crystalAngleRad);
  return d <= COLOR_THRESHOLD_DEG * Math.PI / 180;
}

// `crystalDamage(crystalMass)` — damage from a toxic
// (Δθ > 120°) crystal. v0.7: 1 unit crystal = 1 unit damage
// (full mass; the crystal isn't absorbed).
function crystalDamage(crystalMass) {
  return Math.round(Math.max(0, crystalMass || 0));
}

// `splitCrystalByColor(thetaTankRad, crystalAngleRad, mass)` —
// TZ §4.2 Variant A: split the picked-up crystal into 3
// components (θ_tank + 2 nearest base colors). Returns an array
// of {angle, mass} entries summing to ≤ mass (rounding). When
// |Δθ| > 120° (toxic), returns null — caller should apply
// damage instead.
function splitCrystalByColor(thetaTankRad, crystalAngleRad, mass) {
  if (!Number.isFinite(thetaTankRad) || !Number.isFinite(crystalAngleRad) ||
      !Number.isFinite(mass) || mass <= 0) return null;
  const d = angularDistance(thetaTankRad, crystalAngleRad);
  if (d > COLOR_THRESHOLD_DEG * Math.PI / 180) return null;
  // The 3 base color angles (radians). R=0, G=120°, B=240°.
  const bases = COLOR_BASES_RAD;
  // Find the 2 bases nearest to θ_tank (CCW + CW).
  const sorted = bases
    .map((b) => ({ angle: b, d: angularDistance(thetaTankRad, b) }))
    .sort((a, b) => a.d - b.d);
  const base1 = sorted[0].angle;
  const base2 = sorted[1].angle;
  // Weights by inverse angular distance to the crystal angle,
  // with epsilon to avoid division by zero.
  const w1 = 1 / (angularDistance(crystalAngleRad, thetaTankRad) + CRYSTAL_ANGULAR_EPSILON);
  const w2 = 1 / (angularDistance(crystalAngleRad, base1) + CRYSTAL_ANGULAR_EPSILON);
  const w3 = 1 / (angularDistance(crystalAngleRad, base2) + CRYSTAL_ANGULAR_EPSILON);
  const wSum = w1 + w2 + w3;
  const m1 = Math.floor(mass * w1 / wSum);
  const m2 = Math.floor(mass * w2 / wSum);
  let m3 = mass - m1 - m2;
  if (m3 < 0) m3 = 0;
  return [
    { angle: thetaTankRad, mass: m1 },
    { angle: base1,        mass: m2 },
    { angle: base2,        mass: m3 },
  ];
}

// `initChromodynamics(player, cornerId, startingCrystals)` —
// Set up the chromodynamics fields for a fresh player. Called
// from addPlayer on first join. cornerId is 0..3 (or null for
// unconstrained / random). `startingCrystals` defaults to
// 100 000 at the corner's base angle. Pass `startingCrystals: 0`
// (or any non-positive) to skip the seed (e.g. factory-spawned
// bots add their own crystals afterwards). Idempotent: safe to
// call when fields already exist.
function initChromodynamics(player, cornerId, startingCrystals) {
  if (!player) return;
  if (typeof cornerId !== 'number' || cornerId < 0 || cornerId > 3) {
    cornerId = 0;
  }
  const { COLOR_CORNER_ANGLES } = require('./constants');
  const angleDeg = COLOR_CORNER_ANGLES[cornerId];
  const angleRad = angleDeg * Math.PI / 180;
  player.chosenCorner = cornerId;
  player.colorAngle = angleRad;
  player.colorSx = 0;
  player.colorSy = 0;
  player.colorTotalMass = 0;
  player.crystals = {};
  // Only seed when startingCrystals is a finite number > 0.
  // This is important for the bot-factory path: the bot's
  // init call passes 0 and then immediately adds the right
  // amount via addCrystalToInventory.
  if (typeof startingCrystals === 'number' && startingCrystals > 0) {
    addCrystalToInventory(player, angleRad, startingCrystals);
  }
  // mTank = tier's inertia threshold. Default 'scout' = 0.
  const tier = player.tier || 'scout';
  player.mTank = M_TANK_BY_SIZE[tier] || 0;
}

// Auto-upgrade: if `player.tier` can be promoted and the player's
// available resources (sum of inventory) meet the next tier's cost,
// promote the tank. Returns the new tier name on success, or null
// when no upgrade happened (already at heavy, or insufficient
// resources). For scout→light a random branch (green/blue/red) is
// chosen uniformly unless the caller passes `opts.branch`. The cost
// is NOT subtracted from the inventory (autonomous decision: cost is
// treated as "available capital", not "consumed" — see commit body).
//
// v0.3.0-pre21: opts = { botCap, branch }
//   botCap — optional tier-name string. The player is only
//            allowed to upgrade up to and including that tier.
//            Used by src/systems/items.js#tickPickups to cap
//            bots at 'light' (TZ §5.2). `null` / undefined
//            means "no cap" (the default for human players).
//   branch — optional branch name. When present (and the
//            transition is scout→light), use it instead of the
//            random pick. Invalid values are silently ignored
//            and the random fallback fires.
//
// Emits EV.UPGRADE via `emitFn({ t, playerId, from, to, branch? })` if
// `emitFn` is provided. The caller (src/systems/items.js#tickPickups)
// passes `game.emitEvent` so the event is delivered on the next
// SNAPSHOT/EVENT cycle.
//
// IMPORTANT: caller is responsible for re-snapping the player to a
// valid grid cell — a 2×2 scout can be on a tile that a 5×5 heavy
// footprint does not fit on. We expose `tryAutoUpgrade` as a pure
// function (it doesn't touch position) and let Game.snapPlayerToGrid
// do the re-snap.
function tryAutoUpgrade(player, emitFn, opts) {
  if (!player) return null;
  const order = ['scout', 'light', 'medium', 'heavy'];
  const idx = order.indexOf(player.tier);
  if (idx < 0 || idx >= order.length - 1) return null;  // already heavy / unknown
  // v0.3.0-pre21: honour the bot cap. Bots are not allowed past
  // `opts.botCap`; `null`/missing = no cap (humans + tests).
  const capName = (opts && typeof opts.botCap === 'string') ? opts.botCap : null;
  if (capName) {
    const capIdx = order.indexOf(capName);
    if (capIdx >= 0 && idx >= capIdx) return null;  // already at or above cap
  }
  const from = player.tier;
  const to = order[idx + 1];
  const cost = TANK_TIERS[to].cost;
  // v0.3.0-pre25: chromodynamics — the upgrade cost can be paid
  // from EITHER the legacy U/P/T inventory OR the crystal bag
  // (sum of all masses). The U/P/T path is the pre25 default;
  // chromodynamics is the new path. The two totals are summed
  // so a player who has 5k U/P/T + 5k crystals can still
  // promote scout→light (10k cost).
  const invTotal = totalResources(player) || 0;
  const crystTotal = (player.colorTotalMass || 0);
  if ((invTotal + crystTotal) < cost) return null;

  // Promote: new size + maxHp. HP is refilled to maxHp on upgrade
  // (the player is rewarded for the achievement, not penalised).
  player.tier = to;
  player.size = TANK_TIERS[to].size;
  player.maxHp = TANK_TIERS[to].hp;
  player.hp = player.maxHp;
  // v0.3.0-pre25: chromodynamics — bump mTank to the new tier's
  // inertia threshold. The bigger the tank, the harder it is to
  // shift θ_tank. mTank is the "you need this much of the new
  // color before θ_tank follows" gate (TZ §4.3).
  player.mTank = M_TANK_BY_SIZE[to] || 0;

  // Scout→light: pick a branch. Caller may force a specific value
  // via opts.branch (validated against BRANCH_TYPES); otherwise
  // fall back to a uniform random pick. The TZ §5.2 random rule
  // applies to bots; the human player's default is ALSO random
  // unless the manual upgrade opcode (OP.UPGRADE) supplied a
  // branch (handled by Game.tryManualUpgrade).
  if (from === 'scout' && to === 'light') {
    if (opts && opts.branch && BRANCH_TYPES.includes(opts.branch)) {
      player.branch = opts.branch;
    } else {
      player.branch = BRANCH_TYPES[Math.floor(Math.random() * BRANCH_TYPES.length)];
    }
  } else if (to !== 'light') {
    // v0.3.0-pre30: branch is light-tier-only (TZ §4.2). A tank that
    // upgrades past light (light→medium, medium→heavy) must clear its
    // branch — otherwise the snapshot ships a medium/heavy tank with
    // `branch: 'green'/'blue'/'red'`, which violates the
    // `branch !== null ⇒ tier === 'light'` invariant the client uses
    // to render the body tint. The previous code only set the branch
    // on the scout→light path and never cleared it on the way out,
    // so any bot that walked scout→light→medium kept a stale branch.
    player.branch = null;
  }

  if (typeof emitFn === 'function') {
    const ev = { t: EV.UPGRADE, playerId: player.id, from, to };
    if (player.branch) ev.branch = player.branch;
    emitFn(ev);
  }
  return to;
}

module.exports = {
  makePlayer, radiusForMass, speedForMass, maxHpForMass, effectiveSpeed,
  isInvul, applyDamage, addMass, respawn, randomName, randomColor, COLORS,
  totalResources, addToInventory, addToVault, takeInventoryFraction,
  transferVaultToInventory,
  damageForTier, rangeForTierPx, consumeResourceForShot, tryAutoUpgrade,
  playerOwnsBuilding, addOwnedBot, removeOwnedBot,
  // v0.3.0-pre25: chromodynamics v0.7 — pure helpers (no Game/I/O).
  angularDistance, normalizeAngle, recomputeColorAngle,
  addCrystalToInventory, removeCrystalFromInventory,
  findDominantAngle, getShotCost,
  canCollectCrystal, crystalDamage, splitCrystalByColor,
  initChromodynamics,
};
