import * as THREE from "three";
import { V, col, lerp, smooth, rng, petalGeo, morphPair, spikeGeo, merge, placed, staticTube, blob, curvePath, bezier, noise3, clamp, orient, solidSurface } from "../geo";
import { M, mesh } from "../materials";
import { Predator, vine, Vine, grad, faceDir, rosette, Riders, jawShell, reachPath, Burst, CloseUp } from "../parts";

export class Burrower extends Predator {
  id = "burrower";
  name = "Burrowing Flower-Maw";
  latin = "Antherodraco subterraneus";
  note = "Looks like a low ground-blossom. The rest of it is underneath.";
  accent = "#ff6a3d";
  sense = 6.5;
  reach = 7.5;

  head = new THREE.Group();
  frill = new THREE.Group();
  jawGroup = new THREE.Group();
  upper = new THREE.Group();
  lower = new THREE.Group();
  petals: THREE.Mesh[] = [];
  body: Vine;
  tail: Vine;
  scales: Riders;
  tailSpikes: Riders;
  fins: THREE.Mesh[] = [];
  tongue: Vine;
  tongueTip = new THREE.Group();
  burst = new Burst(80, 1.4, 31);
  tailBurst = new Burst(30, 0.7, 77);

  constructor() {
    super();
    this.mouth = V(0, 1.4, 1.4);
    this.demoTarget = V(1.2, 0.9, 4.6);
    const r = rng(303);
    // soil mound + leaf litter that disguises the crown
    const mound = solidSurface({
      nu: 60, nv: 10,
      point: (u, v, o) => {
        const a = -u * Math.PI, rr = lerp(0.55, 1.75, v);
        return o.set(Math.sin(a) * rr, 0.14 * (1 - v) * (1 - v) + noise3(Math.sin(a) * rr * 4, v * 5, Math.cos(a) * rr * 4) * 0.08 - 0.05, Math.cos(a) * rr);
      },
      thick: () => 0.05,
      color: (u, v, _s, c) => void c.set(0x33231a).multiplyScalar(0.6 + noise3(u * 40, v * 9, 1) * 0.8),
    });
    this.group.add(mesh(mound, M.rock), rosette(9, 1.5, 0.3, 0x3b3a20, 0x8a5a30, 33, 0.45, 0.18, -0.3), this.burst.group);
    this.tailBurst.group.position.set(-2.2, 0, -1.4);
    this.group.add(this.tailBurst.group);

    // --- serpent body and tail
    const scaleCol = grad(0x3c1018, 0x6e1a24, 0x9a2a30, 0xb03a38);
    const bodyColor = (t: number, a: number, c: THREE.Color) => {
      scaleCol(t, a, c);
      if (Math.sin(t * 150) > 0.6) c.multiplyScalar(0.6);
    };
    this.body = vine(120, 26, (t) => lerp(0.68, 0.45, t) * (1 + 0.04 * Math.sin(t * 150)) * (1 - 0.15 * smooth(0.9, 1, t)), bodyColor, M.flesh, 12);
    this.tail = vine(90, 18, (t) => lerp(0.42, 0.03, smooth(0.15, 1, t)), bodyColor, M.flesh, 10);
    // overlapping scale plates (thick, individually modelled)
    const plate = petalGeo({ len: 0.36, width: 0.34, a0: 0.3, curl: -0.25, cup: -0.12, tip: 1.4, baseW: 0.6 }, (u, v, s, c) => void c.set(0x5c121e).lerp(col(0xe0503c), v * v).multiplyScalar(s > 0 ? 1 + 0.4 * Math.exp(-u * u * 40) : 0.6), 0.05, 8, 10);
    plate.rotateY(Math.PI);
    const items: Riders["items"] = [];
    for (let i = 0; i < 34; i++)
      for (let k = 0; k < 12; k++) items.push({ t: 0.03 + (i / 34) * 0.93, a: ((k + (i % 2) * 0.5) / 12) * Math.PI * 2, s: lerp(1.1, 0.8, i / 34), tilt: 0 });
    this.scales = new Riders(plate, M.chitin, items);
    const tailItems: Riders["items"] = [];
    for (let i = 0; i < 24; i++)
      for (let k = 0; k < 8; k++) tailItems.push({ t: 0.04 + (i / 24) * 0.9, a: ((k + (i % 2) * 0.5) / 8) * Math.PI * 2, s: lerp(0.85, 0.2, i / 24), tilt: 0 });
    this.tailSpikes = new Riders(plate, M.chitin, tailItems);
    this.group.add(this.tailSpikes.mesh);
    const finG = spikeGeo(0.75, 0.13, -0.55, 0x6a0e1e, 0xf06a50, 10, 8);
    finG.scale(0.35, 1, 1.2);
    for (let i = 0; i < 26; i++) {
      const f = mesh(finG, M.chitin);
      this.fins.push(f);
      this.group.add(f);
    }
    this.group.add(this.body.mesh, this.tail.mesh, this.scales.mesh);

    // --- head
    this.head.add(this.jawGroup, this.frill);
    this.group.add(this.head);
    const bone = 0xf6e2b0;
    for (const side of [1, -1]) {
      const sh = jawShell({ len: side > 0 ? 1.55 : 1.4, width: side > 0 ? 1.35 : 1.15, height: side > 0 ? 0.62 : 0.42, thick: 0.16, outer: 0x8c1a2a, lip: 0xf2a050, inner: 0xa0122c });
      const fang = spikeGeo(0.52, 0.085, 0.22, 0xb8904c, bone, 10, 8);
      const tooth = spikeGeo(0.22, 0.04, 0.2, 0xb8904c, bone, 6, 6);
      const list: THREE.BufferGeometry[] = [];
      for (const u of [-1, 1]) {
        for (let k = 0; k < 9; k++) {
          const v = 0.2 + k * 0.085;
          const p = sh.point(u * 0.94, v, V());
          list.push(placed(tooth, p, V(u * 0.15, -1, 0.1), 0.7 + r() * 0.8));
        }
        list.push(placed(fang, sh.point(u * 0.8, 0.88, V()), V(u * 0.08, -1, 0.15), 1));
        list.push(placed(fang, sh.point(u * 0.3, 0.98, V()), V(u * 0.05, -1, 0.3), 0.6));
      }
      // horned brow ridge
      if (side > 0) {
        const horn = spikeGeo(0.55, 0.11, -0.6, 0x5c0c1c, 0xffb080, 10, 8);
        for (let k = 0; k < 6; k++) {
          const v = 0.05 + k * 0.14;
          list.push(placed(horn, sh.point(0, v, V()), V(0, 1, -0.6), 1.1 - k * 0.13, V(0, 0, -1)));
          for (const u of [-0.55, 0.55]) list.push(placed(horn, sh.point(u, v, V()), V(-u, 0.8, -0.7), 0.8 - k * 0.1, V(0, 0, -1)));
        }
        horn.dispose();
      }
      fang.dispose();
      tooth.dispose();
      const jaw = side > 0 ? this.upper : this.lower;
      jaw.add(mesh(sh.geo, M.flesh), mesh(merge(list), M.tooth));
      const holder = new THREE.Group();
      holder.scale.y = side;
      holder.add(jaw);
      this.jawGroup.add(holder);
    }
    const throat = mesh(blob(0.55, 16, 0.2, 3, (p, n, c) => c.set(p.z > 0.2 ? 0x25020c : 0x7a1428).multiplyScalar(0.6 + n)), M.slime);
    throat.scale.set(1.05, 0.85, 0.8);
    this.jawGroup.add(throat);
    // saliva strands
    for (const x of [-0.42, 0.38]) this.upper.add(mesh(staticTube(curvePath([V(x, 0.02, 0.8), V(x * 1.05, -0.3, 0.86), V(x, -0.62, 0.8)]), 16, 6, (t) => 0.006 + 0.014 * Math.pow(Math.abs(t - 0.5) * 2, 3), grad(0xffd0d8)), M.dew, false));

    // --- layered petal frill
    const radial = (angle: number, m: THREE.Mesh, rad: number) => {
      const g = new THREE.Group();
      g.rotation.z = angle;
      m.rotation.x = Math.PI / 2;
      m.position.y = -rad;
      g.add(m);
      this.frill.add(g);
      this.petals.push(m);
    };
    const layer = (n: number, len: number, width: number, inner: number, mid: number, tip: number, off: number, restA: number, atkA: number, rad: number) => {
      for (let i = 0; i < n; i++) {
        const k = 0.85 + r() * 0.3;
        const shape = { len: len * k, width, a0: 0, curl: 0, cup: 0.3, serr: 0.55, serrN: 4, tip: 1.6, baseW: 0.35, ribs: 0.04 };
        const color = (u: number, v: number, s: number, c: THREE.Color) => {
          c.set(inner).lerp(col(mid), smooth(0.1, 0.5, v)).lerp(col(tip), smooth(0.6, 1, v + Math.abs(u) * 0.2));
          c.multiplyScalar((s > 0 ? 1 : 0.7) * (0.8 + 0.4 * noise3(u * 12, v * 20, i)) * (1 + 0.5 * Math.exp(-u * u * 70)));
        };
        const g = morphPair(
          petalGeo({ ...shape, a0: restA + r() * 0.1, curl: 0.12 }, color, 0.09, 18, 34),
          petalGeo({ ...shape, a0: atkA - r() * 0.2, curl: -0.55, curlPow: 1.3 }, color, 0.09, 18, 34),
        );
        radial(((i + off) / n) * Math.PI * 2, mesh(g, M.petal), rad);
      }
    };
    layer(9, 1.45, 0.72, 0x5c0820, 0xc21848, 0xff4aa0, 0, 0.05, -0.25, 0.4);
    layer(8, 1.05, 0.55, 0x7a1010, 0xe8481c, 0xffa040, 0.5, 0.22, -0.55, 0.45);
    layer(7, 0.7, 0.3, 0x39520c, 0x74b81c, 0xd8f860, 0.25, 0.45, -0.95, 0.5);
    for (let i = 0; i < 4; i++) {
      const s = i < 2 ? -1 : 1, up = i % 2 ? 1 : 0.35;
      const w = mesh(staticTube(curvePath([V(s * 0.45, up * 0.4, 0.3), V(s * 1.2, up * 1.1, 0.2), V(s * 1.7, up * 1.2, -0.5), V(s * 1.6, up * 0.7, -1.1)]), 40, 8, (t) => 0.05 * (1 - t) + 0.006, grad(0x3a6a10, 0xa8e040)), M.leaf);
      this.upper.add(w);
    }

    // --- grasping tongue with forked barbed tip
    this.tongue = vine(90, 14, (t, a) => lerp(0.17, 0.055, t) * (1 - 0.3 * Math.abs(Math.sin(a))), grad(0x6a0820, 0xc01848, 0xff5a80), M.slime, 8);
    const fork = spikeGeo(0.42, 0.085, 0.8, 0xc01848, 0xff90a8, 14, 10);
    for (const s of [-1, 1]) {
      const m = mesh(fork, M.slime);
      orient(V(), V(s * 0.6, 0, 1), 1, V(-s, 0, 0)).decompose(m.position, m.quaternion, m.scale);
      this.tongueTip.add(m);
    }
    this.group.add(this.tongue.mesh, this.tongueTip);
    this.pose(0, this.demoTarget, 0);
  }

  pose(a: number, target: THREE.Vector3, time: number) {
    const e = smooth(0.02, 0.72, a);
    const root = V(0, -1.9, -0.9);
    const flat = target.clone().setY(0);
    const dist = flat.length();
    flat.normalize();
    const headEnd = flat.clone().multiplyScalar(Math.max(0.8, dist - 2.9)).setY(Math.max(2.1, target.y + 1.1));
    const headDir = target.clone().sub(headEnd).normalize();
    const restHead = V(0, -1.1, 0);
    const end = restHead.clone().lerp(headEnd, e);
    const up = V(0, 1, 0);
    const dir = up.clone().lerp(headDir, smooth(0.25, 0.85, a)).normalize();
    const rootNow = V(0, -1.9, 0).lerp(root, e);
    const c1 = rootNow.clone().add(V(0, 1.2 + 4.4 * e, -1.3 * e));
    const c2 = end.clone().addScaledVector(dir, -(0.4 + 2.2 * e)).add(V(0, 1.1 * e, 0));
    const side = V(flat.z, 0, -flat.x);
    this.body.set((t, o) => {
      bezier(rootNow, c1, c2, end, t, o);
      return o.addScaledVector(side, Math.sin(t * 6.5 - time * (1.5 + 6 * Math.sin(Math.PI * a))) * Math.sin(Math.PI * t) * 0.55 * e);
    });
    this.body.mesh.visible = this.scales.mesh.visible = a > 0.015;
    this.scales.update(this.body.tube);
    const T = this.body.tube;
    const p = V(), n = V(), tan = V(), m4 = new THREE.Matrix4();
    this.fins.forEach((f, i) => {
      const t = 0.08 + (i / this.fins.length) * 0.86;
      const k = Math.round(t * T.S);
      // dorsal line = the side of the body facing away from the prey
      const want = V(0, 0.6, 0).addScaledVector(flat, -1).normalize();
      const ang = Math.atan2(want.dot(T.B[k]), want.dot(T.N[k]));
      T.frame(t, ang, p, n, tan);
      p.addScaledVector(n, -0.03);
      orient(p, n, (0.6 + 0.6 * Math.sin(t * Math.PI)) * (i % 2 ? 0.7 : 1), tan, m4).decompose(f.position, f.quaternion, f.scale);
      f.visible = a > 0.015;
    });

    // tail loop breaking the surface behind
    const te = smooth(0.2, 0.9, a);
    this.tail.mesh.visible = te > 0.01;
    this.tail.set((t, o) => {
      bezier(V(-2.2, -1, -1.4), V(-4.2, 4.2 * te, -0.8), V(-1.0, 4.6 * te - 0.6, 0.6), V(-1.6 + flat.x * 1.6, -1 + 2.2 * te, 1.6), t * (0.35 + 0.65 * te), o);
      return o.addScaledVector(side, Math.sin(t * 9 - time * 3) * 0.18 * t);
    });

    this.tailSpikes.mesh.visible = te > 0.01;
    this.tailSpikes.update(this.tail.tube);

    this.head.position.copy(end);
    faceDir(this.head, dir, V(0, 0, -1).lerp(V(0, 1, 0), smooth(0.25, 0.85, a)).normalize());
    const open = smooth(0.18, 0.55, a);
    this.petals.forEach((m) => (m.morphTargetInfluences![0] = open));
    this.frill.position.z = lerp(1.16, 0.12, smooth(0.05, 0.6, a));
    this.frill.scale.setScalar(lerp(0.72, 1.12, open));
    this.jawGroup.scale.setScalar(lerp(0.35, 1.12, smooth(0.02, 0.5, a)));
    this.jawGroup.visible = a > 0.01;
    const gape = lerp(0.02, 0.62 + Math.sin(time * 6) * 0.06, smooth(0.35, 0.7, a));
    this.upper.rotation.x = -gape;
    this.lower.rotation.x = -gape * 0.85;

    const te2 = smooth(0.62, 1, a);
    this.tongue.mesh.visible = this.tongueTip.visible = te2 > 0.01;
    if (te2 > 0.01) {
      const mouth = end.clone().addScaledVector(dir, 0.3);
      const path = reachPath(mouth, dir.clone().multiplyScalar(2).add(V(0, -0.9, 0)), target, 0.42, 1.35);
      const tmp = V();
      this.tongue.set((t, o) => {
        path(t * te2, tmp);
        return o.copy(tmp).addScaledVector(side, Math.sin(t * 12 - time * 10) * 0.18 * Math.sin(Math.PI * t) * clamp(1.2 - a));
      });
      const tt = this.tongue.tube;
      this.tongueTip.position.copy(tt.pts[tt.S]);
      faceDir(this.tongueTip, tt.pts[tt.S].clone().sub(tt.pts[tt.S - 3]));
    }
    this.burst.set(a);
    this.tailBurst.set(te);
  }

  closeUp(a: number): CloseUp {
    if (a < 0.5) return { target: V(0, 0.15, 0), radius: 1.5, dir: V(0.3, 1, 0.9) };
    const flat = this.demoTarget.clone().setY(0);
    const d = flat.length();
    flat.normalize();
    return { target: flat.multiplyScalar(d - 2.3).setY(2.15), radius: 1.75, dir: V(0.9, 0.12, 0.65) };
  }
}
