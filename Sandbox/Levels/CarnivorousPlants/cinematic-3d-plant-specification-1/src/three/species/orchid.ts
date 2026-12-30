import * as THREE from "three";
import { V, col, lerp, smooth, rng, petalFn, petalGeo, morphPair, spikeGeo, merge, placed, staticTube, blob, curvePath, noise3, clamp, PetalShape, surfaceNormal } from "../geo";
import { M, mesh } from "../materials";
import { Predator, vine, Vine, grad, faceDir, rosette, morphPath, reachPath, RootSnakes, beads, CloseUp } from "../parts";

export class SnapOrchid extends Predator {
  id = "orchid";
  name = "Thorned Snapdragon Orchid";
  latin = "Antirrhinum draconis";
  note = "Translucent bloom, curling pollen whips, armoured spiked pod.";
  accent = "#f7a8ff";
  sense = 5.5;
  reach = 6.5;

  bloom = new THREE.Group();
  petals: THREE.Mesh[] = [];
  pod: THREE.Mesh[] = [];
  filaments: { v: Vine; tip: THREE.Mesh; d: THREE.Vector3 }[] = [];
  snakes: RootSnakes;
  H = 2.6;

  constructor() {
    super();
    this.mouth = V(0, 1.1, 1.0);
    this.demoTarget = V(1.1, 1.3, 4.0);
    const r = rng(505);
    const thorn = spikeGeo(0.2, 0.038, 0.35, 0x3a1c22, 0xe8d0b8, 8, 7);
    const stemC = grad(0x241a16, 0x3c2c28, 0x4a5228, 0x6a7a34);
    const thorny = (pts: THREE.Vector3[], r0: number, r1: number, n: number) => {
      const path = curvePath(pts);
      this.group.add(mesh(staticTube(path, 60, 12, (t, a) => lerp(r0, r1, t) * (1 + 0.1 * Math.sin(a * 5 + t * 20)), stemC, 5), M.bark));
      const list: THREE.BufferGeometry[] = [];
      for (let i = 0; i < n; i++) {
        const t = (i + r()) / n, p = path(t, V());
        const d = V(r() - 0.5, (r() - 0.3) * 0.6, r() - 0.5).normalize();
        list.push(placed(thorn, p.addScaledVector(d, lerp(r0, r1, t) * 0.8), d, 0.6 + r() * 0.7));
      }
      this.group.add(mesh(merge(list), M.chitin));
      return path;
    };
    thorny([V(0.1, -0.2, -0.1), V(-0.3, 0.35, -0.15), V(0.05, 0.9, -0.45), V(0.2, 1.7, -0.6), V(0, this.H, -0.35)], 0.17, 0.09, 34);
    const branches = [
      thorny([V(-0.2, 0.4, -0.15), V(-0.9, 1.0, 0.1), V(-1.5, 1.3, 0.3), V(-2.0, 1.8, 0.2)], 0.075, 0.02, 14),
      thorny([V(0.12, 1.0, -0.5), V(0.9, 1.4, -0.3), V(1.5, 2.0, -0.2), V(1.7, 2.7, -0.3)], 0.06, 0.015, 12),
      thorny([V(0.1, -0.1, -0.2), V(0.8, 0.45, -0.5), V(1.6, 0.6, -0.3), V(2.0, 0.1, 0)], 0.09, 0.02, 14),
    ];
    // serrated leaves along the branches
    const leafColor = (u: number, v: number, s: number, c: THREE.Color) => {
      c.set(0x2c5a22).lerp(col(0xa8c860), v * v + noise3(u * 4, v * 6, 2) * 0.25);
      c.multiplyScalar((s > 0 ? 1 : 0.7) * (1 + 0.6 * Math.exp(-u * u * 90) + (Math.abs(Math.sin((v - Math.abs(u) * 0.22) * 34)) < 0.14 ? 0.3 : 0)));
    };
    const leaf = petalGeo({ len: 0.85, width: 0.4, a0: 0.35, curl: -0.9, cup: 0.25, serr: 0.35, serrN: 11, tip: 1.4, baseW: 0.12 }, leafColor, 0.032, 16, 40);
    branches.forEach((path, b) => {
      for (let i = 0; i < 5; i++) {
        const m = mesh(leaf, M.leaf);
        path(0.3 + i * 0.17, m.position);
        m.rotation.set(0, (i % 2 ? 1.6 : -1.4) + b * 1.3 + r(), (r() - 0.5) * 0.6);
        m.scale.setScalar(1.05 - i * 0.1);
        this.group.add(m);
      }
    });
    this.group.add(rosette(8, 0.8, 0.3, 0x1e3a1e, 0x6a8a44, 51, 0.35, 0.6, -0.9));

    // --- dark armoured spiked pod (4 jaw valves)
    const podPos = V(0, 0.9, 0.12);
    for (let i = 0; i < 4; i++) {
      const base: PetalShape = { len: 1.35, width: 1.02, a0: 0.12, curl: 2.55, curlPow: 1, cup: 0.4, tip: 0.9, baseW: 0.3, ribs: 0.04, serr: 0.12, serrN: 9 };
      const open: PetalShape = { ...base, a0: -0.05, curl: 1.45 };
      const color = (u: number, v: number, s: number, c: THREE.Color) => {
        if (s < 0) {
          c.set(0x2a171c).lerp(col(0x6a4a44), noise3(u * 8, v * 12, i));
          if (Math.abs(Math.sin(u * 9)) > 0.93) c.set(0x8a7060);
        } else c.set(0xb01830).lerp(col(0x3a0410), 1 - v);
      };
      const armour = (shape: PetalShape) => {
        const fn = petalFn(shape);
        const list: THREE.BufferGeometry[] = [];
        const spike = spikeGeo(0.3, 0.048, 0.2, 0x2a151a, 0xd8c0a0, 7, 7);
        for (let k = 0; k < 5; k++)
          for (const u of [-0.62, 0, 0.62]) {
            const v = 0.16 + k * 0.16 + (u ? 0.07 : 0);
            const p = fn(u, v, V());
            list.push(placed(spike, p, surfaceNormal(fn, u, v).negate(), 1.1 - k * 0.1));
          }
        for (let k = 0; k < 8; k++)
          for (const u of [-0.95, 0.95]) {
            const v = 0.4 + k * 0.072;
            const p = fn(u, v, V());
            list.push(placed(spike, p, surfaceNormal(fn, u, v).multiplyScalar(0.6).add(p.clone().sub(fn(u * 0.7, v, V())).normalize()), 0.42));
          }
        spike.dispose();
        return merge(list);
      };
      const holder = new THREE.Group();
      holder.position.copy(podPos);
      holder.rotation.y = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const shell = mesh(morphPair(petalGeo(base, color, 0.13, 24, 40), petalGeo(open, color, 0.13, 24, 40)), M.chitin);
      const sp = mesh(morphPair(armour(base), armour(open)), M.tooth);
      holder.add(shell, sp);
      this.group.add(holder);
      this.pod.push(shell, sp);
    }
    const core = mesh(blob(0.2, 14, 0.5, 4, (_p, n, c) => c.set(0x6a0818).lerp(col(0xff5060), n * n)), M.slime);
    core.position.copy(podPos).add(V(0, 0.18, 0));
    this.group.add(core);

    // --- translucent orchid bloom
    this.bloom.position.set(0, this.H, 0);
    this.group.add(this.bloom);
    const add = (angle: number, shape: PetalShape, restA: [number, number], openA: [number, number], color: (u: number, v: number, s: number, c: THREE.Color) => void, dew = 0, z = 0) => {
      const closed = { ...shape, a0: restA[0], curl: restA[1] };
      const open = { ...shape, a0: openA[0], curl: openA[1] };
      const holder = new THREE.Group();
      holder.rotation.z = angle - Math.PI * 1.5;
      const inner = new THREE.Group();
      inner.rotation.x = Math.PI / 2;
      inner.position.z = z;
      const m = mesh(morphPair(petalGeo(closed, color, 0.045, 30, 48), petalGeo(open, color, 0.045, 30, 48)), M.orchid);
      inner.add(m);
      this.petals.push(m);
      if (dew) {
        const drops = (s: PetalShape) => {
          const fn = petalFn(s), rr = rng(Math.floor(angle * 100) + 7);
          const list: THREE.BufferGeometry[] = [];
          for (let i = 0; i < dew; i++) {
            const u = rr() * 1.4 - 0.7, v = 0.2 + rr() * 0.7, size = 0.016 + rr() * rr() * 0.035;
            const g = new THREE.SphereGeometry(size, 10, 8);
            const p = fn(u, v, V()).addScaledVector(surfaceNormal(fn, u, v), 0.02 + size * 0.6);
            list.push(g.translate(p.x, p.y, p.z));
          }
          return merge(list);
        };
        const d = mesh(morphPair(drops(closed), drops(open)), M.dew, false);
        inner.add(d);
        this.petals.push(d);
      }
      holder.add(inner);
      this.bloom.add(holder);
    };
    const white = col(0xf8eef4), rose = col(0xc8347a), lilac = col(0xc0a0e0);
    const orchidC = (seed: number) => (u: number, v: number, s: number, c: THREE.Color) => {
      c.copy(white).lerp(lilac, noise3(u * 3, v * 4, seed) * 0.5);
      const edge = smooth(0.55, 1, Math.abs(u) + noise3(u * 9, v * 11, seed) * 0.25) + smooth(0.78, 1, v);
      c.lerp(rose, clamp(edge + (1 - smooth(0.1, 0.45, v))));
      if (Math.abs(Math.sin(u * 16 + Math.sin(v * 5))) < 0.14) c.lerp(rose, 0.5 * (1 - v));
      if (s < 0) c.lerp(rose, 0.18);
    };
    const big: PetalShape = { len: 1.55, width: 1.3, a0: 0, curl: 0, cup: 0.22, ruffle: 0.045, ruffleN: 11, tip: 0.55, baseW: 0.15 };
    add(1.95, big, [1.05, 0.75], [0.35, -0.55], orchidC(1), 22, -0.1);
    add(0.65, { ...big, len: 1.35, width: 1.1 }, [1.1, 0.7], [0.4, -0.45], orchidC(2), 14, -0.14);
    add(3.35, { ...big, len: 1.45, width: 1.05 }, [1.05, 0.8], [0.3, -0.5], orchidC(3), 14, -0.06);
    const ribbon: PetalShape = { len: 1.75, width: 0.3, a0: 0, curl: 0, cup: 0.45, tip: 1.6, baseW: 0.5, twist: 1.6, sway: 0.18 };
    const ribC = (u: number, v: number, _s: number, c: THREE.Color) => void c.copy(white).lerp(rose, clamp(Math.abs(u) * 0.8 + smooth(0.6, 1, v) + (1 - v * 4)));
    add(-0.05, ribbon, [1.25, 0.9], [0.55, -2.4], ribC, 0, 0.03);
    add(4.35, { ...ribbon, len: 2.2, sway: -0.2 }, [1.2, 1], [0.15, 1.9], ribC, 6, 0);
    add(5.35, { ...ribbon, len: 1.9, twist: -1.4 }, [1.2, 1.2], [0.5, 2.1], ribC, 0, 0.02);
    // speckled lip + column
    add(4.75, { len: 0.8, width: 0.62, a0: 0, curl: 0, cup: 0.6, ruffle: 0.12, ruffleN: 24, tip: 0.6, baseW: 0.3 }, [1.0, 0.8], [0.7, -0.9], (u, v, _s, c) => {
      c.set(0xf0b8e0).lerp(col(0x8a20a0), smooth(0.2, 0.9, v));
      if (noise3(u * 14, v * 20, 4) > 0.62) c.set(0x4a0868);
    }, 0, 0.14);
    this.bloom.add(mesh(staticTube(curvePath([V(0, 0, 0), V(0, 0.12, 0.35), V(0, 0.02, 0.6), V(0, -0.12, 0.66)]), 30, 16, (t) => 0.11 + 0.05 * Math.sin(t * Math.PI) - 0.08 * smooth(0.85, 1, t), grad(0xf0d8e0, 0xb060c8, 0x6a1880)), M.slime));
    const an: THREE.Vector3[] = [];
    const fil: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 26; i++) {
      const a = i * 2.39996, d = V(Math.cos(a), Math.sin(a), 0);
      const tip = d.clone().multiplyScalar(0.25 + r() * 0.2).setZ(0.3 + r() * 0.2);
      fil.push(staticTube(curvePath([V(0, 0, 0.05), d.clone().multiplyScalar(0.12).setZ(0.3), tip]), 10, 6, () => 0.011, grad(0xd88a20, 0xffd870)));
      an.push(tip);
    }
    this.bloom.add(mesh(merge(fil), M.flesh), beads(an, 0.022, 0xe8901c, M.honey, 2));

    // --- curling extendable pollen filaments
    const tipG = blob(0.075, 10, 0.5, 3.5, (_p, n, c) => c.set(0x8a1080).lerp(col(0xff9ae0), n));
    for (let i = 0; i < 9; i++) {
      const th = (i / 9) * Math.PI * 2 + 0.2;
      const v = vine(110, 8, (t) => lerp(0.038, 0.011, t), grad(0xf8d8e8, 0xc04898, 0x7a1870), M.flesh, 6);
      const tip = mesh(tipG, M.slime);
      this.group.add(v.mesh, tip);
      this.filaments.push({ v, tip, d: V(Math.cos(th), Math.sin(th), 0) });
    }
    this.snakes = new RootSnakes(2, grad(0x241a16, 0x4a5228, 0xc04898), M.bark, [V(-0.9, 0, 0.7), V(0.95, 0, 0.6)], 0x3a1c22, 0.09);
    this.group.add(this.snakes.group);
    this.pose(0, this.demoTarget, 0);
  }

  pose(a: number, target: THREE.Vector3, time: number) {
    const open = lerp(0.66 + Math.sin(time * 0.6) * 0.04, 1, smooth(0, 0.35, a));
    this.petals.forEach((p) => (p.morphTargetInfluences![0] = open));
    this.pod.forEach((p) => (p.morphTargetInfluences![0] = smooth(0.05, 0.55, a)));
    const center = V(0, this.H, 0.05);
    const dir = V(0.05, 0.2, 1).lerp(target.clone().sub(center).normalize(), smooth(0.1, 0.6, a) * 0.6).normalize();
    this.bloom.position.copy(center).addScaledVector(dir, smooth(0.1, 0.8, a) * 0.7);
    faceDir(this.bloom, dir);
    this.bloom.updateMatrix();
    this.filaments.forEach((f, i) => {
      const root = V(f.d.x * 0.1, f.d.y * 0.1, 0.35).applyMatrix4(this.bloom.matrix);
      const L = 0.75 + (i % 3) * 0.22;
      // rest: springy curls with a spiral tip
      const rest = (t: number, o: THREE.Vector3) => {
        const s = Math.min(t / 0.62, 1);
        const rad = 0.1 + s * L * 0.75, z = 0.35 + Math.sin(s * 2) * 0.55;
        o.set(f.d.x * rad, f.d.y * rad + s * s * 0.18, z);
        if (t > 0.62) {
          const k = (t - 0.62) / 0.38, th = k * 7.5, rr = 0.17 * (1 - k * 0.75);
          o.x += f.d.x * Math.sin(th) * rr;
          o.y += f.d.y * Math.sin(th) * rr + (1 - Math.cos(th)) * rr;
          o.z += (1 - Math.cos(th)) * rr * 0.3;
        }
        return o.applyMatrix4(this.bloom.matrix);
      };
      const lift = f.d.clone().multiplyScalar(2).add(V(0, 0.4, 1));
      let attack;
      if (i % 3 === 0) attack = reachPath(root, lift, target.clone().add(V(0, 0.35 - (i / 3) * 0.3, 0)), 0.4 + i * 0.012, 1.4, i * 0.7);
      else {
        const end = center.clone().lerp(target, 0.35 + (i % 4) * 0.1).add(f.d.clone().multiplyScalar(1.25));
        attack = curvePath([root, root.clone().add(lift.clone().multiplyScalar(0.55)), end.clone().add(V(0, 0.5, -0.3)), end, end.clone().add(V(-f.d.y * 0.35, f.d.x * 0.35, 0.1))]);
      }
      f.v.set(morphPath(rest, attack, a, time, i * 1.3, 0.25));
      const T = f.v.tube;
      f.tip.position.copy(T.pts[T.S]);
      f.tip.scale.set(1, 1, 1).multiplyScalar(lerp(0.65, 1.3, a));
    });
    this.snakes.set(a, target, time);
  }

  closeUp(a: number): CloseUp {
    return a < 0.5
      ? { target: V(0, this.H - 0.35, 0.3), radius: 1.35, dir: V(0.5, 0.3, 1) }
      : { target: V(0.25, this.H - 0.2, 1.4), radius: 1.45, dir: V(1, 0.2, 0.7) };
  }
}
