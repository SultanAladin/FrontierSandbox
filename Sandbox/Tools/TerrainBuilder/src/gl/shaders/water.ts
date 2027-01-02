import { PRECISION } from "./common";
import { MATERIAL } from "./material";

export const SIM_N = 256;
export const MAX_DROPS = 32;

/* ---------------------------------------------------------------- simulation
 * 2.5D shallow water, "virtual pipes": every cell stores a water column h above
 * the floor b and exchanges outflow flux with its four neighbours.
 */

/** Extract the floor (lowest walkable surface) and the topmost surface from the SDF. */
export const HEIGHT_FS = /* glsl */ `${PRECISION}
uniform sampler3D uVol;
uniform vec3 uVolMin, uVolSize;
out vec4 outColor;
float sdf(vec3 p) { return textureLod(uVol, (p - uVolMin) / uVolSize, 0.0).r; }
void main() {
  vec2 uv = gl_FragCoord.xy / ${SIM_N}.0;
  vec3 p = vec3(uVolMin.x + uv.x * uVolSize.x, uVolMin.y + 1.5, uVolMin.z + uv.y * uVolSize.z);
  float floorY = 1000.0;
  float prev = sdf(p);
  if (prev < 0.0) {
    for (int i = 0; i < 200; i++) {
      p.y += 0.12;
      float d = sdf(p);
      if (d >= 0.0) { floorY = p.y - 0.12 * d / max(d - prev, 1e-4); break; }
      prev = d;
    }
  }
  float top = -1000.0;
  vec3 q = vec3(p.x, uVolMin.y + uVolSize.y - 0.2, p.z);
  if (sdf(q) > 0.0) {
    for (int i = 0; i < 220; i++) {
      float d = sdf(q);
      if (d < 0.05) { top = q.y - d; break; }
      q.y -= max(d * 0.6, 0.08);
      if (q.y < uVolMin.y + 1.0) break;
    }
  }
  outColor = vec4(floorY, top, 0.0, 1.0);
}
`;

export const INIT_FS = /* glsl */ `${PRECISION}
uniform sampler2D uTerrain;
uniform float uLevel;
out vec4 outColor;
void main() {
  float b = texelFetch(uTerrain, ivec2(gl_FragCoord.xy), 0).r;
  outColor = vec4(max(0.0, uLevel - b), 0.0, 0.0, 0.0);
}
`;

export const FLUX_FS = /* glsl */ `${PRECISION}
uniform sampler2D uTerrain, uState, uFlux;
uniform float uDt;
uniform vec2 uCell;
out vec4 outColor;

float head(ivec2 c) { return texelFetch(uTerrain, c, 0).r + texelFetch(uState, c, 0).r; }

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  ivec2 hi = ivec2(${SIM_N - 1});
  float h = texelFetch(uState, c, 0).r;
  float H = head(c);
  vec4 f = texelFetch(uFlux, c, 0) * 0.997;
  // pipes: -x, +x, -y, +y
  vec4 dh = vec4(
    H - head(clamp(c + ivec2(-1, 0), ivec2(0), hi)),
    H - head(clamp(c + ivec2(1, 0), ivec2(0), hi)),
    H - head(clamp(c + ivec2(0, -1), ivec2(0), hi)),
    H - head(clamp(c + ivec2(0, 1), ivec2(0), hi)));
  vec4 len = vec4(uCell.x, uCell.x, uCell.y, uCell.y);
  float area = uCell.x * uCell.y;
  // pipe cross-section = cell width x water depth, so waves travel at sqrt(g h)
  float depth = clamp(h, 0.03, 1.6);
  vec4 width = vec4(uCell.y, uCell.y, uCell.x, uCell.x);
  f = max(vec4(0.0), f + uDt * 9.81 * depth * width * dh / len);
  if (c.x == 0) f.x = 0.0;
  if (c.x == hi.x) f.y = 0.0;
  if (c.y == 0) f.z = 0.0;
  if (c.y == hi.y) f.w = 0.0;
  float total = dot(f, vec4(1.0)) * uDt;
  if (total > h * area) f *= h * area / max(total, 1e-9);
  outColor = f;
}
`;

export const DEPTH_FS = /* glsl */ `${PRECISION}
uniform sampler2D uTerrain, uState, uFlux, uSource;
uniform float uDt, uTime;
uniform vec2 uCell, uOrigin;
uniform int uMode; // 0 still, 1 sea, 2 river, 3 eroded channels
uniform float uLevel, uWaveH, uWaveT, uFlow, uRain;
uniform vec4 uDrops[${MAX_DROPS}]; // x, z, radius, strength (negative radius = add volume)
uniform int uDropCount;
out vec4 outColor;

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  ivec2 hi = ivec2(${SIM_N - 1});
  float b = texelFetch(uTerrain, c, 0).r;
  vec4 s = texelFetch(uState, c, 0);
  vec4 f = texelFetch(uFlux, c, 0);
  float inL = c.x > 0 ? texelFetch(uFlux, c + ivec2(-1, 0), 0).y : 0.0;
  float inR = c.x < hi.x ? texelFetch(uFlux, c + ivec2(1, 0), 0).x : 0.0;
  float inB = c.y > 0 ? texelFetch(uFlux, c + ivec2(0, -1), 0).w : 0.0;
  float inT = c.y < hi.y ? texelFetch(uFlux, c + ivec2(0, 1), 0).z : 0.0;
  float area = uCell.x * uCell.y;
  float h = max(0.0, s.r + uDt * (inL + inR + inB + inT - dot(f, vec4(1.0))) / area);
  float avg = max(0.5 * (h + s.r), 0.08);
  vec2 vel = vec2((inL - f.x + f.y - inR) * 0.5 / (uCell.y * avg), (inB - f.z + f.w - inT) * 0.5 / (uCell.x * avg));
  vel = clamp(vel, -5.0, 5.0) * smoothstep(0.0, 0.03, h);

  vec2 w = uOrigin + gl_FragCoord.xy * uCell;
  bool open = b < 500.0;
  if (open) {
    if (uMode == 1) {
      // wave maker along the seaward side
      float band = 1.0 - smoothstep(3.0, 9.0, w.y - uOrigin.y);
      float ph = uTime * 6.28318 / uWaveT;
      float wave = uWaveH * (sin(ph + w.x * 0.07) + 0.35 * sin(ph * 1.73 - w.x * 0.19));
      h = mix(h, max(0.0, uLevel + wave - b), band * 0.12);
    } else if (uMode == 2) {
      float zn = (w.y - uOrigin.y) / (uCell.y * ${SIM_N}.0);
      float xn = (w.x - uOrigin.x) / (uCell.x * ${SIM_N}.0);
      // canyon flows west to east, the karst stream flows south to north
      bool canyon = uCell.x * ${SIM_N}.0 > 80.0;
      float u = canyon ? xn : 1.0 - zn;
      float src = 1.0 - smoothstep(0.03, 0.08, u);
      float sink = smoothstep(0.92, 0.97, u);
      h = mix(h, max(0.0, uLevel + uFlow * 0.6 - b), src * 0.05);
      h = mix(h, max(0.0, uLevel - uFlow * 0.6 - b), sink * 0.05);
    }
    if (uMode == 3) {
      // springs at the river heads; water leaves over the edge of the block
      h += texelFetch(uSource, c, 0).r * uFlow * uDt;
      if (c.x < 2 || c.y < 2 || c.x > hi.x - 2 || c.y > hi.y - 2) h = mix(h, max(0.0, uLevel - b), 0.06);
    }
    if (uRain > 0.0 && hash(gl_FragCoord.xy + fract(uTime * 7.13) * 91.0) > 1.0 - uRain * 0.0006) h += 0.025;
    for (int i = 0; i < ${MAX_DROPS}; i++) {
      if (i >= uDropCount) break;
      vec4 d = uDrops[i];
      float r = abs(d.z);
      float q = length(w - d.xy) / r;
      if (q > 2.5) continue;
      if (d.z > 0.0) h = max(0.0, h + d.w * (1.0 - q * q) * exp(-q * q)); // ripple, volume neutral
      else h += d.w * exp(-q * q * 2.0);
    }
    // thin films soak away
    if (h < 0.012) h = max(0.0, h - uDt * (uMode == 3 ? 0.002 : 0.006));
  } else h = 0.0;

  float speed = length(vel);
  float churn = smoothstep(1.1, 2.8, speed) * smoothstep(0.02, 0.15, h) + smoothstep(0.05, 0.2, abs(h - s.r));
  float foam = clamp(s.a * (1.0 - uDt * 0.65) + churn * uDt * 2.2, 0.0, 1.0);
  // advect the foam a little with the current
  ivec2 up = clamp(c - ivec2(round(vel * uDt / uCell * 3.0)), ivec2(0), hi);
  foam = mix(foam, texelFetch(uState, up, 0).a * (1.0 - uDt * 0.65), clamp(speed * 0.25, 0.0, 0.5));
  outColor = vec4(h, vel, h > 0.004 ? foam : 0.0);
}
`;

/* ------------------------------------------------------------------ surface */

const CAMERA = /* glsl */ `
uniform vec3 uCamPos;
uniform mat3 uCamMat;
uniform float uTanFov;
uniform vec2 uRes;
vec4 project(vec3 w) {
  vec3 v = w - uCamPos;
  float cx = dot(v, uCamMat[0]), cy = dot(v, uCamMat[1]), cz = dot(v, uCamMat[2]);
  const float n = 0.1, f = 900.0;
  return vec4(cx / (uTanFov * uRes.x / uRes.y), cy / uTanFov, cz * (f + n) / (f - n) - 2.0 * f * n / (f - n), cz);
}
`;

export const WATER_VS = /* glsl */ `${PRECISION}
uniform sampler2D uTerrain, uState;
uniform vec2 uCell, uOrigin;
${CAMERA}
out vec3 vPos;
out vec3 vNormal;
out vec4 vData; // depth, foam, vel

const ivec2 HI = ivec2(${SIM_N - 1});

// surface height of a cell, dry cells take the level of their wet neighbours
float surf(ivec2 c, float fallback) {
  c = clamp(c, ivec2(0), HI);
  float h = texelFetch(uState, c, 0).r;
  return h > 0.004 ? texelFetch(uTerrain, c, 0).r + h : fallback;
}

void main() {
  int id = gl_VertexID;
  int q = id / 6;
  int k = id % 6;
  ivec2 o[6] = ivec2[6](ivec2(0, 0), ivec2(0, 1), ivec2(1, 0), ivec2(1, 0), ivec2(0, 1), ivec2(1, 1));
  ivec2 c = ivec2(q % ${SIM_N - 1}, q / ${SIM_N - 1}) + o[k];
  vec4 s = texelFetch(uState, c, 0);
  float b = texelFetch(uTerrain, c, 0).r;
  float y = b + s.r;
  float depth = s.r;
  if (s.r <= 0.004) {
    float sum = 0.0, n = 0.0;
    for (int j = 0; j < 8; j++) {
      ivec2 d = ivec2[8](ivec2(1, 0), ivec2(-1, 0), ivec2(0, 1), ivec2(0, -1), ivec2(1, 1), ivec2(-1, 1), ivec2(1, -1), ivec2(-1, -1))[j];
      float v = surf(c + d, -999.0);
      if (v > -900.0) { sum += v; n += 1.0; }
    }
    y = n > 0.0 ? min(sum / n, b + 0.05) : b - 0.3;
    depth = -0.02;
  }
  float l = surf(c - ivec2(1, 0), y), r = surf(c + ivec2(1, 0), y);
  float d = surf(c - ivec2(0, 1), y), u = surf(c + ivec2(0, 1), y);
  vNormal = normalize(vec3((l - r) / (2.0 * uCell.x), 1.0, (d - u) / (2.0 * uCell.y)));
  vPos = vec3(uOrigin.x + (float(c.x) + 0.5) * uCell.x, y, uOrigin.y + (float(c.y) + 0.5) * uCell.y);
  vData = vec4(depth, s.a, s.gb);
  gl_Position = project(vPos);
}
`;

export const WATER_FS = /* glsl */ `${PRECISION}
${MATERIAL}
uniform sampler2D uScene;
uniform vec3 uCamPos;
uniform vec2 uRes;
uniform float uTime, uRipple, uClarity;
in vec3 vPos;
in vec3 vNormal;
in vec4 vData;
out vec4 outColor;

// capillary ripples: a handful of small travelling waves in different directions
vec2 slope(vec2 p) {
  vec2 g = vec2(0.0);
  float k = 3.1, a = 0.034, ang = 0.6;
  for (int i = 0; i < 6; i++) {
    vec2 d = vec2(cos(ang), sin(ang));
    float ph = dot(d, p) * k + uTime * sqrt(k) * 2.2 + 1.7 * sin(dot(d.yx, p) * k * 0.37 + float(i));
    g += d * cos(ph) * a;
    ang += 2.399;
    k *= 1.37;
    a *= 0.84;
  }
  return g;
}

void main() {
  float depth = vData.x;
  if (depth < 0.002) discard;
  if (!insideCut(vPos)) discard;
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 v = vPos - uCamPos;
  float t = length(v);
  vec3 rd = v / t;
  vec4 scene = texture(uScene, uv);
  if (t > scene.a + 0.03) discard;

  // flow-mapped capillary ripples on top of the simulated surface
  vec2 vel = vData.zw;
  float ph0 = fract(uTime * 0.5), ph1 = fract(uTime * 0.5 + 0.5);
  float w0 = 1.0 - abs(2.0 * ph0 - 1.0);
  vec2 p = vPos.xz * 0.75;
  vec2 g = slope(p - vel * ph0 * 1.2) * w0 + slope(p + 4.3 - vel * ph1 * 1.2) * (1.0 - w0);
  float amp = (0.22 + min(length(vel), 2.0) * 0.4) * uRipple / (1.0 + t * 0.025);
  vec3 n = normalize(vNormal + vec3(-g.x, 0.0, -g.y) * amp);
  if (dot(n, -rd) < 0.02) n = normalize(n - rd * 0.1);

  float thick = max(scene.a - t, 0.0);
  vec2 off = n.xz * 0.045 * clamp(thick, 0.0, 1.0) / (1.0 + t * 0.05);
  vec4 refr = texture(uScene, clamp(uv + off, vec2(0.001), vec2(0.999)));
  if (refr.a < t) refr = scene;
  thick = max(refr.a - t, 0.0);

  vec4 gi = lightAt(vPos + vec3(0.0, 0.8, 0.0));
  float sunVis = gi.a;
  vec3 sunCol = sunColor();

  // caustics dancing on the bed
  vec3 bed = uCamPos + rd * refr.a;
  vec2 cq = bed.xz * 2.4 + n.xz * 1.5;
  float ca = pow(max(0.0, 1.0 - abs(sin(cq.x + sin(cq.y * 1.3 + uTime) + uTime * 0.7) + sin(cq.y * 1.1 + sin(cq.x * 0.9 - uTime * 0.8)))), 6.0);
  float cb = pow(max(0.0, 1.0 - abs(sin((cq.x + cq.y) * 0.8 - uTime * 0.9 + sin(cq.x * 1.7)) + sin((cq.x - cq.y) * 0.9 + uTime * 0.6))), 6.0);
  vec3 under = refr.rgb * (1.0 + (ca + cb) * 0.6 * sunVis * exp(-depth * 1.8) * smoothstep(0.01, 0.15, depth));

  vec3 absorb = exp(-thick * vec3(0.75, 0.3, 0.27) / max(uClarity, 0.1));
  vec3 body = uColWater * (gi.rgb * uAmbient * 2.0 + sunCol * sunVis * uSunInt * 0.55 + 0.02);
  vec3 below = under * absorb + body * (1.0 - exp(-thick * 0.9 / max(uClarity, 0.1)));

  // reflection, traced through the SDF
  vec3 r = reflect(rd, n);
  r.y = abs(r.y);
  vec3 refl = skyColor(r);
  float rt = 0.12;
  for (int i = 0; i < 70; i++) {
    vec3 q = vPos + r * rt;
    if (!insideCut(q)) break;
    float d = vol(q).r;
    if (d < 0.04 + rt * 0.002) {
      vec2 e = vec2(0.3, 0.0);
      vec3 qn = normalize(vec3(vol(q + e.xyy).r - vol(q - e.xyy).r, vol(q + e.yxy).r - vol(q - e.yxy).r, vol(q + e.yyx).r - vol(q - e.yyx).r) + 1e-5);
      vec4 qg = lightAt(q + qn * 0.8);
      vec3 alb = surfaceAt(q, qn, uStyle == 0 ? 0.0 : vol(q).g, 0.0, qg.g, 0.05 + (t + rt) * 0.002).albedo;
      refl = alb * (qg.rgb * uAmbient * 2.3 + sunCol * max(dot(qn, uSunDir), 0.0) * qg.a * 2.1 * uSunInt + 0.02);
      break;
    }
    rt += max(d * 0.8, 0.07);
  }
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(-rd, n), 0.0), 5.0);
  vec3 col = mix(below, refl, clamp(fres, 0.0, 1.0));
  col += sunCol * pow(max(dot(r, uSunDir), 0.0), 350.0) * sunVis * 5.0 * uSunInt;

  // foam: churned water and a lacy shoreline
  vec2 lp = vPos.xz * 7.0 - vel * uTime * 2.0;
  float lace = 0.5 + 0.28 * sin(lp.x + 2.0 * sin(lp.y * 0.6 + uTime)) + 0.22 * sin(lp.y * 1.4 + 1.8 * sin(lp.x * 0.5 - uTime * 1.3));
  lace = smoothstep(0.35, 0.8, lace);
  float shore = (1.0 - smoothstep(0.0, 0.06, depth)) * (uStyle == 2 ? 0.5 : 0.18);
  float foam = clamp(vData.y * 1.3 * (0.35 + lace) + shore * lace, 0.0, 0.92);
  col = mix(col, vec3(0.8, 0.86, 0.86) * (gi.rgb * uAmbient * 1.6 + sunCol * sunVis * uSunInt * 0.7 + 0.08), foam);

  col = mix(refr.rgb, col, smoothstep(0.0, 0.035, depth));
  if (uStyle == 2) {
    float f = (1.0 - exp(-max(t - 12.0, 0.0) * uFog * 0.016)) * (0.25 + 0.75 * clamp((8.0 - vPos.z) / 55.0, 0.0, 1.0));
    col = mix(col, vec3(0.72, 0.79, 0.84), f);
  }
  outColor = vec4(col, t);
}
`;

/* ------------------------------------------------------- particles & grass */

export const PARTICLE_VS = /* glsl */ `${PRECISION}
layout(location = 0) in vec4 aPos;  // xyz, size
layout(location = 1) in vec4 aVel;  // xyz, kind
layout(location = 2) in float aAlpha;
uniform sampler3D uLight;
uniform vec3 uVolMin, uVolSize;
uniform int uSkipLiquid;
${CAMERA}
out vec2 vUv;
out float vT;
out vec4 vInfo; // kind, alpha, seed, streak
out vec4 vGi;

void main() {
  vec2 q = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vec3 c = aPos.xyz;
  float s = aPos.w;
  int kind = int(aVel.w + 0.5);
  vec3 right = uCamMat[0], up = uCamMat[1];
  float streak = 1.0;
  vec3 w;
  if (kind == 2) {
    w = c + vec3(q.x, 0.0, q.y) * s;
  } else if (kind == 0 || kind == 4) {
    vec3 view = normalize(c - uCamPos);
    vec3 dir = aVel.xyz - view * dot(aVel.xyz, view);
    float sp = length(dir);
    dir = sp > 0.05 ? dir / sp : up;
    vec3 side = normalize(cross(dir, view));
    float len = s + min(length(aVel.xyz) * 0.022, 0.4);
    streak = len / s;
    w = c + side * q.x * s + dir * q.y * len;
  } else {
    w = c + (right * q.x + up * q.y) * s;
  }
  vUv = q;
  vT = length(w - uCamPos);
  vInfo = vec4(float(kind), aAlpha, fract(s * 913.7 + aAlpha * 3.1), streak);
  vGi = textureLod(uLight, (c + vec3(0.0, 0.5, 0.0) - uVolMin) / uVolSize, 0.0);
  gl_Position = project(w);
  // liquid is drawn by the selected water renderer instead
  if (uSkipLiquid == 1 && (kind == 0 || kind == 4)) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

export const PARTICLE_FS = /* glsl */ `${PRECISION}
uniform sampler2D uScene;
uniform vec2 uRes;
uniform vec3 uSunDir;
uniform float uSunInt, uAmbient;
uniform mat3 uCamMat;
in vec2 vUv;
in float vT;
in vec4 vInfo;
in vec4 vGi;
out vec4 outColor;

void main() {
  int kind = int(vInfo.x + 0.5);
  float st = texture(uScene, gl_FragCoord.xy / uRes).a;
  float soft = clamp((st - vT) / (kind == 1 ? 0.7 : 0.08), 0.0, 1.0);
  if (soft <= 0.0) discard;
  float r = length(vUv);
  if (r > 1.0) discard;
  vec3 sun = mix(vec3(1.0, 0.55, 0.3), vec3(1.0, 0.94, 0.84), clamp(uSunDir.y * 2.0, 0.0, 1.0)) * vGi.a * uSunInt;
  vec3 amb = vGi.rgb * uAmbient * 2.2 + 0.06;
  float a;
  vec3 col;
  if (kind == 3) {
    vec3 n = uCamMat * vec3(vUv, -sqrt(max(0.0, 1.0 - r * r)));
    col = vec3(0.14, 0.11, 0.085) * (0.85 + 0.15 * vUv.y) * (amb + sun * max(dot(n, uSunDir), 0.0) * 2.0);
    a = smoothstep(1.0, 0.85, r);
  } else if (kind == 1) {
    a = pow(1.0 - r, 2.0) * vInfo.y * 0.55;
    col = vec3(0.86, 0.9, 0.92) * (amb * 0.8 + sun * 0.55);
  } else if (kind == 2) {
    // a little raft of bubbles
    float bub = 0.0;
    for (int i = 0; i < 6; i++) {
      float fi = float(i) * 2.399 + vInfo.z * 6.283;
      vec2 c = vec2(cos(fi), sin(fi)) * (0.15 + 0.1 * float(i));
      float d = length(vUv - c) / (0.3 - 0.025 * float(i));
      bub = max(bub, smoothstep(1.0, 0.75, d) * (0.35 + 0.65 * smoothstep(0.3, 0.9, d)));
    }
    a = bub * vInfo.y;
    col = vec3(0.88, 0.92, 0.92) * (amb * 0.8 + sun * 0.7);
  } else {
    // water drop: bright rim, lens-like centre and a sun glint
    float body = smoothstep(1.0, 0.25, r);
    float glint = smoothstep(0.45, 0.0, length(vUv - vec2(-0.25, 0.3 / vInfo.w)));
    col = vec3(0.72, 0.84, 0.9) * (amb * 0.9 + sun * 0.75) + (sun + amb) * glint * 1.6;
    a = body * vInfo.y * (0.55 + 0.4 * r) / (0.7 + vInfo.w * 0.22);
    if (kind == 4) col *= 1.15;
  }
  a *= soft;
  outColor = vec4(col * a, a);
}
`;

export const GRASS_VS = /* glsl */ `${PRECISION}
layout(location = 0) in vec4 aPos;  // xyz, size
layout(location = 1) in float aSeed;
uniform sampler3D uLight;
uniform vec3 uVolMin, uVolSize;
uniform float uTime;
${CAMERA}
out vec2 vUv;
out float vT;
out float vSeed;
out vec4 vGi;
void main() {
  vec2 q = vec2(float(gl_VertexID & 1) - 0.5, float(gl_VertexID >> 1));
  vec3 view = aPos.xyz - uCamPos;
  vec3 side = normalize(vec3(-view.z, 0.0, view.x));
  float s = aPos.w;
  float sway = sin(uTime * 1.7 + aSeed * 40.0 + aPos.x * 0.6) * 0.09 * q.y * q.y;
  vec3 w = aPos.xyz + side * (q.x * s * 1.5 + sway * s) + vec3(0.0, q.y * s - 0.04, 0.0);
  vUv = q;
  vT = length(w - uCamPos);
  vSeed = aSeed;
  vGi = textureLod(uLight, (aPos.xyz + vec3(0.0, 0.9, 0.0) - uVolMin) / uVolSize, 0.0);
  gl_Position = project(w);
}
`;

export const GRASS_FS = /* glsl */ `${PRECISION}
uniform sampler2D uScene;
uniform vec2 uRes;
uniform vec3 uSunDir, uColMoss;
uniform float uSunInt, uAmbient, uCutY, uCutZ;
in vec2 vUv;
in float vT;
in float vSeed;
in vec4 vGi;
out vec4 outColor;
float hash(float p) { return fract(sin(p * 91.7) * 43758.5453); }
void main() {
  if (texture(uScene, gl_FragCoord.xy / uRes).a < vT - 0.12) discard;
  float hit = 0.0, tip = 0.0;
  for (int i = 0; i < 7; i++) {
    float fi = float(i) + vSeed * 57.0;
    float base = (float(i) - 3.0) * 0.105;
    float len = 0.45 + 0.55 * hash(fi);
    float u = vUv.y / len;
    if (u > 1.0) continue;
    float x = base + (hash(fi + 3.0) - 0.5) * 0.5 * u * u;
    if (abs(vUv.x - x) < 0.034 * (1.0 - u)) { hit = 1.0; tip = u; }
  }
  if (hit < 0.5) discard;
  vec3 alb = uColMoss * mix(0.6, 1.9, tip) * (0.75 + 0.6 * hash(vSeed * 7.0));
  alb.r *= 1.0 + step(0.8, hash(vSeed * 3.0)) * 1.2;
  vec3 lin = vGi.rgb * uAmbient * 2.4 + vec3(1.0, 0.93, 0.8) * vGi.a * uSunInt * (0.5 + 0.9 * tip) + 0.02;
  outColor = vec4(alb * lin, vT);
}
`;

/* --------------------------------------------------------------------- post */

export const POST_FS = /* glsl */ `${PRECISION}
uniform sampler2D uImage;
uniform vec2 uOut;
uniform float uExposure, uBloom;
uniform int uRaw;
out vec4 outColor;
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
  vec2 uv = gl_FragCoord.xy / uOut;
  vec3 col = texture(uImage, uv).rgb;
  if (uRaw == 0) {
    vec2 px = 1.0 / vec2(textureSize(uImage, 0));
    // cheap anti-aliasing of the upscaled image
    vec3 around = texture(uImage, uv + px * vec2(0.6, 0.25)).rgb + texture(uImage, uv - px * vec2(0.6, 0.25)).rgb
                + texture(uImage, uv + px * vec2(-0.25, 0.6)).rgb + texture(uImage, uv - px * vec2(-0.25, 0.6)).rgb;
    vec3 sharp = col + (col - around * 0.25) * 0.25;
    col = max(sharp, vec3(0.0));
    vec3 glow = vec3(0.0);
    for (int l = 3; l <= 6; l++) {
      vec2 o = px * exp2(float(l)) * 0.5;
      float fl = float(l);
      glow += max(textureLod(uImage, uv + o, fl).rgb - 0.55, 0.0) + max(textureLod(uImage, uv - o, fl).rgb - 0.55, 0.0)
            + max(textureLod(uImage, uv + vec2(o.x, -o.y), fl).rgb - 0.55, 0.0) + max(textureLod(uImage, uv + vec2(-o.x, o.y), fl).rgb - 0.55, 0.0);
    }
    col += glow * 0.0625 * uBloom;
    col = aces(col * uExposure);
    col = pow(col, vec3(0.4545));
  }
  vec2 v = uv - 0.5;
  col *= 1.0 - dot(v, v) * 0.35;
  col += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  outColor = vec4(col, 1.0);
}
`;
