// MassWar — client bootstrap (ES module).
// Entry point: wires up state, modules, network handlers, and the two RAF loops.
import { Net } from './net.js';
import { Input } from './input.js';
import { Renderer } from './render.js';
import { PixiRenderer } from './pixi-renderer.js';
import { HUD } from './hud.js';
import { audio } from './audio.js';
import { OP, EV, INPUT, BRANCH_TYPES, BARREL_TIP_FACTOR, MUZZLE_GAP_PX, WORLD_W, WORLD_H, TILE } from './constants.js';
import { Camera } from './camera.js';
import { getMap } from './world.js';
import { LayerRenderer } from './engine/layer_renderer.js';
import { visibleChunks as gl2VisibleChunks, packDynamic as gl2PackDynamic } from './engine/scene_pack.js';
import { getOrCreatePid, createReconnectController } from './reconnect.js';
import { applyEventFx } from './event_fx.js';
import { muzzleFlash } from './particle.js';
// v0.3.0-pre29: snapshot interpolation. Each entity carries a 4-sample
// ring of (x, y, t) so the render loop blends at `now - 100ms` instead
// of snapping on each packet. Falls back gracefully when the server
// omits the timestamp (legacy JSON path / pre29 servers).
import { pushSample, sampleAt, renderTimeMs } from './interpolator.js';
// v0.6 "Web Worker for client prediction" — off-main-thread NPC
// interpolation. The Host owns the Worker and a sync inline fallback
// (used when `Worker` is unavailable, e.g. very old browsers or the
// Node test harness). See public/js/workers/predictor.worker.js for
// the protocol and public/js/workers/PredictorHost.js for the API.
import { PredictorHost } from './workers/PredictorHost.js';
// TZ v10 M1: локальный предикт своего танка + реконсиляция по ack.
import { LocalPredictor } from './prediction.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
// TZ v11 F3: layered WebGL2 renderer is the default; ?renderer=pixi / ?renderer=canvas2d are fallbacks.
const _renderParam = (typeof location !== 'undefined') ? (new URLSearchParams(location.search).get('renderer') || '') : '';
let GL2_MODE = _renderParam !== 'pixi' && _renderParam !== 'canvas2d';
const ctx = GL2_MODE ? null : canvas.getContext('2d', { alpha: false });
canvas.focus();

// ─── State (shared container) ────────────────────────────────────────
// v0.3.0-pre34-mobile: expose state globally for Chrome DevTools
// inspection (FPS, memory, entity counts). Stripped in production
// via terser if needed.
const __msw_state_holder = (typeof window !== 'undefined') ? (window.__msw_state = {}) : null;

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
  // v0.3.0-pre27: transient wall-hit flash. Pushed by event_fx on
  // every EV.DAMAGE (kind: 'wall'|'static'|'mine'). Each entry is
  // `{x, y, t: performance.now()}` — the world renderer reads this
  // and draws a fading white disc at (x, y) for ~150 ms after the
  // hit. The list is culled in drawWorld (entries older than
  // WALL_HIT_FLASH_MS are dropped) so it stays tiny in steady state.
  // Cheap: ~10 entries max even in heavy combat, since the cull
  // runs every frame.
  wallHitFlashes: [],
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
// v0.3.0-pre29: ring-buffer interpolation is preferred when the
// entity has `_ib` (set by the snapshot handler). The ring buffer
// reads samples by server-clock timestamp and blends at
// `renderTimeMs = now - 100ms`, so packet loss and variable
// snapshot timing don't cause jitter. The 1-step `_prev` fallback
// is kept for legacy / non-timestamped snapshots.
const SNAPSHOT_MS = 1000 / 15;  // mirrors src/constants.js#SNAPSHOT_MS
// Server-to-client clock offset. We track this from snapshot
// `msg.t` so the client perf clock and the server Date.now() clock
// stay in sync. Updated by the snapshot handler (state.clockOffsetMs).
state.getDisplayX = (p) => {
  if (!p) return 0;
  if (p._ib && state.clockOffsetMs != null) {
    const t = performance.now() + state.clockOffsetMs - 100;
    const s = sampleAt(p, t);
    return s.x;
  }
  if (!p._prev || p._prev._initial) return p.x;
  const dt = performance.now() - (state.lastSnapshotAt || 0);
  const alpha = Math.min(1, Math.max(0, dt / SNAPSHOT_MS));
  return p._prev.x + (p.x - p._prev.x) * alpha;
};
state.getDisplayY = (p) => {
  if (!p) return 0;
  if (p._ib && state.clockOffsetMs != null) {
    const t = performance.now() + state.clockOffsetMs - 100;
    const s = sampleAt(p, t);
    return s.y;
  }
  if (!p._prev || p._prev._initial) return p.y;
  const dt = performance.now() - (state.lastSnapshotAt || 0);
  const alpha = Math.min(1, Math.max(0, dt / SNAPSHOT_MS));
  return p._prev.y + (p.y - p._prev.y) * alpha;
};

// TZ v10 M1: локальный предикт своего танка. Отключается флагом ?nopredict=1.
const PREDICT_SPEED_PX_S = 140 * 1.5; // TANK_BASE_SPEED * TANK_SPEED_MULT
// TZ v11 F5: own-tank prediction is ON by default; camera/muzzle/aim read the
// same predicted render position, so there is no crosshair desync. ?nopredict=1 disables it.
const PREDICT_ON = !(typeof location !== 'undefined' && /[?&]nopredict=1/.test(location.search));
// TZ v11 F5b: collision-aware prediction against the client seed map +
// known world patches (broken bricks become passable, built walls block).
const _canStand = (x, y) => {
  const m = getMap(state.worldSeed || 42);
  if (!m || !m.tiles) return true;
  const me = state.me();
  const half = (((me && me.size) || 2) * TILE) / 2;
  const tx0 = Math.floor((x - half) / TILE), tx1 = Math.floor((x + half - 0.0001) / TILE);
  const ty0 = Math.floor((y - half) / TILE), ty1 = Math.floor((y + half - 0.0001) / TILE);
  const broken = state._brokenBricks, volBlocked = state._volBlocked;
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      if (tx < 0 || ty < 0 || tx >= m.tilesX || ty >= m.tilesY) continue;
      const idx = ty * m.tilesX + tx;
      if (volBlocked && volBlocked.has(idx)) return false;
      const v = m.tiles.get(idx) || 0;
      if (v === 1 && broken && broken.has(idx)) continue;
      if (v === 1 || v === 2) return false;
    }
  }
  return true;
};
const localPredictor = new LocalPredictor({ speed: PREDICT_SPEED_PX_S, canStand: _canStand });
let localPredictorActive = false;
let localInputSeq = 0;
let localLastFrameAt = 0;
state.localPredictor = localPredictor;
const _baseGetDisplayX = state.getDisplayX;
const _baseGetDisplayY = state.getDisplayY;
state.getDisplayX = (p) => {
  if (PREDICT_ON && localPredictorActive && p && p.id === state.myId && p.alive) {
    return localPredictor.getRenderPos(performance.now()).x;
  }
  return _baseGetDisplayX(p);
};
state.getDisplayY = (p) => {
  if (PREDICT_ON && localPredictorActive && p && p.id === state.myId && p.alive) {
    return localPredictor.getRenderPos(performance.now()).y;
  }
  return _baseGetDisplayY(p);
};

// v0.6 "Web Worker for client prediction" — main-thread host +
// NPC display cache. The Host owns the Worker (or runs inline if
// the browser doesn't have one). The pump below fires every render
// frame: it sends a batch of NPC items to the host, and on response
// populates `state._npcDisplay` (Map<playerId, {x, y, at}>).
//
// The local player deliberately bypasses the cache — `getDisplayX/Y`
// above stay the fast sync path for `state.me()`. This avoids any
// round-trip lag on the tank you control. The cache is read by
// `state.getNpcDisplayX/Y` (used by renderers that opt into the
// off-main-thread path).
const predictorHost = new PredictorHost({
  workerUrl: '/js/workers/predictor.worker.js',
  snapshotMs: SNAPSHOT_MS,
});
// Expose for diagnostics — the v0.6 perf gate reads this.
state.predictorHost = predictorHost;
// id → { x, y, at } — last prediction for each NPC player.
state._npcDisplay = new Map();
state._npcDisplayVersion = 0;
// One-time diagnostic so a tester can see whether the Worker
// actually took over. Silent in production (the host itself stays
// quiet on success).
if (typeof window !== 'undefined') {
  Promise.resolve().then(() => {
    const s = predictorHost.stats();
    // eslint-disable-next-line no-console
    console.info(`[v0.6] prediction ${s.fallback ? 'inline-fallback' : 'Worker'}` +
      ` (snapshotMs=${(1000/15).toFixed(2)})`);
  });
}

const input = new Input(canvas, { onToggle: () => sendInputNow(), onAmmo: () => sendInputNow() });
const net = new Net();
const hud = new HUD(state);
// v0.3.1-pre4 PERF: wire HUD→PERF overlay auto-show. When the
// sliding-window FPS dips below 25, the HUD calls this hook and
// we set `window.__msw_force_perf = true` so the PERF overlay
// (which normally requires ?debug=1) appears automatically. The
// user immediately sees the per-subsystem breakdown and can
// tell us which pass is slow on their machine.
hud.wireLowFps(() => {
  if (typeof window !== 'undefined') {
    window.__msw_force_perf = true;
    if (window.__msw_show_perf) window.__msw_show_perf();
  }
});
// v0.3.0-pre30: Pixi.js WebGL renderer for the world layer. The
// Canvas2D Renderer is kept around for one frame as a fallback in
// case Pixi init fails (e.g. WebGL not available in a sandbox). Both
// renderers take the same `state` object — the active one is
// whichever won the async init race. The Canvas2D path will be
// removed in v0.3.0-pre31 once Pixi is validated.
let renderer;
let pixiRenderer = null;
// TZ v11 F3: layered WebGL2 renderer (?renderer=gl2). Owns the canvas
// context, so no Canvas2D ctx and no Pixi in this mode.
let gl2Renderer = null;
let gl2Camera = null;
let gl2CanvasObj = null;
if (GL2_MODE) {
  gl2Camera = new Camera();
  gl2Camera.setWorldBounds(WORLD_W, WORLD_H);
  gl2Camera.worldScale = 0.5;
  renderer = gl2Camera;
  renderer.worldScale = 0.5;
  renderer.camera = gl2Camera;
  renderer.lastDraw = { total: 0 };
} else {
  renderer = new Renderer(ctx, state);
  pixiRenderer = new PixiRenderer();
  pixiRenderer.init(canvas).then(() => {
    // Pixi won. Replace the Canvas2D Renderer for future frames.
    renderer = pixiRenderer;
  }).catch((e) => {
    console.warn('[v0.3.0-pre30] Pixi init failed, falling back to Canvas2D:', e);
  });
}
const persistentPid = getOrCreatePid();
const reconnect = createReconnectController({ net, state, persistentPid, $ });

// ─── Canvas sizing ──────────────────────────────────────────────────
function resize() {
  // v0.3.0-pre28: cap DPR at 2 on mobile. Retina iPhones report
  // DPR=3 which would allocate 9× the pixel memory for a
  // 1080×1920 viewport (= ~74 MB just for the back buffer) and
  // halve the FPS. 2× is sharp enough on phones; only desktops
  // with hi-DPI displays benefit from >2×.
  const isCoarse = window.matchMedia('(pointer: coarse)').matches;
  const dprMax = isCoarse ? 1.5 : 2;
  const dpr = Math.min(window.devicePixelRatio || 1, dprMax);
  canvas.width = Math.floor(window.innerWidth * dpr);
  canvas.height = Math.floor(window.innerHeight * dpr);
  canvas.style.width = window.innerWidth + 'px';
  canvas.style.height = window.innerHeight + 'px';
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (gl2Renderer) gl2Renderer.resize(window.innerWidth, window.innerHeight, dpr);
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
  net.connect(location.host, { lite: GL2_MODE }).then(() => {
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
  localPredictorActive = false;
  localInputSeq = 0;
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
  const _snapT0 = performance.now();
  state.stats = msg.stats;
  state.players.clear();
  const now = performance.now();
  // v0.3.0-pre29: server-side timestamp for ring-buffer snapshot
  // interpolation. The server stamps every snapshot with its
  // Date.now() (ms since epoch) — not perf.now(), because perf.now()
  // is per-frame and resets on tab switches. We use msg.t as the
  // server clock and blend at `renderTimeMs = now - 100ms` (server
  // clock units). If the server omits `t` (legacy / JSON path), we
  // fall back to performance.now() at receive time so the old
  // `_prev` 1-step interpolation still works.
  const tServer = (typeof msg.t === 'number' && msg.t > 0)
    ? msg.t
    : now;
  // v0.3.0-pre29: ring-buffer snapshot interpolation. Each entity
  // (player / wall / bullet / worm / item) keeps a 4-sample ring
  // of (x, y, t) so the render loop can blend the two samples
  // straddling renderTimeMs. The pre23 single-step `_prev` is
  // kept as a fallback when msg.t is missing (server didn't
  // upgrade to the timestamped snapshot).
  // v0.3.0-pre23: sub-pixel interpolation (kept as a 1-step
  // fallback below for non-timestamped snapshots).
  for (const p of msg.players) {
    const existing = state.players.get(p.id);
    if (existing) {
      p._prev = { x: existing.x, y: existing.y, hp: existing.hp };
    } else {
      p._prev = { x: p.x, y: p.y, hp: p.hp, _initial: true };
    }
    // pre29: push the new sample into the ring buffer.
    if (typeof pushSample === 'function') {
      pushSample(p, p.x, p.y, tServer);
    }
    state.players.set(p.id, p);
  }
  state.lastSnapshotAt = now;
  // v0.3.0-pre29: clock-offset tracking. The server sends `msg.t`
  // (Date.now() when it built the snapshot). We compute the offset
  // between our perf clock and the server clock as
  //   server_now - client_now = msg.t - performance.now()
  // and store it in state.clockOffsetMs. The interpolator uses
  // this to read server-clock render time. Smoothed with an
  // exponential moving average so a single jittery packet doesn't
  // wobble the rendering.
  if (typeof msg.t === 'number' && msg.t > 0) {
    const measured = msg.t - now;
    if (state.clockOffsetMs == null) state.clockOffsetMs = measured;
    else state.clockOffsetMs = state.clockOffsetMs * 0.9 + measured * 0.1;
  }
  state.items = msg.items;
  state.walls = msg.walls;
  // v0.3.0-pre27: stash the previous (x, y) of each bullet on the
  // NEW bullet object so drawBullets can paint a motion trail from
  // (prevX, prevY) to (x, y). Bullets move fast (200-300 px/s); a
  // 15 Hz snapshot leaves a 16-20 px gap between successive positions,
  // which the trail fills. New bullets (not in the old list) get
  // _prevX/_prevY = current x/y so the first frame draws a zero-
  // length trail (no smear, just the bullet).
  // v0.3.0-pre27b: TRACER TRAIL. The pre27 _prevX/_prevY is just one
  // step back; that gave a 16-20 px tail which still vanished for
  // fast bullets. For a visible tracer, keep a 5-point rolling history
  // of positions. Each snapshot appends the OLD position to the head
  // of the new bullet's _trail array (cap at 5). drawBullets then
  // strokes a polyline through the trail with decreasing alpha,
  // giving a comet-like tail the player can follow across the
  // viewport. New bullets get a single-point trail (just the current
  // position) so the first frame doesn't smear from (0, 0).
  const oldBullets = state.bullets;
  const oldBulletById = new Map();
  for (const ob of oldBullets) oldBulletById.set(ob.id, ob);
  for (const nb of msg.bullets) {
    const ob = oldBulletById.get(nb.id);
    if (ob && Array.isArray(ob._trail)) {
      // Carry forward the old trail, then prepend the OLD position
      // (which is where the bullet was last snapshot) before the new
      // current position is drawn by the renderer. Cap at 5 points.
      const newTrail = [{ x: ob.x, y: ob.y }];
      for (let i = 0; i < ob._trail.length && newTrail.length < 5; i++) {
        newTrail.push(ob._trail[i]);
      }
      nb._trail = newTrail;
    } else {
      // New bullet: single-point trail (current pos). The renderer
      // sees a 1-point array and draws no tail.
      nb._trail = [{ x: nb.x, y: nb.y }];
    }
  }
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
  // TZ v11 F4: lite snapshot carries cell patches (broken bricks, built
  // buildings) for the layered gl2 world; forward them to the renderer.
  if (Array.isArray(msg.patches) && msg.patches.length > 0) {
    if (!state._brokenBricks) state._brokenBricks = new Set();
    if (!state._volBlocked) state._volBlocked = new Set();
    for (const c of msg.patches) {
      const idx = c.ty * Math.floor(WORLD_W / TILE) + c.tx;
      if (c.flat === 0) state._brokenBricks.add(idx);
      else if (c.flat && c.flat < 20) state._brokenBricks.delete(idx);
      if (c.vol !== undefined) { if (c.vol > 0) state._volBlocked.add(idx); else state._volBlocked.delete(idx); }
    }
    if (gl2Renderer) gl2Renderer.applyServerPatches(msg.patches);
    else {
      if (!state._pendingPatches) state._pendingPatches = [];
      for (const c of msg.patches) state._pendingPatches.push(c);
    }
  }
  const me = state.me();
  if (me && me.ammoType && me.ammoType !== input.ammoType) {
    input.ammoType = me.ammoType;
  }
  // TZ v10 M1: реконсиляция предикта по ack последнего обработанного seq.
  if (me && me.alive && PREDICT_ON) {
    if (!localPredictorActive) {
      localPredictor.reset(me.x, me.y);
      localPredictorActive = true;
    } else {
      const _rr = localPredictor.reconcile({ x: me.x, y: me.y, ackSeq: msg.ack });
      if (typeof window !== 'undefined') window.__msw_pred = _rr || { err: -1, snapped: false };
    }
  } else {
    localPredictorActive = false;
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
  // v0.6 perf: record snapshot processing time so the overlay
  // can see whether binary decode + state mutation is eating
  // the frame budget.
  if (PERF) {
    PERF.parts.snap = performance.now() - _snapT0;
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
function inputDirFromFlags(flags) {
  return {
    dx: ((flags & INPUT.RIGHT) ? 1 : 0) - ((flags & INPUT.LEFT) ? 1 : 0),
    dy: ((flags & INPUT.DOWN) ? 1 : 0) - ((flags & INPUT.UP) ? 1 : 0),
  };
}

// TZ v10 M1: каждый INPUT несёт монотонный seq; локальный предикт
// запоминает направление, чтобы переиграть неподтверждённые входы.
function sendInputFrame(flags, wx, wy) {
  const seq = ++localInputSeq;
  net.send({ op: OP.INPUT, f: flags, mx: wx, my: wy, b: input.buildMode, a: input.ammoType, seq });
  if (PREDICT_ON) localPredictor.onInput(seq, inputDirFromFlags(flags));
}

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
  sendInputFrame(flags, wx, wy);
  me.lastFlags = flags; me.lastMx = wx; me.lastMy = wy;
  me.lastAmmoType = input.ammoType;
}

function inputLoop() {
  const frameNow = performance.now();
  const frameDtMs = localLastFrameAt ? Math.min(100, frameNow - localLastFrameAt) : 0;
  localLastFrameAt = frameNow;
  const me = state.me();
  if (PREDICT_ON && localPredictorActive && me && me.alive) {
    localPredictor.step(frameDtMs, inputDirFromFlags(input.flags()), frameNow);
  }
  if (me && me.alive) {
    const flags = input.flags();
    const m = input.mouse();
    const wx = m.x / renderer.worldScale + renderer.camera.x;
    const wy = m.y / renderer.worldScale + renderer.camera.y;
    if (flags !== me.lastFlags || wx !== me.lastMx || wy !== me.lastMy
        || input.ammoType !== me.lastAmmoType) {
      sendInputFrame(flags, wx, wy);
      me.lastFlags = flags; me.lastMx = wx; me.lastMy = wy;
      me.lastAmmoType = input.ammoType;
    }
    if (flags & INPUT.FIRE) {
      // v0.3.0-pre27b: pass the current ammoType so the shot sound
      // gets a per-ammo timbre (uranium/plutonium/thorium/black).
      // The server's fire rate is 8 shots/sec, and SHOT_MIN_INTERVAL
      // is set to match, so the audio plays exactly once per shot
      // (no dropped shots from rate limiting) and the rhythm of
      // clicks matches the rate of fire 1:1.
      audio.playShot(input.ammoType);
      const now = performance.now() / 1000;
      if (now - _lastMuzzleAt >= MUZZLE_FLASH_MIN_INTERVAL) {
        _lastMuzzleAt = now;
        // Muzzle position: at the actual visible BARREL TIP, not just
        // past the hull edge. The barrel in public/js/tank.js is drawn
        //   ctx.fillRect(r * 0.5, -2.5, r * 1.05, 5)
        // (starts at r*0.5 from centre, length r*1.05), so the tip is at
        //   r * (0.5 + 1.05) = r * BARREL_TIP_FACTOR
        // from the tank centre. The legacy `halfSize + 6` formula put
        // the muzzle ~11 px inside the visible barrel for a scout
        // (r = 32 → tip = 49.6 vs muzzleR = 38). MUZZLE_GAP_PX adds a
        // tiny visual offset so the flash centre sits a couple of
        // pixels in front of the barrel — reads as "just fired".
        // v0.3.1-pre2: BARREL_TIP_FACTOR and MUZZLE_GAP_PX mirrored from
        // src/constants.js; server bullet spawn uses the same values
        // so the flash and the bullet come out of the same world coord.
        const halfSize = ((me.size || 2) * 32) / 2;
        const muzzleR = halfSize * BARREL_TIP_FACTOR + MUZZLE_GAP_PX;
        const mfx = (state.getDisplayX ? state.getDisplayX(me) : me.x);
        const mfy = (state.getDisplayY ? state.getDisplayY(me) : me.y);
        muzzleFlash(mfx + Math.cos(me.turret) * muzzleR, mfy + Math.sin(me.turret) * muzzleR, me.turret);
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
// v0.6 prediction pump. Fires every render frame. Builds a batch
// of every non-local player and posts it to the predictor host.
// The host's supersede-cancel logic keeps at most one in-flight
// batch; the response updates `state._npcDisplay` for the next
// render to read.
//
// This function is called BEFORE `renderer.draw()` so the cache
// is at most one frame stale — the render code reads
// `state.getNpcDisplayX/Y` and falls back to inline math on a
// cache miss.
let _predictorInFlight = false;
function pumpPredictor() {
  // Skip if a batch is already on the wire (the host will
  // supersede it). Skip if there are no NPCs. The local player
  // (`state.me()`) is intentionally excluded — its position is
  // served by the sync `getDisplayX/Y` to avoid round-trip lag.
  if (_predictorInFlight) return;
  const me = state.me();
  if (!state.lastSnapshotAt) return;   // no snapshot yet, nothing to lerp
  const items = [];
  const ids = [];
  const now = performance.now();
  for (const p of state.players.values()) {
    if (p === me) continue;
    if (!p._prev || p._prev._initial) continue;  // brand-new NPC, no prev yet
    if (typeof p.x !== 'number' || typeof p.y !== 'number') continue;
    if (typeof p._prev.x !== 'number' || typeof p._prev.y !== 'number') continue;
    items.push({
      prevX: p._prev.x, prevY: p._prev.y,
      currX: p.x, currY: p.y,
      snapshotAt: state.lastSnapshotAt,
      now,
    });
    ids.push(p.id);
  }
  if (items.length === 0) {
    // Nothing to do; clear the cache so renderers fall back to
    // inline math (which is fine for a single player too).
    if (state._npcDisplay.size > 0) {
      state._npcDisplay.clear();
      state._npcDisplayVersion++;
    }
    return;
  }
  _predictorInFlight = true;
  // Snapshot the current id set so the response handler can drop
  // stale entries (players that left between batch and response).
  const batchedIds = new Set(ids);
  predictorHost.batchPredict(items).then((results) => {
    _predictorInFlight = false;
    if (!results || results.length !== ids.length) return;
    // Drop entries for players that are no longer in the set.
    for (const cachedId of state._npcDisplay.keys()) {
      if (!batchedIds.has(cachedId)) state._npcDisplay.delete(cachedId);
    }
    for (let i = 0; i < ids.length; i++) {
      const r = results[i];
      if (r && isFinite(r.x) && isFinite(r.y)) {
        state._npcDisplay.set(ids[i], { x: r.x, y: r.y, at: performance.now() });
      }
    }
    state._npcDisplayVersion++;
  }).catch((err) => {
    _predictorInFlight = false;
    // The host's promise shouldn't reject on the render path
    // (timeouts and Worker errors are auto-resolved to sync
    // fallback). If it does, log and move on.
    // eslint-disable-next-line no-console
    try { console.warn('[v0.6] predictor batch failed:', err && err.message); } catch {}
  });
}

// NPC-position cache read. Renderers that want to offload the
// per-frame lerp to the Worker call this for non-local players;
// they get {x, y} from the cache or fall back to the inline
// `getDisplayX/Y` on a miss (which is the same arithmetic, just
// on the main thread). The local player should always use
// `getDisplayX/Y` directly to avoid any round-trip latency.
state.getNpcDisplayX = (p) => {
  if (!p) return 0;
  const c = state._npcDisplay.get(p.id);
  return c ? c.x : state.getDisplayX(p);
};
state.getNpcDisplayY = (p) => {
  if (!p) return 0;
  const c = state._npcDisplay.get(p.id);
  return c ? c.y : state.getDisplayY(p);
};

// ─── v0.6 perf-overlay (debug only; off unless ?debug=1 OR auto-shown
// when FPS dips below 25, see HUD.tickFps → wireLowFps hook above).
// Sliding-window FPS + per-render-pass ms breakdown so we can see
// which subsystem is the bottleneck (world, walls, tanks, bullets,
// worms, particles, build preview). Disabled by default to keep
// the prod bundle clean.
const PERF = (() => {
  const el = document.createElement('div');
  el.id = 'perf-overlay';
  el.style.cssText = 'position:fixed;top:8px;left:8px;background:rgba(0,0,0,0.78);color:#0f0;font:11px/1.3 monospace;padding:6px 8px;z-index:9999;pointer-events:none;white-space:pre;border-radius:4px;border:1px solid #333;min-width:380px;display:none';
  (document.body || document.documentElement).appendChild(el);
  const samples = [];
  let lastT = performance.now();
  const parts = { snap: 0, render: 0, predict: 0, idle: 0 };
  // Detailed per-render-pass buckets (filled by renderer.lastDraw)
  const subKeys = ['world','staticBricks','walls','mines','buildings','items','tanks','bullets','worms','dmgFloats','particles','buildPreview','bg'];
  function frame(p) {
    const now = performance.now();
    const dt = now - lastT;
    lastT = now;
    samples.push({ dt, parts: p });
    if (samples.length > 90) samples.shift();
    if (samples.length % 15 === 0) {
      const fps = 1000 / (samples.reduce((s, x) => s + x.dt, 0) / samples.length);
      const avg = (k) => samples.reduce((s, x) => s + (x.parts[k] || 0), 0) / samples.length;
      const max = (k) => samples.reduce((m, x) => Math.max(m, x.parts[k] || 0), 0);
      // Sub-bucket breakdown (mean over window, only show non-trivial)
      const subs = subKeys
        .map(k => [k, samples.reduce((s, x) => s + (x.parts.sub?.[k] || 0), 0) / samples.length])
        .filter(([, v]) => v > 0.1)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([k, v]) => `${k} ${v.toFixed(1)}`)
        .join('  ');
      el.textContent =
        `FPS ${fps.toFixed(1)}  budget ${(1000/60).toFixed(1)}ms/frame\n` +
        `  render: ${avg('render').toFixed(2)}ms (max ${max('render').toFixed(1)})\n` +
        `  snap  : ${avg('snap').toFixed(2)}ms (max ${max('snap').toFixed(1)})\n` +
        `  pred  : ${avg('predict').toFixed(2)}ms (max ${max('predict').toFixed(1)})\n` +
        `  idle  : ${avg('idle').toFixed(2)}ms (RAF gap)\n` +
        `  sub: ${subs}`;
    }
  }
  // Show/hide via the global hook. main.js wires this from the
  // HUD's wireLowFps callback so the overlay auto-appears on
  // low FPS. Returns false when ?debug=1 was the original gate
  // so the overlay stays visible only when explicitly requested.
  function show() { el.style.display = 'block'; }
  function hide() {
    // Only auto-hide when we were turned on by wireLowFps
    // (window.__msw_force_perf) — leave ?debug=1 users alone.
    if (typeof window !== 'undefined' && !window.__msw_force_perf) return;
    el.style.display = 'none';
  }
  if (typeof window !== 'undefined') {
    window.__msw_show_perf = show;
    window.__msw_hide_perf = hide;
    // Honour ?debug=1 by default.
    const params = new URLSearchParams(location.search);
    if (params.get('debug') === '1') show();
  }
  return { frame, parts };
})();

// TZ v11 F3: layered WebGL2 frame (static layers cached in atlas + dynamic batch).
let _gl2Dyn = new Float32Array(8 * 2048);
function gl2Frame() {
  const cssW = Math.max(1, window.innerWidth);
  const cssH = Math.max(1, window.innerHeight);
  const zoom = 0.5;
  if (!gl2Renderer) {
    try {
      gl2Renderer = new LayerRenderer(canvas, state.worldSeed || 42, getMap(state.worldSeed || 42));
      if (state._pendingPatches && state._pendingPatches.length) { gl2Renderer.applyServerPatches(state._pendingPatches); state._pendingPatches = null; }
      gl2Renderer.resize(cssW, cssH, Math.min(window.devicePixelRatio || 1, 2));
      renderer.gl2 = gl2Renderer;
      if (typeof window !== 'undefined') window.__msw_gl2 = gl2Renderer;
    } catch (e) {
      console.warn('[v11] LayerRenderer init failed:', e && e.message);
      if (typeof window !== 'undefined') window.__msw_gl2_err = (e && (e.stack || e.message)) || String(e);
      // WebGL2 unavailable → try the Canvas2D fallback on the same canvas.
      GL2_MODE = false;
      try {
        const ctx2 = canvas.getContext('2d', { alpha: false });
        if (ctx2) { renderer = new Renderer(ctx2, state); const dpr2 = Math.min(window.devicePixelRatio || 1, 2); canvas.width = Math.floor(cssW * dpr2); canvas.height = Math.floor(cssH * dpr2); }
      } catch (_) {}
      return;
    }
  }
  if (gl2Renderer.viewW !== cssW || gl2Renderer.viewH !== cssH) {
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    gl2Renderer.resize(cssW, cssH, Math.min(window.devicePixelRatio || 1, 2));
  }
  gl2Renderer.map = getMap(state.worldSeed || 42);
  const me = state.me();
  if (me) {
    let fx = me.x, fy = me.y;
    if (PREDICT_ON && localPredictorActive) {
      const rp = localPredictor.getRenderPos(performance.now());
      fx = rp.x; fy = rp.y;
    }
    gl2Camera.follow(fx, fy, cssW / zoom, cssH / zoom);
  }
  const camX = gl2Camera.x, camY = gl2Camera.y;
  // TZ v11 F5b: instant local aim + facing — turret points at the cursor in
  // the same frame (no 15 Hz server turret lag), body turns to the input dir.
  if (state.myId != null && state.players.has(state.myId)) {
    const mm = input.mouse();
    const wmx = mm.x / zoom + camX, wmy = mm.y / zoom + camY;
    const disp = localPredictorActive ? localPredictor.getRenderPos(performance.now()) : { x: me ? me.x : 0, y: me ? me.y : 0 };
    state._aimAngle = Math.atan2(wmy - disp.y, wmx - disp.x);
    const d = inputDirFromFlags(input.flags());
    if (d.dx || d.dy) state._localFacing = Math.atan2(d.dy, d.dx);
  }
  const rect = { x: camX, y: camY, w: cssW / zoom, h: cssH / zoom };
  const tilesX = Math.floor(WORLD_W / TILE), tilesY = Math.floor(WORLD_H / TILE);
  const chunks = gl2VisibleChunks(rect, tilesX, tilesY);
  const packed = gl2PackDynamic(state, rect, _gl2Dyn);
  _gl2Dyn = packed.data;
  const t0 = performance.now();
  gl2Renderer.render({ camX, camY, viewW: cssW, viewH: cssH, zoom, chunks, dynData: _gl2Dyn, dynCount: packed.count });
  const _ms = performance.now() - t0;
  renderer.lastDraw = { total: _ms, ch: chunks.length, si: gl2Renderer.instancesStatic | 0, di: gl2Renderer.instancesDynamic | 0 };
  if (typeof window !== 'undefined') {
    window.__msw_gl2_info = { camX: camX | 0, camY: camY | 0, chunks: chunks.length, si: gl2Renderer.instancesStatic | 0, di: gl2Renderer.instancesDynamic | 0, me: me ? { x: me.x | 0, y: me.y | 0 } : null };
    if (typeof window.__msw_gl2_debug === 'undefined') window.__msw_gl2_debug = /[?&]debug=1/.test(location.search);
    if (window.__msw_gl2_debug) {
      let dbg = document.getElementById('gl2dbg');
      if (!dbg) { dbg = document.createElement('div'); dbg.id = 'gl2dbg'; dbg.style.cssText = 'position:fixed;left:4px;top:110px;z-index:99999;color:#0f0;font:11px monospace;background:rgba(0,0,0,.6);padding:2px;pointer-events:none;white-space:pre'; document.body.appendChild(dbg); }
      dbg.textContent = 'cam ' + (camX | 0) + ',' + (camY | 0) + ' ch ' + chunks.length + ' si ' + (gl2Renderer.instancesStatic | 0) + ' di ' + (gl2Renderer.instancesDynamic | 0) + ' me ' + (me ? ((me.x | 0) + ',' + (me.y | 0)) : '-') + ' cw ' + canvas.width + 'x' + canvas.height + ' iw ' + window.innerWidth + 'x' + window.innerHeight;
    }
  }
}

function renderLoop() {
  const t0 = performance.now();
  pumpPredictor();
  const t1 = performance.now();
  // v0.3.0-pre30: Pixi renderer (preferred) or Canvas2D fallback.
  // Pixi's ticker runs on its own RAF, so we only need to call
  // `sync(state)` here — Pixi draws automatically. The Canvas2D
  // path uses `draw()` for everything.
  if (GL2_MODE) {
    gl2Frame();
  } else if (renderer === pixiRenderer) {
    // Push the latest snapshot into the sprite pools. The pre-
    // rendered static map sprite is rebuilt lazily from
    // `state.staticMapCanvas` once the first snapshot arrives.
    if (state.worldSeed != null) {
      // Make sure the static-map sprite reflects the current world.
      // buildLocalMap() is cached in world.js so this is O(1) after
      // the first frame.
      const cv = window.__buildLocalMapForPixi?.(state.worldSeed);
      if (cv) state.staticMapCanvas = cv;
    }
    renderer.sync(state);
  } else {
    renderer.draw();
  }
  const t2 = performance.now();
  // v0.3.1-pre4 PERF: HUD FPS counter + auto-show perf overlay.
  // The FPS readout lives in the top-right corner and is always
  // visible (cheap — one textContent write per 500 ms). The perf
  // overlay (per-subsystem breakdown) auto-shows when FPS drops
  // below 25 so the player can see exactly which subsystem is
  // the bottleneck without having to remember a URL flag.
  hud.tickFps();
  if (PERF) {
    // Compose a flat snapshot of the per-pass deltas for this frame.
    const sub = {};
    if (renderer.lastDraw) {
      for (const k of Object.keys(renderer.lastDraw)) {
        if (k !== 'total' && k !== '_last') sub[k] = renderer.lastDraw[k];
      }
    }
    PERF.frame({
      render: renderer.lastDraw?.total ?? (t2 - t1),
      predict: t1 - t0,
      snap: PERF.parts.snap,
      idle: 0,
      sub,
    });
  }
  requestAnimationFrame(renderLoop);
}
requestAnimationFrame(renderLoop);

// v0.3.0-pre28: Screen Wake Lock — keep the phone screen on while
// the game is visible. Without this, the OS dims + locks the
// screen after the user's typical idle timeout (30-120 s on iOS,
// 30 s on Android) and breaks gameplay. Re-acquired on visibility
// change (the lock is auto-released when the tab/page goes to
// background). The API is gated by `navigator.wakeLock` so desktop
// browsers without the API simply skip it.
let wakeLock = null;
async function acquireWakeLock() {
  if (!('wakeLock' in navigator)) return;
  if (wakeLock) return;  // already held
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch (e) {
    // Permission denied or no user gesture yet — silently skip.
    // Browser will re-prompt on the next user interaction if needed.
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') acquireWakeLock();
});
window.addEventListener('pointerdown', acquireWakeLock, { once: true });
window.addEventListener('keydown',     acquireWakeLock, { once: true });
// v0.3.0-pre28c: orientation lock removed. Player rotates manually.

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
    const wsUrl = `${proto}://${location.host}/ws?island=${encodeURIComponent(newTarget)}${GL2_MODE ? '&lite=1' : ''}`;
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
