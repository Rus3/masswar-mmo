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
    if (ev.kind === 'mine' && typeof ev.x === 'number') {
      explosion(ev.x, ev.y, '#ff9100');
    }
  }
}
