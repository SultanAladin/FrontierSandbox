export const G = 9.81;
export const RHO = 1025;

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const rand = (a: number, b: number) => a + Math.random() * (b - a);

/* 3D value noise from a 64^3 table (also uploaded to the GPU) */
export const NS = 64;
export const noiseTable = (() => {
  const r = rng(1337);
  const t = new Float32Array(NS * NS * NS);
  for (let i = 0; i < t.length; i++) t[i] = r();
  return t;
})();

export function noise3(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let fx = x - xi, fy = y - yi, fz = z - zi;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const x0 = xi & 63, x1 = (xi + 1) & 63;
  const y0 = (yi & 63) << 6, y1 = ((yi + 1) & 63) << 6;
  const z0 = (zi & 63) << 12, z1 = ((zi + 1) & 63) << 12;
  const t = noiseTable;
  const a = t[x0 | y0 | z0] + (t[x1 | y0 | z0] - t[x0 | y0 | z0]) * fx;
  const b = t[x0 | y1 | z0] + (t[x1 | y1 | z0] - t[x0 | y1 | z0]) * fx;
  const c = t[x0 | y0 | z1] + (t[x1 | y0 | z1] - t[x0 | y0 | z1]) * fx;
  const d = t[x0 | y1 | z1] + (t[x1 | y1 | z1] - t[x0 | y1 | z1]) * fx;
  const e = a + (b - a) * fy;
  const f = c + (d - c) * fy;
  return e + (f - e) * fz;
}

/* Slow spatial modulation of each cascade (sea-state patches). Mirrored in GLSL. */
export function gust(c: number, x: number, z: number) {
  if (c === 0) return 1 + 0.16 * Math.sin(x * 0.00291 + z * 0.00173) * Math.sin(z * 0.00237 - x * 0.00119 + 1.7);
  if (c === 1) return 1 + 0.34 * Math.sin(x * 0.0113 - z * 0.0071 + 0.6) * Math.sin(z * 0.0089 + x * 0.0047 + 2.9);
  return 1 + 0.5 * Math.sin(x * 0.0311 + z * 0.0197 + 4.1) * Math.sin(z * 0.0263 - x * 0.0171);
}
