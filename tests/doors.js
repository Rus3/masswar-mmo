// MassWar — Phase 5 unit tests: Key-Flag + door passability.
//
// Verifies the core mechanics from TZ v0.6 §6.1.1 / §6.2:
//   - tickDoors() rebuilds every player's allowedDoorOwners from the
//     current footprint each tick.
//   - Doors block movement unless the player is the door's owner OR
//     is currently standing on a foreign key_flag of the door's owner.
//   - Walking off the flag re-locks the doors.
//   - Own door is always passable.
//   - Destroyed door is passable.
//   - Self-built key_flag does NOT grant access to your own doors
//     (you already have access; this is a no-op by construction).

const assert = require('assert');

const { makeBuilding } = require('../src/building');
const { makePlayer, makeKeyFlagBuildingForTests } = (() => {
  // Re-export makePlayer from the production module, plus expose a
  // test-only helper to construct a key_flag record (Phase 4a makes
  // these via placeBuilding; we want to plant a flag at a known cell
  // without going through the full placement pipeline).
  const playerMod = require('../src/player');
  return {
    makePlayer: playerMod.makePlayer,
    // The key_flag is just a building; the helper is here for
    // readability and to keep the test self-contained.
    makeKeyFlagBuildingForTests: (id, gridX, gridY, owner) => makeBuilding(
      'key_flag', gridX, gridY, owner, 'scout',
    ),
  };
})();

const { tickDoors, isDoorPassable, collectKeyFlagsUnderPlayer } =
  require('../src/systems/doors');

// Minimal Game stub: holds buildings and players. We deliberately
// avoid pulling in the real Game class because it would require a
// running server. tickDoors only reads `game.buildings` and
// `game.players`.
function makeGame() {
  return {
    buildings: [],
    players: new Map(),
  };
}

// Helper: drive a player onto a cell and run tickDoors. Returns the
// player (mutated) for convenience.
function drivePlayerOnto(p, gridX, gridY) {
  p.gridX = gridX;
  p.gridY = gridY;
  return p;
}

let pass = 0, fail = 0;
function ok(label, fn) {
  try {
    fn();
    pass++;
    console.log(`  [PASS] ${label}`);
  } catch (e) {
    fail++;
    console.log(`  [FAIL] ${label}: ${e.message}`);
  }
}

console.log('Phase 5: doors + key_flag');

// Case 1: walking on a foreign key_flag adds its owner to allowedDoorOwners.
ok('1.1: foreign key_flag → owner added to allowedDoorOwners', () => {
  const game = makeGame();
  const alice = makePlayer('Alice', 'pid-a');
  const bob   = makePlayer('Bob',   'pid-b');
  alice.id = 1; bob.id = 2;
  game.players.set(1, alice); game.players.set(2, bob);
  // Bob owns a key_flag at (5,5) — 3×3 footprint covers cells (5..7, 5..7).
  const flag = makeKeyFlagBuildingForTests(99, 5, 5, bob.id);
  game.buildings.push(flag);
  // Alice (scout, 2×2) walks onto the flag — top-left at (5,5) covers
  // (5..6, 5..6) which is inside the flag's (5..7, 5..7) footprint.
  drivePlayerOnto(alice, 5, 5);
  tickDoors(game);
  assert(alice.allowedDoorOwners.has(bob.id),
    'Alice should have Bob in allowedDoorOwners');
});

// Case 2: walking off the key_flag clears the allowance.
ok('2.1: walking off the flag → allowance cleared', () => {
  const game = makeGame();
  const alice = makePlayer('Alice', 'pid-a');
  const bob   = makePlayer('Bob',   'pid-b');
  alice.id = 1; bob.id = 2;
  game.players.set(1, alice); game.players.set(2, bob);
  const flag = makeKeyFlagBuildingForTests(99, 5, 5, bob.id);
  game.buildings.push(flag);
  // On the flag → allowed.
  drivePlayerOnto(alice, 5, 5);
  tickDoors(game);
  assert(alice.allowedDoorOwners.has(bob.id), 'should be on flag');
  // Off the flag → cleared.
  drivePlayerOnto(alice, 50, 50);
  tickDoors(game);
  assert(!alice.allowedDoorOwners.has(bob.id),
    'allowance should clear after leaving');
});

// Case 3: own key_flag does NOT add self to allowedDoorOwners (skip).
ok('3.1: own key_flag → not added to allowedDoorOwners', () => {
  const game = makeGame();
  const alice = makePlayer('Alice', 'pid-a');
  alice.id = 1;
  game.players.set(1, alice);
  const ownFlag = makeKeyFlagBuildingForTests(99, 5, 5, alice.id);
  game.buildings.push(ownFlag);
  drivePlayerOnto(alice, 5, 5);
  tickDoors(game);
  // Self is filtered out — Alice always has access to her own doors.
  assert(!alice.allowedDoorOwners.has(alice.id),
    'own key_flag should not add self to allowed set');
});

// Case 4: isDoorPassable — own door is always passable.
ok('4.1: own door → passable', () => {
  const game = makeGame();
  const alice = makePlayer('Alice', 'pid-a');
  alice.id = 1;
  const ownDoor = makeBuilding('door', 10, 10, alice.id, 'scout');
  drivePlayerOnto(alice, 10, 10);
  tickDoors(game);
  assert.strictEqual(isDoorPassable(alice, ownDoor), true,
    'own door should be passable');
});

// Case 5: isDoorPassable — foreign door blocks without allowance.
ok('5.1: foreign door without allowance → blocks', () => {
  const game = makeGame();
  const alice = makePlayer('Alice', 'pid-a');
  const bob   = makePlayer('Bob',   'pid-b');
  alice.id = 1; bob.id = 2;
  game.players.set(1, alice); game.players.set(2, bob);
  const bobDoor = makeBuilding('door', 10, 10, bob.id, 'scout');
  drivePlayerOnto(alice, 50, 50);  // far from Bob's flag
  tickDoors(game);
  assert.strictEqual(isDoorPassable(alice, bobDoor), false,
    'foreign door should block without flag allowance');
});

// Case 6: isDoorPassable — foreign door passes when standing on foreign key_flag.
ok('6.1: foreign door + on foreign flag → passable', () => {
  const game = makeGame();
  const alice = makePlayer('Alice', 'pid-a');
  const bob   = makePlayer('Bob',   'pid-b');
  alice.id = 1; bob.id = 2;
  game.players.set(1, alice); game.players.set(2, bob);
  const bobFlag = makeKeyFlagBuildingForTests(99, 5, 5, bob.id);
  const bobDoor = makeBuilding('door', 10, 10, bob.id, 'scout');
  game.buildings.push(bobFlag);
  drivePlayerOnto(alice, 5, 5);  // on Bob's flag
  tickDoors(game);
  assert.strictEqual(isDoorPassable(alice, bobDoor), true,
    'door should be passable while standing on its owner\'s key_flag');
});

// Case 7: destroyed door is passable (no leftover blocking).
ok('7.1: destroyed door → passable', () => {
  const game = makeGame();
  const alice = makePlayer('Alice', 'pid-a');
  const bob   = makePlayer('Bob',   'pid-b');
  alice.id = 1; bob.id = 2;
  game.players.set(1, alice); game.players.set(2, bob);
  const door = makeBuilding('door', 10, 10, bob.id, 'scout');
  door.destroyedAt = Date.now();
  drivePlayerOnto(alice, 10, 10);
  tickDoors(game);
  assert.strictEqual(isDoorPassable(alice, door), true,
    'destroyed door should be passable');
});

// Case 8: anonymous player (null) is blocked from foreign doors.
ok('8.1: null player → foreign door blocks', () => {
  const door = makeBuilding('door', 10, 10, 7, 'scout');
  assert.strictEqual(isDoorPassable(null, door), false,
    'null player should be blocked from foreign doors');
});

// Case 9: collectKeyFlagsUnderPlayer returns the right flag.
ok('9.1: collectKeyFlagsUnderPlayer returns overlapping flags', () => {
  const game = makeGame();
  const alice = makePlayer('Alice', 'pid-a');
  const bob   = makePlayer('Bob',   'pid-b');
  const carol = makePlayer('Carol', 'pid-c');
  alice.id = 1; bob.id = 2; carol.id = 3;
  game.players.set(1, alice); game.players.set(2, bob); game.players.set(3, carol);
  const bobFlag   = makeKeyFlagBuildingForTests(0, 5, 5, bob.id);
  const carolFlag = makeKeyFlagBuildingForTests(0, 30, 30, carol.id);
  game.buildings.push(bobFlag, carolFlag);
  drivePlayerOnto(alice, 5, 5);
  const flags = collectKeyFlagsUnderPlayer(game, alice);
  assert.strictEqual(flags.length, 1, 'should find exactly 1 flag');
  // nextId() auto-assigns, so we can't pre-set it. Instead verify the
  // owner matches Bob's id, which is a stricter property anyway.
  assert.strictEqual(flags[0].owner, bob.id, 'should be Bob\'s flag');
});

// Case 10: tickDoors with dead player leaves allowedDoorOwners empty.
ok('10.1: dead player → allowedDoorOwners empty', () => {
  const game = makeGame();
  const alice = makePlayer('Alice', 'pid-a');
  alice.id = 1; alice.alive = false;
  const bob = makePlayer('Bob', 'pid-b');
  bob.id = 2;
  game.players.set(1, alice); game.players.set(2, bob);
  const flag = makeKeyFlagBuildingForTests(99, 5, 5, bob.id);
  game.buildings.push(flag);
  drivePlayerOnto(alice, 5, 5);
  tickDoors(game);
  assert.strictEqual(alice.allowedDoorOwners.size, 0,
    'dead player should have empty allowedDoorOwners');
});

// Case 11: tickDoors is idempotent and safe to call multiple times per tick.
ok('11.1: tickDoors is idempotent', () => {
  const game = makeGame();
  const alice = makePlayer('Alice', 'pid-a');
  const bob = makePlayer('Bob', 'pid-b');
  alice.id = 1; bob.id = 2;
  game.players.set(1, alice); game.players.set(2, bob);
  const flag = makeKeyFlagBuildingForTests(99, 5, 5, bob.id);
  game.buildings.push(flag);
  drivePlayerOnto(alice, 5, 5);
  tickDoors(game);
  const set1 = new Set(alice.allowedDoorOwners);
  tickDoors(game);
  const set2 = new Set(alice.allowedDoorOwners);
  assert.deepStrictEqual([...set1].sort(), [...set2].sort(),
    'idempotent: two ticks produce the same set');
});

// Case 12: door destroyed mid-tick → tickDoors doesn't crash, allowance is irrelevant.
ok('12.1: destroyed flag mid-tick → no allowance, no crash', () => {
  const game = makeGame();
  const alice = makePlayer('Alice', 'pid-a');
  const bob = makePlayer('Bob', 'pid-b');
  alice.id = 1; bob.id = 2;
  game.players.set(1, alice); game.players.set(2, bob);
  const flag = makeKeyFlagBuildingForTests(99, 5, 5, bob.id);
  flag.destroyedAt = Date.now();  // destroyed
  game.buildings.push(flag);
  drivePlayerOnto(alice, 5, 5);
  tickDoors(game);
  assert(!alice.allowedDoorOwners.has(bob.id),
    'destroyed flag should NOT grant allowance');
});

console.log(`\nPhase 5 summary: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
console.log('DOORS OK');
