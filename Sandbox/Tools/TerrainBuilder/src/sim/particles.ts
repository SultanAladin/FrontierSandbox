/** CPU splash particles, coupled both ways with the water simulation. */
import type { Vec3 } from "../terrain/types";

export const MAX_PARTICLES = 9000;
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

export class Particles {
  private list: P[] = [];
  private jets: { t: number; x: number; y: number; z: number; s: number }[] = [];
  readonly buffer = new Float32Array(MAX_PARTICLES * STRIDE);
  amount = 1;

  get count() {
    return this.list.length;
  }

  clear() {
    this.list.length = 0;
    this.jets.length = 0;
  }

  private add(kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, alpha = 1, data = 0) {
    if (this.list.length >= MAX_PARTICLES) return;
    this.list.push({ kind, x, y, z, vx, vy, vz, size, life, alpha, age: 0, data });
  }

  /** A splash with crown, spray, mist, foam and a delayed Worthington jet. */
  splash(w: WaterWorld, x: number, y: number, z: number, strength: number) {
    const s = strength * (0.4 + 0.6 * this.amount);
    if (s <= 0.01 || this.amount <= 0) return;
    const R = 0.25 + 0.4 * Math.sqrt(s);
    const up = 2.2 + 2.6 * Math.sqrt(s);
    const crown = Math.round(240 * s * this.amount);
    for (let i = 0; i < crown; i++) {
      const a = (i / crown) * Math.PI * 2 + rnd(-0.08, 0.08);
      // the crown breaks into fingers
      const finger = 0.75 + 0.25 * Math.sin(a * 11 + x * 3) + rnd(-0.2, 0.2);
      const out = rnd(0.5, 1.7) * (0.6 + Math.sqrt(s) * 0.7);
      this.add(KIND.drop, x + Math.cos(a) * R * 0.6, y + 0.03, z + Math.sin(a) * R * 0.6, Math.cos(a) * out, up * finger * rnd(0.45, 1), Math.sin(a) * out, rnd(0.018, 0.055), 3);
    }
    const spray = Math.round(160 * s * this.amount);
    for (let i = 0; i < spray; i++) {
      const a = rnd(0, Math.PI * 2);
      const out = rnd(0, 2.6) * Math.sqrt(s + 0.2);
      this.add(KIND.drop, x + rnd(-R, R) * 0.4, y + 0.05, z + rnd(-R, R) * 0.4, Math.cos(a) * out, rnd(0.6, up * 1.15), Math.sin(a) * out, rnd(0.009, 0.026), 3, 0.85);
    }
    for (let i = 0; i < Math.round(18 * s * this.amount); i++) {
      const a = rnd(0, Math.PI * 2);
      this.add(KIND.mist, x + Math.cos(a) * R * rnd(0, 1), y + rnd(0.1, 0.5), z + Math.sin(a) * R * rnd(0, 1), Math.cos(a) * rnd(0.2, 1), rnd(0.3, 1.6), Math.sin(a) * rnd(0.2, 1), rnd(0.25, 0.6) * (0.6 + s * 0.4), rnd(0.8, 1.7), 0.4);
    }
    for (let i = 0; i < Math.round(26 * s * this.amount); i++) {
      const a = rnd(0, Math.PI * 2);
      const d = R * Math.sqrt(Math.random()) * 1.5;
      this.add(KIND.foam, x + Math.cos(a) * d, y, z + Math.sin(a) * d, Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5, rnd(0.07, 0.24), rnd(1.5, 4), 0.85);
    }
    if (s > 0.35) this.jets.push({ t: 0.22 + 0.06 * s, x, y, z, s });
    w.drop(x, z, R, -0.22 * Math.sqrt(s));
  }

  /** Heave a boulder: it splashes when it lands. */
  rock(x: number, y: number, z: number, size: number) {
    this.add(KIND.rock, x, y, z, rnd(-0.3, 0.3), 0, rnd(-0.3, 0.3), size, 8);
  }

  /** Falling water (pour tool, springs, drips). `volume` is returned to the simulation on impact. */
  pour(x: number, y: number, z: number, spread: number, count: number, speed: Vec3 = [0, 0, 0], volume = 0.004) {
    for (let i = 0; i < count; i++) {
      this.add(KIND.stream, x + rnd(-spread, spread), y + rnd(-0.15, 0.15), z + rnd(-spread, spread), speed[0] + rnd(-0.15, 0.15), speed[1] + rnd(-0.4, 0.1), speed[2] + rnd(-0.15, 0.15), rnd(0.02, 0.045), 5, 0.9, volume);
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
    for (let i = this.jets.length - 1; i >= 0; i--) {
      const j = this.jets[i];
      j.t -= dt;
      if (j.t > 0) continue;
      this.jets.splice(i, 1);
      const n = Math.round(60 * j.s * this.amount);
      for (let k = 0; k < n; k++) {
        const f = k / n;
        this.add(KIND.drop, j.x + rnd(-0.05, 0.05), j.y + f * 0.3, j.z + rnd(-0.05, 0.05), rnd(-0.2, 0.2), 1.5 + f * (2.5 + 2.5 * Math.sqrt(j.s)), rnd(-0.2, 0.2), rnd(0.02, 0.055) * (1 - f * 0.5), 3);
      }
      w.drop(j.x, j.z, 0.4, 0.07 * j.s);
    }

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
        const drag = p.kind === KIND.mist ? 1.6 : p.kind === KIND.rock ? 0 : 0.35;
        p.vy -= g * dt;
        const k = Math.max(0, 1 - drag * dt);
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
          if (p.kind !== KIND.mist && p.vy < 0 && p.y <= surface + (p.kind === KIND.rock ? p.size * 0.3 : 0)) {
            alive = false;
            const wet = s.depth > 0.015;
            if (p.kind === KIND.rock) {
              if (wet) this.splash(w, p.x, surface, p.z, Math.min(2.2, p.size * 4));
              else this.dust(p.x, surface, p.z);
            } else if (p.kind === KIND.stream) {
              w.drop(p.x, p.z, -0.35, p.data);
              if (Math.random() < 0.35) w.drop(p.x, p.z, 0.3, -0.015);
              if (Math.random() < 0.6 * this.amount) this.add(KIND.drop, p.x, surface + 0.02, p.z, rnd(-1, 1), rnd(0.5, 1.9), rnd(-1, 1), rnd(0.008, 0.022), 1.5, 0.8);
              if (Math.random() < 0.09 * this.amount) this.add(KIND.mist, p.x, surface + 0.15, p.z, rnd(-0.4, 0.4), rnd(0.2, 0.7), rnd(-0.4, 0.4), rnd(0.2, 0.5), 1.2, 0.3);
              if (Math.random() < 0.12 * this.amount && wet) this.add(KIND.foam, p.x + rnd(-0.2, 0.2), surface, p.z + rnd(-0.2, 0.2), rnd(-0.3, 0.3), 0, rnd(-0.3, 0.3), rnd(0.07, 0.18), 2.5, 0.8);
            } else if (wet && p.size > 0.016 && Math.random() < 0.12) {
              w.drop(p.x, p.z, 0.24, -p.size * 0.9);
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
