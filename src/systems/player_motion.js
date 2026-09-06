// MassWar — server: player motion (smooth pixel movement with cell-grid
// collision against static map, player-built walls, doors, and legacy
// v0.1 walls).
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
// Three categories of cells/objects block movement:
//   1. Static map (brick / steel / water) — checked via `isWalkable`.
//   2. Player-built buildings with `BUILDING_LAYER[kind] === 1` — walls,
//      doors, gun turrets, mines, bot factories. Walls + doors + gun +
//      mine + bot_factory all block motion; doors have an extra
//      passability check (Phase 5: passable when the tank is standing on
//      the door-owner's key_flag, or it's the player's own door).
//   3. Legacy v0.1 walls (game.walls) — the brick/steel/mine walls
//      placed via the old BUILD modes 1..3. They live in a separate
//      array and have pixel x/y, so we convert to cells on the fly.
//
// We do an axis-by-axis AABB sweep:
//   1. Try X — if any blocker in the new X footprint, snap to the
//      blocker boundary on the X axis and zero vx.
//   2. Try Y — same idea on the Y axis using the (possibly snapped) X
//      position. Axis-by-axis is the standard "minimum translation
//      vector" approach and gives natural corner-sliding: a tank
//      brushing the side of a wall continues along the parallel axis
//      instead of getting pinned.
//
// `gridX` / `gridY` are recomputed from the new `px` / `py` every tick
// and stay as the canonical cell coordinates for the rest of the engine
// (spawn resolution, building placement, door-passability flag
// detection, the `findRandomWalkableCell` rejection sampler). All
// consumers that read `p.gridX` / `p.gridY` continue to work; consumers
// that read `p.px` / `p.py` (snapshot rendering, fire origin) also
// continue to work, and now see sub-cell motion instead of 1-cell snaps.
const {
  GRID, TURRET_TURN_RATE, TANK_BASE_SPEED, TANK_SPEED_MULT, TANK_TIERS,
  INPUT, BUILD, BUILDING_LAYER, SAND_SPEED_MULT,
} = require('../constants');
const { isWater, isSandCell } = require('../world');

// Snap `p` one cell in (dx, dy). Kept exported as a thin test helper
// (tests/walls.js still exercises the 1-cell-snap primitive directly).
// Production motion goes through updatePlayer() which is smooth and
// never calls this. dx / dy ∈ {-1, 0, 1} with at most one non-zero.
//
// NEW: also checks player-built walls and legacy v0.1 walls (in
// addition to the static map and doors), so the test helper matches
// the smooth-motion behaviour.
function tryGridMove(game, p, dx, dy, size) {
  const newX = p.gridX + dx;
  const newY = p.gridY + dy;
  if (!require('../world').isWalkable(game.staticMap, newX, newY, size)) return false;
  if (firstBlockingBuilding(game, p, newX, newX + size - 1, newY, newY + size - 1)) return false;
  if (firstBlockingLegacyWall(game, newX, newX + size - 1, newY, newY + size - 1)) return false;
  p.gridX = newX;
  p.gridY = newY;
  return true;
}

// Scan the (leftCell..rightCell) × (topCell..bottomCell) rectangle for a
// non-walkable static-map tile. Returns the first blocking cell as
// {x, y} or null. `baseIdx` is the index of the corner base the player
// is in (computed at the start of updatePlayer) — used by isWalkable
// to make that base's perimeter walls passable. Pass -1 for players
// who aren't inside any base (walls stay solid).
function firstBlockingCell(game, baseIdx, leftCell, rightCell, topCell, bottomCell) {
  if (!game || !game.staticMap) return null;
  for (let cy = topCell; cy <= bottomCell; cy++) {
    for (let cx = leftCell; cx <= rightCell; cx++) {
      if (!require('../world').isWalkable(game.staticMap, cx, cy, 1, baseIdx)) {
        return { x: cx, y: cy };
      }
    }
  }
  return null;
}

// First blocking player-built building in the cell rectangle. Walls,
// doors, gun, mine, bot_factory all block motion (BUILDING_LAYER === 1).
// Doors are passable when the player is on the door-owner's key_flag
// (Phase 5 allowance) or it's the player's own door. Returns the
// building record, or null. The return shape includes the cell coord
// the boundary calculation needs (x or y depending on the sweep axis).
//
// v0.3.0-pre25: chromodynamics — walls/doors of matching color
// (player.θ_tank == wall.angle) are passable (TZ §4.5). The check
// is delegated to `isWallPassableForPlayer` in src/building.js.
function firstBlockingBuilding(game, p, leftCell, rightCell, topCell, bottomCell) {
  if (!game || !game.buildings) return null;
  const { isDoorPassable } = require('./doors');
  const { isWallPassableForPlayer } = require('../building');
  for (const b of game.buildings) {
    if (b.destroyedAt) continue;
    if (BUILDING_LAYER[b.kind] !== 1) continue;
    if (b.gridX + b.size <= leftCell) continue;
    if (b.gridY + b.size <= topCell) continue;
    if (b.gridX >= rightCell + 1) continue;
    if (b.gridY >= bottomCell + 1) continue;
    // Doors: passable when allowed (Phase 5) — not a blocker.
    if (b.kind === 'door' && isDoorPassable(p, b)) continue;
    // v0.3.0-pre25: chromodynamics — matching-color wall/door is
    // passable. Both wall and door use the same predicate (a door
    // of matching color is automatically passable).
    if ((b.kind === 'wall' || b.kind === 'door') && isWallPassableForPlayer(p, b)) continue;
    return b;
  }
  return null;
}

// First legacy v0.1 wall in the cell rectangle. Legacy walls live in
// game.walls with pixel x/y. Returns { x, y } in cell coords or null.
function firstBlockingLegacyWall(game, leftCell, rightCell, topCell, bottomCell) {
  if (!game || !game.walls || game.walls.length === 0) return null;
  for (const w of game.walls) {
    if (w.dead) continue;          // pruneDeadWalls marks dead walls; defensive
    if (w.hp <= 0) continue;       // destroyed — passable
    const wx = Math.floor(w.x / GRID);
    const wy = Math.floor(w.y / GRID);
    if (wx < leftCell || wx > rightCell) continue;
    if (wy < topCell || wy > bottomCell) continue;
    return { x: wx, y: wy };
  }
  return null;
}

// Back-compat shim for the old Phase 5 tests (tests/doors.js) which
// expect a dedicated `firstBlockingDoor` export. The new generic
// `firstBlockingBuilding` covers doors too, so this just delegates.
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
    if (isDoorPassable(p, b)) continue;
    return b;
  }
  return null;
}

// ── updatePlayer: smooth motion + collision + turret + fire/build ────────
function updatePlayer(game, p, dt, now) {
  if (!p.alive) return;
  const flags = p.inputFlags || 0;
  const size = p.size || TANK_TIERS[p.tier]?.size || 2;
  const halfSize = (size * GRID) / 2;

  // v0.3.0-pre12: the player's home base is set at spawn time and
  // never changes (it's the corner base they spawned in). The corner-
  // base wall passability uses `p.homeBaseIdx` so the player can
  // ALWAYS pass through the walls of THEIR home base, even when
  // straddling the threshold (otherwise the player oscillates on the
  // wall: one frame inside → wall passable → move; next frame
  // outside → wall blocks → snap back). Bots / other entities without
  // a homeBaseIdx stay -1 (walls solid for them).
  const baseIdx = (p.homeBaseIdx !== undefined) ? p.homeBaseIdx : -1;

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
  // Water is a 0.4× slow zone — applies to the tank's CURRENT center cell.
  // Phase 9: sand is a per-tier slow zone (TZ v0.6 §8.1). scout/light glide
  // over sand (1.0×), medium at 0.5×, heavy at 0.2×. The two multipliers
  // compose multiplicatively: a heavy in water+sand is 0.4 × 0.2 = 0.08×.
  const isSand = isSandCell(game.staticMap,
    Math.floor(p.px / GRID), Math.floor(p.py / GRID));
  const sandMult = isSand ? (SAND_SPEED_MULT[p.tier] ?? 1.0) : 1.0;
  const speedMult = (isWater(game.staticMap, p.px, p.py) ? 0.4 : 1) * sandMult;
  // v0.3.0-pre14: TANK_SPEED_MULT is the global +50% speed multiplier
  // (user request "скорость движения танка увеличь на 50%"). Composes
  // multiplicatively with water/sand tier modifiers.
  const speed = TANK_BASE_SPEED * tierSpeed * speedMult * TANK_SPEED_MULT;
  p.vx = dx * speed;
  p.vy = dy * speed;

  // ── 2. Axis-by-axis AABB sweep. ──────────────────────────────────────
  // X first. Compute the new px; if any blocker in the new X footprint
  // (static map, player walls, doors, gun, mine, bot_factory, legacy
  // walls), snap to the blocker boundary and zero vx. Y uses the
  // (possibly snapped) X position so a corner slide is natural.
  if (p.vx !== 0) {
    const newPx = p.px + p.vx * dt;
    const leftCell   = Math.floor((newPx - halfSize) / GRID);
    const rightCell  = Math.floor((newPx + halfSize - 0.0001) / GRID);
    const topCell    = Math.floor((p.py - halfSize) / GRID);
    const bottomCell = Math.floor((p.py + halfSize - 0.0001) / GRID);
    const blocker = firstBlockingCell(game, baseIdx, leftCell, rightCell, topCell, bottomCell)
                 || firstBlockingBuilding(game, p, leftCell, rightCell, topCell, bottomCell)
                 || firstBlockingLegacyWall(game, leftCell, rightCell, topCell, bottomCell);
    if (blocker) {
      // Buildings and walls are 1×1; use the cell coord. For a
      // building with size > 1, we use gridX as the leading edge.
      const edgeX = (typeof blocker.gridX === 'number') ? blocker.gridX : blocker.x;
      if (p.vx > 0) p.px = edgeX * GRID - halfSize - 0.0001;
      else          p.px = (edgeX + 1) * GRID + halfSize + 0.0001;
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
    const blocker = firstBlockingCell(game, baseIdx, leftCell, rightCell, topCell, bottomCell)
                 || firstBlockingBuilding(game, p, leftCell, rightCell, topCell, bottomCell)
                 || firstBlockingLegacyWall(game, leftCell, rightCell, topCell, bottomCell);
    if (blocker) {
      const edgeY = (typeof blocker.gridY === 'number') ? blocker.gridY : blocker.y;
      if (p.vy > 0) p.py = edgeY * GRID - halfSize - 0.0001;
      else          p.py = (edgeY + 1) * GRID + halfSize + 0.0001;
      p.vy = 0;
    } else {
      p.py = newPy;
    }
  }

  // ── 3. Re-derive cell coords from pixel position. ────────────────────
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
  // Exported for tests and any other code that wants the cell-sweep
  // primitives directly. `firstBlockingBuilding` is the canonical one
  // (covers walls + doors + gun + mine + bot_factory); the others are
  // kept for back-compat / finer-grained testing.
  firstBlockingCell,
  firstBlockingBuilding,
  firstBlockingLegacyWall,
  firstBlockingDoor,
};
