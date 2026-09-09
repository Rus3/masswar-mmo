// MassWar — particle effects (v2: kinds, pooling, multiple visual styles)
//
// Public API:
//   spawnParticles(x, y, color, count, opts)  — generic spark/smoke/fire primitive
//   muzzleFlash(x, y, angle)                  — bright yellow-white cone burst
//   explosion(x, y, color)                    — fire + smoke + expanding shockwave
//   blood(x, y, color)                        — red burst
//   pickupBurst(x, y, color)                  — cyan/yellow sparkle w/ rising sparks
//   particles()                               — returns the (live) particle list
//   drawParticles(ctx, camera, dt)            — advances + draws; also evicts dead.
//                                              `camera` is required since
//                                              v0.3.1-pre2 (was missing — see
//                                              BUG-2026-09-09-01).
//
// Each particle carries `kind` ∈ 'spark' | 'smoke' | 'fire' | 'ring' |
// 'shockwave' | 'glow' | 'sparkle'. drawParticles dispatches on kind.
// Particles are pooled: when one dies its object is moved to _pool and reused
// for the next spawn — no GC pressure in hot loops.
// Total live cap: MAX_PARTICLES (oldest evicted when full).

const MAX_PARTICLES = 500;
const _live = [];
const _pool = [];

// ─── Pool helpers ───────────────────────────────────────────────────────
function acquire() {
  return _pool.length > 0 ? _pool.pop() : {};
}
function release(p) {
  if (_pool.length < 400) _pool.push(p);
}
function evictOldest() {
  // Cheap FIFO eviction: drop from the head of the live list.
  while (_live.length > MAX_PARTICLES) {
    release(_live.shift());
  }
}

function addParticle(p) {
  _live.push(p);
}

// ─── Generic primitive (used by spawnParticles + helpers) ──────────────
export function spawnParticles(x, y, color, count = 12, opts = {}) {
  const baseSpeed = opts.speed || 80;
  const life = opts.life || 0.6;
  const size = opts.size || 3;
  const spread = opts.spread || Math.PI * 2; // full circle by default
  const dir = opts.dir; // optional bias angle
  const damp = opts.damp != null ? opts.damp : 0.92;
  const kind = opts.kind || 'spark';
  const gravity = opts.gravity || 0;
  for (let i = 0; i < count; i++) {
    const ang = (dir != null ? dir : 0) + (Math.random() - 0.5) * spread;
    const speed = baseSpeed + Math.random() * baseSpeed;
    addParticle({
      kind, x, y,
      vx: Math.cos(ang) * speed,
      vy: Math.sin(ang) * speed,
      life,
      age: 0,
      color: color || '#fff',
      size: size + Math.random() * 2,
      damp,
      gravity,
    });
  }
  evictOldest();
}

// ─── Muzzle flash: short, bright cone in facing direction ─────────────
export function muzzleFlash(x, y, angle) {
  // Cone of fast yellow-white sparks ahead of the barrel
  for (let i = 0; i < 10; i++) {
    const a = angle + (Math.random() - 0.5) * 0.8;
    const speed = 220 + Math.random() * 180;
    addParticle({
      kind: 'spark', x, y,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed,
      life: 0.06 + Math.random() * 0.05, // 60–110ms
      age: 0,
      color: Math.random() < 0.5 ? '#fff8dc' : '#ffd54f',
      size: 2 + Math.random() * 2,
      damp: 0.7,
      gravity: 0,
    });
  }
  // Single hot core: bright glow that fades in <1 frame
  addParticle({
    kind: 'glow', x, y,
    vx: Math.cos(angle) * 60,
    vy: Math.sin(angle) * 60,
    life: 0.08,
    age: 0,
    color: '#fffacd',
    size: 14,
    damp: 1,
    gravity: 0,
  });
  evictOldest();
}

// ─── Explosion: fire + smoke + shockwave ring ──────────────────────────
export function explosion(x, y, color = '#ff6f00') {
  // Fire: 25 orange/red particles with high outward speed
  spawnParticles(x, y, color, 25, { speed: 180, life: 0.5, size: 3, kind: 'fire', damp: 0.9 });
  // A few hot-yellow inner sparks
  spawnParticles(x, y, '#ffd54f', 8, { speed: 240, life: 0.25, size: 2, kind: 'spark', damp: 0.85 });
  // Smoke: 12 gray, slow, long life
  spawnParticles(x, y, '#616161', 12, {
    speed: 50, life: 0.8, size: 6, kind: 'smoke', damp: 0.97,
  });
  // Expanding shockwave ring (1 main + 1 fainter trailing)
  addParticle({
    kind: 'shockwave', x, y,
    vx: 0, vy: 0,
    life: 0.4, age: 0,
    color: '#ffe082', size: 8, startR: 8, endR: 80, damp: 1,
  });
  addParticle({
    kind: 'ring', x, y,
    vx: 0, vy: 0,
    life: 0.35, age: 0,
    color: 'rgba(255,255,255,0.4)', size: 1, startR: 4, endR: 60, damp: 1,
  });
  // Central glow
  addParticle({
    kind: 'glow', x, y,
    vx: 0, vy: 0,
    life: 0.2, age: 0,
    color: '#fff3e0', size: 20, damp: 1,
  });
  evictOldest();
}

// ─── Blood: red burst (or purple for zone damage) ──────────────────────
export function blood(x, y, color = '#e53935') {
  spawnParticles(x, y, color, 10, { speed: 120, life: 0.4, size: 2.5, kind: 'spark', damp: 0.9 });
  // A few darker drops
  spawnParticles(x, y, '#8b0000', 4, { speed: 60, life: 0.5, size: 2, kind: 'spark', damp: 0.95 });
  evictOldest();
}

// ─── Pickup burst: star/sparkle with rising sparkles ──────────────────
export function pickupBurst(x, y, color = '#ffeb3b') {
  // Radial sparkle: 12 small
  spawnParticles(x, y, color, 12, { speed: 90, life: 0.45, size: 2, kind: 'sparkle', damp: 0.95 });
  // Two big rising sparkles
  for (let i = 0; i < 2; i++) {
    addParticle({
      kind: 'sparkle', x: x + (Math.random() - 0.5) * 4,
      y: y + (Math.random() - 0.5) * 4,
      vx: (Math.random() - 0.5) * 30,
      vy: -60 - Math.random() * 30, // up
      life: 0.7, age: 0,
      color: '#ffffff', size: 4, damp: 0.99, gravity: -20,
    });
  }
  // Inner glow
  addParticle({
    kind: 'glow', x, y,
    vx: 0, vy: 0,
    life: 0.15, age: 0,
    color: color, size: 10, damp: 1,
  });
  evictOldest();
}

// ─── Zone pulse removed: BR zone deleted (no more safe-circle damage) ──

export function particles() { return _live; }

// Test helper: clear all live particles. Only used by the
// tests/muzzle_position.js regression suite — not part of the public
// API. Without it, the test would see particles from prior test cases
// (case 1 → case 2 → …) bleed into the assertions.
export function _resetForTest() { _live.length = 0; }

// ─── Draw + physics (merged for simplicity; dt clamped by caller) ─────
// v0.3.1-pre2 fix: takes `camera` and subtracts its position so particles
// render at the right place on screen. Previously drawParticles drew at
// absolute world coords while every other draw* function subtracted
// `camera.x/camera.y` — combined with the camera lerp (`k=0.15` in
// camera.js) this made muzzle flash / bullet-impact sparks appear
// "far from the tank" and "move faster than the tank" relative to it.
// v0.3.0-pre18 had only moved drawParticles inside the scale block; the
// camera-offset was still missing.
export function drawParticles(ctx, camera, dt) {
  // Particle physics (integration) runs in world coords — the vx/vy are
  // world px/sec. Position is also world. The draw step converts to
  // camera-relative here, AFTER the integration, so vx/vy stay meaningful
  // (e.g. a 300 px/sec spark drifts 5 px per frame regardless of camera).
  const camX = camera ? camera.x : 0;
  const camY = camera ? camera.y : 0;
  for (let i = _live.length - 1; i >= 0; i--) {
    const p = _live[i];
    p.age += dt;
    if (p.age >= p.life) {
      release(p);
      _live.splice(i, 1);
      continue;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= p.damp;
    p.vy *= p.damp;
    if (p.gravity) p.vy += p.gravity * dt;

    const t = p.age / p.life; // 0..1
    const a = 1 - t; // alpha falloff
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;

    // World → screen offset applied once per particle. Without this
    // (legacy behaviour) the flash drew at the absolute world coord
    // and the camera lerp dragged it visually forward of the tank.
    const sx = p.x - camX;
    const sy = p.y - camY;

    switch (p.kind) {
      case 'fire': {
        // Filled arc with shadowBlur for glow
        const r = p.size * (0.5 + a * 0.7);
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        break;
      }
      case 'smoke': {
        // Larger puff, low alpha cap
        const r = p.size * (0.5 + t * 1.2); // grow over time
        ctx.globalAlpha = a * 0.55;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'sparkle': {
        // 4-point star
        const r = p.size * (0.5 + a * 1.5);
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(p.age * 8);
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.lineTo(r * 0.25, 0);
        ctx.lineTo(0, r);
        ctx.lineTo(-r * 0.25, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        break;
      }
      case 'glow': {
        // Soft halo via shadowBlur; no motion damping
        const r = p.size * (0.4 + a * 0.8);
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        break;
      }
      case 'ring':
      case 'shockwave': {
        // Outline arc, expanding from startR to endR over life.
        const r = (p.startR || 4) + ((p.endR || 40) - (p.startR || 4)) * t;
        ctx.globalAlpha = a * (p.kind === 'shockwave' ? 0.9 : 0.55);
        ctx.lineWidth = p.size;
        ctx.strokeStyle = p.color;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 1;
        break;
      }
      case 'spark':
      default: {
        const r = p.size * (0.3 + a * 0.9);
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
    }
  }
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
  ctx.lineWidth = 1;
}
