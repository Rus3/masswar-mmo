// MassWar — WebSocket client
export class Net {
  constructor() {
    this.ws = null;
    this.listeners = new Map();
    this.queue = [];
    this.connected = false;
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
    return new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const url = `${proto}://${host}/ws`;
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => {
        this.connected = true;
        // flush queue
        for (const m of this.queue) ws.send(m);
        this.queue = [];
        resolve();
      };
      ws.onclose = () => {
        this.connected = false;
        this.emit('close');
      };
      ws.onerror = (e) => {
        reject(new Error('ws error'));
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
  }
  send(msg) {
    const data = JSON.stringify(msg);
    if (this.connected && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(data);
    } else {
      this.queue.push(data);
    }
  }
  join(name) {
    this.send({ op: 'join', name });
  }
}
