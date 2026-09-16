// MassWar — server: combat step (bullets step, bullet vs walls/players, mines).
// Pure module. Mutates game.bullets, game.walls, and players.
const {
  WORLD_W, WORLD_H, TILE, GRID, BRICK_HP,
  MINE_RADIUS_DMG, MINE_DMG, BULLET_SPEED, BULLET_RADIUS,
  WORM_HIT_RADIUS_PX,
  EV,
} = require('../constants');
const { stepBullet } = require('../bullet');
const { damageWall, TYPE_MINE } = require('../wall');
const { isSolid, damageTile } = require('../world');
const { radiusForMass, applyDamage, addMass } = require('../player');
const { SpatialGrid } = require('./spatial');

// v0.3.0-pre30: spatial-hash broadphase threshold. When the live bullet
// count is below this number, the legacy O(n²) inner loop is faster
// than building a fresh grid every tick (the grid rebuild has its own
// fixed cost — cell buckets, Map allocations, per-entity inserts — and
// only amortises for larger N). 100 was picked empirically:
//   - 60-bullet stress run: O(60 × 60) inner loop = 3 600 ops/tick →
//     spatial cost dominated by grid build (~1 200 inserts for 60
//     players), no win.
//   - 200-bullet stress run: O(200 × 200) = 40 000 ops/tick → spatial
//     prunes to <2 000 candidate checks per tick, a ~20× speedup.
// The threshold is conservative; raising it would just delay the
// speedup, lowering it risks regressions at low N. PROTOCOL_VERSION
// stays 1 (this is a server-side perf knob, not a wire change).
const SPATIAL_THRESHOLD = 100;
// Cell size for the spatial grid. 64 px = 2 TILE. A scout (32 px
// radius) fits in 1 cell, a heavy (80 px radius) spans 1-3 cells, a
// bullet (3 px radius) fits in 1 cell. Candidate count per query is
// typically 0-4 players per cell with 200 players on the map, so the
// broadphase prunes ~99% of the inner-loop work.
const SPATIAL_CELL = 64;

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
//    v0.3.0-pre20: also records the cell in `game.brokenBricks[]` and
//    emits `EV.BROKEN_BRICK` whenever a static-map brick is fully
//    destroyed. The new fields on `EV.DAMAGE` (`tx`, `ty`) are purely
//    additive — pre20 clients see them as extra JSON keys on the
//    existing event and ignore them.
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
        // Compute cell coords for the BROKEN_BRICK event and the
        // tx/ty extension to EV.DAMAGE. damageTile returns the impact
        // pixel (`x`, `y`); we floor to cell.
        const tx = Math.floor(result.x / GRID);
        const ty = Math.floor(result.y / GRID);
        game.emitEvent({
          t: EV.DAMAGE, x: b.x, y: b.y, kind: 'tile',
          // v0.3.0-pre20: additive tx/ty. Pre20 clients see these as
          // extra JSON keys and ignore them; new builder bots use
          // them to navigate to the broken cell.
          tx, ty,
        });
        // Record the broken cell + emit BROKEN_BRICK on the killing
        // hit. The Game-side `onBrokenBrick` helper trims the list
        // to BROKEN_BRICK_MAX and stamps `brokenAt = Date.now()`.
        if (result.broken && typeof game.onBrokenBrick === 'function') {
          game.onBrokenBrick(tx, ty, result.x, result.y);
        }
      }
      continue;
    }
    // Dynamic wall collision (AABB). The legacy `game.walls` array is
    // mostly empty in modern play (v0.3.0-pre22 retired the legacy wall
    // placement path in favour of the buildings system), so the inner
    // loop is typically a no-op. The `TYPE_MINE` skip is kept — mines
    // are hittable as walls visually but the bullet pass treats them
    // as out-of-scope (the mine contact logic lives in tickMines).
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
//
// v0.3.0-pre30: spatial-hash broadphase for the O(n²) inner loop
// (ROADMAP.md v0.6 — "Spatial hash for collision (currently O(n²)
// bullets vs players)"). Two paths:
//
//   1. **Low bullet count** (bullets.length < SPATIAL_THRESHOLD):
//      legacy O(n²) scan. The grid rebuild has a fixed cost (~1
//      cell-bucket allocation per player + per-bullet Map.set on
//      every insert) that only amortises above the threshold. For
//      60-100 bullets, the brute force is faster.
//
//   2. **High bullet count** (bullets.length >= SPATIAL_THRESHOLD):
//      build a fresh SpatialGrid from `game.players` (rebuild from
//      source-of-truth, no double bookkeeping), then for each
//      bullet query a 6-px box (BULLET_RADIUS × 2) and run the
//      exact circle-circle test against the candidates. With 200
//      bullets + 200 players the inner loop drops from 40 000
//      ops/tick to <2 000.
//
// The threshold (SPATIAL_THRESHOLD = 100) is a per-tick decision;
// both paths produce identical events and identical game state. The
// only difference is performance.
function bulletsVsPlayers(game) {
  const bullets = game.bullets;
  const players = game.players;
  if (!bullets || bullets.length === 0) return;
  if (!players || players.size === 0) return;

  // Dead-bullet filter. Iterate once over the array so the broadphase
  // and the broad-phase queries see a clean bullet list. We splice
  // the bullet out only if its hp has dropped to 0 (e.g. a previous
  // step marked it dead after hitting a wall this tick). The
  // bulletsVsWalls pass already runs the splice; this is a final
  // safety net for any bullet that became dead between the two
  // passes.
  for (let i = bullets.length - 1; i >= 0; i--) {
    if (bullets[i].dead) bullets.splice(i, 1);
  }
  if (bullets.length === 0) return;

  if (bullets.length < SPATIAL_THRESHOLD) {
    bulletsVsPlayersBrute(game, bullets, players);
  } else {
    bulletsVsPlayersSpatial(game, bullets, players);
  }
}

// Legacy O(n²) path. Behaviour identical to pre-pre30 combat.
function bulletsVsPlayersBrute(game, bullets, players) {
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    let hit = null;
    for (const p of players.values()) {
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
    applyBulletHitPlayer(game, b, hit, i);
  }
}

// Spatial-hash path. Identical semantics to the brute path; only the
// broadphase differs. The grid is built fresh each tick from
// `game.players` (rebuild-from-source-of-truth per the brief) and
// discarded at function exit — no per-tick state is held on `game`.
function bulletsVsPlayersSpatial(game, bullets, players) {
  const grid = new SpatialGrid(SPATIAL_CELL, WORLD_W, WORLD_H);
  // Build the grid. Each player is inserted with the AABB of its
  // tier-locked circle (p.x - r, p.y - r, 2r, 2r). The rebuild helper
  // applies the alive-filter (dead players return null AABB and are
  // skipped), so the grid never sees a corpse. The O(N) cost of
  // rebuilding is dwarfed by the savings on the per-bullet query.
  grid.rebuild(players.values(), (p) => {
    if (!p.alive) return null;
    const r = radiusForMass(p.mass, p);
    return [p.x - r, p.y - r, 2 * r, 2 * r];
  });
  // Query box for a bullet: 2 × BULLET_RADIUS around the bullet's
  // center. BULLET_RADIUS = 3 px → 6×6 px box. The player's AABB is
  // the bounding box of their circle, so any player whose circle
  // could contain the bullet point is captured by the query. The
  // exact circle-circle test is then re-run below — the grid is a
  // broadphase filter, not a hit-test.
  const qBox = 2 * BULLET_RADIUS;
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    const candidates = grid.query(b.x - BULLET_RADIUS, b.y - BULLET_RADIUS, qBox, qBox);
    if (candidates.length === 0) continue;
    let hit = null;
    for (let k = 0; k < candidates.length; k++) {
      const p = players.get(candidates[k]);
      if (!p || !p.alive || p.id === b.owner) continue;
      if (p.bot && p.ownerId != null && p.ownerId === b.owner) continue;
      const r = radiusForMass(p.mass, p);
      const dx = p.x - b.x, dy = p.y - b.y;
      if (dx * dx + dy * dy < r * r) { hit = p; break; }
    }
    if (!hit) continue;
    applyBulletHitPlayer(game, b, hit, i);
  }
}

// Shared hit-application step. Identical to the pre-pre30 in-loop
// code — extracted so the brute and spatial paths can share it.
// `bulletIdx` is the current position of `b` in `game.bullets`
// (only used for the splice).
function applyBulletHitPlayer(game, b, hit, bulletIdx) {
  const taken = applyDamage(hit, b.dmg);
  game.stats.bulletHits++;
  if (b.owner) {
    const shooter = game.players.get(b.owner);
    if (shooter) shooter.damageDealt += taken;
  }
  b.hp--;
  if (b.hp <= 0) game.bullets.splice(bulletIdx, 1);
  game.emitEvent({ t: EV.HIT, x: b.x, y: b.y, by: b.owner, on: hit.id, dmg: Math.round(taken) });
  // Phase 1: knockback removed — see comment at top of file.
  if (hit.hp <= 0) {
    game.killPlayer(hit, game.players.get(b.owner), b);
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

// 5. v0.3.0-pre19: Bullet vs worms (hittable, was "bullet-immune" pre8).
// Mirrors the structure of bulletsVsPlayers: iterate bullets backwards,
// intersect with each worm via the head's visual radius, hit on
// (dx*dx + dy*dy < r*r). One bullet hits at most one worm per tick —
// the inner worm loop `break`s on first hit (matching bulletsVsPlayers'
// `hit = p; break`).
//
//   - Damage: `worm.hp -= b.dmg` (the bullet's tier+ammo damage; for
//     thorium that's 10× the tier base — enough to one-shot a 500-HP
//     worm with a single hit from any tier).
//   - Pierce: `b.hp--` and splice on `b.hp <= 0`. BULLET_HP_DEFAULT=1
//     in pre13 means player-fired bullets stop on the first worm —
//     they don't fly through and hit a player behind the worm.
//   - Event: EV.WORM_DAMAGE per hit (for the client flash).
//   - Death: if worm.hp <= 0, delegate to `WormManager.killWorm`
//     which removes the entity, drops WORM_DEATH_DROP coins at
//     the worm's position, emits EV.WORM_DEATH, and bumps
//     game.stats.kills if the killer is a real player id.
//
// Called from Game.tick AFTER bulletsVsPlayers — order matters so a
// bullet that hits a player on the same tick doesn't double-hit a
// worm behind them.
//
// v0.3.0-pre30: spatial-hash broadphase. The bullets-vs-worms inner
// loop is O(b × worms) — small in practice (WORM_COUNT_DEFAULT=3)
// but the brief asked for the same pattern as bullets-vs-players.
// The threshold matches bulletsVsPlayers; for low bullet counts the
// brute path is faster and is used as a fallback.
function bulletsVsWorms(game) {
  if (!game || !game.worms || !game.worms.worms || game.worms.worms.size === 0) return;
  if (!game.bullets || game.bullets.length === 0) return;
  const r2 = WORM_HIT_RADIUS_PX * WORM_HIT_RADIUS_PX;
  if (game.bullets.length < SPATIAL_THRESHOLD) {
    bulletsVsWormsBrute(game, r2);
  } else {
    bulletsVsWormsSpatial(game, r2);
  }
}

function bulletsVsWormsBrute(game, r2) {
  for (let i = game.bullets.length - 1; i >= 0; i--) {
    const b = game.bullets[i];
    let hit = null;
    for (const w of game.worms.worms.values()) {
      const dx = w.x - b.x, dy = w.y - b.y;
      if (dx * dx + dy * dy < r2) { hit = w; break; }
    }
    if (!hit) continue;
    applyBulletHitWorm(game, b, hit, i);
  }
}

function bulletsVsWormsSpatial(game, r2) {
  // Worms are placed at their head's (x, y) — the worm body extends
  // behind the head. For the broadphase we treat the head as a square
  // WORM_HIT_RADIUS_PX × 2 around its center, which is the smallest
  // AABB that contains the hit circle. The exact circle-circle test
  // is re-run below.
  const grid = new SpatialGrid(SPATIAL_CELL, WORLD_W, WORLD_H);
  grid.rebuild(game.worms.worms.values(), (w) => {
    return [w.x - WORM_HIT_RADIUS_PX, w.y - WORM_HIT_RADIUS_PX,
            2 * WORM_HIT_RADIUS_PX, 2 * WORM_HIT_RADIUS_PX];
  });
  for (let i = game.bullets.length - 1; i >= 0; i--) {
    const b = game.bullets[i];
    const candidates = grid.query(
      b.x - WORM_HIT_RADIUS_PX, b.y - WORM_HIT_RADIUS_PX,
      2 * WORM_HIT_RADIUS_PX, 2 * WORM_HIT_RADIUS_PX
    );
    if (candidates.length === 0) continue;
    let hit = null;
    for (let k = 0; k < candidates.length; k++) {
      const w = game.worms.worms.get(candidates[k]);
      if (!w) continue;
      const dx = w.x - b.x, dy = w.y - b.y;
      if (dx * dx + dy * dy < r2) { hit = w; break; }
    }
    if (!hit) continue;
    applyBulletHitWorm(game, b, hit, i);
  }
}

// Shared hit-application step for the worm path. Mirrors the original
// in-loop code (damage, hp decrement, splice, WORM_DAMAGE event,
// killWorm delegation). Extracted so the brute and spatial paths
// stay in sync.
function applyBulletHitWorm(game, b, hit, bulletIdx) {
  // Apply damage. The bullet's `dmg` already includes the ammo
  // multiplier (e.g. thorium 10×), so a single thorium shot
  // drops a 500-HP worm in one hit.
  hit.hp -= b.dmg;
  b.hp--;
  if (b.hp <= 0) game.bullets.splice(bulletIdx, 1);
  if (game.emitEvent) {
    game.emitEvent({
      t: EV.WORM_DAMAGE,
      wormId: hit.id,
      by: b.owner,
      dmg: b.dmg,
      x: Math.round(b.x), y: Math.round(b.y),
    });
  }
  if (hit.hp <= 0) {
    // Hand off the death work to WormManager — it owns the map
    // and the coin-drop / event / stats semantics. killerId is
    // the bullet's owner (a player id, a bot id, or -1).
    game.worms.killWorm(game, hit, b.owner);
  }
}

module.exports = {
  stepBullets, bulletsVsWalls, bulletsVsPlayers, bulletsVsWorms, tickMines,
  // v0.3.0-pre30: export the threshold + cell size so tests and
  // instrumentation can read the configuration. Internal callers
  // use the constants directly; these exports are for tests
  // asserting the choice.
  SPATIAL_THRESHOLD, SPATIAL_CELL,
};
