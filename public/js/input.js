// MassWar — input handler (mouse + keyboard)
import { INPUT, BUILD, AMMO_DEFAULT_TYPE } from './constants.js';

export class Input {
  constructor(canvas, { onToggle, onAmmo } = {}) {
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
    // Optional callback fired after a toggle hotkey flips a persistent flag
    // (currently autoFire or ammoType). The host (main.js) uses it to flush
    // an immediate INPUT frame so the server sees the change without waiting
    // for the next RAF tick (~16 ms).
    this.onToggle = typeof onToggle === 'function' ? onToggle : null;
    this.onAmmo = typeof onAmmo === 'function' ? onAmmo : null;
    this._bound = {
      keydown: this._onKeyDown.bind(this),
      keyup: this._onKeyUp.bind(this),
      mousemove: this._onMouseMove.bind(this),
      mousedown: this._onMouseDown.bind(this),
      mouseup: this._onMouseUp.bind(this),
      blur: () => this.keys.clear(),
      contextmenu: (e) => e.preventDefault(),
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
  }
  detach() {
    this.enabled = false;
    window.removeEventListener('keydown', this._bound.keydown);
    window.removeEventListener('keyup', this._bound.keyup);
    this.canvas.removeEventListener('mousemove', this._bound.mousemove);
    this.canvas.removeEventListener('mousedown', this._bound.mousedown);
    this.canvas.removeEventListener('mouseup', this._bound.mouseup);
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
    if (k === 'KeyT') {
      e.preventDefault();
      const inp = document.getElementById('chat-input');
      inp.classList.add('active');
      inp.focus();
      this.enabled = false;
      return;
    }
    // v0.3.0-pre14/17: ammo-type hotkeys (G/H/J on the home row).
    // v0.3.0-pre17: G→uranium, H→plutonium, J→thorium (the
    // colour names are now aliases: green→uranium, blue→plutonium,
    // red→thorium). Flush an immediate INPUT frame via onAmmo.
    if (k === 'KeyG') { e.preventDefault(); this.setAmmoType('uranium');  return; }
    if (k === 'KeyH') { e.preventDefault(); this.setAmmoType('plutonium'); return; }
    if (k === 'KeyJ') { e.preventDefault(); this.setAmmoType('thorium');  return; }
    // build mode toggle (Tab)
    if (k === 'Tab') {
      e.preventDefault();
      this.buildMode = this.buildMode === BUILD.DRIVE ? BUILD.WALL_BRICK : BUILD.DRIVE;
      const menu = document.getElementById('build-menu');
      if (this.buildMode !== BUILD.DRIVE) {
        menu.classList.remove('hidden');
      } else {
        menu.classList.add('hidden');
      }
      return;
    }
    if (k === 'Digit1') { this.buildMode = BUILD.DRIVE; }
    if (k === 'Digit2') { this.buildMode = BUILD.WALL_BRICK; document.getElementById('build-menu')?.classList.remove('hidden'); }
    if (k === 'Digit3') { this.buildMode = BUILD.WALL_STEEL; document.getElementById('build-menu')?.classList.remove('hidden'); }
    if (k === 'Digit4') { this.buildMode = BUILD.MINE; document.getElementById('build-menu')?.classList.remove('hidden'); }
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
  }
  _onMouseUp(e) {
    if (e.button === 0) this.mouseDown = false;
  }
  flags() {
    let f = 0;
    if (this.autoFire) f |= INPUT.AUTO_FIRE;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) f |= INPUT.UP;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) f |= INPUT.DOWN;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) f |= INPUT.LEFT;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) f |= INPUT.RIGHT;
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
