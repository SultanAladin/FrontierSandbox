/**
 * First-person collision against the baked SDF. The whole step is solved in a
 * one-pixel fragment shader, so it works with any cave shape, overhangs included.
 */
import type { Vec3 } from "../terrain/types";
import { createProgram, createTexture2D, type Program } from "./glUtils";
import { PRECISION } from "./shaders/common";

export const EYE = 1.7;

const WALK_FS = /* glsl */ `${PRECISION}
uniform sampler3D uVol;
uniform vec3 uVolMin, uVolSize, uPos, uMove;
uniform float uDt;
out vec4 outColor;

float sdf(vec3 p) {
  vec3 u = (p - uVolMin) / uVolSize;
  // open flat country beyond the block
  if (any(lessThan(u, vec3(0.003))) || any(greaterThan(u, vec3(0.997)))) return p.y;
  return textureLod(uVol, u, 0.0).r;
}

void main() {
  vec3 pos = uPos + uMove;
  // push the chest and head out of walls
  for (int it = 0; it < 4; it++) {
    for (int k = 0; k < 3; k++) {
      vec3 q = pos - vec3(0.0, float(k) * 0.45, 0.0);
      float d = sdf(q);
      if (d < 0.4) {
        vec2 e = vec2(0.2, 0.0);
        vec2 g = vec2(sdf(q + e.xyy) - sdf(q - e.xyy), sdf(q + e.yyx) - sdf(q - e.yyx));
        if (length(g) > 1e-4) pos.xz += normalize(g) * (0.4 - d) * 0.6;
      }
    }
  }
  // find the ground, starting at knee height so small steps are climbed
  vec3 q = pos - vec3(0.0, ${(EYE - 0.75).toFixed(2)}, 0.0);
  if (sdf(q) < 0.0 || sdf(pos) < 0.05) { outColor = vec4(uPos, 1.0); return; }
  bool found = false;
  for (int i = 0; i < 200; i++) {
    float d = sdf(q);
    if (d < 0.04) { found = true; break; }
    q.y -= max(d * 0.7, 0.04);
    if (q.y < uVolMin.y - 1.0) break;
  }
  if (found) {
    float target = q.y - sdf(q) + ${EYE.toFixed(2)};
    pos.y = target > uPos.y ? mix(uPos.y, target, min(1.0, uDt * 14.0)) : max(target, uPos.y - uDt * 9.0);
  }
  outColor = vec4(pos, 1.0);
}
`;

export class Walker {
  private prog: Program;
  private tex: WebGLTexture;
  private fbo: WebGLFramebuffer;
  private out = new Float32Array(4);

  constructor(private gl: WebGL2RenderingContext) {
    this.prog = createProgram(gl, WALK_FS);
    gl.activeTexture(gl.TEXTURE7);
    this.tex = createTexture2D(gl, 1, 1, gl.RGBA32F, gl.NEAREST);
    this.fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  step(vol: WebGLTexture, volMin: Vec3, volSize: Vec3, eye: Vec3, move: Vec3, dt: number): Vec3 {
    const gl = this.gl;
    const p = this.prog;
    gl.useProgram(p.prog);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, vol);
    gl.uniform1i(p.loc("uVol"), 1);
    gl.uniform3fv(p.loc("uVolMin"), volMin);
    gl.uniform3fv(p.loc("uVolSize"), volSize);
    gl.uniform3fv(p.loc("uPos"), eye);
    gl.uniform3fv(p.loc("uMove"), move);
    gl.uniform1f(p.loc("uDt"), dt);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, 1, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, this.out);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return [this.out[0], this.out[1], this.out[2]];
  }

  dispose() {
    this.gl.deleteProgram(this.prog.prog);
    this.gl.deleteTexture(this.tex);
    this.gl.deleteFramebuffer(this.fbo);
  }
}
