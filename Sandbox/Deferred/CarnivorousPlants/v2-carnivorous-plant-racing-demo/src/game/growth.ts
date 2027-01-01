import * as THREE from "three";
import { G, windAt } from "./materials";
import { K, PartBuilder, Palette, bendMaterial, pointedWidth } from "./parts";
import { Path, RopeSpec, STYLE, heroGeometry, ropeMaterial, ropeRadius } from "./rope";
import { SPECIES, SpeciesId } from "./species";
import type { Flora } from "./flora";
import type { GroundFx, Ridge } from "./ground";
import type { Particles } from "./particles";
import type { Vehicle } from "./vehicle";
import { Barrier, Cap, World } from "./world";
import { Spring, TAU, V3, Vec3, clamp, damp, lerp, rng, smooth } from "./util";

export type Kind = "crawl" | "arch" | "infinity" | "roots" | "weave" | "spiral";
export const BARRIERS: { id: Kind; name: string; note: string }[] = [
  { id: "crawl", name: "Snaking bloom", note: "A flower head slithers across half the road in S-bends and rears. Take the open side." },
  { id: "arch", name: "Twined arch", note: "Two vines twist over the road. Drive underneath, through the hanging tendrils." },
  { id: "infinity", name: "Infinity knot", note: "A figure of eight that crosses over itself. It blocks one side." },
  { id: "roots", name: "Root palisade", note: "Roots tunnel in and burst up as hooks. There is always a gap." },
  { id: "weave", name: "Serpent weave", note: "One long vine arches over, dives under and arches back. Thread the spans." },
  { id: "spiral", name: "Spiral coil", note: "A vine winds inwards on the road and lifts its head from the centre." },
];

export interface Site { kind: Kind; i: number; s: number; sd: number; a0: number; a1: number; lo: number; hi: number; desert: number; x: number; z: number; R: number }

const EXTENT: Record<Kind, [number, number]> = { crawl: [-6, 5], arch: [-3, 3], infinity: [-5, 6], roots: [-3, 4], weave: [-4, 28], spiral: [-7, 5] };
const BLOCK: Record<Kind, [number, number]> = { crawl: [-2.2, 9], arch: [0, 0], infinity: [-2.1, 9], roots: [-1.3, 9], weave: [0, 0], spiral: [-1.9, 9] };

/** Choose where barriers live, before anything is planted, so flowers and trees leave room for them. */
export function planSites(W: World): Site[] {
  const r = rng(771), n = W.track.length, step = W.length / n, out: Site[] = [];
  const order: Kind[] = ["crawl", "arch", "infinity", "roots", "weave", "spiral"];
  let k = 0;
  for (let i = 40; i < n - 40; ) {
    let c = 0; for (let j = -4; j < 12; j++) c = Math.max(c, Math.abs(W.track[(i + j + n) % n].curv));
    if (c > 0.022) { i += 3; continue; }
    const kind = order[k++ % order.length], sd = r() < 0.5 ? -1 : 1, [a0, a1] = EXTENT[kind], [lo, hi] = BLOCK[kind];
    const mid = W.track[(i + Math.round((a0 + a1) / 2 / step) + n) % n], wide = kind === "arch" || kind === "weave";
    out.push({ kind, i, s: W.track[i].s, sd, a0, a1, lo: sd > 0 ? lo : -hi, hi: sd > 0 ? hi : -lo, desert: W.biome(mid.p.x, mid.p.z), x: mid.p.x, z: mid.p.z, R: (a1 - a0) / 2 + 13 });
    for (let a = a0 - 2; a <= a1 + 2; a += 4) { const q = W.track[(i + Math.round(a / step) + n) % n]; W.keepOut.push({ x: q.p.x, z: q.p.z, r: wide ? 15 : 13 }); }
    i += Math.round(r.range(46, 62)) + (kind === "weave" ? 12 : 0);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ looks
type Look = "creeper" | "bramble" | "coil" | "scale" | "vine";
const LOOKS: Record<Look, { style: number; colors: RopeSpec["colors"]; thorns?: RopeSpec["thorns"]; segs: number }> = {
  creeper: { style: STYLE.STEM, colors: ["#78a82c", "#d0dc50", "#b02864", "#000000"], thorns: { every: 0.65, len: 0.46, rad: 0.12, rows: 2, lean: 0.4 }, segs: 16 },
  bramble: { style: STYLE.ROOT, colors: ["#a03a6a", "#d88a70", "#3a0c2a", "#7ac0a0"], thorns: { every: 0.55, len: 0.52, rad: 0.13, rows: 2, lean: -0.45, from: 0.5 }, segs: 16 },
  coil: { style: STYLE.RIB, colors: ["#b0203e", "#e84a60", "#42060f", "#f0a050"], segs: 18 },
  scale: { style: STYLE.SCALE, colors: ["#7a1828", "#d04838", "#e0a868", "#000000"], thorns: { every: 0.9, len: 0.55, rad: 0.13, rows: 1, lean: 0.75, arc: [1.35, 1.8], from: 1.4 }, segs: 22 },
  vine: { style: STYLE.VINE, colors: ["#285424", "#4a8434", "#8ab060", "#35ff8a"], segs: 12 },
};

type P3 = [number, number, number]; // along the road, sideways (towards the rooted side), height above ground
interface Def {
  pts: P3[]; look: Look; r: number; tip: number; delay: number; dur: number;
  head?: { sp: SpeciesId; scale: number }; leaf?: { every: number; size: number };
  helix?: { r: number; turns: number; phase: number };
  hang?: { of: number; at: number }; // dangling tendril from another strand
}

function defsFor(site: Site): Def[] {
  const dry = site.desert > 0.55, mead = site.desert > 0.2 && !dry;
  const leaf = (every: number, size: number) => ({ every: dry ? every * 2.2 : every, size: dry ? size * 0.6 : size });
  switch (site.kind) {
    case "crawl": {
      const sp: SpeciesId = dry ? "serpent" : mead ? "needle" : "lure", look: Look = dry ? "scale" : mead ? "coil" : "creeper";
      return [
        { look, r: 0.82, tip: 0.46, delay: 0, dur: 2.4, head: { sp, scale: 0.54 }, leaf: leaf(0.6, 1.75), pts: [[-0.5, 13, -2.4], [0, 10.8, -0.8], [0.3, 9.2, 0.7], [2.8, 7.4, 2.5], [3.6, 5.2, 0.8], [0.8, 3.8, 0.65], [-2.6, 3.4, 2.9], [-3.4, 1.5, 0.85], [-1.2, 0.0, 0.65], [1.4, -0.2, 1.7], [2.4, -1.2, 2.8], [1.3, -2.0, 3.8], [-0.4, -1.8, 4.3], [-2.1, -1.0, 4.1]] },
        { look: dry ? "coil" : "vine", r: 0.3, tip: 0.05, delay: 0.5, dur: 1.6, leaf: leaf(0.4, 1.15), pts: [[-1.5, 12, -1.6], [-3.0, 9.6, 0.15], [-5.2, 7.6, 0.2], [-4.6, 5.8, 0.3], [-5.6, 4.6, 0.9], [-5.0, 3.8, 1.7], [-4.3, 4.4, 1.9]] },
      ];
    }
    case "infinity": {
      const rad = 0.6, cu = 2.3, W = 3.6, H = 3.2, pts: P3[] = [[5, 12.5, -2.2], [4.4, 10, 0.2], [2.6, cu + W + 0.5, rad]];
      for (let k = 0; k <= 26; k++) { const th = Math.PI / 2 + (k / 26) * 1.86 * Math.PI; pts.push([H * Math.sin(2 * th), cu + W * Math.sin(th), rad + 2.9 * rad * Math.exp(-(((th - TAU) / 0.5) ** 2)) + 2.1 * smooth(2.08 * Math.PI, 2.36 * Math.PI, th)]); }
      pts.push([1.1, 5.0, 2.8]);
      return [{ look: dry ? "scale" : "coil", r: rad, tip: 0.38, delay: 0, dur: 2.7, head: { sp: dry ? "serpent" : mead ? "needle" : "orchid", scale: 0.62 }, leaf: leaf(0.65, 1.4), pts }];
    }
    case "spiral": {
      const rad = 0.62, cu = 2.4, pts: P3[] = [[-6.5, 12.8, -2.2], [-4.8, 10, 0.2], [-2.6, cu + 3.9, rad]];
      for (let k = 0; k <= 44; k++) { const f = k / 44, th = f * TAU * 2.05, R = lerp(3.7, 0.85, f); pts.push([R * Math.sin(th), cu + R * Math.cos(th), rad + 3.1 * smooth(0.64, 1, f) + 1.7 * Math.max(0, Math.sin(th * 2.5)) ** 2 * smooth(0.04, 0.15, f) * (1 - smooth(0.55, 0.7, f))]); }
      pts.push([0.3, cu - 0.1, 4.4], [-0.5, cu - 0.3, 4.6]);
      return [{ look: dry ? "scale" : "creeper", r: rad, tip: 0.38, delay: 0, dur: 2.8, head: { sp: dry ? "serpent" : mead ? "sticky" : "lure", scale: 0.52 }, leaf: leaf(0.6, 1.5), pts }];
    }
    case "roots": {
      const out: Def[] = [], off = [-1.4, 1.0, -0.6, 1.7];
      for (let k = 0; k < 4; k++) {
        const u = -0.4 + 1.95 * k, a = off[k];
        out.push({ look: "bramble", r: 0.62 - k * 0.02, tip: 0.3, delay: k * 0.14, dur: 0.75, leaf: leaf(0.9, 1.0), pts: [[a - 0.4, u, -2.2], [a - 0.2, u, -0.2], [a, u + 0.25, 1.4], [a + 0.25, u + 0.9, 2.3], [a + 0.5, u + 1.8, 1.8], [a + 0.65, u + 2.25, 0.4], [a + 0.7, u + 2.35, -1.8]] });
      }
      out.push({ look: "bramble", r: 0.46, tip: 0.06, delay: 0.55, dur: 0.8, pts: [[2.0, -0.6, -2], [1.9, -0.6, 0.5], [1.3, -0.85, 2.0], [0.5, -0.65, 2.65], [0.1, 0.0, 2.2], [0.4, 0.35, 1.75], [0.75, 0.1, 1.9]] });
      return out;
    }
    case "arch": {
      const axis: P3[] = [[0, 10.8, -2.6], [0.2, 9.4, 0.3], [0.5, 8.4, 3.6], [1.0, 6, 6.2], [0.8, 1.5, 7.3], [-0.2, -3, 7.1], [-1.0, -6.8, 5.8], [-0.6, -8.8, 2.8], [-0.2, -9.5, 0.2], [0, -10.8, -2.6]];
      const look: Look = dry ? "scale" : mead ? "bramble" : "creeper";
      const out: Def[] = [
        { look, r: 0.6, tip: 0.42, delay: 0, dur: 2.3, leaf: leaf(0.4, 2.0), pts: axis, helix: { r: 0.9, turns: 2.6, phase: 0 } },
        { look: "vine", r: 0.36, tip: 0.24, delay: 0.25, dur: 2.3, leaf: leaf(0.5, 1.4), pts: axis, helix: { r: 0.9, turns: 2.6, phase: Math.PI } },
      ];
      for (const [k, f] of [0.34, 0.44, 0.53, 0.61, 0.68].entries()) out.push({ look: "vine", r: 0.13, tip: 0.03, delay: 2.0 + k * 0.1, dur: 1.1, leaf: leaf(0.34, 0.95), pts: [], hang: { of: k % 2, at: f } });
      return out;
    }
    default: {
      const look: Look = dry ? "scale" : "bramble";
      return [{ look, r: 0.72, tip: 0.46, delay: 0, dur: 3.4, head: { sp: dry ? "serpent" : "lily", scale: 0.6 }, leaf: leaf(0.55, 1.85), pts: [[-3, 12.4, -2.4], [-1, 10, -0.8], [0.4, 8.7, 1.4], [2, 5.5, 5.5], [3.4, 0, 6.7], [4.8, -5.2, 5.5], [6.2, -8.5, 1.4], [7.2, -9.5, -1.8], [9, -9.8, -2.7], [10.6, -9.1, -0.7], [11.6, -8.3, 2.1], [13, -5, 5.7], [14.4, 0, 6.9], [15.8, 5.2, 5.5], [17.2, 8.6, 1.4], [18.2, 9.6, -1.8], [20, 9.7, -2.7], [21.6, 8.9, -0.5], [22.8, 7.7, 2.8], [24.4, 3.6, 6.0], [25.8, -0.4, 6.6], [26.6, -2.6, 5.9], [26.2, -3.4, 5.1]] }];
    }
  }
}

// ------------------------------------------------------------------------------------------------ leaves
const LEAFPAL: Palette = { p: ["#ffffff", "#ffffff", "#888888", "#ffffff", "#ffffff", "#888888", "#552233", "#ffffff", "#ffcc55", "#2f6420", "#443322"], style: [0, 2, 0.2, 0.4] };
const _m = new THREE.Matrix4(), _x = new V3(), _y = new V3(), _z = new V3(), _s = new V3();

/** Every leaf on every vine and flower stem, drawn as two instanced batches that unfurl and flutter. */
export class Leaves {
  group = new THREE.Group(); private meshes: THREE.InstancedMesh[] = []; private attr: THREE.InstancedBufferAttribute[] = []; private n = [0, 0];
  static CAP = 1100;
  constructor() {
    for (let kind = 0; kind < 2; kind++) {
      const b = new PartBuilder(rng(91 + kind));
      const pose = { phi: 0, r0: 0, idle: [58, 215, 0] as P3, open: [36, -44, -14] as P3, kind: K.LEAF, len: 1, flutter: 1.5 };
      const w = pointedWidth(kind ? 0.17 : 0.34, kind ? 0.34 : 0.42, 0.06);
      b.petal(pose, { width: (u) => (u < 0.14 ? 0.018 : w((u - 0.14) / 0.86)), cup: 0.3, crease: 0.3, ruffle: kind ? 0.02 : 0.045, ruffleN: 3, serr: kind ? 0 : 0.16, serrN: 8, rows: 14, cols: 6, thick: 0.012 });
      b.spike(pose, { rad: (u) => 0.022 * (1 - u), rows: 4, segs: 5, to: 0.55 });
      const g = b.build(), m = bendMaterial(LEAFPAL, "SPRIG"), a = new THREE.InstancedBufferAttribute(new Float32Array(Leaves.CAP * 2), 2);
      g.setAttribute("aSprig", a);
      const mesh = new THREE.InstancedMesh(g, m.mat, Leaves.CAP); mesh.customDepthMaterial = m.depth; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; mesh.count = 0;
      this.meshes.push(mesh); this.attr.push(a); this.group.add(mesh);
    }
  }
  begin() { this.n[0] = this.n[1] = 0; }
  add(kind: number, p: Vec3, dir: Vec3, size: number, seed: number, unfurl: number) {
    const i = this.n[kind]; if (i >= Leaves.CAP || unfurl <= 0.02) return;
    _x.copy(dir).normalize(); _y.set(0, 1, 0).addScaledVector(_x, -_x.y); if (_y.lengthSq() < 0.02) _y.set(1, 0, 0).addScaledVector(_x, -_x.x); _y.normalize(); _z.crossVectors(_x, _y);
    _m.makeBasis(_x, _y, _z).scale(_s.setScalar(size * (0.25 + 0.75 * unfurl))).setPosition(p);
    this.meshes[kind].setMatrixAt(i, _m); this.attr[kind].setXY(i, seed, unfurl); this.n[kind]++;
  }
  end() { this.meshes.forEach((m, k) => { m.count = this.n[k]; m.visible = m.count > 0; m.instanceMatrix.needsUpdate = true; this.attr[k].needsUpdate = true; }); }
}

// ------------------------------------------------------------------------------------------------ one vine
const N = 84;
const _a = new V3(), _b = new V3(), _c = new V3(), _d = new V3(), _e = new V3(), UP = new V3(0, 1, 0);

interface Leaflet { s: number; az: number; size: number; seed: number; kind: number }
interface Event { s: number; p: Vec3; fired: boolean }

class Head {
  mesh: THREE.Mesh; u: any; open = new Spring(0, 7, 0.65); bite = new Spring(1, 13, 0.6); acc = new V3(); m = new THREE.Matrix4();
  constructor(geo: THREE.BufferGeometry, public sp: SpeciesId, public scale: number, seed: number) {
    const sd = SPECIES.find((s) => s.id === sp)!;
    const m = bendMaterial(sd.pal, "HERO", { uOpenH: { value: new THREE.Vector4() }, uBite: { value: 1 }, uSeed: { value: seed }, uStingOut: { value: 0 }, uDrape: { value: 1 }, uAcc: { value: this.acc }, uGulp: { value: new V3(0, 1, 0) } });
    this.u = m.u; this.mesh = new THREE.Mesh(geo, m.mat); this.mesh.customDepthMaterial = m.depth; this.mesh.matrixAutoUpdate = false; this.mesh.frustumCulled = false; this.mesh.castShadow = this.mesh.receiveShadow = true; this.mesh.visible = false;
  }
}

class Strand {
  path = new Path(); len = 0; spec: RopeSpec; mesh: THREE.Mesh; u: Record<string, THREE.IUniform>;
  p: Vec3[] = []; fr: Vec3[] = []; off: Vec3[] = []; vel: Vec3[] = []; ref = new V3(1, 0, 0);
  leaves: Leaflet[] = []; events: Event[] = []; head?: Head; L = 0; lunge = new V3(); lv = new V3(); snapT = 0; phase: number; ground: Vec3[] = []; ridge: Ridge | null = null; ridgeDone = false;
  constructor(public def: Def, world: World, points: Vec3[], seed: number, heads: Record<string, THREE.BufferGeometry>) {
    const r = rng(seed); this.phase = r() * TAU;
    for (const q of points) this.path.add(q);
    this.len = this.path.len;
    const look = LOOKS[def.look];
    this.spec = { style: look.style, colors: look.colors, thorns: def.r > 0.15 ? look.thorns : undefined, segs: def.r > 0.2 ? look.segs : 8, step: def.r > 0.2 ? 0.12 : 0.16, tipR: def.tip, baseR: def.r, taper: def.head ? 7 : Math.min(9, this.len * 0.5), tipRound: Math.max(0.06, def.tip * 0.7), maxLen: Math.ceil((this.len + 2) / 8) * 8 };
    const c: THREE.Vector4[] = [], f: THREE.Vector4[] = [];
    for (let i = 0; i < N; i++) { this.p.push(new V3()); this.fr.push(new V3()); this.off.push(new V3()); this.vel.push(new V3()); c.push(new THREE.Vector4()); f.push(new THREE.Vector4()); }
    const m = ropeMaterial(this.spec, "HERO", { uC: { value: c }, uF: { value: f }, uLen: { value: 0 }, uScl: { value: 1 }, uGulp: { value: new V3(0, 1, 0) } }, N);
    this.u = m.u; this.mesh = new THREE.Mesh(heroGeometry(this.spec), m.mat); this.mesh.customDepthMaterial = m.depth; this.mesh.frustumCulled = false; this.mesh.castShadow = this.mesh.receiveShadow = true; this.mesh.visible = false;
    this.path.at(0, _a); this.path.at(Math.min(3, this.len), _b); this.ref.subVectors(_b, _a); this.ref.crossVectors(UP, this.ref); if (this.ref.lengthSq() < 0.1) this.ref.set(1, 0, 0); this.ref.normalize();
    if (def.head) this.head = new Head(heads[def.head.sp], def.head.sp, def.head.scale, r());
    // where the vine breaks the surface, and which part of it runs underground first
    let below = true, first = false;
    for (let s = 0; s <= this.len; s += 0.3) {
      const q = this.path.at(s, new V3()), b = q.y < world.baseHeight(q.x, q.z);
      if (b !== below) { this.events.push({ s, p: q.clone().setY(world.baseHeight(q.x, q.z)), fired: false }); below = b; first = true; }
      if (!first) this.ground.push(q.clone());
    }
    if (def.leaf) {
      let k = 0;
      for (let s = 1.2; s < this.len - (def.head ? 2.6 : 0.5); s += def.leaf.every * r.range(0.6, 1.4), k++) {
        const size = def.leaf.size * r.range(0.65, 1.25) * (1 - 0.35 * smooth(this.len * 0.6, this.len, s));
        this.leaves.push({ s, az: k * 2.4 + r.range(-0.5, 0.5), size, seed: r(), kind: def.leaf.size < 0.8 || r() < 0.3 ? 1 : 0 });
        if (r() < 0.35) this.leaves.push({ s: s + 0.12, az: k * 2.4 + 2.1, size: size * 0.7, seed: r(), kind: 0 });
      }
    }
  }
  reset() { this.L = 0; this.mesh.visible = false; if (this.head) { this.head.mesh.visible = false; this.head.open.x = 0; this.head.bite.x = 1; } for (let i = 0; i < N; i++) { this.off[i].set(0, 0, 0); this.vel[i].set(0, 0, 0); } this.events.forEach((e) => (e.fired = false)); this.lunge.set(0, 0, 0); this.lv.set(0, 0, 0); this.ridge = null; this.ridgeDone = false; }
  /** Shape the visible body: the tip leads and the rest slides along the same track behind it. */
  shape(dt: number, time: number, moving: number, car: Vehicle | null) {
    const L = this.L, st = this.ref;
    // a flower head watches for prey and lunges a short way at it
    _e.set(0, 0, 0);
    if (this.head && car && L > this.len * 0.9) {
      const d = _a.subVectors(car.pos, this.p[N - 1]).length();
      if (d < 9) _e.copy(_a).multiplyScalar(Math.min(1, 2.6 / d) * smooth(9, 5, d));
    }
    this.lv.addScaledVector(_a.subVectors(_e, this.lunge), 90 * dt).multiplyScalar(Math.exp(-9 * dt)); this.lunge.addScaledVector(this.lv, dt);
    for (let i = 0; i < N; i++) {
      const s = (i / (N - 1)) * L, p = this.path.at(s, this.p[i]);
      this.path.at(Math.min(this.len, s + 0.5), _b); this.path.at(Math.max(0, s - 0.5), _c); _b.sub(_c); _d.set(-_b.z, 0, _b.x); if (_d.lengthSq() > 1e-4) _d.normalize();
      const tip = smooth(L - 6, L, s) ** 2, live = smooth(0, 3, s);
      // snake-like surge while travelling, searching sway at the head once it has arrived
      const wave = Math.sin(s * 1.35 - time * 9 + this.phase) * 0.3 * moving * live * (1 - tip) * smooth(0.15, 0.5, this.def.r);
      const sway = Math.sin(time * 1.9 + this.phase + s * 0.35) * (this.def.head ? 0.5 : 0.16) * tip;
      p.addScaledVector(_d, wave + sway);
      p.y += Math.sin(time * 1.15 + s * 0.22 + this.phase) * 0.06 * live + (this.def.head ? Math.sin(time * 1.5 + this.phase) * 0.28 * tip : 0);
      p.addScaledVector(this.lunge, tip);
      // recoil after being struck: springs back like living wood
      const o = this.off[i], v = this.vel[i];
      v.addScaledVector(o, -60 * dt).multiplyScalar(Math.exp(-4.5 * dt)); o.addScaledVector(v, dt); p.add(o);
    }
    // keep bellies to the ground: frames follow the horizon, and coast through vertical stretches
    for (let i = 0; i < N; i++) {
      _b.subVectors(this.p[Math.min(N - 1, i + 1)], this.p[Math.max(0, i - 1)]).normalize();
      const prev = i ? this.fr[i - 1] : st, n = _c.crossVectors(UP, _b), flat = n.length();
      _d.copy(prev).addScaledVector(_b, -prev.dot(_b)).normalize();
      if (flat > 0.15) _d.lerp(n.multiplyScalar(1 / flat), smooth(0.15, 0.7, flat) * 0.8).normalize();
      this.fr[i].copy(_d);
    }
    const c = this.u.uC.value as THREE.Vector4[], f = this.u.uF.value as THREE.Vector4[];
    for (let i = 0; i < N; i++) { c[i].set(this.p[i].x, this.p[i].y, this.p[i].z, 0); f[i].set(this.fr[i].x, this.fr[i].y, this.fr[i].z, 0); }
    this.u.uLen.value = L; this.mesh.visible = L > 0.1;
  }
  /** Point and tangent at arc length s of the drawn body. */
  sample(s: number, p: Vec3, t: Vec3) {
    const x = clamp(s / Math.max(this.L, 0.01)) * (N - 1), i = Math.min(N - 2, Math.floor(x));
    p.copy(this.p[i]).lerp(this.p[i + 1], x - i); t.subVectors(this.p[i + 1], this.p[i]).normalize();
  }
  radius(s: number) { return ropeRadius(this.spec, this.L - s + 0.05); }
}

// ------------------------------------------------------------------------------------------------ a barrier
type State = "idle" | "grow" | "retract";
class Living implements Barrier {
  state: State = "idle"; t = 0; clear = 0; cool = 0; strands: Strand[] = []; defs: Def[]; total: number;
  x: number; z: number; R: number; s0: number; s1: number; lo: number; hi: number; caps: Cap[] = []; n = 0; private owner: Strand[] = []; forced = false;
  constructor(public site: Site) {
    this.defs = defsFor(site); this.total = 0.35 + Math.max(...this.defs.map((d) => d.delay + d.dur));
    this.x = site.x; this.z = site.z; this.R = site.R; this.s0 = site.s + site.a0; this.s1 = site.s + site.a1; this.lo = site.lo; this.hi = site.hi;
  }
  addCap(st: Strand, k: number, a: Vec3, b: Vec3, r: number) {
    let c = this.caps[this.n]; if (!c) c = this.caps[this.n] = { ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0, r: 0, k: 0 };
    c.ax = a.x; c.ay = a.y; c.az = a.z; c.bx = b.x; c.by = b.y; c.bz = b.z; c.r = r; c.k = k; this.owner[this.n++] = st;
  }
  hit(cap: Cap, nx: number, ny: number, nz: number, speed: number) {
    const st = this.owner[this.caps.indexOf(cap)]; if (!st) return;
    for (let i = Math.max(1, cap.k - 7); i < Math.min(N, cap.k + 8); i++) { const w = 1 - Math.abs(i - cap.k) / 8; st.vel[i].addScaledVector(_a.set(nx, ny + 0.15, nz), Math.min(speed, 14) * 0.2 * w); }
  }
}

export interface GrowthCtx { world: World; fx: GroundFx; parts: Particles; flora: Flora; sound: (kind: "burst" | "hit" | "reveal" | "rumble", at: Vec3, k?: number) => void }

interface StemLeaf { w: number; az: number; size: number; seed: number; kind: number }

export class Growth {
  group = new THREE.Group(); leaves = new Leaves(); list: Living[];
  private stemLeaves: Record<string, { rest: Vec3[]; len: number; leaves: StemLeaf[] }> = {};
  constructor(private ctx: GrowthCtx, sites: Site[]) {
    this.list = sites.map((s) => new Living(s));
    this.group.add(this.leaves.group);
    // leaves for the flower stems: the same set on sleeping hunters and their harmless twins
    SPECIES.forEach((sp, k) => {
      if (sp.id === "serpent") return;
      const r = rng(300 + k), curve = new THREE.CatmullRomCurve3(sp.rest), pts = curve.getSpacedPoints(27), n = sp.id === "sticky" ? 14 : sp.id === "stalk" ? 10 : 13;
      const leaves: StemLeaf[] = [];
      for (let i = 0; i < n; i++) { const w = 0.17 + (0.68 * (i + r.range(-0.3, 0.3))) / n; leaves.push({ w, az: i * 2.4 + r.range(-0.4, 0.4), size: (2.2 - w) * (sp.id === "orchid" ? 1.45 : 1.65) * r.range(0.75, 1.15), seed: r(), kind: sp.id === "orchid" || sp.id === "needle" ? (i % 3 ? 1 : 0) : i % 4 === 3 ? 1 : 0 }); }
      this.stemLeaves[sp.id] = { rest: pts, len: curve.getLength(), leaves };
    });
  }

  private place(site: Site, a: number, u: number, h: number, out: Vec3) {
    const W = this.ctx.world, n = W.track.length, f = site.i + a / (W.length / n), k = Math.floor(f), fr = f - k, q0 = W.track[(k + n) % n], q1 = W.track[(k + 1 + n) % n];
    out.copy(q0.p).lerp(q1.p, fr); const nx = lerp(q0.n.x, q1.n.x, fr), nz = lerp(q0.n.z, q1.n.z, fr), l = Math.hypot(nx, nz) || 1;
    out.x += (nx / l) * u * site.sd; out.z += (nz / l) * u * site.sd; out.y = W.baseHeight(out.x, out.z) + h; return out;
  }
  /** World-space centre line of a strand. */
  private line(b: Living, d: Def): Vec3[] {
    if (d.hang) {
      const host = b.strands[d.hang.of], q = host.path.at(host.len * d.hang.at, new V3()), gy = this.ctx.world.baseHeight(q.x, q.z), drop = Math.max(1, q.y - gy - 3.1), s = d.hang.at * 20;
      const pts = [[0, 0, 0], [0.35, -0.38, 0.1], [0.2, -0.72, 0.25], [-0.15, -0.95, 0.3], [-0.45, -1, 0.05], [-0.3, -0.85, -0.2], [0.02, -0.86, -0.08]].map(([x, y, z]) => new V3(q.x + x * Math.cos(s) - z * Math.sin(s), q.y + y * drop, q.z + x * Math.sin(s) + z * Math.cos(s)));
      return new THREE.CatmullRomCurve3(pts, false, "centripetal").getSpacedPoints(40);
    }
    const local = new THREE.CatmullRomCurve3(d.pts.map(([a, u, h]) => new V3(u, h, a)), false, "centripetal");
    local.arcLengthDivisions = 600;
    const len = local.getLength(), m = Math.ceil(len / 0.25), out: Vec3[] = [], t = new V3(), s1 = new V3(), s2 = new V3();
    for (let i = 0; i <= m; i++) {
      const f = i / m, p = local.getPointAt(f);
      if (d.helix) { // twine round the shared axis; partners sit half a turn apart so they never meet
        local.getTangentAt(f, t); s1.set(0, 0, 1).addScaledVector(t, -t.z).normalize(); s2.crossVectors(t, s1);
        const th = d.helix.phase + f * d.helix.turns * TAU;
        p.addScaledVector(s1, Math.cos(th) * d.helix.r).addScaledVector(s2, Math.sin(th) * d.helix.r);
      }
      out.push(this.place(b.site, p.z, p.x, p.y, new V3()));
    }
    return out;
  }
  private build(b: Living) {
    if (b.strands.length) return;
    b.defs.forEach((d, k) => {
      const s = new Strand(d, this.ctx.world, this.line(b, d), Math.round(b.site.s) * 13 + k, this.ctx.flora.heads);
      b.strands.push(s); this.group.add(s.mesh); if (s.head) this.group.add(s.head.mesh);
    });
  }
  /** Paths and meshes are made during loading, so a barrier waking mid-race costs nothing. */
  buildAll() { for (const b of this.list) this.build(b); }
  /** Compile every vine material once behind the loading screen. */
  warm() {
    const done = new Set<string>(), use: Living[] = [];
    for (const b of this.list) { const key = b.defs.map((d) => d.look + (d.head?.sp ?? "")).join(); if (!done.has(key) && use.length < 8) { done.add(key); use.push(b); this.build(b); } }
    use.forEach((b) => b.strands.forEach((s) => { s.mesh.visible = true; if (s.head) s.head.mesh.visible = true; }));
    this.leaves.begin(); this.leaves.add(0, _a.set(use[0]?.x ?? 0, 0, use[0]?.z ?? 0), UP, 1, 0.5, 1); this.leaves.add(1, _a, UP, 1, 0.5, 1); this.leaves.end();
    return () => use.forEach((b) => b.strands.forEach((s) => s.reset()));
  }

  trigger(b: Living, forced = false) {
    if (b.state !== "idle") return;
    this.build(b); b.state = "grow"; b.t = 0; b.clear = 0; b.forced = forced; b.strands.forEach((s) => s.reset());
    this.ctx.sound("rumble", _a.set(b.x, this.ctx.world.baseHeight(b.x, b.z), b.z), 1);
  }
  reset() { for (const b of this.list) { b.state = "idle"; b.cool = 0; b.n = 0; b.forced = false; b.strands.forEach((s) => s.reset()); } this.ctx.world.barriers.length = 0; }
  get(kind: Kind) { const all = this.list.filter((b) => b.site.kind === kind); return all.find((b) => b.site.desert < 0.2) ?? all[0]; }

  update(dt: number, time: number, cars: Vehicle[], cam: Vec3, look: Vec3, hunting: boolean, quality: number) {
    const W = this.ctx.world, L = W.length;
    this.leaves.begin(); W.barriers.length = 0;
    for (const b of this.list) {
      // how far ahead of (+) or behind (-) each vehicle is this barrier
      let near: Vehicle | null = null, nd = 1e9, allPast = true;
      for (const v of cars) {
        const q = W.track[v.trackI], rel = (v.pos.x - q.p.x) * q.t.x + (v.pos.z - q.p.z) * q.t.z;
        let ds = b.site.s - q.s - rel; if (ds > L / 2) ds -= L; else if (ds < -L / 2) ds += L;
        const d = Math.hypot(v.pos.x - b.x, v.pos.z - b.z);
        if (d < nd) { nd = d; near = v; }
        if (ds > -(b.site.a1 + 20) && ds < 140) allPast = false;
        if (hunting && b.state === "idle" && b.cool <= 0 && !v.captured && ds > 12 - b.site.a0 && ds < Math.min(135, 22 - b.site.a0 + v.speed * (b.total + 0.7)) && (v.speed > 4 || ds < 55)) this.trigger(b);
      }
      b.cool = Math.max(0, b.cool - dt);
      if (b.state === "idle") continue;
      b.t += dt;
      if (b.state === "grow" && !b.forced) { b.clear = allPast ? b.clear + dt : 0; if (b.clear > 2 || (b.t > 30 && nd > 40)) { b.state = "retract"; b.t = 0; } }
      const vis = Math.hypot(b.x - cam.x, b.z - cam.z) < 230;
      b.n = 0; let alive = false;
      for (const s of b.strands) {
        const d = s.def, g = b.state === "grow" ? clamp((b.t - 0.35 - d.delay) / d.dur) : 1 - smooth(0, 1.8, b.t);
        const ease = b.state === "grow" ? g * g * (3 - 2 * g) * 0.6 + g * 0.4 + Math.sin(g * 22) * 0.012 * (1 - g) : g;
        s.L = s.len * clamp(ease); if (s.L > 0.05) alive = true;
        if (b.state === "grow") this.disturb(b, s, dt);
        const moving = b.state === "grow" ? smooth(1, 0.75, g) * smooth(0, 0.1, g) : 1 - g;
        s.shape(dt, time, moving, near);
        s.mesh.visible = s.mesh.visible && vis;
        // collision volumes for everything within a vehicle's height of the ground
        let py = 0;
        if (s.def.r > 0.15) for (let i = 0; i < N - 1; i++) {
          const p = s.p[i], q = s.p[i + 1];
          if (s.L < 0.3) break;
          py = W.baseHeight(p.x, p.z); const r = s.radius(((i + 0.5) / (N - 1)) * s.L);
          if (Math.max(p.y, q.y) + r < py || Math.min(p.y, q.y) - r > py + 3.4) continue;
          b.addCap(s, i, p, q, r);
        }
        if (s.head) this.headStep(b, s, dt, near, vis);
        if (vis) for (const lf of s.leaves) {
          if (lf.s > s.L - 0.3) continue;
          s.sample(lf.s, _a, _b);
          if (_a.y < W.baseHeight(_a.x, _a.z) + 0.05) continue;
          _c.set(0, 1, 0).addScaledVector(_b, -_b.y); if (_c.lengthSq() < 0.05) _c.set(1, 0, 0); _c.normalize(); _d.crossVectors(_b, _c);
          _c.multiplyScalar(Math.cos(lf.az)).addScaledVector(_d, Math.sin(lf.az));
          _a.addScaledVector(_c, s.radius(lf.s) * 0.85);
          _c.addScaledVector(_b, 0.4).addScaledVector(UP, 0.12);
          this.leaves.add(lf.kind, _a, _c, lf.size, lf.seed, smooth(0.2, 3.6, s.L - lf.s));
        }
      }
      if (b.state === "retract" && !alive) { b.state = "idle"; b.cool = 5; b.n = 0; b.strands.forEach((s) => s.reset()); continue; }
      if (b.n) W.barriers.push(b);
    }
    this.plantLeaves(time, cam, look, quality);
    this.leaves.end();
  }

  /** Soil: a travelling ridge announces the vine, then holes and debris where it breaks through. */
  private disturb(b: Living, s: Strand, dt: number) {
    const { fx, parts, sound, world } = this.ctx, tele = b.t - s.def.delay;
    if (s.def.hang || tele < 0) return;
    if (!s.ridgeDone && s.ground.length) {
      if (!s.ridge) s.ridge = fx.ridge(s.def.r * 2.3, s.def.r * 1.05);
      const start = s.ground[0], nxt = s.ground[Math.min(4, s.ground.length - 1)];
      _a.subVectors(start, nxt).setY(0).normalize(); // run in from further off the road
      const pre = 5, total = pre + s.ground.length, upto = Math.min(total, Math.ceil((tele / 0.45) * total));
      for (let i = 0; i < upto; i++) {
        if (i < pre) _b.copy(start).addScaledVector(_a, (pre - i) * 0.9); else _b.copy(s.ground[i - pre]);
        _b.y = world.baseHeight(_b.x, _b.z); s.ridge.extend(_b);
      }
      if (Math.random() < dt * 30) { parts.dust(_b, 0.9, 1); fx.burst(_b, 1, 2.5); }
      if (upto >= total) { s.ridge.finish(); s.ridgeDone = true; }
    }
    for (const e of s.events) {
      if (e.fired || s.L < e.s - 0.2) continue;
      e.fired = true; fx.hole(e.p.x, e.p.z, s.def.r * 1.55); fx.burst(e.p, Math.round(14 + s.def.r * 30), 4 + s.def.r * 8);
      for (let i = 0; i < 7; i++) parts.dust(e.p, 1.2 + s.def.r * 2, 1.6);
      sound("burst", e.p, 0.4 + s.def.r);
    }
  }

  private headStep(b: Living, s: Strand, dt: number, car: Vehicle | null, vis: boolean) {
    const h = s.head!, tip = s.p[N - 1];
    h.mesh.visible = vis && s.L > 1.2;
    const arrived = b.state === "grow" && s.L > s.len * 0.86;
    s.snapT = Math.max(0, s.snapT - dt);
    const d = car ? tip.distanceTo(car.pos) : 99;
    h.open.step(arrived ? 1 : 0, dt);
    h.bite.step(!arrived || s.snapT > 0.75 ? 1 : 0, dt);
    const y = _a.subVectors(s.p[N - 1], s.p[N - 5]).normalize();
    if (car && d < 40) y.lerp(_b.subVectors(car.pos, tip).normalize(), 0.55 * smooth(40, 14, d));
    y.y = Math.max(y.y, -0.25); y.normalize();
    const x = _c.copy(s.ref).addScaledVector(y, -s.ref.dot(y)).normalize(), z = _d.crossVectors(x, y), k = h.scale * smooth(0.5, 7, s.L);
    h.m.makeBasis(x, y, z).scale(_e.setScalar(Math.max(k, 0.01))).setPosition(tip);
    h.mesh.matrix.copy(h.m); h.mesh.matrixWorldNeedsUpdate = true;
    h.acc.set(damp(h.acc.x, Math.sin(G.uTime.value * 2.3 + s.phase) * 0.3 - s.lv.x * 0.08, 8, dt), 0, damp(h.acc.z, Math.cos(G.uTime.value * 1.7) * 0.2 - s.lv.z * 0.08, 8, dt));
    (h.u.uOpenH.value as THREE.Vector4).setScalar(clamp(h.open.x, 0, 1.1)); h.u.uBite.value = clamp(h.bite.x, 0, 1.05);
    // jaws: a snap that shoves the vehicle off its line
    if (arrived && car && !car.captured && s.snapT <= 0) {
      const m = _b.set(0, 1.6, 0).applyMatrix4(h.m);
      if (car.closest(m, _c) < 0.85) {
        s.snapT = 1.1; const away = _d.subVectors(car.pos, tip).setY(0).normalize();
        car.impulse(_e.copy(away).multiplyScalar(3200).setY(500), _a.copy(car.pos).addScaledVector(car.fwd, 0.8)); car.honey = Math.max(car.honey, 0.45); car.impact = Math.max(car.impact, 0.7);
        this.ctx.sound("hit", m, 1); this.ctx.parts.goo(m, 12, 0);
      }
    }
  }

  private plantLeaves(time: number, cam: Vec3, look: Vec3, quality: number) {
    const range = 38 + 48 * quality, w2 = new THREE.Vector2();
    for (const p of this.ctx.flora.plants) {
      const dx = p.pos.x - cam.x, dz = p.pos.z - cam.z, d2 = dx * dx + dz * dz;
      if (d2 > range * range || (d2 > 900 && dx * look.x + dz * look.z < Math.sqrt(d2) * 0.3)) continue;
      const set = this.stemLeaves[p.sp.id]; if (!set) continue;
      const hero = p.hero, H = p.sp.rest[p.sp.rest.length - 1].y;
      let wx = 0, wz = 0;
      if (!hero) { windAt(p.pos.x, p.pos.z, time, fract2(p.pos.x, p.pos.z), w2); wx = w2.x * p.sp.flex; wz = w2.y * p.sp.flex; }
      const c = Math.cos(p.yaw), sn = Math.sin(p.yaw), thin = d2 > 2500;
      for (let i = 0; i < set.leaves.length; i++) {
        if (thin && i % 2) continue;
        const lf = set.leaves[i], x = lf.w * 27, k = Math.min(26, Math.floor(x)), f = x - k;
        let rad: number;
        if (hero) {
          const P = hero.stem.p; _a.copy(P[k]).lerp(P[k + 1], f); _b.subVectors(P[k + 1], P[k]).normalize();
          rad = ropeRadius(p.sp.stem, (1 - lf.w) * set.len) * p.scale;
        } else {
          const A = set.rest[k], B = set.rest[k + 1], lx = lerp(A.x, B.x, f), ly = lerp(A.y, B.y, f), lz = lerp(A.z, B.z, f), ww = lf.w * lf.w;
          _a.set(p.pos.x + (lx * c + lz * sn + wx * ww) * p.scale, p.pos.y + (ly - ((wx * wx + wz * wz) * ww * ww * 0.5) / H) * p.scale, p.pos.z + (-lx * sn + lz * c + wz * ww) * p.scale);
          _b.subVectors(B, A).normalize(); _b.set(_b.x * c + _b.z * sn, _b.y, -_b.x * sn + _b.z * c);
          rad = ropeRadius(p.sp.stem, (1 - lf.w) * set.len) * p.scale;
        }
        _c.set(c, 0, -sn).addScaledVector(_b, -(_b.x * c - _b.z * sn)).normalize(); _d.crossVectors(_b, _c);
        _c.multiplyScalar(Math.cos(lf.az)).addScaledVector(_d, Math.sin(lf.az));
        _a.addScaledVector(_c, rad);
        _c.addScaledVector(_b, 0.35).addScaledVector(UP, 0.1);
        this.leaves.add(lf.kind, _a, _c, lf.size * p.scale, lf.seed, 1);
      }
    }
  }
}
const fract2 = (x: number, y: number) => {
  const fr = (a: number) => a - Math.floor(a);
  let a = fr(x * 0.1031), b = fr(y * 0.103); const d = a * (b + 33.33) + b * (a + 33.33); a += d; b += d; return fr((a + b) * a);
};
export type { Living };
