import * as THREE from "three";
import { noiseTable, NS } from "./util";
import { SKY_FRAG, FSQ_VERT, COMMON } from "./shaders";
import { sprayMaterials, foamMaterial, beadMaterial, type Particles } from "./particles";

const FS = (frag: string, uniforms: Record<string, THREE.IUniform>) =>
  new THREE.ShaderMaterial({ vertexShader: FSQ_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });

const BLIT = /* glsl */ `
uniform sampler2D uColor, uDepth; varying vec2 vUv;
void main(){ gl_FragColor = texture2D(uColor, vUv); gl_FragDepth = texture2D(uDepth, vUv).r; }`;

/* narrow-range bilateral filter: merges droplets into coherent liquid without bleeding across depth */
const SMOOTH = /* glsl */ `
uniform sampler2D uDepth, uThick; uniform vec2 uDir; varying vec2 vUv;
void main(){
  float z = texture2D(uDepth, vUv).r;
  float ref = z;
  float rad = z > 0.0 ? clamp(32.0/z, 1.0, 5.0) : 3.0;
  if(z <= 0.0){
    for(int i=-2;i<=2;i++){ float s = texture2D(uDepth, vUv+uDir*float(i)).r; if(s>0.0 && (ref<=0.0||s<ref)) ref=s; }
  }
  float sum = 0.0, w = 0.0; vec2 t = vec2(0.0); float tw = 0.0;
  for(int i=-5;i<=5;i++){
    vec2 uv = vUv + uDir*float(i)*rad*0.4;
    float s = texture2D(uDepth, uv).r;
    float g = exp(-float(i*i)/12.0);
    t += texture2D(uThick, vUv + uDir*float(i)*0.55).rg*exp(-float(i*i)/6.0); tw += exp(-float(i*i)/6.0);
    if(s > 0.0 && abs(s-ref) < 0.9){ sum += s*g; w += g; }
  }
  gl_FragColor = vec4(z > 0.0 && w > 0.0 ? sum/w : (w > 1.2 ? sum/w : 0.0), t/tw, 1.0);
}`;

const FLUID = /* glsl */ `
precision highp sampler3D;
uniform sampler2D uScene, uFluid;
uniform vec2 uTexel;
uniform mat4 uInvProj, uCamWorld;
varying vec2 vUv;
${COMMON}
float zAt(vec2 uv){ ivec2 s = textureSize(uFluid,0); return texelFetch(uFluid, clamp(ivec2(uv*vec2(s)), ivec2(0), s-1), 0).r; }
vec3 viewPos(vec2 uv, float z){
  vec4 p = uInvProj*vec4(uv*2.0-1.0, 0.0, 1.0);
  vec3 r = p.xyz/p.w;
  return r*(z/-r.z);
}
void main(){
  vec4 f = texture2D(uFluid, vUv);
  float z = zAt(vUv), th = f.g, aer = f.b / max(f.g, 1e-4);
  vec3 scene = texture2D(uScene, vUv).rgb;
  if(th < 0.004){ gl_FragColor = vec4(scene,1.0); return; }
  vec3 N = vec3(0,0,1);
  if(z > 0.0){
    vec3 P = viewPos(vUv,z);
    float zl = zAt(vUv-vec2(uTexel.x,0)), zr = zAt(vUv+vec2(uTexel.x,0));
    float zd = zAt(vUv-vec2(0,uTexel.y)), zu = zAt(vUv+vec2(0,uTexel.y));
    if(zl<=0.0) zl = z+0.15; if(zr<=0.0) zr = z+0.15; if(zd<=0.0) zd = z+0.15; if(zu<=0.0) zu = z+0.15;
    vec3 dx = abs(zr-z) < abs(z-zl) ? viewPos(vUv+vec2(uTexel.x,0),zr)-P : P-viewPos(vUv-vec2(uTexel.x,0),zl);
    vec3 dy = abs(zu-z) < abs(z-zd) ? viewPos(vUv+vec2(0,uTexel.y),zu)-P : P-viewPos(vUv-vec2(0,uTexel.y),zd);
    N = normalize(cross(dx,dy));
  }
  vec3 wN = normalize(mat3(uCamWorld)*N);
  vec3 vd = normalize(mat3(uCamWorld)*viewPos(vUv, 1.0));
  vec3 V = -vd;
  vec3 behind = texture2D(uScene, vUv + N.xy*0.035*min(th,1.0)).rgb;
  behind *= exp(-vec3(0.35,0.09,0.07)*th);
  float fres = 0.04 + 0.96*pow(1.0-max(dot(wN,V),0.0),5.0);
  vec3 refl = texture(uSkyCube, reflect(vd,wN)).rgb;
  float ndl = dot(wN,uSunDir)*0.35+0.65;
  float fwd = pow(max(dot(vd,uSunDir),0.0), 6.0);
  vec3 white = vec3(0.62,0.71,0.8)*0.62 + SUN_COL*(0.13*ndl + 0.28*fwd);
  float scatter = clamp(1.0 - exp(-th*(0.25+aer*1.5)), 0.0, 1.0);
  vec3 wp = (uCamWorld*vec4(viewPos(vUv, z > 0.0 ? z : 20.0),1.0)).xyz;
  float grain = fbm3(wp*5.0);
  th *= 0.45 + 1.1*grain;
  white *= 0.82 + 0.36*grain;
  vec3 col = mix(behind, white, scatter);
  col = mix(col, refl, fres*0.6*(z>0.0?1.0:0.0));
  if(z > 0.0) col += SUN_COL*pow(max(dot(wN, normalize(V+uSunDir)),0.0), 180.0)*0.8;
  float alpha = clamp(1.0 - exp(-th*2.1), 0.0, 0.88);
  gl_FragColor = vec4(mix(scene, col, alpha), 1.0);
}`;

const DOWN = /* glsl */ `
uniform sampler2D uTex; uniform vec2 uTexel; uniform float uThresh; varying vec2 vUv;
void main(){
  vec3 c = vec3(0.0);
  c += texture2D(uTex, vUv+uTexel*vec2(-1,-1)).rgb; c += texture2D(uTex, vUv+uTexel*vec2(1,-1)).rgb;
  c += texture2D(uTex, vUv+uTexel*vec2(-1,1)).rgb; c += texture2D(uTex, vUv+uTexel*vec2(1,1)).rgb;
  c *= 0.25;
  if(uThresh > 0.0){ float l = max(c.r,max(c.g,c.b)); c *= max(l-uThresh,0.0)/max(l,1e-3); c = min(c, vec3(8.0)); }
  gl_FragColor = vec4(c,1.0);
}`;

const FINAL = /* glsl */ `
uniform sampler2D uTex, uB0, uB1, uB2, uB3; uniform float uTime, uHurt, uAspect; uniform vec2 uTexel; varying vec2 vUv;
vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14), 0.0, 1.0); }
void main(){
  vec3 c = texture2D(uTex, vUv).rgb;
  vec3 bloom = texture2D(uB0,vUv).rgb*0.35 + texture2D(uB1,vUv).rgb*0.3 + texture2D(uB2,vUv).rgb*0.3 + texture2D(uB3,vUv).rgb*0.3;
  c += bloom*0.22;
  vec2 q = vUv-0.5;
  c *= 1.0 - dot(q,q)*0.42;
  c = aces(c*0.82);
  float l = dot(c, vec3(0.2126,0.7152,0.0722));
  c = mix(vec3(l), c, 1.08);
  c *= mix(vec3(0.95,1.0,1.06), vec3(1.05,1.0,0.94), smoothstep(0.15,0.8,l));
  c = pow(c, vec3(1.0/2.2));
  c = mix(c, vec3(0.45,0.0,0.0), uHurt*smoothstep(0.08,0.5,dot(q,q)));
  c += (fract(sin(dot(vUv*vec2(913.1,411.7)+uTime, vec2(12.9898,78.233)))*43758.5453)-0.5)/160.0;
  gl_FragColor = vec4(c,1.0);
}`;

export class Pipeline {
  renderer: THREE.WebGLRenderer;
  camera = new THREE.PerspectiveCamera(62, 1, 0.3, 12000);
  solid = new THREE.Scene();
  waterScene = new THREE.Scene();
  private sprayScene = new THREE.Scene();
  private shadowCam = new THREE.OrthographicCamera(-90, 90, 90, -90, 1, 500);
  private fsScene = new THREE.Scene();
  private fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private sprayMesh!: THREE.Mesh;
  private spray = sprayMaterials();
  private beads!: THREE.ShaderMaterial;
  private rt: Record<string, THREE.WebGLRenderTarget> = {};
  private bloom: THREE.WebGLRenderTarget[] = [];
  private mats = {
    blit: FS(BLIT, { uColor: { value: null }, uDepth: { value: null } }),
    smooth: FS(SMOOTH, { uDepth: { value: null }, uThick: { value: null }, uDir: { value: new THREE.Vector2() } }),
    fluid: null as unknown as THREE.ShaderMaterial,
    down: FS(DOWN, { uTex: { value: null }, uTexel: { value: new THREE.Vector2() }, uThresh: { value: 0 } }),
    final: FS(FINAL, {
      uTex: { value: null }, uB0: { value: null }, uB1: { value: null }, uB2: { value: null }, uB3: { value: null },
      uTime: { value: 0 }, uHurt: { value: 0 }, uAspect: { value: 1 }, uTexel: { value: new THREE.Vector2() },
    }),
  };
  shared: Record<string, THREE.IUniform>;
  private skyMesh: THREE.Mesh;
  private dummy = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  private size = new THREE.Vector2();
  sun = new THREE.Vector3(0.42, 0.36, 0.83).normalize();
  hurt = 0;

  constructor(canvas: HTMLCanvasElement, public quality: number) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", preserveDrawingBuffer: true });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.dummy.needsUpdate = true;
    const noise = new THREE.Data3DTexture(new Uint8Array(noiseTable.map((v) => v * 255)), NS, NS, NS);
    noise.format = THREE.RedFormat;
    noise.minFilter = noise.magFilter = THREE.LinearFilter;
    noise.wrapS = noise.wrapT = noise.wrapR = THREE.RepeatWrapping;
    noise.unpackAlignment = 1;
    noise.needsUpdate = true;

    const cube = new THREE.WebGLCubeRenderTarget(quality > 0 ? 768 : 384, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.shared = {
      uSunDir: { value: this.sun }, uCam: { value: new THREE.Vector3() }, uNoise: { value: noise },
      uSkyCube: { value: cube.texture }, uShadowMap: { value: this.dummy }, uShadowMat: { value: new THREE.Matrix4() },
      uTime: { value: 0 }, uMirror: { value: 1 },
    };
    const sky = new THREE.ShaderMaterial({
      uniforms: { uSunDir: this.shared.uSunDir, uNoise: this.shared.uNoise },
      vertexShader: "varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
      fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false,
    });
    const skyScene = new THREE.Scene();
    skyScene.add(new THREE.Mesh(new THREE.BoxGeometry(100, 100, 100), sky));
    new THREE.CubeCamera(1, 200, cube).update(this.renderer, skyScene);

    this.skyMesh = new THREE.Mesh(
      new THREE.BoxGeometry(9000, 9000, 9000),
      new THREE.ShaderMaterial({
        uniforms: { uSkyCube: this.shared.uSkyCube },
        vertexShader: "varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.0); }",
        fragmentShader: "uniform samplerCube uSkyCube; varying vec3 vDir; void main(){ gl_FragColor = textureCube(uSkyCube, normalize(vDir)); }",
        side: THREE.BackSide, depthWrite: false,
      }),
    );
    this.skyMesh.renderOrder = -1;
    this.skyMesh.frustumCulled = false;
    this.solid.add(this.skyMesh);
    this.quad.frustumCulled = false;
    this.fsScene.add(this.quad);
    this.mats.fluid = FS(FLUID, {
      ...this.shared, uScene: { value: null }, uFluid: { value: null }, uTexel: { value: new THREE.Vector2() },
      uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() },
    });
  }

  addParticles(p: Particles) {
    this.beads = beadMaterial(this.shared);
    this.sprayMesh = new THREE.Mesh(p.spray, this.spray.depth);
    this.sprayMesh.frustumCulled = false;
    this.sprayScene.add(this.sprayMesh);
    const foam = new THREE.Mesh(p.foamGeo, foamMaterial(this.shared));
    foam.frustumCulled = false;
    this.waterScene.add(foam);
  }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.size.set(w, h);
    Object.values(this.rt).forEach((t) => t.dispose());
    this.bloom.forEach((t) => t.dispose());
    const mk = (rw: number, rh: number, o: THREE.RenderTargetOptions = {}) =>
      new THREE.WebGLRenderTarget(Math.max(1, rw | 0), Math.max(1, rh | 0), { type: THREE.HalfFloatType, depthBuffer: false, ...o });
    const depth = (rw: number, rh: number) => new THREE.DepthTexture(rw | 0, rh | 0, THREE.UnsignedIntType);
    const fo = { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    const S = this.quality > 0 ? 2048 : 1024;
    const k = this.quality > 0 ? 0.7 : 0.85;
    this.rt = {
      shadow: mk(S, S, { type: THREE.UnsignedByteType, depthBuffer: true, depthTexture: depth(S, S) }),
      refl: mk(w / 2, h / 2, { depthBuffer: true }),
      opaque: mk(w, h, { depthBuffer: true, depthTexture: depth(w, h) }),
      main: mk(w, h, { depthBuffer: true, depthTexture: depth(w, h), samples: 0 }),
      fz: mk(w * k, h * k, { ...fo, depthBuffer: true }),
      ft: mk(w * k, h * k),
      fa: mk(w * k, h * k, fo),
      fb: mk(w * k, h * k),
      comp: mk(w, h),
    };
    this.bloom = [2, 4, 8, 16].map((d) => mk(w / d, h / d));
  }

  private full(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.fsScene, this.fsCam);
  }

  render(water: Record<string, THREE.IUniform>, focus: THREE.Vector3, time: number) {
    const r = this.renderer, cam = this.camera, S = this.shared, rt = this.rt;
    cam.updateMatrixWorld();
    S.uTime.value = time;
    r.setClearColor(0x000000, 0);

    // sun shadow map
    const sc = this.shadowCam;
    const tx = Math.round(focus.x), tz = Math.round(focus.z);
    sc.position.set(tx, 0, tz).addScaledVector(this.sun, 240);
    sc.lookAt(tx, 0, tz);
    sc.updateMatrixWorld();
    S.uShadowMap.value = this.dummy;
    this.skyMesh.visible = false;
    S.uCam.value.copy(cam.position);
    r.setRenderTarget(rt.shadow);
    r.clear();
    r.render(this.solid, sc);
    S.uShadowMat.value.multiplyMatrices(sc.projectionMatrix, sc.matrixWorldInverse);
    S.uShadowMap.value = rt.shadow.depthTexture;

    // planar reflection of rocks, craft and sharks
    this.solid.scale.y = -1;
    S.uMirror.value = -1;
    r.setRenderTarget(rt.refl);
    r.clear();
    r.render(this.solid, cam);
    this.solid.scale.y = 1;
    S.uMirror.value = 1;
    this.solid.updateMatrixWorld(true);

    // opaque scene (also the refraction source)
    this.skyMesh.visible = true;
    this.skyMesh.position.copy(cam.position);
    r.setRenderTarget(rt.opaque);
    r.clear();
    r.render(this.solid, cam);

    // water and foam
    r.setRenderTarget(rt.main);
    r.clear();
    this.mats.blit.uniforms.uColor.value = rt.opaque.texture;
    this.mats.blit.uniforms.uDepth.value = rt.opaque.depthTexture;
    this.mats.blit.depthTest = true;
    this.mats.blit.depthWrite = true;
    this.mats.blit.depthFunc = THREE.AlwaysDepth;
    this.full(this.mats.blit, rt.main);
    water.uOpaque.value = rt.opaque.texture;
    water.uDepth.value = rt.opaque.depthTexture;
    water.uRefl.value = rt.refl.texture;
    water.uRes.value.copy(this.size);
    r.render(this.waterScene, cam);

    // spray: droplet depth, thickness, smoothing, shading
    for (const m of [this.spray.depth, this.spray.thick]) {
      m.uniforms.uSceneDepth.value = rt.main.depthTexture;
      m.uniforms.uRes.value.set(rt.fz.width, rt.fz.height);
    }
    this.sprayMesh.material = this.spray.depth;
    r.setRenderTarget(rt.fz);
    r.clear();
    r.render(this.sprayScene, cam);
    this.sprayMesh.material = this.spray.thick;
    r.setRenderTarget(rt.ft);
    r.clear();
    r.render(this.sprayScene, cam);
    const sm = this.mats.smooth.uniforms;
    // first pass reads depth.r and thickness.rg, output packs (depth, thickness, aerated)
    sm.uDepth.value = rt.fz.texture;
    sm.uThick.value = rt.ft.texture;
    sm.uDir.value.set(1 / rt.fz.width, 0);
    this.full(this.mats.smooth, rt.fa);
    this.full(this.packedSmooth(rt.fa.texture, 0, 1 / rt.fz.height), rt.fb);

    const fu = this.mats.fluid.uniforms;
    fu.uScene.value = rt.main.texture;
    fu.uFluid.value = rt.fb.texture;
    fu.uTexel.value.set(1 / rt.fb.width, 1 / rt.fb.height);
    fu.uInvProj.value.copy(cam.projectionMatrixInverse);
    fu.uCamWorld.value.copy(cam.matrixWorld);
    this.full(this.mats.fluid, rt.comp);
    this.beads.uniforms.uSceneDepth.value = rt.main.depthTexture;
    this.beads.uniforms.uRes.value.set(rt.comp.width, rt.comp.height);
    this.sprayMesh.material = this.beads;
    r.render(this.sprayScene, cam);

    // bloom + grade
    let src = rt.comp;
    this.bloom.forEach((b, i) => {
      const d = this.mats.down.uniforms;
      d.uTex.value = src.texture;
      d.uTexel.value.set(1 / src.width, 1 / src.height);
      d.uThresh.value = i === 0 ? 2.2 : 0;
      this.full(this.mats.down, b);
      src = b;
    });
    const f = this.mats.final.uniforms;
    f.uTex.value = rt.comp.texture;
    this.bloom.forEach((b, i) => (f["uB" + i].value = b.texture));
    f.uTime.value = time % 10;
    f.uHurt.value = this.hurt;
    this.full(this.mats.final, null);
  }

  private second?: THREE.ShaderMaterial;
  private packedSmooth(tex: THREE.Texture, dx: number, dy: number) {
    this.second ??= FS(
      /* glsl */ `
      uniform sampler2D uTex; uniform vec2 uDir; varying vec2 vUv;
      void main(){
        float z = texture2D(uTex, vUv).r;
        float rad = z > 0.0 ? clamp(32.0/z, 1.0, 5.0) : 3.0;
        float ref = z;
        if(z <= 0.0) for(int i=-2;i<=2;i++){ float s = texture2D(uTex, vUv+uDir*float(i)).r; if(s>0.0 && (ref<=0.0||s<ref)) ref=s; }
        float sum=0.0, w=0.0, tw=0.0; vec2 t=vec2(0.0);
        for(int i=-5;i<=5;i++){
          float s = texture2D(uTex, vUv + uDir*float(i)*rad*0.4).r;
          float g = exp(-float(i*i)/12.0), tg = exp(-float(i*i)/6.0);
          t += texture2D(uTex, vUv + uDir*float(i)*0.55).gb*tg; tw += tg;
          if(s>0.0 && abs(s-ref)<0.9){ sum+=s*g; w+=g; }
        }
        gl_FragColor = vec4(w > (z > 0.0 ? 0.0 : 1.2) ? sum/w : 0.0, t/tw, 1.0);
      }`,
      { uTex: { value: null }, uDir: { value: new THREE.Vector2() } },
    );
    this.second.uniforms.uTex.value = tex;
    this.second.uniforms.uDir.value.set(dx, dy);
    return this.second;
  }
}
