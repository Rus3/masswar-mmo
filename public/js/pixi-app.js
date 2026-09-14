// MassWar — Pixi.js v8 renderer wrapper
// v0.3.0-pre30: WebGL renderer via Pixi.js v8 (was vanilla Canvas 2D).
// Pixi's batched draw calls replace ~1000 individual fillRect/stroke/arc
// ops per frame with ~5-10 draw calls (batched by texture). On mid-
// range Android this is the difference between 30 FPS and 60 FPS.
//
// Why v8 (not v7): v8 is the current line, smaller bundle, faster
// startup, better WebGPU fallback. The API is `await app.init(...)`
// instead of `new Application(...)` and `Texture.from(canvas)` instead
// of `Texture.fromCanvas(canvas)`. v8 also drops legacy filters.

import {
  Application, Sprite, Texture, Container, Graphics,
  Assets,
} from '/pixi.js';

// ─── Application bootstrap ──────────────────────────────────────────
// Single Application instance. Init is async because Pixi v8 needs
// to compile shaders + bind WebGL context. The `canvas` arg is the
// existing <canvas id="game"> from index.html — Pixi takes over its
// 2D context and stops fighting with the Canvas2D render path.
export async function createPixiApp(canvas, opts = {}) {
  const app = new Application();
  // v0.3.0-pre34: use window.innerWidth/Height instead of
  // canvas.clientWidth. On Android Chrome, canvas.clientWidth is
  // often 0 at the moment app.init() runs (CSS hasn't laid out
  // yet, or PIXI's own init sets the canvas style before we read
  // it), so `width: clientWidth || 800` falls back to 800×600 and
  // PIXI writes inline `canvas.style.width = "800px"` which
  // overrides the CSS `width: 100%` rule. Result: canvas displays
  // at 800×600 in the upper-left corner with the body bg (#000)
  // filling the rest — exactly what the user saw. window.innerWidth
  // is reliable from the very first synchronous tick.
  await app.init({
    canvas,
    width:  opts.width  || window.innerWidth  || document.documentElement.clientWidth  || 800,
    height: opts.height || window.innerHeight || document.documentElement.clientHeight || 600,
    antialias: true,
    backgroundColor: 0xd2b48c,  // sand-tan, matches render.js#draw pre-fill
    resolution: window.devicePixelRatio || 1,
    autoDensity: true,           // CSS pixels → device pixels
    preference: 'webgl',         // request WebGL (fallback to canvas2d)
  });
  return app;
}

// ─── Sprite pool ────────────────────────────────────────────────────
// Object pool for tank/bullet/wall sprites. Reuses Sprite objects
// across frames instead of allocating new ones — eliminates GC
// pauses that showed up as 30-100 ms stutter every ~10 seconds on
// phones. Pool is keyed by an id (the entity id) so the same Sprite
// tracks the same entity across snapshots.
export class SpritePool {
  constructor(parent, texture, opts = {}) {
    this.parent = parent;             // Pixi Container to add sprites to
    this.texture = texture;           // Pixi Texture to share
    this.anchorX = opts.anchorX || 0.5;
    this.anchorY = opts.anchorY || 0.5;
    this.tint    = opts.tint    || 0xffffff;
    this.scale   = opts.scale   || 1;
    this.byId = new Map();            // id → Sprite
    this.free = [];                   // free list of Sprites to reuse
  }
  // Sync the pool with the current entity list. `entries` is an
  // iterable of [id, {x, y, rot, alpha, ...}] — entries missing
  // from the previous frame are moved to `free`. Entries new since
  // last sync get a fresh Sprite from `free` or `new Sprite`.
  sync(entries, update) {
    const seen = new Set();
    for (const [id, e] of entries) {
      seen.add(id);
      let s = this.byId.get(id);
      if (!s) {
        s = this.free.pop() || new Sprite(this.texture);
        s.anchor.set(this.anchorX, this.anchorY);
        s.tint = this.tint;
        s.scale.set(this.scale);
        s.visible = true;
        this.parent.addChild(s);
        this.byId.set(id, s);
      }
      update(s, e);
    }
    // Move orphans to free list.
    for (const [id, s] of this.byId) {
      if (!seen.has(id)) {
        s.visible = false;
        this.parent.removeChild(s);
        this.free.push(s);
        this.byId.delete(id);
      }
    }
  }
  destroy() {
    for (const [, s] of this.byId) { s.destroy(); }
    for (const s of this.free)     { s.destroy(); }
    this.byId.clear();
    this.free.length = 0;
  }
}

// ─── Convert an offscreen <canvas> to a Pixi Texture ───────────────
// The pre-rendered static map (world.js#getStaticMapCanvas) is a
// Canvas2D; this helper wraps it as a Pixi Texture so the renderer
// can blit it via a single batched drawImage equivalent.
export function textureFromCanvas(canvas, opts = {}) {
  const tex = Texture.from(canvas);
  if (opts.scaleMode != null) tex.source.scaleMode = opts.scaleMode;
  return tex;
}
