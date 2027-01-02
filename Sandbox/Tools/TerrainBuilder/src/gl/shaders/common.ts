export const FULLSCREEN_VS = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const PRECISION = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;
precision highp sampler2D;
`;

/**
 * Generates a tileable 3D noise volume on the GPU.
 * r: perlin fbm, g: worley F1, b: worley F2-F1, a: second perlin fbm
 */
export const NOISE_FS = /* glsl */ `${PRECISION}
uniform float uSlice;
uniform float uSize;
out vec4 outColor;

uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 hash3(ivec3 c, int seed) {
  uvec3 h = pcg3d(uvec3(c + 1024) + uint(seed) * 131u);
  return vec3(h >> 8u) / float(0xffffffu);
}

float perlin(vec3 p, int period, int seed) {
  ivec3 i = ivec3(floor(p));
  vec3 f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float c[8];
  for (int k = 0; k < 8; k++) {
    ivec3 o = ivec3(k & 1, (k >> 1) & 1, (k >> 2) & 1);
    ivec3 cell = (i + o) % period;
    vec3 g = normalize(hash3(cell, seed) * 2.0 - 1.0 + 1e-4);
    c[k] = dot(g, f - vec3(o));
  }
  float x0 = mix(c[0], c[1], u.x), x1 = mix(c[2], c[3], u.x);
  float x2 = mix(c[4], c[5], u.x), x3 = mix(c[6], c[7], u.x);
  return mix(mix(x0, x1, u.y), mix(x2, x3, u.y), u.z);
}

float fbm(vec3 uvw, int seed) {
  float s = 0.0, a = 0.5;
  int per = 8;
  for (int o = 0; o < 3; o++) {
    s += a * perlin(uvw * float(per), per, seed + o);
    a *= 0.5;
    per *= 2;
  }
  return clamp(0.5 + s * 0.95, 0.0, 1.0);
}

vec2 worley(vec3 uvw, int period, int seed) {
  vec3 p = uvw * float(period);
  ivec3 i = ivec3(floor(p));
  vec3 f = fract(p);
  float f1 = 9.0, f2 = 9.0;
  for (int z = -1; z <= 1; z++)
  for (int y = -1; y <= 1; y++)
  for (int x = -1; x <= 1; x++) {
    ivec3 o = ivec3(x, y, z);
    ivec3 cell = (i + o + period) % period;
    vec3 d = vec3(o) + hash3(cell, seed) - f;
    float l = length(d);
    if (l < f1) { f2 = f1; f1 = l; }
    else if (l < f2) { f2 = l; }
  }
  return vec2(f1, f2 - f1);
}

void main() {
  vec3 uvw = vec3(gl_FragCoord.xy, uSlice + 0.5) / uSize;
  vec2 w = worley(uvw, 8, 11);
  outColor = vec4(fbm(uvw, 1), clamp(w.x, 0.0, 1.0), clamp(w.y, 0.0, 1.0), fbm(uvw, 37));
}
`;
