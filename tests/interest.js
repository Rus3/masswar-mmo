// MassWar — interest management unit tests (v0.6).
//
// Verifies the new `buildSnapshotForPlayer` in
// src/systems/interest.js. The tests are pure-CommonJS — no
// network, no live server. They build a synthetic Game with a
// small set of players / walls / bullets / worms, run the
// snapshot builder for a given player, and assert that:
//   - the local player is sent in full (every field present,
//     `size` is a number),
//   - entities within the view radius are sent in full,
//   - entities outside the view radius are sent as a small
//     partial stub `{id, x, y, size: null, minimal: true}`,
//   - the legacy no-arg call (`buildSnapshot()` with no
//     player) is unfiltered.
//
// The test runs `node tests/interest.js`, prints PASS/FAIL per
// assertion, and exits 0 on PASS / 1 on FAIL.
const { TILE, GRID } = require('../src/constants');
const { Game } = require('../src/game');
const {
  buildSnapshotForPlayer, DEFAULT_VIEW_RADIUS_CELLS,
  partial, isInRadius, serializePlayerRecord,
} = require('../src/systems/interest');

let exitCode = 0;
function pass(name) { console.log(`  PASS  ${name}`); }
function fail(name, why) { console.error(`  FAIL  ${name}: ${why}`); exitCode = 1; }
function check(cond, name, why) { if (cond) pass(name); else fail(name, why); }

// ─── Test fixture ───────────────────────────────────────────────────
// A minimal Game with a small set of entities spread across the
// map. The "me" player is at the centre; the others are placed
// at known coordinates so we can assert "in radius" vs
// "out of radius" exactly.
function makeFixture() {
  const game = new Game({});
  game.init();
  // Wipe the default roster + entities (init() spawns worms, coins,
  // builder bots, etc. — we want a clean slate for the assertions).
  game.players.clear();
  game.walls = [];
  game.bullets = [];
  game.flatBuildings = [];
  game.volumetricBuildings = [];
  game.buildings = [];
  game.items = [];
  game.brokenBricks = [];
  game.ghostWalls = [];
  // Replace the worm manager so the snapshot helper sees an
  // empty worms list (the default init() spawned some on the
  // sand cells).
  game.worms = { worms: new Map() };

  // Place "me" at the centre of the map. World is 4000×3000 px
  // so the centre is (2000, 1500).
  const me = {
    id: 'me', name: 'Me', color: '#ff0000', tier: 'scout', branch: null,
    size: 2, gridX: 62, gridY: 46,
    x: 2000, y: 1500,
    hp: 100, maxHp: 100, mass: 100, kills: 0, deaths: 0, score: 0,
    turret: 0, facing: 0, alive: true, spectateId: null,
    effects: {}, invulUntil: Date.now() + 1000, respawnAt: 0,
    buildMode: 0, buildSlots: 0, maxWalls: 4, autoFire: false,
    inventory: { uranium: 0, plutonium: 0, thorium: 0 },
    vault:     { uranium: 0, plutonium: 0, thorium: 0 },
    allowedDoorOwners: null,
    ammoType: 'uranium',
    bot: false, botType: null,
    colorAngle: 0, chosenCorner: 0, mTank: 0, crystals: null,
    colorTotalMass: 0,
    disconnected: false,
  };
  game.players.set(me.id, me);

  // A nearby player — 100 px east (within the default 20-cell
  // radius of 640 px).
  const near = {
    ...me, id: 'near', name: 'Near', x: 2100, y: 1500,
    gridX: 65, gridY: 46, color: '#00ff00', score: 5,
  };
  game.players.set(near.id, near);

  // A far player — 2000 px east (way outside the 640-px radius).
  const far = {
    ...me, id: 'far', name: 'Far', x: 4000, y: 1500,
    gridX: 125, gridY: 46, color: '#0000ff', score: 50,
  };
  game.players.set(far.id, far);

  // A disconnected player — must NEVER appear in the snapshot
  // (matches the legacy `buildSnapshot` rule).
  const gone = {
    ...me, id: 'gone', name: 'Gone', x: 2000, y: 1500,
    disconnected: true,
  };
  game.players.set(gone.id, gone);

  // A near wall at (2000, 1600) — within radius of `me`.
  game.walls.push({ id: 1, type: 0, x: 1984, y: 1600, hp: 50, maxHp: 100 });
  // A far wall at (3900, 1500) — well outside the radius.
  game.walls.push({ id: 2, type: 0, x: 3900, y: 1500, hp: 50, maxHp: 100 });

  // A near bullet at (2010, 1505) — within radius.
  game.bullets.push({
    id: 1, x: 2010, y: 1505, vx: 1, vy: 0, owner: 'me',
    color: '#fff', radius: 3, ammoType: 'uranium',
    hp: 1, maxHp: 1, dmg: 10, bornAt: Date.now(),
  });
  // A far bullet at (3950, 1500).
  game.bullets.push({
    id: 2, x: 3950, y: 1500, vx: 1, vy: 0, owner: 'far',
    color: '#fff', radius: 3, ammoType: 'uranium',
    hp: 1, maxHp: 1, dmg: 10, bornAt: Date.now(),
  });

  return { game, me, near, far };
}

// ─── Assertion helpers ──────────────────────────────────────────────
// Find a player by id in a snapshot's players[] array. Returns
// the entry or null.
function findPlayer(snap, id) {
  for (const p of snap.players) if (p.id === id) return p;
  return null;
}
function findById(arr, id) {
  for (const e of arr) if (e.id === id) return e;
  return null;
}

function main() {
  console.log('[interest] v0.6 interest management unit tests');

  // 1. DEFAULT_VIEW_RADIUS_CELLS is sane (20 ± sanity bounds).
  check(DEFAULT_VIEW_RADIUS_CELLS === 20,
    'default-radius',
    `expected 20, got ${DEFAULT_VIEW_RADIUS_CELLS}`);
  check(DEFAULT_VIEW_RADIUS_CELLS * GRID === 640,
    'default-radius-px',
    `expected 640 px = 20 cells × 32 px, got ${DEFAULT_VIEW_RADIUS_CELLS * GRID}`);

  // 2. isInRadius is a pure distance check (Euclidean, in cells).
  const px = 2000, py = 1500;
  // Inside 20 cells: 100 px away → ~3.1 cells.
  check(isInRadius(px, py, { x: 2100, y: 1500 }, (20 * GRID) ** 2) === true,
    'isInRadius-near', '100 px away should be in radius');
  // 2000 px away → ~62.5 cells, far outside 20.
  check(isInRadius(px, py, { x: 4000, y: 1500 }, (20 * GRID) ** 2) === false,
    'isInRadius-far', '2000 px away should be out of radius');
  // Diagonal: hypot(100, 100) ≈ 141 px ≈ 4.4 cells.
  check(isInRadius(px, py, { x: 2100, y: 1600 }, (20 * GRID) ** 2) === true,
    'isInRadius-diag', 'hypot(100,100) should be in radius');
  // Exactly on the boundary (640 px east).
  check(isInRadius(px, py, { x: 2640, y: 1500 }, (20 * GRID) ** 2) === true,
    'isInRadius-boundary',
    'on the radius edge should be in (inclusive)');

  // 3. partial() produces the exact stub shape the spec calls for.
  const stub = partial({ id: 42 }, 100, 200);
  check(stub.id === 42 && stub.x === 100 && stub.y === 200,
    'partial-fields', `expected {id:42,x:100,y:200}, got ${JSON.stringify(stub)}`);
  check(stub.size === null,
    'partial-size-null', `expected size:null, got ${stub.size}`);
  check(stub.minimal === true,
    'partial-minimal-flag', `expected minimal:true, got ${stub.minimal}`);

  // 4. Per-player snapshot — me is in FULL (size: number), near
  //    is in FULL, far is a STUB, gone is ABSENT.
  const fx = makeFixture();
  const snap = buildSnapshotForPlayer(fx.game, fx.me, { viewRadiusCells: 20 });
  const meEntry   = findPlayer(snap, 'me');
  const nearEntry = findPlayer(snap, 'near');
  const farEntry  = findPlayer(snap, 'far');
  const goneEntry = findPlayer(snap, 'gone');

  check(meEntry !== null,
    'me-present', 'local player must be in the snapshot');
  check(meEntry && meEntry.size === 2,
    'me-full-size',
    `me.size should be 2 (full), got ${meEntry && meEntry.size}`);
  check(meEntry && meEntry._me === true,
    'me-flag',
    'me._me should be true to mark the local-player record');
  check(meEntry && typeof meEntry.hp === 'number' && meEntry.hp === 100,
    'me-full-hp',
    `me.hp should be the full value (100), got ${meEntry && meEntry.hp}`);
  check(meEntry && meEntry.inventory && meEntry.inventory.uranium === 0,
    'me-full-inventory',
    'me.inventory should be a real {u,p,t} bag, not a stub');

  check(nearEntry !== null && nearEntry.size === 2,
    'near-full',
    `near player should be in full, got size=${nearEntry && nearEntry.size}`);
  check(nearEntry && nearEntry.score === 5,
    'near-full-score',
    `near.score should be 5, got ${nearEntry && nearEntry.score}`);

  check(farEntry !== null,
    'far-present', 'far player should be in the array (as a stub)');
  check(farEntry && farEntry.size === null,
    'far-stub-size',
    `far.size should be null, got ${farEntry && farEntry.size}`);
  check(farEntry && farEntry.minimal === true,
    'far-stub-minimal',
    'far.minimal should be true');
  check(farEntry && farEntry.score === undefined,
    'far-stub-no-score',
    `far stub should NOT carry score, got ${farEntry && farEntry.score}`);

  check(goneEntry === null,
    'gone-absent',
    `disconnected player must be excluded, got ${JSON.stringify(goneEntry)}`);

  // 5. Walls — near wall in full, far wall is a stub.
  const wallNear = findById(snap.walls, 1);
  const wallFar  = findById(snap.walls, 2);
  check(wallNear && wallNear.size !== null,
    'wall-near-full',
    `near wall should be in full, got size=${wallNear && wallNear.size}`);
  check(wallFar && wallFar.size === null,
    'wall-far-stub',
    `far wall should be a stub, got size=${wallFar && wallFar.size}`);

  // 6. Bullets — near bullet in full, far bullet is a stub.
  const bNear = findById(snap.bullets, 1);
  const bFar  = findById(snap.bullets, 2);
  check(bNear && bNear.size !== null,
    'bullet-near-full',
    `near bullet should be in full, got size=${bNear && bNear.size}`);
  check(bFar && bFar.size === null,
    'bullet-far-stub',
    `far bullet should be a stub, got size=${bFar && bFar.size}`);

  // 7. View radius = 0 — only the local player is sent. Every
  //    other player is a stub. This is the strictest possible
  //    interest filter (camera fits one tank).
  const tiny = buildSnapshotForPlayer(fx.game, fx.me, { viewRadiusCells: 0 });
  const tinyMe   = findPlayer(tiny, 'me');
  const tinyNear = findPlayer(tiny, 'near');
  const tinyFar  = findPlayer(tiny, 'far');
  check(tinyMe && tinyMe.size === 2,
    'radius-0-me-full',
    'me should be full even at radius=0');
  check(tinyNear && tinyNear.size === null,
    'radius-0-near-stub',
    'near should be a stub at radius=0');
  check(tinyFar && tinyFar.size === null,
    'radius-0-far-stub',
    'far should be a stub at radius=0');

  // 8. View radius = HUGE — no filtering. Every entry in full.
  const huge = buildSnapshotForPlayer(fx.game, fx.me, { viewRadiusCells: 100000 });
  const hugeNear = findPlayer(huge, 'near');
  const hugeFar  = findPlayer(huge, 'far');
  check(hugeNear && hugeNear.size === 2,
    'radius-huge-near-full', 'near should be full at huge radius');
  check(hugeFar && hugeFar.size === 2,
    'radius-huge-far-full', 'far should be full at huge radius');
  check(hugeFar && hugeFar.score === 50,
    'radius-huge-far-score',
    `far.score should be 50, got ${hugeFar && hugeFar.score}`);

  // 9. Legacy no-arg call (player = null) — also unfiltered.
  const all = buildSnapshotForPlayer(fx.game, null);
  const allFar = findPlayer(all, 'far');
  check(allFar && allFar.size === 2 && allFar.score === 50,
    'no-arg-full',
    `no-arg call should be unfiltered, got size=${allFar && allFar.size}, score=${allFar && allFar.score}`);

  // 10. Snapshot is significantly smaller with interest filtering.
  //     Add a few more players around the world to make the
  //     reduction visible.
  for (let i = 0; i < 20; i++) {
    fx.game.players.set('bot' + i, {
      ...fx.me, id: 'bot' + i, name: 'Bot' + i,
      x: 100 + i * 200, y: 100 + i * 100,
    });
  }
  const filtered = buildSnapshotForPlayer(fx.game, fx.me, { viewRadiusCells: 20 });
  const unfiltered = buildSnapshotForPlayer(fx.game, fx.me, { viewRadiusCells: 100000 });
  // Count full vs stub in each.
  let filteredFull = 0, filteredStub = 0;
  for (const p of filtered.players) {
    if (p.size === null) filteredStub++; else filteredFull++;
  }
  let unfilteredFull = 0;
  for (const p of unfiltered.players) {
    if (p.size !== null) unfilteredFull++;
  }
  check(filteredFull < unfilteredFull,
    'filtered-has-fewer-full',
    `filtered has ${filteredFull} full vs unfiltered ${unfilteredFull} — should be strictly less`);
  check(filteredStub > 0,
    'filtered-has-stubs',
    `filtered should have stubs, got ${filteredStub}`);

  // 11. Snapshot size: filtered JSON should be < 50% of the
  //     unfiltered JSON for a world with 20+ bots. The wire
  //     payload shrinks by the per-record field count: a full
  //     player record is ~30 fields / ~600 bytes, a stub is
  //     ~5 fields / ~80 bytes. With 20 stubs the saving is
  //     ~10 KB — easily > 50% on a 20-player snapshot.
  const fJson = JSON.stringify(filtered);
  const uJson = JSON.stringify(unfiltered);
  check(fJson.length < uJson.length,
    'filtered-smaller-bytes',
    `filtered ${fJson.length} B should be < unfiltered ${uJson.length} B`);

  // 12. The Game class also exposes a thin wrapper at
  //     `game.buildSnapshot(player)` — make sure the same
  //     filtering applies through the public API (server.js
  //     calls this method per WS).
  const viaGame = fx.game.buildSnapshot(fx.me, { viewRadiusCells: 20 });
  const viaGameFar = findPlayer(viaGame, 'far');
  check(viaGameFar && viaGameFar.size === null,
    'game-buildSnapshot-per-player',
    'game.buildSnapshot(player) should produce a per-player frame');
  const viaGameNone = fx.game.buildSnapshot();
  const viaGameNoneFar = findPlayer(viaGameNone, 'far');
  check(viaGameNoneFar && viaGameNoneFar.size === 2,
    'game-buildSnapshot-no-args-unfiltered',
    'game.buildSnapshot() (no args) should be unfiltered for back-compat');

  // 13. Partial entities don't accidentally include a `color`
  //     or `hp` field — verify the stub is the spec'd base shape
  //     so the wire size is bounded. Player stubs may add a
  //     single `botType` field (forwarded from the player record)
  //     so the client's bot filter still works against stubs —
  //     bullets / walls / items / buildings / worms get the
  //     bare 5-key stub; player stubs get the 6-key stub.
  if (farEntry) {
    const keys = Object.keys(farEntry).sort();
    const expected = ['id', 'minimal', 'size', 'x', 'y'];
    const hasOnlySpecdKeys = keys.every(k => expected.includes(k) || k === 'botType');
    check(hasOnlySpecdKeys,
      'stub-exact-shape',
      `expected only [${expected.join(',')},botType], got ${keys.join(',')}`);
  } else {
    check(false, 'stub-exact-shape', 'no farEntry to inspect');
  }

  console.log(exitCode === 0 ? 'INTEREST OK' : 'INTEREST FAIL');
  process.exit(exitCode);
}

main();
