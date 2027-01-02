import { PRECISION } from "./common";
import { MATERIAL } from "./material";

/**
 * A falling sheet of water raymarched as one continuous volume along its ballistic arc,
 * with a mist cloud at the foot. It runs unbroken from the lip to the pool.
 */
export const FALLS_FS = /* glsl */ `${PRECISION}
${MATERIAL}
uniform sampler2D uScene;
uniform sampler3D uNoise;
uniform vec3 uCamPos;
uniform mat3 uCamMat;
uniform float uTanFov, uTime;
uniform vec2 uRes;
uniform vec3 uLip, uDir; // lip centre, horizontal unit direction
uniform float uSpeed, uWidth, uBase, uAmount;
out vec4 outColor;

float noise(vec3 p) { return textureLod(uNoise, p, 0.0).r; }

float fallTime(float y) { return sqrt(max(uLip.y - y, 0.0) / 4.905); }

/** x: water density, y: how aerated it is */
vec2 density(vec3 p) {
  vec3 side = vec3(-uDir.z, 0.0, uDir.x);
  vec3 q = p - uLip;
  float u = dot(q, side), a = dot(q, uDir);
  float t = fallTime(p.y);
  float vy = 9.81 * t;
  float mist = 0.0;
  // spray cloud where the sheet lands
  float tb = fallTime(uBase);
  vec3 foot = vec3(a - uSpeed * tb, (p.y - uBase) * 1.5, u * 0.7);
  float mr = length(foot) / (0.6 + uWidth * 0.34);
  if (mr < 1.6) {
    float puff = noise(p * 0.11 + vec3(0.0, -uTime * 0.09, 0.0)) * 0.65 + noise(p * 0.29 + vec3(uTime * 0.05, -uTime * 0.2, 0.0)) * 0.35;
    mist = max(0.0, 1.0 - mr * mr * 0.55) * smoothstep(0.42, 0.68, puff) * 2.2;
  }
  float sheet = 0.0;
  if (p.y <= uLip.y + 0.15 && p.y > uBase - 0.2) {
    // streaks are tied to the time of birth, so they stretch as the water accelerates
    float born = t - uTime;
    float s1 = noise(vec3(u * 0.62, born * 0.34, 0.13));
    float s2 = noise(vec3(u * 1.7 + 3.1, born * 0.8, 0.57));
    float s3 = noise(vec3(u * 4.1, born * 2.1, a * 0.9));
    float slopeCos = uSpeed / sqrt(uSpeed * uSpeed + vy * vy + 1e-4);
    float off = (a - uSpeed * t) * max(vy / sqrt(uSpeed * uSpeed + vy * vy + 1e-4), 0.25) + (p.y > uLip.y - 0.05 ? (p.y - uLip.y) * slopeCos : 0.0);
    off += (s2 - 0.5) * 0.5 * t;
    float thick = 0.09 + 0.13 * t + (s1 - 0.5) * 0.14;
    float half_ = uWidth * 0.5 * (1.0 + 0.12 * t) + (noise(vec3(born * 0.5, u * 0.1, 0.8)) - 0.5) * 0.5;
    float body = (1.0 - smoothstep(thick * 0.5, thick, abs(off))) * (1.0 - smoothstep(half_ - 0.25, half_, abs(u)));
    // the sheet splits into ropes as it falls
    float strands = s1 * 0.5 + s2 * 0.32 + s3 * 0.18;
    float gap = mix(0.26, 0.47, clamp(t * 0.8, 0.0, 1.0));
    sheet = body * smoothstep(gap, gap + 0.14, strands) * 9.0 * smoothstep(uLip.y + 0.15, uLip.y - 0.05, p.y);
  }
  float air = clamp(t * 1.15 + (sheet > 0.0 ? 0.0 : 1.0), 0.15, 1.0);
  return vec2((sheet + mist) * uAmount, sheet > mist ? air : 1.0);
}

void main() {
  vec2 ndc = gl_FragCoord.xy / uRes * 2.0 - 1.0;
  ndc.x *= uRes.x / uRes.y;
  vec3 rd = normalize(uCamMat * vec3(ndc * uTanFov, 1.0));
  vec3 ro = uCamPos;
  // bounds of the whole arc plus mist
  float reach = uSpeed * fallTime(uBase);
  vec3 side = vec3(-uDir.z, 0.0, uDir.x);
  float pad = uWidth * 0.6 + 1.4;
  vec3 c = uLip + uDir * reach * 0.5;
  vec3 ext = abs(side) * pad + abs(uDir) * (reach * 0.5 + pad);
  vec3 bmin = vec3(c.x - ext.x, uBase - 0.4, c.z - ext.z), bmax = vec3(c.x + ext.x, uLip.y + 0.3, c.z + ext.z);
  vec3 inv = 1.0 / (rd + 1e-6);
  vec3 t0 = (bmin - ro) * inv, t1 = (bmax - ro) * inv;
  vec3 tn = min(t0, t1), tf = max(t0, t1);
  float near = max(max(max(tn.x, tn.y), tn.z), 0.05);
  float far = min(min(tf.x, tf.y), tf.z);
  far = min(far, texelFetch(uScene, ivec2(gl_FragCoord.xy), 0).a);
  if (far <= near) discard;

  const int STEPS = 96;
  float stp = max((far - near) / float(STEPS), 0.045);
  float t = near + stp * fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  vec4 gi = lightAt(clamp(uLip + uDir * 1.2 - vec3(0.0, 2.0, 0.0), uVolMin + 0.5, uVolMin + uVolSize - 0.5));
  vec3 amb = gi.rgb * uAmbient * 2.0 + 0.09;
  vec3 sun = sunColor() * gi.a * uSunInt;
  float forward = pow(max(dot(rd, uSunDir), 0.0), 6.0);
  vec4 acc = vec4(0.0);
  for (int i = 0; i < STEPS; i++) {
    if (t > far || acc.a > 0.97) break;
    vec3 p = ro + rd * t;
    vec2 d = density(p);
    if (d.x > 0.01 && insideCut(p)) {
      float a = 1.0 - exp(-d.x * stp);
      float shade = exp(-density(p + normalize(uSunDir + vec3(0.0, 0.7, 0.0)) * 0.22).x * 0.16);
      vec3 clear = uColWater * amb * 2.0 + amb * 0.45 + sun * 0.12;
      vec3 white = (amb * 1.15 + sun * (0.55 + forward)) * (0.5 + 0.5 * shade) + 0.05;
      vec3 col = mix(clear, white, d.y);
      acc.rgb += (1.0 - acc.a) * a * col;
      acc.a += (1.0 - acc.a) * a;
    }
    t += stp;
  }
  if (acc.a < 0.004) discard;
  outColor = acc;
}
`;
