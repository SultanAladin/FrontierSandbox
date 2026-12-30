import * as THREE from "three";
import { V, blob, mesh, merge, mix, petal, ramp, rng, smooth, tubeGeo, noise, C, orient, horn } from "../engine/geo";
import { petalMat, surfaceMat, wetMat } from "../engine/materials";
import { Creature, Organ, lookAlong, strikePath, type Info, type Pose } from "./base";
import { hairDome, hinge } from "./parts";

export class Snapper extends Creature {
  info: Info = {
    id: "snapper",
    name: "Multi-Stamen Snapper",
    latin: "Dionaea flagellifera",
    disguise: "A closed white lily on a gnarled, mossy stump.",
    attack: "Stamens whip out; red jaw-heads coil around prey and reel it in.",
    trigger: 6,
    reach: 3.8,
  };
  private petals: THREE.Group[] = [];
  private stamens: { o: Organ; up: THREE.Group; lo: THREE.Group; a: number; h: number }[] = [];
  private head = new THREE.Group();

  constructor() {
    super();
    const rand = rng(11);
    const bark = surfaceMat("bark");
    const barkC = ramp([[0, 0x3a2c22], [0.55, 0x6b5747], [1, 0x57432f]]);
    const barkCol = (t: number, a: number) =>
      barkC(t).clone().multiplyScalar(0.75 + noise(a * 3, t * 14, 1) * 0.6);
    // braided woody trunk
    const trunk: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 5; k++) {
      const a0 = (k / 5) * Math.PI * 2;
      const pts = [
        [1.15, -0.15], [0.7, 0.08], [0.36, 0.35], [0.21, 0.75], [0.19, 1.15], [0.17, 1.5], [0.22, 1.8],
      ].map(([r, y], i) => V(Math.cos(a0 + i * 0.75) * r, y, Math.sin(a0 + i * 0.75) * r));
      trunk.push(
        tubeGeo(pts, (t, a) => mix(0.17, 0.11, t) * (1 + 0.28 * Math.sin(a * 4 + t * 22 + k) * 0.6 + (noise(t * 18, a * 2, k) - 0.5) * 0.45), 56, 14, barkCol, 3),
      );
    }
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2 + rand() * 0.4;
      const R = 1.3 + rand() * 0.8;
      const pts = [V(Math.cos(a) * 0.3, 0.4, Math.sin(a) * 0.3), V(Math.cos(a + 0.2) * 0.8, 0.12, Math.sin(a + 0.2) * 0.8), V(Math.cos(a - 0.15) * R, 0.07, Math.sin(a - 0.15) * R), V(Math.cos(a) * (R + 0.5), -0.15, Math.sin(a) * (R + 0.5))];
      trunk.push(tubeGeo(pts, (t) => 0.11 * (1 - t * 0.85), 24, 8, barkCol, 2));
    }
    mesh(merge(trunk), bark, this.group);
    const moss = surfaceMat("pore", { roughness: 0.95 });
    for (let i = 0; i < 26; i++) {
      const y = 0.15 + rand() * 1.2, a = rand() * 7, r = y < 0.5 ? 0.45 : 0.28;
      const m = mesh(blob(0.05 + rand() * 0.06, 0.9, 30, () => C(0x3f6a24).multiplyScalar(0.6 + rand() * 0.8), 10, 8, i), moss, this.group);
      m.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      m.scale.y = 0.5;
    }

    this.head.position.set(0, 1.82, 0);
    this.group.add(this.head);
    const pm = petalMat(0xffd4e6, 0.3);
    const inner = ramp([[0, 0xd97a1e], [0.16, 0xf2dcae], [0.38, 0xf6efe4], [0.66, 0xefdbe4], [0.86, 0xd878b4], [1, 0x8d2a70]]);
    const outer = ramp([[0, 0x6f7552], [0.4, 0xb9b0a8], [0.75, 0xbfa3b8], [1, 0x7a2d62]]);
    for (let i = 0; i < 6; i++) {
      const g = petal({
        len: i % 2 ? 1.65 : 1.95,
        wid: 1.22,
        thick: 0.09,
        profile: (u) => Math.pow(Math.sin(Math.PI * (u * 0.84 + 0.08)), 0.7) * (1 - Math.pow(u, 5)) + 0.02,
        curl: (u) => u * u * 0.8,
        cup: 0.6,
        ruffle: 0.012,
        color: (u, v, under) => {
          const c = (under ? outer : inner)(u + Math.abs(v) * Math.abs(v) * 0.2).clone();
          // orange pollen blaze along the midrib, fine speckling
          if (!under && u < 0.55 && Math.abs(v) < 0.28 && noise(u * 60, v * 26, i) > 0.52) c.lerp(C(0xc65a12), (1 - u / 0.55) * 0.9);
          return c;
        },
        teeth: { n: 12, len: 0.2, r: 0.032, color: 0xcdb7c6, tip: 0x6d245a, up: 0.55, from: 0.32 },
      });
      const h = hinge(this.head, g, pm, (i / 6) * Math.PI * 2, "y", V(0, i % 2 ? 0.02 : -0.03, 0.2));
      this.petals.push(h);
    }
    const gold = surfaceMat("pore", { roughness: 0.4, emissive: 0x3a1800 });
    mesh(blob(0.36, 0.25, 9, () => C(0x8a3f12), 24, 16), surfaceMat("pore"), this.head).scale.y = 0.45;
    mesh(hairDome(230, 0.42, 0.17, 0.017, 0x9a3a10, 0xffb52e, 1.1, rand), gold, this.head).position.y = 0.04;

    const stemMat = surfaceMat("skin", { roughness: 0.4 });
    const stemC = ramp([[0, 0x2c1a20], [0.5, 0x5a2232], [1, 0x8c2a3c]]);
    const jawMat = petalMat(0xff2040, 0.35, { roughness: 0.28, clearcoat: 0.8, emissive: 0x200004 });
    const lobe = () =>
      petal({
        len: 0.46,
        wid: 0.42,
        thick: 0.09,
        profile: (u) => Math.pow(Math.sin(Math.PI * (u * 0.8 + 0.1)), 0.6),
        curl: (u) => u * u * 0.7,
        cup: 0.75,
        color: (u, v, under) => (under ? C(0xa8324e).lerp(C(0xe58aa0), Math.abs(v) * u) : C(0x7a0414).lerp(C(0xff3350), Math.abs(v) * 0.8 + u * 0.2)),
        teeth: { n: 8, len: 0.14, r: 0.018, color: 0xf3d8cc, tip: 0x5a1020, up: 0.9, from: 0.15 },
        nu: 20,
        nv: 12,
      });
    for (let i = 0; i < 8; i++) {
      const jaw = new THREE.Group();
      const lo = new THREE.Group(), up = new THREE.Group();
      mesh(lobe(), jawMat, lo);
      mesh(lobe().rotateZ(Math.PI), jawMat, up);
      jaw.add(lo, up);
      mesh(blob(0.085, 0.3, 20, () => C(0x4c1424), 14, 10), stemMat, jaw);
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        mesh(orient(horn(0.17, 0.022, 0.4, 0x5b2030, 0xc46a70), V(Math.cos(a) * 0.07, Math.sin(a) * 0.07, -0.02), V(Math.cos(a), Math.sin(a), -0.4)), stemMat, jaw);
      }
      const o = new Organ(this.head, stemMat, (t) => stemC(t).clone(), jaw, 90, 10, 9);
      this.stamens.push({ o, up, lo, a: (i / 8) * Math.PI * 2 + 0.45, h: 0.62 + rand() * 0.4 });
    }
    // glistening nectar beads
    const nectar = wetMat({ transparent: true, opacity: 0.8, emissive: 0x552200 });
    for (let i = 0; i < 24; i++) {
      const a = rand() * 7, r = 0.2 + rand() * 0.28;
      const m = mesh(blob(0.022 + rand() * 0.018, 0, 1, () => C(0xffc04a), 10, 8), nectar, this.head, false);
      m.position.set(Math.cos(a) * r, 0.14, Math.sin(a) * r);
    }
    this.maw.set(0, 2.1, 0.45);
    this.closeRest = { p: V(0, 2.55, 0), r: 1.05 };
    this.closeAttack = { p: V(0, 4.0, 0.2), r: 1.25 };
  }

  pose(p: Pose) {
    const { e, s, t } = p;
    const elev = mix(1.14, 0.2, smooth(0, 1, e));
    this.petals.forEach((h, i) => (h.rotation.x = -(elev + (i % 2) * 0.12 + Math.sin(t * 0.9 + i) * 0.025)));
    this.head.rotation.set(Math.sin(t * 0.7) * 0.02, 0, Math.sin(t * 0.53) * 0.02);
    const tgt = p.target.clone().sub(this.head.position);
    const toward = tgt.clone().setY(0).normalize();
    this.stamens.forEach((st, i) => {
      const c = Math.cos(st.a), n = Math.sin(st.a);
      const base = V(c * 0.14, 0.08, n * 0.14);
      const h = st.h;
      const rest = [base, V(c * 0.17, h * 0.4, n * 0.17), V(c * 0.24, h * 0.7, n * 0.24), V(c * 0.27, h * 0.9, n * 0.27), V(c * 0.33, h, n * 0.33)];
      // erect, waving crown once awake
      const awake = rest.map((_, k) => {
        const u = k / 4;
        const sw = Math.sin(t * 2.2 + i * 1.7 + u * 4) * 0.22 * u;
        return V(
          base.x + c * (Math.sin(u * 3) * 0.55 + u * u * (0.7 + (i % 3) * 0.35)) - n * sw,
          base.y + u * (1.3 + h * 1.1),
          base.z + n * (Math.sin(u * 3) * 0.55 + u * u * (0.7 + (i % 3) * 0.35)) + c * sw,
        ).add(V(0, 0, 0).copy(toward).multiplyScalar(u * u * 0.6));
      });
      const shape = rest.map((q, k) => q.clone().lerp(awake[k], e));
      let pts = shape, g = 1;
      if (i < 2) {
        const goal = tgt.clone();
        if (i === 1) goal.add(V(0, 0.5, 0));
        if (i === 2) goal.add(V(0, -0.25, 0));
        const side = i === 0 ? 0.1 : i === 1 ? 1.1 : -1.1;
        const r = strikePath(shape, goal, p, {
          lift: i === 1 ? 2 : 1.3,
          side,
          wave: 0.22,
          phase: i * 2,
          wrap: i === 0 ? 0.45 : 0,
          wrapY: -0.55,
          stop: i ? 0.45 : 0,
          turns: 2.2,
        });
        pts = r.pts;
        g = r.g;
      }
      const thick = mix(0.028, 0.055, e);
      st.o.set(pts, (u) => thick * (1.35 - u * 0.55) * (1 + 0.1 * Math.pow(Math.abs(Math.sin(u * 60)), 6)), g);
      const jawScale = mix(0.45, i < 2 ? 1.45 : 1.6, e);
      st.o.head!.scale.setScalar(jawScale);
      // free heads turn their gape toward the prey
      if (i >= 2) lookAlong(st.o.head!, st.o.dir.clone().lerp(tgt.clone().sub(st.o.tip).normalize(), 0.6 * e).normalize());
      const open = mix(0.04, 0.65 + Math.sin(t * 7 + i * 2) * 0.22, e) * (i === 0 ? 1 - p.w * 0.8 : 1);
      st.lo.rotation.x = open;
      st.up.rotation.x = -open;
    });
    void s;
  }
}
