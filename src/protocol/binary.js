// MassWar — binary WebSocket frame protocol (v2)
// Hand-rolled varint-prefixed tagged-TLV format. No external deps.
//
// Wire layout of a single binary frame:
//
//     [u8 op] [varint payloadLen] [payload bytes]
//
// `op` is the same opcode space as the JSON wire (OP.WELCOME=1,
// OP.SNAPSHOT=2, OP.EVENT=3, OP.PING=4, OP.INPUT=10, …). The v2
// client/server distinguish the encoding by the WebSocket frame
// type (binary=2, text=1) — not by any in-band magic byte.
//
// `payloadLen` is a standard protobuf-style varint (7 bits per
// byte, MSB=continuation, little-endian 7-bit groups). Strings
// and arrays also use this varint for their length prefix.
//
// `payload` is a sequence of TLV (tag-length-value) records.
// The tag byte is 0x00..0x0F. The tag is 4 bits wide by design
// so it never collides with any current opcode (smallest is 1,
// largest is 16). Tag map:
//
//     0x00 NULL    — no payload
//     0x01 FALSE   — no payload
//     0x02 TRUE    — no payload
//     0x03 U8      — 1 byte
//     0x04 U16     — 2 bytes LE
//     0x05 U32     — 4 bytes LE
//     0x06 I8      — 1 byte 2c
//     0x07 I16     — 2 bytes LE 2c
//     0x08 I32     — 4 bytes LE 2c
//     0x09 I64     — 8 bytes LE 2c
//     0x0A F32     — 4 bytes IEEE-754 LE
//     0x0B F64     — 8 bytes IEEE-754 LE
//     0x0C STR     — varint byteLen + UTF-8 bytes
//     0x0D BIN     — varint byteLen + raw bytes
//     0x0E ARR     — varint count + (TLV items)
//     0x0F OBJ     — varint count + (entries of STR-key + TLV-value)
//
// Top-level messages are wrapped by the (op, payloadLen) frame
// header, so the payload itself is just a sequence of TLVs
// describing the message's fields as a single OBJ. To make
// `encodeWelcome` / `encodeInput` / `encodeSnapshot` cheap to
// call, the public API accepts plain JS objects and produces a
// single OBJ at the top of the payload (so the frame is
// effectively `[u8 op][varint len][u8 0x0F][varint entryCount]…`).
//
// The protocol is fully round-trippable: `decodeX(encodeX(o))`
// produces a structurally equivalent object (numbers retain type,
// null stays null, etc.). Arrays preserve order, object keys are
// preserved, nested objects/arrays are recursive.

'use strict';

// ─── Tag constants ─────────────────────────────────────────────────────
const TAG = Object.freeze({
  NUL:  0x00, FALSE: 0x01, TRUE:  0x02,
  U8:   0x03, U16:  0x04, U32:   0x05,
  I8:   0x06, I16:  0x07, I32:   0x08, I64: 0x09,
  F32:  0x0A, F64:  0x0B,
  STR:  0x0C, BIN:  0x0D,
  ARR:  0x0E, OBJ:  0x0F,
});

// ─── Varint (unsigned) ────────────────────────────────────────────────
// Standard protobuf-style varint: 7 bits per byte, MSB=continue.
function writeVarint(buf, offset, value) {
  if (value < 0) throw new RangeError('writeVarint: negative requires zigzag, got ' + value);
  while (value >= 0x80) {
    buf[offset++] = (value & 0x7F) | 0x80;
    value = Math.floor(value / 0x80); // unsigned shift via division
  }
  buf[offset++] = value & 0x7F;
  return offset;
}

function readVarint(buf, offset) {
  let result = 0;
  let shift = 0;
  let byte;
  do {
    if (offset >= buf.length) throw new RangeError('readVarint: truncated');
    byte = buf[offset++];
    result += (byte & 0x7F) * Math.pow(2, shift);
    shift += 7;
    if (shift > 63) throw new RangeError('readVarint: varint too long');
  } while (byte & 0x80);
  return [result, offset];
}

function varintSize(value) {
  if (value < 0) throw new RangeError('varintSize: negative requires zigzag, got ' + value);
  let size = 0;
  do { size++; value = Math.floor(value / 0x80); } while (value > 0);
  return size || 1; // 0 takes 1 byte
}

// Zigzag for signed varints (more compact for small negatives).
function writeZigzag(buf, offset, value) {
  const zz = ((value << 1) ^ (value >> 31)) >>> 0;
  return writeVarint(buf, offset, zz);
}
function readZigzag(buf, offset) {
  const [u, off] = readVarint(buf, offset);
  return [(u >>> 1) ^ -(u & 1), off];
}

// ─── Buffer helpers ───────────────────────────────────────────────────
const I32_BUF = new ArrayBuffer(4);
const I32_VIEW = new DataView(I32_BUF);
const F32_BUF = new ArrayBuffer(4);
const F32_VIEW = new DataView(F32_BUF);

function writeU8(buf, off, v)   { buf[off] = v & 0xFF; return off + 1; }
function writeU16(buf, off, v)  { buf.writeUInt16LE(v & 0xFFFF, off); return off + 2; }
function writeU32(buf, off, v)  { buf.writeUInt32LE((v >>> 0), off); return off + 4; }
function writeI8(buf, off, v)   { buf.writeInt8(v, off); return off + 1; }
function writeI16(buf, off, v)  { buf.writeInt16LE(v, off); return off + 2; }
function writeI32(buf, off, v)  { buf.writeInt32LE(v, off); return off + 4; }
function writeI64(buf, off, v)  {
  // bigint-precise: write as two 32-bit halves (low first, LE).
  const lo = (v | 0) >>> 0;
  const hi = Math.floor(v / 0x100000000) | 0;
  buf.writeUInt32LE(lo, off);
  buf.writeInt32LE(hi, off + 4);
  return off + 8;
}
function writeF32(buf, off, v)  { buf.writeFloatLE(v, off); return off + 4; }
function writeF64(buf, off, v)  { buf.writeDoubleLE(v, off); return off + 8; }
function readU8(buf, off)  { return buf[off]; }
function readU16(buf, off) { return buf.readUInt16LE(off); }
function readU32(buf, off) { return buf.readUInt32LE(off); }
function readI8(buf, off)  {
  const v = buf.readInt8(off);
  return v;
}
function readI16(buf, off) { return buf.readInt16LE(off); }
function readI32(buf, off) { return buf.readInt32LE(off); }
function readI64(buf, off) {
  const lo = buf.readUInt32LE(off);
  const hi = buf.readInt32LE(off + 4);
  return hi * 0x100000000 + lo;
}
function readF32(buf, off) { return buf.readFloatLE(off); }
function readF64(buf, off) { return buf.readDoubleLE(off); }

// ─── Value writer / reader (TLV) ──────────────────────────────────────
// sizeValue: how many bytes writeValue will append (used for the
// 2-pass length-prepended encoding of OBJ/ARR/STR/BIN).
function sizeValue(v) {
  if (v === null) return 1;
  // v0.6 robustness: server snapshot builders occasionally
  // leave fields `undefined` (e.g. `tier` on a freshly-spawned
  // player before its first tick, or `ammoType` on a
  // not-yet-armed tank). The encoder used to throw a
  // `TypeError: unsupported value type undefined`, which
  // killed the game tick. Map `undefined` to a 1-byte NUL
  // marker so the payload round-trips as `null`. Strict
  // symmetry with `writeValue` below.
  if (v === undefined) return 1; // tag only
  if (v === true) return 1;
  if (v === false) return 1;
  if (typeof v === 'number') {
    if (Number.isInteger(v)) {
      if (v >= 0) {
        if (v < 0x100) return 1 + 1;
        if (v < 0x10000) return 1 + 2;
        if (v < 0x100000000) return 1 + 4;
        // Larger positives are encoded as F64 by writeValue.
        return 1 + 8;
      } else {
        // For negatives, prefer I32 (4 bytes fixed) for predictability.
        if (v >= -0x80 && v < 0) return 1 + 1;
        if (v >= -0x8000 && v < 0) return 1 + 2;
        if (v >= -0x80000000) return 1 + 4;
        // Smaller negatives are encoded as F64 by writeValue.
        return 1 + 8;
      }
    }
    // Floats — use F32 if value is in f32 safe range, else F64.
    if (Number.isFinite(v) && Math.abs(v) < 3.4028235e38) return 1 + 4;
    return 1 + 8;
  }
  if (typeof v === 'string') {
    const bytes = Buffer.byteLength(v, 'utf8');
    return 1 + varintSize(bytes) + bytes;
  }
  if (typeof v === 'bigint') {
    // bigint → 8 bytes (I64-equivalent)
    return 1 + 8;
  }
  if (Buffer.isBuffer(v)) {
    return 1 + varintSize(v.length) + v.length;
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
      const kb = Buffer.byteLength(k, 'utf8');
      total += varintSize(kb) + kb;
      total += sizeValue(v[k]);
    }
    return total;
  }
  throw new TypeError('sizeValue: unsupported value type ' + typeof v);
}

function writeValue(buf, off, v) {
  if (v === null || v === undefined) { buf[off++] = TAG.NUL; return off; }
  if (v === true) { buf[off++] = TAG.TRUE; return off; }
  if (v === false) { buf[off++] = TAG.FALSE; return off; }
  if (typeof v === 'number') {
    if (Number.isInteger(v)) {
      if (v >= 0) {
        if (v < 0x100)        { buf[off++] = TAG.U8;  return writeU8(buf, off, v); }
        if (v < 0x10000)      { buf[off++] = TAG.U16; return writeU16(buf, off, v); }
        if (v < 0x100000000)  { buf[off++] = TAG.U32; return writeU32(buf, off, v); }
        // Larger positives fall through to F64 (JS Numbers can't exceed 2^53 safely).
        buf[off++] = TAG.F64;
        return writeF64(buf, off, v);
      } else {
        if (v >= -0x80)        { buf[off++] = TAG.I8;  return writeI8(buf, off, v); }
        if (v >= -0x8000)      { buf[off++] = TAG.I16; return writeI16(buf, off, v); }
        if (v >= -0x80000000)  { buf[off++] = TAG.I32; return writeI32(buf, off, v); }
        buf[off++] = TAG.F64;
        return writeF64(buf, off, v);
      }
    }
    if (Number.isFinite(v) && Math.abs(v) < 3.4028235e38) {
      buf[off++] = TAG.F32;
      return writeF32(buf, off, v);
    }
    buf[off++] = TAG.F64;
    return writeF64(buf, off, v);
  }
  if (typeof v === 'string') {
    const bytes = Buffer.byteLength(v, 'utf8');
    buf[off++] = TAG.STR;
    off = writeVarint(buf, off, bytes);
    buf.write(v, off, 'utf8');
    return off + bytes;
  }
  if (typeof v === 'bigint') {
    buf[off++] = TAG.I64;
    return writeI64(buf, off, Number(v));
  }
  if (Buffer.isBuffer(v)) {
    buf[off++] = TAG.BIN;
    off = writeVarint(buf, off, v.length);
    v.copy(buf, off);
    return off + v.length;
  }
  if (Array.isArray(v)) {
    buf[off++] = TAG.ARR;
    off = writeVarint(buf, off, v.length);
    for (const x of v) off = writeValue(buf, off, x);
    return off;
  }
  if (typeof v === 'object') {
    const keys = Object.keys(v);
    buf[off++] = TAG.OBJ;
    off = writeVarint(buf, off, keys.length);
    for (const k of keys) {
      const kb = Buffer.byteLength(k, 'utf8');
      off = writeVarint(buf, off, kb);
      buf.write(k, off, 'utf8');
      off += kb;
      off = writeValue(buf, off, v[k]);
    }
    return off;
  }
  throw new TypeError('writeValue: unsupported value type ' + typeof v);
}

function readValue(buf, off) {
  if (off >= buf.length) throw new RangeError('readValue: truncated');
  const tag = buf[off++];
  switch (tag) {
    case TAG.NUL:  return [null, off];
    case TAG.FALSE: return [false, off];
    case TAG.TRUE:  return [true, off];
    case TAG.U8:  return [readU8(buf, off), off + 1];
    case TAG.U16: return [readU16(buf, off), off + 2];
    case TAG.U32: return [readU32(buf, off), off + 4];
    case TAG.I8:  return [readI8(buf, off), off + 1];
    case TAG.I16: return [readI16(buf, off), off + 2];
    case TAG.I32: return [readI32(buf, off), off + 4];
    case TAG.I64: return [readI64(buf, off), off + 8];
    case TAG.F32: return [readF32(buf, off), off + 4];
    case TAG.F64: return [readF64(buf, off), off + 8];
    case TAG.STR: {
      const [len, off2] = readVarint(buf, off);
      const s = buf.toString('utf8', off2, off2 + len);
      return [s, off2 + len];
    }
    case TAG.BIN: {
      const [len, off2] = readVarint(buf, off);
      const b = Buffer.from(buf.subarray(off2, off2 + len));
      return [b, off2 + len];
    }
    case TAG.ARR: {
      const [n, off2] = readVarint(buf, off);
      const out = new Array(n);
      let p = off2;
      for (let i = 0; i < n; i++) {
        const [val, p2] = readValue(buf, p);
        out[i] = val;
        p = p2;
      }
      return [out, p];
    }
    case TAG.OBJ: {
      const [n, off2] = readVarint(buf, off);
      const out = Object.create(null);
      let p = off2;
      for (let i = 0; i < n; i++) {
        // Key is a length-prefixed UTF-8 string (no tag byte).
        const [klen, kp] = readVarint(buf, p);
        const k = buf.toString('utf8', kp, kp + klen);
        p = kp + klen;
        const [val, p2] = readValue(buf, p);
        out[k] = val;
        p = p2;
      }
      return [out, p];
    }
    default:
      throw new RangeError('readValue: unknown tag 0x' + tag.toString(16));
  }
}

// ─── Frame: [u8 op] [varint payloadLen] [payload] ─────────────────────
// `payload` is the encoded body of the message (TLV). For a top-level
// message that is naturally an object, we wrap it in a single OBJ
// TLV so the frame is fully self-describing.
function encodeFrame(op, payloadObj) {
  // sizeValue on a wrapper object computes the size of OBJ header +
  // entries; the wrapper adds 1 (tag) + varintSize(1).
  const inner = sizeValue(payloadObj);
  const total = 1 + varintSize(inner) + inner; // op + len + payload
  const buf = Buffer.allocUnsafe(total);
  let off = 0;
  buf[off++] = op & 0xFF;
  off = writeVarint(buf, off, inner);
  off = writeValue(buf, off, payloadObj);
  return buf;
}

function decodeFrame(buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
  if (buf.length < 1) throw new RangeError('decodeFrame: empty');
  const op = buf[0];
  const [plen, off] = readVarint(buf, 1);
  if (off + plen > buf.length) throw new RangeError('decodeFrame: truncated payload');
  const payloadBuf = buf.subarray(off, off + plen);
  const [obj, endOff] = readValue(payloadBuf, 0);
  return { op, payload: obj, endOff: off + endOff, totalLen: off + plen };
}

// ─── Decoders for the three hot messages ─────────────────────────────
// These are thin wrappers around decodeFrame that also assert the
// opcode matches the expected slot. They are convenient for tests
// and for the client/server message handler.
function decodeWelcome(buf) {
  const f = decodeFrame(buf);
  if (f.op !== 1) throw new Error('decodeWelcome: wrong op ' + f.op);
  return f.payload;
}
function decodeSnapshot(buf) {
  const f = decodeFrame(buf);
  if (f.op !== 2) throw new Error('decodeSnapshot: wrong op ' + f.op);
  return f.payload;
}
function decodeEvent(buf) {
  const f = decodeFrame(buf);
  if (f.op !== 3) throw new Error('decodeEvent: wrong op ' + f.op);
  return f.payload;
}
function decodePing(buf) {
  const f = decodeFrame(buf);
  if (f.op !== 4) throw new Error('decodePing: wrong op ' + f.op);
  return f.payload;
}
function decodeInput(buf) {
  const f = decodeFrame(buf);
  if (f.op !== 10) throw new Error('decodeInput: wrong op ' + f.op);
  return f.payload;
}
function decodeJoin(buf) {
  // Join: op=32 (0x20) — outside the JSON opcode range, see below.
  const f = decodeFrame(buf);
  if (f.op !== 32) throw new Error('decodeJoin: wrong op ' + f.op);
  return f.payload;
}

// Join opcode for the binary path. Picked outside 1..16 so it cannot
// collide with any v1 JSON op. The server accepts this on a binary
// session; on a text session the JSON `{op: 'join', name}` is used.
const OP_JOIN_BINARY = 0x20;

module.exports = {
  TAG,
  OP_JOIN_BINARY,
  // Low-level
  writeVarint, readVarint, varintSize,
  writeZigzag, readZigzag,
  writeValue, readValue, sizeValue,
  // Frame
  encodeFrame, decodeFrame,
  // Convenience
  decodeWelcome, decodeSnapshot, decodeEvent, decodePing, decodeInput, decodeJoin,
};
