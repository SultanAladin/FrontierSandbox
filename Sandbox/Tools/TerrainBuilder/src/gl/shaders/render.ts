import { PRECISION } from "./common";

/** Raymarches the baked SDF volume. */
export const RENDER_FS = /* glsl */ `${PRECISION}
uniform sampler3D uVol;
uniform sampler3D uNoise;
uniform vec3 uVolMin;
uniform vec3 uVolSize;

uniform vec2 uRes;
uniform vec3 uCamPos;
uniform mat3 uCamMat;
uniform float uTanFov;
uniform int uOrtho;
uniform float uTime;

uniform vec3 uSunDir;
uniform float uSunInt;
uniform float uAmbient;
uniform float uExposure;
uniform float uFog;
uniform float uDetail;
uniform float uMoss;
uniform int uShadows;
uniform int uWater;
uniform float uWaterLevel;
uniform float uLanterns;
uniform float uHeadlamp;
uniform float uCutY;
uniform float uCutZ;
uniform int uDebug;
uniform float uVoxel;

uniform vec3 uColA, uColB, uColC, uColTop, uColMoss, uColWater;

uniform vec4 uLights[24];
uniform int uLightCount;

out vec4 outColor;

vec4 nz(vec3 p) { return textureLod(uNoise, p * 0.125, 0.0); }

vec2 vol(vec3 p) { return textureLod(uVol, (p - uVolMin) / uVolSize, 0.0).rg; }

float detailNoise(vec3 p) {
  vec4 a = nz(p * 0.55);
  vec4 b = nz(p * 1.6 + 2.0);
  float crack = 1.0 - smoothstep(0.0, 0.09, a.b);
  return (a.g - 0.45) * 0.14 + (b.r - 0.5) * 0.08 + crack * 0.05;
}

float map(vec3 p) {
  float d = vol(p).r;
  if (d < 0.7) d += detailNoise(p) * uDetail;
  return d;
}

bool insideCut(vec3 p) {
  vec3 mx = uVolMin + uVolSize;
  return all(greaterThan(p, uVolMin)) && p.x < mx.x && p.y < min(mx.y, uCutY) && p.z < min(mx.z, uCutZ);
}

vec2 boxHit(vec3 ro, vec3 rd) {
  vec3 bmin = uVolMin + 0.15;
  vec3 bmax = min(uVolMin + uVolSize - 0.15, vec3(1e3, uCutY, uCutZ));
  vec3 inv = 1.0 / (rd + vec3(1e-6));
  vec3 t0 = (bmin - ro) * inv, t1 = (bmax - ro) * inv;
  vec3 tn = min(t0, t1), tf = max(t0, t1);
  return vec2(max(max(tn.x, tn.y), tn.z), min(min(tf.x, tf.y), tf.z));
}

vec3 skyColor(vec3 rd) {
  float up = clamp(rd.y, 0.0, 1.0);
  float day = clamp(uSunDir.y * 2.2, 0.0, 1.0);
  vec3 horizon = mix(vec3(0.75, 0.36, 0.2), vec3(0.55, 0.68, 0.82), day);
  vec3 zenith = mix(vec3(0.08, 0.09, 0.2), vec3(0.13, 0.29, 0.58), day);
  vec3 col = mix(horizon, zenith, pow(up, 0.55));
  float s = max(dot(rd, uSunDir), 0.0);
  col += vec3(1.0, 0.72, 0.42) * (pow(s, 900.0) * 6.0 + pow(s, 12.0) * 0.18) * uSunInt;
  // soft clouds
  if (rd.y > 0.02) {
    vec2 cp = rd.xz / (rd.y + 0.15);
    float c = nz(vec3(cp * 0.55, 0.3)).r * 0.65 + nz(vec3(cp * 1.7, 0.8)).a * 0.35;
    col = mix(col, horizon * 1.25, smoothstep(0.52, 0.75, c) * 0.55 * smoothstep(0.02, 0.25, rd.y));
  }
  // dark void below the horizon frames the diorama
  col = mix(col, vec3(0.035, 0.04, 0.052), smoothstep(0.0, -0.22, rd.y));
  return col;
}

float march(vec3 ro, vec3 rd, float tmin, float tmax, out int steps) {
  float t = tmin;
  steps = 0;
  for (int i = 0; i < 260; i++) {
    steps = i;
    float d = map(ro + rd * t);
    float eps = 0.006 + t * 0.0007;
    if (d < eps) return t;
    t += max(d * 0.78, eps);
    if (t > tmax) return -1.0;
  }
  return t;
}

float softShadow(vec3 ro, vec3 rd, float maxT, float k, int n) {
  float res = 1.0;
  float t = 0.25;
  for (int i = 0; i < 72; i++) {
    if (i >= n) break;
    vec3 p = ro + rd * t;
    if (t > maxT || !insideCut(p)) break;
    float d = vol(p).r;
    res = min(res, k * d / t);
    if (res < 0.01) return 0.0;
    t += clamp(d, 0.18, 2.2);
  }
  return clamp(res, 0.0, 1.0);
}

float calcAO(vec3 p, vec3 n) {
  float occ = 0.0, w = 1.0;
  for (int i = 0; i < 5; i++) {
    float h = 0.18 + 0.52 * float(i);
    float d = vol(p + n * h).r;
    occ += max(0.0, h - d) * w / h;
    w *= 0.72;
  }
  return clamp(1.0 - occ * 0.42, 0.0, 1.0);
}

vec3 calcNormal(vec3 p, float t) {
  float e = max(uVoxel * 0.45, t * 0.001);
  vec2 k = vec2(1.0, -1.0);
  vec3 n = normalize(
    k.xyy * map(p + k.xyy * e) + k.yyx * map(p + k.yyx * e) +
    k.yxy * map(p + k.yxy * e) + k.xxx * map(p + k.xxx * e));
  // fine grain bump
  if (uDetail > 0.01 && t < 70.0) {
    vec3 q = p * 3.4;
    const float h = 0.08;
    float b = nz(q).r;
    vec3 g = vec3(nz(q + vec3(h, 0, 0)).r - b, nz(q + vec3(0, h, 0)).r - b, nz(q + vec3(0, 0, h)).r - b) / h;
    n = normalize(n - (g - n * dot(g, n)) * 0.16 * uDetail * (1.0 - t / 70.0));
  }
  return n;
}

vec3 rockAlbedo(vec3 p, vec3 n, float encl) {
  vec4 low = nz(p * 0.09);
  vec4 mid = nz(p * 0.41);
  float y = p.y + (low.r - 0.5) * 3.0 + (mid.a - 0.5) * 0.7;
  float s1 = nz(vec3(1.3, y * 0.33, 4.7)).r;
  float s2 = nz(vec3(5.1, y * 1.05, 2.2)).a;
  vec3 col = mix(uColA, uColB, smoothstep(0.4, 0.62, s1));
  col = mix(col, uColC, smoothstep(0.55, 0.7, s2) * 0.85);
  col *= 0.8 + 0.4 * nz(p * 1.9).r;
  col *= 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.1, nz(p * 0.55).b));
  // desert varnish streaks on steep faces
  float streak = nz(vec3(p.x * 0.75, p.y * 0.07, p.z * 0.75)).r;
  col *= 1.0 - smoothstep(0.52, 0.72, streak) * (1.0 - abs(n.y)) * 0.4;
  // sediment on flat ground
  float flatness = smoothstep(0.72, 0.93, n.y);
  vec3 sed = uColTop * (0.82 + 0.35 * nz(p * 2.6).a);
  col = mix(col, sed, flatness * (1.0 - encl * 0.65) * (0.55 + 0.45 * smoothstep(0.35, 0.65, mid.r)));
  // moss and scrub
  float mossN = nz(p * 0.31 + 7.0).r * 0.6 + nz(p * 1.4).a * 0.4;
  float moss = smoothstep(0.35, 0.8, n.y) * smoothstep(0.72 - uMoss * 0.36, 0.8 - uMoss * 0.36, mossN);
  col = mix(col, uColMoss * (0.6 + nz(p * 4.0).r), moss * step(0.005, uMoss) * (1.0 - encl));
  // cool damp cave rock
  col = mix(col, col * vec3(0.82, 0.76, 0.74), encl);
  return col;
}

vec3 shade(vec3 p, vec3 rd, float t, out vec3 nOut) {
  vec3 n = calcNormal(p, t);
  nOut = n;
  float encl = vol(p + n * 0.45).g;
  vec3 alb = rockAlbedo(p, n, encl);
  float wet = uWater == 1 ? 1.0 - smoothstep(0.0, 0.7, p.y - uWaterLevel) : 0.0;
  alb *= 1.0 - wet * 0.45;

  float ao = calcAO(p, n);
  float ndl = max(dot(n, uSunDir), 0.0);
  float sh = 1.0;
  if (ndl > 0.0) {
    if (uShadows == 1) sh = softShadow(p + n * 0.25, uSunDir, 60.0, 9.0, 72);
    else sh = 1.0 - encl;
    // a section cut would otherwise let the sun into buried caves
    sh *= 1.0 - smoothstep(0.5, 0.9, encl) * 0.85;
  }
  vec3 sunCol = mix(vec3(1.0, 0.55, 0.3), vec3(1.0, 0.94, 0.84), clamp(uSunDir.y * 2.0, 0.0, 1.0));
  vec3 lin = sunCol * ndl * sh * 2.1 * uSunInt;

  float openness = mix(1.0, 0.07, encl);
  lin += vec3(0.36, 0.48, 0.72) * (0.55 + 0.45 * n.y) * ao * 0.6 * uAmbient * openness;
  lin += vec3(0.55, 0.34, 0.2) * max(0.0, -n.y * 0.5 + 0.5) * ao * 0.25 * uAmbient * openness;
  lin += vec3(0.045, 0.038, 0.045) * ao * uAmbient;

  // cave lanterns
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
      float nl = max(dot(n, ld), 0.0);
      if (nl * fall < 0.004) continue;
      float s = softShadow(p + n * 0.25, ld, dist - 0.4, 7.0, 20);
      lin += vec3(1.0, 0.52, 0.2) * nl * s * fall * 4.4 * uLanterns * (0.4 + 0.6 * ao);
    }
  }
  // explorer headlamp, only where it is dark
  float hd = length(p - uCamPos);
  lin += vec3(0.85, 0.86, 0.95) * uHeadlamp * encl * max(dot(n, -rd), 0.0) * 3.2 / (1.0 + hd * hd * 0.02) * (0.35 + 0.65 * ao);

  vec3 col = alb * lin;
  float spec = pow(max(dot(reflect(rd, n), uSunDir), 0.0), 40.0);
  col += sunCol * spec * sh * (0.04 + wet * 0.5) * uSunInt;
  return col;
}

vec3 applyFog(vec3 col, vec3 p, float t, vec3 rd) {
  float encl = vol(p).g;
  float f = 1.0 - exp(-max(t - 40.0, 0.0) * uFog * 0.0085);
  f *= 1.0 - encl * 0.9;
  vec3 fc = mix(vec3(0.46, 0.55, 0.68), vec3(0.85, 0.62, 0.42), pow(max(dot(rd, uSunDir), 0.0), 4.0));
  return mix(col, fc * clamp(uSunDir.y * 1.8 + 0.25, 0.2, 1.0), f);
}

vec3 capColor(vec3 p) {
  // hatched strata for section cuts through solid rock
  float y = p.y + (nz(p * 0.09).r - 0.5) * 3.0;
  float s = nz(vec3(1.3, y * 0.33, 4.7)).r;
  vec3 col = mix(uColA, uColC, smoothstep(0.4, 0.65, s)) * 0.5;
  col *= 0.75 + 0.5 * nz(p * 1.5).g;
  float hatch = step(0.86, fract((p.x + p.y + p.z) * 0.7));
  col *= 1.0 - hatch * 0.35;
  float edge = 1.0 - smoothstep(0.0, 0.35, -vol(p).r);
  return mix(col, vec3(0.95, 0.72, 0.38), edge * 0.75);
}

vec3 render(vec3 ro, vec3 rd) {
  vec3 bg = skyColor(rd);
  vec2 bh = boxHit(ro, rd);
  bool hitBox = bh.y > max(bh.x, 0.0);
  float t = -1.0;
  vec3 col = bg;
  vec3 p = ro;
  int steps = 0;
  float tStart = max(bh.x, 0.02);

  if (hitBox) {
    vec3 ps = ro + rd * tStart;
    if (map(ps) < -0.02 && bh.x > 0.0) {
      t = tStart;
      p = ps;
      col = capColor(p);
      if (uOrtho == 0) col = applyFog(col, p, t, rd);
    } else {
      t = march(ro, rd, tStart, bh.y, steps);
      if (t > 0.0) {
        p = ro + rd * t;
        vec3 n;
        col = shade(p, rd, t, n);
        if (uDebug == 2) col = n * 0.5 + 0.5;
        else if (uDebug == 4) col = vec3(calcAO(p, n));
        else if (uOrtho == 0) col = applyFog(col, p, t, rd);
      }
    }
  }

  // water surface
  if (uWater == 1 && rd.y < -0.001 && ro.y > uWaterLevel && uWaterLevel < uCutY) {
    float tw = (uWaterLevel - ro.y) / rd.y;
    vec3 w = ro + rd * tw;
    if (abs(w.x) < 47.3 && w.z > -47.3 && w.z < min(47.3, uCutZ) && (t < 0.0 || tw < t) && vol(w).r > 0.0) {
      vec2 o = vec2(0.12, 0.0);
      vec3 q = w * vec3(0.9, 0.0, 0.9) + vec3(uTime * 0.22, uTime * 0.12, uTime * 0.09);
      float h0 = nz(q).r;
      vec3 wn = normalize(vec3(-(nz(q + o.xyy).r - h0), 0.24, -(nz(q + o.yyx).r - h0)));
      float depth = t < 0.0 ? 8.0 : t - tw;
      float fres = 0.03 + 0.97 * pow(1.0 - max(dot(-rd, wn), 0.0), 5.0);
      vec3 rr = reflect(rd, wn);
      vec3 refl = skyColor(rr);
      // cheap reflection march
      float rt = 0.3;
      for (int i = 0; i < 48; i++) {
        vec3 rp = w + rr * rt;
        if (!insideCut(rp)) break;
        float dd = vol(rp).r;
        if (dd < 0.05) { refl = rockAlbedo(rp, vec3(0.0, 0.3, 0.9), 0.0) * 0.6 * (1.0 - vol(rp).g * 0.9); break; }
        rt += max(dd, 0.2);
      }
      float encl = vol(w).g;
      refl *= 1.0 - encl * 0.9;
      float sh = uShadows == 1 ? softShadow(w, uSunDir, 40.0, 9.0, 40) : 1.0;
      vec3 deep = uColWater * (0.25 + 0.75 * sh) * (1.0 - encl * 0.8);
      float ext = 1.0 - exp(-depth * 0.85);
      vec3 wc = mix(col * vec3(0.65, 0.9, 0.85), deep, ext);
      wc = mix(wc, refl, clamp(fres + 0.06, 0.0, 1.0));
      wc += vec3(1.0, 0.85, 0.6) * pow(max(dot(rr, uSunDir), 0.0), 220.0) * sh * 3.0 * (1.0 - encl);
      float foam = (1.0 - smoothstep(0.0, 0.28, vol(w).r)) * smoothstep(0.4, 0.65, nz(w * 2.2 + uTime * 0.2).r);
      wc = mix(wc, vec3(0.75, 0.82, 0.82) * (0.3 + 0.7 * sh), foam * 0.6);
      col = applyFog(wc, w, tw, rd);
      t = tw;
    }
  }

  // lantern glow (analytic in-scattering)
  if (uOrtho == 0 && uLanterns > 0.01) {
    float limit = t > 0.0 ? t : 200.0;
    for (int i = 0; i < 24; i++) {
      if (i >= uLightCount) break;
      vec3 lv = uLights[i].xyz - ro;
      float tl = dot(lv, rd);
      if (tl < 0.0 || tl > limit || uLights[i].y > uCutY) continue;
      float d2 = dot(lv, lv) - tl * tl;
      col += vec3(1.0, 0.55, 0.2) * uLanterns * (exp(-d2 * 28.0) * 1.6 + exp(-d2 * 1.4) * 0.07);
    }
  }

  // SDF inspector: a slice plane showing the distance field
  if (uDebug == 1 && abs(rd.y) > 0.001) {
    float sy = uCutY < uVolMin.y + uVolSize.y - 0.5 ? uCutY - 0.05 : 13.0;
    float ts = (sy - ro.y) / rd.y;
    vec3 sp = ro + rd * ts;
    if (ts > 0.0 && abs(sp.x) < 48.0 && abs(sp.z) < 48.0) {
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
  return col;
}

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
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
  vec3 col = render(ro, rd);
  if (uDebug == 0 || uOrtho == 1) {
    col = aces(col * uExposure);
    col = pow(col, vec3(0.4545));
  }
  if (uOrtho == 0) {
    vec2 v = uv - 0.5;
    col *= 1.0 - dot(v, v) * 0.35;
  }
  col += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  outColor = vec4(col, 1.0);
}
`;
