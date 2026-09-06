// MassWar — server-authoritative game loop (orchestrator).
// Heavy lifting lives in src/systems/*; this class wires them up.
const {
  TICK_HZ, TICK_MS, MAX_PLAYERS,
  WORLD_W, WORLD_H, TILE, GRID, TILES_X, TILES_Y,
  FIRE_RATE_HZ, FIRE_COST_MASS,
  WALL_PLACE_RANGE, BUILD_COST_BRICK, BUILD_COST_STEEL, BUILD_COST_MINE,
  KILL_MASS_FRACTION,
  BRICK_HP,
  RECONNECT_GRACE_MS,
  COIN_POOL_TARGET, COIN_DEATH_DROP_FRACTION, COIN_DEATH_DROP_AREA_CELLS,
  RESOURCE_TYPES,
  BUILDING_PLACE_RANGE_PX, BUILD,
  RESPAWN_DELAY_MS,
  RESPAWN_INVUL_MS,
  TANK_TIERS,
  INPUT, EV, OP,
  AMMO_TYPES, AMMO_STATS, AMMO_DEFAULT_TYPE,
  BUILDER_BOT_HP, BUILDER_BOT_INITIAL_COUNT, BROKEN_BRICK_MAX,
  BROKEN_BRICK_MEMORY_MS, BUILDER_BOT_RESPAWN_COOLDOWN_MS,
  BOT_TYPE_BUILDER, BOT_TYPE_TESTER,
  GHOST_WALL_MAX, TESTER_BOT_DEFAULT_COUNT,
  BOT_MAX_TIER,
  BRANCH_TYPES,
  // v0.3.0-pre25: chromodynamics v0.7 — corner spawn, system walls,
  // central outposts, death drop, bot color inheritance.
  COLOR_CORNER_ANGLES, PLAYER_STARTING_CRYSTALS, PLAYER_RESPAWN_PENALTY,
  BOT_STARTING_CRYSTALS, DEATH_DROP_COUNT_MIN, DEATH_DROP_COUNT_MAX,
  SPAWN_WALL_HP, SPAWN_WALL_COUNT_PER_CORNER_BASE, SPAWN_WALL_COUNT_PER_PLAYER,
  M_TANK_BY_SIZE,
} = require('./constants');
const { makePlayer, radiusForMass, addMass,
  takeInventoryFraction, addToVault,
  damageForTier, rangeForTierPx, tryAutoUpgrade,
  totalResources,
  // v0.3.0-pre25: chromodynamics helpers.
  initChromodynamics, addCrystalToInventory, findDominantAngle,
} = require('./player');
const { makeWall, buildGrid, damageWall, pruneDeadWalls, TYPE_BRICK, TYPE_STEEL, TYPE_MINE } = require('./wall');
const { makeBullet, damageFromMass } = require('./bullet');
const { buildInitialMap, isSolid, isWalkable, canBuildOnCell, applySandLayer } = require('./world');
const { tickBotFSM, findEmptySpawn } = require('./bot');
const { WormManager } = require('./worm');
const { tickWorms, spawnWorms, snapshotWorms } = require('./systems/worm_ai');
const { WORM_COUNT_DEFAULT } = require('./constants');
const { makeCoin, breakIntoDenoms, randomCellNear } = require('./coins');
const { isValidKind, buildingCost, makeBuilding } = require('./building');

// Map a BUILD enum mode (4..13) to a building kind name. Returns null
// for unknown / legacy modes. Used by placeBuildingAt.
function buildingKindFromMode(mode) {
  switch (mode) {
    case BUILD.WALL_NEW: return 'wall';
    case BUILD.DOOR:     return 'door';
    case BUILD.SPAWN:    return 'spawn';
    case BUILD.KEY_FLAG: return 'key_flag';
    case BUILD.FACTORY:  return 'factory';
    case BUILD.CONVEYOR:    return 'conveyor';
    case BUILD.TELEPORT:    return 'teleport';
    case BUILD.GUN:         return 'gun';
    case BUILD.MINE_NEW:    return 'mine';
    case BUILD.BOT_FACTORY: return 'bot_factory';
    default: return null;
  }
}

// v0.3.0-pre15/17: resolve the effective ammo type for a player.
//   1. If the player's current selection is a colored type AND it
//      has ammo, respect the selection (the user picked this on
//      purpose).
//   2. Otherwise, find the colored type with the most ammo
//      (auto-switch / recovery from black). Ties broken by the
//      canonical AMMO_TYPES order: uranium > plutonium > thorium.
//   3. If no colored type has ammo, fall back to the free 'black'
//      bullets.
//
// Pure function (no side effects on the player record). Callers
// (tryFire / applyInput / tick) update `p.ammoType` to the returned
// value so the snapshot reflects the new state. v0.3.0-pre17: the
// ammo source is `p.inventory` (uranium/plutonium/thorium) — not a
// separate `p.ammo` field. So coin pickups (which call
// addToInventory) directly refill ammo. Bots fire 'uranium' (the
// default) and skip the cost.
function resolveAmmoType(player) {
  const inv = (player && player.inventory) || { uranium: 0, plutonium: 0, thorium: 0 };
  const current = (player && player.ammoType) || AMMO_DEFAULT_TYPE;
  // 1. Respect the player's current selection if it has ammo.
  if (current !== 'black' && (inv[current] || 0) > 0) return current;
  // 2. Auto-switch / recover from black — pick the best colored.
  let best = null, bestN = -1;
  for (const t of AMMO_TYPES) {
    const n = inv[t] || 0;
    if (n > bestN) { bestN = n; best = t; }
  }
  if (best && bestN > 0) return best;
  // 3. All empty — fall back to free black.
  return 'black';
}

const { updatePlayer } = require('./systems/player_motion');
const {
  stepBullets, bulletsVsWalls, bulletsVsPlayers, bulletsVsWorms, tickMines,
} = require('./systems/combat');
const buildingsModule = require('./systems/buildings');
const {
  placeBuilding, bulletsVsBuildings, snapshotBuildings,
  snapshotFlatBuildings, snapshotVolumetricBuildings,
} = buildingsModule;
const repairBuildingFn = buildingsModule.repairBuilding;
const removeBuildingFn = buildingsModule.removeBuilding;
const { tickDoors } = require('./systems/doors');
const {
  tickConveyors, tickTeleports, tickGuns,
  tickMines: tickMinesNew, tickBotFactories,
} = require('./systems/building_ticks');
const { tickPickups, seedCoinPool } = require('./systems/items');
const { tickRegen } = require('./systems/regen');
const { actualRespawn } = require('./systems/spawn');

class Game {
  constructor(io, opts = {}) {
    this.io = io;
    // Phase 10b: per-island seed. Default 42 preserves the
    // v0.2.x / v0.3.0-pre10 main island byte-for-byte (the
    // existing `buildInitialMap(42)` call is replaced with
    // `buildInitialMap(this.seed)` in init() below). Other
    // islands (isle-1, isle-2, …) get seeds 43, 44, … via
    // `server.js` + `ShardManager.getOrCreate` (TZ v0.6 §11.7).
    this.seed = (opts && Number.isInteger(opts.seed)) ? opts.seed : 42;
    this.players = new Map();   // id -> player
    this.bySocket = new Map();  // ws -> playerId
    this.bullets = [];
    this.walls = [];            // dynamic player-built walls (legacy v0.1, retired in pre22)
    // v0.3.0-pre22: layer-split building arrays. `buildings` is kept
    // as a legacy mirror of the two layer-specific arrays. The wire
    // format adds `flatBuildings` and `volumetricBuildings` as new
    // fields; the old `buildings` field stays for back-compat. Combat
    // / tick code now iterates the layer-specific arrays.
    this.buildings = [];            // LEGACY mirror of flat + volumetric
    this.flatBuildings = [];        // L2: spawn / key_flag / conveyor / teleport
    this.volumetricBuildings = [];  // L3: wall / door / gun / mine / bot_factory / factory
    this.staticMap = null;      // tiles
    this.items = [];            // coin items (Phase 2+) — empty for now
    this.gridObj = null;
    this.tmpEvents = [];        // server → client events between snapshots
    this.lastTickAt = Date.now();
    this.startedAt = Date.now();
    this.stats = { tickCount: 0, bulletHits: 0, kills: 0, builds: 0 };
    // Phase 8 (TZ v0.6 §9): worms. Worms are spawned lazily on
    // init() AFTER the static map + buildings exist. The manager
    // exposes the same shape as game.players / game.buildings so
    // game.tick / game.buildSnapshot can drop into the existing
    // per-collection iteration patterns.
    this.worms = new WormManager();
    // v0.3.0-pre20: broken-brick memory + builder-bot bookkeeping.
    //   brokenBricks[]  — last BROKEN_BRICK_MAX cells destroyed
    //                      (sorted oldest-first). `tx`, `ty`, `x`, `y`,
    //                      `brokenAt`. Trimmed by onBrokenBrick and
    //                      aged out by `_ageBrokenBricks()`.
    //   builderBots     — Map<id, botPlayer> for the respawn path.
    //                      All builder bots ride `players[]` like any
    //                      other bot; this map is a quick lookup.
    //   _lastBrokenCleanupMs — ms timestamp of the last
    //                      BROKEN_BRICK_MEMORY_MS sweep.
    this.brokenBricks = [];
    this.builderBots = new Map();
    this._lastBrokenCleanupMs = 0;
    // v0.3.0-pre24: ghost-wall memory. Each entry is
    //   {tx, ty, hp, hpMax, owner, builderTier, buildAt, kind: 'wall'}
    // The ghost is written by `placeBuilding` (wall kind) and outlives
    // the wall itself (the cell is "marked" so a builder bot can
    // restore from it later). The ghost is consumed by:
    //   - a new L1 (wall/door/gun/mine/etc) on the same cell
    //   - a new L2 (spawn/key_flag/conveyor/teleport) on the same cell
    //   - the GHOST_WALL_MAX trim (oldest first)
    // The cap is 128 (GHOST_WALL_MAX) — see constants.js.
    this.ghostWalls = [];
    // v0.3.0-pre24: tester-bot bookkeeping. The Map mirrors
    // `this.players` but is a quick lookup for the stress-test
    // introspection (`tests/stress_bots.js` prints
    // `g.testerBots.size` and "alive" counts). Bots are still
    // removed via the normal kill path; this Map is a convenience,
    // not the canonical roster.
    this.testerBots = new Map();
  }

  // ─── Setup ──────────────────────────────────────────────────────────
  init() {
    this.staticMap = buildInitialMap(this.seed);
    // Phase 8: apply the sand layer on top of the empty-tile
    // distribution. Sand is tile=5 (autonomous decision — see
    // src/worm.js docblock and TILE_SAND in src/constants.js).
    applySandLayer(this.staticMap, this.seed);
    this.items = [];
    this.buildings = [];    // Phase 4a: fresh building list per init
    // v0.3.0-pre22: layer-split arrays. Wiped here so a fresh
    // game (or a shard re-init) starts with no buildings on any
    // layer. The legacy `buildings` mirror is reset above.
    this.flatBuildings = [];
    this.volumetricBuildings = [];
    this.lastCoinSpawnAt = 0;
    // Phase 2: seed the coin pool with COIN_POOL_TARGET coins on
    // walkable cells. Pool top-up after pickups/respawns is handled
    // inside tickPickups() (see src/systems/items.js).
    seedCoinPool(this, COIN_POOL_TARGET);
    // Phase 8: spawn WORM_COUNT_DEFAULT worms on sand. Worms are
    // spawned AFTER coin seeding so a coin on a sand cell doesn't
    // accidentally count as a "tank on sand" (the rejection sampler
    // checks both buildings and players, not coins).
    if (this.worms) this.worms = new WormManager();
    spawnWorms(this, WORM_COUNT_DEFAULT);
    // v0.3.0-pre20: reset broken-brick memory + builder-bot roster.
    // Per-`init()` (e.g. on shard re-init) the memory is wiped — the
    // list is server-internal state, not part of the snapshot, so
    // there's nothing to migrate between shards.
    this.brokenBricks = [];
    this.builderBots = new Map();
    this._lastBrokenCleanupMs = 0;
    // v0.3.0-pre20: spawn BUILDER_BOT_INITIAL_COUNT builder bots.
    // Mirrors the `spawnBots(N)` call for scout bots — builder bots
    // are just regular player records with `bot=true`,
    // `botType='builder'`, and a distinct color. They participate
    // in the same AI tick loop via `tickBotFSM` (which dispatches
    // on botType). The first AI pass runs immediately (aiLastTickAt=0).
    this.spawnBuilderBots(BUILDER_BOT_INITIAL_COUNT);
    // v0.3.0-pre24: ghost-wall memory + tester-bot roster. Per-init
    // (e.g. on shard re-init) both are wiped — neither is on the
    // wire (the ghost walls are exposed as a `ghostWalls[]` field
    // added in `buildSnapshot` below).
    this.ghostWalls = [];
    this.testerBots = new Map();
    // v0.3.0-pre24: env-driven tester-bot spawn. Read the
    // MASSWAR_TESTER_BOTS env var (default TESTER_BOT_DEFAULT_COUNT
    // = 0 so a normal run is unchanged). The stress test sets the
    // env to 150 and the operator can also do it from the command
    // line (`MASSWAR_TESTER_BOTS=200 node server.js`). Spawning 100+
    // tester bots is the only way to make the world busy enough
    // for the `wallsBuilt/Destroyed/Repaired/Restored` counters to
    // be interesting in <30 s of simulation.
    const testerCount = Number(process.env.MASSWAR_TESTER_BOTS) || TESTER_BOT_DEFAULT_COUNT;
    if (testerCount > 0) {
      this.spawnTesterBots(testerCount);
    }
    // v0.3.0-pre25: chromodynamics v0.7 — convert the static map's
    // `systemWalls` and `centralOutposts` arrays (created by
    // `buildInitialMap`) into real volumetric building records.
    // The map writes the brick tile=1 + per-cell metadata; here
    // we create matching L3 buildings with the right hp / angle /
    // systemWall flag. Players cannot build over these cells
    // (the static-map tile=1 blocks the build check in
    // `canBuildOnCell`).
    this._spawnSystemWalls();
  }

  // v0.3.0-pre25: convert `staticMap.systemWalls[]` and
  // `staticMap.centralOutposts[]` into real volumetric building
  // records. Idempotent — re-calling is a no-op (checks for
  // existing buildings at the same cell first). Called from
  // `init()` after the static map is built.
  _spawnSystemWalls() {
    if (!this.staticMap) return;
    if (!this.volumetricBuildings) this.volumetricBuildings = [];
    if (!this.flatBuildings) this.flatBuildings = [];
    if (!this.buildings) this.buildings = [];
    const seen = new Set();
    const spawnOne = (w) => {
      const key = w.gridX + ',' + w.gridY;
      if (seen.has(key)) return;
      seen.add(key);
      // Skip if there's already a live wall here (idempotency).
      const existing = this.volumetricBuildings.find(b =>
        b.kind === 'wall' && b.gridX === w.gridX && b.gridY === w.gridY
        && !b.destroyedAt
      );
      if (existing) return;
      // Build a fake "owner" record for the makeBuilding call.
      // systemWall:true means the wall has owner=null semantically
      // (no player owns it; it's a map feature). We use owner=-1
      // so the `if (b.owner !== player.id)` check in repairBuilding
      // rejects player repairs.
      // v0.3.0-pre26: also forward `cornerId` from the static
      // map entry to the building record so `isWallPassableForPlayer`
      // can match a freshly-spawned player (colorAngle === null)
      // by their `homeBaseIdx` instead. Without this, a new
      // player is trapped inside their own corner base by
      // the system-wall ring until they pick up a crystal.
      const extras = {
        hp: String(w.hp),
        hpMax: String(w.hpMax),
        angle: (w.angleDeg || 0) * Math.PI / 180,
        systemWall: true,
      };
      if (Number.isInteger(w.cornerId)) extras.cornerId = w.cornerId;
      const b = makeBuilding('wall', w.gridX, w.gridY, /* ownerId */ -1, 'scout', extras);
      this.volumetricBuildings.push(b);
      this.buildings.push(b);
    };
    if (Array.isArray(this.staticMap.systemWalls)) {
      for (const w of this.staticMap.systemWalls) spawnOne(w);
    }
    if (Array.isArray(this.staticMap.centralOutposts)) {
      for (const w of this.staticMap.centralOutposts) spawnOne(w);
    }
  }
  rebuildGrid() { this.gridObj = buildGrid(this.walls); }

  // ─── Bots ───────────────────────────────────────────────────────────
  // Add `count` AI-controlled players. Each bot is a regular player
  // record with `bot: true` — it goes through the same motion / combat /
  // collision / snapshot path as a human, only its input is generated by
  // src/ai/bot_ai.js (via the shim in src/bot.js) instead of a WebSocket
  // frame. Phase 7 (TZ v0.6 §9): bots carry a `botType` ('scout' for
  // `spawnBots`, 'factory' for `tickBotFactories`-spawned bots). The AI
  // dispatcher in `tickBotFSM` selects the per-type handler.
  spawnBots(count) {
    for (let i = 0; i < count; i++) {
      const p = makePlayer(`Bot${i + 1}`, null);
      p.bot = true;
      // Phase 7: tag the bot + initialise AI fields. `botType = 'scout'`
      // is the default for the `spawnBots` path (matches the v0.2.x
      // "dumb scout" behaviour but with a proper FSM behind it). The AI
      // throttle and waypoint buffer are initialised to safe empty
      // values; `tickBotFSM` will populate them on the first call.
      p.botType = 'scout';
      p.aiLastTickAt = 0;
      p.botWaypoints = [];
      this.snapPlayerToGrid(p, this.findEmptyBaseSpawn());
      this.players.set(p.id, p);
    }
    this.rebuildGrid();
  }

  // v0.3.0-pre20: spawn the 6th bot type — 'builder'. Mirrors
  // `spawnBots` but uses botType='builder', a distinct color
  // (#FFA726 orange so the player can tell them apart at a glance),
  // and BUILDER_BOT_HP for HP. The bot's `tier` stays 'scout' (2×2
  // footprint) — the BUILDER_BOT_SPEED / HP constants are applied
  // by `tickBuilder` rather than via TANK_TIERS so the existing
  // combat / motion code paths can stay tier-locked.
  //
  // The bot is registered in `this.builderBots` so the respawn
  // path (see `respawnBuilderBot` below) can find it after death.
  spawnBuilderBots(count) {
    for (let i = 0; i < count; i++) {
      const p = makePlayer(`Builder${i + 1}`, null);
      p.bot = true;
      p.botType = BOT_TYPE_BUILDER;
      p.color = '#FFA726';   // orange — distinct from random COLORS[]
      // Builder-specific HP override (makePlayer uses TANK_TIERS.scout.hp=100).
      p.maxHp = BUILDER_BOT_HP;
      p.hp = BUILDER_BOT_HP;
      // AI tick accumulators — first pass runs immediately.
      p.aiLastTickAt = 0;
      p.botWaypoints = [];
      // Builder-only state. The tick handler reads/writes these;
      // the fields are also serialised via the player record but
      // the snapshot (buildSnapshot) doesn't expose them (the bot
      // identity comes from `botType`).
      p.builderTarget = null;          // {tx, ty, x, y} of the current broken cell
      p.builderBuilding = false;       // true while within TARGET_RADIUS of the target
      p.builderBuildAt = 0;            // ms timestamp of the last build attempt
      p.builderRespawnAt = 0;          // ms timestamp when the bot is eligible to respawn
      this.snapPlayerToGrid(p, this.findEmptyBaseSpawn());
      this.players.set(p.id, p);
      this.builderBots.set(p.id, p);
      if (typeof this.emitEvent === 'function') {
        this.emitEvent({
          t: EV.BOT_SPAWN,
          // No buildingId — builder bots are spawned by Game.init,
          // not by a bot_factory tick. The `kind` discriminator lets
          // future log readers tell the two paths apart.
          kind: 'builder',
          botId: p.id,
        });
      }
    }
    this.rebuildGrid();
  }

  // v0.3.0-pre24: spawn the 7th bot type — 'tester'. Mirrors
  // `spawnBuilderBots` but with a critical visual difference: the
  // bot is *visually a player*. No special color (uses makePlayer's
  // random COLORS[]), no special prefix (name = `Player<i>`), no
  // B-badge (the client renderer only checks for `BOT_TYPE_BUILDER`).
  // The whole point is to flood the world with bots that look
  // indistinguishable from humans, so a real player on the same
  // map can't easily tell who's a bot.
  //
  // The bots are unallied (no `ownerId`), tier 'scout' (2×2 footprint,
  // same as a starter player), 100 HP (default for scout). AI handler
  // is `tickTester` (hybrid fighter + scout-patrol — see
  // `src/ai/bot_types.js`).
  //
  // The roster is mirrored in `this.testerBots` Map for the
  // stress-test introspection (`g.testerBots.size` + "alive"
  // counts in `tests/stress_bots.js`).
  spawnTesterBots(count) {
    if (!Number.isInteger(count) || count < 0) return;
    for (let i = 0; i < count; i++) {
      // `Player<i>` — same naming convention a real client would
      // produce (the welcome handler in net.js uses a similar shape).
      // No special prefix, no special color — indistinguishable from
      // a freshly-joined human in the snapshot.
      const p = makePlayer(`Player${i + 1}`, null);
      p.bot = true;
      p.botType = BOT_TYPE_TESTER;
      p.ownerId = null;   // unallied — engages everyone
      p.aiLastTickAt = 0;
      p.botWaypoints = [];
      this.snapPlayerToGrid(p, this.findEmptyBaseSpawn());
      this.players.set(p.id, p);
      this.testerBots.set(p.id, p);
    }
    this.rebuildGrid();
  }

  // v0.3.0-pre24: ghost-wall lookup. Returns the ghost record (or
  // null) for the (tx, ty) cell, if any. Pure read — does not
  // mutate `game.ghostWalls`. Used by tests + the builder bot's
  // "is there a ghost here I should restore?" check.
  getGhostWallAt(tx, ty) {
    if (!this.ghostWalls || this.ghostWalls.length === 0) return null;
    return this.ghostWalls.find(g => g.tx === tx && g.ty === ty) || null;
  }

  // v0.3.0-pre20: append a newly-broken cell to `this.brokenBricks[]`
  // and emit `EV.BROKEN_BRICK`. Called by `bulletsVsWalls` after a
  // successful static-map brick kill. The list is trimmed to
  // BROKEN_BRICK_MAX (drop oldest) so a long-running match doesn't
  // grow unbounded; the periodic `_ageBrokenBricks` sweep then
  // retires entries older than BROKEN_BRICK_MEMORY_MS.
  //
  // The event is additive on the wire — pre20 clients see the new
  // event type and ignore it. New builder bots read
  // `game.brokenBricks` directly from the snapshot's
  // `brokenBricks[]` field.
  onBrokenBrick(tx, ty, x, y) {
    if (!this.brokenBricks) this.brokenBricks = [];
    this.brokenBricks.push({ tx, ty, x, y, brokenAt: Date.now() });
    if (this.brokenBricks.length > BROKEN_BRICK_MAX) {
      // Drop the oldest entries. The list is naturally append-ordered
      // (oldest at index 0), so a single splice keeps the cap.
      this.brokenBricks.splice(0, this.brokenBricks.length - BROKEN_BRICK_MAX);
    }
    if (typeof this.emitEvent === 'function') {
      this.emitEvent({
        t: EV.BROKEN_BRICK,
        tx, ty, x, y,
      });
    }
  }

  // v0.3.0-pre20: age out broken-brick entries older than
  // BROKEN_BRICK_MEMORY_MS. Throttled to once every 60 s by
  // `_lastBrokenCleanupMs` so the per-tick cost is essentially
  // zero (just one Date.now() comparison per tick). On the sweep
  // tick we filter in place — a single pass, no temporary array.
  _ageBrokenBricks() {
    if (!this.brokenBricks || this.brokenBricks.length === 0) return;
    const now = Date.now();
    if (now - this._lastBrokenCleanupMs < 60 * 1000) return;
    this._lastBrokenCleanupMs = now;
    const cutoff = now - BROKEN_BRICK_MEMORY_MS;
    // Filter from the END (newer entries) so the splice indexes
    // stay valid. The list is small (≤ 64), so an O(n) scan is fine.
    for (let i = this.brokenBricks.length - 1; i >= 0; i--) {
      if (this.brokenBricks[i].brokenAt < cutoff) {
        this.brokenBricks.splice(i, 1);
      }
    }
  }

  // ─── Player lifecycle (with reconnect slot) ─────────────────────────
  // v0.3.0-pre25: addPlayer accepts an optional `opts.corner` (0..3)
  // — the corner the player chose on first join. If absent, we
  // pick a random corner (preserving pre25 behavior for tests
  // that don't pass a corner). The corner determines the player's
  // initial colorAngle + crystal bag seed.
  addPlayer(ws, name, pid, opts) {
    // Re-attach path: matching pid inside grace window.
    if (pid && typeof pid === 'string') {
      for (const p of this.players.values()) {
        if (p.pid === pid && p.disconnected === true) {
          if (p._disconnectTimer) { clearTimeout(p._disconnectTimer); p._disconnectTimer = null; }
          p.disconnected = false;
          p.lastInputAt = Date.now();
          this.bySocket.set(ws, p.id);
          return p;
        }
      }
    }
    if (this.players.size >= MAX_PLAYERS) return null;
    // v0.3.0-pre12: pick the home base AND remember its index. The index
    // is what player_motion / isWalkable use to determine passability
    // of the base's perimeter walls (so the player can drive out).
    // v0.3.0-pre25: chromodynamics — `homeBaseIdx` is the corner
    // spawn point (0=Red/NW, 1=Green/NE, 2=Blue/SW, 3=Cyan/SE).
    // The corner is chosen by the client (via modal) or randomly
    // if opts.corner is missing.
    let cornerId = (opts && Number.isInteger(opts.corner) && opts.corner >= 0 && opts.corner <= 3)
      ? opts.corner
      : Math.floor(Math.random() * 4);
    // Map corner 0..3 → the existing `bases[]` indices. The
    // bases array is [NW, NE, SW, SE] in buildInitialMap; that
    // order matches cornerId 0..3 (Red=NW, Green=NE, Blue=SW,
    // Cyan=SE). Reuse base 0..3.
    const homeBaseIdx = cornerId;
    const base = this.staticMap.bases[homeBaseIdx];
    const p = makePlayer(name, pid);
    // Phase 1: snap the new player to a valid grid cell inside the base
    // (top-left of the 2×2 tank footprint, inside the 10×10 base interior).
    // p.base is set first so the spawn picker can bias toward this base.
    p.base = base;
    p.base.owner = p.id;
    p.homeBaseIdx = homeBaseIdx;   // v0.3.0-pre12: stable for the player's lifetime
    // v0.3.0-pre25: chromodynamics — initialize the player's
    // θ_tank, crystal bag, and mTank from the chosen corner.
    // PLAYER_STARTING_CRYSTALS (100 000) of the corner's color
    // are seeded into crystals[].
    initChromodynamics(p, cornerId, PLAYER_STARTING_CRYSTALS);
    if (typeof this.emitEvent === 'function') {
      this.emitEvent({
        t: EV.CORNER_CHOSEN,
        by: p.id,
        corner: cornerId,
        angle: p.colorAngle,
      });
    }
    this.snapPlayerToGrid(p, { gridX: base.x / GRID + 1, gridY: base.y / GRID + 1 });
    this.players.set(p.id, p);
    this.bySocket.set(ws, p.id);
    this.rebuildGrid();
    return p;
  }

  // Phase 1: snap a freshly-constructed player to the nearest walkable
  // grid cell, preferring the suggested cell and expanding the search
  // radius (a 20-cell Chebyshev diamond) until a valid one is found.
  // This is the single entry point used by addPlayer / spawnBots /
  // actualRespawn. Always sets px/py + x/y from the resolved cell.
  snapPlayerToGrid(p, suggest) {
    const size = p.size || 2;
    let gx = Math.max(0, Math.floor((suggest && suggest.gridX) || 0));
    let gy = Math.max(0, Math.floor((suggest && suggest.gridY) || 0));
    if (isWalkable(this.staticMap, gx, gy, size)) {
      p.gridX = gx; p.gridY = gy;
    } else {
      let found = false;
      for (let r = 0; r <= 20 && !found; r++) {
        for (let dy = -r; dy <= r && !found; dy++) {
          for (let dx = -r; dx <= r && !found; dx++) {
            const tx = gx + dx, ty = gy + dy;
            if (isWalkable(this.staticMap, tx, ty, size)) {
              p.gridX = tx; p.gridY = ty; found = true;
            }
          }
        }
      }
      if (!found) { p.gridX = gx; p.gridY = gy; } // last-ditch: keep suggested
    }
    p.px = p.gridX * GRID + (size * GRID) / 2;
    p.py = p.gridY * GRID + (size * GRID) / 2;
    p.x = p.px; p.y = p.py;
  }

  // Pick a random walkable 2×2 spawn cell — used by spawnBots. This is
  // a thin shim over the legacy findEmptySpawn (which returns px coords)
  // so we don't break the existing rejection-sampling heuristic in
  // src/bot.js. The returned object has gridX / gridY; callers also
  // accept legacy x / y if present.
  findEmptyBaseSpawn() {
    const spot = findEmptySpawn(this.staticMap);
    return { gridX: Math.floor(spot.x / GRID), gridY: Math.floor(spot.y / GRID) };
  }

  removePlayer(ws) {
    const id = this.bySocket.get(ws);
    if (id == null) return;
    const p = this.players.get(id);
    if (p) {
      p.disconnected = true;
      p._disconnectTimer = setTimeout(() => {
        if (this.players.get(id) && this.players.get(id).disconnected) {
          this.players.delete(id);
          p._disconnectTimer = null;
          this.rebuildGrid();
        }
      }, RECONNECT_GRACE_MS);
    }
    this.bySocket.delete(ws);
  }

  // ─── Input ──────────────────────────────────────────────────────────
  applyInput(player, input) {
    if (!player || !player.alive) return;
    player.lastInputAt = Date.now();
    player.inputFlags = input.flags || 0;
    player.inputMx = input.mx;
    player.inputMy = input.my;
    player.buildMode = input.buildMode ?? player.buildMode ?? BUILD.DRIVE;
    // diep.io-style auto-fire toggle (bit 7 of INPUT). Server is authoritative:
    // we store the latest bit from the client and use it in combat step.
    player.autoFire = !!(input.flags & INPUT.AUTO_FIRE);
    // v0.3.0-pre14/15/17: ammo type switch. `input.a` is one of
    // 'uranium' | 'plutonium' | 'thorium' (string) or undefined
    // (no change). Server stores the latest selection; v0.3.0-pre15
    // then runs resolveAmmoType to handle the "user selected an
    // empty type" case (auto-switch to the best resource with
    // ammo, or black if all empty). Bots ignore.
    if (typeof input.a === 'string' && !player.bot) {
      if (AMMO_STATS[input.a]) {
        player.ammoType = input.a;
        player.ammoType = resolveAmmoType(player);
      }
    }
  }

  // ─── Build / fire ───────────────────────────────────────────────────
  placeWall(player, kind, wx, wy) {
    if (!player || !player.alive) return false;
    if (player.buildSlots >= player.maxWalls) return false;
    const dx = wx - player.x, dy = wy - player.y;
    if (dx*dx + dy*dy > WALL_PLACE_RANGE * WALL_PLACE_RANGE) return false;
    const tx = Math.floor(wx / TILE);
    const ty = Math.floor(wy / TILE);
    if (tx < 0 || ty < 0 || tx * TILE >= WORLD_W || ty * TILE >= WORLD_H) return false;
    if (isSolid(this.staticMap, tx * TILE, ty * TILE)) return false;
    for (const w of this.walls) {
      if (w.x === tx * TILE && w.y === ty * TILE) return false;
    }
    let cost = 0, type = TYPE_BRICK;
    if (kind === BUILD.WALL_BRICK)      { cost = BUILD_COST_BRICK; type = TYPE_BRICK; }
    else if (kind === BUILD.WALL_STEEL) { cost = BUILD_COST_STEEL; type = TYPE_STEEL; }
    else if (kind === BUILD.MINE)       { cost = BUILD_COST_MINE;  type = TYPE_MINE; }
    else return false;
    if (player.mass < cost + 30) return false; // never spend more than (mass-30) to avoid suicide
    addMass(player, -cost);
    const w = makeWall(type, tx * TILE, ty * TILE);
    w.owner = player.id;
    this.walls.push(w);
    player.buildSlots++;
    this.stats.builds++;
    this.rebuildGrid();
    this.emitEvent({ t: EV.PLACE, id: player.id, kind, x: w.x, y: w.y });
    return true;
  }

  // Phase 4a (TZ v0.6 §6.1): wrapper around the new building system.
  // Routes modes 4..8 to `placeBuilding` in src/systems/buildings.js.
  // Returns true on success; false on rejection (range / cost / cell).
  // The wire format is the same as `placeWall` — INPUT with f=32 (BUILD)
  // and b ∈ {WALL_NEW=4, DOOR=5, SPAWN=6, KEY_FLAG=7, FACTORY=8}.
  placeBuildingAt(player, kind, wx, wy) {
    if (!player || !player.alive) return false;
    // Range check (server-authoritative — the client can't extend it).
    const dx = wx - player.px, dy = wy - player.py;
    if (dx * dx + dy * dy > BUILDING_PLACE_RANGE_PX * BUILDING_PLACE_RANGE_PX) return false;
    const gridX = Math.floor(wx / GRID);
    const gridY = Math.floor(wy / GRID);
    const kindName = buildingKindFromMode(kind);
    if (!kindName) return false;
    const result = placeBuilding(this, player, kindName, gridX, gridY);
    if (result.ok) {
      this.stats.builds++;
    }
    return result.ok;
  }

  tryFire(player, now) {
    if (!player || !player.alive) return false;
    // v0.3.0-pre14/15/17: ammo system. Resolve the effective ammo
    // type via resolveAmmoType (handles auto-switch on empty,
    // recover from black, "best resource" pick). Bots always
    // fire uranium and skip the inventory cost.
    let ammoType = (player.bot || !player.inventory)
      ? AMMO_DEFAULT_TYPE
      : resolveAmmoType(player);
    if (!player.bot) {
      // Cost check. Bots don't pay; black is free.
      const inv = player.inventory;
      const stats = AMMO_STATS[ammoType];
      if (stats.cost > 0) {
        if ((inv[ammoType] || 0) < stats.cost) return false;  // edge: race
        inv[ammoType] -= stats.cost;
      }
      // v0.3.0-pre15: publish the resolved type to the snapshot
      // so the client HUD highlights the active button. Without
      // this, the auto-switched type is invisible to the user
      // until the next input frame.
      player.ammoType = ammoType;
    }
    const stats = AMMO_STATS[ammoType];
    // Effective fire rate = base × ammo multiplier. Bots use the
    // uranium-ammo cooldown (3× the legacy 8/s = 24/s).
    const effectiveFireHz = FIRE_RATE_HZ * stats.fireMult;
    if (now - player.lastShotAt < 1000 / effectiveFireHz) return false;
    player.lastShotAt = now;
    // Phase 4b: combat-lock tracking. The teleport step refuses to warp
    // any player who fired a shot within the last TELEPORT_COMBAT_LOCK_MS
    // (5 s by default). Bots don't gate teleports so this is harmless on
    // them, but the field is set anyway for symmetry with applyDamage().
    player.lastCombatAt = now;
    // Muzzle spawn point. The bullet must originate AT the front edge of
    // the tank, not inside it (where it would self-collide). The legacy
    // formula used `radiusForMass + 4` which is the visual radius (~17
    // px for a scout) — the bullet was spawning 17 px from the center,
    // well INSIDE the 32-px-halfSize body. New formula uses the tier's
    // halfSize (full cell extent) + a small offset so the bullet starts
    // just past the tank's edge.
    const halfSize = (TANK_TIERS[player.tier]?.size || 2) * GRID / 2;
    const muzzleOffset = halfSize + 4;
    const mx = player.x + Math.cos(player.turret) * muzzleOffset;
    const my = player.y + Math.sin(player.turret) * muzzleOffset;
    // Phase 3: tier-locked damage + range (with branch multiplier for
    // 3×3 light tanks). v0.3.0-pre14/17: ammo multipliers scale these.
    const baseDmg = damageForTier(player.tier, player.branch);
    const baseRange = rangeForTierPx(player.tier, player.branch);
    const dmg = Math.round(baseDmg * stats.dmgMult);
    const rangePx = Math.round(baseRange * stats.rangeMult);
    this.bullets.push(makeBullet(player, mx, my, player.turret, dmg, undefined, rangePx, ammoType));
    // Recoil REMOVED: smooth pixel motion now handles positional pushback
    // naturally (the collision step absorbs any negative impulse). Kept
    // here as a TODO marker — Phase 11 cleanup can delete the
    // RECOIL_PUSH_PX constant if we decide it's not needed.
    return true;
  }

  // v0.3.0-pre21: manual tank upgrade (OP.UPGRADE, opcode 14).
  //   kind='tier',   to='light' | 'medium' | 'heavy' (optional)
  //   kind='branch', to='green' | 'blue' | 'red'
  //
  // `tier` promotes one step up. The cost (TANK_TIERS[to].cost)
  // is checked against the player's total inventory but NOT
  // deducted — matches the tryAutoUpgrade convention (autonomous
  // decision: cost is "available capital", not "consumed"). The
  // server picks the next tier if `to` is missing/empty; an
  // explicit `to` that doesn't match the next step is rejected
  // (no skipping, no downgrades).
  //
  // `branch` swaps the 3×3 light branch in place. Only valid when
  // `player.tier === 'light'`. No-op (returns null) when the new
  // branch matches the current one.
  //
  // Returns the new tier / branch name on success, or null on any
  // rejection (dead, wrong tier for branch, bot past cap, etc).
  // On success emits EV.UPGRADE with `kind: 'manual'` so the
  // client can play a different SFX / log differently.
  tryManualUpgrade(player, kind, to) {
    if (!player || !player.alive) return null;
    if (kind === 'tier') {
      const order = ['scout', 'light', 'medium', 'heavy'];
      const idx = order.indexOf(player.tier);
      if (idx < 0 || idx >= order.length - 1) return null;  // already heavy / unknown
      // v0.3.0-pre21: bots cap at BOT_MAX_TIER (TZ §5.2). Humans
      // have no cap. The cap is read from the same constant the
      // pickup-driven path uses, so a manual opcode and an auto
      // upgrade are consistent (e.g. a light bot cannot manually
      // jump to medium either).
      if (player.bot) {
        const capIdx = order.indexOf(BOT_MAX_TIER);
        if (capIdx >= 0 && idx >= capIdx) return null;
      }
      const target = order[idx + 1];
      // Reject any explicit `to` that doesn't match the next step.
      // The server is authoritative on the destination — the client
      // can only ASK for the next tier up.
      if (to != null && to !== target) return null;
      // Cost check (the cost is NOT deducted — same convention as
      // the pickup-driven auto upgrade). Sum U + P + T from the
      // player's inventory; the function returns 0 on a missing
      // inventory bag, so the test is safe for legacy / partial
      // player records.
      const cost = TANK_TIERS[target].cost;
      if (totalResources(player) < cost) return null;
      const from = player.tier;
      player.tier = target;
      player.size = TANK_TIERS[target].size;
      player.maxHp = TANK_TIERS[target].hp;
      player.hp = player.maxHp;
      // Scout→light: keep the player's current branch if it
      // exists (set by the auto-upgrade path on a prior pickup);
      // otherwise pick a uniform random one. The server does NOT
      // accept a `to` branch via the tier opcode — that's a
      // separate `kind: 'branch'` request below.
      if (from === 'scout' && target === 'light' && !player.branch) {
        player.branch = BRANCH_TYPES[Math.floor(Math.random() * BRANCH_TYPES.length)];
      }
      // Re-snap to a valid grid cell (a 2×2 scout can be on a cell
      // that a 3×3/4×4/5×5 footprint doesn't fit on). The same
      // helper the pickup-driven path uses.
      if (typeof this.snapPlayerToGrid === 'function') {
        this.snapPlayerToGrid(player, { gridX: player.gridX, gridY: player.gridY });
      }
      if (typeof this.emitEvent === 'function') {
        this.emitEvent({
          t: EV.UPGRADE,
          playerId: player.id,
          from,
          to: target,
          branch: player.branch || null,
          kind: 'manual',
        });
      }
      return target;
    } else if (kind === 'branch') {
      // Branch swap is only valid for the 3×3 light tier.
      if (player.tier !== 'light') return null;
      if (!BRANCH_TYPES.includes(to)) return null;
      if (player.branch === to) return null;  // no-op: don't emit
      const from = player.branch;
      player.branch = to;
      if (typeof this.emitEvent === 'function') {
        this.emitEvent({
          t: EV.UPGRADE,
          playerId: player.id,
          kind: 'branch',
          from,
          to,
        });
      }
      return to;
    }
    return null;
  }

  // v0.3.0-pre22: building repair. Method form (vs the free
  // `repairBuilding` in src/systems/buildings.js) so net.js can
  // dispatch via `game.repairBuilding(player, buildingId, hpDelta)`.
  // Thin wrapper: delegates to the free function with `this` as the
  // game. Returns the same shape as the free function (see its
  // docblock for the {ok, ...} / {ok: false, reason} contract).
  repairBuilding(player, buildingId, hpDelta) {
    return repairBuildingFn(this, player, buildingId, hpDelta);
  }

  // v0.3.0-pre26: explicit corner selection (TZ §3.5.3). The client
  // shows a corner-selection modal on first connect; the player clicks
  // one of 4 corners and the client sends `{op: 16, corner: N}`.
  // This method (re-)initialises the player's chromodynamics fields
  // and snaps them to the chosen corner's spawn cell.
  //
  // Idempotent: if `player.chosenCorner === cornerId` the call is a
  // no-op (the player has already initialised their corner). This
  // matters because the client may send JOIN_CORNER redundantly
  // (e.g. after a page reload where localStorage was cleared but the
  // server-side state still has the old corner).
  //
  // No-op if the player is dead (respawn is the path to a new corner).
  // The new player's color matches the corner's angle:
  //   corner 0 = Red (0°)
  //   corner 1 = Green (120°)
  //   corner 2 = Blue (240°)
  //   corner 3 = Cyan (180°)
  //
  // The 100k-crystal seed is the standard PLAYER_STARTING_CRYSTALS.
  // On a re-pick, this RESETS the player's chromodynamics state —
  // a deliberate "switching corners is a hard reset" choice so the
  // pre25 spec is preserved (the modal is for first-connect only;
  // re-pick is not user-facing yet).
  //
  // Returns true on success, false on any rejection (dead player,
  // invalid corner). The wire transport doesn't need a return value
  // — the snapshot will reflect the new state on the next tick.
  setPlayerCorner(player, cornerId) {
    if (!player) return false;
    if (!player.alive) return false;
    if (!Number.isInteger(cornerId) || cornerId < 0 || cornerId > 3) return false;
    if (player.chosenCorner === cornerId) return true;  // idempotent
    // Re-init chromodynamics. `initChromodynamics` is the single
    // source of truth for setting up the color fields (it also
    // re-seeds PLAYER_STARTING_CRYSTALS of the corner's color and
    // sets mTank from the player's tier).
    initChromodynamics(player, cornerId, PLAYER_STARTING_CRYSTALS);
    // Move the player to the corner's spawn cell. The 4 corner
    // bases are stored as `this.staticMap.bases[0..3]` in NW/NE/SW/SE
    // order — same order as cornerId 0..3. Snap to a cell inside
    // the 10×10 base interior (base.x/TILE + 1, base.y/TILE + 1).
    if (this.staticMap && Array.isArray(this.staticMap.bases) && this.staticMap.bases[cornerId]) {
      const base = this.staticMap.bases[cornerId];
      player.homeBaseIdx = cornerId;
      if (typeof this.snapPlayerToGrid === 'function') {
        this.snapPlayerToGrid(player, { gridX: base.x / GRID + 1, gridY: base.y / GRID + 1 });
      }
    }
    if (typeof this.emitEvent === 'function') {
      this.emitEvent({
        t: EV.CORNER_CHOSEN,
        by: player.id,
        corner: cornerId,
        angle: player.colorAngle,
        // Additive discriminator so the client can tell this
        // came from an explicit JOIN_CORNER vs the initial
        // addPlayer random pick. (Old clients ignore it.)
        explicit: true,
      });
    }
    return true;
  }

  // ─── Tick (orchestrator) ────────────────────────────────────────────
  tick(now) {
    const dt = Math.min(0.1, (now - this.lastTickAt) / 1000);
    this.lastTickAt = now;

    // 1. Player motion (input → physics → fire/build triggers).
    //    Bots first run tickBot which writes input flags as if they came
    //    over the wire; then updatePlayer handles the actual motion +
    //    fire + build the same way it does for human players.
    for (const p of this.players.values()) {
      if (p.disconnected) continue;
      if (p.bot) tickBotFSM(this, p);
      updatePlayer(this, p, dt, now);
    }
    // 1b. Phase 4b — conveyor impulse FIRST, so a tank landing on a
    //     conveyor cell this tick gets pushed by the same dt's worth
    //     of motion the rest of step 1 just consumed. The impulse adds
    //     to p.vx / p.vy; the next motion step (next tick) consumes it
    //     through the smooth-movement AABB sweep. One-frame latency
    //     is visually imperceptible at 30 Hz / 15 Hz snapshot.
    tickConveyors(this, dt);
    // 2. (shape AI removed in Phase 0; coin items come in Phase 2)
    // 3. Bullets
    stepBullets(this, dt);
    bulletsVsWalls(this);
    // Phase 4a: bullets vs the NEW building system (BigInt-hp walls/doors).
    bulletsVsBuildings(this);
    bulletsVsPlayers(this);
    // v0.3.0-pre19: bullets vs worms (worms are now hittable, not
    // bullet-immune as in pre8). Called AFTER bulletsVsPlayers so a
    // bullet that hits a player on the same tick doesn't also damage
    // a worm on the other side of the player. See
    // src/systems/combat.js#bulletsVsWorms for the full damage /
    // death / coin-drop semantics.
    bulletsVsWorms(this);
    // 3b. Phase 4b — teleport (after motion, before gun fire) so a tank
    //     that stepped onto a teleport this tick is warped immediately.
    tickTeleports(this);
    // 3c. Phase 4b — gun turret tick. Autonomous fire at ~1 Hz.
    tickGuns(this);
    // 3d. Phase 4b — mine income + bot-factory spawn. Long intervals so
    //     these are cheap; the per-building `lastIncomeAt` / `lastBotAt`
    //     accumulator gates the work.
    tickMinesNew(this);
    tickBotFactories(this);
    // 3e. Phase 8 — worm AI tick. Runs AFTER player motion / bullets
    //     / buildings so a worm that just caught up to a tank this
    //     tick still kills (the contact check is in worm.tick). Worms
    //     were bullet-immune in pre8; v0.3.0-pre19 made them
    //     hittable, so bulletsVsWorms runs at step 3 (above) and the
    //     AI tick here only handles motion + chase + contact kill +
    //     the 5-min active-worm drop cycle.
    tickWorms(this, dt, now);
    // 3f. Phase 5 — key_flag / door passability tracking. Rebuilds every
    //     player's allowedDoorOwners from the current footprint BEFORE
    //     pickups so a flag-driven door open is in effect the same tick.
    tickDoors(this);
    // 4. Item pickups
    tickPickups(this);
    // 5. Mines (legacy wall-based mines from the v0.1 path)
    tickMines(this);
    // 6. Respawn dead
    for (const p of this.players.values()) {
      if (!p.alive && p.respawnAt && Date.now() >= p.respawnAt) actualRespawn(this, p);
    }
    // 6a. v0.3.0-pre20: respawn dead builder bots on a 60 s
    // cooldown (BUILDER_BOT_RESPAWN_COOLDOWN_MS). The kill path in
    // `Game.killPlayer` stamps `p.builderRespawnAt`; this loop
    // checks for expired cooldowns and calls the respawn helper.
    // The helper resets HP, picks a new random walkable cell,
    // and emits `EV.BOT_SPAWN` so the client HUD can log it.
    for (const p of this.players.values()) {
      if (!p.bot || p.botType !== BOT_TYPE_BUILDER) continue;
      if (p.alive) continue;
      if (!p.builderRespawnAt) continue;
      if (Date.now() < p.builderRespawnAt) continue;
      this.respawnBuilderBot(p);
    }
    // 6b. v0.3.0-pre20: age-out sweep on game.brokenBricks[].
    // Throttled to once per 60 s; the per-tick cost is just a
    // Date.now() compare. See `_ageBrokenBricks` docblock.
    this._ageBrokenBricks();
    // 6b. v0.3.0-pre15: keep each player's ammoType in sync with
    // available ammo. Runs every server tick (30 Hz) so the HUD
    // highlights the right button promptly when:
    //   - the selected type runs out (auto-switch)
    //   - ammo is replenished while on black (recover)
    //   - the client never sent a selection (defaults to green
    //     but might not match what's available)
    // Bots fire green regardless of this; they always read
    // p.ammoType (which stays 'green' for them) so this is a
    // no-op for AI players.
    for (const p of this.players.values()) {
      if (p.disconnected || !p.alive) continue;
      if (p.bot) continue;
      const resolved = resolveAmmoType(p);
      if (p.ammoType !== resolved) p.ammoType = resolved;
    }
    // 7. Regen + effect decay
    tickRegen(this, dt);
    // 8. Wall cleanup (item respawn removed in Phase 0)
    pruneDeadWalls(this.walls, this.gridObj);
    this.stats.tickCount++;
  }

  // ─── Death / kill ──────────────────────────────────────────────────
  killPlayer(p, killer, bullet) {
    if (!p.alive) return;
    p.alive = false;
    p.deaths++;
    // v0.3.0-pre20: builder bots get a 60 s respawn cooldown.
    // The main tick loop (step 6a) watches for `Date.now() >=
    // p.builderRespawnAt` and calls `respawnBuilderBot(p)`. The
    // field is meaningless for non-builder bots — it stays 0
    // and the respawn loop's `p.botType !== BOT_TYPE_BUILDER`
    // guard short-circuits the check.
    if (p.bot && p.botType === BOT_TYPE_BUILDER) {
      p.builderRespawnAt = Date.now() + BUILDER_BOT_RESPAWN_COOLDOWN_MS;
    }
    // Phase 6 (TZ v0.6 §10.1): fixed 30 s respawn timer. The tick loop
    // in Game.tick watches for Date.now() >= p.respawnAt and calls
    // actualRespawn() which picks the Spawn → Factory → Random tier.
    p.respawnAt = Date.now() + RESPAWN_DELAY_MS;
    p.spectateId = (killer && killer.id !== p.id) ? killer.id : null;
    if (killer && killer.id !== p.id) {
      killer.kills++;
      killer.score += 50 + Math.floor(p.mass * 0.5);
      addMass(killer, p.mass * KILL_MASS_FRACTION);
      this.emitEvent({ t: EV.KILL, by: killer.id, on: p.id, mass: Math.round(p.mass) });
    } else {
      this.emitEvent({ t: EV.KILL, on: p.id, mass: Math.round(p.mass) });
    }
    this.stats.kills++;

    // v0.3.0-pre25: chromodynamics death drop (TZ §5.4). Replaces
    // the legacy 70/30 U/P/T drop. The new spec:
    //   - 3 "own" coins: 1 of player's θ_tank (10k-50k mass), 2 of
    //     random base colors (5k-20k each).
    //   - 7-17 random coins: random angle, mass 100-5000.
    //   - Spawn in 5-8 cell radius from death point.
    // The legacy U/P/T vault logic is removed (vault is for mines
    // in v0.7, not death loot).
    if (p.colorAngle != null) {
      const ownAngle = p.colorAngle;
      const ownBaseAngles = [0, 2 * Math.PI / 3, 4 * Math.PI / 3];
      // 1 own-color coin (10k-50k).
      const ownMass = 10000 + Math.floor(Math.random() * 40001);
      this._dropCrystalNear(p.gridX, p.gridY, ownAngle, ownMass);
      // 2 random base colors (5k-20k each, no repeats).
      const shuffled = ownBaseAngles.slice();
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = shuffled[i]; shuffled[i] = shuffled[j]; shuffled[j] = tmp;
      }
      for (let i = 0; i < 2; i++) {
        const m = 5000 + Math.floor(Math.random() * 15001);
        this._dropCrystalNear(p.gridX, p.gridY, shuffled[i], m);
      }
      // 7-17 random coins.
      const randCount = DEATH_DROP_COUNT_MIN - 3 + Math.floor(Math.random() * (DEATH_DROP_COUNT_MAX - DEATH_DROP_COUNT_MIN + 4));
      for (let i = 0; i < randCount; i++) {
        const ra = Math.random() * 2 * Math.PI;
        const rm = 100 + Math.floor(Math.random() * 4901);
        this._dropCrystalNear(p.gridX, p.gridY, ra, rm);
      }
    } else {
      // No colorAngle (e.g. a legacy U/P/T player that hasn't picked
      // up a crystal yet) — fall back to old 70/30 split.
      const dropped = takeInventoryFraction(p, COIN_DEATH_DROP_FRACTION);
      for (const type of RESOURCE_TYPES) {
        const amt = dropped[type];
        if (amt <= 0) continue;
        const denomBreakdown = breakIntoDenoms(amt);
        for (const denomKey of Object.keys(denomBreakdown)) {
          const count = denomBreakdown[denomKey];
          if (count <= 0) continue;
          const denom = Number(denomKey);
          for (let k = 0; k < count; k++) {
            const scatter = randomCellNear(this.staticMap, p.gridX, p.gridY, COIN_DEATH_DROP_AREA_CELLS);
            this.items.push(makeCoin(type, denom, scatter.x, scatter.y));
          }
        }
      }
      const vaulted = takeInventoryFraction(p, 1.0);
      for (const type of RESOURCE_TYPES) {
        if (vaulted[type] > 0) addToVault(p, type, vaulted[type]);
      }
    }
    // v0.3.0-pre22: clear all of the dead player's buildings. The
    // legacy `game.buildings` mirror and the layer-split arrays
    // (`flatBuildings` + `volumetricBuildings`) are kept in sync by
    // `removeBuilding` (which is the same function the combat
    // bullet-vs-buildings step uses). Iterate by reference from
    // `player.buildings` (the per-player Map) so we don't have to
    // filter the layer arrays separately.
    if (p.buildings) {
      for (const b of Array.from(p.buildings.values())) {
        removeBuildingFn(this, b);
      }
    }
  }

  // v0.3.0-pre25: drop a crystal coin near (gx, gy) at the given
  // angle and mass. Used by the new death drop. Picks a random
  // cell in a 5-8 cell radius (5 + rand*3) and pushes a
  // chromodynamics crystal item onto game.items.
  _dropCrystalNear(gx, gy, angleRad, mass) {
    if (!this.items) return;
    const radius = 5 + Math.floor(Math.random() * 4);
    // Pick a random angle in [0, 2π) and a random distance in
    // [3, radius] cells. Using a polar offset (rather than the
    // legacy randomCellNear square) so the loot flies out in a
    // ring, matching the spec's "5-8 cell radius" visual.
    const dir = Math.random() * 2 * Math.PI;
    const dist = 3 + Math.random() * (radius - 3);
    const dx = Math.cos(dir) * dist;
    const dy = Math.sin(dir) * dist;
    const tx = Math.floor(gx + dx);
    const ty = Math.floor(gy + dy);
    if (tx < 0 || ty < 0 || tx >= TILES_X || ty >= TILES_Y) return;
    const px = tx * GRID + GRID / 2;
    const py = ty * GRID + GRID / 2;
    if (!this._itemIdCounter) this._itemIdCounter = 1000000;
    this.items.push({
      id: ++this._itemIdCounter,
      type: 'crystal',
      mass: Math.max(1, Math.floor(mass || 0)),
      angle: angleRad,
      x: px, y: py,
      pickedUpAt: 0,
    });
  }

  // v0.3.0-pre24: place a wall from a ghost record. The ghost
  // (`game.ghostWalls` entry) carries the cell coords + the hp at
  // construction. This helper:
  //   1. Calls the regular `placeBuilding` path so the new wall
  //      goes through the full layer-1 / cost / cap / collision
  //      checks.
  //   2. On success, overwrites the new wall's `hp` with the
  //      ghost's recorded `hp` (string). The cost was already paid
  //      by `placeBuilding`; we don't re-deduct.
  //   3. Increments `game.stats.wallsGhostRestored` (additive stat).
  //   4. Emits `EV.BUILDING_RESTORE` with the new building's id +
  //      the restored hp / hpMax.
  // The ghost is consumed (removed from `game.ghostWalls`) inside
  // `placeBuilding` itself — see the consume-on-place code in
  // src/systems/buildings.js. Returns true on success, false on any
  // rejection (`placeBuilding` failed — cell-blocked, no resources,
  // cap reached, etc).
  placeBuildingRestored(player, ghost) {
    if (!player || !ghost) return false;
    if (!this.volumetricBuildings) this.volumetricBuildings = [];
    // The ghost record lives in `game.ghostWalls` and has the
    // `tx` / `ty` shape (see `recordGhostWall` in
    // src/systems/buildings.js). Fall back to `gridX` / `gridY`
    // for callers that pass a building-shaped object — the field
    // names overlap (a wall's `gridX/Y` are the same coords as
    // a ghost's `tx/ty`), so the fallback is just a no-op rename.
    const tx = (ghost.tx != null) ? ghost.tx : ghost.gridX;
    const ty = (ghost.ty != null) ? ghost.ty : ghost.gridY;
    const { placeBuilding } = require('./systems/buildings');
    const result = placeBuilding(this, player, 'wall', tx, ty);
    if (result && result.ok && result.building) {
      // Overwrite the new wall's hp with the ghost's recorded value.
      // `placeBuilding` already wrote a fresh '1000' (scout) or
      // higher; the ghost may have a different hp (e.g. it was
      // damaged before the wall was destroyed). String-to-string
      // assignment — BigInt isn't needed here because we're
      // storing, not computing.
      result.building.hp = ghost.hp;
      // `placeBuilding` also wrote a NEW ghost record for the
      // new wall (with the fresh 1000 hp). Patch that ghost's hp
      // too so the memory stays consistent with the live
      // building — otherwise the next restore would create a
      // wall at 1000, not at the ghost's recorded hp.
      if (Array.isArray(this.ghostWalls)) {
        const ng = this.ghostWalls.find(g => g.tx === tx && g.ty === ty);
        if (ng) ng.hp = ghost.hp;
      }
      if (this.stats) {
        this.stats.wallsGhostRestored = (this.stats.wallsGhostRestored || 0) + 1;
      }
      if (typeof this.emitEvent === 'function') {
        this.emitEvent({
          t: EV.BUILDING_RESTORE,
          id: result.building.id,
          gridX: tx, gridY: ty,
          hp: result.building.hp,
          hpMax: result.building.hpMax,
          by: player.id,
        });
      }
      return true;
    }
    return false;
  }

  // v0.3.0-pre20: respawn a dead builder bot. Resets HP, picks a
  // new walkable cell, and emits `EV.BOT_SPAWN` so the client HUD
  // can log the event. The bot keeps the same `id` so any UI
  // elements that referenced it (e.g. nameplate) stay valid.
  // The `builderRespawnAt` field is cleared on success; the kill
  // path will set it again if the bot dies a second time.
  respawnBuilderBot(p) {
    if (!p || p.botType !== BOT_TYPE_BUILDER) return;
    const spot = this.findEmptyBaseSpawn();
    this.snapPlayerToGrid(p, spot);
    p.alive = true;
    p.hp = BUILDER_BOT_HP;
    p.maxHp = BUILDER_BOT_HP;
    p.vx = 0; p.vy = 0;
    p.invulUntil = Date.now() + RESPAWN_INVUL_MS;
    p.spawnAt = Date.now();
    p.builderTarget = null;
    p.builderBuilding = false;
    p.builderBuildAt = 0;
    p.builderRespawnAt = 0;
    if (typeof this.emitEvent === 'function') {
      this.emitEvent({
        t: EV.BOT_SPAWN,
        kind: 'builder_respawn',
        botId: p.id,
      });
    }
  }

  // ─── Snapshot (state serialization for client) ────────────────────
  buildSnapshot() {
    const players = [];
    for (const p of this.players.values()) {
      if (p.disconnected) continue;
      players.push({
        id: p.id, name: p.name, color: p.color,
        // Phase 1 (additive): tier, branch, gridX, gridY, size, maxHp.
        // Existing x/y/radius fields are kept for backward compatibility
        // with the legacy pixel-based client interpolation path — they
        // are now derived from the grid each tick.
        tier: p.tier,
        branch: p.branch || null,
        size: p.size,
        gridX: p.gridX, gridY: p.gridY,
        x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10,
        hp: Math.round(p.hp), maxHp: p.maxHp,
        mass: Math.round(p.mass),
        kills: p.kills, deaths: p.deaths, score: p.score,
        turret: p.turret, facing: p.facing, alive: p.alive,
        spectateId: p.spectateId || null,
        effects: { ...p.effects },
        invul: p.invulUntil - Date.now(),
        // v0.3.0-patchX: client-side respawn countdown. The tick loop
        // stamps p.respawnAt on death; the client renders "Респаун
        // через N с" from this delta. The previous build only exposed
        // `invul` (post-spawn invulnerability) and the client mixed
        // that up with the respawn timer, so the overlay always read 0.
        respawnIn: p.alive ? 0 : Math.max(0, (p.respawnAt || 0) - Date.now()),
        buildMode: p.buildMode, buildSlots: p.buildSlots, maxWalls: p.maxWalls,
        autoFire: !!p.autoFire,    // NEW — diep.io-style continuous fire toggle
        // Phase 2 (additive): per-resource inventory + vault. Both are
        // flat {uranium,plutonium,thorium} integer counters; PROTOCOL
        // stays 1 because the field set is purely additive.
        inventory: { ...p.inventory },
        vault:     { ...p.vault },
        // Phase 5 (additive): the player ids of door-owners whose key_flag
        // this tank is currently overlapping. The client uses this to
        // render passable doors in green (visual feedback for "you can
        // walk through this door because you're on the owner's flag").
        // Serialised as an array (Set is not JSON-safe).
        allowedDoorOwners: p.allowedDoorOwners
          ? Array.from(p.allowedDoorOwners)
          : [],
        // v0.3.0-pre14/17: ammo system. The player's inventory IS
        // the ammo source (uranium/plutonium/thorium). ammoType is
        // the current selection (one of 'uranium' | 'plutonium' |
        // 'thorium' | 'black'). The client uses these to render
        // the ammo HUD and the 3 selection buttons. The inventory
        // is already serialised above as `inventory` — no separate
        // `ammo` field on the wire.
        ammoType: p.ammoType || AMMO_DEFAULT_TYPE,
        // v0.3.0-pre20: bot type discriminator (null for human
        // players). Phase 7 already set this for 'scout' /
        // 'fighter' / 'turret' / 'hauler' / 'factory' bots but
        // didn't serialise it — the client only saw `bot: true`
        // and the random `color` hex. Now that 6 distinct
        // bot types exist, the client needs the discriminator to
        // render builder bots in orange (and to render the "B"
        // badge). Human players get `null`; old clients ignore
        // the extra field.
        botType: p.bot ? (p.botType || 'scout') : null,
        // v0.3.0-pre25: chromodynamics v0.7 — wire-format fields
        // for the continuous color circle. All additive — pre25
        // clients ignore the extra fields. PROTOCOL_VERSION
        // stays 1.
        //   colorAngle     — current θ_tank, radians, [0, 2π); null
        //                    if colorTotalMass is 0.
        //   chosenCorner   — 0..3, set on first join.
        //   mTank          — current M_tank (inertia threshold).
        //   crystals       — {angleDeg → mass} sparse map.
        //   colorTotalMass — Σ m_i (for the HUD ring).
        colorAngle: p.colorAngle,
        chosenCorner: p.chosenCorner,
        mTank: p.mTank,
        crystals: p.crystals ? { ...p.crystals } : null,
        colorTotalMass: p.colorTotalMass || 0,
      });
    }
    const items = this.items.map(it => {
      // Phase 2: a "coin" item is identified by {type, denom} on the
      // server-side object. Picked-up coins have pickedUpAt > 0 and
      // are hidden from the snapshot — they will respawn at a new
      // walkable cell after COIN_RESPAWN_DELAY_MS.
      if (it.pickedUpAt) return null;
      if (it.type && it.denom) {
        return {
          id: it.id,
          type: it.type,
          denom: it.denom,
          x: Math.round(it.x),
          y: Math.round(it.y),
        };
      }
      // Legacy diep.io item shape (unused since Phase 0 but kept for
      // forward-compatibility with the old `{ k, t, m, hp, r }` row).
      if (it.kind === 'alpha' && it.consumedAt) return null;
      const out = { id: it.id, k: it.kind, x: Math.round(it.x), y: Math.round(it.y), r: it.radius, m: it.mass || 0, hp: it.hp || 0, t: it.type };
      if (it.kind === 'crasher') out.a = it.angle;
      return out;
    }).filter(Boolean);
    const walls = this.walls.map(w => ({ id: w.id, type: w.type, x: w.x, y: w.y, hp: w.hp, maxHp: w.maxHp }));
    const bullets = this.bullets.map(b => ({
      id: b.id,
      x: Math.round(b.x * 10) / 10,
      y: Math.round(b.y * 10) / 10,
      owner: b.owner,
      // v0.3.0-pre14: `color` and `radius` come from the bullet's
      // own field (set by makeBullet from AMMO_BULLET_COLORS /
      // AMMO_BULLET_RADIUS). Fall back to ownerColor / BULLET_RADIUS
      // for legacy shape bullets that don't carry an ammoType.
      color: b.color || b.ownerColor,
      radius: b.radius,
      // v0.3.0-pre14: ammoType drives the client's bullet renderer
      // (fill colour, inner core tint, radius). Null for legacy
      // shape bullets.
      ammoType: b.ammoType || null,
      hp: b.hp, maxHp: b.maxHp,
    }));
    // Static (map) bricks — needed by client to draw damage cracks.
    const staticBricks = [];
    if (this.staticMap) {
      const tiles = this.staticMap.tiles;
      const bhp = this.staticMap.bhp;
      for (let i = 0; i < tiles.length; i++) {
        if (tiles[i] !== 1) continue;
        const tx = i % TILES_X;
        const ty = (i / TILES_X) | 0;
        staticBricks.push({ tx, ty, hp: bhp[i], maxHp: BRICK_HP });
      }
    }
    return {
      op: OP.SNAPSHOT,
      t: Date.now(),
      serverStart: this.startedAt,
      players,
      items,
      walls,
      bullets,
      staticBricks,
      // Phase 4a: new building system (TZ v0.6 §6.1). Serialized
      // additively alongside the legacy `walls` array — clients on
      // v0.1 ignore the new field. Each entry is the wire shape from
      // `serializeBuilding` (id, kind, layer, size, owner, gridX/Y, hp,
      // hpMax, color, buildAt) with hp / hpMax as JSON strings per
      // TZ §11.5.
      //
      // v0.3.0-pre22: legacy mirror of flat + volumetric. Kept for
      // back-compat — old clients that only know the merged array
      // still get a valid view. New `flatBuildings` / `volumetricBuildings`
      // fields below are the source of truth.
      buildings: snapshotBuildings(this),
      // v0.3.0-pre22: layer-split arrays (L2 / L3). Additive on
      // the wire. Pre22 clients ignore the new fields but still see
      // the merged `buildings` above. New clients can choose to
      // render layer-split (the L0 markers — spawn / key_flag — get
      // drawn on the flat layer; walls/doors on the volumetric).
      flatBuildings: snapshotFlatBuildings(this),
      volumetricBuildings: snapshotVolumetricBuildings(this),
      // Phase 8: worms on the map. Each entry is the wire shape from
      // `snapshotWorms` in src/systems/worm_ai.js. Field set is purely
      // additive — old clients ignore the array. PROTOCOL_VERSION stays
      // 1.
      worms: snapshotWorms(this),
      // v0.3.0-pre20: recent broken-brick cells. Each entry is
      // `{tx, ty, x, y, brokenAt}` (oldest first, trimmed to
      // BROKEN_BRICK_MAX by `onBrokenBrick`). Builder bots read
      // this to pick their next target; the client uses it to
      // draw X markers on broken cells. Additive on the wire;
      // pre20 clients ignore the new field. PROTOCOL_VERSION
      // stays 1.
      brokenBricks: (this.brokenBricks || []).slice(),
      // v0.3.0-pre24: ghost-wall memory. Each entry is
      // `{tx, ty, hp, hpMax, owner, builderTier, buildAt, kind}`
      // for a wall that was built (and possibly destroyed). The
      // ghost outlives the wall — builder bots restore from it
      // via `Game.placeBuildingRestored`. Capped at GHOST_WALL_MAX
      // (128) by `recordGhostWall` in src/systems/buildings.js.
      // Additive on the wire — pre24 clients ignore the new field.
      // PROTOCOL_VERSION stays 1.
      ghostWalls: (this.ghostWalls || []).slice(),
      stats: { ...this.stats },
    };
  }

  // ─── Event log (drained per snapshot) ──────────────────────────────
  emitEvent(ev) {
    this.tmpEvents.push({ ...ev, t: Date.now() });
    if (this.tmpEvents.length > 200) this.tmpEvents.shift();
  }
  drainEvents() {
    const e = this.tmpEvents;
    this.tmpEvents = [];
    return e;
  }
}

module.exports = { Game };
