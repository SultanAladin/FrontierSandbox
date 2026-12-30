import * as THREE from "three";
import { barkColor, barkRadius, blob, broad, gradient, horn, merge, mesh, petal, placed, pointed, staticTube, Petal } from "../geo";
import { MAT, glowMat } from "../materials";
import { Appendage, Pose, Predator, grabPath, resample } from "../predator";
import { C, V, clamp01, fbm, lerp, ramp, smooth } from "../util";

/** Species 4 – pink star lily on massive dark roots, trailing vines ending in glowing lure bulbs. */
export class Lily extends Predator {
  info = {
    name: "Bioluminescent Tendril Lily",
    latin: "Lilium phosphorae",
    disguise: "A shy pink bud on old roots, seed pods idly strewn on the soil.",
    attack: "The star bloom unfolds and the pods prove to be glowing lure bulbs that rise on vines and snare.",
    color: "#4dff8a",
  };
  private petals: Petal[] = [];
  private vines: { a: Appendage; mat: THREE.MeshPhysicalMaterial }[] = [];
  private bloom = new THREE.Group();
  private drool = new THREE.Group();
  private light = new THREE.PointLight(0x3cff70, 0, 6, 1.6);

  constructor() {
    super(47);
    const R = this.R;
    const HY = 1.75;
    this.mouth = V(0, HY, 0.6);

    // heavy woody roots curling around the bloom
    const roots: THREE.Vector3[][] = [
      [V(-1.9, -0.2, -0.4), V(-1.5, 0.9, -0.7), V(-0.8, 2.3, -0.75), V(0.4, 2.85, -0.8), V(1.5, 2.6, -0.9), V(2.3, 1.7, -1.2)],
      [V(1.7, -0.2, -0.2), V(1.25, 0.7, -0.8), V(0.3, 1.45, -0.65), V(-0.5, 2.2, -0.9), V(-1.5, 2.55, -1.1), V(-2.2, 2.2, -1.5)],
      [V(0.1, -0.2, -1.4), V(-0.25, 0.7, -0.9), V(0.15, 1.25, -0.5), V(0, HY, -0.15)],
      [V(-0.9, -0.2, 0.45), V(-0.75, 0.45, -0.1), V(-0.2, 0.85, -0.55), V(0.55, 0.55, -0.85), V(1.2, -0.2, -0.8)],
      [V(0.8, -0.2, -1.1), V(1.0, 1.1, -1.25), V(0.55, 2.1, -1.1), V(-0.1, 2.0, -0.6)],
    ];
    roots.forEach((pts, i) => {
      const r = [0.27, 0.23, 0.2, 0.13, 0.15][i];
      this.add(staticTube(pts, { radius: barkRadius(r, r * 0.45, i + 3), color: barkColor(0x1c1712, 0x7a6e58, 0x4a6a24, 1.2), segs: 110, radial: 24, uvLen: 1.3 }, MAT.bark()));
      // twining creeper around each root
      const curve = new THREE.CatmullRomCurve3(pts);
      const tw = Array.from({ length: 34 }, (_, k) => {
        const u = k / 33;
        const p = curve.getPointAt(u), a = u * 26 + i;
        const tn = curve.getTangentAt(u);
        const n = V(0, 0, 1).cross(tn).normalize(), b = tn.clone().cross(n);
        return p.addScaledVector(n, Math.cos(a) * r * (1 - u * 0.4)).addScaledVector(b, Math.sin(a) * r * (1 - u * 0.4));
      });
      this.add(staticTube(tw, { radius: () => 0.022, color: gradient(0x1f3c10, 0x4a7a22), segs: 130, radial: 6 }, MAT.leaf()));
    });

    const B = this.bloom;
    B.position.set(0, HY, 0.05);
    const ringPetals = (n: number, off: number, y: number, len: number, wid: number, under: boolean) => {
      for (let i = 0; i < n; i++) {
        const h = new THREE.Group();
        h.rotation.y = (i / n) * Math.PI * 2 + off;
        h.position.y = y;
        const p = petal(
          {
            len: len * (0.93 + R() * 0.12), wid, thick: 0.05, bend: [0.28 + (under ? 0.12 : 0), -0.7], cup: 0.45, ruffle: 0.012,
            color: (u, v, inner) => {
              const c = under ? ramp([[0, C(0x4a0c18)], [0.6, C(0x9a2a48)], [1, C(0xc0486a)]], u) : ramp([[0, C(0x4a0a3a)], [0.22, C(0xb83a74)], [0.55, C(0xe87ab4)], [1, C(0xf4a8d0)]], u);
              const vein = Math.pow(Math.abs(Math.cos(v * 11 + fbm(u * 5, v * 5, i) * 2)), 10) * (1 - u);
              c.lerp(C(0x6a0a4a), clamp01(vein));
              if (Math.abs(v) < 0.07) c.lerp(C(0xffd0e4), 0.35);
              if (!under && u < 0.45 && fbm(u * 30, v * 18, i) > 0.66) c.lerp(C(0xfff0c0), 0.8);
              if (!inner) c.multiplyScalar(0.7);
              return c;
            },
          },
          { bend: [under ? 1.55 : 1.35, under ? 0.45 : 0.15] }, MAT.petal()
        );
        p.position.z = 0.14;
        h.add(p);
        B.add(h);
        this.petals.push(p);
      }
    };
    ringPetals(6, 0, 0.03, 0.98, 0.56, false);
    ringPetals(6, Math.PI / 6, -0.06, 1.08, 0.46, true);

    // olive armoured sepal hoods
    for (let i = 0; i < 4; i++) {
      const h = new THREE.Group();
      h.rotation.y = (i / 4) * Math.PI * 2 + 0.75;
      h.position.y = -0.14;
      const p = petal(
        {
          len: 0.98, wid: 0.62, thick: 0.1, bend: [0.62, -1.15], cup: 0.85, shape: broad, jag: { count: 6, depth: 0.12 },
          color: (u, v, inner) => (inner ? C(0x7a2a30).lerp(C(0xa8904a), u) : ramp([[0, C(0x2a2a10)], [0.5, C(0x6a681e)], [1, C(0xaa9a38)]], u + fbm(u * 14, v * 12, i) * 0.6 - 0.3)),
          teeth: { count: 5, len: 0.08, rad: 0.022, from: 0.45, to: 0.9, color: 0x6a5a20, tipColor: 0xd8cc88 },
        },
        { bend: [1.9, -0.85] }, MAT.flesh(), MAT.horn()
      );
      p.position.z = 0.22;
      h.add(p);
      B.add(h);
      this.petals.push(p);
    }
    // heart: throat, stamens, anthers
    B.add(mesh(blob(0.24, 0.18, 0.24, 0.3, 4, (n) => C(n.y > 0.5 ? 0x16000c : 0x5a1038), 36), MAT.wet()).translateY(-0.04));
    const st: THREE.BufferGeometry[] = [];
    const anther = blob(0.024, 0.045, 0.024, 0, 1, () => C(0xffefc0), 8);
    for (let i = 0; i < 44; i++) {
      const a = i * 2.39996, r = 0.14 + R() * 0.1, out = 0.22 + R() * 0.2;
      const P = (rr: number, y: number) => V(Math.cos(a) * rr, y, Math.sin(a) * rr);
      const end = P(out + 0.08, 0.2 + R() * 0.16);
      st.push(horn([P(r, 0.02), P(out, 0.2), end], 0.014, C(0x9a1a4a), C(0xffb0c0)));
      st.push(placed(anther, end, P(1, 0.6)));
    }
    B.add(mesh(merge(st), MAT.horn()));
    this.add(B);
    this.add(mesh(blob(0.3, 0.3, 0.34, 0.4, 3, (_n, d) => C(0x3a4a18).offsetHSL(0, 0, d * 0.3)), MAT.flesh()).translateY(HY).translateZ(-0.28));

    // slime strands
    for (let i = 0; i < 9; i++) {
      const x = (R() - 0.5) * 1.3, y = HY - 0.2 - R() * 0.4, len = 0.18 + R() * 0.35;
      this.drool.add(staticTube([V(x, y, 0.42), V(x + 0.01, y - len * 0.5, 0.45), V(x, y - len, 0.45)], { radius: (t) => (t > 0.86 ? 0.02 * Math.sin(((t - 0.86) / 0.14) * Math.PI) + 0.003 : 0.004 + 0.003 * (1 - t)), color: () => C(0xffffff), segs: 30, radial: 7 }, MAT.slime()));
    }
    this.add(this.drool);

    // lure vines
    for (let i = 0; i < 6; i++) {
      const mat = glowMat(0x22ff55, 0.1);
      const bulb = new THREE.Group();
      const lump = blob(0.2, 0.21, 0.2, 0.75, 2.6, (_n, d) => ramp([[0, C(0x04300c)], [0.5, C(0x1aa83a)], [1, C(0xb8ff90)]], clamp01(0.5 + d * 2.6)), 44);
      const core = mesh(lump, mat);
      core.position.y = 0.19;
      bulb.add(core);
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2;
        const P = (r: number, y: number) => V(Math.cos(a) * r, y, Math.sin(a) * r);
        bulb.add(mesh(horn([P(0.02, -0.02), P(0.2, 0.08), P(0.15, 0.3)], 0.06, C(0x1a3a0c), C(0x8aa830), 8, 10), MAT.leaf()));
      }
      if (i === 0) {
        this.light.position.y = 0.3;
        bulb.add(this.light);
      }
      const a = new Appendage(
        { radius: (t, ang, d) => lerp(0.065, 0.03, t) * (1 + 0.18 * Math.sin(ang * 3 + d * 14)), color: gradient(0x10300c, 0x2e9a3a, 0.3), segs: 120, radial: 10 },
        MAT.wet(),
        { head: bulb, phase: i * 1.3, thorns: { geo: blob(0.016, 0.016, 0.016, 0, 1, () => C(0x7aff70), 8), mat, count: 18, seed: i + 20 } }
      );
      this.add(a.group);
      this.vines.push({ a, mat });
    }
    void pointed;
  }

  pose({ t, open, reach, target }: Pose) {
    this.petals.forEach((p) => p.setOpen(open));
    this.bloom.rotation.x = lerp(0.55, 1.32, open);
    this.bloom.rotation.z = Math.sin(t * 0.8) * 0.04;
    this.drool.visible = open > 0.6;
    this.drool.scale.y = 1 + Math.sin(t * 1.3) * 0.02;
    const dir = target.clone().setY(0).normalize();
    const side = V(-dir.z, 0, dir.x);
    const at = (f: number, s: number, y: number) => dir.clone().multiplyScalar(f).addScaledVector(side, s).setY(y);
    this.vines.forEach(({ a, mat }, i) => {
      const s = i % 2 ? 1 : -1;
      const base = V(s * 0.05, 1.65, 0.15);
      const a0 = (i / 6) * Math.PI * 2 + 0.5;
      const G = (r: number, da: number, y = 0.07) => V(Math.cos(a0 + da) * r, y, Math.sin(a0 + da) * r);
      const rest = resample([base, V(s * 0.25, 1.1, -0.1), G(0.55, -0.4, 0.4), G(1.05, -0.2), G(1.45, 0.15), G(1.6, 0.5), G(1.35, 0.72, 0.09)]);
      let strike: THREE.Vector3[];
      if (i < 2) {
        const ctrl = base.clone().lerp(target, 0.5).addScaledVector(side, s * 1.35);
        ctrl.y = 0.7 + i * 1.7;
        strike = grabPath(base, ctrl, target, 0.36, 1.1, i ? 0.22 : -0.2, s);
      } else {
        const k = i - 2;
        const sd = k % 2 ? 1 : -1;
        const hi = k < 2;
        strike = resample([
          base, at(0.8, sd * 0.3, hi ? 1.9 : 1.0), at(0.9, sd * 1.3, hi ? 2.7 : 0.45), at(1.7, sd * 1.9, hi ? 3.0 : 0.7),
          at(2.4, sd * 1.3, hi ? 2.6 + k * 0.2 : 1.5), at(hi ? 2.7 : 2.2, sd * (hi ? 0.95 : 1.65), hi ? 2.0 : 2.0),
        ]);
      }
      a.update(rest, strike, reach, reach, t + i * 1.7, 0.11);
      a.head!.scale.setScalar(lerp(0.5, i < 2 ? 0.9 : 1.15, reach) * (1 + 0.05 * Math.sin(t * 4 + i) * reach));
      mat.emissiveIntensity = lerp(0.04, 0.9 + 0.3 * Math.sin(t * 3 + i), smooth(0, 0.8, reach));
    });
    this.light.intensity = reach * 2.2;
  }

  focus(attacking: boolean) {
    return { center: V(0, attacking ? 1.75 : 1.85, 0.25), radius: attacking ? 1.15 : 0.8, dir: V(0.25, 0.2, 1) };
  }
}
