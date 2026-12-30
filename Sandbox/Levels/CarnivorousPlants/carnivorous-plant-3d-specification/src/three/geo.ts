import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { V, clamp, fbm, lerp } from "./util";

export type PathFn = (s: number, out: THREE.Vector3) => THREE.Vector3;
export type RadiusFn = (s: number, angle: number) => number;

/**
 * A closed, capped, volumetric tube whose shape can be rewritten every frame.
 * Used for stalks, roots, tongues, filaments, vines, thorns and teeth.
 */
export class Tube {
  geometry = new THREE.BufferGeometry();
  centers: THREE.Vector3[] = [];
  tangents: THREE.Vector3[] = [];
  normalsF: THREE.Vector3[] = [];
  binormals: THREE.Vector3[] = [];
  radii: number[] = [];
  private pos: Float32Array;
  private nor: Float32Array;
  private uv: Float32Array;
  constructor(
    public seg: number,
    public radial: number,
    private uvScale = 1,
  ) {
    const ring = radial + 1;
    const count = (seg + 1) * ring + 2 * ring + 2;
    this.pos = new Float32Array(count * 3);
    this.nor = new Float32Array(count * 3);
    this.uv = new Float32Array(count * 2);
    const idx: number[] = [];
    for (let i = 0; i < seg; i++)
      for (let j = 0; j < radial; j++) {
        const a = i * ring + j,
          b = a + ring,
          c = a + 1,
          d = b + 1;
        idx.push(a, c, b, b, c, d);
      }
    const cap0 = (seg + 1) * ring,
      cap1 = cap0 + ring;
    const c0 = cap1 + ring,
      c1 = c0 + 1;
    for (let j = 0; j < radial; j++) {
      idx.push(c0, cap0 + j + 1, cap0 + j);
      idx.push(c1, cap1 + j, cap1 + j + 1);
    }
    for (let i = 0; i <= seg; i++) {
      this.centers.push(V());
      this.tangents.push(V());
      this.normalsF.push(V());
      this.binormals.push(V());
      this.radii.push(0);
    }
    this.geometry.setIndex(idx);
    this.geometry.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.geometry.setAttribute("normal", new THREE.BufferAttribute(this.nor, 3));
    this.geometry.setAttribute("uv", new THREE.BufferAttribute(this.uv, 2));
  }

  update(path: PathFn, radius: RadiusFn, flat = 1) {
    const { seg, radial, centers: C, tangents: T, normalsF: N, binormals: B } = this;
    const ring = radial + 1;
    for (let i = 0; i <= seg; i++) path(i / seg, C[i]);
    for (let i = 0; i <= seg; i++) {
      T[i].subVectors(C[Math.min(seg, i + 1)], C[Math.max(0, i - 1)]);
      if (T[i].lengthSq() < 1e-12) T[i].set(0, 1, 0);
      T[i].normalize();
    }
    // parallel transport frames
    const ref = Math.abs(T[0].y) < 0.95 ? tmpUp.set(0, 1, 0) : tmpUp.set(0, 0, 1);
    N[0].crossVectors(T[0], ref).normalize();
    for (let i = 0; i <= seg; i++) {
      if (i > 0) {
        N[i].copy(N[i - 1]).addScaledVector(T[i], -N[i - 1].dot(T[i]));
        if (N[i].lengthSq() < 1e-10) N[i].copy(N[i - 1]);
        N[i].normalize();
      }
      B[i].crossVectors(T[i], N[i]).normalize();
    }
    let len = 0;
    for (let i = 0; i <= seg; i++) {
      const s = i / seg;
      if (i > 0) len += C[i].distanceTo(C[i - 1]);
      const r0 = radius(s, 0);
      this.radii[i] = r0;
      const ds = 1 / seg;
      const dl = Math.max(1e-4, C[Math.min(seg, i + 1)].distanceTo(C[Math.max(0, i - 1)]));
      for (let j = 0; j <= radial; j++) {
        const a = (j / radial) * Math.PI * 2;
        const ca = Math.cos(a),
          sa = Math.sin(a);
        const r = radius(s, a);
        const slope = clamp(
          (radius(Math.min(1, s + ds), a) - radius(Math.max(0, s - ds), a)) / dl,
          -2,
          2,
        );
        const k = (i * ring + j) * 3;
        const ox = N[i].x * ca + B[i].x * sa * flat;
        const oy = N[i].y * ca + B[i].y * sa * flat;
        const oz = N[i].z * ca + B[i].z * sa * flat;
        this.pos[k] = C[i].x + ox * r;
        this.pos[k + 1] = C[i].y + oy * r;
        this.pos[k + 2] = C[i].z + oz * r;
        let nx = N[i].x * ca * flat + B[i].x * sa - T[i].x * slope * flat;
        let ny = N[i].y * ca * flat + B[i].y * sa - T[i].y * slope * flat;
        let nz = N[i].z * ca * flat + B[i].z * sa - T[i].z * slope * flat;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl;
        ny /= nl;
        nz /= nl;
        this.nor[k] = nx;
        this.nor[k + 1] = ny;
        this.nor[k + 2] = nz;
        this.uv[(i * ring + j) * 2] = j / radial;
        this.uv[(i * ring + j) * 2 + 1] = len * this.uvScale;
      }
    }
    // caps
    const cap0 = (seg + 1) * ring,
      cap1 = cap0 + ring,
      c0 = cap1 + ring,
      c1 = c0 + 1;
    const copy = (from: number, to: number, t: THREE.Vector3, sign: number) => {
      for (let a = 0; a < 3; a++) this.pos[to * 3 + a] = this.pos[from * 3 + a];
      this.nor[to * 3] = t.x * sign;
      this.nor[to * 3 + 1] = t.y * sign;
      this.nor[to * 3 + 2] = t.z * sign;
    };
    for (let j = 0; j <= radial; j++) {
      copy(j, cap0 + j, T[0], -1);
      copy(seg * ring + j, cap1 + j, T[seg], 1);
    }
    const center = (to: number, p: THREE.Vector3, t: THREE.Vector3, sign: number) => {
      this.pos.set([p.x, p.y, p.z], to * 3);
      this.nor.set([t.x * sign, t.y * sign, t.z * sign], to * 3);
    };
    center(c0, C[0], T[0], -1);
    center(c1, C[seg], T[seg], 1);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.normal.needsUpdate = true;
    this.geometry.attributes.uv.needsUpdate = true;
  }

  /** point on the surface at ring i, angle a, plus outward normal */
  surface(i: number, a: number, outP: THREE.Vector3, outN: THREE.Vector3) {
    outN
      .copy(this.normalsF[i])
      .multiplyScalar(Math.cos(a))
      .addScaledVector(this.binormals[i], Math.sin(a));
    outP.copy(this.centers[i]).addScaledVector(outN, this.radii[i] * 0.88);
  }

  mesh(mat: THREE.Material) {
    const m = new THREE.Mesh(this.geometry, mat);
    m.frustumCulled = false;
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }
}
const tmpUp = V();

export function tubeGeo(path: PathFn, radius: RadiusFn, seg = 32, radial = 10, uvScale = 1) {
  const t = new Tube(seg, radial, uvScale);
  t.update(path, radius);
  return t.geometry;
}

/** curved solid cone: teeth, thorns, spines, fangs */
export function hornGeo(
  base: THREE.Vector3,
  dir: THREE.Vector3,
  bend: THREE.Vector3,
  length: number,
  radius: number,
  seg = 7,
  radial = 7,
) {
  const d = dir.clone().normalize();
  return tubeGeo(
    (s, o) =>
      o
        .copy(base)
        .addScaledVector(d, length * s)
        .addScaledVector(bend, length * s * s),
    (s) => radius * Math.pow(1 - s, 0.85) + radius * 0.02,
    seg,
    radial,
  );
}

/** unit thorn pointing +Y, for instancing */
export const unitHorn = () => hornGeo(V(0, -0.1, 0), V(0, 1, 0), V(0, 0, 0.3), 1, 0.24, 6, 7);

export interface PetalSpec {
  length: number;
  width: number;
  thick?: number;
  /** total bend along the length (radians). + bends towards the inner face */
  curl?: number;
  tipCurl?: number;
  lift?: number;
  cup?: number;
  twist?: number;
  ruffle?: number;
  ruffleFreq?: number;
  side?: number;
  ridge?: number;
  /** outline shape */
  k?: number;
  m?: number;
  base?: number;
  serr?: number;
  serrN?: number;
  teeth?: { n: number; len: number; r: number; from?: number; to?: number; up?: number };
  nu?: number;
  nv?: number;
}

function petalSurface(p: PetalSpec) {
  const N = 64;
  const zs: number[] = [0],
    ys: number[] = [0];
  const theta = (u: number) =>
    (p.lift ?? 0) + (p.curl ?? 0) * u + (p.tipCurl ?? 0) * u * u * u * u;
  for (let i = 1; i <= N; i++) {
    const t = theta((i - 0.5) / N);
    zs.push(zs[i - 1] + (Math.cos(t) * p.length) / N);
    ys.push(ys[i - 1] + (Math.sin(t) * p.length) / N);
  }
  const k = p.k ?? 0.75,
    m = p.m ?? 0.9;
  const half = (u: number) => {
    let o = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(u, k))), m);
    o = Math.max(o, (p.base ?? 0.22) * clamp(1 - u * 2.5));
    if (p.serr) {
      const f = (u * (p.serrN ?? 9)) % 1;
      o *= 1 - p.serr * f * clamp(u * 3) * clamp((1 - u) * 5);
    }
    return o * p.width * 0.5;
  };
  return (u: number, v: number, out: THREE.Vector3) => {
    const fi = clamp(u) * N;
    const i = Math.min(N - 1, Math.floor(fi));
    const f = fi - i;
    const cz = lerp(zs[i], zs[i + 1], f),
      cy = lerp(ys[i], ys[i + 1], f);
    const t = theta(u);
    const hw = half(u);
    let x = v * hw;
    let off = (p.cup ?? 0) * hw * v * v;
    off += (p.ridge ?? 0) * Math.exp(-v * v * 40) * (1 - u);
    off += (p.ruffle ?? 0) * Math.sin(u * (p.ruffleFreq ?? 18) + Math.abs(v) * 4) * v * v * u;
    // longitudinal veins pressed into the surface
    off += Math.sin(v * 17) * p.width * 0.006 * Math.sin(Math.PI * u);
    const tw = (p.twist ?? 0) * u;
    if (tw) {
      const cx = x * Math.cos(tw) - off * Math.sin(tw);
      off = x * Math.sin(tw) + off * Math.cos(tw);
      x = cx;
    }
    return out.set(
      x + (p.side ?? 0) * u * u,
      cy + Math.cos(t) * off,
      cz - Math.sin(t) * off,
    );
  };
}

/** A petal / leaf with real thickness: top skin, bottom skin, closed rim and 3D teeth */
export function petalGeo(p: PetalSpec): THREE.BufferGeometry {
  const nu = p.nu ?? 36,
    nv = p.nv ?? 14;
  const S = petalSurface(p);
  const thick = p.thick ?? 0.04;
  const pos: number[] = [],
    uv: number[] = [],
    idx: number[] = [];
  const top: THREE.Vector3[] = [],
    bot: THREE.Vector3[] = [];
  const a = V(),
    b = V(),
    c = V(),
    d = V(),
    n = V(),
    q = V();
  for (let i = 0; i <= nu; i++) {
    const u = i / nu;
    for (let j = 0; j <= nv; j++) {
      const v = (j / nv) * 2 - 1;
      S(u, v, q);
      const ue = clamp(u, 0.01, 0.98),
        ve = clamp(v, -0.96, 0.96);
      S(ue + 0.008, ve, a);
      S(ue - 0.008, ve, b);
      S(ue, ve + 0.03, c);
      S(ue, ve - 0.03, d);
      n.crossVectors(a.sub(b), c.sub(d)).normalize();
      const th = thick * (1 - 0.75 * v * v) * (1 - 0.55 * u) + thick * 0.12;
      top.push(q.clone().addScaledVector(n, th * 0.5));
      bot.push(q.clone().addScaledVector(n, -th * 0.5));
    }
  }
  const push = (pt: THREE.Vector3, u: number, v: number) => {
    pos.push(pt.x, pt.y, pt.z);
    uv.push(u, v);
    return pos.length / 3 - 1;
  };
  const W = nv + 1;
  // atlas: left half = inner face, right half = outer face
  const addSkin = (arr: THREE.Vector3[], offset: number, flip: boolean) => {
    const start = pos.length / 3;
    for (let i = 0; i <= nu; i++)
      for (let j = 0; j <= nv; j++) push(arr[i * W + j], offset + (j / nv) * 0.5, i / nu);
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        const A = start + i * W + j,
          B = A + W,
          C = A + 1,
          D = B + 1;
        if (flip) idx.push(A, C, B, B, C, D);
        else idx.push(A, B, C, B, D, C);
      }
  };
  addSkin(top, 0, false);
  addSkin(bot, 0.5, true);
  // rim
  const strip = (ids: number[], u0: number, flip: boolean) => {
    const start = pos.length / 3;
    ids.forEach((id, k) => {
      push(top[id], u0, k / (ids.length - 1));
      push(bot[id], u0, k / (ids.length - 1));
    });
    for (let k = 0; k < ids.length - 1; k++) {
      const T0 = start + k * 2,
        B0 = T0 + 1,
        T1 = T0 + 2,
        B1 = T0 + 3;
      if (flip) idx.push(T0, T1, B0, T1, B1, B0);
      else idx.push(T0, B0, T1, T1, B0, B1);
    }
  };
  const range = (len: number) => Array.from({ length: len + 1 }, (_, i) => i);
  strip(range(nu).map((i) => i * W), 0.51, false);
  strip(range(nu).map((i) => i * W + nv), 0.99, true);
  strip(range(nv), 0.75, true);
  strip(range(nv).map((j) => nu * W + j), 0.75, false);

  let geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  fixNormals(geo);

  if (p.teeth) {
    const t = p.teeth;
    const horns: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1])
      for (let i = 0; i < t.n; i++) {
        const u = lerp(t.from ?? 0.3, t.to ?? 0.92, i / Math.max(1, t.n - 1));
        const edge = S(u, side * 0.97, V());
        const out = edge.clone().sub(S(u, side * 0.6, V())).normalize();
        const along = S(u + 0.03, side * 0.97, V()).sub(edge).normalize();
        const up = V().crossVectors(along, out).multiplyScalar(-side).normalize();
        const dir = out.addScaledVector(along, 0.7).addScaledVector(up, t.up ?? 0.5);
        const sc = 0.65 + 0.35 * Math.sin(Math.PI * (i + 0.5) / t.n) + (i % 2) * 0.15;
        horns.push(
          hornGeo(edge, dir, up.clone().multiplyScalar(0.3), t.len * sc, t.r * sc, 5, 6),
        );
      }
    const toothGeo = mergeGeometries(horns)!;
    horns.forEach((h) => h.dispose());
    const merged = mergeGeometries([geo, toothGeo], true)!;
    geo.dispose();
    toothGeo.dispose();
    geo = merged;
  }
  return geo;
}

function fixNormals(g: THREE.BufferGeometry) {
  const n = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++)
    if (Math.abs(n.getX(i)) + Math.abs(n.getY(i)) + Math.abs(n.getZ(i)) < 0.01) n.setXYZ(i, 0, 1, 0);
}

/** petal with a morph target: influence 0 = open, 1 = closed */
export function morphPetalGeo(open: PetalSpec, closed: Partial<PetalSpec>) {
  const g = petalGeo(open);
  const c = petalGeo({ ...open, ...closed });
  g.morphAttributes.position = [c.attributes.position as THREE.BufferAttribute];
  g.morphAttributes.normal = [c.attributes.normal as THREE.BufferAttribute];
  return g;
}

export function mesh(geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[]) {
  const m = new THREE.Mesh(geo, mat);
  if (geo.morphAttributes.position) {
    m.updateMorphTargets();
    m.frustumCulled = false;
  }
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** lumpy, lobed organic ball */
export function blobGeo(radius: number, lumps = 0.18, freq = 3, detail = 5, seed = 1) {
  const g = new THREE.SphereGeometry(radius, 12 * detail, 9 * detail);
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = V();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const n =
      fbm(v.x * freq + seed + v.z * 1.7, v.y * freq + seed * 3 - v.z * freq) - 0.5;
    v.multiplyScalar(radius * (1 + n * lumps * 2));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

/** orient a unit (+Y) instanced part */
const q = new THREE.Quaternion(),
  up = V(0, 1, 0),
  sc = V(),
  nd = V(),
  mat4 = new THREE.Matrix4();
export function placeInstance(
  inst: THREE.InstancedMesh,
  i: number,
  p: THREE.Vector3,
  dir: THREE.Vector3,
  scale: number | THREE.Vector3,
  twist = 0,
) {
  nd.copy(dir).normalize();
  q.setFromUnitVectors(up, nd);
  if (twist) q.multiply(tmpQ.setFromAxisAngle(up, twist));
  if (typeof scale === "number") sc.set(scale, scale, scale);
  else sc.copy(scale);
  inst.setMatrixAt(i, mat4.compose(p, q, sc));
}
const tmpQ = new THREE.Quaternion();

export function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, n: number) {
  const m = new THREE.InstancedMesh(geo, mat, n);
  m.castShadow = true;
  m.receiveShadow = true;
  m.frustumCulled = false;
  return m;
}

export function merge(list: THREE.BufferGeometry[]) {
  const g = mergeGeometries(list)!;
  list.forEach((l) => l.dispose());
  return g;
}
