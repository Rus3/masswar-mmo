// MassWar MMO — TZ v10 M1: control scheme (pure logic, shared with tests).
// Desktop map: WASD/arrows move, LMB fire, RMB/E context, 1/2/3 ammo,
// Tab radial build menu, Esc close, T chat. Legacy build hotkeys stay
// as aliases of the radial menu items.
import { BUILD } from './constants.js';

export const DEFAULT_KEYMAP = Object.freeze({
  KeyW: 'up', ArrowUp: 'up',
  KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  KeyE: 'context', Mouse2: 'context',
  Tab: 'build_menu',
  Escape: 'close',
  KeyT: 'chat',
});

const AMMO_KEYS = {
  Digit1: 'uranium', Digit2: 'plutonium', Digit3: 'thorium',
  KeyG: 'uranium', KeyH: 'plutonium', KeyJ: 'thorium',
};

const BUILD_MENU = [
  { build: BUILD.WALL_NEW, label: 'Стена', hotkey: 'KeyB' },
  { build: BUILD.WALL_STEEL, label: 'Сталь', hotkey: 'KeyN' },
  { build: BUILD.DOOR, label: 'Дверь', hotkey: 'KeyU' },
  { build: BUILD.SPAWN, label: 'Спавн', hotkey: 'KeyI' },
  { build: BUILD.KEY_FLAG, label: 'Флаг-ключ', hotkey: 'KeyO' },
  { build: BUILD.FACTORY, label: 'Фабрика', hotkey: 'KeyP' },
  { build: BUILD.CONVEYOR, label: 'Конвейер', hotkey: 'Comma' },
  { build: BUILD.TELEPORT, label: 'Телепорт', hotkey: 'Period' },
  { build: BUILD.GUN, label: 'Турель', hotkey: 'Slash' },
  { build: BUILD.MINE_NEW, label: 'Шахта', hotkey: 'Semicolon' },
  { build: BUILD.BOT_FACTORY, label: 'Завод ботов', hotkey: 'Quote' },
];

export function actionForCode(code, map = DEFAULT_KEYMAP) {
  if (!code || !map) return null;
  return Object.prototype.hasOwnProperty.call(map, code) ? map[code] : null;
}

export function ammoForKey(code) {
  return Object.prototype.hasOwnProperty.call(AMMO_KEYS, code) ? AMMO_KEYS[code] : null;
}

export function buildMenuItems() {
  return BUILD_MENU.map((it) => ({ ...it }));
}

// Context action priority: key pickup > door > teleport > flag capture.
export function resolveContextAction(ctx) {
  const c = ctx || {};
  if (c.canPickKey) return { id: 'pickup_key', label: 'Подобрать ключ' };
  if (c.nearDoor) return { id: 'open_door', label: 'Открыть дверь' };
  if (c.nearTeleport) return { id: 'use_teleport', label: 'Телепорт' };
  if (c.nearFlag) return { id: 'capture_flag', label: 'Захватить флаг' };
  return { id: 'none', label: '' };
}

// Pure remap: returns a new map with `code` bound to `action` and the
// optional `oldCode` binding removed. The source map is not mutated.
export function remap(map, code, action, oldCode) {
  const next = { ...(map || DEFAULT_KEYMAP) };
  if (oldCode) delete next[oldCode];
  if (code) next[code] = action;
  return next;
}
