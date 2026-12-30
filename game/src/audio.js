// Jugger Arena — all sound is synthesized with WebAudio (no asset files,
// no downloads). The "stone" drumbeat is the sport's heartbeat: the referee
// beats a drum, each beat = 1 stone.
export class SFX {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuf = null;
    this.muted = false;
  }

  // must be called from a user gesture (browser autoplay policy)
  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
      // shared noise buffer
      const len = this.ctx.sampleRate * 0.3;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return true;
  }

  _env(g, t0, a, peak, dur) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  }

  _osc(type, f0, f1, t0, dur, peak) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + dur);
    this._env(g, t0, 0.005, peak, dur);
    o.connect(g); g.connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  _noise(t0, dur, peak, freq, q = 1.2) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = q;
    const g = this.ctx.createGain();
    this._env(g, t0, 0.004, peak, dur);
    src.connect(bp); bp.connect(g); g.connect(this.master);
    src.start(t0); src.stop(t0 + dur + 0.05);
  }

  // stone drumbeat (strong every 10th)
  tick(strong = false) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    this._osc('sine', strong ? 150 : 120, 42, t, 0.1, strong ? 0.9 : 0.55);
    if (strong) this._noise(t, 0.06, 0.3, 2400);
  }

  // pompfen hit — padded thwack
  hit() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    this._noise(t, 0.14, 0.5, 700, 0.8);
    this._osc('sine', 220, 70, t, 0.12, 0.5);
  }

  // picked up the skull
  pickup() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    this._osc('triangle', 660, 990, t, 0.09, 0.35);
    this._osc('triangle', 880, 1320, t + 0.07, 0.09, 0.3);
  }

  // POINT! — the crowd roars a little
  score() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const notes = [392, 523, 659, 784];
    notes.forEach((f, i) => this._osc('square', f, f, t + i * 0.09, 0.14, 0.22));
    this._noise(t + 0.3, 0.9, 0.18, 900, 0.4); // crowd wash
  }

  // round start horn
  horn() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    this._osc('sawtooth', 196, 196, t, 0.55, 0.3);
    this._osc('sawtooth', 147, 147, t, 0.55, 0.3);
    this._osc('sawtooth', 196, 98, t + 0.5, 0.4, 0.35);
  }

  // match over
  fanfare(win = true) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const seq = win ? [523, 659, 784, 1046] : [392, 330, 262, 196];
    seq.forEach((f, i) => this._osc('triangle', f, f, t + i * 0.16, 0.3, 0.3));
  }
}
