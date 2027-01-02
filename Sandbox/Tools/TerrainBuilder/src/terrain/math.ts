import type { Quat, SplinePoint, Vec3 } from "./types";

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Small deterministic PRNG (mulberry32). */
export function makeRng(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo: number, hi: number) => lo + (hi - lo) * next(),
    signed: () => next() * 2 - 1,
  };
}
export type Rng = ReturnType<typeof makeRng>;

export function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* ---------------- quaternions ---------------- */

export function axisAngle(axis: Vec3, angle: number): Quat {
  const n = norm(axis);
  const s = Math.sin(angle / 2);
  return [n[0] * s, n[1] * s, n[2] * s, Math.cos(angle / 2)];
}

export function qmul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

/** yaw around Y, then small random tilt around X and Z */
export function eulerQuat(yaw: number, tiltX = 0, tiltZ = 0): Quat {
  const qy = axisAngle([0, 1, 0], yaw);
  const qx = axisAngle([1, 0, 0], tiltX);
  const qz = axisAngle([0, 0, 1], tiltZ);
  return qmul(qy, qmul(qx, qz));
}

/* ---------------- Catmull-Rom splines ---------------- */

function catmull(p0: number, p1: number, p2: number, p3: number, t: number) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

export function evalSpline(points: SplinePoint[], i: number, t: number): SplinePoint {
  const at = (k: number) => points[clamp(k, 0, points.length - 1)];
  const p0 = at(i - 1);
  const p1 = at(i);
  const p2 = at(i + 1);
  const p3 = at(i + 2);
  return {
    x: catmull(p0.x, p1.x, p2.x, p3.x, t),
    y: catmull(p0.y, p1.y, p2.y, p3.y, t),
    z: catmull(p0.z, p1.z, p2.z, p3.z, t),
    r: lerp(p1.r, p2.r, t),
  };
}

export interface SplineSample extends SplinePoint {
  tangent: Vec3;
  /** horizontal left-hand normal */
  normal: Vec3;
  /** arclength from start */
  s: number;
}

/** Resample a spline at (roughly) equal arclength steps. */
export function resample(points: SplinePoint[], step: number): SplineSample[] {
  if (points.length === 0) return [];
  if (points.length === 1) {
    return [{ ...points[0], tangent: [1, 0, 0], normal: [0, 0, 1], s: 0 }];
  }
  const dense: SplinePoint[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    for (let k = 0; k < 24; k++) dense.push(evalSpline(points, i, k / 24));
  }
  dense.push(points[points.length - 1]);

  const cum = [0];
  for (let i = 1; i < dense.length; i++) {
    const a = dense[i - 1];
    const b = dense[i];
    cum.push(cum[i - 1] + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z));
  }
  const total = cum[cum.length - 1];
  const count = Math.max(1, Math.round(total / Math.max(0.2, step)));
  const out: SplineSample[] = [];
  let j = 0;
  for (let n = 0; n <= count; n++) {
    const s = (total * n) / count;
    while (j < dense.length - 2 && cum[j + 1] < s) j++;
    const a = dense[j];
    const b = dense[j + 1];
    const t = clamp((s - cum[j]) / (cum[j + 1] - cum[j] || 1), 0, 1);
    const tangent = norm([b.x - a.x, b.y - a.y, b.z - a.z]);
    const normal = norm([-tangent[2], 0, tangent[0]]);
    out.push({
      x: lerp(a.x, b.x, t),
      y: lerp(a.y, b.y, t),
      z: lerp(a.z, b.z, t),
      r: lerp(a.r, b.r, t),
      tangent,
      normal,
      s,
    });
  }
  return out;
}
