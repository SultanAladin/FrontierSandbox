import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(x: number, y: number, z: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
export function noise(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a: number, b: number, c: number) => hash(xi + a, yi + b, zi + c);
  return mix(
    mix(mix(l(0, 0, 0), l(1, 0, 0), u), mix(l(0, 1, 0), l(1, 1, 0), u), v),
    mix(mix(l(0, 0, 1), l(1, 0, 1), u), mix(l(0, 1, 1), l(1, 1, 1), u), v),
    w,
  );
}

export const C = (hex: number | string) => new THREE.Color(hex);
/** piecewise colour ramp */
export function ramp(stops: [number, number][]) {
  const cs = stops.map(([p, c]) => [p, C(c)] as const);
  const out = new THREE.Color();
  return (t: number) => {
    if (t <= cs[0][0]) return out.copy(cs[0][1]);
    for (let i = 1; i < cs.length; i++) {
      if (t <= cs[i][0]) return out.copy(cs[i - 1][1]).lerp(cs[i][1], (t - cs[i - 1][0]) / (cs[i][0] - cs[i - 1][0]));
    }
    return out.copy(cs[cs.length - 1][1]);
  };
}

export function paint(geo: THREE.BufferGeometry, fn: (p: THREE.Vector3, i: number) => THREE.Color) {
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const p = V();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const c = fn(p, i);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return geo;
}
export const solid = (geo: THREE.BufferGeometry, hex: number) => {
  const c = C(hex);
  return paint(geo, () => c);
};

export function merge(list: THREE.BufferGeometry[]) {
  const g = mergeGeometries(list, false);
  list.forEach((l) => l.dispose());
  return g!;
}

export function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, parent?: THREE.Object3D, cast = true) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = true;
  parent?.add(m);
  return m;
}

export function orient(geo: THREE.BufferGeometry, pos: THREE.Vector3, dir: THREE.Vector3, roll = 0) {
  const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir.clone().normalize());
  if (roll) geo.rotateY(roll);
  geo.applyQuaternion(q);
  geo.translate(pos.x, pos.y, pos.z);
  return geo;
}

/* ------------------------------------------------------------------ */
/* Dynamic closed tube following a 3D curve with parallel-transport    */
/* ------------------------------------------------------------------ */
export type RadiusFn = (t: number, a: number) => number;

export class Tube {
  geo = new THREE.BufferGeometry();
  seg: number;
  rad: number;
  pos: Float32Array;
  nor: Float32Array;
  /** sampled centreline and frames, valid after update() */
  pts: THREE.Vector3[] = [];
  tans: THREE.Vector3[] = [];
  nrms: THREE.Vector3[] = [];
  bins: THREE.Vector3[] = [];

  constructor(seg: number, rad: number, color?: (t: number, a: number) => THREE.Color, vRepeat = 4) {
    this.seg = seg;
    this.rad = rad;
    const ring = rad + 1;
    const n = (seg + 1) * ring + 2;
    this.pos = new Float32Array(n * 3);
    this.nor = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    const col = new Float32Array(n * 3);
    const idx: number[] = [];
    for (let i = 0; i <= seg; i++) {
      for (let j = 0; j <= rad; j++) {
        const k = i * ring + j;
        uv[k * 2] = j / rad;
        uv[k * 2 + 1] = (i / seg) * vRepeat;
        const c = color ? color(i / seg, (j / rad) * Math.PI * 2) : C(0xffffff);
        col.set([c.r, c.g, c.b], k * 3);
        if (i < seg && j < rad) idx.push(k, k + 1, k + ring, k + 1, k + ring + 1, k + ring);
      }
    }
    const s = (seg + 1) * ring;
    const c0 = color ? color(0, 0) : C(0xffffff);
    col.set([c0.r, c0.g, c0.b], s * 3);
    const c1 = color ? color(1, 0) : C(0xffffff);
    col.set([c1.r, c1.g, c1.b], (s + 1) * 3);
    for (let j = 0; j < rad; j++) {
      idx.push(s, j + 1, j);
      idx.push(s + 1, seg * ring + j, seg * ring + j + 1);
    }
    for (let i = 0; i <= seg; i++) {
      this.pts.push(V());
      this.tans.push(V());
      this.nrms.push(V());
      this.bins.push(V());
    }
    this.geo.setIndex(idx);
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute("normal", new THREE.BufferAttribute(this.nor, 3));
    this.geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    this.geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  }

  /** g = visible fraction of the curve (for extension), flat = binormal squash */
  update(curve: THREE.Curve<THREE.Vector3>, radius: RadiusFn, g = 1, flat = 1) {
    const { seg, rad, pos, pts, tans, nrms, bins } = this;
    const ring = rad + 1;
    (curve as THREE.CatmullRomCurve3).arcLengthDivisions = 120;
    curve.updateArcLengths();
    for (let i = 0; i <= seg; i++) {
      const u = clamp((i / seg) * g, 0.0001, 0.9999);
      curve.getPointAt(u, pts[i]);
      curve.getTangentAt(u, tans[i]);
    }
    const t0 = tans[0];
    nrms[0].set(Math.abs(t0.y) < 0.9 ? 0 : 1, Math.abs(t0.y) < 0.9 ? 1 : 0, 0);
    nrms[0].addScaledVector(t0, -nrms[0].dot(t0)).normalize();
    for (let i = 1; i <= seg; i++) {
      nrms[i].copy(nrms[i - 1]).addScaledVector(tans[i], -nrms[i - 1].dot(tans[i])).normalize();
    }
    for (let i = 0; i <= seg; i++) bins[i].crossVectors(tans[i], nrms[i]).normalize();

    for (let i = 0; i <= seg; i++) {
      const t = i / seg;
      for (let j = 0; j <= rad; j++) {
        const a = (j / rad) * Math.PI * 2;
        const r = radius(t, a);
        const cs = Math.cos(a) * r * flat, sn = Math.sin(a) * r;
        const k = (i * ring + j) * 3;
        pos[k] = pts[i].x + nrms[i].x * cs + bins[i].x * sn;
        pos[k + 1] = pts[i].y + nrms[i].y * cs + bins[i].y * sn;
        pos[k + 2] = pts[i].z + nrms[i].z * cs + bins[i].z * sn;
      }
    }
    const s = (seg + 1) * ring;
    pts[0].toArray(pos, s * 3);
    pts[seg].toArray(pos, (s + 1) * 3);
    this.normals();
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.normal.needsUpdate = true;
    this.geo.computeBoundingSphere();
    this.geo.computeBoundingBox();
  }

  private normals() {
    const { seg, rad, pos, nor, tans } = this;
    const ring = rad + 1;
    for (let i = 0; i <= seg; i++) {
      for (let j = 0; j <= rad; j++) {
        const a = (Math.min(i + 1, seg) * ring + j) * 3;
        const b = (Math.max(i - 1, 0) * ring + j) * 3;
        const c = (i * ring + ((j + 1) % rad)) * 3;
        const d = (i * ring + ((j - 1 + rad) % rad)) * 3;
        const ax = pos[a] - pos[b], ay = pos[a + 1] - pos[b + 1], az = pos[a + 2] - pos[b + 2];
        const cx = pos[c] - pos[d], cy = pos[c + 1] - pos[d + 1], cz = pos[c + 2] - pos[d + 2];
        let x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
        const l = Math.hypot(x, y, z) || 1;
        x /= l; y /= l; z /= l;
        const k = (i * ring + j) * 3;
        nor[k] = x; nor[k + 1] = y; nor[k + 2] = z;
      }
    }
    const s = (seg + 1) * ring;
    nor.set([-tans[0].x, -tans[0].y, -tans[0].z], s * 3);
    nor.set([tans[seg].x, tans[seg].y, tans[seg].z], (s + 1) * 3);
  }
}

export const curveOf = (pts: THREE.Vector3[]) => new THREE.CatmullRomCurve3(pts, false, "centripetal");

/** static tube geometry */
export function tubeGeo(
  pts: THREE.Vector3[],
  radius: RadiusFn,
  seg = 32,
  rad = 10,
  color?: (t: number, a: number) => THREE.Color,
  vRepeat = 3,
) {
  const t = new Tube(seg, rad, color, vRepeat);
  t.update(curveOf(pts), radius);
  return t.geo;
}

/** curved, tapered horn / tooth / thorn rooted at origin, pointing +Y, hooking toward +Z */
export function horn(len: number, r: number, hook: number, color: number, tip = color, seg = 7, rad = 7) {
  const c = ramp([[0, color], [1, tip]]);
  return tubeGeo(
    [V(0, -len * 0.08, 0), V(0, len * 0.4, hook * len * 0.1), V(0, len * 0.75, hook * len * 0.35), V(0, len, hook * len * 0.75)],
    (t) => r * Math.pow(1 - t, 0.8) + 0.002,
    seg,
    rad,
    (t) => c(t).clone(),
  );
}

/** lumpy closed blob */
export function blob(r: number, amp: number, freq: number, color: (p: THREE.Vector3) => THREE.Color, w = 28, h = 20, seed = 0) {
  const g = new THREE.SphereGeometry(r, w, h);
  const pos = g.attributes.position;
  const p = V();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const n = noise(p.x * freq + seed, p.y * freq, p.z * freq);
    p.multiplyScalar(1 + (n - 0.5) * amp);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  g.computeVertexNormals();
  return paint(g, color);
}

/* ------------------------------------------------------------------ */
/* Thick, closed, sculpted petal / leaf / jaw-lobe                     */
/* grows along +Z, width along X, upper face +Y                        */
/* ------------------------------------------------------------------ */
export interface PetalOpts {
  len: number;
  wid: number;
  thick?: number;
  profile?: (u: number) => number;
  lift?: number;
  curl?: (u: number) => number;
  cup?: number;
  twist?: number;
  ruffle?: number;
  serr?: number;
  serrN?: number;
  rib?: number;
  color: (u: number, v: number, under: boolean) => THREE.Color;
  teeth?: { n: number; len: number; r: number; color: number; tip?: number; up?: number; from?: number };
  nu?: number;
  nv?: number;
}

export const pointed = (u: number) => Math.pow(Math.sin(Math.PI * Math.min(0.97, u * 0.82 + 0.08)), 0.9) * (1 - Math.pow(u, 6));
export const broad = (u: number) => Math.sqrt(Math.max(0, Math.sin(Math.PI * (u * 0.86 + 0.07)))) * (1 - Math.pow(u, 14) * 0.7);

export function petal(o: PetalOpts) {
  const nu = o.nu ?? 36, nv = o.nv ?? 18;
  const thick = o.thick ?? 0.05;
  const prof = o.profile ?? pointed;
  const mid: THREE.Vector3[] = [];
  const nrm: THREE.Vector3[] = [];
  const tan: THREE.Vector3[] = [];
  const cur = V();
  for (let i = 0; i <= nu; i++) {
    const u = i / nu;
    const a = (o.lift ?? 0) + (o.curl ? o.curl(u) : 0);
    const t = V(0, Math.sin(a), Math.cos(a));
    if (i > 0) cur.addScaledVector(t, o.len / nu);
    mid.push(cur.clone());
    tan.push(t);
    nrm.push(V(0, Math.cos(a), -Math.sin(a)));
  }
  const top: THREE.Vector3[][] = [], bot: THREE.Vector3[][] = [];
  const X = V(1, 0, 0);
  for (let i = 0; i <= nu; i++) {
    const u = i / nu;
    const saw = o.serr ? 1 - o.serr * ((u * (o.serrN ?? 9)) % 1) * smooth(0.1, 0.35, u) : 1;
    const hw = Math.max(0.006, o.wid * 0.5 * prof(u) * saw);
    const tw = (o.twist ?? 0) * u;
    const side = X.clone().applyAxisAngle(tan[i], tw);
    const up = nrm[i].clone().applyAxisAngle(tan[i], tw);
    const tr: THREE.Vector3[] = [], br: THREE.Vector3[] = [];
    for (let j = 0; j <= nv; j++) {
      const v = (j / nv) * 2 - 1;
      const av = Math.abs(v);
      let h = (o.cup ?? 0) * hw * v * v;
      h += (o.rib ?? 0.02) * (Math.exp(-v * v * 45) - 0.35 * Math.pow(Math.abs(Math.sin(v * 11)), 6)) * (1 - u);
      h += (o.ruffle ?? 0) * Math.sin(u * 21 + v * 4) * av * av * av;
      const p = mid[i].clone().addScaledVector(side, v * hw).addScaledVector(up, h);
      const th = thick * (1 - 0.72 * v * v) * (1 - 0.65 * u) + thick * 0.12;
      tr.push(p.clone().addScaledVector(up, th * 0.5));
      br.push(p.clone().addScaledVector(up, -th * 0.5));
    }
    top.push(tr);
    bot.push(br);
  }
  const P: number[] = [], U: number[] = [], Cc: number[] = [], I: number[] = [];
  const push = (p: THREE.Vector3, u: number, v: number, under: boolean) => {
    P.push(p.x, p.y, p.z);
    U.push((v + 1) / 2, u);
    const c = o.color(u, v, under);
    Cc.push(c.r, c.g, c.b);
    return P.length / 3 - 1;
  };
  const sheet = (g: THREE.Vector3[][], under: boolean) => {
    const base = P.length / 3;
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) push(g[i][j], i / nu, (j / nv) * 2 - 1, under);
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        const a = base + i * (nv + 1) + j, b = a + nv + 1, c = a + 1, d = b + 1;
        if (under) I.push(a, c, b, b, c, d);
        else I.push(a, b, c, b, d, c);
      }
  };
  sheet(top, false);
  sheet(bot, true);
  // rim walls
  const loop: [number, number][] = [];
  for (let i = 0; i < nu; i++) loop.push([i, nv]);
  for (let j = nv; j > 0; j--) loop.push([nu, j]);
  for (let i = nu; i > 0; i--) loop.push([i, 0]);
  for (let j = 0; j < nv; j++) loop.push([0, j]);
  const rimBase = P.length / 3;
  for (const [i, j] of loop) {
    push(top[i][j], i / nu, (j / nv) * 2 - 1, false);
    push(bot[i][j], i / nu, (j / nv) * 2 - 1, true);
  }
  for (let k = 0; k < loop.length; k++) {
    const a = rimBase + k * 2, b = rimBase + ((k + 1) % loop.length) * 2;
    I.push(a, b, a + 1, b, b + 1, a + 1);
  }
  let geo = new THREE.BufferGeometry();
  geo.setIndex(I);
  geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(Cc, 3));
  geo.computeVertexNormals();

  if (o.teeth) {
    const t = o.teeth;
    const list = [geo];
    for (const sgn of [-1, 1]) {
      for (let k = 0; k < t.n; k++) {
        const f = (t.from ?? 0.3) + ((k + 0.5) / t.n) * (0.95 - (t.from ?? 0.3));
        const i = Math.round(f * nu);
        const j = sgn > 0 ? nv : 0;
        const p = top[i][j].clone().add(bot[i][j]).multiplyScalar(0.5);
        const out = p.clone().sub(mid[i]).normalize();
        const dir = out.multiplyScalar(0.75).addScaledVector(tan[i], 0.55).addScaledVector(nrm[i], t.up ?? 0.45);
        const scale = 0.65 + 0.35 * Math.sin(f * Math.PI);
        list.push(orient(horn(t.len * scale, t.r * scale, 0.35, t.color, t.tip ?? t.color, 5, 6), p, dir));
      }
    }
    geo = merge(list);
  }
  return geo;
}
