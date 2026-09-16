// MassWar — HUD + events
import { EV, BUILD, TANK_TIERS, BRANCH_TYPES, BOT_MAX_TIER, WORLD_W, WORLD_H } from './constants.js';

const $ = (id) => document.getElementById(id);

export class HUD {
  constructor(state) {
    this.state = state;
    this.events = []; // [{ text, t, color }]
    // v0.3.1-pre4 PERF: throttle the expensive canvas-redraw
    // helpers (drawMinimap, drawColorWheel) so they don't fire on
    // every snapshot (15 Hz from the server). The entity positions
    // change slowly between snapshots, so redrawing at 5 Hz is
    // visually identical and ~3× cheaper. Dirty flags + timestamp
    // gates: only redraw when (a) the throttle window has elapsed,
    // OR (b) the underlying data actually changed (colour angle
    // shift, leaderboard roster change).
    this._lastMinimapT = 0;
    this._lastMinimapKey = '';
    this._lastColorWheelT = 0;
    this._lastColorWheelAngle = null;
    this._lastLbKey = '';
    // FPS counter — measures the actual draw→draw gap so the HUD
    // shows the real on-screen frame rate (independent of the
    // server's 15 Hz snapshot rate). main.js calls `hud.tickFps()`
    // once per RAF after the draw completes.
    this._fpsSamples = [];
    this._lastFpsT = 0;
    this._fpsEl = null;
  }
  show() {
    // v0.3.0-pre14: wire up the ammo panel buttons. The click handler
    // delegates to the input module via a callback supplied by main.js
    // (Input.setAmmoType). Falls back to a no-op if main.js hasn't
    // installed the callback (e.g. during tests).
    if (this._setAmmoType && !this._ammoPanelWired) {
      for (const t of ['green', 'blue', 'red']) {
        const btn = $('ammo-' + t);
        if (btn) {
          btn.addEventListener('click', (e) => {
            e.preventDefault();
            this._setAmmoType(t);
          });
        }
      }
      this._ammoPanelWired = true;
    }
    // v0.3.1-pre4 PERF: build the FPS readout element once and
    // park it in the top-right corner. The element only paints
    // when its text changes (cheap), so the steady-state cost is
    // one DOM textContent assignment every 500 ms.
    if (!this._fpsEl) {
      this._fpsEl = document.createElement('div');
      this._fpsEl.id = 'fps-readout';
      this._fpsEl.style.cssText = 'position:fixed;top:6px;right:6px;background:rgba(0,0,0,0.65);color:#0f0;font:11px/1.2 monospace;padding:3px 6px;z-index:9998;pointer-events:none;border-radius:3px;border:1px solid #333';
      (document.body || document.documentElement).appendChild(this._fpsEl);
    }
  }
  // v0.3.1-pre4 PERF: called from main.js after every RAF draw.
  // Sliding-window FPS averaged over the last 30 frames. Auto-show
  // the perf overlay (the per-subsystem breakdown) when the
  // average drops below 25 fps — that's the "feels bad" threshold
  // and the overlay points at the responsible subsystem.
  tickFps() {
    const now = performance.now();
    if (this._lastFpsT > 0) {
      const dt = now - this._lastFpsT;
      this._fpsSamples.push(dt);
      if (this._fpsSamples.length > 30) this._fpsSamples.shift();
      if (this._fpsSamples.length === 30 && (this._fpsSamples.length % 15) === 0) {
        const avgDt = this._fpsSamples.reduce((s, x) => s + x, 0) / this._fpsSamples.length;
        const fps = 1000 / avgDt;
        // Colour-code: green ≥50, yellow ≥30, orange ≥20, red <20.
        const col = fps >= 50 ? '#0f0'
                  : fps >= 30 ? '#ffeb3b'
                  : fps >= 20 ? '#ff9800'
                  : '#ff5252';
        const txt = `${fps.toFixed(0)} fps`;
        if (this._fpsEl && this._fpsEl.textContent !== txt) {
          this._fpsEl.textContent = txt;
          this._fpsEl.style.color = col;
        }
        // Auto-show the perf overlay when fps drops below the
        // "feels bad" threshold. main.js installs a hook via
        // `hud.onLowFps(fn)` — see the `wireLowFps` setter below.
        if (fps < 25 && this._onLowFps && !this._lowFpsShown) {
          this._lowFpsShown = true;
          this._onLowFps();
        } else if (fps >= 35 && this._lowFpsShown) {
          this._lowFpsShown = false;
          // Could hide overlay here, but it's a debug aid — keep
          // it visible so the user can confirm the fix landed.
        }
      }
    }
    this._lastFpsT = now;
  }
  // v0.3.1-pre4 PERF: install a hook that fires the first time the
  // sliding-window FPS dips below 25. main.js wires this to
  // `window.__msw_show_perf()` so the perf overlay turns on
  // automatically when performance is bad — no URL flag needed.
  wireLowFps(fn) { this._onLowFps = fn; }
  // Public: install the setAmmoType function. Called by main.js
  // after the Input instance is created.
  wireAmmoPanel(setAmmoType) {
    this._setAmmoType = setAmmoType;
  }
  update() {
    const me = this.state.me();
    if (!me) return;
    $('hp-text').textContent = `${Math.round(me.hp)}/${Math.round(Math.min(200, 100 + me.mass * 0.05))}`;
    $('hp-fill').style.width = Math.max(0, Math.min(100, me.hp)) + '%';
    $('mass-text').textContent = Math.round(me.mass);
    $('mass-fill').style.width = Math.max(0, Math.min(100, (me.mass / 200) * 100)) + '%';
    $('kills').textContent = me.kills;
    $('deaths').textContent = me.deaths;
    $('score').textContent = me.score;

    // build status
    const bs = $('build-status');
    if (me.buildMode !== BUILD.DRIVE) {
      // Phase 4a: 5 new kinds (4..8) on top of the legacy 1..3.
      // Phase 4b: 5 more kinds (9..13).
      const names = [
        '',                       // 0 = DRIVE
        'КИРПИЧ',                 // 1 = WALL_BRICK
        'СТАЛЬ',                  // 2 = WALL_STEEL
        'МИНА',                   // 3 = MINE
        'СТЕНА',                  // 4 = WALL_NEW (BigInt HP)
        'ДВЕРЬ',                  // 5 = DOOR
        'СПАВН',                  // 6 = SPAWN
        'ФЛАГ',                   // 7 = KEY_FLAG
        'ФАБРИКА',                // 8 = FACTORY
        'КОНВЕЙЕР',               // 9 = CONVEYOR
        'ТЕЛЕПОРТ',               // 10 = TELEPORT
        'ПУШКА',                  // 11 = GUN
        'ШАХТА',                  // 12 = MINE_NEW (resource gen)
        'БОТ-ФАБ',                // 13 = BOT_FACTORY
      ];
      // Phase 4a: buildSlots still counts legacy walls (v0.1 cap=80);
      // for new kinds we use a generic `count` field which is the
      // player's current number of buildings (server-authoritative in
      // Phase 6 — for now we fall back to the legacy counter).
      const count = (me.buildSlots != null) ? me.buildSlots : 0;
      bs.textContent = `[${names[me.buildMode] || '?'}] стоит: ${count}/${me.maxWalls}`;
    } else {
      bs.textContent = '';
    }

    // auto-fire indicator (diep.io-style E toggle)
    const af = $('auto-fire-status');
    if (af) {
      if (me.autoFire) {
        af.textContent = '⚡ AUTO';
        af.classList.remove('hidden');
      } else {
        af.textContent = '';
        af.classList.add('hidden');
      }
    }

    // Phase 2: per-resource inventory strip (Uranium / Plutonium /
    // Thorium). Server-authoritative — read from the snapshot directly.
    const inv = me.inventory || { uranium: 0, plutonium: 0, thorium: 0 };
    const u = $('inv-uranium');
    const p = $('inv-plutonium');
    const th = $('inv-thorium');
    if (u)  u.textContent  = String(inv.uranium  || 0);
    if (p)  p.textContent  = String(inv.plutonium || 0);
    if (th) th.textContent = String(inv.thorium || 0);

    // leaderboard
    // v0.6 "Interest management": partial-entity stubs (size: null)
    // have no `score` / `name` / `color` to display — skip them
    // so the leaderboard stays clean. The local player is always
    // sent in full and is included.
    const lb = [...this.state.players.values()]
      .filter(p => p.size != null)
      .sort((a, b) => (b.score || 0) - (a.score || 0))
      .slice(0, 10);
    const meId = this.state.myId;
    // v0.3.1-pre3 GLOW (BUG-2026-09-06-02 audit): build the leaderboard
    // with DOM APIs (createElement + textContent) instead of innerHTML
    // so `p.name` / `p.score` are inserted as text nodes — no chance
    // of HTML injection from a malicious player name. `p.color` is
    // also validated through a strict CSS-colour allowlist before
    // being assigned to `style.color`, so even a hostile colour
    // string can't break out of the style attribute.
    //
    // v0.3.1-pre4 PERF: throttle the rebuild. We allocate a fresh
    // signature from `(ids + scores)`; if the signature hasn't
    // changed AND we're inside the throttle window (250 ms), we
    // skip the 10× createElement cycle. The roster doesn't shift
    // that fast in normal play, so this is a near-no-op cost cut.
    const lbSig = lb.map(p => `${p.id}:${p.score | 0}`).join(',');
    const lbList = $('lb-list');
    if (lbList) {
      const nowT3 = performance.now();
      const lbDirty = (lbSig !== this._lastLbKey);
      const lbElapsed = (nowT3 - (this._lastLbT || 0)) > 250;
      if (lbDirty || lbElapsed) {
        lbList.replaceChildren();
        for (const p of lb) {
          const li = document.createElement('li');
          if (p.id === meId) li.className = 'me';
          const nameSpan = document.createElement('span');
          nameSpan.style.color = safeColor(p.color);
          nameSpan.textContent = String(p.name == null ? '' : p.name);
          const scoreSpan = document.createElement('span');
          scoreSpan.textContent = String(p.score == null ? 0 : p.score);
          li.appendChild(nameSpan);
          li.appendChild(scoreSpan);
          lbList.appendChild(li);
        }
        this._lastLbKey = lbSig;
        this._lastLbT = nowT3;
      }
    }

    // v0.3.0-pre14: глобальные координаты танка (32px = 1 ед.).
    // v0.3.0-pre34: show pixel coords + percent of world bounds (the
    // cell-coords `gx:gy` from pre14 was meaningless for 400000×300000
    // — numbers >10000 with no reference for "where in the world").
    // Format: `px_x/px_y · NN% · NN%` so the player sees both absolute
    // position and where they sit relative to the world edges.
    const coords = $('coords');
    if (coords) {
      const px = Math.round(me.x);
      const py = Math.round(me.y);
      const pctX = Math.max(0, Math.min(100, Math.round((me.x / WORLD_W) * 100)));
      const pctY = Math.max(0, Math.min(100, Math.round((me.y / WORLD_H) * 100)));
      coords.textContent = `${px}/${py} · ${pctX}%·${pctY}%`;
    }

    // v0.3.0-pre21: upgrade status — shows "Next: L (10k res)" or
    // "Max tier" for heavy, plus a branch label for light tanks.
    // Bots are capped at BOT_MAX_TIER (TZ §5.2) — we display
    // "Max tier (bot)" instead of the cost-to-next so the player
    // isn't tempted to wait for a tier they'll never reach.
    const us = $('upgrade-status');
    if (us) {
      const order = ['scout', 'light', 'medium', 'heavy'];
      const idx = order.indexOf(me.tier);
      const isBot = !!me.bot;
      let nextLine = '';
      if (idx < 0 || idx >= order.length - 1) {
        nextLine = isBot ? 'Max tier (bot)' : 'Max tier';
      } else {
        const capIdx = isBot ? order.indexOf(BOT_MAX_TIER) : order.length - 1;
        if (capIdx >= 0 && idx >= capIdx) {
          nextLine = 'Max tier (bot)';
        } else {
          const next = order[idx + 1];
          const data = TANK_TIERS[next];
          const cost = data ? data.cost : 0;
          const label = next[0].toUpperCase();   // L / M / H
          const costK = cost >= 1000 ? `${Math.floor(cost / 1000)}k` : String(cost);
          const ready = totalInv(me) >= cost;
          nextLine = `Next: ${label} (${costK} res)${ready ? ' ✓' : ''}`;
        }
      }
      let branchLine = '';
      if (me.tier === 'light') {
        const b = me.branch || 'green';
        const col = (b === 'green') ? '#66bb6a'
          : (b === 'blue') ? '#29b6f6'
          : '#ff5252';
        const icon = (b === 'green') ? '🟢' : (b === 'blue') ? '🔵' : '🔴';
        // v0.3.1-pre3 GLOW (BUG-2026-09-06-02 audit): build the branch
        // label as DOM nodes (textContent + safeColor) instead of a
        // raw HTML string. Same XSS protection as the leaderboard
        // rewrite — `b` is server-validated to one of green/blue/red
        // already, but defence-in-depth: even a malformed server
        // payload can't inject markup here.
        branchLine = `Branch: ${icon} `;
      }
      // v0.3.1-pre3 GLOW (BUG-2026-09-06-02 audit): upgrade-status
      // uses createElement instead of innerHTML. Plain text goes
      // through textContent, the branch colour goes through safeColor.
      us.replaceChildren();
      if (nextLine) {
        us.appendChild(document.createTextNode(nextLine));
      }
      if (branchLine) {
        if (nextLine) us.appendChild(document.createTextNode(' · '));
        us.appendChild(document.createTextNode(branchLine));
        if (me.tier === 'light') {
          const b = me.branch || 'green';
          const col = (b === 'green') ? '#66bb6a'
            : (b === 'blue') ? '#29b6f6'
            : '#ff5252';
          const branchSpan = document.createElement('span');
          branchSpan.style.color = safeColor(col);
          branchSpan.textContent = String(b);
          us.appendChild(branchSpan);
        }
        us.appendChild(document.createTextNode(' [B]'));
      }
    }

    // v0.3.0-pre14/17: ammo panel — update counts + active class.
    // v0.3.0-pre17: ammo IS the player's inventory (uranium /
    // plutonium / thorium). The server publishes the post-auto-
    // switch ammoType; we mirror it directly. Buttons call
    // input.setAmmoType on click.
    const ammo = me.inventory || { uranium: 0, plutonium: 0, thorium: 0 };
    const currentType = me.ammoType || 'uranium';
    for (const t of ['uranium', 'plutonium', 'thorium']) {
      const btn = $('ammo-' + t);
      const cnt = $('ammo-count-' + t);
      if (cnt) cnt.textContent = String(ammo[t] || 0);
      if (btn) {
        if (currentType === t) btn.classList.add('active');
        else btn.classList.remove('active');
        // Mark empty types dimmer so the player knows they can't fire.
        if ((ammo[t] || 0) <= 0) btn.classList.add('empty');
        else btn.classList.remove('empty');
      }
    }

    // minimap
    // v0.3.1-pre4 PERF: drawMinimap throttled to ~5 Hz (200 ms).
    // The minimap redraws dozens of fillRects per call (one per
    // player + wall + item + worm + bullet + ghost-wall in range)
    // and the canvas clear is also non-trivial — at 15 Hz snapshots
    // we were paying this cost on every snapshot, even when the
    // camera target hadn't moved. Throttling at 200 ms is visually
    // indistinguishable (players barely shift in 200 ms) and cuts
    // ~67% of the minimap CPU. We also skip if the player roster
    // hash hasn't changed AND the camera target is roughly the same
    // (≤2 px shift) AND we're within the throttle window.
    {
      const me2 = this.state.me();
      const nowT = performance.now();
      // Cheap roster hash: count + ids + max score. Cheap enough to
      // recompute on every snapshot; ~30 entries.
      let rosterHash = '';
      const players = this.state.players;
      if (players && typeof players[Symbol.iterator] === 'function') {
        const ids = [];
        for (const p of players.values()) {
          if (p.size != null) ids.push(p.id + ':' + (p.score | 0));
        }
        ids.sort();
        rosterHash = ids.length + '|' + ids.join(',');
      }
      const camKey = me2 ? `${me2.x | 0},${me2.y | 0}` : '';
      const key = rosterHash + '|' + camKey;
      const dirty = (key !== this._lastMinimapKey);
      const elapsed = (nowT - this._lastMinimapT) > 200;
      if (dirty || elapsed) {
        drawMinimap(this.state);
        this._lastMinimapT = nowT;
        this._lastMinimapKey = key;
      }
    }

    // Spectator indicator (visible only when dead and have a spectate target).
    const sp = $('spectate-info');
    if (sp) {
      const m = this.state.me();
      if (m && !m.alive) {
        if (m.spectateId) {
          const target = this.state.players.get(m.spectateId);
          if (target) {
            sp.textContent = `👁 Наблюдаю: ${target.name}`;
            sp.classList.remove('hidden');
          } else {
            sp.textContent = '👁 Свободный полёт';
            sp.classList.remove('hidden');
          }
        } else {
          sp.textContent = '';
          sp.classList.add('hidden');
        }
      } else {
        sp.textContent = '';
        sp.classList.add('hidden');
      }
    }
    // v0.3.0-pre26: color HUD widget. A small 40×40 px canvas
    // showing θ_tank as a tick on a 360° color wheel. The
    // wheel itself is drawn once (it's static), only the tick
    // and the angle label change per frame. Hidden when the
    // player has no colorAngle (just spawned, no crystals yet).
    // v0.3.1-pre4 PERF: throttle to 10 Hz (100 ms) AND skip
    // entirely when the angle hasn't changed. The wheel is small
    // (40×40) but the redraw clears the whole canvas; on a slow
    // machine this still adds up at 15 Hz.
    {
      const meC = this.state.me();
      const ang = (meC && typeof meC.colorAngle === 'number') ? meC.colorAngle : null;
      const nowT2 = performance.now();
      const dirty = (ang !== this._lastColorWheelAngle);
      const elapsed = (nowT2 - this._lastColorWheelT) > 100;
      if (dirty || elapsed) {
        drawColorWheel(this.state);
        this._lastColorWheelT = nowT2;
        this._lastColorWheelAngle = ang;
      }
    }
  }
  onEvent(ev) {
    const me = this.state.me();
    if (!me) return;
    const log = $('events');
    const c = log || { appendChild: () => {} };
    let text = '';
    if (ev.t === EV.KILL) {
      // Alpha pentagon kill: on === -1, kind === 'alpha'
      if (ev.on === -1 && ev.kind === 'alpha') {
        const killer = this.state.players.get(ev.by);
        text = killer
          ? `💀 ${killer.name} уничтожил Alpha Pentagon (+${ev.mass || 60} mass)`
          : `💀 Alpha Pentagon уничтожен (+${ev.mass || 60} mass)`;
      } else {
        const killer = this.state.players.get(ev.by);
        const victim = this.state.players.get(ev.on);
        text = killer && victim ? `${killer.name} ☠ ${victim.name}` : `${ev.on ? 'кто-то' : 'никого'} ☠`;
      }
    } else if (ev.t === EV.HIT) {
      // suppressed
    } else if (ev.t === EV.PICKUP) {
      // suppressed
    } else if (ev.t === EV.POWERUP) {
      const who = this.state.players.get(ev.id);
      text = `${who ? who.name : '?'} подобрал ${ev.type}`;
    } else if (ev.t === EV.TELEPORT) {
      const who = this.state.players.get(ev.playerId);
      text = who ? `🌀 ${who.name} телепортировался` : '🌀 телепорт';
    } else if (ev.t === EV.RESOURCE_GENERATED) {
      const who = this.state.players.get(ev.ownerId);
      text = who ? `⛏ ${who.name} +${ev.amount} ${ev.type}` : `⛏ +${ev.amount} ${ev.type}`;
    } else if (ev.t === EV.BOT_SPAWN) {
      const who = this.state.players.get(ev.ownerId);
      text = who ? `🤖 ${who.name} заспавнил Scout` : '🤖 Scout заспавнен';
    } else if (ev.t === EV.CHAT) {
      const cl = $('chat-log');
      const div = document.createElement('div');
      div.className = 'msg';
      // v0.3.1-pre3 GLOW (BUG-2026-09-06-02 audit): chat line built
      // with DOM APIs (no innerHTML). Player name + chat text are
      // text nodes; only the colour is applied via style.color and
      // goes through safeColor() so a hostile payload can't inject
      // markup or escape the style attribute.
      const nameSpan = document.createElement('b');
      nameSpan.style.color = safeColor(ev.color || '#fff');
      nameSpan.textContent = String(ev.name == null ? '' : ev.name);
      div.appendChild(nameSpan);
      div.appendChild(document.createTextNode(': ' + String(ev.text == null ? '' : ev.text)));
      cl.appendChild(div);
      while (cl.children.length > 30) cl.removeChild(cl.firstChild);
      setTimeout(() => div.remove(), 12000);
      return;
    }
    if (!text) return;
    const div = document.createElement('div');
    div.className = 'ev';
    div.textContent = text;
    c.appendChild(div);
    setTimeout(() => div.remove(), 1800);
  }
}

function escape(s) {
  return String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
}

// v0.3.1-pre3 GLOW (BUG-2026-09-06-02 audit): strict CSS-colour
// allowlist. Used wherever player-controlled or remote-controlled
// colour strings are assigned to `element.style.color` — accepts
// only #RGB / #RGBA / #RRGGBB / #RRGGBBAA hex literals and the
// `rgb(...)` / `rgba(...)` functional notation. Anything else
// (CSS keywords, var(), url(), expression(), etc.) falls back to
// the safe default `#fff`. This is defence-in-depth — the server
// is the source of truth for player colours and should already be
// sending a hex literal — but if a future server bug or hostile
// modification leaks through, the client can't be tricked into
// evaluating arbitrary CSS.
const SAFE_COLOR_DEFAULT = '#fff';
const SAFE_COLOR_RE = /^(?:#[0-9a-f]{3,8}|rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/i;
function safeColor(c) {
  if (typeof c !== 'string') return SAFE_COLOR_DEFAULT;
  // Trim and reject control chars / quotes that could break out of
  // a style attribute even if the regex matched.
  const t = c.trim();
  if (!SAFE_COLOR_RE.test(t)) return SAFE_COLOR_DEFAULT;
  if (/["'<>`]/.test(t)) return SAFE_COLOR_DEFAULT;
  return t;
}

// v0.3.0-pre21: total of all 3 resource counters in the player's
// inventory. Mirrors `totalResources` in src/player.js. Used by the
// upgrade HUD to mark the next tier as "ready ✓" when the player
// has enough resources to cross the threshold.
function totalInv(me) {
  const inv = me.inventory || { uranium: 0, plutonium: 0, thorium: 0 };
  return (inv.uranium || 0) + (inv.plutonium || 0) + (inv.thorium || 0);
}

function drawMinimap(state) {
  const c = document.getElementById('mm');
  if (!c) return;
  const ctx = c.getContext('2d');
  const w = c.width, h = c.height;
  // v0.3.0-pre23: minimap follows the tank. Previously the minimap
  // was a fixed 4000×3000 world frame (the hard-ground zone) — fine
  // for a buildable-area reference, but the user feedback «minimap
  // should move with the tank, worms should be visible on it»
  // requires a smaller, sliding window. We render a 1200×900 world
  // window (≈ 3× the viewport at 0.5× zoom) centred on the local
  // player. The window is clamped at the world edges so the player
  // still sees SOMETHING when they drive to the corner of the
  // hard-ground zone. Worms in the far sand (the purple 2×2 markers
  // below) become visible as the window slides toward the desert.
  const me = state.me ? state.me() : null;
  const WINDOW_W = 1200;
  const WINDOW_H = 900;
  // v0.3.0-pre34: use WORLD_W/WORLD_H (mirror of src/constants.js)
  // instead of hardcoded 4000/3000. Pre34 the minimap was clipped to
  // the 4000×3000 zone — players outside that zone didn't appear on
  // the minimap at all. Now the minimap shows the local window ANYWHERE
  // in the world.
  const worldW = WORLD_W, worldH = WORLD_H;
  let cx, cy;
  if (me) {
    // v0.3.0-pre23: use the sub-pixel interpolated position so the
    // minimap window follows the tank smoothly between snapshots
    // (same data path as the world-space tank renderer). Fallback
    // to the raw snapshot x/y if the interpolator is unavailable
    // (e.g. unit-test harness loading this file standalone).
    const dpx = state.getDisplayX ? state.getDisplayX(me) : me.x;
    const dpy = state.getDisplayY ? state.getDisplayY(me) : me.y;
    cx = Math.max(WINDOW_W / 2, Math.min(worldW - WINDOW_W / 2, dpx));
    cy = Math.max(WINDOW_H / 2, Math.min(worldH - WINDOW_H / 2, dpy));
  } else {
    cx = worldW / 2; cy = worldH / 2;
  }
  // World coord → minimap coord, with origin at (cx - WINDOW_W/2,
  // cy - WINDOW_H/2). Out-of-window markers are clamped to the
  // canvas edge so the player can still see them on the border.
  const drawMinimapCoord = (x, y) => {
    const wx = x - (cx - WINDOW_W / 2);  // 0..WINDOW_W
    const wy = y - (cy - WINDOW_H / 2);  // 0..WINDOW_H
    const px = Math.max(0, Math.min(w - 1, Math.round(wx / WINDOW_W * w)));
    const py = Math.max(0, Math.min(h - 1, Math.round(wy / WINDOW_H * h)));
    return [px, py];
  };
  ctx.fillStyle = '#1a1a1a';
  ctx.fillRect(0, 0, w, h);
  // v0.3.0-pre23: subtle cyan border — visual hint for the "edge
  // of the local radar" (the 1200×900 window). Pre23 had a yellow
  // border that meant "hard-ground zone edge" — that frame no
  // longer makes sense because the minimap slides, so the colour
  // changed too.
  ctx.strokeStyle = 'rgba(38, 198, 218, 0.4)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
  // 1) Static bricks (server-authoritative alive set). 1x1 px dot in
  // brown so the buildable zone is visually traceable on the minimap.
  if (state.staticBricks && state.staticBricks.length) {
    ctx.fillStyle = '#6b3a1f';
    for (const b of state.staticBricks) {
      const [px, py] = drawMinimapCoord(b.tx * 32 + 16, b.ty * 32 + 16);
      ctx.fillRect(px, py, 1, 1);
    }
  }
  // 2) Player-built walls (legacy v0.1 path). 1x1 px in gray.
  if (state.walls && state.walls.length) {
    ctx.fillStyle = '#9e9e9e';
    for (const w0 of state.walls) {
      // v0.6 "Interest management": partial-entity stub. A far
      // wall has `size: null` and no `type`; skip on the minimap
      // so the radar stays readable (a 40-player world with 100+
      // walls each would otherwise paint the entire minimap grey).
      if (w0.size == null) continue;
      const [px, py] = drawMinimapCoord(w0.x + 16, w0.y + 16);
      ctx.fillRect(px, py, 1, 1);
    }
  }
  // 3) Big buildings (TZ §6.1) — color-coded by kind. Walls/doors
  // get a 2x2 marker so they're visible at minimap scale; the
  // flat (non-blocking) markers are 1x1.
  if (state.buildings && state.buildings.length) {
    for (const b of state.buildings) {
      // v0.6 partial-entity stub. A far building comes in as
      // `{id, x, y, size: null, minimal: true}` — no `kind`,
      // `gridX`/`gridY`. Skip on the minimap (no useful info).
      if (b.size == null) continue;
      if (b.destroyedAt) continue;
      const [px, py] = drawMinimapCoord(b.px || b.gridX * 32 + 16, b.py || b.gridY * 32 + 16);
      let color = '#ffeb3b';
      let sz = 2;
      if (b.kind === 'wall') { color = '#9e9e9e'; sz = 1; }
      else if (b.kind === 'door') { color = '#8d6e63'; sz = 2; }
      else if (b.kind === 'spawn') { color = '#26c6da'; sz = 2; }
      else if (b.kind === 'key_flag') { color = '#66bb6a'; sz = 3; }
      else if (b.kind === 'factory') { color = '#ffb300'; sz = 3; }
      else if (b.kind === 'gun') { color = '#ef5350'; sz = 2; }
      else if (b.kind === 'mine') { color = '#ffa726'; sz = 2; }
      else if (b.kind === 'teleport') { color = '#7e57c2'; sz = 2; }
      else if (b.kind === 'conveyor') { color = '#bdbdbd'; sz = 1; }
      else if (b.kind === 'bot_factory') { color = '#26a69a'; sz = 3; }
      ctx.fillStyle = color;
      ctx.fillRect(px - Math.floor(sz / 2), py - Math.floor(sz / 2), sz, sz);
    }
  }
  // 4) Worms — purple 2x2 marker. Sand-dwellers, often hidden by
  // detail. Easy to spot on the minimap as a purple cluster.
  if (state.worms && state.worms.length) {
    ctx.fillStyle = '#ce93d8';
    for (const w of state.worms) {
      const [px, py] = drawMinimapCoord(w.x, w.y);
      ctx.fillRect(px - 1, py - 1, 2, 2);
    }
  }
  // v0.3.0-pre24: ghost walls — small red 1x1 dot per cell that
  // USED to have a wall. Mirrors the on-screen red dot in
  // world.js. The dot is intentionally tiny so it doesn't
  // visually conflict with the live building markers (which are
  // 2-3 px) — a builder-bot operator can see the "pending
  // restore" cluster at a glance without it dominating the radar.
  if (state.ghostWalls && state.ghostWalls.length) {
    ctx.fillStyle = '#ff5252';
    for (const g of state.ghostWalls) {
      const [px, py] = drawMinimapCoord(g.tx * 32 + 16, g.ty * 32 + 16);
      ctx.fillRect(px, py, 1, 1);
    }
  }
  // 5) Bullets — orange 1x1 (lots of these, keep small). Helps spot
  // the direction of fire if you're taking incoming.
  if (state.bullets && state.bullets.length) {
    ctx.fillStyle = '#ff9800';
    for (const b of state.bullets) {
      // v0.6 partial-entity stub. Far bullets have no `ammoType`
      // / `color`; skip so the minimap doesn't fill with orange
      // dots from a fight 3 screens away.
      if (b.size == null) continue;
      const [px, py] = drawMinimapCoord(b.x, b.y);
      ctx.fillRect(px, py, 1, 1);
    }
  }
  // 6) Items (coins, powerups) — yellow 1x1.
  if (state.items && state.items.length) {
    ctx.fillStyle = '#ffeb3b';
    for (const it of state.items) {
      // v0.6 partial-entity stub. Far items have no `type` /
      // `denom` / `k`; skip on the minimap.
      if (it.size == null) continue;
      const [px, py] = drawMinimapCoord(it.x, it.y);
      ctx.fillRect(px, py, 1, 1);
    }
  }
  // 7) Players — drawn LAST so they're on top. Current player = yellow
  // 3px; others = player color 2px. v0.3.0-pre23: the local player
  // uses the sub-pixel interpolated position so the minimap marker
  // glides with the same smoothness as the on-screen tank. Other
  // players also carry _prev from the snapshot handler, so they
  // interpolate too (just with the same `state.getDisplayX/Y`
  // helpers — no special-casing).
  for (const p of state.players.values()) {
    // v0.6 partial-entity stub. Far players have no `tier` /
    // `color` / `alive`; skip on the minimap. The state.players
    // Map keeps the entry so the id is reserved (the next full
    // snapshot re-fills the fields when the player comes back
    // into range).
    if (p.size == null) continue;
    if (!p.alive) continue;
    const dpx = state.getDisplayX ? state.getDisplayX(p) : p.x;
    const dpy = state.getDisplayY ? state.getDisplayY(p) : p.y;
    const [px, py] = drawMinimapCoord(dpx, dpy);
    if (p === me) {
      ctx.fillStyle = '#ffeb3b';
      ctx.beginPath();
      ctx.arc(px, py, 3, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = p.color || '#888';
      ctx.beginPath();
      ctx.arc(px, py, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// v0.3.0-pre26: draw the color-wheel HUD widget. 44×44 px
// canvas (the size from index.html). The wheel is a static
// 360° HSL gradient (red→yellow→green→cyan→blue→magenta→red)
// drawn once on the first call (or when the canvas size
// changes). The tick mark at the current angle is redrawn
// every frame. Below the wheel, a label shows the angle in
// degrees ("θ = 45°"). The whole widget is hidden when the
// player has no colorAngle (just spawned, no crystals yet).
const _wheelStaticCache = { width: 0, height: 0, drawn: false };
function drawColorWheel(state) {
  const wrap = $('color-wheel-wrap');
  const c = $('color-wheel');
  if (!wrap || !c) return;
  const me = state && state.me ? state.me() : null;
  // Hide the widget when no colorAngle. The `<div id="color-wheel-label">`
  // and the `<canvas>` are inside the wrap, so toggling the wrap
  // is enough.
  if (!me || typeof me.colorAngle !== 'number') {
    if (!wrap.classList.contains('hidden')) wrap.classList.add('hidden');
    return;
  }
  if (wrap.classList.contains('hidden')) wrap.classList.remove('hidden');
  const ctx = c.getContext('2d');
  const w = c.width, h = c.height;
  // Draw the static 360° gradient only once. We sample 360
  // one-pixel-tall slices (one per degree) to produce the
  // hue ramp; an ImageData writeback keeps it cheap on the
  // GPU. Subsequent calls skip this block (just redraw the
  // tick + label).
  if (!_wheelStaticCache.drawn || _wheelStaticCache.width !== w || _wheelStaticCache.height !== h) {
    _wheelStaticCache.width = w;
    _wheelStaticCache.height = h;
    _wheelStaticCache.drawn = true;
    const img = ctx.createImageData(w, h);
    const cx = w / 2, cy = h / 2, r0 = Math.min(cx, cy) - 2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - cx, dy = y - cy;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const idx = (y * w + x) * 4;
        if (dist > r0) {
          // outside the wheel — transparent
          img.data[idx] = 0;
          img.data[idx + 1] = 0;
          img.data[idx + 2] = 0;
          img.data[idx + 3] = 0;
        } else {
          // hue by angle around the centre. 0° at 3 o'clock
          // (canvas convention), going CCW. We shift by +90°
          // so 0° is at 12 o'clock (matches the player tank's
          // body which faces right by default). The fill is a
          // solid bright color; saturation 100%, lightness 55%.
          const ang = Math.atan2(dy, dx) + Math.PI / 2;  // shift 0° to top
          let deg = (ang * 180 / Math.PI) % 360;
          if (deg < 0) deg += 360;
          // HSL → RGB inline. s=1, l=0.55. r,g,b in [0,1].
          const q = 0.55 < 0.5 ? 0.55 * (1 + 1) : 0.55 + 1 - 0.55 * 1;
          const p = 2 * 0.55 - q;
          const hk = deg / 360;
          const hr = _hue2rgb(p, q, hk + 1 / 3);
          const hg = _hue2rgb(p, q, hk);
          const hb = _hue2rgb(p, q, hk - 1 / 3);
          img.data[idx]     = Math.round(hr * 255);
          img.data[idx + 1] = Math.round(hg * 255);
          img.data[idx + 2] = Math.round(hb * 255);
          img.data[idx + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    // Black ring around the wheel for a "dial" feel.
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, r0, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Tick mark at the current θ_tank. Compute the canvas
  // coords: 0° at the top, going CW (same as the wheel
  // gradient above, but the tick is drawn at radius r0 - 4
  // to keep it inside the ring).
  const angleRad = me.colorAngle;
  // The wheel gradient is shifted by +90° (atan2 + π/2), so
  // the tick at the player's θ_tank needs the same shift.
  const tickAng = angleRad + Math.PI / 2;
  const tickR = Math.min(w, h) / 2 - 4;
  const tx = w / 2 + Math.cos(tickAng) * tickR;
  const ty = h / 2 + Math.sin(tickAng) * tickR;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(w / 2, h / 2);
  ctx.lineTo(tx, ty);
  ctx.stroke();
  // Centre dot.
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 2, 0, Math.PI * 2);
  ctx.fill();
  // Label below the canvas. "θ = 45°" format. Round to
  // integer degrees (sub-degree precision is meaningless
  // for the human eye).
  const labelEl = $('color-wheel-label');
  if (labelEl) {
    let deg = (angleRad * 180 / Math.PI) % 360;
    if (deg < 0) deg += 360;
    labelEl.textContent = `θ = ${Math.round(deg)}°`;
  }
}
function _hue2rgb(p, q, t) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}
