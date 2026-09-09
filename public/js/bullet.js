// MassWar — render bullets
// v0.3.0-pre27 user feedback: «пули не видно». Previous drawBullets
// used server-set radius (2-4 world units) without a screen-space
// minimum, so at the 0.5x world scale the bullets were 1-2 px on a
// 1080p monitor and effectively invisible. Three fixes:
//   1. screen-space minimum — r_screen = max(2.0 px, r * worldScale).
//      Even tiny black-ammo bullets are at least 2 px on screen.
//   2. multi-segment TRACER TRAIL (pre27b) — instead of a single
//      1-step back, keep a 5-point rolling history of past positions
//      on each bullet (set by main.js snapshot handler). The renderer
//      strokes a polyline through the trail with decreasing alpha per
//      segment, giving a comet-like tail the player can follow
//      across the viewport. The pre27b history survives snapshot
//      gaps, so a fast bullet (200-300 px/s) shows a 60-100 px tail
//      instead of a single 16-20 px segment.
//   3. motion trail (pre27a, kept as a fallback) — single 1-step
//      line from (b._prevX/_prevY) to (b.x, b.y). Now redundant with
//      the tracer but kept in the code path for safety (older
//      snapshots that don't set _trail still get at least a 1-step
//      tail).
export function drawBullets(ctx, camera, state) {
  // worldScale matches Renderer.worldScale (0.5). Read off the
  // renderer if available so a future change to zoom doesn't break
  // the clamp. Falls back to 0.5 for unit tests / standalone calls.
  const worldScale = (state && state.worldScale) || 0.5;
  for (const b of state.bullets) {
    // v0.6 "Interest management": partial-entity stub. A far-away
    // bullet is `{id, x, y, size: null, minimal: true}` — no
    // `hp`, `ammoType`, `color`. Drawing one would produce a
    // phantom grey dot. Skip until it comes back into range.
    if (b.size == null) continue;
    const sx = b.x - camera.x, sy = b.y - camera.y;
    if (sx < -10 || sy < -10 || sx > camera.viewW + 10 || sy > camera.viewH + 10) continue;
    // stamina-based fade: bullet on its last hit glows warm
    const hasHp = (b.hp !== undefined && b.maxHp !== undefined && b.maxHp > 0);
    const ratio = hasHp ? (b.hp / b.maxHp) : 1;
    const fade = hasHp ? Math.max(0.4, ratio) : 0.85;
    const lowStamina = hasHp && ratio < 0.5;
    // v0.3.0-pre14/17: ammo-aware radius. Server sets b.radius
    // by ammo kind (uranium/plutonium=3, thorium=4, black=2).
    // Fall back to 3 for legacy/unknown. Per-tier color comes
    // from b.color (set by server from AMMO_STATS.color or
    // owner.color).
    const r = (typeof b.radius === 'number' && b.radius > 0) ? b.radius : 3;
    // v0.3.0-pre27: enforce a screen-space minimum so a 2-px world
    // bullet is still readable at 0.5x zoom. Without the clamp the
    // black-ammo bullet (r=2) collapses to a single pixel.
    const rScreen = Math.max(2.0, r * worldScale);
    const rInner = Math.max(1.0, rScreen * 0.6);
    // Trail base colour: ammo colour or warm stamina.
    const trailColor = lowStamina ? '#ff8800' : (b.color || '#fff');
    // v0.3.0-pre27b: multi-segment TRACER. The trail is an array of
    // 1-5 past positions, in order from oldest (index 0) to newest
    // (last). The renderer strokes a polyline from the oldest
    // segment to the bullet's current (sx, sy), drawing each
    // segment with decreasing alpha so the tail fades to nothing.
    // The first frame after a bullet spawns the trail is a single
    // point (just the current position) so the polyline is a no-op.
    const trail = b._trail;
    if (Array.isArray(trail) && trail.length >= 2) {
      // Decay: tail end (oldest) is ~0.05 alpha, head (newest) is
      // 0.85 alpha. Linear ramp from (trail.length - 1) down to 0.
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      // Thick outer halo (one stroke per segment, alpha by index).
      const trailThick = Math.max(2.0, rScreen * 1.1);
      for (let i = trail.length - 1; i >= 0; i--) {
        const t0 = trail[i];
        const t1 = (i === 0) ? { x: sx, y: sy } : trail[i - 1];
        const a = 0.05 + (i / (trail.length - 1)) * 0.80;  // 0.05..0.85
        ctx.strokeStyle = trailColor + (Math.round(a * 255).toString(16).padStart(2, '0'));
        ctx.lineWidth = trailThick;
        ctx.beginPath();
        ctx.moveTo(t0.x - camera.x, t0.y - camera.y);
        ctx.lineTo(t1.x - camera.x, t1.y - camera.y);
        ctx.stroke();
      }
      // Thin bright core on top, same alpha ramp.
      const coreThick = Math.max(1.0, rScreen * 0.5);
      for (let i = trail.length - 1; i >= 0; i--) {
        const t0 = trail[i];
        const t1 = (i === 0) ? { x: sx, y: sy } : trail[i - 1];
        const a = 0.10 + (i / (trail.length - 1)) * 0.85;
        ctx.strokeStyle = '#ffffff' + (Math.round(a * 255).toString(16).padStart(2, '0'));
        ctx.lineWidth = coreThick;
        ctx.beginPath();
        ctx.moveTo(t0.x - camera.x, t0.y - camera.y);
        ctx.lineTo(t1.x - camera.x, t1.y - camera.y);
        ctx.stroke();
      }
    } else if (typeof b._prevX === 'number' && typeof b._prevY === 'number') {
      // pre27a fallback: 1-step tail (older snapshots that don't
      // set _trail). Same look as before.
      const tsx = b._prevX - camera.x, tsy = b._prevY - camera.y;
      const dx = sx - tsx, dy = sy - tsy;
      const tlen2 = dx * dx + dy * dy;
      if (tlen2 > 1.0) {
        const trailThick = Math.max(1.5, rScreen * 0.7);
        ctx.strokeStyle = trailColor + '99';
        ctx.lineWidth = trailThick;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(tsx, tsy);
        ctx.lineTo(sx, sy);
        ctx.stroke();
      }
    }
    // Outer halo (ammo colour or warm stamina).
    ctx.fillStyle = lowStamina ? '#ff8800' : (b.color || '#fff');
    ctx.globalAlpha = fade;
    ctx.beginPath();
    ctx.arc(sx, sy, rScreen, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    // Inner core — lighter shade for legibility. By ammo type
    // (v0.3.0-pre17): uranium=green, plutonium=blue, thorium=red,
    // black=gray. For the warm stamina case use '#ffcc88'.
    let innerColor = '#fff';
    if (lowStamina) innerColor = '#ffcc88';
    else if (b.ammoType === 'thorium')   innerColor = '#ff8a80';
    else if (b.ammoType === 'plutonium') innerColor = '#bbdefb';
    else if (b.ammoType === 'uranium')  innerColor = '#c8e6c9';
    else if (b.ammoType === 'black')     innerColor = '#e0e0e0';  // pre27: was '#bdbdbd', too dark on dark backgrounds
    ctx.fillStyle = innerColor;
    ctx.beginPath();
    ctx.arc(sx, sy, rInner, 0, Math.PI * 2);
    ctx.fill();
  }
}
