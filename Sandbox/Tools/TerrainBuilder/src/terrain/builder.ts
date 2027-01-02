/**
 * Turns editable splines into a list of GPU primitives.
 * NOTE: this only *places* primitives. All signed-distance evaluation and boolean
 * operations happen on the GPU in the bake shader.
 */
import { add, axisAngle, clamp, cross, eulerQuat, hashString, lerp, makeRng, mul, norm, qmul, resample, type Rng } from "./math";
import type { BuiltScene, CarveSegment, Quat, RockInstance, RockParams, Scene, Spline, TerrainParams, Vec3 } from "./types";

export const MAX_ROCKS = 4096;
export const MAX_SEGMENTS = 512;

const STYLE_TYPE = { boulder: 0, slab: 1, column: 2, spire: 3 } as const;

interface Ctx {
  t: TerrainParams;
  k: RockParams;
  out: BuiltScene;
  rng: Rng;
  spline: Spline;
}

interface RockOpts {
  pos: Vec3;
  scale: Vec3;
  quat?: Quat;
  type?: number;
  op?: number;
  blend?: number;
  noise?: number;
  /** if true the user's rock style override does not apply */
  keepType?: boolean;
}

function rock(ctx: Ctx, o: RockOpts) {
  if (ctx.out.rocks.length >= MAX_ROCKS) return;
  let type = o.type ?? 0;
  if (!o.keepType && ctx.k.style !== "mixed") type = STYLE_TYPE[ctx.k.style];
  ctx.out.rocks.push({
    pos: o.pos,
    scale: [Math.max(0.15, o.scale[0]), Math.max(0.15, o.scale[1]), Math.max(0.15, o.scale[2])],
    quat: o.quat ?? eulerQuat(ctx.rng.range(0, Math.PI * 2)),
    seed: ctx.rng.range(1, 1000),
    type,
    op: o.op ?? 0,
    blend: o.blend ?? ctx.k.blend,
    noise: o.noise ?? 1,
  });
}

function segment(ctx: Ctx, s: CarveSegment) {
  if (ctx.out.segments.length < MAX_SEGMENTS) ctx.out.segments.push(s);
}

const sizeOf = (ctx: Ctx) => ctx.spline.size * ctx.k.sizeScale;
const densityOf = (ctx: Ctx) => Math.max(0.15, ctx.spline.density * ctx.k.densityScale);
const jitterOf = (ctx: Ctx) => ctx.spline.jitter * ctx.k.jitterScale;
const tiltOf = (ctx: Ctx, amt = 0.35) => ctx.rng.signed() * ctx.k.tilt * amt;
const yawFromTangent = (t: Vec3) => Math.atan2(-t[2], t[0]);

/* ------------------------------------------------------------------ gorge */

function buildGorge(ctx: Ctx) {
  const { spline, t, rng } = ctx;
  const W = t.gorgeWidth;
  const carve = resample(spline.points, 3.2);
  for (let i = 0; i < carve.length - 1; i++) {
    const a = carve[i];
    const b = carve[i + 1];
    segment(ctx, { a: [a.x, a.y, a.z], b: [b.x, b.y, b.z], ra: a.r * W, rb: b.r * W, kind: 0, floorA: a.y, floorB: b.y });
  }

  // wall rocks: stacked strata blocks arrayed down both walls
  const size = sizeOf(ctx);
  const jit = jitterOf(ctx);
  const step = (size * 1.55) / densityOf(ctx);
  const samples = resample(spline.points, step);
  for (const side of [-1, 1]) {
    for (const s of samples) {
      const depth = Math.max(3, t.plateau - s.y);
      const rows = Math.max(2, Math.round(depth / (size * 1.25)));
      for (let j = 0; j < rows; j++) {
        if (rng.next() < 0.16) continue; // leave alcoves in the wall
        const frac = (j + 0.5) / rows;
        const hw = s.r * W * (1 + t.gorgeFlare * frac);
        const deep = size * rng.range(0.75, 1.15);
        const off = side * (hw + deep * rng.range(0.4, 0.75));
        const along = rng.signed() * step * 0.4 * jit;
        const tall = (depth / rows) * rng.range(0.42, 0.62);
        rock(ctx, {
          pos: [
            s.x + s.normal[0] * off + s.tangent[0] * along,
            s.y + frac * depth + rng.signed() * tall * 0.3 * jit - (j === rows - 1 ? tall * 0.35 : 0),
            s.z + s.normal[2] * off + s.tangent[2] * along,
          ],
          scale: [size * rng.range(0.7, 1.25), tall, deep],
          quat: eulerQuat(yawFromTangent(s.tangent) + rng.signed() * 0.35 * jit, tiltOf(ctx, 0.2), tiltOf(ctx, 0.25)),
          type: rng.next() < 0.62 ? 1 : rng.next() < 0.5 ? 0 : 2,
        });
      }
      // talus at the foot of the wall
      if (rng.next() < 0.5) {
        const off = side * (s.r * W - rng.range(0.2, 1.4));
        const r = size * rng.range(0.18, 0.5);
        rock(ctx, {
          pos: [s.x + s.normal[0] * off, s.y + r * 0.4, s.z + s.normal[2] * off],
          scale: [r * 1.2, r * 0.8, r],
          quat: eulerQuat(rng.range(0, 6.28), tiltOf(ctx, 1), tiltOf(ctx, 1)),
          type: 0,
        });
      }
    }
  }
}

/* ------------------------------------------------------------------ cliff */

function buildCliff(ctx: Ctx) {
  const { spline, rng } = ctx;
  const size = sizeOf(ctx);
  const jit = jitterOf(ctx);
  const step = (size * 1.35) / densityOf(ctx);
  const samples = resample(spline.points, step);
  samples.forEach((s, i) => {
    const height = Math.max(2, s.r);
    const columnar = rng.next() < 0.18;
    if (columnar) {
      // a protruding buttress made of tall vertical blocks
      const n = 2 + Math.floor(rng.next() * 2);
      for (let c = 0; c < n; c++) {
        const h = height * rng.range(0.4, 0.62);
        rock(ctx, {
          pos: [s.x + rng.signed() * size * 0.6, s.y + h * 0.75, s.z + rng.signed() * size * 0.6],
          scale: [size * rng.range(0.45, 0.75), h, size * rng.range(0.45, 0.75)],
          quat: eulerQuat(rng.range(0, 6.28), tiltOf(ctx, 0.15), tiltOf(ctx, 0.15)),
          type: 2,
        });
      }
    }
    const rows = Math.max(2, Math.round(height / (size * 0.95)));
    for (let j = 0; j < rows; j++) {
      const frac = (j + 0.5) / rows;
      const stagger = (j % 2) * step * 0.5;
      const lean = (1 - frac) * size * 0.65 + rng.signed() * size * 0.45 * jit;
      const along = stagger + rng.signed() * step * 0.25 * jit;
      const tall = (height / rows) * rng.range(0.5, 0.68);
      rock(ctx, {
        pos: [
          s.x + s.tangent[0] * along + s.normal[0] * lean,
          s.y + frac * height,
          s.z + s.tangent[2] * along + s.normal[2] * lean,
        ],
        scale: [size * rng.range(0.75, 1.35), tall, size * rng.range(0.7, 1.1) * (1.15 - frac * 0.35)],
        quat: eulerQuat(yawFromTangent(s.tangent) + rng.signed() * 0.5 * jit, tiltOf(ctx, 0.25), tiltOf(ctx, 0.3)),
        type: rng.next() < 0.6 ? 1 : 0,
      });
    }
    // crown boulders on the lip
    if (i % 2 === 0) {
      const r = size * rng.range(0.4, 0.75);
      rock(ctx, {
        pos: [s.x - s.normal[0] * size * 0.3, s.y + height + r * 0.2, s.z - s.normal[2] * size * 0.3],
        scale: [r * 1.2, r * 0.8, r],
        type: 0,
      });
    }
  });
}

/* ------------------------------------------------------------------ portals */

/** A ring of blocks framing a tunnel / cave mouth. */
function buildPortal(ctx: Ctx, center: Vec3, dir: Vec3, radius: number) {
  const { rng } = ctx;
  const side = norm(cross([0, 1, 0], dir));
  const count = Math.round(7 + radius);
  for (let i = 0; i <= count; i++) {
    const a = (i / count) * Math.PI * 1.2 - Math.PI * 0.1;
    const rr = radius + rng.range(0.55, 1.0);
    const p = add(center, add(mul(side, Math.cos(a) * rr), [0, Math.sin(a) * rr * 0.95, 0]));
    const s = radius * rng.range(0.28, 0.45);
    rock(ctx, {
      pos: add(p, mul(dir, rng.signed() * 0.6)),
      scale: [s * 1.2, s, s * 1.25],
      quat: qmul(axisAngle(dir, a - Math.PI / 2), eulerQuat(yawFromTangent(side), tiltOf(ctx), tiltOf(ctx))),
      type: 0,
      op: 2,
    });
  }
}

/** Cutter rocks that are boolean-subtracted to give tube walls a fractured profile. */
function cutterRing(ctx: Ctx, c: Vec3, tangent: Vec3, radius: number, count: number) {
  const { rng, k } = ctx;
  const side = norm(cross([0, 1, 0], tangent));
  const up = norm(cross(tangent, side));
  const n = Math.round(count * k.cutters);
  for (let i = 0; i < n; i++) {
    const a = rng.range(-0.35, Math.PI + 0.35);
    const rr = radius * rng.range(0.82, 1.05);
    const p = add(c, add(mul(side, Math.cos(a) * rr), mul(up, Math.sin(a) * rr)));
    const s = radius * rng.range(0.18, 0.36);
    rock(ctx, {
      pos: add(p, mul(tangent, rng.signed())),
      scale: [s * rng.range(0.8, 1.5), s * rng.range(0.5, 1), s * rng.range(0.8, 1.3)],
      quat: eulerQuat(rng.range(0, 6.28), tiltOf(ctx, 1.4), tiltOf(ctx, 1.4)),
      type: 1,
      op: 1,
      blend: 0.15,
      noise: 0.6,
    });
  }
}

/* ------------------------------------------------------------------ tunnel */

function buildTunnel(ctx: Ctx) {
  const { spline, t } = ctx;
  const samples = resample(spline.points, 2.4);
  const S = t.tunnelSize;
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    const ra = a.r * S;
    const rb = b.r * S;
    segment(ctx, { a: [a.x, a.y, a.z], b: [b.x, b.y, b.z], ra, rb, kind: 1, floorA: a.y - ra * 0.62, floorB: b.y - rb * 0.62 });
    cutterRing(ctx, [a.x, a.y, a.z], a.tangent, ra, 3 * densityOf(ctx));
    // a lantern every few metres, hung just under the roof
    if (i % 3 === 1) ctx.out.lights.push([a.x, a.y + ra * 0.45, a.z, 5]);
    // structural ribs that look like natural bracing
    if (i % 4 === 2) {
      const side = norm(cross([0, 1, 0], a.tangent));
      for (const sg of [-1, 1]) {
        rock(ctx, {
          pos: add([a.x, a.y - ra * 0.35, a.z], mul(side, sg * ra * 1.02)),
          scale: [ra * 0.28, ra * 0.85, ra * 0.3],
          quat: eulerQuat(yawFromTangent(a.tangent), tiltOf(ctx, 0.2), sg * 0.18),
          type: 2,
          op: 2,
        });
      }
    }
  }
  if (samples.length > 1) {
    const first = samples[0];
    const last = samples[samples.length - 1];
    buildPortal(ctx, [first.x, first.y, first.z], first.tangent, first.r * S);
    buildPortal(ctx, [last.x, last.y, last.z], last.tangent, last.r * S);
  }
}

/* ------------------------------------------------------------------ cave */

function buildSpeleothems(ctx: Ctx, c: Vec3, R: number, floor: number) {
  const { rng, t } = ctx;
  const ry = R * 0.75;
  const size = sizeOf(ctx);
  const area = R * R;
  const ceilingAt = (d: number) => c[1] + ry * Math.sqrt(Math.max(0, 1 - (d * d) / (R * R)));

  const place = () => {
    const a = rng.range(0, Math.PI * 2);
    const d = Math.sqrt(rng.next()) * R * 0.82;
    return { x: c[0] + Math.cos(a) * d, z: c[2] + Math.sin(a) * d, d };
  };

  // stalactites hang from the ceiling (spire flipped upside down)
  const nTite = Math.round(area * 0.42 * t.speleothems);
  for (let i = 0; i < nTite; i++) {
    const { x, z, d } = place();
    const long = rng.range(0.4, 1.5) * size * (rng.next() < 0.12 ? 1.8 : 1);
    const thick = long * rng.range(0.18, 0.3);
    rock(ctx, {
      pos: [x, ceilingAt(d) - long * 0.55, z],
      scale: [thick, long, thick],
      quat: qmul(axisAngle([1, 0, 0], Math.PI), eulerQuat(rng.range(0, 6.28))),
      type: 3,
      op: 2,
      blend: 0.45,
      noise: 0.35,
      keepType: true,
    });
  }
  // stalagmites grow from the floor
  const nMite = Math.round(area * 0.18 * t.speleothems);
  for (let i = 0; i < nMite; i++) {
    const { x, z } = place();
    const long = rng.range(0.35, 1.2) * size;
    rock(ctx, {
      pos: [x, floor + long * 0.6, z],
      scale: [long * 0.35, long, long * 0.35],
      quat: eulerQuat(rng.range(0, 6.28)),
      type: 3,
      op: 2,
      blend: 0.55,
      noise: 0.4,
      keepType: true,
    });
  }
  // columns where the two have met
  if (R > 4.5 && t.speleothems > 0.2) {
    const nCol = Math.round((R / 3) * t.speleothems);
    for (let i = 0; i < nCol; i++) {
      const a = rng.range(0, Math.PI * 2);
      const d = R * rng.range(0.45, 0.7);
      const x = c[0] + Math.cos(a) * d;
      const z = c[2] + Math.sin(a) * d;
      const h = (ceilingAt(d) - floor) / 2 + 0.4;
      const w = rng.range(0.4, 0.75);
      rock(ctx, { pos: [x, floor + h - 0.2, z], scale: [w, h, w], type: 2, op: 2, blend: 0.7, noise: 1.3, keepType: true });
      rock(ctx, { pos: [x, floor, z], scale: [w * 2, w, w * 2], type: 0, op: 2, blend: 0.9 });
      rock(ctx, { pos: [x, floor + h * 2 - 0.4, z], scale: [w * 1.9, w, w * 1.9], type: 0, op: 2, blend: 0.9 });
    }
  }
  // fallen breakdown blocks
  const nFall = Math.round(R * 1.2);
  for (let i = 0; i < nFall; i++) {
    const { x, z, d } = place();
    if (d < R * 0.45) continue;
    const s = rng.range(0.25, 0.8);
    rock(ctx, {
      pos: [x, floor + s * 0.3, z],
      scale: [s * 1.3, s * 0.7, s],
      quat: eulerQuat(rng.range(0, 6.28), tiltOf(ctx, 1), tiltOf(ctx, 1)),
      type: 1,
      op: 2,
    });
  }
}

function buildCave(ctx: Ctx) {
  const { spline, t, rng } = ctx;
  const S = t.caveSize;
  const pts = spline.points;
  if (pts.length === 0) return;

  // winding passages between the chambers
  const samples = resample(
    pts.map((p) => ({ ...p, r: Math.min(p.r, 3.4) })),
    2.6,
  );
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    const ra = a.r * S * 0.92;
    const rb = b.r * S * 0.92;
    segment(ctx, { a: [a.x, a.y, a.z], b: [b.x, b.y, b.z], ra, rb, kind: 2, floorA: a.y - ra * 0.58, floorB: b.y - rb * 0.58 });
    if (i % 2 === 0) cutterRing(ctx, [a.x, a.y, a.z], a.tangent, ra, 3 * densityOf(ctx));
  }

  pts.forEach((p) => {
    const R = p.r * S;
    if (R < 4) return;
    const floor = p.y - R * 0.5;
    const c: Vec3 = [p.x, p.y, p.z];
    segment(ctx, { a: c, b: c, ra: R, rb: R, kind: 3, floorA: floor, floorB: floor });
    // lumpy side lobes
    for (let i = 0; i < 4; i++) {
      const a = rng.range(0, Math.PI * 2);
      const q: Vec3 = [p.x + Math.cos(a) * R * 0.65, p.y - R * 0.1, p.z + Math.sin(a) * R * 0.65];
      segment(ctx, { a: q, b: q, ra: R * 0.55, rb: R * 0.55, kind: 3, floorA: floor, floorB: floor });
    }
    // wall cutters
    const nCut = Math.round(R * 4 * ctx.k.cutters);
    for (let i = 0; i < nCut; i++) {
      const a = rng.range(0, Math.PI * 2);
      const el = rng.range(-0.15, 1.2);
      const dir: Vec3 = [Math.cos(a) * Math.cos(el), Math.sin(el) * 0.75, Math.sin(a) * Math.cos(el)];
      const s = R * rng.range(0.1, 0.22);
      rock(ctx, {
        pos: add(c, mul(dir, R * rng.range(0.93, 1.05))),
        scale: [s * 1.4, s * 0.6, s],
        quat: eulerQuat(rng.range(0, 6.28), tiltOf(ctx), tiltOf(ctx)),
        type: 1,
        op: 1,
        blend: 0.2,
        noise: 0.7,
      });
    }
    buildSpeleothems(ctx, c, R, floor);
    ctx.out.lights.push([p.x + R * 0.25, floor + 1.6, p.z + R * 0.2, R * 1.8]);
  });

  // lanterns along passages
  for (let i = 3; i < samples.length - 2; i += 5) {
    const s = samples[i];
    ctx.out.lights.push([s.x, s.y + s.r * 0.25, s.z, 7]);
  }
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (first) buildPortal(ctx, [first.x, first.y, first.z], first.tangent, first.r * S);
  if (last && samples.length > 1) buildPortal(ctx, [last.x, last.y, last.z], last.tangent, last.r * S);
}

/* ------------------------------------------------------------------ formations */

function buildScatter(ctx: Ctx) {
  const { spline, rng } = ctx;
  const size = sizeOf(ctx);
  const samples = resample(spline.points, 2.1 / densityOf(ctx));
  for (const s of samples) {
    const spread = s.r * (0.3 + jitterOf(ctx) * 0.7);
    const n = rng.next() < 0.5 ? 1 : 2;
    for (let i = 0; i < n; i++) {
      const big = rng.next() < 0.08 ? 2 : 1;
      const r = size * rng.range(0.3, 1) * big;
      rock(ctx, {
        pos: [s.x + rng.signed() * spread, s.y + r * rng.range(0.05, 0.45), s.z + rng.signed() * spread],
        scale: [r * rng.range(0.8, 1.4), r * rng.range(0.55, 0.9), r],
        quat: eulerQuat(rng.range(0, 6.28), tiltOf(ctx, 0.9), tiltOf(ctx, 0.9)),
        type: rng.next() < 0.75 ? 0 : 1,
        op: 2,
        blend: 0.12,
      });
    }
  }
}

function buildArch(ctx: Ctx) {
  const { spline, rng } = ctx;
  for (let i = 0; i < spline.points.length - 1; i++) {
    const a = spline.points[i];
    const b = spline.points[i + 1];
    const span = Math.hypot(b.x - a.x, b.z - a.z);
    const height = span * 0.34;
    const thick = ((a.r + b.r) / 2) * ctx.k.sizeScale;
    const n = Math.max(6, Math.round(((span + height * 2) / (thick * 0.8)) * densityOf(ctx)));
    const dir = norm([b.x - a.x, 0, b.z - a.z]);
    for (let j = 0; j <= n; j++) {
      const u = j / n;
      const ang = Math.PI * u;
      // superellipse arc: steeper legs than a sine curve
      const h = Math.pow(Math.max(0, Math.sin(ang)), 0.65);
      const along = 0.5 - 0.5 * Math.cos(ang) * (1 - 0.12 * h);
      const pos: Vec3 = [lerp(a.x, b.x, along), lerp(a.y, b.y, u) + h * height, lerp(a.z, b.z, along)];
      const foot = 1 + Math.pow(Math.abs(u - 0.5) * 2, 4) * 0.9;
      const s = thick * foot * rng.range(0.85, 1.1);
      const jit = jitterOf(ctx);
      rock(ctx, {
        pos: [pos[0] + rng.signed() * jit * 0.4, pos[1] + rng.signed() * jit * 0.3, pos[2] + rng.signed() * jit * 0.4],
        scale: [s * 1.15, s * 0.8, s * 1.05],
        quat: eulerQuat(yawFromTangent(dir) + rng.signed() * 0.25, tiltOf(ctx, 0.3), Math.cos(ang) * 0.9 + tiltOf(ctx, 0.2)),
        type: rng.next() < 0.6 ? 1 : 0,
        op: 2,
        blend: 0.55,
      });
    }
    // buttresses under both feet
    for (const p of [a, b]) {
      rock(ctx, { pos: [p.x, p.y - 2.5, p.z], scale: [thick * 1.4, 4, thick * 1.4], type: 2, op: 2, blend: 0.9 });
    }
  }
}

function buildHoodoos(ctx: Ctx) {
  const { spline, rng } = ctx;
  const size = sizeOf(ctx);
  for (const p of spline.points) {
    const count = Math.round(p.r * 1.5 * densityOf(ctx));
    for (let i = 0; i < count; i++) {
      const a = i * 2.39996 + rng.signed() * jitterOf(ctx);
      const d = p.r * Math.sqrt((i + 0.4) / count);
      const x = p.x + Math.cos(a) * d;
      const z = p.z + Math.sin(a) * d;
      const height = size * rng.range(2.2, 4.8) * (1 - (d / p.r) * 0.3);
      const base = size * rng.range(0.45, 0.75);
      const layers = Math.max(3, Math.round(height / 0.9));
      const step = height / layers;
      for (let l = 0; l < layers; l++) {
        const u = l / layers;
        const neck = l % 2 === 0 ? 1.12 : 0.74;
        const r = base * (1.15 - u * 0.55) * neck * rng.range(0.9, 1.1);
        rock(ctx, {
          pos: [x + rng.signed() * 0.12, p.y + step * (l + 0.5), z + rng.signed() * 0.12],
          scale: [r, step * 0.72, r],
          type: 1,
          op: 2,
          blend: 0.25,
          noise: 0.55,
          keepType: true,
        });
      }
      // harder caprock
      rock(ctx, {
        pos: [x, p.y + height + base * 0.25, z],
        scale: [base * 0.98, base * 0.5, base * 0.9],
        quat: eulerQuat(rng.range(0, 6.28), tiltOf(ctx, 0.3), tiltOf(ctx, 0.3)),
        type: 0,
        op: 2,
        blend: 0.1,
        noise: 0.6,
      });
    }
  }
}

function buildBasalt(ctx: Ctx) {
  const { spline, rng } = ctx;
  const size = sizeOf(ctx);
  const spacing = (size * 1.65) / Math.sqrt(densityOf(ctx));
  for (const p of spline.points) {
    const n = Math.ceil(p.r / spacing) + 1;
    for (let q = -n; q <= n; q++) {
      for (let r = -n; r <= n; r++) {
        const x = (q + r * 0.5) * spacing;
        const z = r * spacing * 0.866;
        const d = Math.hypot(x, z);
        if (d > p.r) continue;
        const stair = Math.max(0, 1 - d / p.r);
        const h = Math.max(0.6, stair * 7 + rng.range(-0.8, 1.2) * (0.5 + jitterOf(ctx)));
        rock(ctx, {
          pos: [p.x + x, p.y + h / 2 - 0.5, p.z + z],
          scale: [size * 0.86, h / 2 + 0.5, size * 0.86],
          quat: eulerQuat(Math.PI / 6 + rng.signed() * 0.06),
          type: 2,
          op: 2,
          blend: 0.05,
          noise: 0.3,
          keepType: true,
        });
      }
    }
  }
}

function buildStacks(ctx: Ctx) {
  const { spline, rng } = ctx;
  for (const p of spline.points) {
    const base = p.r * ctx.k.sizeScale;
    let y = p.y - 0.4;
    const layers = Math.max(3, Math.round(6 * densityOf(ctx)));
    for (let l = 0; l < layers; l++) {
      const u = l / layers;
      const r = base * (1.1 - u * 0.65) * rng.range(0.75, 1.15);
      const h = base * rng.range(0.3, 0.6);
      const j = jitterOf(ctx) * base * 0.25;
      rock(ctx, {
        pos: [p.x + rng.signed() * j, y + h * 0.8, p.z + rng.signed() * j],
        scale: [r, h, r * rng.range(0.75, 1.1)],
        quat: eulerQuat(rng.range(0, 6.28), tiltOf(ctx, 0.25), tiltOf(ctx, 0.25)),
        type: l % 3 === 2 ? 0 : 1,
        op: 2,
        blend: 0.12,
      });
      y += h * 1.55;
    }
  }
}

/* ------------------------------------------------------------------ entry */

export function buildScene(scene: Scene): BuiltScene {
  const out: BuiltScene = { rocks: [], segments: [], mesas: [], lights: [] };
  const t = scene.terrain;
  for (const spline of scene.splines) {
    if (!spline.enabled || spline.points.length === 0) continue;
    const ctx: Ctx = { t, k: scene.rocks, out, spline, rng: makeRng(hashString(spline.id) + t.seed * 7919) };
    switch (spline.kind) {
      case "mesa":
        for (const p of spline.points) {
          if (out.mesas.length < 8) out.mesas.push([p.x, p.z, p.r * t.mesaScale, clamp(p.y, 0, 22)]);
        }
        break;
      case "gorge":
        if (t.enableGorge) buildGorge(ctx);
        break;
      case "cliff":
        if (t.enableCliffs) buildCliff(ctx);
        break;
      case "tunnel":
        if (t.enableTunnels) buildTunnel(ctx);
        break;
      case "cave":
        if (t.enableCaves) buildCave(ctx);
        break;
      case "scatter":
        if (t.enableFormations) buildScatter(ctx);
        break;
      case "arch":
        if (t.enableFormations) buildArch(ctx);
        break;
      case "hoodoo":
        if (t.enableFormations) buildHoodoos(ctx);
        break;
      case "basalt":
        if (t.enableFormations) buildBasalt(ctx);
        break;
      case "stack":
        if (t.enableFormations) buildStacks(ctx);
        break;
    }
  }
  out.lights = out.lights.slice(0, 24);
  return out;
}

/** conservative bounding radius of a rock, including noise */
export function rockRadius(r: RockInstance, noiseAmp: number): number {
  return Math.hypot(r.scale[0], r.scale[1], r.scale[2]) + noiseAmp * r.noise + 0.2;
}
