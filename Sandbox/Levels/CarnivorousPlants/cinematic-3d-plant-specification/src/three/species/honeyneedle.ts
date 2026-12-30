import * as THREE from "three";
import { blob, broad, gradient, horn, merge, mesh, petal, placed, pointed, staticTube, thornGeo, Petal } from "../geo";
import { MAT } from "../materials";
import { Appendage, Pose, Predator, grabPath, resample } from "../predator";
import { C, V, clamp01, fbm, lerp, ramp, smooth } from "../util";

/** Species 2 – false flower on a ringed, coiling stalk; toothed maw in the body and behind the bloom. */
export class Honeyneedle extends Predator {
  info = {
    name: "Honeyneedle",
    latin: "Capimel pseudophytus",
    disguise: "A sweet magenta-and-gold blossom nodding above a leafy crimson tussock.",
    attack: "The ringed stalk rears into a serpent loop, thrusts its needle; the body maw gapes and vines bind the prey.",
    color: "#ff5a86",
  };
  private petals: Petal[] = [];
  private leaves: Petal[] = [];
  private stalk: Appendage;
  private vines: Appendage[] = [];
  private needle: THREE.Mesh;
  private headTeeth = new THREE.Group();
  private jaws: THREE.Group[] = [];
  private flower = new THREE.Group();
  private wake = 0;
  private throat: THREE.Mesh;

  constructor() {
    super(23);
    const R = this.R;
    this.mouth = V(0, 1.05, 0.75);

    // fleshy torso with climbing creepers
    this.add(mesh(blob(0.5, 0.72, 0.45, 0.35, 3, (n, d) => ramp([[0, C(0x2c1a14)], [0.5, C(0x5a2430)], [1, C(0x7a3a3c)]], clamp01(n.y * 0.5 + 0.5 + d)), 56), MAT.flesh()).translateY(0.6));
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2 + R() * 0.3;
      const front = Math.sin(a) > 0.6;
      const P = (r: number, y: number, da: number) => V(Math.cos(a + da) * r, y, Math.sin(a + da) * r);
      this.add(staticTube([P(0.9 + R() * 0.6, -0.02, -0.5), P(0.55, 0.3, -0.2), P(0.48, 0.65, 0.15), P(front ? 0.56 : 0.35, front ? 0.62 : 1.1 + R() * 0.25, 0.4)], { radius: (t) => lerp(0.055, 0.008, t), color: gradient(i % 3 ? 0x2a3214 : 0x4a2420, i % 4 ? 0x66802c : 0x8a3c46), segs: 36, radial: 7 }, MAT.flesh()));
    }

    // toothed body maw on the front of the torso
    for (let k = 0; k < 2; k++) {
      const s = k ? -1 : 1;
      const jaw = new THREE.Group();
      jaw.position.set(0, 0.95, 0.3);
      const parts: THREE.BufferGeometry[] = [];
      for (let i = 0; i <= 12; i++) {
        const a = (i / 12) * Math.PI;
        const x = Math.cos(a) * 0.34, z = 0.1 + Math.sin(a) * 0.2;
        parts.push(horn([V(x, s * 0.02, z), V(x * 0.97, -s * 0.06, z + 0.04), V(x * 0.9, -s * (0.11 + (i % 2) * 0.05), z + 0.01)], 0.027, C(0xc8a878), C(0xfff4da)));
      }
      jaw.add(mesh(merge(parts), MAT.horn()));
      jaw.add(staticTube(Array.from({ length: 9 }, (_, i) => {
        const a = (i / 8) * Math.PI;
        return V(Math.cos(a) * 0.37, s * 0.04, 0.07 + Math.sin(a) * 0.21);
      }), { radius: (t, _a, d) => 0.075 * (0.4 + Math.sin(t * Math.PI) * 0.6) * (1 + 0.1 * Math.sin(d * 50)), color: gradient(0x7a1c34, 0x7a1c34, 0.4), segs: 40, radial: 10 }, MAT.wet()));
      this.add(jaw);
      this.jaws.push(jaw);
    }
    const throat = mesh(blob(0.3, 0.2, 0.14, 0.2, 5, () => C(0x1c0206), 24), MAT.wet());
    throat.position.set(0, 0.95, 0.33);
    this.add(throat);
    this.throat = throat;

    // tussock of broad leaves hiding the body
    for (let i = 0; i < 26; i++) {
      const ring = i < 14 ? 0 : 1;
      const holder = new THREE.Group();
      holder.rotation.y = i * 2.39996;
      holder.position.y = ring ? 0.3 : 0.05;
      const hue = R();
      const p = petal(
        {
          len: ring ? 1.05 + R() * 0.3 : 1.05 + R() * 0.4, wid: 0.36, thick: 0.035, bend: [ring ? 0.42 : 0.75, ring ? 0.1 : 1.1], cup: 0.4, ruffle: 0.02, jag: { count: 7, depth: 0.22 }, segU: 30, segV: 10,
          color: (u, v) => ramp([[0, C(0x1d2a10)], [0.6, C(hue < 0.6 ? 0x3f5a22 : 0x5a3a26)], [1, C(hue < 0.4 ? 0x8a2a44 : 0x6f8434)]], u).offsetHSL(0, 0, Math.abs(v) < 0.09 ? 0.08 : 0),
        },
        { bend: [ring ? 1.2 : 1.35, ring ? 0.8 : 0.6] }, MAT.leaf()
      );
      p.position.z = ring ? 0.36 : 0.45;
      holder.add(p);
      this.add(holder);
      this.leaves.push(p);
    }

    // the false flower
    const f = this.flower;
    for (let i = 0; i < 6; i++) {
      const h = new THREE.Group();
      h.rotation.y = (i / 6) * Math.PI * 2;
      const p = petal(
        {
          len: 0.66 + R() * 0.05, wid: 0.6, thick: 0.045, bend: [1.05, -0.1], cup: 0.3, ruffle: 0.035, ruffleFreq: 26, shape: broad,
          color: (u, v, inner) => {
            const c = ramp([[0, C(0x6a0e5a)], [0.3, C(0xc02c6e)], [0.65, C(0xf06a78)], [1, C(0xd84a6a)]], u);
            const vein = Math.pow(Math.abs(Math.cos((v / (0.35 + u * 0.65)) * 10 + fbm(u * 8, v * 8, i) * 3)), 14) * (1 - u * 0.7);
            c.lerp(C(0x5a0860), clamp01(vein * 1.3));
            if (fbm(u * 22, v * 16, i + 2) > 0.7 && u > 0.55) c.lerp(C(0xffd0c0), 0.7);
            if (!inner) c.multiplyScalar(0.7);
            return c;
          },
        },
        { bend: [1.75, -0.7] }, MAT.petal()
      );
      p.position.z = 0.1;
      h.add(p);
      f.add(h);
      this.petals.push(p);

      const h2 = new THREE.Group();
      h2.rotation.y = h.rotation.y + Math.PI / 6;
      h2.position.y = 0.035;
      const spike = petal(
        { len: 0.6, wid: 0.13, thick: 0.035, bend: [1.0, 0], cup: 0.9, shape: pointed, segU: 24, segV: 8, color: (u) => ramp([[0, C(0x3c0650)], [0.55, C(0x7a1c90)], [0.75, C(0xffb820)], [1, C(0xffe060)]], u) },
        { bend: [1.45, 0.35] }, MAT.petal()
      );
      spike.position.z = 0.1;
      h2.add(spike);
      f.add(h2);
      this.petals.push(spike);
    }
    // gold filaments and drips
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * Math.PI * 2 + 0.2;
      const P = (r: number, y: number) => V(Math.cos(a) * r, y, Math.sin(a) * r);
      const end = P(0.55 + R() * 0.2, 0.18 + R() * 0.14);
      f.add(staticTube([P(0.1, 0.05), P(0.24, 0.25), P(0.45, 0.2), end], { radius: (t) => lerp(0.02, 0.006, t), color: gradient(0xc07000, 0xffd840), segs: 28, radial: 7 }, MAT.horn()));
      f.add(mesh(blob(0.026, 0.045, 0.026, 0, 1, () => C(0xffffff), 10), MAT.nectar()).translateX(end.x).translateY(end.y - 0.02).translateZ(end.z));
    }
    const seeds: THREE.BufferGeometry[] = [];
    const seed = blob(0.034, 0.034, 0.034, 0, 1, () => C(0xffffff), 10);
    for (let i = 0; i < 90; i++) {
      const a = i * 2.39996, r = Math.sqrt(i / 90) * 0.22;
      const g = placed(seed, V(Math.cos(a) * r, 0.06 + (1 - (r / 0.23) ** 2) * 0.1, Math.sin(a) * r), undefined, 0.7 + R() * 0.6);
      const c = C(i % 5 === 0 ? 0xffc030 : i % 3 ? 0x5a3608 : 0x8a6010);
      const col = g.attributes.color.array as Float32Array;
      for (let k = 0; k < col.length; k += 3) c.toArray(col, k);
      seeds.push(g);
    }
    f.add(mesh(merge(seeds), MAT.wet()));
    this.needle = mesh(horn([V(0, 0, 0), V(0, 0.45, 0), V(0, 0.9, 0)], 0.085, C(0x4a3a10), C(0xfff0b0), 16, 20), MAT.needle());
    this.needle.position.y = 0.1;
    f.add(this.needle);
    const honey = mesh(blob(0.11, 0.07, 0.11, 0.9, 4, () => C(0xffffff), 24), MAT.nectar());
    honey.position.y = 0.19;
    f.add(honey);
    // maw ring behind the petals' heart
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      const P = (r: number, y: number) => V(Math.cos(a) * r, y, Math.sin(a) * r);
      this.headTeeth.add(mesh(horn([P(0.25, 0), P(0.3, 0.17), P(0.19, 0.29 + (i % 2) * 0.06)], 0.035, C(0x9a6a50), C(0xfff6e0)), MAT.horn()));
    }
    f.add(this.headTeeth);
    f.add(mesh(blob(0.24, 0.17, 0.24, 0.3, 4, () => C(0x6a1430), 32), MAT.flesh()).translateY(-0.08));

    const head = new THREE.Group();
    head.add(f);
    this.stalk = new Appendage(
      {
        radius: (t, _a, d) => lerp(0.24, 0.12, t) * (1 + (0.14 * Math.pow(Math.abs(Math.sin(d * 24)), 0.5) - 0.07) * this.wake) * lerp(0.3, 1, this.wake),
        color: (_t, a, d) => {
          const k = Math.pow(Math.abs(Math.sin(d * 24)), 0.6) * 0.8 + fbm(a * 3, d * 6, 1) * 0.3;
          const flesh = ramp([[0, C(0x48081c)], [0.45, C(0x9c2444)], [1, C(0xd4607a)]], k);
          return flesh.lerp(ramp([[0, C(0x1e3010)], [1, C(0x5c7c2c)]], k), 1 - this.wake);
        },
        segs: 220, radial: 18, uvLen: 0.8,
        colorKey: () => Math.round(this.wake * 20),
      },
      MAT.flesh(),
      { head, thorns: { geo: horn([V(0, 0, 0), V(0.03, 0.14, 0), V(-0.03, 0.3, 0.05)], 0.011, C(0x5a0c24), C(0x9a3050), 5, 8), mat: MAT.flesh(), count: 90, seed: 4 } }
    );
    this.add(this.stalk.group);

    for (let i = 0; i < 3; i++) {
      const tip = mesh(horn([V(0, -0.02, 0), V(0.02, 0.1, 0), V(0.09, 0.15, 0)], 0.04, C(0x8a2040), C(0xffc840)), MAT.horn());
      const v = new Appendage(
        { radius: (t, _a, d) => lerp(0.085, 0.025, t) * (1 + 0.1 * Math.sin(d * 28)) * lerp(0.45, 1, this.wake), color: (t, a, d) => gradient(0x3c0c1c, 0xb0344e, 0.3)(t, a, d).lerp(C(0x34521c), 1 - this.wake), segs: 100, radial: 10, colorKey: () => Math.round(this.wake * 20) },
        MAT.flesh(), { head: tip, phase: i * 2.3, restExtent: 0.93, thorns: { geo: thornGeo(0.09, 0.014, 0x50101c, 0xe0a060), mat: MAT.horn(), count: 26, seed: i } }
      );
      this.add(v.group);
      this.vines.push(v);
    }
  }

  pose({ t, open, reach, target }: Pose) {
    this.wake = clamp01(open);
    const hidden = open < 0.05;
    this.throat.visible = !hidden;
    this.jaws.forEach((j) => (j.visible = !hidden));
    this.stalk.showThorns(!hidden);
    this.vines.forEach((v) => v.showThorns(!hidden));
    if (this.stalk.head) this.stalk.head.visible = true;
    this.petals.forEach((p) => p.setOpen(open));
    this.leaves.forEach((p, i) => p.setOpen(open * (i > 13 ? 1 : 0.6)));
    this.jaws.forEach((j, k) => {
      const s = k ? -1 : 1;
      j.position.y = 0.95 + s * (0.04 + 0.2 * open + Math.sin(t * 9) * 0.025 * open);
      j.rotation.x = -s * 0.25 * open;
    });
    const dir = target.clone().setY(0).normalize();
    const side = V(-dir.z, 0, dir.x);
    const base = V(0, 1.0, -0.15);
    const sway = Math.sin(t * 1.1) * 0.04;
    const rest = resample([base, V(-0.2, 0.7, -0.3), V(-0.3, 0.45, 0), V(0, 0.35, 0.25), V(0.28, 0.5, 0.1), V(0.2, 0.75, -0.15), V(-0.05, 1.05, 0), V(0.05 + sway, 1.4, 0.15), V(0.08 + sway, 1.68, 0.3)]);
    const at = (f: number, s: number, y: number) => dir.clone().multiplyScalar(f).addScaledVector(side, s).setY(y);
    const dist = Math.hypot(target.x, target.z);
    const tip = target.clone().addScaledVector(dir, -Math.min(1.35, dist * 0.45)).addScaledVector(side, 0.25);
    tip.y += 0.55;
    const strike = resample([base, at(-0.45, -0.15, 2.0), at(-0.9, 0.3, 2.9), at(-0.45, 1.1, 3.4), at(0.45, 1.0, 3.35), at(0.75, 0.1, 3.0), at(0.5, -0.55, 2.5), tip.clone().lerp(at(0.7, 0.5, 2.3), 0.45), tip]);
    this.stalk.update(rest, strike, open, open, t, 0.07 * open);
    // the bloom turns from looking skywards to aiming its needle at the prey
    const aim = target.clone().sub(this.stalk.head!.position).normalize();
    const idle = V(0.1, 0.8, 0.6).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), idle.lerp(aim, smooth(0, 1, open)).normalize());
    this.stalk.head!.quaternion.copy(q);
    this.needle.scale.set(lerp(0.45, 1, open), lerp(0.28, 1.15, smooth(0.3, 1, reach)), lerp(0.45, 1, open));
    this.headTeeth.scale.setScalar(Math.max(0.05, open));
    this.flower.scale.setScalar(lerp(0.82, 1.1, open));

    this.vines.forEach((v, i) => {
      const s = i === 0 ? 1 : i === 1 ? -1 : 0.3;
      const b = V(s * 0.35, 0.5, i === 2 ? -0.35 : 0.1);
      const a0 = i * 2.1;
      const vr = resample([b, V(Math.cos(a0) * 0.9, 0.08, Math.sin(a0) * 0.9), V(Math.cos(a0 + 1.4) * 1.05, 0.06, Math.sin(a0 + 1.4) * 1.05), V(Math.cos(a0 + 2.8) * 0.85, 0.12, Math.sin(a0 + 2.8) * 0.85), V(Math.cos(a0 + 3.6) * 0.65, 0.35, Math.sin(a0 + 3.6) * 0.65)]);
      let vs: THREE.Vector3[];
      if (i < 2) {
        const ctrl = b.clone().lerp(target, 0.5).addScaledVector(side, s * 1.2);
        ctrl.y = 1.5 + i * 0.4;
        vs = grabPath(b, ctrl, target, 0.33, 1.3, i ? -0.25 : -0.05, s);
      } else vs = resample([b, at(-1.0, 0.7, 1.2), at(-1.5, 1.4, 2.2), at(-0.7, 2.0, 2.6), at(0.4, 2.2, 1.7)]);
      v.update(vr, vs, reach, reach, t + i * 2, 0.12);
    });
  }

  focus(attacking: boolean) {
    if (!attacking) return { center: V(0.08, 1.55, 0.4), radius: 0.85, dir: V(0.25, 0.65, 0.75) };
    return { center: this.stalk.head!.position.clone(), radius: 1.05, dir: V(0.75, 0.15, 0.65) };
  }
}
