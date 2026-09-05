// MassWar — HUD + events
import { EV, BUILD } from './constants.js';

const $ = (id) => document.getElementById(id);

export class HUD {
  constructor(state) {
    this.state = state;
    this.events = []; // [{ text, t, color }]
  }
  show() {
    // nothing to show globally; subclasses handle per-state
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

function drawMinimap(state) {
  const c = document.getElementById('mm');
  if (!c) return;
  const ctx = c.getContext('2d');
  const w = c.width, h = c.height;
  const worldW = 4000, worldH = 3000;
  ctx.fillStyle = '#1a1a1a';
  ctx.fillRect(0, 0, w, h);
  // players
  const me = state.me();
  for (const p of state.players.values()) {
    if (!p.alive) continue;
    ctx.fillStyle = p === me ? '#ffeb3b' : (p.color || '#888');
    // v0.3.0-pre14: clamp the projected coord to the canvas. Players
    // who drive into the infinite sand beyond the 4000×3000 hard-
    // ground zone (e.g. p.x = 10000) would otherwise render off-
    // canvas (negative or > w/h). Clamp to the edge so the dot is
    // always visible — useful as a "you are off the map" indicator.
    const px = Math.max(0, Math.min(w - 1, Math.round(p.x / worldW * w)));
    const py = Math.max(0, Math.min(h - 1, Math.round(p.y / worldH * h)));
    ctx.beginPath();
    ctx.arc(px, py, p === me ? 3 : 2, 0, Math.PI * 2);
    ctx.fill();
  }
}
