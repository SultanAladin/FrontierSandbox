/**
 * Infinite, deterministic course along +Z, built from 520 m sections:
 *   two-way split, three-way split, amphitheatre (bowl), rock-bridge crossover.
 * Every path is a centre offset + half width that varies along z; the drivable area is their
 * union, and everything outside it rises into rock. Paths always merge again.
 */
import { Noise, Rng, smooth, clamp, lerp } from "../specimens/core/util";
import type { Biome } from "./config";
import { Geology } from "./geology";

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
  canyon: { halfWidth: 30, wallHeight: 28, floorAmp: 1.1, floor: 0x7d6252, floorB: 0x93765f, wall: 0x6e4436, wallB: 0xa8714c, sky: 0x4d5f73, horizon: 0xbfa792, sun: 0xffd2a1, dust: 0xa68a72, sand: false },
  forest: { halfWidth: 34, wallHeight: 15, floorAmp: 1.5, floor: 0x3f4633, floorB: 0x55543c, wall: 0x45463a, wallB: 0x66685a, sky: 0x55666c, horizon: 0x9aa59c, sun: 0xf3e2c0, dust: 0x7c735e, sand: false },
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

export const MAX_CRATERS = 48;
export const MAX_BULGES = 96;
export const SEC = 520;
/** Crossover bridge: deck height, half width, flat span half length, total half length. */
export const DECK_H = 9;
export const DECK_HW = 9.5;
export const DECK_SPAN = 36;
export const DECK_END = 86;
const PILLAR_CELL = 90;
const PROP_CELL = 40;

export type SectionKind = "open" | "bowl" | "split2" | "split3" | "cross";
export interface Lane {
  /** lateral offset from the course centre */
  c: number;
  hw: number;
}
export interface Section {
  id: number;
  kind: SectionKind;
  z0: number;
  /** split extent */
  a: number;
  b: number;
  offs: number[];
  hws: number[];
  tunnel: { path: number; z0: number; z1: number } | null;
  underpass: { path: number; z: number } | null;
  /** crossover bridge centre (NaN if none) */
  zm: number;
}
/** A split that the pack can block. */
export interface Fork {
  id: number;
  z0: number;
  len: number;
  n: number;
}
/** A wide amphitheatre where the pack can close a ring. */
export interface Bowl {
  id: number;
  z: number;
}
/** A rock stack near the margin that leviathans hide behind. */
export interface Pillar {
  x: number;
  z: number;
  r: number;
  h: number;
  side: number;
}

export class World {
  readonly def: BiomeDef;
  private noise: Noise;
  readonly seed: string;
  craters: Crater[] = [];
  bulges: Bulge[] = [];
  private props = new Map<number, Prop[]>();
  readonly smashed = new Set<number>();
  private sections = new Map<number, Section>();
  private pillarCache = new Map<number, Pillar>();
  private laneZ = NaN;
  private laneV: Lane[] = [];
  readonly geo: Geology;

  constructor(
    readonly biome: Biome,
    seed: string,
  ) {
    this.def = BIOMES[biome];
    this.seed = seed;
    this.noise = new Noise(new Rng(seed + biome));
    this.geo = new Geology(this);
  }

  // ------------------------------------------------------------------ sections
  section(id: number): Section {
    let s = this.sections.get(id);
    if (s) return s;
    const r = new Rng(`${this.seed}/section/${id}`);
    let kind: SectionKind = "open";
    if (id >= 0) {
      if (this.biome === "dunes") kind = id % 3 === 1 ? "bowl" : "open";
      else kind = (["split2", "split3", "bowl", "cross"] as const)[id % 4];
    }
    const z0 = id * SEC;
    s = { id, kind, z0, a: z0 + 90, b: z0 + 460, offs: [0], hws: [this.def.halfWidth], tunnel: null, underpass: null, zm: NaN };
    if (kind === "split2") {
      s.offs = [-31, 31];
      s.hws = r.shuffle([9.5, 17]);
      const t = r.int(0, 1);
      s.tunnel = { path: t, z0: s.a + 135, z1: s.a + 240 };
      s.underpass = { path: 1 - t, z: s.a + r.range(170, 200) };
    } else if (kind === "split3") {
      s.offs = [-44, 0, 44];
      s.hws = r.shuffle([8.5, 13.5, 11]);
      const t = r.int(0, 2);
      s.tunnel = { path: t, z0: s.a + 130, z1: s.a + 225 };
      s.underpass = { path: (t + 1) % 3, z: s.a + r.range(180, 210) };
    } else if (kind === "cross") {
      s.a = z0 + 60;
      s.b = z0 + 480;
      s.offs = [-30, 30];
      s.hws = [11.5, 11.5];
      s.zm = z0 + 270;
    }
    this.sections.set(id, s);
    if (this.sections.size > 40) this.sections.delete(this.sections.keys().next().value!);
    return s;
  }
  sectionAt(z: number) {
    return this.section(Math.floor(z / SEC));
  }

  /** Half width of the undivided course at z: wide basins and tight narrows. */
  width(z: number) {
    const W = this.def.halfWidth;
    if (this.biome === "dunes") {
      const s = this.sectionAt(z);
      return W + (s.kind === "bowl" ? 12 * smooth(170, 90, Math.abs(z - s.z0 - 260)) : 0) + this.noise.s(z / 190, 55) * 8;
    }
    const n = this.noise.s(z / 120, 31.7);
    let w = W * (1 + 0.42 * clamp(n * 1.5, -1, 1));
    // regular pinch points between sections
    const local = z - Math.floor(z / SEC) * SEC;
    if (z > SEC * 0.5) w = lerp(w, W * 0.52, smooth(42, 8, Math.min(local, SEC - local)));
    // the starting grid needs room
    w = lerp(w, W * 1.1, smooth(130, 60, z));
    const s = this.sectionAt(z);
    if (s.kind === "bowl") w = lerp(w, 58, smooth(180, 90, Math.abs(z - s.z0 - 260)));
    return w;
  }

  /** The paths available at z. One entry where the course is merged. Never mutate the result. */
  lanes(z: number): Lane[] {
    if (z === this.laneZ) return this.laneV;
    const s = this.sectionAt(z);
    const W = this.width(z);
    let out: Lane[];
    if (s.offs.length === 1 || z <= s.a - 10 || z >= s.b + 10) out = [{ c: 0, hw: W }];
    else {
      const ko = smooth(s.a, s.a + 95, z) * smooth(s.b, s.b - 95, z);
      const kw = smooth(s.a - 10, s.a + 55, z) * smooth(s.b + 10, s.b - 55, z);
      const cross = s.kind === "cross";
      const swap = cross ? 1 - 2 * smooth(s.zm - 100, s.zm + 100, z) : 1;
      out = s.offs.map((o, i) => ({
        c: o * ko * swap,
        hw: lerp(W, cross ? s.hws[i] : s.hws[i] * (1 + 0.2 * this.noise.s(z / 42, i * 9.3 + s.id)), kw),
      }));
    }
    this.laneZ = z;
    this.laneV = out;
    return out;
  }
  lane_(z: number, i: number): Lane {
    const l = this.lanes(z);
    return l[Math.min(i, l.length - 1)];
  }
  nearestLane(x: number, z: number) {
    const u = x - this.cx(z);
    const l = this.lanes(z);
    let best = 0,
      bd = 1e9;
    for (let i = 0; i < l.length; i++) {
      const d = Math.abs(u - l[i].c) - l[i].hw;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }
  /** Signed distance to the drivable area: negative inside, positive in rock. */
  sdf(x: number, z: number) {
    const u = x - this.cx(z);
    let d = 1e9;
    for (const l of this.lanes(z)) d = Math.min(d, Math.abs(u - l.c) - l.hw);
    return d;
  }

  /** First split whose mouth is still ahead of z. */
  nextFork(z: number): Fork | null {
    for (let id = Math.max(0, Math.floor(z / SEC)), k = 0; k < 8; k++, id++) {
      const s = this.section(id);
      if (s.offs.length > 1 && s.a + 55 > z) return { id, z0: s.a + 55, len: s.b - s.a - 110, n: s.offs.length };
    }
    return null;
  }
  nextBowl(z: number): Bowl {
    for (let id = Math.max(0, Math.floor(z / SEC)); ; id++) {
      const s = this.section(id);
      if (s.kind === "bowl" && s.z0 + 260 > z) return { id, z: s.z0 + 260 };
    }
  }

  // ------------------------------------------------------------------ crossover deck
  /** Top of the crossover bridge (or its ramps) over (x, z); -Infinity when there is none. */
  deckTop(x: number, z: number) {
    const s = this.sectionAt(z);
    const dz = Math.abs(z - s.zm);
    if (!(dz < DECK_END)) return -Infinity;
    const c = this.cx(z) + this.lane_(z, 0).c;
    if (Math.abs(x - c) > DECK_HW) return -Infinity;
    return this.floor(c, z) + DECK_H * smooth(DECK_END, DECK_SPAN, dz);
  }
  /** What wheels rest on for a body at height y: terrain, or the deck if the body is on it. */
  surface(x: number, z: number, y: number) {
    const h = this.height(x, z);
    const d = this.deckTop(x, z);
    if (d === -Infinity) return h;
    const solid = Math.abs(z - this.sectionAt(z).zm) > DECK_SPAN;
    return solid || y > d - 2.4 ? Math.max(h, d) : h;
  }
  /** Underside of any roof above (x, z) for something at height y; Infinity in the open. */
  roofAt(x: number, z: number, y: number) {
    const s = this.sectionAt(z);
    const u = x - this.cx(z);
    const under = (path: number) => {
      const l = this.lane_(z, path);
      return Math.abs(u - l.c) < l.hw + 4;
    };
    if (s.tunnel && z > s.tunnel.z0 && z < s.tunnel.z1 && under(s.tunnel.path)) return this.floor(x, z) + 9;
    if (s.underpass && Math.abs(z - s.underpass.z) < 6 && under(s.underpass.path)) return this.floor(x, z) + 8;
    if (Math.abs(z - s.zm) <= DECK_SPAN) {
      const d = this.deckTop(x, z);
      if (d !== -Infinity && y < d - 2.4) return d - 1.6;
    }
    return Infinity;
  }

  // ------------------------------------------------------------------ pillars
  pillar(cell: number): Pillar {
    let p = this.pillarCache.get(cell);
    if (!p) {
      const r = new Rng(`${this.seed}/pillar/${cell}`);
      const side = r.sign();
      const z = cell * PILLAR_CELL + r.range(20, PILLAR_CELL - 20);
      const rad = r.range(3.8, 5.5);
      const s = this.sectionAt(z);
      const split = s.offs.length > 1 && z > s.a - 30 && z < s.b + 30;
      p = { x: this.cx(z) + side * (this.width(z) - 10), z, r: split || cell < 2 || this.width(z) < 24 ? 0 : rad, h: r.range(7, 11), side };
      this.pillarCache.set(cell, p);
      if (this.pillarCache.size > 80) this.pillarCache.delete(this.pillarCache.keys().next().value!);
    }
    return p;
  }
  /** First ambush pillar in [z0, z1]. */
  pillarBetween(z0: number, z1: number): Pillar | null {
    for (let c = Math.floor(z0 / PILLAR_CELL); c <= Math.floor(z1 / PILLAR_CELL); c++) {
      const p = this.pillar(c);
      if (p.r > 0 && p.z >= z0 && p.z <= z1) return p;
    }
    return null;
  }

  /** Course centre line. */
  cx(z: number) {
    return this.noise.s(z / 480, 3.7) * 30 + this.noise.s(z / 190, 9.1) * 8;
  }
  /** Unit tangent of the course at z (x, z). */
  tangent(z: number): [number, number] {
    const dx = (this.cx(z + 6) - this.cx(z - 6)) / 12;
    const l = Math.hypot(dx, 1);
    return [dx / l, 1 / l];
  }

  /** Floor without walls or damage; leviathan breach heights are measured from this. */
  floor(x: number, z: number) {
    const a = this.def.floorAmp;
    if (this.biome === "dunes") {
      const ridge = 1 - Math.abs(this.noise.s((x + z * 0.35) / 58, z / 90));
      return ridge * ridge * a + this.noise.s(x / 23, z / 31) * 0.5;
    }
    return this.noise.s(x / 47, z / 53) * a + this.noise.s(x / 13, z / 15) * a * 0.16;
  }

  /** Static terrain (no craters or bulges). */
  base(x: number, z: number) {
    let h = this.floor(x, z);
    const d = this.sdf(x, z);
    if (d > -3) {
      const n = this.noise.s(x / 19, z / 27);
      // the rise starts outside the wheel track, so a truck hugging the wall never clips into it
      const t = smooth(0.8 + n * 0.5, 8 + n * 3, d);
      if (t > 0) {
        // terraced canyon strata
        const raw = t * this.def.wallHeight * (0.8 + 0.35 * this.noise.s(x / 61, z / 73));
        h += this.biome === "canyon" ? lerp(raw, Math.round(raw / 6) * 6, 0.65) : raw;
      }
    }
    const p = this.pillar(Math.floor(z / PILLAR_CELL));
    if (p.r > 0) {
      const pd = Math.hypot(x - p.x, z - p.z);
      if (pd < p.r + 0.6) h += smooth(p.r + 0.6, p.r - 2, pd) * p.h;
    }
    return h;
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
  /** Full ground surface. Mirrors the terrain vertex shader. */
  height(x: number, z: number) {
    return this.base(x, z) + this.craterAt(x, z) + this.bulgeAt(x, z);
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

  /** Deterministic props for one 40 m cell. */
  propsIn(cell: number): Prop[] {
    let v = this.props.get(cell);
    if (v) return v;
    const r = new Rng(`${this.seed}/prop/${this.biome}/${cell}`);
    v = [];
    const n = this.biome === "forest" ? 64 : this.biome === "canyon" ? 34 : 12;
    for (let i = 0; i < n; i++) {
      const z = cell * PROP_CELL + r.range(0, PROP_CELL);
      const lanes = this.lanes(z);
      // mostly along margins and dividers, a few in the lanes as real obstacles
      const edge = r.next() < 0.86;
      let u: number;
      if (edge) {
        const l = r.pick(lanes);
        u = l.c + r.sign() * (l.hw + r.range(-3.5, this.biome === "forest" ? 16 : 6));
      } else {
        const l = r.pick(lanes);
        u = l.c + r.range(-l.hw * 0.65, l.hw * 0.65);
      }
      const x = this.cx(z) + u;
      const d = this.sdf(x, z);
      const k = r.next();
      let kind: Prop["kind"];
      if (this.biome === "forest") kind = k < 0.7 ? "tree" : k < 0.84 ? "shrub" : k < 0.93 ? "rock" : "boulder";
      else if (this.biome === "canyon") kind = k < 0.45 ? "rock" : k < 0.62 ? "boulder" : k < 0.9 ? "shrub" : "tree";
      else kind = k < 0.55 ? "shrub" : k < 0.85 ? "rock" : "boulder";
      const s = r.range(0.7, 1.45);
      const radius = (kind === "boulder" ? 2.1 : kind === "rock" ? 0.9 : kind === "tree" ? 0.55 : 0.6) * s;
      const mass = kind === "boulder" ? 30000 : kind === "rock" ? 1400 * s : kind === "tree" ? 900 * s : 40;
      const inside = d < -3.5;
      // immovable things never stand in a lane
      if (inside && kind === "tree") kind = "shrub";
      if (inside && kind === "boulder") kind = "rock";
      if (!edge && z < 90) continue;
      // no immovable prop beside another solid rock: that makes a pocket
      if (mass > 2500 && kind === "boulder" && this.geo.obstacles(z, 12).some((o) => Math.abs(o.x - x) < o.r + 7)) continue;
      // no vegetation under rock roofs
      if ((kind === "tree" || kind === "shrub") && this.roofAt(x, z, 0) < Infinity) continue;
      // nothing on the bridge ramps
      if (this.deckTop(x, z) !== -Infinity) continue;
      v.push({ id: cell * 128 + i, kind, x, z, y: this.base(x, z), r: radius, s, rot: r.range(0, 6.28), mass: kind === "shrub" ? 40 : mass });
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

  /** Clamp a lateral offset (relative to path i) inside that path; returns the course offset. */
  lane(u: number, z: number, margin = 6, i = 0) {
    const l = this.lane_(z, i);
    const W = Math.max(2, l.hw - margin);
    const scale = Math.min(1, l.hw / 28);
    return l.c + clamp(u * scale, -W, W);
  }
}
