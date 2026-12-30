/**
 * Procedural, proximity-gated audio. No asset files: every sound is synthesised once into a
 * sample buffer (modal metal clanks, ratchets, servo whine, sand grains, gravel, engine pulses)
 * and then played through positional voices with a canyon reverb.
 */
import { clamp } from "../specimens/core/util";

const SOUND = 343;
const TAU = Math.PI * 2;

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
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** metres of rock/sand above the body; <= 0 when exposed */
  depth: number;
  radius: number;
  /** head height over the ground */
  height: number;
  /** 0..1 jaw activity */
  attack: number;
}

// ------------------------------------------------------------------ synthesis
type Buf = Float32Array;
const rand = (a: number, b: number) => a + Math.random() * (b - a);

class Synth {
  constructor(readonly sr: number) {}
  buf(sec: number) {
    return new Float32Array(Math.ceil(sec * this.sr));
  }
  /** Struck metal: a handful of inharmonic damped partials plus a contact click. Wraps for loops. */
  clank(o: Buf, t: number, f0: number, decay: number, amp: number) {
    const ratios = [1, 2.32, 3.87, 5.61, 7.93];
    const n = Math.floor(decay * 4 * this.sr),
      i0 = Math.floor(t * this.sr);
    for (let p = 0; p < ratios.length; p++) {
      const f = f0 * ratios[p] * rand(0.97, 1.03);
      if (f > this.sr * 0.45) continue;
      const k = 2 * Math.cos((TAU * f) / this.sr),
        fall = Math.exp(-(1 + p * 0.7) / (decay * this.sr));
      let y1 = Math.sin((TAU * f) / this.sr),
        y2 = 0,
        a = amp / (1 + p * 0.55);
      for (let i = 0; i < n; i++) {
        o[(i0 + i) % o.length] += y1 * a;
        const y = k * y1 - y2;
        y2 = y1;
        y1 = y;
        a *= fall;
      }
    }
    this.noise(o, t, 0.006, amp * 1.4, 0.9, 0.3);
  }
  /** Filtered noise burst with exponential decay. lp: 0..1 (1 = bright), hp: 0..1. */
  noise(o: Buf, t: number, dur: number, amp: number, lp: number, hp = 0, attack = 0.001) {
    const n = Math.floor(dur * this.sr),
      i0 = Math.floor(t * this.sr),
      na = Math.max(1, attack * this.sr);
    let a = 0,
      b = 0;
    for (let i = 0; i < n; i++) {
      a += lp * (Math.random() * 2 - 1 - a);
      b += hp * (a - b);
      const env = Math.min(1, i / na) * Math.exp((-4 * i) / n);
      o[(i0 + i) % o.length] += (a - (hp ? b : 0)) * env * amp;
    }
  }
  /** Gliding tone with a few harmonics; `buzz` adds gear-tooth amplitude modulation. */
  tone(o: Buf, t: number, dur: number, f0: number, f1: number, amp: number, harm = 3, buzz = 0, sustain = false) {
    const n = Math.floor(dur * this.sr),
      i0 = Math.floor(t * this.sr);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      ph += (TAU * f0 * Math.pow(f1 / f0, u)) / this.sr;
      let v = 0;
      for (let h = 1; h <= harm; h++) v += Math.sin(ph * h) / h;
      const env = sustain ? Math.min(1, u * 12, (1 - u) * 5) : Math.min(1, i / (0.004 * this.sr)) * Math.exp(-3.5 * u);
      const mod = buzz ? 0.55 + 0.45 * Math.sign(Math.sin((TAU * buzz * i) / this.sr)) : 1;
      o[(i0 + i) % o.length] += v * env * mod * amp;
    }
  }
  normalise(o: Buf, peak = 0.9) {
    let m = 0;
    for (let i = 0; i < o.length; i++) m = Math.max(m, Math.abs(o[i]));
    if (m > 0) for (let i = 0; i < o.length; i++) o[i] *= peak / m;
    return o;
  }

  sandLoop() {
    const o = this.buf(4);
    // thousands of tiny grains sliding, with slow surges
    for (let i = 0; i < 5200; i++) {
      const t = Math.random() * 4;
      const surge = 0.55 + 0.45 * Math.sin((TAU * t) / 1.33) * Math.sin((TAU * t) / 0.8);
      this.noise(o, t, rand(0.002, 0.014), rand(0.1, 1) * surge, rand(0.3, 0.85), rand(0.05, 0.25));
    }
    for (let t = 0; t < 4; t += 0.1) this.noise(o, t, 0.24, 0.35, 0.22, 0.03, 0.08);
    return this.normalise(o);
  }
  gravelLoop() {
    const o = this.buf(4);
    for (let i = 0; i < 700; i++) this.noise(o, Math.random() * 4, rand(0.008, 0.05), rand(0.2, 1), rand(0.08, 0.45), 0.02);
    for (let i = 0; i < 60; i++) this.clank(o, Math.random() * 4, rand(90, 260), rand(0.015, 0.05), rand(0.1, 0.35));
    for (let t = 0; t < 4; t += 0.12) this.noise(o, t, 0.3, 1.1, 0.025, 0.002, 0.09);
    return this.normalise(o);
  }
  /** The moving body: plate knocks, ratcheting joints, servos, hydraulic sighs. */
  mechLoop() {
    const o = this.buf(6);
    for (let i = 0; i < 46; i++) this.clank(o, Math.random() * 6, rand(130, 620), rand(0.03, 0.16), rand(0.2, 0.8));
    for (let i = 0; i < 9; i++) {
      // ratchet: a quick run of teeth
      const t = Math.random() * 6,
        gap = rand(0.028, 0.055),
        f = rand(900, 2100);
      const n = 4 + Math.floor(Math.random() * 9);
      for (let k = 0; k < n; k++) this.clank(o, t + k * gap, f * (1 + k * 0.012), 0.012, 0.32);
    }
    for (let i = 0; i < 11; i++) {
      const f = rand(180, 520);
      this.tone(o, Math.random() * 6, rand(0.25, 0.7), f, f * rand(0.6, 1.9), 0.13, 4, rand(38, 90), true);
    }
    for (let i = 0; i < 8; i++) this.noise(o, Math.random() * 6, rand(0.18, 0.45), 0.45, 0.8, 0.35, 0.05);
    return this.normalise(o);
  }
  engineLoop() {
    const o = this.buf(1);
    for (let i = 0; i < 40; i++) {
      const t = i / 40,
        a = [1, 0.7, 0.9, 0.62, 0.95, 0.75][i % 6];
      this.tone(o, t, 0.06, 118, 60, a, 4);
      this.noise(o, t, 0.022, a * 0.7, 0.16, 0.01);
    }
    return this.normalise(o, 0.8);
  }
  /** Mouthpieces unfolding, ratcheting back, then slamming shut. */
  jaw() {
    const o = this.buf(1.7);
    this.noise(o, 0, 0.35, 0.5, 0.85, 0.4, 0.03);
    for (let i = 0, t = 0.04; i < 17; i++) {
      this.clank(o, t, 620 + i * 55, 0.014, 0.34 + i * 0.012);
      t += 0.052 - i * 0.0019;
    }
    this.tone(o, 0.05, 0.75, 140, 460, 0.16, 5, 64, true);
    for (const [t, f] of [[0.84, 205], [0.875, 141], [0.93, 322]]) this.clank(o, t, f, 0.22, 1);
    this.noise(o, 0.84, 0.09, 1.3, 0.7, 0.05);
    this.tone(o, 0.84, 0.45, 95, 38, 0.8, 2);
    this.tone(o, 1.0, 0.5, 380, 110, 0.12, 5, 47, true);
    return this.normalise(o);
  }
  roar() {
    const o = this.buf(2.4);
    for (const d of [1, 1.013, 1.503]) this.tone(o, 0, 2.3, 58 * d, 41 * d, 0.3, 11, 23 + d * 7, true);
    for (const d of [1, 1.07]) this.tone(o, 0.15, 1.7, 232 * d, 150 * d, 0.09, 6, 31, true);
    for (let i = 0; i < 14; i++) this.clank(o, rand(0.1, 1.8), rand(110, 380), 0.08, rand(0.2, 0.5));
    this.noise(o, 0.1, 2, 0.5, 0.12, 0.01, 0.4);
    return this.normalise(o);
  }
  breach(sand: boolean) {
    const o = this.buf(2.6);
    this.tone(o, 0, 1.1, 72, 27, 1.1, 2);
    this.noise(o, 0, 1.3, 1.5, 0.05, 0.002, 0.01);
    if (sand) {
      this.noise(o, 0, 1.9, 0.75, 0.55, 0.12, 0.09);
      for (let i = 0; i < 1700; i++) {
        const t = Math.pow(Math.random(), 1.6) * 2.3;
        this.noise(o, t, rand(0.003, 0.018), rand(0.1, 0.7) * (1 - t / 2.6), rand(0.3, 0.8), 0.15);
      }
    } else {
      this.noise(o, 0, 0.12, 1.8, 0.75, 0.04);
      for (let i = 0; i < 150; i++) {
        const t = Math.pow(Math.random(), 2) * 2;
        this.noise(o, t, rand(0.015, 0.09), rand(0.2, 1) * (1 - t / 2.4), rand(0.07, 0.6), 0.02);
      }
      for (let i = 0; i < 16; i++) this.clank(o, Math.random() * 0.5, rand(120, 420), 0.03, 0.4);
    }
    return this.normalise(o);
  }
  /** Sheet metal and glass folding up. */
  crunch() {
    const o = this.buf(1.3);
    this.tone(o, 0, 0.45, 110, 34, 1, 3);
    this.noise(o, 0, 0.3, 1.4, 0.4, 0.02);
    for (let i = 0; i < 55; i++) {
      const t = Math.pow(Math.random(), 1.7) * 0.75;
      this.clank(o, t, rand(240, 1300), rand(0.008, 0.07), rand(0.2, 0.9) * (1 - t));
      this.noise(o, t, rand(0.01, 0.05), rand(0.3, 0.9), rand(0.2, 0.9), 0.1);
    }
    for (let i = 0; i < 40; i++) this.clank(o, rand(0.02, 0.6), rand(2800, 6500), 0.012, rand(0.05, 0.22));
    return this.normalise(o);
  }
  /** Cubes letting go and raining down. */
  scatter() {
    const o = this.buf(2.4);
    for (let i = 0; i < 260; i++) {
      const t = 0.05 + Math.pow(Math.random(), 1.4) * 2;
      this.clank(o, t, rand(700, 2900), rand(0.004, 0.018), rand(0.1, 0.6) * (1 - t / 2.3));
    }
    return this.normalise(o, 0.75);
  }
  impact() {
    const o = this.buf(0.6);
    this.tone(o, 0, 0.35, 150, 42, 1, 3);
    this.noise(o, 0, 0.2, 1, 0.25, 0.01);
    this.clank(o, 0, 310, 0.06, 0.5);
    this.clank(o, 0.03, 520, 0.04, 0.3);
    return this.normalise(o);
  }
  reverb() {
    const n = Math.ceil(2.4 * this.sr);
    const out = [new Float32Array(n), new Float32Array(n)];
    for (const c of out) {
      let a = 0;
      for (let i = 0; i < n; i++) {
        a += 0.35 * (Math.random() * 2 - 1 - a);
        c[i] = a * Math.pow(1 - i / n, 3.2);
      }
      // slap-back off the gorge walls
      for (const [t, g] of [[0.09, 0.5], [0.17, 0.38], [0.31, 0.24]]) c[Math.floor((t + Math.random() * 0.02) * this.sr)] += g * 4;
    }
    return out;
  }
}

// ------------------------------------------------------------------ voices
interface Loop {
  src: AudioBufferSourceNode;
  g: GainNode;
}
interface Voice {
  id: number;
  ground: Loop;
  mech: Loop;
  hydraulics: Loop;
  sub: OscillatorNode;
  sub2: OscillatorNode;
  subG: GainNode;
  lp: BiquadFilterNode;
  pan: StereoPannerNode;
}

type Shot = "jaw" | "roar" | "rock" | "sand" | "crunch" | "scatter" | "impact";

export class LevAudio {
  private ctx: AudioContext;
  private master: GainNode;
  private wet: GainNode;
  private shots: Record<Shot, AudioBuffer>;
  private voices: Voice[] = [];
  private engine: Loop;
  private engineLP: BiquadFilterNode;
  private tyres: Loop;
  private last = new Map<Shot, number>();
  private sand = false;

  constructor() {
    const ctx = (this.ctx = new AudioContext());
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 5;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = 0.8;
    this.master.connect(comp);

    const s = new Synth(ctx.sampleRate);
    const buffer = (...ch: Float32Array[]) => {
      const b = ctx.createBuffer(ch.length, ch[0].length, ctx.sampleRate);
      ch.forEach((c, i) => b.getChannelData(i).set(c));
      return b;
    };
    const conv = ctx.createConvolver();
    conv.buffer = buffer(...s.reverb());
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.22;
    this.wet.connect(conv).connect(this.master);

    this.shots = {
      jaw: buffer(s.jaw()),
      roar: buffer(s.roar()),
      rock: buffer(s.breach(false)),
      sand: buffer(s.breach(true)),
      crunch: buffer(s.crunch()),
      scatter: buffer(s.scatter()),
      impact: buffer(s.impact()),
    };
    const sandB = buffer(s.sandLoop()),
      gravelB = buffer(s.gravelLoop()),
      mechB = buffer(s.mechLoop()),
      engineB = buffer(s.engineLoop());
    this.groundBuffers = { sand: sandB, rock: gravelB };

    const loop = (b: AudioBuffer, out: AudioNode): Loop => {
      const src = ctx.createBufferSource();
      src.buffer = b;
      src.loop = true;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(g).connect(out);
      src.start(0, Math.random() * b.duration);
      return { src, g };
    };
    for (let i = 0; i < 4; i++) {
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 800;
      const pan = ctx.createStereoPanner();
      lp.connect(pan);
      pan.connect(this.master);
      pan.connect(this.wet);
      const sub = ctx.createOscillator(),
        sub2 = ctx.createOscillator(),
        subG = ctx.createGain();
      sub.type = "sine";
      sub2.type = "triangle";
      subG.gain.value = 0;
      sub.connect(subG);
      sub2.connect(subG);
      subG.connect(this.master);
      sub.start();
      sub2.start();
      this.voices.push({ id: -1, ground: loop(gravelB, lp), mech: loop(mechB, lp), hydraulics: loop(mechB, lp), sub, sub2, subG, lp, pan });
    }
    this.engineLP = ctx.createBiquadFilter();
    this.engineLP.type = "lowpass";
    this.engineLP.frequency.value = 500;
    this.engineLP.connect(this.master);
    this.engine = loop(engineB, this.engineLP);
    const tyreF = ctx.createBiquadFilter();
    tyreF.type = "lowpass";
    tyreF.frequency.value = 700;
    tyreF.connect(this.master);
    this.tyres = loop(gravelB, tyreF);
  }

  private groundBuffers: { sand: AudioBuffer; rock: AudioBuffer };

  setBiome(sand: boolean) {
    if (sand === this.sand) return;
    this.sand = sand;
    for (const v of this.voices) {
      const old = v.ground;
      const src = this.ctx.createBufferSource();
      src.buffer = sand ? this.groundBuffers.sand : this.groundBuffers.rock;
      src.loop = true;
      old.src.stop();
      old.src.disconnect();
      src.connect(old.g);
      src.start();
      v.ground = { src, g: old.g };
    }
  }

  resume() {
    void this.ctx.resume();
  }
  suspend() {
    void this.ctx.suspend();
  }
  mute(m: boolean) {
    this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.05);
  }
  dispose() {
    void this.ctx.close();
  }

  update(l: Listener, sources: Source[], engineSpeed: number, throttle: number) {
    const t = this.ctx.currentTime;
    const set = (p: AudioParam, v: number, k = 0.09) => p.setTargetAtTime(v, t, k);
    const ranked = sources
      .map((s) => ({ s, d: Math.hypot(s.x - l.x, s.y - l.y, s.z - l.z) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, this.voices.length);
    // keep each creature on the same voice so sounds never hop between bodies
    const ids = new Set(ranked.map((r) => r.s.id));
    for (const v of this.voices) if (!ids.has(v.id)) v.id = -1;
    for (const { s } of ranked)
      if (!this.voices.some((v) => v.id === s.id)) {
        const free = this.voices.find((v) => v.id === -1);
        if (free) free.id = s.id;
      }
    for (const v of this.voices) {
      const r = ranked.find((q) => q.s.id === v.id);
      if (!r) {
        set(v.ground.g.gain, 0);
        set(v.mech.g.gain, 0);
        set(v.hydraulics.g.gain, 0);
        set(v.subG.gain, 0);
        continue;
      }
      const { s, d } = r;
      const nx = (s.x - l.x) / (d || 1),
        ny = (s.y - l.y) / (d || 1),
        nz = (s.z - l.z) / (d || 1);
      // Doppler: positive radial velocity = receding = lower pitch
      const vr = clamp((s.vx - l.vx) * nx + s.vy * ny + (s.vz - l.vz) * nz, -90, 90);
      const dop = SOUND / (SOUND + vr * 2);
      const speed = Math.hypot(s.vx, s.vy, s.vz);
      const prox = 1 / (1 + (d / 34) ** 2);
      const exposed = s.depth <= 0;
      // louder and brighter the closer a buried body is to the surface
      const near = exposed ? 1 : s.depth > 9 ? 0 : 1 / (1 + s.depth / 3.5);
      // ploughing: loud when the body is at ground level, fading as it arcs away
      const contact = exposed ? clamp(1 - (s.height - s.radius) / 9, 0.25, 1) : near;
      const size = 2.5 / Math.max(1.8, s.radius);
      set(v.ground.g.gain, prox * contact * contact * 1.15 * clamp(speed / 22, 0.4, 1.3));
      set(v.ground.src.playbackRate, clamp((0.55 + speed / 55) * dop, 0.4, 1.8), 0.15);
      // the mechanical body is only clear in the open air
      set(v.mech.g.gain, prox * (exposed ? 0.95 : near * 0.14));
      set(v.mech.src.playbackRate, clamp((0.6 + speed / 60) * size * dop, 0.35, 1.7), 0.12);
      set(v.hydraulics.g.gain, prox * prox * (exposed ? 0.3 + s.attack * 0.6 : 0));
      set(v.hydraulics.src.playbackRate, clamp((1.45 + s.attack * 0.7) * size * dop, 0.5, 2.4), 0.12);
      set(v.lp.frequency, exposed ? 900 + 9000 * prox : 160 + 1500 * near * prox, 0.12);
      const f = (100 / s.radius) * dop;
      set(v.sub.frequency, f);
      set(v.sub2.frequency, f * 1.52);
      set(v.subG.gain, prox * (s.depth > 14 ? 0.04 : 0.12 + 0.2 * near), 0.15);
      set(v.pan.pan, clamp((nx * l.rx + nz * l.rz) * 0.85, -1, 1));
    }
    // three gears, pitched by road speed
    const gear = Math.min(2, Math.floor(engineSpeed / 13));
    const rev = engineSpeed - gear * 13;
    set(this.engine.src.playbackRate, 0.75 + rev * 0.075 + gear * 0.22, 0.07);
    set(this.engine.g.gain, engineSpeed > 0 ? 0.13 + Math.max(0, throttle) * 0.1 : 0);
    set(this.engineLP.frequency, 320 + Math.max(0, throttle) * 700);
    set(this.tyres.g.gain, Math.min(0.16, engineSpeed * 0.005));
    set(this.tyres.src.playbackRate, 0.8 + engineSpeed / 60);
  }

  private play(name: Shot, gain: number, pan = 0, rate = 1, gap = 0.09) {
    const c = this.ctx,
      t = c.currentTime;
    if (gain < 0.015 || t - (this.last.get(name) ?? -9) < gap) return;
    this.last.set(name, t);
    const src = c.createBufferSource();
    src.buffer = this.shots[name];
    src.playbackRate.value = rate * rand(0.92, 1.08);
    const g = c.createGain();
    g.gain.value = Math.min(1.4, gain);
    const p = c.createStereoPanner();
    p.pan.value = pan;
    src.connect(g).connect(p);
    p.connect(this.master);
    p.connect(this.wet);
    src.start(t);
  }

  private att(dist: number, ref = 45) {
    return 1 / (1 + (dist / ref) ** 2);
  }
  /** Rock/sand shear on entry or exit. */
  breach(dist: number, pan: number, exit: boolean) {
    this.play(this.sand ? "sand" : "rock", this.att(dist) * (exit ? 1.1 : 0.8), pan, exit ? 1 : 0.82, 0.16);
  }
  /** Mechanical mouthpieces on a lunge. */
  jaw(dist: number, pan: number, radius: number) {
    this.play("jaw", this.att(dist, 55) * 1.1, pan, 2.6 / radius, 0.35);
    this.play("roar", this.att(dist, 60) * 0.7, pan, 2.6 / radius, 2.5);
  }
  roar(dist: number, pan: number) {
    this.play("roar", Math.max(0.25, this.att(dist, 90)), pan, 0.8, 1);
    this.play("rock", this.att(dist, 80) * 0.8, pan, 0.6, 0.3);
  }
  crunch(dist: number, pan: number) {
    this.play("crunch", this.att(dist, 40) * 1.2, pan);
    this.play("scatter", this.att(dist, 35) * 0.9, pan, 1, 0.15);
  }
  grab(dist: number, pan: number) {
    this.play("jaw", this.att(dist, 55), pan, 1.5, 0.2);
    this.play("crunch", this.att(dist, 40) * 0.6, pan, 0.8);
  }
  rockfall(dist: number, pan: number) {
    this.play("rock", this.att(dist, 90) * 1.2, pan, 0.55, 0.1);
    this.play("scatter", this.att(dist, 60), pan, 0.6, 0.35);
    this.play("crunch", this.att(dist, 70), pan, 0.45, 0.2);
  }
  impact(force: number) {
    this.play("impact", clamp(force / 12, 0.1, 0.9), 0);
  }
}
