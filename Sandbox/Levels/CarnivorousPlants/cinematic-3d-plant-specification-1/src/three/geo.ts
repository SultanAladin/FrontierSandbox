/** Procedural solid-geometry toolkit. Everything produced here is a closed volume. */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const col = (hex: number) => new THREE.Color(hex);

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** cheap smooth value noise */
export function noise3(x: number, y: number, z: number) {
  const h = (i: number, j: number, k: number) => {
    const n = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const f = (t: number) => t * t * (3 - 2 * t);
  const u = f(x - xi), v = f(y - yi), w = f(z - zi);
  const l = (j: number, k: number) => lerp(h(xi, yi + j, zi + k), h(xi + 1, yi + j, zi + k), u);
  return lerp(lerp(l(0, 0), l(1, 0), v), lerp(l(0, 1), l(1, 1), v), w);
}

/* ------------------------------------------------------------------ */
/* Thick surfaces: petals, leaves, jaw lobes, pod plates               */
/* ------------------------------------------------------------------ */
export type SurfFn = (u: number, v: number, out: THREE.Vector3) => THREE.Vector3;
export type ColorFn = (u: number, v: number, side: number, out: THREE.Color) => void;

export function surfaceNormal(fn: SurfFn, u: number, v: number, out = V()) {
  const e = 0.004;
  const uu = clamp(u, -0.995, 0.995);
  const vv = clamp(v, 0.004, 0.975);
  const a = fn(uu + e, vv, V()).sub(fn(uu - e, vv, V()));
  const b = fn(uu, vv + e, V()).sub(fn(uu, vv - e, V()));
  return out.crossVectors(b, a).normalize();
}

export function solidSurface(o: {
  nu: number;
  nv: number;
  point: SurfFn;
  thick: (u: number, v: number) => number;
  color: ColorFn;
}) {
  const { nu, nv } = o;
  const N = (nu + 1) * (nv + 1);
  const pos = new Float32Array(N * 2 * 3);
  const colors = new Float32Array(N * 2 * 3);
  const uv = new Float32Array(N * 2 * 2);
  const p = V(), n = V();
  const c = new THREE.Color();
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const u = (i / nu) * 2 - 1;
      const v = j / nv;
      const k = j * (nu + 1) + i;
      o.point(u, v, p);
      surfaceNormal(o.point, u, v, n);
      const t = o.thick(u, v) * 0.5;
      for (const side of [1, -1]) {
        const idx = side === 1 ? k : k + N;
        pos.set([p.x + n.x * t * side, p.y + n.y * t * side, p.z + n.z * t * side], idx * 3);
        o.color(u, v, side, c);
        colors.set([c.r, c.g, c.b], idx * 3);
        uv.set([i / nu, v], idx * 2);
      }
    }
  }
  const ind: number[] = [];
  const at = (i: number, j: number) => j * (nu + 1) + i;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = at(i, j), b = at(i, j + 1), cc = at(i + 1, j), d = at(i + 1, j + 1);
      ind.push(a, b, cc, cc, b, d);
      ind.push(a + N, cc + N, b + N, cc + N, d + N, b + N);
    }
  }
  // rim walls close the volume
  for (let j = 0; j < nv; j++) {
    const l0 = at(0, j), l1 = at(0, j + 1);
    ind.push(l0, l0 + N, l1, l1, l0 + N, l1 + N);
    const r0 = at(nu, j), r1 = at(nu, j + 1);
    ind.push(r0, r1, r0 + N, r1, r1 + N, r0 + N);
  }
  for (let i = 0; i < nu; i++) {
    const a = at(i, 0), b = at(i + 1, 0);
    ind.push(a, b, a + N, b, b + N, a + N);
    const d = at(i, nv), e = at(i + 1, nv);
    ind.push(d, d + N, e, e, d + N, e + N);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setIndex(ind);
  g.computeVertexNormals();
  return g;
}

/** store `open` shape as a morph target of `closed` (identical topology) */
export function morphPair(closed: THREE.BufferGeometry, open: THREE.BufferGeometry) {
  closed.morphAttributes.position = [open.getAttribute("position") as THREE.BufferAttribute];
  closed.morphAttributes.normal = [open.getAttribute("normal") as THREE.BufferAttribute];
  return closed;
}

export interface PetalShape {
  len: number;
  width: number;
  /** elevation angle of the spine at base (rad) */
  a0: number;
  /** elevation angle added toward the tip (rad) */
  curl: number;
  curlPow?: number;
  cup?: number;
  ruffle?: number;
  ruffleN?: number;
  twist?: number;
  sway?: number;
  tip?: number;
  baseW?: number;
  serr?: number;
  serrN?: number;
  ribs?: number;
  offset?: number;
}

/** petal spine grows along +Z, inner face looks +Y */
export function petalFn(s: PetalShape): SurfFn {
  const steps = 48;
  const sz = new Float32Array(steps + 1);
  const sy = new Float32Array(steps + 1);
  const ang = (v: number) => s.a0 + s.curl * Math.pow(v, s.curlPow ?? 1.6);
  for (let i = 1; i <= steps; i++) {
    const a = ang((i - 0.5) / steps);
    sz[i] = sz[i - 1] + (Math.cos(a) * s.len) / steps;
    sy[i] = sy[i - 1] + (Math.sin(a) * s.len) / steps;
  }
  return (u, v, out) => {
    const fv = clamp(v) * steps;
    const i = Math.min(steps - 1, Math.floor(fv));
    const f = fv - i;
    const z = lerp(sz[i], sz[i + 1], f);
    const y = lerp(sy[i], sy[i + 1], f);
    const a = ang(v);
    const tip = s.tip ?? 1.2;
    let w = Math.pow(Math.sin(Math.PI * clamp(v * 0.93 + 0.035)), 0.75) * Math.pow(1 - v * v * v, tip * 0.5);
    w = lerp((s.baseW ?? 0.22) * (1 - v), 1, smooth(0, 0.5, v)) * w + 0.012;
    if (s.serr) {
      const saw = (v * (s.serrN ?? 7)) % 1;
      w *= 1 + s.serr * Math.pow(Math.abs(u), 6) * (saw - 0.45) * smooth(0.15, 0.35, v);
    }
    const x = u * w * s.width * 0.5;
    let lift = (s.cup ?? 0.25) * s.width * u * u * Math.sin(Math.PI * clamp(v * 0.85 + 0.1));
    lift += (s.ruffle ?? 0) * Math.sin(v * (s.ruffleN ?? 14) + u * 3) * Math.pow(Math.abs(u), 3) * w;
    lift -= 0.035 * s.width * Math.exp(-u * u * 60) * (1 - v);
    lift += (s.ribs ?? 0.008) * s.width * Math.cos(u * 17) * (1 - u * u) * Math.sin(Math.PI * v);
    const tw = (s.twist ?? 0) * v;
    const xr = x * Math.cos(tw) - lift * Math.sin(tw);
    const lr = x * Math.sin(tw) + lift * Math.cos(tw);
    const sway = (s.sway ?? 0) * v * v * s.len;
    return out.set(xr + sway, y + Math.cos(a) * lr, z - Math.sin(a) * lr + (s.offset ?? 0));
  };
}

export function petalGeo(
  shape: PetalShape,
  color: ColorFn,
  thick = 0.05,
  nu = 24,
  nv = 44,
) {
  return solidSurface({
    nu,
    nv,
    point: petalFn(shape),
    thick: (u, v) => thick * (1 - 0.82 * Math.pow(Math.abs(u), 3)) * (1 - 0.75 * Math.pow(v, 4)) + 0.004,
    color,
  });
}

/* ------------------------------------------------------------------ */
/* Capped tubes (static or re-posed every frame)                       */
/* ------------------------------------------------------------------ */
export type PathFn = (t: number, out: THREE.Vector3) => THREE.Vector3;

export class Tube {
  geo = new THREE.BufferGeometry();
  S: number;
  R: number;
  pts: THREE.Vector3[] = [];
  T: THREE.Vector3[] = [];
  N: THREE.Vector3[] = [];
  B: THREE.Vector3[] = [];
  radii: number[] = [];
  radius: (t: number, a: number) => number;

  constructor(
    S: number,
    R: number,
    radius: (t: number, a: number) => number,
    color: (t: number, a: number, out: THREE.Color) => void,
    uvRepeat = 4,
  ) {
    this.S = S;
    this.R = R;
    this.radius = radius;
    const count = (S + 1) * (R + 1) + 2;
    const colors = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    const c = new THREE.Color();
    for (let i = 0; i <= S; i++) {
      this.pts.push(V());
      this.T.push(V());
      this.N.push(V());
      this.B.push(V());
      this.radii.push(0);
      for (let k = 0; k <= R; k++) {
        const idx = i * (R + 1) + k;
        color(i / S, (k / R) * Math.PI * 2, c);
        colors.set([c.r, c.g, c.b], idx * 3);
        uv.set([k / R, (i / S) * uvRepeat], idx * 2);
      }
    }
    color(0, 0, c);
    colors.set([c.r, c.g, c.b], (count - 2) * 3);
    color(1, 0, c);
    colors.set([c.r, c.g, c.b], (count - 1) * 3);
    const ind: number[] = [];
    for (let i = 0; i < S; i++)
      for (let k = 0; k < R; k++) {
        const a = i * (R + 1) + k, b = a + R + 1;
        ind.push(a, a + 1, b, a + 1, b + 1, b);
      }
    for (let k = 0; k < R; k++) {
      ind.push(count - 2, k + 1, k);
      const e = S * (R + 1) + k;
      ind.push(count - 1, e, e + 1);
    }
    this.geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    this.geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    this.geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    this.geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    this.geo.setIndex(ind);
  }

  set(path: PathFn, scale = 1) {
    const { S, R, pts, T, N, B } = this;
    for (let i = 0; i <= S; i++) path(i / S, pts[i]);
    for (let i = 0; i <= S; i++) {
      T[i].subVectors(pts[Math.min(S, i + 1)], pts[Math.max(0, i - 1)]);
      if (T[i].lengthSq() < 1e-10) T[i].copy(i ? T[i - 1] : V(0, 1, 0));
      T[i].normalize();
    }
    const ref = Math.abs(T[0].y) > 0.9 ? V(1, 0, 0) : V(0, 1, 0);
    N[0].copy(ref).addScaledVector(T[0], -ref.dot(T[0])).normalize();
    for (let i = 0; i <= S; i++) {
      if (i) {
        N[i].copy(N[i - 1]).addScaledVector(T[i], -N[i - 1].dot(T[i]));
        if (N[i].lengthSq() < 1e-8) N[i].copy(N[i - 1]);
        N[i].normalize();
      }
      B[i].crossVectors(T[i], N[i]);
    }
    const pos = this.geo.getAttribute("position") as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    let o = 0;
    for (let i = 0; i <= S; i++) {
      const t = i / S;
      this.radii[i] = this.radius(t, 0) * scale;
      for (let k = 0; k <= R; k++) {
        const a = (k / R) * Math.PI * 2;
        const r = this.radius(t, k === R ? 0 : a) * scale;
        const cs = Math.cos(a) * r, sn = Math.sin(a) * r;
        arr[o++] = pts[i].x + N[i].x * cs + B[i].x * sn;
        arr[o++] = pts[i].y + N[i].y * cs + B[i].y * sn;
        arr[o++] = pts[i].z + N[i].z * cs + B[i].z * sn;
      }
    }
    arr[o++] = pts[0].x; arr[o++] = pts[0].y; arr[o++] = pts[0].z;
    arr[o++] = pts[S].x; arr[o++] = pts[S].y; arr[o++] = pts[S].z;
    pos.needsUpdate = true;
    this.geo.computeVertexNormals();
    const nor = this.geo.getAttribute("normal") as THREE.BufferAttribute;
    const na = nor.array as Float32Array;
    for (let i = 0; i <= S; i++) {
      const a = i * (R + 1) * 3, b = (i * (R + 1) + R) * 3;
      for (let j = 0; j < 3; j++) na[a + j] = na[b + j] = (na[a + j] + na[b + j]) * 0.5;
    }
    this.geo.boundingBox = null;
    this.geo.boundingSphere = null;
    return this;
  }

  /** surface point, outward normal and tangent at (t, angle) */
  frame(t: number, a: number, p: THREE.Vector3, n: THREE.Vector3, tan?: THREE.Vector3) {
    const f = clamp(t) * this.S;
    const i = Math.min(this.S - 1, Math.floor(f));
    const k = f - i;
    n.copy(this.N[i]).multiplyScalar(Math.cos(a)).addScaledVector(this.B[i], Math.sin(a)).normalize();
    p.lerpVectors(this.pts[i], this.pts[i + 1], k).addScaledVector(n, lerp(this.radii[i], this.radii[i + 1], k));
    tan?.copy(this.T[i]);
  }
}

export function staticTube(
  path: PathFn,
  S: number,
  R: number,
  radius: (t: number, a: number) => number,
  color: (t: number, a: number, out: THREE.Color) => void,
  uvRepeat = 4,
) {
  return new Tube(S, R, radius, color, uvRepeat).set(path).geo;
}

export function curvePath(points: THREE.Vector3[]): PathFn {
  const c = new THREE.CatmullRomCurve3(points, false, "centripetal");
  return (t, out) => c.getPoint(t, out);
}

export function bezier(p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3, t: number, out: THREE.Vector3) {
  const m = 1 - t;
  const a = m * m * m, b = 3 * m * m * t, c = 3 * m * t * t, d = t * t * t;
  return out.set(
    a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    a * p0.y + b * p1.y + c * p2.y + d * p3.y,
    a * p0.z + b * p1.z + c * p2.z + d * p3.z,
  );
}

/** curved solid cone along +Y bending toward +Z (teeth, thorns, fangs, claws) */
export function spikeGeo(len: number, r: number, bend = 0.25, base = 0x3a1f2a, tip = 0xf2e6c8, S = 8, R = 8) {
  const a = col(base), b = col(tip);
  return staticTube(
    (t, o) => o.set(0, len * t, bend * len * t * t),
    S,
    R,
    (t) => r * Math.pow(1 - t, 0.85) + r * 0.02,
    (t, _a, c) => c.copy(a).lerp(b, smooth(0.05, 0.8, t)),
    1,
  );
}

export function merge(list: THREE.BufferGeometry[]) {
  const g = mergeGeometries(list, false);
  list.forEach((x) => x.dispose());
  if (!g) throw new Error("merge failed");
  return g;
}

const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const UP = V(0, 1, 0);

/** matrix placing +Y along dir, rolled so that +Z leans toward `lean` */
export function orient(pos: THREE.Vector3, dir: THREE.Vector3, scale: number, lean?: THREE.Vector3, out = new THREE.Matrix4()) {
  const y = dir.clone().normalize();
  if (lean) {
    const z = lean.clone().addScaledVector(y, -lean.dot(y));
    if (z.lengthSq() > 1e-6) {
      z.normalize();
      const x = new THREE.Vector3().crossVectors(y, z);
      _m.makeBasis(x, y, z);
      _q.setFromRotationMatrix(_m);
    } else _q.setFromUnitVectors(UP, y);
  } else _q.setFromUnitVectors(UP, y);
  return out.compose(pos, _q, new THREE.Vector3(scale, scale, scale));
}

export function placed(g: THREE.BufferGeometry, pos: THREE.Vector3, dir: THREE.Vector3, scale = 1, lean?: THREE.Vector3) {
  return g.clone().applyMatrix4(orient(pos, dir, scale, lean));
}

/** lumpy closed sphere */
export function blob(r: number, detail: number, lump: number, freq: number, color: (p: THREE.Vector3, n: number, c: THREE.Color) => void, seed = 0) {
  const g = new THREE.SphereGeometry(r, detail * 2, detail);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const colors = new Float32Array(p.count * 3);
  const v = V();
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const n = noise3(v.x * freq + seed, v.y * freq, v.z * freq);
    const ridge = 1 - Math.abs(n * 2 - 1);
    v.multiplyScalar(r * (1 + (ridge - 0.5) * lump));
    p.setXYZ(i, v.x, v.y, v.z);
    color(v, ridge, c);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}
