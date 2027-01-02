/**
 * The four demos. Demo 1 is the original spline-built canyon; demos 2-4 are
 * cave systems assembled from editable SDF tool objects.
 */
import { defaultLook } from "./defaults";
import type { CaveObject, CaveParams, CaveScene, CaveType, DemoId, LookParams, Vec3, WaterParams } from "./types";

export interface ViewPreset {
  id: string;
  label: string;
  pos: Vec3;
  target: Vec3;
  mode: "orbit" | "explore";
  cutY?: number;
}

export interface DemoDef {
  id: DemoId;
  label: string;
  blurb: string;
  toolsName: string;
  /** shader material style */
  style: number;
  volMin: Vec3;
  volSize: Vec3;
  look: LookParams;
  water: WaterParams;
  views: ViewPreset[];
  /** height of the plan-view slice used by the tool map */
  mapCut: number;
  /** where walk mode starts when the camera is outside */
  spawn: { pos: Vec3; target: Vec3 };
}

const water: WaterParams = {
  enabled: true,
  animate: true,
  level: 0.9,
  mode: "river",
  waveHeight: 0.05,
  wavePeriod: 3,
  flow: 0.4,
  ripple: 1,
  clarity: 1,
  rain: 0,
  splash: 1,
  renderer: "raymarch",
  dropSize: 1,
};

export const DEMOS: Record<DemoId, DemoDef> = {
  mountain: {
    id: "mountain",
    label: "Mountain",
    blurb: "Erosion test massif",
    toolsName: "Erosion",
    style: 0,
    volMin: [-48, -6, -48],
    volSize: [96, 48, 96],
    look: { ...defaultLook, palette: "granite", sunAzimuth: 55, sunElevation: 34, sunIntensity: 1.35, ambient: 0.8, exposure: 1, shafts: 0, bloom: 0.15, fog: 0.15, moss: 0.25, headlamp: 0, flakes: 0.6 },
    water: { ...water, mode: "channels", level: 0.4, flow: 0.7, ripple: 0.5 },
    mapCut: 100,
    spawn: { pos: [20, 8, 34], target: [0, 8, 0] },
    views: [
      { id: "overview", label: "Overview", pos: [69, 54, 68], target: [7, 4, -6], mode: "orbit" },
      { id: "flank", label: "Gullies", pos: [22, 25, 30], target: [-2, 12, -2], mode: "orbit" },
      { id: "valley", label: "Valley", pos: [-36, 11, 36], target: [-2, 8, 0], mode: "orbit" },
      { id: "top", label: "Top down", pos: [1, 112, 8], target: [0, 0, 0], mode: "orbit" },
    ],
  },
  canyon: {
    id: "canyon",
    label: "Canyon",
    blurb: "Original spline terrain",
    toolsName: "Splines",
    style: 0,
    volMin: [-48, -6, -48],
    volSize: [96, 42, 96],
    look: { ...defaultLook, sunIntensity: 1, ambient: 0.65, exposure: 0.85, shafts: 0.12, bloom: 0.2 },
    water: { ...water, mode: "channels" },
    mapCut: 100,
    spawn: { pos: [11, 3, 16], target: [-10, 2, 15] },
    views: [
      { id: "overview", label: "Overview", pos: [62, 52, 68], target: [0, 4, -4], mode: "orbit" },
      { id: "gorge", label: "River", pos: [11, 3, 16], target: [-10, 2, 15], mode: "explore" },
      { id: "falls", label: "Waterfall", pos: [13, 5, 18], target: [1, 4, 11], mode: "explore" },
      { id: "cliff", label: "Cliffs", pos: [4, 17, 20], target: [-6, 14, -10], mode: "orbit" },
      { id: "cave", label: "Inside cave", pos: [-9, 13.4, -20], target: [-13, 13, -29], mode: "explore" },
      { id: "cut", label: "Section cut", pos: [24, 58, 30], target: [-6, 10, -20], mode: "orbit", cutY: 14.6 },
    ],
  },
  cavern: {
    id: "cavern",
    label: "Golden Cavern",
    blurb: "Skylit sandstone hall",
    toolsName: "Cavern tools",
    style: 1,
    volMin: [-32, -4, -96],
    volSize: [64, 32, 152],
    look: { ...defaultLook, palette: "golden", sunAzimuth: -125, sunElevation: 64, sunIntensity: 1.7, ambient: 2.2, exposure: 1.25, fog: 0.2, shafts: 1.1, bloom: 0.7, headlamp: 0.1, lanterns: 1.3, moss: 0 },
    water: { ...water, mode: "still", level: -0.36, waveHeight: 0, flow: 0, rain: 0, ripple: 0.4 },
    mapCut: 3,
    spawn: { pos: [1, 2, 18], target: [-2, 3, -4] },
    views: [
      { id: "hero", label: "Great hall", pos: [1, 3.6, 21], target: [-2, 7.6, -4], mode: "explore" },
      { id: "sky", label: "Skylight", pos: [6, 2.5, 13], target: [-7, 11, -1], mode: "explore" },
      { id: "pool", label: "Pool", pos: [5, 3.2, 12], target: [-7, 0, 3], mode: "explore" },
      { id: "falls", label: "Waterfall", pos: [1, 4, 9], target: [15, 4, -1], mode: "explore" },
      { id: "gallery", label: "Long gallery", pos: [-3, 2.4, -30], target: [-9, 3, -44], mode: "explore" },
      { id: "exit", label: "North exit", pos: [5, 2.4, -55], target: [9, 2.6, -70], mode: "explore" },
      { id: "outside", label: "Outside", pos: [7, 4, 54], target: [-2, 5, 34], mode: "explore" },
      { id: "plan", label: "Section", pos: [52, 92, 46], target: [0, 0, -20], mode: "orbit", cutY: 6 },
    ],
  },
  arches: {
    id: "arches",
    label: "Sea Arches",
    blurb: "Layered coastal cathedrals",
    toolsName: "Sea-arch tools",
    style: 2,
    volMin: [-28, -4, -48],
    volSize: [56, 36, 76],
    look: { ...defaultLook, palette: "slate", sunAzimuth: 148, sunElevation: 46, sunIntensity: 1.5, ambient: 1.25, exposure: 1.15, fog: 0.8, shafts: 0.3, bloom: 0.8, headlamp: 0, moss: 0.35 },
    water: { ...water, mode: "sea", level: -0.08, waveHeight: 0.4, wavePeriod: 3.6, flow: 0, ripple: 0.45 },
    mapCut: 4,
    spawn: { pos: [0.5, 3, 20], target: [-1.5, 4, -4] },
    views: [
      { id: "hero", label: "Through the arches", pos: [0.5, 3, 25], target: [-1.5, 7, -4], mode: "explore" },
      { id: "shore", label: "Tide pools", pos: [4, 1.6, 7], target: [-3, 3.5, -12], mode: "explore" },
      { id: "sea", label: "Open sea", pos: [2, 6, -39], target: [-1, 5, -12], mode: "explore" },
      { id: "over", label: "Overview", pos: [44, 46, 34], target: [0, 4, -10], mode: "orbit" },
    ],
  },
  karst: {
    id: "karst",
    label: "Karst Eyes",
    blurb: "Roof windows, bridges, stream",
    toolsName: "Karst tools",
    style: 3,
    volMin: [-32, -4, -96],
    volSize: [64, 36, 152],
    look: { ...defaultLook, palette: "karst", sunAzimuth: 28, sunElevation: 60, sunIntensity: 1.6, ambient: 1.9, exposure: 1.2, fog: 0.2, shafts: 0.5, bloom: 0.6, headlamp: 0, moss: 0.65 },
    water: { ...water, mode: "river", level: -0.3, waveHeight: 0, flow: 0.35, ripple: 0.7 },
    mapCut: 4,
    spawn: { pos: [4, 3, 24], target: [-1.5, 4, -6] },
    views: [
      { id: "hero", label: "The eyes", pos: [4, 4.5, 26], target: [-1.5, 10.5, -6], mode: "explore" },
      { id: "stream", label: "Stream", pos: [5, 2.6, 9], target: [-2, 2, -12], mode: "explore" },
      { id: "back", label: "Looking back", pos: [3, 5, -30], target: [-1, 9, 0], mode: "explore" },
      { id: "exit", label: "North exit", pos: [6, 3, -58], target: [5, 3, -74], mode: "explore" },
      { id: "outside", label: "Outside", pos: [9, 5, 55], target: [1, 5, 34], mode: "explore" },
      { id: "over", label: "Overview", pos: [70, 75, 50], target: [0, 4, -20], mode: "orbit" },
    ],
  },
};

export const DEMO_ORDER: DemoId[] = ["mountain", "canyon", "cavern", "arches", "karst"];

/* ------------------------------------------------------------------ tools */

export interface ToolInfo {
  label: string;
  color: string;
  help: string;
  /** labels for sx, sy, sz (null hides the slider) */
  sizes: [string | null, string | null, string | null];
  defaults: Omit<CaveObject, "id" | "name" | "type" | "enabled" | "x" | "y" | "z">;
}

const d = (sx: number, sy: number, sz: number, rough = 0.5, blend = 1) => ({ sx, sy, sz, yaw: 0, rough, blend });

export const TOOLS: Record<CaveType, ToolInfo> = {
  chamber: { label: "Chamber", color: "#38bdf8", help: "Carves an ellipsoidal hall out of the rock.", sizes: ["Radius X", "Radius Y", "Radius Z"], defaults: d(8, 7, 8, 0.6, 1.6) },
  passage: { label: "Arch / passage", color: "#f472b6", help: "Carves a pointed-arch opening or tunnel along its yaw. Y is the floor of the arch.", sizes: ["Half width", "Height", "Half length"], defaults: d(3.5, 8, 6, 0.5, 0.8) },
  shaft: { label: "Skylight", color: "#fde047", help: "Punches an opening through the roof so sun and sky light get in.", sizes: ["Radius X", "Half height", "Radius Z"], defaults: d(3.5, 10, 3, 0.8, 1.4) },
  wall: { label: "Rock wall", color: "#fb923c", help: "Adds a solid rock slab. Cut arches into it with the passage tool placed after it.", sizes: ["Half width", "Half height", "Half depth"], defaults: d(6, 10, 2.5, 1, 1.2) },
  pillar: { label: "Pillar", color: "#c084fc", help: "Hourglass column joining floor and roof.", sizes: ["Waist radius", "Half height", "Flare"], defaults: d(1.5, 9, 1.2, 0.5, 1.6) },
  boulder: { label: "Boulder", color: "#a3a3a3", help: "A fallen block.", sizes: ["Half X", "Half Y", "Half Z"], defaults: d(1.4, 1, 1.2, 0.8, 0.2) },
  ledge: { label: "Ledge / mound", color: "#a8a29e", help: "Smooth rounded rock shelf.", sizes: ["Radius X", "Radius Y", "Radius Z"], defaults: d(5, 1, 3.5, 0.4, 0.6) },
  stairs: { label: "Stairs", color: "#d6d3d1", help: "Hewn steps rising along the yaw direction.", sizes: ["Half width", "Half rise", "Half run"], defaults: d(2.5, 1, 3, 0.1, 0.1) },
  pool: { label: "Pool basin", color: "#2dd4bf", help: "Dishes the floor so water collects there.", sizes: ["Radius", "Depth", null], defaults: d(4, 0.6, 1, 0, 0) },
  stream: { label: "Stream point", color: "#0ea5e9", help: "Control point of the stream bed, connected in list order.", sizes: [null, null, null], defaults: d(1, 1, 1, 0, 0) },
  path: { label: "Path point", color: "#fbbf24", help: "Control point of the trodden footpath, connected in list order.", sizes: [null, null, null], defaults: d(1, 1, 1, 0, 0) },
  lantern: { label: "Lantern", color: "#fb7185", help: "Warm light source.", sizes: ["Reach", null, null], defaults: d(9, 1, 1, 0, 0) },
  spring: { label: "Spring / drip", color: "#67e8f9", help: "Emits falling water that splashes and feeds the simulation.", sizes: ["Spread", "Flow", "Curtain width"], defaults: d(0.3, 0.6, 1, 0, 0) },
};

export const TOOLSETS: Record<DemoId, CaveType[]> = {
  mountain: [],
  canyon: [],
  cavern: ["chamber", "passage", "shaft", "pillar", "stairs", "ledge", "boulder", "pool", "lantern", "spring"],
  arches: ["wall", "passage", "pillar", "boulder", "ledge", "chamber", "pool", "spring", "lantern"],
  karst: ["chamber", "shaft", "passage", "wall", "boulder", "ledge", "stream", "path", "pool", "spring", "lantern"],
};

let counter = 0;
export function makeObject(type: CaveType, x: number, y: number, z: number, over: Partial<CaveObject> = {}): CaveObject {
  counter += 1;
  return { id: `${type}-${Date.now().toString(36)}-${counter}`, name: TOOLS[type].label, type, enabled: true, x, y, z, ...TOOLS[type].defaults, ...over };
}

const o = makeObject;

/** A winding tunnel: one arch-shaped passage per leg, overlapping at the bends. */
function gallery(name: string, points: [number, number][], half: number, height: number): CaveObject[] {
  return points.slice(1).map(([x, z], i) => {
    const [px, pz] = points[i];
    const dx = x - px;
    const dz = z - pz;
    return o("passage", (px + x) / 2, 0, (pz + z) / 2, { name: `${name} ${i + 1}`, yaw: (Math.atan2(dx, dz) * 180) / Math.PI, sx: half, sy: height, sz: Math.hypot(dx, dz) / 2 + 1.6, rough: 0.5, blend: 1 });
  });
}

const baseParams: CaveParams = {
  seed: 5,
  massifTop: 24,
  rough: 1,
  strata: 0.3,
  strataSize: 1.6,
  tilt: 0,
  flute: 0,
  pits: 0,
  floorNoise: 0.5,
  ripples: 0.3,
  slope: 0,
  streamWidth: 2,
  streamDepth: 0.9,
  grass: 0,
};

export function defaultCave(id: DemoId): CaveScene {
  if (id === "cavern") {
    return {
      params: { ...baseParams, seed: 11, massifTop: 20, massifBack: -68, massifFront: 36, massifHalf: 28, rough: 0.9, strata: 0.34, strataSize: 2.4, tilt: 0.6, flute: 0.8, pits: 0.15, floorNoise: 0.35 },
      objects: [
        o("chamber", 0, 4, 2, { name: "Great hall", sx: 20, sy: 13, sz: 23 }),
        o("chamber", -12, 3, -7, { name: "West bay", sx: 10, sy: 9, sz: 10 }),
        o("chamber", 12, 3, -9, { name: "East bay", sx: 10, sy: 9, sz: 10 }),
        o("chamber", -1, 5, -15, { name: "North vault", sx: 13, sy: 10, sz: 9 }),
        o("shaft", -7.5, 18, 0, { name: "Great skylight", sx: 4.6, sy: 9, sz: 4.2, rough: 1.4 }),
        o("shaft", 9, 17, -6, { name: "Small skylight", sx: 1.4, sy: 9, sz: 1.2 }),
        o("passage", -18, 0, -18, { name: "West gallery", yaw: 40, sx: 3.4, sy: 7, sz: 10 }),
        o("passage", 18, 1.6, -17, { name: "East gallery", yaw: -42, sx: 3, sy: 6.2, sz: 10 }),
        o("passage", -1, 0, -27, { name: "North tunnel", yaw: 5, sx: 3.2, sy: 6, sz: 9 }),
        o("pillar", 2, 6, -9, { name: "Heart column", sx: 1.9, sy: 10, sz: 1.5 }),
        o("pillar", -1, 7, -11, { name: "Heart column B", sx: 1, sy: 10, sz: 1.4 }),
        o("pillar", -9.5, 6, -14, { name: "West column", sx: 1.3, sy: 9, sz: 1.5 }),
        o("pillar", 10.5, 6, -14, { name: "East column", sx: 1.5, sy: 9, sz: 1.3 }),
        o("stairs", 14.5, 0.7, -10.5, { name: "East stairs", yaw: 128, sx: 2.6, sy: 0.9, sz: 3.6 }),
        o("ledge", -17, 0, 7, { name: "West bench", sx: 6, sy: 1.1, sz: 4 }),
        o("ledge", -14, -0.1, 3, { sx: 4, sy: 0.6, sz: 2.5 }),
        o("boulder", 14, 0.4, 5, { sx: 1.5, sy: 0.9, sz: 1.2, yaw: 25 }),
        o("boulder", 12.5, 0.2, 7, { sx: 0.7, sy: 0.5, sz: 0.6, yaw: 60 }),
        o("pool", -6, 0, 5, { name: "Skylight pool", sx: 7, sy: 1.1 }),
        o("spring", -7, 15, 1, { name: "Skylight drip", sx: 1.2, sy: 0.25 }),
        // long galleries that break out of the hill at both ends
        ...gallery("South entrance", [[2, 18], [-3, 30], [-1, 44]], 3.6, 7),
        ...gallery("North gallery", [[-1, -25], [-8, -40]], 3.4, 6.4),
        o("chamber", -8, 4, -45, { name: "Deep chamber", sx: 10, sy: 8.5, sz: 9, rough: 0.8 }),
        o("shaft", -8, 17, -45, { name: "Deep skylight", sx: 2.4, sy: 9, sz: 2.4 }),
        ...gallery("Exit gallery", [[-6, -48], [6, -58], [9, -68], [10, -80]], 3.2, 5.8),
        o("ledge", 18.5, 7, 0, { name: "Fall lip", sx: 5, sy: 1.2, sz: 3.4 }),
        o("pool", 11.5, 0, 0, { name: "Plunge pool", sx: 5.5, sy: 0.9 }),
        o("spring", 13.4, 8.4, 0, { name: "Great fall", sx: 0.3, sy: 1.1, sz: 2.4, yaw: -90 }),
        o("lantern", -5, 3.5, -34, { sx: 5.5 }),
        o("lantern", -13, 3, -48, { sx: 7 }),
        o("lantern", 4, 3.5, -56, { sx: 5.5 }),
        o("lantern", -2, 3.5, 27, { sx: 5 }),
        o("lantern", -19.5, 3.6, -20, { sx: 11 }),
        o("lantern", 19.5, 5, -20, { sx: 11 }),
        o("lantern", -1, 3.4, -29, { sx: 8 }),
        o("lantern", 4, 1, -12, { name: "Column glow", sx: 5 }),
      ],
    };
  }
  if (id === "arches") {
    return {
      params: { ...baseParams, seed: 23, massifTop: 0, rough: 1, strata: 0.75, strataSize: 0.8, tilt: 0.5, flute: 0.25, pits: 0.25, floorNoise: 0.16, ripples: 1, slope: 0.035 },
      objects: [
        o("wall", -19, 10, -6, { name: "West cliff", sx: 7.5, sy: 16, sz: 25, rough: 1.5 }),
        o("wall", 19, 11, -4, { name: "East cliff", sx: 7.5, sy: 17, sz: 27, rough: 1.5 }),
        o("wall", 0, 12, 10, { name: "Front arch rock", sx: 14, sy: 13, sz: 3.2, rough: 1.2 }),
        o("passage", -0.5, -3, 10, { name: "Front arch", sx: 6.2, sy: 17, sz: 6, rough: 0.9 }),
        o("wall", -2, 12, -7, { name: "Middle arch rock", sx: 13, sy: 13, sz: 2.5, yaw: 14 }),
        o("passage", -3.8, -3, -7, { name: "Middle arch", sx: 3.9, sy: 19, sz: 5, yaw: 14, rough: 0.9 }),
        o("wall", 1, 9, -22, { name: "Far arch rock", sx: 11, sy: 11, sz: 2.4, yaw: -10 }),
        o("passage", 1.5, -3, -22, { name: "Far arch", sx: 3.1, sy: 15, sz: 5, yaw: -10, rough: 0.7 }),
        o("pillar", 7, 5, -42, { name: "Sea stack", sx: 2, sy: 10, sz: 0.9 }),
        o("pillar", -9, 3, -40, { name: "Small stack", sx: 1.8, sy: 7, sz: 1 }),
        o("ledge", -12, 0, 12, { name: "West foot", sx: 5, sy: 2.6, sz: 5, rough: 1.3 }),
        o("ledge", 12, 0, 6, { name: "East foot", sx: 4.6, sy: 3, sz: 6, rough: 1.3 }),
        o("boulder", 7.8, 0.4, 13, { sx: 1.3, sy: 1, sz: 1.1, yaw: 30 }),
        o("boulder", -7.5, 0.1, -1, { sx: 1, sy: 0.6, sz: 0.9, yaw: 70 }),
        o("boulder", 3.5, -0.4, -30, { sx: 1.5, sy: 0.9, sz: 1.2, yaw: 10 }),
        o("pool", 4.5, 0, 12, { name: "Right tide pool", sx: 4, sy: 0.4 }),
        o("pool", -4, 0, 3, { name: "Left tide pool", sx: 5, sy: 0.45 }),
        o("pool", 2, 0, -13, { name: "Inner pool", sx: 7, sy: 0.6 }),
      ],
    };
  }
  return {
    params: { ...baseParams, seed: 42, massifTop: 22, massifBack: -68, massifFront: 36, massifHalf: 28, rough: 1.15, strata: 0.55, strataSize: 2.6, tilt: 0.35, flute: 0.3, pits: 0.9, floorNoise: 0.9, ripples: 0, streamWidth: 2.2, streamDepth: 1, grass: 1 },
    objects: [
      o("chamber", 0, 5, 10, { name: "Front hall", sx: 18, sy: 13.5, sz: 18 }),
      o("chamber", -2, 6, -10, { name: "Middle hall", sx: 19, sy: 14, sz: 14 }),
      o("chamber", 1, 5, -27, { name: "Rear hall", sx: 13, sy: 11, sz: 12 }),
      o("passage", 2, -2, -40, { name: "Valley exit", sx: 7, sy: 12, sz: 12, rough: 1.2 }),
      ...gallery("Far gallery", [[2, -48], [9, -61], [5, -71], [3, -82]], 4.2, 8),
      ...gallery("South entrance", [[0, 22], [-3, 32], [-2, 45]], 4.5, 9),
      o("passage", -19, 0, -6, { name: "Side cave", yaw: 72, sx: 4, sy: 8, sz: 8 }),
      o("shaft", 1, 20, 11, { name: "First eye", sx: 10, sy: 10, sz: 6 }),
      o("shaft", -3, 20, -9, { name: "Second eye", sx: 7.5, sy: 10, sz: 5 }),
      o("shaft", 3, 20, -25, { name: "Third eye", sx: 4, sy: 10, sz: 3.2 }),
      o("ledge", -15, 0, 12, { name: "West bank", sx: 7, sy: 3, sz: 6, rough: 1.2 }),
      o("boulder", 10, 0.6, 14, { sx: 2, sy: 1.3, sz: 1.6, yaw: 35 }),
      o("boulder", 8.5, 0.3, 17, { sx: 0.9, sy: 0.7, sz: 0.8, yaw: 70 }),
      o("boulder", -10, 0.4, -14, { sx: 1.6, sy: 1.1, sz: 1.3, yaw: 12 }),
      ...[[-3, 55], [-5, 31], [1, 19], [-5, 7], [0, -5], [-4, -19], [2, -33], [2, -48], [9, -62], [4, -76], [3, -95]].map(([x, z], i) => o("stream", x, 0, z, { name: `Stream ${i + 1}` })),
      ...[[9, 31], [7, 15], [4, 2], [7, -10], [3, -23], [5, -34], [3, -47]].map(([x, z], i) => o("path", x, 0, z, { name: `Path ${i + 1}` })),
      o("spring", -8, 15.5, -17, { name: "Bridge drip", sx: 0.5, sy: 0.5 }),
    ],
  };
}
