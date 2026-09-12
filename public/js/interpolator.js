// MassWar — Snapshot Interpolation
// v0.3.0-pre29: ring-buffer based snapshot interpolation for entities
// (players, walls, bullets, worms, items, buildings). Each entity
// keeps a small ring buffer of its last 4 (x, y, t) samples — the
// render loop blends the two samples that straddle `renderTime =
// now - INTERP_BUFFER_MS` (default 100 ms). This is the standard
// snapshot-interpolation pattern used by every .io game (Slither,
// agar, diep, etc.) and described in the geckosio/snapshot-
// interpolation library + the Unity multiplayer docs.
//
// Why ring buffer instead of the pre23 single-step `_prev`:
//   - Packet loss: with one snapshot you snap to the new position
//     when the next one arrives; with a ring buffer you keep
//     sampling the two oldest snapshots until the buffer fills
//     again (3-4 frames of graceful degradation, no jitter).
//   - Variable snapshot timing: server can tick at 15-30 Hz, but
//     the actual interval drifts under load. Ring buffer reads
//     samples by their timestamp, not by their arrival order — so
//     the rendered position is the same regardless of how the
//     packets are spaced.
//   - Server-side time sync: each snapshot carries a server tick
//     timestamp `t` (ms since epoch) which we blend against the
//     client's perf clock. The render loop interpolates by
//     server-clock, so client-side prediction doesn't matter for
//     NPC display — the server is the source of truth.
//
// Storage cost: 4 samples × (x: F32, y: F32, t: F32) = 48 bytes per
// entity. For 100 players × 8 fields we don't interpolate (HP
// updates discretely) + 50 walls + 30 bullets + 5 worms + ~20
// items = ~200 entities × 48 B = ~10 KB. Negligible.

const RING_SIZE = 4;          // number of (x, y, t) samples to keep
const INTERP_BUFFER_MS = 100; // render at (now - 100ms) for smoothing
const MAX_SAMPLE_GAP_MS = 250;// drop samples older than this from the head

// Push a new (x, y) sample at server-time `t` into the entity's
// ring buffer. The buffer is a FIFO of RING_SIZE; old samples
// older than MAX_SAMPLE_GAP_MS relative to the newest one are
// dropped on push so the buffer stays fresh even under long
// packet stalls. Idempotent on missing arrays.
export function pushSample(entity, x, y, t) {
  let buf = entity._ib;
  if (!buf) {
    buf = entity._ib = { samples: [], ring: 0 };
  }
  const samples = buf.samples;
  samples.push({ x: +x, y: +y, t: +t });
  // Trim from the head: drop samples older than newest - MAX_GAP.
  const newest = samples[samples.length - 1].t;
  const cutoff = newest - MAX_SAMPLE_GAP_MS;
  let drop = 0;
  while (drop < samples.length - 1 && samples[drop + 1].t < cutoff) drop++;
  if (drop > 0) samples.splice(0, drop);
  // Cap at RING_SIZE from the tail (we only ever keep the most
  // recent samples).
  if (samples.length > RING_SIZE) samples.splice(0, samples.length - RING_SIZE);
}

// Return the interpolated position at `renderTimeMs` (server clock).
// Falls back gracefully:
//   - No samples → { x: 0, y: 0 }.
//   - One sample → that sample's position.
//   - renderTime ≤ oldest sample → oldest sample's position.
//   - renderTime ≥ newest sample → newest sample's position
//     (extrapolation would be wrong without authoritative
//     prediction, so we snap to the latest — the gap is at most
//     INTERP_BUFFER_MS which is one rendered frame of stutter, not
//     visible).
export function sampleAt(entity, renderTimeMs) {
  const buf = entity._ib;
  if (!buf || buf.samples.length === 0) return { x: 0, y: 0 };
  const samples = buf.samples;
  if (samples.length === 1) return { x: samples[0].x, y: samples[0].y };
  // Binary-search-style scan for the two samples that straddle
  // renderTime. Linear scan is fine: the ring is only 4 entries.
  let prev = samples[0], next = samples[samples.length - 1];
  if (renderTimeMs <= prev.t) return { x: prev.x, y: prev.y };
  if (renderTimeMs >= next.t) return { x: next.x, y: next.y };
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i], b = samples[i + 1];
    if (renderTimeMs >= a.t && renderTimeMs <= b.t) {
      prev = a; next = b; break;
    }
  }
  const span = next.t - prev.t;
  if (span <= 0) return { x: prev.x, y: prev.y };
  const alpha = (renderTimeMs - prev.t) / span;
  return { x: prev.x + (next.x - prev.x) * alpha, y: prev.y + (next.y - prev.y) * alpha };
}

// Convenience: render-time is now - INTERP_BUFFER_MS in server
// clock units. The caller is expected to feed the offset (so we
// don't bake the buffer choice into the interpolator for test
// purposes).
export function renderTimeMs(nowMs, bufferMs) {
  return nowMs - (bufferMs != null ? bufferMs : INTERP_BUFFER_MS);
}

// Initialise a brand-new entity's ring buffer with a single sample
// (so sampleAt returns the spawn position without a flicker).
export function seedSample(entity, x, y, t) {
  entity._ib = { samples: [{ x: +x, y: +y, t: +t }], ring: 0 };
}
