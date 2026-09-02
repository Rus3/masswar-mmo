// MassWar — server: item pickups.
// Phase 0: no items at all (coin system comes in Phase 2).
// `randomSpot()` is kept for future phases to place coins.
const { TILE, WORLD_W, WORLD_H } = require('../constants');

function randomSpot() {
  return [
    TILE + Math.random() * (WORLD_W - 2 * TILE),
    TILE + Math.random() * (WORLD_H - 2 * TILE),
  ];
}

function tickPickups(game) {
  // No items in Phase 0. Coin pickups come in Phase 2.
}

module.exports = { tickPickups, randomSpot };
