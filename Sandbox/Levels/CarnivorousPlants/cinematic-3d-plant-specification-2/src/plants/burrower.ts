import * as THREE from "three";
import { V, blob, mesh, merge, mix, petal, ramp, rng, smooth, clamp, tubeGeo, noise, C, orient, horn, Tube } from "../engine/geo";
import { petalMat, surfaceMat, wetMat } from "../engine/materials";
import { Creature, Organ, strikePath, lookAlong, type Info, type Pose } from "./base";
import { facingPetal, hinge } from "./parts";

export class Burrower extends Creature {
  info: Info = {
    id: "burrower",
    name: "Burrowing Flower-Maw",
    latin: "Serpentiflora subterranea",
    disguise: "A flat coral rosette lying innocently in the soil.",
    attack: "Erupts from below like a serpent, petal-frill flared, forked tongue grasping.",
    trigger: 6.5,
    reach: 4.3,
  };
  private body: Organ;
  private tail: Organ;
  private tongue: Organ;
  private head = new THREE.Group();
  private jawU = new THREE.Group();
  private jawL = new THREE.Group();
  private frill = new THREE.Group();
  private frillP: THREE.Group[] = [];
  private spikes: THREE.Mesh[] = [];
  private tailSpikes: THREE.Mesh[] = [];
  private dirt: THREE.InstancedMesh;
  private dirtSeed: number[][] = [];
  private mound = new THREE.Group();

  constructor() {
    super();
    const rand = rng(37);
    const scaleM = surfaceMat("scale", { normalScale: new THREE.Vector2(1.6, 1.6) });
    const bc = ramp([[0, 0x3a1418], [0.4, 0x701c2a], [0.75, 0xa8303a], [1, 0xc4463c]]);
    const bodyCol = (t: number, a: number) =>
      bc(t).clone().multiplyScalar(0.8 + noise(a * 6, t * 50, 4) * 0.45).lerp(C(0xe0a47c), smooth(0.55, 0.95, -Math.sin(a)) * 0.75);
    const bare = new THREE.Group();
    this.body = new Organ(this.group, scaleM, bodyCol, bare, 170, 28, 9);
    this.tail = new Organ(this.group, scaleM, (t, a) => bodyCol(t * 0.6, a), undefined, 110, 18, 8);
    const spikeG = horn(0.55, 0.13, -1.1, 0x57121f, 0xe0483a, 8, 8);
    const hornM = surfaceMat("pore", { roughness: 0.35, clearcoat: 0.6 });
    for (let i = 0; i < 26; i++) this.spikes.push(mesh(spikeG, hornM, this.group));
    for (let i = 0; i < 14; i++) this.tailSpikes.push(mesh(spikeG, hornM, this.group));

    // ---------- head (local +Z = forward) ----------
    this.group.add(this.head);
    const skin = surfaceMat("scale", { roughness: 0.45 });
    const mouthM = petalMat(0xff2a3a, 0.2, { roughness: 0.45, clearcoat: 0.45 });
    const hc = ramp([[0, 0x8a2230], [0.5, 0xc8443a], [1, 0xe8804a]]);
    const skullBase = mesh(blob(0.55, 0.22, 4.5, (q) => hc(q.z + 0.4).clone(), 36, 28), skin, this.head);
    skullBase.scale.set(1.08, 0.95, 0.9);
    skullBase.position.z = -0.12;
    const jawGeo = (upper: boolean) =>
      petal({
        len: upper ? 1.35 : 1.15,
        wid: upper ? 1.12 : 0.94,
        thick: 0.2,
        profile: (u) => Math.pow(Math.cos((u * Math.PI) / 2.2), 0.5) * (1 - 0.2 * Math.sin(u * Math.PI)),
        curl: (u) => (upper ? -u * u * 0.6 : u * u * 0.65),
        cup: upper ? -0.62 : 0.6,
        rib: 0.05,
        color: (u, v, under) => {
          const outer = upper ? !under : under;
          if (outer) return hc(u).clone().lerp(C(0xe8357a), Math.max(0, 0.45 - Math.abs(v)) * 1.6).multiplyScalar(0.75 + noise(u * 24, v * 14, 5) * 0.55);
          return C(0x3a040c).lerp(C(0xc23048), Math.abs(v) * 0.6 + u * 0.4).multiplyScalar(0.85 + 0.3 * Math.abs(Math.sin(u * 40)));
        },
        teeth: { n: 9, len: 0.26, r: 0.055, color: 0xf6e4bc, tip: 0xc69a58, up: upper ? -2.4 : 2.4, from: 0.14 },
      });
    mesh(jawGeo(true), mouthM, this.jawU);
    mesh(jawGeo(false), mouthM, this.jawL);
    this.jawU.position.set(0, 0.14, 0.05);
    this.jawL.position.set(0, -0.14, 0.05);
    // fangs
    for (const sx of [-1, 1]) {
      mesh(orient(horn(0.6, 0.11, 0.55, 0xf4deb0, 0xfff5dc, 12, 10), V(sx * 0.27, -0.18, 1.02), V(sx * 0.1, -1, 0.2), Math.PI), wetMat({ roughness: 0.2 }), this.jawU);
      mesh(orient(horn(0.44, 0.085, 0.55, 0xe8cc98, 0xfff0cc, 12, 10), V(sx * 0.2, 0.14, 0.95), V(sx * 0.1, 1, 0.15)), wetMat({ roughness: 0.2 }), this.jawL);
      // brow horns + ridge
      for (let i = 0; i < 4; i++)
        mesh(orient(horn(0.72 - i * 0.11, 0.07, -0.9, 0x7a1c28, 0xffb060), V(sx * (0.24 + i * 0.045), 0.3 - i * 0.04, 0.05 + i * 0.22), V(sx * 0.35, 0.45, -1)), hornM, this.jawU);
      const eye = mesh(blob(0.075, 0.1, 8, () => C(0xffd030), 16, 12), new THREE.MeshStandardMaterial({ vertexColors: true, emissive: 0xff8800, emissiveIntensity: 1.6 }), this.jawU);
      eye.position.set(sx * 0.37, 0.3, 0.42);
    }
    this.head.add(this.jawU, this.jawL);
    const throat = mesh(blob(0.3, 0.2, 9, () => C(0x140106), 20, 16), wetMat({ roughness: 0.3 }), this.head);
    throat.position.z = 0.3;
    // whiskers
    const green = surfaceMat("skin");
    const gc = ramp([[0, 0x2c5018], [1, 0xb6e24a]]);
    for (const sx of [-1, 1])
      for (let k = 0; k < 3; k++) {
        const y = 0.35 - k * 0.3;
        mesh(tubeGeo([V(sx * 0.4, y, -0.1), V(sx * (0.95 + k * 0.1), y + 0.35, -0.1), V(sx * (1.25 + k * 0.05), y + 0.55 - k * 0.2, -0.65), V(sx * 1.0, y + 0.95 - k * 0.4, -1.15)], (u) => 0.05 * (1 - u) + 0.006, 30, 8, (u) => gc(u).clone()), green, this.head);
      }

    // ---------- petal frill: the disguise ----------
    this.group.add(this.frill);
    const fm = petalMat(0xff6a50, 0.35);
    const fc = ramp([[0, 0x5a1020], [0.3, 0xc22a4a], [0.65, 0xf06a3c], [1, 0xf0449a]]);
    for (let ring = 0; ring < 2; ring++)
      for (let i = 0; i < 9; i++) {
        const g = facingPetal({
          len: (ring ? 0.9 : 1.35) * (i % 2 ? 0.85 : 1),
          wid: ring ? 0.46 : 0.58,
          thick: 0.085,
          curl: (u) => u * u * 0.35,
          cup: 0.45,
          serr: 0.22,
          serrN: 4,
          rib: 0.045,
          color: (u, v, under) => {
            const c = fc(u + (ring ? 0.1 : 0)).clone().lerp(C(0xff58b0), Math.max(0, 0.22 - Math.abs(v)) * 3 * u);
            return under ? c.multiplyScalar(0.55) : c;
          },
          teeth: ring ? undefined : { n: 4, len: 0.14, r: 0.03, color: 0x8a1c38, tip: 0xffc890, up: -0.2, from: 0.35 },
          nu: 26,
          nv: 12,
        });
        const h = hinge(this.frill, g, fm, ((i + ring * 0.5) / 9) * Math.PI * 2, "z", V(0, ring ? 0.12 : 0.42, ring * 0.07));
        h.userData.ring = ring;
        this.frillP.push(h);
      }
    const budC = mesh(blob(0.22, 0.4, 12, () => C(0xd8702a).multiplyScalar(0.7 + rand() * 0.6), 24, 16), surfaceMat("pore"), this.frill);
    budC.scale.z = 0.35;
    budC.name = "bud";

    // tongue
    const tg = new THREE.Group();
    const tm = wetMat({ roughness: 0.2 });
    for (const sx of [-1, 1]) {
      mesh(tubeGeo([V(0, 0, -0.05), V(sx * 0.09, 0, 0.18), V(sx * 0.2, 0.02, 0.34), V(sx * 0.18, 0.08, 0.48)], (u) => 0.055 * (1 - u) + 0.008, 20, 8, () => C(0xb8284e)), tm, tg);
    }
    const tc = ramp([[0, 0x4a0818], [0.5, 0xa81c40], [1, 0xd84a6c]]);
    this.tongue = new Organ(this.group, tm, (u) => tc(u).clone(), tg, 120, 14, 10);

    // ---------- soil ----------
    this.group.add(this.mound);
    const soil = surfaceMat("bark", { roughness: 1 });
    const rocks: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 46; i++) {
      const a = rand() * 6.28, d = 0.65 + rand() * 0.55;
      rocks.push(blob(0.07 + rand() * 0.16, 0.8, 7, () => C(0x3d2a1a).multiplyScalar(0.6 + rand() * 0.8), 9, 7, i).scale(1, 0.6, 1).translate(Math.cos(a) * d, 0.02, Math.sin(a) * d));
    }
    mesh(merge(rocks), soil, this.mound);
    this.dirt = new THREE.InstancedMesh(blob(0.09, 0.9, 9, () => C(0x4a321e), 7, 5), soil, 110);
    this.dirt.castShadow = true;
    this.dirt.frustumCulled = false;
    this.group.add(this.dirt);
    for (let i = 0; i < 110; i++) this.dirtSeed.push([rand() * 6.28, rand(), rand(), rand()]);

    this.maw.set(0.2, 2.9, 1.2);
    this.closeRest = { p: V(0, 0.3, 0.3), r: 0.7 };
    this.closeAttack = { p: V(0.1, 2.2, 2.6), r: 1.25 };
  }

  private placeSpikes(tube: Tube, list: THREE.Mesh[], radius: (u: number) => number, show: boolean, size: number) {
    const up = V();
    const q = new THREE.Quaternion();
    list.forEach((m, i) => {
      const u = (i + 0.7) / (list.length + 0.6);
      const k = Math.round(u * tube.seg);
      const p = tube.pts[k], tn = tube.tans[k];
      // dorsal direction: away from the strike side
      up.set(0, 0.55, -1).addScaledVector(tn, -V(0, 0.55, -1).dot(tn)).normalize();
      m.position.copy(p).addScaledVector(up, radius(u) * 0.85);
      q.setFromUnitVectors(V(0, 1, 0), up);
      m.quaternion.setFromUnitVectors(V(0, 0, -1), tn.clone().addScaledVector(up, -tn.dot(up)).normalize().negate()).identity();
      m.quaternion.copy(q);
      m.scale.setScalar(size * (0.55 + Math.sin(u * Math.PI) * 0.6));
      m.visible = show && p.y > -0.1;
    });
  }

  pose(p: Pose) {
    const { e, s, t } = p;
    const k = smooth(0, 1, e);
    const sway = Math.sin(t * 1.6) * 0.2 * k;
    const hover = V(0.2 + sway, 3.05 + Math.sin(t * 2.2) * 0.12, 0.9);
    const goal = p.target.clone().add(V(0, 0.75, -1.75));
    const tip = hover.clone().lerp(goal, smooth(0, 1, s) * 0.8);
    const path = [V(0, -1.6, -0.1), V(0, 0.15, -0.35), V(-0.65, 1.5, -1.05), V(-0.1, 2.9, -1.15), V(0.3, 3.55, -0.1), tip];
    const g = Math.max(0.02, k);
    const radius = (u: number) => 0.5 * (1.12 - 0.3 * u) * (1 - 0.12 * Math.sin(u * 9));
    this.body.mesh.visible = e > 0.03;
    this.body.set(path, (u) => radius(u) * (1 + 0.05 * Math.pow(Math.abs(Math.sin(u * 90)), 0.3)), g);
    this.placeSpikes(this.body.tube, this.spikes, radius, e > 0.1, 1);

    const tailPts = [V(1.6, -1, -1.2), V(1.8, 0.7, -1.4), V(2.5, 1.7, -0.8), V(2.9, 1.1, 0.2), V(2.6, 0.5, 0.9), V(2.15, 0.95 + Math.sin(t * 3) * 0.2, 1.3)];
    this.tail.mesh.visible = e > 0.03;
    this.tail.set(tailPts, (u) => 0.34 * (1 - u * 0.9) + 0.01, Math.max(0.02, smooth(0.15, 1, e)));
    this.placeSpikes(this.tail.tube, this.tailSpikes, (u) => 0.34 * (1 - u * 0.9), e > 0.2, 0.55);

    // head sits underground at rest, rides the serpent tip when emerged
    const headPos = e > 0.03 ? this.body.tip.clone() : V(0, -1.7, 0);
    const look = p.target.clone().sub(headPos).normalize();
    const dir = (e > 0.03 ? this.body.dir.clone() : V(0, 1, 0)).lerp(look, smooth(0.5, 1, e)).normalize();
    this.head.position.copy(headPos).addScaledVector(dir, 0.15 * k);
    lookAlong(this.head, dir);
    this.head.visible = e > 0.03;
    this.head.scale.setScalar(1.22);
    if (e > 0.9) this.closeAttack.p.copy(this.head.position).addScaledVector(dir, 0.55);
    const gape = smooth(0.55, 1, e) * (0.5 + Math.sin(t * 4) * 0.08) + s * 0.12;
    this.jawU.rotation.x = -gape * 0.8;
    this.jawL.rotation.x = gape;

    const ground = V(0, 0.1, 0);
    this.frill.position.copy(ground).lerp(this.head.position.clone().addScaledVector(dir, -0.2), smooth(0.02, 0.35, e));
    const qUp = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -Math.PI / 2);
    this.frill.quaternion.copy(qUp).slerp(this.head.quaternion, smooth(0.05, 0.5, e));
    this.frill.getObjectByName("bud")!.visible = e < 0.12;
    this.frillP.forEach((h, i) => {
      const ring = h.userData.ring as number;
      h.rotation.x = mix(ring ? 0.45 : 0.06, ring ? -0.15 : -0.3, k) + Math.sin(t * 2.4 + i) * 0.07 * k + Math.sin(t + i) * 0.015;
      h.position.y = mix(ring ? 0.1 : 0.22, ring ? 0.4 : 0.55, k);
    });
    this.frill.scale.setScalar(mix(0.82, 1.05, k));

    const mouth = this.head.position.clone().addScaledVector(dir, 0.55);
    const coil = [mouth, mouth.clone().addScaledVector(dir, 0.3).add(V(0, -0.1, 0)), mouth.clone().addScaledVector(dir, 0.55).add(V(0.15, -0.35, 0)), mouth.clone().addScaledVector(dir, 0.85).add(V(-0.15, -0.55, 0)), mouth.clone().addScaledVector(dir, 1.05).add(V(0, -0.35 + Math.sin(t * 4) * 0.15, 0))];
    const tongue = strikePath(coil, p.target, p, { lift: 0.15, side: 0.55, wave: 0.2, wrap: 0.48, wrapY: -0.45, turns: 2 });
    this.tongue.mesh.visible = e > 0.6;
    this.tongue.head!.visible = e > 0.6;
    this.tongue.set(tongue.pts, (u) => mix(0.14, 0.045, u), tongue.g * smooth(0.6, 1, e) + 0.001, 0.62);

    // eruption debris
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = V();
    this.dirtSeed.forEach(([a, b, c, d], i) => {
      const ph = clamp(e * 1.15 - b * 0.15);
      const airborne = i < 70;
      const dist = 0.45 + ph * (0.4 + c * 1.9);
      const y = airborne ? Math.sin(ph * Math.PI * 0.85) * (0.6 + d * 2.3) : 0.05;
      q.setFromEuler(new THREE.Euler(a + ph * 6 * d, b * 6 + ph * 4, c));
      sc.setScalar(e > 0.02 ? 0.4 + d * 1.1 : 0);
      m.compose(V(Math.cos(a) * dist, y, Math.sin(a) * dist), q, sc);
      this.dirt.setMatrixAt(i, m);
    });
    this.dirt.instanceMatrix.needsUpdate = true;
    this.mound.scale.set(mix(0.6, 1.15, k), mix(0.25, 1.2, k), mix(0.6, 1.15, k));
  }
}
