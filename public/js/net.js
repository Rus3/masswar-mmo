// MassWar — WebSocket client (v1 JSON + v2 binary)
//
// Negotiation: the v2 client appends `?v=2` to the WS URL. The
// server replies with WELCOME containing `protocolVersion: 2`
// (server-side this comes from `ws.binaryMode` being true). The
// client locks into v2 for the rest of the session: it sets
// `ws.binaryType = 'arraybuffer'`, parses incoming binary frames
// through `protocol_binary.decodeFrame`, and sends outgoing
// messages via `encodeFrame`. Legacy v1 clients (no `?v=2`) keep
// their JSON path unchanged — this module is a strict superset.
import { OP, PROTOCOL_VERSION_DEFAULT } from './constants.js';
import { decodeFrame, encodeFrame } from './protocol_binary.js';

export class Net {
  constructor() {
    this.ws = null;
    this.listeners = new Map();
    this.queue = [];
    this.connected = false;
    this.connectPromise = null;
    this.protocolVersion = null;
    this.binaryMode = false;
  }
  on(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  off(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }
  emit(type, payload) {
    for (const fn of this.listeners.get(type) || []) fn(payload);
  }
  connect(host, opts) {
    if (opts && opts.lite !== undefined) this.lite = !!opts.lite;
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      // v0.6: opt into v2 binary protocol by default. The query
      // param is what the server inspects at WS upgrade; the
      // WELCOME back confirms the negotiated version. A server
      // that doesn't understand `v=` treats unknown query
      // strings as harmless and falls back to v1 (text JSON).
      const ver = (PROTOCOL_VERSION_DEFAULT >= 2 ? '?v=2' : '?') + (this.lite ? (PROTOCOL_VERSION_DEFAULT >= 2 ? '&' : '') + 'lite=1' : '');
      const url = `${proto}://${host}/ws${ver}`;
      const ws = new WebSocket(url);
      ws.binaryType = 'arraybuffer';
      // v0.6: pre-lock the protocol mode based on the URL query.
      // The server reads `?v=2` at WS upgrade and sets its own
      // `ws.binaryMode = true` BEFORE the first message arrives,
      // so any text frame we send would be silently dropped
      // (bin.decodeFrame throws on non-TLV bytes). The client
      // has to commit to binary mode at the same point, which
      // means now — before `join()` is called. Without this
      // pre-lock, the first `net.join()` sends JSON and the
      // server never replies.
      if (PROTOCOL_VERSION_DEFAULT >= 2) this.binaryMode = true;
      this.ws = ws;
      ws.onopen = () => {
        this.connected = true;
        for (const m of this.queue) ws.send(m);
        this.queue = [];
        this.connectPromise = null;
        resolve();
      };
      ws.onclose = () => {
        this.connected = false;
        this.connectPromise = null;
        this.binaryMode = false;
        this.protocolVersion = null;
        this.emit('close');
      };
      ws.onerror = (e) => {
        if (!this.connected) {
          this.connectPromise = null;
          reject(new Error('ws error'));
        }
      };
      ws.onmessage = (e) => {
        if (e.data instanceof ArrayBuffer) {
          let frame;
          try { frame = decodeFrame(e.data); } catch { return; }
          const msg = frame.payload || {};
          if (!this.binaryMode) {
            this.binaryMode = true;
            this.protocolVersion = 2;
          }
          this._dispatch(frame.op, msg);
          return;
        }
        let msg;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (!msg || typeof msg !== 'object') return;
        if (msg.op === 1) {
          if (msg.protocolVersion === 2) {
            this.protocolVersion = 2;
            this.binaryMode = false;
          } else {
            this.protocolVersion = msg.protocolVersion || 1;
            this.binaryMode = false;
          }
        }
        this._dispatch(msg.op, msg);
      };
    });
    return this.connectPromise;
  }
  _dispatch(op, msg) {
    switch (op) {
      case 1: this.emit('welcome', msg); break;
      case 2: this.emit('snapshot', msg); break;
      case 3: this.emit('event', msg); break;
      case 4: this.emit('ping', msg); break;
      case 6: this.emit('full', msg); break;
    }
  }
  abortCurrent() {
    try { if (this.ws) this.ws.close(); } catch {}
    this.ws = null;
    this.connected = false;
    this.connectPromise = null;
    this.binaryMode = false;
    this.protocolVersion = null;
  }
  send(msg) {
    const op = msg.op;
    if (this.binaryMode) {
      const { op: _op, ...rest } = msg;
      const buf = encodeFrame(op, rest);
      if (this.connected && this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(buf);
      } else {
        this.queue.push(buf);
      }
    } else {
      const data = JSON.stringify(msg);
      if (this.connected && this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(data);
      } else {
        this.queue.push(data);
      }
    }
  }
  join(name, pid) {
    if (this.binaryMode) {
      const msg = { op: OP.JOIN_BINARY, name };
      if (pid) msg.pid = pid;
      this.send(msg);
    } else {
      const msg = { op: 'join', name };
      if (pid) msg.pid = pid;
      this.send(msg);
    }
  }
}
