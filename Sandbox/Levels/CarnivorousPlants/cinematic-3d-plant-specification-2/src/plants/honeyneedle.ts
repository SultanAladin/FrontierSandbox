import * as THREE from "three";
import { V, blob, mesh, merge, mix, petal, broad, ramp, rng, smooth, tubeGeo, noise, C, orient, horn } from "../engine/geo";
import { glowMat, petalMat, surfaceMat, wetMat } from "../engine/materials";
import { Creature, Organ, spiral, strikePath, lookAlong, type Info, type Pose } from "./base";
import { facingPetal, hinge } from "./parts";

export class Honeyneedle extends Creature {
  info: Info = {
    id: "honeyneedle",
    name: "Honeyneedle",
    latin: "Capimel pseudophytus — false-flower stalker",
    disguise: "A sweet magenta blossom above a leafy shrub.",
    attack: "The coiled neck rears with its toothed maw while the false flower stabs with a needle.",
    trigger: 6,
    reach: 3.9,
  };
  private neck: Organ;
  private stalk: Organ;
  private vines: Organ[] = [];
  private jawU = new THREE.Group();
  private jawL = new THREE.Group();
  private needle = new THREE.Group();
  /** flesh that stays leaf-green until the plant wakes */
  private camo: THREE.MeshPhysicalMaterial[] = [];
  private petals: THREE.Group[] = [];

  constructor() {
    super();
    const rand = rng(23);
    const leafM = petalMat(0x8fbf40, 0.18, { roughness: 0.62, sheen: 0 });
    const leafs: THREE.BufferGeometry[] = [];
    const leafC = ramp([[0, 0x1c2a14], [0.5, 0x3b4a22], [0.85, 0x5d3a2a], [1, 0x8c2c48]]);
    for (let i = 0; i < 74; i++) {
      const tier = i < 30 ? 0 : i < 56 ? 1 : 2;
      const g = petal({
        len: [1.55, 1.4, 1.2][tier] * (0.8 + rand() * 0.4),
        wid: 0.32 + rand() * 0.14,
        thick: 0.035,
        lift: [0.45, 0.95, 1.3][tier] + rand() * 0.2,
        curl: (u) => -u * u * (tier === 2 ? 0.5 : 1.4),
        cup: 0.45,
        serr: 0.2,
        serrN: 7,
        color: (u, _v, under) => leafC(u * (0.7 + rand() * 0.05)).clone().multiplyScalar(under ? 0.7 : 1.1),
        nu: 18,
        nv: 8,
      });
      const a = i * 2.4;
      g.translate(0, 0, 0.1 + (2 - tier) * 0.22).rotateY(a).translate(0, 0.04 + tier * 0.22, -0.15);
      leafs.push(g);
    }
    mesh(merge(leafs), leafM, this.group);
    const flesh = surfaceMat("skin");
    const vineC = ramp([[0, 0x2e1a16], [0.6, 0x7b2b3e], [1, 0xc2566a]]);
    const statics: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + rand() * 0.3;
      const R = 1.2 + rand() * 0.9;
      statics.push(
        tubeGeo(
          [V(Math.cos(a) * 0.2, 0.9 + rand() * 0.3, Math.sin(a) * 0.2), V(Math.cos(a) * 0.75, 0.9 + rand() * 0.4, Math.sin(a) * 0.75), V(Math.cos(a + 0.3) * R, 0.25, Math.sin(a + 0.3) * R), V(Math.cos(a + 0.6) * (R + 0.4), -0.05, Math.sin(a + 0.6) * (R + 0.4))],
          (t) => 0.055 * (1 - t * 0.8),
          28,
          7,
          (t) => vineC(1 - t).clone(),
        ),
      );
    }
    const hidden = surfaceMat("skin");
    mesh(merge(statics), hidden, this.group);

    // ribbed neck with toothed maw
    const neckC = ramp([[0, 0x3c1a1e], [0.45, 0x8e2a42], [0.8, 0xc0455e], [1, 0x9c2c44]]);
    const maw = new THREE.Group();
    const neckM = surfaceMat("skin", { clearcoat: 0.75, normalScale: new THREE.Vector2(1.4, 1.4) });
    this.camo.push(hidden, neckM);
    this.neck = new Organ(
      this.group,
      neckM,
      (t, a) => neckC(t).clone().multiplyScalar(0.7 + 0.45 * Math.pow(Math.abs(Math.sin(t * 34 * Math.PI)), 0.5) + noise(a * 4, t * 30, 2) * 0.3).lerp(C(0xc79a50), Math.max(0, Math.sin(a) - 0.6) * t * 0.9),
      maw,
      272,
      24,
      10,
    );
    const lip = ramp([[0, 0x2a050c], [0.6, 0x7a1630], [1, 0xc9566c]]);
    const jaw = (dir: number) =>
      petal({
        len: 0.82,
        wid: 0.82,
        thick: 0.13,
        profile: (u) => Math.pow(Math.cos((u * Math.PI) / 2.15), 0.55),
        curl: (u) => dir * u * u * 0.55,
        cup: 0.8,
        color: (u, v, under) => (under ? neckC(0.65).clone().multiplyScalar(0.8 + noise(u * 20, v * 9, 3) * 0.5) : lip(Math.abs(v) * 0.75 + u * 0.3).clone()),
        teeth: { n: 13, len: 0.2, r: 0.03, color: 0xfff0cf, tip: 0xbd8c50, up: 1.5, from: 0.08 },
      });
    mesh(jaw(1), petalMat(0xff3050, 0.15, { roughness: 0.3, clearcoat: 0.8 }), this.jawL);
    mesh(jaw(1).rotateZ(Math.PI), petalMat(0xff3050, 0.15, { roughness: 0.3, clearcoat: 0.8 }), this.jawU);
    this.jawL.position.y = -0.06;
    this.jawU.position.y = 0.06;
    maw.add(this.jawL, this.jawU);
    const throat = mesh(blob(0.22, 0.25, 8, () => C(0x2a040c), 24, 18), wetMat({ roughness: 0.45 }), maw);
    throat.position.z = 0.16;
    const skull = mesh(blob(0.44, 0.16, 6, (q) => neckC(0.6).clone().multiplyScalar(0.65 + 0.5 * Math.abs(Math.sin(q.z * 26))), 36, 28), surfaceMat("skin"), maw);
    skull.position.z = -0.1;
    skull.scale.set(1.05, 0.92, 0.85);
    const collar: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2;
      const c = Math.cos(a), n = Math.sin(a);
      const L = 0.5 + rand() * 0.8;
      collar.push(tubeGeo([V(c * 0.25, n * 0.25, 0), V(c * 0.55, n * 0.55, -L * 0.35), V(c * 0.62 + rand() * 0.2, n * 0.5 - 0.15, -L * 0.8), V(c * 0.7, n * 0.45 - 0.45, -L)], (t) => 0.028 * (1 - t) + 0.004, 16, 6, (t) => vineC(0.3 + t * 0.6).clone()));
    }
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      collar.push(orient(horn(0.34, 0.06, -0.8, 0x4a3b1c, 0xa9412f), V(Math.cos(a) * 0.3, Math.sin(a) * 0.3, -0.05), V(Math.cos(a), Math.sin(a), -0.35)));
    }
    mesh(merge(collar), flesh, maw);

    // false flower
    const flower = new THREE.Group();
    const pm = petalMat(0xff7a8c, 0.4);
    const pc = ramp([[0, 0x54083f], [0.28, 0x9a1c62], [0.62, 0xdd5a72], [1, 0xf59a92]]);
    for (let i = 0; i < 6; i++) {
      const g = facingPetal({
        len: 0.82,
        wid: 0.76,
        thick: 0.055,
        profile: broad,
        curl: (u) => u * u * 0.25,
        cup: 0.3,
        ruffle: 0.035,
        serr: 0.06,
        color: (u, v, under) => {
          const c = pc(u).clone();
          const vein = Math.pow(Math.abs(Math.sin(v * 7.5 + Math.sin(u * 11 + i) * 0.7)), 0.18);
          c.lerp(C(0x52105c), (1 - vein) * (1 - u * 0.6));
          if (!under && u > 0.5 && noise(u * 30, v * 16, i) > 0.72) c.lerp(C(0xffe6da), 0.8);
          return under ? c.multiplyScalar(0.7) : c;
        },
      });
      this.petals.push(hinge(flower, g, pm, (i / 6) * Math.PI * 2, "z", V(0, 0.08, 0)));
    }
    const gold = wetMat({ metalness: 0.25, roughness: 0.18, emissive: 0x4a2c00 });
    const goldC = ramp([[0, 0x5c0c6c], [0.35, 0x8a2470], [0.55, 0xf0b52a], [1, 0xffe070]]);
    for (let i = 0; i < 6; i++) {
      const g = facingPetal({
        len: 1.02,
        wid: 0.14,
        thick: 0.05,
        lift: 0.35,
        curl: (u) => -u * u * 0.7 + Math.sin(u * 7) * 0.12,
        cup: 0.8,
        color: (u) => goldC(u).clone(),
        nu: 26,
        nv: 6,
      });
      hinge(flower, g, gold, (i / 6) * Math.PI * 2 + Math.PI / 6, "z", V(0, 0.08, 0.02));
    }
    const beadM = wetMat({ metalness: 0.3 });
    const beads: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 64; i++) {
      const a = i * 2.39996, d = Math.sqrt(i / 64) * 0.25;
      beads.push(blob(0.028 + rand() * 0.02, 0, 1, () => C(rand() > 0.6 ? 0xc8861c : 0x35200c), 10, 8).translate(Math.cos(a) * d, Math.sin(a) * d, 0.13 - d * d * 1.5));
    }
    mesh(merge(beads), beadM, flower);
    mesh(new THREE.TorusGeometry(0.27, 0.06, 12, 40).toNonIndexed(), new THREE.MeshPhysicalMaterial({ color: 0x5e0d5c, roughness: 0.35, clearcoat: 0.6 }), flower).position.z = 0.05;
    const honey = wetMat({ transparent: true, opacity: 0.88, emissive: 0x6a3800 });
    for (let i = 0; i < 16; i++) {
      const a = rand() * 7, d = 0.3 + rand() * 0.55;
      const drop = mesh(blob(0.035, 0.3, 14, () => C(0xffc233), 12, 10, i), honey, flower, false);
      drop.position.set(Math.cos(a) * d, Math.sin(a) * d, 0.1 + d * d * 0.1);
      drop.scale.set(1, 1.3 + rand() * 1.5, 0.6);
    }
    const nm = wetMat({ metalness: 0.75, roughness: 0.22 });
    const spike = horn(1.15, 0.085, 0.02, 0x6d5a24, 0xf7e8a8, 18, 12).rotateX(Math.PI / 2);
    mesh(spike, nm, this.needle);
    for (let i = 0; i < 4; i++) {
      const g = tubeGeo([V(0.07, 0, 0.1), V(0, 0.075, 0.28), V(-0.05, 0, 0.45), V(0, -0.035, 0.6)], (t) => 0.016 * (1 - t) + 0.003, 16, 6, () => C(0xffc233));
      mesh(g.rotateZ((i / 4) * 6.28), honey, this.needle, false);
    }
    this.needle.position.z = 0.1;
    flower.add(this.needle);
    const stalkC = ramp([[0, 0x3a2016], [0.5, 0x7a2440], [1, 0x93305a]]);
    this.stalk = new Organ(this.group, flesh, (t) => stalkC(t).clone(), flower, 120, 12, 9);

    for (let i = 0; i < 2; i++) {
      const tip = new THREE.Group();
      mesh(horn(0.3, 0.06, 1.4, 0x7a2036, 0xf0b840).rotateX(Math.PI / 2), flesh, tip);
      this.vines.push(new Organ(this.group, hidden, (t) => vineC(t).clone(), tip, 140, 9, 12));
    }
    const glow = glowMat(0xffa020, 0.6);
    for (let i = 0; i < 14; i++) {
      const a = rand() * 7;
      const m = mesh(blob(0.03, 0, 1, () => C(0xffc860), 8, 6), glow, this.group, false);
      m.position.set(Math.cos(a) * (0.4 + rand() * 0.7), 0.4 + rand() * 0.7, Math.sin(a) * (0.4 + rand() * 0.6));
    }
    this.maw.set(0.1, 2.4, 1);
    this.closeRest = { p: V(0.9, 1.0, 1.0), r: 1.05 };
    this.closeAttack = { p: V(0.15, 2.4, 1.15), r: 1.2 };
  }

  pose(p: Pose) {
    const { e, s, t } = p;
    const k = smooth(0, 1, e);
    const tint = smooth(0, 0.45, e);
    this.camo.forEach((m) => m.color.setRGB(mix(0.3, 1, tint), mix(1.5, 1, tint), mix(0.35, 1, tint)));
    const coil = spiral(V(0, 0.08, -0.15), 0.55, 0.3, 1.35, 6, 3.4);
    coil.push(V(-0.05, 0.38, 0.05));
    const toT = p.target.clone().sub(V(0, 2.6, 0.6)).normalize();
    const reared = [
      coil[0].clone(),
      V(-0.75, 0.9, -0.55),
      V(-0.75, 2.2, -0.75),
      V(0.05, 3.25, -0.65),
      V(0.85, 3.3, 0.05),
      V(0.55, 2.75, 0.45),
      V(0.05 + Math.sin(t * 1.7) * 0.15, 2.45 + Math.sin(t * 2.3) * 0.1, 0.75),
    ].map((q, i) => (i > 3 ? q.addScaledVector(toT, s * (i - 3) * 0.32) : q));
    const neckPts = coil.map((q, i) => q.clone().lerp(reared[i], k));
    const R = mix(0.12, 0.34, k);
    this.neck.set(neckPts, (u, a) => R * (1 - 0.18 * Math.sin(u * Math.PI)) * (1 + 0.14 * Math.pow(Math.abs(Math.sin(u * 34 * Math.PI)), 0.4) - 0.07) * (1 + 0.03 * Math.sin(a * 9)) * mix(0.5, 1, smooth(0, 0.12, u)));
    const head = this.neck.head!;
    lookAlong(head, this.neck.dir.clone().lerp(p.target.clone().sub(this.neck.tip).normalize(), 0.75 * k).normalize());
    head.scale.setScalar(mix(0.45, 1.1, k));
    const open = mix(0.02, 0.62 + Math.sin(t * 5) * 0.1, k);
    this.jawL.rotation.x = open;
    this.jawU.rotation.x = -open;

    const rest = [V(0.3, 0.35, 0.3), V(0.75, 0.75, 0.55), V(0.98, 0.85, 0.82), V(1.0, 0.95, 1.02), V(1.0, 1.15, 1.15)];
    const hover = [V(0.3, 0.35, 0.3), V(1.6, 1.2, 0.1), V(2.0, 2.3, 0.5), V(1.6, 2.4, 1.3), V(1.1, 1.8, 1.8)];
    const up = rest.map((q, i) => q.clone().lerp(hover[i], k));
    const lure = strikePath(up, p.target, p, { lift: 0.6, side: -1.3, wave: 0.18, stop: 1.15 });
    this.stalk.set(lure.pts, (u) => mix(0.1, 0.06, u) * (1 + 0.16 * Math.pow(Math.abs(Math.sin(u * 30)), 0.5)));
    const f = this.stalk.head!;
    // innocent upward-facing bloom at rest, needle aimed at prey when striking
    const face = V(0.05, 0.75, 0.65).lerp(p.target.clone().sub(this.stalk.tip).normalize(), k).normalize();
    lookAlong(f, face);
    f.scale.setScalar(mix(0.82, 1, k));
    this.petals.forEach((h, i) => (h.rotation.x = mix(0.42, 0.08, k) + Math.sin(t * 1.3 + i) * 0.03 + s * 0.12));
    this.needle.scale.set(1, 1, mix(0.05, 0.75, k) + s * 0.35);

    this.vines.forEach((v, i) => {
      const sg = i ? 1 : -1;
      const r = [V(sg * 0.3, 0.2, -0.1), V(sg * 0.8, 0.4, -0.3), V(sg * 1.05, 0.2, 0.25), V(sg * 0.7, 0.12, 0.7), V(sg * 0.35, 0.1, 0.8)];
      const h = [V(sg * 0.3, 0.2, -0.1), V(sg * 1.3, 1.2, -0.5), V(sg * 2.1, 1.9, -0.1), V(sg * 2.3, 1.4, 0.9), V(sg * 1.8, 0.8, 1.5)];
      const mid = r.map((q, j) => q.clone().lerp(h[j], k));
      const path = strikePath(mid, p.target, p, { lift: 0.5, side: sg * 1.4, wave: 0.2, phase: i * 3, wrap: i ? 0 : 0.46, wrapY: -0.65, stop: i ? 0.4 : 0 });
      v.set(path.pts, (u) => mix(0.11, 0.035, u), path.g);
      v.head!.scale.setScalar(mix(0.3, 1, k));
    });
  }
}
