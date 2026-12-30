import * as THREE from "three";
import { blob, gradient, horn, merge, mesh, petal, placed, pointed, staticTube, thornGeo, Petal } from "../geo";
import { MAT, glowMat } from "../materials";
import { Appendage, Pose, Predator, grabPath, resample } from "../predator";
import { C, V, clamp01, fbm, lerp, ramp, smooth } from "../util";

/** Species 6 – pink-and-blue toothed blossom on arching thorny purple root-vines, with three whip tongues. */
export class Runner extends Predator {
  info = {
    name: "Barbed Vine-Runner",
    latin: "Rubus lingualis",
    disguise: "A purple bramble patch guarding one drooping pink bud.",
    attack: "The blossom rears on its neck, blue toothed inner petals flare and three long tongues lash and grab.",
    color: "#b56bff",
  };
  private petals: Petal[] = [];
  private neck: Appendage;
  private tongues: Appendage[] = [];
  private blossom = new THREE.Group();
  private glow = glowMat(0x40ffe0, 0.2);

  constructor() {
    super(61);
    const R = this.R;
    this.detect = 5;
    this.maxReach = 5.6;

    // arching bramble
    const vineColor = (seed: number) => (t: number, a: number, d: number) =>
      ramp([[0, C(0x34103c)], [0.4, C(0x6e2868)], [0.75, C(0xa04a70)], [1, C(0x6a8a40)]], t * 0.7 + fbm(a * 3, d * 3, seed) * 0.6 - 0.2);
    const thorn = thornGeo(0.2, 0.045, 0x4a1a48, 0xe8b0c0);
    const thorns: THREE.BufferGeometry[] = [];
    const arches: [number, number, number, number, number, number, number][] = [
      // x0, z0, x1, z1, height, radius, sideways
      [-2.1, 0.5, 1.2, -0.5, 1.05, 0.17, 0.3], [2.3, 0.2, -0.9, -0.3, 0.85, 0.19, -0.4], [-1.4, -1.4, 0.8, 0.9, 0.6, 0.13, 0.5],
      [1.6, -1.2, -0.6, 0.6, 1.25, 0.14, 0.2], [0.3, -1.9, -1.9, 0.9, 0.7, 0.12, -0.3], [-0.2, -0.3, 2.4, -1.1, 1.5, 0.15, -0.5],
      [-0.3, -0.5, -2.5, -0.9, 1.35, 0.13, 0.4], [1.9, 1.1, 0.2, -1.4, 0.55, 0.11, 0.2],
    ];
    arches.forEach(([x0, z0, x1, z1, h, r, sw], i) => {
      const nx = -(z1 - z0), nz = x1 - x0;
      const pts = Array.from({ length: 7 }, (_, k) => {
        const u = k / 6;
        const s = Math.sin(u * Math.PI) * sw * 0.35 + Math.sin(u * 7 + i) * 0.08;
        return V(lerp(x0, x1, u) + nx * s, Math.sin(u * Math.PI) * h - 0.12 + Math.sin(u * 9 + i) * 0.05, lerp(z0, z1, u) + nz * s);
      });
      const rad = (t: number) => r * (1 - 0.55 * t);
      this.add(staticTube(pts, { radius: (t, a, d) => rad(t) * (1 + 0.1 * Math.sin(a * 4 + d * 7) + 0.06 * Math.sin(d * 19)), color: vineColor(i), segs: 90, radial: 18, uvLen: 1 }, MAT.flesh()));
      const curve = new THREE.CatmullRomCurve3(pts);
      for (let k = 0; k < 26; k++) {
        const u = 0.05 + (k / 26) * 0.92;
        const p = curve.getPointAt(u), tn = curve.getTangentAt(u);
        const n = V(Math.cos(k * 2.4), Math.abs(Math.sin(k * 2.4)) * 0.9 + 0.1, Math.sin(k * 1.7));
        n.addScaledVector(tn, -n.dot(tn)).normalize();
        thorns.push(placed(thorn, p.addScaledVector(n, rad(u) * 0.85), n.addScaledVector(tn, 0.35), 0.45 + R() * 0.75));
      }
    });
    this.add(mesh(merge(thorns), MAT.horn()));
    // jagged root spikes
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + 0.3, r = 1.7 + R() * 0.8, h = 0.45 + R() * 0.75;
      const P = (k: number, y: number) => V(Math.cos(a) * (r + k), y, Math.sin(a) * (r + k));
      this.add(mesh(horn([P(0, -0.08), P(0.05, h * 0.6), P(0.28, h)], 0.11 + R() * 0.05, C(0x3a1238), C(0xc87890), 9, 14), MAT.bark()));
    }

    this.neck = new Appendage(
      { radius: (t, a, d) => lerp(0.2, 0.13, t) * (1 + 0.1 * Math.sin(a * 6) + 0.07 * Math.sin(d * 22)), color: vineColor(3), segs: 80, radial: 18 },
      MAT.flesh(), { thorns: { geo: thorn, mat: MAT.horn(), count: 26, seed: 8 } }
    );
    this.add(this.neck.group);

    // blossom built facing +Y, then turned to face +Z
    const flower = new THREE.Group();
    flower.rotation.x = Math.PI / 2;
    const ring = (n: number, off: number, y: number, r: number, make: (i: number) => Petal) => {
      for (let i = 0; i < n; i++) {
        const h = new THREE.Group();
        h.rotation.y = (i / n) * Math.PI * 2 + off;
        h.position.y = y;
        const p = make(i);
        p.position.z = r;
        h.add(p);
        flower.add(h);
        this.petals.push(p);
      }
    };
    ring(6, 0, 0, 0.12, (i) =>
      petal(
        {
          len: 1.25 + (i % 2) * 0.15, wid: 0.68, thick: 0.065, bend: [0.3, -0.75], cup: 0.45, ruffle: 0.025, jag: { count: 9, depth: 0.09 },
          color: (u, v, inner) => {
            const c = ramp([[0, C(0x6a0838)], [0.3, C(0xd81868)], [0.65, C(0xff4a86)], [0.85, C(0xe8206c)], [1, C(0x8a0a5a)]], u + fbm(u * 6, v * 6, i) * 0.2 - 0.1);
            if (fbm(u * 14, v * 9, i + 3) > 0.62) c.lerp(C(0xff9a90), 0.55 * (1 - Math.abs(v)));
            if (Math.abs(v) < 0.06) c.lerp(C(0xffc0c8), 0.4 * (1 - u));
            if (!inner) c.lerp(C(0x6a2a50), 0.4);
            return c;
          },
        },
        { bend: [1.15, i % 2 ? 1.7 : -0.1], bendPow: 2.8, twist: i % 2 ? 0.35 : -0.25 }, MAT.petal()
      )
    );
    ring(6, Math.PI / 6, -0.07, 0.14, () =>
      petal(
        { len: 0.95, wid: 0.36, thick: 0.045, bend: [0.45, -0.8], cup: 0.7, jag: { count: 6, depth: 0.45 }, color: (u) => ramp([[0, C(0x2a3a10)], [0.6, C(0x6a8a28)], [1, C(0xb0c048)]], u) },
        { bend: [1.55, 0.3] }, MAT.leaf()
      )
    );
    const blue = (i: number, s: number) => (u: number, v: number, inner: boolean) => {
      const c = ramp([[0, C(0x2a0a5a)], [0.45, C(0x6a44d8)], [0.75, C(0x2a8ae8)], [1, C(0x80e8ff)]], u + fbm(u * 9, v * 9, i + s) * 0.3 - 0.15);
      if (Math.abs(v) < 0.1) c.lerp(C(0xc890ff), 0.4);
      if (!inner) c.multiplyScalar(0.6);
      return c;
    };
    ring(8, 0.2, 0.1, 0.12, (i) =>
      petal(
        { len: 0.55, wid: 0.3, thick: 0.05, bend: [0.0, -0.75], cup: 0.6, jag: { count: 4, depth: 0.35 }, color: blue(i, 1), segU: 30, segV: 14, teeth: { count: 4, len: 0.085, rad: 0.022, from: 0.25, to: 0.75, color: 0xd8c8f8, lean: 0.2 } },
        { bend: [1.05, 0.25] }, MAT.petal(), MAT.horn()
      )
    );
    ring(6, 0.6, 0.16, 0.07, (i) =>
      petal({ len: 0.32, wid: 0.19, thick: 0.045, bend: [-0.15, -0.5], cup: 0.8, color: blue(i, 2), segU: 22, segV: 10 }, { bend: [0.6, -0.1] }, MAT.petal())
    );
    flower.add(mesh(blob(0.16, 0.1, 0.16, 0.3, 5, () => C(0x10001c), 30), MAT.wet()).translateY(0.1));
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const P = (r: number, y: number) => V(Math.cos(a) * r, y, Math.sin(a) * r);
      flower.add(mesh(horn([P(0.17, 0.15), P(0.15, 0.28), P(0.07, 0.31 + (i % 2) * 0.06)], 0.026, C(0xb8a0c8), C(0xffffff)), MAT.horn()));
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      const P = (r: number, y: number, d = 0) => V(Math.cos(a + d) * r, y, Math.sin(a + d) * r);
      const end = P(0.6, 0.6, 0.7);
      flower.add(staticTube([P(0.05, 0.15), P(0.14, 0.55), P(0.36, 0.72, 0.35), end], { radius: (t) => lerp(0.016, 0.009, t), color: gradient(0x3060a0, 0xa0fff0), segs: 30, radial: 7 }, this.glow));
      flower.add(mesh(blob(0.035, 0.035, 0.035, 0, 1, () => C(0xc0fff0), 10), this.glow).translateX(end.x).translateY(end.y).translateZ(end.z));
    }
    flower.add(mesh(blob(0.24, 0.22, 0.24, 0.3, 4, (_n, d) => C(0x5a2a50).offsetHSL(0, 0, d * 0.3)), MAT.flesh()).translateY(-0.16));
    this.blossom.add(flower);
    this.add(this.blossom);
    void merge;

    // tongues
    for (let i = 0; i < 3; i++) {
      const pad = new THREE.Group();
      const g = blob(0.11, 0.24, 0.055, 0.35, 4, (n, d) => C(0xff3a90).lerp(C(0x9a1a60), clamp01(-n.y * 0.6 + d)), 30);
      pad.add(mesh(g, MAT.wet()).translateY(0.16));
      for (let k = 0; k < 9; k++) pad.add(mesh(blob(0.022, 0.022, 0.022, 0, 1, () => C(0xffb0d8), 8), MAT.wet()).translateY(0.04 + (k % 5) * 0.07).translateX(((k % 3) - 1) * 0.055).translateZ(0.05));
      pad.add(staticTube([V(0.03, 0.34, 0), V(0.035, 0.5, 0.02), V(0.03, 0.62, 0.02)], { radius: (t) => 0.008 + (t > 0.8 ? 0.018 * Math.sin(((t - 0.8) / 0.2) * Math.PI) : 0), color: () => C(0xffffff), segs: 20, radial: 6 }, MAT.slime()));
      const a = new Appendage(
        { radius: (t, ang) => lerp(0.075, 0.034, t) * (1 - 0.2 * Math.abs(Math.sin(ang))), color: (t) => ramp([[0, C(0x3a2a7a)], [0.45, C(0x6a5ac8)], [0.8, C(0xb04ab0)], [1, C(0xff3a90)]], t), segs: 150, radial: 12 },
        MAT.wet(), { head: pad, phase: i * 2.4, restExtent: 0.04 }
      );
      this.add(a.group);
      this.tongues.push(a);
    }
    void pointed;
  }

  pose({ t, open, reach, target }: Pose) {
    this.petals.forEach((p) => p.setOpen(open));
    const dir = target.clone().setY(0).normalize();
    const side = V(-dir.z, 0, dir.x);
    const at = (f: number, s: number, y: number) => dir.clone().multiplyScalar(f).addScaledVector(side, s).setY(y);
    const sway = Math.sin(t * 1.4) * 0.15;
    const base = V(0, 0.05, -0.55);
    const rest = resample([base, V(0, 0.55, -0.55), V(0, 0.9, -0.15), V(0, 0.82, 0.22)]);
    const head = at(0.35, sway, 2.45 + Math.sin(t * 2) * 0.07);
    const strike = resample([base, at(-0.85, -0.1, 0.9), at(-0.9, 0.35, 1.8), at(-0.3, sway - 0.1, 2.45), head]);
    this.neck.update(rest, strike, open, 1, t, 0.04 * open);
    const end = this.neck.tube.P[this.neck.tube.P.length - 1];
    const aim = target.clone().add(V(0, 0.9, 0)).sub(end).normalize();
    const idle = V(0.15, 0.75, 0.65).normalize();
    const face = idle.lerp(aim, smooth(0, 1, open)).normalize();
    this.blossom.position.copy(end);
    this.blossom.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(face, V(), V(0, 1, 0)));
    this.blossom.scale.setScalar(lerp(0.62, 1.05, open));
    this.glow.emissiveIntensity = 0.05 + open * (1.6 + 0.5 * Math.sin(t * 4));

    const mouth = end.clone().addScaledVector(face, 0.2);
    this.mouth.copy(mouth).addScaledVector(face, 0.35);
    this.tongues.forEach((a, i) => {
      const s = i === 1 ? 1 : i === 2 ? -1 : 0.2;
      const r = resample([mouth, mouth.clone().addScaledVector(face, 0.15), mouth.clone().addScaledVector(face, 0.3)]);
      let st: THREE.Vector3[];
      if (i === 0) {
        const ctrl = mouth.clone().lerp(target, 0.45).addScaledVector(side, -1.25);
        ctrl.y = 0.75;
        st = grabPath(mouth, ctrl, target, 0.33, 1.5, -0.02, 1);
      } else {
        st = resample([mouth, mouth.clone().addScaledVector(face, 0.8), at(1.2, s * 1.6, i === 1 ? 3.4 : 2.2), at(0.2, s * 2.6, i === 1 ? 2.3 : 0.9), at(1.0, s * 2.7, 0.55), at(2.3, s * 1.8, i === 1 ? 1.3 : 0.75), at(2.7, s * 1.1, i === 1 ? 1.9 : 1.4)]);
      }
      a.group.visible = reach > 0.01;
      a.update(r, st, smooth(0, 0.35, reach), reach, t + i * 2, 0.1);
    });
  }

  focus(attacking: boolean) {
    if (!attacking) return { center: V(0, 0.9, 0.35), radius: 0.85, dir: V(0.35, 0.45, 0.85) };
    const d = V(0, 0, 1).applyQuaternion(this.blossom.quaternion);
    return { center: this.blossom.position.clone(), radius: 1.2, dir: d.add(V(0.6, 0.45, 0)).normalize() };
  }
}
