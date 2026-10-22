// All sound is synthesized: a soft noise bed, tool taps scaled by how many are working,
// crickets at night, a bell at dawn and wooden clappers (拍子木) at dusk.
// Phase chimes are scheduled on the audio clock so they ring on time in a background tab.
export class Ambience {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.scheduled = [];
    this.nextTap = 0;
    this.nextCricket = 0;
    this.acc = 1;
  }

  get ready() {
    return !!this.ctx;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      this.ctx = new AC();
      this.build();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return true;
  }

  build() {
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = this.enabled ? 0.9 : 0;
    this.master.connect(c.destination);

    const len = c.sampleRate * 6;
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      }
    }
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    this.bedFilter = c.createBiquadFilter();
    this.bedFilter.type = 'lowpass';
    this.bedFilter.frequency.value = 300;
    this.bedFilter.Q.value = 0.3;
    this.bedGain = c.createGain();
    this.bedGain.gain.value = 0;
    src.connect(this.bedFilter).connect(this.bedGain).connect(this.master);

    this.crowdFilter = c.createBiquadFilter();
    this.crowdFilter.type = 'bandpass';
    this.crowdFilter.frequency.value = 320;
    this.crowdFilter.Q.value = 0.9;
    this.crowdGain = c.createGain();
    this.crowdGain.gain.value = 0;
    src.connect(this.crowdFilter).connect(this.crowdGain).connect(this.master);
    src.start();

    const tl = Math.floor(c.sampleRate * 0.06);
    this.tapBuf = c.createBuffer(1, tl, c.sampleRate);
    const td = this.tapBuf.getChannelData(0);
    for (let i = 0; i < tl; i++) td[i] = (Math.random() * 2 - 1) * Math.exp(-i / (tl * 0.12));
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.master) this.master.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.3);
  }

  // s: { activity 0..1, working count, night 0..1, pan() -> -1..1 }
  update(dt, s) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const day = 1 - s.night;
    this.acc += dt;
    if (this.acc >= 0.5) {
      this.acc = 0;
      this.bedGain.gain.setTargetAtTime(0.02 + 0.016 * day, t, 1.5);
      this.bedFilter.frequency.setTargetAtTime(240 + 480 * day * (0.4 + 0.6 * s.activity), t, 2);
      this.crowdGain.gain.setTargetAtTime(0.045 * day * s.activity, t, 2);
    }
    if (day > 0.5 && s.working > 0 && t > this.nextTap) {
      this.tap(s.pan());
      this.nextTap = t + (0.5 + Math.random() * 2.4) / Math.min(3, 0.4 + s.working * 0.3);
    }
    if (s.night > 0.7 && t > this.nextCricket) {
      this.cricket();
      this.nextCricket = t + 1.2 + Math.random() * 4;
    }
  }

  tap(pan) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.tapBuf;
    src.playbackRate.value = 0.8 + Math.random() * 0.5;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1500 + Math.random() * 2200;
    bp.Q.value = 5;
    const g = c.createGain();
    g.gain.value = 0.05 + Math.random() * 0.06;
    const p = c.createStereoPanner();
    p.pan.value = Math.max(-0.9, Math.min(0.9, pan));
    src.connect(bp).connect(g).connect(p).connect(this.master);
    src.start();
  }

  cricket() {
    const c = this.ctx;
    const t = c.currentTime;
    const o = c.createOscillator();
    o.frequency.value = 4200 + Math.random() * 500;
    const g = c.createGain();
    g.gain.value = 0;
    const p = c.createStereoPanner();
    p.pan.value = Math.random() * 1.6 - 0.8;
    const pulses = 3 + Math.floor(Math.random() * 3);
    for (let k = 0; k < pulses; k++) {
      const t0 = t + k * 0.065;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.004, t0 + 0.012);
      g.gain.linearRampToValueAtTime(0, t0 + 0.045);
    }
    o.connect(g).connect(p).connect(this.master);
    o.start(t);
    o.stop(t + pulses * 0.065 + 0.1);
  }

  bell(at, base, gain) {
    const c = this.ctx;
    const nodes = [];
    for (const [ratio, amp] of [[1, 1], [2.01, 0.45], [2.76, 0.3], [4.07, 0.14], [5.21, 0.07]]) {
      const o = c.createOscillator();
      o.frequency.value = base * ratio * (1 + (Math.random() - 0.5) * 0.002);
      const g = c.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(gain * amp, at + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 3.6 / (ratio * 0.5 + 0.5));
      o.connect(g).connect(this.master);
      o.start(at);
      o.stop(at + 4);
      nodes.push(o);
    }
    return nodes;
  }

  clappers(at) {
    const c = this.ctx;
    const nodes = [];
    for (const dt of [0, 0.42]) {
      const t = at + dt;
      const src = c.createBufferSource();
      src.buffer = this.tapBuf;
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2300;
      bp.Q.value = 3;
      const g = c.createGain();
      g.gain.value = 0.32;
      src.connect(bp).connect(g).connect(this.master);
      src.start(t);
      const o = c.createOscillator();
      o.type = 'triangle';
      o.frequency.value = 1180;
      const og = c.createGain();
      og.gain.setValueAtTime(0, t);
      og.gain.linearRampToValueAtTime(0.09, t + 0.003);
      og.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
      o.connect(og).connect(this.master);
      o.start(t);
      o.stop(t + 0.12);
      nodes.push(src, o);
    }
    return nodes;
  }

  voice(kind, at) {
    if (kind === 'dawn') return this.bell(at, 392, 0.07);
    if (kind === 'dusk') return this.clappers(at);
    return this.bell(at, 523.25, 0.045);
  }

  play(kind) {
    if (!this.ctx) return;
    this.voice(kind, this.ctx.currentTime + 0.02);
  }

  schedule(kind, delaySec) {
    if (!this.ctx) return;
    this.scheduled.push(...this.voice(kind, this.ctx.currentTime + Math.max(0.05, delaySec)));
  }

  cancelScheduled() {
    for (const n of this.scheduled) {
      try {
        n.stop();
      } catch {
        // already stopped
      }
    }
    this.scheduled = [];
  }
}
