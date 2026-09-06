// MassWar — HUD + events
import { EV, BUILD, TANK_TIERS, BRANCH_TYPES, BOT_MAX_TIER } from './constants.js';

const $ = (id) => document.getElementById(id);

export class HUD {
  constructor(state) {
    this.state = state;
    this.events = []; // [{ text, t, color }]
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
  }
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
    const lb = [...this.state.players.values()].sort((a, b) => b.score - a.score).slice(0, 10);
    const meId = this.state.myId;
    $('lb-list').innerHTML = lb.map(p => {
      const cls = p.id === meId ? 'me' : '';
      return `<li class="${cls}"><span style="color:${p.color}">${escape(p.name)}</span><span>${p.score}</span></li>`;
    }).join('');

    // v0.3.0-pre14: глобальные координаты танка (32px = 1 ед., поддержка
    // отрицательных и больших значений). Math.floor корректно
    // обрабатывает отрицательные числа: Math.floor(-1/32) = -1.
    const coords = $('coords');
    if (coords) {
      const gx = Math.floor(me.x / 32);
      const gy = Math.floor(me.y / 32);
      coords.textContent = `${gx}:${gy}`;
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
        branchLine = `Branch: ${icon} <span style="color:${col}">${b}</span> [B]`;
      }
      us.innerHTML = nextLine + (branchLine ? ` · ${branchLine}` : '');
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
    drawMinimap(this.state);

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
      div.innerHTML = `<b style="color:${ev.color || '#fff'}">${escape(ev.name)}</b>: ${escape(ev.text)}`;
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
  const worldW = 4000, worldH = 3000;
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
      const [px, py] = drawMinimapCoord(w0.x + 16, w0.y + 16);
      ctx.fillRect(px, py, 1, 1);
    }
  }
  // 3) Big buildings (TZ §6.1) — color-coded by kind. Walls/doors
  // get a 2x2 marker so they're visible at minimap scale; the
  // flat (non-blocking) markers are 1x1.
  if (state.buildings && state.buildings.length) {
    for (const b of state.buildings) {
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
      const [px, py] = drawMinimapCoord(b.x, b.y);
      ctx.fillRect(px, py, 1, 1);
    }
  }
  // 6) Items (coins, powerups) — yellow 1x1.
  if (state.items && state.items.length) {
    ctx.fillStyle = '#ffeb3b';
    for (const it of state.items) {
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
