// MassWar — server-side bot AI (Phase 7: TZ v0.6 §9.1–9.4 + §14.1).
//
// Replaces the v0.2.x "dumb chase" with five typed bots driven by a
// per-tick handler. The flow:
//
//   1. `tickBotFSM(game, p)` is the single entry point. It's called
//      once per server tick for every `p.bot === true` player, BEFORE
//      `updatePlayer` (see `src/game.js#tick`).
//
//   2. Heavy work (re-pick target, re-plan path) is throttled to
//      `AI_TICK_INTERVAL_MS` (500 ms by default) via `p.aiLastTickAt`.
//      Movement-flag updates run every tick so the bot doesn't stutter.
//
//   3. Per-type handler is selected by `p.botType`:
//
//        scout    FSM (PATROL → SPOT_ENEMY → ENGAGE/RETREAT → IDLE).
//                 Picks the closest collectable, weaker player, or map
//                 centre. Flees from stronger players.
//
//        fighter  A* pathfinds to the nearest enemy player, fires
//                 when in range. 3×3 footprint.
//
//        turret   Stays put on its spawn cell. Fires at any tank in
//                 a 4-cell radius.
//
//        hauler   Picks up coins, returns to its base cell (own
//                 Spawn or Bot-Factory cell), drops inventory on
//                 arrival. 3×3 footprint.
//
//        factory  Scout-shaped, but never considers `p.ownerId` as a
//                 target. Combat's friendly-fire skip handles the
//                 bullet side; we just don't aim at the owner.
//
//        builder  v0.3.0-pre20: pure-responsibility builder.
//                 Rushes to any cell in `game.brokenBricks[]` and
//                 sets `buildMode = BUILD.WALL_NEW` so the next
//                 BUILD-flagged input frame places a wall there.
//                 Fights any human who gets within 2× the detect
//                 radius. Respawns 60 s after death (handled in
//                 Game.tick, not here). See `tickBuilder` in
//                 `bot_types.js` for the full state machine.
//
//   4. Each handler writes `p.inputFlags`, `p.inputMx`, `p.inputMy`,
//      `p.buildMode`, and (for fighters) `p.botWaypoints` — the same
//      fields a real client would write. `updatePlayer` consumes them
//      without modification (the `botWaypoints` field is optional: if
//      a bot has a non-empty list, `updatePlayer` consumes the head
//      waypoint when the bot's `gridX/Y` matches it; otherwise motion
//      uses the regular input flags). Phase 7 keeps the contract: AI
//      never touches `p.gridX/Y/px/py` directly.
//
//   5. v0.3.0-pre24: 7th type "tester" — visually a player, AI = hybrid.
//      See `tickTester` in `bot_types.js`.
//
// The five per-type handler bodies live in `src/ai/bot_types.js`; they
// are re-exported from this module so `tests/bots_v2.js` (which
// destructures `tickScout` etc. directly from `./ai/bot_ai`) keeps
// working. See `bot_types.js` for the import-direction rationale
// (bot_types.js → bot_ai.js is late-bound to dodge the circular
// require). See `src/bot.js` for the shim that re-exports
// `findEmptySpawn` and `pickTarget` to the old call sites.
const { GRID, INPUT, BUILD, TILES_X, TILES_Y, WORLD_W, WORLD_H } = require('../constants');
const { isSolid } = require('../world');
const { createFSM } = require('./fsm');
const { findPath } = require('./pathfinding');
const {
  tickScout, tickFighter, tickTurret, tickHauler, tickFactory, tickBuilder, tickTester,
} = require('./bot_types');

// ─── Bot type registry ───────────────────────────────────────────────
//
// `BOT_TYPES` is the canonical list. The string values match the
// `p.botType` field on the player object. Defaults: 'scout' for
// Game.spawnBots, 'factory' for tickBotFactories, 'builder' for
// Game.spawnBuilderBots. The 6th type ('builder') was added in
// v0.3.0-pre20; see `tickBuilder` in `bot_types.js`. The 7th
// type ('tester') was added in v0.3.0-pre24 — visually a player,
// AI = fighter+scout hybrid. See `tickTester` in `bot_types.js`.
const BOT_TYPES = ['scout', 'fighter', 'turret', 'hauler', 'factory', 'builder', 'tester'];

// AI tick period (TZ v0.6 §9.3). Heavy work (re-pick target, re-plan
// path) runs at most every 500 ms. Movement-flag updates are every
// tick so the bot doesn't stutter.
const AI_TICK_INTERVAL_MS = 500;

// Default fire range (px) for a scout. Used by the SPOT_ENEMY/ENGAGE
// transition. Scout tier → tier range 4 cells × 32 px = 128 px.
const SCOUT_FIRE_RANGE_PX = 4 * GRID;
// Turret range is also 4 cells (matches the gun building's range).
const TURRET_FIRE_RANGE_PX = 4 * GRID;
// "Threat" threshold for the RETREAT transition — the TZ says "flee
// from players stronger than 1.3× own mass" (v0.2.x heuristic, kept
// for Phase 7 scout behaviour). Bots have infinite ammo and don't
// actually trade mass — `p.mass` is the legacy "size scale" that the
// existing test uses; we keep the 1.3× heuristic for the scout FSM.
const THREAT_MASS_RATIO = 1.3;

// Helper: read the bot's centre as a (px, py) tuple. Grid-movement
// model means `p.px` / `p.py` is the centre, derived from `gridX/Y`
// by `updatePlayer` each tick. We use it for the fire / target maths
// (the legacy `inputMx`/`My` are in pixel coordinates).
function center(p) {
  return { x: p.px, y: p.py };
}

// ─── Target pickers ──────────────────────────────────────────────────
//
// `pickScoutPatrolTarget` is the legacy "dumb-AI" target picker,
// generalised to the scout's PATROL state. Behaviour matches
// `src/bot.js#pickTarget` from v0.2.2 — kept under the same name in
// the shim for backward compatibility with `tests/bots.js` case 3.
// Returns `{ x, y, isPlayer, mass? }`:
//
//   1. Nearest ALIVE player with mass ≤ THREAT_MASS_RATIO × bot.mass
//      (skip threats — the RETREAT transition handles them).
//   2. Nearest collectable (coin item).
//   3. Map centre.
//
// Optional `skipPlayerId` excludes a single player from the candidate
// set (used by the factory-bot to never target its owner).
function pickScoutPatrolTarget(game, p, skipPlayerId) {
  let bestPlayer = null, bestPDist = Infinity;
  for (const other of game.players.values()) {
    if (other.id === p.id) continue;
    if (skipPlayerId != null && other.id === skipPlayerId) continue;
    if (!other.alive) continue;
    if (!other.bot && other.mass > p.mass * THREAT_MASS_RATIO) continue;
    // Bots vs bots: don't fight (saves CPU + keeps the demo simple).
    // A bot with a stronger-bot opponent is treated as a threat and
    // handled by the RETREAT transition instead.
    if (other.bot && (other.mass || 0) > p.mass) continue;
    const dx = other.px - p.px, dy = other.py - p.py;
    const d2 = dx*dx + dy*dy;
    if (d2 < bestPDist) { bestPDist = d2; bestPlayer = other; }
  }
  if (bestPlayer) {
    return { x: bestPlayer.px, y: bestPlayer.py, isPlayer: true, mass: bestPlayer.mass };
  }
  // Collectable (coin) — items[] is the Phase 2+ coin pool.
  let bestItem = null, bestIDist = Infinity;
  if (game.items) {
    for (const it of game.items) {
      // Phase 2+ coins have `.type` and `.denom`; the diep.io legacy
      // shapes (crasher/pentagon/alpha) are gone in Phase 0 but we
      // skip them defensively in case an old item object leaks
      // through a snapshot.
      if (it.kind === 'crasher' || it.kind === 'pentagon' || it.kind === 'alpha') continue;
      // Skip coins that have already been picked up but not respawned.
      if (it.pickedUpAt) continue;
      // Must have a position we can target.
      if (typeof it.x !== 'number' || typeof it.y !== 'number') continue;
      const dx = it.x - p.px, dy = it.y - p.py;
      const d2 = dx*dx + dy*dy;
      if (d2 < bestIDist) { bestIDist = d2; bestItem = it; }
    }
  }
  if (bestItem) {
    return { x: bestItem.x, y: bestItem.y, isPlayer: false };
  }
  return { x: WORLD_W / 2, y: WORLD_H / 2, isPlayer: false };
}

// Same as `pickScoutPatrolTarget` but does NOT skip threats — used by
// the fighter (which intentionally engages any enemy, strong or not).
function pickFighterTarget(game, p, skipPlayerId) {
  let best = null, bestD = Infinity;
  for (const other of game.players.values()) {
    if (other.id === p.id) continue;
    if (skipPlayerId != null && other.id === skipPlayerId) continue;
    if (!other.alive) continue;
    const dx = other.px - p.px, dy = other.py - p.py;
    const d2 = dx*dx + dy*dy;
    if (d2 < bestD) { bestD = d2; best = other; }
  }
  if (best) return { x: best.px, y: best.py, isPlayer: true, mass: best.mass, target: best };
  return null;
}

// Find the closest player (any kind, including bots) within `rangePx`.
// Used by the turret for its "fire at the closest" tick, and by the
// scout FSM's SPOT_ENEMY transition. `skipPlayerId` is optional — when
// provided, that player is excluded from the candidate set (used by
// factory-bots to never consider their owner as a target). Returns
// `{ x, y, id, mass? }` or null.
function findTargetInRange(game, p, rangePx, skipPlayerId) {
  let best = null, bestD = Infinity;
  for (const other of game.players.values()) {
    if (other.id === p.id) continue;
    if (skipPlayerId != null && other.id === skipPlayerId) continue;
    if (!other.alive) continue;
    const dx = other.px - p.px, dy = other.py - p.py;
    const d2 = dx*dx + dy*dy;
    if (d2 < bestD) { bestD = d2; best = other; }
  }
  if (!best) return null;
  if (bestD > rangePx * rangePx) return null;
  return { x: best.px, y: best.py, id: best.id, mass: best.mass };
}

// Find the bot's "base cell" for the hauler. A hauler's base is its
// owner's Spawn (or, if no Spawn, the owner's Bot-Factory cell).
// Bots have `p.ownerId` set by `tickBotFactories`; for free-roaming
// `Game.spawnBots` bots the ownerId is null and we fall back to
// the bot's current cell (so the hauler loiters).
function findBaseCell(game, p) {
  // Direct owner = player (bot-factory spawned). Find the owner's
  // Spawn building first.
  if (p.ownerId != null) {
    const owner = game.players.get(p.ownerId);
    if (owner && owner.spawnBuildingId != null && game.buildings) {
      const sp = game.buildings.find(b => b.id === owner.spawnBuildingId && !b.destroyedAt);
      if (sp) return { gridX: sp.gridX, gridY: sp.gridY, px: sp.px, py: sp.py };
    }
    if (owner && owner.factoryBuildingIds && owner.factoryBuildingIds.length > 0 && game.buildings) {
      for (const id of owner.factoryBuildingIds) {
        const f = game.buildings.find(b => b.id === id && !b.destroyedAt);
        if (f) return { gridX: f.gridX, gridY: f.gridY, px: f.px, py: f.py };
      }
    }
  }
  // Free-roaming bot — base is the bot's own cell.
  return { gridX: p.gridX, gridY: p.gridY, px: p.px, py: p.py };
}

// Write a movement flag + aim vector for `p` aimed at `(tx, ty)`. The
// aim is placed 200 px past the target so bullets "lead" the motion
// (matches the v0.2.2 bot helper).
function aimAt(p, tx, ty, fire = false, attack = false) {
  const dx = tx - p.px, dy = ty - p.py;
  const d = Math.hypot(dx, dy) || 1;
  const ux = dx / d, uy = dy / d;
  let flags = 0;
  if (uy < -0.3) flags |= INPUT.UP;
  if (uy > 0.3)  flags |= INPUT.DOWN;
  if (ux < -0.3) flags |= INPUT.LEFT;
  if (ux > 0.3)  flags |= INPUT.RIGHT;
  if (fire) flags |= INPUT.FIRE;
  p.inputFlags = flags;
  p.inputMx = p.px + ux * 300;
  p.inputMy = p.py + uy * 300;
  p.buildMode = BUILD.DRIVE;
  return d;
}

// Write a stationary "fire at" aim (no movement). Used by the turret.
function aimFireOnly(p, tx, ty) {
  const dx = tx - p.px, dy = ty - p.py;
  const d = Math.hypot(dx, dy) || 1;
  p.inputFlags = INPUT.FIRE;
  p.inputMx = p.px + (dx / d) * 300;
  p.inputMy = p.py + (dy / d) * 300;
  p.buildMode = BUILD.DRIVE;
  return d;
}

// ─── Scout FSM (the showcase) ───────────────────────────────────────
//
// States:
//   PATROL      — head to the nearest collectable / weaker player / centre.
//   SPOT_ENEMY  — an enemy player entered `SCOUT_FIRE_RANGE_PX`. Decide
//                 if it's a threat or prey.
//   ENGAGE      — prey in range: chase + fire.
//   RETREAT     — threat in range: move away + (no fire).
//   IDLE        — no targets, no threats: do nothing.
//
// The FSM lives on `p.fsm`. We re-create it on demand (idempotent —
// if it's already a scout FSM, leave it alone) so callers can set
// `p.botType = 'scout'` post-spawn without losing state.
function ensureScoutFSM(p) {
  if (p.fsm && p.fsm._kind === 'scout') return p.fsm;
  const fsm = createFSM('PATROL', {
    PATROL:    { SPOT: 'SPOT_ENEMY', IDLE: 'IDLE' },
    SPOT_ENEMY:{ PREY: 'ENGAGE', THREAT: 'RETREAT', LOST: 'PATROL' },
    ENGAGE:    { LOST: 'PATROL', SPOT: 'SPOT_ENEMY' },
    RETREAT:   { SAFE: 'PATROL', SPOT: 'SPOT_ENEMY' },
    IDLE:      { SPOT: 'SPOT_ENEMY', PATROL: 'PATROL' },
  });
  fsm._kind = 'scout';
  p.fsm = fsm;
  return fsm;
}

// ─── Per-type tick handlers (bodies in `./bot_types.js`) ───────────

// ─── Public entry: tickBotFSM ───────────────────────────────────────
//
// Called once per server tick for every `p.bot === true` player. The
// heavy work is throttled to `AI_TICK_INTERVAL_MS`; movement flags
// are updated every tick. Returns true iff the bot was processed
// (always true for a live bot).
function tickBotFSM(game, p) {
  if (!p || !p.bot) return false;
  // Lazy-init bot fields so the AI doesn't have to guard every read.
  if (typeof p.aiLastTickAt !== 'number') p.aiLastTickAt = 0;
  if (!Array.isArray(p.botWaypoints)) p.botWaypoints = [];
  if (!p.botType) p.botType = 'scout';  // legacy safety net
  // Waypoint consumption: if the bot has waypoints and just arrived
  // at the head, drop it. This is the "consume one cell per AI tick"
  // step (the updatePlayer path runs at 30 Hz, but the A* re-plan
  // runs at 2 Hz — each re-plan advances ~4-5 cells of motion, which
  // is roughly the right cadence for a 3×3 fighter at 90% speed).
  if (p.botWaypoints.length > 0) {
    const head = p.botWaypoints[0];
    if (p.gridX === head.gridX && p.gridY === head.gridY) {
      p.botWaypoints.shift();
    }
  }
  // Throttle: heavy work (target re-pick, path re-plan) at 0.5 s.
  const now = Date.now();
  if (now - p.aiLastTickAt < AI_TICK_INTERVAL_MS) {
    // Skip the heavy work this tick but leave any movement flags
    // the previous tick set in place. This keeps the bot gliding
    // toward its target between re-plans.
    return true;
  }
  // TZ v11 perf: Game.tick marks at most a few due bots per tick; all
  // others wait for a free slot (direct callers leave the flag undefined).
  if (p._aiAllowHeavy === false) return true;
  p.aiLastTickAt = now;
  // Dispatch by type.
  switch (p.botType) {
    case 'fighter': tickFighter(game, p); break;
    case 'turret':  tickTurret(game, p); break;
    case 'hauler':  tickHauler(game, p); break;
    case 'factory': tickFactory(game, p); break;
    case 'builder': tickBuilder(game, p, now); break;
    case 'tester':  tickTester(game, p); break;
    case 'scout':
    default:        tickScout(game, p); break;
  }
  return true;
}

// ─── findEmptySpawn ─────────────────────────────────────────────────
//
// Rejection-sampled non-solid spawn cell. Used by Game.spawnBots
// and (indirectly, via `tickBotFactories`) by Bot-Factory spawns.
// Moved here from the v0.2.x `src/bot.js`; the shim re-exports it.
function findEmptySpawn(staticMap, ownerPlayerId) {
  const txMax = Math.floor(WORLD_W / GRID) - 4;
  const tyMax = Math.floor(WORLD_H / GRID) - 4;
  for (let attempt = 0; attempt < 100; attempt++) {
    const tx = 2 + Math.floor(Math.random() * txMax);
    const ty = 2 + Math.floor(Math.random() * tyMax);
    const x = tx * GRID + GRID / 2;
    const y = ty * GRID + GRID / 2;
    if (!isSolid(staticMap, x, y)) {
      return ownerPlayerId != null
        ? { x, y, ownerPlayerId }
        : { x, y };
    }
  }
  return ownerPlayerId != null
    ? { x: 200, y: 200, ownerPlayerId }
    : { x: 200, y: 200 };
}

module.exports = {
  BOT_TYPES, AI_TICK_INTERVAL_MS,
  tickBotFSM,
  // Per-type handlers (exported for tests + future direct use).
  tickScout, tickFighter, tickTurret, tickHauler, tickFactory, tickBuilder, tickTester,
  // Picker helpers — `pickTarget` is the legacy name (TZ pre-7.0) for
  // the scout's PATROL target picker. Renamed `pickScoutPatrolTarget`
  // internally; the shim (`src/bot.js`) re-exports it as `pickTarget`
  // for backward compatibility with `tests/bots.js` case 3.
  pickTarget: pickScoutPatrolTarget,
  pickScoutPatrolTarget,
  pickFighterTarget,
  findTargetInRange,
  findBaseCell,
  aimAt, aimFireOnly,
  // Scout FSM bootstrap — exported so `bot_types.js#tickScout` can
  // call it across the circular-import boundary. Not part of the
  // public API for tests; only the late-bound `require('./bot_ai')`
  // in `bot_types.js` uses this name.
  ensureScoutFSM,
  // Spawn helper — kept in this module so the shim can re-export it.
  findEmptySpawn,
};
