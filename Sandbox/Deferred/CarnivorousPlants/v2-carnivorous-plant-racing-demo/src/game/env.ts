import * as THREE from "three";
import { FOG_GLSL, G, PatchOpts, depthFor, patch } from "./materials";
import { K, Palette, PartBuilder, bendMaterial, pointedWidth, petalWidth } from "./parts";
import { RopeSpec, STYLE, bakeRope, resample, ropeMaterial } from "./rope";
import { Collider, HALF, SIZE, World } from "./world";
import { TAU, V3, Vec3, clamp, fbm, lerp, noise2, rng, smooth, Rng } from "./util";

type Mat = { mat: THREE.Material; depth: THREE.Material };
interface Item { x: number; z: number; r: number; m: THREE.Matrix4 }

/** Distance-bucketed instancing with a detailed near mesh and a light far mesh. */
class Scatter {
  items: Item[] = []; near: THREE.InstancedMesh[]; far: THREE.InstancedMesh[]; private phase: number;
  constructor(g: THREE.Group, near: [THREE.BufferGeometry, Mat][], far: [THREE.BufferGeometry, Mat][] | null, private capN: number, private capF: number, public nearD: number, public farD: number, shadow = true) {
    const mk = ([geo, m]: [THREE.BufferGeometry, Mat], cap: number, s: boolean) => { const i = new THREE.InstancedMesh(geo, m.mat, cap); i.customDepthMaterial = m.depth; i.castShadow = s; i.receiveShadow = true; i.frustumCulled = false; i.count = 0; g.add(i); return i; };
    this.near = near.map((n) => mk(n, capN, shadow)); this.far = (far ?? []).map((n) => mk(n, capF, false)); this.phase = Math.floor(Math.random() * 6);
  }
  put(x: number, y: number, z: number, yaw: number, s: number, tilt = 0, sy = 1) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt * Math.cos(yaw * 3), yaw, tilt * Math.sin(yaw * 5)));
    this.items.push({ x, z, r: s, m: new THREE.Matrix4().compose(new V3(x, y, z), q, new V3(s, s * sy, s)) });
  }
  /** When set, giants standing between the camera and this point are skipped. */
  clear: Vec3 | null = null; tall = false;
  update(cam: Vec3, look: Vec3, f: number, quality: number) {
    if ((f + this.phase) % 6) return; let a = 0, b = 0; const nd = this.nearD * (0.3 + 0.7 * quality), fd = this.farD * (this.tall ? 0.6 + 0.4 * quality : 0.35 + 0.65 * quality), ll = Math.hypot(look.x, look.z) || 1, lx = look.x / ll, lz = look.z / ll;
    for (const i of this.items) {
      const dx = i.x - cam.x, dz = i.z - cam.z, d = Math.hypot(dx, dz); if (d > fd) continue; if (this.clear && this.tall) { const cx = this.clear.x - cam.x, cz = this.clear.z - cam.z, L = Math.hypot(cx, cz) || 1, t = clamp((dx * cx + dz * cz) / (L * L), 0, 1.0); if (Math.hypot(dx - cx * t, dz - cz * t) < 4.5) continue; }
      if (d > 22 && dx * lx + dz * lz < d * 0.32) continue;
      if (d < nd && a < this.capN) { for (const m of this.near) m.setMatrixAt(a, i.m); a++; } else if (b < this.capF) { for (const m of this.far) m.setMatrixAt(b, i.m); b++; }
    }
    for (const m of this.near) { m.count = a; m.visible = a > 0; m.instanceMatrix.needsUpdate = true; } for (const m of this.far) { m.count = b; m.visible = b > 0; m.instanceMatrix.needsUpdate = true; }
  }
}

// ------------------------------------------------------------------------------------------------ trees
function tube(pts: Vec3[], rad: (s: number, a: number) => number, segs: number, out: { p: number[]; n: number[]; t: number[]; i: number[] }) {
  const base = out.p.length / 3, W = segs + 1, X = new V3(1, 0, 0), T = new V3(), B = new V3(), C: Vec3[] = [];
  pts.forEach((q, i) => {
    T.subVectors(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]).normalize(); X.addScaledVector(T, -X.dot(T)).normalize(); B.crossVectors(T, X);
    for (let j = 0; j <= segs; j++) { const a = (j / segs) * TAU, r = rad(i / (pts.length - 1), a), v = q.clone().addScaledVector(X, Math.cos(a) * r).addScaledVector(B, Math.sin(a) * r); C.push(v); out.p.push(v.x, v.y, v.z); out.t.push(a, i / (pts.length - 1), r); }
  });
  for (let i = 0; i < pts.length; i++) for (let j = 0; j <= segs; j++) {
    const g = (a: number, b: number) => C[clamp(a, 0, pts.length - 1) * W + ((b + segs) % segs)], d1 = new V3().subVectors(g(i, j + 1), g(i, j - 1)), d2 = new V3().subVectors(g(i + 1, j), g(i - 1, j)); d1.cross(d2).normalize(); out.n.push(d1.x, d1.y, d1.z);
  }
  for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < segs; j++) { const a = base + i * W + j, b = a + 1, c = a + W, d = c + 1; out.i.push(a, b, d, a, d, c); }
}
function buildTree(seed: number, q: number) {
  const r = rng(seed), o = { p: [] as number[], n: [] as number[], t: [] as number[], i: [] as number[] }, H = 21 + r() * 7, R = 0.85 + r() * 0.4, lx = r.range(-2, 2), lz = r.range(-2, 2);
  const curve = new THREE.CatmullRomCurve3([new V3(0, -1.2, 0), new V3(0, 0.6, 0), new V3(lx * 0.25, H * 0.35, lz * 0.2), new V3(lx * 0.4, H * 0.7, lz), new V3(lx, H, lz * 0.8)]);
  const lobes = 4 + Math.floor(r() * 3), ph = r() * 6; const pts = Array.from({ length: q > 0.5 ? 22 : 9 }, (_, i, ) => curve.getPoint(Math.pow(i / (q > 0.5 ? 21 : 8), 1.5)));
  tube(pts, (s, a) => { const h = Math.pow(s, 1.5) * H, tw = a + h * 0.05; return R * (lerp(1, 0.32, s) + Math.exp(-h / 1.5) * (0.35 + 1.9 * Math.pow(0.5 + 0.5 * Math.cos(tw * lobes + ph), 2.5)) + 0.08 * Math.sin(tw * 9 + h) + 0.07 * Math.sin(tw * 3 + h * 0.7)); }, q > 0.5 ? 40 : 12, o);
  const lp: number[] = [], ln: number[] = [], la: number[] = [], li: number[] = [], tips: Vec3[] = [];
  const nb = 9; for (let b = 0; b < nb; b++) {
    const s = 0.5 + (0.48 * b) / nb, a = b * 2.4 + r(), L = lerp(8.5, 4, (s - 0.5) * 2) * r.range(0.8, 1.2), p0 = curve.getPoint(s), d = new V3(Math.cos(a), 0, Math.sin(a));
    const c = new THREE.CubicBezierCurve3(p0, p0.clone().addScaledVector(d, L * 0.3).add(new V3(0, L * 0.12, 0)), p0.clone().addScaledVector(d, L * 0.7).add(new V3(0, L * 0.25, 0)), p0.clone().addScaledVector(d, L).add(new V3(0, L * r.range(0.25, 0.6), 0)));
    tube(c.getPoints(q > 0.5 ? 9 : 3), (u) => R * 0.34 * (1 - u * 0.85), q > 0.5 ? 8 : 5, o); tips.push(c.getPoint(1), c.getPoint(0.72), c.getPoint(0.88).add(new V3(r.range(-1.5, 1.5), r.range(0, 1.4), r.range(-1.5, 1.5)))); if (b % 2) tips.push(c.getPoint(0.5).add(new V3(0, 1, 0)));
  }
  tips.push(curve.getPoint(1).add(new V3(0, 1, 0)), curve.getPoint(1).add(new V3(1.5, 0, 1)));
  const per = q > 0.5 ? 76 : 24, sz = q > 0.5 ? 1.12 : 2.15, v = new V3(), d = new V3(), sd = new V3(), nn = new V3();
  for (const c of tips) { const cr = r.range(1.7, 2.7); for (let k = 0; k < per; k++) {
    d.set(r() - 0.5, (r() - 0.45) * 0.8, r() - 0.5).normalize(); const rr = cr * Math.pow(r(), 0.45); v.copy(c).addScaledVector(d, rr); v.y -= rr * 0.12; const L = r.range(0.55, 1.05) * sz, w = L * 0.27;
    const ax = new V3(d.x + (r() - 0.5) * 1.1, d.y * 0.4 - 0.35 + (r() - 0.5) * 0.7, d.z + (r() - 0.5) * 1.1).normalize(); sd.crossVectors(ax, new V3(r() - 0.5, 1, r() - 0.5)).normalize(); nn.crossVectors(sd, ax).normalize(); if (nn.y < 0) { nn.negate(); sd.negate(); }
    const b = lp.length / 3, ao = clamp((rr / cr - 0.35) * 1.3) * (0.6 + 0.4 * clamp(d.y + 0.6)); const pt = (x: number, y: number, z: number, t: number) => { lp.push(v.x + ax.x * y + sd.x * x + nn.x * z, v.y + ax.y * y + sd.y * x + nn.y * z, v.z + ax.z * y + sd.z * x + nn.z * z); const m = nn.clone().addScaledVector(sd, x > 0 ? 0.35 : x < 0 ? -0.35 : 0).addScaledVector(d, 0.8).normalize(); ln.push(m.x, m.y, m.z); la.push(r() * 0 + ((k * 0.618) % 1), ao, t); };
    if (q > 0.5) { pt(0, 0, 0, 0); for (const [y, k, z] of [[0.3, 0.92, 0.3], [0.66, 0.74, 0.16]]) { pt(-w * k, L * y, w * z, y); pt(0, L * (y + 0.03), -w * 0.18, y); pt(w * k, L * y, w * z, y); } pt(0, L, -L * 0.14, 1); li.push(b, b + 2, b + 1, b, b + 3, b + 2, b + 1, b + 2, b + 4, b + 2, b + 5, b + 4, b + 2, b + 3, b + 5, b + 3, b + 6, b + 5, b + 4, b + 5, b + 7, b + 5, b + 6, b + 7); continue; }
    pt(0, 0, 0, 0); pt(-w, L * 0.42, w * 0.35, 0.4); pt(0, L * 0.45, -w * 0.15, 0.4); pt(w, L * 0.42, w * 0.35, 0.4); pt(0, L, -L * 0.14, 1); li.push(b, b + 2, b + 1, b, b + 3, b + 2, b + 1, b + 2, b + 4, b + 2, b + 3, b + 4);
  } }
  const g1 = new THREE.BufferGeometry(), g2 = new THREE.BufferGeometry(), f = (g: THREE.BufferGeometry, n: string, a: number[]) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, 3));
  f(g1, "position", o.p); f(g1, "normal", o.n); f(g1, "aT", o.t); g1.setIndex(o.i); f(g2, "position", lp); f(g2, "normal", ln); f(g2, "aT", la); g2.setIndex(li); return { trunk: g1, leaves: g2, R };
}
function barkMat(): Mat {
  const o: PatchOpts = { key: "bark", vPars: "attribute vec3 aT; varying vec3 vT; varying float vH;", vMain: "vT=aT; vH=position.y;", fPars: "varying vec3 vT; varying float vH;",
    fMain: `vec2 uv=vec2(vT.x/6.28318*4.,vH*.16); vec4 a=texture2D(uNoise,uv), b=texture2D(uNoise,uv*vec2(2.,1.6)+.4), f=texture2D(uNoise,vec2(vT.x/6.28318*2.,vH*.13)); float rg=f.b*.7+b.b*.3; float cr=smoothstep(.30,.55,rg);
      alb=mix(vec3(.018,.013,.010),mix(vec3(.10,.075,.055),vec3(.17,.14,.11),a.r),cr)*(.7+.6*b.a); float up=normalize(vNormal_w).y; float ms=smoothstep(.46,.66,a.r*.6+b.r*.4+smoothstep(7.,0.,vH)*.16+up*.25); alb=mix(alb,mix(vec3(.028,.055,.010),vec3(.10,.16,.028),b.a),ms*.9);
      float li=smoothstep(.70,.76,texture2D(uNoise,uv*.7+.6).r); alb=mix(alb,vec3(.22,.25,.19),li*.5*(1.-ms)); hgt=cr*.035+b.r*.02+ms*b.a*.03; rough=.93; ao=mix(.4,1.,cr)*smoothstep(-.6,1.8,vH+1.);` };
  o.vPars += "varying vec3 vNormal_w;"; o.vMain += "vNormal_w=normal;"; o.fPars += "varying vec3 vNormal_w;";
  return { mat: patch(new THREE.MeshStandardMaterial(), o), depth: depthFor(o) };
}
function leafMat(): Mat {
  const o: PatchOpts = { key: "leaf", vPars: "attribute vec3 aT; varying vec4 vL;", vMain: `vec2 bp=vec2(0.); float sd=0.;
      #ifdef USE_INSTANCING
        bp=(instanceMatrix*vec4(P,1.)).xz; sd=hash1(instanceMatrix[3].xz);
      #endif
      vec2 w=windAt(bp,uTime,aT.x); float s=.10+.16*aT.z; P.xz+=w*s*(.6+P.y*.02); P.y+=sin(uTime*(2.2+aT.x*2.)+aT.x*40.)*.05*(length(w)+.2)*aT.z; vL=vec4(aT,sd);`, fPars: "varying vec4 vL;",
    fMain: `vec3 a=mix(vec3(.030,.075,.012),vec3(.10,.17,.022),vL.x); a=mix(a,vec3(.16,.14,.02),step(.93,vL.x)*.7); a=mix(a,a.grb*vec3(1.6,.7,.9),vL.w*.12); alb=a*(.35+.8*vL.y); rough=.52; sss=alb*vec3(1.5,1.9,.5)*1.7*vL.y; ao=.25+.75*vL.y;` };
  return { mat: patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), o), depth: depthFor(o) };
}

// ------------------------------------------------------------------------------------------------ rocks & mesas
function rockGeo(seed: number, d: number) {
  const g = new THREE.IcosahedronGeometry(1, d), p = g.attributes.position, v = new V3(); const r = rng(seed), pl = Array.from({ length: 9 }, () => new V3(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(1)), cut = pl.map(() => r.range(0.55, 0.9));
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); let k = 1; pl.forEach((n, j) => { const a = v.dot(n); if (a > 0.01) k = Math.min(k, cut[j] / a); }); k = Math.min(k, 1) * (0.94 + 0.13 * fbm(v.x * 2.3 + v.y + 9, v.z * 2.3 - v.y, 3)); p.setXYZ(i, v.x * k, v.y * k * 0.72, v.z * k); }
  // weld for smooth normals
  const m = new Map<string, Vec3>(), key = (i: number) => `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`; g.computeVertexNormals(); const n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) { const k = key(i); if (!m.has(k)) m.set(k, new V3()); m.get(k)!.add(v.fromBufferAttribute(n, i)); } for (let i = 0; i < p.count; i++) { v.copy(m.get(key(i))!).normalize(); n.setXYZ(i, v.x, v.y, v.z); } return g;
}
function mesaGeo(seed: number, lo = false) {
  const r = rng(seed), S = lo ? 40 : 96, R = 44, P: number[] = [], I: number[] = [], ph = r() * 9, ex = r.range(0.7, 1.5);
  for (let i = 0; i <= R; i++) { const t = i / R; for (let j = 0; j <= S; j++) { const a = ((j % S) / S) * TAU, ca = Math.cos(a), sa = Math.sin(a);
    const wall = i < 34 ? t / (34 / R) : 1, y = i < 34 ? wall : 1 + 0.02 * Math.sin(i), top = i < 34 ? 1 : 1 - (i - 33) / (R - 33); const col = Math.pow(Math.abs(Math.sin(a * 6.5 + ph + 1.6 * noise2(ca * 3 + 7, sa * 3 + y))), 0.6); const n = noise2(ca * 2.2 + ph + 5, sa * 2.2 + 5) * 0.6 + noise2(ca * 6 + ph + 9, sa * 6 + y * 3 + 9) * 0.3;
    const strat = 0.045 * Math.sign(Math.sin(y * 21 + n * 5)) + 0.03 * Math.sin(y * 47); const talus = 0.95 * Math.pow(1 - Math.min(1, y * 1.7), 2.2); const rad = (0.62 + 0.42 * n + 0.13 * col * smooth(0.1, 0.4, y) + strat * (1 - talus) + talus - 0.12 * y) * top; P.push(ca * rad * ex, y * (1 + 0.14 * n) - 0.08 + (i >= 34 ? 0.03 * n * (1 - top) : 0), sa * rad); } }
  for (let i = 0; i < R; i++) for (let j = 0; j < S; j++) { const a = i * (S + 1) + j, b = a + 1, c = a + S + 1, d = c + 1; I.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals(); return g;
}
function rockMat(): Mat {
  const o: PatchOpts = { key: "rock", vPars: "varying vec3 vN;", vMain: `vN=N;
      #ifdef USE_INSTANCING
        vN=mat3(instanceMatrix)*N;
      #endif`, fPars: "varying vec3 vN; uniform sampler2D uMask;",
    fMain: `vec3 n=normalize(vN), w=pow(abs(n),vec3(4.)); w/=w.x+w.y+w.z; vec3 p=vWP; vec4 a=texture2D(uNoise,p.zy*.09)*w.x+texture2D(uNoise,p.xz*.09)*w.y+texture2D(uNoise,p.xy*.09)*w.z; vec4 b=texture2D(uNoise,p.zy*.42)*w.x+texture2D(uNoise,p.xz*.42)*w.y+texture2D(uNoise,p.xy*.42)*w.z;
      float bio=smoothstep(.35,.7,texture2D(uMask,(p.xz+${HALF}.)/${SIZE}.).g); float st=sin(p.y*1.15+a.r*5.)*.5+.5; vec3 red=mix(vec3(.21,.085,.055),vec3(.42,.22,.14),st*.6+b.r*.4); red=mix(red,vec3(.12,.055,.05),smoothstep(.62,.8,a.r)*.6); vec3 grey=mix(vec3(.055,.055,.05),vec3(.17,.165,.15),b.r*.6+a.r*.4);
      float ck=1.-smoothstep(.02,.13,a.g); alb=mix(grey,red,bio)*(.65+.55*b.a)*(1.-ck*.6); float ms=smoothstep(.45,.68,n.y*.55+a.r*.5+b.r*.2)*(1.-bio); alb=mix(alb,mix(vec3(.03,.06,.012),vec3(.11,.17,.03),b.a),ms); alb=mix(alb,vec3(.40,.25,.15),smoothstep(.75,.95,n.y)*bio*.6);
      float pf=length(fwidth(p)); hgt=(b.r*.05*(1.-smoothstep(.01,.05,pf))+a.r*.14-ck*.06*(1.-smoothstep(.03,.12,pf))+st*.05*bio*(1.-smoothstep(.05,.2,pf))); rough=.9; ao=(1.-ck*.5);` };
  return { mat: patch(new THREE.MeshStandardMaterial(), o), depth: depthFor(o) };
}

// ------------------------------------------------------------------------------------------------ understory plants
const pal = (leaf: string, a = "#ffffff", b = "#ffffff", c = "#888888"): Palette => ({ p: [a, b, c, a, b, c, "#552233", leaf, "#ffcc55", leaf, "#443322"], style: [0, 2, 0.2, 0.4] });
type Build = (b: PartBuilder, r: Rng) => void;
const plant = (seed: number, q: number, f: Build) => { const b = new PartBuilder(rng(seed), q); f(b, b.r); return b.build(); };
const fern: Build = (b, r) => { const n = b.q < 0.6 ? 6 : 9; for (let i = 0; i < n; i++) b.frond({ phi: ((i + r() * 0.7) / n) * TAU, r0: 0.05, idle: [r.range(62, 80), r.range(-95, -65), -22], kind: K.LEAF, len: r.range(1.3, 2.1), flutter: 1.3, twist: r.range(-0.3, 0.3) }, { pairs: 16, leaf: 0.52, w: 0.12 }); if (b.q > 0.6) for (let i = 0; i < 3; i++) b.spike({ phi: r() * TAU, r0: 0.05, idle: [84, 10, -520], kind: K.LEAF, len: 1.2, flutter: 0.4 }, { rad: (u) => 0.035 * (1 - 0.6 * u), rows: 26, segs: 6 }); };
const broad: Build = (b, r) => { for (let i = 0; i < 8; i++) { const L = r.range(1.3, 2.3), w = r.range(0.3, 0.52); b.petal({ phi: ((i + r() * 0.6) / 8) * TAU, r0: 0.06, idle: [r.range(58, 84), r.range(-80, -50), -40], kind: K.LEAF, len: L, flutter: 0.9, twist: r.range(-0.4, 0.4) }, { width: (u) => (u < 0.4 ? 0.025 + 0.02 * u : w * Math.pow(Math.sin(Math.PI * Math.pow((u - 0.4) / 0.6, 0.62)), 0.75) + 0.004), cup: 0.22, crease: 0.25, ruffle: 0.05, rows: 12, cols: 6, thick: 0.015 }); } };
const strap: Build = (b, r) => { for (let i = 0; i < 26; i++) b.petal({ phi: r() * TAU, r0: r() * 0.22, idle: [r.range(64, 88), r.range(-80, -20), r.range(-40, 0)], kind: K.LEAF, len: r.range(0.7, 1.5), flutter: 1.2 }, { width: pointedWidth(0.028, 0.3, 0.8), cup: 0.5, rows: 7, cols: 4, thick: 0.006 }); };
const wild = (n: number, h: number, rad: number): Build => (b, r) => {
  for (let i = 0; i < 9; i++) b.petal({ phi: r() * TAU, r0: r() * 0.35, idle: [r.range(35, 75), -60, 0], kind: K.LEAF, len: r.range(0.25, 0.5), flutter: 0.8 }, { width: pointedWidth(0.07, 0.4), cup: 0.3, rows: 5, cols: 4, thick: 0.01 });
  const m = b.q < 0.6 ? Math.ceil(n / 2) : n; for (let i = 0; i < m; i++) { const phi = r() * TAU, d = Math.sqrt(r()) * 0.55, H = h * r.range(0.6, 1.2), tl = r.range(-25, 35);
    b.spike({ phi, r0: d, idle: [90, 0, 0], kind: K.LEAF, len: H, flutter: 0.8 }, { rad: () => 0.009, rows: 3, segs: 4 }); const s = rad * r.range(0.8, 1.3), pts = 5;
    // small five-petalled floret, modelled in the plane of the part
    const p = { phi, r0: d, y0: H, idle: [tl, 0, 0] as [number, number, number], kind: K.OUTER, len: 1, flutter: 0.5 }; for (let k = 0; k < pts; k++) { const a = (k / pts) * TAU + i; (b as any).vert(0, 0, -s * 0.12, 0, 0, 1, p, 0.4, 0.1, 0); for (const [t, w, z] of [[0.62, -0.42, 0.14], [0.55, 0, 0.0], [0.62, 0.42, 0.14], [1, 0, 0.1]]) (b as any).vert((Math.cos(a) * t - Math.sin(a) * w) * s, (Math.sin(a) * t + Math.cos(a) * w) * s, z * s, -Math.cos(a) * 0.3, -Math.sin(a) * 0.3, 0.9, p, 0.4, 0.2 + t * 0.7, w * 1.6); const q = b.n - 5; b.idx.push(q, q + 2, q + 1, q, q + 3, q + 2, q + 1, q + 2, q + 4, q + 2, q + 3, q + 4); }
    b.spike({ ...p, y0: H - 0.01, idle: [90, 0, 0], kind: K.POLLEN, len: s * 0.5 }, { rad: (u) => s * 0.22 * (1 - u * u) + 0.001, rows: 3, segs: 5 }); }
};
const giantBloom: Build = (b, r) => { for (let i = 0; i < 6; i++) b.petal({ phi: ((i + r() * 0.5) / 6) * TAU, r0: 0.15, idle: [r.range(66, 84), r.range(-76, -44), -34], kind: K.LEAF, len: r.range(4.4, 6.8), flutter: 1, twist: r.range(-0.4, 0.4) }, { width: (u) => (u < 0.32 ? 0.09 : 0.95 * Math.pow(Math.sin(Math.PI * Math.pow((u - 0.32) / 0.68, 0.65)), 0.7) + 0.01), cup: 0.2, crease: 0.22, ruffle: 0.12, ruffleN: 4, serr: 0.1, serrN: 9, rows: 24, cols: 8, thick: 0.03 }); void petalWidth; };

export class Env {
  group = new THREE.Group(); private sc: Scatter[] = []; private frame = 0; grass: THREE.Mesh; sky: THREE.Mesh; grassU = { uCar: { value: new V3() }, uFade: { value: 30 } };
  constructor(world: World) {
    const g = this.group, W = world, r = rng(9), h = (x: number, z: number) => W.baseHeight(x, z);
    const free = (x: number, z: number, d: number) => Math.abs(x) < 500 && Math.abs(z) < 500 && W.roadDist(x, z) > d;
    // giants
    const bark = barkMat(), leaf = leafMat(); const trees = [11, 23, 37].map((s) => { const a = buildTree(s, 1), b = buildTree(s, 0.3); return new Scatter(g, [[a.trunk, bark], [a.leaves, leaf]], [[b.trunk, bark], [b.leaves, leaf]], 40, 110, 52, 230); });
    const placed: [number, number][] = []; const spaced = (x: number, z: number, d: number) => !placed.some((p) => (p[0] - x) ** 2 + (p[1] - z) ** 2 < d * d);
    for (let i = 0; i < 6200 && placed.length < 980; i++) { const x = r.range(-500, 420), z = r.range(-500, 500), b = W.biome(x, z), rd = W.roadDist(x, z); if (!free(x, z, 11.5) || W.blocked(x, z, -2) || r() > (b < 0.12 ? 1 : b < 0.4 ? 0.25 : 0.0) * (rd > 200 ? 0.35 : 1) || !spaced(x, z, rd < 40 ? 9 : 12.5)) continue; placed.push([x, z]); const s = r.range(1.05, 1.75); trees[Math.floor(r() * 3)].put(x, h(x, z) - 0.1, z, r() * 6.28, s, 0.05); W.addCollider(new Collider(x, z, 1.35 * s, 20)); }
    trees.forEach((t) => (t.tall = true)); this.sc.push(...trees);
    // understory
    const under = (f: Build, seed: number, leafC: string, n: number, where: (b: number, d: number) => number, size: [number, number], o: { near?: number; far?: number; caps?: [number, number]; fl?: [string, string, string]; min?: number; max?: number; shadow?: boolean }) => {
      const m = bendMaterial(pal(leafC, ...(o.fl ?? ["#ffffff", "#ffffff", "#888888"])), "ROSETTE"); const s = new Scatter(g, [[plant(seed, 1, f), m]], [[plant(seed, 0.34, f), m]], o.caps?.[0] ?? 160, o.caps?.[1] ?? 420, o.near ?? 26, o.far ?? 85, o.shadow ?? true);
      for (let i = 0; i < n; i++) { const q = W.track[Math.floor(r() * W.track.length)], sd = r() < 0.5 ? -1 : 1, d = lerp(o.min ?? 7.6, o.max ?? 52, Math.pow(r(), 1.7)), x = q.p.x + q.n.x * sd * d + r.range(-2, 2), z = q.p.z + q.n.z * sd * d + r.range(-2, 2), rd = W.roadDist(x, z); if (!free(x, z, o.min ?? 7.6) || r() > where(W.biome(x, z), rd) * (0.35 + 1.1 * smooth(0.35, 0.6, noise2(x * 0.07 + seed, z * 0.07)))) continue; s.put(x, h(x, z) - 0.05, z, r() * 6.28, r.range(size[0], size[1]), 0.18); } this.sc.push(s);
    };
    const F = (b: number) => (b < 0.3 ? 1 : 0), Mw = (b: number) => (b > 0.2 && b < 0.72 ? 1 : 0), A = (b: number) => (b > 0.55 ? 1 : 0);
    under(fern, 3, "#24521c", 8600, (b) => F(b), [0.7, 1.35], { min: 7.8 }); under(broad, 4, "#1d4a22", 5200, (b) => F(b), [0.7, 1.5], { min: 8.2 }); under(broad, 14, "#3c5a1e", 1500, (b) => Math.max(F(b) * 0.7, Mw(b) * 0.5), [0.5, 1], { min: 8 });
    under(giantBloom, 6, "#1f4a26", 900, (b) => F(b), [0.6, 1.2], { min: 12, max: 60, near: 45, far: 130, caps: [50, 110] });
    under(wild(12, 0.5, 0.11), 7, "#2c5a24", 2600, (b) => F(b), [0.8, 1.6], { fl: ["#1a2f9a", "#4a78f0", "#101c60"], far: 60, shadow: false }); under(wild(12, 0.5, 0.11), 8, "#3a5a24", 2600, (b) => F(b) * 0.8 + Mw(b), [0.8, 1.6], { fl: ["#b03a08", "#ff8a2a", "#701c04"], far: 60, shadow: false });
    under(wild(14, 0.8, 0.13), 9, "#5a6a2c", 2400, (b) => Mw(b), [0.8, 1.5], { fl: ["#a8307a", "#f59ac8", "#701048"], far: 70, shadow: false }); under(strap, 10, "#8a7a3a", 4200, (b) => Mw(b) + A(b) * 0.6, [0.7, 1.4], { min: 7.2, far: 80, shadow: false }); under(strap, 11, "#2f5a22", 3200, (b) => F(b), [0.6, 1.2], { min: 7.2, far: 70, shadow: false }); under(fern, 12, "#7a5a2c", 700, (b) => A(b) * 0.6, [0.4, 0.8], { min: 9 });
    // thorned arches straddling the undergrowth
    const arch: RopeSpec = { style: STYLE.ROOT, tipR: 0.06, baseR: 0.62, taper: 13, tipRound: 0.1, maxLen: 30, colors: ["#2c3f1f", "#43562a", "#0f170a", "#5a6a30"], thorns: { every: 0.6, len: 0.7, rad: 0.15, rows: 1, lean: 0.4, arc: [-0.35, 0.35], from: 1 }, step: 0.2, segs: 14 };
    const am = ropeMaterial(arch, "BAKED", { uStem: { value: new THREE.Vector2(8, 0) } }); [[7, 9, 9], [9, 6, 12], [5, 12, 7]].forEach(([a, H, d], k) => {
      const c = new THREE.CatmullRomCurve3([new V3(0, -1.5, 0), new V3(-a * 0.25, H * 0.6, 1), new V3(a * 0.4, H, 0), new V3(d, H * 0.55, -1.2), new V3(d * 0.92, H * 0.18, -0.5), new V3(d * 0.62, H * 0.24, 0.3), new V3(d * 0.66, H * 0.42, 0.2)]).getSpacedPoints(60), q = resample(c, 34); const s = new Scatter(g, [[bakeRope(arch, q.nodes, q.len, false, 1, new V3(0, 0, 1)), am]], [[bakeRope(arch, q.nodes, q.len, false, 0.45, new V3(0, 0, 1)), am]], 20, 30, 55, 170);
      for (let i = 0; i < 90; i++) { const t = W.track[Math.floor(r() * W.track.length)], sd = r() < 0.5 ? -1 : 1, dd = r.range(17, 40), x = t.p.x + t.n.x * sd * dd, z = t.p.z + t.n.z * sd * dd; if (W.biome(x, z) < 0.3 && free(x, z, 15) && !W.blocked(x, z, 2) && spaced(x, z, 5)) { placed.push([x, z]); const yaw = Math.atan2(t.n.z * sd, -t.n.x * sd) + r.range(-1.2, 1.2) + (k === 2 ? 2 : 0); s.put(x, h(x, z), z, yaw, r.range(0.65, 1)); W.addCollider(new Collider(x, z, 0.8, 6)); } } this.sc.push(s); });
    // rocks
    const rm = rockMat(); [1, 2, 3].forEach((k) => { const s = new Scatter(g, [[rockGeo(k, 12), rm]], [[rockGeo(k, 4), rm]], 60, 160, 40, 190);
      for (let i = 0; i < 520; i++) { const x = r.range(-480, 480), z = r.range(-480, 480), b = W.biome(x, z), rd = W.roadDist(x, z); if (W.blocked(x, z, -3) || rd < 9.5 || rd > 90 || r() > 0.4 + b * 0.5) continue; const sz = Math.pow(r(), 2.6) * (b > 0.5 ? 3.4 : 2) + 0.35; if (rd < 9 + sz * 1.2) continue; s.put(x, h(x, z) - sz * 0.12, z, r() * 6.28, sz, 0.4); if (sz > 0.8) W.addCollider(new Collider(x, z, sz * 0.8, sz)); } this.sc.push(s); });
    [5, 6, 7, 8].forEach((k) => { const s = new Scatter(g, [[mesaGeo(k), rm]], [[mesaGeo(k, true), rm]], 8, 24, 130, 1300); const m = { setMatrixAt: (_: number, M: THREE.Matrix4) => { const e = M.elements; s.items.push({ x: e[12], z: e[14], r: 1, m: M }); } }; let c = 0; for (let i = 0; i < 500 && c < 12; i++) { const x = r.range(100, 505), z = r.range(-505, 505), b = W.biome(x, z), R = r.range(16, 38); if (b < 0.6 || W.roadDist(x, z) < R * 1.75 + 16 || !spaced(x, z, R * 2)) continue; placed.push([x, z]); m.setMatrixAt(c++, new THREE.Matrix4().compose(new V3(x, h(x, z) - 3, z), new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), r() * 6.28), new V3(R, r.range(22, 62), R))); }
      for (let i = 0; i < 9; i++) { const a = r.range(-1.6, 1.6), d = r.range(620, 820); m.setMatrixAt(c++, new THREE.Matrix4().compose(new V3(Math.cos(a) * d, 0, Math.sin(a) * d), new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), r() * 6.28), new V3(r.range(60, 130), r.range(90, 190), r.range(60, 110)))); } this.sc.push(s); });
    this.grass = this.buildGrass(); g.add(this.grass); this.sky = this.buildSky();
  }
  private buildGrass() {
    const N = 156, SP = 0.42, r = rng(4), P: number[] = [], NN: number[] = [], T: number[] = [], I: number[] = [];
    for (let b = 0; b < 5; b++) { const ox = r.range(-0.34, 0.34), oz = r.range(-0.34, 0.34), a = r() * 6.28, hh = r.range(0.4, 1.25), ln = r.range(0.25, 0.85), base = P.length / 3; for (let i = 0; i <= 3; i++) { const u = i / 3; for (const s of i < 3 ? [-1, 1] : [0]) { const w = 0.017 * (1 - u * 0.75) * s; P.push(ox + Math.cos(a) * w - Math.sin(a) * u * u * ln, u * hh, oz + Math.sin(a) * w + Math.cos(a) * u * u * ln); NN.push(Math.sin(a) * 0.55 + Math.cos(a) * s * 0.3, 0.75, -Math.cos(a) * 0.55 + Math.sin(a) * s * 0.3); T.push(u, b / 6); } } for (let i = 0; i < 2; i++) { const k = base + i * 2; I.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); } I.push(base + 4, base + 5, base + 6); }
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(NN, 3)); g.setAttribute("aT", new THREE.Float32BufferAttribute(T, 2)); g.setIndex(I); const c = new Float32Array(N * N * 2); let k = 0;
    const cells: [number, number, number][] = []; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) cells.push([i - N / 2, j - N / 2, Math.hypot(i - N / 2, j - N / 2)]); cells.sort((a, b) => a[2] - b[2]); for (const q of cells) { c[k++] = q[0]; c[k++] = q[1]; } g.setAttribute("aCell", new THREE.InstancedBufferAttribute(c, 2)); g.instanceCount = Math.floor(N * N * 0.78);
    const m = patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), { key: "grass", uniforms: this.grassU, vPars: "attribute vec2 aT,aCell; uniform sampler2D uHeight,uMask; uniform vec3 uCar; uniform float uFade; varying vec4 vG;",
      vMain: `vec2 cell=aCell+floor(cameraPosition.xz/${SP}+.5); float h1=hash1(cell+.5), h2=hash1(cell*1.7+9.3); vec2 b=(cell+vec2(h1,h2)-.5)*${SP}; vec2 uv=(b+${HALF}.+.5)/${SIZE}.; vec4 m=texture2D(uMask,uv); float y=texture2D(uHeight,uv).r;
        float bio=m.g, d=distance(b,cameraPosition.xz); float road=smoothstep(.30,.52,m.r+(h1-.5)*.12); float patch_=smoothstep(.34,.56,m.a+(h2-.5)*.25); float dens=mix(.35+.65*patch_,mix(1.,.55*smoothstep(.56,.72,m.a),smoothstep(.55,.85,bio)),smoothstep(.12,.4,bio)); float s=(1.-road)*step(h2*.98,dens)*smoothstep(uFade,uFade*.72,d);
        float hh=mix(.55,.85,smoothstep(.2,.5,bio))*(.55+.8*h1)*s; float a=h1*6.283; P.xz=mat2(cos(a),sin(a),-sin(a),cos(a))*P.xz; N.xz=mat2(cos(a),sin(a),-sin(a),cos(a))*N.xz; vec2 w=windAt(b,uTime,h2); vec2 cd=b-uCar.xz; float pr=smoothstep(2.4,.9,length(cd))*step(abs(uCar.y-y),2.); float bend=aT.x*aT.x; P.y*=hh*(1.-.75*pr); P.xz=P.xz*(.6+.5*step(.01,s))*s+w*bend*.26*hh+normalize(cd+1e-3)*pr*bend*.5; P+=vec3(b.x,y-.03,b.y); vG=vec4(aT.x,h2,bio,h1);`,
      fPars: "varying vec4 vG;", fMain: `vec3 f=mix(vec3(.035,.085,.014),vec3(.115,.19,.03),vG.w), d=mix(vec3(.17,.135,.035),vec3(.36,.27,.10),vG.w); alb=mix(f,d,smoothstep(.18,.5,vG.z+(vG.y-.5)*.12))*mix(mix(.30,.6,smoothstep(.2,.5,vG.z)),1.15,vG.x); rough=.6; sss=alb*vec3(1.2,1.3,.5)*1.3*vG.x; ao=mix(.4,1.,vG.x);` });
    const q = new THREE.Mesh(g, m); q.frustumCulled = false; q.receiveShadow = true; return q;
  }
  private buildSky() {
    const m = new THREE.ShaderMaterial({ uniforms: { ...G, uBio: { value: 0 } }, side: THREE.BackSide, depthWrite: false, vertexShader: "varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.); gl_Position=p.xyww; }",
      fragmentShader: `uniform sampler2D uNoise; uniform vec3 uSunDir,uFogCol,uFogSun,uSunCol; uniform float uTime,uBio; varying vec3 vD; void main(){ vec3 d=normalize(vD); float y=max(d.y,0.); float s=max(dot(d,uSunDir),0.); vec3 hz=mix(uFogCol,uFogSun,clamp(pow(s,5.)*.75+pow(s,24.)*.4,0.,1.)); vec3 zn=mix(vec3(.10,.23,.24),vec3(.10,.16,.20),uBio); vec3 c=mix(hz,zn,smoothstep(0.,.55,y)); vec2 p=d.xz/(y+.13); float n=texture2D(uNoise,p*.035+uTime*.0006).r*.6+texture2D(uNoise,p*.11-uTime*.0009).r*.28+texture2D(uNoise,p*.4).r*.12; float cl=smoothstep(.44,.72,n)*smoothstep(.015,.2,y); float lit=smoothstep(.75,.40,n); vec3 cc=mix(mix(vec3(.13,.16,.18),vec3(.17,.15,.16),uBio),mix(vec3(.55,.62,.56),vec3(.85,.58,.42),uBio),lit*(.35+.65*pow(s,2.))+pow(s,10.)*.4); c=mix(c,cc,cl*.85); c+=uSunCol*(pow(s,900.)*28.+pow(s,60.)*1.2+pow(s,9.)*.22)*(1.-cl*.65); gl_FragColor=vec4(c,1.); }` });
    const s = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), m); s.frustumCulled = false; s.renderOrder = -10; return s;
  }
  clear: Vec3 | null = null;
  update(cam: Vec3, look: Vec3, quality: number) { this.frame++; for (const s of this.sc) s.clear = this.clear; for (const s of this.sc) s.update(cam, look, this.frame, quality); const g = this.grass.geometry as THREE.InstancedBufferGeometry; g.instanceCount = Math.floor(156 * 156 * 0.78 * (0.2 + 0.8 * quality)); this.grassU.uFade.value = 33 * Math.sqrt(0.2 + 0.8 * quality); }
  prime(cam: Vec3, look: Vec3) { for (const s of this.sc) for (let i = 0; i < 6; i++) s.update(cam, look, i, 1); }
}
void FOG_GLSL;
