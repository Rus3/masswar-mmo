// MassWar — server: spawn / respawn helpers.
// Phase 1: respawn takes GRID coordinates. The player is re-snapped to
// the nearest walkable cell inside their assigned base via
// Game.snapPlayerToGrid. Phase 6 will refactor the whole respawn flow
// (kill timer, base ownership, flag/eagle interaction); for Phase 1
// the legacy `base.cx/base.cy` from the pre-grid era is converted to
// a grid cell at the interior of the base.
const { GRID } = require('../constants');
const { respawn } = require('../player');

function actualRespawn(game, p) {
  // Pick the player's last base if known, otherwise any base. The safe-zone
  // filter that used to live here was removed when the BR zone was deleted.
  const base = p.base || game.staticMap.bases[Math.floor(Math.random() * game.staticMap.bases.length)];
  p.base = base;
  p.spectateId = null;
  // Phase 1: compute a target grid cell inside the base interior
  // (top-left of a 2×2 tank footprint, one cell in from the brick border).
  // The base is 12×12 cells with a 1-cell brick border, so the interior
  // starts at (bx+1, by+1) and runs to (bx+9, by+9). We use the
  // center of that interior: (bx+4, by+4) is well clear of the walls.
  const bx = base.x / GRID;
  const by = base.y / GRID;
  const suggest = { gridX: bx + 4, gridY: by + 4 };
  game.snapPlayerToGrid(p, suggest);
  // snapPlayerToGrid has set px/py + x/y; respawn() preserves those but
  // also re-asserts hp, mass, alive, invul, effects. We hand it the
  // resolved cell coords so respawn() stays consistent.
  respawn(p, p.gridX, p.gridY);
  // Re-assert base ownership (respawn doesn't touch p.base).
  p.base = base;
}

module.exports = { actualRespawn };
