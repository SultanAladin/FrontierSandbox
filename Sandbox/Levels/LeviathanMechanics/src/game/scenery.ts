/** Streaming terrain ring, instanced low-poly props and sky. All placeholders are swappable. */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Noise, Rng, smooth } from "../specimens/core/util";
import { patch } from "../specimens/render/shared";
import { MAX_BULGES, MAX_CRATERS, type Prop, type World } from "./world";

const DZ = 1.7;
const ROWS = 250;
const BEHIND = 95;

function columns() {
  const half: number[] = [];
  for (let u = 0; u <= 92; u += u < 28 ? 1.8 : u < 68 ? 2.1 : 5) half.push(u);
  return [...half.slice(1).reverse().map((v) => -v), ...half];
}

export class Terrain {
  readonly mesh: THREE.Mesh;
  private U = columns();
  private pos: Float32Array;
  private col: Float32Array;
  private first = NaN;
  private noise = new Noise(new Rng("tint"));
  private c = new THREE.Color();
  private c2 = new THREE.Color();
  readonly uniforms = {
    uCraters: { value: Array.from({ length: MAX_CRATERS }, () => new THREE.Vector4()) },
    uBulges: { value: Array.from({ length: MAX_BULGES }, () => new THREE.Vector4()) },
    uNC: { value: 0 },
    uNB: { value: 0 },
    uRock: { value: 1 },
  };

  constructor(private world: World) {
    const n = this.U.length;
    this.pos = new Float32Array(n * ROWS * 3);
    this.col = new Float32Array(n * ROWS * 3);
    const idx: number[] = [];
    for (let r = 0; r < ROWS - 1; r++)
      for (let i = 0; i < n - 1; i++) {
        const a = r * n + i,
          b = a + 1,
          c = a + n,
          d = c + 1;
        // alternate diagonals for a more faceted look
        if ((r + i) & 1) idx.push(a, c, b, b, c, d);
        else idx.push(a, c, d, a, d, b);
      }
    const g = new THREE.BufferGeometry();
    g.setIndex(idx);
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("color", new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.uniforms.uRock.value = world.def.sand ? 0 : 1;
    const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.96, metalness: 0 }), {
      key: "terrain",
      uniforms: this.uniforms,
      vertexPars: `uniform vec4 uCraters[${MAX_CRATERS}]; uniform vec4 uBulges[${MAX_BULGES}]; uniform int uNC, uNB; varying float vBulge;`,
      position: `
        { float dh = 0.; float bh = 0.;
          for (int i = 0; i < ${MAX_CRATERS}; i++) { if (i >= uNC) break; vec4 c = uCraters[i];
            float d = distance(transformed.xz, c.xy) / c.z; if (d > 1.8) continue;
            if (d < 1.) dh -= c.w * (1. - d*d) * (1. - d*d);
            float lip = (d - 1.05) / .28; dh += c.w * .45 * exp(-lip*lip); }
          for (int i = 0; i < ${MAX_BULGES}; i++) { if (i >= uNB) break; vec4 b = uBulges[i];
            vec2 q = transformed.xz - b.xy; float d2 = dot(q,q) / (b.z*b.z); if (d2 >= 1.) continue;
            bh = max(bh, b.w * (1.-d2) * (1.-d2)); }
          transformed.y += dh + bh; vBulge = bh; }`,
      fragPars: `uniform vec4 uCraters[${MAX_CRATERS}]; uniform int uNC; uniform float uRock; varying float vBulge;`,
      color: `
        { float grain = vnoise(vWP.xz * 1.7) * .5 + vnoise(vWP.xz * .31) * .5;
          diffuseColor.rgb *= .88 + .24 * grain;
          diffuseColor.rgb *= 1. - min(.22, vBulge * .14) * (.6 + vnoise(vWP.xz * 3.));
          for (int i = 0; i < ${MAX_CRATERS}; i++) { if (i >= uNC) break; vec4 c = uCraters[i];
            vec2 q = vWP.xz - c.xy; float d = length(q) / c.z; if (d > 2.6) continue;
            if (uRock > .5) {
              // straight radial fractures with angular kinks that taper to nothing
              float len = length(q);
              float kink = abs(fract(len * .55 + float(i) * .37) - .5) - .25;
              float a = atan(q.y, q.x) * 1.2732 + kink * .9 / max(len, 1.2) + float(i) * .61;
              float sector = mod(floor(a), 8.);
              float reach = 1.1 + 1.3 * h12(vec2(sector, float(i)));
              float w = abs(fract(a) - .5) * len * .785;
              float width = .14 * (1. - smoothstep(.2, reach, d));
              float crack = (1. - smoothstep(width * .5, width + .03, w)) * step(d, reach) * step(.2, d);
              float branch = (1. - smoothstep(.02, .07, abs(w - (len - c.z * .7) * .35))) * step(.7, d) * step(d, reach * .75);
              diffuseColor.rgb *= 1. - .66 * max(crack, branch * .7);
              diffuseColor.rgb *= 1. - .25 * (1. - smoothstep(.3, 1., d));
            } else diffuseColor.rgb *= 1. - .24 * (1. - smoothstep(.5, 1.05, d));
          } }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  private row(r: number, k: number) {
    const w = this.world,
      def = w.def,
      n = this.U.length,
      z = k * DZ,
      cx = w.cx(z);
    for (let i = 0; i < n; i++) {
      const o = (r * n + i) * 3;
      // small jitter breaks up the grid without cracks (pure function of the index)
      const j = this.noise.s(i * 0.77, k * 0.61);
      const x = cx + this.U[i] + j * 0.45;
      const h = w.base(x, z);
      this.pos[o] = x;
      this.pos[o + 1] = h;
      this.pos[o + 2] = z;
      const rise = h - w.floor(x, z);
      const t = 0.5 + this.noise.s(x / 17, z / 23) * 0.5;
      this.c.set(def.floor).lerp(this.c2.set(def.floorB), t);
      if (rise > 0.6) {
        const band = 0.5 + 0.5 * Math.sin(h * 0.85 + this.noise.s(x / 40, z / 40) * 2);
        this.c2.set(def.wall).lerp(new THREE.Color(def.wallB), band);
        this.c.lerp(this.c2, smooth(0.6, 2.2, rise));
      }
      this.col[o] = this.c.r;
      this.col[o + 1] = this.c.g;
      this.col[o + 2] = this.c.b;
    }
  }

  update(focusZ: number) {
    const first = Math.floor((focusZ - BEHIND) / DZ / 3) * 3;
    if (first !== this.first) {
      const n = this.U.length * 3;
      const shift = first - this.first;
      let from = 0;
      if (shift > 0 && shift < ROWS) {
        this.pos.copyWithin(0, shift * n);
        this.col.copyWithin(0, shift * n);
        from = ROWS - shift;
      }
      for (let r = from; r < ROWS; r++) this.row(r, first + r);
      this.first = first;
      const g = this.mesh.geometry;
      g.attributes.position.needsUpdate = true;
      g.attributes.color.needsUpdate = true;
    }
    const w = this.world;
    w.craters.forEach((c, i) => this.uniforms.uCraters.value[i].set(c.x, c.z, c.r, c.depth));
    w.bulges.forEach((b, i) => this.uniforms.uBulges.value[i].set(b.x, b.z, b.r, b.h));
    this.uniforms.uNC.value = w.craters.length;
    this.uniforms.uNB.value = w.bulges.length;
  }
}

// ------------------------------------------------------------------ props
function tinted(g: THREE.BufferGeometry, color: number, jitter = 0, seed = 1) {
  const q = g.index ? g.toNonIndexed() : g;
  q.deleteAttribute("uv");
  const p = q.attributes.position as THREE.BufferAttribute;
  const c = new THREE.Color(color);
  const col = new Float32Array(p.count * 3);
  const n = new Noise(new Rng("j" + seed));
  for (let i = 0; i < p.count; i++) {
    if (jitter) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i);
      // position-keyed so shared corners stay welded
      p.setXYZ(i, x + n.s(y * 1.7, z * 1.7) * jitter, y + n.s(z * 1.7, x * 1.7) * jitter, z + n.s(x * 1.7, y * 1.7) * jitter);
    }
    c.toArray(col, i * 3);
  }
  q.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return q;
}

export class Props {
  readonly group = new THREE.Group();
  private meshes = new Map<Prop["kind"], THREE.InstancedMesh>();
  private key = "";
  list: Prop[] = [];
  private dummy = new THREE.Object3D();

  constructor(private world: World) {
    const def = world.def;
    const leaf = world.biome === "forest" ? 0x2f4030 : world.biome === "canyon" ? 0x58603e : 0x7a744a;
    const geos: Record<Prop["kind"], THREE.BufferGeometry> = {
      boulder: tinted(new THREE.DodecahedronGeometry(2.2, 0).scale(1, 0.85, 1).translate(0, 1.1, 0), def.wall, 0.55, 2),
      rock: tinted(new THREE.IcosahedronGeometry(1, 0).scale(1, 0.75, 1).translate(0, 0.35, 0), def.wallB, 0.28, 3),
      tree: mergeGeometries([
        tinted(new THREE.CylinderGeometry(0.25, 0.42, 3.4, 5).translate(0, 1.6, 0), 0x4a382a),
        tinted(new THREE.ConeGeometry(2, 3.6, 6).translate(0, 4.1, 0), leaf, 0.2, 4),
        tinted(new THREE.ConeGeometry(1.45, 3, 6).translate(0, 5.9, 0), leaf, 0.15, 5),
        tinted(new THREE.ConeGeometry(0.85, 2.2, 5).translate(0, 7.5, 0), leaf, 0.1, 6),
      ])!,
      shrub: mergeGeometries(
        [0, 1, 2, 3].map((i) =>
          tinted(new THREE.ConeGeometry(0.35, 1.1, 4).rotateZ((i - 1.5) * 0.45).rotateY(i * 1.9).translate((i - 1.5) * 0.28, 0.45, (i % 2) * 0.35), leaf),
        ),
      )!,
    };
    const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 }), { key: "prop" });
    for (const k of Object.keys(geos) as Prop["kind"][]) {
      const m = new THREE.InstancedMesh(geos[k], mat, 420);
      m.castShadow = k !== "shrub";
      m.receiveShadow = true;
      m.frustumCulled = false;
      this.meshes.set(k, m);
      this.group.add(m);
    }
  }

  dirty() {
    this.key = "";
  }
  update(focusZ: number) {
    const key = String(Math.floor(focusZ / 40));
    if (key === this.key) return;
    this.key = key;
    this.world.propsAround(focusZ, 90, 300, this.list);
    const count = new Map<Prop["kind"], number>();
    for (const p of this.list) {
      const m = this.meshes.get(p.kind)!;
      const i = count.get(p.kind) ?? 0;
      if (i >= 420) continue;
      this.dummy.position.set(p.x, p.y - 0.15, p.z);
      this.dummy.rotation.set(0, p.rot, 0);
      this.dummy.scale.setScalar(p.s);
      this.dummy.updateMatrix();
      m.setMatrixAt(i, this.dummy.matrix);
      count.set(p.kind, i + 1);
    }
    for (const [k, m] of this.meshes) {
      m.count = count.get(k) ?? 0;
      m.instanceMatrix.needsUpdate = true;
    }
  }
}

export function makeSky(sky: number, horizon: number, sun: number, sunDir: THREE.Vector3) {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(900, 24, 16),
    new THREE.ShaderMaterial({
      uniforms: { a: { value: new THREE.Color(sky) }, b: { value: new THREE.Color(horizon) }, c: { value: new THREE.Color(sun) }, d: { value: sunDir } },
      vertexShader: `varying vec3 v; void main(){ v = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: `uniform vec3 a, b, c, d; varying vec3 v;
        float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+1.), f.x), f.y); }
        void main(){ vec3 r = normalize(v); float t = smoothstep(-.02, .5, r.y);
          vec3 col = mix(b, a, pow(t, .75));
          vec2 q = r.xz / max(r.y + .12, .08) * 1.3;
          float cl = n(q) * .55 + n(q * 2.7) * .3 + n(q * 6.1) * .15;
          col = mix(col, b * .72, smoothstep(.45, .8, cl) * smoothstep(0., .18, r.y) * .75);
          float s = max(dot(r, d), 0.); col += c * (pow(s, 12.) * .25 + pow(s, 900.) * .9);
          gl_FragColor = vec4(col, 1.); }`,
      side: THREE.BackSide,
      depthWrite: false,
    }),
  );
  m.renderOrder = -10;
  m.frustumCulled = false;
  return m;
}
