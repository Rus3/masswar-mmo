// MassWar — ammo pickup unit tests (v0.3.1-pre3 GLOW sprint).
//
// Covers:
//   1. makeAmmoPickup factory — shape, validation, default amount
//   2. weightedAmmoType — distribution matches AMMO_POOL_WEIGHTS
//   3. seedAmmoPool — fills `game.items` with the requested count
//      of ammo pickups at walkable cells
//   4. tickPickups ammo branch — pickup refills player.inventory
//      and emits an EV.PICKUP event with {type:'ammo', ammoType, amount}
//
// Pure unit tests (no live server). Mock `game` like spawn_tiers.js
// does — minimal fields the functions actually touch.

const {
  AMMO_TYPES, AMMO_PICKUP_AMOUNT, AMMO_POOL_TARGET,
  AMMO_POOL_WEIGHT_URANIUM, AMMO_POOL_WEIGHT_PLUTONIUM, AMMO_POOL_WEIGHT_THORIUM,
  EV,
} = require('../src/constants');
const { makeAmmoPickup, makeCoin, pickupCoin } = require('../src/coins');
const {
  tickPickups, seedAmmoPool, weightedAmmoType, liveAmmoCount,
} = require('../src/systems/items');
const { buildInitialMap } = require('../src/world');

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; }
  else { failed++; console.log('  FAIL', msg); }
}
function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

function makeGame() {
  return {
    items: [],
    players: new Map(),
    staticMap: buildInitialMap(42),
    events: [],
    emitEvent(ev) { this.events.push(ev); },
  };
}

// ────────────────────────────────────────────────────────────────────
console.log('[ammo-pickup] case 1: makeAmmoPickup — default amount');
{
  const p = makeAmmoPickup('uranium', 100, 200);
  assert(p.id > 0, 'id is positive');
  assert(p.type === 'ammo', 'type = ammo');
  assert(p.ammoType === 'uranium', 'ammoType = uranium');
  assert(p.amount === AMMO_PICKUP_AMOUNT.uranium, `default amount = ${AMMO_PICKUP_AMOUNT.uranium}`);
  assert(eq([p.x, p.y], [100, 200]), 'x/y passed through');
  assert(p.pickedUpAt === 0, 'pickedUpAt = 0 on fresh spawn');
}

console.log('[ammo-pickup] case 2: makeAmmoPickup — explicit amount override');
{
  const p = makeAmmoPickup('thorium', 0, 0, 99);
  assert(p.amount === 99, 'explicit amount wins over default');
}

console.log('[ammo-pickup] case 3: makeAmmoPickup — invalid ammoType throws');
{
  let threw = false;
  try { makeAmmoPickup('pluton', 0, 0); }
  catch (e) { threw = true; }
  assert(threw, 'invalid ammoType throws');
}

console.log('[ammo-pickup] case 4: makeAmmoPickup — all 3 ammo types supported');
{
  for (const t of AMMO_TYPES) {
    const p = makeAmmoPickup(t, 0, 0);
    assert(p.ammoType === t, `ammoType = ${t} accepted`);
    assert(p.amount === AMMO_PICKUP_AMOUNT[t], `amount default for ${t} = ${AMMO_PICKUP_AMOUNT[t]}`);
  }
}

console.log('[ammo-pickup] case 5: weightedAmmoType — distribution matches weights');
{
  const N = 9000;  // 3 × 3000 — enough to be statistically stable
  let nU = 0, nP = 0, nT = 0;
  for (let i = 0; i < N; i++) {
    const t = weightedAmmoType();
    if (t === 'uranium') nU++;
    else if (t === 'plutonium') nP++;
    else if (t === 'thorium') nT++;
  }
  const totalWeight = AMMO_POOL_WEIGHT_URANIUM + AMMO_POOL_WEIGHT_PLUTONIUM + AMMO_POOL_WEIGHT_THORIUM;
  const expectedU = N * AMMO_POOL_WEIGHT_URANIUM / totalWeight;
  const expectedP = N * AMMO_POOL_WEIGHT_PLUTONIUM / totalWeight;
  const expectedT = N * AMMO_POOL_WEIGHT_THORIUM / totalWeight;
  // Tolerance: ±5% of N (generous for RNG but catches broken distributions).
  const tol = N * 0.05;
  assert(Math.abs(nU - expectedU) < tol, `uranium count ${nU} within ±${tol.toFixed(0)} of ${expectedU.toFixed(0)}`);
  assert(Math.abs(nP - expectedP) < tol, `plutonium count ${nP} within ±${tol.toFixed(0)} of ${expectedP.toFixed(0)}`);
  assert(Math.abs(nT - expectedT) < tol, `thorium count ${nT} within ±${tol.toFixed(0)} of ${expectedT.toFixed(0)}`);
}

console.log('[ammo-pickup] case 6: seedAmmoPool — fills pool to target count');
{
  const game = makeGame();
  seedAmmoPool(game, 30);
  assert(game.items.length === 30, `items length = 30 (got ${game.items.length})`);
  assert(liveAmmoCount(game) === 30, `liveAmmoCount = 30 (got ${liveAmmoCount(game)})`);
  for (const it of game.items) {
    assert(it.type === 'ammo', 'every item is type ammo');
    assert(AMMO_TYPES.includes(it.ammoType), `ammoType valid (${it.ammoType})`);
    assert(typeof it.amount === 'number' && it.amount > 0, `amount positive (${it.amount})`);
    assert(Number.isFinite(it.x) && Number.isFinite(it.y), 'coords finite');
  }
}

console.log('[ammo-pickup] case 7: seedAmmoPool — default uses AMMO_POOL_TARGET');
{
  const game = makeGame();
  seedAmmoPool(game);  // no target → default
  assert(game.items.length === AMMO_POOL_TARGET, `default target = ${AMMO_POOL_TARGET}`);
}

console.log('[ammo-pickup] case 8: tickPickups — ammo pickup refills inventory');
{
  const game = makeGame();
  // Player standing at the ammo position.
  const p = {
    id: 'p1',
    alive: true,
    px: 200, py: 200,
    inventory: { uranium: 0, plutonium: 0, thorium: 0 },
  };
  game.players.set('p1', p);
  // Place an ammo box 5 px from the player (within COIN_PICKUP_RADIUS_PX=20).
  game.items.push(makeAmmoPickup('plutonium', 200, 205));
  tickPickups(game);
  assert(p.inventory.plutonium === AMMO_PICKUP_AMOUNT.plutonium,
    `inventory.plutonium = ${AMMO_PICKUP_AMOUNT.plutonium} (got ${p.inventory.plutonium})`);
  assert(game.items[0].pickedUpAt > 0, 'ammo marked pickedUp');
  assert(game.events.length === 1, '1 event emitted');
  assert(game.events[0].t === EV.PICKUP, 'event type = EV.PICKUP');
  assert(game.events[0].type === 'ammo', 'event type field = ammo');
  assert(game.events[0].ammoType === 'plutonium', 'event ammoType = plutonium');
  assert(game.events[0].amount === AMMO_PICKUP_AMOUNT.plutonium,
    `event amount = ${AMMO_PICKUP_AMOUNT.plutonium}`);
  assert(game.events[0].by === 'p1', 'event.by = p1');
}

console.log('[ammo-pickup] case 9: tickPickups — ammo pickup is additive');
{
  const game = makeGame();
  const p = {
    id: 'p1', alive: true, px: 0, py: 0,
    inventory: { uranium: 7, plutonium: 3, thorium: 0 },
  };
  game.players.set('p1', p);
  game.items.push(makeAmmoPickup('uranium', 0, 5));
  game.items.push(makeAmmoPickup('uranium', 0, 10));
  tickPickups(game);
  assert(p.inventory.uranium === 7 + 2 * AMMO_PICKUP_AMOUNT.uranium,
    `uranium stacked: 7 + 2×${AMMO_PICKUP_AMOUNT.uranium} (got ${p.inventory.uranium})`);
  assert(game.events.length === 2, '2 pickup events');
}

console.log('[ammo-pickup] case 10: tickPickups — ammo too far = no pickup');
{
  const game = makeGame();
  const p = {
    id: 'p1', alive: true, px: 0, py: 0,
    inventory: { uranium: 0, plutonium: 0, thorium: 0 },
  };
  game.players.set('p1', p);
  // 1000 px away — well outside COIN_PICKUP_RADIUS_PX=20.
  game.items.push(makeAmmoPickup('thorium', 1000, 1000));
  tickPickups(game);
  assert(p.inventory.thorium === 0, 'no pickup when too far');
  assert(game.events.length === 0, 'no event emitted');
  assert(game.items[0].pickedUpAt === 0, 'ammo still live');
}

console.log('[ammo-pickup] case 11: tickPickups — ammo + coin coexist (both pickable)');
{
  const game = makeGame();
  const p = {
    id: 'p1', alive: true, px: 50, py: 50,
    inventory: { uranium: 0, plutonium: 0, thorium: 0 },
  };
  game.players.set('p1', p);
  // Legacy U/P/T coin (denom=10) at (51, 51) — well inside radius.
  game.items.push(makeCoin('uranium', 10, 51, 51));
  // Ammo box at (52, 52) — also inside radius.
  game.items.push(makeAmmoPickup('thorium', 52, 52));
  tickPickups(game);
  // The `break` in tickPickups exits the inner per-player loop after
  // a successful pickup, but the outer per-item loop continues — so
  // BOTH items get picked up in one tick (the player is the same for
  // both). The "one pickup per item per tick" rule is per (item,
  // player) pair, not per item globally.
  assert(game.items.every(it => it.pickedUpAt > 0), 'both items picked up');
  assert(game.events.length === 2, '2 pickup events');
  const evTypes = game.events.map(e => e.type).sort();
  assert(eq(evTypes, ['ammo', 'uranium']),
    `event types = ['ammo','uranium'] (got ${JSON.stringify(evTypes)})`);
}

// ────────────────────────────────────────────────────────────────────
const total = passed + failed;
console.log(`\n[ammo-pickup] ${passed}/${total} passed`);
if (failed > 0) process.exit(1);
