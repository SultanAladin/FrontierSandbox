import { Vector3 } from "three";
import {
  nearestU,
  PERIMETER,
  profileAt,
  type ProfilePoint,
} from "./profile";

export interface SurfacePoint {
  pos: Vector3;
  nrm: Vector3;
  tan: Vector3; // along the direction of growth, on the surface
  stretch: number; // metres on the surface per metre along the centreline
}

export const makePoint = (): SurfacePoint => ({
  pos: new Vector3(),
  nrm: new Vector3(),
  tan: new Vector3(),
  stretch: 1,
});

export interface Surface {
  kind: "stem" | "leaf";
  /** Length that currently exists. */
  length: number;
  surfaceAt(s: number, u: number, out: SurfacePoint): SurfacePoint;
  project(p: Vector3, guess: number): { s: number; u: number };
}

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * t * (t * (t * 6 - 15) + 10);
};

const pr: ProfilePoint = { b: 0, n: 0, nb: 0, nn: 0 };
const vA = new Vector3();
const vB = new Vector3();
const vC = new Vector3();
const vD = new Vector3();
const vE = new Vector3();

export interface Frame {
  p: Vector3;
  t: Vector3;
  n: Vector3;
  b: Vector3;
  scale: number;
  lip: number;
}
export const makeFrame = (): Frame => ({
  p: new Vector3(),
  t: new Vector3(),
  n: new Vector3(),
  b: new Vector3(),
  scale: 1,
  lip: 1,
});

const STRIDE = 11; // p3 t3 n3 scale lip

/**
 * One living stem. Samples are only ever appended: once a metre of stalk has
 * grown, its position, frame and thickness are never written again.
 */
export class Stem implements Surface {
  kind = "stem" as const;
  data = new Float32Array(STRIDE * 512);
  count = 0;
  /** Length visible right now (moves smoothly between whole samples). */
  length = 0;
  lenPrev = 0;
  lenCur = 0;
  growing = true;
  /** Leader-relative coordinates, kept for branches: s', angle, radius. */
  polar: number[] = [];
  parent: Stem | null = null;
  forkS = 0;
  forkSide = 1;
  children: Stem[] = [];
  landedOn: Stem | null = null;
  /** Leaf bridges leaving from the end of this stem. */
  exit: LeafBridge | null = null;
  index: number;
  name: string;
  tone: number;

  constructor(index: number, name: string, tone: number) {
    this.index = index;
    this.name = name;
    this.tone = tone;
  }

  push(p: Vector3, t: Vector3, n: Vector3, scale: number, lip: number) {
    if ((this.count + 1) * STRIDE > this.data.length) {
      const next = new Float32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    const o = this.count * STRIDE;
    const d = this.data;
    d[o] = p.x;
    d[o + 1] = p.y;
    d[o + 2] = p.z;
    d[o + 3] = t.x;
    d[o + 4] = t.y;
    d[o + 5] = t.z;
    d[o + 6] = n.x;
    d[o + 7] = n.y;
    d[o + 8] = n.z;
    d[o + 9] = scale;
    d[o + 10] = lip;
    this.count++;
  }

  sample(i: number, f: Frame): Frame {
    const o = Math.min(this.count - 1, Math.max(0, i)) * STRIDE;
    const d = this.data;
    f.p.set(d[o], d[o + 1], d[o + 2]);
    f.t.set(d[o + 3], d[o + 4], d[o + 5]);
    f.n.set(d[o + 6], d[o + 7], d[o + 8]);
    f.b.crossVectors(f.t, f.n);
    f.scale = d[o + 9];
    f.lip = d[o + 10];
    return f;
  }

  frameAt(s: number, f: Frame): Frame {
    const x = Math.min(this.count - 1.0001, Math.max(0, s));
    const i = Math.max(0, Math.floor(x));
    const q = x - i;
    const o = i * STRIDE;
    const o2 = Math.min(this.count - 1, i + 1) * STRIDE;
    const d = this.data;
    const q2 = q * q;
    const q3 = q2 * q;
    const h1 = 2 * q3 - 3 * q2 + 1;
    const h2 = q3 - 2 * q2 + q;
    const h3 = -2 * q3 + 3 * q2;
    const h4 = q3 - q2;
    const mix = (k: number) => d[o + k] + (d[o2 + k] - d[o + k]) * q;
    const her = (k: number) =>
      h1 * d[o + k] + h2 * d[o + k + 3] + h3 * d[o2 + k] + h4 * d[o2 + k + 3];
    f.p.set(her(0), her(1), her(2));
    f.t.set(mix(3), mix(4), mix(5)).normalize();
    f.n.set(mix(6), mix(7), mix(8));
    f.n.addScaledVector(f.t, -f.n.dot(f.t)).normalize();
    f.b.crossVectors(f.t, f.n);
    f.scale = mix(9);
    f.lip = mix(10);
    // allow a tiny extrapolation past the last sample
    if (s > x) f.p.addScaledVector(f.t, s - x);
    return f;
  }

  private f = makeFrame();

  surfaceAt(s: number, u: number, out: SurfacePoint): SurfacePoint {
    const f = this.f;
    const at = (x: number, v: Vector3) => {
      this.frameAt(x, f);
      profileAt(u, f.scale, f.lip, pr);
      return v.copy(f.p).addScaledVector(f.b, pr.b).addScaledVector(f.n, pr.n);
    };
    at(s + 0.6, vA);
    at(s - 0.6, vB);
    at(s, out.pos);
    out.tan.subVectors(vA, vB);
    const l = out.tan.length();
    const span = s < 0.6 ? 0.6 + Math.max(0, s) : 1.2;
    out.stretch = Math.min(1.7, Math.max(0.45, l / span));
    out.tan.divideScalar(l || 1);
    out.nrm.copy(f.b).multiplyScalar(pr.nb).addScaledVector(f.n, pr.nn);
    out.nrm.addScaledVector(out.tan, -out.nrm.dot(out.tan)).normalize();
    return out;
  }

  project(p: Vector3, guess: number) {
    const f = this.f;
    let s = guess;
    for (let k = 0; k < 6; k++) {
      this.frameAt(s, f);
      const ds = vD.subVectors(p, f.p).dot(f.t);
      s += Math.max(-8, Math.min(8, ds)) * 0.9;
      s = Math.max(0, Math.min(this.count - 1, s));
      if (Math.abs(ds) < 0.01) break;
    }
    this.frameAt(s, f);
    vD.subVectors(p, f.p);
    return {
      s,
      u: nearestU(vD.dot(f.b), vD.dot(f.n), f.scale, f.lip),
    };
  }

  halfPerimeter(s: number) {
    return (this.frameAt(s, this.f).scale * PERIMETER) / 2;
  }
}

/** Ovate leaf outline, 0..1 along its length. */
export function leafOutline(a: number): number {
  const x = Math.min(1, Math.max(0, a));
  const rise = Math.pow(Math.min(1, x / 0.3), 0.62);
  const fall = Math.pow(Math.max(0, 1 - Math.pow(Math.max(0, x - 0.3) / 0.7, 1.9)), 1.25);
  return x < 0.3 ? rise : fall;
}

/**
 * A leaf that sprouts where a branch tip touches another stalk. Its blade is a
 * real driving surface running from the branch onto the stalk it met.
 */
export class LeafBridge implements Surface {
  kind = "leaf" as const;
  static N = 72;
  pos: Vector3[] = [];
  tan: Vector3[] = [];
  nrm: Vector3[] = [];
  length = 0;
  full = 0;
  half = 7.2;
  open = 0; // 0 folded bud, 1 fully unfurled
  from: Stem;
  fromS: number;
  to: Stem;
  toS: number;
  toU: number;

  constructor(from: Stem, to: Stem, toS: number, toU: number) {
    this.from = from;
    this.to = to;
    this.toS = toS;
    this.toU = toU;
    this.fromS = from.count - 1 - 7;
    const a = makePoint();
    const b = makePoint();
    const N = LeafBridge.N;
    const lead = 6; // metres lying on the branch before it leaves the edge
    const tail = 8; // metres lying on the receiving stalk
    from.surfaceAt(this.fromS + lead, 0, a);
    to.surfaceAt(toS, toU, b);
    const L = a.pos.distanceTo(b.pos);
    const raw: Vector3[] = [];
    const norms: Vector3[] = [];
    const lift = 0.16;
    for (let i = 0; i < 10; i++) {
      const p = from.surfaceAt(this.fromS + (lead * i) / 10, 0, makePoint());
      raw.push(p.pos.clone().addScaledVector(p.nrm, lift));
      norms.push(p.nrm.clone());
    }
    const A = a.pos.clone().addScaledVector(a.nrm, lift);
    const B = b.pos.clone().addScaledVector(b.nrm, lift);
    const M = 44;
    for (let i = 0; i <= M; i++) {
      const q = i / M;
      const q2 = q * q;
      const q3 = q2 * q;
      const p = new Vector3()
        .addScaledVector(A, 2 * q3 - 3 * q2 + 1)
        .addScaledVector(a.tan, (q3 - 2 * q2 + q) * L * 0.95)
        .addScaledVector(B, -2 * q3 + 3 * q2)
        .addScaledVector(b.tan, (q3 - q2) * L * 0.95);
      raw.push(p);
      norms.push(slerpDir(a.nrm, b.nrm, smooth(q)));
    }
    for (let i = 1; i <= 12; i++) {
      const p = to.surfaceAt(toS + (tail * i) / 12, toU, makePoint());
      raw.push(p.pos.clone().addScaledVector(p.nrm, lift));
      norms.push(p.nrm.clone());
    }
    const acc = [0];
    for (let i = 1; i < raw.length; i++) {
      acc.push(acc[i - 1] + raw[i].distanceTo(raw[i - 1]));
    }
    this.full = acc[acc.length - 1];
    this.length = this.full;
    let j = 0;
    for (let i = 0; i <= N; i++) {
      const target = (i / N) * this.full;
      while (j < raw.length - 2 && acc[j + 1] < target) j++;
      const f = (target - acc[j]) / Math.max(1e-6, acc[j + 1] - acc[j]);
      this.pos.push(raw[j].clone().lerp(raw[j + 1], f));
      this.nrm.push(norms[j].clone().lerp(norms[j + 1], f).normalize());
    }
    for (let i = 0; i <= N; i++) {
      const t = this.pos[Math.min(N, i + 1)]
        .clone()
        .sub(this.pos[Math.max(0, i - 1)])
        .normalize();
      this.tan.push(t);
      this.nrm[i].addScaledVector(t, -this.nrm[i].dot(t)).normalize();
    }
  }

  /** Usable half-width for tyres at a distance along the blade. */
  drivable(s: number) {
    return Math.max(2, leafOutline(s / this.full) * this.half * 0.72);
  }

  /** Cupped cross-section shared by the mesh and the tyres. */
  cup(u: number) {
    const x = Math.abs(u) / this.half;
    return 1.15 * x * x * x + 0.1 * x;
  }

  surfaceAt(s: number, u: number, out: SurfacePoint): SurfacePoint {
    const N = LeafBridge.N;
    const x = Math.min(N - 0.0001, Math.max(0, (s / this.full) * N));
    const i = Math.floor(x);
    const f = x - i;
    out.tan.lerpVectors(this.tan[i], this.tan[i + 1], f).normalize();
    vC.lerpVectors(this.nrm[i], this.nrm[i + 1], f);
    vC.addScaledVector(out.tan, -vC.dot(out.tan)).normalize();
    vE.crossVectors(out.tan, vC);
    out.pos
      .lerpVectors(this.pos[i], this.pos[i + 1], f)
      .addScaledVector(vE, u)
      .addScaledVector(vC, this.cup(u));
    const slope = (this.cup(u + 0.1) - this.cup(u - 0.1)) / 0.2;
    out.nrm.copy(vC).addScaledVector(vE, -slope).normalize();
    out.stretch = 1;
    return out;
  }

  project(p: Vector3, guess: number) {
    const N = LeafBridge.N;
    let best = 1e9;
    let bi = Math.round((guess / this.full) * N);
    for (let i = 0; i <= N; i++) {
      const d = this.pos[i].distanceToSquared(p);
      if (d < best) {
        best = d;
        bi = i;
      }
    }
    vD.subVectors(p, this.pos[bi]);
    vE.crossVectors(this.tan[bi], this.nrm[bi]);
    return {
      s: Math.max(
        0,
        Math.min(this.full, (bi / N) * this.full + vD.dot(this.tan[bi])),
      ),
      u: vD.dot(vE),
    };
  }
}

export function slerpDir(a: Vector3, b: Vector3, t: number): Vector3 {
  const d = Math.max(-1, Math.min(1, a.dot(b)));
  if (d > 0.9995) return a.clone().lerp(b, t).normalize();
  const th = Math.acos(d);
  const s = Math.sin(th);
  return a
    .clone()
    .multiplyScalar(Math.sin((1 - t) * th) / s)
    .addScaledVector(b, Math.sin(t * th) / s)
    .normalize();
}
