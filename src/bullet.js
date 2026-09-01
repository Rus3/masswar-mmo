// MassWar — bullet / projectile
const { BULLET_SPEED, BULLET_LIFE_MS, BULLET_RADIUS, BULLET_DMG_BASE, BULLET_DMG_PER_MASS, BULLET_HP_DEFAULT } = require('./constants');

let _id = 0;
const nextId = () => ++_id;

function makeBullet(owner, x, y, angle, dmg, hp) {
  const stamina = (typeof hp === 'number' && hp > 0) ? hp : BULLET_HP_DEFAULT;
  return {
    id: nextId(),
    owner: owner.id,
    ownerColor: owner.color,
    x, y,
    vx: Math.cos(angle) * BULLET_SPEED,
    vy: Math.sin(angle) * BULLET_SPEED,
    dmg: dmg,
    bornAt: Date.now(),
    dead: false,
    hp: stamina,
    maxHp: stamina,
  };
}

function damageFromMass(mass) {
  return BULLET_DMG_BASE + mass * BULLET_DMG_PER_MASS;
}

function stepBullet(b, dt) {
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  if (Date.now() - b.bornAt > BULLET_LIFE_MS) b.dead = true;
}

module.exports = { makeBullet, stepBullet, damageFromMass };
