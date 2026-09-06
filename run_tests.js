// MassWar — run all 19 test suites, report pass/fail, exit 1 on any failure
const { spawnSync } = require('child_process');
const tests = [
  'grid', 'branches', 'tiers', 'combat', 'world_bounds',
  'doors', 'coins', 'death', 'walls', 'wall_motion',
  'buildings', 'bots', 'bots_v2', 'worms', 'migration',
  'builder_bots', 'upgrade', 'building_layers', 'buildLocalMap',
];
let pass = 0, fail = 0;
for (const t of tests) {
  const r = spawnSync('node', [`tests/${t}.js`], { encoding: 'utf8' });
  if (r.status === 0) {
    pass++;
    console.log(`PASS tests/${t}.js`);
  } else {
    fail++;
    console.log(`FAIL tests/${t}.js (exit=${r.status})`);
    if (r.stderr) console.log('  stderr:', r.stderr.split('\n').slice(0, 3).join(' | '));
  }
}
console.log(`=== ${pass} pass / ${fail} fail / ${tests.length} total ===`);
process.exit(fail > 0 ? 1 : 0);
