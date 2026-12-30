import * as THREE from "three";
import { V, blob, mesh, merge, mix, broad, ramp, rng, smooth, tubeGeo, noise, C, orient, horn } from "../engine/geo";
import { glowMat, petalMat, surfaceMat, wetMat } from "../engine/materials";
import { Creature, Organ, strikePath, lookAlong, type Info, type Pose } from "./base";
import { facingPetal, hinge, hairDome } from "./parts";

export class Lily extends Creature {
  info: Info = {
    id: "lily",
    name: "Bioluminescent Tendril Lily",
    latin: "Lilium lucernae",
    disguise: "A pink star-lily nestled among old roots and green buds.",
    attack: "Trailing vines unspool; glowing lure bulbs swell and one snares the target.",
    trigger: 6,
    reach: 3.8,
  };
  private vines: { o: Organ; core: THREE.Mesh }[] = [];
  private petals: THREE.Group[] = [];
  private bracts: THREE.Group[] = [];
  private bloom = new THREE.Group();
  private bulbMat = glowMat(0x25ff4a, 0.2);
  private light = new THREE.PointLight(0x40ff60, 0, 7, 1.6);

  constructor() {
    super();
    const rand = rng(41);
    // thick dark woody roots
    const bc = ramp([[0, 0x231a14], [0.6, 0x45372a], [1, 0x5a4c36]]);
    const roots: THREE.BufferGeometry[] = [];
    const rootCurves: THREE.Vector3[][] = [
      [V(-1.9, -0.2, 0.3), V(-1.6, 1.1, -0.3), V(-0.6, 2.2, -0.65), V(0.5, 2.5, -0.55), V(1.45, 1.6, -0.5), V(1.9, -0.2, -0.2)],
      [V(1.3, -0.2, 0.9), V(0.9, 0.55, 0.1), V(0.2, 1.3, -0.3), V(-0.7, 1.7, -0.75), V(-1.3, 1.2, -1.2), V(-1.7, -0.2, -1.4)],
      [V(-0.9, -0.2, 0.9), V(-0.55, 0.6, 0.15), V(0.1, 1.2, -0.2), V(0.85, 2.15, -0.7), V(1.0, 1.7, -1.4), V(0.9, -0.2, -1.7)],
      [V(0, -0.2, -1.6), V(-0.35, 1.0, -1.0), V(0, 1.55, -0.25), V(0, 1.6, 0.15)],
      [V(2.1, -0.15, 0.7), V(1.3, 0.3, 0.3), V(0.45, 0.25, -0.2), V(-0.5, 0.45, -0.1), V(-1.5, 0.1, 0.8), V(-2, -0.2, 1.1)],
    ];
    rootCurves.forEach((pts, k) => {
      const R = [0.24, 0.2, 0.18, 0.22, 0.13][k];
      for (let strand = 0; strand < 2; strand++) {
        const off = strand ? pts.map((p, i) => p.clone().add(V(Math.cos(i * 2.2 + k) * R, Math.sin(i * 2.2 + k) * R * 0.7, Math.sin(i * 1.7) * R))) : pts;
        roots.push(tubeGeo(off, (t, a) => R * (strand ? 0.45 : 1) * (1 - t * 0.25) * (1 + Math.sin(a * 5 + t * 30 + k) * 0.11 + (noise(t * 24, a * 2.5, k + strand) - 0.5) * 0.5), 70, 16, (t, a) => bc(noise(t * 8, a * 2, k)).clone().lerp(C(0x3c5a1e), Math.max(0, noise(t * 12, a, k + 9) - 0.55) * 2), 5));
      }
    });
    mesh(merge(roots), surfaceMat("bark", { normalScale: new THREE.Vector2(1.5, 1.5) }), this.group);

    this.bloom.position.set(0, 1.62, 0.32);
    this.bloom.rotation.x = -0.18;
    this.group.add(this.bloom);
    const pm = petalMat(0xff70b0, 0.45);
    const pc = ramp([[0, 0x3a0828], [0.14, 0x8a1c50], [0.34, 0xe6a0c6], [0.7, 0xd9609c], [1, 0x9c2458]]);
    for (let i = 0; i < 8; i++) {
      const g = facingPetal({
        len: i % 2 ? 0.98 : 1.13,
        wid: 0.5,
        thick: 0.055,
        curl: (u) => u * u * 0.3 - 0.1 * Math.sin(u * 3),
        cup: 0.42,
        rib: 0.035,
        ruffle: 0.012,
        color: (u, v, under) => {
          if (under) return C(0x7a1824).lerp(C(0xc04068), u);
          const c = pc(u).clone();
          if (u < 0.5 && noise(u * 46, v * 20, i) > 0.62) c.lerp(C(0x7a0c38), 0.8);
          return c.lerp(C(0xf6c8e0), Math.max(0, 0.5 - Math.abs(Math.abs(v) - 0.5)) * 0.35);
        },
      });
      this.petals.push(hinge(this.bloom, g, pm, (i / 8) * Math.PI * 2, "z", V(0, 0.1, i % 2 ? -0.03 : 0)));
    }
    for (let i = 0; i < 7; i++) {
      const g = facingPetal({ len: 0.9, wid: 0.42, thick: 0.05, curl: (u) => -u * u * 0.4, cup: 0.5, color: (u, _v, under) => C(0x5c0e18).lerp(C(under ? 0x84303a : 0xc22c4a), u), nu: 22, nv: 10 });
      this.petals.push(hinge(this.bloom, g, pm, ((i + 0.5) / 7) * Math.PI * 2, "z", V(0, 0.1, -0.12)));
    }
    const bractM = petalMat(0xb0c040, 0.15, { roughness: 0.6, sheen: 0, normalMap: surfaceMat("pore").normalMap, normalScale: new THREE.Vector2(1.2, 1.2) });
    for (let i = 0; i < 4; i++) {
      const g = facingPetal({
        len: 0.9,
        wid: 0.66,
        thick: 0.13,
        profile: (u) => broad(u) * (1 - u * 0.25),
        curl: (u) => u * u * 0.55,
        cup: 0.75,
        rib: 0.06,
        color: (u, v, under) => C(0x4c4a16).lerp(C(0x9a8c34), noise(u * 14, v * 7, i)).lerp(C(0x6a2a1a), under ? 0 : 0.7).multiplyScalar(under ? 1 : 0.8),
      });
      const b = hinge(this.bloom, g, bractM, (i / 4) * Math.PI * 2 + 0.55, "z", V(0, 0.28, -0.08));
      this.bracts.push(b);
    }
    const center = hairDome(90, 0.27, 0.22, 0.012, 0xd44a66, 0xfff0c8, 1.3, rand);
    mesh(center.rotateX(Math.PI / 2), surfaceMat("pore", { emissive: 0x301008 }), this.bloom).position.z = 0.02;
    mesh(blob(0.14, 0.3, 14, () => C(0x1c0412), 20, 16), wetMat(), this.bloom).position.z = 0.06;
    mesh(new THREE.TorusGeometry(0.15, 0.05, 12, 32), new THREE.MeshPhysicalMaterial({ color: 0x701848, roughness: 0.3, clearcoat: 0.8 }), this.bloom).position.z = 0.09;
    // dew / slime strands
    const slime = wetMat({ transparent: true, opacity: 0.55 });
    for (let i = 0; i < 30; i++) {
      const a = rand() * 7, d = 0.3 + rand() * 0.6;
      const m = mesh(blob(0.018 + rand() * 0.016, 0, 1, () => C(0xf0fff4), 10, 8), slime, this.bloom, false);
      m.position.set(Math.cos(a) * d, Math.sin(a) * d, 0.06 + d * d * 0.16);
    }

    const vm = surfaceMat("skin", { emissive: 0x062a0c });
    const vc = ramp([[0, 0x14361a], [0.6, 0x2a6a2c], [1, 0x66c84a]]);
    const bulbC = (p: THREE.Vector3) => C(0x02240a).lerp(C(0x2fb83a), Math.max(0, noise(p.x * 14, p.y * 14, p.z * 14) * 2 - 0.55));
    for (let i = 0; i < 6; i++) {
      const bulb = new THREE.Group();
      const outer = mesh(blob(0.23, 0.55, 11, bulbC, 36, 28, i * 3), this.bulbMat, bulb);
      outer.position.z = 0.16;
      const core = mesh(blob(0.12, 0.3, 12, () => C(0xe8ffd0), 16, 12), glowMat(0x70ff60, 0.55), bulb, false);
      core.position.set(0, 0.06, 0.29);
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * 6.28;
        mesh(orient(horn(0.3, 0.055, -0.9, 0x1c4a1e, 0x70b840), V(Math.cos(a) * 0.04, Math.sin(a) * 0.04, -0.02), V(Math.cos(a) * 0.9, Math.sin(a) * 0.9, 0.6)), vm, bulb);
      }
      this.vines.push({ o: new Organ(this.group, vm, (t, a) => vc(t).clone().multiplyScalar(0.8 + noise(a * 3, t * 60, i) * 0.5), bulb, 130, 9, 12), core });
    }
    this.light.position.set(0, 1.5, 1.5);
    this.group.add(this.light);
    this.maw.set(0, 1.6, 0.8);
    this.closeRest = { p: V(0, 1.62, 0.4), r: 1.0 };
    this.closeAttack = { p: V(0, 1.65, 0.5), r: 1.35 };
  }

  pose(p: Pose) {
    const { e, s, t } = p;
    const k = smooth(0, 1, e);
    this.petals.forEach((h, i) => (h.rotation.x = mix(0.52, 0.06, k) + Math.sin(t * 1.4 + i * 1.3) * 0.03));
    this.bracts.forEach((h, i) => (h.rotation.x = mix(1.05, 0.12, k) + Math.sin(t + i) * 0.025));
    lookAlong(this.bloom, V(0, 0.18, 1).lerp(p.target.clone().sub(this.bloom.position).normalize(), 0.45 * s).normalize());

    const c = this.bloom.position.clone().add(V(0, 0, 0.08));
    // [rest end, awake end]
    const layout: [THREE.Vector3, THREE.Vector3][] = [
      [V(-1.05, 0.35, 0.8), V(-1.4, 1.1, 2.0)],
      [V(1.15, 0.45, 0.6), V(2.0, 2.6, 1.0)],
      [V(-1.3, 0.55, -0.1), V(-2.2, 2.7, 0.6)],
      [V(1.55, 0.25, 0.0), V(2.3, 0.8, 1.6)],
      [V(0.45, 0.2, 1.15), V(0.9, 0.55, 2.4)],
      [V(-0.35, 2.55, -0.45), V(-0.3, 3.5, 0.9)],
    ];
    this.vines.forEach(({ o, core }, i) => {
      const [r, a] = layout[i];
      const sx = Math.sign(r.x) || 1;
      const rest = [c.clone().add(V(0, 0, -0.35)), V(r.x * 0.42, r.y > 2 ? 2.1 : 1.05, 0.05), V(r.x * 0.75, (r.y + 1.3) * 0.5, 0.45), V(r.x * 1.08, r.y + 0.25, r.z * 0.6), r.clone()];
      const wv = Math.sin(t * 1.8 + i * 2) * 0.25;
      const awake = [c.clone(), V(a.x * 0.15, 1.6, 1.15), V(a.x * 0.9 + wv, (a.y + 1.6) * 0.5 - 0.3 * Math.sin(i), a.z * 0.45 + 0.4), V(a.x * 1.15, a.y - 0.35 + wv, a.z * 0.8), a.clone().add(V(wv * 0.5, wv, 0))];
      let pts = rest.map((q, j) => q.clone().lerp(awake[j], k));
      let g = 1;
      if (i === 0 || i === 4) {
        const res = strikePath(pts, p.target, p, { lift: i ? 0.1 : 0.7, side: i ? 0.6 : -0.9, wave: 0.2, phase: i, wrap: i ? 0 : 0.45, wrapY: -0.6, stop: i ? 0.5 : 0, turns: 2.3 });
        pts = res.pts;
        g = res.g;
      }
      void sx;
      o.set(pts, (u) => mix(0.085, 0.036, u) * (1 + 0.22 * Math.pow(Math.abs(Math.sin(u * 38 + i)), 8)), g);
      const pulse = 1 + Math.sin(t * 3 + i * 1.3) * 0.07 * k;
      o.head!.scale.setScalar(mix(0.42, i === 4 ? 1.3 : 1.05, k) * pulse);
      core.visible = e > 0.25;
    });
    this.bulbMat.emissiveIntensity = mix(0.04, 0.55 + Math.sin(t * 3.4) * 0.15, k);
    this.light.intensity = k * 5;
    this.light.position.copy(this.vines[4].o.tip).add(V(0, 0.25, 0));
  }
}
