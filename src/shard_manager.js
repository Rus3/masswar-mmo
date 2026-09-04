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
const { PlayerSnapshotStore, serializePlayer, restorePlayer } = require('./migration');

class ShardManager {
  constructor() {
    this.islands = new Map();      // id -> Island
    // Phase 10b: in-process migration store. The HTTP /api/migrate
    // endpoint pushes a player snapshot into `migrationStore` under
    // the player's `pid`; the destination Game picks it up on the
    // next `join` (matched by the same `pid`).
    this.migrationStore = new PlayerSnapshotStore();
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
  // ─── Migration helpers (Phase 10b) ─────────────────────────────────
  // Build a player snapshot on the SOURCE island and store it under
  // `pid`. The source player is also removed from its island
  // immediately (so the player doesn't exist on two islands for
  // the duration of the TTL).
  //
  // Returns the snapshot on success, null if `pid` doesn't match a
  // live player on any island.
  getSnapshot(pid) {
    if (!pid) return null;
    for (const isl of this.islands.values()) {
      for (const p of isl.game.players.values()) {
        if (p.pid === pid) {
          const snap = serializePlayer(p, isl.id, isl.seed);
          this.migrationStore.put(pid, snap);
          // Drop the player from the source game. We close the WS so
          // the client gets a reconnect signal; the migration store
          // holds the snapshot for the destination island.
          for (const [ws, pid2] of isl.game.bySocket.entries()) {
            if (pid2 === p.id) {
              try { ws.close(1000, 'migrated'); } catch {}
              isl.game.bySocket.delete(ws);
            }
          }
          if (p._disconnectTimer) { clearTimeout(p._disconnectTimer); p._disconnectTimer = null; }
          isl.game.players.delete(p.id);
          // Detach the player's buildings from the source game
          // (they're now in the snapshot, ready to be re-spawned on
          // the target island).
          if (p.buildings) p.buildings.clear();
          isl.game.rebuildGrid();
          return snap;
        }
      }
    }
    return null;
  }
  // Look up a stored snapshot for `pid` and re-hydrate it as a player
  // on the TARGET island. One-shot: the entry is consumed from the
  // store. Returns the new player record, or null if there's no
  // valid (non-expired) snapshot.
  restoreSnapshot(pid, targetIslandId) {
    if (!pid) return null;
    const target = this.islands.get(targetIslandId);
    if (!target) return null;
    const snap = this.migrationStore.consume(pid);
    if (!snap) return null;
    return restorePlayer(snap, target.game);
  }
}

module.exports = { ShardManager };
