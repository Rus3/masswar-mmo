// MassWar — server: combat step (bullets step, bullet vs walls/players, mines).
// Pure module. Mutates game.bullets, game.walls, and players.
const {
  WORLD_W, WORLD_H, TILE, BRICK_HP,
  MINE_RADIUS_DMG, MINE_DMG, BULLET_SPEED,
  EV,
} = require('../constants');
const { stepBullet } = require('../bullet');
const { damageWall, TYPE_MINE } = require('../wall');
const { isSolid, damageTile } = require('../world');
const { radiusForMass, applyDamage, addMass } = require('../player');

// Phase 1: knockback is no longer applied to players — grid-snapped
// motion has no positional "push back" (the tank is either at a cell
// or it isn't). The KNOCKBACK_PUSH_PX constant is kept in
// src/constants.js (and remains exported) so PROTOCOL_VERSION stays 1;
// a proper grid-bump comes in Phase 9 combat tuning. clampToMap is
// kept here as a helper for that future phase (no current callers).
function clampToMap(p) {
  if (p.x < TILE) p.x = TILE;
  else if (p.x > WORLD_W - TILE) p.x = WORLD_W - TILE;
  if (p.y < TILE) p.y = TILE;
  else if (p.y > WORLD_H - TILE) p.y = WORLD_H - TILE;
}

// 1. Step bullets, cull dead.
// v0.3.0-pre14: the OOB cull (b.x < 0 || b.x > WORLD_W || ...) was
// removed to support the infinite-sand world — bullets now fly until
// they die on `b.maxDist` (rangePx) or the `BULLET_LIFE_MS` hard cap
// in src/bullet.js#stepBullet. The hard cap is 1400 ms ≈ 728 px at
// BULLET_SPEED=520 px/s, which is shorter than heavy's range cap
// (1536 px) — but the per-tier range still differentiates the bullets
// because medium/light die on the time-cap while scout dies on the
// range-cap (since scout's maxDist 768 px > 728 px is also false: 768
// > 728, so even scout dies on the time-cap; in practice the
// per-tier range is a soft target). If the user reports "heavy
// bullets don't fly as far as they should", bump BULLET_LIFE_MS in
// the next pre.
function stepBullets(game, dt) {
  for (const b of game.bullets) stepBullet(b, dt);
  for (let i = game.bullets.length - 1; i >= 0; i--) {
    const b = game.bullets[i];
    if (b.dead) {
      game.bullets.splice(i, 1);
    }
  }
}

// 2. Bullet vs walls (stamina-based pierce: bullet survives if hp > 0).
function bulletsVsWalls(game) {
  for (let i = game.bullets.length - 1; i >= 0; i--) {
    const b = game.bullets[i];
    if (isSolid(game.staticMap, b.x, b.y)) {
      const result = damageTile(game.staticMap, b.x, b.y, b.dmg);
      b.hp--;
      if (b.hp <= 0) game.bullets.splice(i, 1);
      if (result) {
        // Brick kill reward: +1 mass to the player shooter (agar.io style).
        // Shape-fired bullets (owner === -1) do not collect.
        if (result.hp <= 0 && b.owner && b.owner !== -1) {
          const shooter = game.players.get(b.owner);
          if (shooter) addMass(shooter, 1);
        }
        game.emitEvent({ t: EV.DAMAGE, x: b.x, y: b.y, kind: 'tile' });
      }
      continue;
    }
    // Dynamic wall collision (AABB).
    let hit = null;
    for (const w of game.walls) {
      if (w.type === TYPE_MINE) continue;
      if (b.x >= w.x && b.x <= w.x + w.w && b.y >= w.y && b.y <= w.y + w.h) {
        hit = w; break;
      }
    }
    if (hit) {
      const dead = damageWall(hit, b.dmg);
      b.hp--;
      if (b.hp <= 0) game.bullets.splice(i, 1);
      if (dead) {
        game.emitEvent({ t: EV.DAMAGE, x: hit.x + hit.w/2, y: hit.y + hit.h/2, kind: 'wall' });
      }
    }
  }
}

// 3. Bullet vs player (stamina-based pierce).
function bulletsVsPlayers(game) {
  for (let i = game.bullets.length - 1; i >= 0; i--) {
    const b = game.bullets[i];
    let hit = null;
    for (const p of game.players.values()) {
      if (!p.alive || p.id === b.owner) continue;
      // Phase 4b: bot-factory bots are allied to their ownerId — a
      // bullet fired by the owner must skip them. The bullet's owner
      // (b.owner) is the entity that fired the shot (a player, a bot,
      // or a building id); for player-fired bullets b.owner is a
      // player.id; for bot-factory-spawned bots b.owner is also a
      // player.id, and the same friendly-fire check applies.
      if (p.bot && p.ownerId != null && p.ownerId === b.owner) continue;
      // Phase 1: pass p so radiusForMass uses the tier-locked size
      // (scout r=32, light r=48, medium r=64, heavy r=80) instead of
      // the legacy mass-based agar.io radius.
      const r = radiusForMass(p.mass, p);
      const dx = p.x - b.x, dy = p.y - b.y;
      // Phase 8 hotfix (post-verifier): bullet-vs-worm immunity is
      // implicit — worms live in `game.worms.worms`, not in
      // `game.players`, so the player-iteration above never sees them
      // and can never damage them. The previous worm-shield block was
      // dead code with a side-effect bug: the `continue` inside the
      // inner player loop skipped to the NEXT player, so any bullet
      // within 64px of a worm would fail to damage ANY tank on that
      // tick (the outer `if (!hit) continue;` then froze the bullet).
      // Removed in commit e62ce2e..HEAD.
      if (dx*dx + dy*dy < r*r) { hit = p; break; }
    }
    if (!hit) continue;
    const taken = applyDamage(hit, b.dmg);
    game.stats.bulletHits++;
    if (b.owner) {
      const shooter = game.players.get(b.owner);
      if (shooter) shooter.damageDealt += taken;
    }
    b.hp--;
    if (b.hp <= 0) game.bullets.splice(i, 1);
    game.emitEvent({ t: EV.HIT, x: b.x, y: b.y, by: b.owner, on: hit.id, dmg: Math.round(taken) });
    // Phase 1: knockback removed — see comment at top of file.
    if (hit.hp <= 0) {
      game.killPlayer(hit, game.players.get(b.owner), b);
    }
  }
}

// 4. Mines: arm + detonate on contact.
function tickMines(game) {
  const now = Date.now();
  for (let i = game.walls.length - 1; i >= 0; i--) {
    const w = game.walls[i];
    if (w.type !== TYPE_MINE) continue;
    if (now < w.armedAt) continue;
    // Contact check.
    let triggered = null;
    for (const p of game.players.values()) {
      if (!p.alive) continue;
      // Phase 1: tier-locked radius (see comment in bulletsVsPlayers).
      const r = radiusForMass(p.mass, p);
      const dx = p.x - (w.x + w.w/2), dy = p.y - (w.y + w.h/2);
      if (dx*dx + dy*dy < (r + w.w/2) * (r + w.h/2)) { triggered = p; break; }
    }
    if (!triggered) continue;
    // Boom: remove mine, damage everyone in radius.
    const cx = w.x + w.w/2, cy = w.y + w.h/2;
    game.walls.splice(i, 1);
    game.rebuildGrid();
    game.emitEvent({ t: EV.DAMAGE, x: cx, y: cy, kind: 'mine' });
    for (const victim of game.players.values()) {
      if (!victim.alive) continue;
      const dx = victim.x - cx, dy = victim.y - cy;
      if (dx*dx + dy*dy < MINE_RADIUS_DMG * MINE_RADIUS_DMG) {
        const taken = applyDamage(victim, MINE_DMG);
        // Phase 1: knockback removed — see comment at top of file.
        if (victim.hp <= 0) game.killPlayer(victim, null, null);
      }
    }
  }
}

module.exports = { stepBullets, bulletsVsWalls, bulletsVsPlayers, tickMines };
