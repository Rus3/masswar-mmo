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
  constructor(ctx, state) {
    this.ctx = ctx;
    this.state = state;
    this.camera = new Camera();
    this.lastT = performance.now();
    this.viewW = 0; this.viewH = 0;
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

    const me = this.state.me();
    if (me) {
      // Spectator mode: dead players follow their killer (or last target if killer gone).
      let target = me;
      if (!me.alive && me.spectateId) {
        const spectate = this.state.players.get(me.spectateId);
        if (spectate) target = spectate;
      }
      this.camera.follow(target.x, target.y, this.viewW, this.viewH);
    }
    this.camera.resize(this.viewW, this.viewH);

    // background
    ctx.fillStyle = '#1a1a1a';
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    // world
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
    drawParticles(ctx, dt);
    drawDmgFloats(ctx, this.camera, dt);
  }
}
