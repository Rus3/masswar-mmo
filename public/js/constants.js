// MassWar — client-side constants (mirror of server)
// Phase 1: TILE/GRID added so the client renderer can derive a tank's
// pixel radius from the server-supplied `size` field (cells per side).
export const TILE = 32;
export const GRID = TILE;
export const OP = {
  WELCOME: 1, SNAPSHOT: 2, EVENT: 3, PING: 4,
  INPUT: 10, CHAT: 11, RESPAWN: 12, PONG: 13,
};
export const EV = {
  KILL: 'kill', HIT: 'hit', PICKUP: 'pickup', POWERUP: 'powerup',
  PLACE: 'place', DAMAGE: 'damage', CHAT: 'chat',
};
export const INPUT = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, FIRE: 16, BUILD: 32, PLACE_MINE: 64, AUTO_FIRE: 128 };
export const BUILD = { DRIVE: 0, WALL_BRICK: 1, WALL_STEEL: 2, MINE: 3 };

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
