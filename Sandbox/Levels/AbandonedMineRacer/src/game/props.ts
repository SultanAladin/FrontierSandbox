// Prop geometry library (built in code, one merged geometry per prop) and the instanced pool that draws them.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { noise3, Rng } from './rng';
import { L_CHITIN, L_MOSS, L_PLAIN, L_ROCK, L_RUST, L_SALT, L_SILK, L_WOOD, makeSignAtlas, makeUberMaterial, makeWebTexture, shared } from './materials';

export interface Surf { l: number; c?: number | [number, number, number]; r?: number; m?: number; e?: number }
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const M4 = THREE.Matrix4;

/** merges primitives, keeping per-vertex material data */
export class GB {
  p: number[] = []; n: number[] = []; u: number[] = []; c: number[] = []; s: number[] = []; i: number[] = [];
  add(g: THREE.BufferGeometry, m: THREE.Matrix4 | null, f: Surf, uvMode: 'keep' | 'box' = 'box', us = 1, vs = 1): this {
    const base = this.p.length / 3;
    const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
    const col = new THREE.Color();
    if (Array.isArray(f.c)) col.setRGB(f.c[0], f.c[1], f.c[2]); else col.set(f.c ?? 0xffffff);
    const nm = m ? new THREE.Matrix3().getNormalMatrix(m) : null;
    const v = V(0, 0, 0), w = V(0, 0, 0), sc = V(1, 1, 1);
    if (m) sc.setFromMatrixScale(m);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i); w.fromBufferAttribute(nor, i);
      if (uvMode === 'box') {
        const a = Math.abs(w.x), b = Math.abs(w.y), d = Math.abs(w.z);
        const X = v.x * sc.x, Y = v.y * sc.y, Z = v.z * sc.z;
        if (b >= a && b >= d) this.u.push(X, Z); else if (a >= d) this.u.push(Z, Y); else this.u.push(X, Y);
      } else this.u.push(uv.getX(i) * us, uv.getY(i) * vs);
      if (m) { v.applyMatrix4(m); w.applyMatrix3(nm!).normalize(); }
      this.p.push(v.x, v.y, v.z); this.n.push(w.x, w.y, w.z); this.c.push(col.r, col.g, col.b);
      this.s.push(f.l, f.r ?? 0.9, f.m ?? 0, f.e ?? 0);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.i.push(base + g.index.getX(i));
    else for (let i = 0; i < pos.count; i++) this.i.push(base + i);
    return this;
  }
  box(x: number, y: number, z: number, w: number, h: number, d: number, f: Surf, rot?: [number, number, number], bevel = 0): this {
    const g = bevel ? new RoundedBoxGeometry(w, h, d, 2, bevel) : new THREE.BoxGeometry(w, h, d);
    return this.add(g, mat(x, y, z, rot), f);
  }
  /** cylinder from a to b */
  rod(a: THREE.Vector3, b: THREE.Vector3, r: number, f: Surf, r2 = r, seg = 8): this {
    const d = b.clone().sub(a), L = d.length();
    const m = new M4().compose(a.clone().add(b).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize()), V(1, 1, 1));
    return this.add(new THREE.CylinderGeometry(r2, r, L, seg, 1), m, f, 'keep', r * 6, L);
  }
  cyl(x: number, y: number, z: number, r: number, h: number, f: Surf, rot?: [number, number, number], seg = 14, r2 = r): this {
    return this.add(new THREE.CylinderGeometry(r2, r, h, seg, 1), mat(x, y, z, rot), f, 'keep', r * 6, h);
  }
  torus(x: number, y: number, z: number, R: number, r: number, f: Surf, rot?: [number, number, number], seg = 16): this {
    return this.add(new THREE.TorusGeometry(R, r, 6, seg), mat(x, y, z, rot), f, 'keep', R * 6, r * 6);
  }
  sph(x: number, y: number, z: number, r: number, f: Surf, s: [number, number, number] = [1, 1, 1], seg = 12): this {
    const m = new M4().compose(V(x, y, z), new THREE.Quaternion(), V(...s));
    return this.add(new THREE.SphereGeometry(r, seg, Math.max(6, seg * 0.7 | 0)), m, f, 'keep', r * 6, r * 3);
  }
  tube(pts: THREE.Vector3[], r: number, f: Surf, seg = 24, rad = 7, taper = 0): this {
    const c = new THREE.CatmullRomCurve3(pts), L = c.getLength();
    const g = new THREE.TubeGeometry(c, seg, r, rad);
    if (taper) {
      const p = g.attributes.position, a = V(0, 0, 0), q = V(0, 0, 0);
      for (let i = 0; i <= seg; i++) { c.getPointAt(i / seg, a); const k = 1 - taper * (i / seg); for (let j = 0; j <= rad; j++) { const ix = i * (rad + 1) + j; q.fromBufferAttribute(p, ix).sub(a).multiplyScalar(k * (1 + 0.25 * noise3(ix * 0.7, i * 0.3, r * 9))).add(a); p.setXYZ(ix, q.x, q.y, q.z); } }
      g.computeVertexNormals();
    }
    // texture grain runs along the tube
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * r * 6, uv.getX(i) * L);
    return this.add(g, null, f, 'keep');
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aSurf', new THREE.Float32BufferAttribute(this.s, 4));
    g.setIndex(this.i);
    return g;
  }
}
export function mat(x: number, y: number, z: number, rot?: [number, number, number], s = 1): THREE.Matrix4 {
  const q = new THREE.Quaternion();
  if (rot) q.setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]));
  return new M4().compose(V(x, y, z), q, V(s, s, s));
}

export const WOOD: Surf = { l: L_WOOD, c: 0xc9b9a4, r: 0.92 };
export const WOOD2: Surf = { l: L_WOOD, c: 0x9a8468, r: 0.95 };
export const RUST: Surf = { l: L_RUST, c: 0xd8cfc6, r: 0.85, m: 0.6 };
export const IRON: Surf = { l: L_RUST, c: 0x87827e, r: 0.7, m: 0.8 };
export const STEEL: Surf = { l: L_PLAIN, c: 0x6c7074, r: 0.42, m: 0.9 };
export const BLACK: Surf = { l: L_PLAIN, c: 0x17181a, r: 0.7, m: 0 };
const paint = (c: number): Surf => ({ l: L_PLAIN, c, r: 0.5, m: 0.25 });
const glow = (c: number, e = 1): Surf => ({ l: L_PLAIN, c, r: 0.3, e });

export function rockGeo(seed: number, rough = 0.34, layer = L_ROCK): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.attributes.position, v = V(0, 0, 0);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let k = 1 + rough * noise3(v.x * 1.1 + seed * 7.1, v.y * 1.1, v.z * 1.1 + seed) * 1.6 + 0.12 * noise3(v.x * 3 + seed, v.y * 3, v.z * 3);
    // cleave with a few planes for broken, angular faces
    const r = new Rng(seed * 977 + 3);
    for (let q = 0; q < 7; q++) { const a = V(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)).normalize(), lim = r.range(0.62, 0.86), d = v.dot(a) * k; if (d > lim) k *= lim / d; }
    p.setXYZ(i, v.x * k, v.y * k * 0.86, v.z * k);
  }
  g.computeVertexNormals();
  return new GB().add(g, null, { l: layer, c: 0xe0dad2, r: 0.95 }).build();
}

function cartBody(b: GB, ore: boolean) {
  const w = 1.5, l = 2.5;
  b.box(0, 0.62, 0, w * 0.72, 0.16, l * 0.94, IRON);
  for (const s of [-1, 1]) {
    b.box(s * w * 0.48, 1.25, 0, 0.07, 1.05, l, RUST, [0, 0, -s * 0.14]);
    b.box(0, 1.25, s * l * 0.49, w, 1.05, 0.07, RUST, [s * 0.1, 0, 0]);
    b.box(s * w * 0.56, 1.78, 0, 0.1, 0.1, l + 0.12, IRON);
    b.box(0, 1.78, s * l * 0.54, w + 0.2, 0.1, 0.1, IRON);
    for (const z of [-0.8, 0, 0.8]) b.box(s * w * 0.54, 1.25, z, 0.07, 1.05, 0.09, IRON, [0, 0, -s * 0.14]);
    for (const z of [-0.72, 0.72]) { b.cyl(s * 0.5, 0.34, z, 0.32, 0.12, IRON, [0, 0, Math.PI / 2], 16); b.cyl(s * 0.43, 0.34, z, 0.38, 0.03, IRON, [0, 0, Math.PI / 2], 16); }
    b.box(0, 0.62, s * (l * 0.5 + 0.18), 0.2, 0.2, 0.34, IRON);
  }
  b.box(0, 0.8, 0, w * 0.8, 0.08, l * 0.95, RUST);
  if (ore) {
    const r = new Rng(5);
    for (let i = 0; i < 26; i++) b.add(rockGeo(i % 5, 0.3), new M4().compose(V(r.range(-0.55, 0.55), r.range(1.45, 1.85), r.range(-1, 1)), new THREE.Quaternion().setFromEuler(new THREE.Euler(r.range(0, 6), r.range(0, 6), 0)), V(1, 1, 1).multiplyScalar(r.range(0.16, 0.34))), { l: L_ROCK, c: i % 4 === 0 ? 0xc99a55 : 0x9a948c, r: 0.8 });
  }
}

function sign(cell: number, w: number, h: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h);
  const uv = g.attributes.uv, x = (cell % 4) / 4, y = 1 - Math.floor(cell / 4) / 4 - 0.25;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, x + uv.getX(i) * 0.25, y + uv.getY(i) * 0.25);
  return g;
}

interface Def { geo: () => THREE.BufferGeometry; cap: number; mat?: 'uber' | 'sign' | 'web'; shadow?: boolean }
const D = (geo: () => THREE.BufferGeometry, cap: number, shadow = true, m: Def['mat'] = 'uber'): Def => ({ geo, cap, shadow, mat: m });

export const DEFS: Record<string, Def> = {
  beam: D(() => new GB().add(new THREE.BoxGeometry(1, 1, 1, 1, 4, 1), null, WOOD).build(), 3200),
  sleeper: D(() => new GB().add(new THREE.BoxGeometry(1, 1, 1), null, WOOD2).build(), 1400, false),
  steel: D(() => new GB().box(0, 0, 0, 0.16, 1, 1, RUST).box(0.42, 0, 0, 0.16, 1, 1, RUST).box(-0.42, 0, 0, 0.16, 1, 1, RUST).box(0, 0, 0, 1, 1, 0.14, RUST).build(), 1100),
  rail: D(() => new GB().box(0, -0.35, 0, 1, 0.3, 1, IRON).box(0, 0, 0, 0.35, 0.6, 1, IRON).box(0, 0.36, 0, 0.6, 0.28, 1, { l: L_PLAIN, c: 0x8d9094, r: 0.28, m: 0.95 }).build(), 1100, false),
  pipe: D(() => new GB().add(new THREE.CylinderGeometry(0.5, 0.5, 1, 9, 1), null, { l: L_RUST, c: 0xb8a394, r: 0.75, m: 0.5 }, 'keep', 3, 1).build(), 2200, false),
  coolpipe: D(() => new GB().add(new THREE.CylinderGeometry(0.5, 0.5, 1, 10, 1), null, { l: L_PLAIN, c: 0x2c6274, r: 0.5, m: 0.3 }, 'keep', 3, 1).build(), 700, false),
  flange: D(() => new GB().cyl(0, 0, 0, 0.72, 0.16, IRON, undefined, 12).build(), 600, false),
  valve: D(() => new GB().cyl(0, 0, 0, 0.24, 0.5, paint(0x2c6274)).rod(V(0, 0, 0), V(0, 0, 0.5), 0.05, STEEL).torus(0, 0, 0.5, 0.26, 0.035, paint(0xa02818)).rod(V(-0.25, 0, 0.5), V(0.25, 0, 0.5), 0.02, paint(0xa02818)).rod(V(0, -0.25, 0.5), V(0, 0.25, 0.5), 0.02, paint(0xa02818)).build(), 90, false),
  rockA: D(() => rockGeo(1), 420), rockB: D(() => rockGeo(2), 420), rockC: D(() => rockGeo(3, 0.5), 420),
  ore: D(() => { const b = new GB(), r = new Rng(9); for (let i = 0; i < 30; i++) { const a = r.range(0, 6.28), q = Math.sqrt(r.next()); b.add(rockGeo(i % 6), new M4().compose(V(Math.cos(a) * q * 1.3, (1 - q) * 0.75, Math.sin(a) * q * 1.3), new THREE.Quaternion().setFromEuler(new THREE.Euler(a, q * 5, 0)), V(1, 1, 1).multiplyScalar(r.range(0.16, 0.42))), { l: L_ROCK, c: i % 3 ? 0xa59c92 : 0xc98e50, r: 0.75 }); } return b.build(); }, 90),
  rubble: D(() => { const b = new GB(), r = new Rng(19); for (let i = 0; i < 16; i++) { const a = r.range(0, 6.28), q = Math.sqrt(r.next()); b.add(rockGeo(i % 6), new M4().compose(V(Math.cos(a) * q * 1.1, 0.02, Math.sin(a) * q * 1.1), new THREE.Quaternion().setFromEuler(new THREE.Euler(a, q * 5, 0)), V(1, 1, 1).multiplyScalar(r.range(0.07, 0.24))), { l: L_ROCK, c: 0xbdb5aa }); } return b.build(); }, 260, false),
  barrel: D(() => { const b = new GB().cyl(0, 0, 0, 0.42, 1.15, paint(0x5b6a4c), undefined, 18); for (const y of [-0.56, -0.19, 0.19, 0.56]) b.torus(0, y, 0, 0.425, 0.028, IRON, [Math.PI / 2, 0, 0], 18); return b.build(); }, 150),
  crate: D(() => { const b = new GB().box(0, 0, 0, 0.96, 0.96, 0.96, WOOD); for (const a of [-1, 1]) for (const c of [-1, 1]) { b.box(a * 0.47, 0, c * 0.47, 0.13, 1.06, 0.13, WOOD2); b.box(0, a * 0.47, c * 0.5, 1.06, 0.13, 0.06, WOOD2); b.box(a * 0.5, c * 0.47, 0, 0.06, 0.13, 1.0, WOOD2); } return b.build(); }, 170),
  dynamite: D(() => { const b = new GB().box(0, 0.27, 0, 0.95, 0.5, 0.62, WOOD).box(0, 0.3, 0.32, 0.6, 0.2, 0.02, { l: L_PLAIN, c: 0xb02514, r: 0.7 }); for (let i = 0; i < 12; i++) b.cyl(-0.38 + (i % 6) * 0.15, 0.56, i < 6 ? -0.13 : 0.13, 0.062, 0.34, { l: L_PLAIN, c: 0xc32d18, r: 0.6 }, [0.16 * (i % 3 - 1), 0, 0.1 * (i % 2)], 8); b.tube([V(0, 0.7, 0), V(0.3, 0.95, 0.1), V(0.6, 0.6, 0.4), V(0.9, 0.05, 0.6)], 0.018, { l: L_PLAIN, c: 0xd8ca9a }, 12, 4); return b.build(); }, 50),
  cart: D(() => { const b = new GB(); cartBody(b, false); return b.build(); }, 40),
  cartOre: D(() => { const b = new GB(); cartBody(b, true); return b.build(); }, 50),
  bulb: D(() => new GB().rod(V(0, 0, 0), V(0, 0.7, 0), 0.016, BLACK).cyl(0, 0, 0, 0.06, 0.13, BLACK).sph(0, -0.13, 0, 0.085, glow(0xffffff)).add(new THREE.ConeGeometry(0.3, 0.2, 14, 1, true), mat(0, 0.03, 0), paint(0x394740)).build(), 90, false),
  cage: D(() => { const b = new GB().cyl(0, 0.16, 0, 0.15, 0.1, IRON).sph(0, -0.03, 0, 0.11, glow(0xffffff), [1, 1.25, 1]); for (let i = 0; i < 6; i++) { const a = i * 1.047; b.tube([V(Math.cos(a) * 0.14, 0.12, Math.sin(a) * 0.14), V(Math.cos(a) * 0.19, -0.06, Math.sin(a) * 0.19), V(0, -0.24, 0)], 0.01, IRON, 6, 4); } return b.torus(0, -0.06, 0, 0.18, 0.01, IRON, [Math.PI / 2, 0, 0]).build(); }, 90, false),
  lantern: D(() => { const b = new GB().cyl(0, -0.2, 0, 0.14, 0.08, IRON).cyl(0, 0.16, 0, 0.13, 0.08, IRON).cyl(0, 0.23, 0, 0.08, 0.08, IRON).cyl(0, -0.02, 0, 0.075, 0.2, glow(0xffffff)); for (let i = 0; i < 4; i++) { const a = i * 1.57; b.rod(V(Math.cos(a) * 0.13, -0.2, Math.sin(a) * 0.13), V(Math.cos(a) * 0.12, 0.16, Math.sin(a) * 0.12), 0.011, IRON, 0.011, 5); } return b.torus(0, 0.36, 0, 0.1, 0.01, IRON).build(); }, 110, false),
  tube: D(() => new GB().box(0, 0.06, 0, 0.2, 0.09, 1.5, paint(0x8b8d88)).cyl(0, -0.03, 0, 0.035, 1.36, glow(0xffffff), [Math.PI / 2, 0, 0], 8).build(), 80, false),
  beacon: D(() => new GB().cyl(0, -0.14, 0, 0.15, 0.1, IRON).cyl(0, 0.02, 0, 0.1, 0.22, glow(0xffffff), undefined, 12).sph(0, 0.13, 0, 0.1, glow(0xffffff)).build(), 90, false),
  signal: D(() => new GB().rod(V(0, 0, 0), V(0, 2.5, 0), 0.06, RUST).box(0, 2.65, 0, 0.34, 0.8, 0.16, BLACK, undefined, 0.03).cyl(0, 2.85, 0.1, 0.1, 0.04, glow(0xff2a12), [Math.PI / 2, 0, 0]).cyl(0, 2.48, 0.1, 0.1, 0.04, { l: L_PLAIN, c: 0x0d2a16, r: 0.2 }, [Math.PI / 2, 0, 0]).build(), 40),
  fan: D(() => { const b = new GB().torus(0, 0, 0, 1.3, 0.14, RUST, undefined, 26).add(new THREE.CylinderGeometry(1.36, 1.36, 0.7, 26, 1, true), mat(0, 0, -0.3, [Math.PI / 2, 0, 0]), { ...RUST }, 'keep', 8, 0.7).cyl(0, 0, -0.1, 0.26, 0.5, IRON, [Math.PI / 2, 0, 0]); for (let i = 0; i < 5; i++) b.torus(0, 0, 0.12, 0.25 + i * 0.23, 0.014, IRON, undefined, 22); for (let i = 0; i < 4; i++) b.rod(V(Math.cos(i * 0.785) * 1.3, Math.sin(i * 0.785) * 1.3, 0.12), V(-Math.cos(i * 0.785) * 1.3, -Math.sin(i * 0.785) * 1.3, 0.12), 0.02, IRON); return b.build(); }, 24),
  blades: D(() => { const b = new GB().cyl(0, 0, 0, 0.2, 0.2, STEEL, [Math.PI / 2, 0, 0]); for (let i = 0; i < 6; i++) { const a = i * 1.047; const m = new M4().makeRotationZ(a).multiply(mat(0.66, 0, 0, [0.6, 0, 0])); b.add(new THREE.BoxGeometry(0.98, 0.34, 0.03), m, paint(0x6e7468)); } return b.build(); }, 24),
  generator: D(() => { const b = new GB().box(0, 0.2, 0, 1.3, 0.25, 2.6, IRON).box(0, 0.9, 0.35, 1.05, 1.1, 1.5, paint(0x4c6a58), undefined, 0.06).cyl(0, 0.85, -0.85, 0.48, 0.9, paint(0x3b4f45), [Math.PI / 2, 0, 0], 18).cyl(0, 0.85, -1.33, 0.36, 0.1, IRON, [Math.PI / 2, 0, 0], 18); for (let i = 0; i < 7; i++) b.box(0.54, 0.95, -0.2 + i * 0.18, 0.05, 0.7, 0.05, BLACK); return b.rod(V(0.25, 1.4, 0.7), V(0.25, 2.1, 0.7), 0.07, RUST).cyl(-0.25, 1.55, 0.2, 0.18, 0.3, IRON).box(-0.4, 1.2, 1.12, 0.3, 0.4, 0.05, glow(0xffaa22, 0.12)).build(); }, 26),
  winch: D(() => { const b = new GB().box(0, 0.12, 0, 2.2, 0.22, 1.5, WOOD2).cyl(0, 0.9, 0, 0.42, 1.3, { l: L_RUST, c: 0x6f6a66, m: 0.8, r: 0.6 }, [0, 0, Math.PI / 2], 18); for (const s of [-1, 1]) b.cyl(s * 0.68, 0.9, 0, 0.72, 0.08, RUST, [0, 0, Math.PI / 2], 22).box(s * 0.84, 0.55, 0, 0.12, 0.9, 0.8, IRON); for (let i = 0; i < 9; i++) b.torus(-0.52 + i * 0.13, 0.9, 0, 0.45, 0.045, { l: L_PLAIN, c: 0x4b4744, r: 0.6, m: 0.5 }, [0, Math.PI / 2, 0], 16); return b.cyl(0.95, 0.9, 0, 0.5, 0.1, IRON, [0, 0, Math.PI / 2], 16).build(); }, 22),
  elevator: D(() => { const b = new GB(); const w = 1.15, h = 2.9; for (const x of [-w, w]) for (const z of [-w, w]) b.box(x, h / 2, z, 0.12, h, 0.12, RUST); for (const y of [0.05, h]) for (const s of [-w, w]) b.box(s, y, 0, 0.12, 0.12, w * 2, RUST).box(0, y, s, w * 2, 0.12, 0.12, RUST); b.box(0, 0.05, 0, w * 2, 0.06, w * 2, IRON).box(0, h + 0.05, 0, w * 2, 0.05, w * 2, IRON); for (let i = 0; i < 9; i++) for (const s of [-w, w]) b.rod(V(-w + i * 0.29, 0.1, s), V(-w + i * 0.29, h, s), 0.014, IRON, 0.014, 4); for (let i = 1; i < 6; i++) b.rod(V(-w, i * 0.5, -w), V(w, i * 0.5, -w), 0.014, IRON, 0.014, 4); for (const s of [-1, 1]) b.rod(V(0, h, 0), V(s * 0.15, h + 14, 0), 0.03, STEEL); b.cyl(0, h + 0.35, 0, 0.3, 0.14, IRON, [0, 0, 1.57]); return b.build(); }, 16),
  scaffold: D(() => { const b = new GB(); for (const x of [-1, 1]) for (const z of [-0.8, 0.8]) b.rod(V(x, 0, z), V(x, 6, z), 0.05, RUST); for (const y of [0.3, 2, 4, 5.9]) { for (const z of [-0.8, 0.8]) b.rod(V(-1.1, y, z), V(1.1, y, z), 0.04, RUST); for (const x of [-1, 1]) b.rod(V(x, y, -0.9), V(x, y, 0.9), 0.04, RUST); } for (const y of [2.06, 4.06]) for (let i = 0; i < 5; i++) b.box(0, y, -0.64 + i * 0.32, 2.3, 0.05, 0.28, i % 3 ? WOOD : WOOD2); for (const z of [-0.8, 0.8]) b.rod(V(-1, 0.3, z), V(1, 2, z), 0.03, RUST).rod(V(1, 2, z), V(-1, 4, z), 0.03, RUST); return b.build(); }, 40),
  ladder: D(() => { const b = new GB(); for (const s of [-0.26, 0.26]) b.box(s, 2.5, 0, 0.08, 5, 0.06, WOOD); for (let i = 0; i < 14; i++) b.rod(V(-0.28, 0.3 + i * 0.35, 0), V(0.28, 0.3 + i * 0.35, 0), 0.026, WOOD2, 0.026, 6); return b.build(); }, 50),
  pick: D(() => new GB().rod(V(0, 0, 0), V(0, 1.05, 0), 0.024, WOOD).tube([V(-0.42, 0.9, 0), V(-0.15, 1.05, 0), V(0.15, 1.05, 0), V(0.42, 0.9, 0)], 0.032, IRON, 10, 5).build(), 60, false),
  shovel: D(() => new GB().rod(V(0, 0.3, 0), V(0, 1.35, 0), 0.022, WOOD).box(0, 0.16, 0.02, 0.27, 0.36, 0.02, IRON, [0.12, 0, 0]).box(0, 1.38, 0, 0.16, 0.05, 0.04, WOOD).build(), 60, false),
  drill: D(() => new GB().cyl(0, 1.1, 0, 0.12, 0.9, paint(0xa48a30), [1.2, 0, 0]).rod(V(0, 1.25, 0.4), V(0, 1.7, 1.6), 0.03, STEEL).rod(V(0, 1, 0), V(-0.5, 0, 0.3), 0.04, IRON).rod(V(0, 1, 0), V(0.5, 0, 0.3), 0.04, IRON).rod(V(0, 1, 0), V(0, 0, -0.6), 0.04, IRON).build(), 30),
  helmet: D(() => new GB().add(new THREE.SphereGeometry(0.17, 14, 8, 0, 6.283, 0, 1.6), null, paint(0xb98d2a)).cyl(0, 0, 0, 0.21, 0.018, paint(0xb98d2a)).cyl(0, 0.07, 0.17, 0.04, 0.05, glow(0xfff0cc, 0.3), [1.57, 0, 0]).build(), 50, false),
  chain: D(() => { const b = new GB(); for (let i = 0; i < 16; i++) b.torus(0, -i * 0.2, 0, 0.09, 0.024, IRON, [0, i % 2 ? 1.57 : 0, 0], 9); return b.add(new THREE.TorusGeometry(0.17, 0.04, 6, 12, 4.4), mat(0, -3.4, 0), IRON, 'keep').build(); }, 60, false),
  buffer: D(() => { const b = new GB(); for (const s of [-0.8, 0.8]) b.box(s, 0.7, 0, 0.24, 1.5, 0.24, WOOD).box(s, 0.6, -0.55, 0.2, 1.5, 0.2, WOOD, [-0.75, 0, 0]).cyl(s, 1.1, 0.35, 0.2, 0.3, IRON, [1.57, 0, 0]); return b.box(0, 1.15, 0.12, 2.5, 0.38, 0.22, paint(0xa02a1a)).box(0.5, 1.15, 0.235, 0.4, 0.38, 0.01, paint(0xd8d0c0)).box(-0.5, 1.15, 0.235, 0.4, 0.38, 0.01, paint(0xd8d0c0)).build(); }, 40),
  spool: D(() => { const b = new GB().cyl(0, 0.62, 0, 0.3, 0.8, { l: L_PLAIN, c: 0x1e1c1b, r: 0.6 }, [0, 0, 1.57], 16); for (const s of [-0.43, 0.43]) b.cyl(s, 0.62, 0, 0.62, 0.07, WOOD, [0, 0, 1.57], 20); return b.build(); }, 50),
  tank: D(() => { const b = new GB().cyl(0, 1.5, 0, 0.9, 2.6, paint(0x35606c), undefined, 22).sph(0, 2.8, 0, 0.9, paint(0x35606c), [1, 0.4, 1], 20); for (const y of [0.5, 1.5, 2.5]) b.torus(0, y, 0, 0.91, 0.035, IRON, [1.57, 0, 0], 22); for (let i = 0; i < 4; i++) b.box(Math.cos(i * 1.57 + 0.78) * 0.7, 0.12, Math.sin(i * 1.57 + 0.78) * 0.7, 0.14, 0.5, 0.14, IRON); return b.rod(V(0.9, 1, 0), V(1.5, 1, 0), 0.1, paint(0x2c6274)).cyl(0, 2, 0.92, 0.16, 0.06, { l: L_PLAIN, c: 0xd8d4c4 }, [1.57, 0, 0]).build(); }, 24),
  crystal: D(() => { const b = new GB(), r = new Rng(3); for (let i = 0; i < 9; i++) { const h = r.range(0.8, 3.4), w = h * r.range(0.1, 0.17), a = r.range(0, 6.28), t = r.range(0.1, 0.75); const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.cos(a) * t, a, Math.sin(a) * t)); const m = new M4().compose(V(Math.cos(a) * 0.3, 0, Math.sin(a) * 0.3), q, V(1, 1, 1)); const f: Surf = { l: L_PLAIN, c: [0.62, 0.72, 0.95], r: 0.08, e: 0.016 }; const g = new THREE.CylinderGeometry(w, w * 0.85, h, 6, 1).toNonIndexed(); g.translate(0, h / 2, 0); g.computeVertexNormals(); const k = new THREE.ConeGeometry(w, w * 1.5, 6, 1).toNonIndexed(); k.translate(0, h + w * 0.75, 0); k.computeVertexNormals(); b.add(g, m, f).add(k, m, f); } return b.build(); }, 150),
  selenite: D(() => { const g = new THREE.CylinderGeometry(0.5, 0.42, 1, 6, 1).toNonIndexed(); g.computeVertexNormals(); return new GB().add(g, null, { l: L_PLAIN, c: [0.86, 0.88, 0.92], r: 0.12, e: 0.014 }).build(); }, 90),
  stalactite: D(() => { const g = new THREE.ConeGeometry(0.5, 1, 9, 8); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i), k = 1 + 0.35 * noise3(y * 5, p.getX(i) * 3, p.getZ(i) * 3); p.setXYZ(i, p.getX(i) * k, -y - 0.5, p.getZ(i) * k); } const ix = g.index!; for (let i = 0; i < ix.count; i += 3) { const a = ix.getX(i); ix.setX(i, ix.getX(i + 1)); ix.setX(i + 1, a); } g.computeVertexNormals(); return new GB().add(g, null, { l: L_SALT, c: 0xbdb4a6, r: 0.45 }, 'keep', 2, 2).build(); }, 320),
  root: D(() => { const r = new Rng(77), b = new GB(); const f: Surf = { l: L_MOSS, c: 0xe2c8a4, r: 0.95 }; b.tube([V(0, -0.3, 0), V(1.2, 0.55, 0.15), V(2.6, 0.7, -0.15), V(4, 0.35, 0.1), V(5, -0.2, 0)], 0.34, f, 28, 9, 0.6); for (let i = 0; i < 7; i++) { const x = r.range(0.5, 4), z = r.sign(); b.tube([V(x, 0.45, 0), V(x + r.range(0, 0.6), 0.5, z * 0.5), V(x + r.range(0.2, 1.2), 0.1, z * r.range(0.8, 1.6)), V(x + r.range(0.4, 1.6), -0.3, z * r.range(1.4, 2.4))], r.range(0.07, 0.17), f, 14, 6, 0.6); } return b.build(); }, 90),
  vine: D(() => { const r = new Rng(41), b = new GB(); for (let i = 0; i < 6; i++) { const x = r.range(-0.5, 0.5), z = r.range(-0.5, 0.5), L = r.range(1.6, 4.4); b.tube([V(x, 0.2, z), V(x + r.range(-0.2, 0.2), -L * 0.4, z), V(x + r.range(-0.4, 0.4), -L, z + r.range(-0.3, 0.3))], r.range(0.02, 0.055), { l: L_MOSS, c: 0xc9b48c }, 10, 5, 0.7); for (let k = 0; k < 5; k++) { const g = new THREE.PlaneGeometry(0.16, 0.24); b.add(g, mat(x + r.range(-0.2, 0.2), -L * r.range(0.2, 0.95), z + r.range(-0.15, 0.15), [r.range(-1, 1), r.range(0, 6), r.range(-1, 1)]), { l: L_MOSS, c: 0x9fd07a }); } } return b.build(); }, 130, false),
  fern: D(() => { const b = new GB(); for (let i = 0; i < 9; i++) { const a = i * 0.698 + 0.2, L = 0.75 + (i % 3) * 0.22; const g = new THREE.PlaneGeometry(0.26, L, 2, 5); const p = g.attributes.position; for (let k = 0; k < p.count; k++) { const t = (p.getY(k) + L / 2) / L; p.setXYZ(k, p.getX(k) * (1 - t * 0.85) * (1 + 0.3 * (k % 2)), Math.sin(t * 2.1) * L * 0.55, t * L * 0.9 + Math.abs(p.getX(k)) * 0.1); } g.computeVertexNormals(); b.add(g, mat(0, 0, 0, [0, a, 0]), { l: L_MOSS, c: 0xa4d67e, r: 0.8 }); } return b.build(); }, 200, false),
  mushroom: D(() => { const b = new GB(), r = new Rng(8); for (let i = 0; i < 6; i++) { const h = r.range(0.14, 0.52), x = r.range(-0.4, 0.4), z = r.range(-0.4, 0.4); b.rod(V(x, 0, z), V(x + 0.03, h, z), h * 0.1, { l: L_PLAIN, c: 0xcfc4a8 }).add(new THREE.SphereGeometry(h * 0.42, 12, 6, 0, 6.28, 0, 1.5), mat(x + 0.03, h * 0.92, z), { l: L_PLAIN, c: 0x6fb7a2, r: 0.4, e: 0.1 }); } return b.build(); }, 130, false),
  egg: D(() => new GB().sph(0, 0.35, 0, 0.42, { l: L_SILK, c: 0xd9d4c4, r: 0.8 }, [1, 1.25, 1]).sph(0.5, 0.22, 0.2, 0.28, { l: L_SILK, c: 0xd0cab8 }, [1, 1.2, 1]).sph(-0.3, 0.2, 0.5, 0.3, { l: L_SILK, c: 0xc8c2b2 }).build(), 90),
  cocoon: D(() => { const g = new THREE.SphereGeometry(1, 16, 12); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = 1 + 0.16 * noise3(p.getX(i) * 2, p.getY(i) * 1.4, p.getZ(i) * 2); p.setXYZ(i, p.getX(i) * 0.5 * k, p.getY(i) * 1.15 - 1.3, p.getZ(i) * 0.5 * k); } g.computeVertexNormals(); return new GB().add(g, null, { l: L_SILK, c: 0xd8d3c5, r: 0.85 }, 'keep', 2.4, 3).rod(V(0, -0.3, 0), V(0, 9, 0), 0.025, { l: L_SILK, c: 0xffffff }).build(); }, 50),
  strand: D(() => new GB().add(new THREE.CylinderGeometry(0.5, 0.5, 1, 5, 1), null, { l: L_SILK, c: 0xf0eee6, r: 0.5 }, 'keep', 1, 1).build(), 260, false),
  bone: D(() => new GB().rod(V(-0.5, 0.06, 0), V(0.5, 0.06, 0.1), 0.05, { l: L_PLAIN, c: 0xb8ab8c }).sph(-0.5, 0.06, 0, 0.09, { l: L_PLAIN, c: 0xb8ab8c }).sph(0.5, 0.06, 0.1, 0.09, { l: L_PLAIN, c: 0xb8ab8c }).sph(0.1, 0.16, 0.5, 0.17, { l: L_PLAIN, c: 0xb8ab8c }, [0.8, 0.9, 1.1]).build(), 60, false),
  bucket: D(() => { const b = new GB().add(new THREE.CylinderGeometry(0.85, 0.6, 1.2, 12, 1, true), null, { ...RUST }, 'keep', 5, 1.2).cyl(0, -0.58, 0, 0.6, 0.06, RUST).torus(0, 0.6, 0, 0.86, 0.05, IRON, [1.57, 0, 0]); for (const s of [-1, 1]) b.rod(V(s * 0.86, 0.5, 0), V(s * 0.1, 2.4, 0), 0.05, IRON); b.cyl(0, 2.55, 0, 0.2, 0.1, IRON, [0, 0, 1.57]).cyl(0.16, 0.1, 0.78, 0.09, 0.1, glow(0xffb050), [1.57, 0, 0]); const r = new Rng(4); for (let i = 0; i < 9; i++) b.add(rockGeo(i % 4), mat(r.range(-0.4, 0.4), 0.5, r.range(-0.4, 0.4), [i, i, 0], r.range(0.2, 0.34)), { l: L_ROCK, c: 0xb9a78c }); return b.build(); }, 40),
  repair: D(() => new GB().box(0, 0.35, 0, 0.9, 0.55, 0.55, paint(0x2f7a4a), undefined, 0.04).box(0, 0.68, 0, 0.5, 0.06, 0.1, STEEL).box(0, 0.38, 0.285, 0.34, 0.1, 0.02, glow(0xbfffd0, 0.5)).box(0, 0.38, 0.285, 0.1, 0.34, 0.02, glow(0xbfffd0, 0.5)).build(), 24),
  vent: D(() => new GB().cyl(0, 0.08, 0, 0.55, 0.3, IRON, undefined, 14, 0.42).torus(0, 0.24, 0, 0.42, 0.06, RUST, [1.57, 0, 0]).build(), 50, false),
  splinter: D(() => new GB().add(new THREE.ConeGeometry(0.5, 1, 4, 1), null, { l: L_WOOD, c: 0xe9d3ae }).build(), 160, false),
  sRoof: D(() => sign(0, 1.3, 1.3), 30, false, 'sign'), sBlast: D(() => sign(1, 1.3, 1.3), 30, false, 'sign'), sTrain: D(() => sign(2, 1.3, 1.3), 30, false, 'sign'), sBridge: D(() => sign(3, 1.3, 1.3), 30, false, 'sign'),
  sLeft: D(() => sign(5, 1.7, 1.2), 90, false, 'sign'), sRight: D(() => sign(4, 1.7, 1.2), 90, false, 'sign'), sNotice: D(() => sign(6, 1.8, 1.3), 30, false, 'sign'), sLevel: D(() => sign(7, 1.1, 1.1), 30, false, 'sign'),
  sClosed: D(() => sign(8, 1.9, 1.2), 30, false, 'sign'), sCool: D(() => sign(9, 1.2, 1.0), 30, false, 'sign'), sHeat: D(() => sign(10, 1.3, 1.3), 30, false, 'sign'), sNo: D(() => sign(11, 1.3, 1.3), 30, false, 'sign'),
  web: D(() => new THREE.PlaneGeometry(1, 1), 170, false, 'web'),
};
void L_CHITIN;

export interface Inst { type: string; i: number; alive: boolean; m: THREE.Matrix4 }

export class PropPool {
  group = new THREE.Group();
  meshes: Record<string, THREE.InstancedMesh> = {};
  private live: Record<string, Inst[]> = {};
  private dirty = new Set<string>();
  geos: Record<string, THREE.BufferGeometry> = {};
  uber: THREE.MeshStandardMaterial;
  signMat: THREE.MeshStandardMaterial;
  webMat: THREE.MeshStandardMaterial;

  constructor() {
    this.uber = makeUberMaterial();
    this.signMat = new THREE.MeshStandardMaterial({ map: makeSignAtlas(), roughness: 0.6, metalness: 0.2, side: THREE.DoubleSide });
    this.webMat = new THREE.MeshStandardMaterial({ map: makeWebTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.6, color: 0xffffff });
    void shared;
    for (const k in DEFS) {
      const d = DEFS[k], g = d.geo();
      this.geos[k] = g;
      const m = new THREE.InstancedMesh(g, d.mat === 'sign' ? this.signMat : d.mat === 'web' ? this.webMat : this.uber, d.cap);
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = !!d.shadow;
      m.receiveShadow = true;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (d.mat === 'uber') { m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(d.cap * 3).fill(1), 3); m.instanceColor.setUsage(THREE.DynamicDrawUsage); }
      this.meshes[k] = m; this.live[k] = [];
      this.group.add(m);
    }
  }
  add(type: string, m: THREE.Matrix4, color?: THREE.Color): Inst | null {
    const mesh = this.meshes[type], L = this.live[type];
    if (!mesh || L.length >= DEFS[type].cap) return null;
    const it: Inst = { type, i: L.length, alive: true, m: m.clone() };
    L.push(it); mesh.setMatrixAt(it.i, m);
    if (mesh.instanceColor) { if (color) mesh.setColorAt(it.i, color); else mesh.instanceColor.setXYZ(it.i, 1, 1, 1); }
    mesh.count = L.length; this.dirty.add(type);
    return it;
  }
  set(it: Inst, m: THREE.Matrix4) { if (!it.alive) return; it.m.copy(m); this.meshes[it.type].setMatrixAt(it.i, m); this.dirty.add(it.type); }
  color(it: Inst, r: number, g: number, b: number) { const c = this.meshes[it.type].instanceColor; if (it.alive && c) { c.setXYZ(it.i, r, g, b); this.dirty.add(it.type); } }
  remove(it: Inst) {
    if (!it.alive) return;
    it.alive = false;
    const L = this.live[it.type], mesh = this.meshes[it.type], last = L.pop()!;
    if (last !== it) {
      const c = mesh.instanceColor;
      if (c) c.setXYZ(it.i, c.getX(last.i), c.getY(last.i), c.getZ(last.i));
      last.i = it.i; L[it.i] = last; mesh.setMatrixAt(last.i, last.m);
    }
    mesh.count = L.length; this.dirty.add(it.type);
  }
  flush() {
    for (const k of this.dirty) {
      const m = this.meshes[k];
      m.instanceMatrix.clearUpdateRanges(); m.instanceMatrix.addUpdateRange(0, m.count * 16); m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) { m.instanceColor.clearUpdateRanges(); m.instanceColor.addUpdateRange(0, m.count * 3); m.instanceColor.needsUpdate = true; }
    }
    this.dirty.clear();
  }
}
