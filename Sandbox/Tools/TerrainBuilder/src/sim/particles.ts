/** CPU splash particles, coupled both ways with the water simulation. */
import type { Vec3 } from "../terrain/types";

export const MAX_PARTICLES = 12000;
export const STRIDE = 9; // x y z size | vx vy vz kind | alpha

export const KIND = { drop: 0, mist: 1, foam: 2, rock: 3, stream: 4 } as const;

export interface WaterSample {
  floor: number;
  depth: number;
  vx: number;
  vz: number;
}

export interface WaterWorld {
  sample(x: number, z: number): WaterSample;
  /** radius > 0: volume neutral ripple, radius < 0: add water */
  drop(x: number, z: number, radius: number, strength: number): void;
}

interface P {
  kind: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  age: number;
  life: number;
  alpha: number;
  data: number;
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/** A splash unfolds over time: first the crown sheet, later the rebound jet. */
interface Event {
  type: "crown" | "jet";
  delay: number;
  age: number;
  duration: number;
  x: number;
  y: number;
  z: number;
  s: number;
  carry: number;
  phase: number;
}

export interface FallSpec {
  pos: Vec3;
  velocity: Vec3;
  /** width of the lip in metres */
  width: number;
  flow: number;
}

export class Particles {
  private list: P[] = [];
  private events: Event[] = [];
  private time = 0;
  readonly buffer = new Float32Array(MAX_PARTICLES * STRIDE);
  amount = 1;

  get count() {
    return this.list.length;
  }

  clear() {
    this.list.length = 0;
    this.events.length = 0;
  }

  private add(kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, alpha = 1, data = 0) {
    if (this.list.length >= MAX_PARTICLES) return;
    this.list.push({ kind, x, y, z, vx, vy, vz, size, life, alpha, age: 0, data });
  }

  /**
   * Impact splash: a crown sheet that breaks into fingers, a burst of fine spray,
   * then a Worthington jet rebounding from the collapsing cavity.
   */
  splash(w: WaterWorld, x: number, y: number, z: number, strength: number) {
    const s = strength * (0.4 + 0.6 * this.amount);
    if (s <= 0.01 || this.amount <= 0) return;
    const rs = Math.sqrt(s);
    const R = 0.14 + 0.24 * rs;
    const phase = rnd(0, 6.28);
    this.events.push({ type: "crown", delay: 0, age: 0, duration: 0.13 + 0.05 * rs, x, y, z, s, carry: 0, phase });
    if (s > 0.3) this.events.push({ type: "jet", delay: 0.2 + 0.08 * rs, age: 0, duration: 0.13, x, y, z, s, carry: 0, phase });

    // fine, fast spray thrown off at the moment of contact
    const spray = Math.round(150 * s * this.amount);
    for (let i = 0; i < spray; i++) {
      const a = rnd(0, Math.PI * 2);
      const out = rnd(0.3, 3.2) * (0.4 + rs * 0.7);
      this.add(KIND.drop, x + Math.cos(a) * R * 0.5, y + 0.03, z + Math.sin(a) * R * 0.5, Math.cos(a) * out, rnd(0.8, 3 + 2.6 * rs) * rnd(0.5, 1), Math.sin(a) * out, 0.006 + 0.012 * Math.random() ** 2, 3, 0.85);
    }
    for (let i = 0; i < Math.round(14 * s * this.amount); i++) {
      const a = rnd(0, Math.PI * 2);
      this.add(KIND.mist, x + Math.cos(a) * R * rnd(0, 1), y + rnd(0.08, 0.35), z + Math.sin(a) * R * rnd(0, 1), Math.cos(a) * rnd(0.2, 1), rnd(0.3, 1.3), Math.sin(a) * rnd(0.2, 1), rnd(0.18, 0.4) * (0.6 + s * 0.4), rnd(0.6, 1.4), 0.28);
    }
    for (let i = 0; i < Math.round(22 * s * this.amount); i++) {
      const a = rnd(0, Math.PI * 2);
      const d = R * Math.sqrt(Math.random()) * 1.7;
      this.add(KIND.foam, x + Math.cos(a) * d, y, z + Math.sin(a) * d, Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5, rnd(0.06, 0.18), rnd(1.5, 3.5), 0.8);
    }
    w.drop(x, z, R * 1.5, -0.2 * rs);
  }

  private runEvents(dt: number, w: WaterWorld) {
    for (let i = this.events.length - 1; i >= 0; i--) {
      const e = this.events[i];
      if (e.delay > 0) {
        e.delay -= dt;
        continue;
      }
      const step = Math.min(dt, e.duration - e.age);
      const u = e.age / e.duration;
      const rs = Math.sqrt(e.s);
      if (e.type === "crown") {
        const fingers = 9 + Math.round(5 * rs);
        e.carry += ((420 * e.s * this.amount) / e.duration) * step;
        const n = Math.floor(e.carry);
        e.carry -= n;
        const ring = 0.12 + 0.2 * rs + u * 0.16 * rs;
        for (let k = 0; k < n; k++) {
          // bias the particles towards the finger crests
          let a = rnd(0, Math.PI * 2);
          a -= (Math.sin(a * fingers + e.phase) * 0.55) / fingers;
          const crest = 0.5 + 0.5 * Math.cos(a * fingers + e.phase);
          const out = (0.75 + 0.9 * rs) * (1 - 0.4 * u) * rnd(0.93, 1.07);
          const up = (2 + 2.1 * rs) * (1 - 0.55 * u) * (0.72 + 0.4 * crest) * rnd(0.93, 1.05);
          const size = 0.017 + 0.019 * u + 0.01 * crest * Math.random();
          this.add(KIND.drop, e.x + Math.cos(a) * ring, e.y + 0.02, e.z + Math.sin(a) * ring, Math.cos(a) * out, up, Math.sin(a) * out, size, 3);
        }
      } else {
        e.carry += ((90 * e.s * this.amount) / e.duration) * step;
        const n = Math.floor(e.carry);
        e.carry -= n;
        const speed = (2.2 + 2.6 * rs) * (1 - 0.55 * u);
        for (let k = 0; k < n; k++) {
          this.add(KIND.drop, e.x + rnd(-0.03, 0.03), e.y + rnd(0, 0.12), e.z + rnd(-0.03, 0.03), rnd(-0.07, 0.07), speed * rnd(0.94, 1.04), rnd(-0.07, 0.07), (0.028 + 0.016 * rs) * (1 - 0.4 * u), 3);
        }
        if (e.age === 0) {
          // the bead that pinches off the tip of the jet
          this.add(KIND.drop, e.x, e.y + 0.2, e.z, 0, speed * 1.12, 0, 0.04 + 0.018 * rs, 3);
          w.drop(e.x, e.z, 0.35, 0.08 * e.s);
        }
      }
      e.age += step;
      if (e.age >= e.duration - 1e-5) this.events.splice(i, 1);
    }
  }

  /** A falling curtain: coherent strands at the lip that stretch and break into drops. */
  waterfall(f: FallSpec, dt: number, carry: number): number {
    const strands = Math.max(1, Math.round(f.width * 4.5));
    carry += f.flow * (0.7 + f.width * 0.8) * 420 * this.amount * dt;
    const n = Math.floor(carry);
    const h = Math.hypot(f.velocity[0], f.velocity[2]);
    const px = h > 0.01 ? -f.velocity[2] / h : 1;
    const pz = h > 0.01 ? f.velocity[0] / h : 0;
    for (let i = 0; i < n; i++) {
      const k = Math.floor(Math.random() * strands);
      const wobble = 0.035 * Math.sin(this.time * 3.1 + k * 2.4) + 0.02 * Math.sin(this.time * 7.7 + k * 5.1);
      const u = ((k + 0.5) / strands - 0.5) * f.width + wobble + rnd(-0.025, 0.025);
      // spread births over the frame so the sheet has no gaps
      const t = Math.random() * dt;
      const vy = f.velocity[1] - 9.81 * t;
      const pulse = 0.82 + 0.18 * Math.sin(this.time * 9 + k * 1.7);
      this.add(KIND.stream, f.pos[0] + px * u + f.velocity[0] * t, f.pos[1] + f.velocity[1] * t - 4.9 * t * t, f.pos[2] + pz * u + f.velocity[2] * t, f.velocity[0] + rnd(-0.04, 0.04), vy, f.velocity[2] + rnd(-0.04, 0.04), rnd(0.052, 0.072) * pulse, 5, 0.9, 0.0012);
    }
    return carry - n;
  }

  /** Heave a boulder: it splashes when it lands. */
  rock(x: number, y: number, z: number, size: number) {
    this.add(KIND.rock, x, y, z, rnd(-0.3, 0.3), 0, rnd(-0.3, 0.3), size, 8);
  }

  /** Falling water (pour tool, springs, drips). `volume` is returned to the simulation on impact. */
  pour(x: number, y: number, z: number, spread: number, count: number, speed: Vec3 = [0, 0, 0], volume = 0.004) {
    for (let i = 0; i < count; i++) {
      this.add(KIND.stream, x + rnd(-spread, spread), y + rnd(-0.15, 0.15), z + rnd(-spread, spread), speed[0] + rnd(-0.15, 0.15), speed[1] + rnd(-0.4, 0.1), speed[2] + rnd(-0.15, 0.15), rnd(0.012, 0.03), 5, 0.9, volume);
    }
  }

  /** wind-blown spray where the water is churning */
  spray(x: number, y: number, z: number, vx: number, vz: number, n: number) {
    for (let i = 0; i < n * this.amount; i++) {
      this.add(KIND.drop, x + rnd(-0.25, 0.25), y, z + rnd(-0.25, 0.25), vx * rnd(0.3, 1) + rnd(-0.5, 0.5), rnd(0.8, 2.6), vz * rnd(0.3, 1) + rnd(-0.5, 0.5), rnd(0.01, 0.03), 2, 0.8);
    }
    if (Math.random() < 0.4) this.add(KIND.mist, x, y + 0.15, z, vx * 0.3, rnd(0.2, 0.6), vz * 0.3, rnd(0.25, 0.55), 1.1, 0.3);
    this.add(KIND.foam, x, y, z, 0, 0, 0, rnd(0.08, 0.2), 2.5, 0.8);
  }

  update(dt: number, w: WaterWorld) {
    this.time += dt;
    this.runEvents(dt, w);

    const list = this.list;
    let n = 0;
    const born = list.length;
    for (let i = 0; i < born; i++) {
      const p = list[i];
      p.age += dt;
      if (p.age >= p.life) continue;
      let alive = true;
      if (p.kind === KIND.foam) {
        const s = w.sample(p.x, p.z);
        if (s.depth < 0.01) alive = false;
        else {
          p.vx += (s.vx - p.vx) * Math.min(1, dt * 2);
          p.vz += (s.vz - p.vz) * Math.min(1, dt * 2);
          p.x += p.vx * dt;
          p.z += p.vz * dt;
          p.y = s.floor + s.depth + 0.012;
        }
      } else {
        const g = p.kind === KIND.mist ? 0.8 : 9.81;
        p.vy -= g * dt;
        // quadratic air drag: small drops are braked much harder than big ones
        const speed = Math.hypot(p.vx, p.vy, p.vz);
        const k = p.kind === KIND.mist ? Math.max(0, 1 - 1.6 * dt) : p.kind === KIND.rock ? 1 : 1 / (1 + (0.0042 / p.size) * speed * dt);
        p.vx *= k;
        p.vy *= k;
        p.vz *= k;
        const nx = p.x + p.vx * dt;
        const nz = p.z + p.vz * dt;
        p.y += p.vy * dt;
        const s = w.sample(nx, nz);
        if (s.floor > 500 || s.floor > p.y + 0.6) {
          // hit a rock face: slide down it
          if (p.kind === KIND.rock) {
            p.vx *= -0.3;
            p.vz *= -0.3;
          } else {
            p.vx = 0;
            p.vz = 0;
            if (p.kind === KIND.drop) p.age += dt * 8;
          }
        } else {
          p.x = nx;
          p.z = nz;
          const surface = s.floor + s.depth;
          if (p.kind === KIND.stream) {
            // the sheet tears apart the longer it falls
            const tear = Math.min(1.4, p.age) * 2.6 * dt;
            p.vx += rnd(-tear, tear);
            p.vz += rnd(-tear, tear);
            p.size = Math.max(0.022, p.size - dt * 0.016 * p.age);
          }
          if (p.kind !== KIND.mist && p.vy < 0 && p.y <= surface + (p.kind === KIND.rock ? p.size * 0.3 : 0)) {
            alive = false;
            const wet = s.depth > 0.015;
            if (p.kind === KIND.rock) {
              if (wet) this.splash(w, p.x, surface, p.z, Math.min(2.2, p.size * 4));
              else this.dust(p.x, surface, p.z);
            } else if (p.kind === KIND.stream) {
              w.drop(p.x, p.z, -0.35, p.data);
              if (Math.random() < 0.08) w.drop(p.x, p.z, 0.3, -0.012);
              const hit = Math.min(6, Math.abs(p.vy));
              if (Math.random() < 0.45 * this.amount) {
                // plunge-pool splash: a low, outward cone
                const a = rnd(0, Math.PI * 2);
                const out = rnd(0.3, 0.32 * hit + 0.4);
                this.add(KIND.drop, p.x, surface + 0.02, p.z, Math.cos(a) * out, rnd(0.3, 0.5) * hit * rnd(0.5, 1), Math.sin(a) * out, 0.007 + 0.018 * Math.random() ** 2, 1.6, 0.85);
              }
              if (Math.random() < 0.12 * this.amount) this.add(KIND.mist, p.x, surface + 0.15, p.z, rnd(-0.6, 0.6), rnd(0.2, 0.9), rnd(-0.6, 0.6), rnd(0.25, 0.55), 1.6, 0.24);
              if (Math.random() < 0.08 * this.amount && wet) this.add(KIND.foam, p.x + rnd(-0.25, 0.25), surface, p.z + rnd(-0.25, 0.25), rnd(-0.4, 0.4), 0, rnd(-0.4, 0.4), rnd(0.06, 0.15), 2.5, 0.75);
            } else if (p.size > 0.026 && p.vy < -2.6) {
              // secondary droplets; too small to break up again
              for (let q = 0; q < 3; q++) {
                const a = rnd(0, Math.PI * 2);
                this.add(KIND.drop, p.x, surface + 0.02, p.z, Math.cos(a) * rnd(0.3, 1.2), -p.vy * rnd(0.15, 0.35), Math.sin(a) * rnd(0.3, 1.2), rnd(0.007, 0.014), 1.4, 0.8);
              }
              if (wet && Math.random() < 0.2) w.drop(p.x, p.z, 0.24, -p.size * 0.6);
            }
          }
          if (p.y < s.floor - 1) alive = false;
        }
        if (p.kind === KIND.mist) p.size += dt * 0.35;
      }
      if (alive) list[n++] = p;
    }
    // particles spawned during this update are kept as they are
    for (let i = born; i < list.length; i++) list[n++] = list[i];
    list.length = n;
  }

  private dust(x: number, y: number, z: number) {
    for (let i = 0; i < 40; i++) {
      this.add(KIND.drop, x, y + 0.05, z, rnd(-2, 2), rnd(0.5, 3), rnd(-2, 2), rnd(0.01, 0.03), 0.7, 0.35);
    }
  }

  /** Fill the vertex buffer, returns the number of live particles. */
  pack(): number {
    const b = this.buffer;
    let o = 0;
    for (const p of this.list) {
      const t = p.age / p.life;
      const fade = p.kind === KIND.mist ? Math.min(1, p.age * 6) * (1 - t) : p.kind === KIND.foam ? 1 - t * t : 1;
      b[o++] = p.x;
      b[o++] = p.y;
      b[o++] = p.z;
      b[o++] = p.size;
      b[o++] = p.vx;
      b[o++] = p.vy;
      b[o++] = p.vz;
      b[o++] = p.kind;
      b[o++] = p.alpha * fade;
    }
    return this.list.length;
  }
}
