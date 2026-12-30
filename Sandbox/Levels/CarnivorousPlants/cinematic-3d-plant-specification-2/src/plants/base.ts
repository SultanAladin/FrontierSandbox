import * as THREE from "three";
import { Tube, V, clamp, curveOf, mesh, mix, smooth, type RadiusFn } from "../engine/geo";

export interface Pose {
  /** emergence: 0 disguised, 1 fully revealed */
  e: number;
  /** strike: 0 idle, 1 organs fully extended */
  s: number;
  /** wrap: 0..1 coils closing around the victim */
  w: number;
  t: number;
  /** target in creature-local space */
  target: THREE.Vector3;
}

export interface Info {
  id: string;
  name: string;
  latin: string;
  disguise: string;
  attack: string;
  trigger: number;
  /** distance of the victim in studio attack views */
  reach: number;
}

export abstract class Creature {
  group = new THREE.Group();
  abstract info: Info;
  e = 0;
  s = 0;
  w = 0;
  cooldown = 0;
  memory = 0;
  aim = V(0, 1.1, 4);
  /** where a grabbed victim is dragged to (local) */
  maw = V(0, 2, 0.5);
  /** close-up framing (local), per state */
  closeRest = { p: V(0, 1, 0), r: 1.2 };
  closeAttack = { p: V(0, 2.5, 0), r: 1.6 };

  abstract pose(p: Pose): void;

  apply(t: number) {
    this.pose({ e: this.e, s: this.s, w: this.w, t, target: this.aim });
  }
}

/** an extendable organ: tube that morphs from a rest coil to a strike curve, with optional head */
export class Organ {
  tube: Tube;
  mesh: THREE.Mesh;
  tip = V();
  dir = V(0, 0, 1);
  constructor(
    parent: THREE.Object3D,
    mat: THREE.Material,
    color: (t: number, a: number) => THREE.Color,
    public head?: THREE.Object3D,
    seg = 90,
    rad = 10,
    vRepeat = 6,
  ) {
    this.tube = new Tube(seg, rad, color, vRepeat);
    this.mesh = mesh(this.tube.geo, mat, parent);
    this.mesh.frustumCulled = false;
    if (head) parent.add(head);
  }
  set(pts: THREE.Vector3[], radius: RadiusFn, g = 1, flat = 1) {
    this.tube.update(curveOf(pts), radius, g, flat);
    const n = this.tube.seg;
    this.tip.copy(this.tube.pts[n]);
    this.dir.copy(this.tube.tans[n]);
    if (this.head) {
      this.head.position.copy(this.tip);
      lookAlong(this.head, this.dir);
    }
  }
}

const _m = new THREE.Matrix4();
/** orient object so local +Z follows dir while keeping +Y as upright as possible */
export function lookAlong(o: THREE.Object3D, dir: THREE.Vector3) {
  const z = dir.clone().normalize();
  const up = Math.abs(z.y) > 0.97 ? V(0, 0, z.y > 0 ? -1 : 1) : V(0, 1, 0);
  const x = V().crossVectors(up, z).normalize();
  const y = V().crossVectors(z, x);
  _m.makeBasis(x, y, z);
  o.quaternion.setFromRotationMatrix(_m);
}

function polyLen(p: THREE.Vector3[]) {
  let l = 0;
  for (let i = 1; i < p.length; i++) l += p[i].distanceTo(p[i - 1]);
  return l;
}

/**
 * Snake-like strike path. rest and the returned array share a base point.
 * The strike path always has the same number of points as rest so they can morph,
 * followed by optional wrapping helix points around the victim.
 */
export function strikePath(
  rest: THREE.Vector3[],
  target: THREE.Vector3,
  p: Pose,
  o: { lift?: number; side?: number; wave?: number; phase?: number; wrap?: number; wrapY?: number; stop?: number; turns?: number },
) {
  const n = rest.length;
  const base = rest[0];
  const k = smooth(0, 1, p.s);
  const d = target.clone().sub(base);
  const flat = V(-d.z, 0, d.x).normalize();
  const wrapping = (o.wrap ?? 0) > 0 && p.w > 0.001;
  const R = o.wrap ?? 0;
  const end = target.clone();
  if (wrapping) {
    const toBase = base.clone().sub(target).setY(0).normalize();
    end.addScaledVector(toBase, R);
    end.y += o.wrapY ?? -0.4;
  } else if (o.stop) end.addScaledVector(d.clone().normalize(), -o.stop);

  const out = rest.map((r, i) => {
    const u = i / (n - 1);
    const q = base.clone().lerp(end, u);
    const arch = Math.sin(u * Math.PI);
    q.y += arch * (o.lift ?? 1);
    const wave = (o.wave ?? 0.35) * Math.sin(u * 9 - p.t * 5 + (o.phase ?? 0)) * arch;
    q.addScaledVector(flat, (o.side ?? 0) * arch + wave);
    q.y += wave * 0.35 * Math.cos(u * 6 + (o.phase ?? 0));
    // idle sway on rest points
    const sway = r.clone();
    sway.x += Math.sin(p.t * 1.1 + i + (o.phase ?? 0)) * 0.025 * u;
    return sway.lerp(q, k);
  });
  out[0].copy(base);

  let g = 1;
  if (wrapping) {
    const before = polyLen(out);
    const start = Math.atan2(end.z - target.z, end.x - target.x);
    const turns = o.turns ?? 2;
    const steps = Math.ceil(turns * 8);
    for (let i = 1; i <= steps; i++) {
      const u = i / steps;
      const a = start + u * turns * Math.PI * 2;
      const rr = R * (1.15 - 0.2 * p.w);
      out.push(V(target.x + Math.cos(a) * rr, end.y + u * 0.75, target.z + Math.sin(a) * rr));
    }
    const total = polyLen(out);
    g = mix(before / total, 1, clamp(p.w));
  }
  return { pts: out, g };
}

export const spiral = (center: THREE.Vector3, r: number, rise: number, turns: number, n: number, start = 0) =>
  Array.from({ length: n }, (_, i) => {
    const u = i / (n - 1);
    const a = start + u * turns * Math.PI * 2;
    return V(center.x + Math.cos(a) * r * (1 - u * 0.4), center.y + u * rise, center.z + Math.sin(a) * r * (1 - u * 0.4));
  });
