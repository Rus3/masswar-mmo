// MassWar — shared constants (server + client)
// Versioning: bump PROTOCOL_VERSION on any breaking wire-format change.

const PROTOCOL_VERSION = 1;

// ─── World ────────────────────────────────────────────────────────────────
// v0.3.0-pre32: world size 100x in each direction (was 4000x3000 =
// 12 MP, now 400000x300000 = 120 GP). The full pre-rendered static
// map would be 480 GB at 4 bytes/pixel — completely impossible —
// so public/js/world.js pre-renders it in 4096x4096 chunks (16 MB
// each) with an LRU cache (max 32 chunks = ~512 MB). Server-side
// spatial systems still iterate the full tile grid (WORLD_W /
// TILE = 12500 tiles wide), but only entities in/near the camera
// contribute to the wire snapshot (interest management in
// src/systems/interest.js). The corner bases stay at (2, 2),
// (TILES_X-14, 2), etc. — same 12-tile footprint regardless of
// overall map size; players spawn into the same physical corner
// area, then explore outward.
// v0.3.0-pre34: scale back to ×100 (pre32 size) — 4Mx3M was technically
// scalable via sparse Map but UX-wise a 40000×30000 hard-ground area
// already gives a huge playable zone, and the ×1000 version mostly
// added empty sand. The sparse Map architecture stays — it scales to
// any future bump without code changes. WORLD_W/H = 400000 × 300000
// = 120 GP = 12500 × 9375 = 117M cells = 447 MB if it were dense.
// With sparse Map: O(non_zero_cells) ≈ 720 KB regardless.
const WORLD_W = 400000;        // px (pre34: back to pre32 100x total)
const WORLD_H = 300000;        // px
const TILE = 32;               // tile size px
const WALL_TILE = 32;          // wall tile = TILE (square brick)
const TILES_X = Math.floor(WORLD_W / TILE);  // 12500
const TILES_Y = Math.floor(WORLD_H / TILE);  // 9375

// ─── Grid (Phase 1: TZ v0.6 §3.2 + §4.1) ────────────────────────────────
// 1 grid cell = TILE px. Tanks occupy an integer number of cells
// (scout 2×2, light 3×3, medium 4×4, heavy 5×5 — see TANK_TIERS below).
// This is the foundation for grid-snapped movement, building, worms,
// sand, and sharding (Phases 1–10). TILE remains the px-side alias; GRID
// is the semantic name to use in player/world/systems code going forward.
const GRID = TILE;

// ─── Tank Tiers (TZ v0.6 §4.1) ─────────────────────────────────────
// 4 fixed sizes. All tanks start as 'scout' (2×2). Upgrading to light /
// medium / heavy is a Phase 3 mechanic. `range` is the bullet travel
// distance in CELLS at this tier — see `rangeForTier` in src/player.js
// and §4.3 of TZ v0.6. 2×2 → 4 cells, 3×3 → 6, 4×4 → 8, 5×5 → 10.
const TANK_TIERS = {
  // Range in CELLS (32 px each). Phase 5 UX feedback (snap 40): 4 cells
  // for scout (~0.25 s flight at 520 px/s) was way too short — bullets
  // vanished mid-air before they reached a target across a small room.
  // Doubled scout/light, +50% on medium/heavy. Still tier-locked; larger
  // tier still feels meaningfully punchier.
  // v0.3.0-pre14: tripled the per-tier range (8/12/14/16 → 24/36/42/48)
  // per user request «дальность полета пуль увеличь в 3 раза». Effective
  // px: 768/1152/1344/1536. Flight times at 520 px/s: 1.48/2.22/2.58/2.95 s.
  scout:  { size: 2, hp: 100, speed: 1.0,  cost: 0,       range: 24 },
  light:  { size: 3, hp: 200, speed: 0.9,  cost: 10000,   range: 36 },
  medium: { size: 4, hp: 400, speed: 0.7,  cost: 100000,  range: 42 },
  heavy:  { size: 5, hp: 800, speed: 0.5,  cost: 1000000, range: 48 },
};
const DEFAULT_TANK_TIER = 'scout';

// ─── Color Branches (TZ v0.6 §4.2) — 3×3 light tanks only ──────────
// 3 color specialisations applied to the 3×3 light tank tier. Heavy
// (5×5) and medium (4×4) don't branch — `branch` stays `null` and
// multipliers are effectively 1.0. See `BRANCH_DMG_MULT` /
// `BRANCH_RANGE_MULT` below and `damageForTier` / `rangeForTierPx` in
// src/player.js. Scout (2×2) also doesn't branch.
const BRANCH_TYPES = ['green', 'blue', 'red'];
const BRANCH_RESOURCE = { green: 'uranium', blue: 'plutonium', red: 'thorium' };
// Damage / range multipliers applied at fire time. green = balanced
// (1.0/1.0), blue = sniper (0.7 dmg, 1.5 range), red = assault
// (1.5 dmg, 0.7 range). Multipliers for non-light tiers fall back to
// 1.0 in `damageForTier` / `rangeForTierPx`.
const BRANCH_DMG_MULT = { green: 1.0, blue: 0.7, red: 1.5 };
const BRANCH_RANGE_MULT = { green: 1.0, blue: 1.5, red: 0.7 };
// Branch colors (mirror of RESOURCE_COLORS for the body tint when a
// light tank has a branch). Re-used by the client renderer.
const BRANCH_COLORS = { green: '#66bb6a', blue: '#29b6f6', red: '#ff5252' };

// Damage formula (TZ v0.6 §4.3): base 20 + (size × 10). 2×2 → 40,
// 3×3 → 50, 4×4 → 60, 5×5 → 70. Branch multiplier is applied on top
// of the base (only for the 3×3 light tier — see `damageForTier`).
const BULLET_DMG_BASE_TIER = 20;
const BULLET_DMG_PER_SIZE = 10;

// Resource cost per shot (TZ v0.6 §4.3): 1 unit of ANY type. Consumed
// from player.inventory in fixed order (uranium → plutonium → thorium
// — the first non-empty counter that has at least 1 unit). Bots have
// infinite ammo and skip the check (TZ §9.1).
const RESOURCE_PER_SHOT = 1;

// ─── Muzzle position (v0.3.1-pre2) ───────────────────────────────────
// The visible barrel in `public/js/tank.js#drawTanks` is drawn with
//   ctx.fillRect(r * 0.5, -2.5, r * 1.05, 5)
// where `r = p.size * TILE / 2` (= halfSize). The barrel tip is therefore
// at `r * 0.5 + r * 1.05 = r * 1.55` from the tank centre, NOT at
// `r + 6` (the legacy formula that put the muzzle ~11 px inside the
// visible barrel for a scout and made the flash look "stuck in the
// middle of the gun"). Both server (bullet spawn in src/game.js) and
// client (muzzle flash in public/js/main.js) use this constant.
// `MUZZLE_GAP_PX` is the tiny visual offset past the barrel tip so the
// flash centre sits a couple of pixels in front of the barrel, not
// exactly on the line — reads as "just fired" rather than "glued to it".
const BARREL_TIP_FACTOR = 1.55;
const MUZZLE_GAP_PX = 2;

// ─── Server loop ──────────────────────────────────────────────────────────
const TICK_HZ = 30;            // server tick rate
const TICK_MS = 1000 / TICK_HZ;
const SNAPSHOT_HZ = 15;        // state push to clients
const SNAPSHOT_MS = 1000 / SNAPSHOT_HZ;
// v0.3.0-pre24: raised from 100 to 250 so the new bot-tester stress runs
// (100–200 fake players) fit in the cap with headroom for the 3 builder
// bots + the operator themselves. PROTOCOL_VERSION stays 1 (the cap is
// a server-side guard, not a wire-format field). Do NOT raise further
// without re-running the existing stress tests — the cap exists to
// keep per-tick player iteration bounded.
const MAX_PLAYERS = 250;

// ─── Player / Tank ────────────────────────────────────────────────────────
const TANK_W = 28;             // collision box
const TANK_H = 28;
const TANK_RADIUS = 16;        // visual radius
const TANK_BASE_SPEED = 140;   // px/s
// v0.3.0-pre14: global speed multiplier. User feedback "скорость движения
// танка увеличь на 50%" — applied in src/systems/player_motion.js#updatePlayer
// on top of tier speed + water/sand multipliers. Effective speeds:
// scout 210, light 189, medium 147, heavy 105 px/s. PURE scalar — does
// not change TANK_BASE_SPEED (which is referenced in many tests as the
// tier-multiplier reference baseline).
const TANK_SPEED_MULT = 1.5;
const TANK_BODY_TURN_RATE = 0; // not used (tank body = facing from movement)
const TURRET_TURN_RATE = 12;   // rad/s — auto-aims to mouse

const START_MASS = 50;
const START_HP = 100;
const MAX_HP_FROM_MASS = 0.05; // 1 mass = 0.05 hp, capped
const HP_REGEN_PER_SEC = 0.5;  // slow regen

// Mass → size scaling (agar.io style): bigger mass = bigger tank
const MASS_RADIUS_MIN = 14;
const MASS_RADIUS_PER_MASS = 0.06;
const MASS_RADIUS_MAX = 38;
const MASS_SPEED_PENALTY_PER = 0.0005; // -0.05% per mass point above 50

// ─── Combat ───────────────────────────────────────────────────────────────
const BULLET_SPEED = 520;       // px/s
// v0.3.1-pre3 (GLOW sprint, BUG-2026-09-06-05): hard-cap raised from 1400 ms
// to 3000 ms. Heavy tank max range = 48 cells × 32 px = 1536 px / 520 px/s
// ≈ 2954 ms flight time — the old 1400 ms cap killed heavy bullets at
// ~728 px (less than half of their tier range), a clear P1 bug. The
// hard-cap still exists as defence against a misconfigured `rangePx`
// (see src/bullet.js:71 — `b.maxDist` is checked FIRST, BULLET_LIFE_MS
// only kills bullets that would otherwise live forever). 3000 ms gives
// ~46 ms safety margin above heavy's max range and is well below any
// pathological case (e.g. max BULLET_SPEED × 3000 ms ≈ 1.5× heavy range).
const BULLET_LIFE_MS = 3000;
const BULLET_RADIUS = 3;
const FIRE_RATE_HZ = 8;         // shots/s (fast!)
const FIRE_COST_MASS = 1.0;     // mass per shot
const BULLET_DMG_BASE = 12;
const BULLET_DMG_PER_MASS = 0.20; // 0..∞ damage per mass
const BULLET_HP_DEFAULT = 1;       // player-fired bullets: die on first wall hit (no pierce)
const BULLET_HP_SHAPE = 1;         // shape-fired (pentagon/alpha): one-shot, old behaviour

// Recoil (shooter pushed back per shot) + Knockback (victim pushed on hit).
// Server-authoritative positional impulses. PROTOCOL_VERSION=1 unchanged.
const RECOIL_PUSH_PX = 3.5;        // per-shot positional push opposite to turret aim
const KNOCKBACK_PUSH_PX = 2.5;     // per-hit positional push along bullet/mine direction

// ─── Ammo system (v0.3.0-pre14/15/17) ──────────────────────────
// 3 ammo types + a fallback "black" bullet. v0.3.0-pre17 unification:
// the ammo types are NOW the same as the resource types the
// player picks up on the map (U/P/T — uranium/plutonium/thorium).
// The player's `p.inventory` IS the ammo source — there is no
// separate `p.ammo` field. Coin pickups add to inventory; firing
// deducts from it. This is the user's intent: «ресурсы что я
// собираю по карте... это одно и то же [с патронами] должно быть».
//
// Multipliers apply to the per-tier base values (damageForTier,
// rangeForTierPx, FIRE_RATE_HZ). Auto-switch on empty and recover-
// from-black are enforced by Game.resolveAmmoType on every tryFire
// and on every server tick.
const AMMO_TYPES = ['uranium', 'plutonium', 'thorium'];
const AMMO_STATS = {
  // Uranium: cheap default. 3× faster reload than the legacy
  // FIRE_RATE_HZ=8 (=> 24/s effective). 1× range, 1× dmg, 1 per shot.
  uranium:  { fireMult: 3.0,  dmgMult: 1.0,  rangeMult: 1.0, cost: 1, label: 'УРАН',  color: '#66bb6a', radius: 3 },
  // Plutonium: long range. 2× uranium's range, default fire rate,
  // 1× dmg, 1 per shot. Best for sniping.
  plutonium: { fireMult: 1.0,  dmgMult: 1.0,  rangeMult: 2.0, cost: 1, label: 'ПЛУТ', color: '#42a5f5', radius: 3 },
  // Thorium: heavy. 10× rarer (fire rate ÷10), 10× dmg, 3× range.
  // Cost 1 per shot. Rarity is in the initial count + future drop
  // rates (10× less common than uranium/plutonium, per user
  // "их просто будет в 10раз меньше на карте").
  thorium:  { fireMult: 0.1,  dmgMult: 10.0, rangeMult: 3.0, cost: 1, label: 'ТОР',  color: '#ff1744', radius: 4 },
  // Black (fallback when ALL ammo is empty). 3× closer range,
  // 3× slower fire rate, 1× dmg, 0 per shot (free). Visually
  // distinct from the coloured rounds.
  black:    { fireMult: 0.33, dmgMult: 1.0,  rangeMult: 0.33, cost: 0, label: 'ЧЁРН', color: '#9e9e9e', radius: 2 },
};
// Initial ammo on spawn (the player's starting U/P/T inventory).
// Uranium is cheap and abundant; plutonium is moderate; thorium
// is 10× rarer (1 starting shot). Bots skip the cost (TZ v0.6
// §9.1) and fire uranium by default.
const AMMO_INITIAL_INVENTORY = { uranium: 200, plutonium: 30, thorium: 1 };
const AMMO_DEFAULT_TYPE = 'uranium';

// v0.3.1-pre3 (GLOW sprint, REQ-2026-09-06-01): ammo pickups. The amount
// added to `player.inventory[ammoType]` on contact. U/P give 5 — small
// but noticeable (3 fire-rounds); thorium gives 1 (it's the rare
// assault branch, intentionally stingy to keep red ammo a meaningful
// resource rather than a default). Players get a fresh AMMO_INITIAL_INVENTORY
// on spawn; pickups are the mid-game refill.
const AMMO_PICKUP_AMOUNT = { uranium: 5, plutonium: 5, thorium: 1 };
// Weighted random distribution for ammo spawns. U is most common (matches
// AMMO_DEFAULT_TYPE — green is the baseline ammo), P is sniper, T is
// rare assault. Total = 9, so probabilities are ~56% / 33% / 11%.
const AMMO_POOL_WEIGHT_URANIUM = 5;
const AMMO_POOL_WEIGHT_PLUTONIUM = 3;
const AMMO_POOL_WEIGHT_THORIUM = 1;
// Pool target = 30 ammo boxes alive at any time (vs COIN_POOL_TARGET=200
// — ammo is rarer on purpose: finding a red box should feel like an
// event, not background clutter).
const AMMO_POOL_TARGET = 30;
const AMMO_RESPAWN_DELAY_MS = 8000;  // longer than coins (5000) — ammo = find
const AMMO_SPAWN_INTERVAL_MS = 2000; // slower than coins (1000) — same reason

// ─── Walls / Build ────────────────────────────────────────────────────────
const BRICK_HP = 200;      // v0.3.0-pre13: 200 HP/brick so a scout (dmg 40) takes 5 hits to destroy, showing the full crack progression (hairline → medium → vertical → horizontal → gone)
const STEEL_HP = 9999;          // effectively unbreakable
const WALL_PLACE_RANGE = 220;   // max distance from player center
const BUILD_COST_BRICK = 3;
const BUILD_COST_STEEL = 20;
const BUILD_COST_MINE = 12;
const MINE_ARM_MS = 800;        // delay before arming
const MINE_RADIUS_DMG = 80;
const MINE_DMG = 60;

// ─── Building Tiers (Phase 4a: TZ v0.6 §6.1) ──────────────────────────
// Wall `hp_max` depends on the tier of the BUILDER (the tank that placed
// it — stored on the building as `builderTier`). Doors are ×10 the wall
// price but the tier drives the same hp_max as walls for the same builder.
//
// All values are stored as DECIMAL STRINGS in source — the wire format
// (JSON) and the JS runtime use `BigInt()` for arithmetic. See TZ §11.5.
const TANK_TIER_WALL_HPMAX = {
  scout:  '1000',
  light:  '1000',
  medium: '1000000',
  heavy:  '10000000000',  // 10B — requires BigInt on the client for arithmetic
};

// Building-system constants (TZ §6.1). All costs are in `res` (any of
// uranium/plutonium/thorium — see `consumeResourceForShot` for the
// subtraction order U → P → T).
const BUILDING_COST_PER_HP = 10;          // res/HP for walls (TZ §6.1)
const BUILDING_COST_DOOR_MULT = 10;       // doors cost ×10 wall (TZ §6.1)
const MAX_BUILDINGS_PER_PLAYER = 200;     // hard cap per player (Phase 11 cal.)
const BUILDING_PLACE_RANGE_PX = 220;      // mirror of WALL_PLACE_RANGE
const BUILDING_FIXED_COST = {
  spawn: 100,                              // TZ §6.1: 100 res, fixed
  key_flag: 0,                             // auto-create, 0 res
  factory: 1000,                           // TZ §6.1: 1000 res
  // Phase 4b: 5 new building kinds (TZ v0.6 §6.1 — Conveyor/Teleport/
  // Gun/Mine/Bot-Factory). All costs are in res (any of U/P/T).
  conveyor:    50,                          // 1×1, layer 0
  teleport:    200,                         // 1×1, layer 0
  gun:         500,                         // 1×1, layer 1, BigInt hp
  mine:        2000,                        // 2×2, layer 1, BigInt hp
  bot_factory: 10000,                       // 3×3, layer 1
};

// Visual size in cells for each building kind (TZ §6.1).
const BUILDING_SIZE = {
  wall: 1, door: 1, spawn: 1, key_flag: 3, factory: 2,
  conveyor: 1, teleport: 1, gun: 1, mine: 2, bot_factory: 3,
};

// Layer: 0 = flat/walkable, 1 = volumetric/blocking (TZ §6.1).
// v0.3.0-pre22: factory moved from L2 to L3 (now destroyable, real hp).
// Only `factory` changed layer; everything else is unchanged. The
// "build on flat destroys flat" rule (see src/systems/buildings.js)
// applies to L1-on-L0 only; L0-on-L1 and L1-on-L1 both reject with
// `cell-blocked` as before.
const BUILDING_LAYER = {
  wall: 1, door: 1, spawn: 0, key_flag: 0, factory: 1,
  // Phase 4b: conveyor + teleport are flat (you can walk on them);
  // gun + mine + bot-factory are volumetric obstacles like walls/doors.
  conveyor: 0, teleport: 0, gun: 1, mine: 1, bot_factory: 1,
};

// Indestructible HP for layer-0 buildings (they can only be removed by
// being overwritten). hp=1 keeps the BigInt path exercised but means
// "destroyed" can only happen via removeBuilding().
const BUILDING_FLAT_HP = 1;

// v0.3.0-pre22: real HP for the two L3 buildings that used to be
// indestructible in Phase 4a/4b. `factory` (moved from L2 to L3) and
// `bot_factory` now have meaningful HP — bullets can damage them, and
// the owner can repair them via `OP.REPAIR: 15`.
//
// `FACTORY_HP = 500` — same as `GUN_HP` (500). A single scout bullet
//   (dmg 40) needs 13 hits to drop it. The factory is now a real piece
//   of base infrastructure, not a "place once, forget" structure.
// `BOT_FACTORY_HP = 1000` — same as `MINE_HP` (1000). A 5×5 heavy
//   owner can absorb scout bullets and keep spawning bots.
const FACTORY_HP = '500';
const BOT_FACTORY_HP = '1000';

// v0.3.0-pre22: repair cost. 1 res = 1 hp. The cost is paid in the
// same U → P → T cascade as `consumeResourceForShot` and
// `consumeResourcesForBuild`. The constant exists for the client
// (which needs to render the "Repair: 100 res" HUD label) and the
// tests (which assert the cost / hp ratio).
const REPAIR_COST_PER_HP = 1;

// Client-side colour hint per kind (additive — server stores hex, the
// renderer fills the rect with this colour when the snapshot doesn't
// include an explicit `color`).
const BUILDING_COLORS = {
  wall:      '#3a3a3a',   // dark gray
  door:      '#8d6e63',   // brown
  spawn:     '#26c6da',   // cyan
  key_flag:  '#66bb6a',   // green
  factory:   '#ffb300',   // amber/yellow
  // Phase 4b
  conveyor:    '#9e9e9e', // light gray
  teleport:    '#7e57c2', // purple
  gun:         '#ef5350', // red
  mine:        '#ffa726', // orange
  bot_factory: '#26a69a', // teal
};

// ─── Phase 4b: tick-driven buildings ──────────────────────────────────
// All values are server-authoritative and exported so client code / tests
// can mirror them.

// Conveyor: +N cells/sec impulse on a tank whose center sits on the
// conveyor cell. Owner-only behaviour is OPTIONAL for 4b (any player
// gets pushed; we'll add owner-only as a Phase 4c polish).
const CONVEYOR_PUSH_CELLS_PER_SEC = 4;
// Conveyor directions: stored as a string on the building record; the
// tick resolves the string to a (dx, dy) tuple. 'N' = north (vy < 0).
const CONVEYOR_DIRECTIONS = ['N', 'S', 'E', 'W'];

// Teleport: per-player cooldown between uses; combat-lock blocks warp
// for 5 s after the player fired a bullet or took damage.
const TELEPORT_COOLDOWN_MS = 30000;
const TELEPORT_COMBAT_LOCK_MS = 5000;

// Gun: 1×1 turret, range in cells, fire interval ms, bullet damage.
const GUN_RANGE_CELLS = 4;
const GUN_FIRE_INTERVAL_MS = 1000;
const GUN_BULLET_DMG = 20;                  // half a scout bullet (40/2)
const GUN_HP = '500';                       // BigInt string (TZ §11.5)

// Mine: 2×2 resource generator. Income interval and per-tick amount.
const MINE_INCOME_INTERVAL_MS = 60000;      // 1 minute
const MINE_INCOME_AMOUNT = 1;               // 1 res per tick (U → P → T)
const MINE_HP = '1000';                     // BigInt string (TZ §11.5)

// Bot-factory: 3×3 bot spawner. Per-building spawn interval, soft cap
// on live bots per owner (over-cap spawns are rejected + event logged).
const BOT_FACTORY_SPAWN_INTERVAL_MS = 30000; // 30 s
const MAX_BOT_FACTORY_BOTS_PER_OWNER = 10;

// ─── Resources (Phase 2: TZ v0.6 §5.2) ──────────────────────────────────
// Three physical resources drop as coins on the map and are picked up
// into the player's inventory. Vault (the player's per-base stash) is
// defined here for completeness; respawn-on-vault logic is a Phase 6
// feature and the vault stays at zero this phase. Inventory is infinite.
const RESOURCE_TYPES = ['uranium', 'plutonium', 'thorium'];
// Frozen "empty" bag — spread to create a fresh per-type counter object
// without accidentally sharing a reference. Use as `{ ...EMPTY_INVENTORY }`
// (or `{ ...EMPTY_INVENTORY, uranium: 5 }` to seed a non-zero type).
const EMPTY_INVENTORY = Object.freeze({ uranium: 0, plutonium: 0, thorium: 0 });
const RESOURCE_COLORS = {
  uranium: '#66bb6a',     // green
  plutonium: '#29b6f6',   // blue
  thorium: '#ff5252',     // red
};
const RESOURCE_INITIAL = 0;          // per-type starting inventory
const VAULT_INITIAL = 0;             // per-type starting vault

// Coin denominations + visual sizes (px diameter). 4 / 6 / 8 → drawn as
// a circle with radius = size/2 by the client renderer.
const COIN_DENOMS = [1, 10, 100];
const COIN_DENOM_SIZES_PX = { 1: 4, 10: 6, 100: 8 };

// Spawn distribution across denominations (must sum to 1.0): more 1s
// and 10s, fewer 100s. Pick one of {1, 10, 100} uniformly weighted here.
const COIN_DENOM_WEIGHTS = { 1: 0.40, 10: 0.40, 100: 0.20 };

// Pickup geometry. Tank center within this radius of a coin centre →
// coin transfers into inventory and is queued for respawn.
const COIN_PICKUP_RADIUS_PX = 20;

// Pool management: keep `COIN_POOL_TARGET` live coins on the map at all
// times. Picked-up coins respawn after `COIN_RESPAWN_DELAY_MS`; if the
// live count is below target, the system spawns 1 new coin every
// `COIN_SPAWN_INTERVAL_MS` until the pool is full.
const COIN_POOL_TARGET = 200;
const COIN_RESPAWN_DELAY_MS = 5000;
const COIN_SPAWN_INTERVAL_MS = 1000;

// Death drop: 70% of inventory drops as coins on the death tile in a
// 3×3 cell scatter; the remaining 30% goes to the vault (which Phase 6
// will surface as a per-base stash). See TZ §6.3.
const COIN_DEATH_DROP_FRACTION = 0.70;
const COIN_DEATH_DROP_AREA_CELLS = 3;

// ─── Death / Respawn ──────────────────────────────────────────────────────
const KILL_MASS_FRACTION = 0.5; // killer takes 50% of victim's mass
// DEATH_FOOD_SCATTER: legacy 50% drop fraction. Currently unused
// (death drop is disabled in Phase 0). Phase 2 will reuse this for the
// 70/30 split (70% of dropped mass on tile, 30% to vault — see TZ §6.3).
const DEATH_FOOD_SCATTER = 0.5;
const RESPAWN_INVUL_MS = 4000;  // spawn protection
const RESPAWN_MASS = 50;        // respawn mass
// Phase 6 (TZ v0.6 §10.1): respawn timer — fixed 30 s. The killPlayer
// path stamps p.respawnAt = Date.now() + RESPAWN_DELAY_MS; the next
// tick that finds Date.now() >= p.respawnAt calls actualRespawn().
// ─── Phase 8: Worms (TZ v0.6 §9) ──────────────────────────────────────
// Dune-style sand worms. 2-5 per island, spawn only in the OOB desert
// (the sand plane outside the hard-ground zone — see pre14/19 history),
// bullet-hittable (500 HP, see pre19), contact = instant tank death, and
// a periodic 30k resource drop while they've actually been killing
// (5-minute cooldown per worm). HP is a regular Number (500 fits well
// under 2^53 — we keep it as Number rather than BigInt because the worm
// is a single mobile entity and the design budget for it stays small).
// v0.3.0-pre19: dropped the pre8 "IMMORTAL" autonomous decision — worms
// now take bullet damage, drop a 5k coin pile on death, and a player
// kill increments game.stats.kills (bot / shape-bullet kills are also
// counted as long as b.owner is a player id in game.players).
const WORM_COUNT_MIN = 2;
const WORM_COUNT_MAX = 5;
const WORM_COUNT_DEFAULT = 3;
const WORM_HP = 500;
const WORM_SIZE_CELLS = 4;            // 4×4 cell footprint, scout-sized
const WORM_RADIUS_PX = (WORM_SIZE_CELLS * TILE) / 2;  // 64 px
// v0.3.0-pre19: bullet-vs-worm collision radius. Mirrors the head
// visual radius in the client renderer (headR = WORM_SIZE_CELLS * TILE
// * 0.55). Used by bulletsVsWorms in src/systems/combat.js.
const WORM_HIT_RADIUS_PX = WORM_SIZE_CELLS * TILE * 0.55;
const WORM_SPEED_CELLS_PER_SEC = 4;
const WORM_DETECTION_RADIUS_CELLS = 15;
const WORM_TARGET_SWITCH_INTERVAL_MS = 500;
const WORM_DROP_AMOUNT = 30000;       // 5-min active-worm drop
const WORM_DROP_COOLDOWN_MS = 5 * 60 * 1000;  // 5 minutes
// v0.3.0-pre19: smaller loot pile dropped on worm death. Half of
// WORM_DROP_AMOUNT — a killable worm is more frequent than a
// 5-min active cycle, so each payout is smaller.
const WORM_DEATH_DROP = 5000;
// Sand tile id (Phase 8). NOTE: the TZ v0.6 §3.4 table says sand=tile 2,
// but the v0.3.0 procedural map predates sand and uses 1=brick/2=steel/
// 3=water/4=tree. The 99%-sand / 1%-ground map regen is a Phase 11 task
// (and will require a wholesale tile-code refactor). For Phase 8 we
// INTRODUCE sand as a new tile id (=5) and convert ~50% of the current
// "empty" cells to sand; the rest stay "empty" (ground). Documented as
// an autonomous decision in src/worm.js and CHANGELOG v0.3.0-pre8.
const TILE_SAND = 5;
// v0.3.0-pre27: start-zone hard-ground carve. SAND_FRACTION controls
// how much of the in-map "empty" (tile=0) cells get converted to sand
// by the applySandLayer pass. 0 = no sand on the visible map at all
// (whole map is flat hard ground, worms only spawn in the OOB desert);
// 0.5 = the historical ~50% desert mix; 1 = fully cover every empty
// cell with sand. User feedback «стартовая локация — там должна быть
// твердая земля на уровне 0, а не песок» → dropped the in-map sand
// pool to 0.0; worms still spawn in the infinite OOB sand plane
// (see isSandCell OOB = true + pickRandomSandCell outsideOnly=true).
const SAND_FRACTION = 0.0;

const RESPAWN_DELAY_MS = 30000;
// Phase 6 (§10.3): vault → inventory transfer rates by spawn tier.
// spawn=1.0, factory=0.5, random=0.1. The value is applied per
// resource type with a per-type floor (no fractional coins).
const VAULT_TRANSFER_RATES = { spawn: 1.0, factory: 0.5, random: 0.1 };
// Random-cell search budget for the "no Spawn, no Factory" fallback
// in pickSpawnLocation. 200 attempts is enough to reliably hit a
// walkable cell on the 125×93 seed=42 map (the map is dense with
// scattered brick but a 2×2 footprint fits in plenty of empty cells).
const RESPAWN_RANDOM_MAX_ATTEMPTS = 200;

// ─── Reconnect slot ──────────────────────────────────────────────────────
const RECONNECT_GRACE_MS = 30000;      // how long a disconnected player slot is kept
const PID_MAX_LEN = 32;                // max length of persistent client id
const PID_REGEX = /^[A-Za-z0-9-]{1,32}$/; // allowed characters in pid

// ─── Net protocol (opcodes) ───────────────────────────────────────────────
const OP = {
  // server → client
  WELCOME: 1,        // server snapshot at join: my_id, world, players[], server_time
  SNAPSHOT: 2,       // periodic state
  EVENT: 3,          // kill, item, chat
  PING: 4,           // server time echo
  // client → server
  INPUT: 10,         // move + aim + fire + build
  CHAT: 11,
  RESPAWN: 12,
  PONG: 13,
  // v0.3.0-pre21: manual tank upgrade (tier + branch). Wire shape:
  //   { op: 14, kind: 'tier',   to?: 'light' | 'medium' | 'heavy' }
  //   { op: 14, kind: 'branch', to: 'green' | 'blue' | 'red' }
  // Additive on the wire — old clients ignore the opcode, old
  // servers reject unknown opcodes. PROTOCOL_VERSION stays 1.
  UPGRADE: 14,
  // v0.3.0-pre22: building repair (L3 volumetric only, owner only).
  // Wire shape:
  //   { op: 15, buildingId: <string|number>, hpDelta: <positive-int> }
  // The owner of the building spends `hpDelta` resources from inventory
  // (U → P → T cascade) at 1 res = 1 hp. Only the owner can repair; flat
  // (L2) buildings are rejected. Emits `EV.BUILDING_REPAIR` on success.
  // Additive on the wire — old clients ignore the opcode, old servers
  // reject unknown opcodes. PROTOCOL_VERSION stays 1.
  REPAIR: 15,
  // v0.3.0-pre26: explicit corner selection (TZ §3.5.3). The client
  // shows a corner-selection modal on first connect (or whenever the
  // localStorage flag is missing). The chosen corner is sent as:
  //   { op: 16, corner: 0..3 }
  // The server calls `Game.setPlayerCorner(player, corner)` which
  // (re-)initialises the chromodynamics fields (chosenCorner,
  // colorAngle, crystals, colorSx/Sy/TotalMass) and snaps the player
  // to the corner's spawn cell. Additive on the wire — old clients
  // ignore the opcode, old servers reject unknown opcodes.
  // PROTOCOL_VERSION stays 1.
  JOIN_CORNER: 16,
};

// v0.3.0-pre21: highest tier a bot is allowed to reach. Bots
// auto-upgrade from scout → light on first 10 000 of any resource
// (TZ §5.2) and STOP there — they never reach medium/heavy. The
// constant is exported so `src/systems/items.js#tickPickups` can
// pass it as `botCap` into `tryAutoUpgrade` and so
// `Game.tryManualUpgrade` can reject a bot's manual upgrade at
// `idx >= order.indexOf(BOT_MAX_TIER)`. Players have no cap.
const BOT_MAX_TIER = 'light';

// Event sub-types
const EV = {
  KILL: 'kill',
  HIT: 'hit',
  PICKUP: 'pickup',
  POWERUP: 'powerup',
  PLACE: 'place',
  DAMAGE: 'damage',
  CHAT: 'chat',
  // Phase 3: tank tier upgrade (scout→light, light→medium, …). Emitted
  // from `tryAutoUpgrade` in src/player.js. Carries `from`, `to` and
  // (for scout→light) the randomly-selected `branch`.
  UPGRADE: 'upgrade',
  // Phase 4a: building-system events. PLACE_BUILDING fires on a successful
  // `placeBuilding`; BUILDING_DAMAGE fires on each bullet hit on a
  // BigInt-hp building; BUILDING_DESTROY fires when hp reaches 0.
  PLACE_BUILDING: 'place_building',
  BUILDING_DAMAGE: 'building_damage',
  BUILDING_DESTROY: 'building_destroy',
  // Phase 4b: tick-driven building events. TELEPORT fires on a successful
  // warp; RESOURCE_GENERATED on each mine tick; BOT_SPAWN on each factory
  // tick. All carry enough metadata for the client HUD to log them.
  TELEPORT: 'teleport',
  RESOURCE_GENERATED: 'resource_generated',
  BOT_SPAWN: 'bot_spawn',
  // Phase 8: worm ate a tank (Dune-style contact kill). Carries wormId
  // + victimId + the drop location so the client can flash a "consumed"
  // particle + log the kill in the HUD. The coin items themselves
  // arrive in the regular items[] snapshot — this event is purely a
  // notification so the client doesn't have to diff the items array.
  WORM_KILL: 'worm_kill',
  // v0.3.0-pre19: bullet hit a worm (no kill yet). Carries wormId +
  // by (the bullet's owner) + dmg. Emitted on every hit so the client
  // can flash the worm's HP bar / play a hit SFX. The HP drop itself
  // is observable on the next snapshot via the worms[] array.
  WORM_DAMAGE: 'worm_damage',
  // v0.3.0-pre19: worm was killed (HP <= 0). Separate from WORM_KILL
  // which is "worm killed a tank" — the kind/fields are different
  // (WORM_DEATH carries killerId, WORM_KILL carries victimId). Both
  // are wire-compatible add-ons: pre19 clients see the new event type
  // and ignore it; pre18 clients see no WORM_DAMAGE flash but the HP
  // drop is still visible in the snapshot.
  WORM_DEATH: 'worm_death',
  // v0.3.0-pre20: a static-map brick (tile=1) was destroyed. Emitted
  // from `bulletsVsWalls` when `damageTile` returns broken=true.
  // Carries the cell coords (`tx`, `ty`) + the pixel impact (`x`,
  // `y`) so builder bots can navigate to the cell. The event is
  // additive on the wire; pre20 clients ignore the new type but
  // still see the existing `damage` event (which now also carries
  // `tx`/`ty` for free — the additional fields are extra JSON keys
  // on an existing event).
  BROKEN_BRICK: 'broken_brick',
  // v0.3.0-pre21: manual tank upgrade. Carries `kind` ('tier' |
  // 'branch'), `from` (the previous tier/branch), `to` (the new one),
  // and (for tier) the resolved `branch`. The event reuses the
  // existing `EV.UPGRADE` discriminator — clients that ignored it
  // (pre20 and older) still ignore the new payload. Additive.
  // The wire format is the same as the auto-upgrade emit; manual
  // upgrades add `kind: 'manual'` so the client can play a different
  // SFX / log "Player upgraded to LIGHT" with a [manual] tag.
  // v0.3.0-pre22: building repair. Emitted on each successful repair
  // tick from `repairBuilding` in src/systems/buildings.js. Carries
  // `id`, `kind`, `owner`, `hpBefore` / `hpAfter` (strings — BigInt
  // wire format), `hpDelta` (the actually-applied delta — may be less
  // than the requested amount if the building was almost full), and
  // `costPaid` (the {uranium, plutonium, thorium} breakdown actually
  // deducted from the inventory). Additive — pre22 clients see the
  // new event type and ignore it. PROTOCOL_VERSION stays 1.
  BUILDING_REPAIR: 'building_repair',
  // v0.3.0-pre22: a flat (L2) building was destroyed by a volumetric
  // (L3) building being placed on top of it. Emitted from
  // `placeBuilding` in src/systems/buildings.js when a wall/door/gun/
  // mine/bot_factory/factory placement overwrites a spawn/key_flag/
  // conveyor/teleport at the same cell. Carries `id` + `kind` of the
  // removed flat, `gridX` / `gridY` (where the new volumetric landed),
  // and `by` (the player that triggered the overwrite). Additive.
  FLAT_DESTROYED: 'flat_destroyed',
  // v0.3.0-pre24: a wall was re-created on a cell that had a "ghost"
  // wall record (game.ghostWalls). Emitted by `placeBuildingRestored`
  // in src/game.js when a builder bot re-places a wall at the hp
  // recorded in the ghost. Carries `id` (the new building's id), the
  // `gridX` / `gridY`, the restored `hp` and `hpMax` (BigInt strings),
  // and `by` (the player / bot that triggered the restore). Additive
  // on the wire — pre24 clients see the new event type and ignore it.
  // PROTOCOL_VERSION stays 1.
  BUILDING_RESTORE: 'building_restore',
  // v0.3.0-pre25: chromodynamics events. RESPAWN is re-emitted with
  // the corner id + the reset θ_tank / inventory info; CORNER_CHOSEN
  // fires once on first addPlayer with the chosen corner id. Both
  // are additive on the wire. PROTOCOL_VERSION stays 1.
  RESPAWN: 'respawn',
  CORNER_CHOSEN: 'corner_chosen',
};

// ─── Phase 8: Worms (additive) ────────────────────────────────────────
const WORM_DAMAGE_SOURCE = 'worm';   // death reason stamp for killPlayer

// ─── Phase 9: Sand effects (TZ v0.6 §8.1, additive) ─────────────────
// Per-tier sand speed multiplier. scout/light glide over sand at 100%
// (no penalty); medium slows to 50%; heavy at 20% (barely crawls).
const SAND_SPEED_MULT = { scout: 1.0, light: 1.0, medium: 0.5, heavy: 0.2 };

// Per-tier sand DOT (HP lost per second while standing on sand).
// scout/light are immune (0); medium loses 5 HP/s; heavy loses 20 HP/s.
const SAND_DOT_PER_SEC = { scout: 0, light: 0, medium: 5, heavy: 20 };

// Death reason stamped on a player when sand DOT drains them to 0 HP.
// Per TZ §8: "при критическом уроне танк «тонет»" — no inventory drop
// (we bypass Game.killPlayer's 70/30 split, like the worm-kill path).
const SAND_DAMAGE_SOURCE = 'sand';

// ─── v0.3.0-pre20: builder bot + broken-brick memory ──────────────────
// 6th bot type ("builder"). Responsibility: rush to any cell the
// server records as recently destroyed (game.brokenBricks[]) and
// place a wall (BUILD.WALL_NEW) on it. Memory retires after
// BROKEN_BRICK_MEMORY_MS. All constants in this block are
// ADDITIVE — PROTOCOL_VERSION stays 1; the bot is a player record
// (rides `players[]` in the snapshot), the event is a new EV type,
// and `tx/ty` is a new optional field on the existing EV.DAMAGE.
const BUILDER_BOT_HP = 300;
const BUILDER_BOT_SPEED = 90;  // px/s (slower than scout's 210; gives scouts a chase chance)
const BUILDER_BOT_DETECT_RADIUS_CELLS = 8;       // sees broken cells within 8 cells
const BUILDER_BOT_BUILD_INTERVAL_MS = 4000;     // 4 s between build attempts
const BUILDER_BOT_SCAN_RADIUS_CELLS = 15;        // for "where to build"
const BUILDER_BOT_TARGET_RADIUS_CELLS = 5;       // arrived if within 5 cells
const BROKEN_BRICK_MEMORY_MS = 30 * 60 * 1000;   // 30 min retention
const BROKEN_BRICK_MAX = 64;                     // cap game.brokenBricks length
const BUILDER_BOT_INITIAL_COUNT = 3;             // spawned at game init
const BUILDER_BOT_RESPAWN_COOLDOWN_MS = 60 * 1000; // 60 s after death
// New bot type — appended to BOT_TYPES (the runtime array is in
// src/ai/bot_ai.js:63, not here). Exported as a string so tests and
// the client can reference the canonical name.
const BOT_TYPE_BUILDER = 'builder';
// v0.3.0-pre24: 7th bot type — "tester". Visually identical to a
// human player (random `color` from makePlayer's COLORS[], `name =
// "Player<i>"`, no B-badge, no orange override). AI = hybrid
// fighter (when a target is in range) + scout-patrol (when idle).
// Used by the stress-test runner (`tests/stress_bots.js`) to flood
// the world with 100-200 fake players that ride and shoot — letting
// us observe how the map (walls, builders, players) holds up under
// load. Spawned via `Game.spawnTesterBots(count)` (env-driven via
// MASSWAR_TESTER_BOTS, default 0). Additive — the new botType value
// is added to the runtime BOT_TYPES array in src/ai/bot_ai.js; the
// client renders it the same as a human (no special badge — see the
// "tank.js only checks BOT_TYPE_BUILDER" comment there).
const BOT_TYPE_TESTER = 'tester';
// v0.3.0-pre24: ghost-wall memory cap. When a wall is built, a
// "ghost" record is appended to `game.ghostWalls[]` carrying the
// hp at construction. The ghost outlives the wall (until a new
// wall or L2 flat is built on the same cell, or until the cap
// forces the oldest out). 128 is enough to cover ~2× a heavy
// builder bot's working set at GHOST_WALL_MAX=64; keeping it
// bounded keeps the snapshot wire size predictable.
const GHOST_WALL_MAX = 128;
// v0.3.0-pre24: default tester-bot count. 0 by default so a normal
// run is unchanged; the stress test enables spawning via
// `MASSWAR_TESTER_BOTS=N` env var. The new `Game.spawnTesterBots`
// method is the explicit entry point (not invoked at init unless
// the env says so).
const TESTER_BOT_DEFAULT_COUNT = 0;

// ─── v0.3.0-pre25: Tank Chromodynamics v0.7 (TZ §3.5, §4, §5, §6) ─
//
// 4 fixed corner spawns. Each corner has a base angle (0/120/180/240
// degrees) and a position in the map. The constant array is the
// canonical source of truth — the `Game.addPlayer` and `actualRespawn`
// paths read from this table to compute `p.chosenCorner` and
// `p.colorAngle`. TILE_SAND_LOCAL is a copy of TILE_SAND for module-
// local use (avoids a circular naming collision with the
// applySandLayer helper in world.js).
const TILE_SAND_LOCAL = TILE_SAND;
const COLOR_CORNERS = [
  { id: 0, name: 'red',   angleDeg:   0, pos: { x: 0,           y: 0           } },
  { id: 1, name: 'green', angleDeg: 120, pos: { x: TILES_X - 1, y: 0           } },
  { id: 2, name: 'blue',  angleDeg: 240, pos: { x: 0,           y: TILES_Y - 1 } },
  { id: 3, name: 'cyan',  angleDeg: 180, pos: { x: TILES_X - 1, y: TILES_Y - 1 } },
];
const COLOR_CORNER_ANGLES = [0, 120, 240, 180];   // by cornerId
// Three chromodynamics "base" colors (radians). R=0°, G=120°, B=240°.
// Used by splitCrystalByColor (player.js) and the death-drop
// logic in game.js#killPlayer. Kept here so both call sites use
// the same canonical values.
const COLOR_BASES_RAD = [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3];
// M_tank: mass threshold for tank color inertia (TZ §4.3). The
// vector θ_tank only shifts when a new color has at least M_tank
// mass in inventory. scout=0 (instant), light=10k, medium=100k,
// heavy=1M. Pre-filled wall/building costs and pickup values use
// these as the canonical reference (TANK_TIERS.<tier>.cost is the
// UPGRADE cost, NOT the same as M_tank).
const M_TANK_BY_SIZE = { scout: 0, light: 10000, medium: 100000, heavy: 1000000 };
// Per-tier evolution cost (TZ §4.4). Mirrors TANK_TIERS.<tier>.cost
// for clarity in the chromodynamics path. scout (the starting
// size) is excluded — no evolution cost.
const TIER_EVOLUTION_COST = { light: 10000, medium: 1000000, heavy: 10000000 };
// Corner-spawn wall params (TZ §3.5.2). Walls form a "ring" around
// the corner spawn point. 1M HP each — destructible by a long raid
// but not by a single scout. systemWall:true flag is the
// indestructibility marker.
const SPAWN_WALL_HP = 1_000_000;
const SPAWN_WALL_COUNT_PER_CORNER_BASE = 12;
const SPAWN_WALL_COUNT_PER_PLAYER = 4;
// Central outposts (TZ §3.5.4). 3 yellow (60°) + 3 purple (300°)
// 1M-HP walls, randomly placed in the central 30-50 cell ring.
const CENTRAL_OUTPOST_HP = 1_000_000;
const CENTRAL_OUTPOST_COUNT = 3;
// Crystal pickup threshold (TZ §4.2). |Δθ| ≤ 120° → safe split
// into 3 components. |Δθ| > 120° → toxic damage.
const COLOR_THRESHOLD_DEG = 120;
// Starting crystals (TZ §3.5.3 + §3.5.7). First spawn: 100 000.
// Respawn in field (50% penalty): 50 000.
const PLAYER_STARTING_CRYSTALS = 100_000;
const PLAYER_RESPAWN_PENALTY = 50_000;
// Bot starting crystals (TZ §4.9). 10 000 of owner color.
const BOT_STARTING_CRYSTALS = 10_000;
// Death drop (TZ §5.4). 10-20 piles.
const DEATH_DROP_COUNT_MIN = 10;
const DEATH_DROP_COUNT_MAX = 20;
// Mine escalating drops (TZ §5.2.1). Thresholds: 10k/100k/1M/10M.
const MINE_DROP_INTERVAL_MS = 60_000;
const MINE_ESCALATION_THRESHOLDS = [
  { mass: 10_000_000, kind: 'glowing_cube' },
  { mass: 1_000_000,  kind: 'sphere'      },
  { mass:   100_000,  kind: 'diamond'     },
  { mass:    10_000,  kind: 'ingot'       },
];
// Color pickup damage (TZ §4.2 — Variant B). 1 unit crystal = 1 unit
// damage (the full crystal mass is toxic).
const COLOR_PICKUP_DAMAGE_MULT = 1;
// Angular epsilon (radians) for split-by-color protection against
// division by zero (~0.1°). Used in `splitCrystalByColor` below.
const CRYSTAL_ANGULAR_EPSILON = 0.0017;
// Wall repair (TZ §6.2). 1 resource per +1 hp_max.
const WALL_REPAIR_HPMAX_COST_PER_UNIT = 1;
// Wall damage multiplier when color doesn't match (TZ §7.1).
// 1.0 = full damage; could be raised for stronger feedback.
const NO_COLOR_MATCH_DAMAGE_PCT = 1.0;

// Input flags (bitmask)
const INPUT = {
  UP: 1,
  DOWN: 2,
  LEFT: 4,
  RIGHT: 8,
  FIRE: 16,
  BUILD: 32,    // placing wall (mouse held in build mode)
  PLACE_MINE: 64,
  AUTO_FIRE: 128,  // diep.io-style: client toggles, server fires on its own cooldown
};

// Build modes
// Phase 4a: new building kinds 4..8 are additive (legacy 1..3 still work
// for clients on the v0.1 wire). Server routes modes 4..8 to the new
// `placeBuilding` system; modes 1..3 still go through the old
// `placeWall` path.
const BUILD = {
  DRIVE: 0,
  WALL_BRICK: 1,
  WALL_STEEL: 2,
  MINE: 3,
  // Phase 4a: TZ v0.6 §6.1 — new buildable kinds
  WALL_NEW: 4,    // BigInt hp_max, cost = 10 res/HP
  DOOR: 5,        // BigInt hp_max, cost = 100 res/HP (×10 wall)
  SPAWN: 6,       // unique per player, 100 res
  KEY_FLAG: 7,    // unique per player, auto-create (0 res)
  FACTORY: 8,     // 2×2, 1000 res, multi
  // Phase 4b: 5 tick-driven building kinds (TZ v0.6 §6.1).
  CONVEYOR: 9,    // 1×1, layer 0, 50 res
  TELEPORT: 10,   // 1×1, layer 0, 200 res
  GUN: 11,        // 1×1, layer 1, 500 res, BigInt hp=500
  MINE_NEW: 12,   // 2×2, layer 1, 2000 res, BigInt hp=1000 (resource gen)
  BOT_FACTORY: 13,// 3×3, layer 1, 10000 res (scout spawner)
};

module.exports = {
  PROTOCOL_VERSION,
  WORLD_W, WORLD_H, TILE, GRID, WALL_TILE, TILES_X, TILES_Y,
  TANK_TIERS, DEFAULT_TANK_TIER,
  BRANCH_TYPES, BRANCH_RESOURCE, BRANCH_DMG_MULT, BRANCH_RANGE_MULT, BRANCH_COLORS,
  BULLET_DMG_BASE_TIER, BULLET_DMG_PER_SIZE, RESOURCE_PER_SHOT,
  // v0.3.1-pre2: shared muzzle position math. See comment block above
  // the const definitions; server (src/game.js) and client
  // (public/js/main.js) both use these so the bullet and the flash
  // come out of the same world coord, at the visible barrel tip.
  BARREL_TIP_FACTOR, MUZZLE_GAP_PX,
  TICK_HZ, TICK_MS, SNAPSHOT_HZ, SNAPSHOT_MS, MAX_PLAYERS,
  TANK_W, TANK_H, TANK_RADIUS, TANK_BASE_SPEED, TANK_SPEED_MULT, TURRET_TURN_RATE,
  START_MASS, START_HP, MAX_HP_FROM_MASS, HP_REGEN_PER_SEC,
  MASS_RADIUS_MIN, MASS_RADIUS_PER_MASS, MASS_RADIUS_MAX, MASS_SPEED_PENALTY_PER,
  BULLET_SPEED, BULLET_LIFE_MS, BULLET_RADIUS, FIRE_RATE_HZ, FIRE_COST_MASS,
  BULLET_DMG_BASE, BULLET_DMG_PER_MASS, BULLET_HP_DEFAULT, BULLET_HP_SHAPE,
  RECOIL_PUSH_PX, KNOCKBACK_PUSH_PX,
  AMMO_TYPES, AMMO_STATS, AMMO_INITIAL_INVENTORY, AMMO_DEFAULT_TYPE,
  AMMO_PICKUP_AMOUNT, AMMO_POOL_WEIGHT_URANIUM, AMMO_POOL_WEIGHT_PLUTONIUM, AMMO_POOL_WEIGHT_THORIUM,
  AMMO_POOL_TARGET, AMMO_RESPAWN_DELAY_MS, AMMO_SPAWN_INTERVAL_MS,
  BRICK_HP, STEEL_HP, WALL_PLACE_RANGE, BUILD_COST_BRICK, BUILD_COST_STEEL,
  BUILD_COST_MINE, MINE_ARM_MS, MINE_RADIUS_DMG, MINE_DMG,
  // Phase 4a (additive — exports for the new building system)
  TANK_TIER_WALL_HPMAX,
  BUILDING_COST_PER_HP, BUILDING_COST_DOOR_MULT,
  MAX_BUILDINGS_PER_PLAYER, BUILDING_PLACE_RANGE_PX,
  BUILDING_FIXED_COST, BUILDING_SIZE, BUILDING_LAYER, BUILDING_FLAT_HP,
  BUILDING_COLORS,
  // v0.3.0-pre22 (additive — real HP for factory + bot_factory +
  // repair cost). Pre22 clients ignore the new exports; pre22 servers
  // reject unknown opcodes, so the new `OP.REPAIR` is a clean add.
  FACTORY_HP, BOT_FACTORY_HP, REPAIR_COST_PER_HP,
  // Phase 4b (additive — tick-driven building constants)
  CONVEYOR_PUSH_CELLS_PER_SEC, CONVEYOR_DIRECTIONS,
  TELEPORT_COOLDOWN_MS, TELEPORT_COMBAT_LOCK_MS,
  GUN_RANGE_CELLS, GUN_FIRE_INTERVAL_MS, GUN_BULLET_DMG, GUN_HP,
  MINE_INCOME_INTERVAL_MS, MINE_INCOME_AMOUNT, MINE_HP,
  BOT_FACTORY_SPAWN_INTERVAL_MS, MAX_BOT_FACTORY_BOTS_PER_OWNER,
  KILL_MASS_FRACTION, DEATH_FOOD_SCATTER, RESPAWN_INVUL_MS, RESPAWN_MASS,
  // Phase 6 (additive — death & respawn)
  RESPAWN_DELAY_MS, VAULT_TRANSFER_RATES, RESPAWN_RANDOM_MAX_ATTEMPTS,
  RECONNECT_GRACE_MS, PID_MAX_LEN, PID_REGEX,
  RESOURCE_TYPES, EMPTY_INVENTORY, RESOURCE_COLORS, RESOURCE_INITIAL, VAULT_INITIAL,
  COIN_DENOMS, COIN_DENOM_SIZES_PX, COIN_DENOM_WEIGHTS, COIN_PICKUP_RADIUS_PX,
  COIN_POOL_TARGET, COIN_RESPAWN_DELAY_MS, COIN_SPAWN_INTERVAL_MS,
  COIN_DEATH_DROP_FRACTION, COIN_DEATH_DROP_AREA_CELLS,
  // Phase 8 (additive — worms)
  WORM_COUNT_MIN, WORM_COUNT_MAX, WORM_COUNT_DEFAULT, WORM_HP,
  WORM_SIZE_CELLS, WORM_RADIUS_PX, WORM_HIT_RADIUS_PX,
  WORM_SPEED_CELLS_PER_SEC, WORM_DETECTION_RADIUS_CELLS,
  WORM_TARGET_SWITCH_INTERVAL_MS, WORM_DROP_AMOUNT, WORM_DROP_COOLDOWN_MS,
  WORM_DEATH_DROP,
  TILE_SAND, SAND_FRACTION, WORM_DAMAGE_SOURCE,
  // Phase 9 (additive — sand speed penalty + sand DOT)
  SAND_SPEED_MULT, SAND_DOT_PER_SEC, SAND_DAMAGE_SOURCE,
  // v0.3.0-pre20 (additive — 6th bot type + broken-brick memory)
  BUILDER_BOT_HP, BUILDER_BOT_SPEED,
  BUILDER_BOT_DETECT_RADIUS_CELLS, BUILDER_BOT_BUILD_INTERVAL_MS,
  BUILDER_BOT_SCAN_RADIUS_CELLS, BUILDER_BOT_TARGET_RADIUS_CELLS,
  BROKEN_BRICK_MEMORY_MS, BROKEN_BRICK_MAX,
  BUILDER_BOT_INITIAL_COUNT, BUILDER_BOT_RESPAWN_COOLDOWN_MS,
  BOT_TYPE_BUILDER,
  // v0.3.0-pre24 (additive — 7th bot type 'tester' + ghost-wall memory)
  BOT_TYPE_TESTER, GHOST_WALL_MAX, TESTER_BOT_DEFAULT_COUNT,
  BOT_MAX_TIER,
  // v0.3.0-pre25 (additive — chromodynamics v0.7: 4 corner spawns +
  // continuous color circle + mine escalating + death drop 10-20)
  TILE_SAND_LOCAL, COLOR_CORNERS, COLOR_CORNER_ANGLES, COLOR_BASES_RAD,
  M_TANK_BY_SIZE, TIER_EVOLUTION_COST,
  SPAWN_WALL_HP, SPAWN_WALL_COUNT_PER_CORNER_BASE, SPAWN_WALL_COUNT_PER_PLAYER,
  CENTRAL_OUTPOST_HP, CENTRAL_OUTPOST_COUNT,
  COLOR_THRESHOLD_DEG,
  PLAYER_STARTING_CRYSTALS, PLAYER_RESPAWN_PENALTY, BOT_STARTING_CRYSTALS,
  DEATH_DROP_COUNT_MIN, DEATH_DROP_COUNT_MAX,
  MINE_DROP_INTERVAL_MS, MINE_ESCALATION_THRESHOLDS,
  COLOR_PICKUP_DAMAGE_MULT, CRYSTAL_ANGULAR_EPSILON,
  WALL_REPAIR_HPMAX_COST_PER_UNIT, NO_COLOR_MATCH_DAMAGE_PCT,
  OP, EV, INPUT, BUILD,
};
