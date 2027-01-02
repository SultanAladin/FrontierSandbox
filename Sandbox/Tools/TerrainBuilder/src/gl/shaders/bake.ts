import { PRECISION } from "./common";

export const MAX_ROCKS_PER_BRICK = 160;
export const MAX_SEGS_PER_BRICK = 64;
/** distances are clamped to +/- BAND metres in the baked volume */
export const BAND = 2.5;

/**
 * The SDF bake pass. Every fragment is one voxel of the terrain volume.
 * Boolean order:
 *   1. ground + mesas
 *   2. - gorge
 *   3. + structural rocks (cliffs, gorge walls)       op 0
 *   4. - caves and tunnels
 *   5. - cutter rocks                                  op 1
 *   6. + formations, speleothems, portals              op 2
 */
export const BAKE_FS = /* glsl */ `${PRECISION}
uniform sampler3D uNoise;
uniform sampler2D uInst;   // 4 texels per rock
uniform sampler2D uSegs;   // 3 texels per segment

uniform int uRockCount;
uniform int uRockIdx[${MAX_ROCKS_PER_BRICK}];
uniform int uSegCount;
uniform int uSegIdx[${MAX_SEGS_PER_BRICK}];

uniform vec3 uVolMin;
uniform vec3 uVolSize;
uniform vec3 uRes;
uniform float uSlice;

uniform vec4 uMesa[8];
uniform int uMesaCount;

uniform float uSeed;
uniform float uPlateau;
uniform float uGroundNoise;
uniform float uWarp;
uniform float uStrata;
uniform float uStrataSize;
uniform float uGorgeFlare;
uniform float uCaveRough;

uniform float uNoiseAmp;
uniform float uNoiseFreq;
uniform float uCracks;
uniform int uFacets;
uniform float uRoundness;

out vec4 outColor;

const float BAND = ${BAND.toFixed(1)};

vec4 nz(vec3 p) { return textureLod(uNoise, p * 0.125, 0.0); }

float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / max(k, 1e-4);
  return min(a, b) - h * h * k * 0.25;
}
float smax(float a, float b, float k) { return -smin(-a, -b, k); }

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

vec3 qrotInv(vec4 q, vec3 v) {
  vec3 u = -q.xyz;
  return v + 2.0 * cross(u, cross(u, v) + q.w * v);
}

float sdBox(vec3 p, vec3 b) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}

/* -------- the basic rock: a box chiselled by random planes -------- */
float chisel(float d, vec3 p, vec3 s, float seed, int count, float flatten) {
  for (int i = 0; i < count; i++) {
    float fi = float(i);
    float az = hash11(seed + fi * 7.31) * 6.2831853;
    float cz = hash11(seed * 1.7 + fi * 3.97) * 2.0 - 1.0;
    float sz = sqrt(max(0.0, 1.0 - cz * cz));
    vec3 n = normalize(vec3(cos(az) * sz, cz * flatten, sin(az) * sz) + 1e-4);
    float h = length(n * s) * (0.8 + 0.22 * hash11(seed * 2.3 + fi * 11.1));
    d = max(d, dot(p, n) - h);
  }
  return d;
}

float sdRock(vec3 p, vec3 s, float seed, int type, float noiseMul) {
  float mn = min(s.x, min(s.y, s.z));
  float rnd = uRoundness * mn;
  float d;

  if (type == 2) {
    // hexagonal column with a broken top
    vec2 q = abs(p.xz);
    float hex = max(q.x * 0.866025 + q.y * 0.5, q.y) - (min(s.x, s.z) * 0.95 - rnd);
    d = max(hex, abs(p.y) - (s.y - rnd)) - rnd;
    vec3 n = normalize(vec3(hash11(seed) - 0.5, 1.6, hash11(seed + 5.0) - 0.5));
    d = max(d, dot(p, n) - s.y * n.y * 0.97);
  } else if (type == 3) {
    // tapered spire (stalactite / stalagmite), tip points to +y
    float u = clamp((p.y + s.y) / (2.0 * s.y), 0.0, 1.0);
    float rad = mix(s.x, s.x * 0.06, pow(u, 0.75));
    rad *= 1.0 + 0.16 * sin(p.y * 7.0 / max(s.x, 0.25) + seed);
    d = max((length(p.xz) - rad) * 0.85, abs(p.y) - s.y);
  } else {
    d = sdBox(p, s - rnd) - rnd;
    d = chisel(d, p, s, seed, uFacets, type == 1 ? 0.22 : 1.0);
  }

  // skip the expensive detail when clearly away from the surface
  float amp = uNoiseAmp * noiseMul * clamp(mn, 0.2, 1.5);
  if (d > amp * 1.5 + 0.7 || d < -(amp * 1.5 + 1.2)) return d;

  vec3 np = p * uNoiseFreq + vec3(seed * 0.37, seed * 0.71, seed * 0.13);
  vec4 n1 = nz(np);
  vec4 n2 = nz(np * 2.7 + 3.1);
  d += ((n1.r - 0.5) * 1.5 + (n1.g - 0.5) * 0.7 + (n2.a - 0.5) * 0.55) * amp;
  // deep fracture lines along worley cell borders
  d += uCracks * 0.22 * noiseMul * (1.0 - smoothstep(0.0, 0.14, n1.b)) * clamp(mn, 0.2, 1.0);
  // horizontal bedding planes on slabs
  if (type == 1) {
    float b = abs(fract((p.y + n2.r * 0.6) * 1.35) - 0.5);
    d += uStrata * 0.16 * smoothstep(0.32, 0.5, b) * noiseMul;
  }
  return d;
}

void applyRocks(inout float d, vec3 p, int op) {
  for (int i = 0; i < ${MAX_ROCKS_PER_BRICK}; i++) {
    if (i >= uRockCount) break;
    int id = uRockIdx[i];
    vec4 t3 = texelFetch(uInst, ivec2(3, id), 0);
    if (int(t3.x + 0.5) != op) continue;
    vec4 t0 = texelFetch(uInst, ivec2(0, id), 0);
    vec4 t1 = texelFetch(uInst, ivec2(1, id), 0);
    float k = t3.y;
    float bound = length(p - t0.xyz) - (length(t1.xyz) + uNoiseAmp * t3.z + 0.2);
    // bounding sphere early-out
    if (op == 1) { if (bound > -d + k) continue; }
    else if (bound > d + k) continue;

    vec4 q = texelFetch(uInst, ivec2(2, id), 0);
    float r = sdRock(qrotInv(q, p - t0.xyz), t1.xyz, t1.w, int(t0.w + 0.5), t3.z);
    if (op == 1) d = smax(d, -r, k);
    else d = smin(d, r, k);
  }
}

void main() {
  vec3 p = uVolMin + vec3(gl_FragCoord.xy, uSlice + 0.5) / uRes * uVolSize;

  vec3 sp = p + vec3(uSeed * 3.17, 0.0, uSeed * 1.93);
  vec4 nA = nz(sp * 0.075);
  vec4 nB = nz(sp * 0.23);
  vec4 nC = nz(sp * 0.62);

  // domain warp and layered ledges
  vec3 wp = p + vec3(nA.r - 0.5, 0.0, nA.a - 0.5) * uWarp * 4.0 + vec3(nB.r - 0.5, 0.0, nB.a - 0.5) * uWarp * 1.4;
  float band = fract((p.y + (nA.a - 0.5) * 1.6) / uStrataSize);
  float ledge = smoothstep(0.0, 0.18, band) * smoothstep(1.0, 0.62, band) - 0.6;

  // 1. ground
  float top = uPlateau + (nA.r - 0.5) * uGroundNoise * 2.6 + (nB.a - 0.5) * uGroundNoise * 0.8;
  float d = (p.y - top) * 0.85;

  // mesas with talus skirts
  for (int i = 0; i < 8; i++) {
    if (i >= uMesaCount) break;
    vec4 m = uMesa[i];
    float rad = length(wp.xz - m.xy);
    float R = m.z * (1.0 + (nA.a - 0.5) * 0.4) + (nB.r - 0.5) * 4.5 + (nC.g - 0.4) * 1.2;
    float hAbove = p.y - uPlateau;
    R += -hAbove * 0.09 + ledge * uStrata * 2.2 + 3.0 * exp(-max(hAbove, 0.0) * 0.75);
    float H = uPlateau + m.w + (nB.g - 0.5) * 2.2;
    float dm = smax(rad - R, p.y - H, 1.4) * 0.85;
    d = smin(d, dm, 0.9);
    if (rad < R + 0.5) top = max(top, H);
  }

  // 2. gorge: union of all segments, measured in the XZ plane
  float gorge = 1e5;
  for (int i = 0; i < ${MAX_SEGS_PER_BRICK}; i++) {
    if (i >= uSegCount) break;
    int id = uSegIdx[i];
    vec4 s2 = texelFetch(uSegs, ivec2(2, id), 0);
    if (s2.x > 0.5) continue;
    vec4 a = texelFetch(uSegs, ivec2(0, id), 0);
    vec4 b = texelFetch(uSegs, ivec2(1, id), 0);
    vec2 pa = wp.xz - a.xz, ba = b.xz - a.xz;
    float t = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
    float h = length(pa - ba * t);
    float flo = mix(s2.y, s2.z, t) + (nB.r - 0.5) * 0.9;
    float rise = clamp((p.y - flo) / max(uPlateau - flo, 1.0), 0.0, 1.8);
    float hw = mix(a.w, b.w, t) * (1.0 + uGorgeFlare * rise) - ledge * uStrata * 2.0 + (nC.r - 0.5) * 1.1;
    gorge = min(gorge, max(h - hw, flo - p.y));
  }
  if (gorge < 1e4) d = smax(d, -gorge, 0.7);

  // 3. structural rocks
  applyRocks(d, p, 0);

  // 4. caves and tunnels
  float cave = 1e5;
  for (int i = 0; i < ${MAX_SEGS_PER_BRICK}; i++) {
    if (i >= uSegCount) break;
    int id = uSegIdx[i];
    vec4 s2 = texelFetch(uSegs, ivec2(2, id), 0);
    int kind = int(s2.x + 0.5);
    if (kind == 0) continue;
    vec4 a = texelFetch(uSegs, ivec2(0, id), 0);
    vec4 b = texelFetch(uSegs, ivec2(1, id), 0);
    vec3 pa = p - a.xyz, ba = b.xyz - a.xyz;
    float t = kind == 3 ? 0.0 : clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
    vec3 q = pa - ba * t;
    float r = mix(a.w, b.w, t);
    if (kind == 3) q.y *= 1.33; // chambers are wider than tall
    float v = (length(q) - r) * (kind == 3 ? 0.8 : 1.0);
    float flo = mix(s2.y, s2.z, t) + (nB.a - 0.5) * 0.7;
    v = smax(v, flo - p.y, 0.6);
    cave = smin(cave, v, kind == 1 ? 0.6 : 1.5);
  }
  if (cave < 1e4) {
    float rough = (nB.g - 0.45) * 1.7 + (nC.r - 0.5) * 0.9 + (0.16 - min(nC.b, 0.16)) * 1.4;
    // keep floors walkable, roughen walls and ceilings
    float floorDamp = smoothstep(-0.2, 1.4, cave) * 0.5 + 0.5;
    cave += rough * uCaveRough * floorDamp;
    d = smax(d, -cave, 0.6);
  }

  // 5. boolean-subtract cutter rocks, 6. add formations on top
  applyRocks(d, p, 1);
  applyRocks(d, p, 2);

  // clip to a diorama block
  float box = max(max(abs(p.x) - 47.3, abs(p.z) - 47.3), -p.y - 5.2);
  d = max(d, box);

  // how enclosed (underground) is this voxel - used to darken skylight
  float encl = smoothstep(-0.6, 3.0, top - p.y) * (1.0 - smoothstep(0.8, 2.4, cave));
  outColor = vec4(clamp(d, -BAND, BAND), encl, 0.0, 1.0);
}
`;
