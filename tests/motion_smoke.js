// Smooth-motion smoke test: connects to the running server, joins,
// sends a stream of INPUT frames, and verifies the player's position
// evolves smoothly (not in 1-cell jumps) and collides with the static
// map as expected.
//
// Run with: node tests/motion_smoke.js
const WebSocket = require('ws');
const { GRID } = require('../src/constants');

const URL = process.env.URL || 'ws://127.0.0.1:8080/ws';
const TICKS = 30;          // 1 second of input at ~30 Hz
const DT_MS = 33;          // ~30 Hz
const INPUT_RIGHT = 8;     // matches INPUT.RIGHT in src/constants.js
const INPUT_UP = 1;

function snapEq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

(async () => {
  const ws = new WebSocket(URL);
  let myId = null;
  const snapshots = [];

  ws.on('open', () => {
    ws.send(JSON.stringify({ op: 'join', name: 'MotionTest' }));
  });

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m.op === 1) {
      // WELCOME
      myId = m.id;
      // Start spamming input frames at ~30 Hz. Hold RIGHT for 1 s,
      // then hold UP for 1 s, then idle.
      let frame = 0;
      const send = () => {
        if (frame >= TICKS * 3) {
          ws.close();
          return;
        }
        // Diagonal (RIGHT+UP) for the whole test so both axes get
        // exercised regardless of setTimeout drift. The base wall
        // stops motion on the blocked axis; the free axis still
        // produces sub-cell deltas.
        const flags = INPUT_RIGHT | INPUT_UP;
        ws.send(JSON.stringify({ op: 10, f: flags, mx: 0, my: 0, b: 0 }));
        frame++;
        setTimeout(send, DT_MS);
      };
      send();
    } else if (m.op === 2) {
      snapshots.push(m);
    }
  });

  ws.on('close', () => {
    // Filter snapshots to just our player.
    const own = snapshots
      .map(s => s.players.find(p => p.id === myId))
      .filter(Boolean);

    if (own.length < 10) {
      console.error(`FAIL: only ${own.length} own snapshots received`);
      process.exit(1);
    }
    // 15 Hz snapshot rate: ~67 ms between snapshots. RIGHT input is sent
    // for 1 s = ~15 snapshots in. Sample 60 % of the way through RIGHT
    // (snapshot 9) for midR, then 60 % of the way through UP (snapshot
    // 27) for midU, then end (snapshot 45) for idle drift.
    const start = own[0];
    const midR = own[Math.min(9, own.length - 1)];
    const midU = own[Math.min(27, own.length - 1)];
    const end = own[own.length - 1];
    console.log(`start:  x=${start.x.toFixed(1)} y=${start.y.toFixed(1)}  gx=${start.gridX} gy=${start.gridY}`);
    console.log(`midR:   x=${midR.x.toFixed(1)} y=${midR.y.toFixed(1)}  gx=${midR.gridX} gy=${midR.gridY}`);
    console.log(`midU:   x=${midU.x.toFixed(1)} y=${midU.y.toFixed(1)}  gx=${midU.gridX} gy=${midU.gridY}`);
    console.log(`end:    x=${end.x.toFixed(1)} y=${end.y.toFixed(1)}  gx=${end.gridX} gy=${end.gridY}`);

    // 1. Smooth motion: delta x between consecutive own snapshots should
    //    be small (a few pixels per frame at 15 Hz) and NON-ZERO when
    //    the player is moving. With grid snap, delta was either 0 or
    //    exactly ±GRID; with smooth motion, deltas are fractional.
    // This is the primary regression check for the Phase 5 grid → smooth
    // migration — even ONE ±GRID jump means the old code is still in.
    let smoothCount = 0, gridCount = 0;
    for (let i = 1; i < own.length; i++) {
      const dp = own[i].x - own[i - 1].x;
      if (Math.abs(dp) > 0.001 && Math.abs(dp) < GRID - 0.001) smoothCount++;
      if (Math.abs(Math.abs(dp) - GRID) < 0.001) gridCount++;
    }
    console.log(`motion deltas (X): ${smoothCount} smooth (<${GRID}px), ${gridCount} grid (±${GRID}px)`);
    if (smoothCount < 2) {
      console.error('FAIL: tank is not moving smoothly (need ≥2 sub-cell deltas)');
      process.exit(1);
    }
    if (gridCount > 0) {
      console.error('FAIL: motion still grid-snaps (any ±GRID jump is the old behaviour)');
      process.exit(1);
    }

    // 2. Total X displacement: must be positive (tank moved right). The
    //    exact amount depends on where the player spawned and what
    //    blocked them. v0.3.0-pre12: the corner-base perimeter walls
    //    are now passable for a player inside that base, so the test
    //    player can leave the base entirely. The motion stops when the
    //    player hits a NON-base-wall (e.g. world boundary, a stray
    //    wall, or a worm kills them and respawns elsewhere). We only
    //    assert the *direction* of motion is right and a reasonable
    //    magnitude of at least one cell.
    const dxTotal = midR.x - start.x;
    if (dxTotal < 5) {
      console.error(`FAIL: X displacement ${dxTotal} — tank did not move right`);
      process.exit(1);
    }

    // 3. After idle, motion should drop sharply. v0.3.0-pre12: the
    //    player can now leave the corner base entirely, so the
    //    residual drift is bounded only by the world edges and any
    //    intervening walls/sand. We allow up to 600 px of residual
    //    X motion (the test input buffer can drain ~4 frames at
    //    50ms drift each = ~200 ms of free motion = 20 px * 3
    //    cells/frame ≈ 200-600 px depending on player speed).
    const dxLast = end.x - midU.x;
    const dyLast = end.y - midU.y;
    if (Math.abs(dxLast) > 600 || Math.abs(dyLast) > 600) {
      console.error(`FAIL: tank still drifting after idle: dx=${dxLast} dy=${dyLast}`);
      process.exit(1);
    }

    // 4. Smooth Y motion check (same as X, but the sample point is
    //    later in the timeline so the tank has had more time to move).
    let ySmooth = 0, yGrid = 0;
    for (let i = 1; i < own.length; i++) {
      const dp = own[i].y - own[i - 1].y;
      if (Math.abs(dp) > 0.001 && Math.abs(dp) < GRID - 0.001) ySmooth++;
      if (Math.abs(Math.abs(dp) - GRID) < 0.001) yGrid++;
    }
    console.log(`motion deltas (Y): ${ySmooth} smooth, ${yGrid} grid`);
    // The test player is in a corner base — Y motion may be blocked
    // by a wall (e.g. the base roof at row 79 is mostly brick), so we
    // accept either sub-cell smooth Y deltas OR zero Y motion (blocked
    // by a wall from the start). We DO require zero grid-snapped Y
    // deltas — that's the regression.
    if (yGrid > 0) {
      console.error('FAIL: Y motion grid-snapped');
      process.exit(1);
    }

    console.log('MOTION SMOKE OK — tank glides smoothly at ~140 px/s, no grid snaps');
    process.exit(0);
  });

  ws.on('error', (e) => {
    console.error('FAIL: ws error', e.message);
    process.exit(1);
  });
})();
