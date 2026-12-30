import * as THREE from "three";
import { V, blob, mesh, merge, mix, petal, ramp, rng, smooth, tubeGeo, noise, C, orient, horn, curveOf } from "../engine/geo";
import { glowMat, petalMat, surfaceMat, wetMat } from "../engine/materials";
import { Creature, Organ, strikePath, lookAlong, type Info, type Pose } from "./base";
import { facingPetal, hinge } from "./parts";

export class VineRunner extends Creature {
  info: Info = {
    id: "runner",
    name: "Barbed Vine-Runner",
    latin: "Rubiflora currens",
    disguise: "A green flower bud resting in a purple bramble thicket.",
    attack: "Blossom rears and unfurls its blue toothed heart; three whip tongues lash out.",
    trigger: 6.5,
    reach: 4,
  };
  private stalk: Organ;
  private bloom = new THREE.Group();
  private petals: { h: THREE.Group; rest: number; open: number }[] = [];
  private tongues: Organ[] = [];
  private fils = new THREE.Group();

  constructor() {
    super();
    const rand = rng(61);
    const vm = surfaceMat("skin", { roughness: 0.55, clearcoat: 0.35 });
    const vc = ramp([[0, 0x2e1234], [0.45, 0x6a2660], [0.75, 0x8c3a6c], [1, 0x6a8a3a]]);
    const vines: THREE.BufferGeometry[] = [];
    const arches = 11;
    for (let i = 0; i < arches; i++) {
      const a = (i / arches) * Math.PI * 2 + rand() * 0.5;
      const front = Math.sin(a) > 0.5 ? 0.6 : 1;
      const R = 1.5 + rand() * 1.1, H = (0.5 + rand() * 1.1) * front;
      const b = a + (rand() - 0.5) * 1.6;
      const pts = [V(Math.cos(b) * 0.25, -0.15, Math.sin(b) * 0.25), V(Math.cos(b) * 0.6, H * 0.8, Math.sin(b) * 0.6), V(Math.cos(a) * R * 0.75, H, Math.sin(a) * R * 0.75), V(Math.cos(a + 0.2) * R, H * 0.45, Math.sin(a + 0.2) * R), V(Math.cos(a + 0.35) * R * 1.12, -0.15, Math.sin(a + 0.35) * R * 1.12)];
      const r0 = 0.11 + rand() * 0.08;
      const rad = (t: number) => r0 * (1 - t * 0.6);
      vines.push(tubeGeo(pts, (t, an) => rad(t) * (1 + Math.sin(an * 3 + t * 12) * 0.08), 56, 12, (t, an) => vc(t * 0.8 + noise(an, t * 8, i) * 0.3).clone()));
      const cv = curveOf(pts);
      for (let k = 0; k < 18; k++) {
        const u = 0.08 + (k / 18) * 0.86;
        const p = cv.getPointAt(u), tn = cv.getTangentAt(u);
        const n = V(rand() - 0.5, rand() - 0.2, rand() - 0.5);
        n.addScaledVector(tn, -n.dot(tn)).normalize();
        vines.push(orient(horn(0.14 + rand() * 0.14, 0.04 * (1 - u * 0.4), 0.8, 0x6a2a5c, 0xf0c8d8), p.addScaledVector(n, rad(u) * 0.8), n.addScaledVector(tn, 0.3), rand() * 6));
      }
    }
    mesh(merge(vines), vm, this.group);
    const shardC = ramp([[0, 0x241028], [0.6, 0x6a3058], [1, 0xb07088]]);
    const shards: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * 6.28 + rand() * 0.3, R = 1.7 + rand() * 0.8;
      shards.push(petal({ len: 0.5 + rand() * 0.8, wid: 0.2, thick: 0.14, lift: 1.25, curl: (u) => u * 0.25, cup: 0.4, serr: 0.25, serrN: 4, color: (u) => shardC(u).clone(), nu: 14, nv: 6 }).rotateY(-a - 1.57).translate(Math.cos(a) * R, -0.05, Math.sin(a) * R));
    }
    mesh(merge(shards), surfaceMat("bark"), this.group);

    const sc = ramp([[0, 0x301238], [1, 0x6a7a34]]);
    this.stalk = new Organ(this.group, vm, (t) => sc(t).clone(), this.bloom, 80, 14, 6);

    const pm = petalMat(0xff4a9a, 0.4, { roughness: 0.4, clearcoat: 0.45 });
    const pink = ramp([[0, 0x50104a], [0.2, 0xc01868], [0.55, 0xf2327c], [0.8, 0xf66aa0], [1, 0x9c2c70]]);
    const layer = (n: number, offset: number, o: Parameters<typeof facingPetal>[0], mat: THREE.Material, rest: number, open: number, y: number, z: number) => {
      const geo = facingPetal(o);
      for (let i = 0; i < n; i++) {
        const h = hinge(this.bloom, i ? geo.clone() : geo, mat, ((i + offset) / n) * Math.PI * 2, "z", V(0, y, z));
        this.petals.push({ h, rest, open });
      }
    };
    layer(6, 0, {
      len: 1.55, wid: 0.72, thick: 0.08, curl: (u) => u * 0.35 - u * u * u * 1.3, cup: 0.45, rib: 0.04, serr: 0.1, serrN: 6,
      color: (u, v, under) => {
        if (under) return C(0x2e4418).lerp(C(0x7a9a3a), u).lerp(C(0x7a2a5a), smooth(0.8, 1, u));
        const c = pink(u).clone();
        if (noise(u * 26, v * 12, 3) > 0.66) c.lerp(C(0xffa0c4), 0.7);
        return c.lerp(C(0x8aa030), smooth(0.75, 1, Math.abs(v)) * smooth(0.5, 1, u));
      },
      teeth: { n: 7, len: 0.1, r: 0.022, color: 0x8a1c5a, tip: 0xffd0e0, up: -0.1, from: 0.35 },
    }, pm, 1.33, 0.06, 0.2, -0.06);
    const green = ramp([[0, 0x1c3010], [0.6, 0x55762a], [1, 0x8a3a5a]]);
    layer(6, 0.5, {
      len: 1.0, wid: 0.42, thick: 0.07, curl: (u) => -u * u * 0.35, cup: 0.5, serr: 0.3, serrN: 5,
      color: (u, _v, under) => green(u).clone().multiplyScalar(under ? 0.85 : 1.1), nu: 22, nv: 10,
    }, pm, 1.2, -0.35, 0.18, -0.2);
    const blueM = petalMat(0x4060ff, 0.45, { roughness: 0.32, clearcoat: 0.7, emissive: 0x04061c });
    const blue = ramp([[0, 0x1c0c4a], [0.35, 0x4632a8], [0.7, 0x3a78d0], [1, 0x9ad8ff]]);
    const inner = (len: number, wid: number) => ({
      len, wid, thick: 0.075, curl: (u: number) => u * u * 0.4, cup: 0.55, serr: 0.22, serrN: 4, nu: 24, nv: 10,
      color: (u: number, v: number, under: boolean) => blue(u).clone().lerp(C(0x7a2a9a), under ? 0.5 : Math.abs(v) * 0.3),
      teeth: { n: 5, len: 0.11, r: 0.024, color: 0xffffff, tip: 0xc8d8ff, up: 1.2, from: 0.18 },
    });
    layer(8, 0.25, inner(0.74, 0.34), blueM, 1.3, 0.38, 0.14, 0.04);
    layer(6, 0, inner(0.46, 0.25), blueM, 1.2, 0.72, 0.1, 0.1);
    mesh(blob(0.2, 0.2, 9, () => C(0x10021c), 24, 18), wetMat(), this.bloom).position.z = 0.04;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * 6.28;
      mesh(orient(horn(0.17, 0.032, 0.5, 0xd8c8f0, 0xffffff), V(Math.cos(a) * 0.17, Math.sin(a) * 0.17, 0.1), V(-Math.cos(a) * 0.6, -Math.sin(a) * 0.6, 1)), wetMat({ roughness: 0.25 }), this.bloom);
    }
    const cyan = glowMat(0x30ffd8, 1);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * 6.28 + 0.6, c = Math.cos(a), s = Math.sin(a);
      const pts = [V(c * 0.05, s * 0.05, 0.1), V(c * 0.2, s * 0.2, 0.55), V(c * 0.5, s * 0.55 + 0.1, 0.72), V(c * 0.75, s * 0.7 + 0.05, 0.6)];
      mesh(tubeGeo(pts, (u) => 0.018 * (1 - u) + 0.008, 30, 7, () => C(0x9affee)), cyan, this.fils, false);
      mesh(blob(0.04, 0, 1, () => C(0xe0fff8), 12, 10), cyan, this.fils, false).position.copy(pts[3]);
    }
    this.bloom.add(this.fils);
    const slime = wetMat({ transparent: true, opacity: 0.7, emissive: 0x3a0820 });
    for (let i = 0; i < 18; i++) {
      const a = rand() * 7, d = 0.5 + rand() * 0.7;
      const m = mesh(blob(0.025, 0, 1, () => C(0xff9ac0), 10, 8), slime, this.bloom, false);
      m.position.set(Math.cos(a) * d, Math.sin(a) * d, 0.1 + d * d * 0.12);
      m.scale.y = 1.8;
    }

    const tm = wetMat({ roughness: 0.18, emissive: 0x100418 });
    const tc = ramp([[0, 0x3a1a6a], [0.4, 0x5a48b0], [0.7, 0x9a3c9c], [1, 0xff4a8a]]);
    for (let i = 0; i < 3; i++) {
      const tip = new THREE.Group();
      const pad = mesh(blob(0.11, 0.3, 14, (q) => C(0xff3a7a).lerp(C(0xffa0c0), noise(q.x * 30, q.y * 30, q.z * 30)), 22, 16, i), tm, tip);
      pad.scale.set(1, 0.6, 2);
      pad.position.z = 0.15;
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * 6.28;
        mesh(orient(horn(0.17, 0.028, -0.8, 0xc02860, 0xfff0f4), V(Math.cos(a) * 0.08, Math.sin(a) * 0.05, 0.14 + (k % 2) * 0.13), V(Math.cos(a), Math.sin(a), -0.5)), tm, tip);
      }
      this.tongues.push(new Organ(this.group, tm, (t) => tc(t).clone(), tip, 150, 10, 8));
    }
    this.maw.set(0, 2.7, 0.8);
    this.closeRest = { p: V(0, 1.75, 0.3), r: 1.05 };
    this.closeAttack = { p: V(0, 2.75, 0.5), r: 1.4 };
  }

  pose(p: Pose) {
    const { e, s, t } = p;
    const k = smooth(0, 1, e);
    const base = V(0, 0.1, -0.2);
    const rest = [base, V(-0.2, 0.55, -0.35), V(0.05, 0.9, -0.2), V(0, 1.15, 0), V(0, 1.3, 0.1)];
    const sw = Math.sin(t * 1.5) * 0.2;
    const up = [base, V(-0.75, 1.0, -0.9), V(0.5, 2.0, -1.0), V(sw, 2.75, -0.5), V(sw * 0.5, 2.8, 0.2)];
    const lunge = p.target.clone().sub(up[4]).multiplyScalar(0.16 * s);
    const pts = rest.map((q, i) => q.clone().lerp(up[i].clone().addScaledVector(lunge, i / 4), k));
    this.stalk.set(pts, (u) => mix(0.3, 0.16, u) * (1 + 0.1 * Math.pow(Math.abs(Math.sin(u * 24)), 4)));
    const face = V(0, 1, 0.22).lerp(p.target.clone().sub(this.stalk.tip).normalize().add(V(0, 0.12, 0)), k).normalize();
    lookAlong(this.bloom, face);
    this.petals.forEach((q, i) => (q.h.rotation.x = mix(q.rest, q.open, k) + Math.sin(t * 1.7 + i * 1.1) * 0.035 * (0.3 + k)));
    this.fils.scale.setScalar(mix(0.15, 1, k));
    this.fils.rotation.z = Math.sin(t * 0.9) * 0.3;

    const c = this.stalk.tip.clone().addScaledVector(face, 0.12);
    this.tongues.forEach((o, i) => {
      const sg = [1, -1, 0.35][i];
      // coiled along the ground among the brambles
      const coil = [c.clone(), V(sg * 0.5 + 0.1, 0.8, 0.5 - i * 0.3), V(sg * 1.35 + 0.2, 0.14, 0.4 - i * 0.5), V(sg * 1.0, 0.1, 1.35 - i * 0.3), V(sg * 0.1, 0.12, 1.55 - i * 0.2), V(-sg * 0.5, 0.1, 1.2 - i * 0.15)];
      const wv = Math.sin(t * 2.4 + i * 2) * 0.25;
      const loft = [c.clone(), c.clone().addScaledVector(face, 0.7).add(V(sg * 0.25, -0.3, 0)), V(sg * 1.6, 1.3 + wv, 1.0), V(sg * 2.6, 2.3 - i * 0.2, 0.7 + wv), V(sg * 2.4, 3.6 - i * 0.3, 0.9), V(sg * 1.6 + wv, 3.5 - i * 0.6, 1.6)];
      const mid = coil.map((q, j) => q.clone().lerp(loft[j], k));
      const goal = p.target.clone();
      if (i === 1) goal.add(V(0, -0.45, 0));
      if (i === 2) goal.add(V(0.1, 0.45, 0));
      const res = strikePath(mid, goal, p, { lift: [0.3, -0.2, 1.2][i], side: sg * [0.9, 1.3, 0.6][i], wave: 0.25, phase: i * 2.1, wrap: i === 0 ? 0.47 : 0, wrapY: -0.55, stop: i ? 0.4 : 0 });
      o.set(res.pts, (u) => mix(0.095, 0.036, u), res.g, 0.75);
      o.head!.scale.setScalar(mix(0.6, 1.15, k));
    });
  }
}
