// MassWar — client bootstrap (ES module).
// Entry point: wires up state, modules, network handlers, and the two RAF loops.
import { Net } from './net.js';
import { Input } from './input.js';
import { Renderer } from './render.js';
import { HUD } from './hud.js';
import { audio } from './audio.js';
import { OP, EV, INPUT, BRANCH_TYPES } from './constants.js';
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
  // v0.3.0-pre22: layer-split arrays. The legacy `buildings` field
  // is kept as the union (flat + volumetric) for back-compat with
  // any code that hasn't been updated to the new shape. New code
  // should iterate `state.flatBuildings` for L2 (spawn/key_flag/
  // conveyor/teleport) and `state.volumetricBuildings` for L3
  // (wall/door/gun/mine/bot_factory/factory).
  flatBuildings: [],
  volumetricBuildings: [],
  // v0.3.0-pre20: broken-brick memory. Filled by the snapshot handler
  // (additive on the wire). Each entry is `{tx, ty, x, y, brokenAt}` —
  // the cells whose static-map brick was destroyed in the last
  // BROKEN_BRICK_MEMORY_MS (30 min). Used by the optional broken-
  // brick X-marker overlay in world.js to show the player where
  // the builder bots are headed.
  brokenBricks: [],
  // v0.3.0-pre24: ghost-wall memory. Filled by the snapshot handler
  // (additive on the wire). Each entry is
  // `{tx, ty, hp, hpMax, owner, builderTier, buildAt}` for a cell
  // that has (or had) a wall. The ghost outlives the wall — used by
  // the world renderer to draw a small red dot at the cell centre
  // so the player can see "there used to be a wall here, builder
  // can restore it". Capped at GHOST_WALL_MAX (128) on the server.
  ghostWalls: [],
  // v0.3.0-pre22: hovered L3 building id. Set by the building
  // renderer's mouseover check (or the build-mode hover state).
  // The R key reads this to decide which building to repair.
  hoveredRepairBuildingId: null,
  stats: null,
  me() { return this.players.get(this.myId); },
  alive() { const m = this.me(); return m && m.alive; },
};

// v0.3.0-pre23: per-frame sub-pixel interpolator. Reads the player's
// `_prev` (set by the snapshot handler above) and blends toward the
// current `x`/`y` over SNAPSHOT_MS. Safe fallbacks: missing _prev or
// `_initial` → return the current x/y (the player just appeared, no
// interpolation possible). Missing `lastSnapshotAt` (cold start) →
// returns current x/y too, because alpha would otherwise be NaN.
// These are arrow functions (no `this` binding) — they close over the
// `state` const, which is never reassigned, so the reference stays
// valid for the lifetime of the page.
const SNAPSHOT_MS = 1000 / 15;  // mirrors src/constants.js#SNAPSHOT_MS
state.getDisplayX = (p) => {
  if (!p || !p._prev || p._prev._initial) return p ? p.x : 0;
  const dt = performance.now() - (state.lastSnapshotAt || 0);
  const alpha = Math.min(1, Math.max(0, dt / SNAPSHOT_MS));
  return p._prev.x + (p.x - p._prev.x) * alpha;
};
state.getDisplayY = (p) => {
  if (!p || !p._prev || p._prev._initial) return p ? p.y : 0;
  const dt = performance.now() - (state.lastSnapshotAt || 0);
  const alpha = Math.min(1, Math.max(0, dt / SNAPSHOT_MS));
  return p._prev.y + (p.y - p._prev.y) * alpha;
};

const input = new Input(canvas, { onToggle: () => sendInputNow(), onAmmo: () => sendInputNow() });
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
  // Phase 10b: a new welcome after a migration = the new island.
  // Hide the migration overlay; the next snapshot handler picks up
  // the restored player state.
  hideMigrationOverlay();
  reconnect.onConnected();
  input.attach();
  // v0.3.0-pre14: wire ammo panel button clicks to the input
  // module. After wire, show() attaches the click handlers.
  hud.wireAmmoPanel((t) => input.setAmmoType(t));
  hud.show();
  // v0.3.0-pre26: corner-selection modal. Shown on first
  // connect (when localStorage has no `masswar:corner` entry)
  // OR when the server tells us the player hasn't chosen a
  // corner (the WELCOME doesn't carry `chosenCorner` so we
  // wait for the first snapshot to read it). The flow:
  //   1. snapshot arrives → if `me.chosenCorner === null`,
  //      show the modal.
  //   2. user clicks a button → send OP.JOIN_CORNER.
  //   3. next snapshot reflects the new corner → hide modal
  //      and store the choice in localStorage so the modal
  //      doesn't re-appear on subsequent visits.
  installCornerModal();
  // Initial install: don't show the modal immediately — the
  // pre-snapshot WELCOME doesn't carry the corner. The first
  // snapshot handler decides.
});

net.on('snapshot', (msg) => {
  state.stats = msg.stats;
  state.players.clear();
  const now = performance.now();
  // v0.3.0-pre23: sub-pixel interpolation. The snapshot handler runs at
  // ~15 Hz (SNAPSHOT_MS = 1000/15 ≈ 66.67 ms — see src/constants.js),
  // but the render loop runs at ~60 Hz. Without interpolation the tank
  // visibly jumps between snapshots (the user called this "jitters a
  // little when moving"). Stash each player's previous position as
  // `_prev` on the new player object so the per-frame interpolator
  // (`state.getDisplayX/Y` below) can blend prev → curr over the
  // 66.67 ms window between snapshots. The first time we see a player
  // there is no prev, so we mark `_prev._initial = true` and the
  // interpolator snaps to the current position.
  for (const p of msg.players) {
    const existing = state.players.get(p.id);
    if (existing) {
      p._prev = { x: existing.x, y: existing.y, hp: existing.hp };
    } else {
      p._prev = { x: p.x, y: p.y, hp: p.hp, _initial: true };
    }
    state.players.set(p.id, p);
  }
  state.lastSnapshotAt = now;
  state.items = msg.items;
  state.walls = msg.walls;
  state.bullets = msg.bullets;
  state.staticBricks = msg.staticBricks || [];
  // Phase 8: worms array (additive — old clients ignore the field).
  state.worms = msg.worms || [];
  // Phase 4a: new building system (BigInt-hp walls/doors + flat
  // spawn/key-flag/factory). Falls back to [] on older snapshots.
  state.buildings = msg.buildings || [];
  // v0.3.0-pre22: layer-split arrays. The server adds these as
  // additive fields on the snapshot. Pre22 servers won't send them
  // — fall back to empty arrays. `state.buildings` above stays as
  // the legacy mirror (the server emits it as the concatenation of
  // flat + volumetric) for any code that hasn't been migrated.
  state.flatBuildings = msg.flatBuildings || [];
  state.volumetricBuildings = msg.volumetricBuildings || [];
  // v0.3.0-pre20: broken-brick memory (additive — falls back to []).
  state.brokenBricks = msg.brokenBricks || [];
  // v0.3.0-pre24: ghost-wall memory (additive — falls back to []).
  // Each entry is `{tx, ty, hp, hpMax, owner, builderTier, buildAt}`
  // for a cell that had a wall (and may or may not still have one).
  // Used by public/js/world.js to draw a small red dot at the cell
  // centre so the player can see "there used to be a wall here,
  // builder can restore it". Additive on the wire.
  state.ghostWalls = msg.ghostWalls || [];
  // v0.3.0-pre15: sync the client's input.ammoType to the server's
  // authoritative ammoType. Without this, the client keeps sending
  // its stale selection (e.g. 'uranium' after it ran out) and the
  // server's auto-switch on the next fire is undone by the next
  // INPUT frame that re-applies the old selection. Syncing here
  // makes the next INPUT carry the resolved type (or 'black' if
  // all empty), so the client HUD always matches the server state.
  const me = state.me();
  if (me && me.ammoType && me.ammoType !== input.ammoType) {
    input.ammoType = me.ammoType;
  }
  hud.update();
  // v0.3.0-pre26: corner-modal state machine. Show the modal
  // when the server reports no chosen corner (the player is
  // either a fresh join without a modal pick or a legacy player
  // that hasn't called setPlayerCorner yet). The localStorage
  // gate prevents the modal from re-appearing for a player who
  // already picked a corner on this device.
  const modal = $('corner-modal');
  if (modal && me) {
    const picked = (() => { try { return !!localStorage.getItem('masswar:corner'); } catch { return false; } })();
    if (me.chosenCorner == null && !picked) {
      modal.classList.remove('hidden');
    } else {
      modal.classList.add('hidden');
    }
    if (me.chosenCorner != null) {
      try { localStorage.setItem('masswar:corner', String(me.chosenCorner)); } catch {}
    }
  }
});

net.on('event', (msg) => {
  for (const ev of msg.ev || []) {
    // v0.3.0-pre22: console-log the new pre22 events so the player
    // can see "your flag was destroyed" / "you repaired 100 hp" in
    // a place the existing HUD supports. Pre22 clients don't see
    // these types — `hud.onEvent` and `applyEventFx` both fall
    // through on unknown event types, so this is purely additive.
    // The HUD log itself comes from the existing chat/HUD channel
    // (hud.onEvent ev.type inspection).
    if (ev && ev.t === EV.FLAT_DESTROYED) {
      try { console.log('[pre22] flat destroyed:', ev.kind, 'at', ev.gridX, ev.gridY, 'by', ev.by); } catch {}
    } else if (ev && ev.t === EV.BUILDING_REPAIR) {
      try { console.log('[pre22] repaired', ev.hpDelta, 'hp on', ev.kind, 'for', JSON.stringify(ev.costPaid)); } catch {}
    }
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
// hotkeys (e.g. auto-fire E, ammo-type G/H/J) so the new state reaches the
// server without waiting for the next RAF tick.
function sendInputNow() {
  const me = state.me();
  if (!me || !me.alive) return;
  const flags = input.flags();
  const m = input.mouse();
  // v0.3.0-pre14: mouse coords are in CSS pixels. World coords divide
  // by renderer.worldScale to compensate for the 0.5× world scale, so
  // the server receives the same world pixel as before pre14.
  const wx = m.x / renderer.worldScale + renderer.camera.x;
  const wy = m.y / renderer.worldScale + renderer.camera.y;
  net.send({ op: OP.INPUT, f: flags, mx: wx, my: wy, b: input.buildMode, a: input.ammoType });
  me.lastFlags = flags; me.lastMx = wx; me.lastMy = wy;
  me.lastAmmoType = input.ammoType;
}

function inputLoop() {
  const me = state.me();
  if (me && me.alive) {
    const flags = input.flags();
    const m = input.mouse();
    const wx = m.x / renderer.worldScale + renderer.camera.x;
    const wy = m.y / renderer.worldScale + renderer.camera.y;
    if (flags !== me.lastFlags || wx !== me.lastMx || wy !== me.lastMy
        || input.ammoType !== me.lastAmmoType) {
      net.send({ op: OP.INPUT, f: flags, mx: wx, my: wy, b: input.buildMode, a: input.ammoType });
      me.lastFlags = flags; me.lastMx = wx; me.lastMy = wy;
      me.lastAmmoType = input.ammoType;
    }
    if (flags & INPUT.FIRE) {
      audio.playShot();
      const now = performance.now() / 1000;
      if (now - _lastMuzzleAt >= MUZZLE_FLASH_MIN_INTERVAL) {
        _lastMuzzleAt = now;
        // Muzzle position: just past the FRONT EDGE of the tank, not
        // 18 px from the center (which was inside the 32-px-halfSize
        // body for a scout). halfSize = (size * GRID) / 2 from the
        // server snapshot, +6 for the visual offset past the edge.
        const halfSize = ((me.size || 2) * 32) / 2;
        const muzzleR = halfSize + 6;
        muzzleFlash(me.x + Math.cos(me.turret) * muzzleR, me.y + Math.sin(me.turret) * muzzleR, me.turret);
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

// ─── v0.3.0-pre21: manual tank upgrade hotkeys ──────────────────────
// U = upgrade tier (one step up; server picks the next tier based on
//     the player's current state).
// B = cycle branch (only valid for 3×3 light tanks; cycles through
//     green → blue → red → green).
// Both opcodes are also sent when the player isn't eligible — the
// server is authoritative and silently no-ops (e.g. U for a heavy
// player, or B for a scout/medium/heavy).
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  // v0.3.0-pre22: R = repair the currently-hovered L3 building. The
  // building renderer (public/js/building.js) writes the mouseover
  // id into `state.hoveredRepairBuildingId` on every frame. If no
  // building is hovered, R is a no-op. Repair cost is 1 res = 1 hp;
  // we ask for a fixed 100 hp per press (the server clamps to the
  // missing hp and rejects on insufficient resources).
  if (e.key === 'r' || e.key === 'R') {
    const me = state.me();
    if (!me || !me.alive) return;
    const bid = state.hoveredRepairBuildingId;
    if (bid == null) return;
    net.send({ op: OP.REPAIR, buildingId: bid, hpDelta: 100 });
    return;
  }
  if (e.key !== 'u' && e.key !== 'U' && e.key !== 'b' && e.key !== 'B') return;
  const me = state.me();
  if (!me || !me.alive) return;
  if (e.key === 'u' || e.key === 'U') {
    net.send({ op: OP.UPGRADE, kind: 'tier' });
  } else if (e.key === 'b' || e.key === 'B') {
    if (me.tier !== 'light') return;
    // Cycle to the next branch. Default to 'green' if the player
    // doesn't have a branch set yet (fresh scout→light upgrade may
    // not have flushed to the snapshot by the time the key fires).
    const cur = me.branch || 'green';
    const idx = BRANCH_TYPES.indexOf(cur);
    const next = BRANCH_TYPES[(idx + 1 + BRANCH_TYPES.length) % BRANCH_TYPES.length];
    net.send({ op: OP.UPGRADE, kind: 'branch', to: next });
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

// ─── Phase 10b: in-process player migration ──────────────────────────
// When the client wants to move to a different island (e.g. the
// current island is full, or the user picked a target from the island
// roster), the client shows the migration overlay, then POSTs to
// /api/migrate. The server returns the chosen target island id; the
// client closes the current WS, opens a new one to `?island=<target>`,
// and the server attaches the restored player record on the next
// `join` (matched by `pid`).
function showMigrationOverlay(target) {
  const el = $('migrate-overlay');
  const t = $('migrate-target');
  if (t) t.textContent = target || '…';
  if (el) el.style.display = 'block';
}
function hideMigrationOverlay() {
  const el = $('migrate-overlay');
  if (el) el.style.display = 'none';
}

// v0.3.0-pre26: wire the corner-modal buttons. Each button has a
// `data-corner` attribute (0..3). On click, send OP.JOIN_CORNER
// to the server. The server's `setPlayerCorner` re-initialises
// the player's chromodynamics state and snaps them to the
// chosen corner. The modal stays visible until the next snapshot
// reflects the new `chosenCorner` (handled by the snapshot
// handler above).
//
// Idempotent: clicking the same button twice is a no-op on the
// server (`setPlayerCorner` returns early if the corner is
// already set). Safe to call from anywhere; the buttons are
// installed once after WELCOME.
function installCornerModal() {
  if (installCornerModal._installed) return;
  const modal = $('corner-modal');
  if (!modal) return;
  installCornerModal._installed = true;
  const buttons = modal.querySelectorAll('.corner-btn');
  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      const corner = Number(btn.dataset.corner);
      if (!Number.isInteger(corner) || corner < 0 || corner > 3) return;
      try { localStorage.setItem('masswar:corner', String(corner)); } catch {}
      net.send({ op: OP.JOIN_CORNER, corner });
    });
  }
}

// requestMigration(to) — ask the server to move `state.myPid` to the
// given island. Returns a promise that resolves to the chosen target
// (string) on success, or rejects with the reason. Side effect: the
// current WebSocket is closed and a new one is opened to the target.
async function requestMigration(to) {
  if (!state.myPid) throw new Error('no-pid');
  showMigrationOverlay(to);
  let info = null;
  try {
    const r = await fetch('/api/migrate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pid: state.myPid, to: to || null }),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok || !body.ok) {
      hideMigrationOverlay();
      const err = new Error(body.reason || 'migrate-failed');
      err.status = r.status;
      throw err;
    }
    info = body;
  } catch (e) {
    hideMigrationOverlay();
    throw e;
  }
  // Server accepted the migration. Close the current WS (the player
  // record was already detached server-side as part of getSnapshot)
  // and open a fresh one to the new target. The server's
  // `_pendingMigrations` map on the target game holds the restored
  // player record; the next `join` with the same `pid` re-attaches
  // it via the WS handshake.
  const newTarget = info.target;
  showMigrationOverlay(newTarget);
  try { net.abortCurrent(); } catch {}
  // Reset myId so the reconnect flow doesn't think the close is a
  // transient drop on the same island.
  state.myId = null;
  try {
    // Bypass net.connect(host) (which builds `/ws` from a bare host
    // string) and use a direct WebSocket with the ?island=… query
    // param. The Net.connect helper is patched below to allow the
    // explicit path form.
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const wsUrl = `${proto}://${location.host}/ws?island=${encodeURIComponent(newTarget)}`;
    await new Promise((resolve, reject) => {
      try { net.abortCurrent(); } catch {}
      // Manually open the socket so we can pin the URL.
      const direct = new WebSocket(wsUrl);
      net.ws = direct;
      const onOpen = () => { direct.removeEventListener('error', onErr); resolve(); };
      const onErr  = (e) => { direct.removeEventListener('open', onOpen); reject(new Error('ws error')); };
      direct.addEventListener('open', onOpen);
      direct.addEventListener('error', onErr);
      // Wire the rest through Net's existing message handling.
      direct.onmessage = (e) => {
        let msg;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (!msg || typeof msg !== 'object') return;
        switch (msg.op) {
          case 1: net.emit('welcome', msg); break;
          case 2: net.emit('snapshot', msg); break;
          case 3: net.emit('event', msg); break;
          case 4: net.emit('ping', msg); break;
          case 6: net.emit('full', msg); break;
        }
      };
      direct.onclose = () => { net.connected = false; net.emit('close'); };
      direct.onopen = () => { net.connected = true; net.connectPromise = null; };
    });
    net.join(state.myName || 'Странник', state.myPid);
  } catch (e) {
    hideMigrationOverlay();
    throw e;
  }
  return newTarget;
}
// Export for ad-hoc use (e.g. dev console: `window.__migrate('isle-1')`).
if (typeof window !== 'undefined') {
  window.__migrate = requestMigration;
}

startLogin();
