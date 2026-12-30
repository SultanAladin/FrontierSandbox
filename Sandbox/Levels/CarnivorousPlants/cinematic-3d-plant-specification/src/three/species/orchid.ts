import * as THREE from "three";
import { blob, broad, gradient, horn, merge, mesh, petal, placed, pointed, staticTube, strap, thornGeo, Petal } from "../geo";
import { MAT } from "../materials";
import { Appendage, Pose, Predator, grabPath, resample } from "../predator";
import { C, V, clamp01, fbm, lerp, ramp, rng, smooth } from "../util";

/** Thick sculpted bowl (outer armour + inner gum) with spikes and a toothed lip. Opens towards +Y, hinge at -Z. */
function podShell(seed: number) {
  const R = rng(seed);
  const prof: THREE.Vector2[] = [];
  const N = 22;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 0.5;
    prof.push(new THREE.Vector2(Math.sin(a) * 0.56 + 0.001, -Math.cos(a) * 0.46));
  }
  prof.push(new THREE.Vector2(0.55, 0.035), new THREE.Vector2(0.5, 0.045));
  for (let i = N; i >= 0; i--) {
    const a = (i / N) * Math.PI * 0.5;
    prof.push(new THREE.Vector2(Math.sin(a) * 0.46 + 0.001, -Math.cos(a) * 0.36));
  }
  const g = new THREE.LatheGeometry(prof, 64);
  const p = g.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(p.count * 3);
  const v = V();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const j = i % prof.length;
    const inner = j > N + 1;
    const a = Math.atan2(v.z, v.x);
    const rib = Math.pow(Math.abs(Math.cos(a * 7)), 0.3);
    const n = fbm(v.x * 7 + seed, v.y * 7, v.z * 7);
    const c = inner ? ramp([[0, C(0x2a0208)], [0.5, C(0x8a1428)], [1, C(0xd84a60)]], clamp01(-v.y * -2 + n * 0.8 - 0.1 + Math.abs(v.y + 0.3))) : ramp([[0, C(0x120c0c)], [0.55, C(0x3a2a28)], [1, C(0x8a7060)]], n * rib * 1.4 - 0.2);
    c.toArray(col, i * 3);
    if (!inner) {
      const k = 0.92 + rib * 0.1 + (n - 0.5) * 0.14;
      p.setXYZ(i, v.x * k, v.y, v.z * k);
    }
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  const group = new THREE.Group();
  group.add(mesh(g, MAT.flesh()));
  const spikes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 46; i++) {
    const a = i * 2.39996, e = 0.25 + (i / 46) * 1.15;
    const d = V(Math.cos(a) * Math.sin(e) / 0.56, -Math.cos(e) / 0.46, Math.sin(a) * Math.sin(e) / 0.56).normalize();
    const at = V(Math.cos(a) * Math.sin(e) * 0.54, -Math.cos(e) * 0.45, Math.sin(a) * Math.sin(e) * 0.54);
    const len = 0.13 + R() * 0.15;
    spikes.push(horn([at.clone().addScaledVector(d, -0.03), at.clone().addScaledVector(d, len * 0.6), at.clone().addScaledVector(d, len).add(V(0, len * 0.25, 0))], 0.035, C(0x241818), C(0xd8c8b0)));
  }
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * Math.PI * 2;
    const P = (r: number, y: number) => V(Math.cos(a) * r, y, Math.sin(a) * r);
    const h = i % 2 ? 0.13 : 0.2;
    spikes.push(horn([P(0.51, 0.01), P(0.51, h * 0.6), P(0.45, h)], 0.028, C(0xb89870), C(0xfff6e4)));
  }
  group.add(mesh(merge(spikes), MAT.horn()));
  return group;
}

/** Species 5 – translucent white/pink orchid above a spiked armoured pod-jaw. */
export class Orchid extends Predator {
  info = {
    name: "Thorned Snapdragon Orchid",
    latin: "Antirrhinum draconis",
    disguise: "A dewy orchid bud on a thorned stem above an old spiny seed case.",
    attack: "Translucent petals unfurl, curled filaments whip out, and the seed case splits into a toothed pod-jaw.",
    color: "#f7b8e8",
  };
  private petals: Petal[] = [];
  private filaments: Appendage[] = [];
  private top: THREE.Group;
  private bottom: THREE.Group;
  private bloom = new THREE.Group();
  private dragon = new THREE.Group();

  constructor() {
    super(53);
    const R = this.R;
    this.mouth = V(0, 0.75, 0.55);

    const hinge = V(0, 0.72, -0.42);
    this.bottom = new THREE.Group();
    this.top = new THREE.Group();
    for (const [g, flip] of [[this.bottom, false], [this.top, true]] as const) {
      g.position.copy(hinge);
      const s = podShell(flip ? 9 : 4);
      s.position.z = 0.54;
      if (flip) s.rotation.x = Math.PI;
      g.add(s);
      this.add(g);
    }
    // gums / tongue inside pod
    this.add(mesh(blob(0.24, 0.09, 0.28, 0.5, 5, (_n, d) => C(0xb02848).offsetHSL(0, 0, d * 0.3)), MAT.wet()).translateY(0.52).translateZ(0.08));

    const thorn = thornGeo(0.17, 0.035, 0x2a1a20, 0xd8b0a0);
    const stem = (pts: THREE.Vector3[], r0: number, r1: number, nThorn: number) => {
      this.add(staticTube(pts, { radius: (t, a, d) => lerp(r0, r1, t) * (1 + 0.12 * Math.sin(a * 5) + 0.08 * Math.sin(d * 17)), color: gradient(0x2e2428, 0x66803a, 0.4), segs: 70, radial: 16 }, MAT.bark()));
      const curve = new THREE.CatmullRomCurve3(pts);
      const gs: THREE.BufferGeometry[] = [];
      for (let i = 0; i < nThorn; i++) {
        const u = (i + 0.5) / nThorn;
        const p = curve.getPointAt(u), tn = curve.getTangentAt(u);
        const n = V(Math.cos(i * 2.4), 0, Math.sin(i * 2.4));
        n.addScaledVector(tn, -n.dot(tn)).normalize();
        gs.push(placed(thorn, p.addScaledVector(n, lerp(r0, r1, u) * 0.8), n, 0.7 + R() * 0.6));
      }
      this.add(mesh(merge(gs), MAT.horn()));
    };
    stem([V(0, -0.1, -0.7), V(0.05, 0.6, -0.72), V(-0.18, 1.45, -0.55), V(0.05, 1.95, -0.3), V(0, 2.25, 0)], 0.15, 0.085, 24);
    stem([V(0, -0.1, -0.7), V(0.35, 0.2, -0.1), V(0, 0.28, 0.05)], 0.1, 0.07, 6);
    stem([V(-0.1, 1.2, -0.62), V(-0.85, 1.6, -0.45), V(-1.45, 1.5, -0.1)], 0.06, 0.012, 10);
    stem([V(0, 0.9, -0.68), V(0.8, 1.1, -0.7), V(1.35, 1.6, -0.45)], 0.055, 0.012, 9);

    // serrated leaves
    const leafAt: [THREE.Vector3, number, number][] = [
      [V(-1.4, 1.5, -0.12), -1.2, 0.8], [V(-0.9, 1.6, -0.45), -2.3, 0.7], [V(1.3, 1.57, -0.47), 1.3, 0.75], [V(0.8, 1.12, -0.7), 2.5, 0.7],
      [V(0.05, 1.7, -0.42), 0.5, 0.85], [V(-0.05, 1.65, -0.45), -0.7, 0.75], [V(0, 0.05, -0.7), 2.2, 1.0], [V(0, 0.05, -0.7), -2.2, 1.0], [V(0, 0.05, -0.7), 3.14, 0.9], [V(0, 0.05, -0.65), 0.9, 1.0], [V(0, 0.05, -0.65), -0.9, 1.0],
    ];
    leafAt.forEach(([p, az, len], i) => {
      const leaf = petal(
        { len, wid: len * 0.42, thick: 0.03, bend: [0.8, 1.1], cup: 0.4, jag: { count: 8, depth: 0.25 }, segU: 36, segV: 12, color: (u, v) => ramp([[0, C(0x1c3a14)], [0.6, C(0x4a7a30)], [1, C(0x9ab860)]], u + fbm(u * 8, v * 8, i) * 0.3).offsetHSL(0, 0, Math.abs(v) < 0.08 ? 0.12 : 0) },
        null, MAT.leaf()
      );
      leaf.position.copy(p);
      leaf.rotation.y = az;
      this.add(leaf);
    });

    // bloom
    const B = this.bloom;
    B.position.set(0, 2.25, 0.02);
    const add = (az: number, y: number, spec: Parameters<typeof petal>[0], open: Parameters<typeof petal>[1], mat = MAT.orchid()) => {
      const h = new THREE.Group();
      h.rotation.y = az;
      h.position.y = y;
      const p = petal(spec, open, mat);
      p.position.z = 0.08;
      h.add(p);
      B.add(h);
      this.petals.push(p);
    };
    const pinkWhite = (seed: number) => (u: number, v: number, inner: boolean) => {
      const edge = clamp01(Math.pow(Math.abs(v), 3) * 0.9 + smooth(0.65, 1, u));
      const c = C(0xfdf2f8).lerp(C(0xd8449a), edge * 0.95);
      c.lerp(C(0x8a1466), smooth(0.35, 0, u));
      const vein = Math.pow(Math.abs(Math.cos(v * 13 + fbm(u * 6, v * 6, seed) * 2.5)), 16) * smooth(0.85, 0.2, u);
      c.lerp(C(0xb03a90), vein * 0.8);
      if (!inner) c.lerp(C(0xc8a0d0), 0.35);
      return c;
    };
    // three broad banner petals (up and sides), two ribbon petals, one spotted lip
    [Math.PI, Math.PI - 1.75, Math.PI + 1.75].forEach((az, i) =>
      add(az, 0, { len: i ? 1.2 : 1.42, wid: i ? 1.0 : 1.12, thick: 0.035, bend: [0.55, -1.15], cup: 0.35, ruffle: 0.04, ruffleFreq: 14, shape: broad, color: pinkWhite(i) }, { bend: [i ? 1.15 : 0.6, i ? 0.55 : 0.55] })
    );
    [0.85, -0.85].forEach((az, i) => add(az, 0.02, { len: 1.25, wid: 0.3, thick: 0.035, bend: [0.4, -0.8], cup: 0.7, shape: pointed, color: pinkWhite(i + 5) }, { bend: [1.25, 1.7], bendPow: 2.6 }));
    add(0, -0.08, {
      len: 0.72, wid: 0.56, thick: 0.07, bend: [0.5, -1.0], cup: 0.8, jag: { count: 6, depth: 0.3 },
      color: (u, v) => (fbm(u * 24, v * 14, 8) > 0.62 ? C(0x4a0a5a) : ramp([[0, C(0x6a1a80)], [0.6, C(0xb858c0)], [1, C(0xf8d0e8)]], u)),
    }, { bend: [1.9, 0.5] });

    // dragon-snout column
    const D = this.dragon;
    D.add(mesh(blob(0.15, 0.2, 0.17, 0.5, 5, (_n, d) => C(0x8a3aa0).offsetHSL(0, 0, d * 0.5)), MAT.wet()).translateY(0.2));
    D.add(mesh(blob(0.09, 0.08, 0.2, 0.4, 6, () => C(0xb060b8), 24), MAT.wet()).translateY(0.3).translateZ(0.15));
    for (const s of [-1, 1]) {
      D.add(mesh(horn([V(s * 0.08, 0.34, -0.02), V(s * 0.2, 0.55, -0.08), V(s * 0.16, 0.72, -0.2)], 0.035, C(0x7a2a70), C(0xffd8f0)), MAT.horn()));
      for (let i = 0; i < 4; i++) D.add(mesh(horn([V(s * 0.06, 0.25, 0.1 + i * 0.06), V(s * 0.08, 0.19, 0.12 + i * 0.06), V(s * 0.05, 0.15, 0.11 + i * 0.06)], 0.014, C(0xf0e0e8), C(0xffffff)), MAT.horn()));
    }
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const P = (r: number, y: number) => V(Math.cos(a) * r, y, Math.sin(a) * r);
      const end = P(0.34 + R() * 0.1, 0.12 + R() * 0.2);
      D.add(staticTube([P(0.08, 0.05), P(0.24, 0.05), end], { radius: (t) => lerp(0.018, 0.009, t), color: gradient(0xa0581a, 0xffc060), segs: 16, radial: 7 }, MAT.horn()));
      D.add(mesh(blob(0.025, 0.04, 0.025, 0.3, 8, () => C(0xe89030), 10), MAT.wet()).translateX(end.x).translateY(end.y).translateZ(end.z));
    }
    B.add(D);
    // dew beads
    for (let i = 0; i < 24; i++) {
      const a = R() * Math.PI * 2, r = 0.1 + R() * 0.3;
      B.add(mesh(blob(0.022, 0.022, 0.022, 0, 1, () => C(0xffffff), 8), MAT.slime()).translateX(Math.cos(a) * r).translateY(0.08 + r * 0.4).translateZ(Math.sin(a) * r));
    }
    this.add(B);

    // curling pollen filaments
    for (let i = 0; i < 9; i++) {
      const long = i >= 7;
      const tip = new THREE.Group();
      tip.add(mesh(blob(0.042, 0.085, 0.042, 0.5, 7, () => C(long ? 0xf090c8 : 0xa0208a), 14), MAT.wet()));
      if (i < 3) for (const s of [-1, 1]) tip.add(mesh(horn([V(0, 0, 0), V(s * 0.1, 0.07, 0), V(s * 0.04, 0.17, 0)], 0.022, C(0x8a1a70), C(0xffc8ee)), MAT.horn()));
      const a = new Appendage(
        { radius: (t) => (long ? 0.015 + Math.sin(t * Math.PI) * 0.045 : lerp(0.032, 0.012, t)), color: long ? gradient(0xd060a8, 0xffe0f0, 0.15) : gradient(0x8a1a74, 0xf080d0, 0.15), segs: 110, radial: 9 },
        MAT.wet(), { head: tip, phase: i * 2.1 }
      );
      this.add(a.group);
      this.filaments.push(a);
    }
    void strap;
  }

  pose({ t, open, reach, target }: Pose) {
    this.petals.forEach((p) => p.setOpen(open));
    this.bloom.rotation.x = lerp(0.2, 0.95, open);
    this.dragon.scale.setScalar(lerp(0.55, 1.1, open));
    const gape = open * (0.55 + 0.06 * Math.sin(t * 7));
    this.top.rotation.x = -gape * 1.25;
    this.bottom.rotation.x = gape * 0.2;

    const dir = target.clone().setY(0).normalize();
    const side = V(-dir.z, 0, dir.x);
    const at = (f: number, s: number, y: number) => dir.clone().multiplyScalar(f).addScaledVector(side, s).setY(y);
    this.filaments.forEach((a, i) => {
      const az = (i / 9) * Math.PI * 2;
      const c = Math.cos(az), s = Math.sin(az);
      const base = V(c * 0.08, 2.38, 0.12 + s * 0.08);
      // tight fiddlehead curl
      const curlAt = (centre: THREE.Vector3, r: number, ax: THREE.Vector3) =>
        Array.from({ length: 5 }, (_, k) => {
          const th = (k / 4) * Math.PI * 1.7;
          const rr = r * (1 - k * 0.17);
          return centre.clone().addScaledVector(ax, Math.sin(th) * rr).add(V(0, Math.cos(th) * rr, 0));
        });
      const rest = resample([base, V(c * 0.12, 2.65, 0.05 + s * 0.12), ...curlAt(V(c * 0.2, 2.75, s * 0.2), 0.1, V(c, 0, s))]);
      let strike: THREE.Vector3[];
      if (i < 3) {
        const sd = [1, -1, 0.2][i];
        const ctrl = base.clone().lerp(target, 0.5).addScaledVector(side, sd * 1.3);
        ctrl.y = i === 2 ? 3.4 : 2.0 + i * 0.3;
        strike = grabPath(base, ctrl, target, 0.3 + i * 0.03, 1.2, -0.2 + i * 0.22, sd > 0 ? 1 : -1);
      } else if (i < 7) {
        const sd = i % 2 ? 1 : -1;
        const h = i < 5 ? 3.55 : 2.0;
        const end = at(1.2 + (i % 3) * 0.2, sd * (1.35 + (i < 5 ? 0 : 0.35)), h);
        strike = resample([base, base.clone().lerp(end, 0.33).add(V(0, 0.55, 0)), base.clone().lerp(end, 0.7).add(V(0, 0.55, 0)), ...curlAt(end.clone().add(V(0, -0.2, 0)), 0.24, dir.clone().addScaledVector(side, sd * 0.5).normalize())]);
      } else {
        const sd = i === 7 ? 1 : -1;
        strike = resample([base, at(0.7, sd * 0.7, 2.6), at(1.1, sd * 1.1, 1.7), at(1.2, sd * 0.7, 0.9), at(1.7, sd * 0.45, 0.55), at(2.1, sd * 1.1, 1.0), at(1.9, sd * 1.4, 1.35)]);
      }
      a.update(rest, strike, reach, reach, t + i, 0.06);
      a.head!.scale.setScalar(lerp(0.6, 1.2, reach));
    });
  }

  focus(attacking: boolean) {
    return attacking ? { center: V(0, 1.55, 0.25), radius: 1.3, dir: V(0.3, 0.12, 1) } : { center: V(0, 2.55, 0), radius: 0.8, dir: V(0.3, 0.2, 1) };
  }
}
