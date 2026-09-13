// MassWar — client-side constants (mirror of server)
// Phase 1: TILE/GRID added so the client renderer can derive a tank's
// pixel radius from the server-supplied `size` field (cells per side).
export const TILE = 32;
export const GRID = TILE;
// World bounds in pixels. Mirror of src/constants.js#WORLD_W/WORLD_H.
// Used by the camera to clamp to world edges so the player never
// sees an empty half-screen when they spawn or move to a corner.
// Without clamping, a player at (2, 11) leaves the left half of
// the viewport showing nothing but the sand background fill, which
// looks broken.
// v0.3.0-pre34: scale back to ×100 from ×1000 (matches pre32 baseline).
// The sparse Map architecture (src/world.js tiles/bhp are Map<idx, value>,
// only ~45K non-zero cells) scales to any size; we keep the architecture
// and just shrink the world bounds so the playable hard-ground zone
// is a comfortable 400000×300000 px (12.5×9.4 km). 4 corner bases now
// land at (2, 2), (WORLD_W-2, 2), (2, WORLD_H-2), (WORLD_W-2, WORLD_H-2)
// instead of the old 0..4000 cluster.
export const WORLD_W = 400000;
export const WORLD_H = 300000;
// v0.3.0-pre27: client mirror of src/constants.js#SAND_FRACTION.
// 0.0 = no in-map sand (whole visible map = flat hard ground at y=0;
// worms still spawn OOB). Mirrors the server's behaviour exactly —
// a desync between the two would leave the client drawing sand
// cells that the server no longer produces (or vice versa).
export const SAND_FRACTION = 0.0;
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
  // v0.6: JOIN opcode for the binary frame path. Picked outside
  // the v1 range (1..16) so the server's `decodeFrame` for v2
  // sessions can disambiguate it from any v1 op. The text-frame
  // v1 path still uses the literal `{op: 'join', name}` shape.
  JOIN_BINARY: 0x20,
};

// v0.6: WebSocket protocol version. The server uses `?v=2` on the
// WS URL to opt into the binary frame path; in that case the
// `WELCOME.protocolVersion` field comes back as 2. The client
// negotiates v2 by appending `?v=2` to the URL in `net.connect`.
// v1 stays the default (additive — older servers ignore the query
// and keep serving JSON text frames).
export const PROTOCOL_VERSION_DEFAULT = 2;

// v0.3.1-pre2: mirror of src/constants.js#BARREL_TIP_FACTOR / MUZZLE_GAP_PX.
// Used by the client to spawn the muzzle flash particle at the actual
// barrel tip (r * 1.55 from the tank centre, where the visible barrel
// ends) instead of the legacy `halfSize + 6` (~11 px short for a scout).
// Server (src/game.js) uses the same constants for bullet spawn so the
// flash and the bullet come out of the same world coord.
export const BARREL_TIP_FACTOR = 1.55;
export const MUZZLE_GAP_PX = 2;

// v0.3.0-pre17: default ammo type for new clients. Was 'green'
// in v0.3.0-pre14; renamed to 'uranium' when ammo unified with
// the resource inventory (TZ §4.3). Used by Input.ammoType init
// in public/js/input.js and the HUD default highlight.
export const AMMO_DEFAULT_TYPE = 'uranium';
// v0.3.0-pre14: ammo type → colour map for the HUD dots (G/H/J
// hotkeys mirror the same labels in the ammo panel).
export const AMMO_TYPES = ['uranium', 'plutonium', 'thorium'];

// INPUT bit flags — mirror of src/constants.js#INPUT. Used by
// Input.flags() to compose the wire payload for OP.INPUT.
export const INPUT = {
  UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, FIRE: 16, BUILD: 32, AUTO_FIRE: 64,
};

// v0.3.0-pre14 + 4a + 4b: build-mode enum. The Input keymap maps
// keys → build modes; the client→server wire field `b` carries
// the BUILD value (server places the building at mouse coord).
// v0.3.0-pre17 removed the legacy BRICK/STEEL/MINE values (3..5)
// and replaced with the full Phase-4 set.
export const BUILD = {
  DRIVE:        0,   // not a build mode — input drives the tank
  WALL_BRICK:   1,   // legacy (kept for v0.1 compatibility)
  WALL_STEEL:   2,   // legacy
  MINE:         3,   // legacy mine (Phase 4b has its own kind=12)
  WALL_NEW:     4,   // Phase 4a: 1×1, hp_max per builder tier
  DOOR:         5,   // Phase 4a: ×10 wall
  SPAWN:        6,   // Phase 4a: 1 per player
  KEY_FLAG:     7,   // Phase 4a: 1 per player, auto-create
  FACTORY:      8,   // Phase 4a: 2×2
  CONVEYOR:     9,   // Phase 4b: 1×1, tick-driven
  TELEPORT:    10,   // Phase 4b: 1×1, pair
  GUN:         11,   // Phase 4b: 1×1, turret
  MINE_NEW:    12,   // Phase 4b: 2×2, resource generator
  BOT_FACTORY: 13,   // Phase 4b: 3×3, bot spawner
};

// v0.3.0-pre14 + 4a + 4b: per-building-kind body colour for the
// renderer. Mirror of src/constants.js#BUILDING_COLORS. The
// server's `b.color` field overrides this when set (player-painted
// chromodynamics tint, etc).
export const BUILDING_COLORS = {
  wall:      '#8d6e63',   // WALL_NEW (Phase 4a)
  door:      '#a1887f',   // DOOR (×10 wall, slightly lighter)
  spawn:     '#66bb6a',   // SPAWN (green = respawn point)
  key_flag:  '#ffeb3b',   // KEY_FLAG (yellow = key)
  factory:   '#1976d2',   // FACTORY (blue = income)
  conveyor:  '#9e9e9e',   // CONVEYOR (gray, mechanical)
  teleport:  '#ab47bc',   // TELEPORT (purple, magical)
  gun:       '#f57c00',   // GUN (orange, dangerous)
  mine:      '#d32f2f',   // MINE_NEW (red, hazard)
  bot_factory: '#5e35b1', // BOT_FACTORY (deep purple)
};

// Resource-type → colour map. Used by item renderer and HUD
// ammo panel. Matches RESOURCE_COLORS in src/constants.js.
export const RESOURCE_COLORS = {
  uranium:   '#66bb6a',
  plutonium: '#42a5f5',
  thorium:   '#ff1744',
};

// Coin denom (1/10/100) → radius in pixels. Drawn as circles
// in the items renderer. Matches COIN_DENOM_SIZES_PX server-side.
export const COIN_DENOM_SIZES_PX = { 1: 4, 10: 6, 100: 8 };

// v0.3.0-pre20: 6th bot type — "builder" bots that repair
// walls. Used by the client to skip drawing damage on builder
// tanks and to colour the bot badge orange. The constant string
// matches BOT_TYPE_BUILDER on the server.
export const BOT_TYPE_BUILDER = 'builder';
// Builder bot body colour (overrides the random `p.color`).
// Matches BUILDER_BOT_COLOR in src/constants.js.
export const BUILDER_BOT_COLOR = '#FFA726';

// v0.3.0-pre14: branch (color specialisation for 3×3 light
// tank). The server validates branch == 'green' | 'blue' | 'red'
// and uses BRANCH_COLORS for the body tint when chromoAngle is
// null. Matches BRANCH_COLORS server-side.
export const BRANCH_COLORS = {
  green: '#66bb6a',   // rifle / long-range
  blue:  '#29b6f6',   // sniper / crit
  red:   '#ff5252',   // shotgun / spread
};
// Allowed branch values (mirrors BRANCH_TYPES server-side).
export const BRANCH_TYPES = ['green', 'blue', 'red'];

// TANK_TIERS mirror — used by the HUD label "Max tier" and the
// tank renderer's per-tier body sizing. Server is authoritative
// for stats (hp/speed/cost), this is just for client UX.
export const TANK_TIERS = {
  scout:  { size: 2, hp: 100, speed: 1.0,  cost: 0,       range: 24 },
  light:  { size: 3, hp: 200, speed: 0.9,  cost: 10000,   range: 36 },
  medium: { size: 4, hp: 400, speed: 0.7,  cost: 100000,  range: 42 },
  heavy:  { size: 5, hp: 800, speed: 0.5,  cost: 1000000, range: 48 },
};

// WORM_HP for the HP bar drawn above worms in the renderer.
export const WORM_HP = 500;

// radiusForMass legacy helper — used by the tank renderer as a
// fallback when the server doesn't supply a tier.size (very old
// snapshots). Mirrors src/player.js#radiusForMass.
export function radiusForMass(mass, p) {
  if (p && p.size) return p.size * 32 / 2;
  return Math.min(60, 16 + mass * 0.3);
}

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
  WORM_KILL: 'worm_kill',
  WORM_DAMAGE: 'worm_damage',
  WORM_DEATH: 'worm_death',
  // v0.3.0-pre20: broken-brick event.
  BROKEN_BRICK: 'broken_brick',
  // v0.3.0-pre22: building repair / flat destroyed.
  BUILDING_REPAIR: 'building_repair',
  FLAT_DESTROYED: 'flat_destroyed',
  // v0.3.0-pre24: ghost wall restoration.
  BUILDING_RESTORE: 'building_restore',
  // v0.3.0-pre25: chromodynamics.
  RESPAWN: 'respawn',
  CORNER_CHOSEN: 'corner_chosen',
};
