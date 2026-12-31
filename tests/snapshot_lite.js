// MassWar — TZ v11 F4: lite snapshot (gl2 client) drops full static arrays.
// Static world is generated from seed + patched separately, so 15 Hz
// snapshots must not repeat staticBricks/buildings/etc.
// Run: node tests/snapshot_lite.js

const { Game } = require('../src/game');

let exitCode = 0;
function check(cond, name, why) {
  if (cond) console.log('  PASS  ' + name);
  else { console.error('  FAIL  ' + name + (why ? ': ' + why : '')); exitCode = 1; }
}

const g = new Game({});
g.init();

console.log('[snapshot_lite] full vs lite');
const full = g.buildSnapshot(null);
const lite = g.buildSnapshot(null, { lite: true });
check(full.lite === 0, 'full-lite-flag-0');
check(lite.lite === 1, 'lite-flag-1');
check(Array.isArray(full.volumetricBuildings) && full.volumetricBuildings.length > 0, 'full-has-buildings', 'n=' + (full.volumetricBuildings || []).length);
check(Array.isArray(lite.volumetricBuildings) && lite.volumetricBuildings.length === 0, 'lite-no-volumetric');
check(Array.isArray(lite.buildings) && lite.buildings.length === 0, 'lite-no-buildings');
check(Array.isArray(lite.flatBuildings) && lite.flatBuildings.length === 0, 'lite-no-flat');
check(Array.isArray(lite.staticBricks) && lite.staticBricks.length === 0, 'lite-no-static-bricks');
check(Array.isArray(lite.brokenBricks) && lite.brokenBricks.length === 0, 'lite-no-broken-bricks');
check(Array.isArray(lite.ghostWalls) && lite.ghostWalls.length === 0, 'lite-no-ghost-walls');
check(Array.isArray(lite.players), 'lite-keeps-players');

const fullBytes = Buffer.byteLength(JSON.stringify(full));
const liteBytes = Buffer.byteLength(JSON.stringify(lite));
console.log(`  full=${fullBytes}B lite=${liteBytes}B saved=${(100 * (1 - liteBytes / fullBytes)).toFixed(1)}%`);
check(liteBytes < fullBytes, 'lite-smaller');
check(liteBytes <= fullBytes * 0.8, 'lite-at-least-20pct-smaller', `full=${fullBytes} lite=${liteBytes}`);

// Non-lite calls stay byte-compatible in shape (all legacy fields present).
for (const k of ['players', 'bullets', 'walls', 'staticBricks', 'buildings', 'flatBuildings', 'volumetricBuildings', 'brokenBricks', 'ghostWalls', 'stats']) {
  check(k in full && k in lite, 'field-' + k);
}

console.log(exitCode === 0 ? 'SNAPSHOT_LITE OK' : 'SNAPSHOT_LITE FAIL');
process.exit(exitCode);
