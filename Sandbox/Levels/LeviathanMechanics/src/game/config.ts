import type { SpeciesId } from "../specimens/creatures/species";

export type Biome = "canyon" | "forest" | "dunes";
export type Formation = "auto" | "spiral" | "zigzag" | "helix" | "herd" | "sentinel" | "encircle";
export type DustPreset = "low" | "medium" | "high";

export interface Settings {
  species: SpeciesId;
  biome: Biome;
  pack: number;
  lengthScale: number;
  formation: Formation;
  dustPreset: DustPreset;
  /** Resolution scale of the raymarched dust volume (0 disables it). */
  DustResolutionScale: number;
  RaymarchStepCount: number;
  /** Depth (m) past which a buried body leaves no trace on the surface. */
  hideThreshold: number;
  gizmos: boolean;
  audio: boolean;
  invulnerable: boolean;
}

export const DEFAULTS: Settings = {
  species: "reaver",
  biome: "canyon",
  pack: 2,
  lengthScale: 1.35,
  formation: "auto",
  dustPreset: "medium",
  DustResolutionScale: 0.35,
  RaymarchStepCount: 22,
  hideThreshold: 7,
  gizmos: false,
  audio: true,
  invulnerable: false,
};

export const DUST_PRESETS: Record<DustPreset, { DustResolutionScale: number; RaymarchStepCount: number }> = {
  low: { DustResolutionScale: 0, RaymarchStepCount: 0 }, // plume-only fallback
  medium: { DustResolutionScale: 0.35, RaymarchStepCount: 22 },
  high: { DustResolutionScale: 0.5, RaymarchStepCount: 36 },
};

export const FORMATION_LABEL: Record<Formation, string> = {
  auto: "Auto director",
  spiral: "Spiral / corkscrew",
  zigzag: "Zig-zag",
  helix: "Double helix",
  herd: "Blockers & herders",
  sentinel: "Sentinel ambush",
  encircle: "Encirclement",
};

export const FIXED_DT = 1 / 60;
