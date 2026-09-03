// MassWar — bullet / projectile
const { BULLET_SPEED, BULLET_LIFE_MS, BULLET_RADIUS, BULLET_DMG_BASE, BULLET_DMG_PER_MASS, BULLET_HP_DEFAULT } = require('./constants');

let _id = 0;
const nextId = () => ++_id;

// Build a bullet record. `rangePx` (Phase 3, optional) overrides the
// legacy BULLET_LIFE_MS-based range: when provided, `b.maxDist` is set
// to the pixel distance and `stepBullet` culls the bullet as soon as
// it has travelled that far. When omitted, the legacy time-based
// lifetime still applies (mass-based AI / shape bullets).
function makeBullet(owner, x, y, angle, dmg, hp, rangePx) {
  const stamina = (typeof hp === 'number' && hp > 0) ? hp : BULLET_HP_DEFAULT;
  const b = {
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
    // Phase 3: pixel-distance cull. `null` means "use BULLET_LIFE_MS"
    // (legacy path for shape / mass-based bullets). The combat step
    // initialises `b.dist` to 0 on first step and increments it by
    // |velocity| * dt; when `dist >= maxDist` the bullet is marked
    // `dead` and spliced from the array.
    maxDist: (typeof rangePx === 'number' && rangePx > 0) ? rangePx : null,
    dist: 0,
  };
  return b;
}

function damageFromMass(mass) {
  return BULLET_DMG_BASE + mass * BULLET_DMG_PER_MASS;
}

// Step a single bullet. Increments `b.dist` by |velocity| * dt and
// (if maxDist is set) flags the bullet for culling once it has
// travelled its tier-locked range. The time-based `BULLET_LIFE_MS`
// still applies as a hard cap (defence against a misconfigured
// rangePx that exceeds the life window).
function stepBullet(b, dt) {
  const dx = b.vx * dt;
  const dy = b.vy * dt;
  b.x += dx;
  b.y += dy;
  // distance travelled this step (vector magnitude; axis-aligned vs
  // diagonal doesn't matter — we want the geometric path length)
  b.dist = (b.dist || 0) + Math.hypot(dx, dy);
  if (b.maxDist != null && b.dist >= b.maxDist) { b.dead = true; return; }
  if (Date.now() - b.bornAt > BULLET_LIFE_MS) b.dead = true;
}

module.exports = { makeBullet, stepBullet, damageFromMass };
