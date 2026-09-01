// MassWar — food / aid / powerups
const {
  FOOD_COUNT, FOOD_MASS_MIN, FOOD_MASS_MAX, FOOD_RADIUS, FOOD_RESPAWN_MS,
  AID_COUNT, AID_HP, AID_RADIUS, AID_RESPAWN_MS,
  POWERUP_COUNT, POWERUP_RESPAWN_MS, POWERUP_TYPES, POWERUP_DURATION_MS,
  WORLD_W, WORLD_H, TILE,
} = require('./constants');

let _id = 0;
const nextId = () => ++_id;

const KIND_FOOD = 'food';
const KIND_AID = 'aid';
const KIND_POWERUP = 'powerup';

function randInWorld() {
  // keep within walls-free band by 1 tile margin
  return [
    TILE + Math.random() * (WORLD_W - 2 * TILE),
    TILE + Math.random() * (WORLD_H - 2 * TILE),
  ];
}

function makeFood(x, y) {
  const mass = FOOD_MASS_MIN + Math.random() * (FOOD_MASS_MAX - FOOD_MASS_MIN);
  return {
    id: nextId(),
    kind: KIND_FOOD,
    x, y,
    radius: FOOD_RADIUS,
    mass,
    respawnAt: 0, // not used for static food; dynamic respawn uses new food
  };
}

function makeAid(x, y) {
  return {
    id: nextId(),
    kind: KIND_AID,
    x, y,
    radius: AID_RADIUS,
    hp: AID_HP,
    consumedAt: 0,
  };
}

function makePowerup(x, y) {
  const t = POWERUP_TYPES[Math.floor(Math.random() * POWERUP_TYPES.length)];
  return {
    id: nextId(),
    kind: KIND_POWERUP,
    type: t,
    x, y,
    radius: 9,
    consumedAt: 0,
  };
}

// Spawn initial sets. Static-ish: food is static, aid/powerups cycle.
function spawnInitial() {
  const items = [];
  for (let i = 0; i < FOOD_COUNT; i++) {
    const [x, y] = randInWorld();
    items.push(makeFood(x, y));
  }
  for (let i = 0; i < AID_COUNT; i++) {
    const [x, y] = randInWorld();
    items.push(makeAid(x, y));
  }
  for (let i = 0; i < POWERUP_COUNT; i++) {
    const [x, y] = randInWorld();
    items.push(makePowerup(x, y));
  }
  return items;
}

// Drop food pile on death at (x,y) with total mass.
function makeDeathFood(x, y, totalMass, count = 8) {
  const out = [];
  let remaining = totalMass;
  for (let i = 0; i < count; i++) {
    const share = i === count - 1 ? remaining : (remaining / (count - i)) * (0.5 + Math.random() * 0.5);
    remaining -= share;
    const angle = Math.random() * Math.PI * 2;
    const dist = Math.random() * 60;
    out.push(makeFood(x + Math.cos(angle) * dist, y + Math.sin(angle) * dist));
    if (remaining <= 0) break;
  }
  return out;
}

// Respawn a single aid/powerup at a random spot if needed.
function maybeRespawn(items, now) {
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind === KIND_AID && it.consumedAt && now - it.consumedAt > AID_RESPAWN_MS) {
      const [x, y] = randInWorld();
      items[i] = makeAid(x, y);
    } else if (it.kind === KIND_POWERUP && it.consumedAt && now - it.consumedAt > POWERUP_RESPAWN_MS) {
      const [x, y] = randInWorld();
      items[i] = makePowerup(x, y);
    }
  }
}

function applyPowerup(player, type, now) {
  player.effects[type] = now + POWERUP_DURATION_MS;
}

module.exports = {
  KIND_FOOD, KIND_AID, KIND_POWERUP,
  makeFood, makeAid, makePowerup, spawnInitial, makeDeathFood, maybeRespawn, applyPowerup,
};
