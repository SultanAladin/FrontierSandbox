/* Shared GLSL chunks. All materials use GLSL3 via THREE.ShaderMaterial. */

export const COMMON = /* glsl */ `
#define PI 3.14159265
uniform vec3 uSunDir;
uniform vec3 uCam;
uniform highp sampler3D uNoise;
uniform samplerCube uSkyCube;

const vec3 SUN_COL = vec3(5.2, 3.9, 2.6);

float nz(vec3 p){ return texture(uNoise, p/64.0).r; }
float fbm3(vec3 p){ return nz(p)*0.55 + nz(p*2.13+7.1)*0.28 + nz(p*4.41+3.3)*0.17; }

vec3 skyFog(vec3 col, vec3 wp){
  vec3 v = wp - uCam;
  float d = length(v);
  v /= max(d,1e-3);
  vec3 hz = texture(uSkyCube, normalize(vec3(v.x, 0.035, v.z))).rgb;
  float f = 1.0 - exp(-pow(d*0.00058, 1.35));
  return mix(col, hz, clamp(f,0.0,1.0));
}
`;

export const SHADOW = /* glsl */ `
uniform sampler2D uShadowMap;
uniform mat4 uShadowMat;
float sunShadow(vec3 wp){
  vec4 s = uShadowMat * vec4(wp,1.0);
  vec3 c = s.xyz/s.w*0.5+0.5;
  if(c.x<0.0||c.x>1.0||c.y<0.0||c.y>1.0||c.z>1.0) return 1.0;
  float r = 0.0; vec2 t = 1.6/vec2(textureSize(uShadowMap,0));
  for(int i=-2;i<=2;i++) for(int j=-2;j<=2;j++)
    r += step(c.z - 0.0022, texture(uShadowMap, c.xy + vec2(i,j)*t).r);
  return r/25.0;
}
`;

/* Sky rendered once into a cube map, reused for background, reflections and fog. */
export const SKY_FRAG = /* glsl */ `
precision highp float;
precision highp sampler3D;
uniform vec3 uSunDir;
uniform highp sampler3D uNoise;
varying vec3 vDir;
float nz(vec3 p){ return texture(uNoise, p/64.0).r; }
float fbm(vec3 p){ float a=0.5, r=0.0; for(int i=0;i<6;i++){ r+=a*nz(p); p=p*2.17+vec3(11.3,3.7,5.9); a*=0.52; } return r; }
void main(){
  vec3 d = normalize(vDir);
  float y = max(d.y, 0.0);
  float mu = max(dot(d, uSunDir), 0.0);
  vec3 zen = vec3(0.055,0.165,0.42);
  vec3 mid = vec3(0.24,0.45,0.76);
  vec3 hor = vec3(0.66,0.72,0.79);
  vec3 col = mix(hor, mid, smoothstep(0.0,0.22,y));
  col = mix(col, zen, smoothstep(0.18,0.85,y));
  col = mix(col, vec3(1.15,0.74,0.46), pow(mu,4.0)*(1.0-smoothstep(0.0,0.45,y))*0.75);
  col += vec3(1.0,0.66,0.36)*pow(mu,28.0)*0.55;
  col += vec3(1.0,0.82,0.6)*pow(mu,350.0)*2.2;
  if(d.y > 0.004){
    vec2 p = d.xz/(d.y+0.09);
    float c = fbm(vec3(p*3.1, 0.7));
    float c2 = fbm(vec3(p*1.1+9.0, 4.0));
    float cov = smoothstep(0.50, 0.74, c*0.7+c2*0.42);
    float lit = fbm(vec3((p + uSunDir.xz*0.08)*3.1, 0.7));
    float sh = clamp((c-lit)*5.0+0.55, 0.0, 1.0);
    vec3 cc = mix(vec3(0.40,0.45,0.58), vec3(1.35,1.08,0.86), sh);
    cc += vec3(1.6,1.0,0.5)*pow(mu,12.0)*(1.0-cov)*1.5;
    col = mix(col, cc, cov*smoothstep(0.004,0.09,d.y)*0.92);
    float ci = fbm(vec3(p.x*0.7+p.y*0.3, p.y*5.0-p.x*2.0, 9.0));
    col = mix(col, vec3(1.05,0.93,0.86), smoothstep(0.55,0.8,ci)*0.3*smoothstep(0.05,0.3,d.y));
  }
  col += vec3(60.0,42.0,26.0)*smoothstep(0.99985,0.99993,dot(d,uSunDir));
  if(d.y < 0.0) col = mix(col, vec3(0.05,0.13,0.17), smoothstep(0.0,0.08,-d.y));
  gl_FragColor = vec4(col,1.0);
}
`;

export const GUST = /* glsl */ `
float gust0(vec2 p){ return 1.0 + 0.16*sin(p.x*0.00291+p.y*0.00173)*sin(p.y*0.00237-p.x*0.00119+1.7); }
float gust1(vec2 p){ return 1.0 + 0.34*sin(p.x*0.0113-p.y*0.0071+0.6)*sin(p.y*0.0089+p.x*0.0047+2.9); }
float gust2(vec2 p){ return 1.0 + 0.5*sin(p.x*0.0311+p.y*0.0197+4.1)*sin(p.y*0.0263-p.x*0.0171); }
`;

export const FSQ_VERT = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
