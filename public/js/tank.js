// MassWar — render tanks
// Phase 1 (TZ v0.6 §4.1): tank visual size is driven by the server-
// supplied `p.size` field (cells per side, 2/3/4/5). The legacy mass-
// based radius is kept as a fallback for any snapshot that arrives
// without `size` (e.g. an old server during the upgrade window —
// shouldn't happen with PROTOCOL_VERSION=1 but defensive).
//
// Phase 3 (TZ v0.6 §4.2): if a 3×3 light tank has a `branch`, the
// body color is overridden by the branch's signature color
// (green=#66bb6a / blue=#29b6f6 / red=#ff5252). All other tiers
// (scout/medium/heavy) keep their random `p.color` hex.
//
// v0.3.0-pre20: 6th bot type ('builder') is forced to orange
// (#FFA726) regardless of the server's random `p.color`. A small
// "B" badge on the turret base gives the player a clear
// "this is a builder" cue at 0.5× zoom. The botType discriminator
// is added to the SNAPSHOT (Game.buildSnapshot in src/game.js)
// and falls through to the existing render path when null.
//
// v0.3.0-pre26: continuous color circle (chromodynamics v0.7). The
// tank's body color is now driven by `p.colorAngle` (radians) via
// HSL. We compute `angleToColor(rad)` and use it for the body fill
// + a 1px ring/halo around the tank. Branch color / random color
// / builder orange remain as fallbacks for tanks without a
// `colorAngle` (legacy snapshot, or `colorAngle === null` for
// tanks that haven't picked up a crystal yet).
import { TILE, radiusForMass, BRANCH_COLORS, BOT_TYPE_BUILDER, BUILDER_BOT_COLOR, TIER_BADGE } from './constants.js';

// v0.3.0-pre26: convert a chromodynamics angle (radians, [0, 2π))
// to an HSL CSS color string. The 80% saturation + 55% lightness
// give a vivid but readable hue on the dark map background. The
// hue is the angle in degrees (mod 360). Used by the tank body
// fill + the ring/halo around the tank so the player can see
// their θ_tank at a glance.
export function angleToColor(rad) {
  let deg = 0;
  if (typeof rad === 'number' && isFinite(rad)) {
    deg = (rad * 180 / Math.PI) % 360;
    if (deg < 0) deg += 360;
  }
  return `hsl(${deg.toFixed(1)}, 80%, 55%)`;
}

export function drawTanks(ctx, camera, state, dt) {
  // sort by y for fake depth
  const list = [...state.players.values()].sort((a, b) => a.y - b.y);
  const me = state.me();
  for (const p of list) {
    if (!p.alive) continue;
    // v0.6 "Interest management": partial-entity stub. A far-away
    // player is delivered as `{id, x, y, size: null, minimal: true}`
    // — no tier / hp / mass. The renderer can't draw a tank without
    // a `size`, so skip these. The state.players Map keeps the
    // entry (id reserved) so when the player comes back into range
    // the next full snapshot re-fills the fields and the tank
    // re-appears at the right (x, y) without flicker.
    if (p.size == null) continue;
    // v0.3.0-pre23: sub-pixel interpolation. The snapshot at 15 Hz
    // freezes the tank's x/y for up to 66.67 ms; the render at 60 Hz
    // would jump the tank in 67 ms steps. `state.getDisplayX/Y` blends
    // prev → curr across the snapshot window so the tank glides. The
    // `state.getDisplayX ? … : p.x` fallback keeps the file safe to
    // load standalone (e.g. in a test runner without the state object).
    const dx = state.getDisplayX ? state.getDisplayX(p) : p.x;
    const dy = state.getDisplayY ? state.getDisplayY(p) : p.y;
    const sx = dx - camera.x, sy = dy - camera.y;
    if (sx < -60 || sy < -60 || sx > camera.viewW + 60 || sy > camera.viewH + 60) continue;
    // Phase 1: tier-locked radius. Scout 2×2 → 32 px, light 3×3 → 48,
    // medium 4×4 → 64, heavy 5×5 → 80. Fall back to legacy mass-based
    // formula for any snapshot missing the new field.
    const r = p.size ? p.size * TILE / 2 : radiusForMass(p.mass);

    // v0.3.0-pre27b: tank-hit FLASH. event_fx.js sets
    // `p.lastHitAt = performance.now()` on every EV.HIT where this
    // player is the victim. The renderer reads it and brightens the
    // hull with a white blend for ~150 ms after the hit, so the
    // impact is visible on the tank itself, not just at the impact
    // point (the user feedback «анимацию попадания пули в стену или
    // танк (просто одно мигание при попадании)»). Linear decay back
    // to the body color: `k=1` at t=0, `k=0` at t=HIT_FLASH_MS.
    const hitAge = p.lastHitAt ? (performance.now() - p.lastHitAt) : Infinity;
    const hitBlink = hitAge < 150 ? (1 - hitAge / 150) : 0;  // 0..1

    // shadow
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(sx, sy + r * 0.4, r * 0.9, r * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();

    // Phase 3: 3×3 light tank with a branch gets the branch's signature
    // body color. All other tiers / null-branch fall back to the
    // random `p.color` hex chosen by the server at spawn.
    // v0.3.0-pre20: builder bots always get the dedicated orange
    // (#FFA726), regardless of the server's random `p.color`. The
    // override is applied BEFORE the branch check so the player can
    // spot a builder in a crowd of green/blue/red light tanks.
    // v0.3.0-pre26: chromodynamics body color. If `p.colorAngle` is
    // set (radians, [0, 2π)), use the HSL-converted color from
    // `angleToColor`. This is the new primary cue: the player's
    // θ_tank is the body's color, regardless of tier. The branch
    // / random / builder fallbacks only apply for tanks without a
    // `colorAngle` (legacy snapshot, freshly-spawned tank with no
    // crystals, builder bots — builder bots are forced orange
    // regardless so the player can identify them).
    const chromoColor = (typeof p.colorAngle === 'number') ? angleToColor(p.colorAngle) : null;
    const bodyColor = (p.botType === BOT_TYPE_BUILDER)
      ? BUILDER_BOT_COLOR
      : (chromoColor)
        ? chromoColor
        : (p.tier === 'light' && p.branch && BRANCH_COLORS[p.branch])
          ? BRANCH_COLORS[p.branch]
          : (p.color || '#888');
    // v0.3.0-pre21: turret base takes the branch color (light only).
    // For scout/medium/heavy, keep the body's `shadeColor(bodyColor, -25)`
    // form. This is the SECONDARY visual cue for the branch — the
    // body fill is the primary one — so even in heavy-cover situations
    // a player can still tell a blue sniper from a red assault tank
    // by looking at the turret cap.
    // v0.3.0-pre26: chromodynamics — turret base uses the same hue
    // as the body. We shade by -25% lightness via HSL math (slightly
    // darker turret cap on the same hue) for visual depth.
    const turretColor = (p.tier === 'light' && p.branch && BRANCH_COLORS[p.branch])
      ? BRANCH_COLORS[p.branch]
      : chromoColor
        ? chromoColor
        : shadeColor(bodyColor, -25);

    // body
    ctx.save();
    ctx.translate(sx, sy);
    ctx.fillStyle = bodyColor;
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1.5;

    // hull (rounded square)
    const w = r * 1.6, h = r * 1.6;
    roundRect(ctx, -w/2, -h/2, w, h, 4);
    ctx.fill();
    ctx.stroke();
    // v0.3.0-pre27b: tank-hit FLASH overlay. White blend on top of
    // the hull, alpha = hitBlink (1.0 → 0.0 over 150 ms). Uses the
    // same rounded-rect path so the flash respects the hull shape.
    // The stroke pass below re-runs to keep the outline crisp over
    // the white blend (otherwise the blend softens the black border).
    if (hitBlink > 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${0.85 * hitBlink})`;
      roundRect(ctx, -w/2, -h/2, w, h, 4);
      ctx.fill();
    }
    // v0.3.0-pre26: chromodynamics ring/halo. Draw a second
    // pass at +ringW/2 outward with the body color (saturated)
    // so the player can see θ_tank at a glance. The ring sits
    // OUTSIDE the hull (around the perimeter, visible as a
    // thin colored outline). Width scales with the tank tier
    // so 5×5 heavies have a chunkier ring than 2×2 scouts.
    // Only drawn when chromoColor is set (i.e. the tank has a
    // colorAngle) — legacy / builder / pre-chromodynamics
    // tanks skip this.
    if (chromoColor) {
      const ringW = Math.max(2, r * 0.18);
      ctx.strokeStyle = chromoColor;
      ctx.lineWidth = ringW;
      // Expand the roundRect by ringW/2 so the OUTER edge of
      // the stroke aligns with ringW/2 px outside the hull.
      // ctx.stroke() centers the stroke on the path.
      const expand = ringW / 2;
      roundRect(ctx, -w/2 - expand, -h/2 - expand, w + 2 * expand, h + 2 * expand, 4 + expand);
      ctx.stroke();
      ctx.lineWidth = 1.5;  // restore default
    }

    // treads
    ctx.fillStyle = '#222';
    ctx.fillRect(-w/2 - 2, -h/2 - 2, w + 4, 4);
    ctx.fillRect(-w/2 - 2, h/2 - 2, w + 4, 4);

    // turret base
    ctx.fillStyle = turretColor;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.65, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // barrel
    ctx.save();
    ctx.rotate(p.turret);
    ctx.fillStyle = '#222';
    ctx.fillRect(r * 0.5, -2.5, r * 1.05, 5);
    ctx.strokeRect(r * 0.5, -2.5, r * 1.05, 5);
    ctx.restore();

    // v0.3.0-pre20: builder-bot badge — a small "B" on the turret
    // base so the player can distinguish builders from scouts at
    // 0.5× zoom (the body color override is the primary cue; the
    // badge is the secondary one). Drawn AFTER the barrel so the
    // letter sits on top, and INSIDE the existing ctx.translate
    // block (the renderer has already shifted to world coords
    // centered on the tank). Sized off `r` so it scales with the
    // tank tier — 2×2 scouts get a 6 px badge, 5×5 heavies a
    // 15 px badge.
    // v0.3.0-pre21: tier badge (S/L/M/H) is drawn for ALL tanks
    // (not just builders) so the player can see at a glance which
    // tier a tank is. The letter sits in a small dark circle on
    // the LEFT side of the turret base; the optional branch-color
    // fill is the secondary cue. Bots already have a B badge on
    // the right side of the base — keep both visible.
    const tierChar = TIER_BADGE[p.tier] || '?';
    const tierBadgeR = Math.max(5, r * 0.22);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.beginPath();
    ctx.arc(-r * 0.45, 0, tierBadgeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.round(tierBadgeR * 1.4)}px "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tierChar, -r * 0.45, 1);

    if (p.botType === BOT_TYPE_BUILDER) {
      const badgeR = Math.max(5, r * 0.28);
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.beginPath();
      ctx.arc(r * 0.45, 0, badgeR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFA726';
      ctx.font = `bold ${Math.round(badgeR * 1.3)}px "Segoe UI", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('B', r * 0.45, 1);   // +1 px to optically center
    }

    // name + bar
    ctx.fillStyle = p === me ? '#ffeb3b' : '#fff';
    ctx.font = 'bold 11px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(p.name, 0, -h/2 - 14);

    // HP bar — use server-supplied maxHp when available (tier-locked),
    // fall back to 200 (the v0.2 default).
    const maxHp = p.maxHp || 200;
    const hpRatio = Math.max(0, Math.min(1, p.hp / maxHp));
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(-r, -h/2 - 8, r * 2, 4);
    ctx.fillStyle = hpRatio > 0.5 ? '#66bb6a' : (hpRatio > 0.25 ? '#ff9800' : '#ff5252');
    ctx.fillRect(-r, -h/2 - 8, r * 2 * hpRatio, 4);

    // invul shield
    if (p.invul > 0) {
      ctx.strokeStyle = `rgba(255,235,59,${0.5 + 0.3 * Math.sin(Date.now() * 0.01)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, r + 4, 0, Math.PI * 2);
      ctx.stroke();
    }

    // powerup icons (small)
    let px = -r; const py = -h/2 - 24;
    for (const k of Object.keys(p.effects || {})) {
      ctx.fillStyle = '#ffeb3b';
      ctx.beginPath();
      ctx.arc(px, py, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#000';
      ctx.font = 'bold 7px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(k[0].toUpperCase(), px, py + 2);
      px += 10;
    }

    ctx.restore();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function shadeColor(hex, percent) {
  if (!hex || hex[0] !== '#') return hex;
  let num = parseInt(hex.slice(1), 16);
  let r = (num >> 16) + percent;
  let g = ((num >> 8) & 0xff) + percent;
  let b = (num & 0xff) + percent;
  r = Math.max(0, Math.min(255, r));
  g = Math.max(0, Math.min(255, g));
  b = Math.max(0, Math.min(255, b));
  return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0');
}
