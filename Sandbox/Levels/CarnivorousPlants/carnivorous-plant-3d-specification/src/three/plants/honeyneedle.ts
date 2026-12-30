import * as THREE from "three";
import { Plant, extend, orient, radialPetal } from "./base";
import { Tube, blobGeo, hornGeo, instanced, merge, mesh, morphPetalGeo, petalGeo, placeInstance, tubeGeo } from "../geo";
import { ivory, organic, petalMaterial, skinTextures, slime } from "../materials";
import { V, lerp, rng, smooth, spline } from "../util";

export class Honeyneedle extends Plant {
  info = {
    id: "honeyneedle",
    name: "Honeyneedle",
    latin: "Capimel pseudophytus",
    disguise: "a lone nectar-rich hibiscus in a leafy bush",
    attack: "coiled neck, golden needle proboscis, hidden maw",
    color: "#e8607a",
  };
  private neck = new Tube(150, 22, 1.1);
  private head = new THREE.Group();
  private petals: THREE.Mesh[] = [];
  private needle = new THREE.Group();
  private hair: { t: Tube; ring: number; a: number; len: number }[] = [];
  private lipUp = new THREE.Group();
  private lipLo = new THREE.Group();
  private screen: { m: THREE.Object3D; a: number }[] = [];
  private tipPos = V();

  constructor() {
    super();
    this.detect = 6;
    this.maxReach = 5.6;
    this.maw.set(0, 1.5, 1.0);
    this.labTarget.set(1.2, 1.4, 3.6);
    this.closeUp = { at: V(0.9, 1.7, 2.5), dist: 3.6, dir: V(-0.5, 0.2, 1) };
    this.restCloseUp = { at: V(0, 1.55, 0.25), dist: 2.4, dir: V(0.35, 0.3, 1) };
    const r = rng(23);

    const skin = skinTextures("ring", "#4a0c24", "#c2486a", "#e98a98", 12);
    const flesh = organic("#e0a0ae", { tex: skin, rough: 0.52, coat: 0.3, bump: 9, repeat: [1, 1.2], sss: 0.35 });
    const dark = organic("#d8dcb0", { tex: skinTextures("fiber", "#33461a", "#90a840", "#a04864", 2), rough: 0.55, coat: 0.3, repeat: [3, 1] });

    // --- bushy body: leaves, stringy vines, bulbous trunk ---
    const leafMat = petalMaterial(
      {
        inner: [
          [0, "#1c3412"],
          [0.55, "#4a7a28"],
          [0.85, "#668c30"],
          [1, "#8a3048"],
        ],
        outer: [
          [0, "#1e3a12"],
          [0.6, "#3f6c24"],
          [1, "#7a8c34"],
        ],
        vein: "#9ab060",
        veinAlpha: 0.4,
      },
      { sss: 0.5, rough: 0.6 },
    );
    const leafGeo = petalGeo({ length: 1.15, width: 0.34, curl: -1.3, lift: 1.0, cup: 0.5, thick: 0.04, serr: 0.3, serrN: 7, ridge: -0.02 });
    const leaves = instanced(leafGeo, leafMat, 90);
    for (let i = 0; i < 90; i++) {
      const a = i * 2.4 + r();
      const layer = i % 3;
      const e = new THREE.Object3D();
      e.position.set(Math.cos(a) * (0.25 + 0.15 * r()), layer * 0.22, Math.sin(a) * (0.25 + 0.15 * r()));
      e.rotation.set(0, Math.PI / 2 - a, 0);
      e.scale.setScalar(0.65 + r() * 0.55);
      e.updateMatrix();
      leaves.setMatrixAt(i, e.matrix);
    }
    this.group.add(leaves);
    // upright foliage cloaking the trunk from behind and the sides
    for (let i = 0; i < 14; i++) {
      const a = 1.15 + (i / 13) * (Math.PI * 2 - 2.3);
      const g = new THREE.Group();
      g.position.set(Math.sin(a) * 0.4, 0.15 + (i % 2) * 0.25, Math.cos(a) * 0.4 - 0.2);
      g.rotation.y = a;
      const m = mesh(leafGeo, leafMat);
      m.scale.set(1.15, 0.9 + r() * 0.3, 0.8 + r() * 0.3);
      m.rotation.x = -0.3;
      g.add(m);
      this.group.add(g);
    }
    // curtain leaves that hide the maw until triggered
    const screenGeo = petalGeo({ length: 1.3, width: 0.55, lift: 1.35, curl: 0.15, tipCurl: -1.2, cup: 0.55, thick: 0.04, serr: 0.25, serrN: 7, ridge: -0.02 });
    for (let i = 0; i < 9; i++) {
      const a = ((i - 4) / 4) * 1.0;
      const g = new THREE.Group();
      g.position.set(Math.sin(a) * 0.52, 0.05, Math.cos(a) * 0.52);
      g.rotation.y = a;
      const m = mesh(screenGeo, leafMat);
      m.scale.set(1.1, 0.9 + r() * 0.25, 1);
      g.add(m);
      this.group.add(g);
      this.screen.push({ m, a: i });
    }
    const vines: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 70; i++) {
      const a = r() * 6.28,
        h = 0.7 + r() * 0.9,
        R = 0.6 + r() * 1.1;
      const p = spline([
        V(Math.cos(a) * 0.15, h, Math.sin(a) * 0.15),
        V(Math.cos(a) * 0.55, h * 0.75 + r() * 0.2, Math.sin(a) * 0.55),
        V(Math.cos(a + 0.2) * R * 0.8, h * 0.3, Math.sin(a + 0.2) * R * 0.8),
        V(Math.cos(a + 0.5 * (r() - 0.5)) * R, -0.03, Math.sin(a) * R),
      ]);
      vines.push(tubeGeo(p, (s) => 0.028 * (1 - s) + 0.006, 24, 6));
    }
    this.group.add(mesh(merge(vines), dark));
    this.group.add(
      mesh(
        tubeGeo(
          (s, o) => o.set(Math.sin(s * 3) * 0.08, -0.1 + s * 1.35, -0.22 + Math.sin(s * 2) * 0.05),
          (s, a) => (0.55 - 0.28 * s) * (1 + 0.1 * Math.sin(a * 7 + s * 5)),
          40,
          28,
        ),
        dark,
      ),
    );

    // --- hidden toothed maw on the trunk ---
    const gum = organic("#8c1f3c", { rough: 0.25, coat: 0.9, sss: 0.6 });
    const fang = ivory();
    const throat = mesh(blobGeo(0.27, 0.06, 4, 4), organic("#16020a", { rough: 0.35, coat: 0.6 }));
    throat.scale.set(1.25, 0.8, 0.5);
    throat.position.set(0, 0.95, 0.13);
    this.group.add(throat);
    for (const [grp, dir] of [
      [this.lipUp, 1],
      [this.lipLo, -1],
    ] as const) {
      const arc = (s: number, o: THREE.Vector3) => {
        const a = lerp(-1, 1, s);
        return o.set(a * 0.38, dir * (1 - a * a) * 0.2, 0.22 - a * a * 0.16);
      };
      grp.add(mesh(tubeGeo(arc, (s) => 0.035 + 0.05 * Math.sin(Math.PI * s), 30, 12), gum));
      const teeth: THREE.BufferGeometry[] = [];
      for (let i = 1; i < 14; i++) {
        const p = arc(i / 14, V());
        const len = 0.09 + (i % 3 === 0 ? 0.08 : 0.02);
        teeth.push(hornGeo(p.add(V(0, -dir * 0.03, 0.02)), V(0, -dir, 0.15), V(0, 0, -0.2), len, 0.022, 5, 6));
      }
      grp.add(mesh(merge(teeth), fang));
      grp.position.set(0, 0.95, 0.12);
      this.group.add(grp);
    }

    // --- the neck ---
    this.group.add(this.neck.mesh(flesh));
    for (let i = 0; i < 60; i++) {
      const t = new Tube(10, 5);
      this.hair.push({ t, ring: 12 + Math.floor(r() * 120), a: r() * 6.28, len: 0.3 + r() * 0.8 });
      this.group.add(t.mesh(dark));
    }

    // --- the false flower ---
    const petalMat = petalMaterial(
      {
        inner: [
          [0, "#4a0a50"],
          [0.3, "#b32a70"],
          [0.62, "#ea6a7e"],
          [1, "#f8a49a"],
        ],
        outer: [
          [0, "#3a0a30"],
          [0.5, "#a8365e"],
          [1, "#d86a78"],
        ],
        vein: "#5a0868",
        veinAlpha: 0.8,
        veins: 11,
        speckle: "#ffd0d8",
        speckleN: 70,
        speckleMax: 0.9,
      },
      { sss: 1.0, rough: 0.45, coat: 0.35, emissive: 0.08 },
    );
    const petal = morphPetalGeo(
      { length: 0.82, width: 0.72, cup: 0.22, lift: 0.3, curl: -0.25, tipCurl: -0.25, thick: 0.05, k: 1.15, m: 0.55, ruffle: 0.045, ruffleFreq: 24, serr: 0.08, serrN: 8, base: 0.2, nv: 18 },
      { lift: 0.75, curl: 0.3, tipCurl: 0 },
    );
    for (let i = 0; i < 6; i++) {
      const p = radialPetal(petal, petalMat, (i / 6) * Math.PI * 2 + 0.15, (i % 2) * 0.03);
      this.head.add(p.pivot);
      this.petals.push(p.mesh);
    }
    const sepalMat = petalMaterial(
      {
        inner: [
          [0, "#3a0848"],
          [0.4, "#8a1a86"],
          [0.62, "#d88a10"],
          [1, "#ffe25a"],
        ],
        outer: [
          [0, "#2a0630"],
          [1, "#b87a10"],
        ],
        vein: "#ffd040",
        veinAlpha: 0.6,
        veins: 3,
      },
      { sss: 0.8, rough: 0.3, coat: 0.7, emissive: 0.16 },
    );
    const sepal = petalGeo({ length: 1.15, width: 0.17, cup: 0.7, lift: 0.55, curl: -0.6, tipCurl: -0.5, thick: 0.045, k: 0.55, m: 1.2, side: 0.08, base: 0.5 });
    for (let i = 0; i < 6; i++)
      this.head.add(radialPetal(sepal, sepalMat, (i / 6) * Math.PI * 2 + 0.67, 0.07).pivot);
    const calyx = mesh(blobGeo(0.24, 0.1, 4, 3), dark);
    calyx.scale.z = 0.7;
    calyx.position.z = -0.08;
    this.head.add(calyx);
    // ring of hooked teeth behind the petals
    const ring: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      ring.push(hornGeo(V(Math.cos(a) * 0.2, Math.sin(a) * 0.2, 0.04), V(Math.cos(a) * 0.3, Math.sin(a) * 0.3, 1), V(-Math.cos(a) * 0.5, -Math.sin(a) * 0.5, 0), 0.19, 0.025, 6, 6));
    }
    this.head.add(mesh(merge(ring), fang));
    const beadMat = organic("#4a2c08", { rough: 0.12, coat: 1, emissive: "#241200" });
    const beads = instanced(new THREE.SphereGeometry(1, 16, 12), beadMat, 80);
    for (let i = 0; i < 80; i++) {
      const a = i * 2.4,
        d = Math.sqrt(i / 80) * 0.25;
      placeInstance(beads, i, V(Math.cos(a) * d, Math.sin(a) * d, 0.12 + (0.25 - d) * 0.5 + r() * 0.04), V(0, 1, 0), 0.026 + r() * 0.024);
    }
    this.head.add(beads);
    const honey = slime("#ffb818", 0.88);
    const drips: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 18; i++) {
      const a = r() * 6.28,
        d = 0.18 + r() * 0.45;
      const p = V(Math.cos(a) * d, Math.sin(a) * d, 0.1 + d * 0.14);
      const len = 0.08 + r() * 0.18;
      drips.push(tubeGeo((s, o) => o.set(p.x, p.y - s * len, p.z + Math.sin(s * 2) * 0.02), (s) => 0.008 + 0.024 * Math.pow(s, 5) * (1 - Math.pow(s, 20)), 14, 8));
    }
    this.head.add(mesh(merge(drips), honey));
    // golden proboscis
    const gold = new THREE.MeshPhysicalMaterial({ color: "#d9b050", metalness: 0.75, roughness: 0.2, clearcoat: 1, emissive: "#3a2400" });
    this.needle.add(mesh(tubeGeo((s, o) => o.set(0, 0, s), (s) => 0.075 * Math.pow(1 - s, 0.7) + 0.003, 24, 14), gold));
    this.needle.add(mesh(tubeGeo((s, o) => o.set(Math.cos(s * 16) * 0.08 * (1 - s), Math.sin(s * 16) * 0.08 * (1 - s), s * 0.75), (s) => 0.018 * (1 - s) + 0.003, 70, 7), honey));
    this.needle.position.z = 0.15;
    this.head.add(this.needle);
    this.group.add(this.head);
    this.animate(0);
  }

  animate(t: number) {
    const w = smooth(0, 1, this.wake);
    const re = this.reach;
    const disguise = spline([
      V(0, 1.0, -0.2),
      V(0.35, 0.75, -0.1),
      V(0.05, 0.6, 0.2),
      V(-0.35, 0.75, -0.05),
      V(-0.05, 0.95, -0.2),
      V(0.04, 1.3, 0.12),
      V(0, 1.55, 0.22),
    ]);
    const sw = Math.sin(t * 1.2);
    const reared = spline([
      V(0, 1.05, -0.25),
      V(0.9, 1.8, -0.7),
      V(0.55, 2.9 + sw * 0.1, -0.3),
      V(-0.75, 2.85, 0.0),
      V(-0.7, 2.05, 0.5),
      V(0.1, 2.0 + sw * 0.12, 0.8),
      V(0.35 + sw * 0.2, 2.15, 1.35),
    ]);
    const goal = this.clampTarget(V(0, 1.4, 0), V());
    const near = goal.clone().add(V(-goal.x * 0.12, 0.15, -0.95));
    const lunge = spline([
      V(0, 1.05, -0.25),
      V(1.2, 2.2, -0.75),
      V(0.5, 3.35, -0.1),
      V(-1.0, 2.9, 0.7),
      V(-0.5, lerp(1.6, near.y, 0.4), near.z * 0.65),
      near,
    ]);
    const tmp = V();
    const rest = (s: number, o: THREE.Vector3) => {
      disguise(s, o);
      if (w > 0) o.lerp(reared(s, tmp), w);
      o.x += Math.sin(t * 2 + s * 8) * 0.04 * w * Math.sin(Math.PI * s);
      return o;
    };
    const thick = lerp(0.055, 0.29, w);
    this.neck.update(extend(rest, lunge, re), (s) => {
      const taper = thick * (1 - 0.42 * s) + 0.02;
      return taper * (1 + (0.07 + 0.045 * Math.sin(s * 23)) * w * Math.pow(Math.abs(Math.sin(s * 84 + Math.sin(s * 31) * 2)), 0.5)) * (1 + 0.1 * w * Math.sin(s * 20 - t * 5) * re);
    });
    const n = this.neck.seg;
    const end = this.neck.centers[n];
    this.head.position.copy(end);
    const facing = V(0.05 + Math.sin(t * 0.7) * 0.05, 0.55, 1).normalize();
    if (re > 0) facing.lerp(goal.clone().sub(end).normalize(), smooth(0, 0.8, re)).normalize();
    orient(this.head, facing);
    this.head.scale.setScalar(lerp(0.62, 1.05, w));
    for (const p of this.petals) p.morphTargetInfluences![0] = (1 - w) * 0.25 + this.snap * 0.6;
    this.needle.scale.set(lerp(0.3, 1, w), lerp(0.3, 1, w), 0.12 + w * 0.55 + re * 0.95);
    this.tipPos.set(0, 0, 0.15 + (0.12 + w * 0.55 + re * 0.95) * 0.8).multiplyScalar(this.head.scale.x).applyQuaternion(this.head.quaternion).add(end);

    const p = V(),
      nn = V(),
      dn = V(0, -1, 0);
    this.hair.forEach((h, i) => {
      this.neck.surface(h.ring, h.a, p, nn);
      const len = h.len * w + 0.02;
      h.t.update(
        (s, o) =>
          o
            .copy(p)
            .addScaledVector(nn, len * 0.5 * Math.sin(s * 2))
            .addScaledVector(dn, len * s * s)
            .setX(o.x + Math.sin(t * 2 + i + s * 4) * 0.05 * s),
        (s) => (0.015 * (1 - s) + 0.003) * w + 0.001,
      );
    });
    this.lipUp.position.y = 0.95 + w * 0.2 - this.snap * 0.08 + Math.sin(t * 3) * 0.015 * w;
    this.lipLo.position.y = 0.95 - w * 0.2 + this.snap * 0.08;
    this.lipUp.scale.setScalar(lerp(0.4, 1, w));
    this.lipLo.scale.setScalar(lerp(0.4, 1, w));
    this.lipUp.visible = this.lipLo.visible = w > 0.03;
    this.lipUp.position.z = this.lipLo.position.z = 0.08 + w * 0.2;
    this.screen.forEach(({ m, a }) => {
      const centre = 1 - Math.abs(a - 4) / 5;
      m.rotation.x = w * (0.55 + centre * 1.1);
      m.scale.y = 1 - w * 0.4 * centre;
    });
  }

  tip(out: THREE.Vector3) {
    return out.copy(this.tipPos);
  }
}
