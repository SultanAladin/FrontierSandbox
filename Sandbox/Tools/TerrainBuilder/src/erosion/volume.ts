/** Operations on the SDF voxel volume: heights in and out, 3D particle erosion, cave formations, mountain. */
import { makeRandom } from "./heightfield";
import { bedOffset, hardnessAt, type ErosionParams, type MountainParams } from "./types";

export const BAND = 2.5;

export interface Vol {
  D: Float32Array;
  G: Float32Array;
  nx: number;
  ny: number;
  nz: number;
  min: [number, number, number];
  vox: [number, number, number];
}

const clampBand = (v: number) => (v > BAND ? BAND : v < -BAND ? -BAND : v);

/** bilinear lookup in a w x h grid, coordinates in cells (centres at +0.5) */
export function bilinear(a: ArrayLike<number>, w: number, h: number, x: number, y: number): number {
  const cx = Math.max(0, Math.min(w - 1.001, x - 0.5));
  const cy = Math.max(0, Math.min(h - 1.001, y - 0.5));
  const ix = cx | 0,
    iy = cy | 0,
    u = cx - ix,
    v = cy - iy,
    i = iy * w + ix;
  return (a[i] * (1 - u) + a[i + 1] * u) * (1 - v) + (a[i + w] * (1 - u) + a[i + w + 1] * u) * v;
}

/** Height of the outdoor surface (top) or the lowest floor, per voxel column, in metres. */
export function columnHeights(v: Vol, mode: "top" | "floor"): Float32Array {
  const { D, nx, ny, nz, min, vox } = v;
  const out = new Float32Array(nx * nz);
  const y = (j: number) => min[1] + (j + 0.5) * vox[1];
  const start = Math.min(ny - 2, Math.max(0, Math.round(1.5 / vox[1])));
  for (let z = 0; z < nz; z++)
    for (let x = 0; x < nx; x++) {
      const at = (j: number) => D[(z * ny + j) * nx + x];
      let h = min[1];
      if (mode === "floor" && at(start) < 0) {
        h = min[1] + ny * vox[1];
        for (let j = start + 1; j < ny; j++) {
          const d = at(j);
          if (d >= 0) {
            const p = at(j - 1);
            h = y(j - 1) + vox[1] * (-p / Math.max(d - p, 1e-5));
            break;
          }
        }
      } else {
        for (let j = mode === "top" ? ny - 1 : start; j >= 0; j--) {
          const d = at(j);
          if (d < 0) {
            const up = j < ny - 1 ? at(j + 1) : BAND;
            h = y(j) + vox[1] * Math.min(1, -d / Math.max(up - d, 1e-5));
            break;
          }
        }
      }
      out[z * nx + x] = h;
    }
  return out;
}

/** Move the surface of every column by `delta` metres (negative = erosion, positive = deposit). */
export function applyDelta(v: Vol, h0: Float32Array, delta: Float32Array) {
  const { D, G, nx, ny, nz, min, vox } = v;
  const h1 = new Float32Array(nx * nz);
  for (let i = 0; i < h1.length; i++) h1[i] = h0[i] + delta[i];
  const row = (h: number) => Math.round((h - min[1]) / vox[1] - 0.5);
  for (let z = 0; z < nz; z++)
    for (let x = 0; x < nx; x++) {
      const c = z * nx + x;
      const d = delta[c];
      if (Math.abs(d) < 0.015) continue;
      const gx = (h1[c + (x < nx - 1 ? 1 : 0)] - h1[c - (x > 0 ? 1 : 0)]) / (2 * vox[0]);
      const gz = (h1[c + (z < nz - 1 ? nx : 0)] - h1[c - (z > 0 ? nx : 0)]) / (2 * vox[2]);
      const k = 1 / Math.sqrt(1 + Math.min(12, gx * gx + gz * gz));
      const lo = Math.max(0, row(Math.min(h0[c], h1[c]) - 1.6));
      const hi = Math.min(ny - 1, row(Math.max(h0[c], h1[c]) + (d < 0 ? 0.4 : 1.6)));
      for (let j = lo; j <= hi; j++) {
        const py = min[1] + (j + 0.5) * vox[1];
        const q = (z * ny + j) * nx + x;
        const plane = (py - h1[c]) * k;
        if (d < 0) {
          if (plane > D[q]) D[q] = clampBand(plane);
        } else {
          const fill = Math.max(plane, h0[c] - 0.7 - py);
          if (fill < D[q]) {
            D[q] = clampBand(fill);
            if (fill < 0.4) G[q] = Math.max(G[q], 0);
          }
        }
      }
    }
}

function sample(v: Vol, x: number, y: number, z: number): number {
  // voxel coordinates
  const { D, nx, ny, nz } = v;
  const ix = Math.max(0, Math.min(nx - 2, x | 0)),
    iy = Math.max(0, Math.min(ny - 2, y | 0)),
    iz = Math.max(0, Math.min(nz - 2, z | 0));
  const u = Math.max(0, Math.min(1, x - ix)),
    s = Math.max(0, Math.min(1, y - iy)),
    t = Math.max(0, Math.min(1, z - iz));
  const i = (iz * ny + iy) * nx + ix,
    r = nx,
    p = nx * ny;
  const a = D[i] + (D[i + 1] - D[i]) * u,
    b = D[i + r] + (D[i + r + 1] - D[i + r]) * u,
    c = D[i + p] + (D[i + p + 1] - D[i + p]) * u,
    d = D[i + p + r] + (D[i + p + r + 1] - D[i + p + r]) * u;
  const e = a + (b - a) * s,
    f = c + (d - c) * s;
  return e + (f - e) * t;
}

/**
 * True 3D particle erosion: drops land anywhere on the SDF, cling to walls, run down them,
 * drip off overhangs and scratch flutes and gullies that a height field cannot express.
 */
export function wallErosion(v: Vol, p: ErosionParams, wear: (x: number, z: number, amount: number) => void) {
  const count = Math.round(p.wallDrops * 1000);
  if (count <= 0) return;
  const { D, nx, ny, nz, min, vox } = v;
  const rand = makeRandom(p.seed * 91 + 7);
  const R = Math.max(1, p.wallRadius / vox[0]);
  const Ri = Math.ceil(R);
  for (let n = 0; n < count; n++) {
    let x = 2 + rand() * (nx - 5),
      y = rand() * (ny - 3),
      z = 2 + rand() * (nz - 5);
    let d = sample(v, x, y, z);
    if (d < 0) continue;
    for (let i = 0; i < 60 && d > 0.15 && y > 1; i++) {
      y -= Math.max(d * 0.8, vox[1] * 0.5) / vox[1];
      d = sample(v, x, y, z);
    }
    if (d > 0.4) continue;
    let vx = 0,
      vy = -0.4,
      vz = 0,
      carried = 0;
    const streak = rand();
    for (let life = 0; life < 70; life++) {
      let gx = sample(v, x + 1, y, z) - sample(v, x - 1, y, z);
      let gy = sample(v, x, y + 1, z) - sample(v, x, y - 1, z);
      let gz = sample(v, x, y, z + 1) - sample(v, x, y, z - 1);
      const gl = Math.hypot(gx, gy, gz) || 1;
      gx /= gl;
      gy /= gl;
      gz /= gl;
      if (gy < -0.45) {
        // drips off an overhang and falls to whatever lies below
        d = 1;
        for (let i = 0; i < 40 && y > 1; i++) {
          y -= Math.max(d * 0.8, vox[1] * 0.6) / vox[1];
          d = sample(v, x, y, z);
          if (d < 0.15) break;
        }
        if (d > 0.15) break;
        continue;
      }
      // gravity projected onto the tangent plane
      vx = vx * 0.65 + gx * gy * 0.7 + (rand() - 0.5) * 0.08;
      vy = vy * 0.65 - (1 - gy * gy) * 0.7;
      vz = vz * 0.65 + gz * gy * 0.7 + (rand() - 0.5) * 0.08;
      const speed = Math.hypot(vx, vy, vz);
      if (speed < 0.12) break;
      x += (vx / speed) * 0.9;
      y += (vy / speed) * 0.9;
      z += (vz / speed) * 0.9;
      if (x < 2 || y < 2 || z < 2 || x > nx - 3 || y > ny - 3 || z > nz - 3) break;
      d = sample(v, x, y, z);
      x -= (gx * d) / vox[0];
      y -= (gy * d) / vox[1];
      z -= (gz * d) / vox[2];
      if (gy > 0.82) {
        // settles out on flat ground
        if (carried > 0.05 && gy > 0.93) break;
        continue;
      }
      const wy = min[1] + (y + 0.5) * vox[1];
      const wx = min[0] + (x + 0.5) * vox[0];
      const wz = min[2] + (z + 0.5) * vox[2];
      const soft = 1 - p.hardness * hardnessAt(wy, bedOffset(wx, wz), p.layer);
      const rate = 0.035 * soft * Math.min(1, speed) * (0.4 + 1.2 * streak);
      const cx = Math.round(x),
        cy = Math.round(y),
        cz = Math.round(z);
      for (let c = -Ri; c <= Ri; c++)
        for (let b = -Ri; b <= Ri; b++)
          for (let a = -Ri; a <= Ri; a++) {
            const k = 1 - Math.hypot(cx + a - x, cy + b - y, cz + c - z) / R;
            if (k <= 0) continue;
            const ix = cx + a,
              iy = cy + b,
              iz = cz + c;
            if (ix < 0 || iy < 0 || iz < 0 || ix >= nx || iy >= ny || iz >= nz) continue;
            const q = (iz * ny + iy) * nx + ix;
            if (D[q] > -1.5 && D[q] < 1.5) D[q] += rate * k;
          }
      carried += rate;
      wear(wx, wz, rate * 0.15);
    }
  }
}

/** Differential weathering: on steep faces hard beds stand proud and soft beds recede. */
export function bedrockLedges(v: Vol, p: ErosionParams, amount = 1) {
  if (p.hardness <= 0) return;
  const { D, nx, ny, nz, min, vox } = v;
  const src = D.slice();
  const r = nx,
    s = nx * ny;
  for (let z = 1; z < nz - 1; z++) {
    const wz = min[2] + (z + 0.5) * vox[2];
    for (let x = 1; x < nx - 1; x++) {
      const off = bedOffset(min[0] + (x + 0.5) * vox[0], wz);
      for (let y = 1; y < ny - 1; y++) {
        const i = (z * ny + y) * nx + x;
        const d = src[i];
        if (d > 0.9 || d < -0.9) continue;
        const gx = src[i + 1] - src[i - 1],
          gy = src[i + r] - src[i - r],
          gz = src[i + s] - src[i - s];
        const l2 = gx * gx + gy * gy + gz * gz;
        if (l2 < 1e-6) continue;
        const steep = 1 - (gy * gy) / l2;
        if (steep < 0.35) continue;
        const py = min[1] + (y + 0.5) * vox[1];
        // blend neighbouring beds to avoid stair-step aliasing
        const hard = (hardnessAt(py - 0.22, off, p.layer) + hardnessAt(py, off, p.layer) * 2 + hardnessAt(py + 0.22, off, p.layer)) / 4;
        D[i] = d + (0.48 - hard) * 0.55 * amount * p.hardness * Math.min(1, (steep - 0.35) * 2.2);
      }
    }
  }
}

/* --------------------------------------------------------- cave formations */

function stamp(v: Vol, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, fn: (dx: number, dy: number, dz: number) => number) {
  const { D, G, nx, ny, nz, min, vox } = v;
  const lo = [cx - rx, cy - ry, cz - rz].map((c, a) => Math.max(0, Math.floor((c - min[a]) / vox[a] - 1.5)));
  const hi = [cx + rx, cy + ry, cz + rz].map((c, a) => Math.min([nx, ny, nz][a] - 1, Math.ceil((c - min[a]) / vox[a] + 1.5)));
  for (let z = lo[2]; z <= hi[2]; z++)
    for (let y = lo[1]; y <= hi[1]; y++)
      for (let x = lo[0]; x <= hi[0]; x++) {
        const d = fn(min[0] + (x + 0.5) * vox[0] - cx, min[1] + (y + 0.5) * vox[1] - cy, min[2] + (z + 0.5) * vox[2] - cz);
        const q = (z * ny + y) * nx + x;
        if (d < D[q]) {
          D[q] = clampBand(d);
          if (d < 0.3) G[q] = 0;
        }
      }
}

/** Stalactites, stalagmites, columns and fallen breakdown blocks, placed on the real roof and floor. */
export function formations(v: Vol, p: ErosionParams, style: number, keepOut: [number, number, number][]) {
  if (p.formations <= 0) return;
  const { D, nx, ny, nz, min, vox } = v;
  const rand = makeRandom(p.seed * 31 + 5);
  const size = [nx * vox[0], ny * vox[1], nz * vox[2]];
  const target = Math.round((style === 2 ? 60 : 300) * p.formations);
  const blocked = (x: number, z: number) => keepOut.some((k) => Math.hypot(k[0] - x, k[2] - z) < 3.2);
  let made = 0;
  for (let tries = 0; tries < target * 12 && made < target; tries++) {
    const x = min[0] + 2 + rand() * (size[0] - 4),
      z = min[2] + 2 + rand() * (size[2] - 4);
    // dripstone grows in clusters along seepage lines
    if (Math.sin(x * 0.55 + 2 * Math.sin(z * 0.21)) * Math.sin(z * 0.47 + Math.sin(x * 0.33)) < rand() * 0.6 - 0.35) continue;
    if (blocked(x, z)) continue;
    const ix = Math.floor((x - min[0]) / vox[0]),
      iz = Math.floor((z - min[2]) / vox[2]);
    const at = (j: number) => D[(iz * ny + j) * nx + ix];
    // first floor, then the roof above it
    let floor = -1,
      roof = -1;
    for (let j = 1; j < ny - 1; j++) {
      if (floor < 0) {
        if (at(j - 1) < 0 && at(j) >= 0) floor = j;
      } else if (at(j) < 0) {
        roof = j;
        break;
      }
    }
    if (floor < 0 || roof < 0) continue;
    const fy = min[1] + floor * vox[1],
      ry = min[1] + roof * vox[1] + vox[1] * 0.5;
    const gap = ry - fy;
    if (gap < 2.8) continue;
    made++;
    const len = Math.min(gap * 0.55, 0.5 + rand() ** 2.5 * 4.2);
    const rad = 0.16 + len * (0.07 + rand() * 0.08);
    const seed = rand() * 6.28;
    const cone = (length: number, base: number, dir: number, dx: number, dy: number, dz: number) => {
      const t = Math.max(-0.25, Math.min(1, (dir * dy) / length));
      const r = base * (1 - 0.88 * Math.max(0, t) ** 0.8) * (1 + 0.16 * Math.sin(dy * 7 + seed) + 0.1 * Math.sin(Math.atan2(dz, dx) * 5 + seed));
      const rr = Math.hypot(dx, dz) - r;
      const over = Math.max(dir * dy - length, -dir * dy - 0.7);
      return Math.max(rr * 0.8, over);
    };
    stamp(v, x, ry, z, rad * 1.5, len + 0.8, rad * 1.5, (dx, dy, dz) => cone(len, rad, -1, dx, dy, dz));
    if (rand() < 0.55) {
      const h = Math.min(gap * 0.4, len * (0.4 + rand() * 0.6));
      stamp(v, x, fy, z, rad * 2, h + 0.8, rad * 2, (dx, dy, dz) => cone(h, rad * 1.35, 1, dx, dy, dz));
    } else if (rand() < 0.3) {
      // breakdown: an angular block fallen from the roof
      const s = 0.35 + rand() ** 2 * 1.3;
      const bx = x + (rand() - 0.5) * 2,
        bz = z + (rand() - 0.5) * 2;
      if (blocked(bx, bz)) continue;
      const planes = Array.from({ length: 10 }, () => {
        const u = rand() * 2 - 1,
          a = rand() * 6.283,
          q = Math.sqrt(1 - u * u);
        return [q * Math.cos(a), u, q * Math.sin(a), s * (0.55 + rand() * 0.35)];
      });
      stamp(v, bx, fy + s * 0.25, bz, s * 1.4, s, s * 1.4, (dx, dy, dz) => {
        let d = Math.hypot(dx, dy * 1.4, dz) - s * 1.15;
        for (const q of planes) d = Math.max(d, dx * q[0] + dy * q[1] + dz * q[2] - q[3]);
        return d;
      });
    }
  }
}

/* ---------------------------------------------------------------- mountain */

function noise2(seed: number) {
  const perm = new Uint8Array(512);
  const rand = makeRandom(seed + 101);
  const val = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    perm[i] = i;
    val[i] = rand() * 2 - 1;
  }
  for (let i = 255; i > 0; i--) {
    const j = (rand() * (i + 1)) | 0;
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];
  const grad = Array.from({ length: 256 }, () => {
    const a = rand() * 6.283;
    return [Math.cos(a), Math.sin(a)];
  });
  return (x: number, y: number) => {
    const ix = Math.floor(x),
      iy = Math.floor(y),
      fx = x - ix,
      fy = y - iy;
    const dot = (a: number, b: number) => {
      const g = grad[perm[perm[(ix + a) & 255] + ((iy + b) & 255)]];
      return g[0] * (fx - a) + g[1] * (fy - b);
    };
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10),
      v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = dot(0, 0) + (dot(1, 0) - dot(0, 0)) * u,
      b = dot(0, 1) + (dot(1, 1) - dot(0, 1)) * u;
    return (a + (b - a) * v) * 1.5;
  };
}

/** Build a ridged, warped mountain massif directly as an SDF volume. */
export function buildMountain(v: Vol, m: MountainParams) {
  const { D, G, nx, ny, nz, min, vox } = v;
  const n = noise2(m.seed);
  const rand = makeRandom(m.seed + 3);
  const peaks = Array.from({ length: Math.round(m.peaks) }, (_, i) =>
    i === 0 ? [-4 + rand() * 8, -8 + rand() * 8, 1, 40] : [(rand() - 0.5) * 52, (rand() - 0.5) * 52, 0.5 + rand() * 0.35, 20 + rand() * 10],
  );
  // hollows left by ancient ice, which collect lakes
  const basins = [
    [-23, 23, 14, 4],
    [27, 17, 11, 3.5],
    [12, -31, 10, 3],
  ];
  const H = new Float32Array(nx * nz);
  for (let z = 0; z < nz; z++)
    for (let x = 0; x < nx; x++) {
      const px = min[0] + (x + 0.5) * vox[0],
        pz = min[2] + (z + 0.5) * vox[2];
      const wx = px + (n(px * 0.035, pz * 0.035) * 9 + n(px * 0.1, pz * 0.1) * 3) * m.warp,
        wz = pz + (n(px * 0.035 + 31, pz * 0.035 + 7) * 9 + n(px * 0.1 + 5, pz * 0.1 + 11) * 3) * m.warp;
      let cone = 0;
      for (const [cx, cz, h, r] of peaks) {
        const t = Math.max(0, 1 - Math.hypot(wx - cx, wz - cz) / r);
        const c = h * (Math.pow(t, 1.3) * 0.75 + t * t * (3 - 2 * t) * 0.25);
        cone = Math.max(cone, c) + Math.min(cone, c) * 0.18;
      }
      let ridge = 0,
        amp = 0.55,
        f = 0.055,
        weight = 1,
        fbm = 0;
      for (let o = 0; o < 6; o++) {
        const s = n(wx * f + o * 17, wz * f - o * 9);
        let r = 1 - Math.abs(s);
        r *= r * weight;
        weight = Math.min(1, r * 2);
        ridge += r * amp;
        fbm += s * amp;
        amp *= 0.48;
        f *= 2.07;
      }
      const edge = Math.min(1, Math.max(0, (47 - Math.max(Math.abs(px), Math.abs(pz))) / 10));
      const mass = cone * (1 - m.ridge * 0.55 + m.ridge * ridge * 0.9);
      const foot = 1.4 + n(px * 0.05 + 3, pz * 0.05) * 2.2 + fbm * 1.6;
      let basin = 0;
      for (const [bx, bz, r, depth] of basins) {
        const t = Math.max(0, 1 - Math.hypot(px + (wx - px) * 0.5 - bx, pz + (wz - pz) * 0.5 - bz) / r);
        basin = Math.max(basin, depth * t * t * (3 - 2 * t));
      }
      H[z * nx + x] = foot + mass * m.height * edge - basin;
    }
  for (let z = 0; z < nz; z++)
    for (let x = 0; x < nx; x++) {
      const c = z * nx + x;
      const gx = (H[c + (x < nx - 1 ? 1 : 0)] - H[c - (x > 0 ? 1 : 0)]) / (2 * vox[0]);
      const gz = (H[c + (z < nz - 1 ? nx : 0)] - H[c - (z > 0 ? nx : 0)]) / (2 * vox[2]);
      const k = 1 / Math.sqrt(1 + gx * gx + gz * gz);
      const top = Math.min(H[c], min[1] + ny * vox[1] - 1.5);
      for (let y = 0; y < ny; y++) {
        const q = (z * ny + y) * nx + x;
        D[q] = clampBand((min[1] + (y + 0.5) * vox[1] - top) * k);
        G[q] = 0;
      }
    }
}

/* ----------------------------------------------------------------- cleanup */

/** Rock that is no longer attached to the ground (left over by noise and erosion) is removed. */
export function removeFloaters(v: Vol) {
  const { D, nx, ny, nz } = v;
  const n = D.length;
  const seen = new Uint8Array(n);
  const stack = new Int32Array(n);
  let top = 0;
  const visit = (i: number) => {
    if (!seen[i] && D[i] < 0) {
      seen[i] = 1;
      stack[top++] = i;
    }
  };
  for (let z = 0; z < nz; z++) for (let y = 0; y < Math.min(ny, 8); y++) for (let x = 0; x < nx; x++) visit((z * ny + y) * nx + x);
  const slab = nx * ny;
  while (top) {
    const i = stack[--top];
    const x = i % nx,
      y = ((i / nx) | 0) % ny,
      z = (i / slab) | 0;
    if (x > 0) visit(i - 1);
    if (x < nx - 1) visit(i + 1);
    if (y > 0) visit(i - nx);
    if (y < ny - 1) visit(i + nx);
    if (z > 0) visit(i - slab);
    if (z < nz - 1) visit(i + slab);
  }
  for (let i = 0; i < n; i++) if (D[i] < 0 && !seen[i]) D[i] = 0.25;
}
