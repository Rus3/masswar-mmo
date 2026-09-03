// MassWar — player / tank
const {
  TANK_W, TANK_H, TANK_RADIUS, TANK_BASE_SPEED, TURRET_TURN_RATE,
  GRID,
  START_MASS, START_HP, MAX_HP_FROM_MASS, HP_REGEN_PER_SEC,
  MASS_RADIUS_MIN, MASS_RADIUS_PER_MASS, MASS_RADIUS_MAX,
  MASS_SPEED_PENALTY_PER, RESPAWN_INVUL_MS, RESPAWN_MASS, BUILD,
  TANK_TIERS, DEFAULT_TANK_TIER,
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
    // Phase 1: fractional-cell accumulator for grid movement. The motion
    // step adds `cellsPerSec * dt` each tick and consumes 1 cell whenever
    // the accumulator crosses 1. Initialised to a small random fraction
    // so a fleet of bots spawned in lockstep desyncs over time (otherwise
    // they'd all snap on the same tick and the network would see an
    // unnatural burst of identical moves).
    cellAccum: Math.random(),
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
    // Phase 2: per-resource inventory + vault. Both are flat
    // {uranium,plutonium,thorium} integer counters. Inventory is
    // infinite (no cap); the death drop pulls 70% of inventory out
    // as coins on the death tile and 30% into the vault. The vault
    // is just a counter for now — Phase 6 will surface it as the
    // per-base stash on respawn.
    inventory: { uranium: 0, plutonium: 0, thorium: 0 },
    vault:     { uranium: 0, plutonium: 0, thorium: 0 },
  };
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
  // Reset the cell accumulator so a freshly-respawned tank doesn't
  // immediately spend a fractional-cell credit left over from a prior
  // life.
  player.cellAccum = 0;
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

module.exports = {
  makePlayer, radiusForMass, speedForMass, maxHpForMass, effectiveSpeed,
  isInvul, applyDamage, addMass, respawn, randomName, randomColor, COLORS,
  totalResources, addToInventory, addToVault, takeInventoryFraction,
};
