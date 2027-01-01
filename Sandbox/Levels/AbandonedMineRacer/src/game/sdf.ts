// The mine is one continuous signed-distance volume: tunnels, chambers, pillars, rock plugs and blast craters
// are all primitives in it. Negative = open air. Meshing, wall collision, off-road ground and baked occlusion
// all evaluate this same function, so what you see is exactly what you hit.
import { clamp, noise3, smooth } from './rng';
import { LAVA, NEST, PIT, THEMES } from './themes';

export const SEG = 18; // ax ay az hwA htA  bx by bz hwB htB  arch rough thA thB mixA mixB sup uid
export const CHS = 20; // type cx cy cz cos sin sx sy sz drop theme rough p0 p1 type2 ou ow sc2 deep id
export const PIL = 7; // x z rBase rWaist waistY height chamberId
export const SPH = 5; // x y z r sign(+1 solid, -1 air)
export const LMP = 7; // x y z r g b range

export interface Prims {
  segs: Float32Array;
  chs: Float32Array;
  pils: Float32Array;
  sph: Float32Array;
}

// ---- details of the last evaluation (used for materials)
export const hit = { seg: -1, t: 0, d: 0, v: 0, ch: -1, road: 99, roadV: 99 };

const pow4 = (x: number) => x * x * x * x;

/** local chamber shape. u = right, v = up from road level, w = forward */
function shape(type: number, u: number, v: number, w: number, sx: number, sy: number, sz: number, p0: number, p1: number): number {
  const m = Math.min(sx, sy, sz);
  const vp = v > 0 ? v : 0;
  switch (type) {
    case 0: // dome
      return (Math.sqrt((u * u) / (sx * sx) + (vp * vp) / (sy * sy) + (w * w) / (sz * sz)) - 1) * m;
    case 1: { // leaning stope slot
      const uu = Math.abs(u - v * p0 * 0.55) - sx * (1 - 0.3 * clamp(v / sy, -1, 1));
      return Math.max(uu * 0.85, v - sy, Math.abs(w) - sz);
    }
    case 2: { // nave with bays and a pointed vault
      const bay = 0.82 + 0.18 * Math.abs(Math.cos((w * Math.PI) / (14 + p0 * 6)));
      const k = clamp(vp / sy, 0, 1.3);
      const half = sx * bay * (1 - Math.pow(k, 2.2));
      return Math.max((Math.abs(u) - half) * 0.7, (v - sy) * 0.9, Math.abs(w) - sz);
    }
    case 3: { // drilled silo
      const r = Math.sqrt(u * u + w * w);
      return Math.max(r - sx, v - sy + (r * r) / (sx * 5));
    }
    case 4: { // lobed cave
      const a = Math.atan2(u, w);
      const rr = Math.sqrt((u * u) / (sx * sx) + (w * w) / (sz * sz));
      const lim = 1 + 0.16 * Math.sin(3 * a + p0 * 6) + 0.1 * Math.sin(5 * a + p1 * 6);
      const q = Math.sqrt((rr / lim) * (rr / lim) + pow4(vp / sy));
      return (q - 1) * m * 0.85;
    }
    case 5: { // canyon, wider overhead, meandering
      const half = sx * (0.5 + 0.5 * clamp((v + 10) / (sy + 10), 0, 1));
      const uu = u - Math.sin(w / (16 + p0 * 10)) * sx * 0.22;
      return Math.max((Math.abs(uu) - half) * 0.8, v - sy + Math.abs(u) * 0.2, Math.abs(w) - sz);
    }
    case 6: { // twin domes joined by a throat
      const ww = Math.abs(w) - sz * 0.52;
      const a = (Math.sqrt((u * u) / (sx * sx) + (vp * vp) / (sy * sy) + (ww * ww) / (sz * sz * 0.25)) - 1) * Math.min(m, sz * 0.5);
      const b = Math.max(Math.sqrt(u * u + vp * vp * 1.4) - sx * 0.55, Math.abs(w) - sz * 0.6);
      return Math.min(a, b);
    }
    case 7: { // terraces
      const r = Math.sqrt((u * u) / (sx * sx) + (w * w) / (sz * sz));
      const st = Math.floor(vp / 5.5) * 5.5;
      const lim = 0.68 + 0.32 * clamp(st / (sy * 0.55), 0, 1) - 0.8 * Math.max(0, (v - sy * 0.6) / sy);
      return Math.max((r - lim) * Math.min(sx, sz) * 0.8, v - sy);
    }
    case 8: { // engineered barrel hall
      const spring = sy * 0.5;
      const k = Math.max(0, v - spring) / (sy - spring);
      const q = Math.sqrt((u * u) / (sx * sx) + k * k) - 1;
      return Math.max(v < spring ? Math.abs(u) - sx : q * Math.min(sx, sy - spring), Math.abs(w) - sz);
    }
    case 9: // room and pillar
      return Math.max(Math.abs(u) - sx, v - sy, Math.abs(w) - sz);
    case 10: { // tilted bed, ceiling slopes across the room
      const top = sy * (0.66 + 0.34 * clamp((u / sx) * (p0 > 0 ? 1 : -1), -1, 1));
      const r = Math.sqrt((u * u) / (sx * sx) + (w * w) / (sz * sz)) - 1;
      return Math.max(r * Math.min(sx, sz), (v - top) * 0.9);
    }
    case 11: { // ring around a giant column
      const r = Math.sqrt(u * u + w * w);
      const inner = sx * 0.34 * (1 + 0.35 * clamp(Math.abs(v - sy * 0.4) / sy, 0, 1));
      return Math.max(r - sx, inner - r, v - sy + (r - sx * 0.66) * (r - sx * 0.66) * 0.03);
    }
    case 12: { // faulted block: two halves slipped past each other
      const o = w > p0 * 8 ? sx * 0.3 : -sx * 0.3;
      const top = w > p0 * 8 ? sy : sy * 0.66;
      return Math.max(Math.abs(u - o) - sx * 0.72, v - top, Math.abs(w) - sz);
    }
    case 13: { // bell stope with chimney
      const k = clamp(vp / (sy * 0.7), 0, 1);
      const r = Math.sqrt((u * u) / (sx * sx) + (w * w) / (sz * sz));
      const lim = 1 - 0.8 * k * k;
      return Math.max((r - lim) * Math.min(sx, sz) * 0.62, v - sy);
    }
    case 14: { // open pit, no roof
      const a = Math.atan2(u, w);
      const r = Math.sqrt((u * u) / (sx * sx) + (w * w) / (sz * sz));
      const st = Math.floor(vp / 9) * 9;
      const lim = 1 + 0.1 * Math.sin(3 * a + p0 * 6) + 0.07 * Math.sin(7 * a + p1 * 6) + 0.2 * (st / sy);
      return (r - lim) * Math.min(sx, sz) * 0.8;
    }
    default: { // 15 bubbles: overlapping spheres
      let b = 1e9;
      for (let i = 0; i < 4; i++) {
        const a = i * 1.9 + p0 * 6;
        const cu = Math.sin(a) * sx * 0.38, cw = (i / 3 - 0.5) * 1.3 * sz;
        const R = sx * (0.62 + 0.16 * Math.sin(i * 2.7 + p1 * 9));
        const k = sy / sx;
        const dv = vp / Math.max(k, 0.5);
        b = Math.min(b, Math.sqrt((u - cu) * (u - cu) + dv * dv + (w - cw) * (w - cw)) - R);
      }
      return Math.max(b * 0.9, v - sy);
    }
  }
}

export function evalSDF(P: Prims, x: number, y: number, z: number, detail = true): number {
  const { segs, chs, pils, sph } = P;
  let air = 1e6, best = -1, bt = 0, bd = 0, bv = 0;
  let road = 99, roadV = 99;
  let cause = 1e6; // solid embankment carrying the road through open chambers
  let wallW = 0, rough = 0;
  const ns = segs.length;
  for (let i = 0; i < ns; i += SEG) {
    const ax = segs[i], az = segs[i + 2];
    const dx = segs[i + 5] - ax, dz = segs[i + 7] - az;
    const px = x - ax, pz = z - az;
    const L2 = dx * dx + dz * dz;
    let t = (px * dx + pz * dz) / L2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = px - dx * t, qz = pz - dz * t;
    const d2 = qx * qx + qz * qz;
    if (d2 > 900) continue;
    const d = Math.sqrt(d2);
    const v = y - (segs[i + 1] + (segs[i + 6] - segs[i + 1]) * t);
    const hw = segs[i + 3] + (segs[i + 8] - segs[i + 3]) * t;
    const ht = segs[i + 4] + (segs[i + 9] - segs[i + 4]) * t;
    const hs = ht * (1 - segs[i + 10]);
    let s: number;
    if (v > hs) {
      const a = d / hw, b = (v - hs) / (ht - hs + 0.01);
      const q = (Math.sqrt(a * a + b * b) - 1) * Math.min(hw, ht - hs + 0.3);
      s = segs[i + 10] < 0.1 ? Math.max(d - hw, v - ht) : q;
    } else s = d - hw;
    if (-v > s) s = -v;
    if (v > -7 && v < 9 && d - hw < road) { road = d - hw; roadV = v; }
    if (segs[i + 16] < 0.5) {
      const dn = v < 0 ? -v : 0;
      const u = Math.max(d - hw - 1.4 - dn * 0.4, v);
      if (u < cause) cause = u;
    }
    if (s < air) {
      air = s; best = i; bt = t; bd = d; bv = v;
      wallW = v < 0.3 ? 0 : v > 2 ? 1 : (v - 0.3) / 1.7;
      rough = segs[i + 11];
    }
  }
  let ch = 1e6, bc = -1, cRough = 0, cw = 0;
  for (let i = 0; i < chs.length; i += CHS) {
    const dx = x - chs[i + 1], dz = z - chs[i + 3], v = y - chs[i + 2];
    const c = chs[i + 4], s = chs[i + 5];
    const u = -dx * c + dz * s, w = dx * s + dz * c; // right, forward
    const sx = chs[i + 6], sy = chs[i + 7], sz = chs[i + 8], drop = chs[i + 9];
    let q = shape(chs[i], u, v, w, sx, sy, sz, chs[i + 12], chs[i + 13]);
    if (chs[i + 14] >= 0) {
      const k = chs[i + 17];
      q = Math.min(q, shape(chs[i + 14], u - chs[i + 15], v, w - chs[i + 16], sx * k, sy * k * 0.9, sz * k, chs[i + 13], chs[i + 12]));
    }
    const id = chs[i + 19];
    if (q < 6) {
      for (let j = 0; j < pils.length; j += PIL) {
        if (pils[j + 6] !== id) continue;
        const ex = x - pils[j], ez = z - pils[j + 1];
        const r = Math.sqrt(ex * ex + ez * ez);
        const ky = clamp(Math.abs(v + drop - pils[j + 4]) / pils[j + 5], 0, 1);
        const rad = pils[j + 3] + (pils[j + 2] - pils[j + 3]) * ky * ky;
        const sol = rad - r;
        if (sol > q) q = sol;
      }
    }
    if (q < ch) { ch = q; bc = i; cRough = chs[i + 11]; cw = v + drop; }
  }

  let n = 0;
  const near = Math.min(Math.abs(air), Math.abs(ch));
  if (detail && near < 4.5) {
    n = noise3(x * 0.085, y * 0.1, z * 0.085);
    if (near < 3.5) {
      n += 0.5 * noise3(x * 0.21 + 7.3, y * 0.24, z * 0.21);
      n += 0.32 * (1 - 2 * Math.abs(noise3(x * 0.43, y * 0.5 + 3.1, z * 0.43)));
    }
  }
  if (best >= 0 && rough > 0) air -= rough * clamp(0.45 + 0.55 * n, 0, 1.3) * wallW;
  if (bc >= 0) {
    ch -= cRough * 1.5 * n * (chs[bc + 9] > 2 ? 1 : clamp(cw / 2, 0, 1));
    const deep = chs[bc + 18] > 0.5;
    const off = smooth(0.5, 10, road);
    const hump = (0.5 + 0.5 * n) * (deep ? 3.2 : 1.5) * (deep ? 1 : off);
    const fl = hump - cw;
    if (fl > ch) ch = fl;
    if (-cause > ch) ch = -cause;
    if (ch < air) { air = ch; best = -1; } else bc = -1;
  }
  for (let i = 0; i < sph.length; i += SPH) {
    const dx = x - sph[i], dy = y - sph[i + 1], dz = z - sph[i + 2], r = sph[i + 3];
    const q = Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
    if (sph[i + 4] > 0) { if (-q - n * 0.9 > air) air = -q - n * 0.9; }
    else if (q - n * 1.2 < air) air = q - n * 1.2;
  }
  hit.seg = best; hit.t = bt; hit.d = bd; hit.v = bv; hit.ch = bc; hit.road = road; hit.roadV = roadV;
  return air;
}

export interface MeshJob extends Prims {
  id: number;
  cx: number; cy: number; cz: number;
  lamps: Float32Array;
  top: number;
}
export interface MeshOut {
  id: number;
  pos: Float32Array; nor: Float32Array;
  col: Uint8Array; mat: Uint8Array; mat2: Uint8Array; gi: Uint8Array;
  idx: Uint32Array;
}

export const N = 20;
const S = N + 2;
const grid = new Float32Array(S * S * S);
const cellV = new Int32Array((N + 1) * (N + 1) * (N + 1));
const empty = (): MeshOut => ({ id: 0, pos: new Float32Array(0), nor: new Float32Array(0), col: new Uint8Array(0), mat: new Uint8Array(0), mat2: new Uint8Array(0), gi: new Uint8Array(0), idx: new Uint32Array(0) });

/** Surface-nets mesh of one 20 m chunk, 1 m voxels, positions relative to the chunk origin */
export function meshChunk(J: MeshJob): MeshOut {
  const ox = J.cx * N, oy = J.cy * N, oz = J.cz * N;
  const mid = evalSDF(J, ox + N / 2, oy + N / 2, oz + N / 2, false);
  if (Math.abs(mid) > 24) return { ...empty(), id: J.id };
  let g = 0, neg = 0;
  for (let k = 0; k < S; k++) for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const s = evalSDF(J, ox + i - 1, oy + j - 1, oz + k - 1);
    grid[g++] = s;
    if (s < 0) neg++;
  }
  if (neg === 0 || neg === g) return { ...empty(), id: J.id };

  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  const C = N + 1;
  const at = (i: number, j: number, k: number) => grid[i + S * (j + S * k)];
  for (let k = 0; k < C; k++) for (let j = 0; j < C; j++) for (let i = 0; i < C; i++) {
    const a = at(i, j, k), b = at(i + 1, j, k), c = at(i, j + 1, k), d = at(i + 1, j + 1, k);
    const e = at(i, j, k + 1), f = at(i + 1, j, k + 1), h = at(i, j + 1, k + 1), l = at(i + 1, j + 1, k + 1);
    const m = (a < 0 ? 1 : 0) + (b < 0 ? 1 : 0) + (c < 0 ? 1 : 0) + (d < 0 ? 1 : 0) + (e < 0 ? 1 : 0) + (f < 0 ? 1 : 0) + (h < 0 ? 1 : 0) + (l < 0 ? 1 : 0);
    const ci = i + C * (j + C * k);
    if (m === 0 || m === 8) { cellV[ci] = -1; continue; }
    let sx = 0, sy = 0, sz = 0, cnt = 0;
    const E = (p: number, q: number, x0: number, y0: number, z0: number, ax: number) => {
      if (p < 0 === q < 0) return;
      const t = p / (p - q);
      sx += x0 + (ax === 0 ? t : 0); sy += y0 + (ax === 1 ? t : 0); sz += z0 + (ax === 2 ? t : 0); cnt++;
    };
    E(a, b, 0, 0, 0, 0); E(c, d, 0, 1, 0, 0); E(e, f, 0, 0, 1, 0); E(h, l, 0, 1, 1, 0);
    E(a, c, 0, 0, 0, 1); E(b, d, 1, 0, 0, 1); E(e, h, 0, 0, 1, 1); E(f, l, 1, 0, 1, 1);
    E(a, e, 0, 0, 0, 2); E(b, f, 1, 0, 0, 2); E(c, h, 0, 1, 0, 2); E(d, l, 1, 1, 0, 2);
    cellV[ci] = pos.length / 3;
    pos.push(i - 1 + sx / cnt, j - 1 + sy / cnt, k - 1 + sz / cnt);
    // open side is negative, so the surface normal is the downhill direction
    let nx = -(b - a + d - c + f - e + l - h), ny = -(c - a + d - b + h - e + l - f), nz = -(e - a + f - b + h - c + l - d);
    const L = Math.hypot(nx, ny, nz) || 1;
    nx /= L; ny /= L; nz /= L;
    nor.push(nx, ny, nz);
  }
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
  };
  const cv = (i: number, j: number, k: number) => cellV[i + C * (j + C * k)];
  const topK = J.top - oy;
  for (let k = 1; k <= N; k++) for (let j = 1; j <= N; j++) {
    if (j - 1 > topK) break;
    for (let i = 1; i <= N; i++) {
      const s = at(i, j, k) < 0;
      if (s !== at(i + 1, j, k) < 0) quad(cv(i, j - 1, k - 1), cv(i, j, k - 1), cv(i, j - 1, k), cv(i, j, k), s);
      if (s !== at(i, j + 1, k) < 0) quad(cv(i - 1, j, k - 1), cv(i - 1, j, k), cv(i, j, k - 1), cv(i, j, k), s);
      if (s !== at(i, j, k + 1) < 0) quad(cv(i - 1, j - 1, k), cv(i, j - 1, k), cv(i - 1, j, k), cv(i, j, k), s);
    }
  }
  if (!idx.length) return { ...empty(), id: J.id };

  const nv = pos.length / 3;
  const col = new Uint8Array(nv * 4), mat = new Uint8Array(nv * 4), mat2 = new Uint8Array(nv * 4), gi = new Uint8Array(nv * 4);
  for (let q = 0; q < nv; q++) {
    const x = ox + pos[q * 3], y = oy + pos[q * 3 + 1], z = oz + pos[q * 3 + 2];
    const nx = nor[q * 3], ny = nor[q * 3 + 1], nz = nor[q * 3 + 2];
    evalSDF(J, x, y, z);
    let A: number, B: number, mx: number, low = 0, road = hit.road;
    if (hit.ch >= 0) {
      A = B = J.chs[hit.ch + 10]; mx = 0;
      low = smooth(9, 0.5, y - (J.chs[hit.ch + 2] - J.chs[hit.ch + 9]));
    } else if (hit.seg >= 0) {
      A = J.segs[hit.seg + 12]; B = J.segs[hit.seg + 13];
      const jit = noise3(x * 0.16, y * 0.16, z * 0.16) * 0.35;
      mx = clamp(J.segs[hit.seg + 14] + (J.segs[hit.seg + 15] - J.segs[hit.seg + 14]) * hit.t, 0, 1);
      if (mx > 0.02 && mx < 0.98) mx = smooth(0.25, 0.75, mx + jit);
    } else { A = B = 0; mx = 0; }
    const ta = THEMES[A] ?? THEMES[0], tb = THEMES[B] ?? THEMES[0];
    const L = (p: number, r: number) => p + (r - p) * mx;
    // occlusion read straight out of the volume: how open is the space in front of this point
    const o1 = clamp(-evalSDF(J, x + nx * 1.4, y + ny * 1.4, z + nz * 1.4, false) / 1.5, 0, 1);
    const o2 = clamp(-evalSDF(J, x + nx * 4, y + ny * 4, z + nz * 4, false) / 3.6, 0, 1);
    const ao = (0.35 + 0.65 * o1) * (0.5 + 0.5 * o2);
    const vary = 0.9 + 0.18 * noise3(x * 0.05, y * 0.07, z * 0.05);
    const floor = ny > 0.62 ? smooth(0.62, 0.85, ny) : 0;
    const isRoad = road < 1.5 ? 1 : smooth(8, 1.5, road);
    for (let c = 0; c < 3; c++) col[q * 4 + c] = clamp(L(ta.tint[c], tb.tint[c]) * vary * 200, 0, 255);
    col[q * 4 + 3] = ao * 255;
    for (let c = 0; c < 4; c++) mat[q * 4 + c] = L(ta.mat[c], tb.mat[c]) * 255;
    const lava = (A === LAVA ? 1 - mx : 0) + (B === LAVA ? mx : 0);
    const nest = (A === NEST ? 1 - mx : 0) + (B === NEST ? mx : 0);
    mat2[q * 4] = floor * Math.max(isRoad, nest > 0.5 ? 0.5 : 0.35, A === PIT ? 0.8 : 0) * 255;
    mat2[q * 4 + 1] = clamp(L(ta.wet, tb.wet), 0, 1) * 255;
    mat2[q * 4 + 2] = clamp(L(ta.mat[4], tb.mat[4]) * smooth(-0.25, 0.35, noise3(x * 0.09, y * 0.13, z * 0.09)) * (1.6 - 0.9 * floor * isRoad), 0, 1) * 255;
    mat2[q * 4 + 3] = clamp(lava * low, 0, 1) * 255;
    // one bounce of lamp light, gathered per vertex
    let gr = 0, gg = 0, gb = 0;
    for (let i = 0; i < J.lamps.length; i += LMP) {
      const dx = J.lamps[i] - x, dy = J.lamps[i + 1] - y, dz = J.lamps[i + 2] - z;
      const d2 = dx * dx + dy * dy + dz * dz, R = J.lamps[i + 6];
      if (d2 > R * R) continue;
      const d = Math.sqrt(d2);
      const nl = 0.45 + 0.55 * ((dx * nx + dy * ny + dz * nz) / (d + 0.01));
      if (nl <= 0) continue;
      if (d > 6 && evalSDF(J, x + dx * 0.5, y + dy * 0.5, z + dz * 0.5, false) > 0.5) continue;
      const f = (1 - d / R) * (1 - d / R) * nl;
      gr += J.lamps[i + 3] * f; gg += J.lamps[i + 4] * f; gb += J.lamps[i + 5] * f;
    }
    if (lava > 0) { const f = lava * (0.13 + 0.5 * low + 0.24 * clamp(0.5 - ny * 0.5, 0, 1)); gr += f; gg += f * 0.28; gb += f * 0.06; }
    gi[q * 4] = clamp(gr * 190, 0, 255); gi[q * 4 + 1] = clamp(gg * 190, 0, 255); gi[q * 4 + 2] = clamp(gb * 190, 0, 255);
    gi[q * 4 + 3] = 255;
  }
  return { id: J.id, pos: new Float32Array(pos), nor: new Float32Array(nor), col, mat, mat2, gi, idx: new Uint32Array(idx) };
}
