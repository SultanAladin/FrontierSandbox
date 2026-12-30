/** Procedural, proximity-gated audio. No asset files. */
import { clamp } from "../specimens/core/util";

const SOUND = 343;

export interface Listener {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  /** camera right vector for panning */
  rx: number;
  rz: number;
}
export interface Source {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** metres of rock/sand above the body; <= 0 when exposed */
  depth: number;
  radius: number;
}

interface Voice {
  osc: OscillatorNode;
  sub: OscillatorNode;
  lp: BiquadFilterNode;
  g: GainNode;
  pan: StereoPannerNode;
}

export class LevAudio {
  private ctx: AudioContext;
  private master: GainNode;
  private noise: AudioBuffer;
  private rumbleG: GainNode;
  private rumbleF: BiquadFilterNode;
  private gritG: GainNode;
  private gritF: BiquadFilterNode;
  private engine: OscillatorNode[] = [];
  private engineG: GainNode;
  private voices: Voice[] = [];

  constructor() {
    const ctx = (this.ctx = new AudioContext());
    const comp = ctx.createDynamicsCompressor();
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = 0.7;
    this.master.connect(comp);
    const len = ctx.sampleRate * 3;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let b = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b = (b + 0.02 * w) / 1.02;
      d[i] = b * 2.6 + w * 0.12;
    }
    const loop = (type: BiquadFilterType, f: number, q: number) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const flt = ctx.createBiquadFilter();
      flt.type = type;
      flt.frequency.value = f;
      flt.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(flt).connect(g).connect(this.master);
      src.start(0, Math.random() * 2);
      return [flt, g] as const;
    };
    [this.rumbleF, this.rumbleG] = loop("lowpass", 90, 1.2);
    [this.gritF, this.gritG] = loop("bandpass", 520, 0.8);
    const elp = ctx.createBiquadFilter();
    elp.type = "lowpass";
    elp.frequency.value = 420;
    this.engineG = ctx.createGain();
    this.engineG.gain.value = 0;
    elp.connect(this.engineG).connect(this.master);
    for (const type of ["sawtooth", "square"] as OscillatorType[]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = 45;
      o.connect(elp);
      o.start();
      this.engine.push(o);
    }
    for (let i = 0; i < 3; i++) {
      const osc = ctx.createOscillator(),
        sub = ctx.createOscillator(),
        lp = ctx.createBiquadFilter(),
        g = ctx.createGain(),
        pan = ctx.createStereoPanner();
      osc.type = "sawtooth";
      sub.type = "triangle";
      lp.type = "lowpass";
      lp.frequency.value = 260;
      g.gain.value = 0;
      osc.connect(lp);
      sub.connect(lp);
      lp.connect(g).connect(pan).connect(this.master);
      osc.start();
      sub.start();
      this.voices.push({ osc, sub, lp, g, pan });
    }
  }

  resume() {
    void this.ctx.resume();
  }
  mute(m: boolean) {
    this.master.gain.setTargetAtTime(m ? 0 : 0.7, this.ctx.currentTime, 0.05);
  }
  dispose() {
    void this.ctx.close();
  }

  update(l: Listener, sources: Source[], engineSpeed: number, throttle: number) {
    const t = this.ctx.currentTime;
    let rumble = 0,
      grit = 0,
      cut = 70;
    const ranked = sources
      .map((s) => ({ s, d: Math.hypot(s.x - l.x, s.y - l.y, s.z - l.z) }))
      .sort((a, b) => a.d - b.d);
    for (const { s, d } of ranked) {
      const prox = 1 / (1 + (d / 34) ** 2);
      if (s.depth > 0) {
        // louder and brighter the closer the body is to the surface
        const near = 1 / (1 + s.depth / 5);
        rumble = Math.max(rumble, prox * (0.25 + 0.75 * near) * (s.depth > 18 ? 0.3 : 1));
        grit = Math.max(grit, prox * near * near);
        cut = Math.max(cut, 55 + 190 * near * prox);
      } else rumble = Math.max(rumble, prox * 0.35);
    }
    this.rumbleG.gain.setTargetAtTime(rumble * 1.5, t, 0.12);
    this.rumbleF.frequency.setTargetAtTime(cut, t, 0.15);
    this.gritG.gain.setTargetAtTime(grit * 0.55, t, 0.1);
    this.gritF.frequency.setTargetAtTime(380 + grit * 500, t, 0.1);
    this.voices.forEach((v, i) => {
      const r = ranked[i];
      if (!r) return void v.g.gain.setTargetAtTime(0, t, 0.1);
      const { s, d } = r;
      const nx = (s.x - l.x) / (d || 1),
        ny = (s.y - l.y) / (d || 1),
        nz = (s.z - l.z) / (d || 1);
      // Doppler: positive radial velocity = receding = lower pitch
      const vr = clamp((s.vx - l.vx) * nx + s.vy * ny + (s.vz - l.vz) * nz, -90, 90);
      const k = SOUND / (SOUND + vr * 2.2);
      const f = (150 / s.radius) * k;
      v.osc.frequency.setTargetAtTime(f, t, 0.06);
      v.sub.frequency.setTargetAtTime(f * 0.5, t, 0.06);
      const exposed = s.depth <= 0 ? 1 : 0;
      v.g.gain.setTargetAtTime((exposed * 0.3) / (1 + (d / 22) ** 2), t, 0.08);
      v.lp.frequency.setTargetAtTime(160 + 500 / (1 + d / 20), t, 0.1);
      v.pan.pan.setTargetAtTime(clamp((nx * l.rx + nz * l.rz) * 0.85, -1, 1), t, 0.08);
    });
    this.engine[0].frequency.setTargetAtTime(38 + ((engineSpeed % 12) + engineSpeed * 0.35) * 3.4, t, 0.05);
    this.engine[1].frequency.setTargetAtTime(19 + engineSpeed * 1.25, t, 0.05);
    this.engineG.gain.setTargetAtTime(0.045 + Math.abs(throttle) * 0.035, t, 0.1);
  }

  private burst(type: BiquadFilterType, f0: number, f1: number, dur: number, gain: number, pan: number, q = 1) {
    if (gain < 0.01) return;
    const c = this.ctx,
      t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    const p = c.createStereoPanner();
    p.pan.value = pan;
    src.connect(f).connect(g).connect(p).connect(this.master);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  }
  private tone(type: OscillatorType, f0: number, f1: number, dur: number, gain: number, pan = 0, delay = 0) {
    if (gain < 0.01) return;
    const c = this.ctx,
      t = c.currentTime + delay;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    const p = c.createStereoPanner();
    p.pan.value = pan;
    o.connect(g).connect(p).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** Rock/sand shear on entry or exit. */
  breach(dist: number, pan: number, sand: boolean, exit: boolean) {
    const a = 1 / (1 + (dist / 45) ** 2);
    this.burst(sand ? "lowpass" : "bandpass", sand ? 2600 : 1500, sand ? 180 : 140, exit ? 1.5 : 1.1, a * (sand ? 0.9 : 1.6), pan, 0.7);
    this.burst("lowpass", 220, 45, 1.8, a * 1.4, pan);
    this.tone("sine", 70, 24, 0.9, a * 0.8, pan);
    if (!sand) for (let i = 0; i < 4; i++) this.tone("square", 900 - i * 130, 120, 0.06, a * 0.12, pan, i * 0.05 + Math.random() * 0.1);
  }
  /** Mechanical/organic mouthpiece resonance on a lunge. */
  jaw(dist: number, pan: number) {
    const a = 1 / (1 + (dist / 40) ** 2);
    this.burst("bandpass", 240, 1100, 1.1, a * 1.3, pan, 9);
    this.burst("bandpass", 420, 190, 1.4, a, pan, 14);
    this.tone("sawtooth", 62, 148, 0.8, a * 0.2, pan);
    this.tone("sawtooth", 66, 139, 0.8, a * 0.2, pan);
    for (let i = 0; i < 3; i++) this.tone("square", 1700, 380, 0.05, a * 0.14, pan, 0.75 + i * 0.09);
  }
  impact(force: number) {
    const a = clamp(force / 12, 0.1, 1);
    this.burst("lowpass", 900, 80, 0.35, a, 0);
    this.tone("triangle", 190, 40, 0.28, a * 0.45);
  }
}
