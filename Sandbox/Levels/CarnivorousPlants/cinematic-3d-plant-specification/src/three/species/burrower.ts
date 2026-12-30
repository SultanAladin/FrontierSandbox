import * as THREE from "three";
import { blob, broad, gradient, horn, merge, mesh, petal, pointed, staticTube, Petal, Tube } from "../geo";
import { MAT } from "../materials";
import { Appendage, Pose, Predator, grabPath, resample } from "../predator";
import { C, V, clamp01, fbm, lerp, ramp, rng, smooth } from "../util";

const scaleColor = (t: number, a: number, d: number) => {
  const row = d * 9;
  const sc = Math.abs(Math.sin(a * 9 + (Math.floor(row) % 2) * 1.57)) * (row % 1);
  const c = ramp([[0, C(0x3a0a14)], [0.5, C(0x8e1f2c)], [1, C(0xcf4a3a)]], sc + fbm(a * 2, d * 2, 3) * 0.4);
  const belly = smooth(0.55, 0.95, Math.cos(a - Math.PI));
  return c.lerp(C(0xd9a060).multiplyScalar(0.7 + 0.3 * (row % 1)), belly * 0.8 * (1 - t * 0.3));
};

/** Species 3 – a ground rosette that erupts into a serpent with petal frill, fanged jaws and grasping tongue. */
export class Burrower extends Predator {
  info = {
    name: "Burrowing Flower-Maw",
    latin: "Serpentiflora subterranea",
    disguise: "A flat coral rosette pressed to the soil. Everything else is underground.",
    attack: "Erupts like a serpent, flares its petal frill, drops its jaws and fires a forked grasping tongue.",
    color: "#ff6a3c",
  };
  private rosette: { p: Petal; holder: THREE.Group }[] = [];
  private nubs = new THREE.Group();
  private head = new THREE.Group();
  private upper = new THREE.Group();
  private lower = new THREE.Group();
  private frill: Petal[] = [];
  private body: Tube;
  private spikes: THREE.InstancedMesh;
  private tongue: Appendage;
  private tails: THREE.Group[] = [];
  private rubble = new THREE.Group();

  constructor() {
    super(31);
    const R = this.R;
    this.detect = 4.8;
    this.maxReach = 5.4;

    // disguise: low rosette
    for (let i = 0; i < 16; i++) {
      const outer = i < 9;
      const holder = new THREE.Group();
      holder.rotation.y = outer ? (i / 9) * Math.PI * 2 : (i / 7) * Math.PI * 2 + 0.4;
      const p = petal(
        {
          len: outer ? 0.85 : 0.5, wid: outer ? 0.42 : 0.3, thick: 0.05, bend: outer ? [1.5, -0.25] : [1.05, -0.3], cup: 0.35, jag: { count: 4, depth: 0.2 }, shape: pointed, segU: 30, segV: 12,
          color: (u, v, inner) => ramp([[0, C(0x7a1a10)], [0.4, C(outer ? 0xd8492a : 0xf07a30)], [0.8, C(0xe8306a)], [1, C(0x6a8a28)]], u + Math.abs(v) * 0.15 + fbm(u * 7, v * 7, i) * 0.2 - 0.1).multiplyScalar(inner ? 1 : 0.6),
        },
        { bend: [1.95, -1.0] }, MAT.petal()
      );
      holder.add(p);
      holder.position.y = outer ? 0.07 : 0.11;
      this.add(holder);
      this.rosette.push({ p, holder });
    }
    for (let i = 0; i < 24; i++) {
      const a = i * 2.39996, r = Math.sqrt(i / 24) * 0.24;
      this.nubs.add(mesh(horn([V(Math.cos(a) * r, 0.05, Math.sin(a) * r), V(Math.cos(a) * r * 1.3, 0.16, Math.sin(a) * r * 1.3), V(Math.cos(a) * r * 1.5, 0.22 + R() * 0.06, Math.sin(a) * r * 1.5)], 0.028, C(0x8a3a10), C(0xffd050)), MAT.horn()));
    }
    this.add(this.nubs);

    // broken earth thrown up around the burrow
    for (let i = 0; i < 46; i++) {
      const a = R() * Math.PI * 2, r = 0.62 + R() * 0.55, s = 0.07 + R() * 0.17 * (1.2 - r * 0.6);
      const m = mesh(blob(s, s * 0.7, s * 0.9, 0.9, 2.5 + i * 0.1, (_n, d) => C(0x3a2718).offsetHSL(0, 0, d * 0.25), 10), MAT.bark());
      m.position.set(Math.cos(a) * r, 0, Math.sin(a) * r - 0.35);
      m.rotation.set(R() * 3, R() * 3, R() * 3);
      this.rubble.add(m);
    }
    this.add(this.rubble);

    // serpent body
    this.body = new Tube(
      { radius: (t, a, d) => lerp(0.52, 0.34, t) * (1 + 0.07 * Math.sin(d * 9 * Math.PI * 2 * 0.5) + 0.04 * Math.abs(Math.sin(a * 9))), color: scaleColor, segs: 150, radial: 36, uvLen: 1 },
      MAT.flesh()
    );
    this.add(this.body.mesh);
    this.spikes = new THREE.InstancedMesh(horn([V(0, -0.05, 0), V(0, 0.2, -0.02), V(0, 0.38, -0.2)], 0.1, C(0x52101c), C(0xff5a4a), 8, 10), MAT.horn(), 54);
    this.spikes.castShadow = true;
    this.spikes.frustumCulled = false;
    this.add(this.spikes);

    // jaws
    const R2 = rng(5);
    for (const up of [true, false]) {
      const hinge = up ? this.upper : this.lower;
      const tilt = new THREE.Group();
      tilt.rotation.x = Math.PI / 2;
      const flip = new THREE.Group();
      flip.rotation.y = up ? Math.PI : 0;
      const jaw = petal(
        {
          len: up ? 1.2 : 1.02, wid: up ? 0.95 : 0.78, thick: up ? 0.22 : 0.17, bend: [up ? -0.05 : 0, up ? 0.2 : -0.0], cup: 0.62, shape: (u) => (0.95 - 0.55 * u) * (1 - Math.pow(u, 7)) + 0.02,
          color: (u, v, inner) =>
            inner
              ? ramp([[0, C(0x1a0006)], [0.45, C(0x6a0a1c)], [1, C(0xc8405a)]], u + Math.abs(v) * 0.2 + Math.sin(u * 40) * 0.05)
              : ramp([[0, C(0x7a1822)], [0.5, C(0xd23a34)], [0.75, C(0xec4a86)], [1, C(0xff9a3a)]], u + fbm(u * 10, v * 6, up ? 1 : 2) * 0.4 - 0.2 - Math.abs(v) * 0.15),
          teeth: { count: 8, len: 0.27, rad: 0.055, from: 0.22, to: 0.9, color: 0xd8b878, tipColor: 0xfff6dc, lean: 0.15, tip: false },
        },
        null, MAT.flesh(), MAT.horn()
      );
      flip.add(jaw);
      tilt.add(flip);
      hinge.add(tilt);
      const s = up ? 1 : -1;
      for (const x of [-0.19, 0.19]) hinge.add(mesh(horn([V(x, 0, 1.0), V(x * 1.25, -s * 0.24, 1.14), V(x * 1.1, -s * (up ? 0.54 : 0.38), 1.02)], up ? 0.095 : 0.072, C(0xc89a58), C(0xfff8e4), 12, 14), MAT.horn()));
      // ridge of petal-scales along the snout
      if (up)
        for (let i = 0; i < 6; i++) {
          const z = 0.15 + i * 0.16;
          hinge.add(mesh(horn([V(0, 0.08, z), V(0, 0.34 - i * 0.03, z - 0.06), V((R2() - 0.5) * 0.1, 0.46 - i * 0.045, z - 0.3)], 0.085, C(0xa0203a), C(0xffa050), 8, 10), MAT.horn()));
        }
      this.head.add(hinge);
    }
    // skull and gullet
    const skull = mesh(blob(0.48, 0.44, 0.4, 0.2, 3, (n, d) => ramp([[0, C(0x4a0c18)], [1, C(0xb8333a)]], clamp01(n.y * 0.4 + 0.5 + d)), 48), MAT.flesh());
    skull.position.z = -0.12;
    this.head.add(skull);
    const gullet = mesh(blob(0.3, 0.22, 0.12, 0.3, 5, () => C(0x22000a), 24), MAT.wet());
    gullet.position.z = 0.22;
    this.head.add(gullet);

    // flared petal frill
    const frillSpec = (i: number, len: number, wid: number, cols: number[]) => ({
      len, wid, thick: 0.055, cup: 0.45, jag: { count: 3.5, depth: 0.32 }, shape: pointed, segU: 36, segV: 14,
      color: (u: number, v: number) => ramp([[0, C(cols[0])], [0.5, C(cols[1])], [1, C(cols[2])]], u + Math.abs(v) * 0.2 + fbm(u * 6, v * 8, i) * 0.3 - 0.15).offsetHSL(0, 0, Math.abs(v) < 0.08 ? 0.12 : 0),
    });
    for (let i = 0; i < 20; i++) {
      const back = i >= 11;
      const a = back ? ((i - 11) / 9) * Math.PI * 2 + 0.3 : (i / 11) * Math.PI * 2;
      const crest = !back && i === 0;
      const holder = new THREE.Group();
      holder.rotation.z = a;
      holder.position.z = back ? -0.25 : -0.05;
      const len = crest ? 1.5 : back ? 0.8 : 1.05 + R() * 0.2;
      const p = petal(
        { ...frillSpec(i, len, crest ? 0.7 : 0.46, back ? [0x4a1020, 0xa01c34, 0x7ab030] : [0x8a1428, i % 2 ? 0xf05030 : 0xe82c78, 0xff8ac0]), bend: [-1.3, -0.15] },
        { bend: back ? [-0.75, -0.5] : [-0.2, -0.75] }, MAT.petal()
      );
      p.position.y = 0.3;
      holder.add(p);
      this.head.add(holder);
      this.frill.push(p);
    }
    // green feelers
    for (let i = 0; i < 6; i++) {
      const s = i % 2 ? 1 : -1;
      const y = 0.28 - Math.floor(i / 2) * 0.2;
      this.head.add(staticTube([V(s * 0.3, y, 0.1), V(s * (0.7 + (i % 3) * 0.1), y + 0.3, 0.35), V(s * 1.05, y + 0.65 - i * 0.05, 0.05), V(s * 1.0, y + 1.0 - i * 0.12, -0.35)], { radius: (t) => lerp(0.045, 0.006, t), color: gradient(0x3f7a1c, 0xc8f060), segs: 36, radial: 8 }, MAT.wet()));
    }
    this.add(this.head);

    // forked tongue
    const fork = new THREE.Group();
    for (const s of [-1, 1]) fork.add(mesh(horn([V(0, -0.05, 0), V(s * 0.08, 0.14, 0), V(s * 0.23, 0.22, 0.03)], 0.055, C(0xc8304e), C(0xff9aa8), 10, 14), MAT.wet()));
    this.tongue = new Appendage({ radius: (t, a, d) => lerp(0.12, 0.052, t) * (1 - 0.25 * Math.abs(Math.sin(a))) * (1 + 0.06 * Math.sin(d * 26)), color: gradient(0x5a0818, 0xe05070, 0.2), segs: 100, radial: 14 }, MAT.wet(), { head: fork, restExtent: 0.02 });
    this.add(this.tongue.group);

    // tail loops breaking the surface
    for (let k = 0; k < 2; k++) {
      const g = new THREE.Group();
      const s = k ? -1 : 1;
      const pts = [V(s * 1.3, -0.5, -0.4), V(s * 1.6, 0.55, -0.8), V(s * 1.9, 1.05 - k * 0.2, -1.4), V(s * 2.05, 0.55, -2.0), V(s * 1.9, -0.45, -2.4)];
      const tube = new Tube({ radius: (t) => 0.26 - t * 0.07, color: scaleColor, segs: 70, radial: 24, uvLen: 1 }, MAT.flesh()).sweep(pts);
      g.add(tube.mesh);
      const sp: THREE.BufferGeometry[] = [];
      for (let i = 2; i < 13; i++) {
        const p = tube.curve.getPointAt(i / 14), tn = tube.curve.getTangentAt(i / 14);
        const up = V(0, 1, 0).addScaledVector(tn, -tn.y).normalize();
        const b = p.clone().addScaledVector(up, 0.18);
        sp.push(horn([b, b.clone().addScaledVector(up, 0.2), b.clone().addScaledVector(up, 0.3).addScaledVector(tn, 0.17)], 0.075, C(0x52101c), C(0xff5a4a)));
      }
      g.add(mesh(merge(sp), MAT.horn()));
      this.add(g);
      this.tails.push(g);
    }
    void broad;
  }

  pose({ t, open, reach, target }: Pose) {
    const erupt = clamp01(open);
    this.rosette.forEach(({ p, holder }, i) => {
      p.setOpen(erupt);
      const outer = i < 9;
      const a = holder.rotation.y;
      const r = lerp(outer ? 0.14 : 0.07, outer ? 0.78 : 0.64, smooth(0, 0.6, erupt));
      holder.position.x = Math.sin(a) * r;
      holder.position.z = Math.cos(a) * r - 0.35 * smooth(0, 0.5, erupt);
    });
    this.nubs.scale.setScalar(Math.max(0.01, 1 - erupt * 3));
    this.rubble.scale.set(1, Math.max(0.01, smooth(0, 0.4, erupt)), 1);
    this.rubble.visible = erupt > 0.02;
    const underground = erupt < 0.02;
    this.head.visible = this.body.mesh.visible = this.spikes.visible = !underground;
    this.tails.forEach((g, i) => {
      g.visible = !underground;
      g.position.y = lerp(-1.8, Math.sin(t * 2 + i * 2) * 0.08, smooth(0.2, 1, erupt));
    });

    const dir = target.clone().setY(0).normalize();
    const side = V(-dir.z, 0, dir.x);
    const dist = Math.hypot(target.x, target.z);
    const sway = Math.sin(t * 1.7) * 0.18;
    const hp = dir.clone().multiplyScalar(Math.max(0.2, Math.min(1.5, dist - 2.3))).addScaledVector(side, sway);
    hp.y = 2.45 + Math.sin(t * 2.3) * 0.08;
    const rise = smooth(0, 1, erupt);
    hp.y = lerp(-2.4, hp.y, rise);
    const at = (f: number, s: number, y: number) => dir.clone().multiplyScalar(f).addScaledVector(side, s).setY(y - (1 - rise) * 4.2);
    const fwd = target.clone().sub(hp).normalize().lerp(dir, 0.25).normalize();
    const neck = hp.clone().addScaledVector(fwd, -0.35);
    const pts = [at(-1.1, -0.2, -1.2), at(-0.5, 0, 0), at(-0.55, 0.3, 0.9), at(-1.05, -0.25 - sway, 1.9), neck.clone().addScaledVector(fwd, -0.65).add(V(0, 0.22 * rise, 0)), neck];
    this.body.sweep(pts);

    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = V(), tn = V(), s = V();
    for (let i = 0; i < this.spikes.count; i++) {
      const lane = i % 3;
      const u = 0.14 + (Math.floor(i / 3) / 18) * 0.82;
      this.body.curve.getPointAt(u, pos);
      this.body.curve.getTangentAt(u, tn);
      const up = dir.clone().multiplyScalar(-1).add(V(0, 0.9, 0));
      up.addScaledVector(tn, -up.dot(tn)).normalize();
      up.applyAxisAngle(tn, (lane - 1) * 0.85);
      // spike local +Y out of the hide, -Z swept toward the tail
      const z = tn.clone();
      const x = up.clone().cross(z).normalize();
      q.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, up, x.clone().cross(up)));
      pos.addScaledVector(up, lerp(0.5, 0.33, u));
      s.setScalar((lane === 1 ? 1 : 0.6) * (0.7 + 0.3 * Math.sin(u * Math.PI)));
      this.spikes.setMatrixAt(i, m.compose(pos, q, s));
    }
    this.spikes.instanceMatrix.needsUpdate = true;
    this.spikes.boundingBox = null;
    this.spikes.boundingSphere = null;

    this.head.position.copy(hp);
    this.head.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(fwd, V(), V(0, 1, 0)));
    this.head.scale.setScalar(lerp(0.4, 1.05, rise));
    const gape = erupt * (0.5 + 0.07 * Math.sin(t * 6));
    this.upper.rotation.x = -gape;
    this.lower.rotation.x = gape * 1.15;
    this.frill.forEach((p) => p.setOpen(smooth(0.35, 1, erupt)));

    const base = hp.clone().addScaledVector(fwd, 0.28);
    const restT = resample([base, base.clone().addScaledVector(fwd, 0.2), base.clone().addScaledVector(fwd, 0.4)]);
    const ctrl = base.clone().lerp(target, 0.5).addScaledVector(side, -0.8);
    ctrl.y = base.y - 0.1;
    const first = base.clone().addScaledVector(fwd, 0.75).add(V(0, -0.25, 0));
    const strike = grabPath(base, ctrl, target, 0.31, 1.5, 0.02, -1);
    strike[1].copy(first);
    this.tongue.group.visible = reach > 0.02;
    this.tongue.update(restT, strike, smooth(0, 0.35, reach), reach, t, 0.09);
    this.mouth.copy(base).addScaledVector(fwd, 0.55);
  }

  focus(attacking: boolean) {
    if (!attacking) return { center: V(0, 0.15, 0), radius: 0.95, dir: V(0.3, 0.8, 0.6) };
    const d = V(0, 0, 1).applyQuaternion(this.head.quaternion);
    const side = V(-d.z, 0, d.x);
    return { center: this.head.position.clone().addScaledVector(d, 0.3), radius: 1.25, dir: d.clone().addScaledVector(side, 0.65).add(V(0, 0.05, 0)) };
  }
}
