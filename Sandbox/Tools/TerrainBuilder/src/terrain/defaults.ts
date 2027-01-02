import type { LookParams, PaletteName, RockParams, Scene, Spline, SplineKind, SplinePoint, TerrainParams } from "./types";

/** World-space bounds of the SDF volume (metres). */
export const VOL_MIN: [number, number, number] = [-48, -6, -48];
export const VOL_SIZE: [number, number, number] = [96, 42, 96];

export const defaultTerrain: TerrainParams = {
  seed: 7,
  plateau: 12,
  groundNoise: 1.1,
  warp: 1.4,
  strata: 0.55,
  strataSize: 2.2,
  mesaScale: 1,
  gorgeWidth: 1,
  gorgeFlare: 0.38,
  caveSize: 1,
  caveRough: 1,
  speleothems: 1,
  tunnelSize: 1,
  enableGorge: true,
  enableCliffs: true,
  enableCaves: true,
  enableTunnels: true,
  enableFormations: true,
};

export const defaultRocks: RockParams = {
  style: "mixed",
  sizeScale: 1,
  densityScale: 1,
  jitterScale: 1,
  noiseAmp: 0.34,
  noiseFreq: 0.55,
  cracks: 0.85,
  facets: 11,
  roundness: 0.04,
  blend: 0.12,
  tilt: 0.5,
  cutters: 1,
};

export const defaultLook: LookParams = {
  palette: "sandstone",
  sunAzimuth: 35,
  sunElevation: 42,
  sunIntensity: 1.15,
  ambient: 1,
  exposure: 1,
  fog: 0.25,
  detail: 0.55,
  moss: 0.2,
  animate: true,
  shadows: true,
  water: true,
  waterLevel: 0.9,
  lanterns: 1,
  headlamp: 0.6,
  cutY: 36,
  cutZ: 48,
  showSplines: false,
  debugView: 0,
};

type Rgb = [number, number, number];
export const PALETTES: Record<PaletteName, { label: string; a: Rgb; b: Rgb; c: Rgb; top: Rgb; moss: Rgb; water: Rgb }> = {
  sandstone: {
    label: "Red Sandstone",
    a: [0.28, 0.075, 0.032],
    b: [0.52, 0.2, 0.07],
    c: [0.68, 0.43, 0.23],
    top: [0.47, 0.24, 0.11],
    moss: [0.09, 0.13, 0.025],
    water: [0.015, 0.12, 0.11],
  },
  limestone: {
    label: "Mossy Limestone",
    a: [0.15, 0.14, 0.11],
    b: [0.33, 0.31, 0.24],
    c: [0.5, 0.47, 0.37],
    top: [0.2, 0.18, 0.1],
    moss: [0.13, 0.25, 0.05],
    water: [0.02, 0.22, 0.2],
  },
  granite: {
    label: "Alpine Granite",
    a: [0.09, 0.09, 0.105],
    b: [0.23, 0.215, 0.21],
    c: [0.43, 0.38, 0.34],
    top: [0.2, 0.18, 0.15],
    moss: [0.14, 0.2, 0.08],
    water: [0.02, 0.12, 0.18],
  },
  basalt: {
    label: "Volcanic Basalt",
    a: [0.028, 0.028, 0.035],
    b: [0.075, 0.066, 0.064],
    c: [0.17, 0.095, 0.055],
    top: [0.065, 0.052, 0.045],
    moss: [0.24, 0.23, 0.04],
    water: [0.01, 0.07, 0.09],
  },
};

const pt = (x: number, y: number, z: number, r: number): SplinePoint => ({ x, y, z, r });

function spline(
  id: string,
  name: string,
  kind: SplineKind,
  points: SplinePoint[],
  size: number,
  density = 1,
  jitter = 0.5,
): Spline {
  return { id, name, kind, points, size, density, jitter, enabled: true };
}

export function defaultSplines(): Spline[] {
  return [
    // mesas: x,z = centre, r = radius, y = height above the plateau
    spline("mesa-main", "Cave Massif", "mesa", [pt(-8, 13, -31, 25)], 1),
    spline("mesa-east", "East Butte", "mesa", [pt(34, 11, -23, 12.5)], 1),
    spline("mesa-west", "West Shoulder", "mesa", [pt(-36, 8, -34, 10)], 1),
    // gorge: y = floor height, r = floor half-width
    spline(
      "gorge",
      "River Gorge",
      "gorge",
      [pt(-52, 0, 19, 6), pt(-33, 0, 13, 5), pt(-15, 0, 17.5, 6), pt(1, 0, 14, 4.6), pt(18, 0, 18.5, 5.8), pt(33, 0, 12, 4.6), pt(52, 0, 16, 6.5)],
      2.4,
    ),
    // cliffs: y = base height, r = cliff height
    spline(
      "cliff-face",
      "Massif Cliff Face",
      "cliff",
      [pt(-33, 11.5, -22, 9), pt(-25, 11.5, -11, 11), pt(-9, 11.5, -6, 12.5), pt(5, 11.5, -10, 11), pt(15, 11.5, -20, 10)],
      2.5,
    ),
    spline("cliff-east", "Butte Cliffs", "cliff", [pt(22, 11.5, -18, 8), pt(30, 11.5, -11, 10), pt(41, 11.5, -13, 9), pt(46, 11.5, -23, 8)], 2.3),
    // caves: y = centre height, r = chamber radius
    spline(
      "cave-main",
      "Upper Cave",
      "cave",
      [pt(-8, 14.3, -2, 3), pt(-10, 14.2, -14, 3), pt(-13, 14, -27, 8.5), pt(-2, 13.4, -32, 3), pt(8, 13, -33, 7), pt(17, 14, -29, 3)],
      1.4,
    ),
    spline(
      "cave-low",
      "Lower Grotto",
      "cave",
      [pt(-14, 12.5, -28, 3), pt(-22, 9, -31, 2.8), pt(-29, 5.5, -22, 6.5), pt(-33, 3.2, -7, 2.8), pt(-34, 2.8, 4, 2.8), pt(-33, 2.8, 13, 3)],
      1.3,
    ),
    // tunnels: r = radius
    spline(
      "tunnel-gorge",
      "Gorge Bypass Tunnel",
      "tunnel",
      [pt(-21, 2.9, 15, 2.8), pt(-19, 3, 4, 2.6), pt(-8, 3.2, -2, 2.9), pt(8, 3.2, -1, 2.6), pt(16, 3, 6, 2.6), pt(19, 2.9, 17, 2.8)],
      1.2,
    ),
    spline("tunnel-butte", "Butte Tunnel", "tunnel", [pt(15, 14, -29, 2.7), pt(27, 14, -27, 2.7), pt(35, 14, -20, 2.9), pt(37, 14, -6, 2.8)], 1.2),
    // formations
    spline("arch-gorge", "Gorge Natural Arch", "arch", [pt(8, 10, 5, 2.1), pt(11, 10, 27, 2.1)], 2, 1, 0.4),
    spline("arch-small", "Window Arch", "arch", [pt(-10, 11, 30, 1.4), pt(0, 11, 34, 1.4)], 1.4, 1, 0.4),
    spline("hoodoos", "Hoodoo Garden", "hoodoo", [pt(-30, 11.5, 33, 8), pt(-40, 11.5, 40, 5)], 1.6, 1, 0.6),
    spline("basalt", "Basalt Columns", "basalt", [pt(30, 11.5, 33, 7.5)], 0.9, 1, 0.3),
    spline("stacks", "Balanced Stacks", "stack", [pt(13, 11.5, 37, 2.4), pt(-18, 11.5, 39, 1.8), pt(42, 11.5, 3, 2)], 2.2, 1, 0.5),
    spline(
      "talus",
      "Talus Boulders",
      "scatter",
      [pt(-31, 11.8, -6, 3.5), pt(-18, 11.8, -1, 3), pt(1, 11.8, -3, 3), pt(16, 11.8, -11, 3)],
      0.9,
      1,
      1,
    ),
    spline(
      "river-rocks",
      "River Boulders",
      "scatter",
      [pt(-46, 0.2, 17, 3.5), pt(-26, 0.2, 14, 3.5), pt(-8, 0.2, 16, 3), pt(12, 0.2, 17, 3.5), pt(30, 0.2, 13, 3), pt(46, 0.2, 15, 3.5)],
      0.85,
      0.9,
      1,
    ),
  ];
}

export function defaultScene(): Scene {
  return { terrain: { ...defaultTerrain }, rocks: { ...defaultRocks }, splines: defaultSplines() };
}

export const KIND_INFO: Record<SplineKind, { label: string; color: string; rLabel: string; yLabel: string; help: string }> = {
  gorge: { label: "Gorge", color: "#38bdf8", rLabel: "Floor half-width", yLabel: "Floor height", help: "Carves a canyon and stacks wall rocks on both sides." },
  cliff: { label: "Rocky Cliff", color: "#fb923c", rLabel: "Cliff height", yLabel: "Base height", help: "Arrays layered rocks into a cliff wall." },
  tunnel: { label: "Tunnel", color: "#f472b6", rLabel: "Radius", yLabel: "Centre height", help: "Boolean-subtracts a tube, roughened with cutter rocks." },
  cave: { label: "Cave System", color: "#c084fc", rLabel: "Chamber radius", yLabel: "Centre height", help: "Chambers and passages with stalactites and columns." },
  scatter: { label: "Boulder Scatter", color: "#a3e635", rLabel: "Spread", yLabel: "Ground height", help: "Scatters loose boulders along the curve." },
  arch: { label: "Rock Arch", color: "#facc15", rLabel: "Thickness", yLabel: "Foot height", help: "Arrays rocks over an arc between points." },
  hoodoo: { label: "Hoodoos", color: "#f87171", rLabel: "Cluster radius", yLabel: "Ground height", help: "Caprock pillars, one cluster per point." },
  basalt: { label: "Basalt Columns", color: "#94a3b8", rLabel: "Cluster radius", yLabel: "Ground height", help: "Hexagonal column field, one per point." },
  stack: { label: "Rock Stack", color: "#2dd4bf", rLabel: "Base radius", yLabel: "Ground height", help: "Balanced slab towers, one per point." },
  mesa: { label: "Mesa / Massif", color: "#fde68a", rLabel: "Radius", yLabel: "Height", help: "Solid rock mass that caves and tunnels carve into." },
};
