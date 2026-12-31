// MassWar — TZ v11 F2: per-frame scene packing for the layer renderer.
// Pure ESM, no DOM/GL. Dynamic instances: 8 floats each —
// [cx, cy, size, rot, r, g, b, shape] (world px; shape 0=quad, 1=tri, 2=barrel).

export const CHUNK_TILES = 32;
export const TILE = 32;
export const CHUNK_PX = CHUNK_TILES * TILE; // 1024
export const FLOATS_PER_INSTANCE = 8;

export function visibleChunks(cam, tilesX, tilesY) {
  const worldW = tilesX * TILE;
  const worldH = tilesY * TILE;
  const x0 = Math.max(0, cam.x);
  const y0 = Math.max(0, cam.y);
  const x1 = Math.min(worldW, cam.x + cam.w);
  const y1 = Math.min(worldH, cam.y + cam.h);
  if (x1 <= x0 || y1 <= y0) return [];
  const maxCx = Math.ceil(tilesX / CHUNK_TILES) - 1;
  const maxCy = Math.ceil(tilesY / CHUNK_TILES) - 1;
  const cx0 = Math.max(0, Math.min(maxCx, Math.floor(x0 / CHUNK_PX)));
  const cy0 = Math.max(0, Math.min(maxCy, Math.floor(y0 / CHUNK_PX)));
  const cx1 = Math.max(0, Math.min(maxCx, Math.floor((x1 - 1e-6) / CHUNK_PX)));
  const cy1 = Math.max(0, Math.min(maxCy, Math.floor((y1 - 1e-6) / CHUNK_PX)));
  const out = [];
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) out.push({ cx, cy });
  }
  return out;
}

const BRANCH_COLORS = {
  green: [0.40, 0.73, 0.42],
  blue: [0.26, 0.65, 0.96],
  red: [0.94, 0.33, 0.31],
};
const DEFAULT_COLOR = [0.80, 0.80, 0.80];

export function packDynamic(state, cam, out) {
  const cap = out || new Float32Array(FLOATS_PER_INSTANCE * 256);
  let data = cap;
  let count = 0;
  const margin = Math.max(cam.w, cam.h) * 0.25;
  const rx0 = cam.x - margin, ry0 = cam.y - margin;
  const rx1 = cam.x + cam.w + margin, ry1 = cam.y + cam.h + margin;

  const push = (x, y, size, rot, r, g, b, shape) => {
    if ((count + 1) * FLOATS_PER_INSTANCE > data.length) {
      const grown = new Float32Array(data.length * 2);
      grown.set(data);
      data = grown;
    }
    const o = count * FLOATS_PER_INSTANCE;
    data[o] = x; data[o + 1] = y; data[o + 2] = size; data[o + 3] = rot;
    data[o + 4] = r; data[o + 5] = g; data[o + 6] = b; data[o + 7] = shape;
    count++;
  };
  const inView = (x, y) => x >= rx0 && x <= rx1 && y >= ry0 && y <= ry1;

  const packPlayer = (p, isMe) => {
    if (!p || !p.alive || !inView(p.x, p.y)) return;
    const c = BRANCH_COLORS[p.branch] || DEFAULT_COLOR;
    const body = (p.size || 2) * 32;
    const facing = (isMe && typeof state._localFacing === 'number') ? state._localFacing : (p.facing || 0);
    const aim = (isMe && typeof state._aimAngle === 'number') ? state._aimAngle : (p.turret || 0);
    push(p.x, p.y, body, facing, c[0], c[1], c[2], 0);
    push(p.x, p.y, 12, aim, 0.86, 0.86, 0.82, 2);
  };

  if (state && state.players) {
    const me = state.myId != null ? state.players.get(state.myId) : null;
    if (me) packPlayer(me, true);
    for (const p of state.players.values()) {
      if (p !== me) packPlayer(p, false);
    }
  }
  if (state && state.bullets) {
    for (const b of state.bullets) {
      if (!b || b.alive === false || !inView(b.x, b.y)) continue;
      push(b.x, b.y, 8, 0, 1.0, 0.9, 0.3, 0);
    }
  }
  if (state && state.items) {
    for (const it of state.items) {
      if (!it || it.pickedUpAt || !inView(it.x, it.y)) continue;
      push(it.x, it.y, 16, 0, 0.3, 0.9, 0.4, 0);
    }
  }
  if (state && state.worms) {
    for (const w of state.worms) {
      if (!w || w.alive === false || !inView(w.x, w.y)) continue;
      push(w.x, w.y, (w.radius || 64) * 2, w.angle || 0, 0.75, 0.55, 0.35, 0);
    }
  }
  return { data, count };
}
