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

import { Container, Sprite, Texture, Ticker } from 'pixi.js';
import {
  createPixiApp, SpritePool, textureFromCanvas,
} from './pixi-app.js';
import {
  buildAtlas, getSpriteRect, SPRITE,
} from './sprite-atlas.js';
import { sampleAt } from './interpolator.js';
import { getMap, getStaticMapCanvas } from './world.js';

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
    this.camera = { x: 0, y: 0, viewW: 0, viewH: 0, worldScale: 0.5 };
    this.resize = this.resize.bind(this);
    this.tick = this.tick.bind(this);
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
    window.addEventListener('resize', this.resize);
    this.resize();
  }

  // Build a Texture that slices a sprite cell out of the atlas.
  subTex(id) {
    const r = getSpriteRect(id);
    return new Texture({ source: this.atlasTexture.source, frame: r });
  }

  // Update viewport (camera rect + world container transform).
  setCamera(camera) {
    Object.assign(this.camera, camera);
  }

  // Per-frame: sync pools with the latest state snapshot. Called
  // by main.js with the rendered state.
  sync(state) {
    // Static map Sprite — built once from the pre-rendered canvas.
    // The blit-equivalent in Pixi: place the Sprite at (-camX, -camY)
    // and let the worldContainer hold it. Since the static map is the
    // full world, we set its position to (-camX*worldScale, -camY*worldScale)
    // so it scrolls with the camera.
    if (state.worldSeed != null) {
      const m = getMap(state.worldSeed);
      const cv = getStaticMapCanvas(m);
      if (cv) {
        if (!this.staticMapSprite) {
          this.staticMapSprite = new Sprite(textureFromCanvas(cv));
          this.layers.staticMap.addChild(this.staticMapSprite);
        }
        this.staticMapSprite.position.set(
          -this.camera.x * this.camera.worldScale,
          -this.camera.y * this.camera.worldScale,
        );
        this.staticMapSprite.scale.set(this.camera.worldScale);
      }
    }
    // Tanks — Sprite pool.
    this.tankPool.sync(state.players.entries(), (s, e) => {
      const disp = this._displayPos(state, e[1], 'tank');
      s.position.set(disp.x, disp.y);
      s.rotation = (e[1].facing || 0) + Math.PI/2;
      s.scale.set(e[1].size * 16 * this.camera.worldScale);  // tier 2..5 → 32..80 px
      s.alpha = e[1].alive ? 1 : 0.4;
      s.tint = (e[1].branch === 'green') ? 0x66bb6a :
              (e[1].branch === 'blue')  ? 0x42a5f5 :
              (e[1].branch === 'red')   ? 0xef5350 : 0xffffff;
    });
    // Walls.
    this.wallPool.sync((state.walls || []).entries(), (s, e) => {
      s.position.set(e.x, e.y);
      s.scale.set(this.camera.worldScale);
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
      s.scale.set((e.radius || 3) * 0.5 * this.camera.worldScale);
      s.tint = e.color === '#66bb6a' ? 0x66bb6a :
              e.color === '#42a5f5' ? 0x42a5f5 :
              e.color === '#ef5350' ? 0xef5350 : 0xffffff;
    });
    // Items.
    this.itemPool.sync((state.items || []).entries(), (s, e) => {
      s.position.set(e.x, e.y);
      s.scale.set(this.camera.worldScale);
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

  // Resize handler: keep the Pixi canvas in sync with the CSS box.
  resize() {
    if (!this.app) return;
    const canvas = this.app.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w && h) {
      this.app.renderer.resize(w, h);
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
