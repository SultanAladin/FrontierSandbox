export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export type SplineKind = "gorge" | "cliff" | "tunnel" | "cave" | "scatter" | "arch" | "hoodoo" | "basalt" | "stack" | "mesa";

/** A spline control point. The meaning of `r` depends on the spline kind. */
export interface SplinePoint {
  x: number;
  y: number;
  z: number;
  r: number;
}

export interface Spline {
  id: string;
  name: string;
  kind: SplineKind;
  enabled: boolean;
  points: SplinePoint[];
  /** how many rocks are arrayed along the curve (multiplier) */
  density: number;
  /** base rock size in metres */
  size: number;
  /** random placement offset 0..1 */
  jitter: number;
}

export type RockStyle = "mixed" | "boulder" | "slab" | "column" | "spire";

export interface TerrainParams {
  seed: number;
  plateau: number;
  groundNoise: number;
  warp: number;
  strata: number;
  strataSize: number;
  mesaScale: number;
  gorgeWidth: number;
  gorgeFlare: number;
  caveSize: number;
  caveRough: number;
  speleothems: number;
  tunnelSize: number;
  enableGorge: boolean;
  enableCliffs: boolean;
  enableCaves: boolean;
  enableTunnels: boolean;
  enableFormations: boolean;
}

export interface RockParams {
  style: RockStyle;
  sizeScale: number;
  densityScale: number;
  jitterScale: number;
  noiseAmp: number;
  noiseFreq: number;
  cracks: number;
  facets: number;
  roundness: number;
  blend: number;
  tilt: number;
  cutters: number;
}

export type PaletteName = "sandstone" | "limestone" | "granite" | "basalt";

export interface LookParams {
  palette: PaletteName;
  sunAzimuth: number;
  sunElevation: number;
  sunIntensity: number;
  ambient: number;
  exposure: number;
  fog: number;
  detail: number;
  moss: number;
  animate: boolean;
  shadows: boolean;
  water: boolean;
  waterLevel: number;
  lanterns: number;
  headlamp: number;
  cutY: number;
  cutZ: number;
  showSplines: boolean;
  debugView: number;
}

export type Quality = "draft" | "medium" | "high" | "ultra";

export interface Scene {
  terrain: TerrainParams;
  rocks: RockParams;
  splines: Spline[];
}

/** One rock primitive, uploaded to the GPU as four RGBA32F texels. */
export interface RockInstance {
  pos: Vec3;
  /** half extents in metres */
  scale: Vec3;
  quat: Quat;
  seed: number;
  /** 0 boulder, 1 slab, 2 hex column, 3 spire */
  type: number;
  /** 0 union before carving, 1 subtract (cutter), 2 union after carving */
  op: number;
  blend: number;
  noise: number;
}

/** A carving segment, uploaded as three RGBA32F texels. */
export interface CarveSegment {
  a: Vec3;
  b: Vec3;
  ra: number;
  rb: number;
  /** 0 gorge, 1 tunnel, 2 cave passage, 3 cave chamber */
  kind: number;
  floorA: number;
  floorB: number;
}

export interface BuiltScene {
  rocks: RockInstance[];
  segments: CarveSegment[];
  /** x, z, radius, height */
  mesas: [number, number, number, number][];
  /** x, y, z, radius */
  lights: [number, number, number, number][];
}
