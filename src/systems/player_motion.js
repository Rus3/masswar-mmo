// MassWar — server: player motion (smooth pixel movement with cell-grid
// collision + door passability).
//
// Movement model
// --------------
// Each tank is an N×N cell box (N = TANK_TIERS[p.tier].size — scout=2,
// light=3, medium=4, heavy=5). On every server tick we read the player's
// 8-way input, convert it to a unit (dx, dy) direction, scale by the
// tier/water speed, and integrate `p.px += p.vx * dt`, `p.py += p.vy * dt`.
// Diagonals are normalised so they aren't faster than cardinal motion.
//
// Collision
// ---------
// The static map (brick / steel / water) and player-built `door` buildings
// both block motion. We do an axis-by-axis AABB sweep:
//   1. Try X — if any cell in the new X footprint is non-walkable (or a
//      non-passable door), snap the tank to just outside the blocker on the
//      X axis and zero vx.
//   2. Try Y — same idea on the Y axis using the (possibly snapped) X
//      position.
// Axis-by-axis is the standard "minimum translation vector" approach and
// gives natural corner-sliding: a tank brushing the side of a wall
// continues along the parallel axis instead of getting pinned.
//
// `gridX` / `gridY` are recomputed from the new `px` / `py` every tick and
// stay as the canonical cell coordinates for the rest of the engine (spawn
// resolution, building placement, door-passability flag detection, the
// `findRandomWalkableCell` rejection sampler). All consumers that read
// `p.gridX` / `p.gridY` continue to work; consumers that read `p.px` /
// `p.py` (snapshot rendering, fire origin) also continue to work, and now
// see sub-cell motion instead of 1-cell snaps.
const {
  GRID, TURRET_TURN_RATE, TANK_BASE_SPEED, TANK_TIERS,
  INPUT, BUILD,
} = require('../constants');
const { isWater } = require('../world');

// Snap `p` one cell in (dx, dy). Kept exported as a thin test helper
// (tests/walls.js still exercises the 1-cell-snap primitive directly).
// Production motion goes through updatePlayer() which is now smooth and
// never calls this. dx / dy ∈ {-1, 0, 1} with at most one non-zero.
function tryGridMove(game, p, dx, dy, size) {
  const newX = p.gridX + dx;
  const newY = p.gridY + dy;
  const ok = require('../world').isWalkable(game.staticMap, newX, newY, size);
  if (!ok) return false;
  const { doorsInFootprint, isDoorPassable } = require('./doors');
  for (const door of doorsInFootprint(game, newX, newY, size)) {
    if (!isDoorPassable(p, door)) return false;
  }
  p.gridX = newX;
  p.gridY = newY;
  return true;
}

// Scan the (leftCell..rightCell) × (topCell..bottomCell) rectangle for a
// non-walkable static-map tile. Returns the first blocking cell as
// {x, y, side: 'left'|'right'|'top'|'bottom'} or null. Used by the
// axis-by-axis collision step below.
function firstBlockingCell(game, leftCell, rightCell, topCell, bottomCell) {
  if (!game || !game.staticMap) return null;
  for (let cy = topCell; cy <= bottomCell; cy++) {
    for (let cx = leftCell; cx <= rightCell; cx++) {
      if (!require('../world').isWalkable(game.staticMap, cx, cy, 1)) {
        return { x: cx, y: cy };
      }
    }
  }
  return null;
}

// First non-passable door in the cell rectangle (same shape as
// firstBlockingCell). Returns the door building or null.
function firstBlockingDoor(game, p, leftCell, rightCell, topCell, bottomCell) {
  if (!game || !game.buildings) return null;
  const { isDoorPassable } = require('./doors');
  for (const b of game.buildings) {
    if (b.destroyedAt) continue;
    if (b.kind !== 'door') continue;
    if (b.gridX + b.size <= leftCell) continue;
    if (b.gridY + b.size <= topCell) continue;
    if (b.gridX >= rightCell + 1) continue;
    if (b.gridY >= bottomCell + 1) continue;
    if (!isDoorPassable(p, b)) return b;
  }
  return null;
}

// ── updatePlayer: smooth motion + collision + turret + fire/build ────────
function updatePlayer(game, p, dt, now) {
  if (!p.alive) return;
  const flags = p.inputFlags || 0;
  const size = p.size || TANK_TIERS[p.tier]?.size || 2;
  const halfSize = (size * GRID) / 2;

  // ── 1. Input → unit direction → velocity. ───────────────────────────
  // 8-way: when both axes are held, normalise so diagonals aren't faster
  // than cardinal motion. The visual result is the classic agar.io / diep.io
  // glide — holding W+D gives a 45° vector at the same speed as W alone.
  let dx = 0, dy = 0;
  if (flags & INPUT.UP) dy -= 1;
  if (flags & INPUT.DOWN) dy += 1;
  if (flags & INPUT.LEFT) dx -= 1;
  if (flags & INPUT.RIGHT) dx += 1;
  const inputLen = Math.hypot(dx, dy);
  if (inputLen > 0) { dx /= inputLen; dy /= inputLen; }

  const tierSpeed = TANK_TIERS[p.tier]?.speed ?? 1.0;
  // Water is a 0.4× slow zone — applies to the tank's CURRENT center cell
  // (the next cell the tank rolls into handles its own water cost). This
  // matches the previous behaviour so the existing water tiles feel the
  // same.
  const speedMult = isWater(game.staticMap, p.px, p.py) ? 0.4 : 1;
  const speed = TANK_BASE_SPEED * tierSpeed * speedMult;
  p.vx = dx * speed;
  p.vy = dy * speed;

  // ── 2. Axis-by-axis AABB sweep. ──────────────────────────────────────
  // X first. Compute the new px; if the new footprint hits a blocker on
  // the X axis, snap to the blocker boundary and zero vx. Y uses the
  // (possibly snapped) X position so a corner slide is natural.
  if (p.vx !== 0) {
    const newPx = p.px + p.vx * dt;
    const leftCell   = Math.floor((newPx - halfSize) / GRID);
    const rightCell  = Math.floor((newPx + halfSize - 0.0001) / GRID);
    const topCell    = Math.floor((p.py - halfSize) / GRID);
    const bottomCell = Math.floor((p.py + halfSize - 0.0001) / GRID);
    const blocker = firstBlockingCell(game, leftCell, rightCell, topCell, bottomCell)
                 || firstBlockingDoor(game, p, leftCell, rightCell, topCell, bottomCell);
    if (blocker) {
      if (p.vx > 0) p.px = blocker.x * GRID - halfSize - 0.0001;
      else          p.px = (blocker.x + 1) * GRID + halfSize + 0.0001;
      p.vx = 0;
    } else {
      p.px = newPx;
    }
  }

  if (p.vy !== 0) {
    const newPy = p.py + p.vy * dt;
    const leftCell   = Math.floor((p.px - halfSize) / GRID);
    const rightCell  = Math.floor((p.px + halfSize - 0.0001) / GRID);
    const topCell    = Math.floor((newPy - halfSize) / GRID);
    const bottomCell = Math.floor((newPy + halfSize - 0.0001) / GRID);
    const blocker = firstBlockingCell(game, leftCell, rightCell, topCell, bottomCell)
                 || firstBlockingDoor(game, p, leftCell, rightCell, topCell, bottomCell);
    if (blocker) {
      if (p.vy > 0) p.py = blocker.y * GRID - halfSize - 0.0001;
      else          p.py = (blocker.y + 1) * GRID + halfSize + 0.0001;
      p.vy = 0;
    } else {
      p.py = newPy;
    }
  }

  // ── 3. Re-derive cell coords from pixel position. ────────────────────
  // The rest of the engine (spawn, building placement, door flag detection)
  // still uses gridX/gridY. With smooth movement these lag the actual
  // position by up to one cell, which is fine — the cell is only sampled
  // when an action needs it.
  p.gridX = Math.floor(p.px / GRID);
  p.gridY = Math.floor(p.py / GRID);
  p.x = p.px;
  p.y = p.py;

  // ── 4. Body facing (rad). 0 when idle; otherwise the velocity angle. ─
  if (Math.abs(p.vx) > 0.01 || Math.abs(p.vy) > 0.01) {
    p.facing = Math.atan2(p.vy, p.vx);
  }

  // ── 5. Turret aim (unchanged — was already smooth). ──────────────────
  if (typeof p.inputMx === 'number' && typeof p.inputMy === 'number') {
    const target = Math.atan2(p.inputMy - p.py, p.inputMx - p.px);
    let cur = p.turret;
    let diff = target - cur;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const step = TURRET_TURN_RATE * dt;
    cur = (Math.abs(diff) <= step) ? target : cur + Math.sign(diff) * step;
    p.turret = cur;
  }

  // ── 6. Fire / build (unchanged from the grid era). ──────────────────
  const wantsFire = (flags & INPUT.FIRE) || !!p.autoFire;
  if (wantsFire) game.tryFire(p, now);
  if ((flags & INPUT.BUILD) && typeof p.inputMx === 'number') {
    if (now - (p.lastBuildAt || 0) > 90) {
      p.lastBuildAt = now;
      if (typeof game.placeBuildingAt === 'function' &&
          p.buildMode >= 4) {
        game.placeBuildingAt(p, p.buildMode, p.inputMx, p.inputMy);
      } else {
        game.placeWall(p, p.buildMode, p.inputMx, p.inputMy);
      }
    }
  }
}

// DEPRECATED stub: the old pixel-physics `collideAndSlide` is no longer
// called by the motion step (we use cell-grid AABB sweeps now). Kept
// exported for back-compat with any external consumer; returns false so
// callers treat it as a no-op.
function collideAndSlide(/* game, p, nx, ny */) {
  return false;
}

module.exports = {
  updatePlayer,
  tryGridMove,
  collideAndSlide,
  // Exported for tests/motion.js and for any other code that wants the
  // cell-sweep primitives directly.
  firstBlockingCell,
  firstBlockingDoor,
};
