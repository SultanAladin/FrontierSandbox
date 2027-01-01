// All sound is synthesised: engines, timber, rock, steam, horns, creatures, with a mine-sized echo.
import { clamp } from './rng';

export class Sound {
  ctx: AudioContext | null = null;
  vol = 0.8;
  private master!: GainNode; private wet!: GainNode; private dry!: GainNode; private verb!: ConvolverNode;
  private noise!: AudioBuffer;
  private eng: { o: OscillatorNode[]; g: GainNode; f: BiquadFilterNode } | null = null;
  private loops = new Map<string, { g: GainNode; f: BiquadFilterNode; src: AudioBufferSourceNode }>();
  private last = new Map<string, number>();

  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    try {
      const c = (this.ctx = new AudioContext());
      this.master = c.createGain(); this.master.gain.value = this.vol;
      const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 5;
      this.master.connect(comp); comp.connect(c.destination);
      this.dry = c.createGain(); this.wet = c.createGain(); this.wet.gain.value = 0.35;
      this.verb = c.createConvolver();
      const len = c.sampleRate * 2.6, ir = c.createBuffer(2, len, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); let lp = 0; for (let i = 0; i < len; i++) { const t = i / len, k = 0.5 - t * 0.42; lp += ((Math.random() * 2 - 1) - lp) * k; d[i] = lp * Math.pow(1 - t, 2.6) * (i < 900 ? i / 900 : 1) + (i % 5200 < 40 ? (Math.random() - 0.5) * 0.35 * Math.pow(1 - t, 4) : 0); } }
      this.verb.buffer = ir;
      this.dry.connect(this.master); this.wet.connect(this.verb); this.verb.connect(this.master);
      const nb = (this.noise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate)), nd = nb.getChannelData(0);
      for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
      const g = c.createGain(); g.gain.value = 0; const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 400; f.Q.value = 1.2;
      const o = [1, 0.5, 1.505, 2.01].map((m, i) => { const q = c.createOscillator(); q.type = i === 1 ? 'square' : 'sawtooth'; q.frequency.value = 50 * m; const a = c.createGain(); a.gain.value = [0.34, 0.3, 0.14, 0.1][i]; q.connect(a); a.connect(f); q.start(); return q; });
      f.connect(g); g.connect(this.dry); const s = c.createGain(); s.gain.value = 0.5; g.connect(s); s.connect(this.wet);
      this.eng = { o, g, f };
    } catch { this.ctx = null; }
  }
  setVolume(v: number) { this.vol = v; if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }
  setSpace(k: number) { if (this.ctx) this.wet.gain.setTargetAtTime(0.18 + 0.6 * k, this.ctx.currentTime, 0.4); }
  suspend() { void this.ctx?.suspend(); }
  resume() { void this.ctx?.resume(); }

  engine(rpm: number, load: number, on: boolean) {
    if (!this.ctx || !this.eng) return;
    const t = this.ctx.currentTime, f = 34 + rpm * 118;
    [1, 0.5, 1.505, 2.01].forEach((m, i) => this.eng!.o[i].frequency.setTargetAtTime(f * m * (1 + 0.006 * Math.sin(t * 31 + i)), t, 0.03));
    this.eng.f.frequency.setTargetAtTime(260 + rpm * 1500 + load * 900, t, 0.06);
    this.eng.g.gain.setTargetAtTime(on ? 0.09 + 0.12 * load + 0.05 * rpm : 0, t, 0.08);
  }

  /** continuous filtered-noise bed: wind, rumble, scrape, steam, water */
  loop(name: string, freq: number, q: number, gain: number, type: BiquadFilterType = 'bandpass') {
    if (!this.ctx) return;
    let l = this.loops.get(name);
    if (!l) {
      if (gain < 0.002) return;
      const src = this.ctx.createBufferSource(); src.buffer = this.noise; src.loop = true;
      const f = this.ctx.createBiquadFilter(); f.type = type; const g = this.ctx.createGain(); g.gain.value = 0;
      src.connect(f); f.connect(g); g.connect(this.dry); g.connect(this.wet); src.start(0, Math.random() * 2);
      l = { g, f, src }; this.loops.set(name, l);
    }
    const t = this.ctx.currentTime;
    l.f.frequency.setTargetAtTime(freq, t, 0.08); l.f.Q.value = q; l.g.gain.setTargetAtTime(gain, t, 0.1);
  }
  hushLoops() { if (this.ctx) for (const l of this.loops.values()) l.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1); }

  private ok(k: string, gap: number) { const n = performance.now() / 1000; if (n - (this.last.get(k) ?? -9) < gap) return false; this.last.set(k, n); return true; }
  private burst(dur: number, f0: number, f1: number, q: number, g: number, type: BiquadFilterType = 'bandpass', delay = 0, wet = 1) {
    const c = this.ctx!; const t = c.currentTime + delay, s = c.createBufferSource(); s.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const a = c.createGain(); a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(g, t + 0.006); a.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    s.connect(f); f.connect(a); a.connect(this.dry); const w = c.createGain(); w.gain.value = wet; a.connect(w); w.connect(this.wet); s.start(t, Math.random() * 2, dur + 0.1);
  }
  private tone(type: OscillatorType, f: [number, number][], dur: number, g: number, lp = 4000, delay = 0, vib = 0) {
    const c = this.ctx!; const t = c.currentTime + delay, o = c.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f[0][1], t); for (const [dt, v] of f) o.frequency.linearRampToValueAtTime(v, t + dt + 0.001);
    if (vib) { const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = 6 + Math.random() * 4; lg.gain.value = vib; l.connect(lg); lg.connect(o.frequency); l.start(t); l.stop(t + dur); }
    const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = lp;
    const a = c.createGain(); a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(g, t + Math.min(0.05, dur * 0.2)); a.gain.setValueAtTime(g, t + dur * 0.6); a.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(fl); fl.connect(a); a.connect(this.dry); a.connect(this.wet); o.start(t); o.stop(t + dur + 0.05);
  }

  play(n: string, d = 0, k = 1) {
    if (!this.ctx) return;
    const g = k * clamp(1 - d / 130, 0, 1) ** 1.5;
    if (g < 0.02) return;
    switch (n) {
      case 'crack': if (this.ok(n, 0.05)) { this.burst(0.09, 3200, 700, 1.5, 0.55 * g); this.burst(0.22, 900, 200, 2, 0.4 * g, 'bandpass', 0.02); } break;
      case 'creak': if (this.ok(n, 0.3)) { const f = 90 + Math.random() * 90; this.tone('sawtooth', [[0, f], [0.25, f * 1.35], [0.6, f * 0.8], [1, f * 1.1]], 1.05, 0.1 * g, 900, 0, 16); } break;
      case 'groan': if (this.ok(n, 0.8)) { this.tone('sawtooth', [[0, 46], [0.7, 61], [1.5, 38]], 1.7, 0.3 * g, 260, 0, 5); this.burst(1.7, 130, 60, 1, 0.5 * g, 'lowpass'); } break;
      case 'rock': if (this.ok(n, 0.035)) { this.burst(0.3, 420, 70, 0.8, 0.85 * g, 'lowpass'); this.burst(0.07, 1900, 600, 1, 0.22 * g); } break;
      case 'collapse': if (this.ok(n, 0.4)) { this.burst(2.6, 300, 45, 0.6, 1.5 * g, 'lowpass'); this.burst(1.4, 900, 120, 0.7, 0.6 * g, 'bandpass', 0.08); this.tone('sine', [[0, 62], [1.4, 27]], 1.6, 0.8 * g); } break;
      case 'boom': if (this.ok(n, 0.1)) { this.burst(0.12, 5200, 500, 0.5, 1.1 * g, 'lowpass'); this.burst(2.8, 520, 36, 0.5, 1.9 * g, 'lowpass'); this.tone('sine', [[0, 98], [0.5, 34], [1.5, 24]], 1.7, 1.1 * g); } break;
      case 'hit': if (this.ok(n, 0.12)) { this.burst(0.2, 1500, 160, 1, 0.8 * g); this.tone('triangle', [[0, 190], [0.1, 88]], 0.22, 0.5 * g); } break;
      case 'clang': if (this.ok(n, 0.1)) { for (const f of [523, 811, 1297]) this.tone('sine', [[0, f], [0.5, f * 0.99]], 0.55, 0.11 * g); this.burst(0.05, 4000, 2000, 1, 0.3 * g); } break;
      case 'horn': if (this.ok(n, 0.5)) { for (const f of [233, 277, 349, 466]) this.tone('sawtooth', [[0, f * 0.96], [0.12, f], [1.5, f * 0.985]], 1.7, 0.16 * g, 1500); } break;
      case 'tram': if (this.ok(n, 0.3)) { for (const q of [0, 0.34]) for (const f of [370, 466]) this.tone('square', [[0, f], [0.2, f]], 0.24, 0.12 * g, 1300, q); } break;
      case 'bell': if (this.ok(n, 0.3)) for (const f of [988, 1976, 2960]) this.tone('sine', [[0, f], [0.6, f]], 0.5, 0.09 * g); break;
      case 'screech': if (this.ok(n, 0.35)) { const f = 1700 + Math.random() * 900; this.tone('sawtooth', [[0, f], [0.4, f * 1.18], [0.9, f * 0.9]], 0.95, 0.075 * g, 5200, 0, 60); this.burst(0.9, 3400, 2500, 7, 0.28 * g); } break;
      case 'hiss': if (this.ok(n, 0.2)) this.burst(1.3, 5200, 2600, 0.7, 0.42 * g, 'highpass'); break;
      case 'spider': if (this.ok(n, 0.5)) { this.burst(1.2, 3000, 1400, 2, 0.5 * g); for (let i = 0; i < 9; i++) this.burst(0.03, 1900, 900, 4, 0.5 * g, 'bandpass', i * 0.075 + Math.random() * 0.03); this.tone('sawtooth', [[0, 84], [0.5, 128], [1.1, 56]], 1.2, 0.17 * g, 700, 0, 24); } break;
      case 'leg': if (this.ok(n, 0.06)) { this.burst(0.16, 700, 110, 1, 0.7 * g); this.burst(0.04, 2800, 1500, 2, 0.28 * g); } break;
      case 'silk': if (this.ok(n, 0.16)) this.burst(0.3, 1800, 4200, 3.5, 0.2 * g); break;
      case 'tear': if (this.ok(n, 0.08)) this.burst(0.34, 1300, 5200, 1.3, 0.55 * g); break;
      case 'buzz': if (this.ok(n, 0.25)) this.tone('square', [[0, 100], [0.15, 100]], 0.16 + Math.random() * 0.2, 0.04 * g, 2400, 0, 30); break;
      case 'glass': if (this.ok(n, 0.08)) { this.burst(0.25, 7200, 3600, 2, 0.34 * g); this.burst(0.05, 3000, 1000, 1, 0.3 * g); } break;
      case 'splash': if (this.ok(n, 0.3)) this.burst(0.7, 1500, 420, 0.6, 0.6 * g); break;
      case 'boost': if (this.ok(n, 0.4)) { this.burst(0.7, 400, 2400, 0.8, 0.4 * g); } break;
      case 'repair': if (this.ok(n, 0.3)) { this.tone('triangle', [[0, 440], [0.1, 660], [0.2, 880]], 0.35, 0.22); } break;
      case 'whoosh': if (this.ok(n, 0.3)) this.burst(0.42, 500, 1700, 0.9, 0.42 * g); break;
      case 'rumble': if (this.ok(n, 2)) this.burst(4, 90, 40, 0.8, 0.5 * g, 'lowpass'); break;
      case 'drip': if (this.ok(n, 0.2)) { const f = 900 + Math.random() * 900; this.tone('sine', [[0, f], [0.05, f * 1.5]], 0.07, 0.1 * g); } break;
      case 'tick': if (this.ok(n, 0.1)) this.tone('square', [[0, 1200], [0.03, 900]], 0.04, 0.06); break;
    }
  }
}
