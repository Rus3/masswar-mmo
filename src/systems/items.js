// MassWar — server: item pickups (shapes, aid, powerups).
const { TILE, WORLD_W, WORLD_H, EV } = require('../constants');
const { radiusForMass, addMass, maxHpForMass } = require('../player');
const { makeAid, makePowerup, applyPowerup,
  KIND_SQUARE, KIND_TRIANGLE, KIND_CRASHER, KIND_PENTAGON, KIND_ALPHA, KIND_GREEN,
  KIND_AID, KIND_POWERUP } = require('../powerup');

function randomSpot() {
  return [
    TILE + Math.random() * (WORLD_W - 2 * TILE),
    TILE + Math.random() * (WORLD_H - 2 * TILE),
  ];
}

function tickPickups(game) {
  for (const p of game.players.values()) {
    if (!p.alive) continue;
    const r = radiusForMass(p.mass) + 4;
    for (let i = game.items.length - 1; i >= 0; i--) {
      const it = game.items[i];
      const dx = p.x - it.x, dy = p.y - it.y;
      if (dx*dx + dy*dy >= (r + it.radius) * (r + it.radius)) continue;
      // Mass pickups (square/triangle/green = static, eat-on-touch with respawn at new spot;
      // crasher/pentagon = one-shot, removed from play on eat — pre-existing behavior).
      if (it.kind === KIND_SQUARE || it.kind === KIND_TRIANGLE || it.kind === KIND_CRASHER || it.kind === KIND_PENTAGON || it.kind === KIND_GREEN) {
        addMass(p, it.mass);
        game.emitEvent({ t: EV.PICKUP, id: p.id, kind: it.kind, mass: Math.round(it.mass), x: it.x, y: it.y });
        if (it.kind === KIND_GREEN) {
          // Soft-tombstone: keep the slot, set consumedAt + radius=0 so the collision
          // check skips it and the snapshot can hide it. maybeRespawn will recycle
          // the slot with a fresh green after SHAPE_GREEN_RESPAWN_MS (60s).
          it.consumedAt = Date.now();
          it.radius = 0;
        } else {
          if (it.kind === KIND_CRASHER || it.kind === KIND_PENTAGON) it.consumedAt = Date.now();
          game.items.splice(i, 1);
        }
        continue;
      }
      // Alpha: tank bumps alpha edge case (alpha normally dies to bullets).
      if (it.kind === KIND_ALPHA) {
        addMass(p, it.mass);
        game.emitEvent({ t: EV.KILL, by: p.id, on: -1, mass: Math.round(it.mass) });
        it.consumedAt = Date.now();
        game.items.splice(i, 1);
        continue;
      }
      // Aid kit — instant HP + respawn at a new spot.
      if (it.kind === KIND_AID) {
        p.hp = Math.min(maxHpForMass(p.mass), p.hp + it.hp);
        it.consumedAt = Date.now();
        game.items[i] = makeAid(...randomSpot());
        game.emitEvent({ t: EV.PICKUP, id: p.id, kind: 'aid', hp: it.hp, x: it.x, y: it.y });
        continue;
      }
      // Powerup — apply effect, respawn at new spot.
      if (it.kind === KIND_POWERUP) {
        applyPowerup(p, it.type, Date.now());
        it.consumedAt = Date.now();
        game.items[i] = makePowerup(...randomSpot());
        game.emitEvent({ t: EV.POWERUP, id: p.id, type: it.type, x: it.x, y: it.y });
      }
    }
  }
}

module.exports = { tickPickups, randomSpot };
