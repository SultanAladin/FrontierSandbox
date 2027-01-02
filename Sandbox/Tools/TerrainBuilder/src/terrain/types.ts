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

export type PaletteName = "sandstone" | "limestone" | "granite" | "basalt" | "golden" | "slate" | "karst";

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
  shadows: boolean;
  /** mineral flake layers: amount, size, and the clear coat over them */
  flakes: number;
  flakeSize: number;
  clearcoat: number;
  /** light-shaft strength */
  shafts: number;
  bloom: number;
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

export type DemoId = "mountain" | "canyon" | "cavern" | "arches" | "karst";

export type CaveType =
  | "chamber"
  | "passage"
  | "shaft"
  | "wall"
  | "pillar"
  | "boulder"
  | "ledge"
  | "stairs"
  | "pool"
  | "stream"
  | "path"
  | "lantern"
  | "spring";

/** One editable cave-building tool. SDF operations run in list order. */
export interface CaveObject {
  id: string;
  name: string;
  type: CaveType;
  enabled: boolean;
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  /** degrees around +Y */
  yaw: number;
  rough: number;
  blend: number;
}

export interface CaveParams {
  seed: number;
  /** height of the solid rock the cave is carved out of (0 or less = open air) */
  massifTop: number;
  rough: number;
  strata: number;
  strataSize: number;
  tilt: number;
  flute: number;
  pits: number;
  floorNoise: number;
  ripples: number;
  /** floor drop per metre towards -Z (a beach running into the sea) */
  slope: number;
  streamWidth: number;
  streamDepth: number;
  grass: number;
  /** extent of the rock hill; unset or 0 half width = rock fills the whole block */
  massifBack?: number;
  massifFront?: number;
  massifHalf?: number;
}

export interface CaveScene {
  params: CaveParams;
  objects: CaveObject[];
}

export interface WaterParams {
  enabled: boolean;
  animate: boolean;
  level: number;
  /** still: closed basin, sea: swell from the far side, river: head difference drives a current */
  mode: "still" | "sea" | "river" | "channels";
  waveHeight: number;
  wavePeriod: number;
  flow: number;
  ripple: number;
  clarity: number;
  rain: number;
  splash: number;
  /** how liquid particles are drawn */
  renderer: "raymarch" | "screen" | "mesh" | "sprites";
  dropSize: number;
}
