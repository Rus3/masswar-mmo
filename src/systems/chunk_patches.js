// MassWar — TZ v11 F4: chunk patches for the layered client renderer.
// Tracks cell-level diffs from the seed map (broken bricks + player
// buildings) so a 15 Hz snapshot never repeats the full static world.
// Codes mirror public/js/engine/layers.js#KIND_CODES.

const { BUILDING_LAYER, BUILDING_SIZE, TILES_X, TILES_Y } = require('../constants');

const KIND_CODES = {
  spawn: 8, key_flag: 9, conveyor: 10, teleport: 11,
  wall: 20, door: 21, factory: 22, gun: 23, mine: 24, bot_factory: 25,
};

function ensurePatches(game) {
  if (!game.tilePatches) game.tilePatches = new Map();
  return game.tilePatches;
}

function patchKey(tx, ty) {
  return ty * TILES_X + tx;
}

function setTilePatch(game, tx, ty, field, val) {
  if (tx < 0 || ty < 0 || tx >= TILES_X || ty >= TILES_Y) return;
  const map = ensurePatches(game);
  const key = patchKey(tx, ty);
  let e = map.get(key);
  if (!e) { e = { tx, ty }; map.set(key, e); }
  e[field] = val;
}

function recordBrickBroken(game, tx, ty) {
  setTilePatch(game, tx, ty, 'flat', 0);
}

function buildingCells(b) {
  const size = BUILDING_SIZE[b.kind] || 1;
  const layer = BUILDING_LAYER[b.kind] || 0;
  const code = KIND_CODES[b.kind] || 0;
  const cells = [];
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      cells.push({ tx: b.gridX + dx, ty: b.gridY + dy, layer, code });
    }
  }
  return cells;
}

function recordBuildingChange(game, b, added) {
  if (!b || !KIND_CODES[b.kind]) return;
  for (const c of buildingCells(b)) {
    setTilePatch(game, c.tx, c.ty, c.layer === 0 ? 'flat' : 'vol', added ? c.code : 0);
  }
}

function listPatches(game) {
  return Array.from(ensurePatches(game).values());
}

module.exports = { KIND_CODES, recordBrickBroken, recordBuildingChange, listPatches, buildingCells, setTilePatch };
