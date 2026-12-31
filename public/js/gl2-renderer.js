// public/js/gl2-renderer.js — vanilla WebGL2 инстансер статики MassWar, без библиотек.
// Подключение: import { Gl2Renderer, buildChunk } from './gl2-renderer.js';
// const r = new Gl2Renderer(canvas, worldSeed); r.resize(w,h,dpr); каждый кадр r.render({cameraX,cameraY,scale,time,chunks:[{cx,cy,lod?}],dynamicInstances}); при выходе r.destroy().
// Инстанс статики 16Б: x,y i16 (px внутри чанка) | type u8 | variant u8 | rot i8 (четверти 0..3) | scale u8 (px) | color u8 (RGB332) | flags u8 | 6Б padding.
// dynamicInstances: 8 float/инстанс [cx,cy,size,rotRad, r,g,b, shape(0=quad,1=tri)], центр в мировых px, цвета 0..1. time — секунды.

export const TILE = 32;
export const CHUNK_TILES = 64;
export const CHUNK_PX = TILE * CHUNK_TILES; // 2048
const INST_BYTES = 16;
const BUDGET = 64 * 1024 * 1024; // LRU-бюджет VBO
const UPLOAD_MS = 2;             // бюджет загрузки на кадр
const F_TRI = 1, F_SOLID = 2, F_ANIM = 4;

// ---------- детерминированный PRNG ----------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rgb332 = (r, g, b) => (r & 0xE0) | ((g & 0xE0) >> 3) | (b >> 6);

// ---------- ЧИСТАЯ генерация чанка: {count, data:ArrayBuffer} ----------
// type: 0=solid, 1=кирпич, 2=сталь, 3=песок, 4=декор (variant: 0=шип,1=трещина,2=трава)
export function buildChunk(seed, cx, cy) {
  seed >>>= 0; cx |= 0; cy |= 0;
  let h = Math.imul(seed ^ 0x9E3779B9, 0x85EBCA6B) ^ Math.imul(cx + 1, 0xC2B2AE35);
  h = Math.imul(h ^ (cy + 1), 0x27D4EB2F); h ^= h >>> 15;
  const rnd = mulberry32(h >>> 0);

  const T = CHUNK_TILES, occ = new Uint8Array(T * T), feat = [];
  const free2 = (tx, ty) => tx + 1 < T && ty + 1 < T &&
    !occ[ty * T + tx] && !occ[ty * T + tx + 1] && !occ[(ty + 1) * T + tx] && !occ[(ty + 1) * T + tx + 1];
  const mark2 = (tx, ty) => { occ[ty * T + tx] = occ[ty * T + tx + 1] = occ[(ty + 1) * T + tx] = occ[(ty + 1) * T + tx + 1] = 1; };
  const put = (tx, ty, type, v, rot, col, fl) => feat.push(tx * TILE, ty * TILE, type, v, rot, col, fl);

  // кирпичные стены: забеги из блоков 2x2 тайла, у блока свой вариант
  const runs = 2 + ((rnd() * 4) | 0);
  for (let r = 0; r < runs; r++) {
    const horiz = rnd() < 0.5, len = 2 + ((rnd() * 5) | 0);
    let tx = ((rnd() * 31) | 0) * 2, ty = ((rnd() * 31) | 0) * 2;
    for (let i = 0; i < len; i++, tx += horiz ? 2 : 0, ty += horiz ? 0 : 2) {
      if (!free2(tx, ty)) break;
      mark2(tx, ty);
      const v = (rnd() * 4) | 0, j = (rnd() * 24) | 0, col = rgb332(168 + j, 76 + j, 54 + j);
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) put(tx + dx, ty + dy, 1, v, 0, col, 0);
    }
  }
  // стальные блоки 2x2
  const ns = 3 + ((rnd() * 6) | 0);
  for (let i = 0; i < ns; i++) {
    const tx = ((rnd() * 31) | 0) * 2, ty = ((rnd() * 31) | 0) * 2;
    if (!free2(tx, ty)) continue;
    mark2(tx, ty);
    const v = (rnd() * 4) | 0, j = (rnd() * 16) | 0, col = rgb332(160 + j, 168 + j, 178 + j);
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) put(tx + dx, ty + dy, 2, v, 0, col, 0);
  }
  // шипы-треугольники поверх земли
  const np = 6 + ((rnd() * 14) | 0);
  for (let i = 0; i < np; i++) {
    const tx = (rnd() * T) | 0, ty = (rnd() * T) | 0;
    if (occ[ty * T + tx]) continue;
    put(tx, ty, 4, 0, (rnd() * 4) | 0, rnd() < 0.25 ? rgb332(188, 120, 80) : rgb332(205, 210, 218), F_TRI);
  }
  // декор: трещины и трава
  const nd = 8 + ((rnd() * 16) | 0);
  for (let i = 0; i < nd; i++) {
    const tx = (rnd() * T) | 0, ty = (rnd() * T) | 0;
    if (occ[ty * T + tx]) continue;
    if (rnd() < 0.5) put(tx, ty, 4, 1, 0, 0xFF, 0);
    else { const j = (rnd() * 30) | 0; put(tx, ty, 4, 2, (rnd() * 4) | 0, rgb332(110 + j, 150 + j, 85), F_ANIM); }
  }

  const data = new ArrayBuffer((T * T + 512) * INST_BYTES);
  const u8 = new Uint8Array(data), i16 = new Int16Array(data);
  let count = 0;
  const emit = (x, y, type, v, rot, scale, col, fl) => {
    const o = count * INST_BYTES;
    i16[count * 8] = x; i16[count * 8 + 1] = y;
    u8[o + 4] = type; u8[o + 5] = v; u8[o + 6] = rot; u8[o + 7] = scale; u8[o + 8] = col; u8[o + 9] = fl;
    count++;
  };
  // земля: песок/твёрдый грунт пятнами 8x8 тайлов, цвет — в инстансе
  const bias0 = 0.25 + rnd() * 0.55;
  for (let by = 0; by < 8; by++) for (let bx = 0; bx < 8; bx++) {
    const bias = bias0 + (rnd() - 0.5) * 0.6;
    for (let ty = by * 8; ty < by * 8 + 8; ty++) for (let tx = bx * 8; tx < bx * 8 + 8; tx++) {
      if (occ[ty * T + tx]) continue;
      const j = (rnd() * 28) | 0;
      if (rnd() < bias) emit(tx * TILE, ty * TILE, 3, (rnd() * 4) | 0, 0, TILE, rgb332(196 + j, 178 + j, 128 + j), 0);
      else emit(tx * TILE, ty * TILE, 0, 0, 0, TILE, rgb332(104 + j, 86 + j, 62 + j), F_SOLID);
    }
  }
  for (let i = 0; i < feat.length; i += 7) emit(feat[i], feat[i + 1], feat[i + 2], feat[i + 3], feat[i + 4], TILE, feat[i + 5], feat[i + 6]);
  return { count, data };
}

// LOD: 1 инстанс на 4x4 тайла (128px), усреднённый RGB332-цвет, 256 инстансов
function lodFromChunk(full) {
  const u8 = new Uint8Array(full.data), i16 = new Int16Array(full.data);
  const sum = new Float32Array(256 * 3), n = new Uint16Array(256);
  for (let i = 0; i < full.count; i++) {
    const ci = (i16[i * 8 + 1] >> 7) * 16 + (i16[i * 8] >> 7);
    const c = u8[i * INST_BYTES + 8];
    sum[ci * 3] += ((c >> 5) & 7) * (255 / 7);
    sum[ci * 3 + 1] += ((c >> 2) & 7) * (255 / 7);
    sum[ci * 3 + 2] += (c & 3) * 85;
    n[ci]++;
  }
  const data = new ArrayBuffer(256 * INST_BYTES);
  const o8 = new Uint8Array(data), o16 = new Int16Array(data);
  for (let ci = 0; ci < 256; ci++) {
    const k = n[ci] || 1;
    const r = n[ci] ? sum[ci * 3] / k : 108, g = n[ci] ? sum[ci * 3 + 1] / k : 88, b = n[ci] ? sum[ci * 3 + 2] / k : 64;
    o16[ci * 8] = (ci % 16) * 128; o16[ci * 8 + 1] = (ci >> 4) * 128;
    o8[ci * INST_BYTES + 7] = 128; o8[ci * INST_BYTES + 8] = rgb332(r, g, b); o8[ci * INST_BYTES + 9] = F_SOLID;
  }
  return { count: 256, data };
}

// ---------- процедурный атлас 256x256: 4x4 ячеек по 64px ----------
// ячейки: 0..3 кирпич, 4..7 сталь, 8..11 песок, 12 шип, 13 трещина, 14 трава, 15 белая.
// Паттерны серые/альфа — цвет задаёт инстанс (чтобы LOD-усреднение было честным).
function drawAtlas(ctx) {
  const rnd = mulberry32(0x5EED);
  const cell = (i, fn) => {
    const x = (i % 4) * 64, y = (i >> 2) * 64;
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, 64, 64); ctx.clip(); fn(x, y); ctx.restore();
  };
  for (let v = 0; v < 4; v++) cell(v, (x, y) => { // кирпич
    ctx.fillStyle = '#3a3430'; ctx.fillRect(x, y, 64, 64);
    for (let r = 0; r < 4; r++) {
      const off = (r % 2) * 16;
      for (let b = -1; b < 3; b++) {
        const s = (185 + rnd() * 40 - (v === 3 ? 35 : 0)) | 0;
        ctx.fillStyle = `rgb(${s},${s},${s})`;
        ctx.fillRect(x + b * 32 + off + 1, y + r * 16 + 1, 30, 14);
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(x + b * 32 + off + 1, y + r * 16 + 1, 30, 2);
      }
    }
    if (v >= 2) { // повреждённые варианты — трещины
      ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 1.5; ctx.beginPath();
      let px = x + rnd() * 64, py = y; ctx.moveTo(px, py);
      for (let k = 0; k < 4; k++) { px += (rnd() - 0.5) * 22; py += 16; ctx.lineTo(px, py); }
      ctx.stroke();
    }
  });
  for (let v = 0; v < 4; v++) cell(4 + v, (x, y) => { // сталь
    const g = 185 + v * 8;
    ctx.fillStyle = `rgb(${g},${g},${g})`; ctx.fillRect(x, y, 64, 64);
    ctx.fillStyle = 'rgba(255,255,255,0.4)'; ctx.fillRect(x, y, 64, 3); ctx.fillRect(x, y, 3, 64);
    ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.fillRect(x, y + 61, 64, 3); ctx.fillRect(x + 61, y, 3, 64);
    ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.fillRect(x + 8, y + 8, 48, 48);
    ctx.fillStyle = '#585858';
    for (const [rx, ry] of [[10, 10], [54, 10], [10, 54], [54, 54]]) { ctx.beginPath(); ctx.arc(x + rx, y + ry, 3, 0, 7); ctx.fill(); }
    if (v === 3) { ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(x + 32, y + 30, 14, 9, 0.5, 0, 7); ctx.fill(); }
  });
  for (let v = 0; v < 4; v++) cell(8 + v, (x, y) => { // песок
    ctx.fillStyle = '#e6e6e6'; ctx.fillRect(x, y, 64, 64);
    for (let k = 0; k < 90 + v * 30; k++) {
      ctx.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.28)' : 'rgba(255,255,255,0.4)';
      ctx.fillRect(x + rnd() * 63, y + rnd() * 63, 1 + rnd() * 1.5, 1 + rnd() * 1.5);
    }
  });
  cell(12, (x, y) => { // шип: градиент, режется геометрией треугольника
    const gr = ctx.createLinearGradient(0, y, 0, y + 64);
    gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#787878');
    ctx.fillStyle = gr; ctx.fillRect(x, y, 64, 64);
  });
  cell(13, (x, y) => { // трещина (альфа)
    ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.lineWidth = 2; ctx.beginPath();
    let px = x + 8 + rnd() * 10, py = y + 6; ctx.moveTo(px, py);
    for (let k = 0; k < 5; k++) { px += 8 + rnd() * 10; py += 8 + rnd() * 8; ctx.lineTo(px, py); }
    ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 30, y + 28); ctx.lineTo(x + 14, y + 44); ctx.stroke();
  });
  cell(14, (x, y) => { // трава (альфа)
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 2;
    for (let k = 0; k < 6; k++) {
      const bx = x + 10 + rnd() * 44, by = y + 50 + rnd() * 8;
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + (rnd() - 0.5) * 8, by - 10 - rnd() * 12); ctx.stroke();
    }
  });
  cell(15, (x, y) => { ctx.fillStyle = '#fff'; ctx.fillRect(x, y, 64, 64); });
}

// ---------- шейдеры ----------
const VS_STATIC = `#version 300 es
precision highp float;
layout(location=0) in ivec2 aLocal;  // px внутри чанка
layout(location=1) in uvec4 aTVRS;   // type, variant, rot, scale
layout(location=2) in uvec2 aCF;     // color RGB332, flags
uniform vec2 uOrigin, uCam, uHalf;
uniform float uScale, uTime;
out vec2 vUV; out vec4 vColor; flat out uint vCell;
const vec2 C[4] = vec2[4](vec2(0,0), vec2(1,0), vec2(1,1), vec2(0,1));
const int IDX[6] = int[6](0,1,2,2,3,0);
void main(){
  int ci = IDX[gl_VertexID];
  vec2 p = C[ci];
  uint flags = aCF.y;
  if ((flags & 1u) != 0u && ci < 2) p = vec2(0.5, 0.0); // quad -> треугольник
  vUV = p;
  float a = float(aTVRS.z) * 1.57079633;
  float ca = cos(a), sa = sin(a);
  vec2 q = p - 0.5;
  q = vec2(q.x*ca - q.y*sa, q.x*sa + q.y*ca) + 0.5;
  vec2 world = uOrigin + vec2(aLocal) + q * float(aTVRS.w);
  vec2 ndc = (world - uCam) * uScale / uHalf;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
  uint cc = aCF.x;
  vec3 col = vec3(float((cc>>5)&7u), float((cc>>2)&7u), float(cc&3u)) / vec3(7.0,7.0,3.0);
  if ((flags & 4u) != 0u) col *= 0.88 + 0.12*sin(uTime*2.0 + world.x*0.02 + world.y*0.013);
  vColor = vec4(col, 1.0);
  uint t = aTVRS.x, v = aTVRS.y & 3u;
  uint cell = t == 0u ? 15u : (t <= 3u ? (t-1u)*4u + v : 12u + v);
  if ((flags & 2u) != 0u) cell = 15u; // SOLID: белая ячейка
  vCell = cell;
}`;

const FS_STATIC = `#version 300 es
precision highp float;
in vec2 vUV; in vec4 vColor; flat in uint vCell;
uniform sampler2D uAtlas;
out vec4 o;
void main(){
  vec2 base = vec2(float(vCell & 3u), float(vCell >> 2u)) * 0.25;
  vec2 uv = base + (vec2(0.5) + vUV * 63.0) / 256.0; // полтекселя от края ячейки
  o = texture(uAtlas, uv) * vColor; // текстура premultiplied
}`;

const VS_DYN = `#version 300 es
precision highp float;
layout(location=0) in vec4 aP;   // x,y,size,rot(rad)
layout(location=1) in vec3 aRGB;
layout(location=2) in float aShape;
uniform vec2 uCam, uHalf; uniform float uScale;
out vec4 vColor;
const vec2 C[4] = vec2[4](vec2(0,0), vec2(1,0), vec2(1,1), vec2(0,1));
const int IDX[6] = int[6](0,1,2,2,3,0);
void main(){
  int ci = IDX[gl_VertexID];
  vec2 p = C[ci];
  if (aShape > 0.5 && ci < 2) p = vec2(0.5, 0.0);
  float ca = cos(aP.w), sa = sin(aP.w);
  vec2 q = p - 0.5;
  q = vec2(q.x*ca - q.y*sa, q.x*sa + q.y*ca);
  vec2 ndc = (aP.xy + q * aP.z - uCam) * uScale / uHalf;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
  vColor = vec4(aRGB, 1.0);
}`;

const FS_DYN = `#version 300 es
precision highp float;
in vec4 vColor; out vec4 o;
void main(){ o = vec4(vColor.rgb * vColor.a, vColor.a); }`;

// ---------- рендерер ----------
export class Gl2Renderer {
  constructor(canvas, seed = 1) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 недоступен');
    this.canvas = canvas; this.gl = gl; this.seed = seed >>> 0;
    this._w = canvas.width || 1; this._h = canvas.height || 1; this._dpr = 1;
    this._static = this._program(VS_STATIC, FS_STATIC, ['uOrigin', 'uCam', 'uScale', 'uHalf', 'uTime', 'uAtlas']);
    this._dyn = this._program(VS_DYN, FS_DYN, ['uCam', 'uScale', 'uHalf']);
    this._tex = this._makeAtlas();
    this._cache = new Map(); // key "cx,cy,lod" -> {vao,vbo,count,bytes}; порядок Map = LRU
    this._bytes = 0;
    this._queue = new Map();
    // динамический буфер: 8 float на инстанс
    this._dynVbo = gl.createBuffer(); this._dynCap = 32768;
    this._dynVao = gl.createVertexArray();
    gl.bindVertexArray(this._dynVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._dynVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this._dynCap, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 32, 28); gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // premultiplied
    gl.clearColor(0.07, 0.06, 0.05, 1);
    gl.useProgram(this._static.p); gl.uniform1i(this._static.u.uAtlas, 0);
  }

  resize(w, h, dpr) {
    this._w = Math.max(1, w); this._h = Math.max(1, h); this._dpr = dpr || 1;
    const W = Math.max(1, Math.round(this._w * this._dpr)), H = Math.max(1, Math.round(this._h * this._dpr));
    if (this.canvas.width !== W) this.canvas.width = W;
    if (this.canvas.height !== H) this.canvas.height = H;
  }

  render({ cameraX = 0, cameraY = 0, scale = 1, time = 0, chunks = [], dynamicInstances = null } = {}) {
    const gl = this.gl; if (!gl) return;
    const z = Math.max(scale, 1e-6);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // фрустум-куллинг AABB + авто-LOD: дальше 1.5 экрана => lod 1
    const halfW = this._w / (2 * z), halfH = this._h / (2 * z), m = TILE;
    const vx0 = cameraX - halfW - m, vx1 = cameraX + halfW + m;
    const vy0 = cameraY - halfH - m, vy1 = cameraY + halfH + m;
    const span = Math.max(this._w, this._h) / z;
    this._queue.clear();
    const draws = [];
    for (const c of chunks) {
      const x0 = c.cx * CHUNK_PX, y0 = c.cy * CHUNK_PX, x1 = x0 + CHUNK_PX, y1 = y0 + CHUNK_PX;
      if (x1 < vx0 || x0 > vx1 || y1 < vy0 || y0 > vy1) continue;
      let lod = c.lod;
      if (lod == null) {
        const dx = Math.max(x0 - cameraX, cameraX - x1, 0), dy = Math.max(y0 - cameraY, cameraY - y1, 0);
        lod = Math.hypot(dx, dy) > 1.5 * span ? 1 : 0;
      }
      const key = c.cx + ',' + c.cy + ',' + lod, alt = c.cx + ',' + c.cy + ',' + (lod ^ 1);
      let e = this._cache.get(key);
      if (e) this._touch(key);
      else {
        e = this._cache.get(alt); // пока грузится — рисуем что есть
        if (e) this._touch(alt);
        else this._queue.set(key, { cx: c.cx, cy: c.cy, lod });
      }
      if (e) draws.push({ e, x0, y0 });
    }
    this._pump();

    // статика
    const su = this._static.u;
    gl.useProgram(this._static.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this._tex);
    gl.uniform2f(su.uCam, cameraX, cameraY);
    gl.uniform1f(su.uScale, z * this._dpr);
    gl.uniform2f(su.uHalf, gl.drawingBufferWidth / 2, gl.drawingBufferHeight / 2);
    gl.uniform1f(su.uTime, time);
    for (const d of draws) {
      gl.uniform2f(su.uOrigin, d.x0, d.y0);
      gl.bindVertexArray(d.e.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, d.e.count);
    }

    // динамика
    if (dynamicInstances && dynamicInstances.length >= 8) {
      const f = dynamicInstances instanceof Float32Array ? dynamicInstances : new Float32Array(dynamicInstances);
      const n = (f.length / 8) | 0;
      if (n > 0) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this._dynVbo);
        const need = n * 32;
        if (need > this._dynCap) { this._dynCap = Math.max(need, this._dynCap * 2); gl.bufferData(gl.ARRAY_BUFFER, this._dynCap, gl.DYNAMIC_DRAW); }
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, f, 0, n * 8);
        const du = this._dyn.u;
        gl.useProgram(this._dyn.p);
        gl.uniform2f(du.uCam, cameraX, cameraY);
        gl.uniform1f(du.uScale, z * this._dpr);
        gl.uniform2f(du.uHalf, gl.drawingBufferWidth / 2, gl.drawingBufferHeight / 2);
        gl.bindVertexArray(this._dynVao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, n);
      }
    }
    gl.bindVertexArray(null);

    // LRU-эвикция по бюджету
    while (this._bytes > BUDGET && this._cache.size) this._free(this._cache.keys().next().value);
  }

  destroy() {
    const gl = this.gl; if (!gl) return;
    for (const k of [...this._cache.keys()]) this._free(k);
    gl.deleteBuffer(this._dynVbo); gl.deleteVertexArray(this._dynVao);
    gl.deleteTexture(this._tex);
    gl.deleteProgram(this._static.p); gl.deleteProgram(this._dyn.p);
    this._queue.clear(); this.gl = null; this.canvas = null;
  }

  // ---- внутреннее ----
  _pump() { // загрузка порциями <= 2мс/кадр, минимум 1 чанк для прогресса
    if (!this._queue.size) return;
    const it = this._queue.entries(), t0 = performance.now();
    let first = true;
    for (;;) {
      if (!first && performance.now() - t0 >= UPLOAD_MS) break;
      const n = it.next(); if (n.done) break;
      const [key, job] = n.value;
      this._queue.delete(key);
      this._upload(key, job);
      first = false;
    }
  }

  _upload(key, job) {
    if (this._cache.has(key)) return;
    const gl = this.gl;
    const full = buildChunk(this.seed, job.cx, job.cy);
    const src = job.lod ? lodFromChunk(full) : full;
    const bytes = src.count * INST_BYTES;
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(src.data, 0, bytes), gl.STATIC_DRAW);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(0); gl.vertexAttribIPointer(0, 2, gl.SHORT, INST_BYTES, 0); gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1); gl.vertexAttribIPointer(1, 4, gl.UNSIGNED_BYTE, INST_BYTES, 4); gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribIPointer(2, 2, gl.UNSIGNED_BYTE, INST_BYTES, 8); gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);
    this._cache.set(key, { vao, vbo, count: src.count, bytes });
    this._bytes += bytes;
  }

  _touch(key) { const e = this._cache.get(key); this._cache.delete(key); this._cache.set(key, e); }

  _free(key) {
    const e = this._cache.get(key); if (!e) return;
    this.gl.deleteVertexArray(e.vao); this.gl.deleteBuffer(e.vbo);
    this._bytes -= e.bytes; this._cache.delete(key);
  }

  _program(vs, fs, uniforms) {
    const gl = this.gl;
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader error');
      return s;
    };
    const p = gl.createProgram();
    const v = compile(gl.VERTEX_SHADER, vs), f = compile(gl.FRAGMENT_SHADER, fs);
    gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link error');
    gl.deleteShader(v); gl.deleteShader(f);
    const u = {}; for (const n of uniforms) u[n] = gl.getUniformLocation(p, n);
    return { p, u };
  }

  _makeAtlas() {
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(256, 256) : document.createElement('canvas');
    c.width = 256; c.height = 256;
    drawAtlas(c.getContext('2d'));
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
}
