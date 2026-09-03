// MassWar — coin system unit test (Phase 2: TZ v0.6 §5.2).
// Pure-CommonJS — no server, no network. Mirrors the style of tests/walls.js
// (8+ assertions, exit 0 on PASS, plain Node, no test framework).
const {
  RESOURCE_TYPES, COIN_DENOMS, COIN_DENOM_WEIGHTS,
} = require('../src/constants');
const {
  makeCoin, randomCoin, pickupCoin,
  breakIntoDenoms, randomCellNear,
} = require('../src/coins');
const { makePlayer, totalResources, takeInventoryFraction } = require('../src/player');
const { buildInitialMap } = require('../src/world');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }

function main() {
  // 1. makeCoin returns correct shape with id>0, type, denom, x, y, pickedUpAt=0.
  const c1 = makeCoin('uranium', 10, 100, 200);
  if (c1.id === undefined || c1.id <= 0) {
    fail('makeCoin-id', `expected id > 0, got ${c1.id}`);
  } else if (c1.type !== 'uranium' || c1.denom !== 10 || c1.x !== 100 || c1.y !== 200) {
    fail('makeCoin-shape', `unexpected fields: ${JSON.stringify(c1)}`);
  } else if (c1.pickedUpAt !== 0) {
    fail('makeCoin-pickedUpAt', `expected pickedUpAt=0, got ${c1.pickedUpAt}`);
  } else {
    pass(`makeCoin-shape (id=${c1.id})`);
  }

  // 2. randomCoin returns a valid {type, denom} 100 times in a row.
  let bad = 0;
  for (let i = 0; i < 100; i++) {
    const r = randomCoin();
    if (!r || !RESOURCE_TYPES.includes(r.type) || !COIN_DENOMS.includes(r.denom)) bad++;
  }
  if (bad > 0) fail('randomCoin', `${bad}/100 randomCoin() calls returned invalid type/denom`);
  else pass('randomCoin (100 valid rolls)');

  // Weights sum to 1.0 (defensive).
  const wsum = (COIN_DENOM_WEIGHTS[1] || 0) + (COIN_DENOM_WEIGHTS[10] || 0) + (COIN_DENOM_WEIGHTS[100] || 0);
  if (Math.abs(wsum - 1) > 0.001) fail('weights-sum', `expected weights sum ≈ 1, got ${wsum}`);
  else pass('weights-sum (1.0)');

  // 3. breakIntoDenoms(123) → {100: 1, 10: 2, 1: 3} (greedy).
  const r3 = breakIntoDenoms(123);
  if (r3[100] !== 1 || r3[10] !== 2 || r3[1] !== 3) {
    fail('breakIntoDenoms-123', `expected {100:1,10:2,1:3}, got ${JSON.stringify(r3)}`);
  } else pass('breakIntoDenoms-123');

  // 4. breakIntoDenoms(0) → all zero.
  const r4 = breakIntoDenoms(0);
  if (r4[100] !== 0 || r4[10] !== 0 || r4[1] !== 0) {
    fail('breakIntoDenoms-0', `expected all zero, got ${JSON.stringify(r4)}`);
  } else pass('breakIntoDenoms-0');

  // 5. breakIntoDenoms(99) → {100: 0, 10: 9, 1: 9}.
  const r5 = breakIntoDenoms(99);
  if (r5[100] !== 0 || r5[10] !== 9 || r5[1] !== 9) {
    fail('breakIntoDenoms-99', `expected {100:0,10:9,1:9}, got ${JSON.stringify(r5)}`);
  } else pass('breakIntoDenoms-99');

  // 6. pickupCoin mutates player.inventory[coin.type] and sets pickedUpAt.
  const p6 = makePlayer('P6', null);
  const c6 = makeCoin('plutonium', 10, 50, 50);
  const before = p6.inventory.plutonium;
  pickupCoin(c6, p6, 12345);
  if (p6.inventory.plutonium !== before + 10) {
    fail('pickupCoin-inv', `expected plutonium +=10 (was ${before}, now ${p6.inventory.plutonium})`);
  } else if (c6.pickedUpAt !== 12345) {
    fail('pickupCoin-time', `expected pickedUpAt=12345, got ${c6.pickedUpAt}`);
  } else pass('pickupCoin (inv+10, pickedUpAt set)');

  // 7. totalResources on {5, 10, 0} → 15.
  const t7 = totalResources({ inventory: { uranium: 5, plutonium: 10, thorium: 0 } });
  if (t7 !== 15) fail('totalResources', `expected 15, got ${t7}`);
  else pass('totalResources (15)');

  // 8. takeInventoryFraction(0.7) on {10, 5, 0} → {7, 3, 0}; inventory → {3, 2, 0}.
  const p8 = makePlayer('P8', null);
  p8.inventory = { uranium: 10, plutonium: 5, thorium: 0 };
  const taken = takeInventoryFraction(p8, 0.7);
  if (taken.uranium !== 7 || taken.plutonium !== 3 || taken.thorium !== 0) {
    fail('takeInventoryFraction-take', `expected {7,3,0}, got ${JSON.stringify(taken)}`);
  } else if (p8.inventory.uranium !== 3 || p8.inventory.plutonium !== 2 || p8.inventory.thorium !== 0) {
    fail('takeInventoryFraction-remain', `expected remaining {3,2,0}, got ${JSON.stringify(p8.inventory)}`);
  } else pass('takeInventoryFraction (0.7 → {7,3,0})');

  // 9. randomCellNear returns a px coordinate inside the world bounds,
  //    and the cell it lands on is walkable (or the last-ditch fallback
  //    at the death cell). Quick smoke against the seed=42 map.
  const map = buildInitialMap(42);
  const c9 = randomCellNear(map, 62, 46, 3);  // map centre, 3-cell radius
  if (!c9 || typeof c9.x !== 'number' || typeof c9.y !== 'number') {
    fail('randomCellNear', `bad return: ${JSON.stringify(c9)}`);
  } else if (c9.x < 0 || c9.x > 4000 || c9.y < 0 || c9.y > 3000) {
    fail('randomCellNear-bounds', `out of world: ${JSON.stringify(c9)}`);
  } else {
    pass(`randomCellNear (x=${c9.x}, y=${c9.y})`);
  }

  console.log(exitCode === 0 ? 'COINS OK' : 'COINS FAIL');
  process.exit(exitCode);
}

main();
