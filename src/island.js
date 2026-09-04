// MassWar — single island instance (1 Game + 1 id).
// Phase 10a (TZ v0.6 §11.7): an Island wraps a single Game instance with
// its own world state, players, bullets, etc. The ShardManager holds a
// Map<islandId, Island> for multi-island routing on a single port 8080.
//
// MVP scope: in-process only. No Redis, no cross-island interop, no
// player migration. The seed is recorded for stats/display but the
// actual map generation in `Game.init()` still uses a hard-coded seed
// (42). Wiring a per-island seed into `Game.init()` is a Phase 10b
// concern (it requires either a constructor flag on `Game` or a setter).
const { Game } = require('./game');
const crypto = require('crypto');
const { MAX_PLAYERS } = require('./constants');

class Island {
  constructor(id, opts = {}) {
    this.id = id;                       // string, e.g. 'main', 'isle-1'
    this.seed = opts.seed != null ? opts.seed : 42;
    this.createdAt = Date.now();
    // Phase 10b: thread the per-island seed into the Game. The
    // `init()` call below uses it for `buildInitialMap(this.seed)`
    // + `applySandLayer(this.staticMap, this.seed)` so each island
    // generates a unique, deterministic map. Default seed=42 keeps
    // the main island byte-identical to pre-Phase 10b builds.
    this.game = new Game(null, { seed: this.seed });
    this.game.init();
    this.game.rebuildGrid();
    this.botCount = opts.bots || 0;
    if (this.botCount > 0) {
      this.game.spawnBots(this.botCount);
    }
  }
  stats() {
    return {
      id: this.id,
      seed: this.seed,
      uptime: (Date.now() - this.createdAt) / 1000,
      players: this.game.players.size,
      maxPlayers: MAX_PLAYERS,
    };
  }
}

function generateIslandId() {
  return 'isle-' + crypto.randomBytes(4).toString('hex');
}

module.exports = { Island, generateIslandId };
