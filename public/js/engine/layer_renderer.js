// MassWar — TZ v11 F2: layered WebGL2 world renderer (LayerCache).
// Static world = 3 one-byte-per-tile layers in a TEXTURE_2D_ARRAY (25 LRU slots
// × 3 layers of 32×32), drawn as instanced chunk quads with ONE draw call.
// Dynamic entities = one instanced buffer (8 floats per instance), ONE draw call.
// ESM, depends only on ./layers.js and ./lru_slots.js.

import { buildChunkLayers, applyPatch } from './layers.js';
import { LruSlots, ATLAS_SLOTS } from './lru_slots.js';

export const TILE = 32;
export const CHUNK_PX = 1024;

const ATLAS_LAYERS = ATLAS_SLOTS * 3;
const UPLOAD_PER_FRAME = 8;

const VS_STATIC = `#version 300 es
precision highp float;
in vec2 a_origin;   // chunk origin in world px
in float a_slot;
uniform vec2 uCam;      // camera top-left in world px
uniform vec2 uScale;    // (zoom*dpr/halfW, zoom*dpr/halfH)
out vec2 vWorld;
flat out float vSlot;
void main() {
  int vid = gl_VertexID;
  vec2 c = vec2(float(vid == 1 || vid == 4 || vid == 5), float(vid == 2 || vid == 3 || vid == 5));
  vec2 wp = a_origin + c * ${CHUNK_PX.toFixed(1)};
  vec2 n = (wp - uCam) * uScale;         // -1..1, y down
  gl_Position = vec4(n.x * 2.0 - 1.0, 1.0 - n.y * 2.0, 0.0, 1.0);
  vWorld = wp;
  vSlot = a_slot;
}`;

const FS_STATIC = `#version 300 es
precision highp float;
precision highp usampler2DArray;
uniform highp usampler2DArray uAtlas;
in vec2 vWorld;
flat in float vSlot;
out vec4 outColor;
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main() {
  vec2 tile = floor(vWorld / 32.0);
  vec2 chunkOriginT = floor(vWorld / 1024.0) * 32.0;
  ivec2 lt = ivec2(tile - chunkOriginT);
  int slot = int(vSlot + 0.5);
  uint g = texelFetch(uAtlas, ivec3(lt, slot * 3 + 0), 0).r;
  uint f = texelFetch(uAtlas, ivec3(lt, slot * 3 + 1), 0).r;
  uint v = texelFetch(uAtlas, ivec3(lt, slot * 3 + 2), 0).r;
  vec3 col;
  if (g == 3u) col = vec3(0.10, 0.42, 0.78);
  else if (g == 2u) col = vec3(0.80, 0.68, 0.52);
  else col = vec3(0.52, 0.27, 0.09);
  float n = hash21(tile);
  col *= 0.94 + 0.12 * n;
  vec2 ft = fract(vWorld / 32.0);
  float edge = step(ft.x, 0.08) + step(0.92, ft.x) + step(ft.y, 0.08) + step(0.92, ft.y);
  if (f == 1u) { col = vec3(0.66, 0.33, 0.18) * (0.9 + 0.2 * n); col *= 1.0 - 0.18 * step(0.5, edge); }
  else if (f == 2u) { col = vec3(0.38, 0.40, 0.44) * (0.9 + 0.15 * n); col *= 1.0 - 0.2 * step(0.5, edge); }
  else if (f == 4u) { col = vec3(0.16, 0.45, 0.18); }
  else if (f >= 8u && f <= 11u) { col = vec3(0.45, 0.75, 0.45); }
  if (v >= 20u) {
    if (v == 20u || v == 21u) col = vec3(0.55, 0.50, 0.45) * (0.85 + 0.25 * n);
    else if (v == 22u) col = vec3(0.15, 0.42, 0.72);
    else if (v == 23u) col = vec3(0.85, 0.45, 0.10);
    else if (v == 24u) col = vec3(0.70, 0.15, 0.12);
    else col = vec3(0.35, 0.20, 0.62);
    col *= 1.0 - 0.25 * step(0.5, edge);
  }
  outColor = vec4(col, 1.0);
}`;

const VS_DYN = `#version 300 es
precision highp float;
in vec4 a0;   // cx, cy, size, rot
in vec4 a1;   // r, g, b, shape
uniform vec2 uCam;
uniform vec2 uScale;
out vec4 vColor;
void main() {
  int vid = gl_VertexID;
  vec2 c = vec2(float(vid == 1 || vid == 4 || vid == 5), float(vid == 2 || vid == 3 || vid == 5)) - 0.5;
  float shape = a1.w;
  vec2 l = c * a0.z;
  if (shape > 1.5) { l.x = c.x * a0.z * 2.4; l.y = c.y * a0.z * 0.45; }
  float cs = cos(a0.w), sn = sin(a0.w);
  vec2 r = vec2(l.x * cs - l.y * sn, l.x * sn + l.y * cs);
  vec2 wp = a0.xy + r;
  vec2 n = (wp - uCam) * uScale;
  gl_Position = vec4(n.x * 2.0 - 1.0, 1.0 - n.y * 2.0, 0.0, 1.0);
  vColor = vec4(a1.xyz, 1.0);
}`;

const FS_DYN = `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 outColor;
void main() { outColor = vColor; }`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error('shader: ' + gl.getShaderInfoLog(s));
  }
  return s;
}
function program(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
  return p;
}

export class LayerRenderer {
  constructor(canvas, seed = 42, map = null) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 unavailable');
    this.canvas = canvas;
    this.gl = gl;
    this.seed = seed;
    this.map = map;
    this.slots = new LruSlots(ATLAS_SLOTS);
    this.chunks = new Map(); // key -> { cx, cy, slot, layers, dirty: {flats:boolean, vol:boolean} }
    this._uploadQueue = [];
    this._pendingPatches = new Map(); // chunkKey -> cells waiting for the chunk to load

    this._static = program(gl, VS_STATIC, FS_STATIC);
    this._dyn = program(gl, VS_DYN, FS_DYN);
    this._uStatic = {
      cam: gl.getUniformLocation(this._static, 'uCam'),
      scale: gl.getUniformLocation(this._static, 'uScale'),
      atlas: gl.getUniformLocation(this._static, 'uAtlas'),
    };
    this._uDyn = {
      cam: gl.getUniformLocation(this._dyn, 'uCam'),
      scale: gl.getUniformLocation(this._dyn, 'uScale'),
    };

    // Chunk atlas: 32×32 R8UI × 75 layers.
    this._atlas = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this._atlas);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R8UI, 32, 32, ATLAS_LAYERS);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

    // Static instance buffer: per visible chunk [originX, originY, slot].
    this._staticVao = gl.createVertexArray();
    this._staticVbo = gl.createBuffer();
    gl.bindVertexArray(this._staticVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._staticVbo);
    this._staticCap = 64;
    gl.bufferData(gl.ARRAY_BUFFER, this._staticCap * 12, gl.DYNAMIC_DRAW);
    const locO = gl.getAttribLocation(this._static, 'a_origin');
    const locS = gl.getAttribLocation(this._static, 'a_slot');
    gl.enableVertexAttribArray(locO); gl.vertexAttribPointer(locO, 2, gl.FLOAT, false, 12, 0); gl.vertexAttribDivisor(locO, 1);
    gl.enableVertexAttribArray(locS); gl.vertexAttribPointer(locS, 1, gl.FLOAT, false, 12, 8); gl.vertexAttribDivisor(locS, 1);
    gl.bindVertexArray(null);

    // Dynamic instance buffer: 32 bytes (8 floats) per instance.
    this._dynVao = gl.createVertexArray();
    this._dynVbo = gl.createBuffer();
    gl.bindVertexArray(this._dynVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._dynVbo);
    this._dynCap = 4096;
    gl.bufferData(gl.ARRAY_BUFFER, this._dynCap * 32, gl.DYNAMIC_DRAW);
    const d0 = gl.getAttribLocation(this._dyn, 'a0');
    const d1 = gl.getAttribLocation(this._dyn, 'a1');
    gl.enableVertexAttribArray(d0); gl.vertexAttribPointer(d0, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(d0, 1);
    gl.enableVertexAttribArray(d1); gl.vertexAttribPointer(d1, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(d1, 1);
    gl.bindVertexArray(null);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    this._staticCount = 0;
    this._dynCount = 0;
    this._staticData = new Float32Array(this._staticCap * 3);
  }

  resize(w, h, dpr) {
    const W = Math.max(1, Math.round(w * (dpr || 1)));
    const H = Math.max(1, Math.round(h * (dpr || 1)));
    if (this.canvas.width !== W) this.canvas.width = W;
    if (this.canvas.height !== H) this.canvas.height = H;
    this.viewW = w;
    this.viewH = h;
    this.dpr = dpr || 1;
  }

  // TZ v11 F4: server patch stream { tx, ty, flat?, vol? } → dirty layers.
  applyServerPatches(cells) {
    if (!Array.isArray(cells) || cells.length === 0) return;
    const byChunk = new Map();
    for (const c of cells) {
      const cx = Math.floor(c.tx / 32), cy = Math.floor(c.ty / 32);
      const key = cx + ',' + cy;
      let arr = byChunk.get(key);
      if (!arr) { arr = []; byChunk.set(key, arr); }
      arr.push(c);
    }
    for (const [key, list] of byChunk) {
      const e = this.chunks.get(key);
      if (!e) {
        const p = this._pendingPatches.get(key) || [];
        for (const c of list) p.push(c);
        this._pendingPatches.set(key, p);
        continue;
      }
      applyPatch(e.layers, { cells: list });
      this._uploadLayer(e, 1);
      this._uploadLayer(e, 2);
    }
  }

  markDirty(cx, cy, which) {
    const key = cx + ',' + cy;
    const e = this.chunks.get(key);
    if (e) this._uploadQueue.push({ key, flats: which !== 'vol', vol: which !== 'flats' });
  }

  _uploadEntry(e) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this._atlas);
    const base = e.slot * 3;
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, base + 0, 32, 32, 1, gl.RED_INTEGER, gl.UNSIGNED_BYTE, e.layers.ground);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, base + 1, 32, 32, 1, gl.RED_INTEGER, gl.UNSIGNED_BYTE, e.layers.flats);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, base + 2, 32, 32, 1, gl.RED_INTEGER, gl.UNSIGNED_BYTE, e.layers.volumetric);
  }

  _uploadLayer(e, layer) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this._atlas);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, e.slot * 3 + layer, 32, 32, 1, gl.RED_INTEGER, gl.UNSIGNED_BYTE, layer === 1 ? e.layers.flats : e.layers.volumetric);
  }

  // Ensure chunk (cx,cy) has a slot with uploaded layer data. Limited by UPLOAD_PER_FRAME.
  ensureChunk(cx, cy) {
    const key = cx + ',' + cy;
    let e = this.chunks.get(key);
    if (e) { this.slots.touch(key); return e; }
    if (!this.map || this._uploadsThisFrame >= UPLOAD_PER_FRAME) return null;
    const slot = this.slots.ensure(key);
    // Evict the chunk that previously owned this slot.
    for (const [k, old] of this.chunks) {
      if (old.slot === slot && k !== key) { this.chunks.delete(k); break; }
    }
    const layers = buildChunkLayers(this.map, cx, cy);
    const pending = this._pendingPatches.get(key);
    if (pending && pending.length) {
      applyPatch({ cx, cy, ground: layers.ground, flats: layers.flats, volumetric: layers.volumetric }, { cells: pending });
      this._pendingPatches.delete(key);
    }
    e = { cx, cy, slot, layers };
    this.chunks.set(key, e);
    this._uploadEntry(e);
    this._uploadsThisFrame++;
    return e;
  }

  render({ camX, camY, viewW, viewH, zoom = 0.5, chunks = [], dynData = null, dynCount = 0 } = {}) {
    const gl = this.gl;
    if (!gl) return;
    const dpr = this.dpr || 1;
    const sx = (zoom * dpr) / Math.max(1, (viewW * dpr) / 2);
    const sy = (zoom * dpr) / Math.max(1, (viewH * dpr) / 2);
    // uScale: world px → clip (-1..1): clip = (world - cam) * zoom * 2 / view - 1.
    const usx = zoom / Math.max(1, viewW);
    const usy = zoom / Math.max(1, viewH);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(0.07, 0.06, 0.05, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    this._uploadsThisFrame = 0;
    // Process a bounded number of dirty layer uploads.
    let flushed = 0;
    while (this._uploadQueue.length > 0 && flushed < 4) {
      const job = this._uploadQueue.shift();
      const e = this.chunks.get(job.key);
      if (!e) continue;
      if (job.flats) this._uploadLayer(e, 1);
      if (job.vol) this._uploadLayer(e, 2);
      flushed++;
    }

    // 1) Static pass: visible chunks as quads → 1 instanced draw call.
    if (this._staticCount + chunks.length > this._staticCap) {
      this._staticCap = Math.max(this._staticCap * 2, this._staticCount + chunks.length);
      this._staticData = new Float32Array(this._staticCap * 3);
    }
    let n = 0;
    for (const c of chunks) {
      const e = this.ensureChunk(c.cx, c.cy);
      if (!e) continue;
      const o = n * 3;
      this._staticData[o] = c.cx * CHUNK_PX;
      this._staticData[o + 1] = c.cy * CHUNK_PX;
      this._staticData[o + 2] = e.slot;
      n++;
    }
    if (n > 0) {
      gl.useProgram(this._static);
      gl.uniform2f(this._uStatic.cam, camX, camY);
      gl.uniform2f(this._uStatic.scale, usx, usy);
      gl.uniform1i(this._uStatic.atlas, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this._atlas);
      gl.bindVertexArray(this._staticVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._staticVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this._staticData.subarray(0, n * 3));
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, n);
      this.drawCallsStatic = 1;
      this.instancesStatic = n;
    } else {
      this.drawCallsStatic = 0;
      this.instancesStatic = 0;
    }

    // 2) Dynamic pass: tanks/bullets/items in one instanced draw call.
    let dn = 0;
    if (dynData && dynCount > 0) {
      dn = Math.min(dynCount, this._dynCap);
      gl.useProgram(this._dyn);
      gl.uniform2f(this._uDyn.cam, camX, camY);
      gl.uniform2f(this._uDyn.scale, usx, usy);
      gl.bindVertexArray(this._dynVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._dynVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, dynData.subarray(0, dn * 8));
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, dn);
      this.drawCallsDynamic = 1;
      this.instancesDynamic = dn;
    } else {
      this.drawCallsDynamic = 0;
      this.instancesDynamic = 0;
    }
    gl.bindVertexArray(null);
  }

  destroy() {
    const gl = this.gl;
    if (!gl) return;
    gl.deleteTexture(this._atlas);
    gl.deleteBuffer(this._staticVbo);
    gl.deleteBuffer(this._dynVbo);
    this.chunks.clear();
    this.gl = null;
  }
}
