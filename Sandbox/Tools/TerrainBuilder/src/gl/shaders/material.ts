/** Uniforms, sampling, sky and rock materials shared by the terrain, water and grass passes. */
export const MATERIAL = /* glsl */ `
uniform sampler3D uVol;
uniform sampler3D uNoise;
uniform sampler3D uLight;
uniform vec3 uVolMin;
uniform vec3 uVolSize;
uniform int uStyle;
uniform vec3 uSunDir;
uniform float uSunInt;
uniform float uAmbient;
uniform float uFog;
uniform float uMoss;
uniform float uCutY;
uniform float uCutZ;
uniform float uWaterLevel;
uniform int uWater;
uniform vec3 uColA, uColB, uColC, uColTop, uColMoss, uColWater;

vec4 nz(vec3 p) { return textureLod(uNoise, p * 0.125, 0.0); }
vec2 vol(vec3 p) { return textureLod(uVol, (p - uVolMin) / uVolSize, 0.0).rg; }
vec4 lightAt(vec3 p) { return textureLod(uLight, (p - uVolMin) / uVolSize, 0.0); }

bool insideCut(vec3 p) {
  vec3 mx = uVolMin + uVolSize;
  return all(greaterThan(p, uVolMin)) && p.x < mx.x && p.y < min(mx.y, uCutY) && p.z < min(mx.z, uCutZ);
}

vec3 sunColor() {
  return mix(vec3(1.0, 0.55, 0.3), vec3(1.0, 0.94, 0.84), clamp(uSunDir.y * 2.0, 0.0, 1.0));
}

vec3 skyColor(vec3 rd) {
  float up = clamp(rd.y, 0.0, 1.0);
  float day = clamp(uSunDir.y * 2.2, 0.0, 1.0);
  vec3 horizon = mix(vec3(0.75, 0.36, 0.2), vec3(0.55, 0.68, 0.82), day);
  vec3 zenith = mix(vec3(0.08, 0.09, 0.2), vec3(0.13, 0.29, 0.58), day);
  float cover = 0.55;
  if (uStyle == 2) { horizon = vec3(0.86, 0.89, 0.9); zenith = vec3(0.5, 0.6, 0.7); cover = 0.8; }
  vec3 col = mix(horizon, zenith, pow(up, 0.55));
  float s = max(dot(rd, uSunDir), 0.0);
  col += vec3(1.0, 0.76, 0.5) * (pow(s, 900.0) * 6.0 + pow(s, 12.0) * 0.18) * uSunInt;
  if (rd.y > 0.02) {
    vec2 cp = rd.xz / (rd.y + 0.15);
    float c = nz(vec3(cp * 0.55, 0.3)).r * 0.65 + nz(vec3(cp * 1.7, 0.8)).a * 0.35;
    col = mix(col, horizon * 1.25, smoothstep(0.52, 0.75, c) * cover * smoothstep(0.02, 0.25, rd.y));
  }
  if (uStyle == 0) col = mix(col, vec3(0.035, 0.04, 0.052), smoothstep(0.0, -0.22, rd.y));
  if (uStyle == 3 && rd.z < -0.55 && rd.y > -0.3 && rd.y < 0.4) {
    // a wooded valley outside the exit: hazy far ridge, darker near canopy
    float far = 0.17 + (nz(vec3(rd.x * 4.0, 2.0, rd.z * 4.0)).r - 0.5) * 0.28;
    col = mix(col, vec3(0.25, 0.36, 0.34) * (0.85 + 0.3 * nz(rd * 19.0).a), 1.0 - smoothstep(far - 0.006, far + 0.006, rd.y));
    float near = 0.03 + (nz(vec3(rd.x * 7.0, 5.0, rd.z * 7.0)).a - 0.5) * 0.2 + (nz(rd * 40.0).a - 0.5) * 0.05;
    float crown = nz(rd * 24.0).r * 0.6 + nz(rd * 70.0).a * 0.4;
    vec3 wood = mix(vec3(0.018, 0.05, 0.01), vec3(0.14, 0.22, 0.045), smoothstep(0.38, 0.66, crown));
    col = mix(col, wood, 1.0 - smoothstep(near - 0.005, near + 0.005, rd.y));
  }
  return col * (uStyle == 0 ? 1.0 : 1.25);
}

/**
 * Surface colour. sand: floor sediment weight (caves). open: 0..1 how much sky the point sees.
 * Returns albedo, and in wet the glossiness of the surface.
 */
vec3 surfaceAlbedo(vec3 p, vec3 n, float sand, float pathW, float open, out float wet) {
  vec4 low = nz(p * 0.09);
  vec4 mid = nz(p * 0.41);
  float y = p.y + (low.r - 0.5) * 3.0 + (mid.a - 0.5) * 0.7;
  // the cavern is water-sculpted: colour follows the flutes more than the beds
  if (uStyle == 1) y = p.y * 0.4 + (low.r - 0.5) * 7.0 + (mid.a - 0.5) * 2.5;
  float s1 = nz(vec3(1.3, y * 0.33, 4.7)).r;
  float s2 = nz(vec3(5.1, y * 1.05, 2.2)).a;
  vec3 col = mix(uColA, uColB, smoothstep(0.4, 0.62, s1));
  col = mix(col, uColC, smoothstep(0.55, 0.7, s2) * 0.85);
  col *= 0.8 + 0.4 * nz(p * 1.9).r;
  col *= 1.0 - (uStyle == 1 || uStyle == 3 ? 0.14 : 0.35) * (1.0 - smoothstep(0.0, 0.1, nz(p * 0.55).b));
  float streak = nz(vec3(p.x * 0.75, p.y * 0.07, p.z * 0.75)).r;
  float steep = 1.0 - abs(n.y);
  col *= 1.0 - smoothstep(0.52, 0.72, streak) * steep * 0.4;
  float flatness = smoothstep(0.72, 0.93, n.y);
  wet = uWater == 1 ? 1.0 - smoothstep(0.0, 0.7, p.y - uWaterLevel) : 0.0;

  if (uStyle == 1) {
    // sculpted sandstone: pale flowstone ridges and dark seams
    float flute = nz(vec3(p.x * 1.3, p.y * 0.14, p.z * 1.3)).g;
    col *= 0.7 + 0.75 * smoothstep(0.15, 0.65, flute);
    col = mix(col, uColC * 1.15, smoothstep(0.56, 0.75, streak) * steep * 0.5);
  } else if (uStyle == 2) {
    // thin dark beds with ochre seams
    float t = p.y * 3.3 + (low.r - 0.5) * 7.0 + (mid.r - 0.5) * 2.0 - p.x * 0.12;
    float bed = nz(vec3(2.7, t * 0.75, 0.9)).r;
    col *= 0.5 + 1.2 * smoothstep(0.34, 0.66, bed);
    float seam = fract(t * 0.9);
    col *= 0.62 + 0.38 * smoothstep(0.0, 0.22, min(seam, 1.0 - seam));
    col = mix(col, uColC, smoothstep(0.55, 0.72, low.a) * smoothstep(0.45, 0.65, mid.g + 0.15) * 0.8);
    // weed and barnacle line
    float tide = (1.0 - smoothstep(0.6, 2.4, p.y + (mid.r - 0.5) * 2.0)) * (1.0 - sand);
    col = mix(col, vec3(0.012, 0.018, 0.011) * (0.5 + 2.0 * nz(p * 3.0).g), tide * 0.75);
    wet = max(wet, tide * 0.7);
  } else if (uStyle == 3) {
    // tan and black water stains on grey limestone
    col = mix(col, uColC, smoothstep(0.54, 0.68, nz(p * 0.17 + 3.0).a) * 0.8);
    col *= 1.0 - smoothstep(0.5, 0.68, nz(vec3(p.x * 0.4, p.y * 0.04, p.z * 0.4) + 5.0).a) * steep * 0.65;
  }

  if (uStyle == 0) {
    vec3 sed = uColTop * (0.82 + 0.35 * nz(p * 2.6).a);
    col = mix(col, sed, flatness * (0.35 + 0.65 * open) * (0.55 + 0.45 * smoothstep(0.35, 0.65, mid.r)));
  } else {
    // dust settles on ledges
    col = mix(col, uColTop * 0.75, flatness * 0.4 * (1.0 - sand));
  }

  // moss, scrub and hanging growth
  if (uMoss > 0.005) {
    float mossN = nz(p * 0.31 + 7.0).r * 0.6 + nz(p * 1.4).a * 0.4;
    float up = smoothstep(0.2, 0.75, n.y);
    if (uStyle == 3) up = max(up, smoothstep(9.0, 15.0, p.y) * smoothstep(-0.4, 0.2, n.y));
    float moss = up * smoothstep(0.72 - uMoss * 0.34, 0.8 - uMoss * 0.34, mossN) * smoothstep(0.03, 0.3, open);
    if (uStyle == 2) moss *= smoothstep(8.0, 14.0, p.y);
    col = mix(col, uColMoss * (0.5 + 1.3 * nz(p * 4.0).r), moss * (1.0 - sand));
  }

  // floor sediment
  if (sand > 0.001) {
    float grain = nz(p * 7.0).g;
    vec3 f = uColTop * (0.86 + 0.28 * nz(p * 0.8).a) * (0.85 + 0.3 * grain);
    if (uStyle == 3) {
      float g = smoothstep(0.3, 0.6, nz(p * 0.45).r + (nz(p * 2.3).a - 0.5) * 0.5);
      vec3 grass = mix(uColMoss * 0.75, uColMoss * vec3(2.0, 1.7, 1.2), nz(p * 2.7).g);
      f = mix(f, grass, g);
      f = mix(f, vec3(0.33, 0.25, 0.15) * (0.75 + 0.5 * grain), pathW);
      f = mix(f, vec3(0.13, 0.12, 0.09) * (0.5 + grain), 1.0 - smoothstep(-0.05, 0.25, p.y - uWaterLevel));
    }
    // pebbles
    f *= 1.0 - (1.0 - smoothstep(0.0, 0.12, nz(p * 2.4).b)) * 0.18 * (uStyle == 2 ? 0.4 : 1.0);
    float wetSand = uWater == 1 ? 1.0 - smoothstep(0.02, 0.2 + (uStyle == 2 ? 0.16 * nz(p * 0.4).r : 0.0), p.y - uWaterLevel) : 0.0;
    f *= 1.0 - wetSand * 0.38;
    col = mix(col, f, sand);
    wet = mix(wet, wetSand, sand);
  }
  col *= 1.0 - wet * (1.0 - sand) * 0.4;
  return col;
}
`;
