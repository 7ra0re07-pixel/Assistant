import type { SoundProfile } from './foods/types';

/** Synthesised ASMR chop sounds (no samples needed). */
export class ChopAudio {
  ctx: AudioContext | null = null;
  master!: GainNode;
  /** stream for the video recorder */
  recordDest: MediaStreamAudioDestinationNode | null = null;
  private noise!: AudioBuffer;
  private lastTime = 0;
  muted = false;

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(comp);
    comp.connect(this.ctx.destination);
    this.recordDest = this.ctx.createMediaStreamDestination();
    comp.connect(this.recordDest);
    const len = this.ctx.sampleRate * 1.0;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  private noiseSrc(t: number, dur: number) {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noise;
    src.start(t, Math.random() * 0.8, dur + 0.05);
    return src;
  }

  private env(t: number, peak: number, attack: number, decay: number) {
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    return g;
  }

  /** rate = current chops per second (sounds are thinned out at high speed) */
  chop(p: SoundProfile, rate = 1) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const minGap = rate > 20 ? 1 / 28 : 0.015;
    if (now - this.lastTime < minGap) return;
    this.lastTime = now;
    const t = now + 0.005;
    const vol = rate > 10 ? 0.55 : 1;
    const out = ctx.createGain();
    out.gain.value = vol;
    out.connect(this.master);
    const vary = 0.9 + Math.random() * 0.2;

    // 1. board thud: pitch-dropping sine
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(p.thud * 2.4 * vary, t);
    o.frequency.exponentialRampToValueAtTime(p.thud * 0.6, t + 0.09);
    const og = this.env(t, 0.7, 0.003, 0.16);
    o.connect(og).connect(out);
    o.start(t);
    o.stop(t + 0.25);

    // 2. knock transient on the wooden board
    const kn = this.noiseSrc(t, 0.05);
    const kf = ctx.createBiquadFilter();
    kf.type = 'bandpass';
    kf.frequency.value = 900 * vary;
    kf.Q.value = 1.2;
    const kg = this.env(t, 0.5, 0.001, 0.04);
    kn.connect(kf).connect(kg).connect(out);

    // 3. soft flesh (turkey, kiwi): muffled low noise
    if (p.soft > 0) {
      const s = this.noiseSrc(t, 0.12);
      const sf = ctx.createBiquadFilter();
      sf.type = 'lowpass';
      sf.frequency.setValueAtTime(1400, t);
      sf.frequency.exponentialRampToValueAtTime(250, t + 0.1);
      const sg = this.env(t, 0.45 * p.soft, 0.004, 0.1);
      s.connect(sf).connect(sg).connect(out);
    }

    // 4. crunch: many tiny crackles (apple, roasted skin, pineapple)
    const grains = Math.round(p.crunch * (rate > 10 ? 5 : 14));
    for (let i = 0; i < grains; i++) {
      const gt = t + Math.random() * 0.07 * (0.5 + p.crunch);
      const d = 0.004 + Math.random() * 0.012;
      const n = this.noiseSrc(gt, d);
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = p.crunchFreq * (0.6 + Math.random() * 1.0);
      f.Q.value = 3 + Math.random() * 4;
      const g = this.env(gt, (0.25 + Math.random() * 0.5) * p.crunch, 0.0008, d);
      n.connect(f).connect(g).connect(out);
    }

    // 5. juicy squelch: sweeping resonant filter + bubbly chirps
    if (p.juicy > 0) {
      const j = this.noiseSrc(t + 0.01, 0.22);
      const jf = ctx.createBiquadFilter();
      jf.type = 'bandpass';
      jf.Q.value = 6;
      jf.frequency.setValueAtTime(1800, t + 0.01);
      jf.frequency.exponentialRampToValueAtTime(350, t + 0.2);
      const jg = this.env(t + 0.01, 0.6 * p.juicy, 0.01, 0.2);
      j.connect(jf).connect(jg).connect(out);
      const bubbles = rate > 10 ? 1 : Math.round(2 + p.juicy * 3);
      for (let i = 0; i < bubbles; i++) {
        const bt = t + 0.03 + Math.random() * 0.12;
        const b = ctx.createOscillator();
        b.type = 'sine';
        const f0 = 500 + Math.random() * 900;
        b.frequency.setValueAtTime(f0, bt);
        b.frequency.exponentialRampToValueAtTime(f0 * 2.2, bt + 0.025);
        const bg = this.env(bt, 0.06 * p.juicy, 0.002, 0.03);
        b.connect(bg).connect(out);
        b.start(bt);
        b.stop(bt + 0.06);
      }
    }

    // 6. faint metallic ring of the cleaver
    const m = ctx.createOscillator();
    m.type = 'sine';
    m.frequency.value = 3150 * vary;
    const mg = this.env(t, 0.025, 0.002, 0.25);
    m.connect(mg).connect(out);
    m.start(t);
    m.stop(t + 0.3);
  }
}
