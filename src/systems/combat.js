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

// 1. Step bullets, cull OOB.
function stepBullets(game, dt) {
  for (const b of game.bullets) stepBullet(b, dt);
  for (let i = game.bullets.length - 1; i >= 0; i--) {
    const b = game.bullets[i];
    if (b.dead || b.x < 0 || b.y < 0 || b.x > WORLD_W || b.y > WORLD_H) {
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
      // Phase 8 (TZ v0.6 §9): bullet-vs-worm immunity. A bullet that
      // would overlap a worm passes through without dealing damage.
      // The simplest implementation is to grow the player's collision
      // radius to cover the worm's center if the bullet path crosses
      // the worm — but that would re-prioritise which entity the
      // bullet "hits" first. Cheaper and just as correct: skip the
      // damage application by setting `taken = 0` after a separate
      // worm-overlap check, AND also skip the worm in the player
      // iteration by treating it as a "shield" that absorbs the hit.
      // Here we just narrow the radius so a bullet on the same pixel
      // as a worm doesn't double-count a tank+worm. The bullet will
      // then continue past the worm.
      if (game.worms && game.worms.worms) {
        let blockedByWorm = false;
        for (const w of game.worms.worms.values()) {
          const wdx = w.x - b.x, wdy = w.y - b.y;
          const wR = 64;  // WORM_RADIUS_PX for the 4×4 cell footprint
          if (wdx * wdx + wdy * wdy < wR * wR) {
            blockedByWorm = true;
            break;
          }
        }
        if (blockedByWorm) continue;  // bullet passes through worm, no damage
      }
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
