import { PRECISION } from "./common";
import { BAND } from "./bake";

export const MAX_OBJECTS = 128;

/**
 * SDF bake for the cave demos: one fragment per voxel.
 * Rock = massif, then every tool object applied in list order (add / carve),
 * then surface displacement (bedding, fluting, pitting), then the floor.
 * Output: r = signed distance, g = 1 where the surface is floor sediment.
 */
export const CAVE_FS = /* glsl */ `${PRECISION}
uniform sampler3D uNoise;
uniform sampler2D uObj;   // 3 texels per object
uniform int uCount;
uniform vec3 uVolMin, uVolSize, uRes;
uniform float uSlice;

uniform float uSeed, uMassifTop, uRough, uStrata, uStrataSize, uTilt, uFlute, uPits;
uniform float uFloorNoise, uRipples, uSlope, uStreamW, uStreamD;
uniform vec2 uStream[16];
uniform int uStreamN;
uniform vec2 uPath[16];
uniform int uPathN;
uniform vec4 uPools[12]; // x, z, radius, depth
uniform int uPoolN;
uniform vec3 uMassif; // back z, front z, half width x (0 = the rock fills the block)

out vec4 outColor;

vec4 nz(vec3 p) { return textureLod(uNoise, p * 0.125, 0.0); }
float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / max(k, 1e-4);
  return min(a, b) - h * h * k * 0.25;
}
float smax(float a, float b, float k) { return -smin(-a, -b, k); }
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }

float sdRBox(vec3 p, vec3 b, float r) {
  vec3 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}
float sdEllipsoid(vec3 p, vec3 r) {
  float k0 = length(p / r), k1 = length(p / (r * r));
  return k0 < 1e-3 ? -min(r.x, min(r.y, r.z)) : k0 * (k0 - 1.0) / k1;
}

float sdObject(int type, vec3 p, vec3 s, vec3 w) {
  if (type == 0 || type == 6) return sdEllipsoid(p, s);
  if (type == 1) {
    // pointed arch profile extruded along local z; p.y = 0 is the threshold
    float spring = s.y * 0.42;
    float side;
    if (p.y < spring) {
      side = abs(p.x) - s.x * (1.0 + 0.1 * sin(3.14159 * clamp(p.y / spring, 0.0, 1.0)));
    } else {
      float u = (p.y - spring) / (s.y - spring);
      float v = abs(p.x) / s.x;
      side = (length(vec2(v + 0.35, u * 1.0)) - 1.35) * min(s.x, s.y - spring) * 0.8;
      side = max(side, p.y - s.y);
    }
    side = max(side, -p.y - 3.0);
    return max(side, abs(p.z) - s.z);
  }
  if (type == 2) {
    // vertical elliptical shaft that widens towards the inside
    float flare = 1.0 + 0.35 * clamp(-p.y / s.y, 0.0, 1.0);
    float r = (length(p.xz / (s.xz * flare)) - 1.0) * min(s.x, s.z);
    return max(r, abs(p.y) - s.y);
  }
  if (type == 3) return sdRBox(p, s, min(1.6, min(s.x, s.z) * 0.6));
  if (type == 4) {
    float u = clamp(abs(p.y) / s.y, 0.0, 1.0);
    float rad = s.x * (1.0 + s.z * u * u * u);
    rad *= 1.0 + 0.22 * (nz(vec3(w.x * 0.9, w.y * 0.12, w.z * 0.9)).a - 0.5);
    return max((length(p.xz) - rad) * 0.8, abs(p.y) - s.y);
  }
  if (type == 5) {
    float d = sdRBox(p, s, min(s.x, min(s.y, s.z)) * 0.3);
    for (int i = 0; i < 7; i++) {
      float fi = float(i) + s.x * 13.0;
      vec3 n = normalize(vec3(hash11(fi) - 0.5, hash11(fi + 3.1) - 0.5, hash11(fi + 7.7) - 0.5));
      d = max(d, dot(p, n) - length(n * s) * (0.72 + 0.2 * hash11(fi + 11.0)));
    }
    return d;
  }
  if (type == 7) {
    float n = max(2.0, floor(s.y * 2.0 / 0.36));
    float i = clamp(floor((p.z + s.z) / (2.0 * s.z) * n), 0.0, n - 1.0);
    float top = -s.y + (i + 1.0) / n * 2.0 * s.y;
    return max(max(abs(p.x) - s.x, abs(p.z) - s.z), max(p.y - top, -p.y - s.y - 2.0)) * 0.8;
  }
  return 1e5;
}

float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0));
}

void main() {
  vec3 p = uVolMin + vec3(gl_FragCoord.xy, uSlice + 0.5) / uRes * uVolSize;
  vec3 sp = p + vec3(uSeed * 3.17, uSeed * 0.31, uSeed * 1.93);

  vec4 nA = nz(sp * 0.09);
  vec4 nB = nz(sp * 0.27);
  vec4 nC = nz(sp * 0.74);
  vec3 wp = p + vec3(nA.r - 0.5, (nA.a - 0.5) * 0.5, nz(sp.zxy * 0.09).r - 0.5) * 2.6 * uRough;

  // massif
  float d = 1e4;
  if (uMassifTop > 0.0) {
    float top = uMassifTop + (nA.a - 0.5) * 3.0 + (nB.r - 0.5) * 1.6;
    d = (p.y - top) * 0.85;
    if (uMassif.z > 0.0) {
      // a hill with cliff faces all round, so that every gallery can break out into the open
      float face = (nA.r - 0.5) * 5.0 + (nB.a - 0.5) * 2.0 + max(p.y, 0.0) * 0.22;
      float side = abs(p.x) - uMassif.z + max(p.y - 6.0, 0.0) * 0.45 + face;
      d = smax(d, p.z - uMassif.y + face, 2.5);
      d = smax(d, uMassif.x - p.z + face, 2.5);
      d = smax(d, side, 3.0);
    }
  }

  for (int i = 0; i < ${MAX_OBJECTS}; i++) {
    if (i >= uCount) break;
    vec4 a = texelFetch(uObj, ivec2(0, i), 0);
    vec4 b = texelFetch(uObj, ivec2(1, i), 0);
    vec4 c = texelFetch(uObj, ivec2(2, i), 0); // yaw, rough, blend, carve
    int type = int(a.w + 0.5);
    float reach = length(b.xyz) * (type == 4 ? 1.0 + b.z : 1.0) + c.y * 2.0 + c.z + 3.0;
    if (type == 4) reach = b.y + b.x * (1.0 + b.z) + 3.0;
    vec3 q = wp - a.xyz;
    if (type != 1 && length(q) > reach + BAND_F && c.w < 0.5) continue;
    float cs = cos(c.x), sn = sin(c.x);
    q.xz = vec2(cs * q.x - sn * q.z, sn * q.x + cs * q.z);
    float o = sdObject(type, q, b.xyz, sp);
    if (o > 6.0) continue;
    o += ((nB.r - 0.5) * 1.3 + (nC.a - 0.5) * 0.45 + (nA.a - 0.5) * 1.2) * c.y * uRough;
    if (c.w > 0.5) d = smax(d, -o, c.z + 0.05);
    else d = smin(d, o, c.z + 0.05);
  }

  // surface displacement, only needed near the rock face
  if (d < 2.5 && d > -2.5) {
    // bedding: every layer juts out or recedes, with a groove between layers
    float h = (p.y + (p.x * 0.09 - p.z * 0.04) * uTilt + (nA.a - 0.5) * 2.4 + (nB.a - 0.5) * 0.5) / max(uStrataSize, 0.3);
    float id = floor(h), f = fract(h);
    float lay = mix(hash11(id + uSeed), hash11(id + 1.0 + uSeed), smoothstep(0.78, 1.0, f)) - 0.5;
    float h2 = h * 2.7 + nB.r * 0.8;
    float f2 = fract(h2);
    float lay2 = mix(hash11(floor(h2) + 40.0), hash11(floor(h2) + 41.0), smoothstep(0.7, 1.0, f2)) - 0.5;
    float groove = 1.0 - smoothstep(0.0, 0.16, min(f, 1.0 - f));
    d += uStrata * (lay * 0.8 + lay2 * 0.36 + groove * 0.1);
    // vertical fluting (dripstone curtains)
    vec4 fl = nz(vec3(sp.x * 0.75, sp.y * 0.09, sp.z * 0.75));
    vec4 fl2 = nz(vec3(sp.x * 1.7, sp.y * 0.16, sp.z * 1.7));
    d += uFlute * ((fl.r - 0.5) * 1.5 + (fl2.a - 0.5) * 0.45);
    // karst pockets and cracks
    d += uPits * (0.5 - nz(sp * 0.42).a) * 0.9;
    d += (nC.r - 0.5) * 0.35 * uRough;
  }

  // floor
  vec2 xz = p.xz;
  float fy = (nz(vec3(sp.x * 0.16, 0.3, sp.z * 0.16)).r - 0.5) * uFloorNoise * 2.2
           + (nz(vec3(sp.x * 0.5, 0.7, sp.z * 0.5)).a - 0.5) * uFloorNoise * 0.5;
  fy -= uSlope * max(0.0, 4.0 - p.z);
  for (int i = 0; i < 12; i++) {
    if (i >= uPoolN) break;
    vec4 pl = uPools[i];
    float r = length(xz - pl.xy) * (1.0 + (nz(vec3(sp.x * 0.3, 0.1, sp.z * 0.3)).a - 0.5) * 0.9);
    fy -= pl.w * (1.0 - smoothstep(pl.z * 0.35, pl.z, r));
  }
  float pathW = 0.0;
  for (int i = 0; i < 15; i++) {
    if (i >= uPathN - 1) break;
    pathW = max(pathW, 1.0 - smoothstep(0.7, 1.7, segDist(xz + (nB.ra - 0.5) * 1.2, uPath[i], uPath[i + 1])));
  }
  if (uStreamN > 1) {
    float sd = 1e4;
    for (int i = 0; i < 15; i++) {
      if (i >= uStreamN - 1) break;
      sd = min(sd, segDist(xz + (nB.ar - 0.5) * 1.6, uStream[i], uStream[i + 1]));
    }
    fy -= uStreamD * (1.0 - smoothstep(uStreamW * 0.4, uStreamW * 1.5, sd));
    fy += smoothstep(uStreamW * 1.3, uStreamW * 4.0, sd) * 0.35;
  }
  fy = mix(fy, fy * 0.5 + 0.08, pathW);
  if (uMassif.z > 0.0) {
    // rolling dunes outside the hill, flattening towards the edge of the block
    float outside = smoothstep(0.0, 8.0, max(max(p.z - uMassif.y, uMassif.x - p.z), abs(p.x) - uMassif.z + 2.0));
    fy += outside * (0.15 + 0.45 * sin(p.x * 0.19 + sin(p.z * 0.11)) * sin(p.z * 0.16 + sin(p.x * 0.13)));
    vec2 e = min(p.xz - uVolMin.xz, uVolMin.xz + uVolSize.xz - p.xz);
    fy = mix(0.0, fy, smoothstep(0.0, 5.0, min(e.x, e.y)));
  }
  // wind / tide ripples in the sand
  float rip = sin((p.z * 1.0 + p.x * 0.28 + (nz(sp * 0.2).r - 0.5) * 5.0) * 8.5);
  fy += rip * 0.022 * uRipples;

  float df = (p.y - fy) * 0.9;
  float sand = 1.0 - smoothstep(-0.15, 0.35, df - d);
  d = smin(d, df, 0.55);

  outColor = vec4(clamp(d, -BAND_F, BAND_F), sand, pathW, 1.0);
}
`.replace(/BAND_F/g, BAND.toFixed(1));
