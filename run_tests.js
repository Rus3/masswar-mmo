// MassWar — run all 23 test suites, report pass/fail, exit 1 on any failure
// v0.3.0-pre24: added ghost_walls, bot_tester, stress_bots. The stress
// test is informational (always exits 0) but is run as part of the
// suite for completeness.
// v0.3.0-pre25: added chromodynamics (18 cases covering θ_tank,
// crystal pickup, split-by-color, wall permeability, bot color
// inheritance, system walls, central outposts, auto-upgrade
// crystals).
const { spawnSync } = require('child_process');
const tests = [
  'grid', 'branches', 'tiers', 'combat', 'world_bounds',
  'doors', 'coins', 'death', 'walls', 'wall_motion',
  'buildings', 'bots', 'bots_v2', 'worms', 'migration',
  'builder_bots', 'upgrade', 'building_layers', 'buildLocalMap',
  'ghost_walls', 'bot_tester', 'stress_bots', 'chromodynamics',
  'controls', 'prediction', 'render_mesh', 'engine_layers', 'engine_scene', 'predict_aim', 'predict_collision', 'predict_smooth', 'snapshot_lite', 'chunk_patches',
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
