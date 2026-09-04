// MassWar — orchestrator for multiple islands on one process.
// Phase 10a (TZ v0.6 §11.7): in-process Map<islandId, Island>. The
// single port 8080 server routes incoming WebSocket upgrades to an
// island either by `?island=<id>` query param or by
// `pickLeastLoaded()` (default for clients that don't specify).
//
// MVP: in-process Map. No Redis, no cross-island interop, no migration.
// 'main' is always present (created in the constructor) and CANNOT be
// removed — it's the default island for clients that don't specify one
// and the fallback for `pickLeastLoaded`.
const { Island, generateIslandId } = require('./island');
const { MAX_PLAYERS } = require('./constants');

class ShardManager {
  constructor() {
    this.islands = new Map();      // id -> Island
    // Always have a 'main' island for default routing.
    this.getOrCreate('main', { seed: 42 });
  }
  get(id) { return this.islands.get(id); }
  has(id) { return this.islands.has(id); }
  list() { return [...this.islands.values()].map(i => i.stats()); }
  size() { return this.islands.size; }
  getOrCreate(id, opts = {}) {
    if (!this.islands.has(id)) {
      const seed = opts.seed != null ? opts.seed : 42;
      this.islands.set(id, new Island(id, { seed, bots: opts.bots || 0 }));
      console.log(`[ShardManager] created island '${id}' (seed=${seed})`);
    }
    return this.islands.get(id);
  }
  // Pick least-loaded island for new connections. Skips islands that
  // already have >= MAX_PLAYERS. Falls back to 'main' if all islands
  // are full (clients will get the FULL event in that case).
  pickLeastLoaded() {
    let best = null, bestCount = Infinity;
    for (const isl of this.islands.values()) {
      const n = isl.game.players.size;
      if (n >= MAX_PLAYERS) continue;
      if (n < bestCount) { bestCount = n; best = isl; }
    }
    return best || this.islands.get('main');  // fallback
  }
  remove(id) {
    const isl = this.islands.get(id);
    if (!isl || id === 'main') return false;  // never remove 'main'
    // Kick all ws clients gracefully so they reconnect elsewhere.
    for (const ws of isl.game.bySocket.keys()) {
      try { ws.close(1001, 'shard closed'); } catch {}
    }
    this.islands.delete(id);
    console.log(`[ShardManager] removed island '${id}'`);
    return true;
  }
}

module.exports = { ShardManager };
