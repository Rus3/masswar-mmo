// MassWar — procedural WebAudio sound effects.
// Four sounds: shot, hit, kill, pickup. No external assets — pure WebAudio API
// (OscillatorNode + GainNode + BiquadFilterNode + a 1s white-noise AudioBuffer).
//
// Browser autoplay policy: AudioContext must be created/resumed inside a user
// gesture. We self-prime on the first pointerdown or keydown.
//
// Filter rule: hit/kill/pickup are played only when the local player is
// involved (attacker/victim for hit+kill, picker for pickup). Otherwise a
// 100-player match would be an audio mess.

const LS_KEY = 'masswar_muted';
const SHOT_MIN_INTERVAL = 0.125; // 8 shots/sec cap (matches server fire rate)

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.noiseBuf = null;
    this.muted = localStorage.getItem(LS_KEY) === '1';
    this.primed = false;
    this.lastShotAt = 0;

    // One-shot gesture listeners; bound to capture so we get the very first click
    // before other handlers might preventDefault it.
    const prime = () => this._prime();
    window.addEventListener('pointerdown', prime, { once: true, capture: true });
    window.addEventListener('keydown', prime, { once: true, capture: true });
  }

  _prime() {
    if (this.primed) return;
    this.primed = true;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.55;
      this.masterGain.connect(this.ctx.destination);
      // 1 second of mono white noise — reused for shot/hit/kill.
      const sr = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, sr, sr);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      // Some browsers create the context in 'suspended' even after gesture.
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch (e) {
      // Audio is a nice-to-have; never break the game.
      this.ctx = null;
    }
  }

  isMuted() { return this.muted; }

  toggleMute() {
    this.muted = !this.muted;
    try { localStorage.setItem(LS_KEY, this.muted ? '1' : '0'); } catch {}
    if (this.masterGain && this.ctx) {
      const t = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(t);
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.55, t, 0.01);
    }
    return this.muted;
  }

  // ─── SHOT: 30ms noise burst (bandpass ~1.8kHz) + 50ms 120Hz square click.
  // v0.3.0-pre27b: take an `ammoType` arg and vary the timbre so the
  // player can hear which ammo they're firing. Default (no arg)
  // matches the original sound for back-compat with test fixtures.
  //   - uranium (default):  bandpass 1.8kHz, square 120→55Hz  (mid)
  //   - plutonium:          bandpass 2.4kHz, square 160→70Hz  (bright)
  //   - thorium:            bandpass 900Hz,  square 80→35Hz   (deep)
  //   - black:              bandpass 3.0kHz, square 200→90Hz  (sharp)
  // The pitch-by-ammo mapping is deliberately distinct enough that
  // a player can identify the ammo from the audio alone.
  playShot(ammoType) {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastShotAt < SHOT_MIN_INTERVAL) return;
    this.lastShotAt = now;
    const t0 = now;

    // Per-ammo timbre. Keys match the server-side ammo kinds.
    const timbre = (
      ammoType === 'plutonium' ? { bp: 2400, q: 0.8, sq0: 160, sq1: 70, vol: 0.38 } :
      ammoType === 'thorium'   ? { bp:  900, q: 0.6, sq0:  80, sq1: 35, vol: 0.42 } :
      ammoType === 'black'     ? { bp: 3000, q: 0.9, sq0: 200, sq1: 90, vol: 0.32 } :
      /* uranium (default) */    { bp: 1800, q: 0.7, sq0: 120, sq1: 55, vol: 0.35 }
    );

    // Noise pop
    const n = this.ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const nFilter = this.ctx.createBiquadFilter();
    nFilter.type = 'bandpass';
    nFilter.frequency.value = timbre.bp;
    nFilter.Q.value = timbre.q;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, t0);
    nGain.gain.exponentialRampToValueAtTime(timbre.vol, t0 + 0.004);
    nGain.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.05);
    n.connect(nFilter).connect(nGain).connect(this.masterGain);
    n.start(t0);
    n.stop(t0 + 0.06);

    // Low square click
    const o = this.ctx.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(timbre.sq0, t0);
    o.frequency.exponentialRampToValueAtTime(timbre.sq1, t0 + 0.05);
    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(0.0001, t0);
    oGain.gain.exponentialRampToValueAtTime(0.22, t0 + 0.004);
    oGain.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.05);
    o.connect(oGain).connect(this.masterGain);
    o.start(t0);
    o.stop(t0 + 0.06);
  }

  // ─── HIT: 80ms sawtooth 200→80Hz, soft envelope.
  playHit() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(200, now);
    o.frequency.exponentialRampToValueAtTime(80, now + 0.08);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.18, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.09);
    o.connect(g).connect(this.masterGain);
    o.start(now);
    o.stop(now + 0.1);
  }

  // ─── KILL: 200ms lowpassed noise burst + 300ms 60Hz sine rumble.
  playKill() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    // Explosion-like noise (lowpass 800Hz)
    const n = this.ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const nFilter = this.ctx.createBiquadFilter();
    nFilter.type = 'lowpass';
    nFilter.frequency.value = 800;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.exponentialRampToValueAtTime(0.32, now + 0.01);
    nGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.2);
    n.connect(nFilter).connect(nGain).connect(this.masterGain);
    n.start(now);
    n.stop(now + 0.22);

    // Sub-bass rumble
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(60, now);
    o.frequency.exponentialRampToValueAtTime(28, now + 0.3);
    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(0.0001, now);
    oGain.gain.linearRampToValueAtTime(0.28, now + 0.04);
    oGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.3);
    o.connect(oGain).connect(this.masterGain);
    o.start(now);
    o.stop(now + 0.32);
  }

  // ─── PICKUP: ascending arpeggio C5 → E5 → G5 (sine, 60ms each, exp decay).
  playPickup() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99]; // C5, E5, G5
    const step = 0.07;
    for (let i = 0; i < notes.length; i++) {
      const t0 = now + i * step;
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(notes[i], t0);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.2, t0 + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.06);
      o.connect(g).connect(this.masterGain);
      o.start(t0);
      o.stop(t0 + 0.07);
    }
  }
}

export const audio = new AudioEngine();
