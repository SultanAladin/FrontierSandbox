import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { clamp, noise3, smooth } from "./util";
import { COMMON, SHADOW } from "./shaders";

/* ---------------- geometry helpers ---------------- */
type RGB = [number, number, number];

function paint(g: THREE.BufferGeometry, color: RGB | ((x: number, y: number, z: number) => RGB), rough: number, metal = 0, jaw = 0) {
  const geo = g.index ? g.toNonIndexed() : g;
  geo.deleteAttribute("uv");
  const p = geo.attributes.position;
  const c = new Float32Array(p.count * 3), m = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    c.set(typeof color === "function" ? color(p.getX(i), p.getY(i), p.getZ(i)) : color, i * 3);
    m.set([rough, metal, jaw], i * 3);
  }
  geo.setAttribute("color", new THREE.BufferAttribute(c, 3));
  geo.setAttribute("mat", new THREE.BufferAttribute(m, 3));
  return geo;
}

/** Loft closed rings of equal length into a surface. */
function loft(rings: number[][][]) {
  const n = rings[0].length;
  const pos: number[] = [];
  for (const r of rings) for (const p of r) pos.push(p[0], p[1], p[2]);
  const idx: number[] = [];
  for (let i = 0; i < rings.length - 1; i++)
    for (let j = 0; j < n; j++) {
      const a = i * n + j, b = i * n + ((j + 1) % n), c = a + n, d = b + n;
      idx.push(a, b, c, b, d, c);
    }
  for (const [ri, flip] of [[0, true], [rings.length - 1, false]] as [number, boolean][]) {
    const c = pos.length / 3;
    const m = [0, 0, 0];
    rings[ri].forEach((p) => p.forEach((v, k) => (m[k] += v / n)));
    pos.push(...m);
    for (let j = 0; j < n; j++) {
      const a = ri * n + j, b = ri * n + ((j + 1) % n);
      if (flip) idx.push(c, b, a);
      else idx.push(c, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function capsule(a: number[], b: number[], r: number, color: RGB, rough: number) {
  const va = new THREE.Vector3(...(a as [number, number, number]));
  const vb = new THREE.Vector3(...(b as [number, number, number]));
  const d = vb.clone().sub(va);
  const g = new THREE.CapsuleGeometry(r, d.length(), 4, 10);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
  g.translate((va.x + vb.x) / 2, (va.y + vb.y) / 2, (va.z + vb.z) / 2);
  return paint(g, color, rough);
}

/* ---------------- racing watercraft + rider ---------------- */
export function vehicleGeometry(body: RGB, accent: RGB) {
  const white: RGB = [0.72, 0.74, 0.76], black: RGB = [0.012, 0.013, 0.016], grey: RGB = [0.09, 0.095, 0.1];
  const rings: number[][][] = [];
  const N = 28;
  for (let i = 0; i <= N; i++) {
    const t = i / N, z = -1.65 + t * 3.45;
    const taper = Math.pow(smooth(0.45, 1.02, t), 1.7);
    const b = 0.62 * (1 - taper * 0.96) * (0.9 + 0.1 * smooth(0, 0.2, t));
    const keel = -0.36 + Math.pow(smooth(0.55, 1, t), 2) * 0.42;
    const deck = 0.14 + 0.13 * Math.sin(smooth(0.35, 1, t) * Math.PI) - smooth(0.85, 1, t) * 0.05;
    const half = [
      [0, keel], [b * 0.45, keel + 0.06], [b * 0.86, keel + 0.15], [b * 0.98, keel + 0.18],
      [b, 0.02], [b * 1.03, 0.08], [b * 0.9, 0.12], [b * 0.62, deck - 0.02], [b * 0.28, deck + 0.05], [0, deck + 0.07],
    ];
    const ring = half.map(([x, y]) => [x, y, z]);
    for (let k = half.length - 2; k >= 1; k--) ring.push([-half[k][0], half[k][1], z]);
    rings.push(ring);
  }
  const hull = paint(loft(rings), (x, y, z) => {
    if (y < -0.12) return white;
    if (y > 0.035 && y < 0.11 && Math.abs(x) > 0.2) return black;
    if (y > 0.11 && Math.abs(x) < 0.17 + Math.max(0, z) * 0.02 && z > 0.55) return accent;
    if (y > -0.05 && y < 0.04 && z < 0.9 - x * x) return accent;
    return body;
  }, 0.16, 0.25);
  const parts = [hull];
  const seat: number[][][] = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12, z = -1.4 + t * 1.55;
    const w = 0.2 * (0.75 + 0.25 * Math.sin(t * Math.PI));
    const h = 0.4 + 0.07 * smooth(0.55, 1, t) - 0.05 * smooth(0.2, 0, t);
    seat.push([[-w, 0.1, z], [w, 0.1, z], [w * 0.95, h - 0.07, z], [w * 0.55, h, z], [-w * 0.55, h, z], [-w * 0.95, h - 0.07, z]]);
  }
  parts.push(paint(loft(seat), black, 0.55));
  const cowl: number[][][] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8, z = 0.15 + t * 0.8;
    const w = 0.3 * (1 - t * 0.65), h = 0.62 - t * t * 0.36;
    cowl.push([[-w, 0.12, z], [w, 0.12, z], [w * 0.8, h * 0.82, z], [w * 0.3, h, z], [-w * 0.3, h, z], [-w * 0.8, h * 0.82, z]]);
  }
  parts.push(paint(loft(cowl), (x) => (Math.abs(x) < 0.09 ? accent : body), 0.14, 0.3));
  const screen = new THREE.SphereGeometry(0.22, 16, 6, Math.PI * 0.2, Math.PI * 0.6, Math.PI * 0.2, Math.PI * 0.3);
  screen.scale(1, 0.9, 0.8).translate(0, 0.5, 0.24);
  parts.push(paint(screen, [0.02, 0.05, 0.07], 0.03, 0.6));
  parts.push(capsule([0, 0.45, 0.28], [0, 0.78, 0.14], 0.055, grey, 0.4));
  parts.push(capsule([-0.36, 0.8, 0.12], [0.36, 0.8, 0.12], 0.028, grey, 0.3));
  for (const s of [-1, 1]) {
    parts.push(capsule([s * 0.27, 0.8, 0.12], [s * 0.38, 0.8, 0.12], 0.042, black, 0.7));
    parts.push(capsule([s * 0.57, -0.14, -1.45], [s * 0.57, -0.12, -0.45], 0.075, grey, 0.45));
  }
  const nozzle = new THREE.CylinderGeometry(0.1, 0.13, 0.28, 14).rotateX(Math.PI / 2).translate(0, -0.2, -1.74);
  parts.push(paint(nozzle, grey, 0.25, 0.9));
  const boat = mergeGeometries(parts)!;

  const suit: RGB = [0.02, 0.024, 0.032];
  const rp: THREE.BufferGeometry[] = [];
  const hip = [0, 0.6, -0.52], chest = [0, 1.08, -0.2];
  rp.push(capsule(hip, chest, 0.17, suit, 0.5));
  rp.push(capsule([0, 0.82, -0.38], [0, 1.05, -0.22], 0.19, accent, 0.6));
  for (const s of [-1, 1]) {
    const knee = [s * 0.29, 0.55, 0.0], foot = [s * 0.37, 0.19, -0.2], sh = [s * 0.23, 1.1, -0.18], el = [s * 0.36, 0.9, -0.05], hand = [s * 0.31, 0.8, 0.11];
    rp.push(capsule([s * 0.11, 0.6, -0.5], knee, 0.092, suit, 0.5));
    rp.push(capsule(knee, foot, 0.072, suit, 0.5));
    rp.push(capsule(foot, [s * 0.37, 0.18, -0.03], 0.065, black, 0.7));
    rp.push(capsule(sh, el, 0.066, accent, 0.55));
    rp.push(capsule(el, hand, 0.052, suit, 0.5));
    rp.push(capsule(hand, [s * 0.31, 0.8, 0.13], 0.046, black, 0.6));
  }
  rp.push(paint(new THREE.SphereGeometry(0.165, 20, 14).scale(1, 1, 1.12).translate(0, 1.36, -0.08), (_x, y) => (y > 1.45 ? accent : body), 0.12, 0.2));
  rp.push(paint(new THREE.SphereGeometry(0.14, 18, 8, Math.PI * 0.18, Math.PI * 0.64, Math.PI * 0.32, Math.PI * 0.3).scale(1.04, 1, 1.12).translate(0, 1.36, -0.045), [0.01, 0.02, 0.03], 0.02, 0.8));
  return { boat, rider: mergeGeometries(rp)! };
}

const LIT_VERT = /* glsl */ `
in vec3 color; in vec3 mat;
out vec3 vW; out vec3 vN; out vec3 vC; out vec3 vM; out vec3 vL;
uniform float uMirror;
void main(){
  vec4 w = modelMatrix*vec4(position,1.0);
  vN = normalize(mat3(modelMatrix)*normal); vN.y *= uMirror;
  gl_Position = projectionMatrix*viewMatrix*w;
  w.y *= uMirror;
  vW = w.xyz; vC = color; vM = mat; vL = position;
}`;

const SHARK_VERT = /* glsl */ `
in vec3 color; in vec3 mat;
out vec3 vW; out vec3 vN; out vec3 vC; out vec3 vM; out vec3 vL;
uniform float uMirror, uPhase, uOpen, uAmp;
void main(){
  vec3 p = position, n = normal;
  if(mat.z > 0.5){
    float a = uOpen*0.62;
    vec2 h = vec2(-0.028, 0.29);
    vec2 r = p.yz - h; float c = cos(a), s = sin(a);
    p.yz = h + vec2(r.x*c - r.y*s, r.x*s + r.y*c);
    n.yz = vec2(n.y*c - n.z*s, n.y*s + n.z*c);
  }
  float k = 1.0 - smoothstep(-0.5, 0.34, p.z);
  float arg = p.z*6.5 + uPhase;
  float off = sin(arg)*uAmp*(k*k + 0.035);
  float d = cos(arg)*6.5*uAmp*(k*k + 0.035);
  p.x += off;
  n = normalize(vec3(n.x, n.y, n.z - d*n.x));
  vec4 w = modelMatrix*vec4(p,1.0);
  vN = normalize(mat3(modelMatrix)*n); vN.y *= uMirror;
  gl_Position = projectionMatrix*viewMatrix*w;
  w.y *= uMirror;
  vW = w.xyz; vC = color; vM = mat; vL = position;
}`;

const LIT_FRAG = /* glsl */ `
precision highp float;
precision highp sampler3D;
in vec3 vW; in vec3 vN; in vec3 vC; in vec3 vM; in vec3 vL;
out vec4 outColor;
uniform float uMirror, uTime, uSkin, uFlash;
${COMMON}
${SHADOW}
void main(){
  if(uMirror < 0.0 && vW.y < 0.0) discard;
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam-vW);
  if(dot(N,V) < 0.0 && uSkin < 0.5) N = -N;
  vec3 alb = vC;
  float rough = vM.x, metal = vM.y;
  if(uSkin > 0.5){
    // mottled hide, gill slits, scars
    vec3 q = vL*60.0;
    alb *= 0.72 + 0.56*fbm3(q*0.55);
    alb *= 0.9 + 0.2*nz(q*3.0);
    float gill = smoothstep(0.18,0.19,vL.z)*(1.0-smoothstep(0.262,0.27,vL.z))*(1.0-smoothstep(0.02,0.045,abs(vL.y+0.01)))*step(0.04,abs(vL.x));
    alb *= 1.0 - gill*0.75*smoothstep(0.6,0.9,sin((vL.z + vL.y*0.25)*420.0)*0.5+0.5);
    float scar = smoothstep(0.02,0.0,abs(nz(vec3(vL.z*55.0, vL.y*200.0, vL.x*30.0))-0.5))*smoothstep(0.62,0.75,nz(vL*23.0));
    alb = mix(alb, vec3(0.35,0.36,0.37), scar*0.6);
    N = normalize(N + (vec3(nz(q*2.0), nz(q*2.0+11.0), nz(q*2.0+23.0))-0.5)*0.22);
    if(!gl_FrontFacing) alb *= 0.6;
  }
  float sh = sunShadow(vW + N*0.12);
  float ndl = max(dot(N,uSunDir),0.0);
  vec3 amb = mix(vec3(0.10,0.17,0.19), vec3(0.45,0.58,0.82), N.y*0.5+0.5);
  vec3 col = alb*(1.0-metal*0.6)*(SUN_COL*ndl*sh*0.55 + amb);
  vec3 R = reflect(-V,N); vec3 H = normalize(V+uSunDir);
  float F = 0.04 + 0.96*pow(clamp(1.0-dot(N,V),0.0,1.0),5.0);
  vec3 env = texture(uSkyCube, R).rgb;
  col += env*mix(vec3(F), alb*2.0+0.05, metal)*(1.0-rough)*(1.0-rough);
  float pw = mix(600.0, 8.0, sqrt(rough));
  col += SUN_COL*pow(max(dot(N,H),0.0), pw)*(pw+8.0)/110.0*(0.05+metal*0.5)*sh*step(0.0,ndl);
  col += vec3(0.5,0.1,0.08)*uFlash;
  if(vW.y < 0.0) col *= mix(vec3(1.0), exp(vW.y*vec3(0.22,0.07,0.055)), 1.0);
  col = skyFog(col, vW);
  outColor = vec4(col,1.0);
}`;

export function litMaterial(shared: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: LIT_VERT, fragmentShader: LIT_FRAG, side: THREE.DoubleSide,
    uniforms: { ...shared, uSkin: { value: 0 }, uFlash: { value: 0 } },
  });
}
export function sharkMaterial(shared: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: SHARK_VERT, fragmentShader: LIT_FRAG, side: THREE.DoubleSide,
    uniforms: { ...shared, uSkin: { value: 1 }, uFlash: { value: 0 }, uPhase: { value: 0 }, uOpen: { value: 0 }, uAmp: { value: 0.05 } },
  });
}

/* ---------------- great white, unit length (nose +z) ---------------- */
const TOP: [number, number][] = [[-0.43, 0.014], [-0.36, 0.022], [-0.24, 0.047], [-0.1, 0.082], [0.06, 0.104], [0.18, 0.098], [0.29, 0.075], [0.39, 0.047], [0.46, 0.02], [0.5, 0.002]];
const BOT: [number, number][] = [[-0.43, -0.012], [-0.36, -0.018], [-0.24, -0.038], [-0.1, -0.074], [0.06, -0.098], [0.18, -0.09], [0.27, -0.06], [0.31, -0.028], [0.4, -0.012], [0.46, -0.007], [0.5, -0.002]];
function curve(tab: [number, number][], z: number) {
  if (z <= tab[0][0]) return tab[0][1];
  for (let i = 1; i < tab.length; i++)
    if (z <= tab[i][0]) {
      const p0 = tab[Math.max(0, i - 2)], p1 = tab[i - 1], p2 = tab[i], p3 = tab[Math.min(tab.length - 1, i + 1)];
      const t = (z - p1[0]) / (p2[0] - p1[0]);
      const m1 = ((p2[1] - p0[1]) / (p2[0] - p0[0] || 1)) * (p2[0] - p1[0]);
      const m2 = ((p3[1] - p1[1]) / (p3[0] - p1[0] || 1)) * (p2[0] - p1[0]);
      const t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * p1[1] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[1] + (t3 - t2) * m2;
    }
  return tab[tab.length - 1][1];
}

const back: RGB = [0.052, 0.068, 0.082], belly: RGB = [0.62, 0.63, 0.61];
function hide(x: number, y: number, z: number): RGB {
  const line = -0.012 + (noise3(z * 38, x * 20, 1.5) - 0.5) * 0.04 + smooth(0.2, 0.45, z) * 0.012 - smooth(-0.2, -0.45, z) * 0.0;
  const t = smooth(-0.006, 0.006, y - line);
  return [belly[0] + (back[0] - belly[0]) * t, belly[1] + (back[1] - belly[1]) * t, belly[2] + (back[2] - belly[2]) * t];
}

/** Thin tapered fin from a planform: stations of [leading point, trailing point, thickness]. */
function fin(stations: { le: number[]; te: number[]; th: number; n: number[] }[], color: (u: number, s: number) => RGB) {
  const rings = stations.map((s) => {
    const ring: number[][] = [];
    const K = 8;
    for (let side = 0; side < 2; side++)
      for (let i = side; i <= K - side; i++) {
        const u = side === 0 ? i / K : 1 - i / K;
        const t = Math.sin(Math.pow(u, 0.6) * Math.PI) * s.th * (side === 0 ? 1 : -1);
        ring.push([0, 1, 2].map((a) => s.le[a] + (s.te[a] - s.le[a]) * u + s.n[a] * t));
      }
    return ring;
  });
  const g = loft(rings).toNonIndexed();
  g.computeVertexNormals();
  const p = g.attributes.position;
  const span = stations.length - 1;
  const c = new Float32Array(p.count * 3), m = new Float32Array(p.count * 3);
  const root = stations[0].le, tip = stations[span].le;
  const d = [tip[0] - root[0], tip[1] - root[1], tip[2] - root[2]];
  const dl = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  for (let i = 0; i < p.count; i++) {
    const s = clamp(((p.getX(i) - root[0]) * d[0] + (p.getY(i) - root[1]) * d[1] + (p.getZ(i) - root[2]) * d[2]) / dl, 0, 1);
    c.set(color(p.getY(i), s), i * 3);
    m.set([0.32, 0, 0], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(c, 3));
  g.setAttribute("mat", new THREE.BufferAttribute(m, 3));
  return g;
}

export function sharkGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  const rings: number[][][] = [];
  const NS = 72, NR = 36;
  for (let i = 0; i <= NS; i++) {
    const z = -0.43 + (i / NS) * 0.93;
    const top = curve(TOP, z), bot = curve(BOT, z);
    const cy = (top + bot) / 2, hy = Math.max((top - bot) / 2, 0.001);
    const w = Math.max(curve(TOP, z), 0.001) * (z > 0.2 ? 0.92 : 0.82) + (z < -0.3 ? 0.006 : 0);
    const ring: number[][] = [];
    for (let j = 0; j < NR; j++) {
      const a = (j / NR) * Math.PI * 2;
      const c = Math.cos(a), s = Math.sin(a);
      ring.push([Math.sign(c) * Math.pow(Math.abs(c), 0.9) * w, cy + s * hy, z]);
    }
    rings.push(ring);
  }
  parts.push(paint(loft(rings), hide, 0.3));

  const darkTip = (s: number): RGB => (s > 0.82 ? [0.018, 0.022, 0.028] : back);
  const X = [1, 0, 0], Y = [0, 1, 0];
  // first dorsal
  parts.push(fin([
    { le: [0, 0.085, 0.1], te: [0, 0.075, -0.055], th: 0.011, n: X },
    { le: [0, 0.135, 0.058], te: [0, 0.122, -0.047], th: 0.008, n: X },
    { le: [0, 0.18, 0.012], te: [0, 0.166, -0.052], th: 0.005, n: X },
    { le: [0, 0.213, -0.035], te: [0, 0.205, -0.064], th: 0.002, n: X },
    { le: [0, 0.222, -0.056], te: [0, 0.221, -0.063], th: 0.0004, n: X },
  ], (_y, s) => darkTip(s)));
  for (const side of [-1, 1]) {
    parts.push(fin([
      { le: [side * 0.06, -0.045, 0.17], te: [side * 0.06, -0.055, 0.075], th: 0.01, n: Y },
      { le: [side * 0.135, -0.085, 0.11], te: [side * 0.11, -0.085, 0.045], th: 0.007, n: Y },
      { le: [side * 0.21, -0.118, 0.035], te: [side * 0.185, -0.118, 0.0], th: 0.004, n: Y },
      { le: [side * 0.262, -0.138, -0.035], te: [side * 0.258, -0.138, -0.042], th: 0.0005, n: Y },
    ], (_y, s) => (s > 0.8 ? [0.02, 0.025, 0.03] : back)));
    parts.push(fin([
      { le: [side * 0.035, -0.058, -0.13], te: [side * 0.035, -0.058, -0.19], th: 0.005, n: Y },
      { le: [side * 0.085, -0.095, -0.19], te: [side * 0.08, -0.095, -0.21], th: 0.001, n: Y },
    ], () => back));
  }
  parts.push(fin([
    { le: [0, 0.04, -0.27], te: [0, 0.033, -0.31], th: 0.004, n: X },
    { le: [0, 0.072, -0.312], te: [0, 0.068, -0.325], th: 0.001, n: X },
  ], () => back));
  parts.push(fin([
    { le: [0, -0.03, -0.29], te: [0, -0.024, -0.33], th: 0.004, n: X },
    { le: [0, -0.062, -0.332], te: [0, -0.06, -0.345], th: 0.001, n: X },
  ], () => back));
  // crescent caudal fin
  parts.push(fin([
    { le: [0, 0.012, -0.405], te: [0, 0.0, -0.455], th: 0.009, n: X },
    { le: [0, 0.075, -0.45], te: [0, 0.052, -0.485], th: 0.006, n: X },
    { le: [0, 0.14, -0.505], te: [0, 0.12, -0.528], th: 0.003, n: X },
    { le: [0, 0.198, -0.57], te: [0, 0.196, -0.575], th: 0.0004, n: X },
  ], () => back));
  parts.push(fin([
    { le: [0, -0.012, -0.405], te: [0, 0.0, -0.455], th: 0.009, n: X },
    { le: [0, -0.065, -0.45], te: [0, -0.045, -0.482], th: 0.005, n: X },
    { le: [0, -0.14, -0.515], te: [0, -0.135, -0.522], th: 0.0004, n: X },
  ], () => back));

  // mouth cavity, hinged lower jaw, teeth
  const gum: RGB = [0.19, 0.025, 0.028], tooth: RGB = [0.82, 0.8, 0.7];
  parts.push(paint(new THREE.SphereGeometry(1, 18, 12).scale(0.04, 0.025, 0.09).translate(0, -0.022, 0.335), gum, 0.35));
  const jaw: number[][][] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14, z = 0.27 + t * 0.17;
    const w = 0.062 * (1 - t * t * 0.82), d = 0.043 * (1 - t * t * 0.8);
    const ring: number[][] = [];
    for (let j = 0; j < 20; j++) {
      const a = (j / 20) * Math.PI * 2, s = Math.sin(a);
      ring.push([Math.cos(a) * w, -0.033 + (s > 0 ? s * 0.004 : s * d), z]);
    }
    jaw.push(ring);
  }
  parts.push(paint(loft(jaw), (_x, y) => (y > -0.031 ? gum : belly), 0.3, 0, 1));
  for (let i = 0; i < 30; i++) {
    const u = i / 29, a = (u - 0.5) * Math.PI;
    for (const lower of [false, true]) {
      const x = Math.sin(a) * (lower ? 0.043 : 0.05);
      const z = 0.325 + Math.cos(a) * (lower ? 0.1 : 0.115);
      const h = 0.012 + 0.008 * Math.cos(a) + (i % 2) * 0.002;
      const c = new THREE.ConeGeometry(0.0046, h, 4);
      if (!lower) c.rotateX(Math.PI);
      c.translate(x, lower ? -0.03 + h / 2 : -0.012 - h / 2 - Math.pow(Math.cos(a), 4) * 0.002, z);
      parts.push(paint(c, tooth, 0.25, 0, lower ? 1 : 0));
    }
  }
  for (const s of [-1, 1]) {
    parts.push(paint(new THREE.SphereGeometry(0.011, 12, 10).translate(s * 0.051, 0.012, 0.386), [0.004, 0.004, 0.006], 0.03, 0.4));
    parts.push(paint(new THREE.SphereGeometry(0.0035, 8, 6).translate(s * 0.022, 0.001, 0.462), [0.01, 0.012, 0.015], 0.5));
  }
  return mergeGeometries(parts)!;
}
