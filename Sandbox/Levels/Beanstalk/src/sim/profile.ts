// Cross-section of a stalk: a broad, slightly flattened stem with a shallow
// natural channel along its upper face and rounded shoulders either side.
// Everything is analytic, so the drawn surface and the driven surface match.

export const HALF_W = 5.6;
export const HALF_H = 2.9;
export const SEG = 80; // vertices per ring used by the mesh
const K = 240; // resolution of the lookup table (multiple of SEG)

function raw(a: number, lip: number): [number, number] {
  const s = Math.sin(a);
  const c = Math.cos(a);
  const e = 0.66;
  const b = HALF_W * Math.sign(s) * Math.pow(Math.abs(s), e);
  let n = HALF_H * Math.sign(c) * Math.pow(Math.abs(c), e);
  if (c > 0) {
    const x = Math.min(1, Math.abs(b) / (HALF_W * 0.74));
    const q = 1 - x * x;
    n -= lip * 0.62 * q * q;
    const y = (Math.abs(b) - HALF_W * 0.84) / (HALF_W * 0.16);
    n += lip * 0.42 * Math.exp(-y * y * 1.8);
    // fine fibres run along the shoulders, clear of the driving face
    n += 0.05 * Math.cos(a * 30) * Math.max(0, Math.min(1, (Math.abs(b) / HALF_W - 0.8) * 9));
  } else {
    // soft ribs on the belly of the stem
    n -= (0.13 * Math.cos(a * 11) + 0.035 * Math.cos(a * 30)) * Math.min(1, -c * 2);
  }
  return [b, n];
}

interface Table {
  b: Float64Array;
  n: Float64Array;
  nb: Float64Array;
  nn: Float64Array;
  perimeter: number;
}

function build(lip: number): Table {
  const D = 4000;
  const pts: [number, number][] = [];
  const acc = [0];
  for (let i = 0; i <= D; i++) {
    pts.push(raw((i / D) * Math.PI * 2, lip));
    if (i > 0) {
      acc.push(
        acc[i - 1] +
          Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]),
      );
    }
  }
  const per = acc[D];
  const t: Table = {
    b: new Float64Array(K + 1),
    n: new Float64Array(K + 1),
    nb: new Float64Array(K + 1),
    nn: new Float64Array(K + 1),
    perimeter: per,
  };
  let j = 0;
  for (let i = 0; i <= K; i++) {
    const target = (i / K) * per;
    while (j < D - 1 && acc[j + 1] < target) j++;
    const f = (target - acc[j]) / Math.max(1e-9, acc[j + 1] - acc[j]);
    t.b[i] = pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f;
    t.n[i] = pts[j][1] + (pts[j + 1][1] - pts[j][1]) * f;
  }
  for (let i = 0; i <= K; i++) {
    const p = (i - 1 + K) % K;
    const q = (i + 1) % K;
    const db = t.b[q] - t.b[p];
    const dn = t.n[q] - t.n[p];
    const l = Math.hypot(db, dn) || 1;
    t.nb[i] = -dn / l;
    t.nn[i] = db / l;
  }
  return t;
}

const flat = build(0);
const lipped = build(1);

/** Distance around a scale-1 stem. */
export const PERIMETER = lipped.perimeter;

export interface ProfilePoint {
  b: number;
  n: number;
  nb: number;
  nn: number;
}

/** u = signed distance around the stem from the centre of the upper face. */
export function profileAt(
  u: number,
  scale: number,
  lip: number,
  out: ProfilePoint,
): ProfilePoint {
  let x = u / (PERIMETER * scale);
  x = (x - Math.floor(x)) * K;
  const i = Math.min(K - 1, Math.floor(x));
  const f = x - i;
  const mix = (A: Float64Array, B: Float64Array) => {
    const p = A[i] + (A[i + 1] - A[i]) * f;
    const q = B[i] + (B[i + 1] - B[i]) * f;
    return p + (q - p) * lip;
  };
  out.b = mix(flat.b, lipped.b) * scale;
  out.n = mix(flat.n, lipped.n) * scale;
  out.nb = mix(flat.nb, lipped.nb);
  out.nn = mix(flat.nn, lipped.nn);
  const l = Math.hypot(out.nb, out.nn) || 1;
  out.nb /= l;
  out.nn /= l;
  return out;
}

export function wrapU(u: number, scale: number): number {
  const p = PERIMETER * scale;
  return u - p * Math.round(u / p);
}

/** Nearest u for a point given in the ring's own plane. */
export function nearestU(
  b: number,
  n: number,
  scale: number,
  lip: number,
): number {
  let best = 1e9;
  let bi = 0;
  const bs = b / scale;
  const ns = n / scale;
  for (let i = 0; i < K; i++) {
    const pb = flat.b[i] + (lipped.b[i] - flat.b[i]) * lip;
    const pn = flat.n[i] + (lipped.n[i] - flat.n[i]) * lip;
    const d = (pb - bs) * (pb - bs) + (pn - ns) * (pn - ns);
    if (d < best) {
      best = d;
      bi = i;
    }
  }
  return wrapU((bi / K) * PERIMETER * scale, scale);
}

/** How far the stem reaches in a direction given in its ring plane. */
export function extent(db: number, dn: number, scale: number): number {
  const l = Math.hypot(db, dn) || 1;
  const x = Math.abs(db) / l / HALF_W;
  const y = Math.abs(dn) / l / HALF_H;
  const p = 3;
  return scale / Math.pow(Math.pow(x, p) + Math.pow(y, p), 1 / p);
}
