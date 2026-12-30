/**
 * Infinite, deterministic corridor along +Z. No start or finish: every value is a pure
 * function of position, so chunks can be generated and discarded forever.
 */
import { Noise, Rng, smooth, clamp, lerp } from "../specimens/core/util";
import type { Biome } from "./config";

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
  canyon: { halfWidth: 36, wallHeight: 30, floorAmp: 1.1, floor: 0x7d6252, floorB: 0x93765f, wall: 0x6e4436, wallB: 0x9a6a4c, sky: 0x4d5f73, horizon: 0xbfa792, sun: 0xffd2a1, dust: 0xa68a72, sand: false },
  forest: { halfWidth: 46, wallHeight: 16, floorAmp: 1.6, floor: 0x3f4633, floorB: 0x55543c, wall: 0x3b3f34, wallB: 0x56584a, sky: 0x55666c, horizon: 0x9aa59c, sun: 0xf3e2c0, dust: 0x7c735e, sand: false },
  dunes: { halfWidth: 58, wallHeight: 13, floorAmp: 4.2, floor: 0xb08a5a, floorB: 0xc6a271, wall: 0xa17c50, wallB: 0xbd9664, sky: 0x5a718c, horizon: 0xd8bd95, sun: 0xffdcaa, dust: 0xc7a675, sand: true },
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
/** Length of one set-piece cell: open, then bowl (trap), then fork, repeating. */
const FEATURE_LEN = 420;
const MAX_HALF = 74;
const PILLAR_CELL = 90;

/** A Y split: a rock spine divides the corridor into a left (-1) and right (+1) branch. */
export interface Fork {
  id: number;
  z0: number;
  len: number;
  wedge: number;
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
const SPLIT_LEN = 230;
const PROP_CELL = 40;

export class World {
  readonly def: BiomeDef;
  private noise: Noise;
  private seed: string;
  craters: Crater[] = [];
  bulges: Bulge[] = [];
  private props = new Map<number, Prop[]>();
  readonly smashed = new Set<number>();
  private islandCache = new Map<number, { z0: number; len: number; off: number; w: number; h: number }[]>();

  constructor(
    readonly biome: Biome,
    seed: string,
  ) {
    this.def = BIOMES[biome];
    this.seed = seed;
    this.noise = new Noise(new Rng(seed + biome));
  }

  private pillarCache = new Map<number, Pillar>();

  private kind(cell: number): "open" | "bowl" | "fork" {
    if (cell <= 0) return "open";
    const k = cell % 3;
    return k === 1 ? "bowl" : k === 2 ? "fork" : "open";
  }
  forkIn(cell: number): Fork | null {
    return this.kind(cell) === "fork" ? { id: cell, z0: cell * FEATURE_LEN + 70, len: 250, wedge: 15 } : null;
  }
  bowlIn(cell: number): Bowl | null {
    return this.kind(cell) === "bowl" ? { id: cell, z: cell * FEATURE_LEN + 210 } : null;
  }
  /** First fork whose mouth is still ahead of z. */
  nextFork(z: number): Fork {
    for (let c = Math.max(0, Math.floor(z / FEATURE_LEN)); ; c++) {
      const f = this.forkIn(c);
      if (f && f.z0 > z) return f;
    }
  }
  forkAt(z: number): Fork | null {
    const f = this.forkIn(Math.floor(z / FEATURE_LEN));
    return f && z > f.z0 - 60 && z < f.z0 + f.len ? f : null;
  }
  nextBowl(z: number): Bowl {
    for (let c = Math.max(0, Math.floor(z / FEATURE_LEN)); ; c++) {
      const b = this.bowlIn(c);
      if (b && b.z > z) return b;
    }
  }

  /** Half width of the drivable corridor at z. */
  width(z: number) {
    const W = this.def.halfWidth;
    const cell = Math.floor(z / FEATURE_LEN);
    let extra = 0;
    const b = this.bowlIn(cell);
    if (b) extra = 30 * smooth(180, 95, Math.abs(z - b.z));
    const f = this.forkIn(cell);
    if (f) extra = 34 * smooth(f.z0 - 70, f.z0, z) * smooth(f.z0 + f.len + 70, f.z0 + f.len, z);
    return Math.max(W, Math.min(MAX_HALF, W + extra));
  }
  /** Half width of the rock spine of a fork at z (0 outside forks). */
  wedge(z: number) {
    const f = this.forkIn(Math.floor(z / FEATURE_LEN));
    if (!f) return 0;
    return f.wedge * smooth(f.z0, f.z0 + 50, z) * smooth(f.z0 + f.len, f.z0 + f.len - 45, z);
  }

  pillar(cell: number): Pillar {
    let p = this.pillarCache.get(cell);
    if (!p) {
      const r = new Rng(`${this.seed}/pillar/${cell}`);
      const side = r.sign();
      const z = cell * PILLAR_CELL + r.range(20, PILLAR_CELL - 20);
      const rad = r.range(3.8, 5.5);
      p = { x: this.cx(z) + side * (this.width(z) - 11), z, r: this.wedge(z) > 0 || cell < 2 ? 0 : rad, h: r.range(7, 11), side };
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

  /** Rock islands that split the path into two or three lanes. */
  private islandsIn(cell: number) {
    let v = this.islandCache.get(cell);
    if (!v) {
      const r = new Rng(`${this.seed}/island/${cell}`);
      v = [];
      const roll = r.next();
      if (roll > 0.28) {
        const len = r.range(60, 120);
        const z0 = cell * SPLIT_LEN + r.range(20, SPLIT_LEN - len - 20);
        const offs = roll > 0.78 ? [-this.def.halfWidth * 0.36, this.def.halfWidth * 0.36] : [r.range(-6, 6)];
        // islands never clutter a fork or a trap bowl
        const clear = [z0, z0 + len].every((z) => this.width(z) <= this.def.halfWidth + 0.5);
        if (clear) for (const off of offs) v.push({ z0, len, off, w: r.range(4.5, 8), h: r.range(5, 9) });
      }
      this.islandCache.set(cell, v);
      if (this.islandCache.size > 60) this.islandCache.delete(this.islandCache.keys().next().value!);
    }
    return v;
  }
  islandsNear(z: number) {
    return this.islandsIn(Math.floor(z / SPLIT_LEN));
  }

  /** Corridor floor without walls, islands or damage; leviathan breach heights are measured from this. */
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
    const u = x - this.cx(z);
    const au = Math.abs(u);
    let h = this.floor(x, z);
    const W = this.width(z);
    if (au > W - 2) {
      const n = this.noise.s(x / 19, z / 27);
      const t = smooth(W - 1 + n * 3, W + 9 + n * 4, au);
      // terraced canyon strata
      const raw = t * this.def.wallHeight * (0.8 + 0.35 * this.noise.s(x / 61, z / 73));
      h += this.biome === "canyon" ? lerp(raw, Math.round(raw / 6) * 6, 0.65) : raw;
    }
    const wg = this.wedge(z);
    if (wg > 0 && au < wg + 3) {
      const rise = this.def.wallHeight * (0.7 + 0.25 * this.noise.s(x / 11, z / 17));
      h += smooth(wg + 3, wg - 2.5, au) * rise * Math.min(1, wg / 5);
    }
    const pc = Math.floor(z / PILLAR_CELL);
    const p = this.pillar(pc);
    if (p.r > 0) {
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < p.r + 1.5) h += smooth(p.r + 1.5, p.r - 1.5, d) * p.h;
    }
    for (const i of this.islandsIn(Math.floor(z / SPLIT_LEN))) {
      const k = (z - i.z0) / i.len;
      if (k <= 0 || k >= 1) continue;
      const w = i.w * Math.pow(Math.sin(k * Math.PI), 0.55);
      const d = Math.abs(u - i.off);
      if (d < w + 2.5) h += smooth(w + 2.5, w - 1.2, d) * i.h * Math.min(1, Math.sin(k * Math.PI) * 2.2);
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
  /** Full surface height as seen by wheels. Mirrors the terrain vertex shader. */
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
    const W = this.width(cell * PROP_CELL + PROP_CELL / 2);
    const n = this.biome === "forest" ? 30 : this.biome === "canyon" ? 18 : 10;
    for (let i = 0; i < n; i++) {
      const z = cell * PROP_CELL + r.range(0, PROP_CELL);
      // mostly along the margins, a few in the lanes as real obstacles
      const edge = r.next() < (this.biome === "forest" ? 0.82 : 0.78);
      const u = edge ? r.sign() * r.range(W * 0.62, W + 16) : r.range(-W * 0.6, W * 0.6);
      const x = this.cx(z) + u;
      let kind: Prop["kind"];
      const k = r.next();
      if (this.biome === "forest") kind = k < 0.68 ? "tree" : k < 0.82 ? "shrub" : k < 0.93 ? "rock" : "boulder";
      else if (this.biome === "canyon") kind = k < 0.45 ? "rock" : k < 0.62 ? "boulder" : k < 0.9 ? "shrub" : "tree";
      else kind = k < 0.55 ? "shrub" : k < 0.85 ? "rock" : "boulder";
      const s = r.range(0.7, 1.45);
      const radius = (kind === "boulder" ? 2.1 : kind === "rock" ? 0.9 : kind === "tree" ? 0.55 : 0.6) * s;
      const mass = kind === "boulder" ? 30000 : kind === "rock" ? 1400 * s : kind === "tree" ? 900 * s : 40;
      if (!edge && kind === "tree") kind = "shrub";
      // immovable boulders stay on the margins; the lanes only hold rocks a truck can shove aside
      if (!edge && kind === "boulder") kind = "rock";
      // nothing floats on the fork spine
      if (this.wedge(z) > 0 && Math.abs(u) < this.wedge(z) + 3) continue;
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
