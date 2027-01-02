import { PRECISION } from "./common";
import { MATERIAL } from "./material";

/** Raymarches the baked SDF. Output: rgb = linear HDR colour, a = ray distance. */
export const SCENE_FS = /* glsl */ `${PRECISION}
${MATERIAL}

uniform vec2 uRes;
uniform vec2 uJitter;
uniform vec3 uCamPos;
uniform mat3 uCamMat;
uniform float uTanFov;
uniform int uOrtho;
uniform float uSeedT;
uniform float uDetail;
uniform int uOutside;
uniform int uShadows;
uniform float uLanterns;
uniform float uHeadlamp;
uniform float uShafts;
uniform int uDebug;
uniform float uVoxel;
uniform vec4 uLights[24];
uniform int uLightCount;

out vec4 outColor;

float map(vec3 p) { return vol(p).r; }

vec2 boxHit(vec3 ro, vec3 rd) {
  vec3 bmin = uVolMin + 0.15;
  vec3 bmax = min(uVolMin + uVolSize - 0.15, vec3(1e3, uCutY, uCutZ));
  vec3 inv = 1.0 / (rd + vec3(1e-6));
  vec3 t0 = (bmin - ro) * inv, t1 = (bmax - ro) * inv;
  vec3 tn = min(t0, t1), tf = max(t0, t1);
  return vec2(max(max(tn.x, tn.y), tn.z), min(min(tf.x, tf.y), tf.z));
}

float march(vec3 ro, vec3 rd, float tmin, float tmax, out int steps) {
  float t = tmin;
  steps = 0;
  for (int i = 0; i < 320; i++) {
    steps = i;
    float d = map(ro + rd * t);
    float eps = 0.006 + t * 0.0007;
    if (d < eps) return t;
    t += max(d * (uStyle == 0 ? 0.78 : 0.62), eps);
    if (t > tmax) return -1.0;
  }
  return t;
}

float softShadow(vec3 ro, vec3 rd, float maxT, float k, int n) {
  float res = 1.0;
  float t = 0.2;
  for (int i = 0; i < 90; i++) {
    if (i >= n) break;
    vec3 p = ro + rd * t;
    if (t > maxT || !insideCut(p)) break;
    float d = vol(p).r;
    res = min(res, k * d / t);
    if (res < 0.01) return 0.0;
    t += clamp(d * 0.8, 0.14, 2.0);
  }
  return clamp(res, 0.0, 1.0);
}

float calcAO(vec3 p, vec3 n) {
  float occ = 0.0, w = 1.0;
  for (int i = 0; i < 5; i++) {
    float h = 0.12 + 0.42 * float(i);
    float d = vol(p + n * h).r;
    occ += max(0.0, h - d) * w / h;
    w *= 0.75;
  }
  return clamp(1.0 - occ * 0.4, 0.0, 1.0);
}

vec3 calcNormal(vec3 p, float t) {
  float e = max(uVoxel * 0.45, t * 0.001);
  vec2 k = vec2(1.0, -1.0);
  vec3 n = normalize(
    k.xyy * map(p + k.xyy * e) + k.yyx * map(p + k.yyx * e) +
    k.yxy * map(p + k.yxy * e) + k.xxx * map(p + k.xxx * e));
  return n;
}

vec3 shade(vec3 p, vec3 rd, float t, out vec3 nOut) {
  vec3 n = calcNormal(p, t);
  nOut = n;
  vec2 v = vol(p);
  vec4 gi = lightAt(p + n * 0.8);
  float open = clamp(dot(gi.rgb, vec3(0.5, 0.9, 0.7)), 0.0, 1.0);
  float sand = uStyle == 0 ? 0.0 : smoothstep(0.35, 0.75, v.g) * smoothstep(0.25, 0.7, n.y);
  float pathW = uStyle == 3 ? textureLod(uVol, (p - uVolMin) / uVolSize, 0.0).b : 0.0;
  float fw = t * 2.0 * uTanFov / uRes.y / max(0.4, abs(dot(n, rd)));
  if (uOrtho == 1) fw = uVolSize.x / uRes.x;
  Surf s = surfaceAt(p, n, sand, pathW, open, fw);
  s.albedo = mix(surfaceAt(p, n, sand, pathW, open, 10.0).albedo, s.albedo, clamp(uDetail * 1.8, 0.0, 1.0));
  vec3 alb = s.albedo;
  float wet = s.wet;
  vec3 V = -rd;
  float ao = calcAO(p, n);
  float ndl = max(dot(s.n, uSunDir), 0.0);
  float sh = 0.0;
  // a section cut must not let the sun into what used to be covered
  bool cut = uCutY < uVolMin.y + uVolSize.y - 0.5;
  if (ndl > 0.0) sh = uShadows == 1 && !cut ? softShadow(p + n * 0.22, uSunDir, 70.0, 12.0, 90) : gi.a;
  vec3 sunCol = sunColor();
  if (cut && uStyle != 0) sunCol *= 0.6;
  vec3 lin = sunCol * ndl * sh * 2.1 * uSunInt * (uStyle == 0 ? 1.0 : mix(1.0, 0.65, smoothstep(0.45, 0.95, open)));

  // sky-lit places need less fill than the deep cave
  float amb = uAmbient * (uStyle == 0 ? 1.0 : mix(1.0, 0.3, smoothstep(0.45, 0.95, open)));
  lin += gi.rgb * amb * 2.3 * (0.3 + 0.7 * ao);
  vec3 spec = vec3(0.0);
  lin += vec3(0.022, 0.019, 0.02) * uAmbient * ao * (uStyle == 1 ? vec3(1.6, 1.0, 0.7) : vec3(1.0));

  if (uLanterns > 0.01) {
    for (int i = 0; i < 24; i++) {
      if (i >= uLightCount) break;
      vec4 L = uLights[i];
      vec3 lv = L.xyz - p;
      float dist = length(lv);
      float reach = L.w * 1.7;
      if (dist > reach) continue;
      vec3 ld = lv / dist;
      float fall = pow(1.0 - dist / reach, 2.0) / (1.0 + dist * dist * 0.035);
      float nl = max(dot(s.n, ld), 0.0);
      if (nl * fall < 0.002) continue;
      float sv = softShadow(p + n * 0.25, ld, dist - 0.4, 7.0, 24);
      lin += vec3(1.0, 0.5, 0.17) * nl * sv * fall * 5.5 * uLanterns * (0.4 + 0.6 * ao);
      spec += vec3(1.0, 0.5, 0.17) * gloss(s, ld, V) * sv * fall * 2.5 * uLanterns;
    }
  }
  float hd = length(p - uCamPos);
  vec3 lamp = vec3(0.85, 0.86, 0.95) * uHeadlamp * (1.0 - open) * 2.4 / (1.0 + hd * hd * 0.02);
  lin += lamp * max(dot(s.n, V), 0.0) * ao;
  spec += lamp * gloss(s, V, V) * ao * 1.5;

  spec += sunCol * gloss(s, uSunDir, V) * sh * 2.4 * uSunInt;
  // the clear coat also mirrors the ambient light at grazing angles
  float fc = 0.04 + 0.96 * pow(1.0 - max(dot(s.n, V), 0.0), 5.0);
  vec3 envC = gi.rgb * amb * 1.6 + vec3(0.015);
  spec += envC * (fc * s.coat * 0.7 + s.spec * 0.5) * ao;

  vec3 col = alb * lin * (1.0 - fc * s.coat * 0.5) + spec;
  vec3 r = reflect(rd, s.n);

  // wet rock and the mirror-like film on a beach
  if (wet > 0.05) {
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(-rd, n), 0.0), 5.0);
    vec3 refl = skyColor(r);
    float rt = 0.25;
    for (int i = 0; i < 40; i++) {
      vec3 q = p + r * rt;
      if (!insideCut(q)) break;
      float h = vol(q).r;
      if (h < 0.06) { refl = mix(uColA, uColB, 0.6) * (lightAt(q - r * 0.6).rgb * 2.0 * uAmbient + 0.03); break; }
      rt += max(h, 0.22);
    }
    col = mix(col, refl, clamp(fres * wet * (sand > 0.5 ? 1.2 : 0.6), 0.0, 0.7));
  }
  return col;
}

vec3 applyFog(vec3 col, vec3 p, float t, vec3 rd) {
  float f;
  vec3 fc;
  if (uStyle == 2) {
    // sea haze rolling in from the far side
    float depth = clamp((8.0 - p.z) / 55.0, 0.0, 1.0);
    f = (1.0 - exp(-max(t - 12.0, 0.0) * uFog * 0.016)) * (0.25 + 0.75 * depth);
    fc = vec3(0.72, 0.79, 0.84);
  } else {
    float open = clamp(lightAt(p).g * 1.4, 0.0, 1.0);
    f = 1.0 - exp(-max(t - (uStyle == 0 ? 40.0 : 22.0), 0.0) * uFog * 0.0085);
    f *= 0.1 + 0.9 * open;
    fc = mix(vec3(0.46, 0.55, 0.68), vec3(0.85, 0.62, 0.42), pow(max(dot(rd, uSunDir), 0.0), 4.0));
    fc *= clamp(uSunDir.y * 1.8 + 0.25, 0.2, 1.0);
  }
  // looking in from above the block: keep the diorama readable
  if (uCamPos.y > uVolMin.y + uVolSize.y) f *= 0.15;
  return mix(col, fc, f);
}

/** single scattering of sunlight in dusty / misty air */
vec3 shafts(vec3 ro, vec3 rd, float tmax, float jitter) {
  if (uShafts < 0.01) return vec3(0.0);
  float len = min(tmax, 55.0);
  float stp = len / 40.0;
  float acc = 0.0;
  for (int i = 0; i < 40; i++) {
    vec3 p = ro + rd * (stp * (float(i) + jitter));
    if (!insideCut(p)) continue;
    float v = lightAt(p).a;
    v *= v;
    float dust = 0.95 + 0.35 * sin(p.x * 0.7 + p.y * 0.4 + uSeedT * 0.2) * sin(p.z * 0.6 - p.y * 0.5);
    acc += v * dust * stp;
  }
  float g = 0.45;
  float phase = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * dot(rd, uSunDir), 1.5);
  return sunColor() * acc * phase * uShafts * uSunInt * (uStyle == 0 ? 0.0022 : 0.0052);
}

vec3 capColor(vec3 p) {
  vec3 col = surfaceAt(p, vec3(0.0, 0.0, 1.0), 0.0, 0.0, 0.0, 10.0).albedo * 0.55;
  float hatch = step(0.86, fract((p.x + p.y + p.z) * 0.7));
  col *= 1.0 - hatch * 0.35;
  float edge = 1.0 - smoothstep(0.0, 0.35, -vol(p).r);
  return mix(col, vec3(0.95, 0.72, 0.38), edge * 0.75);
}

/** open country beyond the edge of the SDF block */
vec3 outerGround(vec3 p, vec3 rd, float t) {
  vec3 n = vec3(0.0, 1.0, 0.0);
  Surf s = surfaceAt(p, n, 1.0, 0.0, 1.0, t * 2.0 * uTanFov / uRes.y / max(0.15, -rd.y));
  vec4 gi = lightAt(clamp(vec3(p.x, 2.0, p.z), uVolMin + 1.0, uVolMin + uVolSize - 1.0));
  vec3 lin = sunColor() * max(uSunDir.y, 0.0) * 1.4 * uSunInt + vec3(0.5, 0.62, 0.85) * uAmbient * 0.22;
  vec3 col = s.albedo * lin + sunColor() * gloss(s, uSunDir, -rd) * uSunInt;
  float f = 1.0 - exp(-max(t - 30.0, 0.0) * (0.004 + uFog * 0.006));
  return mix(col, skyColor(normalize(vec3(rd.x, 0.02, rd.z))), f);
}

void main() {
  vec2 uv = (gl_FragCoord.xy + uJitter) / uRes;
  vec3 ro, rd;
  if (uOrtho == 1) {
    ro = vec3(uVolMin.x + uv.x * uVolSize.x, uVolMin.y + uVolSize.y - 0.2, uVolMin.z + (1.0 - uv.y) * uVolSize.z);
    rd = normalize(vec3(0.0001, -1.0, 0.0001));
  } else {
    vec2 ndc = uv * 2.0 - 1.0;
    ndc.x *= uRes.x / uRes.y;
    ro = uCamPos;
    rd = normalize(uCamMat * vec3(ndc * uTanFov, 1.0));
  }

  vec2 bh = boxHit(ro, rd);
  bool hitBox = bh.y > max(bh.x, 0.0);
  float t = -1.0;
  vec3 col = vec3(0.0);
  int steps = 0;
  if (hitBox) {
    float tStart = max(bh.x, 0.02);
    vec3 ps = ro + rd * tStart;
    if (bh.x > 0.0 && map(ps) < -0.02) {
      t = tStart;
      col = capColor(ps);
    } else {
      t = march(ro, rd, tStart, bh.y, steps);
      if (t > 0.0) {
        vec3 p = ro + rd * t;
        vec3 n;
        col = shade(p, rd, t, n);
        if (uDebug == 2) col = n * 0.5 + 0.5;
        else if (uDebug == 4) col = vec3(calcAO(p, n));
        else if (uDebug == 5) col = lightAt(p + n * 0.8).rgb * 2.0;
        else if (uOrtho == 0) col = applyFog(col, p, t, rd);
      }
    }
  }
  if (uOutside == 1 && uOrtho == 0 && rd.y < -0.001 && uCutY >= uVolMin.y + uVolSize.y - 0.5) {
    float tg = -ro.y / rd.y;
    vec3 g = ro + rd * tg;
    bool beyond = any(lessThan(g.xz, uVolMin.xz + 0.2)) || any(greaterThan(g.xz, uVolMin.xz + uVolSize.xz - 0.2));
    if (tg > 0.0 && tg < 400.0 && beyond && (t < 0.0 || tg < t)) {
      t = tg;
      col = outerGround(g, rd, tg);
    }
  }
  if (t < 0.0) {
    col = skyColor(rd);
    // open sea beyond the block
    if (uStyle == 2 && uWater == 1 && rd.y < -0.002) {
      float tw = (uWaterLevel - ro.y) / rd.y;
      vec3 w = ro + rd * tw;
      vec3 n = normalize(vec3(0.06 * sin(w.x * 0.9 + w.z * 0.4 + uSeedT) + 0.03 * sin(w.x * 2.3 - uSeedT * 1.7), 1.0,
                              0.06 * sin(w.z * 1.1 - w.x * 0.3 + uSeedT * 1.3) + 0.03 * sin(w.z * 2.7 + uSeedT * 2.0)));
      float fres = 0.04 + 0.96 * pow(1.0 - max(dot(-rd, n), 0.0), 5.0);
      col = mix(uColWater * 0.6, skyColor(reflect(rd, n)), fres);
      col = mix(col, vec3(0.78, 0.84, 0.88), 1.0 - exp(-tw * 0.012));
    }
    t = 500.0;
  }
  if (uOrtho == 0 && uDebug == 0) {
    float jitter = fract(sin(dot(gl_FragCoord.xy + uJitter * 31.0, vec2(12.9898, 78.233))) * 43758.5453);
    col += shafts(ro, rd, t, jitter);
    if (uLanterns > 0.01) {
      for (int i = 0; i < 24; i++) {
        if (i >= uLightCount) break;
        vec3 lv = uLights[i].xyz - ro;
        float tl = dot(lv, rd);
        if (tl < 0.0 || tl > t || uLights[i].y > uCutY) continue;
        float d2 = dot(lv, lv) - tl * tl;
        col += vec3(1.0, 0.55, 0.2) * uLanterns * (exp(-d2 * 28.0) * 1.6 + exp(-d2 * 1.4) * 0.07);
      }
    }
  }
  if (uDebug == 1 && abs(rd.y) > 0.001) {
    float sy = uCutY < uVolMin.y + uVolSize.y - 0.5 ? uCutY - 0.05 : 4.0;
    float ts = (sy - ro.y) / rd.y;
    vec3 sp = ro + rd * ts;
    if (ts > 0.0 && all(greaterThan(sp.xz, uVolMin.xz)) && all(lessThan(sp.xz, uVolMin.xz + uVolSize.xz))) {
      float d = vol(sp).r;
      vec3 c = d > 0.0 ? vec3(0.95, 0.55, 0.2) : vec3(0.25, 0.6, 0.95);
      c *= 0.35 + 0.65 * exp(-abs(d) * 0.9);
      c *= 0.82 + 0.18 * cos(d * 12.566);
      c = mix(c, vec3(1.0), 1.0 - smoothstep(0.0, 0.08, abs(d)));
      col = mix(col, c, 0.88);
    }
  }
  if (uDebug == 3) {
    float s = float(steps) / 160.0;
    col = vec3(s, s * s, 0.12 + 0.2 * (1.0 - s));
  }
  outColor = vec4(col, t);
}
`;
