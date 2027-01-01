/**
 * sdf.js — a small, dependency-free signed-distance-field (SDF) toolkit.
 *
 * Conventions
 *   - A field f(x,y,z) is NEGATIVE inside solid rock and POSITIVE in empty space.
 *     The surface of the rock is the zero level-set f = 0.
 *   - Booleans compose fields directly:
 *        union(a,b)        = min(a, b)
 *        intersection(a,b) = max(a, b)
 *        subtraction(a,b)  = max(a, -b)          // carve b OUT of a
 *     Smooth (polynomial) variants blend the join over a radius k, which is how
 *     separate rocks melt into one formation and carved passages get weathered rims.
 *   - Splines become "tools": a tube swept along a Catmull-Rom spline can be
 *     UNIONED to grow a ridge/arch, or SUBTRACTED to carve a canyon, cave or path.
 *
 * This module is pure math (no DOM, no Three.js) so the identical code runs in the
 * browser demo and in Node tests / offline mesh baking.
 */

// ---------------------------------------------------------------------------
// Scalar helpers
// ---------------------------------------------------------------------------

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const TAU = Math.PI * 2;

/** Deterministic RNG (mulberry32). Seed may be a string — it is hashed first. */
export function makeRng(seed) {
  let h = 2166136261 >>> 0;
  const s = String(seed);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = (h ^ 0x9e3779b9) >>> 0;
  return {
    next() {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    range(lo, hi) { return lo + (hi - lo) * this.next(); },
    int(lo, hi) { return Math.floor(this.range(lo, hi + 1)); },
    sign() { return this.next() < 0.5 ? -1 : 1; },
    pick(arr) { return arr[Math.floor(this.next() * arr.length) % arr.length]; },
  };
}

// ---------------------------------------------------------------------------
// Noise — integer-hash value noise, fbm and ridged noise (3D)
// ---------------------------------------------------------------------------

function hash3(ix, iy, iz) {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Value noise in [0,1], smooth (cubic) interpolation between lattice points. */
export function noise3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const c000 = hash3(ix, iy, iz),     c100 = hash3(ix + 1, iy, iz);
  const c010 = hash3(ix, iy + 1, iz), c110 = hash3(ix + 1, iy + 1, iz);
  const c001 = hash3(ix, iy, iz + 1),     c101 = hash3(ix + 1, iy, iz + 1);
  const c011 = hash3(ix, iy + 1, iz + 1), c111 = hash3(ix + 1, iy + 1, iz + 1);
  const x00 = lerp(c000, c100, fx), x10 = lerp(c010, c110, fx);
  const x01 = lerp(c001, c101, fx), x11 = lerp(c011, c111, fx);
  return lerp(lerp(x00, x10, fy), lerp(x01, x11, fy), fz);
}

/** Fractal Brownian motion, roughly centred on 0.5. */
export function fbm3(x, y, z, octaves = 4, lacunarity = 2.02, gain = 0.5) {
  let amp = 0.5, f = 1, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(x * f, y * f, z * f);
    norm += amp; amp *= gain; f *= lacunarity;
  }
  return sum / norm;
}

/** Ridged multi-fractal in [0,1] — sharp crests, good for eroded rock detail. */
export function ridged3(x, y, z, octaves = 4) {
  let amp = 0.5, f = 1, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(2 * noise3(x * f, y * f, z * f) - 1);
    sum += amp * n * n; norm += amp; amp *= 0.5; f *= 2.13;
  }
  return sum / norm;
}

// ---------------------------------------------------------------------------
// Boolean operations (scalar field values)
// ---------------------------------------------------------------------------

/** Polynomial smooth-min / smooth-max. k = blend radius in metres. */
export function smin(a, b, k) {
  if (k <= 0) return Math.min(a, b);
  const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1);
  return lerp(b, a, h) - k * h * (1 - h);
}
export function smax(a, b, k) {
  if (k <= 0) return Math.max(a, b);
  const h = clamp(0.5 + 0.5 * (a - b) / k, 0, 1);
  return lerp(b, a, h) + k * h * (1 - h);
}

export const opUnion = (a, b) => Math.min(a, b);
export const opIntersect = (a, b) => Math.max(a, b);
export const opSubtract = (a, b) => Math.max(a, -b);
/** Carve b out of a with a softened rim (weathered edge instead of a knife edge). */
export const smoothSubtract = (a, b, k) => smax(a, -b, k);

// ---------------------------------------------------------------------------
// Primitives — all take a scalar point (x,y,z) for speed in tight loops.
// Rotation is about Y only (yaw) which covers rocks, slabs and decks.
// ---------------------------------------------------------------------------

export function sdSphere(x, y, z, cx, cy, cz, r) {
  const dx = x - cx, dy = y - cy, dz = z - cz;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
}

/** Ellipsoid (Inigo Quilez' approximation). radii = (rx, ry, rz). */
export function sdEllipsoid(x, y, z, cx, cy, cz, rx, ry, rz, rotY = 0) {
  let px = x - cx, py = y - cy, pz = z - cz;
  if (rotY) {
    const c = Math.cos(rotY), s = Math.sin(rotY);
    const qx = c * px - s * pz, qz = s * px + c * pz;
    px = qx; pz = qz;
  }
  const ax = px / rx, ay = py / ry, az = pz / rz;
  const k0 = Math.sqrt(ax * ax + ay * ay + az * az);
  if (k0 < 1e-9) return -Math.min(rx, ry, rz);
  const bx = px / (rx * rx), by = py / (ry * ry), bz = pz / (rz * rz);
  const k1 = Math.sqrt(bx * bx + by * by + bz * bz);
  return (k0 * (k0 - 1)) / k1;
}

/** Rounded box, half-extents (hx, hy, hz) plus corner radius r. */
export function sdRoundBox(x, y, z, cx, cy, cz, hx, hy, hz, r = 0.3, rotY = 0) {
  let px = Math.abs(x - cx), py = Math.abs(y - cy), pz = Math.abs(z - cz);
  if (rotY) {
    // yaw around centre BEFORE abs-folding: rotate the offset, not the abs values
    const ox = x - cx, oz = z - cz;
    const c = Math.cos(rotY), s = Math.sin(rotY);
    px = Math.abs(c * ox - s * oz); pz = Math.abs(s * ox + c * oz); py = Math.abs(y - cy);
  }
  const qx = px - (hx - r), qy = py - (hy - r), qz = pz - (hz - r);
  const ax = Math.max(qx, 0), ay = Math.max(qy, 0), az = Math.max(qz, 0);
  return Math.sqrt(ax * ax + ay * ay + az * az) + Math.min(Math.max(qx, Math.max(qy, qz)), 0) - r;
}

/**
 * Tapered capsule between points A (radius ra) and B (radius rb).
 * The workhorse for spline tubes, stalactites (rb≈0), icicles and columns.
 */
export function sdCapsule(x, y, z, ax, ay, az, ra, bx, by, bz, rb) {
  const pax = x - ax, pay = y - ay, paz = z - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const ba2 = bax * bax + bay * bay + baz * baz;
  let t = ba2 > 0 ? (pax * bax + pay * bay + paz * baz) / ba2 : 0;
  t = clamp(t, 0, 1);
  const dx = pax - bax * t, dy = pay - bay * t, dz = paz - baz * t;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - lerp(ra, rb, t);
}

/** A deformed rock: ellipsoid displaced by noise. seed varies the lump pattern. */
export function sdRock(x, y, z, cx, cy, cz, rx, ry, rz, rotY, seed, lump = 0.22) {
  let d = sdEllipsoid(x, y, z, cx, cy, cz, rx, ry, rz, rotY);
  // Only pay for noise near the surface band, where it changes the silhouette.
  if (d > -Math.max(rx, ry, rz) * 0.9 && d < 2.5) {
    const n = fbm3(x * 0.55 + seed * 13.7, y * 0.55 + seed * 7.1, z * 0.55 - seed * 3.3, 3) - 0.5;
    d += n * 2 * lump * Math.min(rx, ry, rz);
  }
  return d;
}

// ---------------------------------------------------------------------------
// Splines → sampled polylines (arrays of [x,y,z,t])
// ---------------------------------------------------------------------------

/** Catmull-Rom spline through control points [[x,y,z],...], sampled evenly in t. */
export function catmullRom(points, samplesPerSeg = 8) {
  const out = [];
  const n = points.length;
  const totalSegs = n - 1;
  const get = (i) => points[clamp(i, 0, n - 1)];
  for (let s = 0; s < totalSegs; s++) {
    const p0 = get(s - 1), p1 = get(s), p2 = get(s + 1), p3 = get(s + 2);
    for (let i = 0; i < samplesPerSeg; i++) {
      const t = i / samplesPerSeg, t2 = t * t, t3 = t2 * t;
      const pt = [0, 0, 0];
      for (let a = 0; a < 3; a++) {
        pt[a] = 0.5 * ((2 * p1[a]) + (-p0[a] + p2[a]) * t +
          (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t2 +
          (-p0[a] + 3 * p1[a] - 3 * p2[a] + p3[a]) * t3);
      }
      out.push([pt[0], pt[1], pt[2], (s + t) / totalSegs]);
    }
  }
  const last = points[n - 1];
  out.push([last[0], last[1], last[2], 1]);
  return out;
}

/** Distance from (x,z) to a polyline of [x,y,z,t] samples (2D, ignores y). */
export function distToPolylineXZ(x, z, samples) {
  let best = Infinity;
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i], b = samples[i + 1];
    const abx = b[0] - a[0], abz = b[2] - a[2];
    const apx = x - a[0], apz = z - a[2];
    const l2 = abx * abx + abz * abz;
    const t = l2 > 0 ? clamp((apx * abx + apz * abz) / l2, 0, 1) : 0;
    const dx = apx - abx * t, dz = apz - abz * t;
    const d2 = dx * dx + dz * dz;
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}

/** Nearest sample by z (for splines that run roughly along +Z, like our canyon). */
export function nearestSampleByZ(samples, z) {
  let best = samples[0], bd = Infinity;
  for (const s of samples) {
    const d = Math.abs(s[2] - z);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

/** Interpolate a keyframe profile: keys = [[t, value], ...] sorted by t. */
export function profileAt(keys, t) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const [t0, v0] = keys[i - 1], [t1, v1] = keys[i];
      return lerp(v0, v1, smoothstep(t0, t1, t));
    }
  }
  return keys[keys.length - 1][1];
}
