// MassWar — server: player motion (grid-snapped movement + turret + build-fire trigger).
// Phase 1 (TZ v0.6 §3.2 + §4.1). Pure module: takes (game, p, dt, now) and
// mutates `p`. No tick orchestration here.
//
// Movement model
// --------------
// Each tank occupies an N×N grid cell box (N = TANK_TIERS[p.tier].size —
// scout=2, light=3, medium=4, heavy=5). At every server tick, the player's
// inputFlags are resolved to a single 4-way cardinal direction (UP/DOWN/
// LEFT/RIGHT — diagonals snap to the dominant axis), and the tank tries to
// advance one cell in that direction. If the target cell (or any cell in
// the N×N footprint) is blocked by a static map tile (brick / steel /
// water), the move is rejected; we then try to slide along the orthogonal
// axis (corner handling) before giving up.
//
// Why no smooth tween
// -------------------
// For MVP the move is an instant snap between cells. The earlier
// pixel-physics path used `collideAndSlide` (circle-vs-terrain) and
// `RECOIL_PUSH_PX` / `KNOCKBACK_PUSH_PX` per-shot impulses — none of those
// make sense once position is discrete. `RECOIL_PUSH_PX` is removed from
// the fire path in `src/game.js`; `KNOCKBACK_PUSH_PX` stays in
// `src/systems/combat.js` for now (we simply stop applying it to tanks —
// `combat.js` no longer mutates player positions). A per-cell transit
// tween can be added later as a pure visual concern (client-side).
const {
  GRID, TURRET_TURN_RATE, TANK_BASE_SPEED, TANK_TIERS,
  INPUT, BUILD,
} = require('../constants');
const { isWater } = require('../world');

// Try to advance p one cell in (dx, dy). Both dx and dy are in {-1, 0, 1}
// (and at most one is non-zero — the caller already collapsed diagonals).
// Returns true on success, false if the destination footprint overlaps a
// blocking tile or runs off the map. Dynamic walls (player-built bricks)
// are NOT considered here — they also migrate to the grid in Phase 4;
// tanks will collide with them once that lands.
//
// Phase 5: door passability. After the static-map walkability check, we
// also scan the destination footprint for `door` buildings. A door
// blocks movement unless the player is allowed to pass through it
// (isDoorPassable → owned by self OR the player's allowedDoorOwners
// set contains the door's owner, which happens while standing on that
// owner's key_flag).
function tryGridMove(game, p, dx, dy, size) {
  const newX = p.gridX + dx;
  const newY = p.gridY + dy;
  // (We import isWalkable lazily so the test suite can stub it; in
  // production isWalkable is a pure function on (map, gx, gy, size).)
  const ok = require('../world').isWalkable(game.staticMap, newX, newY, size);
  if (!ok) return false;
  // Phase 5: door passability. A door inside the destination footprint
  // blocks movement unless the player is allowed (owned by self OR
  // standing on the door-owner's key_flag).
  const { doorsInFootprint, isDoorPassable } = require('./doors');
  for (const door of doorsInFootprint(game, newX, newY, size)) {
    if (!isDoorPassable(p, door)) return false;
  }
  p.gridX = newX;
  p.gridY = newY;
  return true;
}

// DEPRECATED stub: pixel-circle sliding is no longer used by the motion
// step (the tank now occupies whole cells). The function is still exported
// because `tests/walls.js` exercises it directly. It performs a no-op for
// the new motion path — left in place to keep the file's public surface
// stable for the test suite, and to be cleanly deleted in Phase 11.
function collideAndSlide(/* game, p, nx, ny */) {
  return false;
}

function updatePlayer(game, p, dt, now) {
  if (!p.alive) return;
  const flags = p.inputFlags || 0;
  const size = p.size || TANK_TIERS[p.tier]?.size || 2;

  // ── 1. Resolve input flags to a single cardinal direction. ──────────
  // 8-way client input collapses to 4-way grid motion: when both axes are
  // set, we pick the dominant one. This is intentionally non-deterministic
  // for perfectly diagonal input (|dx| === |dy|); the player gets a stable
  // axis as long as they hold one key clearly stronger than the other.
  let dx = 0, dy = 0;
  if (flags & INPUT.UP) dy -= 1;
  if (flags & INPUT.DOWN) dy += 1;
  if (flags & INPUT.LEFT) dx -= 1;
  if (flags & INPUT.RIGHT) dx += 1;
  if (dx !== 0 && dy !== 0) {
    if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
    else dx = 0;
  }

  // ── 2. Try to advance one cell at the tier's speed (cells/sec). ────
  // Water is still treated as a slow-zone — tanks that move into a water
  // cell pay the 0.4× speed penalty on the *next* tick (the legacy
  // pixel-level `isWater(p.x, p.y)` check still applies because p.px is
  // always the center of a cell, and water cells are 32×32).
  //
  // Accumulator: at 30 Hz and TANK_BASE_SPEED = 140 px/s, a scout
  // (4.375 cells/s) accrues 0.146 cells per tick — never enough for a
  // one-tick `>= 1` test. We carry the fractional remainder on
  // `p.cellAccum` and move 1 cell whenever the accumulator crosses 1.
  // The loop is bounded (max ~tier cells per tick) so a long pause
  // followed by a huge dt can't catapult the tank across the map.
  if (dx !== 0 || dy !== 0) {
    const tierSpeed = TANK_TIERS[p.tier]?.speed ?? 1.0;
    const speedMult = isWater(game.staticMap, p.px, p.py) ? 0.4 : 1;
    const cellsPerSec = (TANK_BASE_SPEED * tierSpeed * speedMult) / GRID;
    p.cellAccum = (p.cellAccum || 0) + cellsPerSec * dt;
    let movesLeft = Math.min(8, Math.floor(p.cellAccum));  // safety cap
    p.cellAccum -= movesLeft;
    while (movesLeft-- > 0) {
      // Primary direction
      if (tryGridMove(game, p, dx, dy, size)) {
        p.facing = Math.atan2(dy, dx);
      } else {
        // Corner handling: try sliding along the orthogonal axis. This
        // lets a tank brush the side of a wall without getting pinned
        // (matches the original collideAndSlide corner-slide behaviour,
        // but at the cell level).
        if (dx !== 0) tryGridMove(game, p, dx, 0, size);
        else if (dy !== 0) tryGridMove(game, p, 0, dy, size);
        // Either way, that tick's budget is spent (we don't "double-
        // count" a successful slide as a free cell).
        break;
      }
    }
  } else {
    // No directional input — drain any leftover accumulator so it
    // doesn't pile up and dump a burst of cells the next time the
    // player starts moving.
    p.cellAccum = 0;
  }

  // ── 3. Recompute pixel position from grid (the canonical truth). ────
  p.px = p.gridX * GRID + (size * GRID) / 2;
  p.py = p.gridY * GRID + (size * GRID) / 2;
  p.x = p.px;   // legacy alias (used by placeWall, tryFire, combat)
  p.y = p.py;

  // ── 4. Turret aim (UNCHANGED from the pixel era — still smooth). ────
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

  // ── 5. Fire / build (UNCHANGED from the pixel era). ─────────────────
  // The fire path still uses p.x / p.y for muzzle origin (p.x === p.px
  // after step 3) and the radius from p.size via radiusForMass. Recoil
  // is removed — grid motion has no "push back".
  const wantsFire = (flags & INPUT.FIRE) || !!p.autoFire;
  if (wantsFire) game.tryFire(p, now);
  if ((flags & INPUT.BUILD) && typeof p.inputMx === 'number') {
    if (now - (p.lastBuildAt || 0) > 90) {
      p.lastBuildAt = now;
      // Phase 4a: routes BUILD enum modes 4..8 to the new building
      // system (Game.placeBuildingAt). Modes 1..3 keep the legacy
      // path so v0.1 wire clients still work.
      if (typeof game.placeBuildingAt === 'function' &&
          p.buildMode >= 4) {
        game.placeBuildingAt(p, p.buildMode, p.inputMx, p.inputMy);
      } else {
        game.placeWall(p, p.buildMode, p.inputMx, p.inputMy);
      }
    }
  }
}

module.exports = { updatePlayer, collideAndSlide, tryGridMove };
