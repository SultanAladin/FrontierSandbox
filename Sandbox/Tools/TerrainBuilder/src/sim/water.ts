/** GPU side of the 2.5D water: textures, simulation passes and an asynchronous CPU mirror. */
import { createProgram, createTexture2D, type Program } from "../gl/glUtils";
import { DEPTH_FS, FLUX_FS, HEIGHT_FS, INIT_FS, MAX_DROPS, SIM_N } from "../gl/shaders/water";
import type { Vec3, WaterParams } from "../terrain/types";
import type { WaterSample, WaterWorld } from "./particles";

export class WaterSim implements WaterWorld {
  readonly terrain: WebGLTexture;
  private state: WebGLTexture[];
  private flux: WebGLTexture[];
  private cur = 0;
  private fbo: WebGLFramebuffer;
  private progs: { height: Program; init: Program; flux: Program; depth: Program };
  private pbo: WebGLBuffer;
  private fence: WebGLSync | null = null;
  private drops: number[] = [];
  time = 0;
  ready = false;
  readonly source: WebGLTexture;
  /** standing water found by the erosion pass, used instead of a flat level */
  private initial: Float32Array | null = null;

  /** CPU mirrors: terrain (floor, top) and state (h, u, v, foam) */
  readonly heights = new Float32Array(SIM_N * SIM_N * 4);
  readonly cells = new Float32Array(SIM_N * SIM_N * 4);
  origin: [number, number] = [0, 0];
  cell: [number, number] = [1, 1];

  constructor(private gl: WebGL2RenderingContext) {
    const make = () => createTexture2D(gl, SIM_N, SIM_N, gl.RGBA32F, gl.NEAREST);
    this.terrain = make();
    this.source = make();
    this.state = [make(), make()];
    this.flux = [make(), make()];
    this.fbo = gl.createFramebuffer()!;
    this.progs = {
      height: createProgram(gl, HEIGHT_FS),
      init: createProgram(gl, INIT_FS),
      flux: createProgram(gl, FLUX_FS),
      depth: createProgram(gl, DEPTH_FS),
    };
    this.pbo = gl.createBuffer()!;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, this.cells.byteLength, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  }

  get stateTex() {
    return this.state[this.cur];
  }

  private target(tex: WebGLTexture) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.viewport(0, 0, SIM_N, SIM_N);
  }

  private bind(p: Program, name: string, unit: number, tex: WebGLTexture, target: number = this.gl.TEXTURE_2D) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, tex);
    gl.uniform1i(p.loc(name), unit);
  }

  /** Rebuild the floor from a freshly baked SDF and refill the basins. */
  setTerrain(vol: WebGLTexture, volMin: Vec3, volSize: Vec3, level: number) {
    const gl = this.gl;
    this.origin = [volMin[0], volMin[2]];
    this.cell = [volSize[0] / SIM_N, volSize[2] / SIM_N];
    const h = this.progs.height;
    gl.useProgram(h.prog);
    this.bind(h, "uVol", 1, vol, gl.TEXTURE_3D);
    gl.uniform3fv(h.loc("uVolMin"), volMin);
    gl.uniform3fv(h.loc("uVolSize"), volSize);
    this.target(this.terrain);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, SIM_N, SIM_N, gl.RGBA, gl.FLOAT, this.heights);
    this.initial = null;
    this.uploadSource(null);
    this.reset(level);
  }

  /** Floor, river heads and lakes computed by the erosion worker. */
  setEroded(volMin: Vec3, volSize: Vec3, floor: Float32Array, top: Float32Array, depth: Float32Array, source: Float32Array, level: number) {
    const gl = this.gl;
    this.origin = [volMin[0], volMin[2]];
    this.cell = [volSize[0] / SIM_N, volSize[2] / SIM_N];
    for (let i = 0; i < SIM_N * SIM_N; i++) {
      this.heights[i * 4] = floor[i];
      this.heights[i * 4 + 1] = top[i];
    }
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, this.terrain);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SIM_N, SIM_N, gl.RGBA, gl.FLOAT, this.heights);
    this.initial = depth;
    this.uploadSource(source);
    this.reset(level);
  }

  private uploadSource(src: Float32Array | null) {
    const gl = this.gl;
    const data = new Float32Array(SIM_N * SIM_N * 4);
    if (src) for (let i = 0; i < src.length; i++) data[i * 4] = src[i];
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, this.source);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SIM_N, SIM_N, gl.RGBA, gl.FLOAT, data);
  }

  reset(level: number) {
    const gl = this.gl;
    const p = this.progs.init;
    gl.useProgram(p.prog);
    this.bind(p, "uTerrain", 0, this.terrain);
    gl.uniform1f(p.loc("uLevel"), level);
    this.target(this.state[this.cur]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (this.initial) {
      const data = new Float32Array(SIM_N * SIM_N * 4);
      for (let i = 0; i < this.initial.length; i++) data[i * 4] = this.heights[i * 4] < 500 ? Math.max(this.initial[i], level - this.heights[i * 4]) : 0;
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D, this.state[this.cur]);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SIM_N, SIM_N, gl.RGBA, gl.FLOAT, data);
      this.target(this.state[this.cur]);
    }
    gl.readPixels(0, 0, SIM_N, SIM_N, gl.RGBA, gl.FLOAT, this.cells);
    gl.clearColor(0, 0, 0, 0);
    for (const t of this.flux) {
      this.target(t);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    if (this.fence) gl.deleteSync(this.fence);
    this.fence = null;
    this.drops.length = 0;
    this.ready = true;
  }

  drop(x: number, z: number, radius: number, strength: number) {
    if (this.drops.length >= MAX_DROPS * 8 * 4) return;
    const min = Math.max(this.cell[0], this.cell[1]) * 1.4;
    const r = Math.sign(radius) * Math.max(min, Math.abs(radius));
    this.drops.push(x, z, r, strength);
  }

  sample(x: number, z: number): WaterSample {
    const i = Math.floor((x - this.origin[0]) / this.cell[0]);
    const j = Math.floor((z - this.origin[1]) / this.cell[1]);
    if (i < 0 || j < 0 || i >= SIM_N || j >= SIM_N) return { floor: -50, depth: 0, vx: 0, vz: 0 };
    const o = (j * SIM_N + i) * 4;
    return { floor: this.heights[o], depth: this.cells[o], vx: this.cells[o + 1], vz: this.cells[o + 2] };
  }

  step(frameDt: number, w: WaterParams) {
    const gl = this.gl;
    const dt = 0.016;
    const n = Math.max(1, Math.min(5, Math.round(frameDt / dt)));
    const { flux, depth } = this.progs;
    for (let k = 0; k < n; k++) {
      this.time += dt;
      const next = 1 - this.cur;
      gl.useProgram(flux.prog);
      this.bind(flux, "uTerrain", 0, this.terrain);
      this.bind(flux, "uState", 1, this.state[this.cur]);
      this.bind(flux, "uFlux", 2, this.flux[this.cur]);
      gl.uniform1f(flux.loc("uDt"), dt);
      gl.uniform2fv(flux.loc("uCell"), this.cell);
      this.target(this.flux[next]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.useProgram(depth.prog);
      this.bind(depth, "uTerrain", 0, this.terrain);
      this.bind(depth, "uState", 1, this.state[this.cur]);
      this.bind(depth, "uFlux", 2, this.flux[next]);
      this.bind(depth, "uSource", 3, this.source);
      gl.uniform1f(depth.loc("uDt"), dt);
      gl.uniform1f(depth.loc("uTime"), this.time);
      gl.uniform2fv(depth.loc("uCell"), this.cell);
      gl.uniform2fv(depth.loc("uOrigin"), this.origin);
      gl.uniform1i(depth.loc("uMode"), w.mode === "sea" ? 1 : w.mode === "river" ? 2 : w.mode === "channels" ? 3 : 0);
      gl.uniform1f(depth.loc("uLevel"), w.level);
      gl.uniform1f(depth.loc("uWaveH"), w.waveHeight);
      gl.uniform1f(depth.loc("uWaveT"), w.wavePeriod);
      gl.uniform1f(depth.loc("uFlow"), w.flow);
      gl.uniform1f(depth.loc("uRain"), w.rain);
      const batch = this.drops.splice(0, MAX_DROPS * 4);
      gl.uniform1i(depth.loc("uDropCount"), batch.length / 4);
      if (batch.length) gl.uniform4fv(depth.loc("uDrops[0]"), batch);
      this.target(this.state[next]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.cur = next;
    }
  }

  /** Non-blocking copy of the water state for particles and picking. */
  readback() {
    const gl = this.gl;
    if (this.fence) {
      const status = gl.getSyncParameter(this.fence, gl.SYNC_STATUS);
      if (status !== gl.SIGNALED) return;
      gl.deleteSync(this.fence);
      this.fence = null;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.cells);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      return;
    }
    this.target(this.state[this.cur]);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
    gl.readPixels(0, 0, SIM_N, SIM_N, gl.RGBA, gl.FLOAT, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  }

  dispose() {
    const gl = this.gl;
    if (this.fence) gl.deleteSync(this.fence);
    [this.terrain, this.source, ...this.state, ...this.flux].forEach((t) => gl.deleteTexture(t));
    Object.values(this.progs).forEach((p) => gl.deleteProgram(p.prog));
    gl.deleteFramebuffer(this.fbo);
    gl.deleteBuffer(this.pbo);
  }
}
