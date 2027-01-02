import { buildScene, MAX_ROCKS, MAX_SEGMENTS, rockRadius } from "../terrain/builder";
import { KIND_INFO, PALETTES, VOL_MIN, VOL_SIZE } from "../terrain/defaults";
import { clamp, resample } from "../terrain/math";
import type { BuiltScene, LookParams, Quality, Scene, Spline, Vec3 } from "../terrain/types";
import { Camera, FOV_Y } from "./camera";
import { createDataTexture, createProgram, createTexture3D, type Program } from "./glUtils";
import { BAKE_FS, BAND, MAX_ROCKS_PER_BRICK, MAX_SEGS_PER_BRICK } from "./shaders/bake";
import { NOISE_FS } from "./shaders/common";
import { RENDER_FS } from "./shaders/render";

export const QUALITY_RES: Record<Quality, [number, number, number]> = {
  draft: [160, 72, 160],
  medium: [256, 112, 256],
  high: [320, 144, 320],
  ultra: [416, 176, 416],
};

const BRICK = 32;
const NOISE_SIZE = 96;

export interface EngineStats {
  fps: number;
  progress: number;
  baking: boolean;
  rocks: number;
  segments: number;
  voxels: number;
  bakeMs: number;
  ready: boolean;
}

interface Brick {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rocks: Int32Array;
  segs: Int32Array;
}

interface BakeJob {
  bricks: Brick[];
  next: number;
  built: BuiltScene;
  scene: Scene;
  res: [number, number, number];
  start: number;
}

function distToSegment(p: Vec3, a: Vec3, b: Vec3): number {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const l2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
  const t = l2 > 0 ? clamp((ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2, 0, 1) : 0;
  return Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t);
}

export class TerrainEngine {
  readonly camera = new Camera();
  onStats: (s: EngineStats) => void = () => {};
  onMap: (c: HTMLCanvasElement) => void = () => {};
  renderScale = 0.75;
  selectedSpline = "";

  private gl: WebGL2RenderingContext;
  private noiseProg: Program;
  private bakeProg: Program;
  private renderProg: Program;
  private fbo: WebGLFramebuffer;
  private vao: WebGLVertexArrayObject;
  private noiseTex: WebGLTexture;
  private instTex: WebGLTexture;
  private segTex: WebGLTexture;
  private front: { tex: WebGLTexture; res: [number, number, number]; built: BuiltScene } | null = null;
  private back: { tex: WebGLTexture; res: [number, number, number] } | null = null;
  private job: BakeJob | null = null;
  private sync: WebGLSync | null = null;
  private syncStart = 0;
  private batch = 2;

  private look: LookParams;
  private splines: Spline[] = [];
  private raf = 0;
  private dirty = true;
  private interactUntil = 0;
  private wasInteracting = false;
  private keys = new Set<string>();
  private lastTime = performance.now();
  private time = 0;
  private frames = 0;
  private fpsTime = performance.now();
  private stats: EngineStats = { fps: 0, progress: 0, baking: false, rocks: 0, segments: 0, voxels: 0, bakeMs: 0, ready: false };
  private cleanup: (() => void)[] = [];
  private disposed = false;

  constructor(
    private canvas: HTMLCanvasElement,
    private overlay: HTMLCanvasElement,
    look: LookParams,
  ) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL2 is not available in this browser.");
    if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) {
      throw new Error("This GPU cannot render to float textures (EXT_color_buffer_float is required).");
    }
    this.gl = gl;
    this.look = look;
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    this.noiseProg = createProgram(gl, NOISE_FS);
    this.bakeProg = createProgram(gl, BAKE_FS);
    this.renderProg = createProgram(gl, RENDER_FS);
    this.fbo = gl.createFramebuffer()!;
    this.noiseTex = this.bakeNoise();
    this.instTex = createDataTexture(gl, 4, MAX_ROCKS);
    this.segTex = createDataTexture(gl, 3, MAX_SEGMENTS);
    this.bindInput();
    this.raf = requestAnimationFrame(this.frame);
  }

  /* -------------------------------------------------------------- setup */

  private bakeNoise(): WebGLTexture {
    const gl = this.gl;
    const tex = createTexture3D(gl, NOISE_SIZE, NOISE_SIZE, NOISE_SIZE, gl.RGBA8, gl.REPEAT);
    gl.useProgram(this.noiseProg.prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, NOISE_SIZE, NOISE_SIZE);
    gl.uniform1f(this.noiseProg.loc("uSize"), NOISE_SIZE);
    for (let z = 0; z < NOISE_SIZE; z++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex, 0, z);
      gl.uniform1f(this.noiseProg.loc("uSlice"), z);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return tex;
  }

  /* -------------------------------------------------------------- scene */

  setSplines(splines: Spline[]) {
    this.splines = splines;
    this.dirty = true;
  }

  setLook(look: LookParams) {
    this.look = look;
    this.dirty = true;
  }

  invalidate() {
    this.dirty = true;
  }

  /** Start (or restart) a GPU bake of the scene into the back volume. */
  bake(scene: Scene, quality: Quality) {
    const gl = this.gl;
    const res = QUALITY_RES[quality];
    const built = buildScene(scene);
    this.uploadPrimitives(built);
    if (!this.back || this.back.res[0] !== res[0]) {
      if (this.back) gl.deleteTexture(this.back.tex);
      gl.activeTexture(gl.TEXTURE4);
      const tex = createTexture3D(gl, res[0], res[1], res[2], gl.RG16F, gl.CLAMP_TO_EDGE);
      this.back = { tex, res };
    }
    this.job = { bricks: this.makeBricks(built, scene, res), next: 0, built, scene, res, start: performance.now() };
    this.stats.baking = true;
    this.stats.progress = 0;
    this.stats.rocks = built.rocks.length;
    this.stats.segments = built.segments.length;
    this.stats.voxels = res[0] * res[1] * res[2];
    this.emit();
  }

  private uploadPrimitives(built: BuiltScene) {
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

  /**
   * Splits the volume into bricks and lists which primitives can reach each one.
   * This is only broad-phase culling; distances are computed in the shader.
   */
  private makeBricks(built: BuiltScene, scene: Scene, res: [number, number, number]): Brick[] {
    const bricks: Brick[] = [];
    const vox = VOL_SIZE.map((s, i) => s / res[i]);
    const amp = scene.rocks.noiseAmp;
    const radii = built.rocks.map((r) => rockRadius(r, amp));
    const warp = scene.terrain.warp * 3 + 2;

    for (let z = 0; z < res[2]; z += BRICK)
      for (let y = 0; y < res[1]; y += BRICK)
        for (let x = 0; x < res[0]; x += BRICK) {
          const size = [Math.min(BRICK, res[0] - x), Math.min(BRICK, res[1] - y), Math.min(BRICK, res[2] - z)];
          const lo = [x, y, z].map((v, i) => VOL_MIN[i] + v * vox[i]);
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

          bricks.push({
            x,
            y,
            z,
            w: size[0],
            h: size[1],
            d: size[2],
            rocks: Int32Array.from(rocks),
            segs: Int32Array.from(segs),
          });
        }
    return bricks;
  }

  /* --------------------------------------------------------------- bake */

  private stepBake() {
    const gl = this.gl;
    const job = this.job;
    if (this.sync) {
      if (gl.getSyncParameter(this.sync, gl.SYNC_STATUS) !== gl.SIGNALED) return;
      gl.deleteSync(this.sync);
      this.sync = null;
      // adapt the work per batch to keep the page responsive
      const elapsed = performance.now() - this.syncStart;
      if (elapsed < 30) this.batch = Math.min(48, Math.ceil(this.batch * 1.5));
      else if (elapsed > 60) this.batch = Math.max(1, Math.floor(this.batch * 0.6));
    }
    if (!job || !this.back) return;
    if (job.next >= job.bricks.length) {
      this.finishBake(job);
      return;
    }

    const p = this.bakeProg;
    const t = job.scene.terrain;
    const k = job.scene.rocks;
    gl.useProgram(p.prog);
    this.bindTex(0, gl.TEXTURE_3D, this.noiseTex, p, "uNoise");
    this.bindTex(2, gl.TEXTURE_2D, this.instTex, p, "uInst");
    this.bindTex(3, gl.TEXTURE_2D, this.segTex, p, "uSegs");
    gl.uniform3fv(p.loc("uVolMin"), VOL_MIN);
    gl.uniform3fv(p.loc("uVolSize"), VOL_SIZE);
    gl.uniform3fv(p.loc("uRes"), job.res);
    const mesas = new Float32Array(32);
    job.built.mesas.forEach((m, i) => mesas.set(m, i * 4));
    gl.uniform4fv(p.loc("uMesa[0]"), mesas);
    gl.uniform1i(p.loc("uMesaCount"), job.built.mesas.length);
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

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.enable(gl.SCISSOR_TEST);
    const end = Math.min(job.bricks.length, job.next + this.batch);
    const rockLoc = p.loc("uRockIdx[0]");
    const segLoc = p.loc("uSegIdx[0]");
    const sliceLoc = p.loc("uSlice");
    for (; job.next < end; job.next++) {
      const b = job.bricks[job.next];
      gl.uniform1i(p.loc("uRockCount"), b.rocks.length);
      gl.uniform1i(p.loc("uSegCount"), b.segs.length);
      if (b.rocks.length) gl.uniform1iv(rockLoc, b.rocks);
      if (b.segs.length) gl.uniform1iv(segLoc, b.segs);
      gl.viewport(b.x, b.y, b.w, b.h);
      gl.scissor(b.x, b.y, b.w, b.h);
      for (let z = b.z; z < b.z + b.d; z++) {
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.back.tex, 0, z);
        gl.uniform1f(sliceLoc, z);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    this.syncStart = performance.now();
    gl.flush();
    this.stats.progress = job.next / job.bricks.length;
    this.emit();
  }

  private finishBake(job: BakeJob) {
    const previous = this.front;
    this.front = { tex: this.back!.tex, res: job.res, built: job.built };
    this.back = previous ? { tex: previous.tex, res: previous.res } : null;
    this.job = null;
    this.stats.baking = false;
    this.stats.ready = true;
    this.stats.progress = 1;
    this.stats.bakeMs = performance.now() - job.start;
    this.dirty = true;
    this.emit();
    this.renderMap();
  }

  /* ------------------------------------------------------------- render */

  private bindTex(unit: number, target: number, tex: WebGLTexture, p: Program, name: string) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, tex);
    gl.uniform1i(p.loc(name), unit);
  }

  private draw(width: number, height: number, ortho: boolean) {
    const gl = this.gl;
    const front = this.front;
    if (!front) return;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const p = this.renderProg;
    const l = this.look;
    const pal = PALETTES[l.palette];
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.useProgram(p.prog);
    this.bindTex(0, gl.TEXTURE_3D, this.noiseTex, p, "uNoise");
    this.bindTex(1, gl.TEXTURE_3D, front.tex, p, "uVol");
    gl.uniform3fv(p.loc("uVolMin"), VOL_MIN);
    gl.uniform3fv(p.loc("uVolSize"), VOL_SIZE);
    gl.uniform1f(p.loc("uVoxel"), VOL_SIZE[0] / front.res[0]);
    gl.uniform2f(p.loc("uRes"), width, height);
    const { forward, right, up } = this.camera.basis();
    gl.uniform3fv(p.loc("uCamPos"), this.camera.position);
    gl.uniformMatrix3fv(p.loc("uCamMat"), false, [...right, ...up, ...forward]);
    gl.uniform1f(p.loc("uTanFov"), Math.tan(FOV_Y / 2));
    gl.uniform1i(p.loc("uOrtho"), ortho ? 1 : 0);
    gl.uniform1f(p.loc("uTime"), this.time);
    const az = (l.sunAzimuth * Math.PI) / 180;
    const el = ((ortho ? 55 : l.sunElevation) * Math.PI) / 180;
    gl.uniform3f(p.loc("uSunDir"), Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    gl.uniform1f(p.loc("uSunInt"), l.sunIntensity);
    gl.uniform1f(p.loc("uAmbient"), l.ambient);
    gl.uniform1f(p.loc("uExposure"), l.exposure);
    gl.uniform1f(p.loc("uFog"), l.fog);
    gl.uniform1f(p.loc("uDetail"), l.detail);
    gl.uniform1f(p.loc("uMoss"), l.moss);
    gl.uniform1i(p.loc("uShadows"), l.shadows && !ortho ? 1 : 0);
    gl.uniform1i(p.loc("uWater"), l.water ? 1 : 0);
    gl.uniform1f(p.loc("uWaterLevel"), l.waterLevel);
    gl.uniform1f(p.loc("uLanterns"), ortho ? 0 : l.lanterns);
    gl.uniform1f(p.loc("uHeadlamp"), ortho ? 0 : l.headlamp);
    gl.uniform1f(p.loc("uCutY"), ortho ? 100 : l.cutY);
    gl.uniform1f(p.loc("uCutZ"), ortho ? 100 : l.cutZ);
    gl.uniform1i(p.loc("uDebug"), ortho ? 0 : l.debugView);
    gl.uniform3fv(p.loc("uColA"), pal.a);
    gl.uniform3fv(p.loc("uColB"), pal.b);
    gl.uniform3fv(p.loc("uColC"), pal.c);
    gl.uniform3fv(p.loc("uColTop"), pal.top);
    gl.uniform3fv(p.loc("uColMoss"), pal.moss);
    gl.uniform3fv(p.loc("uColWater"), pal.water);
    const lights = new Float32Array(96);
    front.built.lights.forEach((v, i) => lights.set(v, i * 4));
    gl.uniform4fv(p.loc("uLights[0]"), lights);
    gl.uniform1i(p.loc("uLightCount"), front.built.lights.length);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Top-down orthographic view of the baked SDF, used by the spline editor. */
  renderMap() {
    if (!this.front) return;
    const S = 384;
    this.draw(S, S, true);
    const copy = document.createElement("canvas");
    copy.width = S;
    copy.height = S;
    copy.getContext("2d")!.drawImage(this.canvas, 0, 0);
    this.onMap(copy);
    this.dirty = true;
    this.renderView(false);
  }

  private viewSize(interactive: boolean): [number, number] {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const scale = this.renderScale * (interactive ? 0.65 : 1) * dpr;
    return [Math.max(2, Math.round(this.canvas.clientWidth * scale)), Math.max(2, Math.round(this.canvas.clientHeight * scale))];
  }

  private renderView(interactive: boolean) {
    const [w, h] = this.viewSize(interactive);
    this.draw(w, h, false);
    this.drawOverlay();
  }

  screenshot() {
    const [w, h] = [Math.round(this.canvas.clientWidth * 1.5), Math.round(this.canvas.clientHeight * 1.5)];
    this.draw(w, h, false);
    this.canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "sdf-terrain.png";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    this.dirty = true;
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
    for (const s of this.splines) {
      if (!s.enabled) continue;
      const selected = s.id === this.selectedSpline;
      const color = KIND_INFO[s.kind].color;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.globalAlpha = selected ? 1 : 0.55;
      ctx.lineWidth = selected ? 2.5 : 1.2;
      const yOff = s.kind === "mesa" ? 13 : s.kind === "gorge" ? 1.5 : 0;
      const connected = !["hoodoo", "basalt", "stack", "mesa"].includes(s.kind);
      if (connected && s.points.length > 1) {
        ctx.beginPath();
        let pen = false;
        for (const q of resample(s.points, 1.5)) {
          const sp = this.camera.project([q.x, q.y + yOff, q.z], w, h);
          if (!sp) {
            pen = false;
            continue;
          }
          if (pen) ctx.lineTo(sp[0], sp[1]);
          else ctx.moveTo(sp[0], sp[1]);
          pen = true;
        }
        ctx.stroke();
      }
      for (const [index, q] of s.points.entries()) {
        const sp = this.camera.project([q.x, s.kind === "mesa" ? 12 + q.y : q.y + yOff, q.z], w, h);
        if (!sp) continue;
        ctx.beginPath();
        ctx.arc(sp[0], sp[1], selected ? 5 : 3, 0, Math.PI * 2);
        ctx.fill();
        if (selected && index === 0) {
          ctx.font = "600 11px ui-sans-serif, system-ui";
          ctx.fillText(s.name, sp[0] + 8, sp[1] - 6);
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  /* -------------------------------------------------------------- loop */

  private frame = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.applyKeys(dt);
    this.stepBake();
    if (!this.front) return;

    const animating = this.look.animate && this.look.water;
    if (animating) this.time += dt;
    const interacting = now < this.interactUntil;
    if (this.wasInteracting && !interacting) this.dirty = true;
    this.wasInteracting = interacting;

    const [w, h] = this.viewSize(interacting);
    const resized = w !== this.canvas.width || h !== this.canvas.height;
    // animate water at a modest rate to spare the GPU
    if (this.dirty || resized || (animating && !interacting && !this.job)) {
      this.dirty = false;
      this.renderView(interacting);
      this.frames++;
    }
    if (now - this.fpsTime > 500) {
      this.stats.fps = (this.frames * 1000) / (now - this.fpsTime);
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

  private applyKeys(dt: number) {
    if (this.keys.size === 0) return;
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

    const on = <E extends Event>(target: EventTarget, type: string, fn: (e: E) => void, opts?: AddEventListenerOptions) => {
      target.addEventListener(type, fn as EventListener, opts);
      this.cleanup.push(() => target.removeEventListener(type, fn as EventListener, opts));
    };

    on<PointerEvent>(el, "pointerdown", (e) => {
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.shiftKey ? 2 : e.button });
      pinch = 0;
    });
    on<PointerEvent>(el, "pointermove", (e) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      prev.x = e.clientX;
      prev.y = e.clientY;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch) this.camera.zoom((pinch - d) * 4);
        pinch = d;
        this.camera.pan(dx / 2, dy / 2);
      } else if (prev.button === 2 || prev.button === 1) {
        this.camera.pan(dx, dy);
      } else {
        this.camera.rotate(dx, dy);
      }
      this.touchCamera();
    });
    const release = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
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
        this.camera.zoom(e.deltaY);
        this.touchCamera();
      },
      { passive: false },
    );
    const moveKeys = ["w", "a", "s", "d", "q", "e", "shift"];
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
    cancelAnimationFrame(this.raf);
    this.cleanup.forEach((f) => f());
    const gl = this.gl;
    if (this.sync) gl.deleteSync(this.sync);
    [this.noiseTex, this.instTex, this.segTex, this.front?.tex, this.back?.tex].forEach((t) => t && gl.deleteTexture(t));
    [this.noiseProg, this.bakeProg, this.renderProg].forEach((p) => gl.deleteProgram(p.prog));
    gl.deleteFramebuffer(this.fbo);
    gl.deleteVertexArray(this.vao);
  }
}
