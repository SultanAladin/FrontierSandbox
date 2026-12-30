/** Shared anatomy: dynamic vines, thorn sets, flytrap heads, soil bursts, base class. */
import * as THREE from "three";
import { Tube, PathFn, V, col, clamp, lerp, smooth, orient, spikeGeo, petalFn, petalGeo, merge, placed, blob, rng, bezier, PetalShape, solidSurface, noise3 } from "./geo";
import { M, mesh } from "./materials";

export type Colorer = (t: number, a: number, c: THREE.Color) => void;
export const grad = (...stops: number[]): Colorer => {
  const cs = (stops.length > 1 ? stops : [stops[0], stops[0]]).map(col);
  return (t, a, c) => {
    const f = clamp(t) * (cs.length - 1);
    const i = Math.min(cs.length - 2, Math.floor(f));
    c.copy(cs[i]).lerp(cs[i + 1], f - i);
    c.multiplyScalar(0.85 + 0.3 * noise3(t * 30, a * 2, 3));
  };
};

export function vine(S: number, R: number, r: (t: number, a: number) => number, color: Colorer, mat: THREE.Material, uvRep = 4) {
  const tube = new Tube(S, R, r, color, uvRep);
  const m = mesh(tube.geo, mat);
  m.frustumCulled = false;
  return { tube, mesh: m, set: (p: PathFn, s = 1) => void tube.set(p, s) };
}
export type Vine = ReturnType<typeof vine>;

/** thorns / scales / suckers that ride along a tube */
export class Riders {
  mesh: THREE.InstancedMesh;
  items: { t: number; a: number; s: number; tilt: number }[];
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, items: Riders["items"]) {
    this.items = items;
    this.mesh = new THREE.InstancedMesh(geo, mat, items.length);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }
  update(tube: Tube, scale = 1) {
    const p = V(), n = V(), t = V(), d = V(), m = new THREE.Matrix4();
    this.items.forEach((it, i) => {
      tube.frame(it.t, it.a, p, n, t);
      d.copy(n).addScaledVector(t, it.tilt).normalize();
      p.addScaledVector(n, -0.012);
      orient(p, d, it.s * scale, t, m);
      this.mesh.setMatrixAt(i, m);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.boundingBox = null;
    this.mesh.boundingSphere = null;
  }
}

export function thornItems(n: number, t0: number, t1: number, size: number, seed: number, tilt = 0.5) {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => ({
    t: lerp(t0, t1, (i + r() * 0.6) / n),
    a: i * 2.39996 + r() * 0.4,
    s: size * (0.6 + r() * 0.7) * (1 - 0.4 * (i / n)),
    tilt: tilt * (0.6 + r() * 0.8),
  }));
}

/** Snapping trap head, opening toward +Z. setOpen(0..1) */
export function trapHead(size: number, outer: number, inner: number, rim: number, teeth = 11) {
  const group = new THREE.Group();
  const lobes: THREE.Group[] = [];
  const cO = col(outer), cI = col(inner), cR = col(rim);
  for (const side of [1, -1]) {
    const shape: PetalShape = { len: size, width: size * 1.05, a0: -0.42, curl: 0.95, curlPow: 1, cup: 0.42, tip: 0.55, baseW: 0.35, ribs: 0.025 };
    const g = petalGeo(shape, (u, v, s, c) => {
      if (s > 0) c.copy(cI).lerp(cR, smooth(0.7, 1, Math.abs(u)) * 0.8).multiplyScalar(0.75 + 0.35 * v);
      else c.copy(cO).lerp(cR, smooth(0.55, 1, Math.max(Math.abs(u), v)));
    }, size * 0.13, 18, 24);
    const fn = petalFn(shape);
    const tooth = spikeGeo(size * 0.3, size * 0.035, 0.18, outer, 0xfff0dc, 6, 6);
    const list: THREE.BufferGeometry[] = [];
    for (let i = 0; i < teeth; i++) {
      for (const u of [-0.98, 0.98]) {
        const v = 0.22 + (0.76 * (i + (u > 0 ? 0.5 : 0))) / teeth;
        const p = fn(u, v, V());
        const out = p.clone().sub(fn(u * 0.8, v, V())).normalize();
        list.push(placed(tooth, p, out.multiplyScalar(0.7).add(V(0, 0.8, 0.25)), 0.75 + 0.35 * Math.sin((i / teeth) * Math.PI)));
      }
    }
    tooth.dispose();
    const lobe = new THREE.Group();
    lobe.add(mesh(g, M.flesh), mesh(merge(list), M.tooth));
    const hinge = new THREE.Group();
    hinge.add(lobe);
    if (side < 0) hinge.scale.y = -1;
    lobes.push(lobe);
    group.add(hinge);
  }
  const knob = mesh(blob(size * 0.17, 10, 0.3, 3, (_p, n, c) => c.copy(cO).multiplyScalar(0.7 + n * 0.5)), M.flesh);
  group.add(knob);
  const setOpen = (o: number) => lobes.forEach((l) => (l.rotation.x = lerp(0.07, -0.72, o)));
  setOpen(0);
  return { group, setOpen };
}

const _z = V(0, 0, 1);
/** point object's +Z along dir keeping it upright */
export function faceDir(o: THREE.Object3D, dir: THREE.Vector3, up = V(0, 1, 0)) {
  const z = dir.clone().normalize();
  if (z.lengthSq() < 0.5) z.copy(_z);
  let x = V().crossVectors(up, z);
  if (x.lengthSq() < 1e-4) x = V().crossVectors(V(0, 0, -1), z);
  x.normalize();
  const y = V().crossVectors(z, x);
  o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

/**
 * Reach path: bezier from root to the prey, then (optionally) coils around it.
 */
export function reachPath(root: THREE.Vector3, lift: THREE.Vector3, target: THREE.Vector3, wrapR: number, turns: number, phase = 0): PathFn {
  const flat = target.clone().sub(root).setY(0).normalize();
  const th0 = Math.atan2(-flat.z, -flat.x) + phase;
  const at = (k: number, out: THREE.Vector3) => {
    const th = th0 + k * turns * Math.PI * 2;
    const r = wrapR * (1 - 0.18 * k);
    return out.set(target.x + Math.cos(th) * r, target.y + 0.34 - k * 0.62, target.z + Math.sin(th) * r);
  };
  const start = at(0, V());
  const tan = V(-Math.sin(th0), -0.1, Math.cos(th0));
  const c1 = root.clone().add(lift);
  const c2 = turns > 0 ? start.clone().addScaledVector(tan, -1.1).add(V(0, 0.4, 0)) : target.clone().add(V(0, 0.9, 0)).addScaledVector(flat, -1);
  const end = turns > 0 ? start : target;
  const split = turns > 0 ? clamp(1 - turns * 0.2, 0.55, 0.85) : 1;
  return (t, out) => (t <= split ? bezier(root, c1, c2, end, t / split, out) : at((t - split) / (1 - split), out));
}

/** blend two paths with a travelling serpentine wave while in motion */
export function morphPath(rest: PathFn, attack: PathFn, a: number, time: number, seed: number, amp = 0.35): PathFn {
  const tmp = V();
  const moving = Math.sin(Math.PI * clamp(a)) * amp;
  return (t, out) => {
    rest(t, out);
    if (a > 0.001) {
      const k = smooth(0, 1, clamp(a * 1.35 - (1 - t) * 0.0 - t * 0.35));
      out.lerp(attack(t, tmp), k);
    }
    const w = Math.sin(Math.PI * t);
    out.x += Math.sin(t * 11 - time * 9 + seed) * w * moving + Math.sin(time * 0.9 + seed + t * 3) * t * 0.035;
    out.y += Math.cos(t * 9 - time * 7 + seed * 2) * w * moving * 0.6 + Math.sin(time * 1.3 + seed) * t * 0.025;
    return out;
  };
}

/** clods of soil thrown when something bursts out of the ground (deterministic in `a`) */
export class Burst {
  group = new THREE.Group();
  data: { m: THREE.Mesh; ang: number; r: number; h: number; s: number }[] = [];
  constructor(count: number, radius: number, seed: number) {
    const r = rng(seed);
    const geos = [0, 1, 2].map((k) => blob(1, 8, 0.9, 2.2, (_p, n, c) => c.set(0x2a1c12).multiplyScalar(0.6 + n), k * 9));
    for (let i = 0; i < count; i++) {
      const m = mesh(geos[i % 3], M.rock);
      this.data.push({ m, ang: r() * Math.PI * 2, r: radius * (0.5 + r() * 0.8), h: r() * r() * 2.2, s: 0.04 + r() * r() * 0.2 });
      this.group.add(m);
    }
  }
  set(a: number) {
    this.group.visible = a > 0.02;
    this.data.forEach((d, i) => {
      const k = smooth(0, 0.8, a);
      const rr = d.r * (0.4 + k * 0.8);
      d.m.position.set(Math.cos(d.ang) * rr, d.h * Math.sin(clamp(a) * Math.PI * 0.93) + d.s * 0.4, Math.sin(d.ang) * rr);
      d.m.rotation.set(i + a * 5, i * 2 + a * 3, i);
      d.m.scale.setScalar(d.s * smooth(0, 0.15, a));
    });
  }
}

/** vines that rip out of the soil and snake toward the prey */
export class RootSnakes {
  group = new THREE.Group();
  list: { v: Vine; thorns: Riders; o: THREE.Vector3; side: number }[] = [];
  burst: Burst[] = [];
  constructor(n: number, color: Colorer, mat: THREE.Material, origins: THREE.Vector3[], thornColor: number, radius = 0.09) {
    const thorn = spikeGeo(0.22, 0.04, -0.35, thornColor, 0xe8d6b0, 6, 6);
    for (let i = 0; i < n; i++) {
      const v = vine(64, 10, (t) => radius * (1 - t * 0.82) * (1 + 0.1 * Math.sin(t * 80)), color, mat, 6);
      const thorns = new Riders(thorn, M.tooth, thornItems(26, 0.05, 0.9, 0.7, i + 3, 0.7));
      this.group.add(v.mesh, thorns.mesh);
      const b = new Burst(14, 0.35, 40 + i);
      b.group.position.copy(origins[i]).setY(0);
      this.group.add(b.group);
      this.burst.push(b);
      this.list.push({ v, thorns, o: origins[i], side: i % 2 ? 1 : -1 });
    }
  }
  set(a: number, target: THREE.Vector3, time: number) {
    const e = smooth(0.08, 1, a);
    this.group.visible = e > 0.001;
    if (!this.group.visible) return;
    this.list.forEach((s, i) => {
      const goal = V(target.x + s.side * 0.45, 0.12, target.z + (i > 1 ? 0.4 : -0.1));
      const dir = goal.clone().sub(s.o);
      const side = V(-dir.z, 0, dir.x).normalize().multiplyScalar(s.side);
      const c1 = s.o.clone().add(V(0, 2.1, 0)).addScaledVector(side, 1.1);
      const c2 = goal.clone().addScaledVector(dir, -0.3).addScaledVector(side, 0.8).add(V(0, -0.2, 0));
      const end = goal.clone().addScaledVector(side, -0.25).add(V(0, target.y * 0.55, 0));
      const tmp = V();
      s.v.set((t, out) => {
        const u = t * e;
        bezier(s.o.clone().setY(-0.25), c1, c2, end, u, tmp);
        const w = Math.sin(u * 14 - time * 8 + i * 2) * 0.22 * Math.sin(Math.PI * u) * (1.15 - a * 0.6);
        return out.copy(tmp).addScaledVector(side, w);
      });
      s.thorns.update(s.v.tube, smooth(0, 0.3, e));
      this.burst[i].set(a);
    });
  }
}

/** leafy collar / rosette so the base reads as an ordinary shrub */
export function rosette(n: number, len: number, width: number, base: number, tip: number, seed: number, serr = 0.3, a0 = 0.7, curl = -1.1) {
  const r = rng(seed);
  const b = col(base), t = col(tip);
  const list: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) {
    const g = petalGeo(
      { len: len * (0.7 + r() * 0.6), width: width * (0.8 + r() * 0.4), a0: a0 * (0.5 + r()), curl: curl * (0.7 + r() * 0.6), cup: 0.22, serr, serrN: 10, twist: (r() - 0.5) * 0.7, sway: (r() - 0.5) * 0.3, tip: 1.3, baseW: 0.1 },
      (u, v, s, c) => {
        c.copy(b).lerp(t, v * v);
        c.multiplyScalar((s > 0 ? 1 : 0.65) * (1 + 0.45 * Math.exp(-u * u * 90)));
      },
      0.035, 14, 28,
    );
    g.rotateY((i / n) * Math.PI * 2 + r() * 0.5);
    g.translate(0, 0.03 + r() * 0.08, 0);
    list.push(g);
  }
  return mesh(merge(list), M.leaf);
}

/** small beads (anthers, seeds, pollen) */
export function beads(points: THREE.Vector3[], r: number, color: number, mat: THREE.Material, stretch = 1) {
  const g = new THREE.SphereGeometry(r, 8, 6);
  g.scale(1, stretch, 1);
  const n = g.getAttribute("position").count;
  const c = col(color);
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const list = points.map((p, i) => {
    const q = g.clone();
    q.applyMatrix4(orient(p, V(p.x * 0.4, 1, p.z * 0.4), 0.7 + ((i * 37) % 10) / 16));
    return q;
  });
  g.dispose();
  return mesh(merge(list), mat);
}

/** ridged, closed dome used for skulls and jaws: opens toward +Z */
export function jawShell(o: {
  len: number; width: number; height: number; thick: number;
  outer: number; lip: number; inner: number;
}) {
  const co = col(o.outer), cl = col(o.lip), ci = col(o.inner);
  const point = (u: number, v: number, out: THREE.Vector3) => {
    const w = o.width * 0.5 * Math.pow(Math.cos(v * 1.38), 0.7);
    const h = o.height * Math.pow(Math.cos(v * 1.25), 0.8);
    const th = u * 1.45;
    return out.set(-Math.sin(th) * w, Math.cos(th) * h * (1 + 0.04 * Math.cos(u * 20) * Math.sin(v * 3)), v * o.len);
  };
  const geo = solidSurface({
    nu: 36, nv: 36, point,
    thick: (u, v) => o.thick * (1 - 0.5 * Math.abs(u)) * (1 - 0.5 * v),
    color: (u, v, s, c) => {
      // outward normal of this surface points away from the mouth on side -1
      if (s < 0) c.copy(co).lerp(cl, smooth(0.6, 1, Math.max(Math.abs(u), v))).multiplyScalar(0.8 + 0.4 * noise3(u * 9, v * 14, 2));
      else c.copy(ci).multiplyScalar(0.35 + 0.8 * v);
    },
  });
  return { geo, point };
}

export interface CloseUp {
  target: THREE.Vector3;
  radius: number;
  dir: THREE.Vector3;
}

export abstract class Predator {
  group = new THREE.Group();
  abstract id: string;
  abstract name: string;
  abstract latin: string;
  abstract note: string;
  accent = "#ff5a8a";
  sense = 5.5;
  reach = 7;
  /** where captured prey is dragged to (local) */
  mouth = V(0, 1.2, 1.4);
  /** default demo target for studio renders (local) */
  demoTarget = V(1.0, 1.0, 4.4);
  abstract pose(a: number, target: THREE.Vector3, time: number): void;
  abstract closeUp(a: number): CloseUp;
}
