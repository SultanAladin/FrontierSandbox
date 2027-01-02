import ErosionWorker from "../erosion/worker?worker&inline";
import { defaultErosion, HARD_TABLE, type ErosionParams, type ErosionResult, type MountainParams, type WorkerMessage } from "../erosion/types";
import { FALLS_FS } from "./shaders/falls";
import { MAX_PARTICLES, Particles, STRIDE } from "../sim/particles";
import { MAX_GRASS, scatterGrass } from "../sim/vegetation";
import { WaterSim } from "../sim/water";
import { buildScene, MAX_ROCKS, MAX_SEGMENTS, rockRadius } from "../terrain/builder";
import { KIND_INFO, PALETTES } from "../terrain/defaults";
import { DEMOS, TOOLS, type DemoDef } from "../terrain/demos";
import { clamp, resample } from "../terrain/math";
import type { BuiltScene, CaveObject, CaveScene, CaveType, LookParams, Quality, Scene, Spline, Vec3, WaterParams } from "../terrain/types";
import { Camera, FOV_Y } from "./camera";
import { LiquidRenderer } from "./liquid";
import { Walker } from "./walker";
import { createDataTexture, createProgram, createTexture2D, createTexture3D, type Program } from "./glUtils";
import { BAKE_FS, BAND, MAX_ROCKS_PER_BRICK, MAX_SEGS_PER_BRICK } from "./shaders/bake";
import { CAVE_FS, MAX_OBJECTS } from "./shaders/cave";
import { NOISE_FS } from "./shaders/common";
import { LIGHT_FS } from "./shaders/light";
import { SCENE_FS } from "./shaders/scene";
import { GRASS_FS, GRASS_VS, PARTICLE_FS, PARTICLE_VS, POST_FS, SIM_N, WATER_FS, WATER_VS } from "./shaders/water";

const CANYON_RES: Record<Quality, Vec3> = {
  draft: [160, 72, 160],
  medium: [256, 112, 256],
  high: [320, 144, 320],
  ultra: [416, 176, 416],
};
const CAVE_VOXEL: Record<Quality, number> = { draft: 0.48, medium: 0.32, high: 0.26, ultra: 0.22 };

const BRICK = 32;
const NOISE_SIZE = 96; // noise only shapes geometry, it is never used for colour
const LIGHT_PASSES = 6;
const MAX_ACCUM = 8;

const CAVE_CODE: Partial<Record<CaveType, number>> = { chamber: 0, passage: 1, shaft: 2, wall: 3, pillar: 4, boulder: 5, ledge: 6, stairs: 7 };
const CARVES: CaveType[] = ["chamber", "passage", "shaft"];

export type Tool = "camera" | "splash" | "boulder" | "pour" | "place";

export type SceneInput = { kind: "mountain"; mountain: MountainParams } | { kind: "canyon"; scene: Scene } | { kind: "cave"; cave: CaveScene };

export interface EngineStats {
  fps: number;
  progress: number;
  baking: boolean;
  primitives: number;
  voxels: number;
  bakeMs: number;
  ready: boolean;
  particles: number;
  /** what the erosion worker is doing */
  stage: string;
  erosion: string;
}

interface Task {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rocks?: Int32Array;
  segs?: Int32Array;
}

interface Emitter {
  pos: Vec3;
  /** width of a falling curtain; 0 for a simple drip */
  width: number;
  spread: number;
  flow: number;
  velocity: Vec3;
}

interface Built {
  primitives: number;
  lights: [number, number, number, number][];
  emitters: Emitter[];
  canyon: BuiltScene | null;
  input: SceneInput;
}

interface Volume {
  tex: WebGLTexture;
  res: Vec3;
  format: number;
}

interface BakeJob {
  tasks: Task[];
  next: number;
  built: Built;
  demo: DemoDef;
  vol: Volume;
  start: number;
  erosion: ErosionParams;
  waterLevel: number;
  /** set once the GPU bake is done and the volume is being read back or eroded */
  post?: { slice: number; dist: Float32Array; aux: Float32Array; extra: Float32Array | null; worker: Worker | null };
}

/** per-volume results of the erosion pass */
interface Eroded {
  map: WebGLTexture;
  layer: number;
  snow: number;
  result: Omit<ErosionResult, "dist" | "aux" | "map">;
}

interface Targets {
  w: number;
  h: number;
  scene: WebGLTexture;
  sceneFbo: WebGLFramebuffer;
  comp: WebGLTexture;
  compFbo: WebGLFramebuffer;
  depth: WebGLRenderbuffer;
}

function distToSegment(p: Vec3, a: Vec3, b: Vec3): number {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const l2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
  const t = l2 > 0 ? clamp((ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2, 0, 1) : 0;
  return Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t);
}

const halton = (i: number, b: number) => {
  let f = 1;
  let r = 0;
  while (i > 0) {
    f /= b;
    r += f * (i % b);
    i = Math.floor(i / b);
  }
  return r;
};

export class TerrainEngine {
  readonly camera = new Camera();
  onStats: (s: EngineStats) => void = () => {};
  onMap: (c: HTMLCanvasElement) => void = () => {};
  onPlace: (p: Vec3) => void = () => {};
  renderScale = 0.7;
  selected = "";
  tool: Tool = "camera";

  private gl: WebGL2RenderingContext;
  private progs: Record<"falls" | "noise" | "bake" | "cave" | "light" | "scene" | "water" | "particle" | "grass" | "post", Program>;
  private fbo: WebGLFramebuffer;
  private vao: WebGLVertexArrayObject;
  private particleVao: WebGLVertexArrayObject;
  private particleBuf: WebGLBuffer;
  private grassVao: WebGLVertexArrayObject;
  private grassBuf: WebGLBuffer;
  private grassCount = 0;
  private noiseTex: WebGLTexture;
  private instTex: WebGLTexture;
  private segTex: WebGLTexture;
  private objTex: WebGLTexture;
  private water: WaterSim;
  private particles = new Particles();
  private liquid: LiquidRenderer;
  private walker: Walker;
  walking = false;
  /** virtual stick for touch screens: forward, right */
  readonly stick = [0, 0];
  private settle = 0;
  /** eye adaptation: 1 inside the cave, 0 out in the open */
  private inside = 1;
  private floatBlend: boolean;

  private demo: DemoDef = DEMOS.canyon;
  private eroded: Eroded | null = null;
  private eroView = 0;
  private eroDummy: WebGLTexture;
  private front: { vol: Volume; built: Built; demo: DemoDef } | null = null;
  private spare: Volume | null = null;
  private job: BakeJob | null = null;
  private light: (Volume & { pass: number; slice: number }) | null = null;
  private lightReady = false;
  private sync: WebGLSync | null = null;
  private syncStart = 0;
  private batch = 2;
  private targets: Targets | null = null;
  private accum = 0;
  private mapPending = false;

  private look: LookParams;
  private waterParams: WaterParams = DEMOS.canyon.water;
  private splines: Spline[] = [];
  private objects: CaveObject[] = [];
  private raf = 0;
  private dirty = true;
  private compDirty = true;
  private interactUntil = 0;
  private wasInteracting = false;
  private keys = new Set<string>();
  private lastTime = performance.now();
  private time = 0;
  private frames = 0;
  private frameNo = 0;
  private fpsTime = performance.now();
  private pouring: Vec3 | null = null;
  private emitCarry: number[] = [];
  private pourCarry = 0;
  private stats: EngineStats = { fps: 0, progress: 0, baking: false, primitives: 0, voxels: 0, bakeMs: 0, ready: false, particles: 0, stage: "", erosion: "" };
  private cleanup: (() => void)[] = [];
  private disposed = false;

  constructor(
    private canvas: HTMLCanvasElement,
    private overlay: HTMLCanvasElement,
    look: LookParams,
  ) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL2 is not available in this browser.");
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("This GPU cannot render to float textures (EXT_color_buffer_float is required).");
    this.floatBlend = !!gl.getExtension("EXT_float_blend");
    this.gl = gl;
    this.look = look;
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    this.progs = {
      noise: createProgram(gl, NOISE_FS),
      falls: createProgram(gl, FALLS_FS),
      bake: createProgram(gl, BAKE_FS),
      cave: createProgram(gl, CAVE_FS),
      light: createProgram(gl, LIGHT_FS),
      scene: createProgram(gl, SCENE_FS),
      water: createProgram(gl, WATER_FS, WATER_VS),
      particle: createProgram(gl, PARTICLE_FS, PARTICLE_VS),
      grass: createProgram(gl, GRASS_FS, GRASS_VS),
      post: createProgram(gl, POST_FS),
    };
    this.fbo = gl.createFramebuffer()!;
    this.noiseTex = this.bakeNoise();
    this.instTex = createDataTexture(gl, 4, MAX_ROCKS);
    this.segTex = createDataTexture(gl, 3, MAX_SEGMENTS);
    this.objTex = createDataTexture(gl, 3, MAX_OBJECTS);
    this.water = new WaterSim(gl);
    this.eroDummy = createTexture2D(gl, 1, 1, gl.RGBA16F, gl.LINEAR);

    const instanced = (bytes: number, attribs: [number, number][], stride: number) => {
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      const buf = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.DYNAMIC_DRAW);
      attribs.forEach(([size, offset], i) => {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride * 4, offset * 4);
        gl.vertexAttribDivisor(i, 1);
      });
      return [vao, buf] as const;
    };
    [this.particleVao, this.particleBuf] = instanced(MAX_PARTICLES * STRIDE * 4, [[4, 0], [4, 4], [1, 8]], STRIDE);
    [this.grassVao, this.grassBuf] = instanced(MAX_GRASS * 20, [[4, 0], [1, 4]], 5);
    this.liquid = new LiquidRenderer(gl, this.particleBuf);
    this.walker = new Walker(gl);
    gl.bindVertexArray(this.vao);

    this.bindInput();
    this.raf = requestAnimationFrame(this.frame);
  }

  /* -------------------------------------------------------------- setup */

  private bakeNoise(): WebGLTexture {
    const gl = this.gl;
    const p = this.progs.noise;
    const tex = createTexture3D(gl, NOISE_SIZE, NOISE_SIZE, NOISE_SIZE, gl.RGBA8, gl.REPEAT);
    gl.useProgram(p.prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, NOISE_SIZE, NOISE_SIZE);
    gl.uniform1f(p.loc("uSize"), NOISE_SIZE);
    for (let z = 0; z < NOISE_SIZE; z++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex, 0, z);
      gl.uniform1f(p.loc("uSlice"), z);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return tex;
  }

  /* -------------------------------------------------------------- scene */

  /** Switch demo: the old volume is dropped until the new one has been baked. */
  setDemo(demo: DemoDef) {
    if (demo.id === this.demo.id) return;
    this.demo = demo;
    this.cancelJob();
    this.front = null;
    this.lightReady = false;
    this.grassCount = 0;
    this.water.ready = false;
    this.particles.clear();
    this.pouring = null;
    this.stats.ready = false;
    this.emit();
  }

  setErosionView(view: number) {
    if (view === this.eroView) return;
    this.eroView = view;
    this.dirty = true;
  }

  private cancelJob() {
    this.job?.post?.worker?.terminate();
    this.job = null;
  }

  setOverlayData(splines: Spline[], objects: CaveObject[]) {
    this.splines = splines;
    this.objects = objects;
    this.compDirty = true;
  }

  setLook(look: LookParams) {
    const o = this.look;
    const relight = o.sunAzimuth !== look.sunAzimuth || o.sunElevation !== look.sunElevation || o.sunIntensity !== look.sunIntensity || o.palette !== look.palette;
    this.look = look;
    if (relight && this.light) {
      this.light.pass = 0;
      this.light.slice = 0;
    }
    this.dirty = true;
  }

  setWater(w: WaterParams) {
    const old = this.waterParams;
    this.waterParams = w;
    this.particles.amount = w.splash;
    if (this.water.ready && (old.level !== w.level || old.mode !== w.mode)) this.water.reset(w.level);
    this.dirty = true;
  }

  invalidate() {
    this.dirty = true;
  }

  resetWater() {
    this.particles.clear();
    if (this.water.ready) this.water.reset(this.waterParams.level);
    this.compDirty = true;
  }

  /** Start (or restart) a GPU bake of the scene into the spare volume. */
  bake(input: SceneInput, quality: Quality, erosion: ErosionParams = defaultErosion) {
    const gl = this.gl;
    const demo = this.demo;
    this.cancelJob();
    const canyon = input.kind !== "cave";
    const max3d = gl.getParameter(gl.MAX_3D_TEXTURE_SIZE) as number;
    const res: Vec3 = canyon
      ? input.kind === "mountain"
        ? [CANYON_RES[quality][0], Math.ceil(demo.volSize[1] / (demo.volSize[0] / CANYON_RES[quality][0]) / 4) * 4, CANYON_RES[quality][2]]
        : CANYON_RES[quality]
      : (demo.volSize.map((s) => Math.min(max3d, Math.ceil(s / CAVE_VOXEL[quality] / 4) * 4)) as Vec3);
    const format = canyon ? gl.RG16F : gl.RGBA16F;
    if (!this.spare || this.spare.res.join() !== res.join() || this.spare.format !== format) {
      if (this.spare) gl.deleteTexture(this.spare.tex);
      gl.activeTexture(gl.TEXTURE7);
      this.spare = { tex: createTexture3D(gl, res[0], res[1], res[2], format, gl.CLAMP_TO_EDGE), res, format };
    }

    let built: Built;
    let tasks: Task[] = [];
    if (input.kind === "mountain") {
      built = { primitives: 1, lights: [], emitters: [], canyon: null, input };
    } else if (input.kind === "canyon") {
      const scene = buildScene(input.scene);
      this.uploadCanyon(scene);
      // a small waterfall spilling off the gorge rim
      const emitters: Emitter[] = input.scene.terrain.enableGorge ? [{ pos: [2, 10.5, 10], width: 2.4, spread: 0.4, flow: 1.1, velocity: [0, 0, 1.2] }] : [];
      built = { primitives: scene.rocks.length + scene.segments.length, lights: scene.lights, emitters, canyon: scene, input };
      tasks = this.makeBricks(scene, input.scene, res);
    } else {
      built = this.uploadCave(input);
      // slices are tiled so that a single draw never stalls the GPU
      const tw = Math.ceil(res[0] / 2);
      const th = Math.ceil(res[1] / 2);
      for (let z = 0; z < res[2]; z++)
        for (let y = 0; y < res[1]; y += th)
          for (let x = 0; x < res[0]; x += tw) tasks.push({ x, y, z, w: Math.min(tw, res[0] - x), h: Math.min(th, res[1] - y), d: 1 });
    }
    this.job = { tasks, next: 0, built, demo, vol: this.spare, start: performance.now(), erosion, waterLevel: this.waterParams.level };
    this.batch = 2;
    this.stats.baking = true;
    this.stats.progress = 0;
    this.stats.stage = "Sculpting the SDF";
    this.stats.primitives = built.primitives;
    this.stats.voxels = res[0] * res[1] * res[2];
    this.emit();
  }

  private uploadCanyon(built: BuiltScene) {
    const gl = this.gl;
    const rocks = new Float32Array(Math.max(1, built.rocks.length) * 16);
    built.rocks.forEach((r, i) => {
      rocks.set([...r.pos, r.type, ...r.scale, r.seed, ...r.quat, r.op, r.blend, r.noise, 0], i * 16);
    });
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.instTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4, rocks.length / 16, gl.RGBA, gl.FLOAT, rocks);

    const segs = new Float32Array(Math.max(1, built.segments.length) * 12);
    built.segments.forEach((s, i) => {
      segs.set([...s.a, s.ra, ...s.b, s.rb, s.kind, s.floorA, s.floorB, 0], i * 12);
    });
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.segTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 3, segs.length / 12, gl.RGBA, gl.FLOAT, segs);
  }

  private uploadCave(input: { kind: "cave"; cave: CaveScene }): Built {
    const gl = this.gl;
    const on = input.cave.objects.filter((o) => o.enabled);
    const solids = on.filter((o) => CAVE_CODE[o.type] !== undefined).slice(0, MAX_OBJECTS);
    const data = new Float32Array(Math.max(1, solids.length) * 12);
    solids.forEach((o, i) => {
      data.set([o.x, o.y, o.z, CAVE_CODE[o.type]!, o.sx, o.sy, o.sz, 0, (o.yaw * Math.PI) / 180, o.rough, o.blend, CARVES.includes(o.type) ? 1 : 0], i * 12);
    });
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.objTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 3, data.length / 12, gl.RGBA, gl.FLOAT, data);

    const p = this.progs.cave;
    const c = input.cave.params;
    gl.useProgram(p.prog);
    gl.uniform1i(p.loc("uCount"), solids.length);
    const values: [string, number][] = [
      ["uSeed", c.seed], ["uMassifTop", c.massifTop], ["uRough", c.rough], ["uStrata", c.strata], ["uStrataSize", c.strataSize],
      ["uTilt", c.tilt], ["uFlute", c.flute], ["uPits", c.pits], ["uFloorNoise", c.floorNoise], ["uRipples", c.ripples],
      ["uSlope", c.slope], ["uStreamW", c.streamWidth], ["uStreamD", c.streamDepth],
    ];
    values.forEach(([n, v]) => gl.uniform1f(p.loc(n), v));
    gl.uniform3f(p.loc("uMassif"), c.massifBack ?? 0, c.massifFront ?? 0, c.massifHalf ?? 0);
    const line = (type: CaveType, uniform: string, count: string) => {
      const pts = on.filter((o) => o.type === type).slice(0, 16);
      if (pts.length) gl.uniform2fv(p.loc(uniform), pts.flatMap((o) => [o.x, o.z]));
      gl.uniform1i(p.loc(count), pts.length);
    };
    line("stream", "uStream[0]", "uStreamN");
    line("path", "uPath[0]", "uPathN");
    const pools = on.filter((o) => o.type === "pool").slice(0, 12);
    if (pools.length) gl.uniform4fv(p.loc("uPools[0]"), pools.flatMap((o) => [o.x, o.z, o.sx, o.sy]));
    gl.uniform1i(p.loc("uPoolN"), pools.length);

    return {
      primitives: on.length,
      lights: on.filter((o) => o.type === "lantern").slice(0, 24).map((o) => [o.x, o.y, o.z, o.sx]),
      emitters: on
        .filter((o) => o.type === "spring")
        .map((o) => {
          const a = (o.yaw * Math.PI) / 180;
          const curtain = o.sz > 1.2;
          return { pos: [o.x, o.y, o.z] as Vec3, width: curtain ? o.sz : 0, spread: o.sx, flow: o.sy, velocity: (curtain ? [Math.sin(a) * 1.2, 0, Math.cos(a) * 1.2] : [0, 0, 0]) as Vec3 };
        }),
      canyon: null,
      input,
    };
  }

  /**
   * Splits the canyon volume into bricks and lists which primitives can reach each one.
   * This is only broad-phase culling; distances are computed in the shader.
   */
  private makeBricks(built: BuiltScene, scene: Scene, res: Vec3): Task[] {
    const bricks: Task[] = [];
    const { volMin, volSize } = this.demo;
    const vox = volSize.map((s, i) => s / res[i]);
    const amp = scene.rocks.noiseAmp;
    const radii = built.rocks.map((r) => rockRadius(r, amp));
    const warp = scene.terrain.warp * 3 + 2;

    for (let z = 0; z < res[2]; z += BRICK)
      for (let y = 0; y < res[1]; y += BRICK)
        for (let x = 0; x < res[0]; x += BRICK) {
          const size = [Math.min(BRICK, res[0] - x), Math.min(BRICK, res[1] - y), Math.min(BRICK, res[2] - z)];
          const lo = [x, y, z].map((v, i) => volMin[i] + v * vox[i]);
          const hi = lo.map((v, i) => v + size[i] * vox[i]);
          const center: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
          const half = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;

          let rocks: number[] = [];
          built.rocks.forEach((r, i) => {
            let d2 = 0;
            for (let a = 0; a < 3; a++) {
              const d = Math.max(lo[a] - r.pos[a], 0, r.pos[a] - hi[a]);
              d2 += d * d;
            }
            const reach = radii[i] + BAND + r.blend;
            if (d2 < reach * reach) rocks.push(i);
          });
          if (rocks.length > MAX_ROCKS_PER_BRICK) {
            rocks = rocks
              .sort((a, b) => radii[b] - radii[a])
              .slice(0, MAX_ROCKS_PER_BRICK)
              .sort((a, b) => a - b);
          }

          const segs: number[] = [];
          built.segments.forEach((s, i) => {
            if (segs.length >= MAX_SEGS_PER_BRICK) return;
            if (s.kind === 0) {
              const flat = (v: Vec3): Vec3 => [v[0], 0, v[2]];
              const dist = distToSegment(flat(center), flat(s.a), flat(s.b));
              const halfXZ = Math.hypot(hi[0] - lo[0], hi[2] - lo[2]) / 2;
              const reach = Math.max(s.ra, s.rb) * (1 + scene.terrain.gorgeFlare * 1.8) + warp + BAND;
              if (dist - halfXZ < reach) segs.push(i);
            } else {
              const reach = Math.max(s.ra, s.rb) + scene.terrain.caveRough * 2 + BAND + 0.5;
              if (distToSegment(center, s.a, s.b) - half < reach) segs.push(i);
            }
          });

          bricks.push({ x, y, z, w: size[0], h: size[1], d: size[2], rocks: Int32Array.from(rocks), segs: Int32Array.from(segs) });
        }
    return bricks;
  }

  /* --------------------------------------------------------------- bake */

  /** Returns false while the GPU is still busy with the previous batch. */
  private gpuIdle(): boolean {
    const gl = this.gl;
    if (!this.sync) return true;
    if (gl.getSyncParameter(this.sync, gl.SYNC_STATUS) !== gl.SIGNALED) return false;
    gl.deleteSync(this.sync);
    this.sync = null;
    const elapsed = performance.now() - this.syncStart;
    if (elapsed < 30) this.batch = Math.min(64, Math.ceil(this.batch * 1.5));
    else if (elapsed > 60) this.batch = Math.max(this.job ? 3 : 1, Math.floor(this.batch * 0.6));
    return true;
  }

  private fence() {
    const gl = this.gl;
    this.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    this.syncStart = performance.now();
    gl.flush();
  }

  private stepBake() {
    const gl = this.gl;
    const job = this.job!;
    if (job.next >= job.tasks.length) {
      this.stepErosion(job);
      return;
    }
    const input = job.built.input;
    const p = input.kind === "canyon" ? this.progs.bake : this.progs.cave;
    gl.useProgram(p.prog);
    this.bindTex(0, gl.TEXTURE_3D, this.noiseTex, p, "uNoise");
    gl.uniform3fv(p.loc("uVolMin"), job.demo.volMin);
    gl.uniform3fv(p.loc("uVolSize"), job.demo.volSize);
    gl.uniform3fv(p.loc("uRes"), job.vol.res);
    if (input.kind === "canyon") {
      const t = input.scene.terrain;
      const k = input.scene.rocks;
      const built = job.built.canyon!;
      this.bindTex(2, gl.TEXTURE_2D, this.instTex, p, "uInst");
      this.bindTex(3, gl.TEXTURE_2D, this.segTex, p, "uSegs");
      const mesas = new Float32Array(32);
      built.mesas.forEach((m, i) => mesas.set(m, i * 4));
      gl.uniform4fv(p.loc("uMesa[0]"), mesas);
      gl.uniform1i(p.loc("uMesaCount"), built.mesas.length);
      gl.uniform1f(p.loc("uSeed"), t.seed);
      gl.uniform1f(p.loc("uPlateau"), t.plateau);
      gl.uniform1f(p.loc("uGroundNoise"), t.groundNoise);
      gl.uniform1f(p.loc("uWarp"), t.warp);
      gl.uniform1f(p.loc("uStrata"), t.strata);
      gl.uniform1f(p.loc("uStrataSize"), t.strataSize);
      gl.uniform1f(p.loc("uGorgeFlare"), t.gorgeFlare);
      gl.uniform1f(p.loc("uCaveRough"), t.caveRough);
      gl.uniform1f(p.loc("uNoiseAmp"), k.noiseAmp);
      gl.uniform1f(p.loc("uNoiseFreq"), k.noiseFreq);
      gl.uniform1f(p.loc("uCracks"), k.cracks);
      gl.uniform1i(p.loc("uFacets"), Math.round(k.facets));
      gl.uniform1f(p.loc("uRoundness"), k.roundness);
    } else {
      this.bindTex(2, gl.TEXTURE_2D, this.objTex, p, "uObj");
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.enable(gl.SCISSOR_TEST);
    const end = Math.min(job.tasks.length, job.next + this.batch);
    for (; job.next < end; job.next++) {
      const b = job.tasks[job.next];
      if (b.rocks && b.segs) {
        gl.uniform1i(p.loc("uRockCount"), b.rocks.length);
        gl.uniform1i(p.loc("uSegCount"), b.segs.length);
        if (b.rocks.length) gl.uniform1iv(p.loc("uRockIdx[0]"), b.rocks);
        if (b.segs.length) gl.uniform1iv(p.loc("uSegIdx[0]"), b.segs);
      }
      gl.viewport(b.x, b.y, b.w, b.h);
      gl.scissor(b.x, b.y, b.w, b.h);
      for (let z = b.z; z < b.z + b.d; z++) {
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, job.vol.tex, 0, z);
        gl.uniform1f(p.loc("uSlice"), z);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.fence();
    this.stats.progress = (job.next / job.tasks.length) * 0.4;
    this.stats.stage = "Sculpting the SDF";
    this.emit();
  }

  /** Read the baked voxels back a few slices per frame, then hand them to the erosion worker. */
  private stepErosion(job: BakeJob) {
    const gl = this.gl;
    const [nx, ny, nz] = job.vol.res;
    const input = job.built.input;
    const cave = input.kind === "cave";
    if (!job.post) {
      const n = nx * ny * nz;
      job.post = { slice: input.kind === "mountain" ? nz : 0, dist: new Float32Array(n), aux: new Float32Array(n), extra: cave ? new Float32Array(n) : null, worker: null };
    }
    const post = job.post;
    if (post.worker) return;
    if (post.slice < nz) {
      const pixels = new Float32Array(nx * ny * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      for (const end = Math.min(nz, post.slice + 24); post.slice < end; post.slice++) {
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, job.vol.tex, 0, post.slice);
        gl.readPixels(0, 0, nx, ny, gl.RGBA, gl.FLOAT, pixels);
        const o = post.slice * nx * ny;
        for (let i = 0; i < nx * ny; i++) {
          post.dist[o + i] = pixels[i * 4];
          post.aux[o + i] = pixels[i * 4 + 1];
          if (post.extra) post.extra[o + i] = pixels[i * 4 + 2];
        }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.stats.progress = 0.4 + 0.08 * (post.slice / nz);
      this.emit();
      return;
    }
    const worker = new ErosionWorker();
    post.worker = worker;
    const fail = (message: string) => {
      worker.terminate();
      if (this.job !== job) return;
      this.job = null;
      this.stats.baking = false;
      this.stats.ready = true;
      this.stats.erosion = `Erosion failed: ${message}`;
      this.emit();
    };
    worker.onerror = (e) => fail(e.message);
    worker.onmessage = (e: MessageEvent<WorkerMessage>) => {
      if (this.job !== job || this.disposed) return worker.terminate();
      const m = e.data;
      if (m.type === "progress") {
        this.stats.progress = 0.48 + 0.34 * m.value;
        this.stats.stage = m.label;
        this.emit();
      } else if (m.type === "error") fail(m.message);
      else {
        worker.terminate();
        this.finishBake(job, m.result);
      }
    };
    worker.postMessage(
      {
        params: job.erosion,
        mountain: input.kind === "mountain" ? input.mountain : null,
        dist: post.dist,
        aux: post.aux,
        res: job.vol.res,
        volMin: job.demo.volMin,
        volSize: job.demo.volSize,
        mode: cave ? "floor" : "top",
        caveStyle: job.demo.style,
        simN: SIM_N,
        waterLevel: job.waterLevel,
        keepOut: job.demo.views.filter((v) => v.mode === "explore").map((v) => v.pos),
      },
      [post.dist.buffer, post.aux.buffer],
    );
  }

  private uploadEroded(job: BakeJob, r: ErosionResult) {
    const gl = this.gl;
    const [nx, ny, nz] = job.vol.res;
    const extra = job.post!.extra;
    const rg = job.vol.format === gl.RG16F;
    const ch = rg ? 2 : 4;
    const slice = new Float32Array(nx * ny * ch);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_3D, job.vol.tex);
    for (let z = 0; z < nz; z++) {
      const o = z * nx * ny;
      for (let i = 0; i < nx * ny; i++) {
        slice[i * ch] = r.dist[o + i];
        slice[i * ch + 1] = r.aux[o + i];
        if (!rg) {
          slice[i * ch + 2] = extra ? extra[o + i] : 0;
          slice[i * ch + 3] = 1;
        }
      }
      gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, z, nx, ny, 1, rg ? gl.RG : gl.RGBA, gl.FLOAT, slice);
    }
    if (this.eroded) gl.deleteTexture(this.eroded.map);
    const map = createTexture2D(gl, r.mapW, r.mapH, gl.RGBA16F, gl.LINEAR);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, r.mapW, r.mapH, gl.RGBA, gl.FLOAT, r.map);
    const input = job.built.input;
    this.eroded = {
      map,
      layer: job.erosion.layer,
      snow: input.kind === "mountain" ? input.mountain.snow : 0,
      result: { mapW: r.mapW, mapH: r.mapH, simFloor: r.simFloor, simTop: r.simTop, simDepth: r.simDepth, simSource: r.simSource, info: r.info },
    };
    const i = r.info;
    this.stats.erosion = `${(i.droplets / 1000).toFixed(0)}k droplets · ${Math.round(i.removed).toLocaleString()} m³ rock cut · ${(i.ms / 1000).toFixed(1)} s`;
  }

  private finishBake(job: BakeJob, result: ErosionResult) {
    const gl = this.gl;
    this.uploadEroded(job, result);
    const previous = this.front;
    this.front = { vol: job.vol, built: job.built, demo: job.demo };
    this.spare = previous ? previous.vol : null;
    this.job = null;
    this.stats.bakeMs = performance.now() - job.start;

    // water floor and vegetation come straight from the SDF
    const e = this.eroded!.result;
    // caves keep the GPU floor (it knows about roofs); open terrain uses the eroded surface
    if (job.built.input.kind === "cave") this.water.setTerrain(job.vol.tex, job.demo.volMin, job.demo.volSize, this.waterParams.level);
    else this.water.setEroded(job.demo.volMin, job.demo.volSize, e.simFloor, e.simTop, e.simDepth, e.simSource, this.waterParams.level);
    this.particles.clear();
    const input = job.built.input;
    this.grassCount = 0;
    if (input.kind === "canyon") this.placeFalls(job.built);
    if (input.kind === "cave") {
      const grass = scatterGrass(this.water, input.cave, this.waterParams.level, job.demo.volMin[1] + job.demo.volSize[1]);
      this.grassCount = grass.length / 5;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.grassBuf);
      if (grass.length) gl.bufferSubData(gl.ARRAY_BUFFER, 0, grass);
    }

    const res = job.demo.volSize.map((s) => Math.ceil(s / 0.75)) as Vec3;
    this.stats.stage = "Lighting";
    if (!this.light || this.light.res.join() !== res.join()) {
      if (this.light) gl.deleteTexture(this.light.tex);
      gl.activeTexture(gl.TEXTURE7);
      this.light = { tex: createTexture3D(gl, res[0], res[1], res[2], gl.RGBA16F, gl.CLAMP_TO_EDGE), res, format: gl.RGBA16F, pass: 0, slice: 0 };
      this.lightReady = false;
    } else {
      this.light.pass = 0;
      this.light.slice = 0;
    }
    this.dirty = true;
    this.emit();
  }

  /** Hang the waterfall just clear of the north wall, found from the baked floor. */
  private placeFalls(built: Built) {
    const e = built.emitters[0];
    if (!e) return;
    const x = e.pos[0];
    for (let z = 6; z < 16; z += 0.25) {
      const c = this.water.sample(x, z);
      if (c.floor < 2.5) {
        e.pos = [x, 8.5, z + 2.2];
        return;
      }
    }
  }

  private sunDir(elevation = this.look.sunElevation): Vec3 {
    const az = (this.look.sunAzimuth * Math.PI) / 180;
    const el = (elevation * Math.PI) / 180;
    return [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
  }

  /** Progressive bake of the irradiance volume, a few slices per frame. */
  private stepLight() {
    const gl = this.gl;
    const light = this.light!;
    const front = this.front!;
    const p = this.progs.light;
    const pal = PALETTES[this.look.palette];
    const style = front.demo.style;
    gl.useProgram(p.prog);
    this.bindTex(1, gl.TEXTURE_3D, front.vol.tex, p, "uVol");
    gl.uniform3fv(p.loc("uVolMin"), front.demo.volMin);
    gl.uniform3fv(p.loc("uVolSize"), front.demo.volSize);
    gl.uniform3fv(p.loc("uRes"), light.res);
    gl.uniform1f(p.loc("uPass"), light.pass);
    const s = this.sunDir();
    gl.uniform3fv(p.loc("uSunDir"), s);
    const warm = clamp(s[1] * 2, 0, 1);
    const I = this.look.sunIntensity;
    gl.uniform3f(p.loc("uSunCol"), I, (0.55 + 0.39 * warm) * I, (0.3 + 0.54 * warm) * I);
    const sky: Vec3 = style === 2 ? [0.62, 0.72, 0.82] : style === 1 ? [0.75, 0.72, 0.68] : [0.48, 0.64, 0.92];
    gl.uniform3fv(p.loc("uSkyCol"), sky);
    const mix = (a: number[], b: number[]) => a.map((v, i) => (v + b[i]) / 2);
    gl.uniform3fv(p.loc("uAlbedo"), mix(pal.b, pal.c));
    gl.uniform3fv(p.loc("uFloorAlbedo"), style === 3 ? mix(pal.top, pal.moss) : pal.top);
    gl.uniform1i(p.loc("uOpenSides"), 1);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, light.res[0], light.res[1]);
    if (light.pass > 0) {
      gl.enable(gl.BLEND);
      gl.blendColor(0, 0, 0, 1 / (light.pass + 1));
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    }
    const end = Math.min(light.res[2], light.slice + Math.max(1, Math.round(this.batch / 2)));
    for (; light.slice < end; light.slice++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, light.tex, 0, light.slice);
      gl.uniform1f(p.loc("uSlice"), light.slice);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.fence();
    if (light.slice >= light.res[2]) {
      light.slice = 0;
      light.pass++;
      this.lightReady = true;
      this.stats.ready = true;
      this.stats.baking = false;
      this.stats.progress = 1;
      // show the first estimate and the final result
      if (light.pass === 1 || light.pass === 3 || light.pass === LIGHT_PASSES) this.dirty = true;
      if (light.pass === 1) this.renderMap();
      this.emit();
    } else if (!this.lightReady) {
      this.stats.progress = 0.82 + 0.18 * (light.slice / light.res[2]);
      this.emit();
    }
  }

  /* ------------------------------------------------------------- render */

  private bindTex(unit: number, target: number, tex: WebGLTexture, p: Program, name: string) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, tex);
    gl.uniform1i(p.loc(name), unit);
  }

  private ensureTargets(w: number, h: number): Targets {
    const gl = this.gl;
    const old = this.targets;
    if (old && old.w === w && old.h === h) return old;
    if (old) this.deleteTargets(old);
    gl.activeTexture(gl.TEXTURE7);
    const scene = createTexture2D(gl, w, h, gl.RGBA32F, gl.NEAREST);
    const levels = Math.min(8, Math.floor(Math.log2(Math.max(w, h))) + 1);
    const comp = createTexture2D(gl, w, h, gl.RGBA16F, gl.LINEAR, levels);
    const sceneFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scene, 0);
    const compFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, compFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, comp, 0);
    const depth = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.targets = { w, h, scene, sceneFbo, comp, compFbo, depth };
    return this.targets;
  }

  private deleteTargets(t: Targets) {
    const gl = this.gl;
    gl.deleteTexture(t.scene);
    gl.deleteTexture(t.comp);
    gl.deleteFramebuffer(t.sceneFbo);
    gl.deleteFramebuffer(t.compFbo);
    gl.deleteRenderbuffer(t.depth);
  }

  /** uniforms used by every pass that looks at the SDF */
  private material(p: Program, ortho: boolean) {
    const gl = this.gl;
    const front = this.front!;
    const l = this.look;
    const pal = PALETTES[l.palette];
    this.bindTex(0, gl.TEXTURE_3D, this.noiseTex, p, "uNoise");
    this.bindTex(1, gl.TEXTURE_3D, front.vol.tex, p, "uVol");
    this.bindTex(2, gl.TEXTURE_3D, this.light!.tex, p, "uLight");
    gl.uniform3fv(p.loc("uVolMin"), front.demo.volMin);
    gl.uniform3fv(p.loc("uVolSize"), front.demo.volSize);
    gl.uniform1i(p.loc("uStyle"), front.demo.style);
    gl.uniform3fv(p.loc("uSunDir"), this.sunDir(ortho ? 58 : l.sunElevation));
    gl.uniform1f(p.loc("uSunInt"), l.sunIntensity);
    gl.uniform1f(p.loc("uAmbient"), l.ambient);
    gl.uniform1f(p.loc("uFog"), l.fog);
    gl.uniform1f(p.loc("uMoss"), l.moss);
    gl.uniform1f(p.loc("uCutY"), ortho ? (front.demo.style === 0 ? 100 : front.demo.mapCut) : l.cutY);
    gl.uniform1f(p.loc("uCutZ"), ortho ? 100 : l.cutZ);
    gl.uniform1f(p.loc("uWaterLevel"), this.waterParams.level);
    gl.uniform1i(p.loc("uWater"), this.waterParams.enabled ? 1 : 0);
    gl.uniform3fv(p.loc("uColA"), pal.a);
    gl.uniform3fv(p.loc("uColB"), pal.b);
    gl.uniform3fv(p.loc("uColC"), pal.c);
    gl.uniform3fv(p.loc("uColTop"), pal.top);
    gl.uniform3fv(p.loc("uColMoss"), pal.moss);
    gl.uniform3fv(p.loc("uColWater"), pal.water);
    const input = front.built.input;
    const cave = input.kind === "cave" ? input.cave.params : null;
    gl.uniform1f(p.loc("uStrataSize"), cave ? cave.strataSize : input.kind === "canyon" ? input.scene.terrain.strataSize : 2);
    gl.uniform1f(p.loc("uTilt"), cave ? cave.tilt : 0.3);
    gl.uniform1f(p.loc("uFlakes"), l.flakes);
    gl.uniform1f(p.loc("uFlakeSize"), l.flakeSize);
    gl.uniform1f(p.loc("uCoat"), l.clearcoat);
    const ero = this.eroded;
    gl.activeTexture(gl.TEXTURE8);
    gl.bindTexture(gl.TEXTURE_2D, ero ? ero.map : this.eroDummy);
    gl.uniform1i(p.loc("uEro"), 8);
    gl.uniform1i(p.loc("uEroOn"), ero ? 1 : 0);
    gl.uniform1i(p.loc("uEroView"), ortho ? 0 : this.eroView);
    gl.uniform1fv(p.loc("uHard[0]"), HARD_TABLE);
    gl.uniform1f(p.loc("uLayer"), ero ? ero.layer : 2);
    gl.uniform1f(p.loc("uSnow"), ero ? ero.snow : 0);
  }

  private cameraUniforms(p: Program, w: number, h: number) {
    const gl = this.gl;
    const { forward, right, up } = this.camera.basis();
    gl.uniform3fv(p.loc("uCamPos"), this.camera.position);
    gl.uniformMatrix3fv(p.loc("uCamMat"), false, [...right, ...up, ...forward]);
    gl.uniform1f(p.loc("uTanFov"), Math.tan(FOV_Y / 2));
    gl.uniform2f(p.loc("uRes"), w, h);
  }

  /** The expensive raymarch. `sample` > 0 blends a jittered sample into the target. */
  private drawScene(fbo: WebGLFramebuffer, w: number, h: number, ortho: boolean, sample: number) {
    const gl = this.gl;
    const front = this.front!;
    const p = this.progs.scene;
    const l = this.look;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, w, h);
    gl.useProgram(p.prog);
    this.material(p, ortho);
    this.cameraUniforms(p, w, h);
    gl.uniform2f(p.loc("uJitter"), sample ? halton(sample, 2) - 0.5 : 0, sample ? halton(sample, 3) - 0.5 : 0);
    gl.uniform1i(p.loc("uOrtho"), ortho ? 1 : 0);
    gl.uniform1i(p.loc("uOutside"), front.demo.style === 1 || front.demo.style === 3 ? 1 : 0);
    gl.uniform1f(p.loc("uSeedT"), this.time);
    gl.uniform1f(p.loc("uDetail"), l.detail);
    gl.uniform1i(p.loc("uShadows"), l.shadows && !ortho ? 1 : 0);
    gl.uniform1f(p.loc("uLanterns"), ortho ? 0 : l.lanterns);
    gl.uniform1f(p.loc("uHeadlamp"), ortho ? 0 : l.headlamp);
    gl.uniform1f(p.loc("uShafts"), ortho ? 0 : l.shafts * (this.isInside() ? 1 : 0.1));
    gl.uniform1i(p.loc("uDebug"), ortho ? 0 : l.debugView);
    gl.uniform1f(p.loc("uVoxel"), front.demo.volSize[0] / front.vol.res[0]);
    const lights = new Float32Array(96);
    front.built.lights.forEach((v, i) => i < 24 && lights.set(v, i * 4));
    gl.uniform4fv(p.loc("uLights[0]"), lights);
    gl.uniform1i(p.loc("uLightCount"), Math.min(24, front.built.lights.length));
    if (sample > 0) {
      gl.enable(gl.BLEND);
      gl.blendColor(0, 0, 0, 1 / (sample + 1));
      gl.blendFuncSeparate(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA, gl.ONE, gl.ZERO);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
  }

  /** Grass, water and particles over the cached terrain image, then tone mapping. */
  private composite() {
    const gl = this.gl;
    const t = this.targets!;
    const front = this.front!;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.sceneFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.compFbo);
    gl.blitFramebuffer(0, 0, t.w, t.h, 0, 0, t.w, t.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.compFbo);
    gl.viewport(0, 0, t.w, t.h);
    const debug = this.look.debugView !== 0;
    if (!debug) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);

      if (this.grassCount > 0) {
        const p = this.progs.grass;
        gl.useProgram(p.prog);
        gl.bindVertexArray(this.grassVao);
        this.material(p, false);
        this.cameraUniforms(p, t.w, t.h);
        gl.uniform1f(p.loc("uTime"), this.time);
        this.bindTex(3, gl.TEXTURE_2D, t.scene, p, "uScene");
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.grassCount);
        gl.bindVertexArray(this.vao);
      }

      if (this.waterParams.enabled && this.water.ready) {
        const p = this.progs.water;
        gl.useProgram(p.prog);
        this.material(p, false);
        this.cameraUniforms(p, t.w, t.h);
        this.bindTex(3, gl.TEXTURE_2D, t.scene, p, "uScene");
        this.bindTex(4, gl.TEXTURE_2D, this.water.terrain, p, "uTerrain");
        this.bindTex(5, gl.TEXTURE_2D, this.water.stateTex, p, "uState");
        gl.uniform2fv(p.loc("uCell"), this.water.cell);
        gl.uniform2fv(p.loc("uOrigin"), this.water.origin);
        gl.uniform1f(p.loc("uTime"), this.time);
        gl.uniform1f(p.loc("uRipple"), this.waterParams.ripple);
        gl.uniform1f(p.loc("uClarity"), this.waterParams.clarity);
        gl.drawArrays(gl.TRIANGLES, 0, (SIM_N - 1) * (SIM_N - 1) * 6);
      }

      this.drawFalls(t, front);

      const n = this.particles.pack();
      if (n > 0) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.particles.buffer, 0, n * STRIDE);
        const mode = this.waterParams.renderer;
        if (mode !== "sprites") {
          const { forward, right, up } = this.camera.basis();
          this.liquid.draw({
            mode,
            w: t.w,
            h: t.h,
            scene: t.scene,
            compFbo: t.compFbo,
            count: n,
            buffer: this.particles.buffer,
            camPos: this.camera.position,
            right,
            up,
            forward,
            tanFov: Math.tan(FOV_Y / 2),
            scale: this.waterParams.dropSize,
            uniforms: (p) => {
              this.material(p, false);
              this.cameraUniforms(p, t.w, t.h);
            },
          });
          gl.bindFramebuffer(gl.FRAMEBUFFER, t.compFbo);
        }
        // mist, foam and boulders (and every drop in "classic" mode) are billboards
        const p = this.progs.particle;
        gl.useProgram(p.prog);
        gl.bindVertexArray(this.particleVao);
        this.material(p, false);
        this.cameraUniforms(p, t.w, t.h);
        gl.uniform1i(p.loc("uSkipLiquid"), mode === "sprites" ? 0 : 1);
        this.bindTex(3, gl.TEXTURE_2D, t.scene, p, "uScene");
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
        gl.disable(gl.BLEND);
        gl.depthMask(true);
        gl.bindVertexArray(this.vao);
      }
      gl.disable(gl.DEPTH_TEST);
    }

    gl.activeTexture(gl.TEXTURE0);
    // unit 3 may still hold textures that must not feed back into the mip chain
    gl.bindTexture(gl.TEXTURE_2D, t.comp);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.post(t.comp, this.canvas.width, this.canvas.height, debug && this.look.debugView !== 5, front.demo.style);
  }

  /** Continuous raymarched waterfalls, from the lip down to whatever they land on. */
  private drawFalls(t: Targets, front: { built: Built }) {
    const gl = this.gl;
    if (!this.waterParams.enabled || !this.water.ready) return;
    const falls = front.built.emitters.filter((e) => e.width > 0);
    if (!falls.length) return;
    const p = this.progs.falls;
    gl.useProgram(p.prog);
    this.material(p, false);
    this.cameraUniforms(p, t.w, t.h);
    this.bindTex(3, gl.TEXTURE_2D, t.scene, p, "uScene");
    gl.uniform1f(p.loc("uTime"), this.time);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    for (const e of falls) {
      const speed = Math.max(0.4, Math.hypot(e.velocity[0], e.velocity[2]));
      const dir = [e.velocity[0] / speed || 0, 0, e.velocity[2] / speed || (e.velocity[0] ? 0 : 1)];
      // follow the arc until it meets rock or water
      let base = e.pos[1] - 20;
      for (let s = 0.15; s < 2.5; s += 0.05) {
        const y = e.pos[1] - 4.905 * s * s;
        const c = this.water.sample(e.pos[0] + dir[0] * speed * s, e.pos[2] + dir[2] * speed * s);
        const surface = c.floor + (c.floor < 500 ? c.depth : 0);
        if (surface < 500 && y <= surface) {
          base = surface;
          break;
        }
      }
      gl.uniform3fv(p.loc("uLip"), e.pos);
      gl.uniform3fv(p.loc("uDir"), dir);
      gl.uniform1f(p.loc("uSpeed"), speed);
      gl.uniform1f(p.loc("uWidth"), e.width);
      gl.uniform1f(p.loc("uBase"), base);
      gl.uniform1f(p.loc("uAmount"), clamp(0.45 + e.flow * 0.5, 0.3, 1.4));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
  }

  private post(tex: WebGLTexture, w: number, h: number, raw: boolean, style: number) {
    const gl = this.gl;
    const p = this.progs.post;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(p.prog);
    this.bindTex(0, gl.TEXTURE_2D, tex, p, "uImage");
    gl.uniform2f(p.loc("uOut"), w, h);
    // the cave looks are exposed for the inside, stop down when seen from above
    const v = this.front!.demo;
    const above = clamp((this.camera.position[1] - (v.volMin[1] + v.volSize[1] - 8)) / 16, 0, 1);
    const outdoors = style === 1 || style === 3 ? (1 - this.inside) * 0.65 : 0;
    gl.uniform1f(p.loc("uExposure"), this.look.exposure * (style === 0 ? 1 : 1 - Math.max(above * 0.5, outdoors)));
    gl.uniform1f(p.loc("uBloom"), this.look.bloom * (style === 0 ? 0.6 : 1) * (style === 1 || style === 3 ? 0.25 + 0.75 * this.inside : 1));
    gl.uniform1i(p.loc("uRaw"), raw ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Ask for a fresh plan view; it is drawn inside the frame loop to avoid flicker. */
  renderMap() {
    this.mapPending = true;
  }

  /** Top-down view of the baked SDF (a plan slice for caves), used by the editors. */
  private drawMap() {
    if (!this.front || !this.lightReady) return;
    const gl = this.gl;
    const S = 384;
    gl.activeTexture(gl.TEXTURE7);
    const tex = createTexture2D(gl, S, S, gl.RGBA32F, gl.NEAREST);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    this.drawScene(fbo, S, S, true, 0);
    this.canvas.width = S;
    this.canvas.height = S;
    this.post(tex, S, S, false, this.front.demo.style);
    const copy = document.createElement("canvas");
    copy.width = S;
    copy.height = S;
    copy.getContext("2d")!.drawImage(this.canvas, 0, 0);
    gl.deleteTexture(tex);
    gl.deleteFramebuffer(fbo);
    this.onMap(copy);
    this.dirty = true;
  }

  private viewSize(interactive: boolean): [number, number] {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const scale = this.renderScale * (interactive ? 0.6 : 1) * dpr;
    return [Math.max(2, Math.round(this.canvas.clientWidth * scale)), Math.max(2, Math.round(this.canvas.clientHeight * scale))];
  }

  screenshot() {
    if (!this.front || !this.lightReady) return;
    this.canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `sdf-${this.demo.id}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    // redraw in the same task so that the drawing buffer is still valid
    this.composite();
  }

  private drawOverlay() {
    const o = this.overlay;
    const w = o.clientWidth;
    const h = o.clientHeight;
    if (o.width !== w || o.height !== h) {
      o.width = w;
      o.height = h;
    }
    const ctx = o.getContext("2d")!;
    ctx.clearRect(0, 0, w, h);
    if (!this.look.showSplines) return;
    const line = (pts: Vec3[]) => {
      ctx.beginPath();
      let pen = false;
      for (const q of pts) {
        const sp = this.camera.project(q, w, h);
        if (!sp) {
          pen = false;
          continue;
        }
        if (pen) ctx.lineTo(sp[0], sp[1]);
        else ctx.moveTo(sp[0], sp[1]);
        pen = true;
      }
      ctx.stroke();
    };
    const dot = (p: Vec3, r: number, label?: string) => {
      const sp = this.camera.project(p, w, h);
      if (!sp) return;
      ctx.beginPath();
      ctx.arc(sp[0], sp[1], r, 0, Math.PI * 2);
      ctx.fill();
      if (label) {
        ctx.font = "600 11px ui-sans-serif, system-ui";
        ctx.fillText(label, sp[0] + 8, sp[1] - 6);
      }
    };
    if (this.demo.id === "mountain") return;
    if (this.demo.id === "canyon") {
      for (const s of this.splines) {
        if (!s.enabled) continue;
        const selected = s.id === this.selected;
        ctx.strokeStyle = ctx.fillStyle = KIND_INFO[s.kind].color;
        ctx.globalAlpha = selected ? 1 : 0.55;
        ctx.lineWidth = selected ? 2.5 : 1.2;
        const yOff = s.kind === "mesa" ? 13 : s.kind === "gorge" ? 1.5 : 0;
        if (!["hoodoo", "basalt", "stack", "mesa"].includes(s.kind) && s.points.length > 1) line(resample(s.points, 1.5).map((q) => [q.x, q.y + yOff, q.z]));
        s.points.forEach((q, i) => dot([q.x, s.kind === "mesa" ? 12 + q.y : q.y + yOff, q.z], selected ? 5 : 3, selected && i === 0 ? s.name : undefined));
      }
    } else {
      for (const obj of this.objects) {
        const selected = obj.id === this.selected;
        ctx.strokeStyle = ctx.fillStyle = TOOLS[obj.type].color;
        ctx.globalAlpha = selected ? 1 : obj.enabled ? 0.65 : 0.25;
        ctx.lineWidth = 2;
        dot([obj.x, obj.y, obj.z], selected ? 6 : 3.5, selected ? obj.name : undefined);
        if (selected && !["stream", "path", "lantern", "spring"].includes(obj.type)) {
          const a = (obj.yaw * Math.PI) / 180;
          const rz = obj.type === "pool" ? obj.sx : obj.type === "pillar" ? obj.sx : obj.sz;
          const round = ["chamber", "shaft", "ledge", "pool", "pillar"].includes(obj.type);
          const ring: Vec3[] = [];
          for (let i = 0; i <= 40; i++) {
            const t = (i / 40) * Math.PI * 2;
            let u = Math.cos(t);
            let v = Math.sin(t);
            if (!round) {
              const m = Math.max(Math.abs(u), Math.abs(v));
              u /= m;
              v /= m;
            }
            ring.push([obj.x + u * obj.sx * Math.cos(a) + v * rz * Math.sin(a), obj.y, obj.z - u * obj.sx * Math.sin(a) + v * rz * Math.cos(a)]);
          }
          line(ring);
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  /* ------------------------------------------------------------ picking */

  private ray(clientX: number, clientY: number) {
    const rect = this.canvas.getBoundingClientRect();
    const u = (clientX - rect.left) / rect.width;
    const v = 1 - (clientY - rect.top) / rect.height;
    const th = Math.tan(FOV_Y / 2);
    const nx = (u * 2 - 1) * (rect.width / rect.height) * th;
    const ny = (v * 2 - 1) * th;
    const { forward, right, up } = this.camera.basis();
    const d = [0, 1, 2].map((i) => right[i] * nx + up[i] * ny + forward[i]);
    const l = Math.hypot(d[0], d[1], d[2]);
    return { u, v, dir: d.map((c) => c / l) as Vec3 };
  }

  /** World position under the pointer: water surface first, otherwise the SDF hit. */
  private pick(clientX: number, clientY: number): Vec3 | null {
    const gl = this.gl;
    const t = this.targets;
    if (!t || !this.front) return null;
    const { u, v, dir } = this.ray(clientX, clientY);
    const px = new Float32Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.sceneFbo);
    gl.readPixels(clamp(Math.floor(u * t.w), 0, t.w - 1), clamp(Math.floor(v * t.h), 0, t.h - 1), 1, 1, gl.RGBA, gl.FLOAT, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const hit = px[3];
    const o = this.camera.position;
    const at = (s: number): Vec3 => [o[0] + dir[0] * s, o[1] + dir[1] * s, o[2] + dir[2] * s];
    for (let s = 0.5; s < Math.min(hit, 160); s += 0.15) {
      const p = at(s);
      const c = this.water.sample(p[0], p[2]);
      if (c.depth > 0.02 && c.floor < 500 && p[1] <= c.floor + c.depth && p[1] > c.floor - 0.5) return p;
    }
    return hit < 400 ? at(hit) : null;
  }

  /** Splash, boulder or placement at a screen position. */
  private useTool(x: number, y: number) {
    const p = this.pick(x, y);
    if (!p) return;
    if (this.tool === "splash") {
      const c = this.water.sample(p[0], p[2]);
      const surface = c.depth > 0.02 ? c.floor + c.depth : p[1];
      this.particles.splash(this.water, p[0], surface, p[2], 1);
    } else if (this.tool === "boulder") {
      this.particles.rock(p[0], p[1] + 6, p[2], 0.28 + Math.random() * 0.18);
    } else if (this.tool === "place") {
      this.onPlace(p);
    }
    this.compDirty = true;
  }

  /* --------------------------------------------------------------- loop */

  /** Waves and currents breaking against rock throw spray. */
  private breakers(w: WaterParams) {
    const { cells, heights, origin, cell } = this.water;
    const threshold = w.mode === "sea" ? 0.42 : 0.9;
    let bursts = 0;
    for (let k = 0; k < 2500 && bursts < 5; k++) {
      const i = 3 + Math.floor(Math.random() * (SIM_N - 6));
      const j = 3 + Math.floor(Math.random() * (SIM_N - 6));
      const o = (j * SIM_N + i) * 4;
      const depth = cells[o];
      const vx = cells[o + 1];
      const vz = cells[o + 2];
      const speed = Math.hypot(vx, vz);
      if (depth < 0.08 || speed < threshold) continue;
      const surface = heights[o] + depth;
      // is there rock just downstream?
      const sx = Math.abs(vx) > speed * 0.4 ? Math.sign(vx) : 0;
      const sz = Math.abs(vz) > speed * 0.4 ? Math.sign(vz) : 0;
      if (![1, 2, 3].some((n) => heights[((j + sz * n) * SIM_N + i + sx * n) * 4] > surface + 0.25)) continue;
      bursts++;
      this.particles.spray(origin[0] + (i + 0.5) * cell[0], surface, origin[1] + (j + 0.5) * cell[1], -vx * 0.6, -vz * 0.6, Math.round(speed * 16));
    }
  }

  private simulate(dt: number) {
    const w = this.waterParams;
    const front = this.front!;
    this.time += dt;
    if (!w.enabled) return;
    front.built.emitters.forEach((e, i) => {
      if (e.width > 0) {
        this.emitCarry[i] = this.particles.waterfall(e, dt, this.emitCarry[i] ?? 0);
        return;
      }
      this.emitCarry[i] = (this.emitCarry[i] ?? 0) + e.flow * 150 * dt * w.splash;
      const n = Math.floor(this.emitCarry[i]);
      this.emitCarry[i] -= n;
      if (n) this.particles.pour(e.pos[0], e.pos[1], e.pos[2], e.spread, n, e.velocity, 0.0025);
    });
    if (this.pouring) {
      this.pourCarry += 420 * dt;
      const n = Math.floor(this.pourCarry);
      this.pourCarry -= n;
      this.particles.pour(this.pouring[0], this.pouring[1] + 4, this.pouring[2], 0.14, n, [0, -2, 0], 0.012);
    }
    this.breakers(w);
    this.water.step(dt, w);
    if (this.frameNo % 2 === 0) this.water.readback();
    this.particles.update(dt, this.water);
  }

  private frame = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    this.frameNo++;
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.applyKeys(dt);
    this.walk(dt);
    this.adapt(dt);

    if (this.gpuIdle()) {
      if (this.job) this.stepBake();
      else if (this.front && this.light && this.light.pass < LIGHT_PASSES) this.stepLight();
    }
    if (!this.front || !this.lightReady || !this.canvas.clientWidth) return;

    const animating = this.waterParams.enabled && this.waterParams.animate;
    if (animating && this.water.ready && !this.job) this.simulate(dt);

    const interacting = now < this.interactUntil;
    if (this.wasInteracting && !interacting) this.dirty = true;
    this.wasInteracting = interacting;

    if (this.mapPending) {
      this.mapPending = false;
      this.drawMap();
    }

    const [w, h] = this.viewSize(interacting);
    const resized = !this.targets || this.targets.w !== w || this.targets.h !== h || this.canvas.width !== w || this.canvas.height !== h;
    if (this.dirty || resized) {
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      const t = this.ensureTargets(w, h);
      this.dirty = false;
      this.accum = 0;
      this.drawScene(t.sceneFbo, w, h, false, 0);
      this.compDirty = true;
      this.drawOverlay();
    } else if (!interacting && this.floatBlend && !this.job && this.accum < MAX_ACCUM - 1 && this.frameNo % 2 === 0) {
      this.accum++;
      this.drawScene(this.targets!.sceneFbo, w, h, false, this.accum);
      this.compDirty = true;
    }
    // while an edit is rebaking, leave the GPU to the bake
    if (this.compDirty || (animating && !this.job)) {
      this.compDirty = false;
      this.composite();
      this.frames++;
    }
    if (now - this.fpsTime > 500) {
      this.stats.fps = (this.frames * 1000) / (now - this.fpsTime);
      this.stats.particles = this.particles.count;
      this.frames = 0;
      this.fpsTime = now;
      this.emit();
    }
  };

  private emit() {
    this.onStats({ ...this.stats });
  }

  private touchCamera() {
    this.dirty = true;
    this.interactUntil = performance.now() + 180;
  }

  /** Enter or leave first-person walking. `spawn` is used when the camera is not already in the scene. */
  setWalking(on: boolean, spawn?: { pos: Vec3; target: Vec3 }) {
    this.walking = on;
    this.stick[0] = this.stick[1] = 0;
    if (!on) return;
    if (spawn && this.camera.mode === "orbit") this.camera.lookFrom(spawn.pos, spawn.target, "explore");
    this.camera.mode = "explore";
    this.camera.pitch = clamp(this.camera.pitch, -0.6, 0.6);
    // pivot close to the eye so looking around feels first person
    const { forward } = this.camera.basis();
    const eye = this.camera.position;
    this.camera.lookFrom(eye, [eye[0] + forward[0] * 4, eye[1] + forward[1] * 4, eye[2] + forward[2] * 4], "explore");
    this.settle = 90;
    this.touchCamera();
  }

  private walk(dt: number) {
    if (!this.walking || !this.front || !this.lightReady || this.job) return;
    const key = (a: string, b: string) => (this.keys.has(a) || this.keys.has(b) ? 1 : 0);
    const f = clamp(key("w", "arrowup") - key("s", "arrowdown") + this.stick[0], -1, 1);
    const r = clamp(key("d", "arrowright") - key("a", "arrowleft") + this.stick[1], -1, 1);
    if (f || r) this.settle = 30;
    if (this.settle <= 0) return;
    const speed = (this.keys.has("shift") ? 9 : 4.2) * dt;
    const sy = Math.sin(this.camera.yaw);
    const cy = Math.cos(this.camera.yaw);
    const move: Vec3 = [(-sy * f + cy * r) * speed, 0, (-cy * f - sy * r) * speed];
    const eye = this.camera.position;
    const next = this.walker.step(this.front.vol.tex, this.front.demo.volMin, this.front.demo.volSize, eye, move, dt);
    const d: Vec3 = [next[0] - eye[0], next[1] - eye[1], next[2] - eye[2]];
    if (Math.hypot(...d) > 0.002) {
      this.camera.target = [this.camera.target[0] + d[0], this.camera.target[1] + d[1], this.camera.target[2] + d[2]];
      this.touchCamera();
      this.settle = Math.max(this.settle, 10);
    } else if (!f && !r) this.settle--;
  }

  /** is the eye within the rock hill (or is there no hill at all)? */
  private isInside(): boolean {
    const input = this.front?.built.input;
    if (!input || input.kind !== "cave") return true;
    const c = input.cave.params;
    const [x, y, z] = this.camera.position;
    return !c.massifHalf || (z < c.massifFront! - 2 && z > c.massifBack! + 2 && Math.abs(x) < c.massifHalf - 2 && y < c.massifTop);
  }

  private adapt(dt: number) {
    const target = this.isInside() ? 1 : 0;
    if (Math.abs(target - this.inside) < 0.01) return;
    this.inside += (target - this.inside) * Math.min(1, dt * 2);
    this.compDirty = true;
  }

  private applyKeys(dt: number) {
    if (this.walking || this.keys.size === 0) return;
    const speed = (this.keys.has("shift") ? 30 : 10) * dt;
    const f = (this.keys.has("w") ? 1 : 0) - (this.keys.has("s") ? 1 : 0);
    const r = (this.keys.has("d") ? 1 : 0) - (this.keys.has("a") ? 1 : 0);
    const u = (this.keys.has("e") ? 1 : 0) - (this.keys.has("q") ? 1 : 0);
    if (f || r || u) {
      this.camera.move(f * speed, r * speed, u * speed);
      this.touchCamera();
    }
  }

  private bindInput() {
    const el = this.canvas;
    const pointers = new Map<number, { x: number; y: number; button: number }>();
    let pinch = 0;
    let travel = 0;

    const on = <E extends Event>(target: EventTarget, type: string, fn: (e: E) => void, opts?: AddEventListenerOptions) => {
      target.addEventListener(type, fn as EventListener, opts);
      this.cleanup.push(() => target.removeEventListener(type, fn as EventListener, opts));
    };

    on<PointerEvent>(el, "pointerdown", (e) => {
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.shiftKey ? 2 : e.button });
      pinch = 0;
      travel = pointers.size > 1 ? 99 : 0;
      if (this.tool === "pour" && e.button === 0 && !e.shiftKey) this.pouring = this.pick(e.clientX, e.clientY);
    });
    on<PointerEvent>(el, "pointermove", (e) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      prev.x = e.clientX;
      prev.y = e.clientY;
      travel += Math.abs(dx) + Math.abs(dy);
      if (this.pouring && pointers.size === 1) {
        this.pouring = this.pick(e.clientX, e.clientY) ?? this.pouring;
        return;
      }
      if (travel < 6) return;
      if (pointers.size === 2) {
        this.pouring = null;
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch) this.camera.zoom((pinch - d) * 4);
        pinch = d;
        this.camera.pan(dx / 2, dy / 2);
      } else if (!this.walking && (prev.button === 2 || prev.button === 1)) {
        this.camera.pan(dx, dy);
      } else {
        this.camera.rotate(dx, dy);
      }
      this.touchCamera();
    });
    const release = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      if (p && p.button === 0 && travel < 6 && e.type === "pointerup" && (this.tool === "splash" || this.tool === "boulder" || this.tool === "place")) {
        this.useTool(e.clientX, e.clientY);
      }
      pointers.delete(e.pointerId);
      this.pouring = null;
      pinch = 0;
    };
    on(el, "pointerup", release);
    on(el, "pointercancel", release);
    on<Event>(el, "contextmenu", (e) => e.preventDefault());
    on<WheelEvent>(
      el,
      "wheel",
      (e) => {
        e.preventDefault();
        if (this.walking) return;
        this.camera.zoom(e.deltaY);
        this.touchCamera();
      },
      { passive: false },
    );
    const moveKeys = ["w", "a", "s", "d", "q", "e", "shift", "arrowup", "arrowdown", "arrowleft", "arrowright"];
    on<KeyboardEvent>(window, "keydown", (e) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "TEXTAREA" || (tag === "INPUT" && (e.target as HTMLInputElement).type === "text")) return;
      if (e.ctrlKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      if (moveKeys.includes(k)) this.keys.add(k);
    });
    on<KeyboardEvent>(window, "keyup", (e) => this.keys.delete(e.key.toLowerCase()));
    on(window, "blur", () => this.keys.clear());
    on(window, "resize", () => (this.dirty = true));
  }

  dispose() {
    this.disposed = true;
    this.cancelJob();
    if (this.eroded) this.gl.deleteTexture(this.eroded.map);
    this.gl.deleteTexture(this.eroDummy);
    cancelAnimationFrame(this.raf);
    this.cleanup.forEach((f) => f());
    const gl = this.gl;
    if (this.sync) gl.deleteSync(this.sync);
    if (this.targets) this.deleteTargets(this.targets);
    [this.noiseTex, this.instTex, this.segTex, this.objTex, this.front?.vol.tex, this.spare?.tex, this.light?.tex].forEach((t) => t && gl.deleteTexture(t));
    this.water.dispose();
    this.liquid.dispose();
    this.walker.dispose();
    Object.values(this.progs).forEach((p) => gl.deleteProgram(p.prog));
    gl.deleteFramebuffer(this.fbo);
    gl.deleteBuffer(this.particleBuf);
    gl.deleteBuffer(this.grassBuf);
    gl.deleteVertexArray(this.vao);
    gl.deleteVertexArray(this.particleVao);
    gl.deleteVertexArray(this.grassVao);
  }
}

