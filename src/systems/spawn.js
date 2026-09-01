// MassWar — server: spawn / respawn helpers.
const { respawn } = require('../player');

function actualRespawn(game, p) {
  // Pick the player's last base if known, otherwise any base. The safe-zone
  // filter that used to live here was removed when the BR zone was deleted.
  const base = p.base || game.staticMap.bases[Math.floor(Math.random() * game.staticMap.bases.length)];
  respawn(p, base.cx, base.cy);
  p.base = base;
  p.spectateId = null;
}

module.exports = { actualRespawn };
