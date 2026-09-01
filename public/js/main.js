// MassWar — client bootstrap (ES module)
import { Net } from './net.js';
import { Input } from './input.js';
import { Renderer } from './render.js';
import { HUD } from './hud.js';
import { audio } from './audio.js';
import { OP, BUILD, EV, INPUT } from './constants.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const ctx = canvas.getContext('2d', { alpha: false });
canvas.focus();

const state = {
  myId: null,
  myName: null,
  myColor: null,
  worldSeed: 42,
  serverStart: 0,
  world: null,        // tiles + bases from server
  players: new Map(), // id -> p
  items: [],
  walls: [],
  bullets: [],
  zone: null,
  me() { return this.players.get(this.myId); },
  alive() { const m = this.me(); return m && m.alive; },
};

const input = new Input(canvas);
const net = new Net();
const hud = new HUD(state);
const renderer = new Renderer(ctx, state);

// Initial canvas size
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

// Login
function startLogin() {
  const login = $('login');
  const nameInput = $('login-name');
  const go = $('login-go');
  const info = $('login-info');
  login.classList.remove('hidden');
  nameInput.value = localStorage.getItem('masswar_name') || '';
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
    localStorage.setItem('masswar_name', name);
    info.textContent = 'входим…';
    net.join(name);
  }
}

// ─── Network message handling ─────────────────────────────────────────
net.on('welcome', (msg) => {
  state.myId = msg.id;
  state.myName = msg.name;
  state.myColor = msg.color;
  state.worldSeed = msg.seed;
  state.serverStart = msg.t;
  $('login').classList.add('hidden');
  input.attach();
  hud.show();
});

net.on('snapshot', (msg) => {
  state.zone = msg.zone;
  state.stats = msg.stats;
  state.players.clear();
  for (const p of msg.players) state.players.set(p.id, p);
  state.items = msg.items;
  state.walls = msg.walls;
  state.bullets = msg.bullets;
  hud.update();
});

net.on('event', (msg) => {
  for (const ev of msg.ev || []) {
    hud.onEvent(ev);
    // Audio: only when local player is involved (avoid 100-player audio chaos).
    const me = state.myId;
    if (me == null) continue;
    if (ev.t === EV.HIT && (ev.by === me || ev.on === me)) audio.playHit();
    else if (ev.t === EV.KILL && (ev.by === me || ev.on === me)) audio.playKill();
    else if (ev.t === EV.PICKUP && ev.id === me) audio.playPickup();
  }
});

net.on('full', () => {
  $('login-info').textContent = 'сервер переполнен (100/100)';
  $('login-go').disabled = true;
});

net.on('close', () => {
  $('login').classList.remove('hidden');
  $('login-info').textContent = 'соединение потеряно — обновите страницу';
});

// ─── Input → server ─────────────────────────────────────────────────
function inputLoop() {
  const me = state.me();
  if (me && me.alive) {
    const flags = input.flags();
    const m = input.mouse();
    // convert screen → world via renderer camera
    const wx = m.x + renderer.camera.x;
    const wy = m.y + renderer.camera.y;
    if (flags !== me.lastFlags || wx !== me.lastMx || wy !== me.lastMy) {
      net.send({
        op: OP.INPUT,
        f: flags,
        mx: wx, my: wy,
        b: input.buildMode,
      });
      me.lastFlags = flags; me.lastMx = wx; me.lastMy = wy;
    }
    // Local shot SFX (throttled inside playShot to match server 8/s fire rate).
    if (flags & INPUT.FIRE) audio.playShot();
  }
  // Respawn button
  const overlay = $('death-overlay');
  const m = state.me();
  if (m && !m.alive) {
    overlay.classList.remove('hidden');
    const left = Math.max(0, Math.ceil((m.invul - Date.now() + 2500) / 1000));
    $('respawn-cd').textContent = left;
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

// ─── Render loop ───────────────────────────────────────────────────
function renderLoop() {
  renderer.draw();
  requestAnimationFrame(renderLoop);
}
requestAnimationFrame(renderLoop);

// periodic ping
setInterval(() => net.send({ op: OP.PONG, st: Date.now() }), 5000);

// Mute toggle (top-right button)
const muteBtn = $('mute-btn');
function syncMuteBtn() {
  if (!muteBtn) return;
  muteBtn.textContent = audio.isMuted() ? '🔇' : '🔊';
  muteBtn.classList.toggle('muted', audio.isMuted());
}
if (muteBtn) {
  syncMuteBtn();
  muteBtn.addEventListener('click', () => { audio.toggleMute(); syncMuteBtn(); });
}

startLogin();
