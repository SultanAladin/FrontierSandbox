/** tiny synthesised soundscape – no asset files */
export class Audio {
  private ctx?: AudioContext;
  private master?: GainNode;
  private noiseBuf?: AudioBuffer;
  enabled = false;

  setEnabled(on: boolean) {
    this.enabled = on;
    if (on && !this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 2;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      // wind bed
      this.noise(120, 220, 0, 0.12, true);
    }
    if (this.ctx) {
      void this.ctx.resume();
      this.master!.gain.value = on ? 0.8 : 0;
    }
  }

  private noise(f0: number, f1: number, dur: number, vol: number, loop = false) {
    if (!this.ctx || !this.enabled) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf!;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(f0, t);
    const g = c.createGain();
    if (loop) {
      f.frequency.value = f1;
      g.gain.value = vol;
    } else {
      f.frequency.exponentialRampToValueAtTime(f1, t + dur);
      g.gain.setValueAtTime(0.001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.2);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    }
    src.connect(f).connect(g).connect(this.master!);
    src.start();
    if (!loop) src.stop(t + dur + 0.05);
  }

  private tone(f0: number, f1: number, dur: number, vol: number) {
    if (!this.ctx || !this.enabled) return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 420;
    const g = c.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(f).connect(g).connect(this.master!);
    o.start();
    o.stop(t + dur);
  }

  rumble() { this.noise(90, 40, 1.4, 1.4); }
  whoosh() { this.noise(250, 2200, 0.5, 0.7); }
  crunch() { this.noise(1600, 120, 0.35, 1.5); this.tone(110, 35, 0.6, 0.5); }
  growl() { this.tone(70, 48, 1.6, 0.35); }
}
