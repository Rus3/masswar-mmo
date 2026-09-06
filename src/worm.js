// MassWar — Phase 8: Worms (TZ v0.6 §9)
//
// v0.3.0-pre19: WORMS ARE HITTABLE.
//
//   Pre19 history: the v0.3.0 pre8 "Autonomous decision" made worms
//   IMMORTAL — player bullets passed through without dealing damage,
//   and `WORM_HP = 100000` was stored on the entity as a future-
//   proofing marker. The 30 000-resource drop (every 5 minutes per
//   active worm) was the only "reward" for engaging the worm zone.
//
//   Pre19 (this file): the user feedback «сделай так чтобы червей
//   можно было убивать» reverses that decision. Worms are now
//   regular killable mobs:
//
//     - `WORM_HP = 500` (was 100 000). HP is a regular Number — a
//       single mobile entity, the design budget for it stays small,
//       no need for BigInt. A scout bullet (40 dmg) needs 13 hits
//       to kill; heavy/medium (~70 dmg) needs 8; thorium (700 dmg)
//       one-shots.
//     - Bullet damage path lives in `bulletsVsWorms` (see
//       src/systems/combat.js). One bullet hits one worm per tick
//       (mirroring the bulletsVsPlayers structure). Bullet pierce
//       still applies: BULLET_HP_DEFAULT=1 means scout bullets
//       stop on first worm contact.
//     - On death: the worm is removed from `this.worms`, a
//       `EV.WORM_DEATH` event is emitted (carrying killerId for
//       stats / HUD wiring), and a 5 000-coin pile is dropped at
//       the worm's position (WORM_DEATH_DROP, half the active-worm
//       5-min drop — killable worms are more frequent, so each
//       payout is smaller). `game.stats.kills` increments ONLY if
//       the killing bullet's owner is a real player id present in
//       `game.players` (i.e. b.owner !== -1, the shape-bullet case
//       doesn't count; bots ARE in `game.players` so they count).
//     - The 5-minute active-worm drop is unchanged. A worm that
//       hasn't been killed still drops 30 000 every 5 minutes IF
//       it actually killed a tank during the cycle (the pre9
//       "punishment for lazy worms" rule). A killed worm's cycle
//       ends with the death event.
//
//   Worms now spawn ONLY in the OOB desert — see `pickRandomSandCell
//   (map, 1, true)` below. The in-map sand pool (the 50% sand layer
//   inside the 125×93 hard-ground zone) is reserved for tank play;
//   worms never enter it. The `clampToSand` motion clamp keeps a
//   worm inside the sand region as it moves, so once spawned OOB
//   the worm never wanders onto hard ground.
//
// Server-authoritative. The client renders the worm sprite + a
// colour-coded HP bar (see public/js/worm.js#drawOneWorm).

const {
  TILE, GRID,
  WORM_HP, WORM_SIZE_CELLS, WORM_RADIUS_PX,
  WORM_SPEED_CELLS_PER_SEC,
  WORM_DETECTION_RADIUS_CELLS,
  WORM_TARGET_SWITCH_INTERVAL_MS,
  WORM_DROP_AMOUNT, WORM_DROP_COOLDOWN_MS, WORM_DEATH_DROP,
  WORM_DAMAGE_SOURCE, TILE_SAND,
  EV,
} = require('./constants');
const { isSandCell, findCellsByType, clampToSand, pickRandomSandCell } = require('./world');
const { dropCoinsAt } = require('./coins');

let _id = 0;
const nextId = () => ++_id;

// ─── Worm entity ─────────────────────────────────────────────────────
// A worm is a server-side record with:
//   id, x, y          — pixel center position
//   size              — WORM_SIZE_CELLS (cell footprint side; for v0.3.0
//                       we only check the center cell against sand; the
//                       4×4 footprint would require a 4×4 isSand check
//                       that gets expensive at tick rate)
//   hp                — WORM_HP (500 in pre19, regular Number). The
//                       damage path lives in bulletsVsWorms.
//   lastDir           — last (dx, dy) unit vector we moved, for client
//                       sprite orientation (0,0 = idle)
//   lastTargetId      — id of the tank we're currently chasing, or null
//   lastTargetSwitchMs — Date.now() of the last re-pick
//   killsThisCycle    — counter incremented on each tank kill this
//                       5-minute window; reset on drop
//   nextDropAt        — Date.now() ms timestamp of the next drop window
//                       (initialised to 0 → first cycle drops on first
//                        kill at any time)
function makeWorm(x, y) {
  return {
    id: nextId(),
    x, y,
    size: WORM_SIZE_CELLS,
    hp: WORM_HP,
    lastDir: { x: 0, y: 0 },
    lastTargetId: null,
    lastTargetSwitchMs: 0,
    killsThisCycle: 0,
    nextDropAt: 0,
  };
}

// ─── WormManager ─────────────────────────────────────────────────────
// Owns the per-game worm pool. `spawn(count, world, buildings, players)`
// places `count` worms on random sand cells, rejection-sampling up to
// 200 attempts each. `tick(game, dt, now)` runs the per-worm AI every
// 30 Hz server tick: target re-pick, chase, contact kill, drop cycle.
// `killWorm(game, w, killerId)` is called from bulletsVsWorms when a
// bullet drops the worm's HP to 0; it removes the worm, drops coins,
// emits WORM_DEATH, and bumps stats.kills if the killer is a player.
class WormManager {
  constructor() {
    this.worms = new Map();  // id -> worm
  }

  // Spawn `count` worms on sand cells. Returns the actual count placed
  // (always = count after pre14, since sand is now infinite).
  // Worms are never placed on a building footprint or on a tank cell
  // — both are checked for the 1×1 center cell (the 4×4 footprint is
  // not strictly enforced at spawn time; the clampToSand motion clamp
  // keeps a worm inside the sand region, so it never wanders onto a
  // building).
  //
  // v0.3.0-pre14: use `pickRandomSandCell` (infinite plane) instead
  // of `findCellsByType(map, TILE_SAND)` (bounded to [0, TILES_X) x
  // [0, TILES_Y)). Worms can now spawn anywhere on the infinite
  // sand plane — including far outside the hard-ground zone. The
  // building / tank overlap checks still run on the resulting cell;
  // in practice they're almost always false for far-sand picks.
  //
  // v0.3.0-pre19: pass `outsideOnly: true` to `pickRandomSandCell`.
  // Worms now spawn ONLY in the OOB desert (the sand plane outside
  // the 125×93 hard-ground zone). The in-map sand pool is reserved
  // for tank play. The building / tank overlap checks still run on
  // the resulting cell — for OOB picks they're always false (no
  // building or tank has a grid cell in that range), so the spawn
  // completes on the first attempt.
  spawn(count, world, buildings, players) {
    if (!world) return 0;
    const placed = [];
    const wantCount = Math.max(0, count | 0);
    for (let i = 0; i < wantCount; i++) {
      let attempts = 0;
      let spawned = null;
      while (attempts++ < 200) {
        // pre19: outsideOnly=true → straight to the OOB fallback.
        const cell = pickRandomSandCell(world, 1, true);
        const tx = cell.gridX;
        const ty = cell.gridY;
        // Skip if a building overlaps this cell.
        if (buildings && buildings.length > 0) {
          let onBuilding = false;
          for (const b of buildings) {
            if (b.destroyedAt) continue;
            if (tx >= b.gridX && tx < b.gridX + b.size &&
                ty >= b.gridY && ty < b.gridY + b.size) {
              onBuilding = true; break;
            }
          }
          if (onBuilding) continue;
        }
        // Skip if a tank is sitting on this cell. (For cells outside
        // the static map no tank has p.gridX/gridY in this range, so
        // the inner check naturally misses — we accept the spawn.)
        if (players) {
          let onTank = false;
          for (const p of players.values()) {
            if (!p.alive) continue;
            const ps = p.size || 2;
            if (tx >= p.gridX && tx < p.gridX + ps &&
                ty >= p.gridY && ty < p.gridY + ps) {
              onTank = true; break;
            }
          }
          if (onTank) continue;
        }
        const px = tx * TILE + TILE / 2;
        const py = ty * TILE + TILE / 2;
        const w = makeWorm(px, py);
        this.worms.set(w.id, w);
        placed.push(w);
        spawned = w;
        break;
      }
      if (!spawned) break;  // ran out of attempts
    }
    return placed.length;
  }

  // v0.3.0-pre19: remove a worm from the pool and emit the death
  // event. Called from bulletsVsWorms (src/systems/combat.js) when
  // a bullet reduces `w.hp` to <= 0. The caller passes `killerId`
  // — the bullet's `b.owner` (a player id, a bot id, or -1 for
  // shape bullets). We:
  //
  //   1. Remove the worm from `this.worms` (idempotent — safe to
  //      call on a worm that was already killed by another bullet
  //      on the same tick).
  //   2. Drop a WORM_DEATH_DROP-sized coin pile at the worm's
  //      position. Same dropCoinsAt helper as the 5-min active-
  //      worm cycle, just half the amount.
  //   3. Emit EV.WORM_DEATH with wormId + killerId + the location
  //      so the client can flash a "consumed" particle and the
  //      HUD can credit the killer.
  //   4. Bump game.stats.kills ONLY if killerId is a real player
  //      id in `game.players` (b.owner === -1 — shape bullets,
  //      map generators — don't count). Bots ARE in game.players
  //      so bot-kills count.
  //
  // Pure side-effect on `game` (no return). Safe to call multiple
  // times for the same worm — the Map.delete is a no-op.
  killWorm(game, w, killerId) {
    if (!w || !this.worms.has(w.id)) return;
    this.worms.delete(w.id);
    if (game && game.items) {
      dropCoinsAt(game.items, w.x, w.y, WORM_DEATH_DROP);
    }
    if (game && game.emitEvent) {
      game.emitEvent({
        t: EV.WORM_DEATH,
        wormId: w.id,
        killerId: (killerId == null) ? null : killerId,
        x: Math.round(w.x),
        y: Math.round(w.y),
      });
    }
    if (game && game.stats && game.players && killerId != null && killerId !== -1) {
      if (game.players.has(killerId)) {
        game.stats.kills++;
      }
    }
  }

  // Per-tick update. Called from Game.tick at 30 Hz.
  //   1. Drop cycle: if now >= worm.nextDropAt && killsThisCycle > 0 →
  //      drop 30k coins at the worm's position + reset cooldown +
  //      clear kill counter.
  //   2. Target re-pick: every 500 ms, find the closest alive tank in
  //      a 15-cell radius (Euclidean distance in CELLS, so 15 cells =
  //      480 px). null if none.
  //   3. Move toward target at 4 cells/sec. Sand-clamped.
  //   4. Contact kill: any alive tank within
  //      (worm.size + tank.size) / 2 cells (center-to-center) is killed
  //      instantly. Worms do NOT take damage on kill (immortal).
  //      The tank's death is recorded with `deathReason = WORM_DAMAGE_SOURCE`
  //      and a WORM_KILL event is emitted.
  tick(game, dt, now) {
    if (!game) return;
    const world = game.staticMap;
    const speed = WORM_SPEED_CELLS_PER_SEC * GRID;  // px/sec
    const detectR2 = (WORM_DETECTION_RADIUS_CELLS * GRID) *
                     (WORM_DETECTION_RADIUS_CELLS * GRID);
    for (const w of this.worms.values()) {
      // 1. Drop cycle.
      if (w.nextDropAt === 0) w.nextDropAt = now;  // first window starts now
      if (now >= w.nextDropAt && w.killsThisCycle > 0) {
        if (game.items) {
          dropCoinsAt(game.items, w.x, w.y, WORM_DROP_AMOUNT);
        }
        w.nextDropAt = now + WORM_DROP_COOLDOWN_MS;
        w.killsThisCycle = 0;
        if (game.emitEvent) {
          game.emitEvent({
            t: EV.WORM_KILL,  // re-use WORM_KILL as "worm emitted a drop"
            wormId: w.id, x: Math.round(w.x), y: Math.round(w.y),
            kind: 'drop',
          });
        }
      }

      // 2. Target re-pick (every 500 ms).
      if (now - w.lastTargetSwitchMs >= WORM_TARGET_SWITCH_INTERVAL_MS) {
        w.lastTargetSwitchMs = now;
        w.lastTargetId = null;
        let bestDist2 = Infinity;
        for (const p of game.players.values()) {
          if (!p || !p.alive) continue;
          const dx = p.x - w.x, dy = p.y - w.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < detectR2 && d2 < bestDist2) {
            bestDist2 = d2;
            w.lastTargetId = p.id;
          }
        }
      }

      // 3. Move toward target (if any and still alive).
      let target = null;
      if (w.lastTargetId != null) {
        const t = game.players.get(w.lastTargetId);
        if (t && t.alive) target = t;
        else w.lastTargetId = null;  // target gone, clear
      }
      if (target) {
        const dx = target.x - w.x;
        const dy = target.y - w.y;
        const d = Math.hypot(dx, dy) || 0.0001;
        const step = speed * dt;
        const moveX = (dx / d) * Math.min(step, d);  // don't overshoot
        const moveY = (dy / d) * Math.min(step, d);
        const newX = w.x + moveX;
        const newY = w.y + moveY;
        const clamped = clampToSand(world, w.x, w.y, newX, newY);
        w.x = clamped.x;
        w.y = clamped.y;
        w.lastDir.x = moveX;
        w.lastDir.y = moveY;
      } else {
        // No target → light "patrol" drift: stay in place but record
        // an idle direction so the renderer knows.
        w.lastDir.x = 0;
        w.lastDir.y = 0;
      }

      // 4. Contact kill (after motion). We do this AFTER the move so
      //    a worm that just barely caught up this tick still kills.
      if (target && target.alive) {
        const dx = target.x - w.x, dy = target.y - w.y;
        const d2 = dx * dx + dy * dy;
        // contact distance = (worm.size + tank.size) / 2 cells
        const contactCells = (w.size + (target.size || 2)) / 2;
        const contactPx = contactCells * GRID;
        if (d2 < contactPx * contactPx) {
          // Kill the tank. Use the existing killPlayer path so the
          // death drops + respawn timer wire up correctly, but suppress
          // the 70/30 coin drop (per TZ §9: "no loot drop" on worm
          // kills — the worm eats everything).
          target.alive = false;
          target.deaths++;
          target.deathReason = WORM_DAMAGE_SOURCE;
          target.respawnAt = Date.now() + (game && game.constructor && game.constructor.RESPAWN_DELAY_MS) ||
            require('./constants').RESPAWN_DELAY_MS;
          // Spectate: the killer is the worm, but spectateId expects a
          // player id — leave null so the client free-looks.
          target.spectateId = null;
          if (game.emitEvent) {
            game.emitEvent({
              t: EV.WORM_KILL,
              wormId: w.id, victimId: target.id,
              x: Math.round(w.x), y: Math.round(w.y),
              kind: 'kill',
            });
          }
          if (game.killPlayer) {
            // We bypass the regular killPlayer because we don't want
            // a 70% inventory drop here (TZ §9 — worm eats everything).
            // But we DO want the stats counter to bump; do it manually.
            if (game.stats) game.stats.kills++;
          }
          w.killsThisCycle++;
          w.lastTargetId = null;  // re-pick on next 500 ms tick
        }
      }
    }
  }
}

module.exports = { WormManager, makeWorm };
