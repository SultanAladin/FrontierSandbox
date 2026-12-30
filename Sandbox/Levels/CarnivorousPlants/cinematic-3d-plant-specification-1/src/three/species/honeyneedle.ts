import * as THREE from "three";
import { V, col, lerp, smooth, rng, petalGeo, morphPair, spikeGeo, merge, placed, staticTube, blob, curvePath, bezier, PetalShape, noise3, clamp } from "../geo";
import { M, mesh } from "../materials";
import { Predator, vine, Vine, grad, faceDir, beads, rosette, RootSnakes, Riders, thornItems, morphPath, jawShell, CloseUp } from "../parts";

export class Honeyneedle extends Predator {
  id = "honeyneedle";
  name = "Honeyneedle";
  latin = "Capimel pseudophytus";
  note = "A false flower on a coiled vine-stalk. The real mouth waits below.";
  accent = "#ffb52e";
  sense = 5.5;
  reach = 7;

  stalk: Vine;
  hairs: Riders;
  flower = new THREE.Group();
  needle = new THREE.Group();
  jaws: THREE.Group[] = [];
  flaps: THREE.Mesh[] = [];
  petals: THREE.Mesh[] = [];
  snakes: RootSnakes;
  shroud: THREE.Mesh[] = [];
  maw = new THREE.Group();
  root = V(0, 1.55, -0.15);

  constructor() {
    super();
    this.mouth = V(0, 1.5, 1.25);
    const r = rng(202);
    const fleshC = grad(0x3d1220, 0x71203a, 0x9c2e50, 0x8a2444);
    // --- swollen root body
    const bodyR = (t: number, a: number) => lerp(0.82, 0.3, smooth(0, 0.9, t)) * (1 + 0.1 * Math.sin(a * 7 + t * 9) + 0.06 * Math.sin(t * 46));
    this.group.add(mesh(staticTube(curvePath([V(0, -0.2, 0), V(0.08, 0.5, -0.05), V(-0.05, 1.1, -0.15), this.root]), 70, 36, bodyR, grad(0x24281a, 0x45251f, 0x6e2238, 0x842844), 3), M.flesh));
    // surface roots & hanging fibres
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + r() * 0.4;
      const d = V(Math.cos(a), 0, Math.sin(a));
      this.group.add(mesh(staticTube(curvePath([d.clone().multiplyScalar(0.25).setY(1 + r() * 0.3), d.clone().multiplyScalar(0.82).setY(0.5), d.clone().multiplyScalar(1.15).setY(0.08), d.clone().multiplyScalar(1.7 + r() * 0.4).setY(-0.08)]), 36, 10, (t) => 0.13 * (1 - t) + 0.01, grad(0x5a1d30, 0x41241c)), M.flesh));
    }
    for (let i = 0; i < 60; i++) {
      const a = r() * Math.PI * 2;
      if (Math.sin(a) > 0.8) continue;
      const d = V(Math.cos(a), 0, Math.sin(a));
      const y = 0.6 + r() * 1.0;
      const p0 = d.clone().multiplyScalar(0.32).setY(y);
      this.group.add(mesh(staticTube(curvePath([p0, d.clone().multiplyScalar(0.75 + r() * 0.3).setY(y + 0.1), d.clone().multiplyScalar(0.8 + r() * 0.5).setY(y * 0.4), d.clone().multiplyScalar(0.9 + r() * 0.6).setY(0.02)]), 22, 5, (t) => 0.018 * (1 - t) + 0.004, grad(0x6c2038, 0x3c4220, 0x8c3048)), M.flesh, false));
    }
    this.group.add(rosette(13, 1.05, 0.38, 0x2a3a1a, 0x71792c, 21, 0.45, 0.65, -0.9));
    // bract collar
    const collar = rosette(12, 0.7, 0.24, 0x3a2c1c, 0x7a7430, 22, 0.5, 0.9, 0.3);
    collar.position.y = 1.35;
    this.group.add(collar);

    // --- hidden toothed maw in the trunk
    const maw = this.maw;
    maw.position.set(0, 1.02, 0.34);
    this.group.add(maw);
    for (const side of [1, -1]) {
      const sh = jawShell({ len: 0.62, width: 0.9, height: 0.3, thick: 0.09, outer: 0x6c1f36, lip: 0xc0506a, inner: 0x8c0d28 });
      const tooth = spikeGeo(0.19, 0.03, 0.2, 0xb08a60, 0xfff6e0, 6, 6);
      const list: THREE.BufferGeometry[] = [];
      for (let k = 0; k < 17; k++) {
        const s = (k / 16) * 2 - 1;
        const v = 0.95 - Math.abs(s) * 0.7;
        const p = sh.point(Math.sign(s || 1) * (Math.abs(s) < 0.15 ? Math.abs(s) * 6 : 0.95), v, V());
        list.push(placed(tooth, p, V(-p.x * 0.3, -1, 0.15), 0.7 + r() * 0.7));
      }
      tooth.dispose();
      const jaw = new THREE.Group();
      jaw.add(mesh(sh.geo, M.flesh), mesh(merge(list), M.tooth));
      const holder = new THREE.Group();
      holder.scale.y = side;
      holder.add(jaw);
      maw.add(holder);
      this.jaws.push(jaw);
    }
    // ridged gullet: nested muscle rings receding into the trunk
    for (let k = 0; k < 4; k++) {
      const rad = 0.29 - k * 0.055;
      const ring = mesh(staticTube((t, o) => o.set(Math.cos(t * Math.PI * 2) * rad, Math.sin(t * Math.PI * 2) * rad * 0.72, 0), 40, 10, (t) => 0.052 - k * 0.006 + 0.009 * Math.sin(t * Math.PI * 18), grad(0x8a1430, 0x5a0618, 0x8a1430)), M.slime);
      ring.position.z = 0.2 - k * 0.07;
      maw.add(ring);
    }
    const throat = mesh(blob(0.14, 10, 0.5, 4, (_p, n, c) => c.set(0x160208).multiplyScalar(0.5 + n)), M.flesh);
    throat.position.z = -0.08;
    maw.add(throat);
    // leaf flaps that hide the maw
    for (let i = 0; i < 9; i++) {
      const ang = (i / 9) * Math.PI * 2;
      const shape: PetalShape = { len: 0.72, width: 0.42, a0: 0, curl: 0, cup: 0.25, serr: 0.4, serrN: 7, baseW: 0.4 };
      const color = (u: number, v: number, s: number, c: THREE.Color) => void c.set(0x33421c).lerp(col(0x8a7a2c), v * v).multiplyScalar(1 + 0.4 * Math.exp(-u * u * 80) - (s < 0 ? 0.3 : 0));
      // closed: flaps dome over the mouth; open: peeled outward
      const g = morphPair(
        petalGeo({ ...shape, a0: -0.95, curl: 1.5, curlPow: 1 }, color, 0.035, 12, 24),
        petalGeo({ ...shape, a0: -2.55, curl: -0.3 }, color, 0.035, 12, 24),
      );
      const flap = mesh(g, M.leaf);
      const spin = new THREE.Group();
      spin.position.copy(maw.position);
      spin.rotation.z = ang;
      const inner = new THREE.Group();
      inner.position.y = -0.47;
      inner.rotation.x = -Math.PI / 2;
      inner.add(flap);
      spin.add(inner);
      this.group.add(spin);
      this.flaps.push(flap);
    }

    // tall foliage shroud: at rest the whole creature reads as a flowering shrub
    for (let i = 0; i < 17; i++) {
      const inner = i % 2;
      const shape: PetalShape = { len: (inner ? 1.75 : 2.05) + r() * 0.3, width: 0.5 + r() * 0.16, a0: 0, curl: 0, cup: 0.3, serr: 0.22, serrN: 13, tip: 1.3, baseW: 0.2, twist: (r() - 0.5) * 0.8, sway: (r() - 0.5) * 0.16 };
      const color = (u: number, v: number, s: number, c: THREE.Color) => {
        c.set(0x1e3618).lerp(col(0x5c7a2c), v + noise3(u * 4, v * 9, i) * 0.3 - 0.15);
        c.lerp(col(0x7a2840), smooth(0.82, 1, v) * 0.7);
        c.multiplyScalar((s > 0 ? 0.75 : 1) * (1 + 0.5 * Math.exp(-u * u * 80)));
      };
      const g = morphPair(
        petalGeo({ ...shape, a0: 1.5, curl: -0.75, curlPow: 2 }, color, 0.04, 14, 34),
        petalGeo({ ...shape, a0: 0.55, curl: -1.25 }, color, 0.04, 14, 34),
      );
      const leaf = mesh(g, M.leaf);
      const holder = new THREE.Group();
      const ang = (i / 17) * Math.PI * 2;
      holder.rotation.y = ang;
      holder.position.set(Math.sin(ang) * (inner ? 0.68 : 0.92), 0, Math.cos(ang) * (inner ? 0.68 : 0.92));
      holder.add(leaf);
      this.group.add(holder);
      this.shroud.push(leaf);
    }

    // --- ringed, fibrous coiling stalk
    this.stalk = vine(
      190, 22,
      (t, a) => lerp(0.25, 0.085, Math.pow(t, 0.8)) * (1 + 0.17 * Math.pow(Math.abs(Math.sin(t * Math.PI * 46)), 0.4) + 0.05 * Math.sin(a * 9)),
      (t, a, c) => {
        fleshC(t, a, c);
        const groove = Math.abs(Math.sin(t * Math.PI * 46));
        c.multiplyScalar(0.55 + 0.6 * Math.pow(groove, 0.5));
        if (Math.sin(a * 3 + t * 40) > 0.85) c.lerp(col(0xd8742a), 0.45);
      },
      M.flesh, 14,
    );
    this.hairs = new Riders(spikeGeo(0.55, 0.012, -0.9, 0x5c1a2c, 0xc04a5c, 10, 5), M.flesh, thornItems(90, 0.03, 0.85, 1, 8, -0.8));
    this.group.add(this.stalk.mesh, this.hairs.mesh);
    this.buildFlower();
    this.snakes = new RootSnakes(2, grad(0x41141f, 0x8a2444, 0xb8486a), M.flesh, [V(-1.2, 0, 0.3), V(1.2, 0, 0.35)], 0x5a1a2c, 0.11);
    this.group.add(this.flower, this.snakes.group);
    this.pose(0, this.demoTarget, 0);
  }

  private buildFlower() {
    const r = rng(203);
    const salmon = col(0xd8566c), light = col(0xf29aa0), vein = col(0x5a0f52), gold = col(0xffc21c);
    const radial = (angle: number, child: THREE.Object3D, z = 0) => {
      const g = new THREE.Group();
      g.rotation.z = angle;
      child.rotation.x = Math.PI / 2;
      child.position.z = z;
      g.add(child);
      this.flower.add(g);
    };
    for (let i = 0; i < 6; i++) {
      const shape: PetalShape = { len: 0.98, width: 0.86, a0: 0, curl: 0, cup: 0.2, ruffle: 0.06, ruffleN: 19, serr: 0.1, serrN: 8, tip: 0.45, baseW: 0.25 };
      const color = (u: number, v: number, s: number, c: THREE.Color) => {
        c.copy(salmon).lerp(light, smooth(0.35, 0.9, v + noise3(u * 7, v * 9, i) * 0.35 - 0.15));
        const branch = Math.abs(Math.sin((u / (0.25 + v)) * 7 + Math.sin(v * 13 + u * 4) * 0.9));
        c.lerp(vein, clamp((1 - smooth(0.05, 0.32, branch)) * (1 - v * 0.75) + (1 - smooth(0.05, 0.3, v))));
        if (noise3(u * 18, v * 24, i + 5) > 0.79) c.lerp(col(0xffe6dc), 0.7);
        if (s < 0) c.multiplyScalar(0.62);
      };
      const g = morphPair(
        petalGeo({ ...shape, a0: 0.55, curl: 0.15 }, color, 0.055),
        petalGeo({ ...shape, a0: 0.1, curl: -0.35 }, color, 0.055),
      );
      const m = mesh(g, M.petal);
      this.petals.push(m);
      radial((i / 6) * Math.PI * 2, m, -0.04);
    }
    // purple inner sepals with gold blades
    for (let i = 0; i < 6; i++) {
      const g = petalGeo({ len: 1.18, width: 0.2, a0: 0.55, curl: -0.6, cup: 0.3, ruffle: 0.08, ruffleN: 20, tip: 1.8 }, (u, v, _s, c) => {
        c.set(0x5c1468).lerp(gold, smooth(0.5, 0.75, v + Math.abs(u) * 0.2));
      }, 0.05, 10, 34);
      radial((i / 6) * Math.PI * 2 + 0.52, mesh(g, M.petal), 0.03);
    }
    // seed cushion
    const disc = mesh(blob(0.27, 14, 0.2, 5, (_p, n, c) => c.set(0x4a1048).multiplyScalar(0.6 + n)), M.flesh);
    disc.scale.z = 0.55;
    this.flower.add(disc);
    const seeds: THREE.Vector3[] = [], golds: THREE.Vector3[] = [];
    for (let i = 0; i < 90; i++) {
      const rr = 0.3 * Math.sqrt((i + 0.5) / 90), a = i * 2.39996;
      const p = V(Math.cos(a) * rr, Math.sin(a) * rr, 0.17 * (1 - (rr / 0.34) ** 2) + 0.05);
      (i % 6 ? seeds : golds).push(p);
    }
    this.flower.add(beads(seeds, 0.035, 0x5c3a10, M.honey), beads(golds, 0.048, 0xffb510, M.honey));
    // honey strands dripping
    for (let i = 0; i < 16; i++) {
      const a = r() * Math.PI * 2, rr = 0.25 + r() * 0.65;
      const p = V(Math.cos(a) * rr, Math.sin(a) * rr, 0.1 + rr * 0.2);
      const len = 0.12 + r() * 0.35;
      this.flower.add(mesh(staticTube(curvePath([p, p.clone().add(V(0.01, -len * 0.4, 0.04)), p.clone().add(V(0.015, -len, 0.04))]), 14, 8, (t) => 0.014 + 0.028 * Math.pow(smooth(0.6, 1, t), 2) - 0.02 * smooth(0.96, 1, t), grad(0xffc21c, 0xffe070)), M.honey, false));
    }
    // needle proboscis
    const nd = mesh(spikeGeo(1.0, 0.09, 0, 0x3a2c14, 0xd8d0b0, 20, 14), M.needle);
    nd.rotation.x = Math.PI / 2;
    const sheath = mesh(staticTube(curvePath([V(), V(0, 0, 0.25)]), 6, 12, (t) => 0.13 - t * 0.05, grad(0x5c1468, 0xffb510)), M.honey);
    this.needle.add(nd);
    for (let i = 0; i < 3; i++) {
      const drip = mesh(blob(0.035, 8, 0.2, 2, (_p, _n, c) => c.set(0xffc21c)), M.honey);
      drip.position.set(0, -0.06 + i * 0.01, 0.25 + i * 0.22);
      drip.scale.set(1, 1.7, 1);
      this.needle.add(drip);
    }
    this.flower.add(sheath, this.needle);
    this.needle.position.z = 0.12;
  }

  pose(a: number, target: THREE.Vector3, time: number) {
    const open = smooth(0.05, 0.55, a);
    this.petals.forEach((p) => (p.morphTargetInfluences![0] = open));
    this.flaps.forEach((p) => (p.morphTargetInfluences![0] = smooth(0.1, 0.5, a)));
    const gape = open * (0.5 + 0.12 * Math.sin(time * 5) * open);
    this.jaws.forEach((j) => (j.rotation.x = lerp(0.04, -gape, open)));
    // rest: low spiral with the "flower" presented up and forward
    const rest = (t: number, o: THREE.Vector3) => {
      const th = Math.PI / 2 - (1 - t) * Math.PI * 3.2;
      const rad = 0.12 + Math.sin(t * Math.PI) * 0.3 + t * 0.22;
      const k = smooth(0, 0.12, t);
      return o.set(Math.cos(th) * rad * k, this.root.y + t * 0.95, lerp(this.root.z, Math.sin(th) * rad, k));
    };
    const toT = target.clone().sub(V(0, 2.3, 0)).normalize();
    const end = target.clone().addScaledVector(toT, -1.2);
    const c1 = V(-2.6, 4.9, -1.6), c2 = end.clone().add(V(2.3, 2.6, -1.2));
    const attack = (t: number, o: THREE.Vector3) => {
      bezier(this.root, c1, c2, end, t, o);
      const w = Math.sin(Math.PI * clamp((t - 0.25) / 0.6));
      o.x += Math.sin(t * 13) * 0.45 * w;
      o.y += Math.cos(t * 13) * 0.4 * w;
      return o;
    };
    this.stalk.set(morphPath(rest, attack, a, time, 2, 0.3), lerp(0.62, 1, smooth(0, 0.35, a)));
    this.hairs.mesh.visible = a > 0.05;
    this.shroud.forEach((s) => (s.morphTargetInfluences![0] = smooth(0.03, 0.45, a)));
    this.maw.position.set(0, 1.02, lerp(-0.05, 0.4, open));
    this.maw.scale.setScalar(lerp(0.4, 1.08, open));
    this.flaps.forEach((f) => f.parent!.parent!.position.copy(this.maw.position).setZ(lerp(0.3, 0.42, open)));
    this.hairs.update(this.stalk.tube);
    const T = this.stalk.tube;
    const tip = T.pts[T.S];
    this.flower.position.copy(tip);
    const restDir = V(0.15, 0.75, 0.66);
    const atkDir = target.clone().sub(tip).normalize();
    faceDir(this.flower, restDir.lerp(atkDir, smooth(0.2, 0.9, a)).normalize());
    this.needle.scale.setScalar(1);
    this.needle.scale.z = lerp(0.3, 1.25, smooth(0.6, 1, a));
    this.flower.scale.setScalar(lerp(0.85, 1.05, a));
    this.snakes.set(a, target, time);
  }

  closeUp(a: number): CloseUp {
    if (a < 0.5) return { target: V(0, 2.3, 0.5), radius: 1.05, dir: V(0.5, 0.55, 1) };
    const toT = this.demoTarget.clone().sub(V(0, 2.3, 0)).normalize();
    return { target: this.demoTarget.clone().addScaledVector(toT, -0.8), radius: 1.15, dir: V(1, 0.15, 0.25) };
  }
}
