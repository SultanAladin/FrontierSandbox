import * as THREE from "three";
import { noise3, rng, clamp, lerp, smooth } from "./util";
import { COMMON, SHADOW } from "./shaders";

type SDF = (x: number, y: number, z: number) => number;

const smin = (a: number, b: number, k: number) => {
  const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
  return lerp(b, a, h) - k * h * (1 - h);
};

/** Geological detail: blocky fractures, vertical erosion gullies, strata ledges and a wave-cut notch. */
function rockDetail(x: number, y: number, z: number, o: number) {
  const big = (noise3(x * 0.075 + o, y * 0.05, z * 0.075) - 0.5) * 8.5;
  const col = (Math.abs(noise3(x * 0.19, y * 0.035 + o, z * 0.19) - 0.5) - 0.17) * 6.5;
  const med = (noise3(x * 0.27, y * 0.33, z * 0.27 + o) - 0.5) * 2.6;
  const yy = y + noise3(x * 0.05 + 9, o, z * 0.05) * 5;
  const s = yy * 0.29;
  const fr = s - Math.floor(s);
  const hard = noise3(Math.floor(s) * 7.31, o, 2.5);
  const strata = (smooth(0, 0.18, fr) - smooth(0.75, 1, fr)) * (hard - 0.5) * -2.6;
  const fine = (noise3(x * 0.8, y * 1.1, z * 0.8) - 0.5) * 0.7;
  const notch = Math.max(0, 1 - Math.abs(y - 0.8) / 2.2) * 1.5;
  return big + col + med + strata + fine + notch;
}

function stackSDF(R: number, H: number, o: number): SDF {
  return (x, y, z) => {
    const t = clamp(y / H, 0, 1);
    const lean = (noise3(o, y * 0.06, 0) - 0.5) * R * 0.7;
    const rad = R * (1.12 - 0.55 * t + 0.22 * (noise3(o + 3, y * 0.13, 1) - 0.5) * 2) + Math.max(0, 3 - y) * 0.35;
    let d = Math.hypot(x - lean, z) - rad;
    d = Math.max(d, y - H - (noise3(x * 0.18, o, z * 0.18) - 0.5) * 7);
    d = Math.max(d, -9 - y);
    return d + rockDetail(x, y, z, o) * 0.82;
  };
}

/** Long headland: half length along z, half depth along x. */
function cliffSDF(hd: number, hl: number, H: number, o: number): SDF {
  return (x, y, z) => {
    const t = clamp(y / H, 0, 1);
    const wob = (noise3(z * 0.055 + o, 0.5, o) - 0.5) * hd * 0.9;
    const qx = Math.abs(x - wob * 0.6) - hd * (1.05 - 0.4 * t * t);
    const qz = Math.abs(z) - hl * (1 - 0.28 * t);
    const r = 7;
    let d = Math.hypot(Math.max(qx + r, 0), Math.max(qz + r, 0)) + Math.min(Math.max(qx + r, qz + r), 0) - r;
    const top = H * (0.68 + 0.55 * noise3(z * 0.045 + o, x * 0.045, 4));
    d = -smin(-d, -(y - top), 5);
    d = Math.max(d, -9 - y);
    return d + rockDetail(x, y, z, o);
  };
}

/** Natural arch: two buttresses and a thick eroded span. Opening runs along z. */
function archSDF(half: number, rise: number, thick: number, o: number): SDF {
  const left = stackSDF(thick * 1.45, rise * 1.05, o + 11);
  const right = stackSDF(thick * 1.25, rise * 0.9, o + 23);
  return (x, y, z) => {
    // elliptical span
    const sx = x / (half + thick * 0.5), sy = y / rise;
    const l = Math.hypot(sx, sy);
    const ang = Math.atan2(sy, sx);
    const ring = (l - 1) * Math.min(half, rise) * (1 + 0.25 * Math.abs(Math.cos(ang)));
    const tk = thick * (0.62 + 0.5 * noise3(ang * 2.2 + o, 0.3, o) + 0.35 * Math.abs(Math.cos(ang)));
    let d = Math.hypot(ring, z * 0.82 + (noise3(x * 0.07, y * 0.07, o) - 0.5) * 5) - tk;
    d = Math.max(d, -y - 4);
    d = smin(d, left(x + half + thick, y, z), 5) ;
    d = smin(d, right(x - half - thick, y, z), 5);
    return d + rockDetail(x, y, z, o) * 0.4;
  };
}

/* ---------------- surface nets mesher ---------------- */
function mesh(sdf: SDF, min: number[], max: number[], cell: number) {
  const nx = Math.ceil((max[0] - min[0]) / cell) + 1;
  const ny = Math.ceil((max[1] - min[1]) / cell) + 1;
  const nz = Math.ceil((max[2] - min[2]) / cell) + 1;
  const val = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) val[(k * ny + j) * nx + i] = sdf(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell);
  const vid = new Int32Array(nx * ny * nz).fill(-1);
  const pos: number[] = [];
  const corner = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, nx * ny + nx, nx * ny + nx + 1];
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const b = (k * ny + j) * nx + i;
        let mask = 0;
        for (let c = 0; c < 8; c++) if (val[b + corner[c]] < 0) mask |= 1 << c;
        if (mask === 0 || mask === 255) continue;
        let x = 0, y = 0, z = 0, n = 0;
        for (const [a, c] of edges) {
          if (((mask >> a) & 1) === ((mask >> c) & 1)) continue;
          const va = val[b + corner[a]], vc = val[b + corner[c]], t = va / (va - vc);
          x += (a & 1) + ((c & 1) - (a & 1)) * t;
          y += ((a >> 1) & 1) + (((c >> 1) & 1) - ((a >> 1) & 1)) * t;
          z += ((a >> 2) & 1) + (((c >> 2) & 1) - ((a >> 2) & 1)) * t;
          n++;
        }
        vid[b] = pos.length / 3;
        pos.push(min[0] + (i + x / n) * cell, min[1] + (j + y / n) * cell, min[2] + (k + z / n) * cell);
      }
  const idx: number[] = [];
  const stride = [1, nx, nx * ny];
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const b = (k * ny + j) * nx + i;
        for (let a = 0; a < 3; a++) {
          const in0 = val[b] < 0, in1 = val[b + stride[a]] < 0;
          if (in0 === in1) continue;
          const u = stride[(a + 1) % 3], v = stride[(a + 2) % 3];
          const q = [vid[b - u - v], vid[b - v], vid[b], vid[b - u]];
          if (q.some((i2) => i2 < 0)) continue;
          if (in0) idx.push(q[0], q[1], q[2], q[0], q[2], q[3]);
          else idx.push(q[0], q[2], q[1], q[0], q[3], q[2]);
        }
      }
  return { pos, idx };
}

export interface Variant {
  geo: THREE.BufferGeometry;
  sdf: SDF;
  radius: number;
  /** waterline surface points (x,z,nx,nz) used for surf spray and foam */
  shore: Float32Array;
}

function buildVariant(sdf: SDF, ex: number, ey: number, ez: number, cell: number, seed: number): Variant {
  const { pos, idx } = mesh(sdf, [-ex, -8, -ez], [ex, ey, ez], cell);
  const n = pos.length / 3;
  const nor = new Float32Array(n * 3);
  const info = new Float32Array(n * 2); // ambient occlusion, vegetation
  const e = cell * 0.6;
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    let gx = sdf(x + e, y, z) - sdf(x - e, y, z);
    let gy = sdf(x, y + e, z) - sdf(x, y - e, z);
    let gz = sdf(x, y, z + e) - sdf(x, y, z - e);
    const l = Math.hypot(gx, gy, gz) || 1;
    gx /= l; gy /= l; gz /= l;
    nor.set([gx, gy, gz], i * 3);
    let ao = 0;
    for (const d of [1.5, 4, 9]) ao += clamp(sdf(x + gx * d, y + gy * d, z + gz * d) / d, 0, 1);
    info[i * 2] = clamp(0.2 + (ao / 3) * 0.95, 0, 1);
  }
  // shrubs and grass clumps on ledges and tops
  const ico = new THREE.IcosahedronGeometry(1, 1);
  const ip = ico.attributes.position.array;
  const P = pos.slice(), N = Array.from(nor), I = Array.from(info), X = idx.slice();
  for (let i = 0; i < n; i++) {
    const y = pos[i * 3 + 1];
    if (y < 9 || nor[i * 3 + 1] < 0.6) continue;
    const patch = noise3(pos[i * 3] * 0.11, seed, pos[i * 3 + 2] * 0.11);
    if (patch < 0.47 || r() > 0.34) continue;
    const s = 0.45 + r() * r() * 1.5;
    const base = P.length / 3;
    const tone = 0.55 + r() * 0.45;
    for (let v = 0; v < ip.length; v += 3) {
      const j = 0.55 + noise3(ip[v] * 3 + i, ip[v + 1] * 3, ip[v + 2] * 3) * 0.95;
      P.push(pos[i * 3] + ip[v] * s * j, y + (ip[v + 1] * 0.65 + 0.25) * s * j, pos[i * 3 + 2] + ip[v + 2] * s * j);
      N.push(ip[v], ip[v + 1] * 0.8 + 0.35, ip[v + 2]);
      I.push(tone * clamp(0.65 + ip[v + 1] * 0.5, 0.2, 1), 1);
      X.push(base + v / 3);
    }
  }
  ico.dispose();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
  geo.setAttribute("info", new THREE.Float32BufferAttribute(I, 2));
  geo.setIndex(X);
  geo.computeBoundingSphere();

  const shore: number[] = [];
  let radius = 0;
  for (let i = 0; i < n; i++) {
    radius = Math.max(radius, Math.hypot(pos[i * 3], pos[i * 3 + 2]));
    if (Math.abs(pos[i * 3 + 1] - 0.3) < cell * 0.55) {
      const l = Math.hypot(nor[i * 3], nor[i * 3 + 2]) || 1;
      shore.push(pos[i * 3], pos[i * 3 + 2], nor[i * 3] / l, nor[i * 3 + 2] / l);
    }
  }
  return { geo, sdf, radius: radius + 1, shore: new Float32Array(shore) };
}

export function buildVariants(quality: number) {
  const c = quality > 0 ? 1.18 : 1.6;
  return {
    arches: [
      buildVariant(archSDF(19, 27, 8, 3), 52, 46, 18, 0.95 * c, 11),
      buildVariant(archSDF(27, 33, 9.5, 41), 66, 56, 20, 1.15 * c, 12),
    ],
    stacks: [
      buildVariant(stackSDF(9, 30, 5), 22, 42, 22, 0.8 * c, 21),
      buildVariant(stackSDF(6, 19, 17), 17, 30, 17, 0.65 * c, 22),
      buildVariant(stackSDF(13, 24, 29), 28, 36, 28, 1.0 * c, 23),
    ],
    cliffs: [
      buildVariant(cliffSDF(15, 42, 34, 7), 30, 52, 52, 1.25 * c, 31),
      buildVariant(cliffSDF(19, 48, 46, 13), 36, 68, 58, 1.5 * c, 32),
      buildVariant(cliffSDF(12, 34, 24, 61), 26, 40, 44, 1.1 * c, 33),
    ],
  };
}
export type Variants = ReturnType<typeof buildVariants>;

/* ---------------- material ---------------- */
const ROCK_VERT = /* glsl */ `
in vec2 info;
out vec3 vW; out vec3 vN; out vec2 vInfo;
uniform float uMirror;
void main(){
  vec4 w = modelMatrix * vec4(position,1.0);
  vN = normalize(mat3(modelMatrix)*normal);
  vN.y *= uMirror;
  gl_Position = projectionMatrix * viewMatrix * w;
  w.y *= uMirror;
  vW = w.xyz; vInfo = info;
}`;

const ROCK_FRAG = /* glsl */ `
precision highp float;
precision highp sampler3D;
in vec3 vW; in vec3 vN; in vec2 vInfo;
out vec4 outColor;
uniform float uMirror, uTime;
${COMMON}
${SHADOW}
float bump(vec3 p){
  return nz(p*vec3(0.9,1.8,0.9))*0.55 + nz(p*2.7)*0.3 + nz(p*7.3)*0.15
       + abs(nz(p*vec3(0.55,0.12,0.55)+4.0)-0.5)*1.2;
}
void main(){
  if(uMirror < 0.0 && vW.y < 0.0) discard;
  // ragged, leafy silhouettes on the scrub
  if(vInfo.y > 0.5 && nz(vW*3.1)*0.65 + nz(vW*7.3)*0.35 > 0.57) discard;
  vec3 N = normalize(vN);
  float dist = length(vW-uCam);
  float e = 0.12;
  float h0 = bump(vW);
  vec3 gr = vec3(bump(vW+vec3(e,0,0))-h0, bump(vW+vec3(0,e,0))-h0, bump(vW+vec3(0,0,e))-h0)/e;
  float bs = vInfo.y > 0.5 ? 1.3 : 0.85*(1.0-smoothstep(150.0,500.0,dist)*0.7);
  N = normalize(N - (gr - N*dot(gr,N))*bs);
  float warp = fbm3(vW*0.07)*7.0;
  float band = nz(vec3(1.5, (vW.y+warp)*0.55, 2.5));
  float band2 = nz(vec3(8.5, (vW.y+warp)*1.7, 4.5));
  vec3 alb = mix(vec3(0.17,0.12,0.085), vec3(0.45,0.34,0.23), smoothstep(0.2,0.8,band));
  alb = mix(alb, vec3(0.50,0.43,0.33), smoothstep(0.55,0.85,band2)*0.6);
  alb = mix(alb, vec3(0.22,0.20,0.19), smoothstep(0.45,0.75,fbm3(vW*0.045+20.0)));
  alb *= 0.6 + 0.8*fbm3(vW*0.6);
  alb *= 1.0 - 0.35*smoothstep(0.55,0.8, nz(vW*vec3(0.45,0.05,0.45)))*(1.0-abs(N.y));
  // bird-lime streaks near the heights
  alb = mix(alb, vec3(0.6,0.58,0.52), smoothstep(0.72,0.86,nz(vW*vec3(0.8,0.09,0.8)+31.0))*smoothstep(12.0,30.0,vW.y)*0.5);
  float rough = 0.85;
  // grass and scrub
  float grass = smoothstep(0.62,0.85,N.y + (fbm3(vW*0.3)-0.5)*0.6) * smoothstep(8.0,13.0,vW.y);
  vec3 green = mix(vec3(0.035,0.085,0.018), vec3(0.17,0.19,0.05), fbm3(vW*0.9));
  alb = mix(alb, green, grass);
  if(vInfo.y > 0.5) alb = mix(vec3(0.018,0.052,0.012), vec3(0.095,0.15,0.035), nz(vW*2.6))*1.2;
  // tide zone: algae, barnacles, wet darkening
  float tide = 1.0 - smoothstep(0.7, 3.0, vW.y + (fbm3(vW*0.5)-0.5)*1.8);
  alb = mix(alb, vec3(0.030,0.040,0.022), tide*0.85);
  alb += vec3(0.16,0.15,0.12)*step(0.78,nz(vW*5.0))*tide*(1.0-smoothstep(0.2,1.2,abs(vW.y-1.3)));
  rough = mix(rough, 0.18, tide);
  float ao = vInfo.x;
  float sh = sunShadow(vW + N*0.35);
  float ndl = max(dot(N,uSunDir),0.0);
  vec3 amb = mix(vec3(0.13,0.17,0.17), vec3(0.42,0.55,0.82), N.y*0.5+0.5);
  amb += vec3(0.25,0.17,0.1)*max(dot(N, normalize(vec3(-uSunDir.x,0.1,-uSunDir.z))),0.0)*0.5;
  vec3 col = alb*(SUN_COL*ndl*sh*0.78 + amb*ao*1.05);
  vec3 V = normalize(uCam-vW), H = normalize(V+uSunDir);
  col += SUN_COL*pow(max(dot(N,H),0.0), mix(120.0,8.0,rough))*(1.0-rough)*sh*0.45;
  col += texture(uSkyCube, reflect(-V,N)).rgb * pow(clamp(1.0-dot(N,V),0.0,1.0),5.0)*(1.0-rough)*0.5;
  if(vW.y < 0.0) col *= exp(vW.y*vec3(0.5,0.16,0.12));
  col = skyFog(col, vW);
  outColor = vec4(col,1.0);
}`;

export function rockMaterial(shared: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: ROCK_VERT, fragmentShader: ROCK_FRAG, uniforms: { ...shared } });
}

/* ---------------- infinite course ---------------- */
export const CHUNK = 220;
export const channelX = (z: number) => 55 * Math.sin(z * 0.0029) + 28 * Math.sin(z * 0.0073 + 1.1) - 24.95;
export const channelW = (z: number) => 58 + 24 * Math.sin(z * 0.0051 + 2.2) + 8 * Math.sin(z * 0.017);

export interface Rock {
  v: Variant;
  x: number; z: number; yaw: number; s: number;
  cos: number; sin: number;
  mesh: THREE.Mesh;
}

export class World {
  chunks = new Map<number, Rock[]>();
  group = new THREE.Group();
  mat: THREE.ShaderMaterial;

  constructor(private vars: Variants, shared: Record<string, THREE.IUniform>, private seed = 7) {
    this.mat = rockMaterial(shared);
  }

  private make(list: Rock[], v: Variant, x: number, z: number, yaw: number, s: number) {
    const m = new THREE.Mesh(v.geo, this.mat);
    m.position.set(x, 0, z);
    m.rotation.y = yaw;
    m.scale.setScalar(s);
    this.group.add(m);
    list.push({ v, x, z, yaw, s, cos: Math.cos(yaw), sin: Math.sin(yaw), mesh: m });
  }

  private build(i: number) {
    const list: Rock[] = [];
    const r = rng(this.seed * 7919 + i * 104729);
    const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
    const z0 = i * CHUNK;
    const { arches, stacks, cliffs } = this.vars;
    // flanking headlands: gaps and depth variation create natural width changes
    for (let side = -1; side <= 1; side += 2) {
      for (let k = 0; k < 2; k++) {
        if (r() < 0.22 && i > 0) continue;
        const z = z0 + 55 + k * 110 + (r() - 0.5) * 30;
        const v = pick(cliffs);
        const s = 0.85 + r() * 0.35;
        const x = channelX(z) + side * (channelW(z) + 24 * s + r() * 16);
        const slope = Math.atan((channelX(z + 20) - channelX(z - 20)) / 40);
        this.make(list, v, x, z, slope + (r() - 0.5) * 0.35 + (r() < 0.5 ? Math.PI : 0), s);
      }
      // distant headlands for depth
      if (r() < 0.55) {
        const z = z0 + r() * CHUNK;
        this.make(list, pick(cliffs), channelX(z) + side * (210 + r() * 260), z, r() * 6.28, 1.3 + r() * 1.5);
      }
    }
    const order = [1, 3, 2, 1, 4, 3, 2];
    const type = i === 0 ? 1 : i < 0 ? 0 : order[(i - 1) % order.length];
    const zc = z0 + 130;
    const cx = channelX(zc), w = channelW(zc);
    const yaw = Math.atan((channelX(zc + 20) - channelX(zc - 20)) / 40);
    if (type === 1) {
      // great arch across the channel, with side passages around the buttresses
      const v = i === 0 ? arches[1] : pick(arches);
      this.make(list, v, cx, zc, yaw + (r() - 0.5) * 0.25, 0.95 + r() * 0.2);
      this.make(list, pick(stacks), cx - w * 0.75, zc - 75 + r() * 20, r() * 6.28, 0.6 + r() * 0.4);
      this.make(list, pick(stacks), cx + w * 0.8, zc + 55 + r() * 20, r() * 6.28, 0.6 + r() * 0.4);
    } else if (type === 2) {
      // split route around a central headland
      this.make(list, cliffs[2], cx, zc - 10, yaw, 0.9 + r() * 0.25);
      this.make(list, stacks[1], cx + (r() - 0.5) * 8, zc + 52, r() * 6.28, 0.85);
      this.make(list, pick(stacks), cx + (r() < 0.5 ? -1 : 1) * w * 0.7, zc + 30, r() * 6.28, 0.55);
    } else if (type === 3) {
      // field of sea stacks
      for (let k = 0; k < 6; k++) {
        const z = z0 + 25 + k * 33 + r() * 14;
        const off = (((k * 0.618 + r() * 0.25) % 1) - 0.5) * channelW(z) * 1.5;
        this.make(list, pick(stacks), channelX(z) + off, z, r() * 6.28, 0.45 + r() * 0.5);
      }
    } else if (type === 4) {
      // narrows with a second arch
      this.make(list, arches[0], cx, zc, yaw, 1.0);
      for (const side of [-1, 1]) this.make(list, pick(cliffs), cx + side * 56, zc + side * 8, yaw, 0.75);
    }
    this.chunks.set(i, list);
  }

  update(z: number) {
    const c = Math.floor(z / CHUNK);
    for (let i = c - 1; i <= c + 4; i++) if (!this.chunks.has(i)) this.build(i);
    for (const [i, list] of this.chunks)
      if (i < c - 2 || i > c + 5) {
        list.forEach((rk) => this.group.remove(rk.mesh));
        this.chunks.delete(i);
      }
  }

  near(x: number, z: number, pad: number, out: Rock[] = []) {
    out.length = 0;
    for (const list of this.chunks.values())
      for (const r of list) {
        const dx = x - r.x, dz = z - r.z, R = r.v.radius * r.s + pad;
        if (dx * dx + dz * dz < R * R) out.push(r);
      }
    return out;
  }

  private tmp: Rock[] = [];
  /** Signed distance to the nearest rock. */
  distance(x: number, y: number, z: number): number {
    let d = 1e3;
    for (const r of this.near(x, z, 6, this.tmp)) {
      const dx = x - r.x, dz = z - r.z;
      const lx = (dx * r.cos - dz * r.sin) / r.s;
      const lz = (dx * r.sin + dz * r.cos) / r.s;
      d = Math.min(d, r.v.sdf(lx, y / r.s, lz) * r.s);
    }
    return d;
  }

  gradient(x: number, y: number, z: number, out: THREE.Vector3) {
    const e = 0.5;
    out.set(
      this.distance(x + e, y, z) - this.distance(x - e, y, z),
      this.distance(x, y + e, z) - this.distance(x, y - e, z),
      this.distance(x, y, z + e) - this.distance(x, y, z - e),
    );
    return out.lengthSq() > 1e-8 ? out.normalize() : out.set(0, 1, 0);
  }

  /** Open-water spot closest to the channel centre at z. */
  safeX(z: number) {
    const cx = channelX(z);
    for (let o = 0; o < 80; o += 4)
      for (const s of [1, -1]) {
        const x = cx + o * s;
        let ok = true;
        for (let dz = -8; dz <= 24 && ok; dz += 8) if (this.distance(x, 0.5, z + dz) < 6) ok = false;
        if (ok) return x;
      }
    return cx;
  }
}
