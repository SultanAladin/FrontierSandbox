import * as THREE from "three";
import { Plant, Thorns, orient, radialPetal } from "./base";
import { Tube, blobGeo, hornGeo, instanced, merge, mesh, morphPetalGeo, petalGeo, placeInstance, tubeGeo } from "../geo";
import { ivory, organic, petalMaterial, skinTextures, slime } from "../materials";
import { V, lerp, rng, smooth, spline } from "../util";

export class Burrower extends Plant {
  info = {
    id: "burrower",
    name: "Burrowing Flower-Maw",
    latin: "Serpentiflora abyssi",
    disguise: "a small pink bud in a ground rosette — the body is buried",
    attack: "erupting serpent body, petal jaws, fangs and tongue",
    color: "#ff6a3c",
  };
  private body = new Tube(130, 30, 1.6);
  private coil = new Tube(70, 22, 1.6);
  private head = new THREE.Group();
  private frill: THREE.Mesh[] = [];
  private jawUp = new THREE.Group();
  private jawLo = new THREE.Group();
  private tongue = new Tube(70, 14, 2);
  private tongueTips: Tube[] = [new Tube(16, 8), new Tube(16, 8)];
  private whisk: { t: Tube; a: number }[] = [];
  private spikes: THREE.InstancedMesh;
  private coilSpikes: Thorns;
  private soil: THREE.InstancedMesh;
  private clods: { v: THREE.Vector3; r: number; s: number }[] = [];
  private burst = 10;
  private lastT = 0;
  private lastWake = 0;
  private tipPos = V();
  private rosette = new THREE.Group();
  private eyes: THREE.Mesh[] = [];

  constructor() {
    super();
    this.detect = 6.5;
    this.maxReach = 6.2;
    this.maw.set(0, 1.6, 0.6);
    this.labTarget.set(1.0, 1.1, 4.0);
    this.closeUp = { at: V(0.8, 1.6, 3.0), dist: 4.3, dir: V(-0.65, 0.12, 0.85) };
    this.restCloseUp = { at: V(0, 0.45, 0), dist: 2.3, dir: V(0.45, 0.55, 1) };
    const r = rng(31);
    const scales = skinTextures("scale", "#3a0612", "#b4283a", "#e8663a", 9);
    const hide = organic("#e8b0a8", { tex: scales, rough: 0.42, coat: 0.45, bump: 8, repeat: [5, 1], sss: 0.25 });
    this.group.add(this.body.mesh(hide), this.coil.mesh(hide));

    const spineMat = organic("#8a1430", { rough: 0.3, coat: 0.6, sss: 0.7 });
    const fin = hornGeo(V(0, -0.1, 0), V(0, 1, 0), V(0, 0, -0.55), 1, 0.2, 9, 8);
    fin.scale(0.45, 1, 1.25);
    this.spikes = instanced(fin, spineMat, 36);
    this.coilSpikes = new Thorns(spineMat, 40, 9, fin);
    this.group.add(this.spikes, this.coilSpikes.mesh);

    // ---------- head ----------
    const paint = (a: string, b: string, c: string, seed: number) =>
      petalMaterial(
        {
          inner: [
            [0, "#5a0416"],
            [0.3, a],
            [0.7, b],
            [1, c],
          ],
          outer: [
            [0, "#2c0410"],
            [0.6, "#8c1a34"],
            [1, c],
          ],
          vein: "#70001c",
          veinAlpha: 0.55,
          seed,
        },
        { sss: 0.8, rough: 0.42, coat: 0.4, emissive: 0.07 },
      );
    const outer = paint("#c01840", "#f0521c", "#e8209a", 2);
    const inner = paint("#e02818", "#ff8a22", "#c8105a", 3);
    const crest = paint("#d01860", "#f840a0", "#ff90c8", 4);
    const g1 = morphPetalGeo(
      { length: 1.5, width: 0.55, cup: 0.45, lift: 0.3, curl: -0.3, tipCurl: -0.45, thick: 0.09, k: 0.65, m: 1.1, base: 0.5, serr: 0.28, serrN: 5, nv: 14 },
      { lift: 1.78, curl: 0.1, tipCurl: 0.5, width: 0.66 },
    );
    const g2 = morphPetalGeo(
      { length: 0.95, width: 0.4, cup: 0.5, lift: 0.55, curl: 0.05, tipCurl: -0.5, thick: 0.08, k: 0.65, m: 1, base: 0.5, serr: 0.18, serrN: 4 },
      { lift: 1.72, curl: 0.25, tipCurl: 0.2 },
    );
    for (let i = 0; i < 11; i++) {
      const p = radialPetal(g1, outer, (i / 11) * Math.PI * 2, -0.25, 0.38);
      p.pivot.scale.setScalar(0.85 + (i % 3) * 0.12);
      this.head.add(p.pivot);
      this.frill.push(p.mesh);
    }
    for (let i = 0; i < 9; i++) {
      const p = radialPetal(g2, inner, (i / 9) * Math.PI * 2 + 0.33, -0.05, 0.4);
      this.head.add(p.pivot);
      this.frill.push(p.mesh);
    }
    for (let i = -1; i <= 1; i++) {
      const p = radialPetal(g1, crest, Math.PI + i * 0.42, -0.45, 0.45);
      p.pivot.scale.setScalar(i === 0 ? 1.18 : 0.95);
      this.head.add(p.pivot);
      this.frill.push(p.mesh);
    }
    const skull = mesh(blobGeo(0.55, 0.08, 4, 6), hide);
    skull.scale.set(1, 0.92, 0.85);
    skull.position.z = -0.25;
    this.head.add(skull);
    const mouthMat = organic("#26020a", { rough: 0.3, coat: 0.8 });
    const throat = mesh(blobGeo(0.36, 0.08, 5, 4), mouthMat);
    throat.position.z = 0.08;
    this.head.add(throat);

    const fang = ivory();
    const gum = organic("#a81838", { rough: 0.22, coat: 0.9, sss: 0.5 });
    const jawGeo = petalGeo({ length: 0.92, width: 0.9, cup: 0.55, curl: 0.45, lift: -0.1, thick: 0.15, k: 0.55, m: 0.55, base: 0.75, nv: 20 });
    const lipSkin = paint("#8a0a26", "#c8203a", "#f06a30", 6);
    for (const [grp, dir] of [
      [this.jawUp, 1],
      [this.jawLo, -1],
    ] as const) {
      const lobe = mesh(jawGeo, lipSkin);
      if (dir > 0) lobe.rotation.z = Math.PI;
      grp.add(lobe);
      const teeth: THREE.BufferGeometry[] = [];
      // gumline arc with fangs
      const arc = (s: number, o: THREE.Vector3) => {
        const a = lerp(-1.35, 1.35, s);
        return o.set(Math.sin(a) * 0.37, -dir * 0.01, 0.34 + Math.cos(a) * 0.45);
      };
      for (let i = 0; i <= 14; i++) {
        const p = arc(i / 14, V());
        const big = i === 4 || i === 10;
        const len = big ? 0.42 : 0.13 + (i % 2) * 0.07;
        teeth.push(hornGeo(p, V(-p.x * 0.15, -dir, 0.18), V(0, 0, -0.35), len, big ? 0.085 : 0.033, 9, 9));
      }
      grp.add(mesh(merge(teeth), fang));
      grp.add(mesh(tubeGeo(arc, () => 0.06, 32, 10), gum));
      grp.position.set(0, dir * 0.12, 0.05);
      this.head.add(grp);
    }
    // eyes-like amber nodules
    const amber = new THREE.MeshPhysicalMaterial({ color: "#ffb000", emissive: "#ff7a00", emissiveIntensity: 1.6, roughness: 0.1, clearcoat: 1 });
    for (const sx of [-1, 1])
      for (let k = 0; k < 3; k++) {
        const e = mesh(new THREE.SphereGeometry(0.06 - k * 0.012, 16, 12), amber);
        e.position.set(sx * (0.34 + k * 0.08), 0.4 - k * 0.05, 0.14 - k * 0.11);
        this.head.add(e);
        this.eyes.push(e);
      }
    // green whiskers
    const green = organic("#86c832", { rough: 0.35, coat: 0.5, sss: 0.9 });
    for (let i = 0; i < 8; i++) {
      const t = new Tube(30, 7);
      this.whisk.push({ t, a: (i / 8) * Math.PI * 2 + 0.2 });
      this.head.add(t.mesh(green));
    }
    const tongueMat = organic("#d8305a", { rough: 0.2, coat: 1, sss: 0.7, tex: skinTextures("fiber", "#8a1438", "#ff7a98", undefined, 6), repeat: [3, 1], bump: 3 });
    this.head.add(this.tongue.mesh(tongueMat));
    for (const t of this.tongueTips) this.head.add(t.mesh(tongueMat));
    const sl = slime("#ffd8e0", 0.45);
    for (let i = 0; i < 5; i++) {
      const x = (i - 2) * 0.13;
      const strand = mesh(tubeGeo((s, o) => o.set(x + Math.sin(s * 3) * 0.02, lerp(0.12, -0.16, s), 0.66 - Math.abs(x) * 0.5 - Math.sin(Math.PI * s) * 0.05), (s) => 0.005 + 0.008 * Math.pow(Math.abs(s - 0.5) * 2, 3), 12, 6), sl);
      strand.name = "drool";
      this.head.add(strand);
    }
    this.group.add(this.head);

    // ---------- surface rosette, mound and soil ----------
    const leafMat = petalMaterial(
      {
        inner: [
          [0, "#1c3010"],
          [0.6, "#4a7426"],
          [1, "#8a9a3c"],
        ],
        outer: [
          [0, "#14200c"],
          [1, "#5a3a26"],
        ],
        vein: "#c0d080",
        veinAlpha: 0.45,
      },
      { sss: 0.4 },
    );
    const leaf = petalGeo({ length: 1.0, width: 0.36, lift: 0.55, curl: -0.8, cup: 0.45, thick: 0.035, serr: 0.2 });
    for (let i = 0; i < 12; i++) {
      const g = new THREE.Group();
      g.rotation.y = i * 2.4;
      const m = mesh(leaf, leafMat);
      m.position.z = 0.2;
      m.scale.setScalar(0.6 + r() * 0.6);
      g.add(m);
      this.rosette.add(g);
    }
    this.group.add(this.rosette);
    const dirt = organic("#d8b898", { rough: 1, tex: skinTextures("soil", "#3c2818", "#8a6440", "#54601e", 14), bump: 6 });
    const rockGeo = blobGeo(1, 0.45, 2.5, 1);
    const mound = instanced(rockGeo, dirt, 90);
    for (let i = 0; i < 90; i++) {
      const a = r() * 7,
        d = 0.45 + r() * 0.75;
      placeInstance(mound, i, V(Math.cos(a) * d, 0, Math.sin(a) * d), V(r() - 0.5, 1, r() - 0.5), 0.04 + r() * 0.1, r() * 6);
    }
    this.group.add(mound);
    this.soil = instanced(rockGeo, dirt, 160);
    for (let i = 0; i < 160; i++) {
      const a = r() * 7,
        sp = 0.5 + r() * 2.6;
      this.clods.push({ v: V(Math.cos(a) * sp, 2 + r() * 5, Math.sin(a) * sp), r: r() * 7, s: 0.025 + r() * r() * 0.14 });
    }
    this.group.add(this.soil);
    this.animate(0);
  }

  animate(t: number) {
    const dt = Math.max(0, Math.min(0.05, t - this.lastT));
    this.lastT = t;
    if (this.wake > 0.05 && this.lastWake <= 0.05) this.burst = 0;
    this.lastWake = this.wake;
    this.burst += dt;

    const w = smooth(0, 1, this.wake);
    const re = this.reach;
    const sw = Math.sin(t * 1.1);
    const goal = this.clampTarget(V(0, 1.6, 0), V());

    const buried = spline([V(0, -4.6, -1.4), V(0, -3.8, -1.0), V(0, -2.6, -0.5), V(0, -1.4, 0), V(0, 0.05, 0)]);
    const reared = spline([
      V(0, -1.0, -1.4),
      V(0.1, 0.8, -1.55),
      V(-0.5 + sw * 0.2, 2.2, -1.35),
      V(0.1 + sw * 0.25, 3.15, -0.4),
      V(0.35 + sw * 0.3, 2.75, 0.75),
    ]);
    const headGoal = goal.clone().add(V(-goal.x * 0.2, 0.35, -1.55));
    const lunge = spline([
      V(0, -1.0, -1.4),
      V(-0.3, 1.2, -1.7),
      V(-1.1, 3.1, -0.6),
      V(-0.2, lerp(3.3, headGoal.y, 0.35), headGoal.z * 0.5),
      headGoal,
    ]);
    const a = V(),
      b = V();
    const path = (s: number, o: THREE.Vector3) => {
      buried(s, o);
      // erupt: the body travels up out of the soil along its arc
      if (w > 0) o.lerp(reared(s * (0.35 + 0.65 * w), a), smooth(0, 0.35, this.wake));
      if (re > 0) o.lerp(lunge(s, b), smooth(0, 1, re));
      const env = Math.sin(Math.PI * s);
      o.x += Math.sin(s * 9 - t * 3) * (0.1 + re * 0.12) * env * w;
      return o;
    };
    this.body.update(path, (s) => lerp(0.62, 0.4, s) * lerp(0.45, 1, w) * (1 + 0.045 * Math.pow(Math.abs(Math.sin(s * 70)), 0.6)));
    const n = this.body.seg;
    const end = this.body.centers[n];

    const facing = V().copy(this.body.tangents[n]);
    facing.lerp(V(0, -0.05, 1), 0.6 * w);
    if (re > 0) facing.lerp(goal.clone().sub(end).normalize(), smooth(0.2, 1, re));
    if (w < 0.3) facing.lerp(V(0, 1, 0.02), 1 - w / 0.3);
    facing.normalize();
    this.head.position.copy(end);
    this.head.position.y += (1 - w) * 0.12;
    orient(this.head, facing, facing.y > 0.9 ? V(0, 0, -1) : V(0, 1, 0));
    const hs = lerp(0.36, 1.08, smooth(0, 0.7, this.wake));
    this.head.scale.setScalar(hs);

    for (const e of this.eyes) e.visible = this.wake > 0.3;
    for (const m of this.frill) m.morphTargetInfluences![0] = 1 - smooth(0.25, 1, this.wake);
    const gape = smooth(0.4, 1, this.wake) * (0.4 + 0.3 * re + Math.sin(t * 5) * 0.05) - this.snap * 0.3;
    const open = Math.max(0.02, gape);
    this.jawUp.rotation.x = -open;
    this.jawLo.rotation.x = open * 1.25;
    this.head.children.forEach((c) => {
      if (c.name === "drool") {
        c.scale.y = open * 2.2;
        c.visible = open > 0.2;
      }
    });

    // tongue in head space
    this.head.updateMatrix();
    const local = goal.clone().applyMatrix4(this.head.matrix.clone().invert());
    const idleTip = V(Math.sin(t * 2.3) * 0.25, -0.35 + Math.sin(t * 3.1) * 0.12, 1.25);
    const tipL = idleTip.lerp(local, smooth(0.55, 1, re));
    if (w < 0.6) tipL.set(0, 0, 0.3);
    const mouth = V(0, -0.08, 0.15);
    const tpath = (s: number, o: THREE.Vector3) => {
      o.lerpVectors(mouth, tipL, s);
      o.x += Math.sin(s * 8 - t * 6) * 0.11 * Math.sin(Math.PI * s);
      o.y += -Math.sin(Math.PI * s) * 0.22 + Math.sin(s * 6 - t * 4) * 0.05 * s;
      return o;
    };
    const thick = lerp(0.03, 0.11, w);
    this.tongue.update(tpath, (s) => thick * (1 - 0.45 * s), 0.55);
    const te = this.tongue.centers[this.tongue.seg],
      td = this.tongue.tangents[this.tongue.seg];
    this.tongueTips.forEach((fork, i) => {
      const sgn = i ? 1 : -1;
      fork.update(
        (s, o) => o.copy(te).addScaledVector(td, s * 0.35 * w).add(V(sgn * s * s * 0.18 * w, Math.sin(t * 7) * 0.05 * s, 0)),
        (s) => thick * 0.5 * (1 - s) + 0.005,
      );
    });
    this.tipPos.copy(te).applyMatrix4(this.head.matrix);

    this.whisk.forEach(({ t: tube, a }, i) => {
      const base = V(Math.cos(a) * 0.45, Math.sin(a) * 0.45, 0.02);
      tube.update(
        (s, o) =>
          o
            .copy(base)
            .multiplyScalar(1 + s * 1.5 * w)
            .add(V(Math.sin(s * 5 + t * 2 + i) * 0.18 * s, Math.cos(s * 4 + t * 2.4 + i) * 0.18 * s, (0.5 * s - 0.9 * s * s) * w)),
        (s) => (0.04 * (1 - s) + 0.006) * w + 0.001,
      );
    });

    // dorsal spines ride the body
    const up = V(),
      dir = V(),
      p = V();
    for (let i = 0; i < 36; i++) {
      const ring = Math.round(lerp(0.12, 0.9, i / 35) * n);
      const T = this.body.tangents[ring];
      up.set(0, 1, -0.6).addScaledVector(T, -T.dot(V(0, 1, -0.6)));
      if (up.lengthSq() < 0.01) up.set(0, 0, -1);
      up.normalize();
      p.copy(this.body.centers[ring]).addScaledVector(up, this.body.radii[ring] * 0.85);
      dir.copy(up).addScaledVector(T, -0.2);
      placeInstance(this.spikes, i, p, dir, (0.28 + 0.22 * Math.sin((i / 35) * Math.PI) + (i % 2) * 0.12) * lerp(0.2, 1, w));
    }
    this.spikes.instanceMatrix.needsUpdate = true;

    // rear coil breaking the surface
    const rise = smooth(0.2, 1, this.wake);
    const arc = spline([
      V(-2.6, -1.2, 0.2),
      V(-2.35, -0.5 + rise * 1.3, -0.6),
      V(-1.55, -0.9 + rise * 2.7, -1.7),
      V(-0.5, -0.6 + rise * 1.4, -2.55),
      V(0.1, -1.4, -2.8),
    ]);
    this.coil.update(
      (s, o) => {
        arc(s, o);
        o.y += Math.sin(t * 2 + s * 5) * 0.08 * rise - (1 - rise) * 0.8;
        return o;
      },
      (s) => (0.42 - 0.12 * s) * (1 + 0.045 * Math.pow(Math.abs(Math.sin(s * 40)), 0.6)),
    );
    this.coilSpikes.update(this.coil, 0.2 * lerp(0.2, 1, rise), 0.1, 0.9);
    this.rosette.children.forEach((g, i) => {
      g.children[0].rotation.x = -w * 0.0 + Math.sin(t * 1.4 + i) * 0.03;
      g.children[0].position.z = 0.2 + w * 0.45;
    });

    this.clods.forEach((c, i) => {
      const q = this.burst;
      const y = c.v.y * q - 6 * q * q;
      const live = y > 0 && q < 2;
      p.set(c.v.x * q * 0.8, live ? y : -1, c.v.z * q * 0.8);
      placeInstance(this.soil, i, p, c.v, live ? c.s : 0.0001, c.r + q * 5);
    });
    this.soil.instanceMatrix.needsUpdate = true;
  }

  /** freeze the soil burst for still renders */
  freezeBurst(q: number) {
    this.burst = q;
    this.lastWake = this.wake;
  }

  tip(out: THREE.Vector3) {
    return out.copy(this.tipPos);
  }
}
