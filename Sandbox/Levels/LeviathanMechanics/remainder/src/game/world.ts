/**
 * Infinite, deterministic corridor along +Z. No start or finish: terrain is a pure function
 * of position. The route is a list of "paths" per z: usually one road of varying width, and in
 * split sections two or three separate canyons that merge again (with tunnels, underpasses and
 * a rock flyover). Rock formations hang off the same cells; broken ones leave rubble behind.
 */
import { Noise, Rng, smooth, clamp, lerp } from "../specimens/core/util";
import type { Biome } from "./config";
import { buildFormations } from "./formations";

export interface BiomeDef {
  halfWidth: number;
  wallHeight: number;
  floorAmp: number;
  floor: number;
  floorB: number;
  wall: number;
  wallB: number;
  sky: number;
  horizon: number;
  sun: number;
  dust: number;
  /** true: impacts crater sand; false: impacts fracture rock */
  sand: boolean;
}

export const BIOMES: Record<Biome, BiomeDef> = {
  canyon: { halfWidth: 34, wallHeight: 30, floorAmp: 1.1, floor: 0x7d6252, floorB: 0x93765f, wall: 0x6e4436, wallB: 0x9a6a4c, sky: 0x4d5f73, horizon: 0xbfa792, sun: 0xffd2a1, dust: 0xa68a72, sand: false },
  forest: { halfWidth: 40, wallHeight: 22, floorAmp: 1.4, floor: 0x3f4633, floorB: 0x55543c, wall: 0x45483c, wallB: 0x66685a, sky: 0x55666c, horizon: 0x9aa59c, sun: 0xf3e2c0, dust: 0x7c735e, sand: false },
  dunes: { halfWidth: 56, wallHeight: 13, floorAmp: 4.2, floor: 0xb08a5a, floorB: 0xc6a271, wall: 0xa17c50, wallB: 0xbd9664, sky: 0x5a718c, horizon: 0xd8bd95, sun: 0xffdcaa, dust: 0xc7a675, sand: true },
};

export interface Crater {
  x: number;
  z: number;
  r: number;
  depth: number;
}
export interface Bulge {
  x: number;
  z: number;
  r: number;
  h: number;
}
export interface Prop {
  id: number;
  kind: "boulder" | "rock" | "tree" | "shrub";
  x: number;
  y: number;
  z: number;
  r: number;
  s: number;
  rot: number;
  /** kg, for momentum-correct collisions */
  mass: number;
}

export type PathTag = "open" | "tunnel" | "slot" | "arches" | "bridge" | "underpass";
export const TAG_LABEL: Record<PathTag, string> = {
  open: "Open run",
  tunnel: "Tunnel",
  slot: "Narrow slot",
  arches: "Arch alley",
  bridge: "Rock bridge",
  underpass: "Underpass",
};
/** One drivable road at a given z. `off` is measured from the corridor centre line. */
export interface PathAt {
  off: number;
  w: number;
  /** height of the roadbed above the natural floor (rock flyover ramps) */
  lift: number;
  tag: PathTag;
}

export type SectionKind = "open" | "narrows" | "bowl" | "twin" | "triple" | "flyover";
export interface Section {
  id: number;
  kind: SectionKind;
  z0: number;
  len: number;
  /** split sections: target offset and half width of every path */
  spec: { off: number; w: number; tag: PathTag }[];
}

export interface Rock {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rx: number;
  ry: number;
  rz: number;
  /** geometry variant: 0 chunk, 1 shard, 2 slab */
  g: number;
  /** tint 0..1 between the two wall colours */
  c: number;
}
export interface Collider {
  x: number;
  z: number;
  r: number;
  y0: number;
  y1: number;
}
export interface Formation {
  id: number;
  kind: "arch" | "hoodoo" | "fin" | "portal" | "deck" | "chock";
  x: number;
  y: number;
  z: number;
  rocks: Rock[];
  colliders: Collider[];
  breakable: boolean;
  /** broad-phase radius */
  reach: number;
  crownY: number;
  /** road it stands over, for shaping the debris; null when it stands off the road */
  road: { x: number; w: number } | null;
  /** ambushers can hide behind it */
  ambush?: boolean;
}

export interface Rubble extends Rock {
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wz: number;
  r: number;
  rest: boolean;
  /** seconds before it lets go */
  wait: number;
}

export const MAX_CRATERS = 48;
export const MAX_BULGES = 96;
export const MAX_RUBBLE = 360;
export const CELL = 420;
/** Terrain mesh resolution. The renderer and the wheels share it, so nothing sinks in. */
export const DZ = 1.7;
export const COLUMNS = (() => {
  const half: number[] = [];
  for (let u = 0; u <= 98; u += u < 36 ? 1.7 : u < 88 ? 2.2 : 5) half.push(u);
  return [...half.slice(1).reverse().map((v) => -v), ...half];
})();
const PROP_CELL = 40;
const CYCLE: SectionKind[] = ["twin", "bowl", "flyover", "narrows", "triple", "open"];

export class World {
  readonly def: BiomeDef;
  private noise: Noise;
  private tint = new Noise(new Rng("tint"));
  readonly seed: string;
  craters: Crater[] = [];
  bulges: Bulge[] = [];
  private props = new Map<number, Prop[]>();
  readonly smashed = new Set<number>();
  private sections = new Map<number, Section>();
  private formations = new Map<number, Formation[]>();
  readonly broken = new Set<number>();
  rubble: Rubble[] = [];
  /** bumped whenever a formation breaks, so the renderer rebuilds */
  version = 0;
  private verts = new Map<number, [number, number]>();
  private pz = NaN;
  private pv: PathAt[] = [];

  constructor(
    readonly biome: Biome,
    seed: string,
  ) {
    this.def = BIOMES[biome];
    this.seed = seed;
    this.noise = new Noise(new Rng(seed + biome));
  }

  // ------------------------------------------------------------------ route
  section(cell: number): Section {
    let s = this.sections.get(cell);
    if (s) return s;
    const r = new Rng(`${this.seed}/sec/${cell}`);
    let kind: SectionKind = cell <= 0 ? "open" : CYCLE[(cell - 1) % CYCLE.length];
    if (this.biome === "dunes") kind = cell > 0 && cell % 3 === 1 ? "bowl" : "open";
    const k = this.biome === "forest" ? 1.14 : 1;
    const m = r.sign();
    let spec: Section["spec"] = [];
    if (kind === "twin") spec = [{ off: -25 * k * m, w: 11 * k, tag: "tunnel" }, { off: 25 * k * m, w: 14 * k, tag: "open" }];
    else if (kind === "triple") spec = [{ off: -40 * k * m, w: 8.5 * k, tag: "slot" }, { off: 0, w: 10.5 * k, tag: "tunnel" }, { off: 40 * k * m, w: 14 * k, tag: "arches" }];
    else if (kind === "flyover") spec = [{ off: -28 * k * m, w: 9 * k, tag: "bridge" }, { off: 28 * k * m, w: 11 * k, tag: "underpass" }];
    s = { id: cell, kind, z0: cell * CELL + 50, len: 330, spec };
    this.sections.set(cell, s);
    if (this.sections.size > 40) this.sections.delete(this.sections.keys().next().value!);
    return s;
  }
  sectionAt(z: number) {
    return this.section(Math.floor(z / CELL));
  }
  /** First split whose mouth is still ahead of z. */
  nextSplit(z: number): Section | null {
    const from = Math.floor(z / CELL);
    for (let c = Math.max(0, from); c < from + 8; c++) {
      const s = this.section(c);
      if (s.spec.length && s.z0 > z) return s;
    }
    return null;
  }
  nextBowl(z: number): { id: number; z: number } | null {
    const from = Math.floor(z / CELL);
    for (let c = Math.max(0, from); c < from + 9; c++) {
      const s = this.section(c);
      if (s.kind === "bowl" && c * CELL + 210 > z) return { id: c, z: c * CELL + 210 };
    }
    return null;
  }

  /** Width of the undivided road: it breathes, pinches in narrows and opens into bowls. */
  openWidth(z: number) {
    const H = this.def.halfWidth;
    let w = H * clamp(1 + this.noise.s(z / 120, 61.5) * 1.1, 0.62, 1.4);
    const s = this.sectionAt(z);
    const mid = s.z0 + s.len / 2;
    if (s.kind === "narrows") w = lerp(w, H * 0.48, smooth(175, 100, Math.abs(z - mid)));
    if (s.kind === "bowl") w = lerp(w, 62, smooth(180, 95, Math.abs(z - (s.id * CELL + 210))));
    return w;
  }

  /** The roads at z. The returned array is cached and must not be modified. */
  paths(z: number): PathAt[] {
    if (z === this.pz) return this.pv;
    const s = this.sectionAt(z);
    const W = this.openWidth(z);
    let out: PathAt[];
    const z1 = s.z0 + s.len;
    if (!s.spec.length || z <= s.z0 || z >= z1) out = [{ off: 0, w: W, lift: 0, tag: "open" }];
    else {
      const k = this.splitAmount(z);
      out = s.spec.map((p, i) => {
        let off = p.off;
        let lift = 0;
        if (s.kind === "flyover") {
          // the two roads trade sides in the middle; road 0 goes over on a rock bridge
          off = lerp(p.off, -p.off, smooth(s.z0 + 95, z1 - 95, z));
          if (i === 0) lift = 9 * smooth(s.z0 + 70, s.z0 + 140, z) * smooth(z1 - 70, z1 - 140, z);
        } else off += this.noise.s(z / 60, 19.3 + i * 7) * 3.5;
        const w = lerp(W, p.w * (1 + 0.16 * this.noise.s(z / 45, 33.1 + i * 5)), k);
        return { off: off * k, w, lift, tag: p.tag };
      });
    }
    this.pz = z;
    this.pv = out;
    return out;
  }
  /** 0 on the single road, 1 where the split is fully open. */
  splitAmount(z: number) {
    const s = this.sectionAt(z);
    if (!s.spec.length) return 0;
    return smooth(s.z0, s.z0 + 90, z) * smooth(s.z0 + s.len, s.z0 + s.len - 90, z);
  }

  /** Half width of the whole drivable envelope at z. */
  width(z: number) {
    let w = 0;
    for (const p of this.paths(z)) w = Math.max(w, Math.abs(p.off) + p.w);
    return w;
  }
  /** Index of the road closest to lateral offset u. */
  pathIndex(u: number, z: number) {
    const P = this.paths(z);
    let best = 0,
      bd = Infinity;
    for (let i = 0; i < P.length; i++) {
      const d = Math.abs(u - P[i].off) - P[i].w;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  /** Corridor centre line. */
  cx(z: number) {
    return this.noise.s(z / 420, 3.7) * 34 + this.noise.s(z / 170, 9.1) * 10;
  }
  /** Unit tangent of the corridor at z (x, z). */
  tangent(z: number): [number, number] {
    const dx = (this.cx(z + 6) - this.cx(z - 6)) / 12;
    const l = Math.hypot(dx, 1);
    return [dx / l, 1 / l];
  }

  /** Corridor floor without walls or damage; leviathan breach heights are measured from this. */
  floor(x: number, z: number) {
    const a = this.def.floorAmp;
    if (this.biome === "dunes") {
      const ridge = 1 - Math.abs(this.noise.s((x + z * 0.35) / 58, z / 90));
      return ridge * ridge * a + this.noise.s(x / 23, z / 31) * 0.5;
    }
    return this.noise.s(x / 47, z / 53) * a + this.noise.s(x / 13, z / 15) * a * 0.16;
  }

  private strata(h: number) {
    return this.biome === "canyon" ? lerp(h, Math.round(h / 6) * 6, 0.65) : h;
  }

  /** Static terrain (no craters or bulges). */
  base(x: number, z: number) {
    const u = x - this.cx(z);
    const f = this.floor(x, z);
    const P = this.paths(z);
    const H = this.def.wallHeight;
    const n = this.noise.s(x / 19, z / 27);
    if (P.length === 1) {
      const au = Math.abs(u),
        W = P[0].w;
      if (au <= W - 2) return f;
      const t = smooth(W - 1 + n * 3, W + 9 + n * 4, au);
      return f + this.strata(t * H * (0.8 + 0.35 * this.noise.s(x / 61, z / 73)));
    }
    let d = Infinity,
      env = 0;
    for (const p of P) {
      d = Math.min(d, Math.abs(u - p.off) - p.w);
      env = Math.max(env, Math.abs(p.off) + p.w);
    }
    let h = f;
    if (d > -1.5) {
      // outer walls keep their full height; the rock between two roads is a lower massif
      const outer = smooth(env - 3, env + 5, Math.abs(u));
      const mh = H * lerp(0.62, 1, outer) * (0.85 + 0.3 * this.noise.s(x / 37, z / 41));
      const edge = lerp(9, 4.5, this.splitAmount(z)) + n * 1.5;
      h += this.strata(smooth(-1 + n * 1.2, edge, d) * mh);
    }
    const A = P[0];
    if (A.lift > 0.05) {
      const a = smooth(2.2, -0.2, Math.abs(u - A.off) - A.w);
      const b = smooth(2.2, -0.2, Math.abs(u - P[1].off) - P[1].w);
      h = lerp(h, f + A.lift, a);
      h = lerp(h, f, b); // the lower road always cuts through the causeway
    }
    return h;
  }

  // ------------------------------------------------------------------ bridge and tunnels
  /** Top of the rock bridge deck over (x, z), or null. */
  deck(x: number, z: number): number | null {
    const s = this.sectionAt(z);
    if (s.kind !== "flyover") return null;
    const P = this.paths(z);
    if (P.length < 2 || P[0].lift < 5) return null;
    const u = x - this.cx(z);
    if (Math.abs(u - P[0].off) > P[0].w + 0.6 || Math.abs(u - P[1].off) - P[1].w > 4) return null;
    return this.floor(this.cx(z) + P[0].off, z) + P[0].lift;
  }
  /** z range of the roofed part of a split section's tunnel. */
  tunnelRange(s: Section): [number, number] {
    return [s.z0 + 105, s.z0 + s.len - 105];
  }
  tunnelAt(x: number, z: number): PathAt | null {
    const s = this.sectionAt(z);
    if (!s.spec.length) return null;
    const [a, b] = this.tunnelRange(s);
    if (z < a || z > b) return null;
    const u = x - this.cx(z);
    for (const p of this.paths(z)) if (p.tag === "tunnel" && Math.abs(u - p.off) < p.w + 3) return p;
    return null;
  }
  /** Lowest thing overhead for something standing at height y. */
  ceiling(x: number, z: number, y: number) {
    const d = this.deck(x, z);
    if (d !== null && y < d - 2.8) return d - 1.8;
    const t = this.tunnelAt(x, z);
    if (t) return this.floor(x, z) + 9;
    return Infinity;
  }

  // ------------------------------------------------------------------ surface
  private damageAt(x: number, z: number) {
    return this.craterAt(x, z) + this.bulgeAt(x, z);
  }
  private vert(k: number, i: number) {
    const key = k * 256 + i;
    let v = this.verts.get(key);
    if (!v) {
      const z = k * DZ;
      const x = this.cx(z) + COLUMNS[i] + this.tint.s(i * 0.77, k * 0.61) * 0.45;
      v = [x, this.base(x, z)];
      if (this.verts.size > 90000) this.verts.clear();
      this.verts.set(key, v);
    }
    return v;
  }
  /** Vertex (x, static height) of the terrain mesh at row k, column i. */
  vertex(k: number, i: number) {
    return this.vert(k, i);
  }
  /**
   * Height of the terrain exactly as drawn: the same triangles, the same per-vertex craters and
   * bulges. Sampling the analytic function instead lets wheels sink into the faceted mesh.
   */
  ground(x: number, z: number) {
    const k = Math.floor(z / DZ),
      t = z / DZ - k,
      u = x - this.cx(z),
      n = COLUMNS.length;
    let lo = 0,
      hi = n - 2;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (COLUMNS[m] <= u) lo = m;
      else hi = m - 1;
    }
    let i = lo;
    const edge = (c: number) => lerp(this.vert(k, c)[0], this.vert(k + 1, c)[0], t);
    while (i > 0 && x < edge(i)) i--;
    while (i < n - 2 && x > edge(i + 1)) i++;
    const a = this.vert(k, i),
      b = this.vert(k, i + 1),
      c = this.vert(k + 1, i),
      d = this.vert(k + 1, i + 1);
    const z0 = k * DZ,
      z1 = z0 + DZ;
    const tri = (p: [number, number], pz: number, q: [number, number], qz: number, r: [number, number], rz: number) => {
      const den = (qz - rz) * (p[0] - r[0]) + (r[0] - q[0]) * (pz - rz);
      const w0 = ((qz - rz) * (x - r[0]) + (r[0] - q[0]) * (z - rz)) / den;
      const w1 = ((rz - pz) * (x - r[0]) + (p[0] - r[0]) * (z - rz)) / den;
      const h = (v: [number, number], vz: number) => v[1] + this.damageAt(v[0], vz);
      return h(p, pz) * w0 + h(q, qz) * w1 + h(r, rz) * (1 - w0 - w1);
    };
    if ((k + i) & 1) return x < lerp(b[0], c[0], t) ? tri(a, z0, c, z1, b, z0) : tri(b, z0, c, z1, d, z1);
    return x < lerp(a[0], d[0], t) ? tri(a, z0, c, z1, d, z1) : tri(a, z0, d, z1, b, z0);
  }
  /** What a wheel at height y stands on: terrain, or the bridge deck if it is up there. */
  surface(x: number, z: number, y: number) {
    const g = this.ground(x, z);
    const d = this.deck(x, z);
    return d !== null && y > d - 2.8 ? Math.max(g, d) : g;
  }

  private craterAt(x: number, z: number) {
    let h = 0;
    for (const c of this.craters) {
      const dx = x - c.x,
        dz = z - c.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > c.r * c.r * 3.2) continue;
      const d = Math.sqrt(d2) / c.r;
      if (d < 1) h -= c.depth * (1 - d * d) * (1 - d * d);
      const lip = (d - 1.05) / 0.28;
      h += c.depth * 0.45 * Math.exp(-lip * lip);
    }
    return h;
  }
  bulgeAt(x: number, z: number) {
    let h = 0;
    for (const b of this.bulges) {
      const dx = x - b.x,
        dz = z - b.z;
      const d2 = (dx * dx + dz * dz) / (b.r * b.r);
      if (d2 >= 1) continue;
      h = Math.max(h, b.h * (1 - d2) * (1 - d2));
    }
    return h;
  }
  /** Analytic surface height including damage (debris, particles). */
  height(x: number, z: number) {
    return this.base(x, z) + this.damageAt(x, z);
  }

  addCrater(x: number, z: number, r: number, depth: number) {
    for (const c of this.craters) {
      // merge overlapping craters so repeated hits never dig unbounded pits
      if (Math.hypot(c.x - x, c.z - z) < c.r * 0.7) {
        c.r = Math.min(9, Math.max(c.r, r));
        c.depth = Math.min(2.2, Math.max(c.depth, depth));
        return;
      }
    }
    this.craters.push({ x, z, r, depth });
    if (this.craters.length > MAX_CRATERS) this.craters.shift();
  }

  // ------------------------------------------------------------------ formations
  formationsIn(cell: number): Formation[] {
    let v = this.formations.get(cell);
    if (!v) {
      v = cell < 0 ? [] : buildFormations(this, cell);
      this.formations.set(cell, v);
      if (this.formations.size > 24) this.formations.delete(this.formations.keys().next().value!);
    }
    return v;
  }
  formationsBetween(z0: number, z1: number) {
    const out: Formation[] = [];
    for (let c = Math.floor(z0 / CELL); c <= Math.floor(z1 / CELL); c++)
      for (const f of this.formationsIn(c)) if (f.z >= z0 && f.z <= z1) out.push(f);
    return out;
  }
  /** First ambush rock in [z0, z1]. */
  pillarBetween(z0: number, z1: number): { x: number; z: number; side: number } | null {
    const f = this.formationsBetween(z0, z1).find((v) => v.ambush && !this.broken.has(v.id));
    return f ? { x: f.x, z: f.z, side: f.x > this.cx(f.z) ? 1 : -1 } : null;
  }

  // ------------------------------------------------------------------ props
  /** Deterministic props for one 40 m cell. */
  propsIn(cell: number): Prop[] {
    let v = this.props.get(cell);
    if (v) return v;
    const r = new Rng(`${this.seed}/prop/${this.biome}/${cell}`);
    v = [];
    const n = this.biome === "forest" ? 44 : this.biome === "canyon" ? 20 : 10;
    for (let i = 0; i < n; i++) {
      const z = cell * PROP_CELL + r.range(0, PROP_CELL);
      const P = this.paths(z);
      const road = P[r.int(0, P.length - 1)];
      // mostly along the margins, a few in the lanes as real obstacles
      const edge = r.next() < (this.biome === "forest" ? 0.84 : 0.8);
      const du = edge ? r.sign() * r.range(road.w * (P.length > 1 ? 0.85 : 0.68), road.w + 16) : r.range(-road.w * 0.6, road.w * 0.6);
      const x = this.cx(z) + road.off + du;
      let kind: Prop["kind"];
      const k = r.next();
      if (this.biome === "forest") kind = k < 0.72 ? "tree" : k < 0.86 ? "shrub" : k < 0.95 ? "rock" : "boulder";
      else if (this.biome === "canyon") kind = k < 0.45 ? "rock" : k < 0.62 ? "boulder" : k < 0.9 ? "shrub" : "tree";
      else kind = k < 0.55 ? "shrub" : k < 0.85 ? "rock" : "boulder";
      const s = r.range(0.7, 1.45);
      const radius = (kind === "boulder" ? 2.1 : kind === "rock" ? 0.9 : kind === "tree" ? 0.55 : 0.6) * s;
      const mass = kind === "boulder" ? 30000 : kind === "rock" ? 1400 * s : kind === "tree" ? 900 * s : 40;
      if (!edge && kind === "tree") kind = "shrub";
      // immovable boulders stay on the margins; the lanes only hold rocks a truck can shove aside
      if (!edge && kind === "boulder") kind = "rock";
      // nothing may stand inside another road, on the bridge, or in a tunnel
      const u = x - this.cx(z);
      let inside = Infinity;
      for (const p of P) inside = Math.min(inside, Math.abs(u - p.off) - p.w);
      if (edge && P.length > 1 && inside < -2) continue;
      if (road.lift > 0.3 || this.deck(x, z) !== null) continue;
      if (this.tunnelAt(x, z) && kind !== "rock") continue;
      v.push({ id: cell * 64 + i, kind, x, z, y: this.base(x, z), r: radius, s, rot: r.range(0, 6.28), mass: kind === "shrub" ? 40 : mass });
    }
    this.props.set(cell, v);
    if (this.props.size > 60) this.props.delete(this.props.keys().next().value!);
    return v;
  }
  propsAround(z: number, behind: number, ahead: number, out: Prop[] = []) {
    out.length = 0;
    for (let c = Math.floor((z - behind) / PROP_CELL); c <= Math.floor((z + ahead) / PROP_CELL); c++)
      for (const p of this.propsIn(c)) if (!this.smashed.has(p.id)) out.push(p);
    return out;
  }

  /** Clamp a lateral offset to the drivable corridor at z. */
  lane(u: number, z: number, margin = 6) {
    const W = this.width(z) - margin;
    return clamp(u, -W, W);
  }
}
