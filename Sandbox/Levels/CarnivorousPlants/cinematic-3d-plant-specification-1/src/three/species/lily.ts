import * as THREE from "three";
import { V, col, lerp, smooth, rng, petalGeo, morphPair, spikeGeo, merge, placed, staticTube, blob, curvePath, noise3, clamp, PetalShape } from "../geo";
import { M, mesh, glowMat } from "../materials";
import { Predator, vine, Vine, grad, faceDir, rosette, morphPath, reachPath, RootSnakes, beads, CloseUp } from "../parts";

export class TendrilLily extends Predator {
  id = "lily";
  name = "Bioluminescent Tendril Lily";
  latin = "Lilium lucicaptor";
  note = "Glowing lure bulbs on trailing vines that coil around passers-by.";
  accent = "#4dff88";
  sense = 6;
  reach = 7;

  head = new THREE.Group();
  petals: THREE.Mesh[] = [];
  vines: { v: Vine; twin: Vine; bulb: THREE.Group; ang: number }[] = [];
  bulbMat = glowMat(0x14e060, 0.3);
  light = new THREE.PointLight(0x30ff80, 0, 9, 1.6);
  snakes: RootSnakes;
  H = 2.15;

  constructor() {
    super();
    this.mouth = V(0, 1.7, 1.2);
    this.demoTarget = V(0.9, 1.1, 4.3);
    const r = rng(404);
    // --- thick dark woody roots
    const bark = grad(0x18120d, 0x342a1f, 0x453a2a, 0x2a221a);
    const woody = (pts: THREE.Vector3[], r0: number, r1: number, seed: number) => {
      const path = curvePath(pts);
      this.group.add(mesh(staticTube(path, 90, 18, (t, a) => lerp(r0, r1, t) * (1 + 0.18 * Math.sin(a * 6 + t * 14 + seed) + 0.35 * (noise3(t * 18, a * 1.5, seed) - 0.5)), bark, 5), M.bark));
      const knob = blob(0.05, 6, 0.6, 3, (_p, n, c) => c.set(0x4a5a2a).multiplyScalar(0.5 + n));
      const list: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 40; i++) {
        const t = r() * 0.9, p = path(t, V());
        list.push(knob.clone().translate(p.x + (r() - 0.5) * 0.1, p.y + lerp(r0, r1, t) * 0.9, p.z + (r() - 0.5) * 0.1));
      }
      knob.dispose();
      this.group.add(mesh(merge(list), M.foliage));
    };
    woody([V(-2.5, -0.2, -0.4), V(-1.9, 1.9, -1.1), V(-0.5, 3.45, -1.25), V(1.1, 3.1, -1.0), V(2.0, 1.3, -0.8), V(2.3, -0.2, -0.3)], 0.34, 0.2, 1);
    woody([V(-1.3, -0.2, -1.8), V(-0.9, 1.4, -1.3), V(-0.25, 2.1, -0.7), V(0, this.H, -0.2)], 0.3, 0.19, 2);
    woody([V(1.6, -0.2, 0.2), V(1.0, 0.5, -0.4), V(0.35, 1.4, -0.6), V(0, this.H - 0.15, -0.25)], 0.22, 0.14, 3);
    woody([V(-1.8, -0.15, 0.9), V(-0.8, 0.45, 0.2), V(-0.35, 1.2, -0.55), V(-0.1, 2.0, -0.4)], 0.18, 0.09, 4);
    woody([V(0.3, -0.2, -2.0), V(1.4, 1.2, -1.6), V(1.0, 2.6, -1.2), V(-0.6, 3.0, -1.5), V(-1.9, 3.8, -1.7)], 0.19, 0.03, 5);
    this.group.add(rosette(10, 0.9, 0.3, 0x14302a, 0x3c6a40, 41, 0.15, 0.6, -0.9));

    // --- star bloom
    this.head.position.set(0, this.H, 0);
    this.group.add(this.head);
    const radial = (angle: number, m: THREE.Mesh, z = 0) => {
      const g = new THREE.Group();
      g.rotation.z = angle;
      m.rotation.x = Math.PI / 2;
      m.position.z = z;
      g.add(m);
      this.head.add(g);
      this.petals.push(m);
    };
    const pink = col(0xe0609c), pale = col(0xf6b6d6), deep = col(0x8a1048);
    for (let i = 0; i < 8; i++) {
      const shape: PetalShape = { len: i % 2 ? 1.12 : 1.3, width: 0.68, a0: 0, curl: 0, cup: 0.34, ruffle: 0.012, tip: 1.7, baseW: 0.5, ribs: 0.03 };
      const color = (u: number, v: number, s: number, c: THREE.Color) => {
        c.copy(pink).lerp(pale, smooth(0.2, 0.7, v) * (1 - Math.abs(u) * 0.6));
        c.lerp(deep, clamp(1 - smooth(0.08, 0.42, v + noise3(u * 30, v * 16, i) * 0.14)) + smooth(0.85, 1, Math.abs(u)) * 0.5);
        if (Math.abs(Math.sin(u * 11)) < 0.16) c.lerp(deep, 0.45 * (1 - v));
        if (s < 0) c.set(0x7a1c30).lerp(pink, v * 0.4);
      };
      const g = morphPair(
        petalGeo({ ...shape, a0: 1.2 + (i % 2) * 0.1, curl: 0.55, offset: 0.14 }, color, 0.065),
        petalGeo({ ...shape, a0: 0.42, curl: -0.3, offset: 0.14 }, color, 0.065),
      );
      radial((i / 8) * Math.PI * 2, mesh(g, M.petal), (i % 2) * -0.05);
    }
    // olive armoured bud scales
    for (let i = 0; i < 4; i++) {
      const shape: PetalShape = { len: 1.38, width: 0.72, a0: 0, curl: 0, cup: 0.5, serr: 0.15, serrN: 12, tip: 1.3, baseW: 0.55, ribs: 0.03 };
      const color = (u: number, v: number, s: number, c: THREE.Color) => {
        c.set(0x55581a).lerp(col(0xa29a34), noise3(u * 9, v * 14, i));
        if (noise3(u * 30, v * 44, i) > 0.68) c.multiplyScalar(0.55);
        if (s > 0) c.lerp(col(0x7a1c28), 1 - v * 0.6);
      };
      const g = morphPair(
        petalGeo({ ...shape, a0: 0.9, curl: 1.15, curlPow: 1.2, offset: 0.2 }, color, 0.15),
        petalGeo({ ...shape, a0: -0.25, curl: 0.7, offset: 0.16 }, color, 0.15),
      );
      radial((i / 4) * Math.PI * 2 + Math.PI / 8, mesh(g, M.leaf), -0.14);
    }
    const heart = mesh(blob(0.24, 14, 0.3, 5, (_p, n, c) => c.set(0x3a0620).multiplyScalar(0.6 + n)), M.slime);
    heart.scale.z = 0.7;
    this.head.add(heart);
    const tips: THREE.Vector3[] = [];
    const stamenG: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 44; i++) {
      const a = i * 2.39996, rr = 0.1 + 0.2 * r();
      const d = V(Math.cos(a), Math.sin(a), 0);
      const tip = d.clone().multiplyScalar(rr * 1.9).setZ(0.28 + r() * 0.16);
      stamenG.push(staticTube(curvePath([d.clone().multiplyScalar(rr * 0.6).setZ(0.08), d.clone().multiplyScalar(rr).setZ(0.3), tip]), 12, 6, (t) => 0.014 - t * 0.006, grad(0x8a1048, 0xffc0d0)));
      tips.push(tip);
    }
    this.head.add(mesh(merge(stamenG), M.flesh), beads(tips, 0.024, 0xfff0c8, M.honey, 1.8));

    // --- trailing vines with glowing lure bulbs
    const bulbGeo = blob(0.27, 30, 0.42, 2.6, (_p, n, c) => c.set(0x04341a).lerp(col(0x4ade70), Math.pow(n, 3)), 3);
    const nodG: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 34; i++) {
      const y = 1 - (2 * (i + 0.5)) / 34, rr = Math.sqrt(1 - y * y), th = i * 2.39996;
      nodG.push(blob(0.035 + (i % 3) * 0.012, 6, 0.2, 2, (_p, _n, c) => c.set(0x2fd060)).translate(Math.cos(th) * rr * 0.27, y * 0.27, Math.sin(th) * rr * 0.27));
    }
    const nodes = merge(nodG);
    const cap = spikeGeo(0.3, 0.055, 0.5, 0x0e3a1a, 0x4aa050, 10, 8);
    const capList: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      capList.push(placed(cap, V(Math.cos(a) * 0.13, 0, -0.23), V(Math.cos(a) * 0.5, Math.sin(a) * 0.5, 1), 1));
    }
    const caps = merge(capList);
    for (let i = 0; i < 6; i++) {
      const v = vine(100, 9, (t) => lerp(0.075, 0.032, t) * (1 + 0.16 * Math.sin(t * 70)), grad(0x0d2a14, 0x1c5a28, 0x3c9a48), M.flesh, 9);
      const twin = vine(120, 6, (t) => 0.02 * (1 - t * 0.5), grad(0x1c4a1c, 0x62c060), M.flesh, 9);
      const bulb = new THREE.Group();
      bulb.add(mesh(bulbGeo, this.bulbMat), mesh(nodes, this.bulbMat, false), mesh(caps, M.leaf));
      this.group.add(v.mesh, twin.mesh, bulb);
      this.vines.push({ v, twin, bulb, ang: (i / 6) * Math.PI * 2 + 0.3 });
    }
    this.light.position.set(0, 2, 2);
    this.group.add(this.light);
    this.snakes = new RootSnakes(2, grad(0x1a120c, 0x2a3a1a, 0x3a8a40), M.bark, [V(-1.5, 0, 0.6), V(1.5, 0, 0.5)], 0x2a1a0a, 0.13);
    this.group.add(this.snakes.group);
    this.pose(0, this.demoTarget, 0);
  }

  pose(a: number, target: THREE.Vector3, time: number) {
    const open = lerp(0.28 + Math.sin(time * 0.7) * 0.03, 1, smooth(0, 0.4, a));
    this.petals.forEach((p) => (p.morphTargetInfluences![0] = open));
    const center = V(0, this.H, 0.1);
    faceDir(this.head, V(0, 0.55, 0.75).lerp(target.clone().sub(center).normalize().add(V(0, 0.25, 0)), smooth(0.1, 0.6, a) * 0.8).normalize());
    this.vines.forEach((s, i) => {
      const c = Math.cos(s.ang), sn = Math.sin(s.ang);
      const root = V(c * 0.14, this.H + sn * 0.14, 0.25);
      // rest: droop into the grass and rest the bulbs like fallen fruit
      const rad = 1.5 + (i % 3) * 0.4;
      const gz = Math.abs(sn) * rad * 0.7 + 0.3 * (i % 2);
      const rest = curvePath([root, V(c * 0.55, this.H * 0.8 + sn * 0.2, 0.7), V(c * rad * 0.7, 0.55, gz + 0.25), V(c * rad, 0.08, gz), V(c * rad * 1.15 + sn * 0.25, 0.2, gz - c * 0.3)]);
      let attack;
      const lift = V(c * 2.4, 1.2 + sn * 1.5, 1.2);
      if (i < 2) attack = reachPath(root, lift, target.clone().add(V(0, i ? -0.25 : 0.3, 0)), 0.45 + i * 0.05, 1.3, i * Math.PI);
      else {
        const k = i - 2;
        const hover = target.clone().add(V([1.3, -1.5, 0.9, -0.8][k], [1.1, 0.5, -0.5, 1.5][k], [-0.7, -0.9, 0.1, -0.5][k]));
        attack = curvePath([root, root.clone().add(lift), hover.clone().add(V(c * 0.8, 0.7, -1.2)), hover]);
      }
      const path = morphPath(rest, attack, a, time, i * 2.1, 0.32);
      s.v.set(path);
      const tmp = V();
      s.twin.set((t, o) => {
        path(t * 0.97, tmp);
        const w = 0.11 * (1 - t * 0.5);
        return o.set(tmp.x + Math.cos(t * 26 + i) * w, tmp.y + Math.sin(t * 26 + i) * w, tmp.z + Math.sin(t * 17) * w * 0.5);
      });
      const T = s.v.tube;
      s.bulb.position.copy(T.pts[T.S]);
      faceDir(s.bulb, T.pts[T.S].clone().sub(T.pts[T.S - 4]));
      const pulse = 1 + Math.sin(time * 3 + i * 1.9) * 0.07;
      s.bulb.scale.setScalar(lerp(0.55, i < 2 ? 0.85 : 1.05, a) * pulse);
    });
    this.bulbMat.emissiveIntensity = lerp(0.05, 1.5, smooth(0, 0.6, a)) * (1 + 0.15 * Math.sin(time * 4));
    this.bulbMat.color.setScalar(lerp(0.45, 1, a));
    this.light.intensity = lerp(0.2, 3.2, a);
    this.light.position.lerpVectors(V(0, 0.5, 1.4), target, a * 0.75);
    this.snakes.set(a, target, time);
  }

  closeUp(a: number): CloseUp {
    return a < 0.5
      ? { target: V(0, this.H + 0.25, 0.2), radius: 1.1, dir: V(0.45, 0.4, 1) }
      : { target: this.demoTarget.clone().add(V(0, 0.1, 0)), radius: 1.0, dir: V(1, 0.3, 0.45) };
  }
}
