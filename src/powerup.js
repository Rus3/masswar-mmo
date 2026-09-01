// MassWar — shapes (diep.io port) / aid / powerups
//
// Five diep.io-style shape kinds replace the old static food pile:
//   square     — static, eat-on-touch
//   triangle   — static, eat-on-touch
//   crasher    — AI homing toward nearest player within SHAPE_CRASHER_VIEW,
//                deals contact damage, can be eaten (no damage on eat)
//   pentagon   — stationary, fires bullets at players in range
//   alpha      — boss at map center, large HP, 3-bullet spread, respawns 5 min
//
// Server-authoritative: all AI (movement, fire, damage) runs in the game tick.
// Clients only render snapshot fields.
const {
  SHAPE_SQUARE_COUNT, SHAPE_SQUARE_MASS_MIN, SHAPE_SQUARE_MASS_MAX, SHAPE_SQUARE_RADIUS,
  SHAPE_TRIANGLE_COUNT, SHAPE_TRIANGLE_MASS_MIN, SHAPE_TRIANGLE_MASS_MAX, SHAPE_TRIANGLE_RADIUS,
  SHAPE_CRASHER_COUNT, SHAPE_CRASHER_MASS_MIN, SHAPE_CRASHER_MASS_MAX, SHAPE_CRASHER_RADIUS,
  SHAPE_PENTAGON_COUNT, SHAPE_PENTAGON_MASS_MIN, SHAPE_PENTAGON_MASS_MAX, SHAPE_PENTAGON_RADIUS,
  SHAPE_PENTAGON_FIRE_HZ,
  SHAPE_ALPHA_COUNT, SHAPE_ALPHA_HP, SHAPE_ALPHA_MASS_MIN, SHAPE_ALPHA_MASS_MAX, SHAPE_ALPHA_RADIUS,
  SHAPE_ALPHA_FIRE_HZ,
  SHAPE_GREEN_COUNT, SHAPE_GREEN_MASS_MIN, SHAPE_GREEN_MASS_MAX, SHAPE_GREEN_RADIUS, SHAPE_GREEN_RESPAWN_MS,
  AID_COUNT, AID_HP, AID_RADIUS, AID_RESPAWN_MS,
  POWERUP_COUNT, POWERUP_RESPAWN_MS, POWERUP_TYPES, POWERUP_DURATION_MS,
  WORLD_W, WORLD_H, TILE,
} = require('./constants');

let _id = 0;
const nextId = () => ++_id;

// Shape kinds
const KIND_SQUARE   = 'square';
const KIND_TRIANGLE = 'triangle';
const KIND_CRASHER  = 'crasher';
const KIND_PENTAGON = 'pentagon';
const KIND_ALPHA    = 'alpha';
const KIND_GREEN    = 'green';
// Other items (unchanged)
const KIND_AID      = 'aid';
const KIND_POWERUP  = 'powerup';

function randInWorld() {
  // keep within walls-free band by 1 tile margin
  return [
    TILE + Math.random() * (WORLD_W - 2 * TILE),
    TILE + Math.random() * (WORLD_H - 2 * TILE),
  ];
}

function _randMass(min, max) {
  return min + Math.random() * (max - min);
}

// ─── Shape factories ─────────────────────────────────────────────────────
function makeSquare(x, y) {
  return {
    id: nextId(),
    kind: KIND_SQUARE,
    x, y,
    radius: SHAPE_SQUARE_RADIUS,
    mass: _randMass(SHAPE_SQUARE_MASS_MIN, SHAPE_SQUARE_MASS_MAX),
  };
}

function makeTriangle(x, y) {
  return {
    id: nextId(),
    kind: KIND_TRIANGLE,
    x, y,
    radius: SHAPE_TRIANGLE_RADIUS,
    mass: _randMass(SHAPE_TRIANGLE_MASS_MIN, SHAPE_TRIANGLE_MASS_MAX),
  };
}

function makeCrasher(x, y) {
  return {
    id: nextId(),
    kind: KIND_CRASHER,
    x, y,
    radius: SHAPE_CRASHER_RADIUS,
    mass: _randMass(SHAPE_CRASHER_MASS_MIN, SHAPE_CRASHER_MASS_MAX),
    // AI state
    angle: Math.random() * Math.PI * 2,
    consumedAt: 0,
  };
}

function makePentagon(x, y) {
  return {
    id: nextId(),
    kind: KIND_PENTAGON,
    x, y,
    radius: SHAPE_PENTAGON_RADIUS,
    mass: _randMass(SHAPE_PENTAGON_MASS_MIN, SHAPE_PENTAGON_MASS_MAX),
    // AI state
    angle: 0,
    lastFireAt: 0,
    consumedAt: 0,
  };
}

function makeAlpha(x, y) {
  return {
    id: nextId(),
    kind: KIND_ALPHA,
    x, y,
    radius: SHAPE_ALPHA_RADIUS,
    mass: _randMass(SHAPE_ALPHA_MASS_MIN, SHAPE_ALPHA_MASS_MAX),
    hp: SHAPE_ALPHA_HP,
    // AI state
    angle: 0,
    lastFireAt: 0,
    // 0 = alive, >0 = killed at this ms (respawn timer)
    consumedAt: 0,
  };
}

function makeGreen(x, y) {
  return {
    id: nextId(),
    kind: KIND_GREEN,
    x, y,
    radius: SHAPE_GREEN_RADIUS,
    mass: _randMass(SHAPE_GREEN_MASS_MIN, SHAPE_GREEN_MASS_MAX),
    consumedAt: 0,
  };
}

// ─── Aid / Powerup factories (unchanged) ────────────────────────────────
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

// ─── Initial spawn (deterministic-ish: random over the world) ────────────
function spawnInitial() {
  const items = [];
  for (let i = 0; i < SHAPE_SQUARE_COUNT; i++) {
    const [x, y] = randInWorld();
    items.push(makeSquare(x, y));
  }
  for (let i = 0; i < SHAPE_TRIANGLE_COUNT; i++) {
    const [x, y] = randInWorld();
    items.push(makeTriangle(x, y));
  }
  for (let i = 0; i < SHAPE_GREEN_COUNT; i++) {
    const [x, y] = randInWorld();
    items.push(makeGreen(x, y));
  }
  for (let i = 0; i < SHAPE_CRASHER_COUNT; i++) {
    const [x, y] = randInWorld();
    items.push(makeCrasher(x, y));
  }
  for (let i = 0; i < SHAPE_PENTAGON_COUNT; i++) {
    const [x, y] = randInWorld();
    items.push(makePentagon(x, y));
  }
  // Alpha is special: spawn at map center, only one of them.
  for (let i = 0; i < SHAPE_ALPHA_COUNT; i++) {
    items.push(makeAlpha(WORLD_W / 2, WORLD_H / 2));
  }
  // Aid + powerups (unchanged)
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

// ─── Death scatter: drop squares around the corpse ───────────────────────
function makeDeathSquares(x, y, totalMass, count = 8) {
  const out = [];
  let remaining = totalMass;
  for (let i = 0; i < count; i++) {
    const share = i === count - 1 ? remaining : (remaining / (count - i)) * (0.5 + Math.random() * 0.5);
    remaining -= share;
    const angle = Math.random() * Math.PI * 2;
    const dist = Math.random() * 60;
    out.push(makeSquare(x + Math.cos(angle) * dist, y + Math.sin(angle) * dist));
    if (remaining <= 0) break;
  }
  return out;
}

// ─── Respawn timers ─────────────────────────────────────────────────────
// Crashers and pentagons are pooled; aid/powerup cycle as before.
// Alpha respawns at map center after SHAPE_ALPHA_RESPAWN_MS (handled in game.js).
function maybeRespawn(items, now) {
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind === KIND_AID && it.consumedAt && now - it.consumedAt > AID_RESPAWN_MS) {
      const [x, y] = randInWorld();
      items[i] = makeAid(x, y);
    } else if (it.kind === KIND_POWERUP && it.consumedAt && now - it.consumedAt > POWERUP_RESPAWN_MS) {
      const [x, y] = randInWorld();
      items[i] = makePowerup(x, y);
    } else if (it.kind === KIND_GREEN && it.consumedAt && now - it.consumedAt > SHAPE_GREEN_RESPAWN_MS) {
      const [x, y] = randInWorld();
      items[i] = makeGreen(x, y);
    }
  }
}

function applyPowerup(player, type, now) {
  player.effects[type] = now + POWERUP_DURATION_MS;
}

// Hint for game.js — how often crasher/pentagon/alpha should consider firing / step.
const _SHAPE_FIRE_HZ = {
  [KIND_PENTAGON]: SHAPE_PENTAGON_FIRE_HZ,
  [KIND_ALPHA]: SHAPE_ALPHA_FIRE_HZ,
};

module.exports = {
  // shape kinds
  KIND_SQUARE, KIND_TRIANGLE, KIND_CRASHER, KIND_PENTAGON, KIND_ALPHA, KIND_GREEN,
  // other kinds
  KIND_AID, KIND_POWERUP,
  // shape factories
  makeSquare, makeTriangle, makeCrasher, makePentagon, makeAlpha, makeGreen,
  // other factories
  makeAid, makePowerup,
  // lifecycle
  spawnInitial, makeDeathSquares, maybeRespawn, applyPowerup,
};
