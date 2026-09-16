// MassWar — tests for build_preview.js
//
// Validates the build-preview validation rules (walkable + range +
// inventory). Does NOT touch a real canvas — drawBuildPreview needs
// ctx, but its core logic (_isWalkable, _inRange, _hasInventory) is
// testable in pure form via a tiny mock state.
//
// v0.4-Build-UX acceptance: ≥8 assertions covering all 3 reject
// reasons + 1 accept path.

const fs = require('fs');
const path = require('path');

// Load build_preview.js as text and eval it in a module-like scope.
// It uses ESM `import`, so we wrap with a minimal shim that injects
// `TILE = 32` and provides the exported functions.
const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'build_preview.js'), 'utf8');

// Stub ESM `import` lines so we can run in plain Node CJS.
const stub = src
  .replace(/^import\s+.*?from\s+['"][^'"]+['"];?\s*$/gm, '')
  .replace(/^export\s+/gm, '');

const sandbox = { module: { exports: {} } };
const fn = new Function('module', 'exports', 'TILE', stub
  // The original file exports `drawBuildPreview`, `getLastBuildTip`.
  // We also need access to internal helpers for the test, so we
  // re-add them via a tiny shim.
  + `
  // Test-only exports (not part of the production API):
  exports._isWalkable = _isWalkable;
  exports._inRange = _inRange;
  exports._hasInventory = _hasInventory;
  exports._evaluate = _evaluate;
  exports.COST_FOR_MODE = COST_FOR_MODE;
  exports.SIZE_FOR_MODE = SIZE_FOR_MODE;
  exports.COLOR_FOR_MODE = COLOR_FOR_MODE;
`);
fn(sandbox.module, sandbox.module.exports, 32);
const api = sandbox.module.exports;

function mockState(overrides) {
  return Object.assign({
    me: () => ({ x: 100, y: 100, alive: true, inventory: { uranium: 5000, plutonium: 0, thorium: 0 } }),
    staticMap: null,           // null = permissive (no static-map check)
    staticBricks: null,        // (alias kept for back-compat)
    volumetricBuildings: [],
    flatBuildings: [],
  }, overrides);
}

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; }
  else { failed++; console.log('  FAIL', msg); }
}

console.log('[build_preview] case 1: walkable defaults (no staticMap)');
assert(api._isWalkable(mockState(), 5, 5, { w: 1, h: 1 }) === true, 'no staticMap = always walkable');
assert(api._isWalkable(mockState(), -1, 5, { w: 1, h: 1 }) === false, 'OOB = not walkable');
assert(api._isWalkable(mockState(), 5, -1, { w: 1, h: 1 }) === false, 'OOB Y = not walkable');

console.log('[build_preview] case 2: walkable with staticMap');
const m = { tilesX: 16, tilesY: 16, tiles: new Array(16 * 16).fill(0) };  // all hard-ground
assert(api._isWalkable(mockState({ staticMap: m }), 3, 3, { w: 1, h: 1 }) === true, 'tile 0 (hard-ground) walkable');
m.tiles.set(0 * 16 + 5, 1);  // brick
assert(api._isWalkable(mockState({ staticMap: m }), 5, 0, { w: 1, h: 1 }) === false, 'tile 1 (brick) not walkable');
m.tiles.set(0 * 16 + 6, 5);  // sand
assert(api._isWalkable(mockState({ staticMap: m }), 6, 0, { w: 1, h: 1 }) === true, 'tile 5 (sand) walkable');
m.tiles.set(0 * 16 + 7, 3);  // water
assert(api._isWalkable(mockState({ staticMap: m }), 7, 0, { w: 1, h: 1 }) === false, 'tile 3 (water) not walkable');

console.log('[build_preview] case 3: walkable footprint collision');
// Use a fresh m to avoid bleed from case 2 (where we mucked with tiles).
const m3 = { tilesX: 16, tilesY: 16, tiles: new Array(16 * 16).fill(0) };
const s2 = mockState({
  staticMap: m3,
  volumetricBuildings: [{ id: 'b1', gridX: 4, gridY: 4 }],
});
assert(api._isWalkable(s2, 4, 4, { w: 1, h: 1 }) === false, 'volumetric at (4,4) blocks');
assert(api._isWalkable(s2, 5, 4, { w: 1, h: 1 }) === true, 'empty cell still walkable');
const s3 = mockState({ staticMap: m3, flatBuildings: [{ id: 'f1', gridX: 6, gridY: 6 }] });
assert(api._isWalkable(s3, 6, 6, { w: 1, h: 1 }) === false, 'flat at (6,6) blocks');
// 2x2 footprint
assert(api._isWalkable(s3, 7, 7, { w: 2, h: 2 }) === true, '2x2 footprint without collision OK');
assert(api._isWalkable(s3, 5, 5, { w: 2, h: 2 }) === false, '2x2 footprint overlapping (6,6) — cells (6,6) blocked');

console.log('[build_preview] case 4: inRange');
const s4 = mockState();
assert(api._inRange(s4, 3, 3, { w: 1, h: 1 }) === true, '(3,3) → (112,112) in 220px of (100,100)');
assert(api._inRange(s4, 100, 100, { w: 1, h: 1 }) === false, 'tx=100 (px=3216) is out of 220px range');
assert(api._inRange(s4, 6, 3, { w: 1, h: 1 }) === true, '(6,3) → (208,112) within 220px of (100,100)');

console.log('[build_preview] case 5: inventory check');
const s5 = mockState();
s5.me = () => ({ x: 0, y: 0, alive: true, inventory: { uranium: 0, plutonium: 0, thorium: 0 } });
const r1 = api._hasInventory(s5, 4);  // WALL = 10 uranium
assert(r1.ok === false, '0 uranium → cannot afford WALL (10)');
assert(r1.missing === 10, 'missing = 10');
s5.me = () => ({ x: 0, y: 0, alive: true, inventory: { uranium: 50, plutonium: 0, thorium: 0 } });
const r2 = api._hasInventory(s5, 4);
assert(r2.ok === true, '50 uranium → can afford WALL (10)');
s5.me = () => ({ x: 0, y: 0, alive: true, inventory: { uranium: 5000, plutonium: 0, thorium: 0 } });
const r3 = api._hasInventory(s5, 13); // BOT_FACTORY = 10000
assert(r3.ok === false, '5000 uranium → cannot afford BOT_FACTORY (10000)');
assert(r3.missing === 5000, 'missing = 5000');

console.log('[build_preview] case 6: full _evaluate');
const s6 = mockState();
s6.me = () => ({ x: 100, y: 100, alive: true, inventory: { uranium: 50 } });
const e1 = api._evaluate(s6, 4, 5, 5);  // wall, 5,5, 50u, no staticmap, in range? (5*32+16=176) from (100,100) = 76 < 220 → in
assert(e1.ok === true, 'wall at (5,5) with 50u, in range → OK');
const e2 = api._evaluate(s6, 4, 100, 100);  // wall, 100,100, in range? NO
assert(e2.ok === false, 'wall at (100,100) → out of range');
assert(e2.reason === 'out of range', 'reason = out of range');
const e3 = api._evaluate(s6, 13, 5, 5);  // BOT_FACTORY, 50u → 50 < 10000
assert(e3.ok === false, 'BOT_FACTORY with 50u → not enough');
assert(e3.reason && e3.reason.indexOf('need') === 0, 'reason starts with "need"');

console.log('[build_preview] case 7: SIZE_FOR_MODE coverage');
const sizes = api.SIZE_FOR_MODE;
assert(sizes[1].w === 1 && sizes[8].w === 2 && sizes[13].w === 3, 'BRICK=1, FACTORY=2, BOT_FACTORY=3');
assert(sizes[4].w === 1 && sizes[11].w === 1, 'WALL=1, GUN=1');

console.log('[build_preview] case 8: COST_FOR_MODE coverage');
const costs = api.COST_FOR_MODE;
assert(costs[1].amount === 3, 'BRICK cost = 3 mass');
assert(costs[4].amount === 10 && costs[4].res === 'uranium', 'WALL = 10 uranium');
assert(costs[13].amount === 10000, 'BOT_FACTORY = 10000');
assert(costs[7].amount === 0, 'KEY_FLAG = 0 (auto-create)');

console.log('passed:', passed, 'failed:', failed);
process.exit(failed === 0 ? 0 : 1);
