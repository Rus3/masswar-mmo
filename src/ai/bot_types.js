// MassWar — per-bot-type tick behavior.
//
// Extracted from `src/ai/bot_ai.js` in Phase 7+ to keep the AI dispatcher
// file small (≤360 LOC) and to isolate the per-type logic into a focused
// module. Each function writes `p.inputFlags`, `p.inputMx`, `p.inputMy`,
// `p.buildMode`, and (for the fighter) `p.botWaypoints` — the same fields
// a real client would write. The dispatch by `p.botType` lives in
// `bot_ai.js#tickBotFSM`; this file only contains the per-type bodies.
//
// All five handlers share the same input contract:
//   tickXxx(game, p) → mutates `p` in place, returns void
//
// ── Dependency strategy ─────────────────────────────────────────────
//
// The per-type handler bodies need to call into `bot_ai.js` for the
// scout FSM bootstrap (`ensureScoutFSM`), the input-flag writers
// (`aimAt`, `aimFireOnly`), the target pickers
// (`pickScoutPatrolTarget`, `pickFighterTarget`, `findTargetInRange`,
// `findBaseCell`), and the bot-AI constants (`SCOUT_FIRE_RANGE_PX`,
// `TURRET_FIRE_RANGE_PX`, `THREAT_MASS_RATIO`). All of those live in
// `bot_ai.js`, which itself requires this file at load time
// (circular). To avoid the partial-`module.exports` hazard, every
// per-type function does a `const bot_ai = require('./bot_ai')` at
// the top of its body. The Node module cache makes this a cheap
// hashmap lookup, and by the time the function is called (during a
// game tick, well after server startup), `bot_ai.js` has finished
// loading and its `module.exports` is fully populated. Destructuring
// at the top of this file would NOT work — at module load time the
// circular `require` returns the (then empty) `module.exports`
// object, so destructured names would be `undefined`.
const { GRID, INPUT, BUILD, WORLD_W, WORLD_H } = require('../constants');
const { findPath } = require('./pathfinding');

// Fighter's fire range (light tier = 6 cells × 32 px = 192 px). Kept
// here (rather than in `bot_ai.js`) so the fighter handler is
// self-contained. Value is unchanged from the pre-refactor code.
const FIGHTER_FIRE_RANGE_PX = 6 * GRID;

// ─── Scout tick ─────────────────────────────────────────────────────
function tickScout(game, p) {
  const bot_ai = require('./bot_ai');
  const fsm = bot_ai.ensureScoutFSM(p);
  // Factory-bots never consider their owner as a target (TZ §14.1).
  const skipId = p.botType === 'factory' ? p.ownerId : null;
  // Find the closest enemy (any player) in range — drives SPOT_ENEMY.
  // The owner-exclusion applies here too so a factory-bot's SPOT_ENEMY
  // trigger never fires on its owner even when standing right next to
  // them.
  const threat = bot_ai.findTargetInRange(game, p, bot_ai.SCOUT_FIRE_RANGE_PX, skipId);
  // Prey = a weaker player anywhere on the map. Use the same helper
  // as PATROL (which already enforces the THREAT_MASS_RATIO skip).
  const patrol = bot_ai.pickScoutPatrolTarget(game, p, skipId);

  if (threat) {
    // Decide prey vs threat.
    const isPrey = !threat.mass || threat.mass <= p.mass * bot_ai.THREAT_MASS_RATIO;
    if (isPrey) {
      fsm.dispatch('PREY');
      // ENGAGE: aim at the threat, fire when in range.
      bot_ai.aimAt(p, threat.x, threat.y, true);
      return;
    } else {
      fsm.dispatch('THREAT');
      // RETREAT: move AWAY from the threat. Aim vector is the
      // negation of the threat direction.
      const dx = p.px - threat.x, dy = p.py - threat.y;
      const d = Math.hypot(dx, dy) || 1;
      const farX = p.px + (dx / d) * 600;
      const farY = p.py + (dy / d) * 600;
      bot_ai.aimAt(p, farX, farY, false);
      return;
    }
  }
  // No immediate threat. If we were in SPOT_ENEMY / ENGAGE / RETREAT,
  // return to PATROL.
  if (fsm.state === 'SPOT_ENEMY' || fsm.state === 'ENGAGE' || fsm.state === 'RETREAT') {
    fsm.dispatch('LOST');
    if (fsm.state === 'RETREAT') fsm.dispatch('SAFE');
  }
  // PATROL: head toward the patrol target.
  if (!patrol) {
    // Empty world: idle.
    fsm.dispatch('IDLE');
    p.inputFlags = 0;
    p.buildMode = BUILD.DRIVE;
    return;
  }
  if (fsm.state === 'IDLE') fsm.dispatch('PATROL');
  // If we're already at the target (within 8 px), stop moving. The
  // v0.2.x dumb-AI had this short-circuit; without it, the bot would
  // oscillate around the target (the throttle keeps the direction
  // stale for 500 ms, so the bot overshoots and reverses). For a
  // player target we keep the FIRE flag set so a close-range bot
  // still shoots.
  const pdDx = patrol.x - p.px, pdDy = patrol.y - p.py;
  if (pdDx * pdDx + pdDy * pdDy < 64) {
    p.inputFlags = patrol.isPlayer ? INPUT.FIRE : 0;
    p.buildMode = BUILD.DRIVE;
    return;
  }
  if (patrol.isPlayer) {
    // A weaker player outside the engagement range — head toward
    // them, fire only when in range.
    const d2 = pdDx * pdDx + pdDy * pdDy;
    const fire = d2 < bot_ai.SCOUT_FIRE_RANGE_PX * bot_ai.SCOUT_FIRE_RANGE_PX;
    bot_ai.aimAt(p, patrol.x, patrol.y, fire);
  } else {
    // Coin / centre: no fire, just move.
    bot_ai.aimAt(p, patrol.x, patrol.y, false);
  }
}

// ─── Fighter tick ───────────────────────────────────────────────────
//
// 3×3 bot. Uses A* pathfinding to chase the nearest enemy and fire
// when in range. Fighter's fire range = light tier = 6 cells × 32 px
// = 192 px (matches the tier table).
function tickFighter(game, p) {
  const bot_ai = require('./bot_ai');
  const skipId = p.ownerId != null ? p.ownerId : null;  // factory-bot exclusion
  const target = bot_ai.pickFighterTarget(game, p, skipId);
  if (!target) {
    // No enemies — head to map centre (acts as a wandering patrol).
    bot_ai.aimAt(p, WORLD_W / 2, WORLD_H / 2, false);
    return;
  }
  // Are we in fire range?
  const dx = target.x - p.px, dy = target.y - p.py;
  const d2 = dx*dx + dy*dy;
  if (d2 < FIGHTER_FIRE_RANGE_PX * FIGHTER_FIRE_RANGE_PX) {
    bot_ai.aimAt(p, target.x, target.y, true);
    return;
  }
  // Out of range: re-plan the A* path. We use the bot's top-left
  // grid cell as the start and the target's top-left grid cell as
  // the goal. The fighter consumes one waypoint per tick (handled
  // by `consumeNextWaypoint` below).
  const startCell = { gridX: p.gridX, gridY: p.gridY };
  const goalCell = { gridX: target.target.gridX, gridY: target.target.gridY };
  const path = findPath(game.staticMap, game.buildings, p.size || 3, startCell, goalCell, 2000);
  if (path.length > 0) {
    p.botWaypoints = path;
    const wp = path[0];
    const tx = wp.gridX * GRID + (p.size * GRID) / 2;
    const ty = wp.gridY * GRID + (p.size * GRID) / 2;
    bot_ai.aimAt(p, tx, ty, false);
  } else {
    // Unreachable — fall back to direct chase.
    bot_ai.aimAt(p, target.x, target.y, false);
  }
}

// ─── Turret tick ────────────────────────────────────────────────────
//
// 2×2 stationary. Fires at any tank in `TURRET_FIRE_RANGE_PX`. Holds
// position (no movement flags). If no target in range, sets
// `inputFlags = 0` (idle, no aim).
function tickTurret(game, p) {
  const bot_ai = require('./bot_ai');
  const skipId = p.ownerId != null ? p.ownerId : null;
  // We don't have a `skipId` variant of findTargetInRange (we want
  // turret-bots to fire at any tank including owner-allied bots, but
  // not at the human owner). Filter the closest-tank search by skipId
  // here.
  let best = null, bestD = Infinity;
  for (const other of game.players.values()) {
    if (other.id === p.id) continue;
    if (skipId != null && other.id === skipId) continue;
    if (!other.alive) continue;
    const dx = other.px - p.px, dy = other.py - p.py;
    const d2 = dx*dx + dy*dy;
    if (d2 < bestD) { bestD = d2; best = other; }
  }
  if (!best) {
    p.inputFlags = 0;
    p.buildMode = BUILD.DRIVE;
    return;
  }
  if (bestD > bot_ai.TURRET_FIRE_RANGE_PX * bot_ai.TURRET_FIRE_RANGE_PX) {
    p.inputFlags = 0;
    p.buildMode = BUILD.DRIVE;
    return;
  }
  bot_ai.aimFireOnly(p, best.px, best.py);
}

// ─── Hauler tick ────────────────────────────────────────────────────
//
// 3×3. Picks the nearest coin, moves toward it. When inventory is
// non-empty, returns to its base cell and "deposits" by zeroing the
// inventory and bumping the vault. Base = owner's Spawn or Factory.
function tickHauler(game, p) {
  const bot_ai = require('./bot_ai');
  const base = bot_ai.findBaseCell(game, p);
  // Decide: should we be returning to base or chasing coins?
  const totalInv = p.inventory
    ? (p.inventory.uranium || 0) + (p.inventory.plutonium || 0) + (p.inventory.thorium || 0)
    : 0;
  const atBase = Math.abs(p.gridX - base.gridX) <= 1 && Math.abs(p.gridY - base.gridY) <= 1;
  if (totalInv > 0 && atBase) {
    // Deposit: transfer inventory to vault and clear inventory.
    if (p.vault) {
      for (const t of Object.keys(p.vault)) {
        const have = p.inventory ? (p.inventory[t] || 0) : 0;
        if (have > 0) {
          p.vault[t] = (p.vault[t] || 0) + have;
          if (p.inventory) p.inventory[t] = 0;
        }
      }
    } else if (p.inventory) {
      for (const t of Object.keys(p.inventory)) p.inventory[t] = 0;
    }
  }
  if (totalInv > 0) {
    // Return to base.
    bot_ai.aimAt(p, base.px, base.py, false);
    return;
  }
  // Empty inventory: chase the nearest coin.
  let bestItem = null, bestD = Infinity;
  if (game.items) {
    for (const it of game.items) {
      if (it.pickedUpAt) continue;
      if (typeof it.x !== 'number' || typeof it.y !== 'number') continue;
      const dx = it.x - p.px, dy = it.y - p.py;
      const d2 = dx*dx + dy*dy;
      if (d2 < bestD) { bestD = d2; bestItem = it; }
    }
  }
  if (bestItem) {
    bot_ai.aimAt(p, bestItem.x, bestItem.y, false);
  } else {
    // No coins — wander toward base to wait.
    bot_ai.aimAt(p, base.px, base.py, false);
  }
}

// ─── Factory bot (scout-shaped + owner-exclusion) ───────────────────
//
// Same as scout, but the target picker also excludes the bot's owner
// (`p.ownerId`) — the bot is owner-allied (TZ §14.1: a `factory`-bot
// "does not attack" its owner). Combat's `bulletsVsPlayers` already
// has a friendly-fire skip via `ownerId`; this is the aim-side guard.
function tickFactory(game, p) {
  tickScout(game, p);
}

module.exports = {
  tickScout, tickFighter, tickTurret, tickHauler, tickFactory,
  // FIGHTER_FIRE_RANGE_PX is exported for completeness (the value
  // matches the pre-refactor code, used only by `tickFighter`).
  FIGHTER_FIRE_RANGE_PX,
};
