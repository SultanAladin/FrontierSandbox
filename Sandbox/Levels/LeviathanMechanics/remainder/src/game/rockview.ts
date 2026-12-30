/**
 * Draws the rock formations (instanced low-poly chunks), loose rubble, tunnel vaults with
 * their lamps, and the warning rings under falling rock.
 */
import * as THREE from "three";
import { Noise, Rng, TAU } from "../specimens/core/util";
import { patch } from "../specimens/render/shared";
import { CELL, type Rock, type Section, type World } from "./world";

const CAP = 3200;
const AHEAD = 340;
const BEHIND = 110;

function geometry(kind: number) {
  const base: THREE.BufferGeometry =
    kind === 0 ? new THREE.DodecahedronGeometry(1.08, 0) : kind === 1 ? new THREE.IcosahedronGeometry(1.1, 0) : new THREE.BoxGeometry(1.7, 1.5, 1.7, 1, 1, 1).toNonIndexed();
  const g = base.index ? base.toNonIndexed() : base;
  g.deleteAttribute("uv");
  const p = g.attributes.position as THREE.BufferAttribute;
  const n = new Noise(new Rng("rock" + kind));
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    // keyed by position so shared corners stay welded
    p.setXYZ(i, x + n.s(y * 3.1, z * 2.7) * 0.34, y + n.s(z * 3.3, x * 2.9) * 0.28, z + n.s(x * 2.3, y * 3.7) * 0.34);
  }
  g.computeVertexNormals();
  return g;
}

export class RockView {
  readonly group = new THREE.Group();
  private meshes: THREE.InstancedMesh[];
  private counts = [0, 0, 0];
  private fixed = [0, 0, 0];
  private key = "";
  private d = new THREE.Object3D();
  private col = new THREE.Color();
  private colA: THREE.Color;
  private colB: THREE.Color;
  private tunnels = new Map<number, THREE.Group>();
  private vaultMat: THREE.MeshStandardMaterial;
  private decks = new Map<number, THREE.Mesh>();
  private lampMat = new THREE.MeshBasicMaterial({ color: 0xffc978 });
  private rings: { mesh: THREE.Mesh; t: number }[] = [];

  constructor(private world: World) {
    const def = world.def;
    this.colA = new THREE.Color(def.wall).multiplyScalar(1.02);
    this.colB = new THREE.Color(def.wallB).multiplyScalar(1.12);
    const mat = patch(new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true }), {
      key: "rock",
      // horizontal strata bands so separate chunks read as one formation
      color: `{ float band = sin(vWP.y * 1.9 + vnoise(vWP.xz * .12) * 3.); diffuseColor.rgb *= .9 + .13 * smoothstep(-.3, .5, band) + .1 * (vnoise(vWP.xz * 1.6 + vWP.y) - .5); }`,
    });
    this.meshes = [0, 1, 2].map((k) => {
      const m = new THREE.InstancedMesh(geometry(k), mat, CAP);
      m.setColorAt(0, this.col);
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      m.count = 0;
      this.group.add(m);
      return m;
    });
    this.vaultMat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, flatShading: true, side: THREE.DoubleSide }), { key: "vault" });
    const ringGeo = new THREE.RingGeometry(0.72, 1, 28).rotateX(-Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const mesh = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xff5a2a, transparent: true, opacity: 0, depthWrite: false }));
      mesh.visible = false;
      this.rings.push({ mesh, t: 0 });
      this.group.add(mesh);
    }
  }

  /** Pulsing circle on the road where rock is about to land. */
  warn(x: number, z: number, radius: number, time = 1.8) {
    const r = this.rings.reduce((a, b) => (b.t < a.t ? b : a));
    r.t = time;
    r.mesh.position.set(x, this.world.ground(x, z) + 0.35, z);
    r.mesh.scale.setScalar(radius);
    r.mesh.visible = true;
  }

  private put(o: Rock) {
    const g = o.g,
      i = this.counts[g];
    if (i >= CAP) return;
    this.d.position.set(o.x, o.y, o.z);
    this.d.rotation.set(o.rx, o.ry, o.rz);
    this.d.scale.set(o.sx, o.sy, o.sz);
    this.d.updateMatrix();
    this.meshes[g].setMatrixAt(i, this.d.matrix);
    this.meshes[g].setColorAt(i, this.col.copy(this.colA).lerp(this.colB, o.c));
    this.counts[g]++;
  }

  update(focusZ: number, dt: number) {
    const w = this.world;
    const key = `${Math.floor(focusZ / 40)}/${w.version}`;
    const rebuild = key !== this.key;
    if (rebuild) {
      this.key = key;
      this.counts = [0, 0, 0];
      for (const f of w.formationsBetween(focusZ - BEHIND, focusZ + AHEAD)) {
        const broken = w.broken.has(f.id);
        for (const o of f.rocks) if (!broken || o.y - w.base(o.x, o.z) <= 2.4) this.put(o);
      }
      this.fixed = [...this.counts];
      this.updateTunnels(focusZ);
      this.updateDecks(focusZ);
    }
    this.counts = [...this.fixed];
    for (const p of w.rubble) this.put(p);
    this.meshes.forEach((m, g) => {
      m.count = this.counts[g];
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    });
    for (const r of this.rings) {
      if (r.t <= 0) continue;
      r.t -= dt;
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(1, r.t) * (0.55 + 0.35 * Math.sin(r.t * TAU * 3));
      r.mesh.visible = r.t > 0;
    }
  }

  private updateTunnels(focusZ: number) {
    const want = new Set<number>();
    for (let c = Math.floor((focusZ - BEHIND) / CELL); c <= Math.floor((focusZ + AHEAD) / CELL); c++) {
      if (c < 0) continue;
      const s = this.world.section(c);
      if (!s.spec.some((p) => p.tag === "tunnel")) continue;
      want.add(c);
      if (!this.tunnels.has(c)) {
        const g = this.buildTunnel(s);
        this.tunnels.set(c, g);
        this.group.add(g);
      }
    }
    for (const [c, g] of this.tunnels)
      if (!want.has(c)) {
        this.group.remove(g);
        g.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose());
        this.tunnels.delete(c);
      }
  }

  private updateDecks(focusZ: number) {
    const want = new Set<number>();
    for (let c = Math.floor((focusZ - BEHIND - 100) / CELL); c <= Math.floor((focusZ + AHEAD) / CELL); c++) {
      if (c < 0 || this.world.section(c).kind !== "flyover") continue;
      want.add(c);
      if (!this.decks.has(c)) {
        const m = this.buildDeck(this.world.section(c));
        this.decks.set(c, m);
        this.group.add(m);
      }
    }
    for (const [c, m] of this.decks)
      if (!want.has(c)) {
        this.group.remove(m);
        m.geometry.dispose();
        this.decks.delete(c);
      }
  }

  /** The drivable stone slab, its top flush with the height the wheels use. */
  private buildDeck(s: Section) {
    const w = this.world;
    const pos: number[] = [],
      col: number[] = [];
    const floorA = new THREE.Color(w.def.floor),
      floorB = new THREE.Color(w.def.floorB);
    const section = (z: number) => {
      const A = w.paths(z)[0];
      const cx = w.cx(z) + A.off;
      const top = w.floor(cx, z) + A.lift - 0.02;
      const half = A.w + 0.5;
      return [
        [cx - half, top, z],
        [cx, top, z],
        [cx + half, top, z],
        [cx + half - 0.8, top - 1.5, z],
        [cx - half + 0.8, top - 1.5, z],
      ];
    };
    const n = new Noise(new Rng(`deck${s.id}`));
    let prev: number[][] | null = null;
    for (let z = s.z0 + 90; z <= s.z0 + s.len - 90; z += 1.5) {
      if (w.deck(w.cx(z) + w.paths(z)[0].off, z) === null) continue;
      const cur = section(z);
      if (prev)
        for (let j = 0; j < 5; j++) {
          const k = (j + 1) % 5;
          const top = j < 2;
          this.col.copy(top ? floorA : this.colA).lerp(top ? floorB : this.colB, 0.5 + n.s(z / 4, j * 3) * 0.5);
          for (const v of [prev[j], cur[j], prev[k], prev[k], cur[j], cur[k]]) {
            pos.push(v[0], v[1], v[2]);
            col.push(this.col.r, this.col.g, this.col.b);
          }
        }
      prev = cur;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, this.vaultMat);
    m.castShadow = m.receiveShadow = true;
    return m;
  }

  /** A faceted vault over the road with a mountain-shaped shell above it. */
  private buildTunnel(s: Section) {
    const w = this.world;
    const group = new THREE.Group();
    const index = s.spec.findIndex((p) => p.tag === "tunnel");
    const [za, zb] = w.tunnelRange(s);
    const rings = Math.ceil((zb - za) / 3.2);
    const N = 14;
    const noise = new Noise(new Rng(`vault${s.id}`));
    const height = w.def.wallHeight * 0.66;
    const layer = (k: number, outer: boolean) => {
      const z = za + ((zb - za) * k) / rings;
      const road = w.paths(z)[index];
      const cx = w.cx(z) + road.off,
        f = w.floor(cx, z);
      return Array.from({ length: N + 1 }, (_, j) => {
        const a = (j / N) * Math.PI;
        const jx = noise.s(k * 0.9 + (outer ? 50 : 0), j * 1.3),
          jy = noise.s(j * 1.7, k * 0.8 + (outer ? 90 : 0));
        const half = road.w + (outer ? 9 : 2.4);
        const u = -Math.cos(a) * half + jx * (outer ? 2.5 : 0.8);
        const h = Math.pow(Math.max(0, Math.sin(a)), outer ? 0.45 : 0.55) * (outer ? height + jy * 4 : 10.8 + jy * 0.9);
        return new THREE.Vector3(cx + u, f + h - 0.3, z + (k > 0 && k < rings ? jx * 0.8 : 0));
      });
    };
    const pos: number[] = [],
      col: number[] = [];
    const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, shade: number) => {
      const band = 0.5 + 0.5 * Math.sin(((a.y + b.y + c.y) / 3) * 0.9 + noise.s(a.z / 20, a.x / 20) * 2);
      this.col.copy(this.colA).lerp(this.colB, band).multiplyScalar(shade);
      for (const v of [a, b, c]) {
        pos.push(v.x, v.y, v.z);
        col.push(this.col.r, this.col.g, this.col.b);
      }
    };
    const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, shade: number) => {
      tri(a, b, c, shade * (0.92 + 0.16 * Math.abs(noise.s(a.x, a.z))));
      tri(b, d, c, shade);
    };
    const inner = Array.from({ length: rings + 1 }, (_, k) => layer(k, false));
    const outer = Array.from({ length: rings + 1 }, (_, k) => layer(k, true));
    for (let k = 0; k < rings; k++)
      for (let j = 0; j < N; j++) {
        quad(inner[k][j], inner[k][j + 1], inner[k + 1][j], inner[k + 1][j + 1], 0.85);
        quad(outer[k][j], outer[k + 1][j], outer[k][j + 1], outer[k + 1][j + 1], 1);
      }
    // rock faces closing both mouths
    for (const k of [0, rings]) for (let j = 0; j < N; j++) quad(inner[k][j], outer[k][j], inner[k][j + 1], outer[k][j + 1], 0.9);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const shell = new THREE.Mesh(g, this.vaultMat);
    shell.castShadow = shell.receiveShadow = true;
    group.add(shell);

    const lamp = new THREE.OctahedronGeometry(0.34, 0);
    for (let z = za + 5, n = 0; z < zb - 3; z += 8, n++) {
      const road = w.paths(z)[index];
      const cx = w.cx(z) + road.off;
      const m = new THREE.Mesh(lamp, this.lampMat);
      const side = n % 2 ? 1 : -1;
      m.position.set(cx + side * (road.w - 0.2), w.floor(cx, z) + 4.6, z);
      m.scale.set(1, 1.8, 1);
      group.add(m);
    }
    return group;
  }

  dispose() {
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    });
    this.lampMat.dispose();
    this.vaultMat.dispose();
  }
}
