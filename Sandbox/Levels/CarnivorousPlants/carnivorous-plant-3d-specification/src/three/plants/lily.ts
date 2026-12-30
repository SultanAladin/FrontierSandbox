import * as THREE from "three";
import { Plant, extend, radialPetal, strikePath } from "./base";
import { Tube, blobGeo, hornGeo, instanced, merge, mesh, morphPetalGeo, placeInstance, tubeGeo } from "../geo";
import { glow, ivory, organic, petalMaterial, skinTextures, slime } from "../materials";
import { V, lerp, rng, smooth, spline } from "../util";

export class Lily extends Plant {
  info = {
    id: "lily",
    name: "Bioluminescent Tendril Lily",
    latin: "Lilium lucivorax",
    disguise: "a sleeping lily with glow-berries resting on its roots",
    attack: "trailing vines tipped with green lure bulbs that snare",
    color: "#3dff86",
  };
  private flower = new THREE.Group();
  private petals: THREE.Mesh[] = [];
  private sepals: THREE.Mesh[] = [];
  private vines: {
    main: Tube;
    twin: Tube;
    bulb: THREE.Group;
    rest: THREE.Vector3;
    awake: THREE.Vector3;
    size: number;
  }[] = [];
  private bulbMat: THREE.MeshPhysicalMaterial;
  private lights: THREE.PointLight[] = [];
  private tipPos = V();

  constructor() {
    super();
    this.detect = 6;
    this.maxReach = 5.6;
    this.maw.set(0, 1.9, 0.9);
    this.labTarget.set(0.9, 1.2, 3.5);
    this.closeUp = { at: V(0, 1.95, 0.5), dist: 3.0, dir: V(0.4, 0.15, 1) };
    this.restCloseUp = { at: V(0, 1.8, 0.4), dist: 2.7, dir: V(0.5, 0.3, 1) };
    const r = rng(41);

    // --- dark woody roots ---
    const bark = organic("#f0e0c4", { tex: skinTextures("bark", "#30261a", "#99825e", "#3a4a26", 21), rough: 0.9, bump: 10, repeat: [3, 0.8] });
    const roots: THREE.BufferGeometry[] = [];
    const knots: THREE.Vector3[] = [];
    const root = (pts: number[][], R: number, seed: number) => {
      const p = spline(pts.map((q) => V(q[0], q[1], q[2])));
      for (let i = 1; i < 14; i++) knots.push(p(i / 14, V()));
      roots.push(
        tubeGeo(p, (s, a) => R * (1 - 0.55 * s) * (1 + 0.13 * Math.sin(a * 6 + s * 22 + seed) + 0.09 * Math.sin(s * 40 + seed)), 90, 18),
      );
    };
    root([[-2.2, -0.3, 0.3], [-1.6, 1.4, -0.5], [-0.4, 2.55, -0.75], [0.9, 2.2, -0.6], [1.8, 0.9, -0.2], [2.4, -0.3, 0.2]], 0.36, 1);
    root([[1.4, -0.3, -1.6], [1.0, 1.3, -1.0], [0.05, 1.8, -0.45], [-1.1, 1.2, -0.6], [-1.8, -0.2, -1.4]], 0.3, 2);
    root([[-0.5, -0.3, -1.2], [-0.2, 0.8, -0.9], [0.0, 1.7, -0.45], [0.6, 3.0, -1.0], [1.5, 3.4, -1.7]], 0.27, 3);
    root([[-2.0, -0.2, -1.0], [-1.2, 0.5, 0.1], [-0.3, 0.2, 0.6], [0.5, -0.2, 0.7]], 0.17, 4);
    root([[2.1, -0.2, -0.9], [1.3, 0.55, 0.3], [0.5, 0.15, 0.9], [-0.1, -0.2, 1.3]], 0.14, 5);
    this.group.add(mesh(merge(roots), bark));
    const nubs = instanced(blobGeo(1, 0.4, 3, 1), bark, knots.length);
    knots.forEach((k, i) => {
      const d = V(r() - 0.5, r() * 0.6, r() - 0.5).normalize();
      placeInstance(nubs, i, k.clone().addScaledVector(d, 0.17), d, 0.04 + r() * 0.07, r() * 6);
    });
    this.group.add(nubs);

    // --- star blossom ---
    const petalMat = petalMaterial(
      {
        inner: [
          [0, "#3a0418"],
          [0.22, "#b01c4a"],
          [0.45, "#e668a8"],
          [0.8, "#eb8cc4"],
          [1, "#c8488e"],
        ],
        outer: [
          [0, "#48081c"],
          [0.6, "#a82450"],
          [1, "#d86098"],
        ],
        vein: "#8a1458",
        veinAlpha: 0.5,
        speckle: "#8a0830",
        speckleN: 160,
        speckleMax: 0.45,
      },
      { sss: 0.85, rough: 0.46, coat: 0.3, emissive: 0.07 },
    );
    const petal = morphPetalGeo(
      { length: 1.08, width: 0.64, cup: 0.35, lift: 0.34, curl: -0.3, tipCurl: -0.15, thick: 0.055, k: 0.85, m: 1.1, ridge: -0.035, base: 0.35, nv: 18 },
      { lift: 1.18, curl: 0.35, tipCurl: 0.1 },
    );
    for (let i = 0; i < 7; i++) {
      const p = radialPetal(petal, petalMat, (i / 7) * Math.PI * 2 + Math.PI, (i % 2) * 0.05, 0.12);
      this.flower.add(p.pivot);
      this.petals.push(p.mesh);
    }
    const sepalMat = petalMaterial(
      {
        inner: [
          [0, "#38300c"],
          [1, "#9a8c30"],
        ],
        outer: [
          [0, "#2e2a0c"],
          [0.6, "#76701e"],
          [1, "#a89838"],
        ],
        vein: "#2a2a08",
        veinAlpha: 0.8,
        speckle: "#2c2604",
        speckleN: 500,
        speckleMax: 1,
      },
      { sss: 0.3, rough: 0.6, bump: 6 },
    );
    const sepal = morphPetalGeo(
      { length: 1.12, width: 0.66, cup: 0.8, lift: 0.1, curl: 0.15, tipCurl: 0.5, thick: 0.17, k: 1.1, m: 0.9, base: 0.3 },
      { lift: 0.95, curl: 0.8, tipCurl: 0.2 },
    );
    for (let i = 0; i < 4; i++) {
      const p = radialPetal(sepal, sepalMat, (i / 4) * Math.PI * 2 + 0.75, -0.14, 0.12);
      this.flower.add(p.pivot);
      this.sepals.push(p.mesh);
    }
    const tail = morphPetalGeo({ length: 1.5, width: 0.15, cup: 0.6, lift: -0.1, curl: -0.35, tipCurl: 0.6, thick: 0.04, k: 0.5, m: 0.9 }, { lift: 0.4 });
    for (const a of [-0.2, 0.18]) this.flower.add(radialPetal(tail, petalMat, a, -0.12).pivot);
    const core = mesh(blobGeo(0.23, 0.12, 5, 3), organic("#20020c", { rough: 0.25, coat: 0.8 }));
    core.scale.z = 0.65;
    this.flower.add(core);
    const fang = ivory();
    const teeth: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2;
      teeth.push(hornGeo(V(Math.cos(a) * 0.19, Math.sin(a) * 0.19, 0.1), V(-Math.cos(a), -Math.sin(a), 0.8), V(0, 0, 0.1), 0.1 + (i % 2) * 0.04, 0.02, 5, 6));
    }
    this.flower.add(mesh(merge(teeth), fang));
    const anther = merge([
      hornGeo(V(), V(0, 1, 0), V(0.25, 0, 0), 1, 0.045, 7, 6),
      blobGeo(0.09, 0.1, 3, 1).translate(0.25, 1, 0),
    ]);
    const anthers = instanced(anther, organic("#f6c8a0", { rough: 0.4, emissive: "#60281c", sss: 0.6 }), 90);
    for (let i = 0; i < 90; i++) {
      const a = i * 2.4,
        d = 0.21 + r() * 0.16;
      placeInstance(anthers, i, V(Math.cos(a) * d * 0.85, Math.sin(a) * d * 0.85, 0.07), V(Math.cos(a) * d * 2.2, Math.sin(a) * d * 2.2, 0.8), 0.12 + r() * 0.14, r() * 6);
    }
    this.flower.add(anthers);
    const sl = slime("#e8fff0", 0.5);
    const drips: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 16; i++) {
      const a = Math.PI * (1.1 + r() * 0.8),
        d = 0.4 + r() * 0.6;
      const p = V(Math.cos(a) * d, Math.sin(a) * d, 0.14 + d * 0.2);
      const len = 0.1 + r() * 0.3;
      drips.push(tubeGeo((s, o) => o.set(p.x, p.y - s * len, p.z), (s) => 0.004 + 0.022 * Math.pow(s, 7) * (1 - Math.pow(s, 30)), 14, 7));
    }
    this.flower.add(mesh(merge(drips), sl));
    this.flower.position.set(0, 1.85, 0.12);
    this.group.add(this.flower);

    // --- vines with glowing lure bulbs ---
    const vineMat = organic("#2e8a40", { rough: 0.3, coat: 0.7, emissive: "#06280e", tex: skinTextures("fiber", "#1c5a2a", "#8ad860", "#d0f070", 33), repeat: [2, 1], sss: 0.4 });
    this.bulbMat = glow("#12d850", 0.9);
    const cageMat = organic("#1c6a2c", { rough: 0.3, coat: 0.6, emissive: "#0a5a1c" });
    const rests = [V(-1.9, 0.26, 1.1), V(1.7, 0.22, 1.3), V(-0.8, 0.2, 1.9), V(2.2, 0.3, -0.1), V(0.7, 0.18, 1.8)];
    const awakes = [V(-1.9, 2.9, 1.1), V(1.9, 2.3, 1.4), V(-1.3, 0.8, 2.0), V(2.1, 3.3, 0.2), V(0.9, 0.55, 1.7)];
    rests.forEach((rest, i) => {
      const bulb = new THREE.Group();
      const size = [0.27, 0.23, 0.33, 0.2, 0.18][i];
      bulb.add(mesh(blobGeo(size, 0.22, 3.5, 5, i * 3), this.bulbMat));
      const cage: THREE.BufferGeometry[] = [];
      for (let k = 0; k < 4; k++) {
        const a0 = (k / 4) * Math.PI * 2;
        cage.push(
          tubeGeo(
            (s, o) => {
              const ph = -Math.PI / 2 + s * 2.4;
              const th = a0 + s * 1.7;
              return o.set(Math.cos(ph) * Math.cos(th), Math.cos(ph) * Math.sin(th), Math.sin(ph)).multiplyScalar(size * 1.13);
            },
            (s) => size * 0.09 * (1 - s) + 0.004,
            26,
            7,
          ),
        );
      }
      bulb.add(mesh(merge(cage), cageMat));
      const main = new Tube(80, 10),
        twin = new Tube(100, 6);
      this.group.add(main.mesh(vineMat), twin.mesh(vineMat), bulb);
      this.vines.push({ main, twin, bulb, rest, awake: awakes[i], size });
    });
    for (let i = 0; i < 2; i++) {
      const l = new THREE.PointLight("#30ff70", 3, 5, 1.6);
      this.group.add(l);
      this.lights.push(l);
    }
    this.animate(0);
  }

  animate(t: number) {
    const w = smooth(0, 1, this.wake);
    const re = this.reach;
    for (const p of this.petals) p.morphTargetInfluences![0] = (1 - w) * 0.85;
    for (const p of this.sepals) p.morphTargetInfluences![0] = (1 - w) * 0.9;
    const goal = this.clampTarget(this.flower.position, V());
    this.flower.rotation.set(lerp(-0.5, 0, w) - re * 0.1, Math.atan2(goal.x, goal.z) * re * 0.6, Math.sin(t * 0.8) * 0.04);
    this.flower.scale.setScalar(lerp(0.78, 1.04, w));
    this.bulbMat.emissiveIntensity = lerp(0.22, 0.8, w) + Math.sin(t * 3) * 0.12 * w + re * 0.15;

    const base = this.flower.position.clone().add(V(0, 0, 0.18));
    this.vines.forEach((v, i) => {
      const hover = v.awake.clone();
      hover.x += Math.sin(t * 1.1 + i * 2) * 0.22;
      hover.y += Math.sin(t * 1.7 + i) * 0.2;
      const bulbRest = v.rest.clone().lerp(hover, w);
      const restPath = (s: number, o: THREE.Vector3) => {
        // droop from the maw to the ground, then curl along it
        const mid = V(v.rest.x * 0.25, lerp(0.15, 1.3, w) + (i % 2) * w * 0.6, lerp(1.0, 1.3, w));
        const m = 1 - s;
        o.set(0, 0, 0)
          .addScaledVector(base, m * m)
          .addScaledVector(mid, 2 * m * s)
          .addScaledVector(bulbRest, s * s);
        const env = Math.sin(Math.PI * s);
        o.x += Math.sin(s * 9 + i * 1.7 + t * w) * 0.22 * env;
        o.z += Math.cos(s * 7 + i + t * 0.8 * w) * 0.16 * env;
        return o;
      };
      const lead = i < 3;
      let path: (s: number, o: THREE.Vector3) => THREE.Vector3 = restPath;
      if (lead) {
        const off = [V(0, 0, 0), V(0.75, 0.55, -0.3), V(-0.85, -0.1, -0.2)][i];
        const end = goal.clone().addScaledVector(off, 1 - this.snap * 0.55);
        const atk = strikePath(base, V(0, 0.1, 1), end, {
          arch: 0.7 - i * 0.35,
          und: 0.28 * (1 - this.snap),
          phase: t * 8 + i * 2,
          sway: [0.1, 0.7, -0.7][i],
          wrap: i === 0 ? 0.3 : 0,
        });
        path = extend(restPath, atk, re);
      }
      v.main.update(path, (s) => 0.058 - 0.022 * s);
      v.twin.update(
        (s, o) => {
          const k = Math.min(v.main.seg, Math.round(s * v.main.seg));
          const f = s * v.main.seg - Math.floor(s * v.main.seg);
          const k2 = Math.min(v.main.seg, k + 1);
          o.lerpVectors(v.main.centers[Math.floor(s * v.main.seg)] ?? v.main.centers[k], v.main.centers[k2], f);
          const a = s * 34 + i;
          return o
            .addScaledVector(v.main.normalsF[k], Math.cos(a) * 0.085)
            .addScaledVector(v.main.binormals[k], Math.sin(a) * 0.085);
        },
        (s) => 0.019 * (1 - s * 0.6),
      );
      const n = v.main.seg;
      v.bulb.position.copy(v.main.centers[n]).addScaledVector(v.main.tangents[n], v.size * 0.75);
      v.bulb.quaternion.setFromUnitVectors(V(0, 0, 1), v.main.tangents[n]);
      v.bulb.scale.setScalar(lerp(0.65, 1, w) * (1 + Math.sin(t * 4 + i * 2) * 0.05 * w));
      if (i === 0) this.tipPos.copy(v.main.centers[n]).addScaledVector(v.main.tangents[n], -0.05);
    });
    if (re > 0.6) {
      // the coiled wrap holds the prey at its centre
      this.tipPos.lerp(goal, smooth(0.6, 0.85, re));
    }
    this.lights.forEach((l, i) => {
      l.position.copy(this.vines[i].bulb.position);
      l.position.y += 0.25;
      l.intensity = 0.5 + w * 2 + re * 0.8;
    });
  }

  tip(out: THREE.Vector3) {
    return out.copy(this.tipPos);
  }
}
