// MassWar — server: HP regen + effect decay (per-tick).
const { HP_REGEN_PER_SEC } = require('../constants');
const { maxHpForMass } = require('../player');

function tickRegen(game, dt) {
  const now = Date.now();
  for (const p of game.players.values()) {
    if (!p.alive) continue;
    p.hp = Math.min(maxHpForMass(p.mass), p.hp + HP_REGEN_PER_SEC * dt);
    for (const k of Object.keys(p.effects)) {
      if (p.effects[k] <= now) delete p.effects[k];
    }
  }
}

module.exports = { tickRegen };
