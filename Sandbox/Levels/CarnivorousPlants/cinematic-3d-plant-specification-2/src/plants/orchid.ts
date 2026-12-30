import * as THREE from "three";
import { V, blob, mesh, merge, mix, petal, broad, ramp, rng, smooth, tubeGeo, noise, C, orient, horn } from "../engine/geo";
import { glowMat, petalMat, surfaceMat, wetMat } from "../engine/materials";
import { Creature, Organ, spiral, strikePath, lookAlong, type Info, type Pose } from "./base";
import { facingPetal, hinge } from "./parts";

export class Orchid extends Creature {
  info: Info = {
    id: "orchid",
    name: "Thorned Snapdragon Orchid",
    latin: "Antirrhinum armatum",
    disguise: "A pale orchid perched on a folded dark seed pod.",
    attack: "Armour plates and spines flare, the lip gapes and curled pollen filaments lash out.",
    trigger: 6,
    reach: 3.8,
  };
  private stem: Organ;
  private bloom = new THREE.Group();
  private petals: { h: THREE.Group; rest: number; open: number }[] = [];
  private plates: { h: THREE.Group; rest: number; open: number }[] = [];
  private spines: THREE.Group[] = [];
  private lipU = new THREE.Group();
  private lipL = new THREE.Group();
  private fil: Organ[] = [];

  constructor() {
    super();
    const rand = rng(53);
    const armor = surfaceMat("scale", { metalness: 0.45, roughness: 0.38, clearcoat: 0.7, normalScale: new THREE.Vector2(0.7, 0.7) });
    const ac = ramp([[0, 0x14121c], [0.55, 0x2c2440], [0.85, 0x3e3048], [1, 0x7a3a5c]]);
    mesh(blob(0.4, 0.2, 6, () => C(0x171320), 30, 22), armor, this.group).position.y = 0.55;
    for (let tier = 0; tier < 3; tier++) {
      const n = [8, 7, 6][tier];
      for (let i = 0; i < n; i++) {
        const g = petal({
          len: [0.95, 0.9, 0.72][tier],
          wid: [0.52, 0.48, 0.4][tier],
          thick: 0.085,
          lift: [0.55, 0.95, 1.2][tier],
          curl: (u) => u * u * [1.5, 1.15, 0.8][tier],
          cup: 0.55,
          rib: 0.07,
          color: (u, v) => ac(u).clone().lerp(C(0x8a5a90), Math.exp(-v * v * 30) * 0.45),
          teeth: { n: 3, len: 0.2, r: 0.04, color: 0x2a2036, tip: 0xd4a8c0, up: -0.9, from: 0.25 },
          nu: 22,
          nv: 10,
        });
        const h = hinge(this.group, g, armor, ((i + tier * 0.5) / n) * Math.PI * 2, "y", V(0, 0.18 + tier * 0.25, 0.28 - tier * 0.04));
        this.plates.push({ h, rest: tier * 0.02, open: [0.5, 0.42, 0.28][tier] });
      }
    }
    for (let i = 0; i < 24; i++) {
      const a = i * 2.4, y = 0.2 + (i / 24) * 0.75;
      const s = new THREE.Group();
      s.position.set(Math.cos(a) * 0.42, y, Math.sin(a) * 0.42);
      mesh(orient(horn(0.62 + rand() * 0.3, 0.06, -0.45, 0x1c1626, 0xe8c8d8, 10, 8), V(), V(Math.cos(a), 0.4, Math.sin(a))), armor, s);
      this.group.add(s);
      this.spines.push(s);
    }
    const rootg: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * 6.28;
      rootg.push(tubeGeo([V(Math.cos(a) * 0.2, 0.35, Math.sin(a) * 0.2), V(Math.cos(a + 0.2) * 0.75, 0.3, Math.sin(a + 0.2) * 0.75), V(Math.cos(a - 0.1) * 1.2, -0.08, Math.sin(a - 0.1) * 1.2)], (t) => 0.1 * (1 - t * 0.8), 20, 8, (t) => ac(1 - t).clone()));
    }
    mesh(merge(rootg), armor, this.group);

    const stemM = surfaceMat("skin");
    const sc = ramp([[0, 0x1a1624], [0.6, 0x2e4030], [1, 0x6a8450]]);
    this.stem = new Organ(this.group, stemM, (t) => sc(t).clone(), this.bloom, 120, 12, 8);
    for (let i = 0; i < 16; i++) {
      const s = mesh(horn(0.2, 0.035, -0.7, 0x2a2436, 0xd8b8c8), stemM, this.group);
      s.name = "thorn" + i;
    }

    // translucent orchid bloom
    const pm = petalMat(0xffe0f4, 0.55, { transparent: true, opacity: 0.9, roughness: 0.32, clearcoat: 0.55, iridescence: 0.35, emissive: 0x1a0c14 });
    const white = ramp([[0, 0x7a1460], [0.18, 0xd45aa4], [0.42, 0xf5ddec], [0.75, 0xfbf2f7], [1, 0xeaa6d0]]);
    const orchidColor = (seed: number) => (u: number, v: number, under: boolean) => {
      const c = white(u + Math.abs(v) * 0.08).clone();
      const vein = Math.pow(Math.abs(Math.sin(v * 9 + Math.sin(u * 8) * 0.5)), 0.25);
      c.lerp(C(0xb83a90), (1 - vein) * (1 - u) * 1.1);
      if (!under && u < 0.6 && noise(u * 38, v * 19, seed) > 0.68) c.lerp(C(0x8a1060), 0.85);
      return c;
    };
    const add = (angle: number, len: number, wid: number, profile: (u: number) => number, ruffle: number, z: number, rest: number, open: number) => {
      const g = facingPetal({ len, wid, thick: 0.045, profile, curl: (u) => -u * u * 0.35 + u * 0.2, cup: 0.32, ruffle, color: orchidColor(angle * 10) });
      const h = hinge(this.bloom, g, pm, angle, "z", V(0, 0.08, z));
      this.petals.push({ h, rest, open });
    };
    const spear = (u: number) => Math.pow(Math.sin(Math.PI * (u * 0.88 + 0.07)), 0.8) * (1 - u * u * u * 0.4);
    add(0, 1.12, 0.52, spear, 0.015, -0.06, 0.55, 0.02);
    add(1.38, 1.02, 0.9, broad, 0.05, 0, 0.6, 0.05);
    add(-1.38, 1.02, 0.9, broad, 0.05, 0, 0.6, 0.05);
    add(2.45, 1.08, 0.42, spear, 0.012, -0.08, 0.7, 0.12);
    add(-2.45, 1.08, 0.42, spear, 0.012, -0.08, 0.7, 0.12);
    // snapdragon jaws
    const jawM = petalMat(0xff60b0, 0.35, { roughness: 0.25, clearcoat: 0.85 });
    const jc = ramp([[0, 0x3c0430], [0.4, 0x9c1a6c], [0.75, 0xe870b4], [1, 0xfbe0ee]]);
    const lip = (lower: boolean) =>
      petal({
        len: lower ? 0.82 : 0.66,
        wid: lower ? 0.66 : 0.56,
        thick: 0.09,
        profile: broad,
        curl: (u) => (lower ? -1 : 1) * u * u * u * 1.1 + (lower ? 1 : -1) * u * 0.25,
        cup: lower ? 0.7 : -0.7,
        ruffle: 0.05,
        color: (u, v, under) => {
          const inside = lower ? !under : under;
          const c = jc(u + (inside ? 0 : 0.28)).clone();
          if (inside && Math.abs(Math.abs(v) - 0.3) < 0.09 && u < 0.7) c.lerp(C(0xffc62c), 0.85);
          return c;
        },
        teeth: { n: 8, len: 0.13, r: 0.022, color: 0xfff6ee, tip: 0xc06a94, up: lower ? 2.2 : -2.2, from: 0.2 },
      });
    mesh(lip(false), jawM, this.lipU);
    mesh(lip(true), jawM, this.lipL);
    this.lipU.position.set(0, 0.06, 0.06);
    this.lipL.position.set(0, -0.1, 0.06);
    this.bloom.add(this.lipU, this.lipL);
    mesh(blob(0.2, 0.25, 9, () => C(0x2a0322), 24, 18), wetMat(), this.bloom).position.z = 0.04;

    const fm = surfaceMat("skin", { emissive: 0x2a0a20 });
    const fc = ramp([[0, 0x8a1c6c], [0.6, 0xf0a8d4], [1, 0xffe8a0]]);
    const pollenM = glowMat(0xffa838, 0.55);
    for (let i = 0; i < 5; i++) {
      const head = new THREE.Group();
      mesh(blob(0.085, 0.5, 22, (p) => C(0xffb830).lerp(C(0xfff0b0), noise(p.x * 30, p.y * 30, p.z * 30)), 20, 16, i), pollenM, head);
      for (let k = 0; k < 14; k++) {
        const d = V(rand() - 0.5, rand() - 0.5, rand() - 0.3).normalize();
        mesh(orient(horn(0.1, 0.012, 0.5, 0xffd060, 0xfff4c0, 3, 4), d.clone().multiplyScalar(0.065), d), pollenM, head, false);
      }
      this.fil.push(new Organ(this.group, fm, (t) => fc(t).clone(), head, 120, 8, 10));
    }
    this.maw.set(0, 2.2, 0.7);
    this.closeRest = { p: V(0, 2.2, 0.2), r: 1.0 };
    this.closeAttack = { p: V(0, 2.35, 0.5), r: 1.3 };
  }

  pose(p: Pose) {
    const { e, s, t } = p;
    const k = smooth(0, 1, e);
    this.plates.forEach((pl, i) => (pl.h.rotation.x = mix(pl.rest, pl.open, k) + Math.sin(t * 2 + i) * 0.015 * k));
    this.spines.forEach((sp, i) => sp.scale.setScalar(mix(0.12, 1, smooth((i % 5) * 0.08, 0.6 + (i % 5) * 0.08, e))));

    const base = V(0, 0.9, 0);
    const rest = [base, V(0.06, 1.35, -0.08), V(-0.06, 1.75, -0.1), V(0, 2.05, 0.0), V(0, 2.18, 0.15)];
    const sw = Math.sin(t * 1.8) * 0.18;
    const up = [base, V(-0.45, 1.5, -0.45), V(0.35, 2.2, -0.55), V(sw, 2.65, -0.2), V(sw * 0.6, 2.55, 0.35)];
    const lunge = p.target.clone().sub(up[4]).multiplyScalar(0.22 * s);
    const pts = rest.map((q, i) => q.clone().lerp(up[i].clone().addScaledVector(lunge, i / 4), k));
    this.stem.set(pts, (u) => mix(0.16, 0.08, u) * (1 + 0.08 * Math.sin(u * 46)));
    for (let i = 0; i < 16; i++) {
      const th = this.group.getObjectByName("thorn" + i)!;
      const u = 0.08 + (i / 16) * 0.8;
      const idx = Math.round(u * this.stem.tube.seg);
      const a = i * 2.4;
      const n = this.stem.tube.nrms[idx].clone().multiplyScalar(Math.cos(a)).addScaledVector(this.stem.tube.bins[idx], Math.sin(a));
      th.position.copy(this.stem.tube.pts[idx]).addScaledVector(n, mix(0.15, 0.075, u));
      th.quaternion.setFromUnitVectors(V(0, 1, 0), n);
      th.scale.setScalar(mix(0.35, 1, k));
    }
    const face = V(0, 0.22, 1).lerp(p.target.clone().sub(this.stem.tip).normalize(), 0.7 * k).normalize();
    lookAlong(this.bloom, face);
    this.petals.forEach((q, i) => (q.h.rotation.x = mix(q.rest, q.open, k) + Math.sin(t * 1.5 + i) * 0.035));
    const gape = mix(0.02, 0.55 + Math.sin(t * 6) * 0.14, k);
    this.lipL.rotation.x = gape;
    this.lipU.rotation.x = -gape * 0.6;

    const c = this.stem.tip.clone().addScaledVector(face, 0.2);
    const side = V(face.z, 0, -face.x).normalize();
    const upv = V().crossVectors(face, side).normalize();
    this.fil.forEach((f, i) => {
      const a = (i / 5) * Math.PI * 2 + 1.57;
      const radial = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(upv, Math.sin(a));
      const at = (f1: number, r: number) => c.clone().addScaledVector(face, f1).addScaledVector(radial, r);
      // tight watch-spring curls at rest
      const curl = spiral(V(), 0.13, 0, 1.5, 7, a).map((q, j) => at(0.08 + j * 0.045, 0.08 + j * 0.045).addScaledVector(side, q.x * (j / 6)).addScaledVector(upv, q.z * (j / 6)));
      curl[0] = c.clone();
      const fan = curl.map((_, j) => {
        const u = j / 6;
        const q = at(u * 1.0 + Math.sin(u * 7 + t * 2 + i) * 0.14 * u, u * 1.2);
        q.y += Math.sin(u * 3.1) * 0.35;
        return q;
      });
      let path = curl.map((q, j) => q.clone().lerp(fan[j], k));
      let g = 1;
      if (i === 0 || i === 2 || i === 3) {
        const goal = p.target.clone();
        if (i === 2) goal.add(V(0, 0.3, 0));
        const res = strikePath(path, goal, p, { lift: i === 0 ? 0.8 : 0.3, side: i === 0 ? 0.2 : i === 2 ? 1.2 : -1.2, wave: 0.24, phase: i * 2, wrap: i === 0 ? 0.44 : 0, wrapY: -0.5, stop: i ? 0.4 : 0, turns: 2.4 });
        path = res.pts;
        g = res.g;
      }
      f.set(path, (u) => mix(0.038, 0.017, u), g);
      f.head!.scale.setScalar(mix(0.65, 1.2, k));
    });
  }
}
