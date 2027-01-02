/**
 * Uniforms, sampling, sky and rock materials shared by the terrain, water and grass passes.
 *
 * Colour only: no noise textures and no Voronoi / cellular patterns are sampled here.
 * Rock and sand are built from
 *   1. analytic soil strata (colour bands by height),
 *   2. six layers of small mineral flakes, each layer being a different soil / mineral,
 *   3. a clear coat on top (water film / glassy sand).
 */
export const MATERIAL = /* glsl */ `
uniform sampler3D uVol;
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
uniform float uStrataSize, uTilt;
uniform float uFlakes, uFlakeSize, uCoat;
uniform sampler2D uEro;      // flow, sediment m, wear m, standing water m
uniform int uEroOn, uEroView; // 0 natural, 1 flow, 2 sediment, 3 wear, 4 hardness
uniform float uHard[16];
uniform float uLayer, uSnow;

float rockHardness(vec3 p) {
  float off = 0.07 * p.x - 0.04 * p.z + 0.6 * sin(p.x * 0.13 + 1.7 * sin(p.z * 0.09));
  float h = (p.y + off) / uLayer;
  int k = int(floor(h));
  int a = ((k % 16) + 16) % 16, b = (a + 1) % 16;
  return mix(uHard[a], uHard[b], smoothstep(0.9, 1.0, h - float(k)));
}

vec3 ramp(float t) {
  t = clamp(t, 0.0, 1.0);
  return t < 0.5 ? mix(vec3(0.02, 0.03, 0.09), vec3(0.04, 0.45, 0.5), t * 2.0) : mix(vec3(0.04, 0.45, 0.5), vec3(1.0, 0.82, 0.2), t * 2.0 - 1.0);
}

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
  float cover = 0.4;
  if (uStyle == 2) { horizon = vec3(0.86, 0.89, 0.9); zenith = vec3(0.5, 0.6, 0.7); cover = 0.7; }
  vec3 col = mix(horizon, zenith, pow(up, 0.55));
  float s = max(dot(rd, uSunDir), 0.0);
  col += vec3(1.0, 0.76, 0.5) * (pow(s, 900.0) * 6.0 + pow(s, 12.0) * 0.18) * uSunInt;
  if (rd.y > 0.02) {
    // soft cloud bands from interfering waves
    vec2 cp = rd.xz / (rd.y + 0.15);
    float c = sin(cp.x * 1.3 + sin(cp.y * 0.9) * 1.6) * sin(cp.y * 1.9 + sin(cp.x * 0.7) * 1.3)
            + 0.45 * sin(cp.x * 3.1 - cp.y * 2.3 + sin(cp.y * 2.0));
    col = mix(col, horizon * 1.2, smoothstep(0.15, 1.1, c) * cover * smoothstep(0.02, 0.25, rd.y));
  }
  if (uStyle == 0) col = mix(col, vec3(0.035, 0.04, 0.052), smoothstep(0.0, -0.22, rd.y));
  if (uStyle != 2 && uStyle != 0 && rd.y < 0.3) {
    // hazy ridges on the horizon
    float a = atan(rd.x, rd.z);
    float far = 0.1 + 0.045 * sin(a * 5.0) + 0.025 * sin(a * 13.0 + 1.7);
    float near = 0.045 + 0.028 * sin(a * 9.0 + 3.0) + 0.014 * sin(a * 23.0);
    vec3 farC = mix(uColB * 0.5, horizon, 0.6);
    vec3 nearC = mix(uStyle == 3 ? uColMoss * 0.8 : uColA * 0.7, horizon, 0.3);
    col = mix(col, farC, 1.0 - smoothstep(far - 0.004, far + 0.004, rd.y));
    col = mix(col, nearC, 1.0 - smoothstep(near - 0.004, near + 0.004, rd.y));
  }
  return col * (uStyle == 0 ? 1.0 : 1.25);
}

struct Surf {
  vec3 albedo;
  vec3 n;       // smooth normal with lamina relief
  vec3 flakeN;  // tilted normal of the visible flake
  vec3 spec;    // flake reflectance
  float rough;
  float coat;   // clear coat strength
  float wet;
};

uvec3 ihash(ivec3 c, int salt) {
  uvec3 v = uvec3(c + 4096) * 1664525u + uint(salt) * 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}

mat3 spin(float a, float b) {
  float ca = cos(a), sa = sin(a), cb = cos(b), sb = sin(b);
  return mat3(ca, 0.0, -sa, 0.0, 1.0, 0.0, sa, 0.0, ca) * mat3(1.0, 0.0, 0.0, 0.0, cb, sb, 0.0, -sb, cb);
}

/**
 * Deposit one layer of flakes of one mineral over the surface so far.
 * Each lattice slot holds at most one elongated platelet with its own shade and tilt.
 * Flakes smaller than a pixel dissolve into their average colour, so nothing shimmers.
 */
void flakes(inout Surf s, vec3 p, vec3 n, float fw, int layer, float size, float presence, vec3 mineral, vec3 f0, float rough) {
  float cell = size * uFlakeSize;
  float px = fw / cell;
  float fade = smoothstep(0.3, 1.0, px);
  float amount = presence * uFlakes;
  float cov = clamp(amount, 0.0, 1.0) * 0.17;
  mineral = mix(s.albedo, mineral, 0.68);
  vec3 shade = mineral;
  if (fade < 1.0) {
    mat3 R = spin(float(layer) * 2.399 + 0.4, float(layer) * 1.13 + 0.3);
    vec3 q = R * p / cell;
    ivec3 id = ivec3(floor(q));
    vec3 r1 = vec3(ihash(id, layer) >> 8u) / 16777215.0;
    vec3 r2 = vec3(ihash(id, layer + 17) >> 8u) / 16777215.0;
    vec3 d = fract(q) - 0.5 - (r1 - 0.5) * 0.28;
    vec3 rn = R * n;
    float off = dot(d, rn);
    vec3 tang = d - rn * off;
    // platelets settle flat in their bed: long axis close to horizontal
    vec3 axis = normalize(cross(rn, normalize(R[1] + (r2 - 0.5) * 0.7)) + 1e-4);
    float a = dot(tang, axis);
    float dist = length(vec2(a * 0.62, length(tang - axis * a) * 1.9));
    float aa = clamp(px, 0.015, 0.4);
    float mask = (1.0 - smoothstep(0.34 - aa, 0.34 + aa, dist)) * (1.0 - smoothstep(0.32, 0.47, abs(off)));
    mask *= step(r2.y, amount);
    cov = mix(mask, cov, fade);
    shade = mineral * mix(0.62 + 0.76 * r1.y, 1.0, fade);
    if (mask * (1.0 - fade) > 0.35) s.flakeN = normalize(n + (r2 - 0.5) * 0.9);
  }
  s.albedo = mix(s.albedo, shade, cov);
  s.spec = mix(s.spec, f0, cov);
  s.rough = mix(s.rough, mix(rough, max(rough, 0.45), fade), cov);
}

/** colour of soil bed k, taken from the palette */
vec3 bedColor(float k) {
  float t = fract(k * 0.618034 + 0.17);
  if (t < 0.18) return uColA;
  if (t < 0.40) return uColB;
  if (t < 0.52) return mix(uColC, uColB, 0.25);
  if (t < 0.66) return mix(uColA, uColB, 0.55);
  if (t < 0.80) return mix(uColB, uColTop, 0.6);
  if (t < 0.90) return uColC * 1.12;
  return mix(uColA, uColTop, 0.3) * 0.8;
}

/** how much of each mineral a soil bed carries */
float grainMix(float k, float i) { return clamp(0.5 + 0.62 * sin(k * (1.7 + i * 0.93) + i * 2.1), 0.05, 1.0); }

/**
 * sand: floor sediment weight (caves). open: 0..1 how much sky the point sees.
 * fw: size of one pixel on the surface, in metres.
 */
Surf surfaceAt(vec3 p, vec3 n, float sand, float pathW, float open, float fw) {
  Surf s;
  s.n = n;
  s.flakeN = n;
  s.spec = vec3(0.02);
  s.rough = 0.65;
  float steep = 1.0 - abs(n.y);

  // gently folded, tilted beds
  float bedH = max(uStrataSize * 0.45, 0.35);
  float y = p.y + (p.x * 0.09 - p.z * 0.04) * uTilt
          + 0.45 * sin(p.x * 0.21 + 1.7 * sin(p.z * 0.13)) + 0.28 * sin(p.z * 0.37 - p.x * 0.11)
          + 0.07 * sin(p.x * 1.9 + p.z * 1.3) * sin(p.z * 2.3 - p.x * 0.7);
  float h = y / bedH + 0.33 * sin(y * 1.7) + 0.18 * sin(y * 4.1 + 1.0);
  float k = floor(h);
  float blend = smoothstep(0.82, 1.0, h - k);
  vec3 col = mix(bedColor(k), bedColor(k + 1.0), blend);
  // fine laminae inside each bed, plus a dark parting at the bed boundary
  float lamFade = 1.0 - smoothstep(0.04, 0.18, fw / bedH);
  float lamP = h * 31.4 + 1.6 * sin(h * 7.3);
  col *= 1.0 + lamFade * (0.09 * sin(lamP) + 0.05 * sin(h * 83.0) * (1.0 - smoothstep(0.015, 0.06, fw / bedH)));
  col *= 1.0 - 0.3 * lamFade * (1.0 - smoothstep(0.0, 0.06, min(h - k, 1.0 - (h - k))));
  s.n = normalize(n + vec3(0.0, cos(lamP) * 0.16 * lamFade * steep, 0.0));
  s.flakeN = s.n;

  // broad mineral staining: washes of iron and calcite running down the walls
  float wash = sin(p.x * 0.63 + 2.0 * sin(p.z * 0.29)) * sin(p.z * 0.71 + 1.5 * sin(p.x * 0.23));
  col = mix(col, uColC * 1.2, smoothstep(0.45, 0.95, wash) * steep * 0.4);
  col = mix(col, uColA * 0.65, smoothstep(0.5, 0.95, -wash) * steep * 0.45);

  float flatness = smoothstep(0.72, 0.93, n.y);
  float dust = uStyle == 0 ? flatness * (0.35 + 0.65 * open) : flatness * 0.45;
  col = mix(col, uColTop, dust);
  col = mix(col, uColTop * (1.0 + 0.07 * sin(p.x * 2.3 + sin(p.z * 1.7) * 2.0)), sand);
  s.albedo = col;

  // sand carries more of the small glassy grains than solid rock does
  float g = sand;
  vec3 quartz = mix(uColC, vec3(0.86, 0.80, 0.68), 0.65);
  flakes(s, p, s.n, fw, 0, 0.17, grainMix(k, 0.0) * (1.0 - g * 0.7), mix(col, uColC, 0.55) * 1.15, vec3(0.025), 0.6);
  flakes(s, p, s.n, fw, 1, 0.11, grainMix(k, 1.0), mix(uColA, vec3(0.40, 0.11, 0.03), 0.55), vec3(0.06, 0.03, 0.015), 0.45);
  flakes(s, p, s.n, fw, 2, 0.08, grainMix(k, 2.0), mix(uColC, vec3(0.72, 0.46, 0.33), 0.5), vec3(0.08), 0.35);
  flakes(s, p, s.n, fw, 3, 0.05, max(grainMix(k, 3.0), g), quartz, vec3(0.22), 0.16);
  flakes(s, p, s.n, fw, 4, 0.034, max(grainMix(k, 4.0) * 0.6, g * 0.6), vec3(0.55, 0.36, 0.14), vec3(0.95, 0.68, 0.30), 0.2);
  flakes(s, p, s.n, fw, 5, 0.022, grainMix(k, 5.0), vec3(0.035, 0.03, 0.035), vec3(0.14), 0.25);

  s.wet = uWater == 1 ? 1.0 - smoothstep(0.0, 0.7, p.y - uWaterLevel) : 0.0;
  if (uStyle == 2) {
    float tide = (1.0 - smoothstep(0.6, 2.4, p.y + 0.4 * sin(p.x * 1.7) * sin(p.z * 1.3))) * (1.0 - sand);
    s.albedo = mix(s.albedo, vec3(0.012, 0.018, 0.011), tide * 0.7);
    s.wet = max(s.wet, tide * 0.7);
  }

  // moss and scrub, in soft colour patches
  if (uMoss > 0.005) {
    float patches = 0.5 + 0.25 * sin(p.x * 0.9 + 2.0 * sin(p.z * 0.55)) + 0.25 * sin(p.z * 1.3 + 1.6 * sin(p.x * 0.8 + p.y));
    float up = smoothstep(0.2, 0.75, n.y);
    if (uStyle == 3) up = max(up, smoothstep(9.0, 15.0, p.y) * smoothstep(-0.4, 0.2, n.y));
    float moss = up * smoothstep(1.0 - uMoss * 0.7, 1.15 - uMoss * 0.7, patches) * smoothstep(0.03, 0.3, open);
    if (uStyle == 2) moss *= smoothstep(8.0, 14.0, p.y);
    moss *= 1.0 - sand;
    s.albedo = mix(s.albedo, uColMoss * (1.0 + 0.5 * sin(p.x * 7.0) * sin(p.z * 8.0) * lamFade), moss);
    s.spec *= 1.0 - moss;
  }

  if (sand > 0.001) {
    if (uStyle == 3) {
      float turf = smoothstep(-0.1, 0.5, sin(p.x * 0.47 + 1.7 * sin(p.z * 0.31)) * sin(p.z * 0.53 + sin(p.x * 0.37))) * sand * (1.0 - pathW);
      s.albedo = mix(s.albedo, uColMoss * 1.25, turf * 0.85);
      s.spec *= 1.0 - turf * 0.8;
      s.albedo = mix(s.albedo, uColTop * 1.35, pathW * sand * 0.7);
    }
    float wetSand = uWater == 1 ? 1.0 - smoothstep(0.02, 0.28, p.y - uWaterLevel) : 0.0;
    s.wet = mix(s.wet, wetSand, sand);
  }
  if (uEroOn == 1) {
    vec4 e = textureLod(uEro, (p.xz - uVolMin.xz) / uVolSize.xz, 0.0);
    float hard = rockHardness(p);
    float flat_ = smoothstep(0.55, 0.9, n.y);
    float grain = sin(p.x * 3.7 + 2.0 * sin(p.z * 2.9)) * sin(p.z * 4.3 + sin(p.x * 3.1));
    // resistant beds weather dark and cool, weak beds pale and warm
    s.albedo *= mix(vec3(1.0), mix(vec3(1.22, 1.08, 0.9), vec3(0.62, 0.66, 0.72), hard), uStyle == 0 ? 1.0 : 0.3);
    // freshly cut rock
    float fresh = smoothstep(0.15, 1.4, e.b) * (1.0 - flat_ * 0.5);
    s.albedo = mix(s.albedo, mix(uColC, uColB, hard) * 1.08, fresh * 0.45);
    // vegetation on stable, gentle ground that water reaches
    float green = smoothstep(0.62, 0.92, n.y) * (1.0 - smoothstep(0.1, 0.7, e.b)) * uMoss * 2.6;
    green *= (1.0 - smoothstep(13.0, 21.0, p.y)) * smoothstep(0.03, 0.3, open);
    s.albedo = mix(s.albedo, uColMoss * (0.9 + 0.35 * grain + 0.8 * e.r), clamp(green, 0.0, 0.9) * (1.0 - sand));
    // alluvium: gravel fans, sand bars and valley fill
    float silt = smoothstep(0.04, 0.5, e.g) * smoothstep(0.5, 0.85, n.y);
    s.albedo = mix(s.albedo, vec3(0.46, 0.34, 0.19) * (1.0 + 0.16 * grain), silt * 0.82);
    // drainage channels: dark, damp beds; scoured streaks down the faces
    float channel = smoothstep(0.34, 0.72, e.r);
    s.albedo = mix(s.albedo, vec3(0.085, 0.075, 0.062), channel * mix(0.4, 0.72, flat_));
    s.wet = max(s.wet, channel * 0.45);
    // mud on lake and river beds
    float bed = smoothstep(0.02, 0.3, e.a) * flat_;
    s.albedo = mix(s.albedo, vec3(0.16, 0.13, 0.075), bed * 0.7);
    if (uSnow > 0.0) {
      float line = uSnow * 30.0 + 2.2 * sin(p.x * 0.3 + sin(p.z * 0.23) * 2.0) + grain;
      float snow = smoothstep(line - 1.5, line + 2.5, p.y - channel * 2.0) * smoothstep(0.42, 0.72, n.y);
      s.albedo = mix(s.albedo, vec3(0.72, 0.77, 0.84), snow);
      s.spec *= 1.0 - snow;
    }
    if (uEroView == 1) s.albedo = ramp(e.r);
    if (uEroView == 2) s.albedo = ramp(e.g * 0.9);
    if (uEroView == 3) s.albedo = ramp(e.b * 0.4);
    if (uEroView == 4) s.albedo = ramp(hard);
    if (uEroView != 0) { s.spec = vec3(0.0); s.wet = 0.0; }
  }
  s.albedo *= 1.0 - s.wet * 0.38;
  s.rough = mix(s.rough, s.rough * 0.5, s.wet);
  s.coat = clamp(uCoat * (0.3 + 0.4 * sand) + s.wet * 0.7, 0.0, 1.0);
  return s;
}

/** GGX highlight times N.L, Schlick Fresnel */
vec3 ggx(vec3 n, vec3 l, vec3 v, float rough, vec3 f0) {
  float nl = max(dot(n, l), 0.0);
  if (nl <= 0.0) return vec3(0.0);
  vec3 h = normalize(l + v);
  float nh = max(dot(n, h), 0.0);
  float a = rough * rough;
  float a2 = a * a;
  float den = nh * nh * (a2 - 1.0) + 1.0;
  vec3 F = f0 + (1.0 - f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  return min(F * (a2 / (3.14159 * den * den)) * 0.25 * nl, vec3(5.0));
}

/** the two specular lobes: glints off the flakes, under a smooth clear coat */
vec3 gloss(Surf s, vec3 l, vec3 v) {
  return ggx(s.flakeN, l, v, s.rough, s.spec) + ggx(s.n, l, v, mix(0.32, 0.1, s.wet), vec3(0.04)) * s.coat;
}
`;
