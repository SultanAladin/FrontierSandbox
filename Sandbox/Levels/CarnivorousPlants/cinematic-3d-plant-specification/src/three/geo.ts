import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { C, V, clamp01, fbm, lerp, noise3 } from "./util";

export type ColorFn = (u: number, v: number, inner: boolean) => THREE.Color;

/* ------------------------------------------------------------------ PETAL / LEAF / SHELL */

export interface PetalSpec {
  len: number;
  wid: number; // full width
  thick: number;
  /** angle from +Y towards +Z at the base and extra angle gained by the tip */
  bend: [number, number];
  bendPow?: number;
  cup?: number;
  ruffle?: number;
  ruffleFreq?: number;
  twist?: number;
  jag?: { count: number; depth: number };
  shape?: (u: number) => number;
  color: ColorFn;
  teeth?: { count: number; len: number; rad: number; from: number; to: number; color: number; tipColor?: number; tip?: boolean; lean?: number };
  segU?: number;
  segV?: number;
}

export const pointed = (u: number) => Math.pow(Math.sin(Math.PI * Math.min(1, u * 0.82 + 0.1)), 0.9) * (1 - Math.pow(u, 6));
export const broad = (u: number) => Math.pow(Math.sin(Math.PI * Math.min(1, u * 0.78 + 0.07)), 0.55) * (1 - Math.pow(u, 8) * 0.9);
export const strap = (u: number) => (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, u * 0.9 + 0.05))) * (1 - Math.pow(u, 3));

/** Returns an evaluator for the mid-surface of a petal. */
function surface(s: PetalSpec) {
  const N = 48;
  const spine: THREE.Vector3[] = [V()];
  const ang: number[] = [];
  const theta = (u: number) => s.bend[0] + s.bend[1] * Math.pow(u, s.bendPow ?? 1.6);
  for (let i = 0; i <= N; i++) ang.push(theta(i / N));
  for (let i = 1; i <= N; i++) {
    const a = theta((i - 0.5) / N);
    spine.push(spine[i - 1].clone().add(V(0, Math.cos(a), Math.sin(a)).multiplyScalar(s.len / N)));
  }
  const shape = s.shape ?? pointed;
  const halfW = (u: number) => {
    let w = shape(u) * s.wid * 0.5;
    if (s.jag) {
      const f = (u * s.jag.count) % 1;
      w *= 1 - s.jag.depth * f * smoothEdge(u);
    }
    return Math.max(w, 0.004);
  };
  const smoothEdge = (u: number) => clamp01((u - 0.12) * 4);
  return (u: number, v: number, out: THREE.Vector3, nrm?: THREE.Vector3) => {
    const fi = u * N;
    const i = Math.min(N - 1, Math.floor(fi));
    out.lerpVectors(spine[i], spine[i + 1], fi - i);
    const a = lerp(ang[i], ang[i + 1], fi - i);
    const n = V(0, -Math.sin(a), Math.cos(a));
    const x = V(1, 0, 0);
    if (s.twist) {
      const t = s.twist * u;
      const d = V(0, Math.cos(a), Math.sin(a));
      x.applyAxisAngle(d, t);
      n.applyAxisAngle(d, t);
    }
    const hw = halfW(u);
    out.addScaledVector(x, v * hw);
    let h = -(s.cup ?? 0) * v * v * hw; // edges rise toward the inner face
    h += -(s.cup ?? 0) * 0.12 * Math.exp(-v * v * 30) * hw; // midrib
    h += Math.sin(v * 9) * 0.012 * s.wid * Math.sin(u * Math.PI); // parallel veins (real relief)
    if (s.ruffle) h += Math.sin(u * (s.ruffleFreq ?? 18) + v * 3) * s.ruffle * Math.abs(v) * Math.abs(v);
    out.addScaledVector(n, h);
    if (nrm) nrm.copy(n);
    return out;
  };
}

function petalPositions(s: PetalSpec, segU: number, segV: number) {
  const f = surface(s);
  const front: THREE.Vector3[] = [], back: THREE.Vector3[] = [];
  const p = V(), n = V();
  for (let i = 0; i <= segU; i++) {
    const u = i / segU;
    for (let j = 0; j <= segV; j++) {
      const v = (j / segV) * 2 - 1;
      f(u, v, p, n);
      const t = s.thick * 0.5 * (0.18 + 0.82 * (1 - v * v)) * (1.2 - u * 0.95);
      front.push(p.clone().addScaledVector(n, t));
      back.push(p.clone().addScaledVector(n, -t));
    }
  }
  return { front, back };
}

/** Closed, thick petal mesh (two skins + stitched rim) with vertex colour. */
function buildPetal(s: PetalSpec) {
  const segU = s.segU ?? 44, segV = s.segV ?? 22;
  const { front, back } = petalPositions(s, segU, segV);
  const W = segV + 1;
  const pos: number[] = [], col: number[] = [], uv: number[] = [], idx: number[] = [];
  const add = (p: THREE.Vector3, i: number, j: number, inner: boolean, dim = 1) => {
    const u = i / segU, v = (j / segV) * 2 - 1;
    const c = s.color(u, v, inner);
    pos.push(p.x, p.y, p.z);
    col.push(c.r * dim, c.g * dim, c.b * dim);
    uv.push(j / segV, u);
    return pos.length / 3 - 1;
  };
  const F = front.map((p, k) => add(p, Math.floor(k / W), k % W, false));
  const B = back.map((p, k) => add(p, Math.floor(k / W), k % W, true));
  for (let i = 0; i < segU; i++)
    for (let j = 0; j < segV; j++) {
      const a = i * W + j, b = a + 1, c = a + W, d = c + 1;
      idx.push(F[a], F[b], F[c], F[b], F[d], F[c]);
      idx.push(B[a], B[c], B[b], B[b], B[c], B[d]);
    }
  const rim = (ks: number[], flip: boolean, ij: (k: number) => [number, number]) => {
    const fr = ks.map((k) => add(front[k], ...ij(k), false, 0.85));
    const bk = ks.map((k) => add(back[k], ...ij(k), true, 0.85));
    for (let m = 0; m < ks.length - 1; m++) {
      if (!flip) idx.push(fr[m], fr[m + 1], bk[m], bk[m], fr[m + 1], bk[m + 1]);
      else idx.push(fr[m], bk[m], fr[m + 1], bk[m], bk[m + 1], fr[m + 1]);
    }
  };
  const ij = (k: number): [number, number] => [Math.floor(k / W), k % W];
  const us = [...Array(segU + 1).keys()], vs = [...Array(W).keys()];
  rim(us.map((i) => i * W), false, ij);
  rim(us.map((i) => i * W + segV), true, ij);
  rim(vs.map((j) => segU * W + j), false, ij);
  rim(vs, true, ij);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function buildTeeth(s: PetalSpec) {
  const t = s.teeth!;
  const f = surface(s);
  const parts: THREE.BufferGeometry[] = [];
  const p = V(), n = V(), q = V(), r = V();
  const one = (u: number, side: number, len: number) => {
    f(u, side * 0.96, p, n);
    f(u, side * 0.55, q);
    f(Math.min(1, u + 0.03), side * 0.96, r);
    const out = p.clone().sub(q).normalize();
    const along = r.sub(p).normalize();
    const d0 = out.clone().addScaledVector(along, t.lean ?? 0.6).normalize();
    const d1 = d0.clone().addScaledVector(n, -0.75).normalize();
    const a = p.clone().addScaledVector(out, -len * 0.12);
    const b = a.clone().addScaledVector(d0, len * 0.55);
    const c = b.clone().addScaledVector(d1, len * 0.5);
    parts.push(horn([a, b, c], t.rad * (0.7 + 0.3 * (len / t.len)), C(t.color), C(t.tipColor ?? 0xfff1dc)));
  };
  for (let i = 0; i < t.count; i++) {
    const u = lerp(t.from, t.to, i / Math.max(1, t.count - 1));
    const len = t.len * (0.65 + 0.35 * Math.sin((i / t.count) * Math.PI)) * (i % 2 ? 0.75 : 1);
    one(u, -1, len);
    one(u, 1, len);
  }
  if (t.tip !== false) {
    f(0.985, 0, p, n);
    f(0.93, 0, q);
    const d = p.clone().sub(q).normalize();
    const b = p.clone().addScaledVector(d, t.len * 0.7);
    parts.push(horn([p.clone().addScaledVector(d, -0.02), b, b.clone().addScaledVector(d, t.len * 0.4).addScaledVector(n, -t.len * 0.35)], t.rad * 1.2, C(t.color), C(t.tipColor ?? 0xfff1dc)));
  }
  return mergeGeometries(parts)!;
}

function withMorph(a: THREE.BufferGeometry, b: THREE.BufferGeometry) {
  a.morphAttributes.position = [b.attributes.position as THREE.BufferAttribute];
  a.morphAttributes.normal = [b.attributes.normal as THREE.BufferAttribute];
  a.computeBoundingBox();
  a.computeBoundingSphere();
  return a;
}

export interface Petal extends THREE.Group {
  setOpen(t: number): void;
}

/** A petal whose closed (rest) shape morphs into an open (attack) shape, teeth included. */
export function petal(rest: PetalSpec, open: Partial<PetalSpec> | null, mat: THREE.Material, toothMat?: THREE.Material): Petal {
  const g = new THREE.Group() as Petal;
  const spec2 = open ? { ...rest, ...open } : null;
  const meshes: THREE.Mesh[] = [];
  const geo = buildPetal(rest);
  if (spec2) withMorph(geo, buildPetal(spec2));
  meshes.push(new THREE.Mesh(geo, mat));
  if (rest.teeth && toothMat) {
    const tg = buildTeeth(rest);
    if (spec2) withMorph(tg, buildTeeth(spec2));
    meshes.push(new THREE.Mesh(tg, toothMat));
  }
  meshes.forEach((m) => {
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  });
  g.setOpen = (t) => meshes.forEach((m) => m.morphTargetInfluences && (m.morphTargetInfluences[0] = t));
  return g;
}

/* ------------------------------------------------------------------ SWEPT TUBES */

export interface TubeOpts {
  radial?: number;
  segs?: number;
  radius: (t: number, angle: number, dist: number) => number;
  color: (t: number, angle: number, dist: number) => THREE.Color;
  /** return a different number whenever the colour function itself changes */
  colorKey?: () => number;
  uvLen?: number;
}

/** Variable-radius capped tube whose vertices can be re-swept every frame. */
export class Tube {
  geo = new THREE.BufferGeometry();
  mesh: THREE.Mesh;
  curve = new THREE.CatmullRomCurve3([V(), V(0, 1, 0)], false, "centripetal");
  P: THREE.Vector3[] = [];
  T: THREE.Vector3[] = [];
  N: THREE.Vector3[] = [];
  B: THREE.Vector3[] = [];
  R: number[] = [];
  private segs: number;
  private painted = -1;
  private paintKey = 0;
  private radial: number;
  private o: TubeOpts;

  constructor(o: TubeOpts, mat: THREE.Material) {
    this.o = o;
    this.segs = o.segs ?? 80;
    this.radial = o.radial ?? 14;
    const W = this.radial + 1;
    const count = (this.segs + 1) * W + 2;
    this.geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    this.geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    this.geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    this.geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    const idx: number[] = [];
    for (let i = 0; i < this.segs; i++)
      for (let j = 0; j < this.radial; j++) {
        const a = i * W + j, b = a + 1, c = a + W, d = c + 1;
        idx.push(a, b, c, b, d, c);
      }
    const s = (this.segs + 1) * W;
    for (let j = 0; j < this.radial; j++) {
      idx.push(s, j + 1, j);
      idx.push(s + 1, this.segs * W + j, this.segs * W + j + 1);
    }
    this.geo.setIndex(idx);
    for (let i = 0; i <= this.segs; i++) {
      this.P.push(V());
      this.T.push(V());
      this.N.push(V());
      this.B.push(V());
      this.R.push(0);
    }
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  sweep(points: THREE.Vector3[], extent = 1) {
    const { segs, radial } = this;
    this.curve.points = points;
    this.curve.arcLengthDivisions = 120;
    this.curve.updateArcLengths();
    const total = this.curve.getLength() * extent;
    const pos = this.geo.attributes.position.array as Float32Array;
    const col = this.geo.attributes.color.array as Float32Array;
    const uv = this.geo.attributes.uv.array as Float32Array;
    const W = radial + 1;
    const tmp = V();
    // painting is the costly part, so only repaint when the organ has visibly changed length
    const key = this.o.colorKey?.() ?? 0;
    const repaint = this.painted < 0 || key !== this.paintKey || Math.abs(total - this.painted) > this.painted * 0.04;
    if (repaint) {
      this.painted = total;
      this.paintKey = key;
    }
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const u = Math.max(0.0001, Math.min(0.9999, t * extent));
      this.curve.getPointAt(u, this.P[i]);
      this.curve.getTangentAt(u, this.T[i]);
      if (i === 0) {
        tmp.set(Math.abs(this.T[0].y) > 0.9 ? 1 : 0, Math.abs(this.T[0].y) > 0.9 ? 0 : 1, 0);
        this.N[0].copy(tmp).addScaledVector(this.T[0], -tmp.dot(this.T[0])).normalize();
      } else {
        this.N[i].copy(this.N[i - 1]).addScaledVector(this.T[i], -this.N[i - 1].dot(this.T[i])).normalize();
      }
      this.B[i].crossVectors(this.T[i], this.N[i]);
      let rSum = 0;
      for (let j = 0; j <= radial; j++) {
        const a = (j / radial) * Math.PI * 2;
        const r = this.o.radius(t, a, t * total);
        rSum += r;
        const k = (i * W + j) * 3;
        const cs = Math.cos(a) * r, sn = Math.sin(a) * r;
        const P = this.P[i], N = this.N[i], B = this.B[i];
        pos[k] = P.x + N.x * cs + B.x * sn;
        pos[k + 1] = P.y + N.y * cs + B.y * sn;
        pos[k + 2] = P.z + N.z * cs + B.z * sn;
        if (repaint) {
          const c = this.o.color(t, a, t * total);
          col[k] = c.r;
          col[k + 1] = c.g;
          col[k + 2] = c.b;
        }
        uv[(i * W + j) * 2] = j / radial;
        uv[(i * W + j) * 2 + 1] = (t * total) / (this.o.uvLen ?? 1);
      }
      this.R[i] = rSum / W;
    }
    const s = (segs + 1) * W;
    for (const [k, i] of [[s, 0], [s + 1, segs]]) {
      this.P[i].toArray(pos, k * 3);
      const c = this.o.color(i / segs, 0, (i / segs) * total);
      c.toArray(col, k * 3);
    }
    this.geo.attributes.position.needsUpdate = true;
    if (repaint) this.geo.attributes.color.needsUpdate = true;
    this.geo.attributes.uv.needsUpdate = true;
    this.geo.computeVertexNormals();
    // weld the radial seam normals
    const nr = this.geo.attributes.normal.array as Float32Array;
    for (let i = 0; i <= segs; i++) {
      const a = i * W * 3, b = (i * W + radial) * 3;
      for (let q = 0; q < 3; q++) {
        const m = (nr[a + q] + nr[b + q]) * 0.5;
        nr[a + q] = nr[b + q] = m;
      }
    }
    // bounds are recomputed lazily, only when something asks for them
    this.geo.boundingBox = null;
    this.geo.boundingSphere = null;
    return this;
  }

  /** world frame on the swept surface, used to mount thorns, hairs etc. */
  frame(t: number, angle: number, pos: THREE.Vector3, out: THREE.Vector3, tan: THREE.Vector3) {
    const i = Math.round(clamp01(t) * this.segs);
    out.copy(this.N[i]).multiplyScalar(Math.cos(angle)).addScaledVector(this.B[i], Math.sin(angle));
    pos.copy(this.P[i]).addScaledVector(out, this.R[i] * 0.88);
    tan.copy(this.T[i]);
    return this.R[i];
  }
}

export function staticTube(points: THREE.Vector3[], o: TubeOpts, mat: THREE.Material) {
  return new Tube(o, mat).sweep(points).mesh;
}

/** Fibrous bark radius: twisted grooves plus knots. */
export const barkRadius = (r0: number, r1: number, seed: number) => (t: number, a: number, d: number) => {
  const base = lerp(r0, r1, t);
  const groove = Math.pow(Math.abs(Math.sin(a * 3 + d * 3.2 + noise3(d * 2, seed, 0) * 3)), 0.5);
  const knot = fbm(Math.cos(a) * 2 + seed, Math.sin(a) * 2, d * 3);
  return base * (0.74 + 0.2 * groove + 0.34 * knot);
};

export const barkColor = (dark: number, light: number, moss = 0x3d5a1e, mossAmt = 1) => {
  const d = C(dark), l = C(light), m = C(moss), out = new THREE.Color();
  return (_t: number, a: number, dist: number) => {
    const n = fbm(a * 2, dist * 4, 9);
    out.copy(d).lerp(l, clamp01((Math.abs(Math.sin(a * 3 + dist * 3.2)) - 0.2) * n * 1.5));
    const mm = clamp01((fbm(a * 1.3, dist * 2.2, 4) - 0.6) * 6) * mossAmt;
    return out.lerp(m, mm);
  };
};

export const gradient = (a: number, b: number, mottle = 0.25) => {
  const A = C(a), B = C(b), out = new THREE.Color();
  return (t: number, ang: number, dist: number) => {
    out.copy(A).lerp(B, t);
    const k = 1 - mottle + fbm(ang * 2.5, dist * 6, 2) * mottle * 2;
    return out.multiplyScalar(k);
  };
};

/* ------------------------------------------------------------------ SMALL SOLIDS */

/** Curved, sharp cone: teeth, spines, fangs, barbs. */
export function horn(pts: THREE.Vector3[], rad: number, base: THREE.Color, tip: THREE.Color, radial = 7, segs = 8) {
  const curve = new THREE.CatmullRomCurve3(pts);
  const frames = curve.computeFrenetFrames(segs, false);
  const pos: number[] = [], col: number[] = [], uv: number[] = [], idx: number[] = [];
  const c = new THREE.Color(), p = V();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    curve.getPointAt(t, p);
    const r = rad * Math.pow(1 - t, 0.85) + 0.001;
    c.copy(base).lerp(tip, Math.pow(t, 0.8));
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const n = frames.normals[i], b = frames.binormals[i];
      pos.push(p.x + (n.x * Math.cos(a) + b.x * Math.sin(a)) * r, p.y + (n.y * Math.cos(a) + b.y * Math.sin(a)) * r, p.z + (n.z * Math.cos(a) + b.z * Math.sin(a)) * r);
      col.push(c.r, c.g, c.b);
      uv.push(j / radial, t);
    }
  }
  const W = radial + 1;
  for (let i = 0; i < segs; i++)
    for (let j = 0; j < radial; j++) {
      const a = i * W + j;
      idx.push(a, a + 1, a + W, a + 1, a + W + 1, a + W);
    }
  const s = pos.length / 3;
  curve.getPointAt(0, p);
  pos.push(p.x, p.y, p.z);
  col.push(base.r, base.g, base.b);
  uv.push(0, 0);
  for (let j = 0; j < radial; j++) idx.push(s, j + 1, j);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A standard thorn pointing along +Y, for instancing. */
export const thornGeo = (len: number, rad: number, base: number, tip: number) =>
  horn([V(0, -len * 0.1, 0), V(0, len * 0.55, 0), V(0, len, len * 0.3)], rad, C(base), C(tip));

/** Noise-displaced, vertex-painted ellipsoid: bulbs, pods, seeds, rocks. */
export function blob(rx: number, ry: number, rz: number, disp: number, freq: number, color: (n: THREE.Vector3, d: number) => THREE.Color, detail = 40) {
  const g = new THREE.SphereGeometry(1, detail, Math.round(detail * 0.75));
  const p = g.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(p.count * 3);
  const v = V();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const d = fbm(v.x * freq + 3, v.y * freq, v.z * freq) - 0.5;
    color(v, d).toArray(col, i * 3);
    const k = 1 + d * disp;
    p.setXYZ(i, v.x * rx * k, v.y * ry * k, v.z * rz * k);
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export const solid = (c: number) => {
  const col = C(c);
  return () => col;
};

export function mesh(g: THREE.BufferGeometry, m: THREE.Material) {
  const o = new THREE.Mesh(g, m);
  o.castShadow = o.receiveShadow = true;
  return o;
}

/** Bake a transform into a geometry and return it (for merging). */
export function placed(g: THREE.BufferGeometry, pos: THREE.Vector3, dir?: THREE.Vector3, scale = 1) {
  const q = new THREE.Quaternion();
  if (dir) q.setFromUnitVectors(V(0, 1, 0), dir.clone().normalize());
  return g.clone().applyMatrix4(new THREE.Matrix4().compose(pos, q, V(scale, scale, scale)));
}

export const merge = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs)!;
