// MassWar — player / tank
const {
  TANK_W, TANK_H, TANK_RADIUS, TANK_BASE_SPEED, TURRET_TURN_RATE,
  START_MASS, START_HP, MAX_HP_FROM_MASS, HP_REGEN_PER_SEC,
  MASS_RADIUS_MIN, MASS_RADIUS_PER_MASS, MASS_RADIUS_MAX,
  MASS_SPEED_PENALTY_PER, RESPAWN_INVUL_MS, RESPAWN_MASS, BUILD,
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
  return {
    id,
    name: (name && String(name).slice(0, 18)) || randomName(),
    color: randomColor(),
    // persistent id (optional, server-side only — used for reconnect slot)
    pid: pid || undefined,
    // physics
    x: 200 + Math.random() * 200,
    y: 200 + Math.random() * 200,
    vx: 0, vy: 0,
    facing: 0,             // body facing: 0=up,1=right,2=down,3=left (rad)
    turret: 0,             // turret angle (rad)
    // combat
    hp: START_HP,
    mass: START_MASS,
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
  };
}

function radiusForMass(mass) {
  return Math.min(MASS_RADIUS_MAX, MASS_RADIUS_MIN + mass * MASS_RADIUS_PER_MASS);
}

function speedForMass(mass) {
  const penalty = mass * MASS_SPEED_PENALTY_PER;
  return TANK_BASE_SPEED * Math.max(0.4, 1 - penalty);
}

function maxHpForMass(mass) {
  return START_HP + mass * MAX_HP_FROM_MASS;
}

function effectiveSpeed(player) {
  let s = speedForMass(player.mass);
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
  const maxHp = maxHpForMass(player.mass);
  if (player.hp > maxHp) player.hp = maxHp;
}

function respawn(player, x, y) {
  player.x = x; player.y = y;
  player.vx = 0; player.vy = 0;
  player.hp = START_HP;
  player.mass = RESPAWN_MASS;
  player.alive = true;
  player.invulUntil = Date.now() + RESPAWN_INVUL_MS;
  player.spawnAt = Date.now();
  player.effects = {};
}

module.exports = {
  makePlayer, radiusForMass, speedForMass, maxHpForMass, effectiveSpeed,
  isInvul, applyDamage, addMass, respawn, randomName, randomColor, COLORS,
};
