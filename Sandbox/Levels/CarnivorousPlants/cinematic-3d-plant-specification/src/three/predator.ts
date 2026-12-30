import * as THREE from "three";
import { Tube, TubeOpts } from "./geo";
import { V, clamp01, lerp, rng } from "./util";

export interface SpeciesInfo {
  name: string;
  latin: string;
  disguise: string;
  attack: string;
  color: string;
}

export interface Pose {
  t: number;
  /** 0 = disguised, 1 = fully emerged / bloom open */
  open: number;
  /** 0 = organs retracted, 1 = fully extended */
  reach: number;
  /** prey torso in plant-local space */
  target: THREE.Vector3;
}

export abstract class Predator {
  root = new THREE.Group();
  abstract info: SpeciesInfo;
  detect = 4.6;
  maxReach = 5.2;
  /** where prey is dragged to, plant-local */
  mouth = V(0, 1.2, 0.6);
  R: () => number;

  constructor(seed: number) {
    this.R = rng(seed);
  }
  abstract pose(p: Pose): void;
  /** framing for close-up renders (plant-local) */
  abstract focus(attacking: boolean): { center: THREE.Vector3; radius: number; dir?: THREE.Vector3 };
  add(...o: THREE.Object3D[]) {
    this.root.add(...o);
  }
}

const UP = new THREE.Vector3(0, 1, 0);

/** Snake-like extendable organ: a swept tube that morphs from a coiled rest curve to a strike curve. */
export class Appendage {
  group = new THREE.Group();
  tube: Tube;
  head: THREE.Object3D | null;
  private thorns: THREE.InstancedMesh | null = null;
  private thornData: [number, number, number][] = [];
  private pts: THREE.Vector3[] = [];
  private restExtent: number;
  private phase: number;

  constructor(o: TubeOpts, mat: THREE.Material, opts: { head?: THREE.Object3D; restExtent?: number; phase?: number; thorns?: { geo: THREE.BufferGeometry; mat: THREE.Material; count: number; seed: number } } = {}) {
    this.tube = new Tube(o, mat);
    this.group.add(this.tube.mesh);
    this.head = opts.head ?? null;
    if (this.head) this.group.add(this.head);
    this.restExtent = opts.restExtent ?? 1;
    this.phase = opts.phase ?? 0;
    if (opts.thorns) {
      const R = rng(opts.thorns.seed);
      this.thorns = new THREE.InstancedMesh(opts.thorns.geo, opts.thorns.mat, opts.thorns.count);
      this.thorns.castShadow = true;
      this.thorns.frustumCulled = false;
      for (let i = 0; i < opts.thorns.count; i++) this.thornData.push([(i + 0.5) / opts.thorns.count, R() * Math.PI * 2, 0.6 + R() * 0.7]);
      this.group.add(this.thorns);
    }
  }

  showThorns(on: boolean) {
    if (this.thorns) this.thorns.visible = on;
  }

  /**
   * rest / strike are control-point lists of equal length. `k` blends between them, `reach` grows the length.
   * `wave` is the amplitude of the travelling serpentine motion.
   */
  update(rest: THREE.Vector3[], strike: THREE.Vector3[], k: number, reach: number, t: number, wave = 0.1) {
    const n = rest.length;
    while (this.pts.length < n) this.pts.push(V());
    this.pts.length = n;
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1);
      this.pts[i].lerpVectors(rest[i], strike[i], clamp01(k));
      // the wave is strongest mid-flight and dies out at base and tip so grabs stay accurate
      const env = Math.sin(f * Math.PI) * clamp01(k) * (i > n - 4 && wave > 0 ? 0.25 : 1);
      const settle = 1 + (1 - reach) * 2.2;
      this.pts[i].x += Math.sin(f * 9 - t * 5 + this.phase) * wave * env * settle;
      this.pts[i].y += Math.cos(f * 7 - t * 3.4 + this.phase * 2) * wave * 0.6 * env * settle;
    }
    const extent = lerp(this.restExtent, 1, clamp01(reach));
    this.tube.sweep(this.pts, extent);
    const end = this.tube.P.length - 1;
    if (this.head) {
      this.head.position.copy(this.tube.P[end]);
      this.head.quaternion.setFromUnitVectors(UP, this.tube.T[end]);
    }
    if (this.thorns) {
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = V(), o = V(), tn = V(), s = V();
      this.thornData.forEach(([u, a, sc], i) => {
        const r = this.tube.frame(u, a, p, o, tn);
        o.addScaledVector(tn, 0.45).normalize();
        q.setFromUnitVectors(UP, o);
        s.setScalar(sc * Math.min(1.3, 0.35 + r * 6));
        this.thorns!.setMatrixAt(i, m.compose(p, q, s));
      });
      this.thorns.instanceMatrix.needsUpdate = true;
      this.thorns.boundingBox = null;
      this.thorns.boundingSphere = null;
    }
  }
}

/**
 * Control points from `base` that arc to the prey and coil around its torso.
 * Returns 11 points so it can be blended with an 11-point rest curve.
 */
export function grabPath(base: THREE.Vector3, ctrl: THREE.Vector3, target: THREE.Vector3, radius = 0.3, turns = 1.35, yOff = 0, spin = 1) {
  const toBase = V(base.x - target.x, 0, base.z - target.z).normalize();
  const a0 = Math.atan2(toBase.z, toBase.x) - spin * 1.3;
  const coil: THREE.Vector3[] = [];
  const M = 7;
  for (let i = 0; i < M; i++) {
    const f = i / (M - 1);
    const a = a0 + spin * f * turns * Math.PI * 2;
    coil.push(V(target.x + Math.cos(a) * radius, target.y + yOff + (f - 0.5) * 0.28, target.z + Math.sin(a) * radius));
  }
  const approach = coil[0].clone().lerp(ctrl, 0.35);
  const p1 = base.clone().lerp(ctrl, 0.55);
  p1.y += 0.25;
  return [base.clone(), p1, ctrl.clone(), approach, ...coil];
}

/** A free path resampled to n points (lets rest and strike curves differ in authoring resolution). */
export function resample(points: THREE.Vector3[], n = 11) {
  const c = new THREE.CatmullRomCurve3(points, false, "centripetal");
  return Array.from({ length: n }, (_, i) => c.getPointAt(i / (n - 1)));
}

/** Spiral coil lying near a centre – the typical disguised pose. */
export function coilPath(center: THREE.Vector3, r0: number, r1: number, turns: number, rise: number, a0 = 0, n = 11) {
  return Array.from({ length: n }, (_, i) => {
    const f = i / (n - 1);
    const a = a0 + f * turns * Math.PI * 2;
    const r = lerp(r0, r1, f);
    return V(center.x + Math.cos(a) * r, center.y + rise * f, center.z + Math.sin(a) * r);
  });
}
