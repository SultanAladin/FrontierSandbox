/**
 * Low-poly rock formations, built by distributing rocks along splines and arcs: natural
 * arches (thick legs, thinner crown), hoodoos (stacked strata under a harder cap rock), fins,
 * chockstones wedged across slot canyons, tunnel portals and the rock flyover.
 * Pure data, so the simulation can collide with it headlessly.
 */
import { Rng, smooth } from "../specimens/core/util";
import { CELL, type Formation, type Rock, type World } from "./world";

const rock = (r: Rng, x: number, y: number, z: number, s: number, g = r.int(0, 1), flat = 1): Rock => ({
  x,
  y,
  z,
  sx: s * r.range(0.85, 1.2),
  sy: s * r.range(0.75, 1.05) * flat,
  sz: s * r.range(0.85, 1.2),
  rx: r.range(-0.4, 0.4),
  ry: r.range(0, 6.28),
  rz: r.range(-0.4, 0.4),
  g,
  c: r.next(),
});

/** An arch from one foot to the other, centred on (x, z), spanning 2*half along (dx, dz). */
function arch(world: World, r: Rng, id: number, x: number, z: number, dx: number, dz: number, half: number, H: number, thick: number, road: Formation["road"]): Formation {
  const y0 = world.base(x - dx * half, z - dz * half),
    y1 = world.base(x + dx * half, z + dz * half);
  const rocks: Rock[] = [];
  const colliders: Formation["colliders"] = [];
  // the spline: a squared-off half ellipse, so the legs stand upright and the crown is broad
  const point = (t: number): [number, number, number] => {
    const th = Math.PI * t,
      c = -Math.cos(th);
    const along = Math.sign(c) * Math.pow(Math.abs(c), 0.6) * half;
    const y = y0 + (y1 - y0) * t + Math.pow(Math.max(0, Math.sin(th)), 0.62) * H;
    return [x + dx * along, y, z + dz * along];
  };
  let prev = point(0),
    arc = 0;
  const samples: [number, [number, number, number]][] = [[0, prev]];
  for (let i = 1; i <= 80; i++) {
    const p = point(i / 80);
    arc += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
    samples.push([arc, p]);
    prev = p;
  }
  const n = Math.ceil(arc / (thick * 0.95));
  for (let i = 0, j = 0; i <= n; i++) {
    const s = (i / n) * arc;
    while (j < samples.length - 1 && samples[j][0] < s) j++;
    const p = samples[j][1];
    const edge = Math.abs((i / n) * 2 - 1); // 1 at the feet, 0 at the crown
    const size = thick * (0.9 + 0.75 * edge * edge * edge);
    rocks.push(rock(r, p[0] + r.range(-0.3, 0.3), p[1] + r.range(-0.3, 0.3), p[2] + r.range(-0.3, 0.3), size));
    if (i % 2 === 0) rocks.push(rock(r, p[0] - dz * r.range(-1, 1) * thick * 0.6, p[1] - 0.2, p[2] + dx * r.range(-1, 1) * thick * 0.6, size * 0.7, 2));
  }
  for (const s of [-1, 1]) {
    const fx = x + dx * half * s,
      fz = z + dz * half * s,
      fy = s < 0 ? y0 : y1;
    colliders.push({ x: fx, z: fz, r: thick * 1.45, y0: fy - 2, y1: fy + 6 });
    // scree around the feet
    for (let k = 0; k < 4; k++) {
      const a = r.range(0, 6.28);
      rocks.push(rock(r, fx + Math.cos(a) * thick * 1.5, fy + 0.2, fz + Math.sin(a) * thick * 1.5, r.range(0.5, 1.1)));
    }
  }
  return { id, kind: "arch", x, y: (y0 + y1) / 2, z, rocks, colliders, breakable: true, reach: half + thick * 2, crownY: (y0 + y1) / 2 + H, road };
}

function hoodoo(world: World, r: Rng, id: number, x: number, z: number, H: number, R: number): Formation {
  const y = world.base(x, z);
  const rocks: Rock[] = [];
  let h = 0;
  const layers = Math.round(H / 2);
  const leanX = r.range(-0.12, 0.12),
    leanZ = r.range(-0.12, 0.12);
  for (let i = 0; i < layers; i++) {
    const t = i / layers;
    // banded column: alternating soft (pinched) and hard strata
    const s = R * (1 - 0.45 * t) * (i % 2 ? 0.72 : 1);
    const o = rock(r, x + leanX * h, y + h + 0.6, z + leanZ * h, s, i % 2, 0.8);
    o.rx *= 0.25;
    o.rz *= 0.25;
    o.c = i % 2 ? 0.8 : 0.25;
    rocks.push(o);
    h += H / layers;
  }
  rocks.push(rock(r, x + leanX * h, y + h + 0.7, z + leanZ * h, R * 0.95, 2, 0.6));
  for (let k = 0; k < 5; k++) {
    const a = r.range(0, 6.28);
    rocks.push(rock(r, x + Math.cos(a) * R * 1.3, y + 0.2, z + Math.sin(a) * R * 1.3, r.range(0.5, 1.2)));
  }
  return { id, kind: "hoodoo", x, y, z, rocks, colliders: [{ x, z, r: R * 1.05, y0: y - 2, y1: y + H }], breakable: true, reach: R * 2 + 1, crownY: y + H * 0.7, road: null };
}

/** A blade of rock: slabs along a short curved spline. */
function fin(world: World, r: Rng, id: number, x: number, z: number, yaw: number, len: number, H: number): Formation {
  const rocks: Rock[] = [];
  const colliders: Formation["colliders"] = [];
  const bend = r.range(-0.6, 0.6);
  const n = Math.ceil(len / 2);
  let px = x - (Math.sin(yaw) * len) / 2,
    pz = z - (Math.cos(yaw) * len) / 2;
  for (let i = 0; i <= n; i++) {
    const t = i / n,
      a = yaw + bend * (t - 0.5);
    const h = H * Math.pow(Math.sin(Math.PI * (0.12 + 0.76 * t)), 1.4) * r.range(0.8, 1.15);
    const y = world.base(px, pz);
    for (let k = 0; k * 1.8 < h; k++) rocks.push(rock(r, px + r.range(-0.3, 0.3), y + k * 1.8 + 0.5, pz + r.range(-0.3, 0.3), 1.8 * (1 - (0.4 * k * 1.8) / H), k % 2 ? 2 : 1));
    if (i % 2 === 0) colliders.push({ x: px, z: pz, r: 1.8, y0: y - 2, y1: y + h });
    px += Math.sin(a) * (len / n);
    pz += Math.cos(a) * (len / n);
  }
  return { id, kind: "fin", x, y: world.base(x, z), z, rocks, colliders, breakable: false, reach: len / 2 + 3, crownY: world.base(x, z) + H, road: null };
}

/** Boulders jammed between the walls of a slot canyon, high enough to drive under. */
function chock(world: World, r: Rng, id: number, z: number, cx: number, half: number): Formation {
  const y = world.floor(cx, z) + r.range(9, 10.5);
  const rocks: Rock[] = [];
  for (let u = -half - 2; u <= half + 2; u += 2.2) rocks.push(rock(r, cx + u, y + Math.cos((u / half) * 1.4) * 1.1 + r.range(-0.3, 0.3), z + r.range(-0.6, 0.6), 1.7));
  rocks.push(rock(r, cx + r.range(-2, 2), y + 2.6, z, 2.8, 0));
  return { id, kind: "chock", x: cx, y: y - 9, z, rocks, colliders: [], breakable: true, reach: half + 4, crownY: y, road: { x: cx, w: half } };
}

/** Rough rock arc framing a tunnel mouth. */
function portal(world: World, r: Rng, id: number, z: number, cx: number, half: number): Formation {
  const y = world.floor(cx, z);
  const rocks: Rock[] = [];
  for (let i = 0; i <= 22; i++) {
    const a = (i / 22) * Math.PI;
    const u = -Math.cos(a) * (half + 1.8),
      h = Math.pow(Math.sin(a), 0.6) * 10.4;
    rocks.push(rock(r, cx + u + r.range(-0.3, 0.3), y + h + 0.5, z + r.range(-0.8, 0.8), r.range(1.8, 2.5)));
    if (i % 2 === 0) rocks.push(rock(r, cx + u * 1.14, y + h * 1.22 + 2, z + r.range(-1, 1.5), r.range(2.4, 3.4), i % 4 ? 2 : 0));
  }
  const colliders = [-1, 1].map((s) => ({ x: cx + s * (half + 2), z, r: 2, y0: y - 2, y1: y + 7 }));
  return { id, kind: "portal", x: cx, y, z, rocks, colliders, breakable: false, reach: half + 6, crownY: y + 10, road: null };
}

/** The rock flyover: parapet boulders and an arched underside below a stone deck. */
function flyover(world: World, r: Rng, id: number, z0: number, z1: number): Formation | null {
  const rocks: Rock[] = [];
  const zs: number[] = [];
  for (let z = z0; z <= z1; z += 1) {
    const x = world.cx(z) + world.paths(z)[0].off;
    if (world.deck(x, z) !== null) zs.push(z);
  }
  if (!zs.length) return null;
  const a = zs[0],
    b = zs[zs.length - 1],
    mid = (a + b) / 2,
    half = (b - a) / 2 + 1;
  for (let z = a - 2; z <= b + 2; z += 1.9) {
    const P = world.paths(z);
    const A = P[0],
      B = P[1];
    const cx = world.cx(z) + A.off;
    const top = world.floor(cx, z) + A.lift;
    // voussoirs under the deck slab (drawn solid by the renderer): thickest at the abutments
    for (let u = -A.w + 0.6; u <= A.w; u += 2.4) {
      const sag = Math.pow(Math.min(1, Math.abs(z - mid) / half), 2);
      const overB = Math.abs(cx + u - world.cx(z) - B.off) < B.w - 1;
      const under = overB ? top - 2 : top - 1.9 - sag * 3.6;
      rocks.push(rock(r, cx + u, under, z, overB ? 1.05 : 1.5));
    }
    for (const s of [-1, 1]) rocks.push(rock(r, cx + s * (A.w + 0.4), top + 0.2, z, r.range(0.7, 1.15)));
  }
  const x = world.cx(mid) + world.paths(mid)[0].off;
  return { id, kind: "deck", x, y: world.floor(x, mid), z: mid, rocks, colliders: [], breakable: false, reach: half + 12, crownY: world.floor(x, mid) + 9, road: null };
}

export function buildFormations(world: World, cell: number): Formation[] {
  const s = world.section(cell);
  const r = new Rng(`${world.seed}/form/${cell}`);
  const out: Formation[] = [];
  let n = 0;
  const id = () => cell * 100 + n++;
  const zc = cell * CELL;

  /** an arch across (part of) the road at z */
  const spanArch = (z: number, path = 0, offset = 0) => {
    const p = world.paths(z)[path];
    const cx = world.cx(z) + p.off;
    const wide = p.w > 19;
    const half = wide ? r.range(12, 16) : p.w + 1.4;
    const u = wide ? offset : 0;
    const [tx, tz] = world.tangent(z);
    out.push(arch(world, r, id(), cx + u, z, tz, -tx, half, r.range(9.5, 12), r.range(1.35, 1.8), { x: cx + u, w: half }));
  };
  /** an arch standing on open ground beside the racing line */
  const fieldArch = (z: number) => {
    const p = world.paths(z)[0];
    const u = r.sign() * p.w * r.range(0.5, 0.75);
    const a = r.range(0, Math.PI);
    out.push(arch(world, r, id(), world.cx(z) + u, z, Math.cos(a), Math.sin(a), r.range(6, 9), r.range(7, 10), r.range(1.2, 1.6), null));
  };
  const spire = (z: number, ambush = false, scale = 1) => {
    const p = world.paths(z)[0];
    const u = r.sign() * Math.max(13, p.w * r.range(0.52, 0.88));
    const f = hoodoo(world, r, id(), world.cx(z) + u, z, r.range(7, 13) * scale, r.range(2.1, 3.2) * scale);
    f.ambush = ambush;
    out.push(f);
    for (let k = r.int(0, 2); k > 0; k--) {
      const x = f.x + r.sign() * r.range(3.5, 6),
        zz = z + r.range(-7, 7);
      out.push(hoodoo(world, r, id(), x, zz, r.range(4, 8), r.range(1.3, 2)));
    }
  };

  if (s.kind === "open") {
    if (world.biome === "dunes") {
      fieldArch(zc + r.range(90, 180));
      spire(zc + r.range(220, 320), true);
      spire(zc + r.range(330, 400));
    } else {
      // opening stretch: a formation garden with room to choose a line
      if (cell > 0) spire(zc + 45, false);
      spanArch(zc + r.range(130, 160), 0, r.range(-7, 7));
      fieldArch(zc + r.range(180, 215));
      spire(zc + r.range(230, 250), true);
      spanArch(zc + r.range(270, 300), 0, r.range(-9, 9));
      out.push(fin(world, r, id(), world.cx(zc + 345) + r.sign() * world.paths(zc + 345)[0].w * 0.82, zc + 345, r.range(-0.5, 0.5), r.range(10, 16), r.range(6, 9)));
      fieldArch(zc + r.range(380, 400));
    }
  } else if (s.kind === "narrows") {
    spire(zc + 35, true);
    for (const t of [145, 215, 285]) spanArch(zc + t + r.range(-10, 10));
    spire(zc + 390);
  } else if (s.kind === "bowl") {
    fieldArch(zc + 80);
    for (const t of [140, 195, 255]) spire(zc + t + r.range(-12, 12), t === 195, 1.15);
    fieldArch(zc + 345);
  } else {
    // split sections
    const [ta, tb] = world.tunnelRange(s);
    spanArch(zc + 24, 0, r.range(-6, 6));
    for (let i = 0; i < s.spec.length; i++) {
      const tag = s.spec[i].tag;
      const at = (z: number) => {
        const p = world.paths(z)[i];
        return { x: world.cx(z) + p.off, w: p.w };
      };
      if (tag === "tunnel") {
        for (const z of [ta, tb]) out.push(portal(world, r, id(), z, at(z).x, at(z).w));
      } else if (tag === "slot") {
        for (const t of [115, 165, 215]) {
          const z = s.z0 + t + r.range(-10, 10);
          out.push(chock(world, r, id(), z, at(z).x, at(z).w));
        }
      } else if (tag === "arches") {
        for (const t of [100, 160, 225]) spanArch(s.z0 + t + r.range(-8, 8), i);
      } else if (tag === "open") {
        for (const t of [120, 215]) spanArch(s.z0 + t + r.range(-12, 12), i);
      }
    }
    if (s.kind === "flyover") {
      const f = flyover(world, r, id(), s.z0 + 90, s.z0 + s.len - 90);
      if (f) out.push(f);
    }
    // skyline spires on the massifs between the roads
    for (let z = s.z0 + 90; z < s.z0 + s.len - 70; z += 34) {
      const P = [...world.paths(z)].sort((a, b) => a.off - b.off);
      for (let i = 0; i < P.length - 1; i++) {
        const a = P[i].off + P[i].w,
          b = P[i + 1].off - P[i + 1].w;
        if (b - a < 12 || r.next() < 0.35) continue;
        const f = hoodoo(world, r, id(), world.cx(z) + (a + b) / 2 + r.range(-1.5, 1.5), z + r.range(-8, 8), r.range(5, 11), r.range(2, 3.4));
        f.breakable = false;
        out.push(f);
      }
    }
  }
  // nothing on the start grid
  return out.filter((f) => cell > 0 || smooth(60, 100, f.z) > 0.99);
}
