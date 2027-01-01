import * as THREE from "three";

export const V3 = THREE.Vector3;
export type Vec3 = THREE.Vector3;
export const TAU = Math.PI * 2;

export const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const damp = (cur: number, target: number, rate: number, dt: number) =>
  target + (cur - target) * Math.exp(-rate * dt);
export const dampV = (cur: Vec3, target: Vec3, rate: number, dt: number) =>
  cur.lerp(target, 1 - Math.exp(-rate * dt));

export function rng(seed: number) {
  let a = seed >>> 0;
  const f = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Object.assign(f, {
    range: (lo: number, hi: number) => lo + (hi - lo) * f(),
    pick: <T,>(arr: T[]) => arr[Math.floor(f() * arr.length)],
  });
}
export type Rng = ReturnType<typeof rng>;

function hash2(x: number, y: number) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Smooth value noise in [0,1]; `per` makes it tile. */
export function noise2(x: number, y: number, per = 0) {
  let xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  let x1 = xi + 1, y1 = yi + 1;
  if (per) {
    xi = ((xi % per) + per) % per; x1 = ((x1 % per) + per) % per;
    yi = ((yi % per) + per) % per; y1 = ((y1 % per) + per) % per;
  }
  const a = hash2(xi, yi), b = hash2(x1, yi), c = hash2(xi, y1), d = hash2(x1, y1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x: number, y: number, oct: number, per = 0) {
  let s = 0, a = 0.5, n = 0;
  for (let i = 0; i < oct; i++) {
    s += a * noise2(x, y, per);
    n += a; a *= 0.5; x = x * 2 + (per ? 0 : 17.3); y = y * 2 + (per ? 0 : 9.1); per *= 2;
  }
  return s / n;
}

/** Second-order spring: under-damped values give wind-up and follow-through. */
export class Spring {
  v = 0;
  constructor(public x = 0, public w = 8, public z = 0.7) {}
  step(target: number, dt: number) {
    const n = Math.max(1, Math.ceil(dt * 120)), h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (this.w * this.w * (target - this.x) - 2 * this.z * this.w * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}
export class SpringV {
  v = new V3();
  constructor(public x = new V3(), public w = 6, public z = 0.8) {}
  step(target: Vec3, dt: number) {
    const n = Math.max(1, Math.ceil(dt * 120)), h = dt / n;
    const k = this.w * this.w, c = 2 * this.z * this.w;
    for (let i = 0; i < n; i++) {
      this.v.x += (k * (target.x - this.x.x) - c * this.v.x) * h;
      this.v.y += (k * (target.y - this.x.y) - c * this.v.y) * h;
      this.v.z += (k * (target.z - this.x.z) - c * this.v.z) * h;
      this.x.addScaledVector(this.v, h);
    }
    return this.x;
  }
}

/** Merge indexed geometries that share the same attribute layout. */
export function mergeGeo(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  const names = Object.keys(list[0].attributes);
  let vc = 0, ic = 0;
  for (const g of list) {
    vc += g.attributes.position.count;
    ic += g.index ? g.index.count : g.attributes.position.count;
  }
  for (const n of names) {
    const size = list[0].attributes[n].itemSize;
    const arr = new Float32Array(vc * size);
    let o = 0;
    for (const g of list) {
      arr.set(g.attributes[n].array as Float32Array, o);
      o += g.attributes[n].count * size;
    }
    out.setAttribute(n, new THREE.BufferAttribute(arr, size));
  }
  const idx = new Uint32Array(ic);
  let vo = 0, io = 0;
  for (const g of list) {
    if (g.index) for (let i = 0; i < g.index.count; i++) idx[io++] = g.index.getX(i) + vo;
    else for (let i = 0; i < g.attributes.position.count; i++) idx[io++] = i + vo;
    vo += g.attributes.position.count;
  }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}
