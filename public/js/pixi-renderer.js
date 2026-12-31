// MassWar — Pixi renderer
// v0.3.0-pre30: replaces Canvas2D path in render.js for the world
// layer. Tanks, walls, bullets, items are sprite-pooled from a
// shared atlas texture (one batched draw call per pool per frame).
// The HUD, chat, build menu etc. stay in DOM — the canvas is
// strictly for the world.
//
// Layout (z-order, bottom to top):
//   stage
//   ├── staticMap       (Sprite — pre-rendered world tiles)
//   ├── itemsContainer  (Container — coins + ammo pickups)
//   ├── wallsContainer  (Container — brick/steel/door walls)
//   ├── bulletsContainer(Container — player bullets + tracer glow)
//   ├── tanksContainer  (Container — player tanks + branches + chromo ring)
//   ├── particlesContainer (Container — dmg floats, hit flashes, etc.)
//
// The Pixi renderer is mounted in main.js by calling
// `await createPixiRenderer(canvas)`. Render happens via Pixi's
// built-in ticker; main.js calls `sync(state)` each frame to push
// the latest snapshot into the pools.

import { Container, Sprite, Texture, Ticker } from '/pixi.js';
import {
  createPixiApp, SpritePool, textureFromCanvas,
} from './pixi-app.js';
import {
  buildAtlas, getSpriteRect, SPRITE,
} from './sprite-atlas.js';
import { sampleAt } from './interpolator.js';
import { getMap, getOrRenderChunk, CHUNK_SIZE } from './world.js';
import { Camera } from './camera.js';
import { WORLD_W, WORLD_H } from './constants.js';

// ─── Renderer class ────────────────────────────────────────────────
export class PixiRenderer {
  constructor() {
    this.app = null;
    this.atlasCanvas = null;
    this.atlasTexture = null;
    this.staticMapSprite = null;
    this.tankPool   = null;
    this.wallPool   = null;
    this.bulletPool = null;
    this.itemPool   = null;
    this.layers = {};
    this.worldContainer = null;
    // v0.3.0-pre34: PIXI renderer now owns its own Camera instance
    // (mirrors the canvas2D Renderer pattern). Pre34 used a plain
    // object `this.camera = {x:0, y:0, worldScale:0.5}` and relied on
    // main.js to call setCamera() — but main.js NEVER calls setCamera
    // (it only ever called Renderer.draw() which internally updated the
    // canvas2D camera). After PIXI won the init race, this.camera was
    // frozen at {x:0, y:0} and the worldContainer transform was
    // always (0, 0, scale 1) — sprites at world coords rendered off-
    // screen. The Camera class handles target.x/y, smooth lerp, world
    // bounds clamping, and resize — exactly what the canvas2D path
    // gets for free inside Renderer.draw(). Sync updates this.camera
    // every frame from state.me().
    this.camera = new Camera();
    this.camera.setWorldBounds(WORLD_W, WORLD_H);
    this.camera.viewW = 0;
    this.camera.viewH = 0;
    this.worldScale = 0.5;
    this.resize = this.resize.bind(this);
    this.tick = this.tick.bind(this);
  }

  // v0.3.0-pre34: chunk sprite pool. Reuses PIXI Sprite objects per
  // chunk key (cx,cy) so we don't allocate/destroy every frame.
  // Sprite positions/scales are in WORLD units; the worldContainer's
  // position + scale (applied in setCamera) handles the camera
  // transform.
  _syncChunkSprites(m) {
    const camX0 = Math.max(0, Math.floor(this.camera.x));
    const camY0 = Math.max(0, Math.floor(this.camera.y));
    const camX1 = Math.min(m.tilesX * 32, Math.ceil(this.camera.x + this.camera.viewW));
    const camY1 = Math.min(m.tilesY * 32, Math.ceil(this.camera.y + this.camera.viewH));
    if (camX1 <= camX0 || camY1 <= camY0) return;
    const chunkX0 = Math.floor(camX0 / CHUNK_SIZE);
    const chunkY0 = Math.floor(camY0 / CHUNK_SIZE);
    const chunkX1 = Math.floor((camX1 - 1) / CHUNK_SIZE);
    const chunkY1 = Math.floor((camY1 - 1) / CHUNK_SIZE);
    if (!this._chunkSprites) this._chunkSprites = new Map();
    const seen = new Set();
    for (let cy = chunkY0; cy <= chunkY1; cy++) {
      for (let cx = chunkX0; cx <= chunkX1; cx++) {
        const key = cx + ',' + cy;
        seen.add(key);
        const cv = getOrRenderChunk(m, cx, cy);
        if (!cv) continue;
        let entry = this._chunkSprites.get(key);
        if (!entry) {
          entry = {
            sprite: new Sprite(textureFromCanvas(cv)),
            canvas: cv,  // track canvas identity to detect cache eviction
          };
          this._chunkSprites.set(key, entry);
          this.layers.staticMap.addChild(entry.sprite);
        } else if (entry.canvas !== cv) {
          // Canvas was re-rendered (LRU evicted and re-fetched). Re-bind texture.
          entry.sprite.texture = textureFromCanvas(cv);
          entry.canvas = cv;
        }
        // World-coord position (worldContainer handles camera transform).
        entry.sprite.position.set(cx * CHUNK_SIZE, cy * CHUNK_SIZE);
        entry.sprite.scale.set(1);  // CHUNK_SIZE px per side already
        entry.sprite.visible = true;
      }
    }
    // Hide sprites that are no longer visible. Keep them in the Map
    // (reuse next time) — only evict when the chunk canvas changes
    // (which `getOrRenderChunk`'s LRU handles; we'd just rebind then).
    for (const [key, entry] of this._chunkSprites) {
      if (!seen.has(key)) entry.sprite.visible = false;
    }
  }

  // Init: build Pixi Application + sprite atlas + sprite pools.
  // Returns the Application so main.js can attach event listeners
  // / start the ticker.
  async init(canvas) {
    this.app = await createPixiApp(canvas);
    this.app.canvas.style.touchAction = 'none';
    // Build sprite atlas (1 GL texture, 1024×1024, all entities).
    this.atlasCanvas = buildAtlas();
    this.atlasTexture = Texture.from(this.atlasCanvas);
    // Layer containers (z-order bottom → top).
    const stage = this.app.stage;
    this.worldContainer = new Container();
    stage.addChild(this.worldContainer);
    this.layers.staticMap = new Container();
    this.layers.items = new Container();
    this.layers.walls = new Container();
    this.layers.bullets = new Container();
    this.layers.tanks = new Container();
    this.layers.fx = new Container();
    this.worldContainer.addChild(
      this.layers.staticMap,
      this.layers.items,
      this.layers.walls,
      this.layers.bullets,
      this.layers.tanks,
      this.layers.fx,
    );
    // Sprite pools. The atlas is shared; each sprite references a
    // sub-rect via Texture.clone({ frame }) on first use.
    this.tankPool = new SpritePool(this.layers.tanks, this.subTex(SPRITE.TANK_TIER_2));
    this.wallPool = new SpritePool(this.layers.walls, this.subTex(SPRITE.WALL_BRICK));
    this.bulletPool = new SpritePool(this.layers.bullets, this.subTex(SPRITE.BULLET_URANIUM));
    this.itemPool = new SpritePool(this.layers.items, this.subTex(SPRITE.ITEM_COIN));
    // Render loop.
    this.app.ticker.add(this.tick);
    // v0.3.0-pre34: also listen for visual viewport changes
    // (Android Chrome fires this when the URL bar collapses /
    // orientation flips; window.resize doesn't always fire).
    window.addEventListener('resize', this.resize);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', this.resize);
    }
    // ResizeObserver on the canvas element fires whenever the
    // CSS box changes — catches the case where PIXI's init
    // happened before the layout settled and the canvas was
    // sized at 300×150 (HTML5 default) instead of the viewport.
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => this.resize()).observe(this.app.canvas);
    }
    this.resize();
  }

  // Build a Texture that slices a sprite cell out of the atlas.
  subTex(id) {
    const r = getSpriteRect(id);
    return new Texture({ source: this.atlasTexture.source, frame: r });
  }

  // Update viewport (camera rect + world container transform).
  // v0.3.0-pre34: applies the worldContainer transform from
  // this.camera (a Camera instance, NOT a plain object — see the
  // constructor comment for the historical bug). Called once per
  // frame from sync() so the canvas2D Renderer.draw() flow (which
  // used ctx.save/scale/restore inside draw) is no longer needed for
  // PIXI.
  _applyCameraTransform() {
    if (!this.worldContainer) return;
    const ws = this.worldScale;
    this.worldContainer.position.set(
      -this.camera.x * ws,
      -this.camera.y * ws,
    );
    this.worldContainer.scale.set(ws);
    this.camera.viewW = this.camera.viewW;  // keep
    this.camera.viewH = this.camera.viewH;
  }

  // Legacy hook kept for backward compatibility (some external code
  // may call setCamera(camera) to push state). Just copies the fields
  // and applies the transform.
  setCamera(camera) {
    Object.assign(this.camera, camera);
    this._applyCameraTransform();
  }

  // Per-frame: sync pools with the latest state snapshot. Called
  // by main.js with the rendered state.
  sync(state) {
    // v0.3.0-pre34: update the camera from the player position every
    // frame. This is the PIXI-side equivalent of the canvas2D
    // Renderer's `this.camera.follow(target.x, target.y, ...)` inside
    // draw(). After this, _applyCameraTransform translates and scales
    // the worldContainer so all sprites (chunks + entities) render at
    // the correct screen position. Without this, the worldContainer
    // stays at (0, 0) scale 1 and sprites at world coords (65000, 32000)
    // are placed at PIXI (65000, 32000) — way outside the 1216×704 canvas.
    const me = state.me && state.me();
    if (me) {
      let target = me;
      if (!me.alive && me.spectateId) {
        const spectate = state.players.get(me.spectateId);
        if (spectate) target = spectate;
      }
      const vw = this.camera.viewW || 0;
      const vh = this.camera.viewH || 0;
      // TZ v11 F5: follow the displayed (predicted) position, not raw server x/y.
      const dxT = (state.getDisplayX ? state.getDisplayX(target) : target.x);
      const dyT = (state.getDisplayY ? state.getDisplayY(target) : target.y);
      this.camera.follow(dxT, dyT, vw, vh);
    }
    this._applyCameraTransform();

    // v0.3.0-pre34: chunked static map. We create ONE Sprite per visible
    // chunk (CHUNK_SIZE² px each) and reuse them via a Map keyed by
    // "cx,cy". Pre33 used a single staticMapSprite wrapping the full
    // 400000×300000 canvas — at 0.5x world scale that single Sprite was
    // 200000×150000 = 30 GP, way over any reasonable GL texture cap.
    // Pre34 mirrors drawWorld(): iterate visible chunks, blit each as
    // a Sprite. LRU is handled inside `getOrRenderChunk` (the underlying
    // canvas cache), not in PIXI — PIXI just renders whatever's visible.
    if (state.worldSeed != null) {
      const m = getMap(state.worldSeed);
      this._syncChunkSprites(m);
    }
    // v0.3.0-pre34: worldContainer applies camera transform (set in
    // setCamera). Sprite positions/scales are in WORLD units — the
    // worldContainer handles the worldScale zoom + camera offset.
    // Tanks — Sprite pool.
    this.tankPool.sync(state.players.entries(), (s, e) => {
      const disp = this._displayPos(state, e[1], 'tank');
      s.position.set(disp.x, disp.y);
      s.rotation = (e[1].facing || 0) + Math.PI/2;
      s.scale.set(e[1].size * 16);  // tier 2..5 → 32..80 world px
      s.alpha = e[1].alive ? 1 : 0.4;
      s.tint = (e[1].branch === 'green') ? 0x66bb6a :
              (e[1].branch === 'blue')  ? 0x42a5f5 :
              (e[1].branch === 'red')   ? 0xef5350 : 0xffffff;
    });
    // Walls.
    this.wallPool.sync((state.walls || []).entries(), (s, e) => {
      s.position.set(e.x, e.y);
      s.scale.set(1);  // wall sprite is 32×32 world px (1 tile)
      s.alpha = 1;
      // Tint by HP ratio.
      const hpRatio = (e.hp || 0) / Math.max(1, e.maxHp || 1);
      s.tint = hpRatio > 0.66 ? 0xa0522d :
               hpRatio > 0.33 ? 0x8b4513 : 0x5a2e0c;
    });
    // Bullets.
    this.bulletPool.sync((state.bullets || []).entries(), (s, e) => {
      const disp = this._displayPos(state, e, 'bullet');
      s.position.set(disp.x, disp.y);
      s.scale.set((e.radius || 3) * 0.5);  // world units
      s.tint = e.color === '#66bb6a' ? 0x66bb6a :
              e.color === '#42a5f5' ? 0x42a5f5 :
              e.color === '#ef5350' ? 0xef5350 : 0xffffff;
    });
    // Items.
    this.itemPool.sync((state.items || []).entries(), (s, e) => {
      s.position.set(e.x, e.y);
      s.scale.set(1);  // 32×32 world px coin / pickup sprite
      s.tint = e.kind === 'coin' ? 0xffd54f :
              e.ammoType === 'uranium' ? 0x66bb6a :
              e.ammoType === 'plutonium' ? 0x42a5f5 :
              e.ammoType === 'thorium' ? 0xef5350 : 0xffffff;
    });
  }

  // Pick the displayed (x, y) for an entity: ring-buffer sample at
  // renderTimeMs, else fall back to current x/y.
  _displayPos(state, entity, kind) {
    if (!entity) return { x: 0, y: 0 };
    if (entity._ib && state.clockOffsetMs != null) {
      const t = performance.now() + state.clockOffsetMs - 100;
      return sampleAt(entity, t);
    }
    return { x: entity.x, y: entity.y };
  }

  // Resize handler: keep the Pixi canvas in sync with the viewport.
  // v0.3.0-pre34: read window.innerWidth/Height instead of
  // canvas.clientWidth (same reason as createPixiApp). Also clear
  // any inline style.width/height PIXI may have written (which
  // overrides our CSS `width: 100%` rule and pins the canvas to its
  // init size in the upper-left corner).
  resize() {
    if (!this.app) return;
    const w = window.innerWidth  || document.documentElement.clientWidth;
    const h = window.innerHeight || document.documentElement.clientHeight;
    if (w && h) {
      // Drop any inline size PIXI may have written so the CSS
      // `canvas#game { width: 100%; height: 100%; }` rule wins.
      this.app.canvas.style.width = '';
      this.app.canvas.style.height = '';
      this.app.renderer.resize(w, h);
      this.camera.viewW = w / this.worldScale;
      this.camera.viewH = h / this.worldScale;
    }
  }

  // Pixi ticker callback — currently a no-op; sync() above is
  // called explicitly from main.js's render loop. Kept here as a
  // hook for future per-frame effects (camera lerp, particle
  // update, etc.).
  tick() {
    // intentionally empty
  }

  destroy() {
    if (this.app) this.app.destroy({ removeView: true }, { children: true, texture: true });
  }
}
