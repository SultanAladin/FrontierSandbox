import * as THREE from "three";
import { K, Palette, PartBuilder, Pose, petalWidth, pointedWidth } from "./parts";
import { RopeSpec, STYLE } from "./rope";
import { Rng, TAU, V3, Vec3, rng } from "./util";

export type SpeciesId = "lure" | "stalk" | "needle" | "serpent" | "sticky" | "orchid" | "lily";
export interface Weapon {
  type: "wrap" | "bite" | "stick" | "root" | "sting";
  count: number; rope?: RopeSpec; tip?: "lure" | "jaws" | "bulb"; ring?: number; speed: number;
}
export interface Decor { spec: RopeSpec; nodes: Vec3[]; ref?: Vec3 }
export interface Species {
  id: SpeciesId; name: string; latin: string; note: string;
  biome: 0 | 1 | 2; // forest, plains, both
  pal: Palette; rosPal?: Palette; tipPal?: Palette;
  stem: RopeSpec; rest: Vec3[]; flex: number; rim: number; // rim height above stem tip in head space
  mouthR: number; headR: number;
  reach: number; // hard maximum, metres from the root
  head: (b: PartBuilder) => void; rosette: (b: PartBuilder) => void; decor: (r: Rng) => Decor[];
  weapons: Weapon[];
}

const bz = (a: number[], b: number[], c: number[], d: number[], n = 24) =>
  new THREE.CubicBezierCurve3(new V3(...a), new V3(...b), new V3(...c), new V3(...d)).getSpacedPoints(n);

// ---- shared anatomy -------------------------------------------------------------------------------------
function mouth(b: PartBuilder, D: number, R: number, dil: number) {
  b.lathe([[0.04, 0.12], [0.38 * R, 0.2], [0.62 * R, D * 0.32], [0.76 * R, D * 0.6], [0.86 * R, D * 0.84], [0.96 * R, D * 0.97], [1.04 * R, D * 1.03], [1.1 * R, D * 0.99]], K.FLESH, dil, 48, 0.035);
  b.lathe([[1.1 * R, D * 0.99], [1.03 * R, D * 0.8], [0.86 * R, D * 0.5], [0.62 * R, D * 0.2], [0.42 * R, 0], [0.3 * R, -0.3]], K.CALYX, dil, 28, 0.03);
}
function teeth(b: PartBuilder, D: number, R: number, dil: number, rings: { n: number; r: number; y: number; len: number; rad: number }[]) {
  if (b.bare) return;
  for (const g of rings)
    for (let i = 0; i < g.n; i++) {
      const L = g.len * b.r.range(0.7, 1.2), rad = g.rad * b.r.range(0.85, 1.15);
      b.spike({ phi: ((i + b.r.range(-0.2, 0.2)) / g.n) * TAU, r0: g.r * R, y0: D * g.y, idle: [264, 12, 0], open: [b.r.range(104, 122), 30, 14], bite: [150, 18, 0], kind: K.TOOTH, len: L, dil: dil * 0.9, stagger: 0.55 + b.r() * 0.4 },
        { rad: (u) => rad * Math.pow(1 - u, 0.72) * (1 + 0.4 * Math.pow(1 - u, 8)) + 0.002, rows: 9, segs: 9, flat: 0.8 });
    }
}
function ringOf(b: PartBuilder, n: number, off: number, f: (phi: number, i: number) => void, jit = 0.07) {
  for (let i = 0; i < n; i++) f(((i + off + b.r.range(-jit, jit)) / n) * TAU, i);
}
const jitPose = (r: Rng, p: Pose, a = 5): Pose => [p[0] + r.range(-a, a), p[1] + r.range(-a, a) * 1.6, p[2] + r.range(-a, a), p[3]];

function stamens(b: PartBuilder, o: { n: number; r: number; y: number; len: number; rad: number; idle: Pose; open: Pose; bite?: Pose; dil?: number; anther?: number; kind?: number }) {
  const n = b.q < 0.6 ? Math.ceil(o.n / 3) : o.n;
  ringOf(b, n, 0.3, (phi) => {
    const L = o.len * b.r.range(0.75, 1.15), s = b.r();
    const p = { phi, r0: o.r, y0: o.y, idle: jitPose(b.r, o.idle, 8), open: jitPose(b.r, o.open, 12), bite: o.bite ?? ([95, 30, 0] as Pose), kind: o.kind ?? K.FILAMENT, len: L, dil: o.dil ?? 0.7, flutter: 1.5, stagger: s };
    b.spike(p, { rad: (u) => o.rad * (1.15 - 0.5 * u), rows: 13, segs: 6 });
    const a = o.anther ?? 0.07;
    if (a) b.spike({ ...p, kind: K.POLLEN }, { from: 1 - (a * 1.6) / L, to: 1 + (a * 2) / L, rad: (u) => a * Math.sqrt(Math.max(0, 1 - Math.pow(u * 2 - 1, 2))) + 0.002, rows: 6, segs: 7, flat: 0.75 });
  }, 0.25);
}
/** Overlapping scales that seal the throat until the plant wakes. */
function seal(b: PartBuilder, D: number, R: number, dil: number, n: number, len: number, w: number, open: Pose = [28, -72, -20], kind = K.INNER) {
  ringOf(b, n, 0.5, (phi) => b.petal({ phi, r0: 1.05 * R, y0: D * 0.97, idle: jitPose(b.r, [74, 98, 6], 3), open: jitPose(b.r, open, 6), bite: [72, 70, 0], kind, len: len * b.r.range(0.95, 1.08), dil, flutter: 0.35, stagger: b.r() * 0.35 },
    { width: pointedWidth(w, 0.38, 0.75), cup: 0.22, ruffle: 0.05, rows: 18, cols: 8, serr: 0.1, serrN: 6 }), 0.04);
}
function beads(b: PartBuilder, D: number, R: number, n: number, size: number) {
  const m = b.q < 0.6 ? Math.round(n / 3) : n;
  for (let i = 0; i < m; i++) {
    const t = (i + 0.5) / m, ri = Math.sqrt(t) * R * 0.98, ro = R * (1.02 + t * 0.32), s = size * b.r.range(0.7, 1.3) * (b.q < 0.6 ? 1.6 : 1);
    b.spike({ phi: i * 2.39996, r0: ro, y0: D * (1.02 + 0.12 * (1 - t)), idle: [90 - t * 28, 0, 0], open: [66 - t * 30, -20, 0], bite: [80, 10, 0], kind: K.BEAD, len: s * 2.6, dil: ri / ro, flutter: 0.2, stagger: t * 0.4 },
      { rad: (u) => s * Math.pow(Math.max(0, Math.sin(Math.PI * Math.min(1, 0.22 + u * 0.78))), 0.6) * 0.62 + 0.002, rows: 5, segs: 6 });
  }
}
function leaves(b: PartBuilder, o: { n: number; len: number; w: number; r: number; idle: Pose; serr?: number; cup?: number; ruffle?: number; layers?: number }) {
  for (let l = 0; l < (o.layers ?? 2); l++)
    ringOf(b, Math.max(4, Math.round(o.n * (b.q < 0.6 ? 0.7 : 1))), l * 0.5, (phi) => {
      const L = o.len * b.r.range(0.65, 1.15) * (1 - l * 0.22);
      b.petal({ phi, r0: o.r, y0: 0.02 + l * 0.08, idle: jitPose(b.r, [o.idle[0] + l * 20, o.idle[1], o.idle[2]], 9), kind: K.LEAF, len: L, flutter: 0.55, twist: b.r.range(-0.4, 0.4) },
        { width: pointedWidth(o.w * b.r.range(0.8, 1.15), 0.42, 0.22), cup: o.cup ?? 0.3, crease: 0.25, ruffle: o.ruffle ?? 0.06, ruffleN: 3, serr: o.serr ?? 0, serrN: 9, rows: 16, cols: 8, thick: 0.03 });
    }, 0.3);
}
function rootArcs(r: Rng, spec: RopeSpec, n: number, R: number, h: number): Decor[] {
  const out: Decor[] = [];
  for (let i = 0; i < n; i++) {
    const a = ((i + r.range(-0.12, 0.12)) / n) * TAU, b = a + (r.range(-0.18, 0.18) / n) * TAU, d = R * r.range(0.7, 1.15), H = h * r.range(0.5, 1.2);
    out.push({
      spec, ref: new V3(0, 1, 0),
      nodes: bz([Math.cos(a) * 0.15, 0.7, Math.sin(a) * 0.15], [Math.cos(a) * d * 0.35, H * 1.35, Math.sin(a) * d * 0.35], [Math.cos(b) * d * 0.95, H * 0.9, Math.sin(b) * d * 0.95], [Math.cos(b) * d * 1.05, -0.7, Math.sin(b) * d * 1.05]),
    });
  }
  return out;
}
const root = (style: number, r0: number, r1: number, c: [string, string, string, string], thorns?: RopeSpec["thorns"]): RopeSpec =>
  ({ style, tipR: r0, baseR: r1, taper: 5, tipRound: 0.12, maxLen: 8, colors: c, thorns, step: 0.14, segs: 12 });

// ---- 1. Siren Gape ------------------------------------------------------------------------------------------
const lure: Species = {
  id: "lure", name: "Siren Gape", latin: "Vorago siren", biome: 0,
  note: "Fanged throat; one to three blue tongues wrap prey and reel it in.",
  pal: { p: ["#5e0a4e", "#c81fae", "#3a0436", "#4a0740", "#e04cc4", "#2a0228", "#a3204f", "#e9a7e6", "#ffce58", "#2c5a24", "#33291c"], style: [1, 4, 0.12, 0.6] },
  tipPal: { p: ["#2b62d8", "#8fe0ff", "#1a2f9a", "#2b62d8", "#8fe0ff", "#1a2f9a", "#3f7be8", "#5db8ff", "#aef0ff", "#2b62d8", "#2b62d8"], style: [0.4, 3, 0.3, 1] },
  stem: { style: STYLE.STEM, tipR: 0.36, baseR: 0.5, taper: 6, tipRound: 0.1, maxLen: 12, colors: ["#39552a", "#6b3f5c", "#6e2a5c", "#000000"], thorns: { every: 0.8, len: 0.2, rad: 0.05, rows: 3, lean: 0.4 } },
  rest: bz([0, -0.8, 0], [0.1, 2.6, 0.1], [-0.9, 5.4, 0], [1.3, 6.4, 0]), flex: 0.75, rim: 2.1, mouthR: 1.45, headR: 5.0, reach: 19,
  head(b) {
    const D = 2.1, R = 1.45, dil = 0.55;
    mouth(b, D, R, dil);
    ringOf(b, 5, 0, (phi) => b.petal({ phi, r0: 1.08 * R, y0: D * 0.93, idle: jitPose(b.r, [40, -34, -12]), open: jitPose(b.r, [4, -28, -18]), bite: [82, 54, 26], kind: K.OUTER, len: 4.0 * b.r.range(0.93, 1.07), dil, flutter: 1, twist: 0.24 },
      { width: petalWidth(1.42, 0.68, 0.62, 0.3), cup: 0.1, crease: 0.12, ruffle: 0.2, ruffleN: 2.2, serr: 0.16, serrN: 6, tear: 0.24, tearN: 3, rows: 36, cols: 16, thick: 0.06 }));
    ringOf(b, 5, 0.5, (phi) => b.petal({ phi, r0: 1.05 * R, y0: D * 0.86, idle: jitPose(b.r, [22, -36, -14]), open: jitPose(b.r, [-12, -30, -12]), bite: [74, 50, 20], kind: K.OUTER, len: 3.35, dil, flutter: 1 },
      { width: petalWidth(0.98, 0.6, 0.4, 0.3), cup: 0.12, ruffle: 0.16, serr: 0.18, serrN: 6, tear: 0.2, tearN: 2, rows: 28, cols: 12, thick: 0.05 }));
    seal(b, D, R, dil, 8, 1.75, 0.6);
    stamens(b, { n: 15, r: R * 1.0, y: D, len: 1.75, rad: 0.026, idle: [66, -42, -10], open: [40, -46, -40], dil: 0.6, anther: 0.075 });
    ringOf(b, 5, 0.25, (phi) => b.petal({ phi, r0: R * 0.95, y0: D * 0.72, idle: [2, -60, -20], open: [-15, -60, -20], kind: K.LEAF, len: 2, dil, flutter: 0.6 }, { width: pointedWidth(0.42), cup: 0.3, serr: 0.25, serrN: 8, rows: 18, cols: 8 }));
    teeth(b, D, R, dil, [{ n: 17, r: 0.97, y: 0.98, len: 0.8, rad: 0.095 }, { n: 13, r: 0.86, y: 0.8, len: 0.55, rad: 0.07 }, { n: 10, r: 0.74, y: 0.58, len: 0.4, rad: 0.055 }]);
  },
  rosette(b) { leaves(b, { n: 7, len: 3.6, w: 0.62, r: 0.3, idle: [66, -80, -35], serr: 0.12 }); },
  decor: (r) => rootArcs(r, root(STYLE.ROOT, 0.06, 0.2, ["#2f3f26", "#4a5a32", "#141a10", "#5a6b3a"], { every: 0.45, len: 0.26, rad: 0.06, rows: 1, lean: -0.3, arc: [-0.4, 0.4] }), 4, 3, 1.5),
  weapons: [{ type: "wrap", count: 3, speed: 30, tip: "lure", rope: { style: STYLE.TONGUE, tipR: 0.1, baseR: 0.24, taper: 7, tipRound: 0.1, maxLen: 26, colors: ["#2b3fae", "#5fb4ff", "#5a2a9e", "#3fa8ff"], step: 0.085, segs: 14 } }],
};

// ---- 2. Gallows Choir ----------------------------------------------------------------------------------------
const stalk: Species = {
  id: "stalk", name: "Gallows Choir", latin: "Chorus palpans", biome: 2,
  note: "Six biting mouths on thin stalks; fringed boat petals fold shut on the catch.",
  pal: { p: ["#cdbf96", "#efe9da", "#a98a5c", "#b85a12", "#f2a02c", "#7a2a08", "#9c1f24", "#7a3148", "#f08a1a", "#41552c", "#4c3a2c"], style: [0, 5, 0.1, 0.4] },
  tipPal: { p: ["#a30d1e", "#ff3a4a", "#5a0410", "#c41226", "#ff5a60", "#5a0410", "#c8142a", "#ff9aa6", "#ffb0a0", "#7a1020", "#7a1020"], style: [0, 3, 0.1, 1] },
  stem: { style: STYLE.WOOD, tipR: 0.5, baseR: 0.78, taper: 3.4, tipRound: 0.12, maxLen: 9, colors: ["#5b4a3a", "#6e5a44", "#1c140e", "#000000"], step: 0.08, segs: 26 },
  rest: bz([0, -0.8, 0], [0.7, 1.2, 0.3], [-0.6, 2.4, 0.2], [0.35, 3.6, -0.1]), flex: 0.3, rim: 1.5, mouthR: 1.45, headR: 4.6, reach: 18,
  head(b) {
    const D = 1.5, R = 1.45, dil = 0.8, W = petalWidth(1.32, 0.55, 0.12, 0.34);
    mouth(b, D, R, dil);
    ringOf(b, 5, 0, (phi, i) => {
      const L = 3.7 * b.r.range(0.92, 1.08);
      const p = { phi, twist: 0.2, r0: 1.06 * R, y0: D * 0.92, idle: jitPose(b.r, [i % 2 ? 26 : 38, i % 2 ? 26 : 40, -12]), open: jitPose(b.r, [4, 12, 8]), bite: [80, 58, 16] as Pose, kind: K.OUTER, len: L, dil, flutter: 0.6, stagger: b.r() };
      b.petal(p, { width: W, cup: 0.5, crease: 0.1, ruffle: 0.05, rows: 34, cols: 16, thick: 0.09 });
      const n = b.q < 0.6 ? 4 : 11;
      for (const s of [-1, 1])
        for (let k = 0; k < n; k++) {
          const u = 0.36 + (0.63 * (k + 0.3)) / n, w = W(u), l = 0.34 + 0.5 * u * b.r.range(0.7, 1.2);
          b.spike({ ...p, kind: K.SPINE }, { x: s * w * 0.98, z: 0.5 * w * 0.96, dx: s * l * 0.55 * (1.15 - u), dz: l * 0.35, from: u, to: u + (l * 0.8) / L, rad: (t) => 0.075 * Math.pow(1 - t, 0.8) + 0.002, rows: 5, segs: 6, flat: 0.5 });
        }
    });
    seal(b, D, R, dil, 9, 1.55, 0.6, [48, -60, -10]);
    beads(b, D, R * 0.98, 130, 0.1);
    stamens(b, { n: 12, r: R * 0.92, y: D * 1.02, len: 0.95, rad: 0.032, idle: [84, -50, -20], open: [40, -70, -20], dil: 0.6, anther: 0.06 });
    teeth(b, D, R, dil, [{ n: 18, r: 0.97, y: 0.98, len: 0.7, rad: 0.085 }, { n: 13, r: 0.84, y: 0.78, len: 0.5, rad: 0.065 }]);
  },
  rosette(b) { leaves(b, { n: 6, len: 2.2, w: 0.42, r: 0.7, idle: [52, -70, -20], layers: 1 }); },
  decor: (r) => rootArcs(r, root(STYLE.WOOD, 0.1, 0.34, ["#5b4a3a", "#64503c", "#1c140e", "#000000"]), 6, 2.8, 0.85),
  weapons: [{ type: "bite", count: 6, speed: 25, tip: "jaws", ring: 0.7, rope: { style: STYLE.STALK, tipR: 0.055, baseR: 0.12, taper: 6, tipRound: 0.06, maxLen: 24, colors: ["#4a1f2c", "#a63a50", "#2a0e18", "#000000"], step: 0.12, segs: 9 } }],
};

// ---- 3. Honeyed Lancer -----------------------------------------------------------------------------------------
const needle: Species = {
  id: "needle", name: "Coral Lancer", latin: "Hastula mellita", biome: 0,
  note: "A ribbed red neck feeds out, rears back and drives a gold stinger home.",
  pal: { p: ["#7a1f34", "#e8707a", "#4a0a3c", "#3c0f58", "#8a3ab0", "#ffcf4a", "#7e1a3e", "#f4c132", "#c98a28", "#4a4a22", "#3a2418"], style: [0.5, 2.6, 0.1, 0.4] },
  stem: { style: STYLE.RIB, tipR: 0.36, baseR: 0.72, taper: 9, tipRound: 0.12, maxLen: 20, colors: ["#8c1c36", "#c23a50", "#33060f", "#d98a4a"], strands: 34, step: 0.055, segs: 20 },
  rest: bz([0, -0.8, 0], [0.4, 1.6, 0], [-1.1, 3.6, 0.2], [1.0, 4.9, 0]), flex: 0.55, rim: 1.7, mouthR: 1.4, headR: 4.4, reach: 18,
  head(b) {
    const D = 1.7, R = 1.4, dil = 0.6;
    mouth(b, D, R, dil);
    ringOf(b, 5, 0, (phi) => b.petal({ phi, r0: 1.05 * R, y0: D * 0.94, idle: jitPose(b.r, [38, -30, -8]), open: jitPose(b.r, [-8, -34, -22]), bite: [80, 60, 24], kind: K.OUTER, len: 3.2, dil, flutter: 0.9, twist: 0.24 },
      { width: petalWidth(1.4, 0.62, 0.35, 0.3), cup: 0.16, crease: 0.14, ruffle: 0.17, ruffleN: 3.2, quilt: 0.03, rows: 34, cols: 18, thick: 0.06 }));
    ringOf(b, 5, 0.5, (phi) => {
      const p = { phi, r0: 1.05 * R, y0: D * 0.97, idle: jitPose(b.r, [50, -40, -10]), open: jitPose(b.r, [20, -50, -10]), bite: [80, 50, 10] as Pose, kind: K.INNER, len: 3.0, dil, flutter: 1.1, stagger: b.r() };
      b.petal(p, { width: pointedWidth(0.3, 0.3, 0.6), cup: 0.4, rows: 22, cols: 6, thick: 0.03 });
      stamensAt(b, p.phi, R * 1.02, D, dil);
    });
    seal(b, D, R, dil, 7, 1.7, 0.62);
    beads(b, D * 1.03, R * 0.95, 110, 0.11);
    if (!b.bare) b.spike({ phi: 0, r0: 0, y0: 0.7, idle: [90, 0, 0, 0], kind: K.STINGER, len: 3.6 }, { rad: (u) => 0.17 * Math.pow(1 - u, 0.8) + 0.004, rows: 18, segs: 12 });
    teeth(b, D, R, dil, [{ n: 16, r: 0.97, y: 0.98, len: 0.66, rad: 0.08 }, { n: 12, r: 0.84, y: 0.76, len: 0.45, rad: 0.06 }]);
  },
  rosette(b) { leaves(b, { n: 9, len: 2.7, w: 0.36, r: 0.6, idle: [74, -70, -40], layers: 3 }); },
  decor: (r) => rootArcs(r, root(STYLE.RIB, 0.08, 0.27, ["#7a1c34", "#a83a4c", "#33060f", "#a8703a"]), 5, 3, 1.7),
  weapons: [{ type: "sting", count: 1, speed: 24 }],
};
function stamensAt(b: PartBuilder, phi: number, r: number, D: number, dil: number) {
  if (b.q < 0.6) return;
  for (let k = -1; k <= 1; k++) {
    const L = 2.5 * b.r.range(0.7, 1.2);
    b.spike({ phi: phi + k * 0.13, r0: r, y0: D, idle: jitPose(b.r, [60, -46, 14], 10), open: jitPose(b.r, [34, -20, -70], 16), bite: [88, 40, 0], kind: K.FILAMENT, len: L, dil, flutter: 1.6 },
      { rad: (u) => 0.035 * (1 - 0.6 * u) * (1 + 0.5 * Math.sin(u * 17) * u), rows: 16, segs: 6 });
  }
}

// ---- 4. Dune Maw ------------------------------------------------------------------------------------------------
const serpent: Species = {
  id: "serpent", name: "Dune Monarch", latin: "Serpens corollatus", biome: 1,
  note: "Withdraws below the sand, tunnels ahead or behind, then breaches in scaled coils.",
  pal: { p: ["#7d1626", "#e8553c", "#c02a8a", "#8a1238", "#f0609a", "#4a0a2a", "#9a2030", "#7fc23a", "#f0b84a", "#5a6a30", "#6a3a2a"], style: [0, 2.2, 0.16, 0.5] },
  stem: { style: STYLE.SCALE, tipR: 0.62, baseR: 0.95, taper: 5, tipRound: 0.15, maxLen: 26, colors: ["#5c1420", "#a8303a", "#c08a5a", "#000000"], thorns: { every: 0.95, len: 0.8, rad: 0.17, rows: 1, lean: 0.75, arc: [1.35, 1.8], from: 1.6 }, step: 0.075, segs: 28 },
  rest: bz([0, -1.6, 0], [0, -0.6, 0], [0.05, -0.1, 0], [0.45, 0.35, 0]), flex: 0.1, rim: 1.5, mouthR: 1.5, headR: 4.4, reach: 42,
  head(b) {
    const D = 1.5, R = 1.5, dil = 0.6;
    mouth(b, D, R, dil);
    ringOf(b, 8, 0, (phi) => b.petal({ phi, r0: 1.05 * R, y0: D * 0.9, idle: jitPose(b.r, [26, -44, 30]), open: jitPose(b.r, [22, -78, 44]), bite: [86, 26, 0], kind: K.OUTER, len: 3.5 * b.r.range(0.88, 1.1), dil, flutter: 0.45, twist: 0.2 },
      { width: pointedWidth(0.82, 0.36, 0.5), cup: 0.3, crease: 0.4, quilt: 0.05, serr: 0.16, serrN: 5, rows: 28, cols: 14, thick: 0.1 }));
    ringOf(b, 7, 0.5, (phi) => b.petal({ phi, r0: 1.05 * R, y0: D * 0.97, idle: jitPose(b.r, [48, -30, 10]), open: jitPose(b.r, [42, -60, 10]), bite: [88, 34, 0], kind: K.INNER, len: 2.5, dil, flutter: 0.45 },
      { width: pointedWidth(0.66, 0.36, 0.6), cup: 0.34, crease: 0.4, serr: 0.14, serrN: 5, rows: 22, cols: 10, thick: 0.08 }));
    seal(b, D, R, dil, 7, 1.85, 0.72, [46, -66, 0], K.OUTER);
    stamens(b, { n: 12, r: R, y: D, len: 1.2, rad: 0.035, idle: [78, -50, 0], open: [30, -60, 0], anther: 0.08 });
    ringOf(b, 4, 0.2, (phi) => b.spike({ phi, r0: R * 1.05, y0: D * 0.9, idle: [38, -40, 60], open: [70, -80, 40], bite: [88, 8, 0], kind: K.FILAMENT, len: 3.4, dil, flutter: 1.3 }, { rad: (u) => 0.07 * (1 - u * 0.9), rows: 18, segs: 7 }));
    teeth(b, D, R, dil, [{ n: 9, r: 1.0, y: 1.0, len: 1.25, rad: 0.2 }, { n: 14, r: 0.86, y: 0.82, len: 0.6, rad: 0.09 }, { n: 12, r: 0.72, y: 0.6, len: 0.4, rad: 0.06 }]);
  },
  rosette(b) { leaves(b, { n: 8, len: 2.6, w: 0.34, r: 0.9, idle: [28, -40, 0], cup: 0.4, layers: 2 }); },
  decor: () => [],
  weapons: [],
};

// ---- 5. Gloam Pod --------------------------------------------------------------------------------------------------
const VINE_SPEC: RopeSpec = { style: STYLE.VINE, tipR: 0.07, baseR: 0.17, taper: 7, tipRound: 0.08, maxLen: 24, colors: ["#1f4a22", "#2f7a34", "#7ab060", "#35ff8a"], step: 0.1, segs: 11 };
const sticky: Species = {
  id: "sticky", name: "Gloam Snare", latin: "Glutina pendula", biome: 0,
  note: "Glue-tipped tendrils latch where they touch, string out and drag.",
  pal: { p: ["#7a1f58", "#ef9fd0", "#b02040", "#5a0d12", "#a8242c", "#2e0508", "#7a1430", "#ff9a5a", "#ffb35a", "#4a5a22", "#6a6a2a"], style: [0.4, 4, 0.14, 0.8] },
  rosPal: { p: ["#7a1f58", "#ef9fd0", "#b02040", "#5a0d12", "#a8242c", "#2e0508", "#7a1430", "#2f9a44", "#ffb35a", "#3c5a26", "#6a6a2a"], style: [0.4, 4, 0.14, 0.8] },
  tipPal: { p: ["#1f7a3a", "#4aff9a", "#0d3a1c", "#1f7a3a", "#4aff9a", "#0d3a1c", "#1f9a4a", "#22c860", "#8affb0", "#1f5a2a", "#1f5a2a"], style: [0, 2, 0.1, 1] },
  stem: { style: STYLE.WOOD, tipR: 0.46, baseR: 0.66, taper: 7, tipRound: 0.1, maxLen: 13, colors: ["#4a443a", "#5c4c40", "#15110e", "#000000"], step: 0.1, segs: 22 },
  rest: bz([0, -0.8, 0], [-1.2, 3.8, 0], [-0.7, 7.4, 0.2], [2.4, 6.3, 0]), flex: 0.55, rim: 1.6, mouthR: 1.35, headR: 4.4, reach: 19,
  head(b) {
    const D = 1.6, R = 1.35, dil = 0.55;
    mouth(b, D, R, dil);
    ringOf(b, 7, 0, (phi, i) => {
      const tail = i === 5 || i === 4;
      b.petal({ phi, r0: 1.05 * R, y0: D * 0.96, idle: jitPose(b.r, tail ? [30, -60, -20] : [36, -26, -10]), open: jitPose(b.r, tail ? [0, -50, -30] : [4, -24, -14]), bite: [82, 60, 20], kind: K.OUTER, len: tail ? 4.2 : 2.9 * b.r.range(0.9, 1.1), dil, flutter: tail ? 1.5 : 0.9, twist: 0.24 },
        { width: tail ? (u) => 0.72 * Math.exp(-Math.pow((u - 0.26) / 0.23, 2)) + 0.13 * (1 - u) + 0.02 + 0.09 * Math.exp(-Math.pow((u - 0.95) / 0.05, 2)) : pointedWidth(0.92, 0.42, 0.42), cup: 0.18, crease: 0.16, ruffle: 0.07, rows: 30, cols: 14 });
    });
    ringOf(b, 6, 0.5, (phi) => b.petal({ phi, r0: 1.05 * R, y0: D * 0.86, idle: jitPose(b.r, [22, -30, 0]), open: jitPose(b.r, [-8, -30, 0]), bite: [76, 56, 10], kind: K.INNER, len: 3.3, dil, flutter: 0.6 }, { width: pointedWidth(0.72, 0.34, 0.6), cup: 0.2, serr: 0.1, serrN: 6, rows: 24, cols: 10 }));
    ringOf(b, 3, 0.1, (phi) => {
      const p = { phi, r0: 1.04 * R, y0: D * 0.76, idle: jitPose(b.r, [30, 50, 20]), open: [-4, 40, 20] as Pose, bite: [70, 70, 0] as Pose, kind: K.HUSK, len: 2.7, dil, stagger: b.r() }, W = pointedWidth(1.0, 0.4, 0.6);
      b.petal(p, { width: W, cup: 0.42, crease: -0.2, rows: 22, cols: 12, thick: 0.16 });
      if (b.q > 0.6) for (let k = 0; k < 16; k++) { const u = b.r.range(0.15, 0.85), x = b.r.range(-0.8, 0.8) * W(u); b.spike(p, { x, z: 0.42 * x * x / W(u) - 0.12, dz: -0.3, from: u, to: u + 0.05, rad: (t) => 0.07 * (1 - t) + 0.002, rows: 3, segs: 5 }); }
    });
    seal(b, D, R, dil, 7, 1.6, 0.6);
    stamens(b, { n: 20, r: R * 1.0, y: D, len: 1.15, rad: 0.024, idle: [60, -30, 0], open: [30, -30, 0], anther: 0.065 });
    stamens(b, { n: 14, r: R * 0.95, y: D, len: 0.75, rad: 0.022, idle: [72, -20, 0], open: [44, -30, 0], anther: 0.055 });
    teeth(b, D, R, dil, [{ n: 16, r: 0.97, y: 0.98, len: 0.66, rad: 0.08 }, { n: 12, r: 0.82, y: 0.74, len: 0.45, rad: 0.06 }]);
  },
  rosette(b) {
    leaves(b, { n: 7, len: 2.8, w: 0.62, r: 0.5, idle: [48, -66, -20], ruffle: 0.1 });
    ringOf(b, 4, 0.3, (phi) => { const s = b.r.range(0.24, 0.42); b.spike({ phi, r0: b.r.range(1.6, 2.7), y0: -0.05, idle: [90, 0, 0], kind: K.BULB, len: s * 2 }, { rad: (u) => s * Math.sqrt(Math.max(0, 1 - Math.pow(u * 2 - 1, 2))) * (1 + 0.1 * Math.sin(u * 9)) + 0.003, rows: 10, segs: 12 }); }, 0.3);
  },
  decor: (r) => rootArcs(r, { ...VINE_SPEC, maxLen: 8 }, 5, 2.7, 1.0),
  weapons: [{ type: "stick", count: 5, speed: 24, tip: "bulb", ring: 0.3, rope: VINE_SPEC }],
};

// ---- 6. Pale Courtesan ------------------------------------------------------------------------------------------------
const orchid: Species = {
  id: "orchid", name: "Pale Courtesan", latin: "Insidia pallens", biome: 0,
  note: "The delicate one. Curled filaments uncoil; thorned husks and hidden jaws snap out.",
  pal: { p: ["#d79ac4", "#f7edf4", "#c0508e", "#8a1f7a", "#e07ac8", "#5a0f5a", "#8a2c5e", "#e3a2d8", "#f0a040", "#6a8a4a", "#3f2a24"], style: [0.7, 3.4, 0.2, 0.9] },
  stem: { style: STYLE.STEM, tipR: 0.26, baseR: 0.42, taper: 6, tipRound: 0.1, maxLen: 12, colors: ["#3a2c22", "#5a3f3a", "#6a7a3a", "#000000"], thorns: { every: 0.55, len: 0.34, rad: 0.06, rows: 2, lean: -0.3 } },
  rest: bz([0, -0.8, 0], [-0.6, 2.4, 0], [-0.5, 5.6, 0], [1.6, 5.6, 0]), flex: 0.95, rim: 1.6, mouthR: 1.35, headR: 4.3, reach: 18,
  head(b) {
    const D = 1.6, R = 1.35, dil = 0.45, up = Math.PI; // rest tangent points forward, so phi = PI is up
    mouth(b, D, R, dil);
    const big = (phi: number, len: number, w: number, th: number) => b.petal({ phi, r0: 1.0 * R, y0: D * 0.95, idle: jitPose(b.r, [th, -24, -14], 3), open: jitPose(b.r, [th - 30, -34, -20], 4), bite: [84, 62, 18], kind: K.OUTER, len, dil, flutter: 1.25, twist: 0.18 },
      { width: petalWidth(w, 0.58, 0.18, 0.26), cup: 0.17, crease: 0.15, ruffle: 0.13, ruffleN: 2.4, rows: 34, cols: 20, thick: 0.035 });
    big(up, 3.4, 1.3, 38); big(up + 2.15, 3.2, 1.2, 28); big(up - 2.15, 3.2, 1.2, 28);
    big(up + 1.05, 2.9, 1.5, 56); big(up - 1.05, 2.9, 1.5, 56);
    b.petal({ phi: 0, r0: R * 1.02, y0: D, idle: [34, -80, 60], open: [-10, -80, 40], bite: [70, 60, 0], kind: K.INNER, len: 2.3, dil, flutter: 0.8 }, { width: petalWidth(0.75, 0.62, 0.3, 0.4), cup: 0.7, ruffle: 0.2, ruffleN: 5, rows: 26, cols: 14, thick: 0.03 });
    stamens(b, { n: 12, r: R * 1.02, y: D, len: 2.7, rad: 0.04, idle: [70, 30, -330], open: [58, 30, -70], bite: [90, 60, -40], dil: 0.5, anther: 0.05 });
    if (b.q > 0.6) for (let k = 0; k < 9; k++) b.spike({ phi: b.r.range(-0.9, 0.9), r0: R, y0: D * 0.86, idle: jitPose(b.r, [0, -100, -90], 20), open: jitPose(b.r, [0, -60, -40], 20), kind: K.POLLEN, len: 1.2, dil, flutter: 1.2 }, { rad: (u) => 0.04 * (1 - u * 0.5), rows: 12, segs: 5 });
    seal(b, D, R, dil, 6, 1.5, 0.6);
    for (const a of [-0.75, 0.75, up - 0.6, up + 0.6]) {
      const p = { phi: a, r0: R * 0.9, y0: D * 0.5, idle: [-48, -24, 0] as Pose, open: [22, 62, 30] as Pose, bite: [66, 80, 10] as Pose, kind: K.HUSK, len: 2.6, dil: 0.5, stagger: 0.8 }, W = pointedWidth(0.62, 0.4, 0.5);
      b.petal(p, { width: W, cup: 0.6, crease: -0.2, rows: 20, cols: 10, thick: 0.1 });
      if (b.q > 0.6) for (let k = 0; k < 15; k++) { const u = 0.12 + 0.055 * k, s = k % 3 - 1; b.spike(p, { x: s * W(u) * 0.8, z: -0.08 + 0.3 * W(u) * s * s, dz: -0.42, dx: s * 0.2, from: u, to: u + 0.06, rad: (t) => 0.055 * (1 - t) + 0.002, rows: 4, segs: 5 }); }
    }
    teeth(b, D, R, dil, [{ n: 19, r: 0.97, y: 0.98, len: 0.72, rad: 0.065 }, { n: 13, r: 0.84, y: 0.76, len: 0.5, rad: 0.05 }]);
  },
  rosette(b) { leaves(b, { n: 5, len: 3.6, w: 0.7, r: 0.3, idle: [58, -76, -20], cup: 0.35, ruffle: 0.08 }); },
  decor: (r) => rootArcs(r, root(STYLE.STEM, 0.05, 0.14, ["#3a2c22", "#4a3a2a", "#5a6a3a", "#000000"], { every: 0.4, len: 0.24, rad: 0.045, rows: 2, lean: -0.2 }), 4, 2.4, 1.1),
  weapons: [{ type: "wrap", count: 4, speed: 27, ring: 0.75, rope: { style: STYLE.FILAMENT, tipR: 0.05, baseR: 0.15, taper: 8, tipRound: 0.06, maxLen: 25, colors: ["#b04a90", "#f6d6ee", "#8a2a7a", "#000000"], step: 0.1, segs: 11 } }],
};

// ---- 7. Bramble Empress -------------------------------------------------------------------------------------------------
const THORNROOT: RopeSpec = { style: STYLE.ROOT, tipR: 0.09, baseR: 0.36, taper: 5.5, tipRound: 0.16, maxLen: 15, colors: ["#5e2a48", "#9a5560", "#210c1c", "#5a8a74"], thorns: { every: 0.55, len: 0.42, rad: 0.11, rows: 2, lean: -0.45, from: 0.5 }, step: 0.1, segs: 16 };
const lily: Species = {
  id: "lily", name: "Bramble Empress", latin: "Spinaria regina", biome: 2,
  note: "Thorn roots tunnel, wall you in and grab; a whip tongue does the rest.",
  pal: { p: ["#f0a07a", "#e01f6e", "#a00f4a", "#3a2a8a", "#4aa0d8", "#1c1450", "#6a2a9a", "#5ae0c8", "#ffd0a0", "#6a7a2c", "#4a2a3a"], style: [0.3, 3, 0.18, 0.9] },
  stem: { style: STYLE.ROOT, tipR: 0.36, baseR: 0.56, taper: 6, tipRound: 0.12, maxLen: 13, colors: ["#5a2850", "#7a3a6a", "#1e0a1e", "#5a6a8a"], thorns: { every: 0.7, len: 0.3, rad: 0.08, rows: 2, lean: 0.4 }, step: 0.09, segs: 18 },
  rest: bz([0, -0.8, 0], [-1.1, 2.0, 0.4], [-1.2, 5.0, -0.2], [1.2, 5.5, 0]), flex: 0.6, rim: 1.7, mouthR: 1.4, headR: 5.0, reach: 20,
  head(b) {
    const D = 1.7, R = 1.4, dil = 0.5;
    mouth(b, D, R, dil);
    ringOf(b, 6, 0, (phi, i) => b.petal({ phi, r0: 1.05 * R, y0: D * 0.94, idle: jitPose(b.r, i % 2 ? [52, -62, -34] : [36, -44, -26]), open: jitPose(b.r, i % 2 ? [16, -50, -40] : [2, -34, -30]), bite: [82, 58, 26], kind: K.OUTER, len: 4.4 * b.r.range(0.92, 1.08), dil, flutter: 1.05, twist: 0.24 },
      { width: pointedWidth(1.0, 0.42, 0.4), cup: 0.26, crease: 0.3, ruffle: 0.1, ruffleN: 3, serr: 0.07, serrN: 14, rows: 42, cols: 16, thick: 0.07 }));
    ringOf(b, 8, 0.5, (phi) => b.petal({ phi, r0: 1.04 * R, y0: D * 0.98, idle: jitPose(b.r, [62, 10, -10]), open: jitPose(b.r, [24, -50, -10]), bite: [80, 50, 0], kind: K.INNER, len: 2.0, dil, flutter: 0.6 }, { width: pointedWidth(0.44, 0.36, 0.5), cup: 0.4, crease: 0.3, serr: 0.36, serrN: 7, rows: 28, cols: 8 }));
    seal(b, D, R, dil, 7, 1.6, 0.6);
    stamens(b, { n: 7, r: R, y: D, len: 2.9, rad: 0.03, idle: [74, -36, -20], open: [52, -30, -80], anther: 0.07 });
    ringOf(b, 9, 0.2, (phi) => b.petal({ phi, r0: R * 0.95, y0: D * 0.66, idle: jitPose(b.r, [4, -36, -30], 14), open: [-14, -40, -20], kind: K.LEAF, len: 1.9, dil, flutter: 0.6 }, { width: pointedWidth(0.24), cup: 0.3, serr: 0.4, serrN: 7, rows: 18, cols: 6 }));
    teeth(b, D, R, dil, [{ n: 16, r: 0.97, y: 0.98, len: 0.75, rad: 0.09 }, { n: 12, r: 0.84, y: 0.78, len: 0.5, rad: 0.07 }]);
  },
  rosette(b) { leaves(b, { n: 6, len: 2.4, w: 0.4, r: 0.5, idle: [56, -60, -20], serr: 0.25 }); },
  decor: (r) => rootArcs(r, { ...THORNROOT, maxLen: 9 }, 6, 4.0, 2.0),
  weapons: [
    { type: "root", count: 4, speed: 33, rope: THORNROOT },
    { type: "wrap", count: 1, speed: 28, rope: { style: STYLE.TONGUE, tipR: 0.07, baseR: 0.17, taper: 9, tipRound: 0.09, maxLen: 26, colors: ["#5a4ac0", "#ff4a90", "#2a1a6a", "#ff3a8a"], step: 0.09, segs: 12 } },
  ],
};

export const SPECIES: Species[] = [lure, stalk, needle, serpent, sticky, orchid, lily];

/** Weapon tips: glowing lure, three-lobed biting jaws, glue bulb. +Y is forward. */
export function buildTip(kind: "lure" | "jaws" | "bulb") {
  const b = new PartBuilder(rng(5));
  if (kind === "lure") {
    b.spike({ phi: 0, r0: 0, y0: -0.12, idle: [90, 0, 0], kind: K.BULB, len: 0.75 }, { rad: (u) => 0.26 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.min(1, 0.12 + u * 0.88))), 0.7) + 0.004, rows: 14, segs: 14 });
    ringOf(b, 3, 0, (phi) => b.petal({ phi, r0: 0.14, y0: 0.0, idle: [70, 50, 0], open: [40, -10, 60], bite: [80, 60, 0], kind: K.OUTER, len: 1.15, flutter: 0.6 }, { width: pointedWidth(0.26, 0.34, 0.6), cup: 0.4, serr: 0.15, serrN: 4, rows: 16, cols: 8, thick: 0.03 }), 0.03);
  } else if (kind === "jaws") {
    b.lathe([[0.02, 0.0], [0.09, 0.05], [0.15, 0.14], [0.19, 0.2]], K.FLESH, 1, 14, 0.05);
    b.lathe([[0.2, 0.2], [0.15, 0.08], [0.09, -0.06], [0.05, -0.16]], K.OUTER, 1, 14, 0.05);
    ringOf(b, 3, 0, (phi) => {
      const p = { phi, r0: 0.17, y0: 0.17, idle: [96, 40, 0] as Pose, open: [34, 30, 20] as Pose, bite: [92, 40, 0] as Pose, len: 0.62, stagger: 0.2 }, W = pointedWidth(0.27, 0.42, 0.7);
      b.petal({ ...p, kind: K.OUTER }, { width: W, cup: 0.55, rows: 16, cols: 10, thick: 0.05 });
      for (const s of [-1, 1]) for (let k = 0; k < 6; k++) {
        const u = 0.2 + k * 0.14, w = W(u);
        b.spike({ ...p, kind: K.TOOTH }, { x: s * w * 0.9, z: 0.5 * w * 0.85, dz: 0.13, dx: -s * 0.02, from: u, to: u + 0.07, rad: (t) => 0.021 * (1 - t) + 0.001, rows: 3, segs: 5 });
        b.spike({ ...p, kind: K.FILAMENT }, { x: s * w, z: 0.5 * w, dx: s * 0.17, dz: 0.03, from: u, to: u + 0.32, rad: (t) => 0.009 * (1 - t) + 0.001, rows: 4, segs: 4 });
      }
    }, 0.02);
  } else {
    b.spike({ phi: 0, r0: 0, y0: -0.1, idle: [90, 0, 0], kind: K.BULB, len: 0.95 }, { rad: (u) => 0.44 * Math.sqrt(Math.max(0, 1 - Math.pow(u * 2 - 1, 2))) * (1 + 0.08 * Math.sin(u * 14)) + 0.003, rows: 20, segs: 22 });
    ringOf(b, 6, 0, (phi) => b.petal({ phi, r0: 0.1, y0: -0.12, idle: [40, 60, 40], kind: K.LEAF, len: 0.5 }, { width: pointedWidth(0.13), cup: 0.3, rows: 9, cols: 4, thick: 0.02 }));
  }
  return b.build();
}
