import * as THREE from "three";
import { Plant, Thorns, extend, makeJaw, orient, strikePath } from "./base";
import { Tube, blobGeo, hornGeo, instanced, merge, mesh, morphPetalGeo, placeInstance, tubeGeo } from "../geo";
import { ivory, organic, petalMaterial, skinTextures } from "../materials";
import { V, lerp, rng, smooth, spline } from "../util";

export class Snapper extends Plant {
  info = {
    id: "snapper",
    name: "Multi-Stamen Snapper",
    latin: "Dionaea polystamina",
    disguise: "a white-and-pink tulip bud on a knotted woody shrub",
    attack: "six whip stamens with red jaw-heads",
    color: "#f4a8c8",
  };
  private petals: { pivot: THREE.Group; m: THREE.Mesh }[] = [];
  private stamens: {
    tube: Tube;
    jaw: ReturnType<typeof makeJaw>;
    base: THREE.Vector3;
    ang: number;
    h: number;
    off: THREE.Vector3;
  }[] = [];
  private florets: THREE.InstancedMesh;
  private tipPos = V(0, 2, 0);

  constructor() {
    super();
    this.detect = 5.5;
    this.maxReach = 5.2;
    this.maw.set(0, 2.5, 0.5);
    this.labTarget.set(0.4, 1.3, 3.4);
    this.closeUp = { at: V(0.2, 2.45, 0.9), dist: 5.4, dir: V(0.6, 0.22, 0.8) };
    this.restCloseUp = { at: V(0, 2.2, 0), dist: 2.8, dir: V(0.45, 0.25, 1) };
    const r = rng(11);

    // --- twisted woody root base ---
    const barkTex = skinTextures("bark", "#3a281c", "#a88468", "#46552c", 8);
    const bark = organic("#f2dcc8", { tex: barkTex, rough: 0.92, bump: 9, repeat: [3, 0.9] });
    const wood: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 5; k++) {
      const a0 = (k / 5) * Math.PI * 2;
      wood.push(
        tubeGeo(
          (s, o) => {
            const rr = lerp(1.15, 0.1, smooth(0, 0.42, s)) + 0.12 * smooth(0.7, 1, s);
            const a = a0 + s * 4.2 + Math.sin(s * 9 + k) * 0.12;
            return o.set(Math.cos(a) * rr, lerp(-0.12, 1.75, Math.pow(s, 0.85)), Math.sin(a) * rr);
          },
          (s, a) =>
            (0.035 + 0.16 * smooth(0, 0.35, s) - 0.05 * s) *
            (1 + 0.14 * Math.sin(a * 5 + s * 30) + 0.1 * Math.sin(s * 47 + k * 2)),
          70,
          14,
        ),
      );
    }
    for (let k = 0; k < 11; k++) {
      const a = r() * Math.PI * 2,
        len = 0.8 + r() * 0.8;
      wood.push(
        tubeGeo(
          (s, o) =>
            o.set(
              Math.cos(a + Math.sin(s * 4) * 0.3) * (0.4 + s * len),
              0.22 * (1 - s) + Math.sin(s * 9) * 0.04 - 0.04 * s,
              Math.sin(a + Math.sin(s * 4) * 0.3) * (0.4 + s * len),
            ),
          (s) => 0.07 * (1 - s) + 0.008,
          22,
          8,
        ),
      );
    }
    this.group.add(mesh(merge(wood), bark));
    const moss = organic("#3f6a24", { rough: 1, sss: 0.3 });
    const mg = blobGeo(1, 0.35, 5, 2);
    const mossI = instanced(mg, moss, 60);
    for (let i = 0; i < 60; i++) {
      const s = 0.2 + r() * 0.65;
      const a = r() * 7;
      const rr = lerp(1.15, 0.1, smooth(0, 0.42, s)) + 0.12;
      placeInstance(
        mossI,
        i,
        V(Math.cos(a) * rr, lerp(-0.12, 1.75, Math.pow(s, 0.85)), Math.sin(a) * rr),
        V(Math.cos(a), 0.4, Math.sin(a)),
        V(0.05 + r() * 0.04, 0.02, 0.05 + r() * 0.04),
      );
    }
    this.group.add(mossI);

    // receptacle
    const rec = mesh(
      blobGeo(0.5, 0.1, 4, 5),
      organic("#f0d0a8", { tex: barkTex, rough: 0.8, bump: 6 }),
    );
    rec.scale.set(1, 0.55, 1);
    rec.position.y = 1.75;
    this.group.add(rec);

    // --- serrated curling petals ---
    const petalMat = petalMaterial(
      {
        inner: [
          [0, "#d9c98a"],
          [0.3, "#f6f1e4"],
          [0.62, "#f4ece8"],
          [0.85, "#e597c6"],
          [1, "#a5347c"],
        ],
        outer: [
          [0, "#77804a"],
          [0.35, "#d9d4cc"],
          [0.75, "#dcc2d4"],
          [1, "#8c2a68"],
        ],
        vein: "#b4628f",
        veinAlpha: 0.32,
        speckle: "#d3701a",
        speckleN: 260,
        speckleMax: 0.42,
      },
      { sss: 0.55, rough: 0.5, coat: 0.2 },
    );
    const toothMat = organic("#9c4b80", { rough: 0.35, coat: 0.5, sss: 0.5 });
    const geo = morphPetalGeo(
      {
        length: 1.95,
        width: 1.2,
        cup: 0.55,
        lift: 0.06,
        curl: 0.42,
        tipCurl: 1.3,
        thick: 0.09,
        k: 1.05,
        m: 0.85,
        ruffle: 0.03,
        nu: 44,
        nv: 18,
        teeth: { n: 11, len: 0.24, r: 0.045, from: 0.28, to: 0.95, up: 0.8 },
      },
      { lift: 1.22, curl: 0.75, tipCurl: -0.2, cup: 0.85, width: 1.12 },
    );
    for (let i = 0; i < 5; i++) {
      const pivot = new THREE.Group();
      pivot.position.y = 1.78;
      pivot.rotation.y = (i / 5) * Math.PI * 2 + 0.62;
      const m = mesh(geo, [petalMat, toothMat]);
      m.position.z = 0.22;
      pivot.add(m);
      this.group.add(pivot);
      this.petals.push({ pivot, m });
    }

    // orange floret carpet
    const floretGeo = merge([
      hornGeo(V(), V(0, 1, 0), V(0.1, 0, 0), 0.2, 0.02, 5, 6),
      new THREE.SphereGeometry(0.022, 8, 6).translate(0.02, 0.19, 0),
    ]);
    const orange = organic("#f08a18", { rough: 0.45, emissive: "#8a3000", emissiveIntensity: 0.5, sss: 0.6 });
    this.florets = instanced(floretGeo, orange, 420);
    for (let i = 0; i < 420; i++) {
      const a = i * 2.39996,
        d = Math.sqrt(i / 420) * 0.62;
      placeInstance(
        this.florets,
        i,
        V(Math.cos(a) * d, 1.99 - d * d * 0.35, Math.sin(a) * d),
        V(Math.cos(a) * d, 1, Math.sin(a) * d),
        0.6 + r() * 0.7,
      );
    }
    this.group.add(this.florets);

    // --- whip stamens with jaw heads ---
    const stalk = organic("#6a2638", { rough: 0.32, coat: 0.7, sss: 0.3 });
    const jawMat = petalMaterial(
      {
        inner: [
          [0, "#4a0008"],
          [0.5, "#c80f2a"],
          [1, "#ff4a55"],
        ],
        outer: [
          [0, "#6a2638"],
          [0.5, "#d8436a"],
          [1, "#ff9ab0"],
        ],
        vein: "#59000e",
        veinAlpha: 0.6,
      },
      { sss: 0.9, rough: 0.3, coat: 0.8, emissive: 0.14 },
    );
    const fang = ivory();
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + 0.3;
      const tube = new Tube(64, 10, 1);
      const jaw = makeJaw(
        {
          length: 0.42,
          width: 0.4,
          cup: 0.95,
          curl: 0.65,
          lift: -0.1,
          thick: 0.055,
          base: 0.3,
          k: 0.8,
          m: 0.6,
          nu: 20,
          nv: 12,
          teeth: { n: 8, len: 0.11, r: 0.02, from: 0.2, to: 0.96, up: 1.1 },
        },
        jawMat,
        fang,
      );
      this.group.add(tube.mesh(stalk), jaw.group);
      this.stamens.push({
        tube,
        jaw,
        ang,
        base: V(Math.cos(ang) * 0.17, 1.9, Math.sin(ang) * 0.17),
        h: 1.6 + r() * 1.1,
        off: V(Math.cos(ang) * 0.9, Math.sin(ang) * 0.55 + 0.1, (r() - 0.5) * 0.7),
      });
    }
    // short inner tubes
    const stubs: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 9; i++) {
      const a = i * 0.7;
      const p = spline([
        V(Math.cos(a) * 0.1, 1.85, Math.sin(a) * 0.1),
        V(Math.cos(a) * 0.25, 2.25, Math.sin(a) * 0.25),
        V(Math.cos(a + 0.5) * 0.45, 2.3 + r() * 0.15, Math.sin(a + 0.5) * 0.45),
      ]);
      stubs.push(tubeGeo(p, (s) => 0.045 - 0.008 * s, 20, 9));
    }
    this.stubs = mesh(merge(stubs), stalk);
    this.group.add(this.stubs);
    const thorns = new Thorns(organic("#4a3022", { rough: 0.7 }), 40, 4);
    const tmp = new Tube(40, 6);
    tmp.update(
      (s, o) => o.set(Math.cos(s * 9) * 0.25, 0.3 + s * 1.3, Math.sin(s * 9) * 0.25),
      () => 0.08,
    );
    thorns.update(tmp, 0.14);
    this.group.add(thorns.mesh);
    this.animate(0);
  }
  private stubs: THREE.Mesh;

  animate(t: number) {
    const w = smooth(0, 1, this.wake);
    const re = this.reach;
    for (let i = 0; i < this.petals.length; i++) {
      const p = this.petals[i];
      p.m.morphTargetInfluences![0] = 1 - w;
      p.pivot.scale.setScalar(lerp(0.66, 1, w));
      p.m.rotation.x = Math.sin(t * 1.3 + i * 1.7) * 0.035 * w - re * 0.06;
    }
    this.florets.scale.set(lerp(0.3, 1, w), 1, lerp(0.3, 1, w));
    this.stubs.scale.set(lerp(0.3, 1, w), lerp(0.8, 1, w), lerp(0.3, 1, w));
    this.stubs.position.y = (1 - w) * 0.35;
    const goal = V();
    this.clampTarget(V(0, 1.9, 0), goal);
    this.stamens.forEach((s, i) => {
      const { base, ang } = s;
      const coil = (u: number, o: THREE.Vector3) => {
        const a = ang + u * 7;
        const rr = 0.17 * Math.sin(u * Math.PI) + 0.03;
        o.set(base.x * (1 - u) + Math.cos(a) * rr, base.y + u * 0.62, base.z * (1 - u) + Math.sin(a) * rr);
        return o;
      };
      // awakened pose: tall swaying crown, as in the reference
      const crown = (u: number, o: THREE.Vector3) => {
        const spread = 1.35 * Math.pow(u, 1.5);
        return o.set(
          base.x + Math.cos(ang) * spread + Math.sin(u * 7 + i + t * 1.2) * 0.2 * u,
          base.y + u * s.h - 0.25 * Math.pow(u, 6),
          base.z + Math.sin(ang) * spread + Math.cos(u * 6 + i + t) * 0.2 * u,
        );
      };
      const rest = (u: number, o: THREE.Vector3) => {
        coil(u, o);
        if (w > 0) o.lerp(crown(u, this._v), smooth(0.2, 1, w));
        return o;
      };
      const k = i === 0 ? 0.1 : 0.8;
      const end = goal.clone().addScaledVector(s.off, k * (1 - this.snap * 0.6));
      end.y += Math.sin(t * 5 + i) * 0.06;
      const atk = strikePath(base, V(Math.cos(ang) * 0.5, 1, Math.sin(ang) * 0.5).normalize(), end, {
        arch: 0.55 + (i % 3) * 0.2,
        und: 0.2 * (1 - this.snap),
        phase: t * 7 + i,
      });
      // half the heads lunge, the others rear up and keep snapping
      const lunges = i === 0 || i === 2 || i === 4;
      s.tube.update(lunges ? extend(rest, atk, re) : rest, (u) => 0.05 - 0.018 * u + 0.012 * Math.sin(u * 90) * (1 - u) * 0.3);
      const n = s.tube.seg;
      s.jaw.group.position.copy(s.tube.centers[n]);
      orient(s.jaw.group, s.tube.tangents[n]);
      s.jaw.group.scale.setScalar(lerp(0.4, 1, w) * (1 + re * 0.25));
      const gape = 0.08 + w * 0.42 + re * 0.45 + Math.sin(t * 4 + i) * 0.08 * w;
      s.jaw.open(this.snap > 0 && lunges ? lerp(gape, 0.12, this.snap) : gape);
      if (i === 0) this.tipPos.copy(s.tube.centers[n]);
    });
  }
  private _v = V();

  tip(out: THREE.Vector3) {
    return out.copy(this.tipPos);
  }
}
