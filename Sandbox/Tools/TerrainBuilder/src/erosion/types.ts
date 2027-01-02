/** Parameters shared by the erosion worker, the material shader and the UI. */

export interface ErosionParams {
  enabled: boolean;
  seed: number;
  /** hydraulic droplets, in thousands */
  droplets: number;
  /** droplet brush radius in metres (the "particle size") */
  radius: number;
  /** cells along the longest side of the erosion grid */
  resolution: number;
  lifetime: number;
  inertia: number;
  capacity: number;
  erode: number;
  deposit: number;
  evaporate: number;
  /** contrast between soft and hard rock beds, 0..1 */
  hardness: number;
  /** bed thickness in metres */
  layer: number;
  /** stream-power river incision strength */
  stream: number;
  /** thermal (scree) sweeps */
  thermal: number;
  /** angle of repose of loose material, degrees */
  talus: number;
  wind: number;
  windAngle: number;
  /** 3D SDF wall particles, in thousands */
  wallDrops: number;
  wallRadius: number;
  /** stalactites, stalagmites and breakdown blocks (caves) */
  formations: number;
  /** fill lakes and feed rivers in the 2.5D water */
  rivers: boolean;
}

export interface MountainParams {
  seed: number;
  height: number;
  ridge: number;
  warp: number;
  peaks: number;
  snow: number;
}

export const defaultMountain: MountainParams = { seed: 4, height: 29, ridge: 0.62, warp: 1, peaks: 3, snow: 0.72 };

export const defaultErosion: ErosionParams = {
  enabled: true,
  seed: 1,
  droplets: 140,
  radius: 0.65,
  resolution: 384,
  lifetime: 60,
  inertia: 0.08,
  capacity: 5,
  erode: 0.35,
  deposit: 0.3,
  evaporate: 0.018,
  hardness: 0.75,
  layer: 1.7,
  stream: 0.55,
  thermal: 24,
  talus: 38,
  wind: 0.1,
  windAngle: 30,
  wallDrops: 14,
  wallRadius: 0.55,
  formations: 1,
  rivers: true,
};

/** Resistance of 16 repeating beds, 0 soft .. 1 hard. The shader receives the same table. */
export const HARD_TABLE = [0.15, 0.8, 0.35, 0.95, 0.2, 0.55, 0.1, 0.85, 0.4, 0.25, 0.9, 0.3, 0.7, 0.15, 0.6, 0.45];

/** Tilted, gently folded bedding: offset added to y. Mirrored in the material shader. */
export const bedOffset = (x: number, z: number) => 0.07 * x - 0.04 * z + 0.6 * Math.sin(x * 0.13 + 1.7 * Math.sin(z * 0.09));

export function hardnessAt(y: number, offset: number, layer: number): number {
  const h = (y + offset) / layer;
  const k = Math.floor(h);
  return HARD_TABLE[((k % 16) + 16) % 16];
}

export interface ErosionRequest {
  params: ErosionParams;
  mountain: MountainParams | null;
  /** SDF voxels, x fastest, then y, then z */
  dist: Float32Array;
  aux: Float32Array;
  res: [number, number, number];
  volMin: [number, number, number];
  volSize: [number, number, number];
  /** "top" = outdoor terrain, "floor" = cave floors */
  mode: "top" | "floor";
  caveStyle: number;
  simN: number;
  waterLevel: number;
  /** positions that formations must not block */
  keepOut: [number, number, number][];
}

export interface ErosionResult {
  dist: Float32Array;
  aux: Float32Array;
  /** RGBA: flow 0..1, sediment m, wear m, standing water m */
  map: Float32Array;
  mapW: number;
  mapH: number;
  simFloor: Float32Array;
  simTop: Float32Array;
  simDepth: Float32Array;
  simSource: Float32Array;
  info: { droplets: number; lakes: number; riverCells: number; removed: number; ms: number };
}

export type WorkerMessage = { type: "progress"; value: number; label: string } | { type: "done"; result: ErosionResult } | { type: "error"; message: string };
