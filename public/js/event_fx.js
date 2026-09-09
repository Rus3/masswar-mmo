// MassWar — client: side-effects (audio + particles + damage floats) per event.
// Pure function: (state, ev) => side effects only. No DOM except HUD updates.

import { audio } from './audio.js';
import { EV } from './constants.js';
import {
  muzzleFlash, explosion, blood, pickupBurst, spawnParticles,
} from './particle.js';
import { spawnDmgFloat } from './dmgfloats.js';

// Alpha pentagon world center (kept in sync with server buildInitialMap seed 42).
const ALPHA_CX = 2000;
const ALPHA_CY = 1500;

export function applyEventFx(state, ev) {
  // Audio: only when local player is involved (avoid 100-player audio chaos).
  const me = state.myId;
  if (me != null) {
    if (ev.t === EV.HIT && (ev.by === me || ev.on === me)) audio.playHit();
    else if (ev.t === EV.KILL && (ev.by === me || ev.on === me)) audio.playKill();
    else if (ev.t === EV.PICKUP && ev.id === me) audio.playPickup();
  }

  // Particles (visual juice) — cheap to spawn for everyone.
  if (ev.t === EV.HIT && typeof ev.x === 'number' && typeof ev.y === 'number') {
    blood(ev.x, ev.y);
    if (typeof ev.dmg === 'number' && ev.dmg > 0) {
      let color = '#cccccc';
      if (ev.by === me) color = '#ffeb3b';
      else if (ev.on === me) color = '#ff5252';
      spawnDmgFloat(ev.x, ev.y, String(ev.dmg), color);
    }
    // v0.3.0-pre27b: tank-hit FLASH. The user feedback «анимацию
    // попадания пули в стену или танк (просто одно мигание при
    // попадании)» — static walls already have wallHitFlashes (the
    // disc at the impact point); tanks get a per-tank blink via
    // `lastHitAt` (the same field buildings use, see building.js).
    // The renderer reads lastHitAt and brightens the tank body for
    // ~150 ms after a hit, so the impact is visible on the tank
    // itself, not just at the impact point. Cheap (one number
    // field), no new state, integrates with the existing
    // lastHitAt pattern in the renderer.
    if (state && state.players && ev.on != null) {
      const victim = state.players.get(ev.on);
      if (victim) victim.lastHitAt = performance.now();
    }
  } else if (ev.t === EV.KILL && ev.on === -1) {
    // Alpha pentagon kill — on: -1 means world entity, big burst at world center.
    explosion(ALPHA_CX, ALPHA_CY, '#ffeb3b');
    if (ev.by === me) pickupBurst(ALPHA_CX, ALPHA_CY, '#ffeb3b');
  } else if (ev.t === EV.KILL && ev.on === me) {
    const m = state.me();
    if (m) explosion(m.x, m.y, '#ff5252');
  } else if (ev.t === EV.KILL) {
    const victim = state.players.get(ev.on);
    const vx = victim ? victim.x : 0;
    const vy = victim ? victim.y : 0;
    explosion(vx, vy, ev.by === me ? '#ffeb3b' : '#ff6f00');
  } else if (ev.t === EV.PICKUP) {
    const color = ev.kind === 'aid' ? '#4dd0e1' : '#ffeb3b';
    if (ev.id === me) {
      pickupBurst(ev.x, ev.y, color);
    } else {
      spawnParticles(ev.x, ev.y, color, 5, { speed: 50, life: 0.3, size: 2, kind: 'sparkle' });
    }
  } else if (ev.t === EV.POWERUP && typeof ev.x === 'number') {
    const color = ev.type === 'damage' ? '#ff5252'
      : ev.type === 'shield' ? '#4fc3f7'
      : ev.type === 'rapid' ? '#ba68c8'
      : '#ffeb3b';
    if (ev.id === me) {
      pickupBurst(ev.x, ev.y, color);
    } else {
      spawnParticles(ev.x, ev.y, color, 6, { speed: 60, life: 0.35, size: 2, kind: 'sparkle' });
    }
  } else if (ev.t === EV.DAMAGE) {
    // Phase 5 UX (snap 40): every wall hit should feel like a hit.
    // The server emits { t: DAMAGE, x, y, kind: 'wall' } on every
    // bullet-vs-v0.1-wall collision. The client renders an
    // impact-spark + playHit() for both 'mine' and 'wall' kinds.
    if (typeof ev.x === 'number' && typeof ev.y === 'number') {
      if (ev.kind === 'mine') {
        explosion(ev.x, ev.y, '#ff9100');
      } else {
        // 8 grey/orange sparks + a brief glow. Smaller than the
        // mine explosion so the screen doesn't get noisy when a
        // long-range bullet ticks a wall 8 cells away.
        spawnParticles(ev.x, ev.y, '#ffeb3b', 6, { speed: 100, life: 0.25, size: 2, kind: 'spark', damp: 0.85 });
        spawnParticles(ev.x, ev.y, '#ff5252', 3, { speed: 60, life: 0.35, size: 2, kind: 'spark', damp: 0.9 });
        // Damage float: white when not the shooter, yellow when local
        // player fired, red when local player was hit (wall events
        // don't have by/on, so default to white).
        const floatColor = ev.by === me ? '#ffeb3b' : ev.on === me ? '#ff5252' : '#cccccc';
        spawnDmgFloat(ev.x, ev.y, String(Math.round(ev.dmg || 5)), floatColor);
        // Hit sound only for the local player's bullets (by === me).
        // We don't know `by` for wall events today; play the sound
        // when the local player is anywhere on screen as a baseline
        // UX cue. Cheaper than per-bullet audio gating.
        audio.playHit();
        // v0.3.0-pre27: wall-hit FLASH. Push to state.wallHitFlashes
        // so the world renderer draws a fading white disc at (x, y)
        // for ~150 ms. The disc is centred on the cell (impact point)
        // and is independent of the static / volumetric wall layer —
        // it just shows the impact happened, with a temporal cue the
        // player can read even when sparks overlap.
        if (state.wallHitFlashes) {
          state.wallHitFlashes.push({ x: ev.x, y: ev.y, t: performance.now() });
        }
      }
    }
  } else if (ev.t === EV.BUILDING_DAMAGE) {
    // Phase 5 UX (snap 40): player-built wall / door / gun / mine hit.
    // Server emits { t: BUILDING_DAMAGE, id, kind, owner, x, y, dmg,
    // hp, hpMax } from src/systems/buildings.js. The x,y is the bullet
    // impact point. Same visual treatment as legacy walls: sparks +
    // damage float + hit sound + a brief "wall blink" so the player
    // can see the impact on the wall itself.
    if (typeof ev.x === 'number' && typeof ev.y === 'number') {
      spawnParticles(ev.x, ev.y, '#ffeb3b', 5, { speed: 90, life: 0.22, size: 2, kind: 'spark', damp: 0.85 });
      spawnParticles(ev.x, ev.y, '#ff5252', 2, { speed: 50, life: 0.3, size: 2, kind: 'spark', damp: 0.9 });
      const floatColor = ev.owner === me ? '#ff5252' : '#ffeb3b';
      spawnDmgFloat(ev.x, ev.y, String(Math.round(ev.dmg || 5)), floatColor);
      audio.playHit();
      // Wall blink: mark the building in the local state so the
      // renderer can briefly brighten it. Transient field, not in
      // the wire format.
      if (state && state.buildings && ev.id != null) {
        const b = state.buildings.find(x => x.id === ev.id);
        if (b) b.lastHitAt = performance.now();
      }
    }
  }
}
