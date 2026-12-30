import * as THREE from "three";
import { V, col, lerp, smooth, rng, petalFn, petalGeo, morphPair, spikeGeo, merge, placed, staticTube, blob, curvePath, bezier, PetalShape, noise3 } from "../geo";
import { M, mesh } from "../materials";
import { Predator, vine, Vine, grad, trapHead, faceDir, beads, rosette, RootSnakes, morphPath, reachPath, CloseUp } from "../parts";

export class Snapper extends Predator {
  id = "snapper";
  name = "Multi-Stamen Snapper";
  latin = "Dionaea polystamina";
  note = "Six whip stamens, each ending in a living flytrap jaw.";
  accent = "#ff4b6e";
  sense = 6;
  reach = 6.5;

  head = new THREE.Group();
  petals: THREE.Mesh[] = [];
  stamens: { v: Vine; h: ReturnType<typeof trapHead>; ang: number; h0: number }[] = [];
  snakes: RootSnakes;
  H = 1.85;

  constructor() {
    super();
    this.mouth = V(0, 2.4, 0.4);
    const r = rng(101);
    // --- twisted woody root base
    const woody = grad(0x2a1f17, 0x4a3a2a, 0x54432f, 0x3b2e22);
    for (let i = 0; i < 7; i++) {
      const th0 = (i / 7) * Math.PI * 2;
      const spread = 1.1 + r() * 0.6;
      const path = (t: number, o: THREE.Vector3) => {
        const th = th0 + smooth(0.12, 1, t) * 4.6 + Math.sin(t * 9 + i) * 0.12;
        const rad = lerp(spread, 0.19, smooth(0, 0.42, t)) + Math.sin(t * Math.PI * 2.2) * 0.07 * t + smooth(0.85, 1, t) * 0.12;
        return o.set(Math.cos(th) * rad, -0.12 + Math.pow(smooth(0.06, 1, t), 1.15) * (this.H + 0.05), Math.sin(th) * rad);
      };
      const rr = (t: number, a: number) => (0.04 + 0.19 * smooth(0, 0.4, t) - 0.06 * t) * (1 + 0.22 * Math.sin(a * 5 + t * 30 + i) + 0.3 * (noise3(t * 14, a, i) - 0.5));
      this.group.add(mesh(staticTube(path, 90, 14, rr, woody, 3), M.bark));
      // rootlets
      for (let k = 0; k < 3; k++) {
        const p = path(0.05 + k * 0.08, V());
        const d = V(p.x, 0, p.z).normalize().applyAxisAngle(V(0, 1, 0), (r() - 0.5) * 2);
        this.group.add(mesh(staticTube(curvePath([p, p.clone().addScaledVector(d, 0.35).setY(0.09), p.clone().addScaledVector(d, 0.75).setY(-0.1)]), 14, 7, (t) => 0.04 * (1 - t) + 0.004, woody), M.bark));
      }
    }
    const moss: THREE.BufferGeometry[] = [];
    const clump = blob(0.022, 5, 0.8, 3, (_p, n, c) => c.set(0x3f7a2a).multiplyScalar(0.5 + n));
    for (let i = 0; i < 55; i++) {
      const a = 1.2 + (r() - 0.5) * 2.4 + (i % 2) * 3, y = 0.3 + r() * 1.0;
      moss.push(clump.clone().translate(Math.cos(a) * (0.33 + 0.04 * r()), y, Math.sin(a) * (0.33 + 0.04 * r())));
    }
    clump.dispose();
    this.group.add(mesh(merge(moss), M.foliage), rosette(11, 0.95, 0.34, 0x1d4420, 0x5b8c35, 7));

    // --- receptacle
    this.head.position.y = this.H;
    this.group.add(this.head);
    const cup = mesh(blob(0.36, 16, 0.25, 4, (p, n, c) => c.set(p.y > 0.05 ? 0xb3560f : 0x41522a).multiplyScalar(0.6 + n * 0.7)), M.flesh);
    cup.scale.y = 0.62;
    this.head.add(cup);

    // --- serrated white-to-pink curling petals with marginal fangs
    const white = col(0xeee6d8), pink = col(0xd65aa6), purple = col(0x7b2f78), orange = col(0xd8741a), back = col(0x9a8c92);
    for (let i = 0; i < 6; i++) {
      const base: PetalShape = { len: 1.6 + (i % 2) * 0.12, width: 1.12, a0: 0, curl: 0, cup: 0.3, ruffle: 0.035, serr: 0.2, serrN: 9, tip: 1.0, baseW: 0.3, offset: 0.2 };
      const closed: PetalShape = { ...base, a0: 1.12, curl: 0.75, cup: 0.42, offset: 0.18 };
      const open: PetalShape = { ...base, a0: -0.08, curl: 1.5, curlPow: 2.1, cup: 0.38 };
      const color = (u: number, v: number, s: number, c: THREE.Color) => {
        c.copy(white);
        c.lerp(pink, smooth(0.55, 0.92, v + Math.abs(u) * 0.12 + noise3(u * 14, v * 6, i) * 0.14));
        c.lerp(purple, smooth(0.86, 1.02, v + noise3(u * 9, v * 9, i + 3) * 0.1));
        const speck = noise3(u * 22 + i, v * 38, 1);
        if (s > 0) c.lerp(orange, (1 - smooth(0.08, 0.44, v + Math.abs(u) * 0.3)) * (speck > 0.45 ? 1 : 0.45));
        else c.lerp(back, 0.55 * (1 - v) + (Math.abs(Math.sin(u * 14)) > 0.9 ? 0.3 : 0));
      };
      const g = morphPair(petalGeo(closed, color, 0.085, 28, 56), petalGeo(open, color, 0.085, 28, 56));
      const teeth = (shape: PetalShape) => {
        const fn = petalFn(shape);
        const tooth = spikeGeo(0.19, 0.028, 0.3, 0x8a3f72, 0xf6d6ea, 6, 6);
        const list: THREE.BufferGeometry[] = [];
        for (let k = 0; k < 11; k++)
          for (const u of [-0.98, 0.98]) {
            const v = 0.36 + k * 0.056;
            const p = fn(u, v, V());
            const out = p.clone().sub(fn(u * 0.75, v - 0.05, V())).normalize();
            const up = fn(u * 0.9, v, V()).sub(fn(u * 0.9, v - 0.06, V())).normalize();
            list.push(placed(tooth, p, out.add(up.multiplyScalar(0.5)).add(V(0, 0.45, 0)), 0.6 + 0.6 * Math.sin((k / 11) * Math.PI)));
          }
        tooth.dispose();
        return merge(list);
      };
      const petal = mesh(g, M.petal);
      const fangs = mesh(morphPair(teeth(closed), teeth(open)), M.tooth);
      const holder = new THREE.Group();
      holder.rotation.y = (i / 6) * Math.PI * 2 + 0.52;
      holder.add(petal, fangs);
      this.head.add(holder);
      this.petals.push(petal, fangs);
    }
    // green sepals wrap the bud so it reads as an ordinary lily until it opens
    for (let i = 0; i < 5; i++) {
      const shape: PetalShape = { len: 1.05, width: 0.55, a0: 0, curl: 0, cup: 0.45, tip: 1.5, baseW: 0.5 };
      const color = (u: number, v: number, _s: number, c: THREE.Color) => void c.set(0x2e5220).lerp(col(0x86a444), v).multiplyScalar(1 + 0.5 * Math.exp(-u * u * 70));
      const sepal = mesh(morphPair(
        petalGeo({ ...shape, a0: 0.62, curl: 1.25, curlPow: 1.1, offset: 0.24 }, color, 0.05),
        petalGeo({ ...shape, a0: -0.55, curl: -0.6, offset: 0.2 }, color, 0.05),
      ), M.leaf);
      const holder = new THREE.Group();
      holder.rotation.y = (i / 5) * Math.PI * 2;
      holder.position.y = -0.08;
      holder.add(sepal);
      this.head.add(holder);
      this.petals.push(sepal);
    }
    // --- orange anther carpet
    const pts: THREE.Vector3[] = [], pts2: THREE.Vector3[] = [];
    for (let i = 0; i < 420; i++) {
      const rr = 0.45 * Math.sqrt((i + 0.5) / 420), a = i * 2.39996;
      const p = V(Math.cos(a) * rr, 0.2 + 0.14 * (1 - (rr / 0.45) ** 2) + r() * 0.05 - (rr > 0.33 ? 0.05 : 0), Math.sin(a) * rr);
      (i % 3 ? pts : pts2).push(p);
    }
    this.head.add(beads(pts, 0.022, 0xe8820f, M.flesh, 2.6), beads(pts2, 0.026, 0xffc52e, M.flesh, 2));
    // short hooked filaments
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const d = V(Math.cos(a), 0, Math.sin(a));
      this.head.add(mesh(staticTube(curvePath([d.clone().multiplyScalar(0.12).setY(0.2), d.clone().multiplyScalar(0.2).setY(0.55), d.clone().multiplyScalar(0.34).setY(0.62), d.clone().multiplyScalar(0.42).setY(0.5)]), 24, 8, (t) => 0.035 - t * 0.012, grad(0x3a1420, 0x8a3848)), M.flesh));
    }
    // --- six long stamens with jaw heads
    for (let i = 0; i < 6; i++) {
      const v = vine(96, 10, (t) => lerp(0.052, 0.027, smooth(0, 0.5, t)) + smooth(0.93, 1, t) * 0.015, grad(0x2e1018, 0x5c1f2c, 0x8e2c3c, 0xb8324a), M.flesh, 8);
      const h = trapHead(0.4, 0x8e0f28, 0xf0233f, 0xff8f9c, 9);
      this.head.add(v.mesh, h.group);
      this.stamens.push({ v, h, ang: (i / 6) * Math.PI * 2, h0: 0.85 + r() * 0.35 });
    }
    this.snakes = new RootSnakes(3, grad(0x33271c, 0x55442f, 0x7a2c3c), M.bark, [V(-1.1, 0, 0.5), V(1.15, 0, 0.45), V(0.1, 0, 1.2)], 0x3a2a1a, 0.1);
    this.group.add(this.snakes.group);
    this.pose(0, this.demoTarget, 0);
  }

  pose(a: number, target: THREE.Vector3, time: number) {
    const open = lerp(0.04 + Math.sin(time * 0.8) * 0.02, 1, smooth(0, 0.35, a));
    this.petals.forEach((p) => (p.morphTargetInfluences![0] = open));
    const local = target.clone().sub(this.head.position);
    this.stamens.forEach((s, i) => {
      const d = V(Math.cos(s.ang), 0, Math.sin(s.ang));
      const root = d.clone().multiplyScalar(0.1).setY(0.2);
      const rest = (t: number, o: THREE.Vector3) => {
        const sw = s.ang + Math.sin(t * 3.4) * 0.9;
        const rad = 0.07 + Math.sin(t * Math.PI) * 0.17 + t * 0.06;
        return o.set(Math.cos(sw) * rad, 0.2 + t * s.h0 - t * t * t * 0.14, Math.sin(sw) * rad);
      };
      const grabs = i % 2 === 0;
      let attack;
      if (grabs) {
        const off = V(Math.cos(s.ang) * 0.3, 0.45 - (i % 3) * 0.3, Math.sin(s.ang) * 0.3);
        attack = reachPath(root, d.clone().multiplyScalar(1.4).setY(3.4 - i * 0.2), local.clone().add(off), 0, 0);
      } else {
        const toward = local.clone().setY(0).normalize();
        const end = d.clone().multiplyScalar(1.7).addScaledVector(toward, 1.5).setY(1.6 + (i % 3) * 0.35);
        attack = (t: number, o: THREE.Vector3) => bezier(root, root.clone().add(V(0, 1.8, 0)), end.clone().addScaledVector(d, 0.3).add(V(0, 1.1, 0)), end, t, o);
      }
      s.v.set(morphPath(rest, attack, a, time, i * 1.7, 0.3));
      const T = s.v.tube;
      const end = T.pts[T.S];
      const dir = end.clone().sub(T.pts[T.S - 3]);
      s.h.group.position.copy(end);
      faceDir(s.h.group, dir);
      s.h.group.scale.setScalar(lerp(0.6, 1.25, smooth(0.1, 0.7, a)));
      // gape while striking, clamp shut on contact
      const gape = smooth(0.05, 0.5, a) * (grabs ? 1 - smooth(0.9, 1, a) * 0.75 : 0.75 + 0.25 * Math.sin(time * 7 + i));
      s.h.setOpen(gape);
    });
    this.snakes.set(a, target, time);
  }

  closeUp(a: number): CloseUp {
    return a < 0.5
      ? { target: V(0, this.H + 0.6, 0), radius: 1.15, dir: V(0.55, 0.45, 1) }
      : { target: this.demoTarget.clone().add(V(0, 0.15, 0)), radius: 0.95, dir: V(1, 0.35, 0.35) };
  }
}
