/**
 * Destruction: shattering formations and loosening cliff rock. Debris is aimed to cover part of
 * the road and always leave a line past it, then stays there as solid obstacles.
 */
import { clamp } from "../specimens/core/util";
import { MAX_RUBBLE, type Formation, type Rock, type Rubble, type World } from "./world";

const G = 19;

const radius = (o: Rock) => ((o.sx + o.sy + o.sz) / 3) * 0.95;

function loosen(world: World, o: Rock, tx: number, tz: number, wait: number, push = 0, px = 0, pz = 0) {
  const ground = world.floor(tx, tz);
  const h = Math.max(1, o.y - ground);
  const t = Math.sqrt((2 * h) / G) + 0.25;
  const piece: Rubble = {
    ...o,
    vx: (tx - o.x) / t + px * push,
    vz: (tz - o.z) / t + pz * push,
    vy: (ground - o.y + 0.5 * G * t * t) / t,
    wx: (Math.random() - 0.5) * 6,
    wz: (Math.random() - 0.5) * 6,
    r: radius(o),
    rest: false,
    wait,
  };
  world.rubble.push(piece);
  if (world.rubble.length > MAX_RUBBLE) world.rubble.splice(0, world.rubble.length - MAX_RUBBLE);
}

/**
 * Bring a formation down. (hx, hz) is where it was struck and (dx, dz) the direction of the
 * blow. Stumps stay standing. Over a road, the debris piles across one side of it.
 */
export function collapse(world: World, f: Formation, hx: number, hz: number, dx: number, dz: number) {
  if (!f.breakable || world.broken.has(f.id)) return false;
  world.broken.add(f.id);
  world.version++;
  const falling = f.rocks.filter((o) => o.y - world.base(o.x, o.z) > 2.4);
  // the blocked half is the one that was struck
  const side = f.road ? (hx >= f.road.x ? 1 : -1) * (Math.random() < 0.8 ? 1 : -1) : 0;
  falling.forEach((o, i) => {
    let tx: number, tz: number;
    let piece = o;
    if (f.road) {
      const w = Math.min(f.road.w, 17);
      // two thirds form the barrier on one side, the rest is small scatter
      const big = i % 3 !== 2;
      tx = f.road.x + side * w * (big ? 0.04 + Math.random() * 0.82 : Math.random() * 1.6 - 0.8);
      tz = f.z + (Math.random() - 0.5) * (big ? 5 : 14);
      const k = big ? 0.95 : 0.45;
      piece = { ...o, sx: o.sx * k, sy: o.sy * k, sz: o.sz * k };
    } else {
      tx = o.x + dx * (2 + Math.random() * 7) + (Math.random() - 0.5) * 5;
      tz = o.z + dz * (2 + Math.random() * 7) + (Math.random() - 0.5) * 5;
    }
    loosen(world, piece, tx, tz, Math.min(0.45, Math.hypot(o.x - hx, o.z - hz) * 0.02) + Math.random() * 0.12, 2.5, dx, dz);
  });
  return true;
}

/**
 * Rock breaking off a cliff: boulders leap from the wall at (x, z) into the road edge. `inward`
 * is the lateral direction from the wall to the road centre, `reach` how far in they land.
 */
export function cliffFall(world: World, x: number, z: number, inward: number, reach: number) {
  const y = clamp(world.base(x - inward * 6, z), world.floor(x, z) + 8, world.floor(x, z) + 18);
  for (let i = 0; i < 9; i++) {
    const s = i < 6 ? 1.1 + Math.random() * 1.1 : 0.5 + Math.random() * 0.5;
    const o: Rock = {
      x: x - inward * (1 + Math.random() * 2),
      y: y + Math.random() * 3,
      z: z + (Math.random() - 0.5) * 8,
      sx: s,
      sy: s * 0.85,
      sz: s,
      rx: Math.random() * 6,
      ry: Math.random() * 6,
      rz: Math.random() * 6,
      g: i % 3,
      c: Math.random(),
    };
    loosen(world, o, x + inward * Math.random() * reach, o.z + (Math.random() - 0.5) * 6, 0.85 + Math.random() * 0.5);
  }
}

export function stepRubble(world: World, dt: number, behind: number) {
  const R = world.rubble;
  let keep = 0;
  for (const p of R) {
    if (p.z < behind) continue;
    R[keep++] = p;
    if (p.wait > 0) {
      p.wait -= dt;
      continue;
    }
    if (p.rest) continue;
    p.vy -= G * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    p.rx += p.wx * dt;
    p.rz += p.wz * dt;
    const h = world.surface(p.x, p.z, p.y + 1) + p.r * 0.55;
    if (p.y < h) {
      p.y = h;
      // thud: lose most of the energy so the pile stays where it was aimed
      p.vy = p.vy < -5 ? -p.vy * 0.18 : 0;
      p.vx *= 0.45;
      p.vz *= 0.45;
      p.wx *= 0.4;
      p.wz *= 0.4;
      if (p.vy === 0 && Math.hypot(p.vx, p.vz) < 0.8) p.rest = true;
    }
  }
  R.length = keep;
}
