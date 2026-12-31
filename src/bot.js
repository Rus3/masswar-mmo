// MassWar — bot module shim (Phase 7: TZ v0.6 §9).
//
// Phase 7 moved the bot AI into `src/ai/*` (FSM + pathfinding). This
// file is a thin re-export shim so existing call sites that require
// `./bot` keep working:
//
//   - `findEmptySpawn`  — used by `Game.spawnBots` and `tickBotFactories`.
//   - `tickBotFSM`      — used by `Game.tick` (replaces v0.2.x `tickBot`).
//   - `pickTarget`      — the legacy "dumb-AI" target picker, kept under
//                         its old name for `tests/bots.js` case 3. It is
//                         now the scout's PATROL target picker (see
//                         `src/ai/bot_ai.js#pickScoutPatrolTarget`).
//   - `tickBuilder`     — exported for direct use in `tests/builder_bots.js`
//                         and `Game.spawnBuilderBots`. v0.3.0-pre24: 7th
//                         bot type "tester" added (see `tickTester` in
//                         `bot_types.js`); not re-exported here because
//                         the only call site is `tickBotFSM`'s switch
//                         inside the AI module.
//
// The bot FSM, A* pathfinding, and per-type handlers live in
// `src/ai/*`. This file MUST stay import-side-effect free.
const {
  tickBotFSM,
  tickBuilder,
  pickTarget,
  findEmptySpawn,
  AI_TICK_INTERVAL_MS,
} = require('./ai/bot_ai');

module.exports = { tickBotFSM, tickBuilder, pickTarget, findEmptySpawn, AI_TICK_INTERVAL_MS };
