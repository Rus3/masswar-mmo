// MassWar — wall / obstacle module
const { TILE, BRICK_HP, STEEL_HP, WORLD_W, WORLD_H } = require('./constants');

let _id = 0;
const nextId = () => ++_id;

// Wall types
const TYPE_BRICK = 0;
const TYPE_STEEL = 1;
const TYPE_MINE = 2;
const TYPE_TREE = 3;   // visual cover, no collision
const TYPE_WATER = 4;  // slows movement

function makeWall(type, x, y) {
  return {
    id: nextId(),
    type,
    x, y,                       // top-left
    w: TILE, h: TILE,
    hp: type === TYPE_BRICK ? BRICK_HP : (type === TYPE_STEEL ? STEEL_HP : 1),
    maxHp: type === TYPE_BRICK ? BRICK_HP : (type === TYPE_STEEL ? STEEL_HP : 1),
    // for mines
    armedAt: type === TYPE_MINE ? Date.now() + 800 : 0,
    owner: -1,
  };
}

// Grid-based collision lookup. Walls live on tile grid (1 tile = 1 cell).
// Each cell: null | wallRef.
function buildGrid(walls) {
  const cols = Math.floor(WORLD_W / TILE);
  const rows = Math.floor(WORLD_H / TILE);
  const grid = new Array(cols * rows).fill(null);
  for (const w of walls) {
    if (w.type === TYPE_TREE) continue; // trees don't block
    const cx = Math.floor(w.x / TILE);
    const cy = Math.floor(w.y / TILE);
    if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
    grid[cy * cols + cx] = w;
  }
  return { grid, cols, rows };
}

function getCell(gridObj, tx, ty) {
  const { grid, cols, rows } = gridObj;
  if (tx < 0 || ty < 0 || tx >= cols || ty >= rows) return null;
  return grid[ty * cols + tx];
}

// Test if a tank-circle (cx, cy, r) collides with any wall tile.
// Returns { wall, nx, ny, depth } or null.
function collideCircleWalls(gridObj, cx, cy, r) {
  const { cols, rows } = gridObj;
  const minX = Math.floor((cx - r) / TILE);
  const maxX = Math.floor((cx + r) / TILE);
  const minY = Math.floor((cy - r) / TILE);
  const maxY = Math.floor((cy + r) / TILE);
  for (let ty = minY; ty <= maxY; ty++) {
    for (let tx = minX; tx <= maxX; tx++) {
      const w = getCell(gridObj, tx, ty);
      if (!w) continue;
      if (w.type === TYPE_TREE || w.type === TYPE_MINE) continue;
      // closest point on tile to circle center
      const closestX = Math.max(w.x, Math.min(cx, w.x + w.w));
      const closestY = Math.max(w.y, Math.min(cy, w.y + w.h));
      const dx = cx - closestX;
      const dy = cy - closestY;
      const d2 = dx*dx + dy*dy;
      if (d2 < r*r) {
        const d = Math.sqrt(d2) || 0.0001;
        return {
          wall: w,
          nx: dx / d,
          ny: dy / d,
          depth: r - d,
        };
      }
    }
  }
  return null;
}

function damageWall(wall, dmg) {
  if (wall.type === TYPE_STEEL) return false;
  wall.hp -= dmg;
  return wall.hp <= 0;
}

// Remove dead walls from list and grid.
function pruneDeadWalls(walls, gridObj) {
  const { grid, cols } = gridObj;
  for (let i = walls.length - 1; i >= 0; i--) {
    const w = walls[i];
    if (w.hp <= 0 && w.type !== TYPE_MINE) {
      const cx = Math.floor(w.x / TILE);
      const cy = Math.floor(w.y / TILE);
      if (grid[cy * cols + cx] === w) grid[cy * cols + cx] = null;
      walls.splice(i, 1);
    }
  }
}

module.exports = {
  TYPE_BRICK, TYPE_STEEL, TYPE_MINE, TYPE_TREE, TYPE_WATER,
  makeWall, buildGrid, getCell, collideCircleWalls, damageWall, pruneDeadWalls,
};
