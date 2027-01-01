// Deterministic random numbers and noise. Everything that shapes the mine goes through here.

export function hashStr(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function hash2(a: number, b: number): number {
  let h = (a ^ Math.imul(b + 0x9e3779b9, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}

export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  int(a: number, b: number): number {
    return Math.floor(a + (b - a + 1) * this.next());
  }
  sign(): number {
    return this.next() < 0.5 ? -1 : 1;
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }
  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
}

const P = new Uint8Array(512);
{
  const r = new Rng(90210);
  const a = Array.from({ length: 256 }, (_, i) => i);
  r.shuffle(a);
  for (let i = 0; i < 512; i++) P[i] = a[i & 255];
}

function grad(h: number, x: number, y: number, z: number): number {
  const u = (h & 8) === 0 ? x : y;
  const k = h & 15;
  const v = k < 4 ? y : k === 12 || k === 14 ? x : z;
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

/** Classic gradient noise, about -1..1 */
export function noise3(x: number, y: number, z: number): number {
  const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
  const X = fx & 255, Y = fy & 255, Z = fz & 255;
  x -= fx; y -= fy; z -= fz;
  const u = x * x * x * (x * (x * 6 - 15) + 10);
  const v = y * y * y * (y * (y * 6 - 15) + 10);
  const w = z * z * z * (z * (z * 6 - 15) + 10);
  const A = P[X] + Y, AA = P[A] + Z, AB = P[A + 1] + Z;
  const B = P[X + 1] + Y, BA = P[B] + Z, BB = P[B + 1] + Z;
  const a0 = grad(P[AA], x, y, z), a1 = grad(P[BA], x - 1, y, z);
  const b0 = grad(P[AB], x, y - 1, z), b1 = grad(P[BB], x - 1, y - 1, z);
  const c0 = grad(P[AA + 1], x, y, z - 1), c1 = grad(P[BA + 1], x - 1, y, z - 1);
  const d0 = grad(P[AB + 1], x, y - 1, z - 1), d1 = grad(P[BB + 1], x - 1, y - 1, z - 1);
  const e = a0 + (a1 - a0) * u, f = b0 + (b1 - b0) * u;
  const g = c0 + (c1 - c0) * u, h = d0 + (d1 - d0) * u;
  const i = e + (f - e) * v, j = g + (h - g) * v;
  return i + (j - i) * w;
}

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
