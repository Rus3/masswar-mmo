// MassWar — Phase 8: Worms (TZ v0.6 §9)
//
// Autonomous decision: WORMS ARE IMMORTAL in v0.3.0.
//
//   The TZ §9 says worms "respawn 5 minutes after death" — but the
//   v0.3.0 preflight decided to defer the worm-HP / worm-death damage
//   system (we'd need a damage flow that big numbers and BigInt walls
//   have to account for, plus a state-resync to 0-HP worms). The
//   autonomous decision documented in the kickoff and CHANGELOG is:
//
//     - Worms cannot be killed by anything in v0.3.0. Player bullets
//       pass through without dealing damage. `WORM_HP = 100000` is
//       stored on the entity (regular Number, not BigInt) as a marker
//       + future-proofing, but the damage path is a no-op.
//     - The 30 000 resource drop still happens, but with a
//       "punishment for lazy worms" rule: a worm only drops every
//       5 minutes IF it actually killed at least one tank during
//       the previous 5-minute window. A worm that spent the whole
//       cycle wandering around without biting anyone drops nothing.
//     - The TZ's "5 minute respawn" is reinterpreted as the
//       per-worm drop cooldown. There is no respawn flow.
//
//   Rationale (from the kickoff): this avoids introducing a worm-HP
//   damage system that interacts with BigInt walls and bullet pierce
//   math, while still giving the player a meaningful reward for
//   risking the worm zone (30 000 resources every 5 minutes per
//   active worm). It also matches the Dune sandworm feeling: a
//   constant environmental threat, not a killable mob.
//
// Server-authoritative. The client only renders the worm sprite.

const {
  TILE, GRID,
  WORM_HP, WORM_SIZE_CELLS, WORM_RADIUS_PX,
  WORM_SPEED_CELLS_PER_SEC,
  WORM_DETECTION_RADIUS_CELLS,
  WORM_TARGET_SWITCH_INTERVAL_MS,
  WORM_DROP_AMOUNT, WORM_DROP_COOLDOWN_MS,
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
//   hp                — 100 000, never decremented (worms are immortal)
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
  spawn(count, world, buildings, players) {
    if (!world) return 0;
    const placed = [];
    const wantCount = Math.max(0, count | 0);
    for (let i = 0; i < wantCount; i++) {
      let attempts = 0;
      let spawned = null;
      while (attempts++ < 200) {
        const cell = pickRandomSandCell(world, 1);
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
