export const TIMBER = 0, CAVE = 1, SALT = 2, YARD = 3, BRICK = 4, CRYSTAL = 5, ROOTS = 6, FLOODED = 7, LAVA = 8, NEST = 9, PIT = 10;

export interface Theme {
  id: number;
  name: string;
  /** albedo tint */
  tint: [number, number, number];
  /** surface weights: brick, basalt, moss, salt, silk */
  mat: [number, number, number, number, number];
  wet: number;
  arch: number;
  rough: number;
  hw: [number, number];
  ht: [number, number];
  fog: [number, number, number];
  fogD: number;
  amb: [number, number, number];
  ambI: number;
  lamp: [number, number, number];
  lampKind: 'bulb' | 'cage' | 'lantern' | 'tube' | 'beacon' | 'none';
  lampGap: number;
  lampI: number;
  /** ambient temperature, C */
  heat: number;
  rails: number;
  next: number[];
}

const T = (t: Theme) => t;
export const THEMES: Theme[] = [
  T({ id: 0, name: 'Timbered Drift', tint: [0.93, 0.9, 0.86], mat: [0, 0, 0, 0, 0], wet: 0.18, arch: 0.25, rough: 1.0, hw: [4.6, 6], ht: [5.4, 7], fog: [0.052, 0.045, 0.036], fogD: 0.008, amb: [1, 0.92, 0.82], ambI: 0.42, lamp: [1, 0.72, 0.44], lampKind: 'bulb', lampGap: 19, lampI: 1, heat: 18, rails: 0.55, next: [1, 3, 4, 6, 7] }),
  T({ id: 1, name: 'Limestone Caves', tint: [0.95, 0.98, 1.0], mat: [0, 0, 0.1, 0.35, 0], wet: 0.45, arch: 0.85, rough: 2.3, hw: [5, 7.6], ht: [7, 11], fog: [0.036, 0.046, 0.054], fogD: 0.0075, amb: [0.72, 0.86, 1], ambI: 0.6, lamp: [1, 0.76, 0.48], lampKind: 'lantern', lampGap: 24, lampI: 1, heat: 14, rails: 0, next: [0, 2, 5, 6, 7, 9] }),
  T({ id: 2, name: 'Salt Sanctuary', tint: [1.0, 0.95, 0.88], mat: [0, 0, 0, 1, 0], wet: 0.25, arch: 0.55, rough: 0.9, hw: [5.4, 7], ht: [7, 9.5], fog: [0.062, 0.056, 0.048], fogD: 0.006, amb: [1, 0.92, 0.82], ambI: 0.6, lamp: [1, 0.8, 0.55], lampKind: 'cage', lampGap: 22, lampI: 1, heat: 16, rails: 0.2, next: [1, 3, 5] }),
  T({ id: 3, name: 'Rail Workings', tint: [0.86, 0.85, 0.86], mat: [0.1, 0.15, 0, 0, 0], wet: 0.3, arch: 0.55, rough: 0.8, hw: [6.6, 7.4], ht: [7, 8], fog: [0.042, 0.045, 0.049], fogD: 0.0075, amb: [0.86, 0.92, 1], ambI: 0.5, lamp: [1, 0.84, 0.62], lampKind: 'cage', lampGap: 20, lampI: 1.05, heat: 19, rails: 1, next: [0, 4, 7, 8] }),
  T({ id: 4, name: 'Brick & Steel Works', tint: [1, 1, 1], mat: [1, 0, 0, 0, 0], wet: 0.35, arch: 0.6, rough: 0.12, hw: [5, 6.4], ht: [6, 7.4], fog: [0.046, 0.043, 0.041], fogD: 0.0075, amb: [1, 0.9, 0.82], ambI: 0.5, lamp: [1, 0.88, 0.7], lampKind: 'tube', lampGap: 18, lampI: 1, heat: 24, rails: 0.4, next: [0, 3, 7, 8] }),
  T({ id: 5, name: 'Crystal Caverns', tint: [0.72, 0.74, 1.0], mat: [0, 0.35, 0, 0.3, 0], wet: 0.5, arch: 0.8, rough: 2.0, hw: [5, 7], ht: [7, 10], fog: [0.036, 0.040, 0.068], fogD: 0.0065, amb: [0.68, 0.74, 1], ambI: 0.62, lamp: [0.62, 0.78, 1], lampKind: 'lantern', lampGap: 24, lampI: 0.9, heat: 34, rails: 0, next: [1, 2, 8] }),
  T({ id: 6, name: 'The Overgrowth', tint: [0.95, 1, 0.9], mat: [0, 0, 1, 0, 0], wet: 0.4, arch: 0.7, rough: 1.9, hw: [5, 7], ht: [6.5, 9.5], fog: [0.036, 0.050, 0.036], fogD: 0.008, amb: [0.76, 1, 0.7], ambI: 0.66, lamp: [1, 0.78, 0.45], lampKind: 'bulb', lampGap: 23, lampI: 1, heat: 20, rails: 0.15, next: [0, 1, 7, 9] }),
  T({ id: 7, name: 'Flooded Levels', tint: [0.66, 0.72, 0.72], mat: [0.05, 0.1, 0.15, 0, 0], wet: 0.95, arch: 0.45, rough: 1.2, hw: [5, 6.4], ht: [6, 7.6], fog: [0.032, 0.046, 0.049], fogD: 0.009, amb: [0.7, 0.94, 0.95], ambI: 0.55, lamp: [1, 0.82, 0.56], lampKind: 'cage', lampGap: 20, lampI: 1, heat: 9, rails: 0.3, next: [0, 1, 3, 4, 6] }),
  T({ id: 8, name: 'The Deeps', tint: [1, 0.9, 0.86], mat: [0, 1, 0, 0, 0], wet: 0.06, arch: 0.75, rough: 1.9, hw: [5.2, 7], ht: [7, 10], fog: [0.085, 0.040, 0.022], fogD: 0.0085, amb: [1, 0.7, 0.52], ambI: 0.9, lamp: [1, 0.36, 0.14], lampKind: 'beacon', lampGap: 26, lampI: 0.9, heat: 74, rails: 0.1, next: [3, 4, 5] }),
  T({ id: 9, name: 'The Nest', tint: [0.82, 0.82, 0.86], mat: [0, 0.3, 0.1, 0, 0.55], wet: 0.3, arch: 0.8, rough: 2.2, hw: [6, 7], ht: [7.5, 9], fog: [0.044, 0.048, 0.050], fogD: 0.007, amb: [0.78, 0.88, 0.96], ambI: 0.66, lamp: [0.86, 0.92, 0.7], lampKind: 'lantern', lampGap: 26, lampI: 0.9, heat: 15, rails: 0, next: [0, 1, 6] }),
  T({ id: 10, name: 'Open Cut', tint: [1.05, 0.95, 0.84], mat: [0, 0, 0.12, 0.35, 0], wet: 0, arch: 0.5, rough: 1.6, hw: [6, 7], ht: [7, 8], fog: [0.42, 0.50, 0.60], fogD: 0.0016, amb: [0.72, 0.86, 1.1], ambI: 1.6, lamp: [1, 0.8, 0.5], lampKind: 'none', lampGap: 30, lampI: 1, heat: 26, rails: 0.3, next: [0, 1, 3] }),
];
