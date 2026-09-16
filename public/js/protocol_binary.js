// MassWar — client-side mirror of src/protocol/binary.js
//
// This is a hand-port of the server codec to plain ES module JS so
// the browser can decode the v2 binary frames. The two files MUST
// stay in lockstep: any tag / op / frame change has to land in
// both. The protocol is deliberately small (16 tags, one frame
// layout) so the duplication is tolerable — and the alternative
// (sharing via a single source + build step) would add a bundler
// dependency that the project doesn't otherwise have.
//
// Format reference: see the doc comment at the top of
// src/protocol/binary.js on the server.

const TAG = {
  NUL: 0x00, FALSE: 0x01, TRUE: 0x02,
  U8: 0x03, U16: 0x04, U32: 0x05,
  I8: 0x06, I16: 0x07, I32: 0x08, I64: 0x09,
  F32: 0x0A, F64: 0x0B,
  STR: 0x0C, BIN: 0x0D,
  ARR: 0x0E, OBJ: 0x0F,
};

function readVarint(view, off) {
  let result = 0;
  let shift = 0;
  let byte;
  do {
    if (off >= view.byteLength) throw new RangeError('readVarint: truncated');
    byte = view.getUint8(off++);
    result += (byte & 0x7F) * Math.pow(2, shift);
    shift += 7;
    if (shift > 63) throw new RangeError('readVarint: varint too long');
  } while (byte & 0x80);
  return [result, off];
}

function readValue(view, off) {
  if (off >= view.byteLength) throw new RangeError('readValue: truncated');
  const tag = view.getUint8(off++);
  switch (tag) {
    case TAG.NUL:  return [null, off];
    case TAG.FALSE: return [false, off];
    case TAG.TRUE:  return [true, off];
    case TAG.U8:  return [view.getUint8(off), off + 1];
    case TAG.U16: return [view.getUint16(off, true), off + 2];
    case TAG.U32: return [view.getUint32(off, true), off + 4];
    case TAG.I8:  return [view.getInt8(off), off + 1];
    case TAG.I16: return [view.getInt16(off, true), off + 2];
    case TAG.I32: return [view.getInt32(off, true), off + 4];
    case TAG.I64: {
      const lo = view.getUint32(off, true);
      const hi = view.getInt32(off + 4, true);
      return [hi * 0x100000000 + lo, off + 8];
    }
    case TAG.F32: return [view.getFloat32(off, true), off + 4];
    case TAG.F64: return [view.getFloat64(off, true), off + 8];
    case TAG.STR: {
      const [len, off2] = readVarint(view, off);
      // Decode UTF-8 from the buffer slice. DataView gives bytes
      // one at a time; use TextDecoder for the multi-byte run.
      const bytes = new Uint8Array(view.buffer, view.byteOffset + off2, len);
      const s = new TextDecoder('utf-8').decode(bytes);
      return [s, off2 + len];
    }
    case TAG.BIN: {
      const [len, off2] = readVarint(view, off);
      const bytes = new Uint8Array(view.buffer, view.byteOffset + off2, len);
      return [bytes, off2 + len];
    }
    case TAG.ARR: {
      const [n, off2] = readVarint(view, off);
      const out = new Array(n);
      let p = off2;
      for (let i = 0; i < n; i++) {
        const [val, p2] = readValue(view, p);
        out[i] = val;
        p = p2;
      }
      return [out, p];
    }
    case TAG.OBJ: {
      const [n, off2] = readVarint(view, off);
      const out = Object.create(null);
      let p = off2;
      for (let i = 0; i < n; i++) {
        const [klen, kp] = readVarint(view, p);
        const keyBytes = new Uint8Array(view.buffer, view.byteOffset + kp, klen);
        const k = new TextDecoder('utf-8').decode(keyBytes);
        p = kp + klen;
        const [val, p2] = readValue(view, p);
        out[k] = val;
        p = p2;
      }
      return [out, p];
    }
    default:
      throw new RangeError('readValue: unknown tag 0x' + tag.toString(16));
  }
}

function decodeFrame(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  if (view.byteLength < 1) throw new RangeError('decodeFrame: empty');
  const op = view.getUint8(0);
  const [plen, off] = readVarint(view, 1);
  if (off + plen > view.byteLength) throw new RangeError('decodeFrame: truncated payload');
  // The payload sub-view shares the buffer; readValue respects
  // `view.byteOffset` indirectly via the underlying ArrayBuffer.
  // Construct a sub-view that starts at `off` for clarity.
  const sub = new DataView(arrayBuffer, off, plen);
  const [obj, endOff] = readValue(sub, 0);
  return { op, payload: obj, endOff: off + endOff, totalLen: off + plen };
}

// ─── Encoder (for client → server messages) ──────────────────────────
// Mirrors the server's encodeFrame so the client can build INPUT
// and JOIN frames without going through JSON. Used only on the v2
// path.

function writeVarint(out, value) {
  if (value < 0) throw new RangeError('writeVarint: negative requires zigzag, got ' + value);
  while (value >= 0x80) {
    out.push((value & 0x7F) | 0x80);
    value = Math.floor(value / 0x80);
  }
  out.push(value & 0x7F);
}
function varintSize(value) {
  if (value < 0) throw new RangeError('varintSize: negative requires zigzag, got ' + value);
  let size = 0;
  do { size++; value = Math.floor(value / 0x80); } while (value > 0);
  return size || 1;
}

function sizeValue(v) {
  if (v === null) return 1;
  if (v === true) return 1;
  if (v === false) return 1;
  if (typeof v === 'number') {
    if (Number.isInteger(v)) {
      if (v >= 0) {
        if (v < 0x100) return 1 + 1;
        if (v < 0x10000) return 1 + 2;
        if (v < 0x100000000) return 1 + 4;
        return 1 + 8;
      } else {
        if (v >= -0x80 && v < 0) return 1 + 1;
        if (v >= -0x8000 && v < 0) return 1 + 2;
        if (v >= -0x80000000) return 1 + 4;
        return 1 + 8;
      }
    }
    if (Number.isFinite(v) && Math.abs(v) < 3.4028235e38) return 1 + 4;
    return 1 + 8;
  }
  if (typeof v === 'string') {
    const bytes = new TextEncoder().encode(v).length;
    return 1 + varintSize(bytes) + bytes;
  }
  if (Array.isArray(v)) {
    let total = 1 + varintSize(v.length);
    for (const x of v) total += sizeValue(x);
    return total;
  }
  if (typeof v === 'object') {
    const keys = Object.keys(v);
    let total = 1 + varintSize(keys.length);
    for (const k of keys) {
      const kb = new TextEncoder().encode(k).length;
      total += varintSize(kb) + kb;
      total += sizeValue(v[k]);
    }
    return total;
  }
  throw new TypeError('sizeValue: unsupported value type ' + typeof v);
}

function writeValue(out, v) {
  if (v === null) { out.push(TAG.NUL); return; }
  if (v === true)  { out.push(TAG.TRUE); return; }
  if (v === false) { out.push(TAG.FALSE); return; }
  if (typeof v === 'number') {
    if (Number.isInteger(v)) {
      if (v >= 0) {
        if (v < 0x100)        { out.push(TAG.U8);  out.push(v & 0xFF); return; }
        if (v < 0x10000)      { out.push(TAG.U16); out.push(v & 0xFF, (v >> 8) & 0xFF); return; }
        if (v < 0x100000000)  { out.push(TAG.U32); out.push(v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF, (v >> 24) & 0xFF); return; }
        out.push(TAG.F64);
        const dv = new DataView(new ArrayBuffer(8));
        dv.setFloat64(0, v, true);
        for (let i = 0; i < 8; i++) out.push(dv.getUint8(i));
        return;
      } else {
        if (v >= -0x80)        { out.push(TAG.I8);  out.push(v & 0xFF); return; }
        if (v >= -0x8000)      { out.push(TAG.I16); out.push(v & 0xFF, (v >> 8) & 0xFF); return; }
        if (v >= -0x80000000)  { out.push(TAG.I32); out.push(v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF, (v >> 24) & 0xFF); return; }
        out.push(TAG.F64);
        const dv = new DataView(new ArrayBuffer(8));
        dv.setFloat64(0, v, true);
        for (let i = 0; i < 8; i++) out.push(dv.getUint8(i));
        return;
      }
    }
    if (Number.isFinite(v) && Math.abs(v) < 3.4028235e38) {
      out.push(TAG.F32);
      const dv = new DataView(new ArrayBuffer(4));
      dv.setFloat32(0, v, true);
      for (let i = 0; i < 4; i++) out.push(dv.getUint8(i));
      return;
    }
    out.push(TAG.F64);
    const dv = new DataView(new ArrayBuffer(8));
    dv.setFloat64(0, v, true);
    for (let i = 0; i < 8; i++) out.push(dv.getUint8(i));
    return;
  }
  if (typeof v === 'string') {
    const bytes = new TextEncoder().encode(v);
    out.push(TAG.STR);
    writeVarint(out, bytes.length);
    for (let i = 0; i < bytes.length; i++) out.push(bytes[i]);
    return;
  }
  if (Array.isArray(v)) {
    out.push(TAG.ARR);
    writeVarint(out, v.length);
    for (const x of v) writeValue(out, x);
    return;
  }
  if (typeof v === 'object') {
    const keys = Object.keys(v);
    out.push(TAG.OBJ);
    writeVarint(out, keys.length);
    for (const k of keys) {
      const kb = new TextEncoder().encode(k);
      writeVarint(out, kb.length);
      for (let i = 0; i < kb.length; i++) out.push(kb[i]);
      writeValue(out, v[k]);
    }
    return;
  }
  throw new TypeError('writeValue: unsupported value type ' + typeof v);
}

function encodeFrame(op, payloadObj) {
  const inner = sizeValue(payloadObj);
  const total = 1 + varintSize(inner) + inner;
  const out = [];
  out.push(op & 0xFF);
  writeVarint(out, inner);
  writeValue(out, payloadObj);
  return new Uint8Array(out);
}

export { decodeFrame, encodeFrame, TAG, varintSize, sizeValue, readValue, readVarint };
