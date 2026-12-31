import * as THREE from "three";

/** Final picture: light shafts from the sun, filmic curve, soft vignette. */
export const GradeShader = {
  name: "Grade",
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uSun: { value: new THREE.Vector3(0.5, 0.5, 0) }, // screen x, y, visibility
    uTime: { value: 0 },
    uAspect: { value: 1.6 },
    uTaps: { value: 22 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */ `
    varying vec2 vUv;
    uniform sampler2D tDiffuse; uniform vec3 uSun; uniform float uTime; uniform float uAspect; uniform float uTaps;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    vec3 film(vec3 x){
      x *= 0.72;
      return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    }
    vec3 enc(vec3 c){ return mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1.0/2.4)) - 0.055, step(0.0031308, c)); }
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float n = h(gl_FragCoord.xy + fract(uTime) * 61.0);
      float ig = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      if (uSun.z > 0.01) {
        vec2 d = (uSun.xy - vUv);
        float reach = length(d * vec2(uAspect, 1.0));
        d *= min(1.0, 0.62 / max(reach, 0.001));
        vec3 s = vec3(0.0);
        float w = 1.0; float tw = 0.0;
        for (int i = 0; i < 26; i++) {
          if (float(i) >= uTaps) break;
          vec2 p = vUv + d * ((float(i) + fract(ig + n * 0.35)) / uTaps);
          vec3 t = texture2D(tDiffuse, clamp(p, 0.001, 0.999)).rgb;
          float l = max(max(t.r, t.g), t.b);
          s += min(t, vec3(5.0)) * smoothstep(1.35, 3.2, l) * w;
          tw += w; w *= 0.955;
        }
        c += s / tw * vec3(1.0, 0.86, 0.62) * uSun.z * 0.36 * exp(-reach * 1.35);
      }
      vec2 q = vUv - 0.5;
      c *= 1.0 - dot(q, q) * 0.62;
      c = film(c);
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, 1.04);
      c = mix(c, c * vec3(0.93, 1.0, 1.05), (1.0 - l) * 0.35);
      c = enc(clamp(c, 0.0, 1.0));
      c += (n - 0.5) * 0.011;
      gl_FragColor = vec4(c, 1.0);
    }`,
};
