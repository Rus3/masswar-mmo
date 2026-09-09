// MassWar — render bullets
// v0.3.0-pre27 user feedback: «пули не видно». Previous drawBullets
// used server-set radius (2-4 world units) without a screen-space
// minimum, so at the 0.5x world scale the bullets were 1-2 px on a
// 1080p monitor and effectively invisible. Two fixes:
//   1. screen-space minimum — r_screen = max(2.0 px, r * worldScale).
//      Even tiny black-ammo bullets are at least 2 px on screen.
//   2. Motion trail — a short line from the previous position
//      (`b._prevX/_prevY`, set by the snapshot handler in main.js)
//      to the current one, with a thin core + thicker halo. The
//      trail gives the bullet a "smear" that reads as motion, which
//      is what makes bullets feel "alive" at small radii.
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
    // ── Trail: from (prevX, prevY) to (sx, sy). Drawn BEFORE the
    // bullet so the bullet's bright core sits on top of the tail.
    // Skipped for the very first frame (no _prev yet) — the snapshot
    // handler in main.js sets b._prevX/_prevY to the current x/y on
    // first sight, so the trail is a single point and arc() is a
    // no-op. dx==0 && dy==0 → no visible motion → skip.
    if (typeof b._prevX === 'number' && typeof b._prevY === 'number') {
      const tsx = b._prevX - camera.x, tsy = b._prevY - camera.y;
      const dx = sx - tsx, dy = sy - tsy;
      const tlen2 = dx * dx + dy * dy;
      if (tlen2 > 1.0) {
        // Trail thickness = 2x the inner core, so the trail reads as
        // a "smear" rather than a thin line. Clamped the same way as
        // the bullet radius so the trail can't disappear at high
        // worldScale.
        const trailThick = Math.max(1.5, rScreen * 0.7);
        ctx.strokeStyle = lowStamina ? 'rgba(255, 136, 0, 0.6)'
          : ((b.color || '#ffffff') + '99');  // 60% alpha halo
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
