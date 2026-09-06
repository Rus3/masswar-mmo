// MassWar — client-side constants (mirror of server)
// Phase 1: TILE/GRID added so the client renderer can derive a tank's
// pixel radius from the server-supplied `size` field (cells per side).
export const TILE = 32;
export const GRID = TILE;
export const OP = {
  WELCOME: 1, SNAPSHOT: 2, EVENT: 3, PING: 4,
  INPUT: 10, CHAT: 11, RESPAWN: 12, PONG: 13,
  // v0.3.0-pre21: manual tank upgrade. Two sub-modes selected via
  // `kind` on the wire ('tier' | 'branch'). See src/net.js for the
  // server-side handler. The client sends this from main.js on the
  // U (upgrade tier) and B (cycle branch) keys.
  UPGRADE: 14,
  // v0.3.0-pre22: building repair. Wire shape:
  //   { op: 15, buildingId: <id>, hpDelta: <positive-int> }
  // Sends an L3 (volumetric) building's id and the amount of hp
  // to restore. The server deducts the equivalent res from the
  // player's inventory (1 res = 1 hp, U → P → T cascade) and
  // emits EV.BUILDING_REPAIR on success. The client triggers this
  // from the R key when a hovered building is selected.
  REPAIR: 15,
  // v0.3.0-pre26: explicit corner selection. Wire shape:
  //   { op: 16, corner: 0..3 }
  // Sent when the player clicks a corner button in the
  // `#corner-modal` modal. The server calls
  // `Game.setPlayerCorner(player, corner)` which (re-)initialises
  // the chromodynamics fields. PROTOCOL_VERSION stays 1.
  JOIN_CORNER: 16,
};

// v0.3.0-pre21: highest tier a bot is allowed to reach (TZ §5.2).
// Bots cap at 3×3 / light. Mirror of src/constants.js — the client
// uses this only for the HUD label "Max tier (bot)" if we ever
// surface a per-player bot indicator; the actual gate is server-side.
export const BOT_MAX_TIER = 'light';

// v0.3.0-pre21: short tier code used by the HUD badge (S/L/M/H) and
// the tank renderer. The client draws a single-letter label on the
// tank's turret base so the player can see the tier at a glance.
export const TIER_BADGE = { scout: 'S', light: 'L', medium: 'M', heavy: 'H' };
export const EV = {
  KILL: 'kill', HIT: 'hit', PICKUP: 'pickup', POWERUP: 'powerup',
  PLACE: 'place', DAMAGE: 'damage', CHAT: 'chat',
  // Phase 4a: new building-system event types.
  PLACE_BUILDING: 'place_building',
  BUILDING_DAMAGE: 'building_damage',
  BUILDING_DESTROY: 'building_destroy',
  // Phase 4b: tick-driven building event types.
  TELEPORT: 'teleport',
  RESOURCE_GENERATED: 'resource_generated',
  BOT_SPAWN: 'bot_spawn',
  // Phase 8: worm events.
  //   WORM_KILL — worm ate a tank (contact kill). Carries wormId +
  //     victimId; kind = 'kill' or 'drop' (drop = the 5-min active-
  //     worm cycle emitted a 30k coin pile).
  //   WORM_DAMAGE — v0.3.0-pre19: bullet hit a worm (no kill). Drives
  //     the HP-bar flash on the client.
  //   WORM_DEATH — v0.3.0-pre19: worm was killed (HP <= 0). Carries
  //     wormId + killerId.
  WORM_KILL: 'worm_kill',
  WORM_DAMAGE: 'worm_damage',
  WORM_DEATH: 'worm_death',
  // v0.3.0-pre20: brick-killed event. Emitted by the server when a
  // static-map brick is destroyed; client uses the SNAPSHOT's
  // `brokenBricks[]` array (a more reliable source) to draw the
  // X markers. The event type is kept for future server-internal
  // analytics / score events. Additive — pre20 clients ignore it.
  BROKEN_BRICK: 'broken_brick',
  // v0.3.0-pre22: building repair. Emitted on each successful repair
  // tick from `repairBuilding` in src/systems/buildings.js. Carries
  // the building id, kind, owner, hpBefore / hpAfter, hpDelta, and
  // the {uranium, plutonium, thorium} breakdown actually paid. The
  // client uses this to log the repair in the HUD ("Repaired 100
  // hp on wall for 100 res"). Additive — pre22 clients ignore it.
  BUILDING_REPAIR: 'building_repair',
  // v0.3.0-pre22: flat-destroyed event. Emitted when an L2 (flat)
  // building is removed by an L3 (volumetric) being placed on top
  // of it. Carries the removed flat's id, kind, the placement cell
  // (gridX/gridY), and the player that triggered the overwrite.
  // Client uses it for a brief HUD log ("Your spawn was destroyed
  // by a wall!"). Additive — pre22 clients ignore it.
  FLAT_DESTROYED: 'flat_destroyed',
  // v0.3.0-pre24: a wall was re-created from a "ghost" record (see
  // game.ghostWalls). Emitted by `Game.placeBuildingRestored` in
  // src/game.js when a builder bot restores a wall at the hp it
  // had when last built. Carries `id` (the new building's id), the
  // cell `gridX` / `gridY`, the restored `hp` and `hpMax` (BigInt
  // strings), and `by` (the player / bot that triggered the
  // restore). Client uses it for a brief HUD log
  // ("Restored wall at (50, 30)"). Additive — pre24 clients
  // ignore it. PROTOCOL_VERSION stays 1.
  BUILDING_RESTORE: 'building_restore',
};
export const INPUT = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, FIRE: 16, BUILD: 32, PLACE_MINE: 64, AUTO_FIRE: 128 };
// Phase 4a: legacy 0..3 still work for the v0.1 wall path. New 4..8
// route to the BigInt-HP building system (WALL/DOOR/SPAWN/KEY_FLAG/FACTORY).
// Phase 4b: 9..13 add 5 tick-driven buildings.
export const BUILD = {
  DRIVE: 0,
  WALL_BRICK: 1, WALL_STEEL: 2, MINE: 3,
  WALL_NEW: 4, DOOR: 5, SPAWN: 6, KEY_FLAG: 7, FACTORY: 8,
  CONVEYOR: 9, TELEPORT: 10, GUN: 11, MINE_NEW: 12, BOT_FACTORY: 13,
};

// Tank sizing (visual). Approx — server has truth.
export const TANK_RADIUS_MIN = 14;
export const TANK_RADIUS_PER_MASS = 0.06;
export const TANK_RADIUS_MAX = 38;

export function radiusForMass(mass) {
  return Math.min(TANK_RADIUS_MAX, TANK_RADIUS_MIN + mass * TANK_RADIUS_PER_MASS);
}

// Bullet stamina (mirror of server constants).  Server is authoritative; these
// exist only for client-side fallbacks / unit tests.
export const BULLET_HP_DEFAULT = 2;
export const BULLET_HP_SHAPE = 1;

// Recoil + Knockback (mirror of server constants). Server-authoritative — the
// client only sees the new x/y in the next SNAPSHOT.
export const RECOIL_PUSH_PX = 3.5;
export const KNOCKBACK_PUSH_PX = 2.5;

// Resources / coins (Phase 2: TZ v0.6 §5.2). Server is authoritative; the
// client only uses these for rendering. See src/constants.js.
export const RESOURCE_TYPES = ['uranium', 'plutonium', 'thorium'];
export const RESOURCE_COLORS = {
  uranium: '#66bb6a',
  plutonium: '#29b6f6',
  thorium: '#ff5252',
};
export const COIN_DENOM_SIZES_PX = { 1: 4, 10: 6, 100: 8 };

// Phase 3: tank tiers + color branches (TZ v0.6 §4.1 + §4.2). The
// client uses these to (a) pick the body tint for a 3×3 light tank
// (its `branch` overrides the random `color` hex) and (b) size the
// HUD / name-tag layout. Damage / range math stays server-side.
// v0.3.0-pre14: mirror the server TANK_TIERS range (8/12/14/16 →
// 24/36/42/48, ×3 per user request). Server is authoritative; the
// client values are used only for display fallbacks / UI labels.
export const TANK_TIERS = {
  scout:  { size: 2, hp: 100, speed: 1.0,  cost: 0,       range: 24 },
  light:  { size: 3, hp: 200, speed: 0.9,  cost: 10000,   range: 36 },
  medium: { size: 4, hp: 400, speed: 0.7,  cost: 100000,  range: 42 },
  heavy:  { size: 5, hp: 800, speed: 0.5,  cost: 1000000, range: 48 },
};
export const BRANCH_TYPES = ['green', 'blue', 'red'];
export const BRANCH_DMG_MULT = { green: 1.0, blue: 0.7, red: 1.5 };
export const BRANCH_RANGE_MULT = { green: 1.0, blue: 1.5, red: 0.7 };
export const BRANCH_COLORS = { green: '#66bb6a', blue: '#29b6f6', red: '#ff5252' };

// Phase 4a/4b: client-side colour hint per building kind. Server stores
// the hex in each `building.color` and the snapshot carries it; this map
// is the fallback for snapshots that omit the field (legacy clients /
// older replays). Mirror of src/constants.js `BUILDING_COLORS`.
export const BUILDING_COLORS = {
  wall:        '#3a3a3a', // dark gray
  door:        '#8d6e63', // brown
  spawn:       '#26c6da', // cyan
  key_flag:    '#66bb6a', // green
  factory:     '#ffb300', // amber/yellow
  conveyor:    '#9e9e9e', // light gray
  teleport:    '#7e57c2', // purple
  gun:         '#ef5350', // red
  mine:        '#ffa726', // orange
  bot_factory: '#26a69a', // teal
};

// Damage / range helpers (mirrors of src/player.js). Used by the
// client for HUD readouts / damage-number colour cues; the server
// remains authoritative for actual hit resolution.
export const BULLET_DMG_BASE_TIER = 20;
export const BULLET_DMG_PER_SIZE = 10;
export function damageForTier(tier, branch) {
  const data = TANK_TIERS[tier];
  if (!data) return 0;
  const base = BULLET_DMG_BASE_TIER + data.size * BULLET_DMG_PER_SIZE;
  const mult = (tier === 'light' && branch && BRANCH_DMG_MULT[branch] != null)
    ? BRANCH_DMG_MULT[branch] : 1.0;
  return Math.round(base * mult);
}
export function rangeForTierPx(tier, branch) {
  const data = TANK_TIERS[tier];
  if (!data) return 0;
  const cells = data.range || 0;
  const mult = (tier === 'light' && branch && BRANCH_RANGE_MULT[branch] != null)
    ? BRANCH_RANGE_MULT[branch] : 1.0;
  return Math.round(cells * TILE * mult);
}

// v0.3.0-pre14/17: ammo system. Mirror of src/constants.js —
// used by the HUD renderer (button labels, ammo colour, etc.).
// v0.3.0-pre17: ammo TYPES are the same as the resource types
// the player picks up on the map (uranium/plutonium/thorium).
// Server is authoritative for the actual values; the client
// uses these only for the ammo panel UI and bullet-colour
// hints. The player's `inventory` is the ammo source — no
// separate `ammo` field.
export const AMMO_TYPES = ['uranium', 'plutonium', 'thorium'];
export const AMMO_STATS = {
  uranium:  { fireMult: 3.0,  dmgMult: 1.0,  rangeMult: 1.0,  cost: 1, label: 'УРАН',  color: '#66bb6a', radius: 3 },
  plutonium: { fireMult: 1.0,  dmgMult: 1.0,  rangeMult: 2.0,  cost: 1, label: 'ПЛУТ', color: '#42a5f5', radius: 3 },
  thorium:  { fireMult: 0.1,  dmgMult: 10.0, rangeMult: 3.0,  cost: 1, label: 'ТОР',  color: '#ff1744', radius: 4 },
  black:    { fireMult: 0.33, dmgMult: 1.0,  rangeMult: 0.33, cost: 0, label: 'ЧЁРН', color: '#9e9e9e', radius: 2 },
};
export const AMMO_INITIAL_INVENTORY = { uranium: 200, plutonium: 30, thorium: 1 };
export const AMMO_DEFAULT_TYPE = 'uranium';

// v0.3.0-pre19: worm rendering constants. Mirror of server src/constants.js.
//   WORM_HP        — max HP per worm (the bar's "full" width). The server
//                    emits the current `hp` per snapshot; the client
//                    renders the fill ratio = w.hp / WORM_HP.
//   WORM_RADIUS_PX — 4×4 cell footprint → 64 px visual radius. Used to
//                    size the head + HP bar.
export const WORM_HP = 500;
export const WORM_SIZE_CELLS = 4;
export const WORM_RADIUS_PX = (WORM_SIZE_CELLS * TILE) / 2;

// v0.3.0-pre20: builder-bot rendering constants. Mirror of server
// src/constants.js. Used by public/js/tank.js to distinguish
// builder bots in the snapshot (so the renderer can paint them
// orange + draw a "B" badge on the turret base) and by
// public/js/world.js to read BROKEN_BRICK_MEMORY_MS for the
// optional X-marker fade-out.
export const BOT_TYPE_BUILDER = 'builder';
export const BUILDER_BOT_HP = 300;
export const BUILDER_BOT_COLOR = '#FFA726';
export const BROKEN_BRICK_MEMORY_MS = 30 * 60 * 1000;

// v0.3.0-pre22: building repair cost + L3 HP. Mirror of server
// src/constants.js. The client uses these for the repair HUD
// ("Repair: 100 res" label) and the HP bar on factory / bot_factory.
// Server is authoritative — these are display-only.
export const REPAIR_COST_PER_HP = 1;
export const FACTORY_HP = '500';
export const BOT_FACTORY_HP = '1000';

// v0.3.0-pre24: 7th bot type "tester" + ghost-wall memory. Mirror of
// server src/constants.js. The client doesn't actually use these
// values to draw anything differently — tester bots look exactly
// like human players (random color, normal name, no B-badge), and
// ghost walls are visualised by the world renderer (a small red
// dot at the cell centre). The constants are exported so future
// HUD additions (e.g. a tester-bot counter, a "ghost wall" panel)
// can reference the canonical names without re-typing strings.
export const BOT_TYPE_TESTER = 'tester';
export const GHOST_WALL_MAX = 128;
