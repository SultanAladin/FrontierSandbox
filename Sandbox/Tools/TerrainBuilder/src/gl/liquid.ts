/**
 * Three ways of turning the liquid particles into water:
 *  - "raymarch": particles are binned into screen tiles, each pixel raymarches a smooth
 *    union of the velocity-stretched capsules near its ray (metaballs);
 *  - "screen": screen-space fluid: sphere depths + thickness, narrow-range style
 *    bilateral filtering, then one shading pass;
 *  - "mesh": instanced droplet meshes that stretch along their motion.
 * (The fourth, "sprites", is the original billboard pass in shaders/water.ts.)
 */
import { MAX_PARTICLES, STRIDE } from "../sim/particles";
import { createDataTexture, createProgram, createTexture2D, type Program } from "./glUtils";
import { PRECISION } from "./shaders/common";
import { MATERIAL } from "./shaders/material";

export type LiquidMode = "raymarch" | "screen" | "mesh" | "sprites";

const TEX_W = 1024; // particle data texture width, two texels per particle
const LIST = 128; // max particles per tile, nearest first

const SHADE = /* glsl */ `
${MATERIAL}
uniform sampler2D uScene, uBg;
uniform vec3 uCamPos;
uniform mat3 uCamMat;
uniform float uTanFov;
uniform vec2 uRes;

vec3 viewRay(vec2 frag) {
  vec2 ndc = frag / uRes * 2.0 - 1.0;
  ndc.x *= uRes.x / uRes.y;
  return normalize(uCamMat * vec3(ndc * uTanFov, 1.0));
}

/** refraction + Fresnel reflection + sun glint + a little aeration, premultiplied */
vec4 liquid(vec3 p, vec3 n, vec3 rd, float thick, float speed, float alpha) {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 off = vec2(dot(n, uCamMat[0]), dot(n, uCamMat[1])) * clamp(thick * 0.7, 0.012, 0.06);
  vec3 refr = texture(uBg, clamp(uv - off, vec2(0.001), vec2(0.999))).rgb;
  refr *= exp(-thick * vec3(1.6, 0.55, 0.42));
  vec4 gi = lightAt(p);
  vec3 sun = sunColor() * gi.a * uSunInt;
  vec3 amb = gi.rgb * uAmbient * 1.8 + 0.07;
  float nv = clamp(dot(n, -rd), 0.0, 1.0);
  float F = 0.03 + 0.97 * pow(1.0 - nv, 4.0);
  vec3 r = reflect(rd, n);
  vec3 env = mix(amb * (0.6 + 0.6 * r.y), skyColor(r), smoothstep(0.1, 0.9, gi.g) * step(0.0, r.y));
  vec3 col = mix(refr, env, F);
  vec3 h = normalize(uSunDir - rd);
  col += sun * pow(max(dot(n, h), 0.0), 120.0) * 4.0;
  // key glint so droplets still read in shade
  col += amb * pow(max(dot(n, normalize(vec3(0.3, 0.8, 0.2) - rd)), 0.0), 60.0) * 1.4;
  // fast water traps air and turns white
  float air = smoothstep(1.0, 6.0, speed) * 0.62 + 0.1;
  col = mix(col, amb * 1.35 + sun * 0.7 + 0.09, air * (0.45 + 0.55 * (1.0 - nv)));
  return vec4(col * alpha, alpha);
}
`;

const TILE_VS = /* glsl */ `${PRECISION}
layout(location = 0) in vec4 aTile; // tile x, tile y, list row, count
uniform vec2 uRes;
uniform float uTile;
flat out int vRow;
flat out int vCount;
void main() {
  vec2 q = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  vec2 px = (aTile.xy + q) * uTile;
  vRow = int(aTile.z);
  vCount = int(aTile.w);
  gl_Position = vec4(px / uRes * 2.0 - 1.0, 0.0, 1.0);
}
`;

const MARCH_FS = /* glsl */ `${PRECISION}
${SHADE}
uniform sampler2D uData, uList;
flat in int vRow;
flat in int vCount;
out vec4 outColor;

const int NEAR = 48;
vec4 A[NEAR]; // head, radius
vec4 B[NEAR]; // tail, speed
int count = 0;

float capsule(vec3 p, int i) {
  vec3 pa = p - A[i].xyz, ba = B[i].xyz - A[i].xyz;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  // tails taper like a falling drop
  return length(pa - ba * h) - A[i].w * (1.0 - 0.45 * h);
}
float field(vec3 p, float k, out float speed) {
  float d = 1e3;
  speed = 0.0;
  for (int i = 0; i < NEAR; i++) {
    if (i >= count) break;
    float c = capsule(p, i);
    float h = clamp(0.5 + 0.5 * (d - c) / k, 0.0, 1.0);
    d = mix(d, c, h) - k * h * (1.0 - h);
    speed = mix(speed, B[i].w, h);
  }
  return d;
}

void main() {
  vec3 rd = viewRay(gl_FragCoord.xy);
  vec3 ro = uCamPos;
  float limit = texelFetch(uScene, ivec2(gl_FragCoord.xy), 0).a;
  float t0 = 1e5, t1 = 0.0, k = 0.0;
  for (int i = 0; i < ${LIST}; i++) {
    if (i >= vCount || count >= NEAR) break;
    int id = int(texelFetch(uList, ivec2(i, vRow), 0).r);
    int x = (id * 2) % ${TEX_W}, y = (id * 2) / ${TEX_W};
    vec4 a = texelFetch(uData, ivec2(x, y), 0);
    vec4 b = texelFetch(uData, ivec2(x + 1, y), 0);
    vec3 mid = (a.xyz + b.xyz) * 0.5;
    float bound = length(b.xyz - a.xyz) * 0.5 + a.w * 1.7;
    vec3 oc = mid - ro;
    float tc = dot(oc, rd);
    if (dot(oc, oc) - tc * tc > bound * bound || tc - bound > limit) continue;
    A[count] = a;
    B[count] = b;
    count++;
    t0 = min(t0, tc - bound);
    t1 = max(t1, tc + bound);
    k += a.w;
  }
  if (count == 0) discard;
  k = k / float(count) * 1.7;

  float t = max(t0, 0.05);
  float speed = 0.0, d = 1.0, closest = 1e3, tc = t;
  float pix = 2.0 * uTanFov / uRes.y;
  bool hit = false;
  for (int i = 0; i < 64; i++) {
    d = field(ro + rd * t, k, speed);
    float cover = d / (t * pix);
    if (cover < closest) { closest = cover; tc = t; }
    if (d < t * pix * 0.25) { hit = true; tc = t; break; }
    t += max(d * 0.9, t * pix * 0.5);
    if (t > t1 || t > limit) break;
  }
  // soft one-pixel edge, which also keeps tiny far drops from flickering
  float alpha = hit ? 1.0 : 1.0 - smoothstep(0.0, 1.1, closest);
  if (alpha <= 0.01 || tc > limit) discard;
  vec3 p = ro + rd * tc;
  float e = max(k * 0.25, 0.002), s;
  vec2 o = vec2(1.0, -1.0);
  vec3 n = normalize(o.xyy * field(p + o.xyy * e, k, s) + o.yyx * field(p + o.yyx * e, k, s) +
                     o.yxy * field(p + o.yxy * e, k, s) + o.xxx * field(p + o.xxx * e, k, s) + 1e-6);
  field(p, k, speed);
  float thick = clamp(-field(p + rd * k * 1.5, k, s) * 2.0 + k, 0.01, 0.25);
  outColor = liquid(p, n, rd, thick, speed, alpha * 0.95);
}
`;

/* ------------------------------------------------------- screen-space fluid */

const SPHERE_VS = /* glsl */ `${PRECISION}
layout(location = 0) in vec4 aPos; // xyz, size
layout(location = 1) in vec4 aVel; // xyz, kind
uniform vec3 uCamPos;
uniform mat3 uCamMat;
uniform float uTanFov, uScale;
uniform vec2 uRes;
out vec2 vUv;
out float vT;
out float vR;
out float vSpeed;
void main() {
  int kind = int(aVel.w + 0.5);
  vec2 q = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  float r = aPos.w * uScale * 1.45;
  vec3 view = normalize(aPos.xyz - uCamPos);
  vec3 dir = aVel.xyz - view * dot(aVel.xyz, view);
  float sp = length(dir);
  dir = sp > 0.05 ? dir / sp : uCamMat[1];
  vec3 side = normalize(cross(dir, view));
  // keep at least a pixel of radius
  float dist = length(aPos.xyz - uCamPos);
  r = max(r, dist * uTanFov / uRes.y * 1.2);
  float len = r + min(length(aVel.xyz) * 0.014, 0.16);
  vec3 w = aPos.xyz + side * q.x * r + dir * q.y * len;
  vUv = q;
  vT = length(w - uCamPos);
  vR = r;
  vSpeed = length(aVel.xyz);
  vec3 v = w - uCamPos;
  float cz = dot(v, uCamMat[2]);
  const float n = 0.1, f = 900.0;
  gl_Position = vec4(dot(v, uCamMat[0]) / (uTanFov * uRes.x / uRes.y), dot(v, uCamMat[1]) / uTanFov, cz * (f + n) / (f - n) - 2.0 * f * n / (f - n), cz);
  if (kind != 0 && kind != 4) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const SPHERE_FS = /* glsl */ `${PRECISION}
uniform sampler2D uScene;
uniform int uThick;
in vec2 vUv;
in float vT;
in float vR;
in float vSpeed;
out vec4 outColor;
void main() {
  float r2 = dot(vUv, vUv);
  if (r2 > 1.0) discard;
  float z = sqrt(1.0 - r2);
  float t = vT - z * vR;
  if (t > texelFetch(uScene, ivec2(gl_FragCoord.xy), 0).a) discard;
  if (uThick == 1) outColor = vec4(2.0 * z * vR * 0.7, vSpeed * z, z, 0.0);
  else outColor = vec4(t, 0.0, 0.0, 1.0);
  gl_FragDepth = clamp(t / 900.0, 0.0, 1.0);
}
`;

const BLUR_FS = /* glsl */ `${PRECISION}
uniform sampler2D uDepth;
uniform vec2 uDir;
uniform float uProj; // pixels per metre at one metre
out vec4 outColor;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  float d0 = texelFetch(uDepth, c, 0).r;
  if (d0 <= 0.0) { outColor = vec4(0.0); return; }
  float radius = clamp(uProj * 0.07 / d0, 1.0, 14.0);
  float stride = max(1.0, radius / 7.0);
  const float range = 0.16;
  float sum = d0, ws = 1.0;
  for (int i = 1; i <= 7; i++) {
    float o = float(i) * stride;
    if (o > radius) break;
    float g = exp(-o * o / (radius * radius * 0.5));
    for (int s = -1; s <= 1; s += 2) {
      float d = texelFetch(uDepth, clamp(c + ivec2(uDir * o * float(s)), ivec2(0), textureSize(uDepth, 0) - 1), 0).r;
      // narrow range: ignore what lies far behind, clamp what lies far in front
      if (d <= 0.0 || d > d0 + range) continue;
      sum += max(d, d0 - range) * g;
      ws += g;
    }
  }
  outColor = vec4(sum / ws, 0.0, 0.0, 1.0);
}
`;

const FLUID_FS = /* glsl */ `${PRECISION}
${SHADE}
uniform sampler2D uDepth, uThickTex;
out vec4 outColor;
vec3 at(ivec2 c, float fallback) {
  float d = texelFetch(uDepth, clamp(c, ivec2(0), ivec2(uRes) - 1), 0).r;
  if (d <= 0.0) d = fallback;
  return uCamPos + viewRay(vec2(c) + 0.5) * d;
}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  float d = texelFetch(uDepth, c, 0).r;
  if (d <= 0.0) discard;
  vec3 rd = viewRay(gl_FragCoord.xy);
  vec3 p = uCamPos + rd * d;
  vec3 xa = at(c + ivec2(1, 0), d) - p, xb = p - at(c - ivec2(1, 0), d);
  vec3 ya = at(c + ivec2(0, 1), d) - p, yb = p - at(c - ivec2(0, 1), d);
  vec3 dx = dot(xa, xa) < dot(xb, xb) ? xa : xb;
  vec3 dy = dot(ya, ya) < dot(yb, yb) ? ya : yb;
  vec3 n = normalize(cross(dx, dy) + 1e-7);
  if (dot(n, rd) > 0.0) n = -n;
  vec3 th = texelFetch(uThickTex, c, 0).rgb;
  float speed = th.z > 0.0 ? th.y / th.z : 0.0;
  outColor = liquid(p, n, rd, min(th.x, 0.3), speed, clamp(0.45 + th.x * 14.0, 0.0, 0.96));
}
`;

/* ------------------------------------------------------------ mesh droplets */

const MESH_VS = /* glsl */ `${PRECISION}
layout(location = 0) in vec4 aPos;
layout(location = 1) in vec4 aVel;
layout(location = 3) in vec3 aMesh;
uniform vec3 uCamPos;
uniform mat3 uCamMat;
uniform float uTanFov, uScale;
uniform vec2 uRes;
out vec3 vPos;
out vec3 vN;
out float vSpeed;
void main() {
  int kind = int(aVel.w + 0.5);
  float speed = length(aVel.xyz);
  vec3 axis = speed > 0.05 ? aVel.xyz / speed : vec3(0.0, 1.0, 0.0);
  vec3 s1 = normalize(cross(axis, abs(axis.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0)));
  vec3 s2 = cross(axis, s1);
  float r = max(aPos.w * uScale * 1.15, length(aPos.xyz - uCamPos) * uTanFov / uRes.y * 0.9);
  // teardrop: a round head and a tail that stretches with speed
  float tail = aMesh.y < 0.0 ? min(speed * 0.014, 0.17) : 0.0;
  float pinch = aMesh.y < 0.0 ? 1.0 + aMesh.y * 0.35 * clamp(speed * 0.25, 0.0, 1.0) : 1.0;
  vec3 local = s1 * aMesh.x * r * pinch + s2 * aMesh.z * r * pinch + axis * aMesh.y * (r + tail);
  vPos = aPos.xyz + local;
  vN = normalize(s1 * aMesh.x + s2 * aMesh.z + axis * aMesh.y * r / (r + tail));
  vSpeed = speed;
  vec3 v = vPos - uCamPos;
  float cz = dot(v, uCamMat[2]);
  const float n = 0.1, f = 900.0;
  gl_Position = vec4(dot(v, uCamMat[0]) / (uTanFov * uRes.x / uRes.y), dot(v, uCamMat[1]) / uTanFov, cz * (f + n) / (f - n) - 2.0 * f * n / (f - n), cz);
  if (kind != 0 && kind != 4) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const MESH_FS = /* glsl */ `${PRECISION}
${SHADE}
in vec3 vPos;
in vec3 vN;
in float vSpeed;
out vec4 outColor;
void main() {
  float t = length(vPos - uCamPos);
  if (t > texelFetch(uScene, ivec2(gl_FragCoord.xy), 0).a) discard;
  vec3 rd = (vPos - uCamPos) / t;
  vec3 n = normalize(vN);
  if (dot(n, rd) > 0.0) n = reflect(n, rd);
  outColor = liquid(vPos, n, rd, 0.04, vSpeed, 0.9);
}
`;

/** icosahedron, subdivided once */
function icosphere(): Float32Array {
  const g = (1 + Math.sqrt(5)) / 2;
  const v = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]];
  const f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const unit = (a: number[]) => {
    const l = Math.hypot(a[0], a[1], a[2]);
    return [a[0] / l, a[1] / l, a[2] / l];
  };
  const out: number[] = [];
  for (const [i, j, k] of f) {
    const a = unit(v[i]);
    const b = unit(v[j]);
    const c = unit(v[k]);
    const ab = unit([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
    const bc = unit([b[0] + c[0], b[1] + c[1], b[2] + c[2]]);
    const ca = unit([c[0] + a[0], c[1] + a[1], c[2] + a[2]]);
    for (const tri of [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]) for (const p of tri) out.push(...p);
  }
  return new Float32Array(out);
}

export interface LiquidFrame {
  mode: Exclude<LiquidMode, "sprites">;
  w: number;
  h: number;
  scene: WebGLTexture;
  compFbo: WebGLFramebuffer;
  count: number;
  buffer: Float32Array;
  camPos: [number, number, number];
  right: number[];
  up: number[];
  forward: number[];
  tanFov: number;
  /** droplet size multiplier */
  scale: number;
  /** bind the shared material and camera uniforms */
  uniforms: (p: Program) => void;
}

interface Surface {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
}

export class LiquidRenderer {
  private progs: Record<"march" | "sphere" | "blur" | "fluid" | "mesh", Program>;
  private data: WebGLTexture;
  private list: WebGLTexture;
  private listRows = 0;
  private tileBuf: WebGLBuffer;
  private tileVao: WebGLVertexArrayObject;
  private sphereVao: WebGLVertexArrayObject;
  private meshVao: WebGLVertexArrayObject;
  private meshBuf: WebGLBuffer;
  private meshVerts: number;
  private empty: WebGLVertexArrayObject;
  private size = "";
  private bg: Surface | null = null;
  private depthA: Surface | null = null;
  private depthB: Surface | null = null;
  private thick: Surface | null = null;
  private zbuf: WebGLRenderbuffer | null = null;
  private counts = new Uint16Array(0);
  private slots = new Float32Array(0);
  private pData = new Float32Array(Math.ceil((MAX_PARTICLES * 2) / TEX_W) * TEX_W * 4);

  constructor(private gl: WebGL2RenderingContext, particleBuf: WebGLBuffer) {
    this.progs = {
      march: createProgram(gl, MARCH_FS, TILE_VS),
      sphere: createProgram(gl, SPHERE_FS, SPHERE_VS),
      blur: createProgram(gl, BLUR_FS),
      fluid: createProgram(gl, FLUID_FS),
      mesh: createProgram(gl, MESH_FS, MESH_VS),
    };
    this.data = createDataTexture(gl, TEX_W, Math.ceil((MAX_PARTICLES * 2) / TEX_W));
    const maxRows = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
    this.listRows = maxRows;
    this.list = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.list);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32F, LIST, maxRows);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    const particles = () => {
      gl.bindBuffer(gl.ARRAY_BUFFER, particleBuf);
      [[4, 0], [4, 4]].forEach(([size, offset], i) => {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, size, gl.FLOAT, false, STRIDE * 4, offset * 4);
        gl.vertexAttribDivisor(i, 1);
      });
    };
    this.sphereVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.sphereVao);
    particles();

    this.meshVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.meshVao);
    particles();
    const mesh = icosphere();
    this.meshVerts = mesh.length / 3;
    this.meshBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 3, gl.FLOAT, false, 0, 0);

    this.tileVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.tileVao);
    this.tileBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.tileBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(0, 1);

    this.empty = gl.createVertexArray()!;
    gl.bindVertexArray(this.empty);
  }

  private surface(w: number, h: number, format: number, depth?: WebGLRenderbuffer): Surface {
    const gl = this.gl;
    const tex = createTexture2D(gl, w, h, format, format === gl.R32F ? gl.NEAREST : gl.LINEAR);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (depth) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    return { tex, fbo };
  }

  private free() {
    const gl = this.gl;
    for (const s of [this.bg, this.depthA, this.depthB, this.thick]) {
      if (!s) continue;
      gl.deleteTexture(s.tex);
      gl.deleteFramebuffer(s.fbo);
    }
    if (this.zbuf) gl.deleteRenderbuffer(this.zbuf);
  }

  private resize(w: number, h: number) {
    if (this.size === `${w}x${h}`) return;
    const gl = this.gl;
    this.free();
    this.size = `${w}x${h}`;
    gl.activeTexture(gl.TEXTURE7);
    this.zbuf = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.zbuf);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    this.bg = this.surface(w, h, gl.RGBA16F);
    this.depthA = this.surface(w, h, gl.R32F, this.zbuf);
    this.depthB = this.surface(w, h, gl.R32F);
    this.thick = this.surface(w, h, gl.RGBA16F);
  }

  private tex(p: Program, name: string, unit: number, tex: WebGLTexture) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(p.loc(name), unit);
  }

  /** Draw into frame.compFbo. The particle vertex buffer must already be uploaded. */
  draw(f: LiquidFrame) {
    const gl = this.gl;
    this.resize(f.w, f.h);
    // copy of everything drawn so far, for refraction
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, f.compFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.bg!.fbo);
    gl.blitFramebuffer(0, 0, f.w, f.h, 0, 0, f.w, f.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f.compFbo);

    const shaded = (p: Program) => {
      gl.useProgram(p.prog);
      f.uniforms(p);
      this.tex(p, "uScene", 3, f.scene);
      this.tex(p, "uBg", 4, this.bg!.tex);
    };
    // keep the distance stored in alpha
    const premultiplied = () => {
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    };

    if (f.mode === "mesh") {
      shaded(this.progs.mesh);
      gl.uniform1f(this.progs.mesh.loc("uScale"), f.scale);
      gl.bindVertexArray(this.meshVao);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      premultiplied();
      gl.drawArraysInstanced(gl.TRIANGLES, 0, this.meshVerts, f.count);
    } else if (f.mode === "screen") {
      this.screenSpace(f, shaded, premultiplied);
    } else {
      const tiles = this.bin(f);
      if (tiles.count) {
        const p = this.progs.march;
        shaded(p);
        this.tex(p, "uData", 5, this.data);
        this.tex(p, "uList", 6, this.list);
        gl.uniform1f(p.loc("uTile"), tiles.size);
        gl.bindVertexArray(this.tileVao);
        gl.disable(gl.DEPTH_TEST);
        premultiplied();
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, tiles.count);
      }
    }
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.empty);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
  }

  private screenSpace(f: LiquidFrame, shaded: (p: Program) => void, premultiplied: () => void) {
    const gl = this.gl;
    const s = this.progs.sphere;
    gl.useProgram(s.prog);
    gl.uniform3fv(s.loc("uCamPos"), f.camPos);
    gl.uniformMatrix3fv(s.loc("uCamMat"), false, [...f.right, ...f.up, ...f.forward]);
    gl.uniform1f(s.loc("uTanFov"), f.tanFov);
    gl.uniform2f(s.loc("uRes"), f.w, f.h);
    gl.uniform1f(s.loc("uScale"), f.scale);
    this.tex(s, "uScene", 3, f.scene);
    gl.bindVertexArray(this.sphereVao);
    gl.disable(gl.BLEND);

    // nearest depth
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.depthA!.fbo);
    gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1i(s.loc("uThick"), 0);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, f.count);
    // thickness
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.thick!.fbo);
    gl.disable(gl.DEPTH_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniform1i(s.loc("uThick"), 1);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, f.count);
    gl.disable(gl.BLEND);

    // smooth the depth, two separable iterations
    const b = this.progs.blur;
    gl.useProgram(b.prog);
    gl.bindVertexArray(this.empty);
    gl.uniform1f(b.loc("uProj"), f.h / (2 * f.tanFov));
    for (let i = 0; i < 4; i++) {
      const src = i % 2 ? this.depthB! : this.depthA!;
      const dst = i % 2 ? this.depthA! : this.depthB!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
      this.tex(b, "uDepth", 5, src.tex);
      gl.uniform2f(b.loc("uDir"), i % 2 ? 0 : 1, i % 2 ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, f.compFbo);
    const p = this.progs.fluid;
    shaded(p);
    this.tex(p, "uDepth", 5, this.depthA!.tex);
    this.tex(p, "uThickTex", 6, this.thick!.tex);
    premultiplied();
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** CPU tile binning: which capsules can touch which block of pixels. */
  private bin(f: LiquidFrame): { count: number; size: number } {
    const gl = this.gl;
    const size = Math.max(16, Math.ceil(Math.sqrt((f.w * f.h) / (this.listRows - 200))));
    const nx = Math.ceil(f.w / size);
    const ny = Math.ceil(f.h / size);
    // scratch buffers are reused so that nothing is allocated per frame
    if (this.counts.length < nx * ny) {
      this.counts = new Uint16Array(nx * ny);
      this.slots = new Float32Array(nx * ny * LIST);
    }
    const { counts, slots } = this;
    counts.fill(0, 0, nx * ny);
    const { buffer: b, camPos: c, right: r, up: u, forward: fw } = f;
    const focal = f.h / (2 * f.tanFov);
    let n = 0;
    // front to back, so that a crowded tile only ever drops what is hidden anyway
    const order: number[] = [];
    const depth = new Float32Array(f.count);
    for (let i = 0; i < f.count; i++) {
      const o = i * STRIDE;
      depth[i] = (b[o] - c[0]) * fw[0] + (b[o + 1] - c[1]) * fw[1] + (b[o + 2] - c[2]) * fw[2];
      order.push(i);
    }
    order.sort((a, z) => depth[a] - depth[z]);
    for (const i of order) {
      const o = i * STRIDE;
      const kind = b[o + 7];
      if (kind !== 0 && kind !== 4) continue;
      const x = b[o] - c[0];
      const y = b[o + 1] - c[1];
      const z = b[o + 2] - c[2];
      const cz = x * fw[0] + y * fw[1] + z * fw[2];
      if (cz < 0.4) continue;
      const vx = b[o + 4];
      const vy = b[o + 5];
      const vz = b[o + 6];
      const speed = Math.hypot(vx, vy, vz);
      // at least about a pixel wide
      const radius = Math.max(b[o + 3] * f.scale * 1.15, (cz / focal) * 0.9);
      const stretch = speed > 0.01 ? Math.min(speed * (kind === 4 ? 0.05 : 0.016), kind === 4 ? 0.42 : 0.24) / speed : 0;
      const tx = x - vx * stretch;
      const ty = y - vy * stretch;
      const tz = z - vz * stretch;
      const tcz = Math.max(0.3, tx * fw[0] + ty * fw[1] + tz * fw[2]);
      const ax = f.w / 2 + ((x * r[0] + y * r[1] + z * r[2]) / cz) * focal;
      const ay = f.h / 2 + ((x * u[0] + y * u[1] + z * u[2]) / cz) * focal;
      const bx = f.w / 2 + ((tx * r[0] + ty * r[1] + tz * r[2]) / tcz) * focal;
      const by = f.h / 2 + ((tx * u[0] + ty * u[1] + tz * u[2]) / tcz) * focal;
      const pr = Math.min(220, (radius * 1.7 * focal) / Math.min(cz, tcz)) + 1;
      const x0 = Math.max(0, Math.floor((Math.min(ax, bx) - pr) / size));
      const x1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx) + pr) / size));
      const y0 = Math.max(0, Math.floor((Math.min(ay, by) - pr) / size));
      const y1 = Math.min(ny - 1, Math.floor((Math.max(ay, by) + pr) / size));
      if (x0 > x1 || y0 > y1) continue;
      this.pData.set([b[o], b[o + 1], b[o + 2], radius, tx + c[0], ty + c[1], tz + c[2], speed], n * 8);
      for (let j = y0; j <= y1; j++)
        for (let k = x0; k <= x1; k++) {
          const t = j * nx + k;
          if (counts[t] < LIST) slots[t * LIST + counts[t]++] = n;
        }
      n++;
    }
    if (!n) return { count: 0, size };

    const tiles: number[] = [];
    const rows = new Float32Array(Math.min(this.listRows, nx * ny) * LIST);
    let row = 0;
    for (let t = 0; t < nx * ny && row < this.listRows; t++) {
      if (!counts[t]) continue;
      rows.set(slots.subarray(t * LIST, t * LIST + LIST), row * LIST);
      tiles.push(t % nx, Math.floor(t / nx), row, counts[t]);
      row++;
    }
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.list);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, LIST, row, gl.RED, gl.FLOAT, rows);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.data);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEX_W, Math.ceil((n * 2) / TEX_W), gl.RGBA, gl.FLOAT, this.pData);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.tileBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(tiles), gl.STREAM_DRAW);
    return { count: row, size };
  }

  dispose() {
    const gl = this.gl;
    this.free();
    Object.values(this.progs).forEach((p) => gl.deleteProgram(p.prog));
    gl.deleteTexture(this.data);
    gl.deleteTexture(this.list);
    gl.deleteBuffer(this.tileBuf);
    gl.deleteBuffer(this.meshBuf);
    [this.tileVao, this.sphereVao, this.meshVao, this.empty].forEach((v) => gl.deleteVertexArray(v));
  }
}
