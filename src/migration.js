// MassWar — player migration between islands (Phase 10b, TZ v0.6 §11.7).
//
// In-process MVP: when the server asks a player to move to a different
// island, the source Game serialises the player record into a JSON-safe
// snapshot, the HTTP /api/migrate endpoint stores it in an
// `PlayerSnapshotStore` keyed by the player's `pid`, and the destination
// Game picks it up on the next `join` (matched via the same `pid`).
//
// Wire shape (PlayerSnapshot)
// ---------------------------
// {
//   pid:        'pid-abc',            // re-attach key
//   name, color, branch,
//   tier, size, maxHp,
//   gridX, gridY,                          // pre-migration position
//   hp, mass, kills, deaths, score,        // combat state
//   inventory: { uranium, plutonium, thorium },
//   vault:     { uranium, plutonium, thorium },
//   buildings: [ SerializedBuilding, … ],  // owned buildings on the source island
//   allowedDoorOwners: [ pid, … ],         // Set → Array
//   fromIslandId,                          // 'main' / 'isle-1' / …
//   seed,                                  // island seed (kept for stats / display)
//   snapshotAt: 1788500000000,             // ms timestamp (TTL = 30s)
// }
//
// Lifetime
// --------
// `PlayerSnapshotStore.put(pid, snapshot)` records the entry; the
// caller is expected to GC stale entries via `pruneExpired(now)` or
// on every `get` call. TTL is 30 s, mirroring `RECONNECT_GRACE_MS` in
// `src/constants.js` (defensive constant exported as `MIGRATION_TTL_MS`
// so tests can override it).
//
// No cross-process state, no Redis, no socket forward — pure in-memory
// Map. The destination Game is reached by the client doing a fresh WS
// `join` with the same `pid` after the HTTP response tells it the new
// target island id.
const { BUILDING_KINDS, serializeBuilding, makeBuilding } = require('./building');
const { RESOURCE_TYPES } = require('./constants');
const { applySandLayer } = require('./world');
const { isWalkable, canBuildOnCell } = require('./world');

// Default TTL for the snapshot store. Mirrors RECONNECT_GRACE_MS so
// the existing client reconnect budget naturally re-attaches to the
// new island within the same 30 s window.
const MIGRATION_TTL_MS = 30000;

// ─── BigInt wire helpers ─────────────────────────────────────────────
//
// `hp` / `hpMax` on owned buildings are stored as BigInt-as-string on
// the wire (TZ v0.6 §11.5). When we serialise a snapshot we coerce any
// non-string `hp` back to a string (defensive — `makeBuilding` always
// produces strings). The deserialiser wraps `b.hp` and `b.hpMax` in
// `BigInt` only if a BigInt-safe string is present; otherwise it falls
// through to the string literal. Net: snapshot round-trip is byte-stable
// for any wall/door/gun/mine HP value the server can produce.
function bigIntToWire(n) {
  if (typeof n === 'bigint') return n.toString();
  if (typeof n === 'number' && Number.isFinite(n)) return String(Math.trunc(n));
  if (typeof n === 'string') return n;
  return '0';
}
function bigIntFromWire(s) {
  if (typeof s !== 'string') return '0';
  return s;
}

// ─── Snapshot (player → wire) ────────────────────────────────────────

// Build a JSON-safe `PlayerSnapshot` for the given player. The shape is
// documented at the top of this file. Does NOT mutate the player.
// `fromIslandId` and `seed` are the source island's identity (passed
// in by the caller; the player doesn't carry it).
function serializePlayer(player, fromIslandId, seed) {
  if (!player) return null;
  // Buildings owned by this player. We emit the wire shape via
  // `serializeBuilding` (already BigInt-safe) so the destination Game
  // can re-hydrate them with the same IDs.
  const buildings = [];
  if (player.buildings) {
    for (const b of player.buildings.values()) {
      if (b && !b.destroyedAt) buildings.push(serializeBuilding(b));
    }
  }
  // Phase 5: allowedDoorOwners is a Set on the wire. We coerce to
  // Array here; the deserialiser coerces back to a Set. Using a Set on
  // the server side keeps the membership check O(1) inside tickDoors.
  const allowedDoorOwners = [];
  if (player.allowedDoorOwners && typeof player.allowedDoorOwners.forEach === 'function') {
    player.allowedDoorOwners.forEach((id) => allowedDoorOwners.push(id));
  }
  const inv = player.inventory || {};
  const vault = player.vault || {};
  return {
    pid: player.pid,
    name: player.name,
    color: player.color,
    branch: player.branch || null,
    tier: player.tier,
    size: player.size,
    maxHp: player.maxHp,
    gridX: player.gridX,
    gridY: player.gridY,
    hp: player.hp,
    mass: player.mass,
    kills: player.kills || 0,
    deaths: player.deaths || 0,
    score: player.score || 0,
    inventory: {
      uranium:   inv.uranium   || 0,
      plutonium: inv.plutonium || 0,
      thorium:   inv.thorium   || 0,
    },
    vault: {
      uranium:   vault.uranium   || 0,
      plutonium: vault.plutonium || 0,
      thorium:   vault.thorium   || 0,
    },
    buildings,
    allowedDoorOwners,
    fromIslandId: fromIslandId || null,
    seed: seed || null,
    snapshotAt: Date.now(),
  };
}

// ─── Restore (wire → player record) ──────────────────────────────────

// Hydrate a `PlayerSnapshot` into a fresh player record on the
// destination `game`. The record is **not** inserted into
// `game.players` — the caller is responsible for that (it usually
// wants to merge with the existing `makePlayer()` record and then
// `players.set(id, p)`).
//
// We rebuild the owned buildings on the destination game by:
//   1. Iterating the snapshot's `buildings[]` array.
//   2. Calling `makeBuilding(kind, gridX, gridY, owner, tier)` to
//      mint a fresh building record with the same kind/tier/gridX/gridY.
//   3. Overwriting `hp` / `hpMax` with the wire string so BigInt
//      values round-trip exactly.
//   4. Pushing onto `game.buildings` AND `player.buildings` (so the
//      rendering and ownership maps stay consistent).
//
// Note: building IDs are NOT preserved across migration (the new IDs
// come from `nextId()` in the destination game). The wire shape still
// carries the old `id` for stats / replay, but the live `b.id` is
// freshly minted. This is acceptable for MVP — buildings are
// positional, not identity-bound.
function restorePlayer(snapshot, game) {
  if (!snapshot || !game) return null;
  const {
    pid, name, color, branch, tier, size, maxHp,
    gridX, gridY, hp, mass, kills, deaths, score,
    inventory, vault, buildings, allowedDoorOwners,
  } = snapshot;

  // Re-hydrate a plain player record (mirrors makePlayer() but with
  // the wire fields filled in). We don't call makePlayer() because
  // it would re-derive a fresh id / random colour — we want to
  // preserve both.
  const { makePlayer } = require('./player');
  const p = makePlayer(name || 'Странник', pid);
  p.id = (game.players.size > 0 ? Math.max(...game.players.keys()) : 0) + 1;
  if (color) p.color = color;
  if (branch) p.branch = branch;
  if (tier && size) {
    p.tier = tier;
    p.size = size;
    p.maxHp = maxHp;
    p.hp = hp;
  }
  if (Number.isFinite(gridX) && Number.isFinite(gridY)) {
    // Re-snap to a valid walkable cell on the destination map.
    // `snapPlayerToGrid` (in game.js) does a 20-cell Chebyshev
    // search and falls back to (0,0) on a totally blocked map.
    if (typeof game.snapPlayerToGrid === 'function') {
      game.snapPlayerToGrid(p, { gridX, gridY });
    } else {
      p.gridX = gridX; p.gridY = gridY;
    }
  }
  if (Number.isFinite(mass))  p.mass = mass;
  if (Number.isFinite(kills)) p.kills = kills;
  if (Number.isFinite(deaths)) p.deaths = deaths;
  if (Number.isFinite(score)) p.score = score;
  if (inventory) {
    p.inventory = {
      uranium:   inventory.uranium   || 0,
      plutonium: inventory.plutonium || 0,
      thorium:   inventory.thorium   || 0,
    };
  }
  if (vault) {
    p.vault = {
      uranium:   vault.uranium   || 0,
      plutonium: vault.plutonium || 0,
      thorium:   vault.thorium   || 0,
    };
  }
  // Set → Array → Set (defensive: if a future snapshot emits a Set,
  // the for-of loop is still correct).
  const owners = new Set();
  if (Array.isArray(allowedDoorOwners)) {
    for (const id of allowedDoorOwners) owners.add(id);
  }
  p.allowedDoorOwners = owners;
  // Re-hydrate owned buildings. We preserve the kind/gridX/gridY/owner
  // so the player keeps their stuff; HP is a BigInt-as-string so it
  // round-trips through JSON losslessly.
  p.buildings = new Map();
  p.spawnBuildingId = null;
  p.keyFlagBuildingId = null;
  p.factoryBuildingIds = [];
  if (Array.isArray(buildings) && buildings.length > 0) {
    for (const b of buildings) {
      if (!b || !b.kind || BUILDING_KINDS.indexOf(b.kind) < 0) continue;
      const nb = makeBuilding(b.kind, b.gridX | 0, b.gridY | 0, p.id, b.builderTier || tier);
      // Preserve BigInt hp/hpMax. makeBuilding sets them from the
      // kind / tier table; we overwrite so values > 2^53 round-trip
      // exactly.
      nb.hp = bigIntFromWire(b.hp);
      nb.hpMax = bigIntFromWire(b.hpMax);
      // Drop the building on the destination map if its footprint is
      // buildable; otherwise skip it. This avoids placing walls in
      // the sea on a map where the source had them on land.
      if (typeof game.staticMap === 'undefined' || !game.staticMap) {
        game.buildings.push(nb);
      } else {
        const sizeN = nb.size;
        if (isFootprintBuildableOnMap(game.staticMap, nb.gridX, nb.gridY, sizeN)) {
          game.buildings.push(nb);
        }
        // else: skip — the cell is blocked on the new map; the
        // building is lost. (MVP — Phase 10c will revisit with a
        // re-snap fallback.)
      }
      p.buildings.set(nb.id, nb);
      if (nb.kind === 'spawn') p.spawnBuildingId = nb.id;
      if (nb.kind === 'key_flag') p.keyFlagBuildingId = nb.id;
      if (nb.kind === 'factory') p.factoryBuildingIds.push(nb.id);
    }
  }
  p._game = game;  // needed by removeOldUniqueBuilding / etc.
  return p;
}

// Lightweight footprint check (doesn't depend on isFootprintBuildable's
// imported arity, which can vary by signature in tests). The static
// map is a { tiles: Number[], TILES_X } shape.
function isFootprintBuildableOnMap(map, gridX, gridY, size) {
  if (!map || !map.tiles) return false;
  if (size < 1) return false;
  if (gridX < 0 || gridY < 0) return false;
  const TILES_X = map.tiles.length ? Math.round(Math.sqrt(map.tiles.length)) : 0;
  if (!TILES_X) return false;
  if (gridX + size > TILES_X) return false;
  for (let dy = 0; dy < size; dy++) {
    const row = (gridY + dy) * TILES_X;
    for (let dx = 0; dx < size; dx++) {
      // v0.3.0-pre33: sparse Map — missing keys are 0 (empty).
      const t = map.tiles.get(row + gridX + dx) || 0;
      if (t !== 0) return false;  // 0 = empty/ground
    }
  }
  return true;
}

// ─── PlayerSnapshotStore (in-process Map) ────────────────────────────

class PlayerSnapshotStore {
  constructor(ttlMs = MIGRATION_TTL_MS) {
    this.ttlMs = ttlMs;
    this.store = new Map();      // pid → { snapshot, expiresAt }
  }
  // Insert a snapshot under `pid`. Overwrites any prior entry.
  put(pid, snapshot) {
    if (!pid || !snapshot) return false;
    this.store.set(pid, {
      snapshot,
      expiresAt: Date.now() + this.ttlMs,
    });
    return true;
  }
  // Read a snapshot (no side effect). Returns null if missing or
  // expired. Callers that want the entry to survive past the get()
  // should clone before mutating.
  get(pid) {
    const e = this.store.get(pid);
    if (!e) return null;
    if (Date.now() > e.expiresAt) {
      this.store.delete(pid);
      return null;
    }
    return e.snapshot;
  }
  // Consume (read + delete) a snapshot. Returns null if missing or
  // expired. Use this when you want one-shot re-attach semantics.
  consume(pid) {
    const e = this.store.get(pid);
    if (!e) return null;
    this.store.delete(pid);
    if (Date.now() > e.expiresAt) return null;
    return e.snapshot;
  }
  // Force-prune all expired entries. Cheap; intended to be called
  // once per game tick or on each `get`. Returns the number of
  // entries removed.
  pruneExpired(now = Date.now()) {
    let removed = 0;
    for (const [pid, e] of this.store) {
      if (now > e.expiresAt) {
        this.store.delete(pid);
        removed++;
      }
    }
    return removed;
  }
  // Number of live entries (expired or not). For tests / stats.
  size() { return this.store.size; }
  // Drop everything. Used by tests and on hard shutdown.
  clear() { this.store.clear(); }
}

module.exports = {
  MIGRATION_TTL_MS,
  PlayerSnapshotStore,
  serializePlayer,
  restorePlayer,
  bigIntToWire,
  bigIntFromWire,
  isFootprintBuildableOnMap,
};
