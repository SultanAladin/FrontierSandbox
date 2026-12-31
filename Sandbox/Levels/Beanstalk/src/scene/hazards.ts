import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Car, Obstacle } from "../sim/car";
import { type HazardSite, makeRng, type Plant } from "../sim/plant";
import { makePoint, type Stem } from "../sim/surface";

const col = (h: number) => new THREE.Color(h);
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function tint(
  g: THREE.BufferGeometry,
  f: THREE.Color | ((x: number, y: number, z: number) => THREE.Color),
) {
  const q = g.index ? g.toNonIndexed() : g;
  const p = q.getAttribute("position");
  const a = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const c = f instanceof THREE.Color ? f : f(p.getX(i), p.getY(i), p.getZ(i));
    a.set([c.r, c.g, c.b], i * 3);
  }
  q.setAttribute("color", new THREE.BufferAttribute(a, 3));
  q.deleteAttribute("uv");
  return q;
}
const join = (l: THREE.BufferGeometry[]) => mergeGeometries(l)!;
const ball = (r: number, sx = 1, sy = 1, sz = 1, w = 24, h = 16) =>
  new THREE.SphereGeometry(r, w, h).scale(sx, sy, sz);
const limb = (pts: THREE.Vector3[], r: number, seg = 8) =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), seg, r, 6);

// ------------------------------------------------------------- creatures

function caterpillarSegment() {
  const flesh = col(0xd9b63a);
  const pale = col(0xe9dc92);
  const band = col(0x2c2a22);
  const rust = col(0xb4491d);
  const c = new THREE.Color();
  const parts = [
    tint(ball(1, 1.12, 0.95, 0.74, 32, 24), (x, y, z) => {
      c.copy(flesh).lerp(pale, Math.max(0, -y * 1.1));
      const ring = Math.exp(-(((z - 0.1) / 0.14) ** 2));
      if (y > -0.35) c.lerp(band, ring * 0.92);
      const spot = Math.exp(-((Math.abs(x) - 0.82) ** 2 + (y - 0.35) ** 2) * 16);
      return c.lerp(rust, spot).clone();
    }),
  ];
  for (const s of [-1, 1]) {
    parts.push(tint(ball(0.26, 1, 1.25, 1, 12, 10).translate(s * 0.62, -0.86, 0), rust));
    parts.push(tint(ball(0.17, 1, 1, 1, 10, 8).translate(s * 0.52, 0.8, 0), rust));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      parts.push(
        tint(
          new THREE.ConeGeometry(0.018, 0.95, 5)
            .translate(0, 0.5, 0)
            .rotateX(Math.sin(a) * 0.55)
            .rotateZ(-s * (0.45 + Math.cos(a) * 0.5))
            .translate(s * 0.52, 0.86, 0),
          band,
        ),
      );
    }
  }
  return join(parts);
}

function caterpillarHead() {
  const dark = col(0x3a2417);
  const rust = col(0xb4491d);
  const shine = col(0x0b0b0b);
  const parts = [tint(ball(0.98, 1.05, 1, 0.86, 32, 24), rust)];
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++)
      parts.push(
        tint(ball(0.12 - i * 0.012, 1, 1, 1, 12, 10).translate(s * (0.5 + i * 0.09), 0.3 - i * 0.18, 0.7 - i * 0.07), shine),
      );
    parts.push(tint(ball(0.24, 0.8, 0.7, 1.2, 14, 10).translate(s * 0.22, -0.55, 0.72), dark));
    parts.push(
      tint(limb([V(s * 0.4, 0.7, 0.4), V(s * 0.62, 1.25, 0.85), V(s * 0.95, 1.4, 1.35)], 0.06), dark),
    );
    for (let i = 0; i < 3; i++)
      parts.push(
        tint(limb([V(s * 0.5, -0.7, 0.2 - i * 0.3), V(s * 0.95, -0.85, 0.3 - i * 0.3), V(s * 1.05, -1.2, 0.35 - i * 0.3)], 0.07, 5), dark),
      );
  }
  return join(parts);
}

function aphid() {
  const skin = col(0x9cc65a);
  const pale = col(0xd3e6a0);
  const leg = col(0x55692c);
  const eye = col(0x4a0d10);
  const c = new THREE.Color();
  const parts = [
    tint(ball(0.78, 0.92, 0.86, 1.12, 28, 20).translate(0, 0.86, -0.3), (_x, y) =>
      c.copy(skin).lerp(pale, Math.max(0, (y - 0.8) * 0.8)).clone(),
    ),
    tint(ball(0.45, 1, 0.92, 0.95, 20, 14).translate(0, 0.78, 0.66), skin),
    tint(ball(0.29, 1.1, 0.9, 0.9, 18, 12).translate(0, 0.76, 1.12), skin),
  ];
  for (const s of [-1, 1]) {
    parts.push(tint(ball(0.1, 1, 1, 1, 10, 8).translate(s * 0.27, 0.86, 1.2), eye));
    parts.push(tint(limb([V(s * 0.12, 0.95, 1.3), V(s * 0.45, 1.4, 1.5), V(s * 0.95, 1.25, 0.9), V(s * 1.15, 1.15, 0.1)], 0.025, 10), leg));
    parts.push(tint(new THREE.CylinderGeometry(0.05, 0.07, 0.5, 8).rotateX(-0.9).rotateY(-s * 0.3).translate(s * 0.4, 1.45, -0.85), leg));
    [0.75, 0.35, -0.1].forEach((z, i) =>
      parts.push(
        tint(limb([V(s * 0.3, 0.6, z), V(s * 0.95, 1.05, z + (1 - i) * 0.35), V(s * 1.35, 0.02, z + (1 - i) * 0.65)], 0.045, 8), leg),
      ),
    );
  }
  return join(parts);
}

function beetle() {
  const shell = col(0x1d5c55);
  const gold = col(0xc79a35);
  const black = col(0x14110f);
  const c = new THREE.Color();
  const parts = [
    tint(ball(1.2, 0.95, 0.72, 1.25, 36, 24).translate(0, 0.95, -0.35), (x, y, z) => {
      const seam = Math.exp(-((x / 0.045) ** 2));
      const spot = Math.max(
        Math.exp(-(((Math.abs(x) - 0.55) ** 2 + (z - 0.1) ** 2) * 14)),
        Math.exp(-(((Math.abs(x) - 0.55) ** 2 + (z + 0.95) ** 2) * 14)),
      );
      c.copy(shell);
      if (y > 0.9) c.lerp(gold, spot);
      return c.lerp(black, y > 0.9 ? seam : 0).clone();
    }),
    tint(ball(0.72, 1.15, 0.72, 0.6, 26, 16).translate(0, 0.86, 1.0), black),
    tint(ball(0.42, 1.1, 0.75, 0.85, 20, 14).translate(0, 0.76, 1.52), shell),
  ];
  for (const s of [-1, 1]) {
    parts.push(tint(limb([V(s * 0.2, 0.9, 1.75), V(s * 0.6, 1.3, 2.1), V(s * 1.05, 1.25, 2.5)], 0.04), black));
    [0.9, 0.1, -0.8].forEach((z, i) =>
      parts.push(
        tint(limb([V(s * 0.7, 0.65, z), V(s * 1.5, 0.95, z + (1 - i) * 0.4), V(s * 1.95, 0.02, z + (1 - i) * 0.85)], 0.085, 8), black),
      ),
    );
  }
  return join(parts);
}

// ---------------------------------------------------------------- produce

function lathe(
  pts: [number, number][],
  ribs: number,
  depth: number,
  c: (t: number) => THREE.Color,
) {
  const g = new THREE.LatheGeometry(
    new THREE.CatmullRomCurve3(pts.map(([r, y]) => V(r, y, 0)))
      .getPoints(26)
      .map((p) => new THREE.Vector2(Math.max(0, p.x), p.y)),
    40,
  );
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  if (ribs)
    for (let i = 0; i < p.count; i++) {
      const a = Math.atan2(p.getZ(i), p.getX(i));
      const k = 1 - depth * Math.pow(Math.abs(Math.cos((a * ribs) / 2)), 6);
      p.setX(i, p.getX(i) * k);
      p.setZ(i, p.getZ(i) * k);
    }
  g.computeVertexNormals();
  g.computeBoundingBox();
  const lo = g.boundingBox!.min.y;
  const hi = g.boundingBox!.max.y;
  return tint(g, (_x, y) => c((y - lo) / (hi - lo)));
}

function cap(y: number, r: number, c: THREE.Color) {
  const parts = [tint(limb([V(0, y - 0.05, 0), V(0.03, y + 0.2, 0), V(0.16, y + 0.42, 0)], r * 0.22), c)];
  for (let i = 0; i < 5; i++)
    parts.push(
      tint(
        ball(r * 0.5, 0.42, 0.12, 1, 10, 6)
          .translate(0, 0, r * 0.45)
          .rotateX(0.35)
          .rotateY((i / 5) * Math.PI * 2)
          .translate(0, y, 0),
        c,
      ),
    );
  return parts;
}

function produce(): THREE.BufferGeometry[] {
  const green = col(0x4c7a2a);
  const mix = (a: number, b: number) => (t: number) => col(a).lerp(col(b), t);
  // curved pod with swellings where the beans sit
  const podG = new THREE.CylinderGeometry(1, 1, 1, 24, 60, false);
  const p = podG.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) + 0.5;
    const taper = Math.pow(Math.sin(Math.PI * (0.03 + t * 0.94)), 0.42);
    const r = (0.36 + 0.09 * Math.cos(t * 6 * Math.PI * 2 + Math.PI)) * taper;
    const y = (t - 0.5) * 4.4;
    p.setXYZ(i, p.getX(i) * r * 0.78 + 0.13 * y * y - 0.35, y, p.getZ(i) * r);
  }
  podG.computeVertexNormals();
  const pod = join([tint(podG, col(0x7fae38)), ...cap(2.15, 0.45, green).map((g) => g.translate(0.25, 0, 0))]);

  const beanG = ball(0.95, 0.72, 1.15, 0.66, 32, 24);
  const bp = beanG.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < bp.count; i++) {
    const y = bp.getY(i);
    bp.setX(i, bp.getX(i) + 0.32 * Math.cos(y * 1.25) - 0.2);
  }
  beanG.computeVertexNormals();
  const bean = join([
    tint(beanG, col(0x8c2f3b)),
    tint(ball(0.17, 0.4, 1.5, 0.8, 12, 8).translate(-0.6, 0, 0), col(0xeee2c4)),
  ]);

  const pumpkin = join([
    lathe([[0, -0.85], [0.7, -0.82], [1.25, -0.35], [1.3, 0.25], [0.8, 0.72], [0.15, 0.62], [0, 0.6]], 10, 0.16, mix(0xb8560e, 0xe88a1d)),
    ...cap(0.62, 0.6, green),
  ]);
  const carrot = join([
    lathe([[0, -2], [0.09, -1.9], [0.32, -0.7], [0.55, 0.5], [0.52, 0.95], [0.2, 1.12], [0, 1.1]], 0, 0, mix(0xc94f0c, 0xee7a1e)),
    ...[0, 1, 2, 3, 4].map((i) =>
      tint(limb([V(0, 1.05, 0), V(Math.cos(i * 1.26) * 0.25, 1.7, Math.sin(i * 1.26) * 0.25), V(Math.cos(i * 1.26) * 0.75, 2.2, Math.sin(i * 1.26) * 0.75)], 0.07), green),
    ),
  ]);
  const aubergine = join([
    lathe([[0, -1.45], [0.5, -1.4], [0.86, -0.75], [0.7, 0.15], [0.42, 0.85], [0.3, 1.1], [0, 1.15]], 0, 0, mix(0x2a1038, 0x4a1f5c)),
    ...cap(1.05, 0.62, green),
  ]);
  const tomato = join([
    lathe([[0, -0.9], [0.6, -0.82], [1.05, -0.2], [0.98, 0.4], [0.5, 0.74], [0.1, 0.64], [0, 0.62]], 6, 0.07, mix(0xb81a0c, 0xdb3416)),
    ...cap(0.66, 0.72, green),
  ]);
  return [pod, bean, pumpkin, carrot, aubergine, tomato];
}

const SIZE = [1.15, 0.95, 1.2, 1.05, 1.1, 1.0];

// ------------------------------------------------------------------ runtime

interface Bug {
  s: number;
  u: number;
  ph: number;
  flung: THREE.Vector3 | null;
  pos: THREE.Vector3;
  rot: number;
  age: number;
}
interface Live {
  site: HazardSite;
  rnd: () => number;
  t: number;
  s: number;
  u: number;
  dir: number;
  hit: number;
  bugs: Bug[];
  // produce only
  type: number;
  scale: number;
  loose: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  q: THREE.Quaternion;
  w: THREE.Vector3;
  gone: boolean;
}

const sp = makePoint();
const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const X = new THREE.Vector3();
const Z = new THREE.Vector3();
const S = new THREE.Vector3();
const T = new THREE.Vector3();

export class Hazards {
  group = new THREE.Group();
  obstacles: Obstacle[] = [];
  private live: Live[] = [];
  private next = 0;
  private mats: THREE.Material[] = [];
  private seg: THREE.InstancedMesh;
  private head: THREE.InstancedMesh;
  private aph: THREE.InstancedMesh;
  private beet: THREE.InstancedMesh;
  private fruit: THREE.InstancedMesh[];

  constructor() {
    const soft = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.42,
      clearcoat: 0.35,
      clearcoatRoughness: 0.35,
      sheen: 0.4,
      sheenColor: col(0xffe9b0),
    });
    const waxy = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.3,
      clearcoat: 0.85,
      clearcoatRoughness: 0.14,
    });
    this.mats.push(soft, waxy);
    const mk = (g: THREE.BufferGeometry, m: THREE.Material, n: number) => {
      const i = new THREE.InstancedMesh(g, m, n);
      i.frustumCulled = false;
      i.castShadow = true;
      i.receiveShadow = true;
      i.count = 0;
      this.group.add(i);
      return i;
    };
    this.seg = mk(caterpillarSegment(), soft, 130);
    this.head = mk(caterpillarHead(), soft, 14);
    this.aph = mk(aphid(), soft, 90);
    this.beet = mk(beetle(), waxy, 24);
    this.fruit = produce().map((g) => mk(g, waxy, 26));
  }

  private place(im: THREE.InstancedMesh, stem: Stem, s: number, u: number, yaw: number, scale: number, lift: number, squash = 1) {
    if (im.count >= im.instanceMatrix.count) return;
    stem.surfaceAt(s, u, sp);
    X.crossVectors(sp.nrm, sp.tan);
    M.makeBasis(X, sp.nrm, sp.tan);
    Q.setFromRotationMatrix(M);
    Q.multiply(new THREE.Quaternion().setFromAxisAngle(T.set(0, 1, 0), yaw));
    T.copy(sp.pos).addScaledVector(sp.nrm, lift);
    M.compose(T, Q, S.set(scale, scale * squash, scale / squash));
    im.setMatrixAt(im.count++, M);
  }

  update(plant: Plant, car: Car, dt: number, now: number) {
    // wake hazards as the stalk they live on comes into range
    const near = 330;
    for (; this.next < plant.hazardSites.length; this.next++) {
      const h = plant.hazardSites[this.next];
      if (h.stem.length < h.s + 12) break;
      const rnd = makeRng(h.seed);
      const l: Live = {
        site: h,
        rnd,
        t: 0,
        s: h.s,
        u: h.u,
        dir: rnd() < 0.7 ? -1 : 1,
        hit: 0,
        bugs: [],
        type: rnd() < 0.42 ? 0 : 1 + Math.floor(rnd() * 5),
        scale: 0.8 + rnd() * 0.45,
        loose: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        q: new THREE.Quaternion().random(),
        w: new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(3),
        gone: false,
      };
      if (h.kind === "aphids") {
        // a loose line across the stalk that always leaves one way through
        const gap = Math.floor(rnd() * 4);
        for (let i = 0; i < 5; i++) {
          if (i === gap || i === gap + 1) continue;
          l.bugs.push({ s: h.s + (rnd() - 0.5) * 5, u: -4 + i * 2, ph: rnd() * 6, flung: null, pos: new THREE.Vector3(), rot: rnd() * 6.28, age: 0 });
        }
        l.bugs.push({ s: h.s + 7 + rnd() * 6, u: 6 * (rnd() < 0.5 ? -1 : 1), ph: 1, flung: null, pos: new THREE.Vector3(), rot: 1, age: 0 });
      }
      this.live.push(l);
    }

    for (const im of [this.seg, this.head, this.aph, this.beet, ...this.fruit]) im.count = 0;
    this.obstacles.length = 0;
    const here = car.along;

    for (const l of this.live) {
      const st = l.site.stem;
      st.surfaceAt(l.s, l.u, sp);
      const far = l.loose ? l.pos.distanceTo(car.pos) : sp.pos.distanceTo(car.pos);
      const at = st.polar.length ? st.polar[Math.floor(l.s) * 3] : l.s;
      if (at < here - 260) l.gone = true;
      if (far > near) continue;
      l.t += dt;
      l.hit = Math.max(0, l.hit - dt);
      const k = l.site.kind;
      const same = car.surf === st && car.mode === "grip";

      if (k === "caterpillar") {
        const n = 9;
        const crawl = l.hit > 0 ? 0 : 1.7 * (0.6 + 0.4 * Math.sin(l.t * 3));
        l.s = Math.max(20, Math.min(st.length - 14, l.s + l.dir * crawl * dt));
        const size = 1.15 * l.scale + 0.2;
        for (let i = 0; i < n; i++) {
          const wave = Math.max(0, Math.sin(i * 0.95 - l.t * 3));
          const curl = Math.min(1, l.hit * 1.4);
          const s = l.s - l.dir * i * (1.16 - 0.2 * wave - 0.35 * curl) * size * 0.95;
          const u = l.u + Math.sin(i * 0.5 + l.t * 0.8) * 0.45 + curl * Math.sin(i * 0.9) * 1.6;
          const w = size * (i > n - 3 ? 0.9 - (i - n + 3) * 0.1 : 1);
          const yaw = (l.dir > 0 ? 0 : Math.PI) + Math.cos(i * 0.5 + l.t * 0.8) * -0.18 * l.dir;
          const lift = w * (0.98 + wave * 0.5) + (i === 0 ? 0.12 + curl * 1.1 : 0);
          this.place(i === 0 ? this.head : this.seg, st, s, u, yaw, w, lift);
          if (i % 2 === 0 && Math.abs(s - car.s) < 90) this.obstacles.push({ stem: st, s, u, r: 1.25 * size });
          if (same && l.hit <= 0 && Math.abs(s - car.s) < 2.3 && Math.abs(u - car.u) < 1.05 * size + 0.85) {
            car.hit(0.85, Math.sign(car.u - u) || 1);
            l.hit = 1.6;
          }
        }
      } else if (k === "aphids") {
        for (const b of l.bugs) {
          b.age += dt;
          if (b.flung) {
            b.flung.y -= 9.8 * dt;
            b.pos.addScaledVector(b.flung, dt);
            b.rot += dt * 9;
            if (this.aph.count < 90) {
              M.compose(b.pos, Q.setFromAxisAngle(T.set(0.6, 0.6, 0.52), b.rot), S.setScalar(0.8));
              this.aph.setMatrixAt(this.aph.count++, M);
            }
            continue;
          }
          const u = b.u + Math.sin(l.t * 0.7 + b.ph) * 0.35;
          const s = b.s + Math.cos(l.t * 0.5 + b.ph) * 0.8;
          const size = 0.8 * l.scale + 0.12;
          this.place(this.aph, st, s, u, b.rot + Math.sin(l.t * 0.6 + b.ph) * 0.6, size, 0.02 + Math.abs(Math.sin(l.t * 7 + b.ph)) * 0.03);
          this.obstacles.push({ stem: st, s, u, r: 0.85 * size });
          if (same && Math.abs(s - car.s) < 2.4 && Math.abs(u - car.u) < 0.8 * size + 0.8) {
            car.hit(0.45, Math.sign(car.u - u) || 1);
            b.pos.copy(sp.pos).addScaledVector(sp.nrm, 0.6);
            b.flung = car.vel.clone().multiplyScalar(0.7).addScaledVector(car.nrm, 9);
          }
        }
      } else if (k === "beetle") {
        const u0 = l.u;
        l.u = Math.sin(l.t * 0.55 + l.site.seed) * 4.4;
        const d = Math.sign(l.u - u0) || 1;
        this.place(this.beet, st, l.s, l.u, d * 1.45, 0.95, 0.02 + Math.abs(Math.sin(l.t * 9)) * 0.03);
        this.obstacles.push({ stem: st, s: l.s, u: l.u, r: 1.35 });
        if (same && l.hit <= 0 && Math.abs(l.s - car.s) < 2.7 && Math.abs(l.u - car.u) < 2.1) {
          car.hit(0.7, Math.sign(car.u - l.u) || 1);
          l.hit = 1.2;
        }
      } else this.fall(l, plant, car, dt, now, at - here);
    }
    this.live = this.live.filter((l) => !l.gone);
    for (const im of [this.seg, this.head, this.aph, this.beet, ...this.fruit]) im.instanceMatrix.needsUpdate = true;
  }

  /** Swell on the stalk, let go, tumble down past (or into) the car. */
  private fall(l: Live, plant: Plant, car: Car, dt: number, now: number, ahead: number) {
    const st = l.site.stem;
    const im = this.fruit[l.type];
    const ripe = Math.min(1, l.t / 4.5);
    const grow = 1 - Math.pow(1 - ripe, 2);
    const r = SIZE[l.type] * l.scale * Math.max(0.04, grow);
    if (!l.loose) {
      st.surfaceAt(l.s, l.u, sp);
      const shake = ripe >= 1 ? Math.sin(now * 38) * 0.06 : 0;
      l.pos.copy(sp.pos).addScaledVector(sp.nrm, r * 0.85 + 0.1);
      // hang from the stalk by the stem, whichever way down is
      Z.set(0, 1, 0).multiplyScalar(0.8).addScaledVector(sp.nrm, -0.8).addScaledVector(sp.tan, 0.4 + shake).normalize();
      l.q.setFromUnitVectors(T.set(0, 1, 0), Z);
      if (ripe >= 1 && ahead < 135 && ahead > 24) {
        l.loose = true;
        l.vel.copy(sp.nrm).multiplyScalar(0.9 + l.rnd());
        l.vel.y -= 1;
      }
      if (Math.abs(ahead) < 90) this.obstacles.push({ stem: st, s: l.s, u: l.u, r });
    } else {
      l.vel.y -= 9.81 * dt;
      l.pos.addScaledVector(l.vel, dt);
      Q.setFromAxisAngle(T.copy(l.w).normalize(), l.w.length() * dt);
      l.q.premultiply(Q).normalize();
      const n = plant.nearest(l.pos, 11);
      if (n) {
        const p = n.stem.project(l.pos, n.s);
        n.stem.surfaceAt(p.s, p.u, sp);
        const h = T.subVectors(l.pos, sp.pos).dot(sp.nrm);
        if (h < r * 0.8 && h > -4) {
          l.pos.addScaledVector(sp.nrm, r * 0.8 - h);
          const vn = l.vel.dot(sp.nrm);
          if (vn < 0) {
            l.vel.addScaledVector(sp.nrm, -vn * 1.32);
            l.vel.multiplyScalar(0.985);
            l.w.crossVectors(sp.nrm, l.vel).divideScalar(Math.max(0.5, r));
          }
        }
        if (h < 3.4) this.obstacles.push({ stem: n.stem, s: p.s, u: p.u, r: r * 1.1 });
      }
      if (l.pos.y < -8 || l.pos.distanceTo(car.pos) > 320) l.gone = true;
    }
    if (l.hit <= 0 && car.mode === "grip") {
      T.copy(car.pos).addScaledVector(car.nrm, 0.6);
      const d = T.distanceTo(l.pos);
      if (d < r * 0.85 + 1.25) {
        X.subVectors(l.pos, T).normalize();
        car.hit(0.6, -Math.sign(X.dot(Z.crossVectors(car.fwd, car.nrm))) || 1);
        l.loose = true;
        l.hit = 1;
        l.vel.copy(car.vel).multiplyScalar(0.75).addScaledVector(X, 9).addScaledVector(car.nrm, 5);
        l.w.set(4, 7, -5);
      }
    }
    if (im.count < 26) {
      M.compose(l.pos, l.q, S.setScalar(l.scale * Math.max(0.04, grow)));
      im.setMatrixAt(im.count++, M);
    }
  }

  dispose() {
    for (const im of [this.seg, this.head, this.aph, this.beet, ...this.fruit]) im.geometry.dispose();
    for (const m of this.mats) m.dispose();
  }
}
