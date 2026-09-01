// MassWar — particle effects
const _particles = [];

export function spawnParticles(x, y, color, count = 12, opts = {}) {
  for (let i = 0; i < count; i++) {
    const ang = Math.random() * Math.PI * 2;
    const speed = (opts.speed || 80) + Math.random() * (opts.speed || 80);
    _particles.push({
      x, y,
      vx: Math.cos(ang) * speed,
      vy: Math.sin(ang) * speed,
      life: opts.life || 0.6,
      age: 0,
      color: color || '#fff',
      size: (opts.size || 3) + Math.random() * 2,
    });
  }
}

export function particles() { return _particles; }

export function drawParticles(ctx, dt) {
  for (let i = _particles.length - 1; i >= 0; i--) {
    const p = _particles[i];
    p.age += dt;
    if (p.age >= p.life) { _particles.splice(i, 1); continue; }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 0.92; p.vy *= 0.92;
    const a = 1 - p.age / p.life;
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size * a, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}
