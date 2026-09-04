// MassWar — server: HP regen + effect decay + sand DOT (per-tick).
// Phase 1: regen caps at the tier-locked `p.maxHp` (set in makePlayer from
// TANK_TIERS[tier].hp). The legacy mass-based maxHpForMass() is still
// exported for any caller that constructs a bare p object without a tier.
//
// Phase 9 (TZ v0.6 §8.1, additive): sand DOT. While a player is standing
// on a sand cell, their tier determines how fast they bleed HP (medium
// 5 HP/s, heavy 20 HP/s; scout/light immune). At HP ≤ 0 the player dies
// with `deathReason = 'sand'` (SAND_DAMAGE_SOURCE). Like worm-kills, the
// regular Game.killPlayer path is BYPASSED because the TZ §8 says the
// tank "тонет" (drowns) — no inventory drop, no 70/30 split. The
// killer is `null`; stats.kills is NOT bumped (sand is environmental,
// not a player kill).
const {
  HP_REGEN_PER_SEC, SAND_DOT_PER_SEC, SAND_DAMAGE_SOURCE, EV, RESPAWN_DELAY_MS,
  GRID,
} = require('../constants');
const { isSandCell } = require('../world');

function tickRegen(game, dt) {
  const now = Date.now();
  for (const p of game.players.values()) {
    if (!p.alive) continue;
    const cap = p.maxHp || 100;
    p.hp = Math.min(cap, p.hp + HP_REGEN_PER_SEC * dt);
    // Phase 9: sand DOT. Read the player's CURRENT center cell — same
    // model as the speed penalty in player_motion.js. scout/light are
    // immune (SAND_DOT_PER_SEC === 0) so we early-out cheaply.
    const dot = SAND_DOT_PER_SEC[p.tier] || 0;
    if (dot > 0) {
      const isSand = isSandCell(game.staticMap,
        Math.floor(p.px / GRID), Math.floor(p.py / GRID));
      if (isSand) {
        p.hp -= dot * dt;
        if (p.hp <= 0) {
          // Sand kill: no loot drop (TZ §8 "тонет"), respawn in 30 s,
          // deathReason = 'sand' so the client can show a different
          // "you drowned in sand" message. Mirror the worm-kill path in
          // src/worm.js (direct write — bypass Game.killPlayer's
          // 70/30 split). stats.kills is NOT bumped (no killer).
          p.hp = 0;
          p.alive = false;
          p.deaths++;
          p.deathReason = SAND_DAMAGE_SOURCE;
          p.respawnAt = now + RESPAWN_DELAY_MS;
          p.spectateId = null;  // free-look on respawn (no killer)
          if (game.emitEvent) {
            game.emitEvent({
              t: EV.DAMAGE,
              playerId: p.id,
              kind: 'sand',
              dmg: dot * dt,
              x: Math.round(p.px),
              y: Math.round(p.py),
            });
          }
        }
      }
    }
    for (const k of Object.keys(p.effects)) {
      if (p.effects[k] <= now) delete p.effects[k];
    }
  }
}

module.exports = { tickRegen };
