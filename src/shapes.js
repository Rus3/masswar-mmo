// MassWar — shape AI (diep.io port). Server-authoritative.
//
// Crashers:  homing toward nearest player in SHAPE_CRASHER_VIEW, turn at
//            SHAPE_CRASHER_TURN rad/s, move at SHAPE_CRASHER_SPEED, deal contact dmg.
// Pentagons: stationary, fire a single bullet at nearest player in range.
// Alpha:     stationary, fires SHAPE_ALPHA_BULLETS-bullet spread at nearest
//            player in range, has HP — can be shot. Respawns after kill.
//
// Bullets fired by shapes are added to game.bullets with owner = -1 (no
// friendly-fire on the shooter since pentagon/alpha don't shoot themselves).
//
// Extracted from src/game.js (snap 8c) so the main tick stays focused on
// player/bullet/map concerns.

const {
  WORLD_W, WORLD_H,
  BULLET_SPEED, BULLET_HP_SHAPE, BULLET_RADIUS,
  SHAPE_CRASHER_SPEED, SHAPE_CRASHER_TURN, SHAPE_CRASHER_VIEW,
  SHAPE_CRASHER_DMG, SHAPE_CRASHER_KNOCKBACK,
  SHAPE_PENTAGON_RANGE, SHAPE_PENTAGON_FIRE_HZ, SHAPE_PENTAGON_DMG,
  SHAPE_ALPHA_RANGE, SHAPE_ALPHA_FIRE_HZ, SHAPE_ALPHA_DMG,
  SHAPE_ALPHA_BULLETS, SHAPE_ALPHA_SPREAD, SHAPE_ALPHA_RESPAWN_MS,
  EV, TILE,
} = require('./constants');
const { applyDamage, addMass, radiusForMass } = require('./player');
const {
  KIND_CRASHER, KIND_PENTAGON, KIND_ALPHA,
} = require('./powerup');

function updateShapes(game, items, players, bullets, dt, now) {
  // Pre-build player list for distance scans
  const playerArr = [];
  for (const p of players.values()) {
    if (p.alive) playerArr.push(p);
  }
  const noPlayers = playerArr.length === 0;

  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === KIND_CRASHER) {
      if (noPlayers) {
        // Idle slow rotate
        it.angle += 0.5 * dt;
        continue;
      }
      // Find nearest player within view
      let best = null, bestD2 = SHAPE_CRASHER_VIEW * SHAPE_CRASHER_VIEW;
      for (const p of playerArr) {
        const dx = p.x - it.x, dy = p.y - it.y;
        const d2 = dx*dx + dy*dy;
        if (d2 < bestD2) { bestD2 = d2; best = p; }
      }
      if (best) {
        const targetAngle = Math.atan2(best.y - it.y, best.x - it.x);
        // turn toward target at SHAPE_CRASHER_TURN rad/s
        let diff = targetAngle - it.angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const maxStep = SHAPE_CRASHER_TURN * dt;
        if (Math.abs(diff) <= maxStep) it.angle = targetAngle;
        else it.angle += Math.sign(diff) * maxStep;
        // Move forward
        it.x += Math.cos(it.angle) * SHAPE_CRASHER_SPEED * dt;
        it.y += Math.sin(it.angle) * SHAPE_CRASHER_SPEED * dt;
        // Contact damage (one hit per tick max)
        const pr = radiusForMass(best.mass);
        const cdx = best.x - it.x, cdy = best.y - it.y;
        if (cdx*cdx + cdy*cdy < (it.radius + pr) * (it.radius + pr)) {
          applyDamage(best, SHAPE_CRASHER_DMG);
          game.emitEvent({ t: EV.HIT, x: it.x, y: it.y, by: 0, on: best.id, dmg: SHAPE_CRASHER_DMG });
          // Knockback the crasher
          const kAngle = Math.atan2(cdy, cdx);
          it.x -= Math.cos(kAngle) * SHAPE_CRASHER_KNOCKBACK;
          it.y -= Math.sin(kAngle) * SHAPE_CRASHER_KNOCKBACK;
          if (best.hp <= 0) game.killPlayer(best, null, null, 'crasher');
        }
      } else {
        // No target: slow idle rotate
        it.angle += 0.5 * dt;
      }
      // Clamp to world
      it.x = Math.max(TILE, Math.min(WORLD_W - TILE, it.x));
      it.y = Math.max(TILE, Math.min(WORLD_H - TILE, it.y));
    } else if (it.kind === KIND_PENTAGON) {
      if (noPlayers) continue;
      let best = null, bestD2 = SHAPE_PENTAGON_RANGE * SHAPE_PENTAGON_RANGE;
      for (const p of playerArr) {
        const dx = p.x - it.x, dy = p.y - it.y;
        const d2 = dx*dx + dy*dy;
        if (d2 < bestD2) { bestD2 = d2; best = p; }
      }
      if (best) {
        it.angle = Math.atan2(best.y - it.y, best.x - it.x);
        const interval = 1000 / SHAPE_PENTAGON_FIRE_HZ;
        if (now - it.lastFireAt >= interval) {
          it.lastFireAt = now;
          fireShapeBullet(game, it, it.angle, SHAPE_PENTAGON_DMG);
        }
      }
    } else if (it.kind === KIND_ALPHA) {
      if (it.consumedAt && now - it.consumedAt >= SHAPE_ALPHA_RESPAWN_MS) {
        // Respawn at map center with full HP
        it.x = WORLD_W / 2;
        it.y = WORLD_H / 2;
        it.hp = require('./constants').SHAPE_ALPHA_HP;
        it.consumedAt = 0;
      }
      if (it.consumedAt) continue; // dead, waiting for respawn
      if (noPlayers) continue;
      let best = null, bestD2 = SHAPE_ALPHA_RANGE * SHAPE_ALPHA_RANGE;
      for (const p of playerArr) {
        const dx = p.x - it.x, dy = p.y - it.y;
        const d2 = dx*dx + dy*dy;
        if (d2 < bestD2) { bestD2 = d2; best = p; }
      }
      if (best) {
        it.angle = Math.atan2(best.y - it.y, best.x - it.x);
        const interval = 1000 / SHAPE_ALPHA_FIRE_HZ;
        if (now - it.lastFireAt >= interval) {
          it.lastFireAt = now;
          // 3-bullet spread: -SPREAD, 0, +SPREAD
          const n = SHAPE_ALPHA_BULLETS;
          const spread = SHAPE_ALPHA_SPREAD;
          for (let b = 0; b < n; b++) {
            const t01 = n === 1 ? 0.5 : b / (n - 1);
            const ang = it.angle + (t01 - 0.5) * 2 * spread;
            fireShapeBullet(game, it, ang, SHAPE_ALPHA_DMG);
          }
        }
      }
    }
  }

  // Bullet vs alpha (server-side HP tracking).
  // We only need to check non-shape bullets — shape bullets are owner = -1.
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    if (b.owner === -1) continue; // shape-fired
    for (let j = items.length - 1; j >= 0; j--) {
      const it = items[j];
      if (it.kind !== KIND_ALPHA || it.consumedAt) continue;
      const dx = it.x - b.x, dy = it.y - b.y;
      if (dx*dx + dy*dy < (it.radius + BULLET_RADIUS) * (it.radius + BULLET_RADIUS)) {
        it.hp -= b.dmg;
        b.hp--;
        if (b.hp <= 0) bullets.splice(i, 1);
        if (it.hp <= 0) {
          // Alpha killed — emit KILL with on: -1 (the world entity).
          const shooter = players.get(b.owner);
          const reward = it.mass;
          if (shooter) {
            addMass(shooter, reward);
            shooter.score += 200;
          }
          it.consumedAt = Date.now();
          game.emitEvent({
            t: EV.KILL, by: b.owner || 0, on: -1, mass: Math.round(reward), kind: KIND_ALPHA,
          });
          // Find another alpha (if any) — in practice there's at most one.
          break;
        }
      }
    }
  }
}

// Fire a bullet on behalf of a shape (pentagon / alpha).
// owner = -1 marks the bullet as "shape-fired" so it doesn't damage the
// shape itself and so the snapshot can colour it neutrally.
function fireShapeBullet(game, shape, angle, dmg) {
  const r = shape.radius + 4;
  const x = shape.x + Math.cos(angle) * r;
  const y = shape.y + Math.sin(angle) * r;
  game.bullets.push({
    id: nextBulletId(game),
    owner: -1,
    ownerColor: '#c33',
    x, y,
    vx: Math.cos(angle) * BULLET_SPEED,
    vy: Math.sin(angle) * BULLET_SPEED,
    dmg,
    bornAt: Date.now(),
    dead: false,
    hp: BULLET_HP_SHAPE,
    maxHp: BULLET_HP_SHAPE,
  });
}

function nextBulletId(game) {
  game._bulletId = (game._bulletId || 0) + 1;
  return game._bulletId;
}

module.exports = { updateShapes };
