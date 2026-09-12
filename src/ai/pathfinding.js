// MassWar — simple A* pathfinding (Phase 7: TZ v0.6 §9.3).
//
// Grid-based, 4-connected (no diagonal moves). Manhattan heuristic.
// Runs only against the static map (brick/steel/water) + player-built
// buildings whose `layer === 1` (wall/door/gun/mine/bot_factory).
// Coins, bushes, conveyors, teleports, and layer-0 buildings (spawn /
// key_flag / factory) are NOT obstacles for the bot's A* — they are
// passable for the AI's planning purposes.
//
// The function returns a list of waypoint cells, EXCLUDING the start
// (so the caller can simply consume the first element as "next step").
// An empty list means "unreachable" or "cap exceeded".
//
// Parameters:
//   map            — the staticMap from `buildInitialMap`. Must have
//                    `.tiles` and the standard `TILES_X * TILES_Y` shape.
//   buildings      — array of building records (game.buildings). Each
//                    record needs `.gridX`, `.gridY`, `.size`, `.layer`.
//                    Destroyed buildings (`.destroyedAt`) are skipped.
//   size           — the bot's footprint size in cells (2, 3, 4, or 5).
//   startCell      — `{ gridX, gridY }` top-left of the bot.
//   goalCell       — `{ gridX, gridY }` top-left of the goal (where
//                    the bot wants to land).
//   maxExpansions  — safety cap on A* node expansions. Default 2000
//                    (≈ 0.5 ms on the 125×93 map).
//
// Returns: `Array<{ gridX, gridY }>` of waypoints from start+1 onward.
//          Empty array if no path exists or the cap was hit.
const { TILES_X, TILES_Y, BUILDING_LAYER } = require('../constants');

// True iff a single cell (tx, ty) is walkable for a `size`×`size`
// footprint. Combines the static-map check (isWalkable) with the
// layer-1 building collision. Trees / sand / coins / layer-0
// buildings pass.
function isCellWalkableForBot(map, buildings, size, tx, ty) {
  // Out of bounds (whole footprint must be inside the map).
  if (size < 1) return false;
  if (tx < 0 || ty < 0) return false;
  if (tx + size > TILES_X || ty + size > TILES_Y) return false;
  // Static map: any brick/steel/water inside the footprint blocks.
  if (map && map.tiles) {
    const tiles = map.tiles;
    for (let dy = 0; dy < size; dy++) {
      const row = (ty + dy) * TILES_X;
      for (let dx = 0; dx < size; dx++) {
        // v0.3.0-pre33: sparse Map — .get(idx) || 0.
        const t = tiles.get(row + tx + dx) || 0;
        // 1 = brick, 2 = steel, 3 = water. Trees (4) and sand/empty
        // (0) are passable for the bot.
        if (t === 1 || t === 2 || t === 3) return false;
      }
    }
  }
  // Buildings: layer-1 (volumetric) blocks the bot. Doors are normally
  // a layer-1 block, but the A* doesn't model Phase 5's key-flag
  // allowance — bots go around doors. That's a deliberate simplification
  // (Phase 7 acceptance criteria).
  if (buildings) {
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (!b) continue;
      if (b.destroyedAt) continue;
      if (BUILDING_LAYER[b.kind] !== 1) continue;
      // AABB overlap: [b.gridX, b.gridX + b.size) ∩ [tx, tx + size) and
      // same for Y. If both intersect, this building overlaps the
      // bot's footprint and blocks the move.
      if (b.gridX + b.size <= tx) continue;
      if (b.gridY + b.size <= ty) continue;
      if (b.gridX >= tx + size) continue;
      if (b.gridY >= ty + size) continue;
      return false;
    }
  }
  return true;
}

// Reconstruct the path from the goal back to the start using the
// `cameFrom` map. Returns the list of cells from start+1 onward.
function reconstruct(cameFrom, startKey, goalKey) {
  const out = [];
  let cur = goalKey;
  while (cur && cur !== startKey) {
    const [gx, gy] = cur.split(',').map(Number);
    out.push({ gridX: gx, gridY: gy });
    cur = cameFrom.get(cur);
  }
  out.reverse();
  return out;
}

// Manhattan distance — admissible heuristic for 4-connected grid.
function heuristic(ax, ay, bx, by) {
  return Math.abs(ax - bx) + Math.abs(ay - by);
}

function findPath(map, buildings, size, startCell, goalCell, maxExpansions = 2000) {
  if (!startCell || !goalCell) return [];
  const sx = startCell.gridX, sy = startCell.gridY;
  const gx = goalCell.gridX, gy = goalCell.gridY;

  // Trivial case: already at the goal.
  if (sx === gx && sy === gy) return [];

  // Open / closed sets. We use plain arrays + an "open" Set of keys for
  // membership; this is fast enough for `maxExpansions = 2000`.
  const open = [{ x: sx, y: sy, g: 0, f: heuristic(sx, sy, gx, gy) }];
  const openKeys = new Set([sx + ',' + sy]);
  const cameFrom = new Map();
  const gScore = new Map();
  gScore.set(sx + ',' + sy, 0);

  // Goal cell must be a valid landing cell (whole footprint walkable).
  if (!isCellWalkableForBot(map, buildings, size, gx, gy)) {
    // Goal itself isn't walkable — bail out (don't try to "snap" the
    // goal to a neighbour; that's a Phase 11 polish).
    return [];
  }

  // Directions: up / right / down / left. The bot moves by 1 cell at a
  // time (the motion step scales this up to the full size, but the A*
  // step is in cell units).
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  let expansions = 0;

  while (open.length > 0) {
    // Pop the lowest-f node. Linear scan is fine for ≤2000 entries.
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestIdx].f) { bestIdx = i; }
    }
    const cur = open.splice(bestIdx, 1)[0];
    const curKey = cur.x + ',' + cur.y;
    openKeys.delete(curKey);

    // Goal reached?
    if (cur.x === gx && cur.y === gy) {
      return reconstruct(cameFrom, sx + ',' + sy, curKey);
    }

    expansions++;
    if (expansions > maxExpansions) return [];  // cap hit

    for (const [dx, dy] of DIRS) {
      const nx = cur.x + dx, ny = cur.y + dy;
      const nKey = nx + ',' + ny;
      if (!isCellWalkableForBot(map, buildings, size, nx, ny)) continue;
      const tentativeG = cur.g + 1;
      const existingG = gScore.has(nKey) ? gScore.get(nKey) : Infinity;
      if (tentativeG < existingG) {
        cameFrom.set(nKey, curKey);
        gScore.set(nKey, tentativeG);
        const f = tentativeG + heuristic(nx, ny, gx, gy);
        if (!openKeys.has(nKey)) {
          open.push({ x: nx, y: ny, g: tentativeG, f });
          openKeys.add(nKey);
        } else {
          // Already in the open set — update its f in place.
          for (let i = 0; i < open.length; i++) {
            if (open[i].x === nx && open[i].y === ny) {
              open[i].g = tentativeG;
              open[i].f = f;
              break;
            }
          }
        }
      }
    }
  }
  return [];  // exhausted — no path
}

module.exports = { findPath, isCellWalkableForBot };
