// MassWar — server: player motion (movement + turret + build-fire trigger).
// Pure module: take (game, p, dt, now) and mutate p. No tick orchestration here.
const { TILE, WORLD_W, WORLD_H, TURRET_TURN_RATE, INPUT, BUILD } = require('../constants');
const { radiusForMass, effectiveSpeed } = require('../player');
const { isWater, collideStaticCircle } = require('../world');
const { collideCircleWalls } = require('../wall');

// Try to move p to (nx, ny) without penetrating any solid. Two layers are
// tested — both stop the tank:
//   1. Dynamic walls (player-placed brick/steel/mine) via the spatial grid
//      built in game.rebuildGrid().
//   2. Static terrain (procedural map brick/steel) — the world's pre-baked
//      walls. Bullets already respected these via isSolid; tanks did not,
//      so a tank could walk straight through the map border. Now they do.
// First hit wins. The caller uses separating-axis style: tries (nx, p.y)
// then (nx', ny) so the tank slides along the wall instead of getting
// stuck on corners.
function collideAndSlide(game, p, nx, ny) {
  const r = radiusForMass(p.mass);
  let hit = null;
  if (game.gridObj) hit = collideCircleWalls(game.gridObj, nx, ny, r);
  if (!hit && game.staticMap) hit = collideStaticCircle(game.staticMap, nx, ny, r);
  if (!hit) return false;
  const slack = 0.5;
  p.x = nx + hit.nx * (hit.depth + slack);
  p.y = ny + hit.ny * (hit.depth + slack);
  return true;
}

function updatePlayer(game, p, dt, now) {
  if (!p.alive) return;
  const flags = p.inputFlags || 0;
  // Body movement from input
  let ax = 0, ay = 0;
  if (flags & INPUT.UP) ay -= 1;
  if (flags & INPUT.DOWN) ay += 1;
  if (flags & INPUT.LEFT) ax -= 1;
  if (flags & INPUT.RIGHT) ax += 1;
  if (ax !== 0 || ay !== 0) {
    const mag = Math.hypot(ax, ay);
    ax /= mag; ay /= mag;
    p.facing = Math.atan2(ay, ax);
  }
  const sp = effectiveSpeed(p);
  const speedMult = isWater(game.staticMap, p.x, p.y) ? 0.4 : 1;
  let nx = p.x + ax * sp * speedMult * dt;
  let ny = p.y + ay * sp * speedMult * dt;

  // Slide-collision: separate X then Y against wall grid.
  if (collideAndSlide(game, p, nx, p.y)) nx = p.x;
  if (collideAndSlide(game, p, nx, ny)) ny = p.y;
  p.x = nx; p.y = ny;

  // Clamp to map.
  p.x = Math.max(TILE, Math.min(WORLD_W - TILE, p.x));
  p.y = Math.max(TILE, Math.min(WORLD_H - TILE, p.y));

  // Turret aim: shortest-arc lerp toward mouse.
  if (typeof p.inputMx === 'number' && typeof p.inputMy === 'number') {
    const target = Math.atan2(p.inputMy - p.y, p.inputMx - p.x);
    let cur = p.turret;
    let diff = target - cur;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const step = TURRET_TURN_RATE * dt;
    cur = (Math.abs(diff) <= step) ? target : cur + Math.sign(diff) * step;
    p.turret = cur;
  }

  // Fire / build
  // Diep.io-style: server fires whenever the FIRE bit is set OR the player has
  // toggled auto-fire on (bit 7 of INPUT, stored on p.autoFire). tryFire
  // enforces its own cooldown and mass cost — autoFire is purely a permission.
  const wantsFire = (flags & INPUT.FIRE) || !!p.autoFire;
  if (wantsFire) game.tryFire(p, now);
  if ((flags & INPUT.BUILD) && typeof p.inputMx === 'number') {
    // Throttle to avoid spamming placeWall when mouse is held.
    if (now - (p.lastBuildAt || 0) > 90) {
      p.lastBuildAt = now;
      game.placeWall(p, p.buildMode, p.inputMx, p.inputMy);
    }
  }
}

module.exports = { updatePlayer, collideAndSlide };
