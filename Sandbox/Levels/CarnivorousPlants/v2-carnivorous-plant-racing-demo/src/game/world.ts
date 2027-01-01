import * as THREE from "three";
import { G, patch } from "./materials";
import { V3, Vec3, clamp, fbm, lerp, noise2, smooth } from "./util";

export const SIZE = 1024, HALF = SIZE / 2, RES = 1024;
export const ROAD_HALF = 6;

const CP: [number, number][] = [
  [-60, -300], [-200, -312], [-315, -235], [-345, -95], [-252, 0], [-330, 110], [-300, 250], [-170, 322], [-50, 250],
  [70, 300], [210, 312], [330, 220], [345, 70], [240, -20], [310, -150], [250, -290], [100, -335],
];

export interface TrackPoint { p: Vec3; t: Vec3; n: Vec3; s: number; curv: number }

/** A length of living vine, solid to vehicles. */
export interface Cap { ax: number; ay: number; az: number; bx: number; by: number; bz: number; r: number; k: number }
export interface Barrier {
  x: number; z: number; R: number; n: number; caps: Cap[];
  s0: number; s1: number; lo: number; hi: number; // track distance and blocked lateral range, for the rivals
  hit(cap: Cap, nx: number, ny: number, nz: number, speed: number): void;
}
export class Collider { constructor(public x: number, public z: number, public r: number, public h: number) {} }

export class World {
  height = new Float32Array(RES * RES);
  mask = new Uint8Array(RES * RES * 4);
  dist = new Float32Array(RES * RES).fill(1e3);
  track: TrackPoint[] = []; length = 0;
  group = new THREE.Group();
  barriers: Barrier[] = [];
  keepOut: { x: number; z: number; r: number }[] = [];
  blocked(x: number, z: number, pad = 0) { for (const k of this.keepOut) { const R = k.r + pad; if ((x - k.x) ** 2 + (z - k.z) ** 2 < R * R) return true; } return false; }
  holes: THREE.Vector4[] = [];
  bumps: { x: number; z: number; r: number; h: number }[] = [];
  private grid = new Map<number, Collider[]>();
  private tiles: { mesh: THREE.Mesh; x: number; z: number; lod: number; geos: THREE.BufferAttribute[] }[] = [];

  constructor() {
    this.buildTrack(); this.buildHeight(); this.buildTextures(); this.buildMesh();
  }

  private buildTrack() {
    const curve = new THREE.CatmullRomCurve3(CP.map(([x, z]) => new V3(x, 0, z)), true, "centripetal");
    curve.arcLengthDivisions = 2000;
    this.length = curve.getLength();
    const n = Math.round(this.length / 2);
    for (let i = 0; i < n; i++) {
      const p = curve.getPointAt(i / n), t = curve.getTangentAt(i / n).setY(0).normalize();
      this.track.push({ p, t, n: new V3(-t.z, 0, t.x), s: (i / n) * this.length, curv: 0 });
    }
    for (let i = 0; i < n; i++) {
      const a = this.track[(i + n - 4) % n].t, b = this.track[(i + 4) % n].t;
      this.track[i].curv = (a.x * b.z - a.z * b.x) / 16;
      const h = 9 * (fbm(this.track[i].p.x * 0.0065 + 40, this.track[i].p.z * 0.0065 + 7, 2) - 0.5);
      this.track[i].p.y = h + 0.55 * Math.max(0, Math.sin(this.track[i].s * 0.045)) ** 3;
    }
    for (let k = 0; k < 3; k++) { // smooth the grade
      const y = this.track.map((q) => q.p.y);
      for (let i = 0; i < n; i++) this.track[i].p.y = (y[(i + n - 1) % n] + y[i] * 2 + y[(i + 1) % n]) / 4;
    }
  }

  private buildHeight() {
    const lat = new Float32Array(RES * RES), roadY = new Float32Array(RES * RES);
    const R = 34;
    for (const q of this.track) {
      const cx = Math.round(q.p.x + HALF), cz = Math.round(q.p.z + HALF);
      for (let j = cz - R; j <= cz + R; j++)
        for (let i = cx - R; i <= cx + R; i++) {
          if (i < 0 || j < 0 || i >= RES || j >= RES) continue;
          const dx = i - HALF - q.p.x, dz = j - HALF - q.p.z, al = dx * q.t.x + dz * q.t.z;
          const d = Math.sqrt(dx * dx + dz * dz), k = j * RES + i;
          if (d < this.dist[k]) { this.dist[k] = d; lat[k] = dx * q.n.x + dz * q.n.z; roadY[k] = q.p.y + al * 0.0; }
        }
    }
    for (let j = 0; j < RES; j++)
      for (let i = 0; i < RES; i++) {
        const k = j * RES + i, x = i - HALF, z = j - HALF;
        const b = this.biomeRaw(x, z), d = this.dist[k];
        const hills = 17 * (fbm(x * 0.0085 + 11, z * 0.0085 + 3, 4) - 0.5) + 2.2 * (fbm(x * 0.055, z * 0.055, 3) - 0.5);
        const dunes = 7 * (fbm(x * 0.006 + 60, z * 0.006, 3) - 0.5) + 1.6 * Math.abs(Math.sin(x * 0.045 + z * 0.02 + 3 * noise2(x * 0.015, z * 0.015)));
        let h = lerp(hills, dunes, smooth(0.3, 0.8, b));
        const edge = Math.max(Math.abs(x), Math.abs(z)); h += smooth(390, 512, edge) * 30;
        const w = 1 - smooth(5, 27, d + 2.5 * (noise2(x * 0.09, z * 0.09) - 0.5));
        const rut = -0.09 * (Math.exp(-(((Math.abs(lat[k]) - 1.15) / 0.55) ** 2)) + 0.6 * Math.exp(-(((Math.abs(lat[k] - 2.4) - 1.0) / 0.5) ** 2)));
        const rough = 0.12 * (noise2(x * 0.45, z * 0.45) - 0.5);
        h = lerp(h, roadY[k] + rut + rough + 0.28 * smooth(4.5, 7.5, d) * noise2(x * 0.2, z * 0.2), w);
        this.height[k] = h;
        const m = k * 4;
        this.mask[m] = clamp(1 - d / 14) * 255; this.mask[m + 1] = b * 255;
        this.mask[m + 2] = clamp((lat[k] + 12) / 24) * 255; this.mask[m + 3] = fbm(x * 0.05 + 5, z * 0.05, 3) * 255;
      }
  }
  biomeRaw(x: number, z: number) {
    const w = 70 * (noise2(x * 0.008 + 9, z * 0.008) - 0.5) * 2;
    return clamp(smooth(-10, 95, x + w) * 0.5 + smooth(120, 260, x + w) * 0.5);
  }
  biome(x: number, z: number) { return this.sampleMask(x, z, 1) / 255; }
  sampleMask(x: number, z: number, c: number) {
    const i = clamp(Math.round(x + HALF), 0, RES - 1), j = clamp(Math.round(z + HALF), 0, RES - 1);
    return this.mask[(j * RES + i) * 4 + c];
  }
  roadDist(x: number, z: number) {
    const i = clamp(Math.round(x + HALF), 0, RES - 1), j = clamp(Math.round(z + HALF), 0, RES - 1);
    return this.dist[j * RES + i];
  }
  baseHeight(x: number, z: number) {
    const u = clamp(x + HALF, 0, RES - 1.001), v = clamp(z + HALF, 0, RES - 1.001), i = u | 0, j = v | 0, f = u - i, g = v - j, k = j * RES + i, h = this.height;
    return (h[k] * (1 - f) + h[k + 1] * f) * (1 - g) + (h[k + RES] * (1 - f) + h[k + RES + 1] * f) * g;
  }
  /** Ground including thrown-up soil and craters. */
  /** Terrain and thrown-up soil, without any vines. */
  soilAt(x: number, z: number) {
    let up = 0; // overlapping burrows do not stack into a ramp
    for (const b of this.bumps) {
      const dx = x - b.x, dz = z - b.z, d = dx * dx + dz * dz;
      if (d < b.r * b.r) up = Math.max(up, b.h * (1 - Math.sqrt(d) / b.r));
    }
    return this.baseHeight(x, z) + Math.min(up, 0.38);
  }
  /** What a wheel stands on. */
  heightAt = (x: number, z: number) => {
    let h = this.soilAt(x, z);
    const soil = h;
    // low vines and roots are ridden over: their tops count as ground
    for (const b of this.barriers) {
      if ((x - b.x) ** 2 + (z - b.z) ** 2 > b.R * b.R) continue;
      for (let i = 0; i < b.n; i++) {
        const c = b.caps[i], ux = c.bx - c.ax, uz = c.bz - c.az, t = clamp(((x - c.ax) * ux + (z - c.az) * uz) / (ux * ux + uz * uz || 1e-6));
        const dx = x - c.ax - ux * t, dz = z - c.az - uz * t, d2 = dx * dx + dz * dz;
        if (d2 >= c.r * c.r) continue;
        const top = c.ay + (c.by - c.ay) * t + Math.sqrt(c.r * c.r - d2);
        if (top > h && top - soil < 0.6) h = top;
      }
    }
    return h;
  };
  normalAt(x: number, z: number, out: Vec3) {
    const e = 0.6;
    return out.set(this.heightAt(x - e, z) - this.heightAt(x + e, z), 2 * e, this.heightAt(x, z - e) - this.heightAt(x, z + e)).normalize();
  }
  nearest(x: number, z: number, hint = -1) {
    const n = this.track.length;
    let best = 0, bd = 1e9;
    const test = (i: number) => { const q = this.track[i].p, d = (q.x - x) ** 2 + (q.z - z) ** 2; if (d < bd) { bd = d; best = i; } };
    if (hint >= 0) for (let k = -30; k <= 30; k++) test((hint + k + n) % n);
    if (hint < 0 || bd > 60 * 60) { bd = 1e9; for (let i = 0; i < n; i++) test(i); }
    return best;
  }

  addCollider(c: Collider) {
    const k = (Math.floor(c.x / 16) + 500) * 1000 + Math.floor(c.z / 16) + 500;
    if (!this.grid.has(k)) this.grid.set(k, []);
    this.grid.get(k)!.push(c);
  }
  collidersNear(x: number, z: number, f: (c: Collider) => void) {
    const a = Math.floor(x / 16) + 500, b = Math.floor(z / 16) + 500;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const l = this.grid.get((a + i) * 1000 + b + j); if (l) for (const c of l) f(c); }
  }

  private buildTextures() {
    const half = new Uint16Array(RES * RES);
    for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(this.height[i]);
    const h = new THREE.DataTexture(half, RES, RES, THREE.RedFormat, THREE.HalfFloatType);
    const m = new THREE.DataTexture(this.mask, RES, RES, THREE.RGBAFormat);
    for (const t of [h, m]) { t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; }
    G.uHeight.value = h; G.uMask.value = m;
  }

  private buildMesh() {
    const T = 64, n = SIZE / T;
    const lods = [1, 2, 4, 8].map((st) => {
      const idx: number[] = [], W = T + 1, q = T / st;
      for (let j = 0; j < q; j++) for (let i = 0; i < q; i++) {
        const a = j * st * W + i * st, b = a + st, c = a + st * W, d = c + st; idx.push(a, c, b, b, c, d);
      }
      const base = W * W; // skirts hide LOD cracks
      const edge = (f: (i: number) => number, off: number, flip: boolean) => {
        for (let i = 0; i < T; i += st) { const a = f(i), b = f(i + st), c = base + off + i, d = base + off + i + st; if (flip) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c); }
      };
      edge((i) => i, 0, false); edge((i) => T * W + i, W, true); edge((i) => i * W, W * 2, true); edge((i) => i * W + T, W * 3, false);
      return new THREE.BufferAttribute(new Uint16Array(idx), 1);
    });
    for (let i = 0; i < 16; i++) this.holes.push(new THREE.Vector4(0, 0, 0, 0));
    const mat = patch(new THREE.MeshStandardMaterial({ roughness: 0.95 }), {
      key: "terrain", uniforms: { uHoles: { value: this.holes }, uMaskT: G.uMask },
      fPars: `uniform vec4 uHoles[16]; uniform sampler2D uMaskT; ${GROUND_GLSL}`,
      fMain: /* glsl */ `
        for(int i=0;i<16;i++){ vec4 h_=uHoles[i]; vec2 dh=vWP.xz-h_.xy; if(h_.z>.01){ float an=atan(dh.y,dh.x); float rr=h_.z*(.94+.07*sin(an*5.+h_.x)+.05*sin(an*9.+h_.y)); if(dot(dh,dh)<rr*rr) discard; } }
        groundSurface(vWP, texture2D(uMaskT,(vWP.xz+${HALF}.+.5)/${SIZE}.), alb, rough, hgt, ao);`,
    });
    for (let tj = 0; tj < n; tj++)
      for (let ti = 0; ti < n; ti++) {
        const W = T + 1, cnt = W * W + 4 * W, P = new Float32Array(cnt * 3), N = new Float32Array(cnt * 3), v = new V3();
        const put = (k: number, x: number, z: number, dy: number) => {
          const y = this.baseHeight(x, z); P[k * 3] = x; P[k * 3 + 1] = y + dy; P[k * 3 + 2] = z;
          v.set(this.baseHeight(x - 1, z) - this.baseHeight(x + 1, z), 2, this.baseHeight(x, z - 1) - this.baseHeight(x, z + 1)).normalize().toArray(N, k * 3);
        };
        const ox = ti * T - HALF, oz = tj * T - HALF;
        for (let j = 0; j <= T; j++) for (let i = 0; i <= T; i++) put(j * W + i, ox + i, oz + j, 0);
        for (let i = 0; i <= T; i++) { const b = W * W; put(b + i, ox + i, oz, -2); put(b + W + i, ox + i, oz + T, -2); put(b + 2 * W + i, ox, oz + i, -2); put(b + 3 * W + i, ox + T, oz + i, -2); }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(P, 3)); g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
        g.setIndex(lods[2]); g.computeBoundingSphere();
        const mesh = new THREE.Mesh(g, mat); mesh.receiveShadow = true;
        this.group.add(mesh);
        this.tiles.push({ mesh, x: ox + T / 2, z: oz + T / 2, lod: 2, geos: lods });
      }
  }
  updateLod(cam: Vec3) {
    for (const t of this.tiles) {
      const d = Math.max(Math.abs(t.x - cam.x), Math.abs(t.z - cam.z));
      const l = d < 70 ? 0 : d < 150 ? 1 : d < 300 ? 2 : 3;
      if (l !== t.lod) { t.lod = l; t.mesh.geometry.setIndex(t.geos[l]); }
    }
  }
}

/** Shared soil shading: terrain, ridges and craters all use it so they blend. */
export const GROUND_GLSL = /* glsl */ `
void groundSurface(vec3 wp, vec4 m, inout vec3 alb, inout float rough, inout float hgt, inout float ao){
  vec2 p=wp.xz; vec4 a=texture2D(uNoise,p*.021), b=texture2D(uNoise,p*.117+.3), c=texture2D(uNoise,p*.53), d=texture2D(uNoise,mat2(.8,.6,-.6,.8)*p*1.7);
  float road=smoothstep(.42,.66,m.r+(b.r-.5)*.22), lat=m.b*24.-12., bio=clamp(m.g+(a.r-.5)*.18,0.,1.);
  float grit=c.r*.6+d.a*.4;
  // forest floor
  vec3 moss=mix(vec3(.030,.058,.014),vec3(.085,.12,.022),b.r)*(.6+.8*d.a), soil=mix(vec3(.040,.026,.016),vec3(.10,.066,.038),grit);
  float leafm=smoothstep(.08,.30,d.g); vec3 litter=mix(vec3(.10,.050,.020),vec3(.17,.10,.035),d.r)*(.35+.65*leafm);
  vec3 forest=mix(mix(soil,litter,smoothstep(.45,.62,c.r)),moss,smoothstep(.42,.60,a.r*.6+b.r*.4+.04));
  // meadow
  vec3 mead=mix(vec3(.10,.095,.028),vec3(.20,.16,.055),b.r)*(.55+.8*d.a); mead=mix(mead,soil*1.3,smoothstep(.55,.7,c.r)*.6);
  // arid
  float cr=1.-smoothstep(.02,.13,b.g); float rip=.5+.5*sin(p.x*2.6+p.y*1.1+a.r*16.+b.r*5.);
  vec3 sand=mix(vec3(.30,.155,.085),vec3(.47,.29,.165),b.r*.6+.4*grit); float flat_=smoothstep(.50,.62,a.r);
  sand=mix(sand*(.86+.18*rip),mix(vec3(.33,.19,.115),vec3(.10,.05,.03),cr)*(.8+.4*d.a),flat_);
  alb=mix(mix(forest,mead,smoothstep(.18,.46,bio)),sand,smoothstep(.55,.85,bio));
  float hf=c.r*.05+d.a*.012+leafm*.018*(1.-bio); float ha=mix(rip*.035,-cr*.05,flat_)+d.a*.004; hgt=mix(hf,ha,smoothstep(.5,.85,bio)); rough=.93;
  // racing line: churned, tracked, wet in the forest
  float tr=0.; for(int i=0;i<3;i++){ float o=float(i)*2.3-2.6+(a.r-.5)*3.; tr=max(tr,exp(-pow((abs(lat-o)-.95)/.30,2.))); }
  float tread=.5+.5*sin((p.x+p.y)*9.+abs(fract(lat*2.)-.5)*9.)*(1.-smoothstep(5.,16.,length(wp-cameraPosition)));
  vec3 mud=mix(vec3(.052,.034,.022),vec3(.13,.088,.055),grit), dust=mix(vec3(.30,.18,.11),vec3(.43,.29,.18),grit);
  vec3 rd=mix(mud,dust,smoothstep(.25,.7,bio)); rd*=1.-tr*.32; float rh=c.r*.04+d.a*.012-tr*.05*(.7+.3*tread);
  float wet=smoothstep(.50,.66,a.r+tr*.10+(b.r-.5)*.25)*(1.-smoothstep(.2,.5,bio)); float pud=smoothstep(.62,.95,wet+(.5-c.r)*.12);
  rd=mix(rd,rd*.34,wet*.85); rh*=1.-smoothstep(.25,.58,wet); float rr=mix(mix(.92,.72,wet),.10,smoothstep(.35,1.,pud));
  alb=mix(alb,rd,road); hgt=mix(hgt,rh,road); rough=mix(rough,rr,road);
  float dist=length(wp-cameraPosition); hgt*=1.-smoothstep(10.,45.,dist);
}`;
