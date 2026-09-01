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

// ─── Items (food / powerups) ─────────────────────────────────────────────
const FOOD_COUNT = 600;         // static food on map
const FOOD_MASS_MIN = 1;
const FOOD_MASS_MAX = 4;
const FOOD_RADIUS = 4;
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

// ─── Battle royale zone ──────────────────────────────────────────────────
const ZONE_ENABLED = true;
const ZONE_START_DELAY_MS = 30000;     // 30s grace
const ZONE_SHRINK_DURATION_MS = 90000; // shrink over 90s
const ZONE_SHRINK_TICK_MS = 1000;
const ZONE_DMG_PER_SEC = 4;            // damage outside zone
const ZONE_MIN_RADIUS_FACTOR = 0.18;   // final radius = 18% of initial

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
  ZONE: 'zone',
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
  BULLET_DMG_BASE, BULLET_DMG_PER_MASS,
  BRICK_HP, STEEL_HP, WALL_PLACE_RANGE, BUILD_COST_BRICK, BUILD_COST_STEEL,
  BUILD_COST_MINE, MINE_ARM_MS, MINE_RADIUS_DMG, MINE_DMG,
  FOOD_COUNT, FOOD_MASS_MIN, FOOD_MASS_MAX, FOOD_RADIUS, FOOD_RESPAWN_MS,
  AID_COUNT, AID_HP, AID_RADIUS, AID_RESPAWN_MS,
  POWERUP_COUNT, POWERUP_RESPAWN_MS, POWERUP_TYPES, POWERUP_DURATION_MS,
  PU_SPEED, PU_SHIELD, PU_DAMAGE, PU_RAPID,
  KILL_MASS_FRACTION, DEATH_FOOD_SCATTER, RESPAWN_INVUL_MS, RESPAWN_MASS,
  ZONE_ENABLED, ZONE_START_DELAY_MS, ZONE_SHRINK_DURATION_MS,
  ZONE_SHRINK_TICK_MS, ZONE_DMG_PER_SEC, ZONE_MIN_RADIUS_FACTOR,
  RECONNECT_GRACE_MS, PID_MAX_LEN, PID_REGEX,
  OP, EV, INPUT, BUILD,
};
