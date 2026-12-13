// Synthesised sound (Web Audio, no files): engine whine and roar that follow thrust, afterburner rumble, wind with
// airspeed, cannon, missile launch, explosions faded by distance, and cockpit tones for lock and missile warning.

export class Audio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.listener = null;
  }

  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = 0.7;
      this.master.connect(ctx.destination);
      this.noise = this.makeNoise();
      // engine: filtered noise (roar) + a detuned saw pair (turbine whine)
      this.roar = this.loopNoise(0.0);
      this.roarFilter = ctx.createBiquadFilter();
      this.roarFilter.type = 'lowpass';
      this.roarFilter.frequency.value = 400;
      this.roar.src.disconnect();
      this.roar.src.connect(this.roarFilter).connect(this.roar.gain);
      this.whine = ctx.createOscillator();
      this.whine.type = 'sawtooth';
      this.whineGain = ctx.createGain();
      this.whineGain.gain.value = 0;
      const wf = ctx.createBiquadFilter();
      wf.type = 'bandpass';
      wf.Q.value = 6;
      wf.frequency.value = 2200;
      this.whine.connect(wf).connect(this.whineGain).connect(this.master);
      this.whine.start();
      this.whineFilter = wf;
      this.wind = this.loopNoise(0.0);
      this.windFilter = ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.frequency.value = 800;
      this.wind.src.disconnect();
      this.wind.src.connect(this.windFilter).connect(this.wind.gain);
      this.ab = this.loopNoise(0.0);
      const abf = ctx.createBiquadFilter();
      abf.type = 'lowpass';
      abf.frequency.value = 160;
      this.ab.src.disconnect();
      this.ab.src.connect(abf).connect(this.ab.gain);
      this.gunLoop = this.loopNoise(0.0);
      const gf = ctx.createBiquadFilter();
      gf.type = 'bandpass';
      gf.frequency.value = 220;
      gf.Q.value = 1.2;
      // the cannon's buzz: amplitude-modulate the noise at the rate of fire, then gate it with the trigger
      const mod = ctx.createGain();
      mod.gain.value = 0.5;
      this.gunLoop.src.disconnect();
      this.gunLoop.src.connect(gf).connect(mod).connect(this.gunLoop.gain);
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 70;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.5;
      lfo.connect(lfoGain).connect(mod.gain);
      lfo.start();
      this.tone = ctx.createOscillator();
      this.tone.type = 'square';
      this.toneGain = ctx.createGain();
      this.toneGain.gain.value = 0;
      this.tone.connect(this.toneGain).connect(this.master);
      this.tone.start();
    } catch (e) {
      this.ctx = null;
    }
  }

  makeNoise() {
    const ctx = this.ctx;
    const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) {
      // slightly brown noise
      last = (last + (Math.random() * 2 - 1) * 0.1) * 0.98;
      d[i] = last * 3 + (Math.random() * 2 - 1) * 0.2;
    }
    return b;
  }

  loopNoise(vol) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const gain = this.ctx.createGain();
    gain.gain.value = vol;
    src.connect(gain).connect(this.master);
    src.start();
    return { src, gain };
  }

  set(param, value, t = 0.08) {
    if (!this.ctx) return;
    param.setTargetAtTime(value, this.ctx.currentTime, t);
  }

  // per frame: throttle 0..1, afterburner, airspeed m/s, air density ratio, firing, tone 'lock' | 'warn' | null
  update(throttle, ab, speed, rho, firing, tone, inside) {
    if (!this.ctx || !this.enabled) return;
    const thin = Math.max(0.05, Math.min(1, rho));
    const muffle = inside ? 0.55 : 1;
    this.set(this.roar.gain.gain, (0.05 + throttle * 0.35) * thin * muffle);
    this.set(this.roarFilter.frequency, 200 + throttle * 900);
    this.set(this.whine.frequency, 60 + throttle * 180);
    this.set(this.whineFilter.frequency, 1400 + throttle * 2600);
    this.set(this.whineGain.gain, (0.012 + throttle * 0.03) * muffle);
    this.set(this.ab.gain.gain, ab ? 0.6 * thin * muffle : 0, 0.2);
    this.set(this.wind.gain.gain, Math.min(0.5, (speed / 400) ** 2 * 0.5) * thin * muffle);
    this.set(this.windFilter.frequency, 300 + Math.min(2500, speed * 4));
    this.set(this.gunLoop.gain.gain, firing ? 0.9 : 0, 0.02);
    if (tone === 'lock') { this.tone.frequency.value = 1000; this.set(this.toneGain.gain, 0.04, 0.01); }
    else if (tone === 'seek') { this.tone.frequency.value = 520; this.set(this.toneGain.gain, 0.025, 0.01); }
    else if (tone === 'warn') { this.tone.frequency.value = (performance.now() % 300) < 150 ? 900 : 600; this.set(this.toneGain.gain, 0.05, 0.01); }
    else this.set(this.toneGain.gain, 0, 0.02);
  }

  // one-shot sounds; `pos` (ECEF) fades it with distance from the listener
  play(type, pos) {
    if (!this.ctx || !this.enabled) return;
    let vol = 1;
    if (pos && this.listener) {
      const d = pos.distanceTo(this.listener);
      vol = Math.min(1, 300 / Math.max(300, d)) ** 1.2;
      if (vol < 0.01) return;
    }
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    src.connect(f).connect(g).connect(this.master);
    if (type === 'boom') {
      f.type = 'lowpass'; f.frequency.value = 500;
      g.gain.setValueAtTime(1.4 * vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 2.5);
      src.start(t, Math.random()); src.stop(t + 2.6);
    } else if (type === 'cannon') {
      f.type = 'lowpass'; f.frequency.value = 900;
      g.gain.setValueAtTime(0.9 * vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
      src.start(t, Math.random()); src.stop(t + 1);
    } else if (type === 'missile') {
      f.type = 'bandpass'; f.frequency.setValueAtTime(400, t); f.frequency.linearRampToValueAtTime(2400, t + 1.5);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.7 * vol, t + 0.1);
      g.gain.exponentialRampToValueAtTime(0.001, t + 2.4);
      src.start(t, Math.random()); src.stop(t + 2.5);
    } else if (type === 'gunFar') {
      f.type = 'bandpass'; f.frequency.value = 300;
      g.gain.setValueAtTime(0.4 * vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
      src.start(t, Math.random()); src.stop(t + 0.6);
    } else if (type === 'thud') {
      f.type = 'lowpass'; f.frequency.value = 200;
      g.gain.setValueAtTime(0.8, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
      src.start(t, Math.random()); src.stop(t + 0.5);
    }
  }
}
