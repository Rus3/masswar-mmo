// MassWar — client: reconnect state machine.
// After the first successful welcome, any ws close triggers a reconnect
// with the same persistent id, matching the server-side 30s grace window.

const RECONNECT_BACKOFF_MS = [1000, 2000, 5000, 5000, 5000]; // 5 attempts, cap 5s
const RECONNECT_TOTAL_BUDGET_MS = 30000;                       // server grace

const LS_PID = 'masswar:pid';

export function getOrCreatePid() {
  let pid = null;
  try { pid = localStorage.getItem(LS_PID); } catch {}
  if (pid && /^[A-Za-z0-9-]{1,32}$/.test(pid)) return pid;
  let newPid;
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    newPid = 'pid-' + crypto.randomUUID();
  } else {
    newPid = 'pid-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
  try { localStorage.setItem(LS_PID, newPid); } catch {}
  return newPid;
}

export function createReconnectController({ net, state, persistentPid, $ }) {
  const reconnectState = { active: false, attempt: 0, startedAt: 0, timer: null };

  function showReconnect(text) {
    const el = $('reconnect-status');
    if (!el) return;
    el.textContent = text;
    el.classList.remove('hidden');
  }
  function hideReconnect() {
    const el = $('reconnect-status');
    if (!el) return;
    el.classList.add('hidden');
  }

  function scheduleReconnectAttempt() {
    if (!reconnectState.active) return;
    const elapsed = Date.now() - reconnectState.startedAt;
    if (elapsed > RECONNECT_TOTAL_BUDGET_MS) { giveUpReconnect(); return; }
    if (reconnectState.attempt >= RECONNECT_BACKOFF_MS.length) { giveUpReconnect(); return; }
    const delay = RECONNECT_BACKOFF_MS[reconnectState.attempt];
    reconnectState.attempt++;
    showReconnect(`Переподключение… (попытка ${reconnectState.attempt}/${RECONNECT_BACKOFF_MS.length})`);
    reconnectState.timer = setTimeout(doReconnectAttempt, delay);
  }

  async function doReconnectAttempt() {
    if (!reconnectState.active) return;
    net.abortCurrent();
    try {
      await net.connect(location.host);
      net.join(state.myName || 'Player', persistentPid);
      // don't clear `active` here — wait until the welcome handler confirms
    } catch {
      scheduleReconnectAttempt();
    }
  }

  function giveUpReconnect() {
    reconnectState.active = false;
    if (reconnectState.timer) { clearTimeout(reconnectState.timer); reconnectState.timer = null; }
    hideReconnect();
    state.myId = null;
    $('login').classList.remove('hidden');
    $('login-info').textContent = 'соединение потеряно — обновите страницу';
  }

  function onConnected() {
    reconnectState.active = false;
    if (reconnectState.timer) { clearTimeout(reconnectState.timer); reconnectState.timer = null; }
    hideReconnect();
  }

  function start() {
    if (reconnectState.active) return;
    reconnectState.active = true;
    reconnectState.attempt = 0;
    reconnectState.startedAt = Date.now();
    scheduleReconnectAttempt();
  }

  return { start, onConnected, _isActive: () => reconnectState.active };
}
