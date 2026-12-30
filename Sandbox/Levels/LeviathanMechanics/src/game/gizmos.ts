/** Debug harness drawing: turn radius, avoidance rollouts, breach arcs, tactical rings. */
import * as THREE from "three";
import type { Pack } from "./pack";
import type { World } from "./world";

const MAXV = 9000;

export class Gizmos {
  readonly lines: THREE.LineSegments;
  private pos = new Float32Array(MAXV * 3);
  private col = new Float32Array(MAXV * 3);
  private n = 0;
  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("color", new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.85 }));
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 20;
  }
  private seg(a: number[], b: number[], c: number[]) {
    if (this.n + 2 > MAXV) return;
    for (const p of [a, b]) {
      this.pos.set(p, this.n * 3);
      this.col.set(c, this.n * 3);
      this.n++;
    }
  }
  private loop(x: number, z: number, r: number, y: (px: number, pz: number) => number, c: number[]) {
    let prev: number[] | null = null;
    for (let i = 0; i <= 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const px = x + Math.cos(a) * r,
        pz = z + Math.sin(a) * r;
      const p = [px, y(px, pz), pz];
      if (prev) this.seg(prev, p, c);
      prev = p;
    }
  }
  update(on: boolean, pack: Pack, world: World) {
    this.lines.visible = on;
    if (!on) return;
    this.n = 0;
    for (const l of pack.levs) {
      // minimum turning circles on both sides of the head
      const rx = Math.cos(l.yaw),
        rz = -Math.sin(l.yaw);
      for (const s of [-1, 1]) this.loop(l.x + rx * s * l.minRadius, l.z + rz * s * l.minRadius, l.minRadius, () => l.y, [1, 0.75, 0.2]);
      // carrot
      const t = l.dbgTarget;
      this.seg([l.x, l.y, l.z], t, [1, 1, 1]);
      this.seg([t[0] - 1, t[1], t[2]], [t[0] + 1, t[1], t[2]], [1, 1, 1]);
      this.seg([t[0], t[1] - 1, t[2]], [t[0], t[1] + 1, t[2]], [1, 1, 1]);
      // planned breach arc ahead
      if (l.role === "hunter" || l.role === "helix" || l.role === "blocker") {
        const kind = l.role === "blocker" ? "block" : pack.formation === "helix" ? "helix" : pack.formation === "spiral" ? "spiral" : "zigzag";
        let prev: number[] | null = null;
        for (let d = 0; d <= 130; d += 3) {
          const z = l.z + d;
          const [u, h] = pack.pattern(l, kind, z);
          const x = world.cx(z) + u;
          const p = [x, world.floor(x, z) + h, z];
          if (prev) this.seg(prev, p, h > 0 ? [0.3, 0.85, 1] : [0.2, 0.3, 0.6]);
          prev = p;
        }
      }
    }
    for (const r of [...pack.rays.values()].flat())
      for (let i = 3; i < r.pts.length; i += 3)
        this.seg(r.pts.slice(i - 3, i), r.pts.slice(i, i + 3), r.chosen ? [0.3, 1, 0.35] : [0.7, 0.18, 0.12]);
    for (const r of pack.rings) this.loop(r.x, r.z, r.r, (x, z) => world.floor(x, z) + 1, r.kind === "encircle" ? [1, 0.3, 0.3] : [0.8, 0.5, 1]);
    const g = this.lines.geometry;
    g.setDrawRange(0, this.n);
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
  }
}
