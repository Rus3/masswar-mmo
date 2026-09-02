// MassWar — server: HP regen + effect decay (per-tick).
// Phase 1: regen caps at the tier-locked `p.maxHp` (set in makePlayer from
// TANK_TIERS[tier].hp). The legacy mass-based maxHpForMass() is still
// exported for any caller that constructs a bare p object without a tier.
const { HP_REGEN_PER_SEC } = require('../constants');

function tickRegen(game, dt) {
  const now = Date.now();
  for (const p of game.players.values()) {
    if (!p.alive) continue;
    const cap = p.maxHp || 100;
    p.hp = Math.min(cap, p.hp + HP_REGEN_PER_SEC * dt);
    for (const k of Object.keys(p.effects)) {
      if (p.effects[k] <= now) delete p.effects[k];
    }
  }
}

module.exports = { tickRegen };
