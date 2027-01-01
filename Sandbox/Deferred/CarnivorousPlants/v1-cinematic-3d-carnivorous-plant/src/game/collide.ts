import * as THREE from "three";
import type { Limb } from "./tube";
import { clamp, V } from "./utils";

/** mass: heavier limbs yield less when two limbs press together */
export interface Body { limb: Limb; mass: number }

const CELL = 3.4;
const d1 = V(), d2 = V(), r0 = V(), n = V(), pa = V(), pb = V();

/** Closest points of two segments; writes parameters to `st`. */
const st = [0, 0];
function closest(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) {
  d1.subVectors(b, a);
  d2.subVectors(d, c);
  r0.subVectors(a, c);
  const A = d1.lengthSq() + 1e-9, E = d2.lengthSq() + 1e-9, F = d2.dot(r0), C = d1.dot(r0), B = d1.dot(d2);
  const den = A * E - B * B;
  let s = den > 1e-7 ? clamp((B * F - C * E) / den) : 0.5;
  let t = (B * s + F) / E;
  if (t < 0) { t = 0; s = clamp(-C / A); }
  else if (t > 1) { t = 1; s = clamp((B - C) / A); }
  st[0] = s;
  st[1] = t;
  pa.copy(a).addScaledVector(d1, s);
  pb.copy(c).addScaledVector(d2, t);
  n.subVectors(pa, pb);
  return n.length();
}

interface Seg { b: number; i: number; r: number; len: number; x: number; y: number; z: number }

/** Keeps every limb outside every other limb, treating them as chains of capsules. */
export class LimbCollider {
  private segs: Seg[] = [];
  private pairs: number[] = [];
  private grid = new Map<number, number[]>();

  private collect(bodies: Body[]) {
    const segs = this.segs;
    segs.length = 0;
    this.grid.clear();
    bodies.forEach(({ limb }, b) => {
      if (limb.growth < 0.02) return;
      const N = limb.pos.length;
      const last = Math.min(N - 1, Math.ceil(limb.growth * (N - 1)));
      for (let i = 0; i < last; i++) {
        const p = limb.pos[i], q = limb.pos[i + 1];
        const s = { b, i, r: limb.radiusAt((i + 0.5) / (N - 1)), len: p.distanceTo(q), x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 };
        const k = this.key(Math.floor(s.x / CELL), Math.floor(s.y / CELL), Math.floor(s.z / CELL));
        const cell = this.grid.get(k);
        if (cell) cell.push(segs.length);
        else this.grid.set(k, [segs.length]);
        segs.push(s);
      }
    });
    this.pairs.length = 0;
    for (let a = 0; a < segs.length; a++) {
      const s = segs[a];
      const cx = Math.floor(s.x / CELL), cy = Math.floor(s.y / CELL), cz = Math.floor(s.z / CELL);
      for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
        const cell = this.grid.get(this.key(cx + x, cy + y, cz + z));
        if (!cell) continue;
        for (const c of cell) {
          if (c <= a) continue;
          const o = segs[c];
          if (o.b === s.b && o.i - s.i < 5) continue;
          const reach = s.r + o.r + (s.len + o.len) / 2 + 0.3;
          const dx = s.x - o.x, dy = s.y - o.y, dz = s.z - o.z;
          if (dx * dx + dy * dy + dz * dz < reach * reach) this.pairs.push(a, c);
        }
      }
    }
  }
  private key(x: number, y: number, z: number) {
    return (x + 512) * 1048576 + (y + 512) * 1024 + (z + 512);
  }

  solve(bodies: Body[], iterations = 5) {
    this.collect(bodies);
    for (let it = 0; it < iterations; it++)
      for (let k = 0; k < this.pairs.length; k += 2) {
        const s = this.segs[this.pairs[k]], o = this.segs[this.pairs[k + 1]];
        const A = bodies[s.b], B = bodies[o.b];
        const a = A.limb, b = B.limb;
        const dist = closest(a.pos[s.i], a.pos[s.i + 1], b.pos[o.i], b.pos[o.i + 1]);
        const pen = s.r + o.r - dist;
        if (pen <= 0) continue;
        if (dist < 1e-4) n.set(0, 1, 0);
        else n.multiplyScalar(1 / dist);
        const sA = st[0], sB = st[1];
        // the first node of each limb is rooted and cannot move
        const wa0 = s.i ? (1 - sA) / A.mass : 0, wa1 = sA / A.mass;
        const wb0 = o.i ? (1 - sB) / B.mass : 0, wb1 = sB / B.mass;
        const den = wa0 * (1 - sA) + wa1 * sA + wb0 * (1 - sB) + wb1 * sB;
        if (den < 1e-5) continue;
        const l = Math.min(pen, 0.6) / den;
        this.push(a, s.i, wa0 * l);
        this.push(a, s.i + 1, wa1 * l);
        this.push(b, o.i, -wb0 * l);
        this.push(b, o.i + 1, -wb1 * l);
      }
  }

  private push(l: Limb, i: number, w: number) {
    if (!w) return;
    l.pos[i].addScaledVector(n, clamp(w, -0.8, 0.8));
    const v = l.vel[i], into = v.dot(n) * Math.sign(w);
    if (into < 0) v.addScaledVector(n, -into * Math.sign(w));
  }
}
