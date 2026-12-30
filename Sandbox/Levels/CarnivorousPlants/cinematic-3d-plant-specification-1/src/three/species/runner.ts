import * as THREE from "three";
import { V, col, lerp, smooth, rng, petalFn, petalGeo, morphPair, spikeGeo, merge, placed, staticTube, blob, curvePath, noise3, clamp, PetalShape } from "../geo";
import { M, mesh, glowMat } from "../materials";
import { Predator, vine, Vine, grad, faceDir, morphPath, reachPath, RootSnakes, beads, CloseUp } from "../parts";

export class VineRunner extends Predator {
  id = "runner";
  name = "Barbed Vine-Runner";
  latin = "Rubus carnivorax";
  note = "Thorned root arches, a toothed blue-and-pink blossom, three whip tongues.";
  accent = "#7aa2ff";
  sense = 6.5;
  reach = 7.5;

  bloom = new THREE.Group();
  petals: THREE.Mesh[] = [];
  neck: Vine;
  neckThorns: THREE.Mesh[] = [];
  tongues: { v: Vine; tip: THREE.Group }[] = [];
  snakes: RootSnakes;

  constructor() {
    super();
    this.mouth = V(0, 1.8, 1.3);
    this.demoTarget = V(1.3, 1.0, 4.6);
    const r = rng(606);
    // --- arching thorny purple root-vines
    const purple = grad(0x3a1438, 0x6c2260, 0x9a3870, 0x8a3a62, 0x52602c);
    const thorn = spikeGeo(0.26, 0.05, 0.45, 0x5a1a52, 0xe0d890, 8, 7);
    const arches: [number, number, number, number, number, number][] = [
      [-3.0, 0.4, 1.0, -0.9, 1.5, 0.2],
      [-2.4, -1.2, 2.7, 0.3, 1.9, 0.19],
      [-1.2, 1.1, 2.9, -0.6, 1.1, 0.16],
      [-2.7, 1.3, 0.6, 1.0, 0.85, 0.13],
      [-0.4, -1.6, 3.0, 1.0, 1.35, 0.17],
      [-3.2, -0.6, -0.2, -0.3, 1.2, 0.15],
      [0.4, 0.2, 2.4, 1.6, 0.8, 0.12],
      [-1.8, -1.8, 1.4, -0.4, 2.3, 0.2],
      [0.1, -0.2, -2.0, 1.5, 1.0, 0.14],
    ];
    arches.forEach(([x0, z0, x1, z1, h, rad], i) => {
      const a = V(x0, -0.2, z0), b = V(x1, -0.25, z1);
      const path = curvePath([a, a.clone().lerp(b, 0.22).setY(h * 0.8), a.clone().lerp(b, 0.52).setY(h).add(V(r() - 0.5, 0, r() - 0.5)), a.clone().lerp(b, 0.8).setY(h * 0.68), b]);
      const radius = (t: number) => rad * (1 - 0.6 * t) + 0.015;
      this.group.add(mesh(staticTube(path, 90, 14, (t, ang) => radius(t) * (1 + 0.14 * Math.sin(ang * 6 + t * 12) + 0.08 * Math.sin(t * 60)), purple, 6), M.flesh));
      const list: THREE.BufferGeometry[] = [];
      for (let k = 0; k < 30; k++) {
        const t = 0.06 + (k / 30) * 0.88, p = path(t, V()), tan = path(t + 0.01, V()).sub(p).normalize();
        const d = V(r() - 0.5, r() - 0.2, r() - 0.5);
        d.addScaledVector(tan, -d.dot(tan)).normalize();
        list.push(placed(thorn, p.addScaledVector(d, radius(t) * 0.85), d, (0.55 + r() * 0.6) * (1 - t * 0.4), tan));
      }
      this.group.add(mesh(merge(list), i % 2 ? M.chitin : M.flesh));
    });
    // earth shards
    const shard = spikeGeo(1.3, 0.2, 0.15, 0x2c1824, 0x8a5a78, 8, 6);
    const shards: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 16; i++) {
      const a = r() * Math.PI * 2, rr = 1.2 + r() * 2;
      shards.push(placed(shard, V(Math.cos(a) * rr, -0.1, Math.sin(a) * rr * 0.6 - 0.2), V((r() - 0.5) * 0.8, 1, (r() - 0.5) * 0.8), 0.25 + r() * 0.6));
    }
    this.group.add(mesh(merge(shards), M.rock));

    this.neck = vine(90, 16, (t, a) => lerp(0.3, 0.15, t) * (1 + 0.1 * Math.sin(a * 5) + 0.06 * Math.sin(t * 55)), purple, M.flesh, 8);
    this.group.add(this.neck.mesh);
    for (let i = 0; i < 22; i++) {
      const m = mesh(thorn, M.chitin);
      this.neckThorns.push(m);
      this.group.add(m);
    }

    // --- blossom
    this.group.add(this.bloom);
    const radial = (angle: number, m: THREE.Mesh, z: number) => {
      const g = new THREE.Group();
      g.rotation.z = angle;
      m.rotation.x = Math.PI / 2;
      m.position.z = z;
      g.add(m);
      this.bloom.add(g);
      this.petals.push(m);
    };
    const morph = (s: PetalShape, rest: [number, number], open: [number, number], color: (u: number, v: number, side: number, c: THREE.Color) => void, thick = 0.07) => {
      const A = { ...s, a0: rest[0], curl: rest[1] }, B = { ...s, a0: open[0], curl: open[1], curlPow: 3 };
      return { A, B, geo: morphPair(petalGeo(A, color, thick, 26, 52), petalGeo(B, color, thick, 26, 52)) };
    };
    for (let i = 0; i < 6; i++) {
      const color = (u: number, v: number, s: number, c: THREE.Color) => {
        c.set(0x8a0c4c).lerp(col(0xf0307c), smooth(0.05, 0.45, v)).lerp(col(0xff8a98), Math.max(0, noise3(u * 6, v * 8, i) - 0.45) * 1.8);
        if (noise3(u * 16, v * 26, i + 2) > 0.74) c.lerp(col(0xffc0d0), 0.5);
        c.lerp(col(0x9a1060), smooth(0.7, 1, Math.abs(u)));
        if (s < 0) c.lerp(col(0x52602c), 0.55 * (1 - v));
      };
      const { geo } = morph({ len: i % 2 ? 2.0 : 1.75, width: 0.92, a0: 0, curl: 0, cup: 0.3, serr: 0.14, serrN: 13, tip: 1.3, baseW: 0.35, ribs: 0.025, twist: (i % 2 ? 0.4 : -0.3), sway: i % 2 ? 0.09 : -0.07 }, [1.2 + (i % 2) * 0.1, 0.55], [0.02 + (i % 3) * 0.1, i % 2 ? 1.25 : -1.0], color);
      radial((i / 6) * Math.PI * 2 + 0.3, mesh(geo, M.petal), -0.08 - (i % 2) * 0.04);
    }
    // bristled green bracts behind
    for (let i = 0; i < 9; i++) {
      const { geo } = morph({ len: 1.25, width: 0.34, a0: 0, curl: 0, cup: 0.35, serr: 0.6, serrN: 8, tip: 1.6 }, [1.05, 0.7], [-0.25, -0.5], (_u, v, _s, c) => void c.set(0x38481c).lerp(col(0xb0b848), v), 0.05);
      radial((i / 9) * Math.PI * 2, mesh(geo, M.leaf), -0.2);
    }
    // inner blue star, lined with teeth
    const toothG = spikeGeo(0.12, 0.028, 0.2, 0x8890c8, 0xffffff, 6, 6);
    const star = (n: number, len: number, width: number, z: number, off: number, rest: [number, number], open: [number, number]) => {
      for (let i = 0; i < n; i++) {
        const color = (u: number, v: number, s: number, c: THREE.Color) => {
          c.set(0x2a0a5a).lerp(col(0x6a50d0), smooth(0.05, 0.4, v)).lerp(col(0x50c8f0), smooth(0.45, 0.95, v));
          c.multiplyScalar((s > 0 ? 1 : 0.7) * (1 + 0.5 * Math.exp(-u * u * 60)));
        };
        const { A, B, geo } = morph({ len, width, a0: 0, curl: 0, cup: 0.35, serr: 0.45, serrN: 5, tip: 1.6, baseW: 0.5 }, rest, open, color);
        const m = mesh(geo, M.petal);
        const teeth = (s: PetalShape) => {
          const fn = petalFn(s), list: THREE.BufferGeometry[] = [];
          for (let k = 0; k < 4; k++)
            for (const u of [-0.7, 0.7]) list.push(placed(toothG, fn(u, 0.14 + k * 0.16, V()), V(-u * 0.5, 1, 0.3), 1.15 - k * 0.18));
          return merge(list);
        };
        const tm = mesh(morphPair(teeth(A), teeth(B)), M.tooth);
        const ang = ((i + off) / n) * Math.PI * 2;
        radial(ang, m, z);
        radial(ang, tm, z);
      }
    };
    star(7, 0.85, 0.46, 0.06, 0, [1.3, 0.4], [0.3, -0.35]);
    star(6, 0.5, 0.34, 0.14, 0.5, [1.35, 0.4], [0.75, -0.2]);
    const gullet = mesh(blob(0.24, 14, 0.25, 4, (_p, n, c) => c.set(0x12022a).lerp(col(0x5a1878), n * n)), M.slime);
    gullet.scale.z = 0.6;
    this.bloom.add(gullet);
    const ringT: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      ringT.push(placed(toothG, V(Math.cos(a) * 0.19, Math.sin(a) * 0.19, 0.12), V(-Math.cos(a), -Math.sin(a), 0.6), 1.3));
    }
    this.bloom.add(mesh(merge(ringT), M.tooth));
    // glowing cyan filaments
    const cyan = glowMat(0x30f0d0, 1.1);
    const tips: THREE.Vector3[] = [];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.6, d = V(Math.cos(a), Math.sin(a), 0);
      const tip = d.clone().multiplyScalar(1.05).setZ(0.55);
      this.bloom.add(mesh(staticTube(curvePath([V(0, 0, 0.1), d.clone().multiplyScalar(0.15).setZ(0.75), d.clone().multiplyScalar(0.6).add(V(-d.y * 0.25, d.x * 0.25, 0.9)), tip]), 40, 8, (t) => 0.02 - t * 0.009, grad(0x60a0ff, 0x90ffe0)), cyan, false));
      tips.push(tip);
    }
    this.bloom.add(beads(tips, 0.04, 0xc0fff0, cyan));

    // --- three whip tongues
    for (let i = 0; i < 3; i++) {
      const v = vine(130, 10, (t) => lerp(0.085, 0.034, smooth(0, 0.6, t)), grad(0x2a1050, 0x5a50b0, 0x8a70c8, 0xc04a90, 0xff4a8c), M.slime, 10);
      const tip = new THREE.Group();
      const paddle = petalGeo({ len: 0.52, width: 0.3, a0: 0.1, curl: -0.4, cup: 0.3, tip: 0.6, baseW: 0.3 }, (u, vv, s, c) => void c.set(0xf0307c).lerp(col(0xff8ab0), vv * (1 - Math.abs(u))).multiplyScalar(s > 0 ? 1 : 0.7), 0.1, 14, 22);
      tip.add(mesh(paddle, M.slime));
      const hook: THREE.BufferGeometry[] = [];
      for (let k = 0; k < 8; k++) hook.push(placed(toothG, V((k % 2 ? 1 : -1) * 0.09, 0.04, 0.12 + k * 0.045), V((k % 2 ? 1 : -1) * 0.4, 1, -0.5), 0.8));
      tip.add(mesh(merge(hook), M.tooth));
      for (let k = 0; k < 3; k++) {
        const d = mesh(blob(0.025, 8, 0.1, 2, (_p, _n, c) => c.set(0xff5a98)), M.slime, false);
        d.position.set((k - 1) * 0.07, -0.09 - k * 0.02, 0.2 + k * 0.08);
        d.scale.y = 2.2;
        tip.add(d);
      }
      this.group.add(v.mesh, tip);
      this.tongues.push({ v, tip });
    }
    this.snakes = new RootSnakes(3, purple, M.flesh, [V(-1.4, 0, 0.9), V(1.6, 0, 0.7), V(0.3, 0, 1.3)], 0x5a1a52, 0.12);
    this.group.add(this.snakes.group);
    this.pose(0, this.demoTarget, 0);
  }

  pose(a: number, target: THREE.Vector3, time: number) {
    const open = lerp(0.14 + Math.sin(time * 0.75) * 0.03, 1, smooth(0, 0.45, a));
    this.petals.forEach((p) => (p.morphTargetInfluences![0] = open));
    const rest = V(-1.15, 1.65, 0.15);
    const flat = target.clone().setY(0).normalize();
    const lunge = flat.clone().multiplyScalar(1.1).setY(3.0);
    const head = rest.clone().lerp(lunge, smooth(0.08, 0.75, a));
    head.y += Math.sin(Math.PI * a) * 0.5 + Math.sin(time * 1.4) * 0.05;
    const dir = V(-0.15, 0.7, 0.6).lerp(target.clone().sub(head).normalize(), smooth(0.2, 0.8, a)).normalize();
    this.bloom.position.copy(head);
    faceDir(this.bloom, dir);
    this.bloom.updateMatrix();
    const root = V(0.4, -0.3, -0.5);
    const c1 = V(1.0, 2.2, -0.9), c2 = head.clone().addScaledVector(dir, -1.3).add(V(0, 0.2, 0));
    this.neck.set((t, o) => {
      const m = 1 - t;
      o.set(0, 0, 0).addScaledVector(root, m * m * m).addScaledVector(c1, 3 * m * m * t).addScaledVector(c2, 3 * m * t * t).addScaledVector(head, t * t * t);
      o.x += Math.sin(t * 7 - time * 3) * 0.12 * Math.sin(Math.PI * t) * (0.3 + a);
      return o;
    });
    const p = V(), n = V(), tan = V(), up = V(0, 1, 0);
    this.neckThorns.forEach((m, i) => {
      this.neck.tube.frame(0.08 + i * 0.038, i * 2.39996, p, n, tan);
      m.position.copy(p).addScaledVector(n, -0.02);
      m.quaternion.setFromUnitVectors(up, n);
    });

    this.tongues.forEach((tg, i) => {
      const start = V((i - 1) * 0.08, -0.02, 0.18).applyMatrix4(this.bloom.matrix);
      // rest: lazy loops draped over the arches, like another vine
      const loops = [
        [V(0.3, 1.0, 1.1), V(1.5, 1.7, 0.7), V(2.3, 1.1, 0.2), V(2.9, 0.12, 0.7)],
        [V(-2.4, 0.9, 1.0), V(-1.5, 0.25, 1.7), V(0.3, 0.5, 1.6), V(1.5, 0.08, 2.0)],
        [V(-0.6, 2.2, -0.8), V(0.9, 1.4, -1.4), V(2.2, 0.9, -0.9), V(2.7, 0.1, -0.6)],
      ][i];
      const restPath = curvePath([start, ...loops]);
      const lift = [V(2.6, 1.6, 0.6), V(-2.6, 0.7, 1), V(0.3, 2.6, 0.4)][i];
      const attack = reachPath(start, lift, target.clone().add(V(0, [0.3, -0.15, 0.6][i], 0)), 0.38 + i * 0.07, 1.25, i * 2.1);
      tg.v.set(morphPath(restPath, attack, a, time, i * 2.4, 0.4));
      const T = tg.v.tube;
      tg.tip.position.copy(T.pts[T.S]);
      faceDir(tg.tip, T.pts[T.S].clone().sub(T.pts[T.S - 4]));
      tg.tip.scale.setScalar(clamp(0.7 + a * 0.4));
    });
    this.snakes.set(a, target, time);
  }

  closeUp(a: number): CloseUp {
    if (a < 0.5) return { target: V(-1.15, 1.75, 0.3), radius: 1.2, dir: V(0.3, 0.55, 1) };
    const flat = this.demoTarget.clone().setY(0).normalize();
    return { target: flat.multiplyScalar(1.1).setY(3.0), radius: 1.55, dir: V(1, 0.1, 0.7) };
  }
}
