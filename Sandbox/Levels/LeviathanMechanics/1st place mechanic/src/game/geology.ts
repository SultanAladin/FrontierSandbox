/**
 * Low-poly rock structures built from individual blocks laid along splines and arcs, and the
 * rockfall that happens when something breaks them. Pure simulation: rendering is in geoview.ts.
 *
 * Shapes follow real references: arches eroded from fins (thick buttressed feet, thin crown,
 * harder dark caprock), hoodoos under a wider capstone, natural bridges, and talus that sorts
 * itself with the biggest blocks rolling furthest from the wall.
 */
import { Rng } from "../specimens/core/util";
import { SEC, type World } from "./world";

export interface Rock {
  x: number;
  y: number;
  z: number;
  /** half extents */
  sx: number;
  sy: number;
  sz: number;
  rx: number;
  ry: number;
  rz: number;
  geo: number;
  /** 0 base stone, 1 pale stratum, 2 dark caprock */
  tone: number;
}
export interface Structure {
  id: number;
  kind: "arch" | "hoodoo" | "bridge" | "portal" | "talus";
  rocks: Rock[];
  x: number;
  z: number;
  /** arches only */
  span: number;
  height: number;
  broken: boolean;
}
/** A solid capsule: the segment (x, z)-(x2, z2) thickened by r. Circles have both ends equal. */
export interface Obstacle {
  x: number;
  z: number;
  x2: number;
  z2: number;
  r: number;
  top: number;
}
/** Closest point of an obstacle's segment to (px, pz). */
export function nearestOn(o: Obstacle, px: number, pz: number): [number, number] {
  const dx = o.x2 - o.x,
    dz = o.z2 - o.z;
  const l = dx * dx + dz * dz;
  const t = l > 0 ? Math.max(0, Math.min(1, ((px - o.x) * dx + (pz - o.z) * dz) / l)) : 0;
  return [o.x + dx * t, o.z + dz * t];
}
export interface Falling extends Rock {
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wz: number;
  delay: number;
  floorY: number;
  bounced: boolean;
  rest: boolean;
  hit: Set<number>;
}
export interface GeoEvent {
  type: "break" | "land";
  x: number;
  y: number;
  z: number;
  size: number;
}

const G = 24;

export class Geology {
  private cells = new Map<number, Structure[]>();
  readonly broken = new Set<number>();
  falling: Falling[] = [];
  rubble: Falling[] = [];
  /** one convex barrier per collapse: a pile can block a lane but never trap a truck inside it */
  barriers: Obstacle[] = [];
  private pending: { t: number; o: Obstacle }[] = [];
  private staticObs = new Map<number, Obstacle[]>();
  events: GeoEvent[] = [];
  /** bumped whenever static geometry changes */
  version = 0;
  collapses = 0;

  constructor(private world: World) {}

  // ------------------------------------------------------------------ generation
  section(id: number): Structure[] {
    let v = this.cells.get(id);
    if (v) return v;
    v = [];
    this.cells.set(id, v);
    if (id >= 0) this.build(id, v);
    if (this.cells.size > 24) {
      const k = this.cells.keys().next().value!;
      this.cells.delete(k);
      this.staticObs.delete(k);
    }
    return v;
  }

  private rock(r: Rng, x: number, y: number, z: number, sx: number, sy: number, sz: number, tone = 0, tilt = 0.25): Rock {
    return { x, y, z, sx, sy, sz, rx: r.range(-tilt, tilt), ry: r.range(0, 6.28), rz: r.range(-tilt, tilt), geo: r.int(0, 2), tone };
  }
  private strata(y: number) {
    return Math.sin(y * 1.15) > 0.35 ? 1 : 0;
  }

  /** An arch: blocks along a catenary-like spline between two feet. */
  private arch(r: Rng, id: number, cxu: number, z: number, span: number, height: number): Structure {
    const w = this.world;
    const x0 = w.cx(z) + cxu;
    const base = w.floor(x0, z);
    const rocks: Rock[] = [];
    const skew = r.range(-2.2, 2.2);
    const at = (t: number) => {
      const a = t * Math.PI;
      return [x0 - span * Math.cos(a), base + height * Math.pow(Math.max(0, Math.sin(a)), 0.62), z + skew * (t - 0.5)] as const;
    };
    // walk the spline at even arc length
    let prev = at(0),
      acc = 1.6;
    for (let i = 1; i <= 160; i++) {
      const t = i / 160,
        p = at(t);
      acc += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
      prev = p;
      if (acc < 1.55 && i < 160) continue;
      acc = 0;
      const crown = Math.sin(t * Math.PI);
      const thick = 2.5 - 1.15 * crown;
      for (const layer of [-1, 1])
        rocks.push(this.rock(r, p[0] + r.range(-0.3, 0.3), p[1] + r.range(-0.3, 0.3), p[2] + layer * thick * 0.55, thick * r.range(0.8, 1.1), thick * r.range(0.65, 0.9), thick * r.range(0.75, 1), this.strata(p[1])));
      // hard caprock slabs over the upper third
      if (crown > 0.82) rocks.push(this.rock(r, p[0], p[1] + thick * 0.9, p[2], thick * 1.25, thick * 0.45, thick * 1.5, 2, 0.1));
    }
    // buttresses
    for (const s of [-1, 1]) {
      const fx = x0 + s * span;
      for (let k = 0; k < 6; k++) {
        const h = k * 0.75;
        rocks.push(this.rock(r, fx + s * r.range(0.2, 1.6) * (1 - k / 7), base + h, z + r.range(-2, 2) + skew * (s * 0.5), r.range(1.5, 2.4) * (1 - k / 11), r.range(1, 1.6), r.range(1.5, 2.4) * (1 - k / 11), this.strata(base + h)));
      }
    }
    return { id, kind: "arch", rocks, x: x0, z, span, height: base + height, broken: false };
  }

  /** Stacked column under a wider capstone. */
  private hoodoo(r: Rng, id: number, x: number, z: number, scale: number): Structure {
    const base = this.world.floor(x, z);
    const rocks: Rock[] = [];
    let y = base,
      s = 2.3 * scale;
    const n = r.int(3, 5);
    for (let k = 0; k < n; k++) {
      const h = s * r.range(0.6, 0.85);
      y += h * 0.8;
      rocks.push(this.rock(r, x + r.range(-0.3, 0.3), y, z + r.range(-0.3, 0.3), s, h, s, k & 1, 0.12));
      y += h * 0.65;
      s *= r.range(0.7, 0.85);
    }
    rocks.push(this.rock(r, x, y + 0.5 * scale, z, s * 1.85, s * 0.6, s * 1.7, 2, 0.14));
    for (let k = 0; k < 5; k++) {
      const a = r.range(0, 6.28),
        d = r.range(2, 3.4) * scale;
      const q = r.range(0.35, 0.9);
      rocks.push(this.rock(r, x + Math.cos(a) * d, base + q * 0.3, z + Math.sin(a) * d, q, q * 0.7, q, 0, 0.6));
    }
    return { id, kind: "hoodoo", rocks, x, z, span: 2.3 * scale, height: y, broken: false };
  }

  /** A thick natural bridge across one path: a water-cut span with an arched underside. */
  private bridge(r: Rng, id: number, path: number, z: number): Structure {
    const w = this.world;
    const lane = w.lane_(z, path);
    const x0 = w.cx(z) + lane.c;
    const base = w.floor(x0, z);
    const half = lane.hw + 5;
    const rocks: Rock[] = [];
    for (let u = -half; u <= half; u += 2.1) {
      const k = Math.abs(u) / half;
      // thicker toward the abutments
      const under = base + 10.4 - 4.2 * Math.pow(k, 4);
      for (const dz of [-3, 0, 3]) {
        rocks.push(this.rock(r, x0 + u + r.range(-0.3, 0.3), under + r.range(-0.2, 0.3), z + dz + r.range(-0.4, 0.4), 1.75, 1.35 + k, 2.1, this.strata(under), 0.16));
        rocks.push(this.rock(r, x0 + u + r.range(-0.5, 0.5), under + 2.2 + k + r.range(-0.3, 0.5), z + dz * 0.9, 1.8, 1.05, 2, 2, 0.14));
      }
      if (r.chance(0.3)) rocks.push(this.rock(r, x0 + u, under + 4.2 + k, z + r.range(-3, 3), r.range(0.8, 1.7), r.range(0.7, 1.4), r.range(0.8, 1.7), 0, 0.5));
    }
    for (const s of [-1, 1])
      for (let h = 0; h < 8; h += 1.8) rocks.push(this.rock(r, x0 + s * (lane.hw + 3.6 + h * 0.12), base + h, z + r.range(-2, 2), 2.6, 1.6, 3.4, this.strata(h)));
    return { id, kind: "bridge", rocks, x: x0, z, span: half, height: base + 10, broken: false };
  }

  /** Voussoirs round a tunnel mouth, piled along the same arc as the vault. */
  private portal(r: Rng, id: number, path: number, z: number): Structure {
    const w = this.world;
    const lane = w.lane_(z, path);
    const x0 = w.cx(z) + lane.c;
    const base = w.floor(x0, z);
    const rocks: Rock[] = [];
    const rx = lane.hw + 4.6;
    for (let a = 0; a <= Math.PI + 0.01; a += 1.9 / rx) {
      const x = x0 + rx * Math.cos(a),
        y = base + 12.3 * Math.pow(Math.max(0, Math.sin(a)), 0.6);
      rocks.push(this.rock(r, x, y, z + r.range(-0.7, 0.7), r.range(1.8, 2.5), r.range(1.5, 2.1), r.range(1.6, 2.4), this.strata(y), 0.3));
      if (r.chance(0.6)) rocks.push(this.rock(r, x + Math.cos(a) * 2.6, y + 2 + r.range(0, 1.5), z + r.range(-1, 2), r.range(1.4, 2.8), r.range(1, 2), r.range(1.4, 2.8), r.chance(0.5) ? 2 : 0, 0.4));
    }
    return { id, kind: "portal", rocks, x: x0, z, span: rx, height: base + 12, broken: false };
  }

  /** Decorative wall-foot debris and buttress ribs, sorted small at the wall to large outward. */
  private talus(r: Rng, id: number, z0: number): Structure {
    const w = this.world;
    const rocks: Rock[] = [];
    for (let z = z0; z < z0 + SEC; z += r.range(16, 34)) {
      const lanes = w.lanes(z);
      const l = r.pick(lanes);
      const s = r.sign();
      const edge = l.c + s * (l.hw + 1.5);
      const x = w.cx(z) + edge;
      // never drop scenery into a neighbouring path or onto the bridge
      if (w.sdf(x, z) < 0.6 || w.deckTop(x, z) !== -Infinity) continue;
      for (let k = 0; k < 9; k++) {
        const out = r.next();
        const q = 0.45 + (1 - out) * 0.0 + out * r.range(0.4, 1.3);
        const px = x + s * (1 - out) * r.range(1, 3.5),
          pz = z + r.range(-4, 4);
        if (w.sdf(px, pz) < 0.2) continue;
        rocks.push(this.rock(r, px, w.base(px, pz) + q * 0.3, pz, q, q * 0.75, q, k & 1, 0.7));
      }
      if (r.chance(0.45) && w.biome !== "dunes") {
        // a rib of blocks climbing the wall on a curved spline
        const bend = r.range(-5, 5);
        for (let t = 0; t <= 1; t += 0.11) {
          const px = x + s * (1 + t * 6.5),
            pz = z + bend * Math.sin(t * Math.PI);
          if (w.sdf(px, pz) < 0.6) continue;
          const q = 2.5 * (1 - t * 0.55);
          rocks.push(this.rock(r, px, w.base(px, pz) + q * 0.35, pz, q, q * r.range(0.9, 1.5), q, this.strata(t * 14), 0.22));
        }
      }
    }
    return { id, kind: "talus", rocks, x: w.cx(z0), z: z0 + SEC / 2, span: 0, height: 0, broken: false };
  }

  private build(id: number, out: Structure[]) {
    const w = this.world;
    const s = w.section(id);
    const r = new Rng(`${w.seed}/geo/${id}`);
    let n = id * 64;
    const nid = () => n++;
    out.push(this.talus(r, nid(), s.z0));

    /** free-standing arch inside a corridor of half width hw centred on offset c */
    const arch = (z: number, c: number, hw: number) => {
      const span = Math.min(hw + 1.2, r.range(10.5, 15.5));
      const slack = Math.max(0, hw - span);
      out.push(this.arch(r, nid(), c + r.range(-slack, slack), z, span, r.range(11.5, 14)));
    };

    if (s.offs.length > 1) {
      if (s.tunnel) {
        out.push(this.portal(r, nid(), s.tunnel.path, s.tunnel.z0));
        out.push(this.portal(r, nid(), s.tunnel.path, s.tunnel.z1));
      }
      if (s.underpass) out.push(this.bridge(r, nid(), s.underpass.path, s.underpass.z));
      // destructible arches on the other paths
      for (let i = 0; i < s.offs.length; i++) {
        if (s.kind === "cross") {
          if (i === 1) {
            for (const z of [s.a + 85, s.b - 75]) {
              const l = w.lane_(z, i);
              arch(z, l.c, l.hw);
            }
          }
          continue;
        }
        if (s.tunnel?.path === i) continue;
        const z = s.underpass?.path === i ? s.a + r.range(265, 290) : s.a + r.range(120, 150);
        const l = w.lane_(z, i);
        arch(z, l.c, l.hw);
        if (s.underpass?.path !== i) {
          const z2 = s.a + r.range(245, 290);
          const l2 = w.lane_(z2, i);
          arch(z2, l2.c, l2.hw);
        }
      }
      // a gateway on the merged course before the mouth
      if (id > 0) arch(s.z0 + 45, 0, w.width(s.z0 + 45));
      else arch(105, 0, 15);
    } else {
      const zs = s.kind === "bowl" ? [s.z0 + 50, s.z0 + 450] : [s.z0 + 90, s.z0 + 240, s.z0 + 390];
      for (const z of zs) arch(z, r.range(-0.3, 0.3) * w.width(z), w.width(z));
    }

    // hoodoos and boulder stacks standing on the ground in the wider stretches
    for (let z = s.z0 + 60; z < s.z0 + SEC - 20; z += r.range(38, 70)) {
      const lanes = w.lanes(z);
      const l = r.pick(lanes);
      if (l.hw < 15 || (s.kind === "bowl" && Math.abs(z - s.z0 - 260) < 90)) continue;
      const u = l.c + r.sign() * r.range(l.hw * 0.25, l.hw - 7);
      const x = w.cx(z) + u;
      if (w.deckTop(x, z) !== -Infinity) continue;
      if (out.some((o) => (o.kind === "arch" || o.kind === "bridge") && Math.abs(o.z - z) < 16)) continue;
      if (s.tunnel && z > s.tunnel.z0 - 8 && z < s.tunnel.z1 + 8) continue;
      out.push(this.hoodoo(r, nid(), x, z, r.range(0.75, 1.25)));
    }
  }

  // ------------------------------------------------------------------ queries
  private obstaclesOf(id: number) {
    let v = this.staticObs.get(id);
    if (v) return v;
    v = [];
    for (const s of this.section(id)) {
      if (s.kind === "hoodoo") v.push({ x: s.x, z: s.z, x2: s.x, z2: s.z, r: s.span * 0.95, top: s.height });
      else if (s.kind === "arch") {
        for (const side of [-1, 1]) {
          const x = s.x + side * (s.span + 0.3);
          v.push({ x, z: s.z, x2: x, z2: s.z, r: 2.2, top: this.world.floor(s.x, s.z) + 5 });
        }
      }
    }
    for (let cell = Math.ceil((id * SEC) / 90); cell * 90 < (id + 1) * SEC; cell++) {
      const p = this.world.pillar(cell);
      if (p.r > 0) v.push({ x: p.x, z: p.z, x2: p.x, z2: p.z, r: p.r + 0.7, top: this.world.floor(p.x, p.z) + p.h });
    }
    this.staticObs.set(id, v);
    return v;
  }
  private found: Obstacle[] = [];
  /** Solid circles within `range` of z. The returned array is reused. */
  obstacles(z: number, range: number) {
    const out = this.found;
    out.length = 0;
    for (let id = Math.floor((z - range) / SEC); id <= Math.floor((z + range) / SEC); id++)
      for (const o of this.obstaclesOf(id)) if (Math.abs(o.z - z) < range) out.push(o);
    for (const o of this.barriers) if (Math.abs(o.z - z) < range + 4) out.push(o);
    return out;
  }
  /** First standing arch whose z is in [z0, z1]. */
  archBetween(z0: number, z1: number): Structure | null {
    let best: Structure | null = null;
    for (let id = Math.floor(z0 / SEC); id <= Math.floor(z1 / SEC); id++)
      for (const s of this.section(id)) if (s.kind === "arch" && !s.broken && !this.broken.has(s.id) && s.z >= z0 && s.z <= z1 && (!best || s.z < best.z)) best = s;
    return best;
  }
  /** Does a sphere touch the upper part of a standing arch? */
  touches(a: Structure, x: number, y: number, z: number, r: number) {
    if (Math.abs(z - a.z) > r + 4 || Math.abs(x - a.x) > a.span + r + 3) return false;
    const floor = this.world.floor(x, z);
    if (y + r < floor + 2) return false;
    for (let i = 0; i < a.rocks.length; i += 2) {
      const k = a.rocks[i];
      const dx = k.x - x,
        dy = k.y - y,
        dz = k.z - z,
        need = r * 0.85 + k.sx * 0.7;
      if (dx * dx + dy * dy + dz * dz < need * need && k.y > floor + 3) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ destruction
  private drop(src: Rock, tx: number, tz: number, delay: number): Falling {
    const w = this.world;
    const floorY = w.floor(tx, tz) + src.sy * 0.45;
    const t = Math.max(0.35, Math.sqrt((2 * Math.max(0.5, src.y - floorY)) / G));
    return {
      ...src,
      vx: (tx - src.x) / t,
      vy: 0,
      vz: (tz - src.z) / t,
      wx: (Math.random() - 0.5) * 5,
      wz: (Math.random() - 0.5) * 5,
      delay,
      floorY,
      bounced: false,
      rest: false,
      hit: new Set(),
    };
  }

  /**
   * Bring an arch down. The rubble is thrown toward `dir` (the side the leviathan leaves by) and
   * covers that half of the gateway, so the other half is always a way through.
   */
  shatter(a: Structure, dir: number) {
    if (a.broken || this.broken.has(a.id)) return;
    a.broken = true;
    this.broken.add(a.id);
    this.collapses++;
    const w = this.world;
    const side = dir >= 0 ? 1 : -1;
    const floor = w.floor(a.x, a.z);
    const keep: Rock[] = [];
    // the barrier stops here (measured toward the blocked side), leaving at least 7 m of road
    const off = Math.max(0.4, 14.5 - a.span);
    for (const k of a.rocks) {
      // stumps of both buttresses stay standing
      if (k.y < floor + 3.2 && Math.abs(Math.abs(k.x - a.x) - a.span) < 3) {
        keep.push(k);
        continue;
      }
      const q = Math.random();
      // talus sorting: large blocks run furthest into the road
      const reach = k.sx > 1.6 ? q * 0.55 : 0.35 + q * 0.65;
      const tx = a.x + side * (off + reach * (a.span - off)) + (Math.random() - 0.5) * 2;
      // lie along the barrier: angled so traffic is steered off toward the open side
      const along = Math.max(0, Math.min(1, ((tx - a.x) * side - off) / Math.max(1, a.span - off)));
      const tz = a.z + 4 - along * 8 + (Math.random() - 0.5) * 3;
      const f = this.drop(k, tx, tz, (Math.abs(k.x - a.x) / a.span) * 0.3 + Math.random() * 0.12);
      f.sx *= 0.9;
      f.sz *= 0.9;
      this.falling.push(f);
    }
    a.rocks = keep;
    this.pending.push({ t: 1, o: { x: a.x + side * a.span, z: a.z - 4, x2: a.x + side * off, z2: a.z + 4, r: 2.1, top: floor + 2.6 } });
    this.version++;
    this.events.push({ type: "break", x: a.x, y: a.height, z: a.z, size: a.span });
  }

  /** Blocks torn off a cliff at (x, z) spill inward over part of the path. */
  cliffFall(z: number, path: number, side: number) {
    const w = this.world;
    const r = new Rng(`${w.seed}/fall/${Math.floor(z)}/${this.collapses}`);
    const l = w.lane_(z, path);
    const edge = w.cx(z) + l.c + side * l.hw;
    // never let one spill cover more than 40% of the path
    const reach = Math.min(9, l.hw * 0.8);
    for (let i = 0; i < 16; i++) {
      const q = r.next();
      const s = 0.45 + q * r.range(0.5, 1.35);
      const rock = this.rock(r, edge + side * r.range(3, 6), w.floor(edge, z) + r.range(11, 20), z + r.range(-6, 6), s, s * 0.75, s, i & 1, 0.8);
      const tz = z + r.range(-7, 7);
      const tx = w.cx(tz) + l.c + side * (l.hw - q * reach + 0.5);
      this.falling.push(this.drop(rock, tx, tz, r.range(0, 0.7)));
    }
    this.pending.push({ t: 1.2, o: { x: edge + side * 1.5, z: z - 5, x2: edge - side * Math.max(0, reach - 2.5), z2: z + 3, r: 1.8, top: w.floor(edge, z) + 2 } });
    this.collapses++;
    this.events.push({ type: "break", x: edge + side * 3, y: w.floor(edge, z) + 14, z, size: 8 });
  }

  update(dt: number, cars: { id: number; x: number; y: number; z: number; alive: boolean; impact: (vx: number, vz: number, size: number) => void }[]) {
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      if ((p.t -= dt) > 0) continue;
      this.barriers.push(p.o);
      this.pending.splice(i, 1);
    }
    let j = 0;
    for (const f of this.falling) {
      if (f.delay > 0) {
        f.delay -= dt;
        this.falling[j++] = f;
        continue;
      }
      f.vy -= G * dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.z += f.vz * dt;
      f.rx += f.wx * dt;
      f.rz += f.wz * dt;
      if (f.vy < -5)
        for (const c of cars) {
          if (!c.alive || f.hit.has(c.id)) continue;
          if (Math.hypot(c.x - f.x, c.y + 0.8 - f.y, c.z - f.z) < f.sx + 1.6) {
            f.hit.add(c.id);
            c.impact(f.vx, f.vz, f.sx);
          }
        }
      if (f.y <= f.floorY && f.vy < 0) {
        f.y = f.floorY;
        if (!f.bounced) {
          f.bounced = true;
          if (f.sx > 0.9) this.events.push({ type: "land", x: f.x, y: f.floorY, z: f.z, size: f.sx });
          f.vy = -f.vy * 0.18;
          f.vx *= 0.12;
          f.vz *= 0.12;
          f.wx *= 0.3;
          f.wz *= 0.3;
        } else {
          f.rest = true;
          this.rubble.push(f);
          continue;
        }
      }
      this.falling[j++] = f;
    }
    this.falling.length = j;
  }

  /** Forget rubble everybody has passed. */
  prune(z: number) {
    if (this.rubble.length && this.rubble.some((f) => f.z < z)) {
      this.rubble = this.rubble.filter((f) => f.z >= z);
      this.barriers = this.barriers.filter((o) => o.z >= z);
    }
  }
}
