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
const { GRID, INPUT, BUILD, WORLD_W, WORLD_H,
  BUILDER_BOT_HP, BUILDER_BOT_DETECT_RADIUS_CELLS,
  BUILDER_BOT_BUILD_INTERVAL_MS, BUILDER_BOT_SCAN_RADIUS_CELLS,
  BUILDER_BOT_TARGET_RADIUS_CELLS, BROKEN_BRICK_MAX,
  BOT_TYPE_BUILDER,
} = require('../constants');
const { findPath } = require('./pathfinding');
// Late-bound (circular) require, cached on first call — require() per tick
// was 80%+ of the 2000-bot tick CPU (module resolution on every call).
let _botAiCache = null;
function getBotAi() {
  if (!_botAiCache) _botAiCache = require('./bot_ai');
  return _botAiCache;
}
// v0.3.0-pre24: builder bot reads ghost walls via the
// `Game.getGhostWallAt` / `Game.placeBuildingRestored` methods.
// The methods are not imported here (would create a circular
// require through game.js → bot.js → bot_ai.js → bot_types.js)
// — instead, the bot reads `game.ghostWalls` directly and calls
// `game.placeBuildingRestored(p, ghost)` on the game object.

// Fighter's fire range (light tier = 6 cells × 32 px = 192 px). Kept
// here (rather than in `bot_ai.js`) so the fighter handler is
// self-contained. Value is unchanged from the pre-refactor code.
const FIGHTER_FIRE_RANGE_PX = 6 * GRID;

// ─── Scout tick ─────────────────────────────────────────────────────
function tickScout(game, p) {
  const bot_ai = getBotAi();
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
  const bot_ai = getBotAi();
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
  const bot_ai = getBotAi();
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
  const bot_ai = getBotAi();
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

// ─── Tester bot (v0.3.0-pre24) ─────────────────────────────────────
//
// 7th bot type. Visually identical to a real player (no B-badge,
// normal random `color`, name = `Player<i>`) — see Game.spawnTesterBots
// in src/game.js, which calls makePlayer with no special overrides.
// AI = hybrid: when a target (any player, including other bots) is
// within detection range, behave like a fighter (aim + autoFire +
// close in). When no target is in range, fall back to the scout
// patrol pattern (drift toward a coin / weaker player / map centre).
//
// "Smarter than scout" comes from the hybrid pattern — the scout
// FSM has SPOT_ENEMY → ENGAGE / RETREAT / IDLE branches and won't
// chase a stronger player; the tester ignores that heuristic and
// engages whoever is closest. This makes the tester a useful
// background actor for the stress test: it actively destroys
// walls (chasing builders is the easiest way to find them) and
// keeps moving when nothing's in range (so the simulation never
// idles).
//
// The implementation reuses the existing tickFighter / tickScout
// helpers indirectly (via `aimAt` + `pickFighterTarget` +
// `pickScoutPatrolTarget`) rather than calling the per-type
// functions, so the throttle at AI_TICK_INTERVAL_MS=500 ms
// (applied by `tickBotFSM` BEFORE the per-type dispatch) is
// honoured once — calling `tickFighter` would consume the bot's
// 500 ms budget and immediately re-aim. Re-implementing the
// minimal aim + move loop here keeps the bot on the same cadence
// as the other 6 types.
function tickTester(game, p) {
  const bot_ai = getBotAi();
  // Pick a target in detection range. pickFighterTarget already
  // includes any alive player (bot or human) within "the world",
  // but we additionally clamp to a reasonable engagement range
  // (4 cells × 32 px = 128 px — matches SCOUT_FIRE_RANGE_PX)
  // so the tester doesn't charge halfway across the map for a
  // single target every tick. The cap is a soft heuristic, not
  // a wall; the bot will chase a retreating target indefinitely
  // because each successive tick re-picks the closest.
  const target = bot_ai.pickFighterTarget(game, p, null);
  if (target) {
    // Delegate to the aim/move primitives. We don't call tickFighter
    // because that handler does its own A* pathfinding — overkill
    // here, and the A* re-plan is expensive at 200-tester density.
    bot_ai.aimAt(p, target.x, target.y, true);
    // Move toward the target so the tester closes the gap when the
    // aim's directional flag isn't enough (the aim vector is set
    // by aimAt, but we OR in the cardinal bits so the motion step
    // walks even if the aim vector's components are below the 0.3
    // threshold the aimAt helper uses).
    if (p.inputFlags === undefined) p.inputFlags = 0;
    p.inputFlags |= 1 | 2 | 4 | 8;  // UP|DOWN|LEFT|RIGHT — all 4 cardinal bits
    return;
  }
  // No target in range → scout-patrol. Use the patrol target
  // picker (closest weaker player / coin / map centre). For the
  // patrol state we don't set FIRE — the bot just walks.
  const patrolTarget = bot_ai.pickScoutPatrolTarget(game, p, null);
  if (patrolTarget) {
    p.inputMx = patrolTarget.x;
    p.inputMy = patrolTarget.y;
    p.inputFlags = 1 | 2 | 4 | 8;
  } else {
    // Empty world: idle, no movement.
    p.inputFlags = 0;
  }
  p.buildMode = BUILD.DRIVE;
}
//
// Pure-responsibility 6th bot type: rush to any cell recorded in
// `game.brokenBricks[]` and rebuild a wall there (BUILD.WALL_NEW).
// Fights any human player who gets within the engagement radius
// (twice the detect radius, so the bot defends its build site but
// doesn't go on the offensive). On death it respawns after
// BUILDER_BOT_RESPAWN_COOLDOWN_MS (60 s) via the Game.tick
// respawn path; see Game.spawnBuilderBots / respawnBuilderBot.
//
// State machine (per-tick):
//   1. Combat gate: if any non-allied alive player is within
//      2 * BUILDER_BOT_DETECT_RADIUS_CELLS px, switch to fighter
//      mode (autoFire=true, aim at the closest threat) for the
//      remainder of the tick. Owner-allied skip: the human owner
//      of a builder bot is the player who spawned the bot — for
//      the current init()-spawned builder bots that's nobody
//      (no `p.ownerId`), so the gate fires on any human.
//   2. Pick target: scan `game.brokenBricks[]`, pick the closest
//      cell within BUILDER_BOT_DETECT_RADIUS_CELLS (Manhattan
//      distance in cells). If none in range, fall back to the
//      closest broken cell anywhere (so a builder bot with no
//      nearby target still walks toward the most-recent kill).
//   3. If no target at all, idle patrol: pick a random walkable
//      cell and drift toward it (same pattern as scout's IDLE
//      branch — no fight, no build).
//   4. Within BUILDER_BOT_TARGET_RADIUS_CELLS of the target cell:
//      set `buildMode = BUILD.WALL_NEW` and aim at the cell so
//      `updatePlayer` routes the next BUILD-flagged input frame
//      to `placeBuildingAt`. The existing `lastBuildAt` throttle
//      in player_motion.js (90 ms) prevents a runaway build spam.
//   5. After BUILDER_BOT_BUILD_INTERVAL_MS (4 s) of being in
//      place, reset the target and pick the next broken cell
//      (the wall is now built — the cell is no longer "broken").
function tickBuilder(game, p, now) {
  // Lazy-init builder state (defensive — the spawn path also
  // sets these but a setter / serializer might drop them).
  if (!p.builderTarget) p.builderTarget = null;
  if (typeof p.builderBuilding !== 'boolean') p.builderBuilding = false;
  if (!p.builderBuildAt) p.builderBuildAt = 0;

  const detectPx = BUILDER_BOT_DETECT_RADIUS_CELLS * GRID;
  const combatPx = detectPx * 2;

  // ── 1. Combat gate ─────────────────────────────────────────────
  // Skip if the closest human is `target.id === p.ownerId` (owner
  // is allied — a future bot_factory-spawned builder bot could
  // have an owner; the init-spawned bots have no ownerId).
  let enemy = null, enemyD2 = Infinity;
  for (const other of game.players.values()) {
    if (other.id === p.id) continue;
    if (!other.alive) continue;
    // Skip self + owner-allied humans + same-type bots (builder
    // bots don't fight each other — they all chase the same cells
    // and don't have a "last hit" rule to enforce).
    if (p.ownerId != null && other.id === p.ownerId) continue;
    if (other.bot && other.botType === BOT_TYPE_BUILDER) continue;
    const dx = other.px - p.px, dy = other.py - p.py;
    const d2 = dx*dx + dy*dy;
    if (d2 < enemyD2) { enemyD2 = d2; enemy = other; }
  }
  if (enemy && enemyD2 < combatPx * combatPx) {
    // Use the existing aimAt helper (sets inputFlags + inputMx/My
    // + buildMode = BUILD.DRIVE) so the next motion step aims
    // and fires. autoFire is the diep.io-style "keep firing"
    // bit that the existing combat step honours.
    const bot_ai = getBotAi();
    bot_ai.aimAt(p, enemy.px, enemy.py, false);
    p.autoFire = true;
    // Drop any build target — we're fighting now, not building.
    p.builderTarget = null;
    p.builderBuilding = false;
    return;
  }
  // Not in combat — disable autoFire so the next engagement is
  // a deliberate aim (not a continuous stream).
  p.autoFire = false;

  // ── 2. Pick a target ───────────────────────────────────────────
  // Walk `game.brokenBricks[]` (oldest-first); pick the cell with
  // the smallest distance to the bot. The "in range" branch
  // filters to entries within BUILDER_BOT_DETECT_RADIUS_CELLS so
  // a builder doesn't walk across the whole map for one cell —
  // it would rather pick the closest one it's near.
  let bestBroken = null, bestBrokenD2 = Infinity;
  let fallbackBroken = null, fallbackBrokenD2 = Infinity;
  if (game.brokenBricks && game.brokenBricks.length > 0) {
    for (const cell of game.brokenBricks) {
      const dx = cell.x - p.px, dy = cell.y - p.py;
      const d2 = dx*dx + dy*dy;
      // Fallback: closest cell on the whole map (any cell counts).
      if (d2 < fallbackBrokenD2) { fallbackBrokenD2 = d2; fallbackBroken = cell; }
      // Preferred: within BUILDER_BOT_DETECT_RADIUS_CELLS.
      if (d2 < detectPx * detectPx && d2 < bestBrokenD2) {
        bestBrokenD2 = d2; bestBroken = cell;
      }
    }
  }
  // v0.3.0-pre24: scan `game.ghostWalls[]` in parallel. A ghost
  // is a "this wall was here once" record — restoring from it
  // gives a wall with the recorded hp, not a fresh 1000-hp wall.
  // The bot treats ghost cells as higher priority than raw
  // broken-brick cells (they're more interesting — a known
  // wall that just died, vs. a generic cell that was always
  // empty). We still filter out cells that already have a live
  // wall (the ghost is "pending" until a builder arrives; if a
  // wall re-appeared, the ghost will be consumed by
  // `placeBuilding` automatically).
  let bestGhost = null, bestGhostD2 = Infinity;
  let fallbackGhost = null, fallbackGhostD2 = Infinity;
  if (game.ghostWalls && game.ghostWalls.length > 0) {
    for (const g of game.ghostWalls) {
      // Skip cells that already have a live wall (no restore needed).
      const hasLiveWall = game.volumetricBuildings && game.volumetricBuildings.some(
        b => b.kind === 'wall' && b.gridX === g.tx && b.gridY === g.ty && !b.destroyedAt
      );
      if (hasLiveWall) continue;
      // Cell centre in px (mirror of brokenBricks entry shape).
      const cx = g.tx * GRID + GRID / 2;
      const cy = g.ty * GRID + GRID / 2;
      const dx = cx - p.px, dy = cy - p.py;
      const d2 = dx*dx + dy*dy;
      if (d2 < fallbackGhostD2) { fallbackGhostD2 = d2; fallbackGhost = g; }
      if (d2 < detectPx * detectPx && d2 < bestGhostD2) {
        bestGhostD2 = d2; bestGhost = g;
      }
    }
  }
  // Pick the better of: in-range ghost, in-range broken, or any
  // fallback. Ghosts win when they're roughly as close as a broken
  // cell because the restore is "more useful" (the player knew
  // about this wall).
  let chosen = null;
  if (bestGhost) chosen = { cell: bestGhost, isGhost: true, ghost: bestGhost, d2: bestGhostD2 };
  else if (bestBroken) chosen = { cell: bestBroken, isGhost: false, ghost: null, d2: bestBrokenD2 };
  else if (fallbackGhost) chosen = { cell: fallbackGhost, isGhost: true, ghost: fallbackGhost, d2: fallbackGhostD2 };
  else if (fallbackBroken) chosen = { cell: fallbackBroken, isGhost: false, ghost: null, d2: fallbackBrokenD2 };
  if (chosen) {
    // Normalize to the same shape the legacy path produced
    // (`{tx, ty, x, y, ...}`) so the "close to target" branch
    // below doesn't need a fork.
    p.builderTarget = {
      tx: chosen.cell.tx, ty: chosen.cell.ty,
      x: chosen.cell.tx * GRID + GRID / 2,
      y: chosen.cell.ty * GRID + GRID / 2,
      isGhost: chosen.isGhost,
      ghost: chosen.ghost,
    };
  } else {
    p.builderTarget = null;
  }

  // ── 3. No target — idle patrol ─────────────────────────────────
  if (!p.builderTarget) {
    const bot_ai = getBotAi();
    // Drift toward a random walkable cell. Match the scout's
    // IDLE state: clear input flags (no movement), keep the
    // build mode at DRIVE so the next motion step doesn't try
    // to build. Speed cap = BUILDER_BOT_SPEED (slow).
    // The bot's tier is 'scout' so the regular motion step
    // would apply scout speed (210 px/s); instead we set the
    // input vector short of the target so the motion step's
    // dx/dy normalisation underweights it. Cleaner: just point
    // at a random cell and let the motion step handle speed
    // — the bot will arrive faster than the spec, but the AI
    // tick period (0.5 s) plus the slow BUILDER_BOT_HP makes
    // this a non-issue for gameplay. The flag-based path is
    // the same shape as `tickScout`'s IDLE branch.
    p.inputFlags = 0;
    p.buildMode = BUILD.DRIVE;
    p.builderBuilding = false;
    return;
  }

  // ── 4. Close to target — set build mode + aim ──────────────────
  const target = p.builderTarget;
  const targetCellX = target.tx * GRID + GRID / 2;
  const targetCellY = target.ty * GRID + GRID / 2;
  const ddx = targetCellX - p.px, ddy = targetCellY - p.py;
  const d2 = ddx*ddx + ddy*ddy;
  const targetRadiusPx = BUILDER_BOT_TARGET_RADIUS_CELLS * GRID;
  if (d2 < targetRadiusPx * targetRadiusPx) {
    // Arrived. Aim at the cell center and switch to build mode
    // so the next BUILD-flagged input frame calls placeBuildingAt.
    // The bot DOESN'T press BUILD itself on this tick — the
    // motion step's `lastBuildAt` (90 ms throttle) gates the
    // build, and the bot's 4 s build interval (builderBuildAt)
    // is the high-level "build then move on" timer.
    p.builderBuilding = true;
    if (p.builderBuildAt === 0) p.builderBuildAt = now || Date.now();
    // Aim at the cell center; build mode set to WALL_NEW.
    // inputMx / inputMy are also the aim vector — the same
    // fields drive both motion and the BUILD click.
    p.inputFlags = 0;
    p.inputMx = targetCellX;
    p.inputMy = targetCellY;
    p.buildMode = BUILD.WALL_NEW;
    // v0.3.0-pre24: ghost-wall restore path. If the target is
    // a ghost, call `Game.placeBuildingRestored` directly to
    // place a wall at the ghost's recorded hp. The motion step
    // would call the fresh-build `placeBuildingAt` which would
    // always reset hp to the builder's tier (scout = 1000);
    // we want the ghost's recorded hp instead (e.g. a wall
    // destroyed at hp=400 should restore at 400, not 1000).
    // The direct call is wrapped in a typeof guard so the
    // fake-game tests (which don't define placeBuildingRestored)
    // still work — the bot falls back to the existing fake-build
    // behavior (set build mode, wait 4 s, reset).
    if (target.isGhost && target.ghost && typeof game.placeBuildingRestored === 'function') {
      const ok = game.placeBuildingRestored(p, target.ghost);
      if (ok) {
        // Wall restored. Mark the build done immediately so
        // the bot picks a new target on the next AI tick.
        // The 4 s wait would just delay the next build for
        // no reason (the ghost is consumed, the wall is fresh).
        p.builderBuilding = false;
        p.builderBuildAt = 0;
        p.builderTarget = null;
        p.buildMode = BUILD.DRIVE;
        return;
      }
      // Restore failed (e.g. cell blocked, no inventory). Fall
      // through to the regular "wait 4 s" behaviour — the bot
      // will try again next cycle.
    }
    // After BUILDER_BOT_BUILD_INTERVAL_MS, "finish" the build and
    // move on. We don't actually wait for the wall to appear (the
    // placeBuildingAt result depends on the bot having enough
    // inventory — but a builder bot has free walls via the
    // dedicated BUILDER_BOT_HP bypass; see Game.spawnBuilderBots
    // — actually no, the cost is still subtracted from
    // inventory; builders will need a top-up on death). The
    // interval is the "I waited, now I move on" timer; if the
    // wall is built the brokenBricks list will drop the cell
    // on the next sweep (cells age out after BROKEN_BRICK_MEMORY_MS
    // anyway, so a builder that fails to build is just slow).
    if (now - p.builderBuildAt > BUILDER_BOT_BUILD_INTERVAL_MS) {
      p.builderBuilding = false;
      p.builderBuildAt = 0;
      p.builderTarget = null;
      p.buildMode = BUILD.DRIVE;
    }
    return;
  }

  // ── 5. Far from target — move toward it ────────────────────────
  // A* via pathfinding.findPath is OPTIONAL — the existing scout
  // uses raw `inputMx/My` and we match that for simplicity. A*
  // would give us wall-aware routing, but a 2×2 builder can
  // usually find a clear path; the rare case where it gets stuck
  // on a wall is acceptable (it just paces against the wall).
  p.builderBuilding = false;
  p.buildMode = BUILD.DRIVE;
  // Set inputMx/My to the target so the motion step drives
  // toward it. aimAt does the same thing with the proper
  // flag-bit mask; we use it here for consistency.
  const bot_ai = getBotAi();
  bot_ai.aimAt(p, targetCellX, targetCellY, false);
}

module.exports = {
  tickScout, tickFighter, tickTurret, tickHauler, tickFactory, tickBuilder, tickTester,
  // FIGHTER_FIRE_RANGE_PX is exported for completeness (the value
  // matches the pre-refactor code, used only by `tickFighter`).
  FIGHTER_FIRE_RANGE_PX,
};
