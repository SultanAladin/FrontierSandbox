import type { SpeciesId } from "../specimens/creatures/species";

export type Biome = "canyon" | "forest" | "dunes";
/** Traversal pattern used by chasing leviathans. Chosen by the director, never by the player. */
export type Formation = "spiral" | "zigzag" | "helix";
export type DustPreset = "low" | "medium" | "high";

export interface Settings {
  species: SpeciesId;
  biome: Biome;
  /** Permanent chasers; ambushers, herders and trappers are added by the director. */
  pack: number;
  /** Vehicles on the track, including the player. */
  racers: number;
  lengthScale: number;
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
  pack: 3,
  racers: 20,
  lengthScale: 2,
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

export const FIXED_DT = 1 / 60;
