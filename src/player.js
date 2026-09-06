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
  RESOURCE_TYPES, RESOURCE_PER_SHOT, EV,
  AMMO_INITIAL_INVENTORY, AMMO_DEFAULT_TYPE,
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
    vault:     { uranium: 0, plutonium: 0, thorium: 0 },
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
  if (!player.inventory) player.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
  player.inventory[type] = (player.inventory[type] || 0) + (amount || 0);
}

function addToVault(player, type, amount) {
  if (!player || !type) return;
  if (!player.vault) player.vault = { uranium: 0, plutonium: 0, thorium: 0 };
  player.vault[type] = (player.vault[type] || 0) + (amount || 0);
}

// Take a fraction of every resource in `player.inventory`. Returns
// {uranium, plutonium, thorium} of the taken amounts (floored so we
// never hand out fractional coins) and decrements inventory by the
// returned values. `fraction >= 1.0` returns and zeros everything.
function takeInventoryFraction(player, fraction) {
  const out = { uranium: 0, plutonium: 0, thorium: 0 };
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
  const out = { uranium: 0, plutonium: 0, thorium: 0 };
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
  if (totalResources(player) < cost) return null;

  // Promote: new size + maxHp. HP is refilled to maxHp on upgrade
  // (the player is rewarded for the achievement, not penalised).
  player.tier = to;
  player.size = TANK_TIERS[to].size;
  player.maxHp = TANK_TIERS[to].hp;
  player.hp = player.maxHp;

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
};
