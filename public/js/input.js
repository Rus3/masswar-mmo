// MassWar — input handler (mouse + keyboard + touch)
// v0.3.0-pre28: mobile / touch controls. Two virtual joysticks
// (left = move, right = aim) and on-screen FIRE / BLD / ammo
// buttons. The aim stick's offset is converted to a synthetic
// mouse position so the rest of the renderer / server pipeline
// stays unchanged — the server only ever sees (mx, my) world
// coordinates and INPUT flags. Touch is enabled automatically
// when the document has `(pointer: coarse)` matches (i.e. the
// device is a phone or tablet).
import { INPUT, BUILD, AMMO_DEFAULT_TYPE } from './constants.js';
import { actionForCode, ammoForKey, buildMenuItems } from './controls.js';

export class Input {
  constructor(canvas, { onToggle, onAmmo, onContext } = {}) {
    this.canvas = canvas;
    this.keys = new Set();
    this.mouseX = 0; this.mouseY = 0;
    this.mouseDown = false;
    this.buildMode = BUILD.DRIVE;
    this.enabled = false;
    // diep.io-style auto-fire toggle (E key). Re-emitted every INPUT frame so
    // the server picks up the latest value without waiting for a keypress.
    this.autoFire = false;
    // v0.3.0-pre14: ammo type selection (green/blue/red). Stored
    // client-side; sent to the server with each INPUT frame in the
    // `a` field. Default = 'green'.
    this.ammoType = AMMO_DEFAULT_TYPE;
    // v0.3.0-pre28: virtual joystick state, normalised to [-1, 1].
    // moveJoy = WASD equivalent. aimJoy = synthetic mouse offset
    // (converted to screen px in `_aimFromJoystick()`).
    this.moveJoy = { x: 0, y: 0, active: false, base: null };
    this.aimJoy  = { x: 0, y: 0, active: false, base: null };
    // Optional callback fired after a toggle hotkey flips a persistent flag
    // (currently autoFire or ammoType). The host (main.js) uses it to flush
    // an immediate INPUT frame so the server sees the change without waiting
    // for the next RAF tick (~16 ms).
    this.onToggle = typeof onToggle === 'function' ? onToggle : null;
    this.onAmmo = typeof onAmmo === 'function' ? onAmmo : null;
    this.onContext = typeof onContext === 'function' ? onContext : null;
    this._bound = {
      keydown: this._onKeyDown.bind(this),
      keyup: this._onKeyUp.bind(this),
      mousemove: this._onMouseMove.bind(this),
      mousedown: this._onMouseDown.bind(this),
      mouseup: this._onMouseUp.bind(this),
      blur: () => this.keys.clear(),
      contextmenu: (e) => e.preventDefault(),
      // v0.3.0-pre28: touch handlers. Bound per-element inside
      // `_attachTouchControls()` so the listeners can be removed
      // on `detach()`.
    };
  }
  // v0.3.0-pre14/17: set the current ammo type. Called by the HUD
  // button click and by hotkey handlers. Triggers onAmmo so the
  // host can flush an immediate INPUT frame. v0.3.0-pre17: types
  // are 'uranium' | 'plutonium' | 'thorium' (the resource names,
  // not the colour names).
  setAmmoType(t) {
    if (t !== 'uranium' && t !== 'plutonium' && t !== 'thorium') return;
    if (this.ammoType === t) return;
    this.ammoType = t;
    if (this.onAmmo) this.onAmmo();
  }
  attach() {
    this.enabled = true;
    window.addEventListener('keydown', this._bound.keydown);
    window.addEventListener('keyup', this._bound.keyup);
    this.canvas.addEventListener('mousemove', this._bound.mousemove);
    this.canvas.addEventListener('mousedown', this._bound.mousedown);
    this.canvas.addEventListener('mouseup', this._bound.mouseup);
    window.addEventListener('blur', this._bound.blur);
    this.canvas.addEventListener('contextmenu', this._bound.contextmenu);
    // v0.3.0-pre28: touch controls. Idempotent — safe to call twice
    // (e.g. on hot-reload). Skipped entirely if the device has no
    // touch input (no #touch-controls in DOM, or media query says
    // we're on a fine pointer like a desktop trackpad).
    this._attachTouchControls();
  }
  detach() {
    this.enabled = false;
    window.removeEventListener('keydown', this._bound.keydown);
    window.removeEventListener('keyup', this._bound.keyup);
    this.canvas.removeEventListener('mousemove', this._bound.mousemove);
    this.canvas.removeEventListener('mousedown', this._bound.mousedown);
    this.canvas.removeEventListener('mouseup', this._bound.mouseup);
    this._detachTouchControls();
  }
  // v0.3.0-pre28: touch control setup. Two virtual joysticks
  // (left = move, right = aim) + FIRE / BLD / ammo buttons. Each
  // joystick tracks a single touch by `touch.identifier` so the
  // player can have one finger on the move stick and a second on
  // the aim stick without them fighting over each other. The
  // touchmove handler updates the joystick knob in real time and
  // synthesises a mouse position for the aim stick — the rest of
  // the game sees the aim stick as a regular mouse move.
  _attachTouchControls() {
    if (this._touchAttached) return;
    const root = document.getElementById('touch-controls');
    if (!root) return;  // touch-only HTML not in DOM (desktop)
    this._touchAttached = true;
    this._touchEls = {
      root,
      move: document.getElementById('joystick-move'),
      aim:  document.getElementById('joystick-aim'),
      moveKnob: document.querySelector('#joystick-move .joystick-knob'),
      aimKnob:  document.querySelector('#joystick-aim  .joystick-knob'),
      // v0.3.0-pre28b: removed `fire` — the aim stick is the trigger.
      build: document.getElementById('touch-build'),
      ammos: [
        document.getElementById('touch-ammo-u'),
        document.getElementById('touch-ammo-p'),
        document.getElementById('touch-ammo-t'),
      ],
    };
    const els = this._touchEls;
    // Joystick base. The base is the centre of the joystick; touches
    // anywhere inside the .joystick element start tracking from
    // wherever the finger first landed (so the player doesn't have to
    // hit the exact centre — common diep.io-style behaviour).
    // v0.3.0-pre28b: the AIM stick is also the FIRE button. Any
    // touch on the aim stick fires (mouseDown=true on touchstart,
    // false on touchend). No separate FIRE button is needed — the
    // right stick is both aim direction AND fire trigger. This is
    // the standard diep.io / agar.io mobile control scheme: move
    // on the left, point-and-shoot on the right.
    const stickOpts = { move: this.moveJoy, aim: this.aimJoy, knob: (which) => which === 'move' ? els.moveKnob : els.aimKnob };
    for (const which of ['move', 'aim']) {
      const el = els[which];
      el.addEventListener('touchstart', (e) => this._onJoyStart(e, which, stickOpts), { passive: false });
      el.addEventListener('touchmove',  (e) => this._onJoyMove(e, which, stickOpts),  { passive: false });
      el.addEventListener('touchend',   (e) => this._onJoyEnd(e, which, stickOpts),   { passive: false });
      el.addEventListener('touchcancel',(e) => this._onJoyEnd(e, which, stickOpts),   { passive: false });
    }
    // BLD button: tap to cycle build mode (DRIVE → BRICK → STEEL → MINE → ...).
    // (Long-term: open a build menu, but a cycle is good enough for v1
    // and matches the simple 4-mode top-level UX.)
    const buildCycle = [
      BUILD.DRIVE, BUILD.WALL_BRICK, BUILD.WALL_STEEL, BUILD.MINE,
      BUILD.WALL_NEW, BUILD.DOOR, BUILD.SPAWN, BUILD.KEY_FLAG, BUILD.FACTORY,
    ];
    let buildIdx = 0;
    els.build.addEventListener('touchstart', (e) => {
      e.preventDefault();
      buildIdx = (buildIdx + 1) % buildCycle.length;
      this.buildMode = buildCycle[buildIdx];
      els.build.classList.toggle('active', this.buildMode !== BUILD.DRIVE);
      const menu = document.getElementById('build-menu');
      if (menu) {
        if (this.buildMode !== BUILD.DRIVE) menu.classList.remove('hidden');
        else menu.classList.add('hidden');
      }
      if (this.onToggle) this.onToggle();
    }, { passive: false });
    // Ammo buttons: tap to switch.
    const ammoMap = ['uranium', 'plutonium', 'thorium'];
    for (let i = 0; i < 3; i++) {
      const btn = els.ammos[i];
      if (!btn) continue;
      const kind = ammoMap[i];
      btn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        this.setAmmoType(kind);
        for (const other of els.ammos) other.classList.remove('active');
        btn.classList.add('active');
      }, { passive: false });
    }
    // Highlight the default ammo.
    if (els.ammos[ammoMap.indexOf(this.ammoType)]) {
      els.ammos[ammoMap.indexOf(this.ammoType)].classList.add('active');
    }
  }
  _detachTouchControls() {
    if (!this._touchAttached) return;
    // Element-scoped listeners are auto-removed when the elements
    // are removed from the DOM; we just drop our state.
    this._touchAttached = false;
    this._touchEls = null;
  }
  // Joystick helpers. Each joystick tracks the active touch by its
  // identifier, so two fingers (one on each stick) work independently.
  _onJoyStart(e, which, opts) {
    e.preventDefault();
    const stick = opts[which];
    const t = e.changedTouches[0];
    if (!t) return;
    stick.active = true;
    stick.touchId = t.identifier;
    const rect = e.currentTarget.getBoundingClientRect();
    stick.base = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    e.currentTarget.classList.add('active');
    this._setJoyFromTouch(stick, t, opts.knob(which));
    // v0.3.0-pre28b: the aim stick is the FIRE trigger. Any touch
    // on it sets mouseDown=true so the next INPUT frame has the
    // FIRE flag set. The aim direction (mouseX, mouseY) is
    // updated by _setJoyFromTouch + _aimFromJoystick above, so
    // the server gets BOTH the fire command and the aim point
    // in the same packet.
    if (which === 'aim') {
      this.mouseDown = true;
      this._aimFromJoystick();
    }
  }
  _onJoyMove(e, which, opts) {
    e.preventDefault();
    const stick = opts[which];
    if (!stick.active) return;
    for (const t of e.changedTouches) {
      if (t.identifier === stick.touchId) {
        this._setJoyFromTouch(stick, t, opts.knob(which));
        if (which === 'aim') this._aimFromJoystick();
        break;
      }
    }
  }
  _onJoyEnd(e, which, opts) {
    e.preventDefault();
    const stick = opts[which];
    for (const t of e.changedTouches) {
      if (t.identifier === stick.touchId) {
        stick.active = false;
        stick.touchId = null;
        stick.x = 0; stick.y = 0;
        e.currentTarget.classList.remove('active');
        // Snap the knob back to centre.
        const knob = opts.knob(which);
        if (knob) {
          knob.style.transform = 'translate(0px, 0px)';
        }
        if (which === 'aim') {
          this.mouseDown = false;  // v0.3.0-pre28b: release aim = release fire
          this._aimFromJoystick();
        }
        break;
      }
    }
  }
  _setJoyFromTouch(stick, t, knob) {
    if (!stick.base || !knob) return;
    const dx = t.clientX - stick.base.x;
    const dy = t.clientY - stick.base.y;
    // Knob travel radius = half the joystick base (70px / 2 = 35 for
    // the default 140px stick; the knob itself is 56px so it can't
    // travel more than 70 - 28 = 42px from centre without leaving
    // the base, but we clamp to a clean 50 for "snap to edge" feel).
    const RADIUS = 50;
    const dist = Math.hypot(dx, dy);
    let nx = dx, ny = dy;
    if (dist > RADIUS) { nx = dx * RADIUS / dist; ny = dy * RADIUS / dist; }
    stick.x = nx / RADIUS;  // -1..1
    stick.y = ny / RADIUS;
    knob.style.transform = `translate(${nx}px, ${ny}px)`;
  }
  // v0.3.0-pre28: aim stick → synthetic mouse position. The aim
  // stick's base sits at (stick.base.x, stick.base.y) in screen
  // coords; the knob offset is the player's aim direction. We
  // project the aim point to the canvas via getBoundingClientRect,
  // so the server's mouse() payload points where the player is
  // aiming on the play field. Magnitude scales the aim radius
  // (max stick travel = MAX_AIM_PX screen px from base) so the
  // player can aim at any visible cell without overshooting the
  // screen.
  _aimFromJoystick() {
    if (!this.moveJoy.base && !this.aimJoy.base) return;
    const stick = this.aimJoy;
    if (!stick.base) return;
    const MAX_AIM_PX = 320;  // 320 screen px = 640 world px at 0.5x scale
    const r = this.canvas.getBoundingClientRect();
    const ax = stick.base.x + stick.x * MAX_AIM_PX;
    const ay = stick.base.y + stick.y * MAX_AIM_PX;
    this.mouseX = ax - r.left;
    this.mouseY = ay - r.top;
  }
  _onKeyDown(e) {
    if (!this.enabled) return;
    if (e.repeat) return;
    const k = e.code;
    this.keys.add(k);
    // Auto-fire toggle (diep.io style) — must come before other hotkeys
    // because the next input frame will carry the new AUTO_FIRE bit.
    if (k === 'KeyE') {
      e.preventDefault();
      this.autoFire = !this.autoFire;
      if (this.onToggle) this.onToggle();
      return;
    }
    // chat
    if (actionForCode(k) === 'chat') {
      e.preventDefault();
      const inp = document.getElementById('chat-input');
      inp.classList.add('active');
      inp.focus();
      this.enabled = false;
      return;
    }
    // TZ v10: 1/2/3 — боеприпас; G/H/J оставлены алиасами.
    const ammo = ammoForKey(k);
    if (ammo) { e.preventDefault(); this.setAmmoType(ammo); return; }
    // TZ v10: Tab — радиальное меню стройки (циклический выбор).
    if (actionForCode(k) === 'build_menu') { e.preventDefault(); this.cycleBuildMode(); return; }
    if (actionForCode(k) === 'close') { e.preventDefault(); this.setBuildMode(BUILD.DRIVE); return; }
    if (k === 'Digit4') { this.setBuildMode(BUILD.MINE); }
    if (k === 'KeyB') { this.buildMode = BUILD.WALL_BRICK; }
    if (k === 'KeyN') { this.buildMode = BUILD.WALL_STEEL; }
    if (k === 'KeyM') { this.buildMode = BUILD.MINE; }
    if (k === 'KeyV') { this.buildMode = BUILD.DRIVE; }
    // Phase 4a: new building kinds (TZ v0.6 §6.1). Y/U/I/O/P mirror
    // the build-menu rows 4..8 — WALL_NEW / DOOR / SPAWN / KEY_FLAG /
    // FACTORY. Note: KeyM is the legacy mine hotkey above; KeyP
    // (FACTORY) is below.
    if (k === 'KeyY') { this.buildMode = BUILD.WALL_NEW; document.getElementById('build-menu')?.classList.remove('hidden'); }
    if (k === 'KeyU') { this.buildMode = BUILD.DOOR;     document.getElementById('build-menu')?.classList.remove('hidden'); }
    if (k === 'KeyI') { this.buildMode = BUILD.SPAWN;    document.getElementById('build-menu')?.classList.remove('hidden'); }
    if (k === 'KeyO') { this.buildMode = BUILD.KEY_FLAG; document.getElementById('build-menu')?.classList.remove('hidden'); }
    if (k === 'KeyP') { this.buildMode = BUILD.FACTORY;  document.getElementById('build-menu')?.classList.remove('hidden'); }
    // Phase 4b: 5 tick-driven building kinds (TZ v0.6 §6.1). Hotkeys
    // are the unshifted punctuation keys on the same row as numbers —
    // , . / ; ' — mirroring the build-menu rows 9..13 (CONVEYOR,
    // TELEPORT, GUN, MINE_NEW, BOT_FACTORY). The keys are rarely used
    // in chat-friendly text and don't collide with WASD/arrows.
    if (k === 'Comma')     { this.buildMode = BUILD.CONVEYOR;    document.getElementById('build-menu')?.classList.remove('hidden'); }
    if (k === 'Period')    { this.buildMode = BUILD.TELEPORT;    document.getElementById('build-menu')?.classList.remove('hidden'); }
    if (k === 'Slash')     { this.buildMode = BUILD.GUN;         document.getElementById('build-menu')?.classList.remove('hidden'); }
    if (k === 'Semicolon') { this.buildMode = BUILD.MINE_NEW;    document.getElementById('build-menu')?.classList.remove('hidden'); }
    if (k === 'Quote')     { this.buildMode = BUILD.BOT_FACTORY; document.getElementById('build-menu')?.classList.remove('hidden'); }
  }
  _onKeyUp(e) {
    this.keys.delete(e.code);
  }
  _onMouseMove(e) {
    const r = this.canvas.getBoundingClientRect();
    this.mouseX = e.clientX - r.left;
    this.mouseY = e.clientY - r.top;
  }
  _onMouseDown(e) {
    if (e.button === 0) this.mouseDown = true;
    if (e.button === 2) {
      // TZ v10: ПКМ — контекст/отмена. Вне стройки просто сбрасывает режим.
      if (this.buildMode !== BUILD.DRIVE) this.setBuildMode(BUILD.DRIVE);
      if (this.onContext) this.onContext();
    }
  }
  setBuildMode(mode) {
    this.buildMode = mode;
    const menu = document.getElementById('build-menu');
    if (!menu) return;
    if (mode !== BUILD.DRIVE) menu.classList.remove('hidden');
    else menu.classList.add('hidden');
  }
  // TZ v10: Tab открывает радиальное меню стройки и листает его пункты,
  // после последнего возвращает в DRIVE. Раньше Tab просто переключал
  // DRIVE <-> WALL_BRICK.
  cycleBuildMode() {
    const items = buildMenuItems();
    const idx = items.findIndex((it) => it.build === this.buildMode);
    const next = idx < 0 || idx === items.length - 1 ? BUILD.DRIVE : items[idx + 1].build;
    this.setBuildMode(next);
  }
  _onMouseUp(e) {
    if (e.button === 0) this.mouseDown = false;
  }
  flags() {
    let f = 0;
    if (this.autoFire) f |= INPUT.AUTO_FIRE;
    // Keyboard (desktop) — original WASD / arrows.
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) f |= INPUT.UP;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) f |= INPUT.DOWN;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) f |= INPUT.LEFT;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) f |= INPUT.RIGHT;
    // v0.3.0-pre28: virtual joystick (mobile). Or-ed with the
    // keyboard flags so a desktop player with a finger on the
    // touch screen (e.g. 2-in-1 laptop) gets both inputs at once.
    // Joystick coordinates are (-1, 1) for x and y; convert to
    // per-axis bits with a small dead-zone so the tank doesn't
    // drift when the stick is centred.
    const DEAD = 0.20;
    if (this.moveJoy.active) {
      if (this.moveJoy.y < -DEAD) f |= INPUT.UP;
      if (this.moveJoy.y >  DEAD) f |= INPUT.DOWN;
      if (this.moveJoy.x < -DEAD) f |= INPUT.LEFT;
      if (this.moveJoy.x >  DEAD) f |= INPUT.RIGHT;
    }
    if (this.mouseDown) f |= INPUT.FIRE;
    if (this.mouseDown && this.buildMode !== BUILD.DRIVE) f |= INPUT.BUILD;
    return f;
  }
  mouse() {
    // mouse position in world coords (camera applied by server? we send screen)
    // We'll send screen and let server convert — but we don't know camera here.
    // Easier: render sends world mouse position; for now send screen.
    return { x: this.mouseX, y: this.mouseY };
  }
}
