// MassWar — shared constants (server + client)
// Versioning: bump PROTOCOL_VERSION on any breaking wire-format change.

const PROTOCOL_VERSION = 1;

// ─── World ────────────────────────────────────────────────────────────────
const WORLD_W = 4000;          // px
const WORLD_H = 3000;          // px
const TILE = 32;               // tile size px
const WALL_TILE = 32;          // wall tile = TILE (square brick)
const TILES_X = Math.floor(WORLD_W / TILE);  // 125
const TILES_Y = Math.floor(WORLD_H / TILE);  // 93

// ─── Server loop ──────────────────────────────────────────────────────────
const TICK_HZ = 30;            // server tick rate
const TICK_MS = 1000 / TICK_HZ;
const SNAPSHOT_HZ = 15;        // state push to clients
const SNAPSHOT_MS = 1000 / SNAPSHOT_HZ;
const MAX_PLAYERS = 100;

// ─── Player / Tank ────────────────────────────────────────────────────────
const TANK_W = 28;             // collision box
const TANK_H = 28;
const TANK_RADIUS = 16;        // visual radius
const TANK_BASE_SPEED = 140;   // px/s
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
const BULLET_LIFE_MS = 1400;
const BULLET_RADIUS = 3;
const FIRE_RATE_HZ = 8;         // shots/s (fast!)
const FIRE_COST_MASS = 1.0;     // mass per shot
const BULLET_DMG_BASE = 12;
const BULLET_DMG_PER_MASS = 0.20; // 0..∞ damage per mass
const BULLET_HP_DEFAULT = 2;       // player-fired bullets: pierce 1, hit 2nd, die
const BULLET_HP_SHAPE = 1;         // shape-fired (pentagon/alpha): one-shot, old behaviour

// Recoil (shooter pushed back per shot) + Knockback (victim pushed on hit).
// Server-authoritative positional impulses. PROTOCOL_VERSION=1 unchanged.
const RECOIL_PUSH_PX = 3.5;        // per-shot positional push opposite to turret aim
const KNOCKBACK_PUSH_PX = 2.5;     // per-hit positional push along bullet/mine direction

// ─── Walls / Build ────────────────────────────────────────────────────────
const BRICK_HP = 25;
const STEEL_HP = 9999;          // effectively unbreakable
const WALL_PLACE_RANGE = 220;   // max distance from player center
const BUILD_COST_BRICK = 3;
const BUILD_COST_STEEL = 20;
const BUILD_COST_MINE = 12;
const MINE_ARM_MS = 800;        // delay before arming
const MINE_RADIUS_DMG = 80;
const MINE_DMG = 60;

// ─── Items (shapes / diep.io port) ──────────────────────────────────────
// Five diep.io-style shape kinds replace the old static food pile.
// Server-authoritative: all AI (crashers chase, pentagons/alpha shoot) runs in
// the game tick; clients only render `k` + `x/y/r/m/hp/a` from the snapshot.

const SHAPE_SQUARE_COUNT = 300;
const SHAPE_SQUARE_MASS_MIN = 1;
const SHAPE_SQUARE_MASS_MAX = 2;
const SHAPE_SQUARE_RADIUS = 5;

const SHAPE_TRIANGLE_COUNT = 100;
const SHAPE_TRIANGLE_MASS_MIN = 3;
const SHAPE_TRIANGLE_MASS_MAX = 5;
const SHAPE_TRIANGLE_RADIUS = 7;

const SHAPE_CRASHER_COUNT = 70;
const SHAPE_CRASHER_MASS_MIN = 4;
const SHAPE_CRASHER_MASS_MAX = 6;
const SHAPE_CRASHER_RADIUS = 8;
const SHAPE_CRASHER_SPEED = 80;   // px/s
const SHAPE_CRASHER_TURN = 1.5;   // rad/s max turn rate
const SHAPE_CRASHER_VIEW = 350;   // px — aggro radius
const SHAPE_CRASHER_DMG = 10;     // contact damage per tick
const SHAPE_CRASHER_KNOCKBACK = 30; // px rebound on contact

const SHAPE_PENTAGON_COUNT = 25;
const SHAPE_PENTAGON_MASS_MIN = 8;
const SHAPE_PENTAGON_MASS_MAX = 12;
const SHAPE_PENTAGON_RADIUS = 12;
const SHAPE_PENTAGON_RANGE = 200;   // px
const SHAPE_PENTAGON_FIRE_HZ = 0.7; // shots/s
const SHAPE_PENTAGON_DMG = 15;      // per bullet

const SHAPE_ALPHA_COUNT = 1;        // spawned at map center
const SHAPE_ALPHA_HP = 200;
const SHAPE_ALPHA_MASS_MIN = 60;
const SHAPE_ALPHA_MASS_MAX = 80;
const SHAPE_ALPHA_RADIUS = 25;
const SHAPE_ALPHA_RANGE = 600;
const SHAPE_ALPHA_FIRE_HZ = 0.4;
const SHAPE_ALPHA_DMG = 30;
const SHAPE_ALPHA_BULLETS = 3;        // spread count
const SHAPE_ALPHA_SPREAD = 0.18;      // rad half-spread (3 bullets ⇒ ±0.18)
const SHAPE_ALPHA_RESPAWN_MS = 300000; // 5 min

// Green shapes (×10 mass) — diep.io-style rare pickup.
const SHAPE_GREEN_COUNT = 5;            // rare, scattered across map
const SHAPE_GREEN_MASS_MIN = 30;        // ~×10 of triangle (3-5)
const SHAPE_GREEN_MASS_MAX = 50;
const SHAPE_GREEN_RADIUS = 10;          // slightly bigger than triangle
const SHAPE_GREEN_RESPAWN_MS = 60000;   // 60s respawn so they don't farm easily

// Legacy alias — kept so the game module's existing import (DEATH_FOOD_SCATTER)
// still resolves. Used by alpha-kill reward logic and death scatter.
const FOOD_COUNT = SHAPE_SQUARE_COUNT;          // legacy, deprecated
const FOOD_MASS_MIN = SHAPE_SQUARE_MASS_MIN;
const FOOD_MASS_MAX = SHAPE_SQUARE_MASS_MAX;
const FOOD_RADIUS = SHAPE_SQUARE_RADIUS;
const FOOD_RESPAWN_MS = 2500;

const AID_COUNT = 30;
const AID_HP = 40;
const AID_RADIUS = 8;
const AID_RESPAWN_MS = 8000;

const POWERUP_COUNT = 6;
const POWERUP_RESPAWN_MS = 15000;

// Power-up types
const PU_SPEED = 'speed';
const PU_SHIELD = 'shield';
const PU_DAMAGE = 'damage';
const PU_RAPID = 'rapid';
const POWERUP_TYPES = [PU_SPEED, PU_SHIELD, PU_DAMAGE, PU_RAPID];
const POWERUP_DURATION_MS = 8000;

// ─── Death / Respawn ──────────────────────────────────────────────────────
const KILL_MASS_FRACTION = 0.5; // killer takes 50% of victim's mass
const DEATH_FOOD_SCATTER = 0.5; // 50% of mass drops as food
const RESPAWN_INVUL_MS = 4000;  // spawn protection
const RESPAWN_MASS = 50;        // respawn mass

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
};

// Event sub-types
const EV = {
  KILL: 'kill',
  HIT: 'hit',
  PICKUP: 'pickup',
  POWERUP: 'powerup',
  PLACE: 'place',
  DAMAGE: 'damage',
  CHAT: 'chat',
};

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
const BUILD = {
  DRIVE: 0,
  WALL_BRICK: 1,
  WALL_STEEL: 2,
  MINE: 3,
};

module.exports = {
  PROTOCOL_VERSION,
  WORLD_W, WORLD_H, TILE, WALL_TILE, TILES_X, TILES_Y,
  TICK_HZ, TICK_MS, SNAPSHOT_HZ, SNAPSHOT_MS, MAX_PLAYERS,
  TANK_W, TANK_H, TANK_RADIUS, TANK_BASE_SPEED, TURRET_TURN_RATE,
  START_MASS, START_HP, MAX_HP_FROM_MASS, HP_REGEN_PER_SEC,
  MASS_RADIUS_MIN, MASS_RADIUS_PER_MASS, MASS_RADIUS_MAX, MASS_SPEED_PENALTY_PER,
  BULLET_SPEED, BULLET_LIFE_MS, BULLET_RADIUS, FIRE_RATE_HZ, FIRE_COST_MASS,
  BULLET_DMG_BASE, BULLET_DMG_PER_MASS, BULLET_HP_DEFAULT, BULLET_HP_SHAPE,
  RECOIL_PUSH_PX, KNOCKBACK_PUSH_PX,
  BRICK_HP, STEEL_HP, WALL_PLACE_RANGE, BUILD_COST_BRICK, BUILD_COST_STEEL,
  BUILD_COST_MINE, MINE_ARM_MS, MINE_RADIUS_DMG, MINE_DMG,
  // Shapes (diep.io port)
  SHAPE_SQUARE_COUNT, SHAPE_SQUARE_MASS_MIN, SHAPE_SQUARE_MASS_MAX, SHAPE_SQUARE_RADIUS,
  SHAPE_TRIANGLE_COUNT, SHAPE_TRIANGLE_MASS_MIN, SHAPE_TRIANGLE_MASS_MAX, SHAPE_TRIANGLE_RADIUS,
  SHAPE_CRASHER_COUNT, SHAPE_CRASHER_MASS_MIN, SHAPE_CRASHER_MASS_MAX, SHAPE_CRASHER_RADIUS,
  SHAPE_CRASHER_SPEED, SHAPE_CRASHER_TURN, SHAPE_CRASHER_VIEW, SHAPE_CRASHER_DMG, SHAPE_CRASHER_KNOCKBACK,
  SHAPE_PENTAGON_COUNT, SHAPE_PENTAGON_MASS_MIN, SHAPE_PENTAGON_MASS_MAX, SHAPE_PENTAGON_RADIUS,
  SHAPE_PENTAGON_RANGE, SHAPE_PENTAGON_FIRE_HZ, SHAPE_PENTAGON_DMG,
  SHAPE_ALPHA_COUNT, SHAPE_ALPHA_HP, SHAPE_ALPHA_MASS_MIN, SHAPE_ALPHA_MASS_MAX, SHAPE_ALPHA_RADIUS,
  SHAPE_ALPHA_RANGE, SHAPE_ALPHA_FIRE_HZ, SHAPE_ALPHA_DMG, SHAPE_ALPHA_BULLETS, SHAPE_ALPHA_SPREAD,
  SHAPE_ALPHA_RESPAWN_MS,
  SHAPE_GREEN_COUNT, SHAPE_GREEN_MASS_MIN, SHAPE_GREEN_MASS_MAX,
  SHAPE_GREEN_RADIUS, SHAPE_GREEN_RESPAWN_MS,
  // legacy aliases (food → square) for backward compat with old imports
  FOOD_COUNT, FOOD_MASS_MIN, FOOD_MASS_MAX, FOOD_RADIUS, FOOD_RESPAWN_MS,
  AID_COUNT, AID_HP, AID_RADIUS, AID_RESPAWN_MS,
  POWERUP_COUNT, POWERUP_RESPAWN_MS, POWERUP_TYPES, POWERUP_DURATION_MS,
  PU_SPEED, PU_SHIELD, PU_DAMAGE, PU_RAPID,
  KILL_MASS_FRACTION, DEATH_FOOD_SCATTER, RESPAWN_INVUL_MS, RESPAWN_MASS,
  RECONNECT_GRACE_MS, PID_MAX_LEN, PID_REGEX,
  OP, EV, INPUT, BUILD,
};
