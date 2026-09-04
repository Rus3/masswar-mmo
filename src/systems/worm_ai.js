// MassWar — server: worm AI tick (Phase 8: TZ v0.6 §9).
//
// Thin wrapper around `WormManager.tick` that owns the per-game
// `worms` map and exposes the canonical entry points used by
// `Game` (constructor + Game.tick + Game.buildSnapshot). Kept in
// src/systems/* to mirror the layout of bot_ai / buildings /
// doors — the heavy logic lives in src/worm.js (the entity +
// manager classes), and this file just wires it into the
// orchestrator shape.
const { WormManager } = require('../worm');

function tickWorms(game, dt, now) {
  if (!game || !game.worms) return;
  game.worms.tick(game, dt, now);
}

function spawnWorms(game, count) {
  if (!game || !game.worms) return 0;
  if (!game.staticMap) return 0;
  return game.worms.spawn(count, game.staticMap, game.buildings || [], game.players);
}

function snapshotWorms(game) {
  if (!game || !game.worms) return [];
  const out = [];
  for (const w of game.worms.worms.values()) {
    out.push({
      id: w.id,
      x: Math.round(w.x * 10) / 10,
      y: Math.round(w.y * 10) / 10,
      size: w.size,
      hp: w.hp,
      killsThisCycle: w.killsThisCycle,
      nextDropAt: w.nextDropAt,
    });
  }
  return out;
}

module.exports = { tickWorms, spawnWorms, snapshotWorms };
