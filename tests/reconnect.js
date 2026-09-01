// MassWar — reconnect slot test
// Verifies:
//   1. join with pid → first welcome
//   2. disconnect + reconnect with same pid within grace → same id (re-attach)
//   3. disconnect + wait > grace + reconnect with same pid → NEW id (slot expired)
const WebSocket = require('ws');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = parseInt(process.env.PORT || '8080', 10);
const PID = 'pid-reconnect-test-1';
const NAME = 'ReconnectTestA';

// Open a WS, send join, wait for WELCOME, then close the socket.
function connectJoinAndClose() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${HOST}:${PORT}/ws`);
    let welcome = null;
    let tmo;
    const finish = (result) => {
      clearTimeout(tmo);
      try { ws.close(); } catch {}
      // Give the server a moment to actually register the close before the
      // next call so the grace timer is set before we reconnect.
      setTimeout(() => resolve(result), 100);
    };
    tmo = setTimeout(() => finish(welcome), 1500);
    ws.on('open', () => ws.send(JSON.stringify({ op: 'join', name: NAME, pid: PID })));
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (m && m.op === 1 && !welcome) {
        welcome = m;
        // Send a tiny INPUT so we can verify state (e.g. position) is preserved.
        try { ws.send(JSON.stringify({ op: 10, f: 1, mx: 1234.5, my: 678.9, b: 0 })); } catch {}
        // Wait a bit so server has time to process before we close.
        setTimeout(() => finish(welcome), 200);
      }
    });
    ws.on('error', (e) => { clearTimeout(tmo); reject(e); });
  });
}

async function main() {
  console.log(`[reconnect] target: ws://${HOST}:${PORT}`);

  // 1. initial connect → welcome
  const first = await connectJoinAndClose();
  if (!first || !first.id) {
    console.error('FAIL: did not receive initial welcome');
    process.exit(1);
  }
  if (first.pid !== PID) {
    console.error(`FAIL: server echoed pid=${first.pid}, expected ${PID}`);
    process.exit(1);
  }
  console.log(`[reconnect] step 1: initial welcome id=${first.id} pid=${first.pid} ✓`);

  // 2. reconnect within grace window
  const second = await connectJoinAndClose();
  if (!second || !second.id) {
    console.error('FAIL: did not receive second welcome');
    process.exit(1);
  }
  if (second.id !== first.id) {
    console.error(`FAIL: re-attach expected same id=${first.id}, got ${second.id}`);
    process.exit(1);
  }
  if (second.pid !== PID) {
    console.error(`FAIL: re-attach pid mismatch: ${second.pid} vs ${PID}`);
    process.exit(1);
  }
  console.log(`[reconnect] step 2: re-attach same id=${second.id} pid=${second.pid} ✓`);

  // 3. wait > grace window, then reconnect → new id
  const GRACE_WAIT_MS = parseInt(process.env.GRACE_WAIT_MS || '32000', 10);
  console.log(`[reconnect] step 3: waiting ${GRACE_WAIT_MS}ms for grace to expire…`);
  await new Promise((r) => setTimeout(r, GRACE_WAIT_MS));

  const third = await connectJoinAndClose();
  if (!third || !third.id) {
    console.error('FAIL: did not receive third welcome after grace');
    process.exit(1);
  }
  if (third.id === first.id) {
    console.error(`FAIL: expected NEW id after grace, but got the old id=${first.id}`);
    process.exit(1);
  }
  if (third.pid !== PID) {
    console.error(`FAIL: post-grace pid mismatch: ${third.pid} vs ${PID}`);
    process.exit(1);
  }
  console.log(`[reconnect] step 3: after grace new id=${third.id} pid=${third.pid} ✓`);

  console.log('RECONNECT OK');
  process.exit(0);
}

main().catch((e) => {
  console.error('RECONNECT CRASH:', e && e.stack || e);
  process.exit(2);
});
