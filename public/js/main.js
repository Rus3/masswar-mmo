// MassWar — client bootstrap (ES module).
// Entry point: wires up state, modules, network handlers, and the two RAF loops.
import { Net } from './net.js';
import { Input } from './input.js';
import { Renderer } from './render.js';
import { HUD } from './hud.js';
import { audio } from './audio.js';
import { OP, INPUT } from './constants.js';
import { getOrCreatePid, createReconnectController } from './reconnect.js';
import { applyEventFx } from './event_fx.js';
import { muzzleFlash } from './particle.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const ctx = canvas.getContext('2d', { alpha: false });
canvas.focus();

// ─── State (shared container) ────────────────────────────────────────
const state = {
  myId: null,
  myName: null,
  myColor: null,
  myPid: null,             // persistent id for reconnect slot
  worldSeed: 42,
  serverStart: 0,
  players: new Map(),
  items: [],
  walls: [],
  bullets: [],
  staticBricks: [],
  // Phase 8: worms (server-authoritative; client only renders). Filled
  // by the snapshot handler below. Each entry: { id, x, y, size, hp,
  // killsThisCycle, nextDropAt } — same shape as src/worm.js#Worm.
  worms: [],
  // Phase 4a: new building system — filled by net.snapshot handler.
  // Each entry: { id, kind, layer, size, gridX, gridY, px, py, owner,
  // builderTier, hp, hpMax, color, buildAt } with hp/hpMax as strings.
  buildings: [],
  stats: null,
  me() { return this.players.get(this.myId); },
  alive() { const m = this.me(); return m && m.alive; },
};

const input = new Input(canvas, { onToggle: () => sendInputNow() });
const net = new Net();
const hud = new HUD(state);
const renderer = new Renderer(ctx, state);
const persistentPid = getOrCreatePid();
const reconnect = createReconnectController({ net, state, persistentPid, $ });

// ─── Canvas sizing ──────────────────────────────────────────────────
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(window.innerWidth * dpr);
  canvas.height = Math.floor(window.innerHeight * dpr);
  canvas.style.width = window.innerWidth + 'px';
  canvas.style.height = window.innerHeight + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

// ─── Login ──────────────────────────────────────────────────────────
const LS_NAME = 'masswar:name';
function startLogin() {
  const login = $('login');
  const nameInput = $('login-name');
  const go = $('login-go');
  const info = $('login-info');
  login.classList.remove('hidden');
  let savedName = '';
  try { savedName = localStorage.getItem(LS_NAME) || ''; } catch {}
  nameInput.value = savedName;
  go.textContent = 'В БОЙ';
  go.onclick = () => doJoin(nameInput.value.trim());
  nameInput.onkeydown = (e) => { if (e.key === 'Enter') doJoin(nameInput.value.trim()); };
  info.textContent = `подключаюсь к ws://${location.host}/ws…`;
  net.connect(location.host).then(() => {
    info.textContent = 'соединено — жми «В БОЙ»';
  }).catch((e) => {
    info.textContent = 'нет связи: ' + e.message;
  });

  function doJoin(name) {
    if (!name) name = 'Странник' + Math.floor(Math.random() * 100);
    try { localStorage.setItem(LS_NAME, name); } catch {}
    info.textContent = 'входим…';
    net.join(name, persistentPid);
  }
}

// ─── Network handlers ───────────────────────────────────────────────
net.on('welcome', (msg) => {
  state.myId = msg.id;
  state.myName = msg.name;
  state.myColor = msg.color;
  if (msg.pid) state.myPid = msg.pid;
  state.worldSeed = msg.seed;
  state.serverStart = msg.t;
  $('login').classList.add('hidden');
  reconnect.onConnected();
  input.attach();
  hud.show();
});

net.on('snapshot', (msg) => {
  state.stats = msg.stats;
  state.players.clear();
  for (const p of msg.players) state.players.set(p.id, p);
  state.items = msg.items;
  state.walls = msg.walls;
  state.bullets = msg.bullets;
  state.staticBricks = msg.staticBricks || [];
  // Phase 8: worms array (additive — old clients ignore the field).
  state.worms = msg.worms || [];
  // Phase 4a: new building system (BigInt-hp walls/doors + flat
  // spawn/key-flag/factory). Falls back to [] on older snapshots.
  state.buildings = msg.buildings || [];
  hud.update();
});

net.on('event', (msg) => {
  for (const ev of msg.ev || []) {
    hud.onEvent(ev);
    applyEventFx(state, ev);
  }
});

net.on('full', () => {
  $('login-info').textContent = 'сервер переполнен (100/100)';
  $('login-go').disabled = true;
});

net.on('close', () => {
  if (state.myId == null) {
    $('login').classList.remove('hidden');
    $('login-info').textContent = 'нет связи с сервером — попробуй ещё раз';
    return;
  }
  reconnect.start();
});

// ─── Input → server (60 Hz) ─────────────────────────────────────────
const MUZZLE_FLASH_MIN_INTERVAL = 0.125; // match server fire rate (8/s)
let _lastMuzzleAt = 0;

// Flush the current input frame immediately to the server. Used by toggle
// hotkeys (e.g. auto-fire E) so the new state reaches the server without
// waiting for the next RAF tick.
function sendInputNow() {
  const me = state.me();
  if (!me || !me.alive) return;
  const flags = input.flags();
  const m = input.mouse();
  const wx = m.x + renderer.camera.x;
  const wy = m.y + renderer.camera.y;
  net.send({ op: OP.INPUT, f: flags, mx: wx, my: wy, b: input.buildMode });
  me.lastFlags = flags; me.lastMx = wx; me.lastMy = wy;
}

function inputLoop() {
  const me = state.me();
  if (me && me.alive) {
    const flags = input.flags();
    const m = input.mouse();
    const wx = m.x + renderer.camera.x;
    const wy = m.y + renderer.camera.y;
    if (flags !== me.lastFlags || wx !== me.lastMx || wy !== me.lastMy) {
      net.send({ op: OP.INPUT, f: flags, mx: wx, my: wy, b: input.buildMode });
      me.lastFlags = flags; me.lastMx = wx; me.lastMy = wy;
    }
    if (flags & INPUT.FIRE) {
      audio.playShot();
      const now = performance.now() / 1000;
      if (now - _lastMuzzleAt >= MUZZLE_FLASH_MIN_INTERVAL) {
        _lastMuzzleAt = now;
        const r = 18;
        muzzleFlash(me.x + Math.cos(me.turret) * r, me.y + Math.sin(me.turret) * r, me.turret);
      }
    }
  }
  // Respawn overlay
  const overlay = $('death-overlay');
  const m = state.me();
  if (m && !m.alive) {
    overlay.classList.remove('hidden');
    $('respawn-cd').textContent = Math.max(0, Math.ceil((m.invul - Date.now() + 2500) / 1000));
  } else {
    overlay.classList.add('hidden');
  }
  requestAnimationFrame(inputLoop);
}
requestAnimationFrame(inputLoop);

$('respawn-btn').onclick = () => net.send({ op: OP.RESPAWN });

// Chat send
$('chat-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const text = e.target.value.trim();
    if (text) net.send({ op: OP.CHAT, text });
    e.target.value = '';
    e.target.classList.remove('active');
    input.enabled = true;
  } else if (e.key === 'Escape') {
    e.target.value = '';
    e.target.classList.remove('active');
    input.enabled = true;
  }
});

// ─── Render loop ────────────────────────────────────────────────────
function renderLoop() {
  renderer.draw();
  requestAnimationFrame(renderLoop);
}
requestAnimationFrame(renderLoop);

// Periodic ping + mute toggle
setInterval(() => net.send({ op: OP.PONG, st: Date.now() }), 5000);
const muteBtn = $('mute-btn');
if (muteBtn) {
  const sync = () => {
    muteBtn.textContent = audio.isMuted() ? '🔇' : '🔊';
    muteBtn.classList.toggle('muted', audio.isMuted());
  };
  sync();
  muteBtn.addEventListener('click', () => { audio.toggleMute(); sync(); });
}

startLogin();
