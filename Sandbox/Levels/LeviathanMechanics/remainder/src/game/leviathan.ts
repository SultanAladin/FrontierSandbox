/**
 * Shared locomotion for all eight species.
 *
 * The head is the only integrated body. Every segment replays the head's trail at a fixed
 * arc-length offset (SpineRig), so limits applied to the head hold at every joint:
 *  - curvature <= 1 / minTurnRadius  -> no L-shaped bends anywhere on the spine
 *  - roll rate per metre             -> per-joint twist clamp, armour never screws into itself
 *  - speed >= MIN_FORWARD > 0        -> the body can never reverse or stall
 */
import { clamp, wrapA, Rng } from "../specimens/core/util";
import { makeGenome, makeStrain, segmentOffsets, SPECIES, type Genome, type SpeciesId, type Strain, type Species } from "../specimens/creatures/species";
import { Trail } from "../specimens/sim/trail";
import type { Actor } from "../specimens/render/leviathans";

export const MIN_FORWARD = 9;
export const MAX_ROLL_PER_M = 0.04;
const MAX_PITCH = 1.0;

export interface Command {
  tx: number;
  ty: number;
  tz: number;
  speed: number;
  accel: number;
  /** Corridor heading to stay within; null while circling. */
  trackYaw: number | null;
}

/**
 * hunt: patterned chase. lurk: hidden beside an ambush point. leap/strike: the attack arc.
 * herd: snakes across one fork branch. trap: circles a bowl then closes it.
 * ram: charges a rock arch to bring it down on the road.
 * drag: carries a caught vehicle underground. sink: dives away to recover.
 */
export type Mode = "hunt" | "lurk" | "leap" | "strike" | "herd" | "trap" | "drag" | "sink" | "ram";

export function makePackGenomes(species: SpeciesId, count: number, lengthScale: number, seed: string): Genome[] {
  const rng = new Rng(seed);
  // one strain per run: one geometry set, many individuals
  const strain: Strain = makeStrain(species, rng.fork("strain"));
  const taken = new Set<string>();
  const out: Genome[] = [];
  for (let i = 0; i < count; i++) {
    const g = makeGenome(strain, { abilities: [1, 2] }, rng.fork("g" + i), taken);
    // Longer bodies gain segments; the taper profile and segment pitch are untouched.
    // head bones (<= 39) + segments must fit MAX_BONES
    g.segs = Math.min(150, Math.round(g.segs * lengthScale));
    out.push(g);
  }
  return out;
}

export class Leviathan implements Actor {
  // ---- RigSource ----
  dx = 0;
  dy = 0;
  dz = 1;
  travel = 0;
  gape = 0.1;
  clench = 0;
  spin = 0;
  threat = 0;
  gazeYaw = 0;
  gazePitch = 0;
  reach = 0;
  raise = 0;
  flare = 0;
  heat = 0;
  twist = 0;
  cloak = 0;
  tuck = 0;
  lights = 0.6;
  bulges: number[] = [];
  charge = 0;
  trail: Trail;

  // ---- locomotion ----
  readonly sp: Species;
  readonly minRadius: number;
  readonly offsets: Float32Array;
  readonly radii: Float32Array;
  readonly length: number;
  x = 0;
  y = 0;
  z = 0;
  yaw = 0;
  pitch = 0;
  speed = 20;
  private yawRate = 0;
  private pitchRate = 0;
  roll = 0;
  /** planner output: steering bias in radians */
  avoidYaw = 0;
  avoidPitch = 0;
  yielding = false;

  // ---- behaviour (written by the pack director) ----
  active = false;
  mode: Mode = "hunt";
  modeT = 0;
  slot = 0;
  lunge = 0;
  recover = 3;
  breaching = false;
  above = false;
  depth = 10;
  /** vehicle id being hunted */
  prey = 0;
  /** true while the mouth can catch a vehicle */
  biting = false;
  /** ambush / trap centre */
  ax = 0;
  az = 0;
  /** orbit radius while lurking or trapping */
  ar = 30;
  /** fork branch being blocked (-1 / +1) */
  side = 1;
  /** fork or bowl id the current job belongs to */
  job = -1;
  dbgTarget: [number, number, number] = [0, 0, 0];
  /** occupied spheres sampled along the body: x,y,z,r,arc */
  readonly occ: Float32Array;
  occN = 0;
  /** bounding sphere of occ */
  bx = 0;
  by = 0;
  bz = 0;
  br = 0;

  constructor(
    public id: number,
    readonly genome: Genome,
  ) {
    this.sp = SPECIES[genome.strain.species];
    const o = segmentOffsets(genome);
    this.offsets = o.off;
    this.radii = o.rad;
    this.length = o.length;
    this.minRadius = clamp(this.sp.bend * genome.R * 0.95, 9, 22);
    this.trail = new Trail(o.length + 8, 0.6);
    this.occ = new Float32Array((genome.segs / 2 + 2) * 5);
  }

  place(x: number, y: number, z: number, yaw = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.yaw = yaw;
    this.pitch = 0;
    this.dx = Math.sin(yaw);
    this.dy = 0;
    this.dz = Math.cos(yaw);
    this.trail.reset(x, y, z, this.dx, 0, this.dz);
    this.yawRate = this.pitchRate = this.roll = this.avoidYaw = this.avoidPitch = 0;
    this.sampleBody();
  }

  /** Lay the body along a circle so it enters its orbit already curved. */
  placeArc(cx: number, cz: number, r: number, theta: number, dir: number, y: (x: number, z: number) => number) {
    const span = Math.min(this.length + 8, r * Math.PI * 1.85);
    const at = (s: number) => {
      const a = theta - (dir * s) / r;
      const x = cx + Math.cos(a) * r,
        z = cz + Math.sin(a) * r;
      return [x, y(x, z), z, -Math.sin(a) * dir, Math.cos(a) * dir] as const;
    };
    const tail = at(span);
    this.trail.reset(tail[0], tail[1], tail[2], tail[3], 0, tail[4]);
    for (let s = span - 0.6; s > 0; s -= 0.6) {
      const p = at(s);
      this.trail.push(p[0], p[1], p[2], 0, 1, 0);
    }
    const h = at(0);
    this.x = h[0];
    this.y = h[1];
    this.z = h[2];
    this.dx = h[3];
    this.dy = 0;
    this.dz = h[4];
    this.yaw = Math.atan2(h[3], h[4]);
    this.pitch = 0;
    this.yawRate = this.pitchRate = this.roll = 0;
    this.trail.push(this.x, this.y, this.z, 0, 1, 0);
    this.sampleBody();
  }

  step(dt: number, c: Command) {
    let ex = c.tx - this.x,
      ey = c.ty - this.y,
      ez = c.tz - this.z;
    const el = Math.hypot(ex, ey, ez) || 1;
    ex /= el;
    ey /= el;
    ez /= el;
    let yawDes = Math.atan2(ex, ez);
    if (c.trackYaw !== null) yawDes = c.trackYaw + clamp(wrapA(yawDes - c.trackYaw), -1.15, 1.15);
    yawDes += this.avoidYaw;
    const pitchDes = clamp(Math.asin(clamp(ey, -1, 1)) + this.avoidPitch, -0.9, 0.9);

    const wMax = this.speed / this.minRadius;
    const k = 1 - Math.exp(-7 * dt);
    const cosP = Math.cos(this.pitch);
    this.yawRate += (clamp(wrapA(yawDes - this.yaw) * 2.6, -wMax / cosP, wMax / cosP) - this.yawRate) * k;
    this.pitchRate += (clamp((pitchDes - this.pitch) * 3, -wMax, wMax) - this.pitchRate) * k;
    // combined 3D curvature limit
    const w = Math.hypot(this.pitchRate, this.yawRate * cosP);
    if (w > wMax) {
      this.yawRate *= wMax / w;
      this.pitchRate *= wMax / w;
    }
    this.yaw = wrapA(this.yaw + this.yawRate * dt);
    this.pitch = clamp(this.pitch + this.pitchRate * dt, -MAX_PITCH, MAX_PITCH);

    // damped propulsion; climbing costs speed, diving returns it
    const a = clamp((c.speed - this.speed) * 1.3, -12, c.accel);
    const grav = this.above ? -Math.sin(this.pitch) * 4.5 : 0;
    this.speed = Math.max(MIN_FORWARD, this.speed + (a + grav) * dt);

    const cp = Math.cos(this.pitch);
    this.dx = Math.sin(this.yaw) * cp;
    this.dy = Math.sin(this.pitch);
    this.dz = Math.cos(this.yaw) * cp;
    this.x += this.dx * this.speed * dt;
    this.y += this.dy * this.speed * dt;
    this.z += this.dz * this.speed * dt;
    this.travel += this.speed * dt;

    // banking / axial twist, rate limited per metre travelled
    let rollDes = -clamp(this.yawRate / Math.max(0.1, wMax), -1, 1) * 0.65;
    if (this.above) rollDes += Math.sin(this.z / 31 + this.genome.phase) * 0.5;
    rollDes = clamp(rollDes, -0.95, 0.95);
    const rr = Math.min(1.1, MAX_ROLL_PER_M * this.speed) * dt;
    this.roll += clamp((rollDes - this.roll) * 3 * dt, -rr, rr);
  }

  /**
   * Correction used only by the hard clearance constraint. It is bounded by the head's own
   * motion (side-slip <= 20% of the forward step, turn <= 2x the normal rate) so it can never
   * write a kink into the trail the body replays.
   */
  nudge(nx: number, ny: number, nz: number, amt: number, dt: number, bias: number) {
    // slide: only the part of the push that is sideways to the direction of travel
    const along = this.dx * nx + this.dy * ny + this.dz * nz;
    let sx = nx - this.dx * along,
      sy = ny - this.dy * along,
      sz = nz - this.dz * along;
    sy += bias; // right of way: juniors go over, seniors duck, so two heads never dodge the same way
    const sl = Math.hypot(sx, sy, sz);
    if (sl < 0.15) {
      // dead-on: break the tie upwards
      sx = 0;
      sy = 1;
      sz = 0;
    } else {
      sx /= sl;
      sy /= sl;
      sz /= sl;
    }
    const shift = Math.min(amt, 0.25 * this.speed * dt);
    this.x += sx * shift;
    this.y += sy * shift;
    this.z += sz * shift;
    const turn = ((2 * this.speed) / this.minRadius) * dt;
    this.yaw = wrapA(this.yaw + clamp(wrapA(Math.atan2(this.dx + sx, this.dz + sz) - this.yaw), -turn, turn));
    this.pitch = clamp(this.pitch + clamp(sy, -1, 1) * turn, -MAX_PITCH, MAX_PITCH);
  }

  /** Record this step's head pose; the whole body replays it. */
  commit() {
    // parallel-transport style up vector (never degenerate: pitch is clamped), then banked
    let ux = -this.dx * this.dy,
      uy = 1 - this.dy * this.dy,
      uz = -this.dz * this.dy;
    const l = 1 / (Math.hypot(ux, uy, uz) || 1);
    ux *= l;
    uy *= l;
    uz *= l;
    const rx = this.dy * uz - this.dz * uy,
      ry = this.dz * ux - this.dx * uz,
      rz = this.dx * uy - this.dy * ux;
    const c = Math.cos(this.roll),
      s = Math.sin(this.roll);
    this.trail.push(this.x, this.y, this.z, ux * c + rx * s, uy * c + ry * s, uz * c + rz * s);
  }

  private tmp = [0, 0, 0, 0, 0, 0];
  sampleBody() {
    const O = this.occ;
    let n = 0;
    let minx = Infinity,
      miny = Infinity,
      minz = Infinity,
      maxx = -Infinity,
      maxy = -Infinity,
      maxz = -Infinity;
    const add = (x: number, y: number, z: number, r: number, arc: number) => {
      O[n * 5] = x;
      O[n * 5 + 1] = y;
      O[n * 5 + 2] = z;
      O[n * 5 + 3] = r;
      O[n * 5 + 4] = arc;
      n++;
      minx = Math.min(minx, x - r);
      maxx = Math.max(maxx, x + r);
      miny = Math.min(miny, y - r);
      maxy = Math.max(maxy, y + r);
      minz = Math.min(minz, z - r);
      maxz = Math.max(maxz, z + r);
    };
    add(this.x, this.y, this.z, this.headRadius, 0);
    for (let i = 1; i < this.genome.segs; i += 2) {
      this.trail.at(this.offsets[i], this.tmp);
      add(this.tmp[0], this.tmp[1], this.tmp[2], this.radii[i], this.offsets[i]);
    }
    this.occN = n;
    this.bx = (minx + maxx) / 2;
    this.by = (miny + maxy) / 2;
    this.bz = (minz + maxz) / 2;
    this.br = Math.hypot(maxx - minx, maxy - miny, maxz - minz) / 2;
  }

  get headRadius() {
    return this.genome.R * this.sp.headScale;
  }
}
