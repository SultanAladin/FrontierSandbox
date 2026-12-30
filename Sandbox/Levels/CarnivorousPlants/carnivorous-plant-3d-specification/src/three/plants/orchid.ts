import * as THREE from "three";
import { Plant, Thorns, extend, makeJaw, orient, radialPetal, strikePath } from "./base";
import { Tube, blobGeo, hornGeo, instanced, merge, mesh, morphPetalGeo, petalGeo, placeInstance, tubeGeo } from "../geo";
import { ivory, organic, petalMaterial, skinTextures, slime } from "../materials";
import { V, lerp, rng, smooth, spline } from "../util";

export class Orchid extends Plant {
  info = {
    id: "orchid",
    name: "Thorned Snapdragon Orchid",
    latin: "Antirrhinum draconis",
    disguise: "a dewy white orchid above an old seed pod",
    attack: "uncurling pollen filaments and a dragon-snout column",
    color: "#f0b8e8",
  };
  private stem = new Tube(60, 14, 1.4);
  private stemThorns: Thorns;
  private bloom = new THREE.Group();
  private petals: THREE.Mesh[] = [];
  private husks: { m: THREE.Group; a: number }[] = [];
  private column = new THREE.Group();
  private jaw: ReturnType<typeof makeJaw>;
  private fil: { t: Tube; a: number; len: number; bulb: THREE.Mesh; grab: boolean }[] = [];
  private tipPos = V();

  constructor() {
    super();
    this.detect = 5.5;
    this.maxReach = 5.0;
    this.maw.set(0, 2.2, 0.8);
    this.labTarget.set(-0.8, 1.3, 3.2);
    this.closeUp = { at: V(0, 2.4, 0.5), dist: 3.2, dir: V(0.5, 0.12, 1) };
    this.restCloseUp = { at: V(0, 1.55, 0.1), dist: 2.8, dir: V(-0.25, 0.42, 1) };
    const r = rng(53);
    const armor = organic("#8a7a78", { tex: skinTextures("bark", "#140c10", "#574450", "#4a2030", 41), rough: 0.45, coat: 0.4, bump: 8, repeat: [2, 1] });
    const thornMat = organic("#2c1a1e", { rough: 0.3, coat: 0.6 });
    this.group.add(this.stem.mesh(armor));
    this.stemThorns = new Thorns(thornMat, 34, 2);
    this.group.add(this.stemThorns.mesh);

    // side branches and serrated leaves
    const leafMat = petalMaterial(
      {
        inner: [
          [0, "#2c5426"],
          [0.5, "#86b868"],
          [1, "#d8e8a8"],
        ],
        outer: [
          [0, "#1e3a1c"],
          [1, "#8aa860"],
        ],
        vein: "#e8f4c8",
        veinAlpha: 0.7,
      },
      { sss: 0.9, rough: 0.45, coat: 0.3 },
    );
    const leaf = petalGeo({ length: 1.05, width: 0.45, lift: 0.2, curl: -1.0, cup: 0.4, thick: 0.03, serr: 0.28, serrN: 8, k: 0.8, ridge: -0.03 });
    const branches: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 7; i++) {
      const a = i * 2.3 + 0.5,
        h = 0.3 + i * 0.19;
      const end = V(Math.cos(a) * (0.75 + r() * 0.4), h + 0.3, Math.sin(a) * (0.75 + r() * 0.4));
      branches.push(tubeGeo(spline([V(0, h - 0.2, 0), end.clone().multiplyScalar(0.55).setY(h + 0.2), end]), (s) => 0.05 * (1 - s) + 0.015, 18, 8));
      const m = mesh(leaf, leafMat);
      m.position.copy(end);
      m.rotation.set(0, Math.PI / 2 - a, 0);
      m.scale.setScalar(0.55 + r() * 0.4);
      this.group.add(m);
    }
    this.group.add(mesh(merge(branches), armor));

    // --- spiked armoured pod: four husk valves ---
    const huskMat = petalMaterial(
      {
        inner: [
          [0, "#3a0410"],
          [0.6, "#b81c34"],
          [1, "#e86a58"],
        ],
        outer: [
          [0, "#120a0c"],
          [0.5, "#3a2830"],
          [1, "#6a4a50"],
        ],
        vein: "#0a0406",
        veinAlpha: 0.7,
        speckle: "#8a6a68",
        speckleN: 300,
        speckleMax: 1,
      },
      { sss: 0.2, rough: 0.42, coat: 0.5, bump: 7 },
    );
    const L = 1.5,
      CURL = 2.65;
    const husk = morphPetalGeo(
      { length: L, width: 0.92, cup: 0.7, lift: -0.02, curl: 1.85, thick: 0.11, k: 0.75, m: 0.65, base: 0.3, serr: 0.14, serrN: 6, teeth: { n: 7, len: 0.2, r: 0.04, from: 0.18, to: 0.88, up: -0.5 } },
      { curl: CURL },
    );
    const spineGeo = hornGeo(V(0, -0.1, 0), V(0, 1, 0), V(0.2, 0, 0), 1, 0.14, 7, 7);
    for (let i = 0; i < 4; i++) {
      const g = new THREE.Group();
      g.rotation.y = (i / 4) * Math.PI * 2 + 0.4;
      const tilt = new THREE.Group();
      const m = mesh(husk, [huskMat, thornMat]);
      tilt.add(m);
      const R = L / CURL;
      const spines = instanced(spineGeo, thornMat, 16);
      for (let k = 0; k < 16; k++) {
        const a = 0.35 + (k / 16) * 1.9,
          x = ((k % 3) - 1) * 0.16 * Math.sin((a / CURL) * Math.PI);
        const out = V(x * 2, -Math.cos(a), Math.sin(a)).normalize();
        placeInstance(spines, k, V(x, R * (1 - Math.cos(a)) - Math.cos(a) * 0.04, R * Math.sin(a) + Math.sin(a) * 0.02), out, 0.16 + r() * 0.16);
      }
      tilt.add(spines);
      g.add(tilt);
      g.position.y = 0.55;
      this.group.add(g);
      this.husks.push({ m: tilt, a: i });
      (tilt.userData as { petal: THREE.Mesh; spines: THREE.Object3D }) = { petal: m, spines };
    }

    // --- translucent orchid bloom ---
    const petalMat = petalMaterial(
      {
        inner: [
          [0, "#7a1458"],
          [0.3, "#e8a0d0"],
          [0.55, "#fbf2fa"],
          [0.85, "#f6e2f0"],
          [1, "#c85aa0"],
        ],
        outer: [
          [0, "#90286a"],
          [0.5, "#e8c8e8"],
          [1, "#d888b8"],
        ],
        vein: "#b0489a",
        veinAlpha: 0.38,
        veins: 13,
        edge: "rgba(200,70,150,0.45)",
      },
      { sss: 1.25, rough: 0.32, coat: 0.6, opacity: 0.9, emissive: 0.05, bump: 1.4 },
    );
    const broad = morphPetalGeo(
      { length: 1.35, width: 1.12, cup: 0.3, lift: 0.3, curl: -0.3, tipCurl: -0.45, thick: 0.035, k: 0.95, m: 0.65, ruffle: 0.05, ruffleFreq: 12, base: 0.15, nv: 22 },
      { lift: 0.75, curl: 0.35, tipCurl: 0.2 },
    );
    for (const [a, s] of [
      [Math.PI, 1.1],
      [Math.PI - 2.1, 0.95],
      [Math.PI + 2.1, 1.0],
    ]) {
      const p = radialPetal(broad, petalMat, a, -0.05);
      p.pivot.scale.setScalar(s);
      this.bloom.add(p.pivot);
      this.petals.push(p.mesh);
    }
    const ribbon = morphPetalGeo({ length: 1.75, width: 0.3, cup: 0.5, lift: 0.25, curl: -0.6, tipCurl: 3.6, thick: 0.035, k: 0.6, m: 1, side: 0.3, twist: 0.6, nu: 56 }, { lift: 0.8, curl: -0.2 });
    for (const a of [-0.85, 0.75, 1.75, -1.85]) {
      const p = radialPetal(ribbon, petalMat, a, 0.03);
      if (Math.abs(a) > 1) p.pivot.scale.setScalar(0.75);
      this.bloom.add(p.pivot);
      this.petals.push(p.mesh);
    }
    // golden anther tuft
    const gold = organic("#e8a828", { rough: 0.35, emissive: "#603800", sss: 0.8 });
    const tuft: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 26; i++) {
      const a = -Math.PI / 2 + (r() - 0.5) * 2.4,
        len = 0.3 + r() * 0.3;
      const end = V(Math.cos(a) * len, Math.sin(a) * len, 0.3 + r() * 0.25);
      tuft.push(tubeGeo(spline([V(0, -0.08, 0.08), V(end.x * 0.6, end.y * 0.5, end.z + 0.15), end]), (s) => 0.014 + (s > 0.85 ? 0.018 * Math.sin(((s - 0.85) / 0.15) * Math.PI) : 0), 22, 7));
    }
    this.bloom.add(mesh(merge(tuft), gold));
    // dragon column
    const purple = petalMaterial(
      {
        inner: [
          [0, "#2a0428"],
          [1, "#c0307a"],
        ],
        outer: [
          [0, "#4a1060"],
          [0.6, "#a048b8"],
          [1, "#f0b0e0"],
        ],
        speckle: "#3a0650",
        speckleN: 600,
        speckleMax: 1,
        vein: "#e8a0e8",
      },
      { sss: 0.8, rough: 0.3, coat: 0.8, emissive: 0.08 },
    );
    this.jaw = makeJaw({ length: 0.62, width: 0.34, cup: 0.85, curl: -0.1, lift: 0.05, tipCurl: 0.5, thick: 0.08, k: 0.5, m: 0.7, base: 0.6, teeth: { n: 9, len: 0.085, r: 0.016, from: 0.25, to: 0.95, up: 1.2 } }, purple, ivory());
    this.column.add(this.jaw.group);
    const head = mesh(blobGeo(0.16, 0.12, 5, 3), purple);
    head.position.z = -0.02;
    this.column.add(head);
    const horns: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 11) * Math.PI;
      horns.push(hornGeo(V(Math.cos(a) * 0.12, Math.sin(a) * 0.12, 0), V(Math.cos(a), Math.sin(a) + 0.4, -0.4), V(0, 0.2, -0.6), 0.2 + 0.2 * Math.sin(a), 0.025, 9, 7));
    }
    this.column.add(mesh(merge(horns), organic("#d070b0", { rough: 0.3, coat: 0.6, sss: 1 })));
    const eye = new THREE.MeshPhysicalMaterial({ color: "#20001a", roughness: 0.02, clearcoat: 1, emissive: "#ff40c0", emissiveIntensity: 0.6 });
    for (const x of [-0.11, 0.11]) {
      const e = mesh(new THREE.SphereGeometry(0.045, 16, 12), eye);
      e.position.set(x, 0.1, 0.1);
      this.column.add(e);
    }
    this.column.position.set(0, 0.02, 0.2);
    this.bloom.add(this.column);
    const dew = slime("#ffffff", 0.55);
    const dews = instanced(new THREE.SphereGeometry(1, 14, 10), dew, 30);
    for (let i = 0; i < 30; i++) {
      const a = [Math.PI, Math.PI - 2.1, Math.PI + 2.1][i % 3] + (r() - 0.5) * 0.6,
        d = 0.35 + r() * 0.7;
      placeInstance(dews, i, V(-Math.sin(a) * d, Math.cos(a) * d, 0.02 + d * 0.24), V(0, 1, 0), 0.012 + r() * 0.022);
    }
    dews.name = "dew";
    this.bloom.add(dews);
    this.group.add(this.bloom);

    // --- curling pollen filaments ---
    const filMat = organic("#c0307a", { rough: 0.25, coat: 0.8, sss: 1, emissive: "#3a0428" });
    const tipMat = organic("#f8b0e0", { rough: 0.2, coat: 1, emissive: "#801860", emissiveIntensity: 0.8 });
    for (let i = 0; i < 13; i++) {
      const t = new Tube(84, 8);
      const bulb = mesh(blobGeo(0.05, 0.2, 4, 2), tipMat);
      bulb.scale.z = 1.6;
      this.group.add(t.mesh(filMat), bulb);
      this.fil.push({ t, a: (i / 13) * Math.PI * 2 + 0.1, len: 0.65 + r() * 0.55, bulb, grab: i % 4 === 0 });
    }
    this.animate(0);
  }

  animate(t: number) {
    const w = smooth(0, 1, this.wake);
    const re = this.reach;
    const goal = this.clampTarget(V(0, 2.3, 0), V());
    const top = V(Math.sin(t * 0.9) * 0.08, lerp(1.95, 2.45, w), lerp(0.05, 0.15, w));
    top.lerp(V(goal.x * 0.22, 2.35, goal.z * 0.3), re);
    const stemPath = spline([V(0.1, -0.1, -0.15), V(-0.12, 0.5, -0.1), V(0.05, 1.0, -0.35), V(top.x * 0.4 - 0.1, 1.6, top.z * 0.4 - 0.45), top.clone().add(V(0, -0.05, -0.2))]);
    this.stem.update(stemPath, (s, a) => (0.14 - 0.07 * s) * (1 + 0.08 * Math.sin(a * 5 + s * 30)));
    this.stemThorns.update(this.stem, 0.14, 0.45, 0.92);
    this.bloom.position.copy(top);
    const look = V(0, -0.05, 1).normalize();
    if (re > 0) look.lerp(goal.clone().sub(top).normalize(), re * 0.6).normalize();
    orient(this.bloom, look);
    this.bloom.scale.setScalar(lerp(0.76, 1, w));
    this.petals.forEach((p, i) => {
      p.morphTargetInfluences![0] = (1 - w) * 0.85;
      p.rotation.x = Math.PI / 2 + Math.sin(t * 1.5 + i) * 0.03 * w;
    });
    this.column.position.z = 0.2 + re * 0.4;
    this.column.scale.setScalar(lerp(0.45, 1.25, w));
    this.jaw.open(0.04 + w * 0.3 + re * 0.25 - this.snap * 0.25 + Math.sin(t * 4) * 0.04 * w);
    this.husks.forEach(({ m, a }) => {
      const o = smooth(0.3, 1, this.wake) * (1 - this.snap * 0.5);
      (m.userData.petal as THREE.Mesh).morphTargetInfluences![0] = 1 - o;
      (m.userData.spines as THREE.Object3D).rotation.x = -o * 0.0;
      m.rotation.x = o * (0.12 + Math.sin(t * 3 + a) * 0.04);
      (m.userData.spines as THREE.Object3D).scale.set(1, 1 - o * 0.25, 1 + o * 0.12);
    });

    this.bloom.updateMatrix();
    const bm = this.bloom.matrix;
    this.fil.forEach((f, i) => {
      const ca = Math.cos(f.a),
        sa = Math.sin(f.a);
      const base = V(ca * 0.07, sa * 0.07, 0.15).applyMatrix4(bm);
      const curled = (s: number, o: THREE.Vector3) => {
        // stem of the filament followed by a tightening curl
        const len = f.len * lerp(0.55, 1, w);
        const sp = lerp(0.35, 0.68, w);
        const along = Math.min(s, sp) / sp;
        let rad = 0.07 + along * len * 0.75;
        let z = 0.15 + Math.sin(along * 2.4) * len * 0.55;
        let ang = f.a + Math.sin(t * 1.3 + i) * 0.12 * along * w;
        if (s > sp) {
          const k = (s - sp) / (1 - sp);
          const R = 0.17 * len * (1 - k * 0.65);
          const ph = k * 7.5;
          rad += Math.sin(ph) * R;
          z += (Math.cos(ph) - 1) * R;
          ang += k * 0.15;
        }
        return o.set(Math.cos(ang) * rad, Math.sin(ang) * rad * 0.9 + along * along * 0.25, z).applyMatrix4(bm);
      };
      let path: (s: number, o: THREE.Vector3) => THREE.Vector3 = curled;
      if (f.grab || i % 3 === 0) {
        const off = V(ca * 0.8, sa * 0.6, 0).multiplyScalar((i ? 1 : 0.1) * (1 - this.snap * 0.6));
        const dir = V(ca * 0.7, sa * 0.7 + 0.2, 0.6).normalize();
        const atk = strikePath(base, dir, goal.clone().add(off), { arch: sa * 0.8 + 0.2, und: 0.15, phase: t * 9 + i, wrap: i === 0 || i === 4 ? 0.34 : 0, wrapR: i === 0 ? 0.36 : 0.44, sway: ca * 0.6 });
        path = extend(curled, atk, re);
      }
      f.t.update(path, (s) => 0.03 * (1 - s) + 0.009);
      f.bulb.position.copy(f.t.centers[f.t.seg]);
      orient(f.bulb, f.t.tangents[f.t.seg]);
      f.bulb.scale.set(1, 1, 1.8).multiplyScalar(lerp(0.5, 1, w));
      if (i === 0) this.tipPos.copy(f.t.centers[f.t.seg]);
    });
    if (re > 0.6) this.tipPos.lerp(goal, smooth(0.6, 0.85, re));
  }

  tip(out: THREE.Vector3) {
    return out.copy(this.tipPos);
  }
}
