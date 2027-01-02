/**
 * Erosion of a height field measured in cell units (1 cell = `cell` metres), so slopes are dimensionless.
 *  - hydraulic: rain droplets that pick up, carry and deposit sediment
 *  - stream power: river incision ~ sqrt(catchment) x slope
 *  - thermal: scree slides once steeper than the angle of repose
 *  - wind: saltation abrades windward faces
 * Hard beds resist, loose sediment does not.
 */
import { hardnessAt, type ErosionParams } from "./types";

export interface Field {
  w: number;
  h: number;
  cell: number;
  H: Float32Array;
  /** loose material on top of the rock, cells */
  sed: Float32Array;
  /** rock removed, cells */
  wear: Float32Array;
  flow: Float32Array;
  /** bedding offset per cell, metres */
  bed: Float32Array;
  /** 1 where the cell is a wall that must not be eroded */
  fixed: Uint8Array;
}

export function makeRandom(seed: number) {
  let a = (seed * 2654435761) >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const softness = (f: Field, p: ErosionParams, i: number) => 1 - p.hardness * hardnessAt(f.H[i] * f.cell, f.bed[i], p.layer);

/* ------------------------------------------------------------ hydraulic */

export function hydraulic(f: Field, p: ErosionParams, count: number, rand: () => number) {
  const { w, h, H, sed, wear, flow, fixed } = f;
  const rad = Math.max(1, p.radius / f.cell);
  const R = Math.ceil(rad);
  const off: number[] = [];
  const wt: number[] = [];
  let total = 0;
  for (let y = -R; y <= R; y++)
    for (let x = -R; x <= R; x++) {
      const k = 1 - Math.hypot(x, y) / (rad + 0.01);
      if (k <= 0) continue;
      off.push(y * w + x);
      wt.push(k);
      total += k;
    }
  for (let i = 0; i < wt.length; i++) wt[i] /= total;

  const margin = R + 1;
  for (let n = 0; n < count; n++) {
    let x = margin + rand() * (w - 2 * margin - 1);
    let y = margin + rand() * (h - 2 * margin - 1);
    if (fixed[(y | 0) * w + (x | 0)]) continue;
    let dx = 0,
      dy = 0,
      speed = 1,
      water = 1,
      load = 0;
    for (let life = 0; life < p.lifetime; life++) {
      const ix = x | 0,
        iy = y | 0,
        u = x - ix,
        v = y - iy,
        i = iy * w + ix;
      const a = H[i],
        b = H[i + 1],
        c = H[i + w],
        d = H[i + w + 1];
      const gx = (b - a) * (1 - v) + (d - c) * v;
      const gy = (c - a) * (1 - u) + (d - b) * u;
      const old = a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
      dx = dx * p.inertia - gx * (1 - p.inertia);
      dy = dy * p.inertia - gy * (1 - p.inertia);
      let len = Math.hypot(dx, dy);
      if (len < 1e-6) {
        const ang = rand() * 6.283;
        dx = Math.cos(ang);
        dy = Math.sin(ang);
        len = 1;
      }
      dx /= len;
      dy /= len;
      x += dx;
      y += dy;
      if (x < margin || y < margin || x >= w - margin - 1 || y >= h - margin - 1) break;
      const jx = x | 0,
        jy = y | 0,
        j = jy * w + jx;
      if (fixed[j]) break;
      const s = x - jx,
        t = y - jy;
      const next = H[j] * (1 - s) * (1 - t) + H[j + 1] * s * (1 - t) + H[j + w] * (1 - s) * t + H[j + w + 1] * s * t;
      const dh = next - old;
      // a cliff: water falls free, no carving of the wall above it
      if (dh > 6) break;
      flow[i] += water;
      const cap = Math.max(-dh, 0.012) * speed * water * p.capacity;
      if (load > cap || dh > 0) {
        const amount = dh > 0 ? Math.min(dh, load) : (load - cap) * p.deposit;
        load -= amount;
        const w0 = amount * (1 - u) * (1 - v),
          w1 = amount * u * (1 - v),
          w2 = amount * (1 - u) * v,
          w3 = amount * u * v;
        H[i] += w0;
        sed[i] += w0;
        H[i + 1] += w1;
        sed[i + 1] += w1;
        H[i + w] += w2;
        sed[i + w] += w2;
        H[i + w + 1] += w3;
        sed[i + w + 1] += w3;
      } else {
        const amount = Math.min((cap - load) * p.erode, -dh);
        const soft = softness(f, p, i);
        for (let k = 0; k < off.length; k++) {
          const q = i + off[k];
          if (fixed[q]) continue;
          const want = amount * wt[k];
          const loose = Math.min(want, sed[q]);
          const rock = (want - loose) * soft;
          H[q] -= loose + rock;
          sed[q] -= loose;
          wear[q] += rock;
          load += loose + rock;
        }
      }
      speed = Math.min(8, Math.sqrt(Math.max(0.01, speed * speed - dh * 4)));
      water *= 1 - p.evaporate;
      if (water < 0.05) break;
    }
    // what is still carried settles where the droplet ends
    const i = Math.max(0, Math.min(w * h - 1, (y | 0) * w + (x | 0)));
    if (load > 0 && !fixed[i]) {
      const amt = Math.min(load, 0.6);
      H[i] += amt;
      sed[i] += amt;
    }
  }
}

/* -------------------------------------------------------------- thermal */

export function thermal(f: Field, p: ErosionParams, sweeps: number) {
  const { w, h, H, sed, wear, fixed } = f;
  const tan = Math.tan((p.talus * Math.PI) / 180);
  const nb = [1, -1, w, -w, w + 1, w - 1, -w + 1, -w - 1];
  const dist = [1, 1, 1, 1, 1.414, 1.414, 1.414, 1.414];
  for (let it = 0; it < sweeps; it++) {
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (fixed[i]) continue;
        let best = 0,
          to = -1,
          d = 1;
        for (let k = 0; k < 8; k++) {
          const j = i + nb[k];
          const s = (H[i] - H[j]) / dist[k];
          if (s > best && !fixed[j]) {
            best = s;
            to = j;
            d = dist[k];
          }
        }
        if (to < 0) continue;
        const loose = sed[i] > 0.02;
        // solid rock stands much steeper than scree, the harder the steeper
        const limit = loose ? tan : tan * (1.5 + 3 * p.hardness * hardnessAt(H[i] * f.cell, f.bed[i], p.layer));
        if (best <= limit) continue;
        let move = (best - limit) * d * 0.28;
        if (loose) move = Math.min(move, sed[i]);
        const fromSed = Math.min(move, sed[i]);
        sed[i] -= fromSed;
        wear[i] += move - fromSed;
        H[i] -= move;
        H[to] += move;
        sed[to] += move;
      }
    }
  }
}

/* ----------------------------------------------------------------- wind */

export function wind(f: Field, p: ErosionParams) {
  if (p.wind <= 0) return;
  const { w, h, H, sed, wear, fixed } = f;
  const a = (p.windAngle * Math.PI) / 180;
  const ux = Math.round(Math.cos(a) * 2),
    uz = Math.round(Math.sin(a) * 2);
  for (let it = 0; it < 12; it++)
    for (let y = 8; y < h - 8; y++)
      for (let x = 8; x < w - 8; x++) {
        const i = y * w + x;
        const rise = H[i] - H[i - uz * w - ux];
        if (rise <= 0.15 || fixed[i]) continue;
        const amt = Math.min(rise, 3) * 0.012 * p.wind * softness(f, p, i);
        const to = i + (uz * w + ux) * 3;
        if (fixed[to]) continue;
        H[i] -= amt;
        wear[i] += amt;
        H[to] += amt;
        sed[to] += amt;
      }
}

/* ------------------------------------------------------------ hydrology */

export interface Hydrology {
  /** water surface after filling every depression */
  filled: Float32Array;
  /** downstream cell, -1 at an outlet */
  down: Int32Array;
  /** catchment size in cells */
  area: Float32Array;
}

/** Priority-flood depression filling, drainage directions and catchment areas. */
export function hydrology(f: Field): Hydrology {
  const { w, h, H, fixed } = f;
  const n = w * h;
  const filled = new Float32Array(n);
  const parent = new Int32Array(n).fill(-1);
  const order = new Int32Array(n);
  const seen = new Uint8Array(n);
  const heap = new Int32Array(n + 1);
  let size = 0;
  const push = (i: number) => {
    let k = ++size;
    const v = filled[i];
    while (k > 1 && filled[heap[k >> 1]] > v) {
      heap[k] = heap[k >> 1];
      k >>= 1;
    }
    heap[k] = i;
  };
  const pop = () => {
    const top = heap[1];
    const last = heap[size--];
    const v = filled[last];
    let k = 1;
    while (k * 2 <= size) {
      let c = k * 2;
      if (c < size && filled[heap[c + 1]] < filled[heap[c]]) c++;
      if (filled[heap[c]] >= v) break;
      heap[k] = heap[c];
      k = c;
    }
    heap[k] = last;
    return top;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        const i = y * w + x;
        seen[i] = 1;
        filled[i] = H[i];
        push(i);
      }
  const dx = [1, -1, 0, 0, 1, -1, 1, -1];
  const dy = [0, 0, 1, -1, 1, 1, -1, -1];
  let count = 0;
  while (size) {
    const i = pop();
    order[count++] = i;
    const x = i % w,
      y = (i / w) | 0;
    for (let k = 0; k < 8; k++) {
      const a = x + dx[k],
        b = y + dy[k];
      if (a < 0 || b < 0 || a >= w || b >= h) continue;
      const j = b * w + a;
      if (seen[j]) continue;
      seen[j] = 1;
      filled[j] = Math.max(H[j], filled[i] + 1e-3);
      parent[j] = i;
      push(j);
    }
  }
  const down = new Int32Array(n).fill(-1);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      // steepest descent on slopes, the flood tree inside lakes
      let best = 0;
      let to = parent[i];
      if (filled[i] - H[i] < 0.05) {
        for (let k = 0; k < 8; k++) {
          const j = i + dy[k] * w + dx[k];
          const s = (filled[i] - filled[j]) / (k < 4 ? 1 : 1.414);
          if (s > best) {
            best = s;
            to = j;
          }
        }
      }
      down[i] = to;
    }
  const area = new Float32Array(n);
  for (let k = count - 1; k >= 0; k--) {
    const i = order[k];
    if (!fixed[i]) area[i] += 1;
    if (down[i] >= 0) area[down[i]] += area[i];
  }
  return { filled, down, area };
}

/** Fluvial incision along the drainage network: carves branching river valleys. */
export function streamPower(f: Field, p: ErosionParams, iterations: number) {
  if (p.stream <= 0) return;
  const { H, sed, wear, fixed } = f;
  const minArea = 40;
  for (let it = 0; it < iterations; it++) {
    const { down, area } = hydrology(f);
    for (let i = 0; i < H.length; i++) {
      const j = down[i];
      if (j < 0 || fixed[i] || area[i] < minArea) continue;
      const slope = H[i] - H[j];
      if (slope <= 0) continue;
      const cut = Math.min(slope * 0.85, p.stream * 0.022 * Math.sqrt(area[i] - minArea) * Math.min(slope + 0.15, 1.5) * softness(f, p, i));
      H[i] -= cut;
      const loose = Math.min(cut, sed[i]);
      sed[i] -= loose;
      wear[i] += cut - loose;
    }
    thermal(f, p, 2);
  }
}
