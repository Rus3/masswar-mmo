// MassWar MMO — TZ v10 M1: control scheme tests (tests-first).
// Pure-Node: imports public/js/controls.js as the browser does.
//
// Contract covered:
//   1. WASD + arrows map to 4 movement actions; no key maps to two actions.
//   2. Context action key (E / Mouse2), build menu (Tab), close (Escape), chat (T).
//   3. Ammo keys 1/2/3 and legacy G/H/J map to uranium/plutonium/thorium.
//   4. Build radial covers every buildable kind, no hotkey collisions.
//   5. resolveContextAction priority: pickup_key > open_door > use_teleport > capture_flag > none.
//   6. remap() is pure and rebinds a key without mutating the default map.

const path = require('path');
const { pathToFileURL } = require('url');

let exitCode = 0;
function check(cond, name, why) {
  if (cond) console.log('  PASS  ' + name);
  else { console.error('  FAIL  ' + name + (why ? ': ' + why : '')); exitCode = 1; }
}

(async () => {
  const modUrl = pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'controls.js')).href;
  const { BUILD } = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'constants.js')).href);
  const C = await import(modUrl);

  console.log('[controls] case 1: movement map');
  check(C.actionForCode('KeyW') === 'up', 'w-up');
  check(C.actionForCode('ArrowUp') === 'up', 'arrow-up');
  check(C.actionForCode('KeyS') === 'down', 's-down');
  check(C.actionForCode('KeyA') === 'left', 'a-left');
  check(C.actionForCode('KeyD') === 'right', 'd-right');
  check(C.actionForCode('KeyZ') === null, 'unbound-key-null');

  console.log('[controls] case 2: context / menu / close / chat');
  check(C.actionForCode('KeyE') === 'context', 'e-context');
  check(C.actionForCode('Mouse2') === 'context', 'rmb-context');
  check(C.actionForCode('Tab') === 'build_menu', 'tab-build-menu');
  check(C.actionForCode('Escape') === 'close', 'esc-close');
  check(C.actionForCode('KeyT') === 'chat', 't-chat');

  console.log('[controls] case 3: ammo keys');
  check(C.ammoForKey('Digit1') === 'uranium', 'digit1-uranium');
  check(C.ammoForKey('Digit2') === 'plutonium', 'digit2-plutonium');
  check(C.ammoForKey('Digit3') === 'thorium', 'digit3-thorium');
  check(C.ammoForKey('KeyG') === 'uranium', 'legacy-g');
  check(C.ammoForKey('KeyH') === 'plutonium', 'legacy-h');
  check(C.ammoForKey('KeyJ') === 'thorium', 'legacy-j');
  check(C.ammoForKey('KeyQ') === null, 'unbound-ammo-null');

  console.log('[controls] case 4: build radial');
  const items = C.buildMenuItems();
  check(Array.isArray(items) && items.length >= 10, 'menu-has-items');
  const builds = new Set(items.map(i => i.build));
  const required = ['WALL_NEW', 'DOOR', 'SPAWN', 'KEY_FLAG', 'FACTORY', 'CONVEYOR', 'TELEPORT', 'GUN', 'MINE_NEW', 'BOT_FACTORY'];
  for (const k of required) {
    check(builds.has(BUILD[k]), 'menu-has-' + k, 'missing build ' + k);
  }
  check(items.every(i => i.build !== BUILD.DRIVE), 'menu-has-no-drive');
  check(items.every(i => typeof i.label === 'string' && i.label.length > 0), 'menu-labels');
  const hotkeys = items.map(i => i.hotkey);
  check(new Set(hotkeys).size === hotkeys.length, 'menu-hotkeys-unique');
  const reserved = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'KeyE', 'Tab', 'Escape', 'KeyT', 'Digit1', 'Digit2', 'Digit3']);
  check(hotkeys.every(h => !reserved.has(h)), 'menu-hotkeys-no-conflict');
  check(hotkeys.every(h => C.actionForCode(h) === null && C.ammoForKey(h) === null), 'menu-hotkeys-free');

  console.log('[controls] case 5: context action priority');
  check(C.resolveContextAction({}).id === 'none', 'empty-none');
  check(C.resolveContextAction({ nearFlag: true }).id === 'capture_flag', 'flag');
  check(C.resolveContextAction({ nearTeleport: true, nearFlag: true }).id === 'use_teleport', 'teleport-over-flag');
  check(C.resolveContextAction({ nearDoor: true, nearTeleport: true }).id === 'open_door', 'door-over-teleport');
  check(C.resolveContextAction({ canPickKey: true, nearDoor: true }).id === 'pickup_key', 'key-over-door');
  check(C.resolveContextAction({ canPickKey: true }).label.length > 0, 'ctx-has-label');

  console.log('[controls] case 6: remap is pure');
  const before = C.actionForCode('KeyE');
  const remapped = C.remap(C.DEFAULT_KEYMAP, 'KeyQ', 'context', 'KeyE');
  check(C.actionForCode('KeyE') === before, 'default-unchanged');
  check(C.actionForCode('KeyQ', remapped) === 'context', 'remapped-q-context');
  check(C.actionForCode('KeyE', remapped) === null, 'old-key-cleared');

  console.log(exitCode === 0 ? 'CONTROLS OK' : 'CONTROLS FAIL');
  process.exit(exitCode);
})().catch((e) => { console.error('  import/run error:', e && e.message); process.exit(1); });
