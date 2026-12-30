import * as THREE from "three";
import { Plant, Thorns, extend, orient, radialPetal, strikePath } from "./base";
import { Tube, blobGeo, hornGeo, merge, mesh, morphPetalGeo, petalGeo, tubeGeo } from "../geo";
import { glow, ivory, organic, petalMaterial, skinTextures, slime } from "../materials";
import { V, lerp, rng, smooth, spline } from "../util";

export class Runner extends Plant {
  info = {
    id: "runner",
    name: "Barbed Vine-Runner",
    latin: "Rubus linguavorax",
    disguise: "a bramble thicket with one closed pink blossom",
    attack: "triple whip-tongues that shoot out and coil",
    color: "#5ab0ff",
  };
  private neck = new Tube(60, 16, 1.2);
  private neckThorns: Thorns;
  private bloom = new THREE.Group();
  private petals: THREE.Mesh[] = [];
  private star: THREE.Mesh[] = [];
  private tongues: { t: Tube; blade: THREE.Group; rest: THREE.Vector3[] }[] = [];
  private fils: { t: Tube; dot: THREE.Mesh; a: number }[] = [];
  private arches = new THREE.Group();
  private tipPos = V();

  constructor() {
    super();
    this.detect = 6.2;
    this.maxReach = 6;
    this.maw.set(0, 2.0, 1.0);
    this.labTarget.set(1.1, 1.2, 3.8);
    this.closeUp = { at: V(0.1, 2.2, 0.7), dist: 3.6, dir: V(0.45, 0.15, 1) };
    this.restCloseUp = { at: V(0, 1.35, 0.3), dist: 2.4, dir: V(0.2, 0.42, 1) };
    const r = rng(67);

    const vineTex = skinTextures("fiber", "#64204e", "#e0789c", "#7a9a40", 55);
    const vine = organic("#f4cce0", { tex: vineTex, rough: 0.5, coat: 0.35, bump: 6, repeat: [3, 0.7], sss: 0.2 });
    const thorn = organic("#d8a070", { rough: 0.3, coat: 0.6, sss: 0.4 });

    // --- arching barbed root-vines ---
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * Math.PI * 2 + r() * 0.4;
      const a2 = a + 1.0 + r() * 1.2;
      const R1 = 1.5 + r() * 1.9,
        R2 = 0.4 + r() * 1.8;
      // taller behind the blossom, low in front so it stays visible
      const front = Math.max(0, Math.sin((a + a2) / 2));
      const h = (0.35 + r() * 1.5) * (1 - front * 0.6);
      const wob = r() * 6;
      const tube = new Tube(56, 12, 1);
      const p = spline([
        V(Math.cos(a2) * R2 * 0.5, -0.25, Math.sin(a2) * R2 * 0.5),
        V(Math.cos(a2) * R2 * 0.7, h * 0.7, Math.sin(a2) * R2 * 0.7),
        V(Math.cos((a + a2) / 2) * R1 * 0.75, h, Math.sin((a + a2) / 2) * R1 * 0.75),
        V(Math.cos(a) * R1, h * 0.55, Math.sin(a) * R1),
        V(Math.cos(a) * R1 * 1.2, -0.25, Math.sin(a) * R1 * 1.2),
      ]);
      const R = 0.07 + r() * r() * 0.2;
      // every third cane ends in a free, curling barbed tip
      const free = i % 3 === 0;
      tube.update(
        (s, o) => {
          p(s, o);
          o.x += Math.sin(s * 11 + wob) * 0.14 * Math.sin(Math.PI * s);
          o.z += Math.cos(s * 9 + wob) * 0.14 * Math.sin(Math.PI * s);
          if (free && s > 0.6) o.y += Math.pow((s - 0.6) / 0.4, 2) * (1.1 + h * 0.4);
          return o;
        },
        (s, an) => R * (free ? 1 - 0.92 * s : 1 - 0.35 * s) * (1 + 0.14 * Math.sin(an * 4 + s * 25) + 0.07 * Math.sin(s * 60)),
      );
      this.arches.add(tube.mesh(vine));
      const th = new Thorns(thorn, 34, i + 3);
      th.update(tube, 0.17, 0.1, 0.92);
      this.arches.add(th.mesh);
    }
    const spikes: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 14; i++) {
      const a = r() * 7,
        d = 1 + r() * 2;
      spikes.push(hornGeo(V(Math.cos(a) * d, -0.1, Math.sin(a) * d), V(Math.cos(a) * 0.4, 1, Math.sin(a) * 0.4), V(r() * 0.3 - 0.15, 0, r() * 0.3 - 0.15), 0.35 + r() * 0.8, 0.07 + r() * 0.08, 10, 8));
    }
    this.arches.add(mesh(merge(spikes), vine));
    this.group.add(this.arches);
    this.group.add(this.neck.mesh(vine));
    this.neckThorns = new Thorns(thorn, 30, 8);
    this.group.add(this.neckThorns.mesh);

    // --- blossom ---
    const pink = petalMaterial(
      {
        inner: [
          [0, "#5a0840"],
          [0.25, "#c0145c"],
          [0.55, "#f8306c"],
          [0.8, "#ff6a80"],
          [1, "#d81870"],
        ],
        outer: [
          [0, "#40183c"],
          [0.5, "#a8185c"],
          [1, "#e83880"],
        ],
        vein: "#8a0448",
        veinAlpha: 0.45,
        speckle: "#ff9ac0",
        speckleN: 180,
        speckleMax: 0.75,
      },
      { sss: 0.85, rough: 0.38, coat: 0.5, emissive: 0.08 },
    );
    const petal = morphPetalGeo(
      { length: 1.6, width: 0.72, cup: 0.45, lift: 0.35, curl: -0.55, tipCurl: -1.0, thick: 0.065, k: 0.7, m: 1, serr: 0.12, serrN: 7, ridge: -0.04, side: 0.14, base: 0.35, nv: 18 },
      { lift: 1.2, curl: 0.45, tipCurl: 0.3, side: 0 },
    );
    for (let i = 0; i < 6; i++) {
      const p = radialPetal(petal, pink, (i / 6) * Math.PI * 2 + 0.1, (i % 2) * 0.06, 0.15);
      this.bloom.add(p.pivot);
      this.petals.push(p.mesh);
    }
    const green = petalMaterial(
      {
        inner: [
          [0, "#24380c"],
          [0.6, "#6a9a28"],
          [1, "#c0c048"],
        ],
        outer: [
          [0, "#1c2c0c"],
          [0.6, "#56782a"],
          [1, "#a85a48"],
        ],
        vein: "#d0e080",
        veinAlpha: 0.5,
      },
      { sss: 0.7 },
    );
    const bract = petalGeo({ length: 1.05, width: 0.45, cup: 0.5, lift: 0.0, curl: -0.3, tipCurl: -0.8, thick: 0.06, k: 0.7, serr: 0.4, serrN: 7 });
    for (let i = 0; i < 9; i++) this.bloom.add(radialPetal(bract, green, (i / 9) * Math.PI * 2 + 0.55, -0.2, 0.15).pivot);
    const blue = petalMaterial(
      {
        inner: [
          [0, "#14043a"],
          [0.35, "#6a30c0"],
          [0.7, "#3a7ae8"],
          [1, "#70d0f0"],
        ],
        outer: [
          [0, "#240850"],
          [1, "#4068c0"],
        ],
        vein: "#b0e8ff",
        veinAlpha: 0.55,
      },
      { sss: 0.8, rough: 0.35, coat: 0.6, emissive: 0.18 },
    );
    const fang = ivory();
    const s1 = morphPetalGeo({ length: 0.82, width: 0.34, cup: 0.55, lift: 0.5, curl: -0.4, tipCurl: -0.3, thick: 0.055, k: 0.6, m: 1, serr: 0.3, serrN: 5, base: 0.5, teeth: { n: 4, len: 0.11, r: 0.026, from: 0.18, to: 0.6, up: 1.3 } }, { lift: 1.45, curl: 0.3, tipCurl: 0.2 });
    const s2 = morphPetalGeo({ length: 0.48, width: 0.25, cup: 0.6, lift: 0.85, curl: -0.1, tipCurl: -0.3, thick: 0.045, k: 0.6, m: 1, base: 0.6, teeth: { n: 3, len: 0.08, r: 0.018, from: 0.25, to: 0.7, up: 1.3 } }, { lift: 1.55, curl: 0.3 });
    for (let i = 0; i < 7; i++) {
      for (const [g, z, off] of [
        [s1, 0.16, 0],
        [s2, 0.24, 0.45],
      ] as const) {
        const p = radialPetal(g, [blue, fang] as unknown as THREE.Material, (i / 7) * Math.PI * 2 + off, z, 0.1);
        this.bloom.add(p.pivot);
        this.star.push(p.mesh);
      }
    }
    const throat = mesh(blobGeo(0.2, 0.15, 5, 3), organic("#12021c", { rough: 0.2, coat: 1 }));
    throat.position.z = 0.1;
    this.bloom.add(throat);
    const teeth: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      teeth.push(hornGeo(V(Math.cos(a) * 0.17, Math.sin(a) * 0.17, 0.24), V(-Math.cos(a), -Math.sin(a), 0.9), V(0, 0, 0.2), 0.13 + (i % 3 ? 0 : 0.07), 0.026, 6, 7));
    }
    this.bloom.add(mesh(merge(teeth), fang));
    const sl = slime("#ff80b0", 0.6);
    const drips: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 12; i++) {
      const a = Math.PI * (1.05 + r() * 0.9),
        d = 0.55 + r() * 0.65;
      const p = V(Math.cos(a) * d, Math.sin(a) * d, 0.2 + d * 0.15);
      const len = 0.08 + r() * 0.3;
      drips.push(tubeGeo((s, o) => o.set(p.x, p.y - s * len, p.z), (s) => 0.005 + 0.025 * Math.pow(s, 6) * (1 - Math.pow(s, 30)), 14, 7));
    }
    this.bloom.add(mesh(merge(drips), sl));
    this.group.add(this.bloom);

    // cyan filaments
    const cyan = organic("#70e8d8", { rough: 0.25, coat: 0.8, emissive: "#108a80" });
    const cyanGlow = glow("#40fff0", 1.6);
    for (let i = 0; i < 4; i++) {
      const t = new Tube(30, 7);
      const dot = mesh(blobGeo(0.04, 0.1, 3, 2), cyanGlow);
      this.group.add(t.mesh(cyan), dot);
      this.fils.push({ t, dot, a: (i / 4) * Math.PI * 2 + 0.7 });
    }

    // --- whip tongues ---
    const tongueCanvas = document.createElement("canvas");
    tongueCanvas.width = 64;
    tongueCanvas.height = 512;
    const cg = tongueCanvas.getContext("2d")!;
    const gr = cg.createLinearGradient(0, 512, 0, 0);
    gr.addColorStop(0, "#5a2a90");
    gr.addColorStop(0.4, "#3a78e0");
    gr.addColorStop(0.75, "#a040c0");
    gr.addColorStop(1, "#ff3a88");
    cg.fillStyle = gr;
    cg.fillRect(0, 0, 64, 512);
    for (let i = 0; i < 260; i++) {
      cg.fillStyle = "rgba(255,200,240,0.3)";
      cg.fillRect(r() * 64, r() * 512, 2, 4);
    }
    const tmap = new THREE.CanvasTexture(tongueCanvas);
    tmap.colorSpace = THREE.SRGBColorSpace;
    const tongueMat = new THREE.MeshPhysicalMaterial({ map: tmap, roughness: 0.18, clearcoat: 1, emissive: "#ffffff", emissiveMap: tmap, emissiveIntensity: 0.14 });
    const tipMat = organic("#ff2a80", { rough: 0.15, coat: 1, sss: 1, emissive: "#60002a" });
    const rests = [
      [V(0.7, 1.0, 0.9), V(2.0, 0.6, 0.6), V(1.8, 0.14, 1.9)],
      [V(-0.8, 1.2, 0.8), V(-2.1, 1.0, 0.0), V(-2.2, 0.16, 1.4)],
      [V(0.2, 0.6, 1.3), V(-0.5, 0.25, 2.0), V(0.5, 0.14, 2.4)],
    ];
    const bladeGeo = petalGeo({ length: 0.42, width: 0.2, cup: 0.5, curl: 0.5, thick: 0.08, k: 0.8, m: 0.8, base: 0.5 });
    rests.forEach((rest) => {
      const t = new Tube(120, 10, 0.14);
      const blade = new THREE.Group();
      blade.add(mesh(bladeGeo, tipMat));
      for (let k = 0; k < 4; k++) {
        const bead = mesh(new THREE.SphereGeometry(0.028 - k * 0.003, 12, 8), sl);
        bead.position.set((k % 2 ? 1 : -1) * 0.04, -0.04 - k * 0.012, 0.06 + k * 0.08);
        blade.add(bead);
      }
      this.group.add(t.mesh(tongueMat), blade);
      this.tongues.push({ t, blade, rest });
    });
    this.animate(0);
  }

  animate(t: number) {
    const w = smooth(0, 1, this.wake);
    const re = this.reach;
    const goal = this.clampTarget(V(0, 1.9, 0), V());
    const top = V(Math.sin(t * 0.8) * 0.15 * w, lerp(1.3, 2.3, w) + Math.sin(t * 1.3) * 0.06 * w, lerp(0.15, 0.35, w));
    top.lerp(V(goal.x * 0.25, 2.1, goal.z * 0.32), re);
    this.neck.update(
      spline([V(0, -0.2, -0.8), V(0.3 * w, lerp(0.3, 1.0, w), -0.95), V(-0.2 * w, top.y * 0.9, -0.75), top.clone().add(V(0, 0, -0.25))]),
      (s) => 0.24 - 0.1 * s,
    );
    this.neckThorns.update(this.neck, 0.16, 0.1, 0.85);
    this.bloom.position.copy(top);
    const look = V(0.05, lerp(0.9, 0.05, w), 0.75).normalize();
    if (re > 0) look.lerp(goal.clone().sub(top).normalize(), re * 0.75).normalize();
    orient(this.bloom, look);
    this.bloom.scale.setScalar(lerp(0.62, 1, w));
    for (const p of this.petals) p.morphTargetInfluences![0] = 1 - w;
    for (const p of this.star) p.morphTargetInfluences![0] = (1 - w) * 0.9 + this.snap * 0.5;
    this.arches.scale.y = 1 + Math.sin(t * 1.5) * 0.02 * w + w * 0.08;

    this.bloom.updateMatrix();
    const bm = this.bloom.matrix;
    const mouth = V(0, 0, 0.2).applyMatrix4(bm);
    const dir = V(0, 0, 1).applyQuaternion(this.bloom.quaternion);
    this.tongues.forEach((g, i) => {
      const hidden = (s: number, o: THREE.Vector3) => o.copy(mouth).addScaledVector(dir, -0.25 + s * 0.3);
      const lash = spline([
        mouth.clone(),
        g.rest[0].clone().setY(g.rest[0].y + Math.sin(t * 1.6 + i) * 0.25 + 0.6),
        g.rest[1].clone().setY(g.rest[1].y + Math.sin(t * 2 + i * 2) * 0.35 + 0.7),
        g.rest[2].clone().setY(g.rest[2].y + Math.sin(t * 2.4 + i) * 0.3 + 0.55),
      ]);
      // disguised: the tongues lie coiled away inside the closed blossom
      const tmp = V();
      const idle = (s: number, o: THREE.Vector3) => {
        hidden(s, o);
        if (w > 0.15) o.lerp(lash(s * smooth(0.2, 1, this.wake), tmp), smooth(0.15, 0.6, this.wake));
        return o;
      };
      const off = [V(0, 0, 0), V(-0.55, 0.55, -0.25), V(0.3, -0.6, -0.1)][i];
      const atk = strikePath(mouth, dir, goal.clone().addScaledVector(off, 1 - this.snap * 0.7), {
        arch: [0.6, 1.1, -0.35][i],
        und: 0.3 * (1 - this.snap),
        phase: t * 10 + i * 2,
        sway: [0.6, -0.9, 0.2][i],
        wrap: i === 2 ? 0 : 0.3,
        wrapR: i === 0 ? 0.34 : 0.44,
      });
      g.t.update(extend(idle, atk, re), (s) => 0.068 - 0.036 * s, 0.75);
      const n = g.t.seg;
      g.blade.position.copy(g.t.centers[n]);
      orient(g.blade, g.t.tangents[n]);
      g.blade.scale.setScalar(Math.max(0.05, w));
      if (i === 0) this.tipPos.copy(g.t.centers[n]);
    });
    if (re > 0.6) this.tipPos.lerp(goal, smooth(0.6, 0.85, re));

    this.fils.forEach((f, i) => {
      const len = lerp(0.05, 1, w);
      f.t.update(
        (s, o) =>
          o
            .set(
              Math.cos(f.a) * (0.1 + s * s * 0.75 * len) + Math.sin(s * 6 + t * 2 + i) * 0.1 * s,
              Math.sin(f.a) * (0.1 + s * s * 0.75 * len) + Math.cos(s * 5 + t * 1.7 + i) * 0.1 * s,
              0.2 + Math.sin(s * 2.2) * 0.75 * len,
            )
            .applyMatrix4(bm),
        (s) => (0.022 * (1 - s) + 0.008) * len,
      );
      f.dot.position.copy(f.t.centers[f.t.seg]);
      f.dot.scale.setScalar(len);
    });
  }

  tip(out: THREE.Vector3) {
    return out.copy(this.tipPos);
  }
}
