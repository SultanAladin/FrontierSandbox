/**
 * terrain.js — the shared SDF landscape engine.
 *
 * One parameterized composer (`composeWorld`) turns a layout spec into a
 * complete signed-distance landscape: plateau massif, spline-carved gorge
 * and slot tributary, cave tube + chambers (+ optional entrance shaft),
 * rim/switchback trails, arch & bridge spans, hoodoo/fin/butte arrays,
 * talus, boulders, speleothems and a separate ice field. EVERY placement is
 * derived from the channel splines and the plateau height function.
 *
 * The five systems in src/systems/ (canyon, cave, arch-bridge, ice,
 * formations) are separate recipes feeding different layouts into this one
 * engine — different spline paths, plateau heights, feature sets and
 * proportions, each with its own demo page. Field convention: negative =
 * inside solid rock, positive = air, 0 = surface. Meshing: mesher.js.
 */
import {
  catmullRom, clamp, distToPolylineXZ, fbm3, lerp, makeRng, nearestSampleByZ,
  noise3, profileAt, ridged3, sdCapsule, sdEllipsoid, sdRoundBox, sdSphere,
  smoothSubtract, smoothstep, smin,
} from "./sdf.js";

export const DOMAIN = { min: [-46, -8, -58], max: [46, 40, 58] };


// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

/** Spatial hash on XZ bins. Items are inserted into every bin their bound
 *  circle overlaps, so a query only ever tests the point's own bin. */
class BinIndex {
  constructor(binSize = 8) { this.bs = binSize; this.map = new Map(); }
  _key(i, k) { return i * 4096 + k; }
  add(item) {
    const bs = this.bs;
    const i0 = Math.floor((item.bx - item.br) / bs), i1 = Math.floor((item.bx + item.br) / bs);
    const k0 = Math.floor((item.bz - item.br) / bs), k1 = Math.floor((item.bz + item.br) / bs);
    for (let i = i0; i <= i1; i++)
      for (let k = k0; k <= k1; k++) {
        const key = this._key(i, k);
        let arr = this.map.get(key);
        if (!arr) { arr = []; this.map.set(key, arr); }
        arr.push(item);
      }
  }
  query(x, z, out) {
    out.length = 0;
    const arr = this.map.get(this._key(Math.floor(x / this.bs), Math.floor(z / this.bs)));
    if (arr) for (const it of arr) out.push(it);
    return out;
  }
}

function aabbAround(points, pad) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let a = 0; a < 3; a++) {
      mn[a] = Math.min(mn[a], p[a] - pad);
      mx[a] = Math.max(mx[a], p[a] + pad);
    }
  }
  return { mn, mx };
}
const inAABB = (box, x, y, z) =>
  x >= box.mn[0] && x <= box.mx[0] && y >= box.mn[1] && y <= box.mx[1] && z >= box.mn[2] && z <= box.mx[2];

function hexLinear(hex) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  return [f((n >> 16) & 255), f((n >> 8) & 255), f(n & 255)];
}
const lerpRGB = (a, b, t, out, o = 0) => {
  out[o] = lerp(a[0], b[0], t); out[o + 1] = lerp(a[1], b[1], t); out[o + 2] = lerp(a[2], b[2], t);
};

/**
 * A "channel": a swept profile along a spline — our canyon / gorge tool.
 * The void is { lateralDistance < width(s,y), floor(s) < y < top };
 * ledges/strata steps come from modulating the width with height.
 */
class Channel {
  constructor(name, controlPoints, widthKeys, opts = {}) {
    this.name = name;
    const per = opts.samplesPerSeg || 10;
    this.samples = catmullRom(controlPoints, per);
    const phase = opts.phase || 0;
    this.binSize = 4;
    this.bins = new Map();
    this.xs = []; this.ys = []; this.zs = []; this.ws = []; this.floors = [];
    this.samples.forEach((s, idx) => {
      const w = profileAt(widthKeys, s[3]) * (opts.widthScale || 1);
      const floorY = s[1] + (noise3(s[0] * 0.12, phase, s[2] * 0.12) - 0.5) * 0.7;
      this.xs.push(s[0]); this.ys.push(s[1]); this.zs.push(s[2]); this.ws.push(w); this.floors.push(floorY);
      const bk = Math.floor((s[2] + 80) / this.binSize);
      if (!this.bins.has(bk)) this.bins.set(bk, []);
      this.bins.get(bk).push(idx);
    });
    this.topY = opts.topY || 36;
  }
  sampleAtZ(z) {
    let bi = 0, bd = Infinity;
    for (let i = 0; i < this.zs.length; i++) {
      const d = Math.abs(this.zs[i] - z);
      if (d < bd) { bd = d; bi = i; }
    }
    return { x: this.xs[bi], y: this.ys[bi], z: this.zs[bi], width: this.ws[bi], floorY: this.floors[bi], index: bi, t: this.samples[bi][3] };
  }
  sampleAtT(t) {
    let bi = 0, bd = Infinity;
    for (let i = 0; i < this.samples.length; i++) {
      const d = Math.abs(this.samples[i][3] - t);
      if (d < bd) { bd = d; bi = i; }
    }
    return { x: this.xs[bi], y: this.ys[bi], z: this.zs[bi], width: this.ws[bi], floorY: this.floors[bi], index: bi, t: this.samples[bi][3] };
  }
  _nearest(x, z) {
    const bk = Math.floor((z + 80) / this.binSize);
    let bi = -1, bd = Infinity;
    for (let b = bk - 5; b <= bk + 5; b++) {
      const arr = this.bins.get(b);
      if (!arr) continue;
      for (const i of arr) {
        const dx = x - this.xs[i], dz = z - this.zs[i];
        const d2 = dx * dx + dz * dz;
        if (d2 < bd) { bd = d2; bi = i; }
      }
    }
    if (bi < 0) { // fallback: scan all
      for (let i = 0; i < this.xs.length; i++) {
        const dx = x - this.xs[i], dz = z - this.zs[i];
        const d2 = dx * dx + dz * dz;
        if (d2 < bd) { bd = d2; bi = i; }
      }
    }
    return bi;
  }
  /** Effective half-width at sample i and height y (sedimentary ledges). */
  widthAt(i, y) {
    return this.ws[i] * (1 + 0.10 * Math.sin(y * 1.12 + i * 0.33) + 0.05 * Math.sin(y * 2.7 + i * 1.7));
  }
  /** Signed distance to the channel void volume (negative inside the void). */
  tool(x, y, z) {
    const i = this._nearest(x, z);
    const dx = x - this.xs[i], dz = z - this.zs[i];
    const lat = Math.sqrt(dx * dx + dz * dz);
    return Math.max(lat - this.widthAt(i, y), this.floors[i] - y, y - this.topY);
  }
  /**
   * Exact x of the channel wall surface at (y,z) on one side — solved
   * iteratively against the nearest sample so trails/falls hug the real wall
   * (including its ledges) instead of an idealized centreline+width guess.
   */
  wallPointAt(y, z, side = 1) {
    const s = this.sampleAtZ(z);
    let x = s.x + side * s.width;
    for (let it = 0; it < 4; it++) {
      const i = this._nearest(x, z);
      const dz = z - this.zs[i];
      const lat = this.widthAt(i, y);
      x = this.xs[i] + side * Math.sqrt(Math.max(lat * lat - dz * dz, 0.0001));
    }
    return x;
  }
}

// ---------------------------------------------------------------------------
// World construction
// ---------------------------------------------------------------------------

export function composeWorld(cfgIn = {}) {
  const DEF_PLATEAU = { height: 25.5, bench: 3.4, benchAmt: 0.36, hillsAmp: 7, edgeLobe: 12, apronBase: -2.5 };
  const DEF_GORGE = {
    pts: [[-6, 7, -60], [4, 5.5, -40], [-10, 4.6, -22], [2, 3.8, -4], [8, 2.8, 14], [-4, 1.8, 32], [2, 0.6, 60]],
    widthKeys: [[0, 9.5], [0.16, 7], [0.3, 5.2], [0.45, 7.5], [0.62, 10.5], [0.78, 7.5], [1, 12]],
  };
  const DEF_TRIB = { junctionZ: -24, pts: [[-48, 6.5, -31], [-32, 10, -28], [-19, 7.2, -25.5]], widthKeys: [[0, 2.2], [0.6, 3.2], [1, 5.5]] };
  const cfg = {
    plateau: { ...DEF_PLATEAU, ...(cfgIn.plateau || {}) },
    gorge: { ...DEF_GORGE, ...(cfgIn.gorge || {}) },
    trib: cfgIn.trib === undefined ? DEF_TRIB : cfgIn.trib,
    cave: cfgIn.cave || null, arch: cfgIn.arch || null, bridge: cfgIn.bridge || null, ice: cfgIn.ice || null,
    trails: { rim: false, rimSide: -1, switchback: false, ...(cfgIn.trails || {}) },
    hoodoos: cfgIn.hoodoos || null, fin: cfgIn.fin || null, chockstones: cfgIn.chockstones || null,
    buttes: cfgIn.buttes || [], talus: cfgIn.talus ?? 12, river: cfgIn.river !== false,
  };
  const opts = {
    seed: 7, erosion: 0.75, strata: 1, snowline: 29, climate: "mixed",
    canyonWidthScale: 1, caveScale: 1, boulderDensity: 1,
    cave: !!cfg.cave, arch: !!cfg.arch, bridge: !!cfg.bridge, ice: !!cfg.ice, hoodoos: !!cfg.hoodoos,
    ...(cfgIn.opts || {}),
  };
  const rng = makeRng("frontier-sdf-" + opts.seed);
  const phase = rng.range(0, 100), phase2 = rng.range(0, 100);

  // ---- plateau height (base massif) --------------------------------------
  function plateauHeight(x, z) {
    const P = cfg.plateau;
    const edge = Math.min(46 - Math.abs(x), 58 - Math.abs(z));
    // perturb the edge distance so the plateau outline has lobes/bays
    const edgeN = edge + (fbm3(x * 0.025 + phase2, 7.7, z * 0.025 + phase, 3) - 0.5) * P.edgeLobe;
    const fall = smoothstep(0, 20, edgeN);
    const hills = (fbm3(x * 0.018 + phase, 3.7, z * 0.018 + phase2, 4) - 0.5) * P.hillsAmp;
    let mesa = P.height + hills;
    mesa = lerp(mesa, Math.round(mesa / P.bench) * P.bench, P.benchAmt);      // sedimentary benches
    const apron = P.apronBase + hills * 0.3 + (noise3(x * 0.05, 9.1, z * 0.05) - 0.5) * 2;
    return lerp(apron, mesa, fall);
  }

  // ---- channels ------------------------------------------------------------
  const mainChannel = new Channel("gorge", cfg.gorge.pts, cfg.gorge.widthKeys,
    { samplesPerSeg: 12, widthScale: opts.canyonWidthScale, phase, topY: cfg.gorge.topY || 36 });

  let tribChannel = null;
  if (cfg.trib) {
    const junc = mainChannel.sampleAtZ(cfg.trib.junctionZ);
    const tpts = [...cfg.trib.pts, [junc.x - 1, junc.floorY, cfg.trib.junctionZ]];
    tribChannel = new Channel("slot", tpts, cfg.trib.widthKeys || DEF_TRIB.widthKeys, { samplesPerSeg: 9, phase: phase2 });
  }

  // ---- cave system ---------------------------------------------------------
  const MOUTH_Z = cfg.cave ? cfg.cave.mouthZ : -2;
  const caveSide = cfg.cave ? (cfg.cave.side || 1) : 1;
  const cs = mainChannel.sampleAtZ(MOUTH_Z);
  const mouth = [cs.x + caveSide * (cs.width - 1.0), cs.floorY + 2.7, MOUTH_Z];
  const csOpt = opts.caveScale;
  const DEF_CAVE_REL = [[-3.5, 0.3, 1.5], [0, 0, 0], [5, -0.5, -3.5], [8.5, -1.2, -8.5],
    [12, -1.6, -9.5], [14.5, -2.2, -3], [16.5, -2.6, 3.5], [15, -3.1, 9]];
  const cavePts = cfg.cave
    ? (cfg.cave.relPts || DEF_CAVE_REL).map((r) => [mouth[0] + caveSide * r[0], mouth[1] + r[1], mouth[2] + r[2]])
    : [[...mouth]];
  const caveRadiusKeys = (cfg.cave && cfg.cave.radiusKeys) ||
    [[0, 2.2], [0.15, 3.0], [0.3, 2.5], [0.55, 3.4], [0.62, 4.4], [0.78, 3.0], [0.9, 4.2], [1, 2.6]];
  const caveRadiusAt = (t) => profileAt(caveRadiusKeys, t) * csOpt;
  const caveSamples = cfg.cave ? catmullRom(cavePts, 6) : [];
  const chamberSpecs = (cfg.cave && cfg.cave.chambers) || [
    { rel: [12, -1.6, -9.5], r: [4.6, 3.4, 4.6] },
    { rel: [16.5, -2.6, 3.5], r: [5.2, 3.8, 5.2] },
  ];
  const chamberElls = chamberSpecs.map((c) => ({
    c: [mouth[0] + caveSide * c.rel[0], mouth[1] + c.rel[1], mouth[2] + c.rel[2]],
    r: c.r,
  }));
  const chamberA = chamberElls[0].c, chamberB = chamberElls[chamberElls.length - 1].c;
  const caveBox = cfg.cave ? aabbAround([...cavePts, ...chamberElls.map((c) => c.c)], 9) : null;
  if (cfg.cave && cfg.cave.shaft && caveBox)
    caveBox.mx[1] = Math.max(caveBox.mx[1], plateauHeight(chamberB[0], chamberB[2]) + 6);
  const DEF_BRANCH_REL = [[0, 0, 0], [3, -3.5, -6], [2, -6, -11]];
  const branchRel = (cfg.cave && cfg.cave.branch) || DEF_BRANCH_REL;
  const branchPts = branchRel.map((r) => [chamberA[0] + caveSide * r[0], chamberA[1] + r[1], chamberA[2] + r[2]]);
  const branchSamples = cfg.cave ? catmullRom(branchPts, 6) : [];

  function caveTool(x, y, z) {
    let d = Infinity;
    for (let i = 0; i < caveSamples.length - 1; i++) {
      const a = caveSamples[i], b = caveSamples[i + 1];
      d = Math.min(d, sdCapsule(x, y, z, a[0], a[1], a[2], caveRadiusAt(a[3]), b[0], b[1], b[2], caveRadiusAt(b[3])));
    }
    for (const ch of chamberElls)
      d = Math.min(d, sdEllipsoid(x, y, z, ch.c[0], ch.c[1], ch.c[2], ch.r[0] * csOpt, ch.r[1] * csOpt, ch.r[2] * csOpt));
    d = Math.min(d, sdEllipsoid(x, y, z, mouth[0] - caveSide * 0.5, mouth[1] + 0.3, mouth[2], 3.2 * csOpt, 3.6 * csOpt, 3.0 * csOpt));
    if (cfg.cave && cfg.cave.shaft) { // vertical entrance shaft: plateau surface -> last chamber
      const sp = chamberB;
      d = Math.min(d, sdCapsule(x, y, z, sp[0], sp[1] + 1, sp[2], 1.7 * csOpt,
        sp[0], plateauHeight(sp[0], sp[2]) + 2.5, sp[2], 1.9 * csOpt));
    }
    for (let i = 0; i < branchSamples.length - 1; i++) {
      const a = branchSamples[i], b = branchSamples[i + 1];
      const r0 = lerp(1.1, 0.5, a[3]) * csOpt, r1 = lerp(1.1, 0.5, b[3]) * csOpt;
      d = Math.min(d, sdCapsule(x, y, z, a[0], a[1], a[2], r0, b[0], b[1], b[2], r1));
    }
    return d;
  }

  // ---- trails --------------------------------------------------------------
  const rimPts = [];
  if (cfg.trails.rim) {
    const rs = cfg.trails.rimSide || -1;
    for (let z = -44; z <= 44; z += 8) {
      const s = mainChannel.sampleAtZ(z);
      const x = s.x + rs * (s.width + 4.5);
      rimPts.push([x, plateauHeight(x, z) + 0.65, z]);
    }
  }
  const rimSamples = rimPts.length ? catmullRom(rimPts, 4) : [];
  const rimBox = rimPts.length ? aabbAround(rimPts, 3.5) : { mn: [1e9, 1e9, 1e9], mx: [-1e9, -1e9, -1e9] };

  let switchSamples = [], switchBox = null, switchPts = [];
  const hasSwitch = !!(cfg.cave && cfg.trails.switchback);
  if (hasSwitch) {
    const topZ = MOUTH_Z + 16;
    const topS = mainChannel.sampleAtZ(topZ);
    const rimX = topS.x + caveSide * (topS.width + 5);
    const topY = plateauHeight(rimX, topZ) + 0.8;
    switchPts.push([rimX, topY, topZ]);
    for (let i = 1; i <= 6; i++) {
      const t = i / 6;
      const y = lerp(topY, mouth[1] + 0.4, t);
      const z = lerp(topZ, MOUTH_Z + 1.5, t) + (i % 2 ? -3.2 : 3.2);
      // centreline rides ~on the true wall face so the capsule carves a bench
      const x = mainChannel.wallPointAt(y, z, caveSide) + caveSide * (0.25 + (i % 2 ? 0.3 : -0.35));
      switchPts.push([x, y, z]);
    }
    switchPts.push([mouth[0] - caveSide * 2.2, mouth[1] - 0.6, mouth[2] + 0.6]);
    switchSamples = catmullRom(switchPts, 6);
    switchBox = aabbAround(switchPts, 3.5);
  }

  function trailTool(samples, radius, x, y, z) {
    let d = Infinity;
    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i], b = samples[i + 1];
      d = Math.min(d, sdCapsule(x, y, z, a[0], a[1], a[2], radius, b[0], b[1], b[2], radius));
    }
    return d;
  }

  // ---- formation ellipsoid arrays (the "rock arrays") ----------------------
  const ellipsoids = [];   // {cx,cy,cz,rx,ry,rz,rotY,br,blend}
  const caps = [];         // caprock paint zones {x,y,z,br}
  const addEll = (cx, cy, cz, rx, ry, rz, rotY = 0, blend = 0.7, isCap = false) => {
    const br = Math.max(rx, ry, rz) * 1.18;
    ellipsoids.push({ cx, cy, cz, rx, ry, rz, rotY, br, blend, bx: cx, bz: cz });
    if (isCap) caps.push({ x: cx, y: cy, z: cz, br: br * 0.95 });
  };

  // -- natural arches (splines of spheres: thick feet, thin crown — the old
  //    formations.ts arch profile, but unioned solid instead of instanced) --
  let archSamples = [], archBox = null, archCrownY = 0;
  const archList = []; // { samples, box, crownY }
  if (cfg.arch) {
    const specs = Array.isArray(cfg.arch) ? cfg.arch : [cfg.arch];
    for (const spec of specs) {
      const az = spec.z, s = mainChannel.sampleAtZ(az);
      const halfW = s.width + (spec.footPad ?? 2.8);
      const yL = plateauHeight(s.x - halfW, az) - 2.2;
      const yR = plateauHeight(s.x + halfW, az) - 2.2;
      const H = spec.H || 8.5, N = 30;
      const samples = [];
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const c = -Math.cos(Math.PI * t);
        const along = Math.sign(c) * Math.pow(Math.abs(c), 0.6) * halfW;
        const crown = Math.pow(Math.max(0, Math.sin(Math.PI * t)), 0.62);
        samples.push({
          x: s.x + along, y: lerp(yL, yR, t) + crown * H,
          z: az + Math.sin(t * Math.PI * 2) * 0.7 + (t - 0.5) * 1.5,
          r: 3.1 - 1.65 * Math.pow(Math.max(0, Math.sin(Math.PI * t)), 0.75) + rng.range(-0.12, 0.12),
          t,
        });
      }
      const box = aabbAround(samples.map((a) => [a.x, a.y, a.z]), 7);
      archList.push({ samples, box, crownY: samples[Math.floor(N / 2)].y });
      for (const t of [0.38, 0.5, 0.62]) {
        const a = samples[Math.round(t * N)];
        addEll(a.x, a.y + a.r * 0.95, a.z, 2.6, 0.8, 2.1, rng.range(0, 3), 0.6, true);
      }
      for (const end of [samples[0], samples[N]]) {
        addEll(end.x, end.y + 1.4, end.z, 3.2, 3.0, 3.2, rng.range(0, 3), 0.9);
      }
    }
    archSamples = archList[0].samples; archBox = archList[0].box; archCrownY = archList[0].crownY;
  }

  // -- rock bridge / overpass (deck of flattened slabs + parapet boulders) --
  let bridgeSamples = [], bridgeBox = null;
  if (cfg.bridge) {
    const bz = cfg.bridge.z ?? 18, s = mainChannel.sampleAtZ(bz);
    const xL = s.x - s.width - 4.5, xR = s.x + s.width + 4.5;
    const yL = plateauHeight(xL, bz) - 0.6, yR = plateauHeight(xR, bz) - 0.6;
    const N = 16;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      bridgeSamples.push({
        x: lerp(xL, xR, t), y: lerp(yL, yR, t) + Math.sin(Math.PI * t) * 1.25,
        z: bz + Math.sin(t * Math.PI * 2) * 0.5, t,
      });
    }
    const slabRx = ((xR - xL) / N) * 0.98;
    for (const b of bridgeSamples) {
      addEll(b.x, b.y, b.z, slabRx, 1.15, 3.1, rng.range(-0.06, 0.06), 0.8);
      for (const side of [-1, 1])
        addEll(b.x + rng.range(-0.4, 0.4), b.y + 1.25, b.z + side * 2.4, 0.75, 0.62, 0.75, rng.range(0, 3), 0.5);
    }
    for (const b of [bridgeSamples[0], bridgeSamples[N]])
      addEll(b.x, b.y - 0.5, b.z, 3.5, 2.4, 3.8, rng.range(0, 3), 0.9);
    bridgeBox = aabbAround(bridgeSamples.map((b) => [b.x, b.y, b.z]), 6);
  }

  // -- hoodoos: stacked strata slabs, pinched soft layers, hard caprock -----
  const hoodooTops = [];
  function hoodoo(x, z, H, R) {
    const baseY = plateauHeight(x, z) - 0.6;
    const layers = Math.max(3, Math.round(H / 1.15));
    let leanX = 0, leanZ = 0;
    const lx = rng.range(-0.10, 0.10), lz = rng.range(-0.10, 0.10);
    for (let i = 0; i < layers; i++) {
      const t = i / layers;
      const r = R * (1 - 0.30 * t) * (i % 2 ? 0.78 : 1.0);
      const y = baseY + (i + 0.55) * (H / layers);
      leanX += lx; leanZ += lz;
      addEll(x + leanX * i, y, z + leanZ * i, r, (H / layers) * 0.74, r * rng.range(0.85, 1.15), rng.range(0, 3), 0.55);
    }
    const topY = baseY + H;
    addEll(x + leanX * layers, topY + R * 0.22, z + leanZ * layers, R * 1.02, R * 0.34, R * 0.95, rng.range(0, 3), 0.6, true);
    hoodooTops.push([x + leanX * layers, topY + R * 0.7, z + leanZ * layers]);
    for (let k = 0; k < 4; k++) {
      const a = rng.range(0, TAU_), rr = R * rng.range(1.2, 1.9), sr = rng.range(0.4, 0.9);
      const sx = x + Math.cos(a) * rr, sz = z + Math.sin(a) * rr;
      addEll(sx, plateauHeight(sx, sz) + sr * 0.3, sz, sr, sr * 0.8, sr * 0.9, rng.range(0, 3), 0.6);
    }
  }
  const TAU_ = Math.PI * 2;
  if (cfg.hoodoos) for (const [hx, hz, hH, hR] of cfg.hoodoos) hoodoo(hx, hz, hH, hR);

  // -- fin / blade of rock ----------------------------------------------------
  let finTop = null;
  if (cfg.fin) {
    const F = cfg.fin;
    const finPts = [];
    for (let i = 0; i <= 9; i++) {
      const t = i / 9;
      const z = lerp(F.from[1], F.to[1], t), x = lerp(F.from[0], F.to[0], t) + Math.sin(t * 5.2) * (F.sway ?? 1.6);
      const h = (F.H || 7.5) * Math.pow(Math.max(0.05, Math.sin(Math.PI * (0.12 + 0.76 * t))), 1.3);
      finPts.push([x, plateauHeight(x, z), z, h]);
    }
    for (const [x, by, z, h] of finPts)
      addEll(x, by + h / 2 - 0.8, z, 1.15, h / 2, 2.0, rng.range(-0.1, 0.1), 0.6);
    finTop = [finPts[4][0], finPts[4][1] + finPts[4][3], finPts[4][2]];
  }

  // -- chockstones wedged across the slot tributary --------------------------
  let chockPt = null;
  if (cfg.chockstones && tribChannel) {
    const cz = cfg.chockstones.z ?? -27;
    const s = tribChannel.sampleAtZ(cz);
    const a = tribChannel.sampleAtZ(cz - 1), b = tribChannel.sampleAtZ(cz + 1);
    const rotY = Math.atan2(b.x - a.x, b.z - a.z);
    addEll(s.x, s.floorY + 4.1, s.z, s.width + 1.3, 1.7, 2.3, rotY, 0.8);
    addEll(s.x + 0.8, s.floorY + 6.1, s.z + 1.2, s.width * 0.8, 1.3, 1.8, rotY + 0.4, 0.8);
    chockPt = [s.x, s.floorY + 5.2, s.z];
  }

  // -- buttes standing on the plateau -----------------------------------------
  for (const [bx, bz, R, Hh] of (cfg.buttes || [])) {
    const baseY = plateauHeight(bx, bz) - 1;
    const layers = 3;
    for (let i = 0; i < layers; i++) {
      const t = i / layers;
      addEll(bx + rng.range(-0.5, 0.5), baseY + (i + 0.6) * (Hh / layers), bz + rng.range(-0.5, 0.5),
        R * (1 - 0.2 * t), (Hh / layers) * 0.72, R * 0.85 * (1 - 0.2 * t), rng.range(0, 3), 0.8);
    }
    addEll(bx, baseY + Hh + 0.8, bz, R * 0.72, 1.1, R * 0.6, rng.range(0, 3), 0.7, true);
  }

  // -- cave brow / lintel rock over the mouth ---------------------------------
  if (cfg.cave)
    addEll(mouth[0] + caveSide * 0.9, mouth[1] + 3.7 * csOpt, mouth[2], 2.6 * csOpt, 0.95, 2.8 * csOpt, 0.3, 0.8);

  // -- talus cones at cliff bases ----------------------------------------------
  const talusN = cfg.talus ?? 0;
  for (let i = 0; i < talusN; i++) {
    const z = -46 + i * (88 / Math.max(talusN - 1, 1)) + rng.range(-2, 2);
    const s = mainChannel.sampleAtZ(z);
    const side = i % 2 ? 1 : -1;
    const a = mainChannel.sampleAtZ(z - 2), b = mainChannel.sampleAtZ(z + 2);
    addEll(s.x + side * (s.width + 0.8), s.floorY + 0.4, s.z,
      3.6, 1.9, 5.2, Math.atan2(b.x - a.x, b.z - a.z) + rng.range(-0.2, 0.2), 0.9);
  }

  // -- boulder scatter: big blocks near walls, small scree everywhere ---------
  const dens = opts.boulderDensity;
  const bigN = Math.round(52 * dens), smallN = Math.round(130 * dens);
  for (let i = 0; i < bigN; i++) {
    const s = mainChannel.samples[Math.floor(rng.next() * mainChannel.samples.length)];
    const si = mainChannel.samples.indexOf(s);
    const w = mainChannel.ws[si], fl = mainChannel.floors[si];
    const side = rng.sign();
    const lat = w * rng.range(0.5, 0.92);
    const r = rng.next() < 0.18 ? rng.range(2.2, 3.1) : rng.range(1.1, 2.0);
    addEll(s[0] + side * lat, fl + r * 0.42, s[2] + rng.range(-3, 3),
      r * rng.range(0.85, 1.25), r * rng.range(0.7, 1.0), r * rng.range(0.85, 1.2), rng.range(0, 3), 0.65);
  }
  for (let i = 0, guard = 0; i < smallN && guard < smallN * 4; i++, guard++) {
    if (rng.next() < 0.45) { // canyon-floor scree (kept out of the river centre)
      const si = Math.floor(rng.next() * mainChannel.samples.length);
      const s = mainChannel.samples[si];
      const w = mainChannel.ws[si];
      const lat = rng.sign() * w * rng.range(0.32, 0.85);
      const r = rng.range(0.35, 0.95);
      addEll(s[0] + lat, mainChannel.floors[si] + r * 0.35, s[2] + rng.range(-2, 2),
        r, r * 0.8, r * 0.95, rng.range(0, 3), 0.55);
    } else { // plateau scree (kept out of canyon + rim trail)
      const x = rng.range(-42, 42), z = rng.range(-54, 54);
      const s = mainChannel.sampleAtZ(z);
      if (Math.abs(x - s.x) < s.width + 2.5) continue;
      if (Math.abs(x - (s.x - s.width - 4.5)) < 2.4) continue;
      const r = rng.range(0.35, 0.95);
      addEll(x, plateauHeight(x, z) + r * 0.3, z, r, r * 0.8, r, rng.range(0, 3), 0.55);
    }
  }

  const formationsBin = new BinIndex(8);
  for (const e of ellipsoids) formationsBin.add(e);

  // -- speleothems: stalactites, stalagmites, columns --------------------------
  const speleo = []; // {ax,ay,az,ra,bx,by,bz,rb, cx,cy,cz,br}
  let stalactitePt = null;
  if (opts.cave) {
    for (let i = 2; i < caveSamples.length - 3; i += 2) {
      const s = caveSamples[i], t = s[3];
      if (t < 0.10 || t > 0.97) continue;
      const rad = caveRadiusAt(t);
      if (rad < 2.3) continue;
      const jx = rng.range(-1, 1), jz = rng.range(-1, 1);
      const isColumn = i % 9 === 2;
      if (rng.next() < 0.8 || isColumn) {
        const len = Math.min(rad * 1.25, rng.range(1.4, 3.6));
        const top = [s[0] + jx, s[1] + rad * 0.92, s[2] + jz];
        const tip = [top[0] + rng.range(-0.3, 0.3), top[1] - len, top[2] + rng.range(-0.3, 0.3)];
        const ra = rng.range(0.55, 0.95);
        speleo.push({ ax: top[0], ay: top[1], az: top[2], ra, bx: tip[0], by: tip[1], bz: tip[2], rb: 0.06 });
        if (!stalactitePt && len > 2.4) stalactitePt = [(top[0] + tip[0]) / 2, (top[1] + tip[1]) / 2, (top[2] + tip[2]) / 2];
      }
      if (rng.next() < 0.75 || isColumn) {
        const len = Math.min(rad * 1.05, rng.range(1.2, 3.2));
        const base = [s[0] + jx * 0.7, s[1] - rad * 0.92, s[2] + jz * 0.7];
        const tip = [base[0] + rng.range(-0.3, 0.3), base[1] + len, base[2] + rng.range(-0.3, 0.3)];
        const ra = rng.range(0.6, 1.0);
        speleo.push({ ax: base[0], ay: base[1], az: base[2], ra, bx: tip[0], by: tip[1], bz: tip[2], rb: 0.08 });
        if (isColumn) {
          const cTop = [s[0] + jx, s[1] + rad * 0.9, s[2] + jz];
          const cBot = [s[0] + jx * 0.7, s[1] - rad * 0.9, s[2] + jz * 0.7];
          speleo.push({ ax: cTop[0], ay: cTop[1], az: cTop[2], ra: 0.7, bx: cBot[0], by: cBot[1], bz: cBot[2], rb: 0.7 });
        }
      }
    }
  }

  // ---- ICE field (separate mesh/material) --------------------------------------
  const iceItems = [];  // capsules and ellipsoids, binned
  const icePts = [];    // points used to tint nearby rock icy
  function addIcicle(top, len, baseR) {
    const tip = [top[0] + rng.range(-0.25, 0.25), top[1] - len, top[2] + rng.range(-0.25, 0.25)];
    iceItems.push({
      kind: "cap", ax: top[0], ay: top[1], az: top[2], ra: baseR, bx2: tip[0], by2: tip[1], bz2: tip[2], rb: 0.03,
      bx: (top[0] + tip[0]) / 2, by: (top[1] + tip[1]) / 2, bz: (top[2] + tip[2]) / 2,
      br: len / 2 + baseR + 0.2,
    });
    icePts.push([(top[0] + tip[0]) / 2, (top[1] + tip[1]) / 2, (top[2] + tip[2]) / 2]);
  }
  let frozenFallPt = null, iceBridgePt = null;
  if (opts.ice) {
    if (cfg.arch && cfg.ice.archIcicles !== false) for (const A of archList) for (let i = 1; i < A.samples.length - 1; i += 1) {
      const a = A.samples[i];
      addIcicle([a.x + rng.range(-0.8, 0.8), a.y - a.r * 0.45, a.z + rng.range(-0.5, 0.5)],
        (1.3 + rng.next() * 2.0) * (0.55 + 0.75 * Math.sin(Math.PI * a.t)), rng.range(0.30, 0.52));
    }
    if (opts.bridge && cfg.ice.bridgeIcicles !== false) for (let i = 1; i < bridgeSamples.length - 1; i += 1) {
      const b = bridgeSamples[i];
      addIcicle([b.x + rng.range(-1, 1), b.y - 0.85, b.z + rng.range(-1.6, 1.6)],
        rng.range(1.0, 2.6), rng.range(0.28, 0.46));
    }
    if (opts.cave && cfg.ice.cave !== false) {
      for (let i = 0; i <= 8; i++) {
        const a = (i / 8) * Math.PI;
        if (Math.sin(a) < 0.62) continue;
        addIcicle([mouth[0] - 0.8 * csOpt, mouth[1] + Math.sin(a) * 3.15 * csOpt, mouth[2] + Math.cos(a) * 2.4 * csOpt],
          rng.range(0.9, 2.0), rng.range(0.26, 0.44));
      }
      // icy coating cones in chamber B
      for (let i = 0; i < 6; i++) {
        const a = rng.range(0, Math.PI * 2), rr = rng.range(1, 3.4) * csOpt;
        const ix = chamberB[0] + Math.cos(a) * rr, iz = chamberB[2] + Math.sin(a) * rr;
        const iy = chamberB[1] - 2.9 * csOpt;
        iceItems.push({
          kind: "cap", ax: ix, ay: iy, az: iz, ra: rng.range(0.4, 0.7), bx2: ix, by2: iy + rng.range(1.2, 2.4), bz2: iz, rb: 0.05,
          bx: ix, by: iy + 0.8, bz: iz, br: 1.8,
        });
      }
      // frozen pool on chamber B floor
      iceItems.push({
        kind: "ell", cx: chamberB[0], cy: chamberB[1] - 3.1 * csOpt, cz: chamberB[2],
        rx: 3.4 * csOpt, ry: 0.5, rz: 3.4 * csOpt, rotY: 0.4, bx: chamberB[0], bz: chamberB[2], br: 3.8 * csOpt,
      });
    }
    // frozen waterfall sheet hugging the gorge wall
    if (cfg.ice.frozenFall) {
      const FF = cfg.ice.frozenFall;
      const fSide = FF.side || 1;
      const s = mainChannel.sampleAtZ(FF.z ?? -32);
      const topY = FF.topY || 19, botY = s.floorY + 1;
      const wallX = mainChannel.wallPointAt(topY - 4, s.z, fSide);
      const steps = 8;
      for (let i = 0; i < steps; i++) {
        const y = lerp(topY, botY, (i + 0.5) / steps);
        const wx = mainChannel.wallPointAt(y, s.z, fSide);
        iceItems.push({
          kind: "ell", cx: wx - fSide * 0.2, cy: y, cz: s.z + rng.range(-0.3, 0.3),
          rx: 0.55, ry: (topY - botY) / steps * 0.78, rz: 3.6, rotY: 0,
          bx: wx, bz: s.z, br: 3.2,
        });
      }
      for (let i = 0; i < 7; i++)
        addIcicle([wallX - fSide * 0.45, botY + rng.range(0.5, 1.5), s.z + rng.range(-2.4, 2.4)], rng.range(1.4, 3.0), rng.range(0.30, 0.50));
      frozenFallPt = [wallX - fSide * 1.2, (topY + botY) / 2, s.z];
    }
    // ice bridge wedged across the slot tributary
    if (cfg.ice.iceBridge && tribChannel) {
      const s = tribChannel.sampleAtT(cfg.ice.iceBridge.t ?? 0.62); // downstream of the chockstone, where the slot is deep
      iceItems.push({
        kind: "ell", cx: s.x, cy: s.floorY + 3.5, cz: s.z,
        rx: 2.1, ry: 0.65, rz: s.width + 1.7, rotY: 0.9, bx: s.x, bz: s.z, br: s.width + 2.2,
      });
      for (let i = -2; i <= 2; i++)
        addIcicle([s.x + rng.range(-1.2, 1.2), s.floorY + 3.1, s.z + i * 1.4], rng.range(0.9, 2.0), rng.range(0.26, 0.44));
      iceBridgePt = [s.x, s.floorY + 4.4, s.z];
    }
  }
  const iceBin = new BinIndex(8);
  for (const it of iceItems) iceBin.add(it);
  const iceScratch = [];
  // bounding box of all ice, so the ice mesh can be baked on a finer cropped
  // grid than the rock (icicles are thinner than a Balanced rock voxel)
  let iceBox = null;
  if (iceItems.length) {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const it of iceItems) {
      const cy = it.by ?? it.cy ?? 0;
      mn[0] = Math.min(mn[0], it.bx - it.br); mx[0] = Math.max(mx[0], it.bx + it.br);
      mn[1] = Math.min(mn[1], cy - it.br);    mx[1] = Math.max(mx[1], cy + it.br);
      mn[2] = Math.min(mn[2], it.bz - it.br); mx[2] = Math.max(mx[2], it.bz + it.br);
    }
    iceBox = { min: mn, max: mx };
  }

  function iceField(x, y, z) {
    let d = 10;
    iceBin.query(x, z, iceScratch);
    for (const it of iceScratch) {
      const dx = x - it.bx, dy = y - (it.by ?? it.cy ?? 0), dz = z - it.bz;
      if (dx * dx + dy * dy + dz * dz > (it.br + 1.5) * (it.br + 1.5)) continue;
      let dd;
      if (it.kind === "cap") dd = sdCapsule(x, y, z, it.ax, it.ay, it.az, it.ra, it.bx2, it.by2, it.bz2, it.rb);
      else dd = sdEllipsoid(x, y, z, it.cx, it.cy, it.cz, it.rx, it.ry, it.rz, it.rotY || 0);
      if (dd < d) d = dd;
    }
    return d;
  }

  // ---- THE FIELD -------------------------------------------------------------
  const scratch = [];
  const domC = [(DOMAIN.min[0] + DOMAIN.max[0]) / 2, (DOMAIN.min[1] + DOMAIN.max[1]) / 2, (DOMAIN.min[2] + DOMAIN.max[2]) / 2];
  const domH = [(DOMAIN.max[0] - DOMAIN.min[0]) / 2, (DOMAIN.max[1] - DOMAIN.min[1]) / 2, (DOMAIN.max[2] - DOMAIN.min[2]) / 2];

  function field(x, y, z) {
    let d = y - plateauHeight(x, z);

    d = smoothSubtract(d, mainChannel.tool(x, y, z), 1.1);
    if (tribChannel) d = smoothSubtract(d, tribChannel.tool(x, y, z), 0.8);

    if (opts.cave && inAABB(caveBox, x, y, z))
      d = smoothSubtract(d, caveTool(x, y, z), 0.85);

    if (inAABB(rimBox, x, y, z))
      d = smoothSubtract(d, trailTool(rimSamples, 1.15, x, y, z), 0.45);
    if (hasSwitch && inAABB(switchBox, x, y, z))
      d = smoothSubtract(d, trailTool(switchSamples, 1.0, x, y, z), 0.45);

    if (cfg.arch) for (const A of archList) {
      if (!inAABB(A.box, x, y, z)) continue;
      for (const a of A.samples)
        d = smin(d, sdSphere(x, y, z, a.x, a.y, a.z, a.r), 1.1);
    }

    formationsBin.query(x, z, scratch);
    for (const e of scratch) {
      const dx = x - e.cx, dy = y - e.cy, dz = z - e.cz;
      const lim = e.br + 1.6;
      if (dx * dx + dy * dy + dz * dz > lim * lim) continue;
      d = smin(d, sdEllipsoid(x, y, z, e.cx, e.cy, e.cz, e.rx, e.ry, e.rz, e.rotY), e.blend);
    }

    if (opts.cave && inAABB(caveBox, x, y, z)) {
      for (const s of speleo) {
        const mx = (s.ax + s.bx) / 2, my = (s.ay + s.by) / 2, mz = (s.az + s.bz) / 2;
        const dx = x - mx, dy = y - my, dz = z - mz;
        const lim = (Math.abs(s.ay - s.by) + Math.abs(s.ax - s.bx) + Math.abs(s.az - s.bz)) * 0.5 + 1.6;
        if (dx * dx + dy * dy + dz * dz > lim * lim) continue;
        d = smin(d, sdCapsule(x, y, z, s.ax, s.ay, s.az, s.ra, s.bx, s.by, s.bz, s.rb), 0.5);
      }
    }

    // erosion: band-limited noise displacement, only near the surface so the
    // far field (and therefore every boolean decision) stays stable.
    if (d > -5 && d < 5 && opts.erosion > 0.01) {
      const n = fbm3(x * 0.17 + phase * 3, y * 0.17, z * 0.17, 4) - 0.5;
      const r = ridged3(x * 0.5, y * 0.5 + phase2, z * 0.5, 3) - 0.5;
      d += (n * 1.5 + r * 0.7) * opts.erosion * smoothstep(5, 0, Math.abs(d)) * 0.55;
    }

    // watertight domain containment
    d = Math.max(d, sdRoundBox(x, y, z, domC[0], domC[1], domC[2], domH[0], domH[1], domH[2], 1.5));
    return d;
  }

  // ---- PAINT ------------------------------------------------------------------
  const PALETTES = {
    desert: { strata: ["#8a4b32", "#a9633c", "#c07f4a", "#d9a05b", "#7c3f2a", "#e0af6e"].map(hexLinear), dust: hexLinear("#c9a06b"), sand: hexLinear("#bb8d5f"), path: hexLinear("#dcbb82"), cap: hexLinear("#463126"), cave: hexLinear("#9c7d5f"), snow: hexLinear("#f2f6f8") },
    ice: { strata: ["#5d6a72", "#71808a", "#8fa3ad", "#a8bcc4", "#4e5a63", "#93a7b1"].map(hexLinear), dust: hexLinear("#b6c4ca"), sand: hexLinear("#9fb4bc"), path: hexLinear("#cfdde2"), cap: hexLinear("#3d454c"), cave: hexLinear("#8d9295"), snow: hexLinear("#eef6fa") },
    mixed: { strata: ["#8a4b32", "#a9633c", "#bd7c47", "#d9a05b", "#6e4a3a", "#c99a63"].map(hexLinear), dust: hexLinear("#c9a06b"), sand: hexLinear("#bb8d5f"), path: hexLinear("#dcbb82"), cap: hexLinear("#463126"), cave: hexLinear("#a08160"), snow: hexLinear("#f2f6f8") },
  };
  const pal = PALETTES[opts.climate] || PALETTES.mixed;
  const tmp = [0, 0, 0], tmp2 = [0, 0, 0];

  function paint(x, y, z, nx, ny, nz, ao, out) {
    const warp = (fbm3(x * 0.03, y * 0.03 + phase, z * 0.03, 3) - 0.5) * 6;
    const bandPos = (y + warp) * 0.5 * opts.strata;
    const bandIdx = Math.floor(bandPos);
    const cA = pal.strata[Math.abs(bandIdx) % pal.strata.length];
    const cB = pal.strata[Math.abs(bandIdx + 1) % pal.strata.length];
    const bf = clamp((bandPos - bandIdx) * 6, 0, 1); // mostly hard bands, soft seam
    lerpRGB(cA, cB, bf * smoothstep(0.75, 1, bandPos - bandIdx), tmp);

    // cliff shading + desert varnish streaks running downhill
    let mult = 0.82 + 0.18 * ny;
    if (ny < 0.4) {
      const streak = noise3(x * 1.35, y * 0.07, z * 1.35);
      mult *= 1 - 0.30 * smoothstep(0.55, 0.82, streak) * (1 - ny);
    }
    out[0] = tmp[0]; out[1] = tmp[1]; out[2] = tmp[2];

    const mixTo = (col, amt) => { out[0] = lerp(out[0], col[0], amt); out[1] = lerp(out[1], col[1], amt); out[2] = lerp(out[2], col[2], amt); };

    // dusty flat tops and sandy canyon floor
    const flatAmt = smoothstep(0.72, 0.92, ny);
    if (flatAmt > 0.01) {
      const dn = 0.5 + 0.5 * noise3(x * 0.2, 4.4, z * 0.2);
      mixTo(y < 9 ? pal.sand : pal.dust, flatAmt * 0.55 * dn);
    }

    // paths: rim trail, switchback, bridge deck walkway
    let pathAmt = 0;
    if (rimSamples.length && y > 14) {
      const dd = distToPolylineXZ(x, z, rimSamples);
      pathAmt = Math.max(pathAmt, smoothstep(2.4, 1.1, dd));
    }
    if (hasSwitch && inAABB(switchBox, x, y, z)) {
      const dd = distToPolylineXZ(x, z, switchSamples);
      pathAmt = Math.max(pathAmt, smoothstep(2.0, 0.9, dd));
    }
    if (opts.bridge && inAABB(bridgeBox, x, y, z)) {
      const dd = distToPolylineXZ(x, z, bridgeSamples.map((b) => [b.x, b.y, b.z, b.t]));
      pathAmt = Math.max(pathAmt, smoothstep(2.7, 1.2, dd) * smoothstep(0.3, 0.75, ny));
    }
    if (pathAmt > 0.01) mixTo(pal.path, pathAmt * 0.8);

    // snow above the snowline on gentle slopes (painted BEFORE caprock so dark caps shed snow)
    const snowAmt = smoothstep(opts.snowline, opts.snowline + 5, y + (noise3(x * 0.12, 0, z * 0.12) - 0.5) * 6)
      * smoothstep(0.5, 0.82, ny);
    if (snowAmt > 0.01) mixTo(pal.snow, snowAmt * 0.9);

    // caprock: dark hard stone on hoodoo tops, arch crown, butte tops
    for (const c of caps) {
      const dx = x - c.x, dy = y - c.y, dz = z - c.z;
      const dd = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dd < c.br) mixTo(pal.cap, smoothstep(c.br, c.br * 0.55, dd) * 0.85);
    }

    // cave interior: pale travertine, deepening with distance into the system
    if (opts.cave && inAABB(caveBox, x, y, z)) {
      let best = Infinity, bt = 0;
      for (const s of caveSamples) {
        const dd = Math.hypot(x - s[0], y - s[1], z - s[2]) - caveRadiusAt(s[3]);
        if (dd < best) { best = dd; bt = s[3]; }
      }
      if (best < 1.5) {
        const amt = smoothstep(1.5, 0.2, best) * 0.75;
        mixTo(pal.cave, amt);
        const deep = 1 - 0.30 * bt;
        out[0] *= deep; out[1] *= deep; out[2] *= deep;
      }
      const dp = Math.hypot(x - chamberB[0], y - (chamberB[1] - 3 * csOpt), z - chamberB[2]);
      if (dp < 4.4) mixTo(hexLinear("#b9d9e8"), smoothstep(4.4, 2.2, dp) * 0.4);
    }

    // icy tint on rock right next to ice formations
    if (opts.ice) {
      let bd2 = Infinity;
      for (const p of icePts) {
        const dx = x - p[0], dy = y - p[1], dz = z - p[2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < bd2) bd2 = d2;
      }
      if (bd2 < 1.7) mixTo(hexLinear("#bfe0ee"), smoothstep(1.7, 0.5, bd2) * 0.28);
    }


    // grain
    const g = (0.90 + 0.20 * noise3(x * 1.8, y * 1.8, z * 1.8)) * (0.95 + 0.10 * noise3(x * 6, y * 6, z * 6));
    out[0] *= g * mult; out[1] *= g * mult; out[2] *= g * mult;
    return out;
  }

  // ---- landmarks + river ribbon data ------------------------------------------
  const mid = mainChannel.sampleAtZ(-30);
  const landmarks = {};
  if (opts.arch) {
    const a = archSamples[Math.floor(archSamples.length / 2)];
    landmarks.arch = { p: [a.x, a.y + a.r + 0.6, a.z], label: "Natural arch — spline rocks, thick feet / thin crown" };
  }
  if (archList.length > 1) {
    const a2 = archList[1].samples[Math.floor(archList[1].samples.length / 2)];
    landmarks.arch2 = { p: [a2.x, a2.y + a2.r + 0.6, a2.z], label: "Second arch — another spline-rock span downstream" };
  }
  if (opts.bridge) {
    const a = bridgeSamples[Math.floor(bridgeSamples.length / 2)];
    landmarks.bridge = { p: [a.x, a.y + 2.2, a.z], label: "Rock bridge / overpass — deck + parapet boulders" };
  }
  landmarks.gorge = { p: [mid.x, mid.floorY + 9, mid.z], label: "Gorge — canyon carved by a spline subtraction" };
  if (opts.hoodoos && hoodooTops.length)
    landmarks.hoodoo = { p: hoodooTops[0], label: "Hoodoos — pinched strata under caprock" };
  if (finTop) landmarks.fin = { p: finTop, label: "Fin — blade of rock along a curved spline" };
  if (chockPt) landmarks.slot = { p: chockPt, label: "Slot canyon + chockstones wedged across" };
  if (opts.cave) {
    landmarks.caveMouth = { p: [mouth[0] - 2.5, mouth[1] + 3.4 * csOpt, mouth[2]], label: "Cave mouth — tube spline subtracted from the cliff" };
    landmarks.chamber = { p: [chamberB[0], chamberB[1] + 2.5, chamberB[2]], label: "Cave chamber — speleothems" };
    if (stalactitePt) landmarks.stalactite = { p: stalactitePt, label: "Stalactites / stalagmites / columns" };
    landmarks.switchback = { p: switchPts[3], label: "Switchback path carved down the cliff" };
  }
  if (opts.ice && frozenFallPt) landmarks.frozenFall = { p: frozenFallPt, label: "Frozen waterfall + icicle fringe" };
  if (opts.ice && iceBridgePt) landmarks.iceBridge = { p: iceBridgePt, label: "Ice bridge over the slot" };
  if (rimPts.length > 5) landmarks.rimTrail = { p: rimPts[5], label: "Rim trail — shallow spline carve along the plateau" };

  const river = [];
  if (cfg.river) for (let i = 0; i < mainChannel.samples.length; i += 3) {
    river.push({
      x: mainChannel.xs[i], z: mainChannel.zs[i],
      y: mainChannel.floors[i] + 0.22, w: Math.max(1.1, mainChannel.ws[i] * 0.42),
    });
  }

  return {
    opts, field, iceField, paint, plateauHeight,
    landmarks,
    meta: {
      rimSamples, switchSamples, bridgeSamples: bridgeSamples.map((b) => [b.x, b.y, b.z, b.t]),
      caveSamples: caveSamples.map((s) => ({ p: [s[0], s[1], s[2]], r: caveRadiusAt(s[3]), t: s[3] })),
      caps, icePts, river, mouth, chamberA, chamberB, chambers: chamberElls.map((c) => c.c), archSamples, archList, iceBox,
      hasIce: opts.ice && iceItems.length > 0,
    },
    stats: { ellipsoids: ellipsoids.length, speleo: speleo.length, archRocks: archList.reduce((n, A) => n + A.samples.length, 0), iceItems: iceItems.length },
  };
}
