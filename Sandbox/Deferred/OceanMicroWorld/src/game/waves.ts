import { G, rng, gust, clamp } from "./util";

/** Non-commensurate patch sizes so the combined field never visibly repeats. */
export const PATCH = [613, 137, 29.3];
const CUT = [0, (6 * Math.PI * 2) / 137, (6 * Math.PI * 2) / 29.3, 40];
export const CHOP = 0.95;
export const N_GPU = 256;
const N_CPU = 64;

const WIND = 10.5;
const FETCH = 55000;
export const WIND_DIR = { x: 0.45, z: -0.893 };

function spread(theta: number, s: number) {
  const c = Math.cos(theta / 2);
  return (Math.sqrt((s + 0.25) / Math.PI) / 2) * Math.pow(c * c, s);
}

function spectrumK(kx: number, kz: number) {
  const k = Math.hypot(kx, kz);
  const w = Math.sqrt(G * k);
  const theta = Math.atan2(kz, kx);
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  // JONSWAP wind sea
  const alpha = 0.076 * Math.pow((WIND * WIND) / (FETCH * G), 0.22);
  const wp = 22 * Math.pow((G * G) / (WIND * FETCH), 1 / 3);
  const sig = w <= wp ? 0.07 : 0.09;
  const r = Math.exp(-((w - wp) ** 2) / (2 * sig * sig * wp * wp));
  const S = ((alpha * G * G) / w ** 5) * Math.exp(-1.25 * (wp / w) ** 4) * Math.pow(3.3, r);
  const s = clamp(10 * Math.pow(w / wp, w < wp ? 4 : -2), 1.2, 12);
  const windT = wrap(theta - Math.atan2(WIND_DIR.z, WIND_DIR.x));
  let E = S * spread(windT, s);
  // Distant swell from another direction (breaks up regularity)
  const wps = (Math.PI * 2) / 8.6;
  const sw = 0.052 / (0.07 * Math.sqrt(2 * Math.PI)) * Math.exp(-((w - wps) ** 2) / (2 * 0.07 * 0.07));
  E += sw * spread(wrap(theta - Math.atan2(-0.35, -0.94)), 24);
  const short = Math.exp(-k * k * 0.0004);
  return (E * (G / (2 * w)) * short) / k;
}

export interface Cascade {
  L: number;
  h0: Float32Array; // N_GPU^2 * 4 : h0(k), h0(-k)
}

export function buildCascades(): Cascade[] {
  return PATCH.map((L, c) => {
    const r = rng(9001 + c * 77);
    const N = N_GPU;
    const h = new Float32Array(N * N * 2);
    const dk = (Math.PI * 2) / L;
    // iterate by wavenumber so the CPU subset gets identical values
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const u1 = Math.max(r(), 1e-7), u2 = r();
        const m = Math.sqrt(-2 * Math.log(u1));
        const nx = x < N / 2 ? x : x - N;
        const nz = y < N / 2 ? y : y - N;
        const kx = nx * dk, kz = nz * dk;
        const k = Math.hypot(kx, kz);
        if (k < 1e-6 || k < CUT[c] || k >= CUT[c + 1] || x === N / 2 || y === N / 2) continue;
        const a = Math.sqrt(spectrumK(kx, kz) * dk * dk) * 0.57;
        h[(y * N + x) * 2] = m * Math.cos(2 * Math.PI * u2) * a;
        h[(y * N + x) * 2 + 1] = m * Math.sin(2 * Math.PI * u2) * a;
      }
    }
    const h0 = new Float32Array(N * N * 4);
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const i = (y * N + x) * 4;
        const j = (((N - y) % N) * N + ((N - x) % N)) * 2;
        h0[i] = h[(y * N + x) * 2];
        h0[i + 1] = h[(y * N + x) * 2 + 1];
        h0[i + 2] = h[j];
        h0[i + 3] = h[j + 1];
      }
    return { L, h0 };
  });
}

/* ---------------- CPU FFT (physics copy of the two energetic cascades) ---------------- */
const tw = new Float32Array(N_CPU);
for (let i = 0; i < N_CPU / 2; i++) {
  tw[i * 2] = Math.cos((2 * Math.PI * i) / N_CPU);
  tw[i * 2 + 1] = Math.sin((2 * Math.PI * i) / N_CPU);
}
const rev = new Uint16Array(N_CPU);
for (let i = 0; i < N_CPU; i++) {
  let r = 0;
  for (let b = 0; b < 6; b++) r |= ((i >> b) & 1) << (5 - b);
  rev[i] = r;
}

function fft1(d: Float32Array, off: number, stride: number) {
  for (let i = 0; i < N_CPU; i++) {
    const j = rev[i];
    if (j > i) {
      const a = off + i * stride, b = off + j * stride;
      let t = d[a]; d[a] = d[b]; d[b] = t;
      t = d[a + 1]; d[a + 1] = d[b + 1]; d[b + 1] = t;
    }
  }
  for (let len = 2; len <= N_CPU; len <<= 1) {
    const half = len >> 1, step = N_CPU / len;
    for (let i = 0; i < N_CPU; i += len)
      for (let j = 0; j < half; j++) {
        const wr = tw[j * step * 2], wi = tw[j * step * 2 + 1];
        const a = off + (i + j) * stride, b = a + half * stride;
        const br = d[b] * wr - d[b + 1] * wi, bi = d[b] * wi + d[b + 1] * wr;
        d[b] = d[a] - br; d[b + 1] = d[a + 1] - bi;
        d[a] += br; d[a + 1] += bi;
      }
  }
}

function fft2(d: Float32Array) {
  for (let y = 0; y < N_CPU; y++) fft1(d, y * N_CPU * 2, 2);
  for (let x = 0; x < N_CPU; x++) fft1(d, x * 2, N_CPU * 2);
}

export class CpuOcean {
  private h0: Float32Array[] = [];
  private om: Float32Array[] = [];
  private H = [new Float32Array(N_CPU * N_CPU * 2), new Float32Array(N_CPU * N_CPU * 2)];
  private D = [new Float32Array(N_CPU * N_CPU * 2), new Float32Array(N_CPU * N_CPU * 2)];
  private prevH = [new Float32Array(N_CPU * N_CPU), new Float32Array(N_CPU * N_CPU)];
  private vy = [new Float32Array(N_CPU * N_CPU), new Float32Array(N_CPU * N_CPU)];
  private lastT = -1;

  constructor(cascades: Cascade[]) {
    for (let c = 0; c < 2; c++) {
      const h = new Float32Array(N_CPU * N_CPU * 4);
      const om = new Float32Array(N_CPU * N_CPU);
      const dk = (Math.PI * 2) / PATCH[c];
      for (let y = 0; y < N_CPU; y++)
        for (let x = 0; x < N_CPU; x++) {
          const nx = x < N_CPU / 2 ? x : x - N_CPU;
          const nz = y < N_CPU / 2 ? y : y - N_CPU;
          const gx = (nx + N_GPU) % N_GPU, gz = (nz + N_GPU) % N_GPU;
          for (let q = 0; q < 4; q++) h[(y * N_CPU + x) * 4 + q] = cascades[c].h0[(gz * N_GPU + gx) * 4 + q];
          om[y * N_CPU + x] = Math.sqrt(G * Math.hypot(nx, nz) * dk);
        }
      this.h0.push(h);
      this.om.push(om);
    }
  }

  update(t: number) {
    const dt = this.lastT < 0 ? 0 : t - this.lastT;
    this.lastT = t;
    for (let c = 0; c < 2; c++) {
      const h0 = this.h0[c], om = this.om[c], H = this.H[c], D = this.D[c];
      const dk = (Math.PI * 2) / PATCH[c];
      for (let y = 0; y < N_CPU; y++)
        for (let x = 0; x < N_CPU; x++) {
          const i = y * N_CPU + x;
          const nx = x < N_CPU / 2 ? x : x - N_CPU;
          const nz = y < N_CPU / 2 ? y : y - N_CPU;
          const w = om[i] * t;
          const cs = Math.cos(w), sn = Math.sin(w);
          const ar = h0[i * 4], ai = h0[i * 4 + 1], br = h0[i * 4 + 2], bi = -h0[i * 4 + 3];
          // h0 e^{-iwt} + conj(h0(-k)) e^{iwt}
          const hr = ar * cs + ai * sn + br * cs - bi * sn;
          const hi = ai * cs - ar * sn + bi * cs + br * sn;
          H[i * 2] = hr;
          H[i * 2 + 1] = hi;
          const k = Math.hypot(nx, nz) * dk;
          const ux = k > 0 ? (nx * dk) / k : 0, uz = k > 0 ? (nz * dk) / k : 0;
          // Dx + i Dz, with D = i k/|k| h
          const dxr = -ux * hi, dxi = ux * hr, dzr = -uz * hi, dzi = uz * hr;
          D[i * 2] = dxr - dzi;
          D[i * 2 + 1] = dxi + dzr;
        }
      fft2(H);
      fft2(D);
      const p = this.prevH[c], v = this.vy[c];
      for (let i = 0; i < N_CPU * N_CPU; i++) {
        const h = H[i * 2];
        v[i] = dt > 0 && dt < 0.2 ? (h - p[i]) / dt : 0;
        p[i] = h;
      }
    }
  }

  private s0 = 0; private s1 = 0; private s2 = 0;
  private fetch(c: number, x: number, z: number) {
    const s = N_CPU / PATCH[c];
    let u = x * s, v = z * s;
    const ix = Math.floor(u), iz = Math.floor(v);
    u -= ix; v -= iz;
    const x0 = ix & 63, x1 = (ix + 1) & 63, z0 = (iz & 63) * N_CPU, z1 = ((iz + 1) & 63) * N_CPU;
    const a = z0 + x0, b = z0 + x1, cc = z1 + x0, d = z1 + x1;
    const w0 = (1 - u) * (1 - v), w1 = u * (1 - v), w2 = (1 - u) * v, w3 = u * v;
    const H = this.H[c], D = this.D[c];
    const g = gust(c, x, z);
    this.s0 += (H[a * 2] * w0 + H[b * 2] * w1 + H[cc * 2] * w2 + H[d * 2] * w3) * g;
    this.s1 += (D[a * 2] * w0 + D[b * 2] * w1 + D[cc * 2] * w2 + D[d * 2] * w3) * g * CHOP;
    this.s2 += (D[a * 2 + 1] * w0 + D[b * 2 + 1] * w1 + D[cc * 2 + 1] * w2 + D[d * 2 + 1] * w3) * g * CHOP;
  }

  /** Surface height at a world position (inverts the horizontal choppy displacement). */
  height(x: number, z: number, iter = 3) {
    let px = x, pz = z;
    for (let i = 0; i < iter; i++) {
      this.s0 = this.s1 = this.s2 = 0;
      this.fetch(0, px, pz);
      this.fetch(1, px, pz);
      px = x - this.s1;
      pz = z - this.s2;
    }
    this.s0 = this.s1 = this.s2 = 0;
    this.fetch(0, px, pz);
    this.fetch(1, px, pz);
    return this.s0;
  }

  verticalVelocity(x: number, z: number) {
    let r = 0;
    for (let c = 0; c < 2; c++) {
      const s = N_CPU / PATCH[c];
      const i = (Math.floor(z * s) & 63) * N_CPU + (Math.floor(x * s) & 63);
      r += this.vy[c][i];
    }
    return r;
  }
}

/* ---------------- Local interactive wake simulation (2.5D) + foam density ---------------- */
export const RN = 256;
export const RCELL = 0.6;

export class WakeSim {
  h = new Float32Array(RN * RN);
  prev = new Float32Array(RN * RN);
  foam = new Float32Array(RN * RN);
  data = new Float32Array(RN * RN * 4);
  ox = -(RN / 2) * RCELL;
  oz = -(RN / 2) * RCELL;
  private acc = 0;

  recenter(x: number, z: number) {
    const tx = Math.round(x / RCELL) - RN / 2, tz = Math.round(z / RCELL) - RN / 2;
    const cx = Math.round(this.ox / RCELL), cz = Math.round(this.oz / RCELL);
    const dx = tx - cx, dz = tz - cz;
    if (Math.abs(dx) < 12 && Math.abs(dz) < 12) return;
    for (const a of [this.h, this.prev, this.foam]) {
      if (Math.abs(dx) >= RN || Math.abs(dz) >= RN) a.fill(0);
      else {
        const copy = a.slice();
        a.fill(0);
        for (let y = 0; y < RN; y++) {
          const sy = y + dz;
          if (sy < 0 || sy >= RN) continue;
          const x0 = Math.max(0, -dx), x1 = Math.min(RN, RN - dx);
          a.set(copy.subarray(sy * RN + x0 + dx, sy * RN + x1 + dx), y * RN + x0);
        }
      }
    }
    this.ox = tx * RCELL;
    this.oz = tz * RCELL;
  }

  private splat(arr: Float32Array, x: number, z: number, radius: number, amount: number) {
    const gx = (x - this.ox) / RCELL, gz = (z - this.oz) / RCELL;
    const r = Math.max(radius / RCELL, 1);
    const x0 = Math.max(1, Math.floor(gx - r)), x1 = Math.min(RN - 2, Math.ceil(gx + r));
    const z0 = Math.max(1, Math.floor(gz - r)), z1 = Math.min(RN - 2, Math.ceil(gz + r));
    for (let j = z0; j <= z1; j++)
      for (let i = x0; i <= x1; i++) {
        const d = Math.hypot(i - gx, j - gz) / r;
        if (d < 1) arr[j * RN + i] += amount * (1 - d * d);
      }
  }
  push(x: number, z: number, radius: number, amount: number) {
    this.splat(this.h, x, z, radius, amount);
    this.splat(this.prev, x, z, radius, amount * 0.35);
  }
  addFoam(x: number, z: number, radius: number, amount: number) {
    this.splat(this.foam, x, z, radius, amount);
  }

  step(dt: number) {
    this.acc = Math.min(this.acc + dt, 0.1);
    const STEP = 1 / 60;
    while (this.acc >= STEP) {
      this.acc -= STEP;
      const c2 = ((5.2 * STEP) / RCELL) ** 2;
      const h = this.h, p = this.prev;
      for (let y = 1; y < RN - 1; y++) {
        const edge = Math.min(y, RN - 1 - y);
        for (let x = 1; x < RN - 1; x++) {
          const i = y * RN + x;
          const lap = h[i - 1] + h[i + 1] + h[i - RN] + h[i + RN] - 4 * h[i];
          const e = Math.min(edge, x, RN - 1 - x);
          const damp = e < 20 ? 0.9 + e * 0.0049 : 0.992;
          p[i] = (h[i] + (h[i] - p[i]) * damp + c2 * lap) * 0.999;
        }
      }
      this.h = p;
      this.prev = h;
      const f = this.foam;
      for (let i = 0; i < f.length; i++) f[i] = f[i] > 1.6 ? 1.6 : f[i] * 0.9967;
    }
  }

  height(x: number, z: number) {
    const gx = (x - this.ox) / RCELL, gz = (z - this.oz) / RCELL;
    const ix = Math.floor(gx), iz = Math.floor(gz);
    if (ix < 0 || iz < 0 || ix >= RN - 1 || iz >= RN - 1) return 0;
    const u = gx - ix, v = gz - iz, i = iz * RN + ix, h = this.h;
    return clamp(
      (h[i] * (1 - u) + h[i + 1] * u) * (1 - v) + (h[i + RN] * (1 - u) + h[i + RN + 1] * u) * v,
      -0.8,
      0.8,
    );
  }

  pack() {
    const d = this.data, h = this.h, f = this.foam;
    for (let i = 0; i < h.length; i++) {
      d[i * 4] = clamp(h[i], -0.8, 0.8);
      d[i * 4 + 1] = f[i];
    }
  }
}
