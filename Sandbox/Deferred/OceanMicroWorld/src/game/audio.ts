import { clamp } from "./util";

/** Fully procedural WebAudio soundscape. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private osc: OscillatorNode[] = [];
  private eg!: GainNode;
  private ef!: BiquadFilterNode;
  private wg!: GainNode;
  private noise!: AudioBuffer;
  muted = false;

  start() {
    if (this.ctx) return void this.ctx.resume();
    const c = (this.ctx = new AudioContext());
    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(c.destination);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) {
      last = last * 0.6 + (Math.random() * 2 - 1) * 0.4;
      d[i] = last;
    }
    this.ef = c.createBiquadFilter();
    this.ef.type = "lowpass";
    this.eg = c.createGain();
    this.eg.gain.value = 0;
    this.ef.connect(this.eg).connect(this.master);
    for (const [type, mult] of [["sawtooth", 1], ["square", 0.5]] as [OscillatorType, number][]) {
      const o = c.createOscillator();
      o.type = type;
      o.frequency.value = 60 * mult;
      o.connect(this.ef);
      o.start();
      this.osc.push(o);
    }
    const src = c.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 900;
    f.Q.value = 0.4;
    this.wg = c.createGain();
    src.connect(f).connect(this.wg).connect(this.master);
    src.start();
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.value = m ? 0 : 0.5;
  }

  update(speed: number, throttle: number, active: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const f = 48 + speed * 3.2 + Math.abs(throttle) * 38;
    this.osc[0].frequency.setTargetAtTime(f, t, 0.08);
    this.osc[1].frequency.setTargetAtTime(f * 0.503, t, 0.08);
    this.ef.frequency.setTargetAtTime(240 + Math.abs(throttle) * 800 + speed * 14, t, 0.1);
    this.eg.gain.setTargetAtTime(active ? 0.05 + Math.abs(throttle) * 0.09 : 0, t, 0.1);
    this.wg.gain.setTargetAtTime(0.1 + clamp(speed / 30, 0, 1) * 0.45, t, 0.15);
  }

  burst(strength: number, freq = 700, dur = 1.4) {
    const c = this.ctx;
    if (!c || strength < 0.02) return;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(freq * 4, c.currentTime);
    f.frequency.exponentialRampToValueAtTime(freq * 0.4, c.currentTime + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(Math.min(strength, 1.6), c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
    s.connect(f).connect(g).connect(this.master);
    s.start(0, Math.random() * 0.4);
    s.stop(c.currentTime + dur);
  }

  dispose() {
    void this.ctx?.close();
    this.ctx = null;
  }
}
