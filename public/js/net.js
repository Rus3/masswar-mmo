// MassWar — WebSocket client
export class Net {
  constructor() {
    this.ws = null;
    this.listeners = new Map();
    this.queue = [];
    this.connected = false;
    this.connectPromise = null; // pending connect (so reconnect can chain on it)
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
  connect(host) {
    // If a previous connect() is still pending, just reuse it.
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const url = `${proto}://${host}/ws`;
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => {
        this.connected = true;
        // flush queue
        for (const m of this.queue) ws.send(m);
        this.queue = [];
        this.connectPromise = null;
        resolve();
      };
      ws.onclose = () => {
        this.connected = false;
        this.connectPromise = null;
        this.emit('close');
      };
      ws.onerror = (e) => {
        // 'error' is followed by 'close' on most browsers; only reject if
        // the socket never opened (still in connectPromise).
        if (!this.connected) {
          this.connectPromise = null;
          reject(new Error('ws error'));
        }
      };
      ws.onmessage = (e) => {
        let msg;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (!msg || typeof msg !== 'object') return;
        switch (msg.op) {
          case 1: this.emit('welcome', msg); break;
          case 2: this.emit('snapshot', msg); break;
          case 3: this.emit('event', msg); break;
          case 4: this.emit('ping', msg); break;
          case 6: this.emit('full', msg); break;
        }
      };
    });
    return this.connectPromise;
  }
  // Abort the current WebSocket so the next connect() creates a fresh one.
  // Used by the reconnect flow on the client.
  abortCurrent() {
    try { if (this.ws) this.ws.close(); } catch {}
    this.ws = null;
    this.connected = false;
    this.connectPromise = null;
  }
  send(msg) {
    const data = JSON.stringify(msg);
    if (this.connected && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(data);
    } else {
      this.queue.push(data);
    }
  }
  join(name, pid) {
    // pid is optional — only sent if the caller has one (reconnect flow).
    const msg = { op: 'join', name };
    if (pid) msg.pid = pid;
    this.send(msg);
  }
}
