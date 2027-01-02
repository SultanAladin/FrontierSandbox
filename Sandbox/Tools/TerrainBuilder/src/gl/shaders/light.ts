import { PRECISION } from "./common";

/**
 * Baked irradiance volume: rgb = sky light + one bounce of sun, a = sun visibility.
 * Refined progressively, every pass uses a rotated set of rays.
 */
export const LIGHT_FS = /* glsl */ `${PRECISION}
uniform sampler3D uVol;
uniform vec3 uVolMin, uVolSize, uRes;
uniform float uSlice;
uniform float uPass;
uniform vec3 uSunDir, uSunCol, uSkyCol, uAlbedo, uFloorAlbedo;
uniform int uOpenSides;
out vec4 outColor;

float sdf(vec3 p) { return textureLod(uVol, (p - uVolMin) / uVolSize, 0.0).r; }
bool inside(vec3 p) { vec3 u = (p - uVolMin) / uVolSize; return all(greaterThan(u, vec3(0.002))) && all(lessThan(u, vec3(0.998))); }

float sunVis(vec3 p) {
  float t = 0.5, res = 1.0;
  for (int i = 0; i < 48; i++) {
    vec3 q = p + uSunDir * t;
    if (!inside(q)) return res;
    float d = sdf(q);
    if (d < 0.04) return 0.0;
    res = min(res, 5.0 * d / t);
    t += clamp(d, 0.35, 2.4);
  }
  return res;
}

void main() {
  vec3 p = uVolMin + vec3(gl_FragCoord.xy, uSlice + 0.5) / uRes * uVolSize;
  float d = sdf(p);
  // move buried probes out into the open so that they do not darken the walls
  if (d < 0.5 && d > -2.4) {
    vec2 e = vec2(0.5, 0.0);
    vec3 g = vec3(sdf(p + e.xyy) - sdf(p - e.xyy), sdf(p + e.yxy) - sdf(p - e.yxy), sdf(p + e.yyx) - sdf(p - e.yyx));
    p += normalize(g + 1e-5) * (0.6 - d);
  }
  vec3 sum = vec3(0.0);
  const int N = 14;
  float jitter = fract(sin(dot(vec3(gl_FragCoord.xy, uSlice), vec3(12.99, 78.23, 37.7))) * 43758.5);
  for (int i = 0; i < N; i++) {
    float k = (float(i) + fract(jitter + uPass * 0.618)) / float(N);
    float y = 1.0 - 2.0 * k;
    float r = sqrt(max(0.0, 1.0 - y * y));
    float a = float(i) * 2.39996 + uPass * 1.7 + jitter * 6.28;
    vec3 rd = vec3(cos(a) * r, y, sin(a) * r);
    float t = 0.4;
    bool hit = false;
    for (int s = 0; s < 40; s++) {
      vec3 q = p + rd * t;
      if (!inside(q)) break;
      float h = sdf(q);
      if (h < 0.08) { hit = true; break; }
      t += max(h, 0.35);
    }
    if (hit) {
      vec3 q = p + rd * t;
      vec2 e = vec2(0.4, 0.0);
      vec3 n = normalize(vec3(sdf(q + e.xyy) - sdf(q - e.xyy), sdf(q + e.yxy) - sdf(q - e.yxy), sdf(q + e.yyx) - sdf(q - e.yyx)) + 1e-5);
      float nl = max(dot(n, uSunDir), 0.0);
      float v = nl > 0.0 ? sunVis(q + n * 0.5) : 0.0;
      vec3 alb = n.y > 0.75 ? uFloorAlbedo : uAlbedo;
      // bounced sun, plus a little sky reaching up-facing ground
      sum += alb * (uSunCol * nl * v * 1.5 + uSkyCol * 0.06 * max(n.y, 0.0));
    } else {
      vec3 q = p + rd * t;
      float open = (uOpenSides == 1) ? smoothstep(-0.25, 0.35, rd.y) : smoothstep(0.0, 0.5, rd.y);
      // leaving through the top of the block means we found the sky
      sum += uSkyCol * open * (q.y > uVolMin.y + 2.0 ? 1.0 : 0.0);
    }
  }
  outColor = vec4(sum / float(N), sunVis(p));
}
`;
