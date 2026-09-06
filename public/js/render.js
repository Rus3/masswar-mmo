// MassWar — main renderer (camera + draw order)
import { Camera } from './camera.js';
import { drawWorld, drawStaticBricks } from './world.js';
import { drawWalls, drawMines } from './wall.js';
import { drawBuildings } from './building.js';
import { drawTanks } from './tank.js';
import { drawBullets } from './bullet.js';
import { drawItems } from './items.js';
import { drawParticles } from './particle.js';
import { drawDmgFloats } from './dmgfloats.js';
import { drawWorms } from './worm.js';

export class Renderer {
  // v0.3.0-pre14: world renders at 0.5× so the camera shows 2× the
  // area. Camera viewW/H is set in world units (innerWidth /
  // worldScale). The world-drawing block below is wrapped in
  // ctx.save()/scale/restore(); HUD (DOM, drawn outside this block)
  // stays 1:1. Mouse-to-world in main.js uses 1/worldScale.
  constructor(ctx, state) {
    this.ctx = ctx;
    this.state = state;
    this.camera = new Camera();
    this.lastT = performance.now();
    this.viewW = 0; this.viewH = 0;
    // v0.3.0-pre14: global world render scale. Static value 0.5
    // (1/wall is 2× zoom-out). Read by main.js for the mouse-to-world
    // conversion. Must be > 0 to avoid division by zero in the
    // mouse code path.
    this.worldScale = 0.5;
  }
  resize() {
    this.viewW = window.innerWidth;
    this.viewH = window.innerHeight;
  }
  draw() {
    const t = performance.now();
    const dt = Math.min(0.1, (t - this.lastT) / 1000);
    this.lastT = t;
    const ctx = this.ctx;
    this.viewW = window.innerWidth; this.viewH = window.innerHeight;
    // v0.3.0-pre26: skip the entire render pass when the
    // document is hidden (alt-tab, minimised). RAF keeps firing
    // (the spec says it should pause but Chromium / Firefox both
    // throttle, not stop), so the per-frame work would still
    // happen at ~1 Hz. Returning early is cheaper and avoids
    // wakeups on the render thread. Also skip when the local
    // player hasn't joined yet (no snapshot, no camera target) —
    // drawing a blank canvas every frame is wasted work.
    if (typeof document !== 'undefined' && document.hidden) return;
    if (!this.state.me || !this.state.me()) return;

    // v0.3.0-pre14: camera works in WORLD units. worldViewW/H is
    // innerWidth / worldScale = 2× screen for the default 0.5 scale,
    // so the camera covers twice the world area. The render then
    // applies ctx.scale(worldScale) to bring the visible region back
    // down to screen size.
    const worldViewW = this.viewW / this.worldScale;
    const worldViewH = this.viewH / this.worldScale;
    this.camera.viewW = worldViewW;
    this.camera.viewH = worldViewH;

    const me = this.state.me();
    if (me) {
      // Spectator mode: dead players follow their killer (or last target if killer gone).
      let target = me;
      if (!me.alive && me.spectateId) {
        const spectate = this.state.players.get(me.spectateId);
        if (spectate) target = spectate;
      }
      this.camera.follow(target.x, target.y, worldViewW, worldViewH);
    }

    // v0.3.0-pre14: background is sand tan (#d2b48c) — beyond the
    // static map the viewport is "infinite sand". The drawWorld call
    // below paints the hard-ground zone (4000×3000 px = 125×93 cells)
    // on top of this background, with a hard-ground texture for tile 0.
    ctx.fillStyle = '#d2b48c';
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    // World drawing — wrapped in ctx.save()/scale/restore() so the
    // pre14 0.5× scale applies uniformly. drawParticles is INSIDE
    // the scale block because particle positions are stored in
    // world coordinates (set by muzzleFlash from me.x/me.y which
    // are world coords). Drawing them outside the scale would
    // place the muzzle flash 2× farther from the tank at 0.5×
    // (the world coord 500 would render at screen x=500 instead
    // of (500 - camera) * 0.5). HUD (DOM) is outside the canvas
    // and not affected.
    ctx.save();
    ctx.scale(this.worldScale, this.worldScale);
    drawWorld(ctx, this.camera, this.state);
    // Overlay server-side brick HP/visual states on top of the local map
    // (bricks that are alive server-side but were already drawn by drawWorld
    // get re-painted with their damage state).
    drawStaticBricks(ctx, this.camera, this.state);
    drawWalls(ctx, this.camera, this.state);
    drawMines(ctx, this.camera, this.state);
    // Phase 4a: new building system (BigInt-hp walls/doors + flat
    // spawn/key-flag/factory). Drawn after the legacy walls so the
    // layer-0 markers (cyan X, green flag, amber gear) sit on top.
    drawBuildings(ctx, this.camera, this.state);
    // aid + powerups still drawn by drawItems (their kinds are 'aid'/'powerup')
    drawItems(ctx, this.camera, this.state);
    drawTanks(ctx, this.camera, this.state, dt);
    drawBullets(ctx, this.camera, this.state);
    // Phase 8: worms drawn on top of tanks + bullets so the head
    // silhouette reads over a busy scene. They layer with the
    // particles / damage numbers (a worm eating a tank is a UI event).
    drawWorms(ctx, this.camera, this.state);
    // Damage floats are world-coord (they pop up where a hit landed)
    // and must be scaled.
    drawDmgFloats(ctx, this.camera, dt);
    // Particles (muzzle flash, sparks) are world-coord too. Drawing
    // them inside the scale block keeps them aligned with the tank
    // at any zoom level. v0.3.0-pre18 fix: was rendered outside the
    // scale block, which made them appear 2x farther from the tank
    // at 0.5× world scale.
    drawParticles(ctx, dt);
    ctx.restore();
  }
}
