import * as THREE from "three";
import { barkColor, barkRadius, blob, gradient, horn, merge, mesh, petal, placed, staticTube, strap, Petal } from "../geo";
import { MAT } from "../materials";
import { Appendage, Pose, Predator, coilPath, grabPath, resample } from "../predator";
import { C, V, fbm, lerp, ramp, smooth } from "../util";

/** Species 1 – braided woody trunk, serrated white/pink petals, six whip stamens with red trap-heads. */
export class Snapper extends Predator {
  info = {
    name: "Multi-Stamen Snapper",
    latin: "Dionaea flagellifera",
    disguise: "A gnarled flowering shrub with a single tall white-and-pink bud.",
    attack: "Petals peel open and six whip stamens lash out; red trap-jaws seize the prey.",
    color: "#f08ac8",
  };
  private petals: Petal[] = [];
  private whips: { a: Appendage; lobes: THREE.Object3D[]; az: number }[] = [];

  constructor() {
    super(11);
    const R = this.R;
    this.mouth = V(0, 2.3, 0.35);
    const TOP = 1.65;

    // braided trunk with splayed roots
    for (let i = 0; i < 6; i++) {
      const a0 = (i / 6) * Math.PI * 2;
      const P = (r: number, y: number, tw: number) => V(Math.cos(a0 + tw) * r, y, Math.sin(a0 + tw) * r);
      const pts = [P(1.35 + R() * 0.3, -0.05, -0.5), P(0.85, 0.12, -0.15), P(0.36, 0.22, 0.4), P(0.2, 0.55, 1.5), P(0.17 + R() * 0.08, 0.95, 2.8), P(0.15, 1.3, 3.9), P(0.2, TOP, 4.7)];
      this.add(staticTube(pts, { radius: barkRadius(0.1 + R() * 0.025, 0.13, i), color: barkColor(0x2a1b10, 0xa08468, 0x45601e, 0.3), segs: 90, radial: 18, uvLen: 1.2 }, MAT.bark()));
      // rootlets
      const s = P(0.8, 0.12, -0.1);
      this.add(staticTube([s, P(1.0, 0.05, 0.3), P(1.3 + R() * 0.3, -0.04, 0.35)], { radius: barkRadius(0.05, 0.008, i + 9), color: barkColor(0x20150c, 0x7a6248, 0x45601e, 0.2), segs: 30, radial: 8 }, MAT.bark()));
    }

    // receptacle + carpet of golden stamens
    this.add(mesh(blob(0.46, 0.26, 0.46, 0.3, 4, (_n, d) => C(0xb8501a).offsetHSL(0, 0, d * 0.4)), MAT.flesh()).translateY(TOP + 0.05));
    const nub = horn([V(0, 0, 0), V(0.012, 0.09, 0), V(0.03, 0.15, 0)], 0.022, C(0x9a3a08), C(0xffc830));
    const bead = blob(0.022, 0.03, 0.022, 0, 1, () => C(0xffb520), 8);
    const nubs: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 230; i++) {
      const a = i * 2.39996, r = Math.sqrt(i / 230) * 0.44;
      const y = TOP + 0.05 + 0.25 * Math.sqrt(Math.max(0, 1 - (r / 0.46) ** 2));
      const dir = V(Math.cos(a) * r * 1.8, 1, Math.sin(a) * r * 1.8).normalize();
      const p = V(Math.cos(a) * r, y - 0.02, Math.sin(a) * r);
      nubs.push(placed(nub, p, dir, 0.7 + R() * 0.7));
      if (i % 2) nubs.push(placed(bead, p.clone().addScaledVector(dir, 0.14), dir));
    }
    this.add(mesh(merge(nubs), MAT.horn()));

    // six serrated petals
    const white = C(0xf4efe4), pink = C(0xe58ac4), purple = C(0x8e2c78), orange = C(0xd8691c), grey = C(0x8f8a92);
    for (let i = 0; i < 6; i++) {
      const holder = new THREE.Group();
      holder.position.y = TOP;
      holder.rotation.y = (i / 6) * Math.PI * 2 + 0.26;
      const p = petal(
        {
          len: 1.75 + (i % 2) * 0.12, wid: 1.08, thick: 0.085, bend: [0.78 + (i % 2) * 0.08, -1.2], cup: 0.55, ruffle: 0.025,
          color: (u, v, inner) => {
            const streak = fbm(v * 9, u * 2.2, i);
            const c = ramp([[0, C(0xd9d3b8)], [0.45, white], [0.72, pink.clone().lerp(white, 0.35)], [0.9, pink], [1, purple]], u + (streak - 0.5) * 0.35 + v * v * 0.1);
            if (inner) {
              const sp = smooth(0.42, 0.08, u + Math.abs(v) * 0.35) * smooth(0.42, 0.62, fbm(v * 14, u * 26, i + 4));
              c.lerp(orange, sp);
            } else c.lerp(grey, (1 - smooth(0.1, 0.75, u)) * 0.6 + (streak - 0.5) * 0.3);
            return c;
          },
          teeth: { count: 10, len: 0.25, rad: 0.033, from: 0.42, to: 0.93, color: 0xb04a92, tipColor: 0x4a1640, lean: 0.9 },
        },
        { bend: [1.82 - (i % 2) * 0.18, -1.0] },
        MAT.petal(), MAT.horn()
      );
      p.position.z = 0.24;
      holder.add(p);
      this.add(holder);
      this.petals.push(p);

      // grey-green sepals beneath
      const s = petal(
        { len: 0.7, wid: 0.3, thick: 0.05, bend: [1.2, -0.6], cup: 0.8, color: (u) => ramp([[0, C(0x39402a)], [1, C(0x7d5a68)]], u) },
        { bend: [2.1, 0.5] }, MAT.leaf()
      );
      const h2 = new THREE.Group();
      h2.position.y = TOP - 0.08;
      h2.rotation.y = holder.rotation.y + Math.PI / 6;
      s.position.z = 0.2;
      h2.add(s);
      this.add(h2);
      this.petals.push(s);
    }

    // whip stamens with trap heads
    for (let i = 0; i < 6; i++) {
      const lobes: THREE.Object3D[] = [];
      const head = new THREE.Group();
      for (let k = 0; k < 2; k++) {
        const side = new THREE.Group();
        side.rotation.y = k * Math.PI;
        const lobe = petal(
          {
            len: 0.34, wid: 0.34, thick: 0.05, bend: [0.55, -0.9], cup: 0.75, shape: (u) => Math.pow(Math.sin(Math.PI * Math.min(1, u * 0.86 + 0.08)), 0.7), segU: 22, segV: 16,
            color: (u, v, inner) => (inner ? ramp([[0, C(0x4a0010)], [0.6, C(0xd81c30)], [1, C(0xff6a6a)]], Math.max(u, Math.abs(v))) : ramp([[0, C(0x5a1430)], [0.6, C(0xb42850)], [1, C(0xee7a98)]], u)),
            teeth: { count: 6, len: 0.1, rad: 0.014, from: 0.25, to: 0.92, color: 0xd8607a, lean: 0.2 },
          },
          null, MAT.wet(), MAT.horn()
        );
        side.add(lobe);
        head.add(side);
        lobes.push(lobe);
      }
      head.add(mesh(blob(0.07, 0.09, 0.07, 0.2, 3, () => C(0x55142c), 16), MAT.flesh()));
      const a = new Appendage(
        { radius: (t, _a, d) => lerp(0.06, 0.028, t) * (1 + 0.08 * Math.sin(d * 30)), color: gradient(0x3b1c24, 0x9c3452, 0.2), segs: 90, radial: 10 },
        MAT.flesh(), { head, phase: i * 1.7 }
      );
      this.add(a.group);
      this.whips.push({ a, lobes, az: (i / 6) * Math.PI * 2 });
    }
  }

  pose({ t, open, reach, target }: Pose) {
    this.petals.forEach((p) => p.setOpen(open));
    this.whips.forEach(({ a, lobes, az }, i) => {
      const cx = Math.cos(az), cz = Math.sin(az);
      const base = V(cx * 0.12, 1.85, cz * 0.12);
      const rest = coilPath(V(cx * 0.06, 1.85, cz * 0.06), 0.08, 0.17, 0.9, 0.55 + (i % 3) * 0.1, az);
      rest[0].copy(base);
      let strike: THREE.Vector3[];
      if (i === 0 || i === 3) {
        const dir = target.clone().setY(0).normalize();
        const side = V(-dir.z, 0, dir.x).multiplyScalar(i === 0 ? 0.9 : -0.9);
        const ctrl = base.clone().lerp(target, 0.5).add(side);
        ctrl.y = Math.max(base.y, target.y) + 1.25;
        strike = grabPath(base, ctrl, target, 0.34, 1.15, i === 0 ? 0.12 : -0.12, i === 0 ? 1 : -1);
      } else {
        const h = 3.4 + (i % 3) * 0.45;
        const out = 0.9 + (i % 2) * 0.55;
        strike = resample([
          base, V(cx * 0.25, 2.5, cz * 0.25), V(cx * out - cz * 0.45, 3.0, cz * out + cx * 0.45),
          V(cx * out * 0.7 + cz * 0.3, h, cz * out * 0.7 - cx * 0.3), V(cx * out * 1.35, h + 0.35, cz * out * 1.35),
          V(cx * out * 1.8, h - 0.05, cz * out * 1.8 + 0.3),
        ]);
      }
      a.update(rest, strike, reach, reach, t + i, 0.13 + 0.02 * (1 - reach));
      const grabbing = (i === 0 || i === 3) && reach > 0.93;
      const gape = grabbing ? 0.1 : lerp(-0.15, 0.55 + 0.3 * Math.sin(t * 5 + i * 2), smooth(0.2, 0.8, reach));
      lobes.forEach((l) => (l.rotation.x = gape));
      a.head!.scale.setScalar(lerp(0.55, 1.6, reach));
    });
  }

  focus(attacking: boolean) {
    return attacking ? { center: V(0, 2.3, 0.2), radius: 1.35, dir: V(0.5, 0.6, 0.62) } : { center: V(0, 2.25, 0), radius: 1.1, dir: V(0.4, 0.3, 0.85) };
  }
}

export { strap };
