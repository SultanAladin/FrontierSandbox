import * as THREE from "three";
import { Tube, instanced, mesh, petalGeo, placeInstance, unitHorn, type PathFn, type PetalSpec } from "../geo";
import { V, bezier3, clamp, lerp, smooth, rng } from "../util";

export type Phase = "disguised" | "alert" | "strike" | "hold" | "retract";

export interface SpeciesInfo {
  id: string;
  name: string;
  latin: string;
  disguise: string;
  attack: string;
  color: string;
}

export interface Prey {
  pos: THREE.Vector3; // chest position, world
  speed: number;
  heldBy: Plant | null;
  immune: number;
  /** a thrown lure: strikes keep tracking it */
  bait?: boolean;
}

export type PlantEvent = "alert" | "strike" | "grab" | "release" | null;

export abstract class Plant {
  group = new THREE.Group();
  abstract info: SpeciesInfo;
  detect = 6;
  maxReach = 5.5;
  wake = 0;
  reach = 0;
  snap = 0;
  phase: Phase = "disguised";
  timer = 0;
  cooldown = 0;
  /** strike target in local space */
  target = V(0.4, 1.0, 3.2);
  labTarget = V(0.5, 1.2, 3.2);
  /** where prey is dragged to (local) */
  maw = V(0, 1.4, 0.8);
  closeUp = { at: V(0, 1.5, 0), dist: 2.6, dir: V(0.45, 0.3, 1) };
  restCloseUp = { at: V(0, 0.8, 0), dist: 2.4, dir: V(0.45, 0.35, 1) };
  private tipV = V();
  private frameNo = 0;

  /** rebuild every moving part from wake / reach / snap */
  abstract animate(t: number): void;
  /** local position of the grabbing organ */
  abstract tip(out: THREE.Vector3): THREE.Vector3;

  clampTarget(from: THREE.Vector3, out: THREE.Vector3) {
    out.copy(this.target).sub(from);
    const d = out.length();
    if (d > this.maxReach) out.multiplyScalar(this.maxReach / d);
    return out.add(from);
  }

  update(dt: number, t: number, prey: Prey): PlantEvent {
    let ev: PlantEvent = null;
    const local = this.group.worldToLocal(prey.pos.clone());
    const dist = Math.hypot(local.x, local.z);
    this.timer += dt;
    this.cooldown -= dt;
    const to = (v: number, goal: number, rate: number) =>
      v < goal ? Math.min(goal, v + rate * dt) : Math.max(goal, v - rate * dt);
    switch (this.phase) {
      case "disguised":
        this.wake = to(this.wake, 0, 0.7);
        this.reach = to(this.reach, 0, 1.5);
        this.snap = to(this.snap, 0, 2);
        if (
          this.cooldown <= 0 &&
          dist < this.detect &&
          prey.speed > 0.4 &&
          !prey.heldBy &&
          prey.immune <= 0
        ) {
          this.phase = "alert";
          this.timer = 0;
          this.target.copy(local);
          ev = "alert";
        }
        break;
      case "alert":
        this.wake = to(this.wake, 1, 1.5);
        this.target.lerp(local, Math.min(1, dt * 6));
        if (this.wake > 0.8) {
          this.phase = "strike";
          this.timer = 0;
          ev = "strike";
        }
        break;
      case "strike": {
        this.wake = to(this.wake, 1, 1.5);
        this.reach = to(this.reach, 1, 1.35);
        // homing while the organ is still travelling – dodge by sprinting late
        if (this.reach < 0.7 || prey.bait) this.target.lerp(local, Math.min(1, dt * (prey.bait ? 12 : 5)));
        const tipW = this.tip(this.tipV);
        if (
          this.reach > 0.75 &&
          !prey.heldBy &&
          prey.immune <= 0 &&
          tipW.distanceTo(local) < 1.1
        ) {
          this.phase = "hold";
          this.timer = 0;
          prey.heldBy = this;
          ev = "grab";
        } else if (this.timer > 1.7) {
          this.phase = "retract";
          this.timer = 0;
        }
        break;
      }
      case "hold":
        this.snap = to(this.snap, 1, 4);
        if (this.timer > 0.5) this.reach = to(this.reach, 0.55, 0.22);
        this.target.lerp(this.maw, Math.min(1, dt * 0.8));
        if (this.timer > 3.2 || prey.heldBy !== this) {
          if (prey.heldBy === this) {
            prey.heldBy = null;
            prey.immune = 3;
          }
          this.phase = "retract";
          this.timer = 0;
          ev = "release";
        }
        break;
      case "retract":
        this.reach = to(this.reach, 0, 0.9);
        this.snap = to(this.snap, 0, 1);
        if (this.reach < 0.15) this.wake = to(this.wake, 0, 0.8);
        if (this.wake <= 0.01) {
          this.phase = "disguised";
          this.cooldown = 1.2;
        }
        break;
    }
    // dormant plants only need an occasional sway update
    const dormant = this.phase === "disguised" && this.wake === 0 && this.reach === 0;
    if (!dormant || this.frameNo++ % 4 === 0) this.animate(t);
    return ev;
  }

  /** world position of the grabbing tip */
  tipWorld(out: THREE.Vector3) {
    return this.group.localToWorld(this.tip(out));
  }
}

/* ---------------- shared organ helpers ---------------- */

const c1 = V(),
  c2 = V(),
  side = V(),
  tmpA = V();

export interface StrikeOpts {
  arch?: number;
  und?: number;
  phase?: number;
  wrap?: number; // fraction of length used to coil around prey
  wrapR?: number;
  sway?: number;
}

/** serpentine 3D path from base (leaving along dir) to tip, optionally coiling round the prey */
export function strikePath(
  base: THREE.Vector3,
  dir: THREE.Vector3,
  tip: THREE.Vector3,
  o: StrikeOpts = {},
): PathFn {
  const d = base.distanceTo(tip);
  const w = o.wrap ?? 0;
  const R = o.wrapR ?? 0.38;
  return (s, out) => {
    const s1 = w ? Math.min(1, s / (1 - w)) : s;
    c1.copy(base).addScaledVector(dir, d * 0.45);
    c1.x += (o.sway ?? 0) * d * 0.3;
    c2.copy(tip);
    c2.y += (o.arch ?? 0.4) * d * 0.45;
    c2.x += (base.x - tip.x) * 0.2 - (o.sway ?? 0) * d * 0.25;
    c2.z += (base.z - tip.z) * 0.25;
    const end = tmpA.copy(tip);
    if (w) end.x += R;
    bezier3(out, base, c1, c2, end, s1);
    side.set(tip.z - base.z, 0, base.x - tip.x).normalize();
    const env = Math.sin(Math.PI * s1);
    const u = o.und ?? 0.15;
    out.addScaledVector(side, Math.sin(s1 * 10 - (o.phase ?? 0)) * u * env);
    out.y += Math.cos(s1 * 8 - (o.phase ?? 0)) * u * 0.5 * env;
    if (w && s > 1 - w) {
      const k = (s - (1 - w)) / w;
      const a = k * Math.PI * 3.6;
      out.set(tip.x + Math.cos(a) * R, tip.y - 0.3 * k + 0.1, tip.z + Math.sin(a) * R);
    }
    return out;
  };
}

const bTmp = V();
/** stretch from a coiled rest pose into the strike path, like a snake shooting out */
export function extend(rest: PathFn, attack: PathFn, reach: number): PathFn {
  const m = smooth(0, 0.45, reach);
  const r = lerp(0.3, 1, 1 - Math.pow(1 - clamp(reach), 2));
  return (s, out) => {
    rest(s, out);
    if (m > 0) out.lerp(attack(s * r, bTmp), m);
    return out;
  };
}

const bx = V(),
  by = V(),
  bz = V(),
  bm = new THREE.Matrix4();
/** point an object's +Z along dir */
export function orient(o: THREE.Object3D, dir: THREE.Vector3, up = V(0, 1, 0)) {
  bz.copy(dir).normalize();
  bx.crossVectors(up, bz);
  if (bx.lengthSq() < 1e-4) bx.crossVectors(V(0, 0, -1), bz);
  bx.normalize();
  by.crossVectors(bz, bx);
  o.quaternion.setFromRotationMatrix(bm.makeBasis(bx, by, bz));
}

/** petal lying in the XY plane of a flower that faces +Z, rotated to `angle` */
export function radialPetal(
  geo: THREE.BufferGeometry,
  mat: THREE.Material | THREE.Material[],
  angle: number,
  z = 0,
  offset = 0.08,
) {
  const pivot = new THREE.Group();
  pivot.rotation.z = angle;
  pivot.position.z = z;
  const m = mesh(geo, mat);
  m.rotation.x = Math.PI / 2;
  m.position.y = -offset;
  pivot.add(m);
  return { pivot, mesh: m };
}

/** two hinged toothed lobes – a living jaw */
export function makeJaw(
  spec: PetalSpec,
  mat: THREE.Material,
  toothMat: THREE.Material,
) {
  const g = new THREE.Group();
  const geo = petalGeo(spec);
  const mats = spec.teeth ? [mat, toothMat] : mat;
  const up = new THREE.Group(),
    lo = new THREE.Group();
  const a = mesh(geo, mats),
    b = mesh(geo, mats);
  a.rotation.z = Math.PI;
  up.add(a);
  lo.add(b);
  g.add(up, lo);
  return {
    group: g,
    up,
    lo,
    open(angle: number) {
      up.rotation.x = -angle;
      lo.rotation.x = angle;
    },
  };
}

/** thorns that ride along a dynamic tube */
export class Thorns {
  mesh: THREE.InstancedMesh;
  private items: { s: number; a: number; k: number }[] = [];
  private p = V();
  private n = V();
  private d = V();
  constructor(mat: THREE.Material, count: number, seed = 1, geo = unitHorn()) {
    this.mesh = instanced(geo, mat, count);
    const r = rng(seed);
    for (let i = 0; i < count; i++)
      this.items.push({ s: (i + r() * 0.6) / count, a: r() * Math.PI * 2, k: 0.6 + r() * 0.7 });
  }
  update(tube: Tube, size: number, from = 0.04, to = 0.93) {
    this.items.forEach((it, i) => {
      const ring = Math.round(lerp(from, to, it.s) * tube.seg);
      tube.surface(ring, it.a, this.p, this.n);
      this.d.copy(this.n).addScaledVector(tube.tangents[ring], 0.45);
      placeInstance(this.mesh, i, this.p, this.d, size * it.k * (0.4 + tube.radii[ring] * 3));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
