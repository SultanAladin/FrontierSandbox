/** Scatters grass tufts and shrubs on flat floors and rock tops of the baked SDF. */
import { SIM_N } from "../gl/shaders/water";
import { makeRng } from "../terrain/math";
import type { CaveScene } from "../terrain/types";
import type { WaterSim } from "./water";

export const MAX_GRASS = 16000;

export function scatterGrass(sim: WaterSim, cave: CaveScene, level: number, top: number): Float32Array {
  const density = cave.params.grass;
  const out: number[] = [];
  if (density <= 0) return new Float32Array(0);
  const rng = makeRng(cave.params.seed * 977 + 13);
  const H = sim.heights;
  const path = cave.objects.filter((o) => o.enabled && o.type === "path");
  const nearPath = (x: number, z: number) => {
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i];
      const b = path[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(x - a.x - dx * t, z - a.z - dz * t) < 1.4) return true;
    }
    return false;
  };
  const clumps = Math.round(2600 * density);
  for (let c = 0; c < clumps && out.length < MAX_GRASS * 5; c++) {
    const ci = 2 + Math.floor(rng.next() * (SIM_N - 4));
    const cj = 2 + Math.floor(rng.next() * (SIM_N - 4));
    const onTop = rng.next() < 0.3;
    const big = rng.next() < 0.06;
    for (let k = 0; k < 9; k++) {
      const i = Math.max(1, Math.min(SIM_N - 2, ci + Math.round(rng.signed() * 4)));
      const j = Math.max(1, Math.min(SIM_N - 2, cj + Math.round(rng.signed() * 4)));
      const o = (j * SIM_N + i) * 4 + (onTop ? 1 : 0);
      const y = H[o];
      if (onTop ? y < 8 || y > top - 0.5 : y > 4 || y < level + 0.1) continue;
      const slope = Math.max(Math.abs(H[o - 4] - y), Math.abs(H[o + 4] - y), Math.abs(H[o - SIM_N * 4] - y), Math.abs(H[o + SIM_N * 4] - y));
      if (slope > (onTop ? 0.45 : 0.18)) continue;
      const x = sim.origin[0] + (i + rng.next()) * sim.cell[0];
      const z = sim.origin[1] + (j + rng.next()) * sim.cell[1];
      if (!onTop && nearPath(x, z)) continue;
      const size = onTop ? rng.range(0.35, big ? 1.5 : 0.8) : rng.range(0.18, big ? 0.85 : 0.42);
      out.push(x, y, z, size, rng.next());
    }
  }
  return new Float32Array(out);
}
