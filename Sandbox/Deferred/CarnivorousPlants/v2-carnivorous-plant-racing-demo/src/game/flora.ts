import * as THREE from "three";
import { bendMaterial, PartBuilder } from "./parts";
import { NODES, RopeSpec, bakeRope, resample, ropeMaterial, transportFrames } from "./rope";
import { SPECIES, Species, SpeciesId, buildTip } from "./species";
import { Ctx, Predator, Serpent } from "./predator";
import { Collider, World } from "./world";
import { Vehicle } from "./vehicle";
import { V3, Vec3, mergeGeo, rng } from "./util";

export interface Plant { sp: Species; pos: Vec3; yaw: number; scale: number; m: THREE.Matrix4; predator: boolean; hero: Predator | null }
type Layer = { near: THREE.InstancedMesh; mid: THREE.InstancedMesh; far: THREE.InstancedMesh; hideHero: boolean };

const CAP = 90, NEAR = 24, MID = 52, HERO_IN = 105, HERO_OUT = 125, FAR = 260;

export class Flora {
  group = new THREE.Group(); plants: Plant[] = []; heroes: Predator[] = []; private layers: Record<string, Layer[]> = {}; private lods: Record<string, THREE.BufferGeometry[]> = {}; heads: Record<string, THREE.BufferGeometry> = {}; tips: Record<string, THREE.BufferGeometry> = {}; private tick = 0; ctx!: Ctx; quality = 1;
  constructor(private world: World) {
    for (const k of ["lure", "jaws", "bulb"] as const) this.tips[k] = buildTip(k);
    for (const sp of SPECIES) this.buildSpecies(sp); this.populate();
  }
  private inst(g: THREE.BufferGeometry, m: { mat: THREE.Material; depth: THREE.Material }, shadow: boolean) {
    const i = new THREE.InstancedMesh(g, m.mat, CAP); i.customDepthMaterial = m.depth; i.castShadow = shadow; i.receiveShadow = true; i.frustumCulled = false; i.count = 0; this.group.add(i); return i;
  }
  private buildSpecies(sp: Species) {
    const seed = SPECIES.indexOf(sp) * 31 + 5, L: Layer[] = [];
    const head = (q: number, bare = true) => { const b = new PartBuilder(rng(seed), q, bare); sp.head(b); return b.build(); };
    const ros = (q: number) => { const b = new PartBuilder(rng(seed + 1), q); sp.rosette(b); return b.build(); };
    this.heads[sp.id] = head(1, false);
    const r = resample(sp.rest, NODES), fr = r.nodes.map(() => new V3()); transportFrames(r.nodes, fr, new V3(1, 0, 0));
    const T = new V3().subVectors(r.nodes[NODES - 1], r.nodes[NODES - 3]).normalize(), X = fr[NODES - 1].clone().addScaledVector(T, -fr[NODES - 1].dot(T)).normalize();
    const rest = new THREE.Matrix4().makeBasis(X, T, new V3().crossVectors(X, T)).setPosition(r.nodes[NODES - 1]), stem = { value: new THREE.Vector2(sp.rest[sp.rest.length - 1].y, sp.flex) };
    const hm = bendMaterial(sp.pal, "HEAD", { uRest: { value: rest }, uStem: stem }), rm = bendMaterial(sp.rosPal ?? sp.pal, "ROSETTE");
    L.push({ near: this.inst(head(1), hm, true), mid: this.inst(head(0.62), hm, true), far: this.inst(head(0.29), hm, false), hideHero: true });
    this.lods[sp.id] = [L[0].near.geometry, L[0].mid.geometry, L[0].far.geometry];
    L.push({ near: this.inst(ros(1), rm, true), mid: this.inst(ros(0.62), rm, true), far: this.inst(ros(0.4), rm, false), hideHero: false });
    const sm = ropeMaterial(sp.stem, "BAKED", { uStem: stem });
    L.push({ near: this.inst(bakeRope(sp.stem, r.nodes, r.len, true), sm, true), mid: this.inst(bakeRope(sp.stem, r.nodes, r.len, true, 0.55), sm, true), far: this.inst(bakeRope(sp.stem, r.nodes, r.len, true, 0.35), sm, false), hideHero: true });
    const dec = sp.decor(rng(seed + 2)); const byStyle = new Map<RopeSpec, THREE.BufferGeometry[][]>();
    for (const d of dec) { const q = resample(d.nodes, 18); const e = byStyle.get(d.spec) ?? [[], [], []]; byStyle.set(d.spec, e); e[0].push(bakeRope(d.spec, q.nodes, q.len, false, 1, d.ref)); e[1].push(bakeRope(d.spec, q.nodes, q.len, false, 0.55, d.ref)); e[2].push(bakeRope(d.spec, q.nodes, q.len, false, 0.32, d.ref)); }
    for (const [s, g] of byStyle) { const m = ropeMaterial(s, "BAKED", { uStem: stem }); L.push({ near: this.inst(mergeGeo(g[0]), m, true), mid: this.inst(mergeGeo(g[1]), m, true), far: this.inst(mergeGeo(g[2]), m, false), hideHero: false }); }
    this.layers[sp.id] = L;
  }

  /** Irregular drifts of mixed bloom. A predator is only ever planted among several identical harmless neighbours. */
  private populate() {
    const W = this.world, r = rng(20413), n = W.track.length; let last: SpeciesId | "" = ""; let since = 0; const bag: Record<string, number> = {};
    for (let i = 24; i < n - 14; ) {
      const q = W.track[i], side = r() < 0.5 ? 1 : -1, c = new V3().copy(q.p).addScaledVector(q.n, side * r.range(15, 23)), b = W.biome(c.x, c.z);
      const ok = SPECIES.filter((s) => (s.biome === 2 ? b < 0.95 : s.biome === 0 ? b < 0.38 : b > 0.42) && s.id !== last).sort((x, y) => (bag[x.id] ?? 0) - (bag[y.id] ?? 0));
      const main = ok[Math.floor(Math.pow(r(), 1.8) * ok.length)] ?? SPECIES[3]; last = main.id; const count = 5 + Math.floor(r() * 5), mine: Plant[] = [];
      for (let k = 0; k < count; k++) {
        const sp = r() < 0.78 || !ok.length ? main : ok[Math.floor(r() * ok.length)];
        for (let t = 0; t < 14; t++) {
          const a = r() * 6.283, d = Math.pow(r(), 0.7) * 19, x = c.x + Math.cos(a) * d + q.t.x * (r() - 0.5) * 12, z = c.z + Math.sin(a) * d + q.t.z * (r() - 0.5) * 12, rd = W.roadDist(x, z);
          if (W.blocked(x, z) || rd < (sp.id === "serpent" ? 9.5 : 9.2) || rd > 34 || Math.abs(x) > 480 || Math.abs(z) > 480) continue;
          if (this.plants.some((p) => (p.pos.x - x) ** 2 + (p.pos.z - z) ** 2 < (p.sp === sp ? 42 : 56))) continue;
          const p = this.add(sp, x, z, r() * 6.283, r.range(0.82, 1.14)); mine.push(p); break;
        }
      }
      const same = mine.filter((p) => p.sp === main), cand = same.filter((p) => { const d = W.roadDist(p.pos.x, p.pos.z); return d < (main.id === "serpent" ? 26 : 15.5); });
      since++; if (same.length >= 3 && cand.length && (since > 1 || r() < 0.6)) { cand[Math.floor(r() * cand.length)].predator = true; bag[main.id] = (bag[main.id] ?? 0) + 1; since = 0; }
      i += Math.round(r.range(8, 21));
    }
  }
  add(sp: Species, x: number, z: number, yaw: number, scale: number) {
    const pos = new V3(x, this.world.baseHeight(x, z), z), m = new THREE.Matrix4().makeRotationY(yaw).scale(new V3(scale, scale, scale)).setPosition(pos);
    const p: Plant = { sp, pos, yaw, scale, m, predator: false, hero: null }; this.plants.push(p); this.world.addCollider(new Collider(x, z, sp.id === "serpent" ? 0.9 : sp.stem.baseR * scale + 0.1, sp.id === "serpent" ? 0.3 : 6)); return p;
  }
  /** Bring a hidden predator under simulation long before it is close enough to matter. */
  activate(p: Plant) {
    if (p.hero) return p.hero; p.hero = p.sp.id === "serpent" ? new Serpent(this.ctx, p.sp, p.pos, p.yaw, p.scale) : new Predator(this.ctx, p.sp, p.pos, p.yaw, p.scale); p.hero.arm(); this.heroes.push(p.hero); return p.hero;
  }
  /** One permanent hidden specimen of everything: keeps every shader compiled so no attack ever hitches. */
  warm(at: Vec3) { const l = SPECIES.map((sp, i) => { const p = at.clone().add(new V3(i * 3 - 9, 0, 0)), h = (sp.id === "serpent" ? new Serpent(this.ctx, sp, p, 0, 0.3) : new Predator(this.ctx, sp, p, 0, 0.3)).arm(); h.reveal(true); return h; }); return () => l.forEach((h) => h.reveal(false)); }
  update(dt: number, time: number, cam: Vec3, look: Vec3, cars: Vehicle[], hunting: boolean) {
    let made = false;
    for (const p of this.plants) if (p.predator) {
      let d = p.pos.distanceTo(cam); for (const c of cars) if (!c.isPlayer) d = Math.min(d, p.pos.distanceTo(c.pos) + 45);
      if (!p.hero && d < HERO_IN && !made) { made = true; this.activate(p); this.tick = 0; } else if (p.hero && d > HERO_OUT && !p.hero.active) { p.hero.dispose(); this.heroes.splice(this.heroes.indexOf(p.hero), 1); p.hero = null; this.tick = 0; }
    }
    for (const c of cars) { c.hold = 0; c.grip = 0; }
    for (const h of this.heroes) {
      if (hunting && h.phase === "idle" && h.cool <= 0) for (const c of cars) { if (c.captured || c.stuckTime > 1 || (c as any).safe > 0) continue; if (this.heroes.filter((o) => o.active && o.car === c && o.phase !== "retract" && o.phase !== "home").length >= 2) continue; if (h.sense(c)) { h.wake(c); break; } }
      // asleep, a predator is drawn with exactly the same mesh its harmless neighbours use
      const d = h.pos.distanceTo(cam), l = this.lods[h.sp.id]; h.head.geometry = h.active ? this.heads[h.sp.id] : d < NEAR * (0.35 + 0.65 * this.quality) ? l[0] : d < MID * (0.45 + 0.55 * this.quality) ? l[1] : l[2];
      h.update(dt, time);
    }
    if (this.tick-- <= 0) { this.tick = 5; this.bucket(cam, look); }
  }
  tickNow() { this.tick = 0; }
  private bucket(cam: Vec3, look: Vec3) {
    const q = this.quality, near = NEAR * (0.35 + 0.65 * q), mid = MID * (0.45 + 0.55 * q), far = FAR * (0.55 + 0.45 * q);
    for (const k in this.layers) for (const l of this.layers[k]) l.mid.castShadow = q > 0.45;
    const cnt = new Map<THREE.InstancedMesh, number>(); for (const k in this.layers) for (const l of this.layers[k]) { cnt.set(l.near, 0); cnt.set(l.mid, 0); cnt.set(l.far, 0); }
    for (const p of this.plants) {
      const dx = p.pos.x - cam.x, dy = p.pos.y - cam.y, dz = p.pos.z - cam.z, d = Math.sqrt(dx * dx + dz * dz); if (d > far) continue; if (d > 34 && dx * look.x + dy * look.y + dz * look.z < d * 0.2) continue;
      for (const l of this.layers[p.sp.id]) { if (l.hideHero && p.hero) continue; const m = d < near ? l.near : d < mid ? l.mid : l.far, n = cnt.get(m)!; if (n < CAP) { m.setMatrixAt(n, p.m); cnt.set(m, n + 1); } }
    }
    for (const [m, n] of cnt) { m.count = n; m.visible = n > 0; m.instanceMatrix.needsUpdate = true; }
  }
}
