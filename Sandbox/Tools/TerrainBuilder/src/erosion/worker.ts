/** Runs the whole erosion pipeline off the main thread. */
import { hydraulic, hydrology, makeRandom, streamPower, thermal, wind, type Field } from "./heightfield";
import { bedOffset, type ErosionRequest, type ErosionResult, type WorkerMessage } from "./types";
import { applyDelta, bedrockLedges, bilinear, buildMountain, columnHeights, formations, removeFloaters, wallErosion, type Vol } from "./volume";

const post = (m: WorkerMessage, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
const progress = (value: number, label: string) => post({ type: "progress", value, label });

function run(req: ErosionRequest): ErosionResult {
  const start = performance.now();
  const { params: p, res, volMin, volSize, mode } = req;
  const [nx, ny, nz] = res;
  const v: Vol = { D: req.dist, G: req.aux, nx, ny, nz, min: volMin, vox: [volSize[0] / nx, volSize[1] / ny, volSize[2] / nz] };

  if (req.mountain) {
    progress(0.02, "Raising the mountain");
    buildMountain(v, req.mountain);
  }

  // erosion grid with square cells
  const longest = Math.max(volSize[0], volSize[2]);
  const cell = longest / p.resolution;
  const w = Math.round(volSize[0] / cell),
    h = Math.round(volSize[2] / cell);
  const n = w * h;
  const caveFloor = mode === "floor";
  const cols = columnHeights(v, mode);
  const f: Field = {
    w,
    h,
    cell,
    H: new Float32Array(n),
    sed: new Float32Array(n),
    wear: new Float32Array(n),
    flow: new Float32Array(n),
    bed: new Float32Array(n),
    fixed: new Uint8Array(n),
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const m = bilinear(cols, nx, nz, ((x + 0.5) * cell) / v.vox[0], ((y + 0.5) * cell) / v.vox[2]);
      f.H[i] = m / cell;
      f.bed[i] = bedOffset(volMin[0] + (x + 0.5) * cell, volMin[2] + (y + 0.5) * cell);
      // in caves anything far above the water table is rock pillar or hill, not floor
      if (caveFloor && m > 5) f.fixed[i] = 1;
    }
  const original = f.H.slice();
  const rand = makeRandom(p.seed);
  const strength = p.enabled ? 1 : 0;

  // remember the deep basins so that sediment only partly silts them up
  const basins = !caveFloor && strength ? hydrology(f).filled : null;
  let sprinkled = 0;

  if (strength) {
    progress(0.08, "Carving river valleys");
    streamPower(f, p, 7);
    const total = Math.round(p.droplets * 1000 * (caveFloor ? 0.4 : 1));
    const batches = 10;
    sprinkled = total;
    for (let b = 0; b < batches; b++) {
      progress(0.18 + 0.5 * (b / batches), `Raining: ${Math.round((b / batches) * total).toLocaleString()} droplets`);
      hydraulic(f, p, Math.round(total / batches), rand);
      thermal(f, p, Math.round(p.thermal / batches));
    }
    progress(0.68, "Wind and scree");
    wind(f, p);
    thermal(f, p, 4);
    if (basins)
      for (let i = 0; i < n; i++) {
        const depth = basins[i] - original[i];
        if (depth * cell > 0.6) f.H[i] = Math.min(f.H[i], original[i] + depth * 0.25);
      }
  }

  const riverArea = Math.max(60, 45 / (cell * cell));
  // give the trunk streams a real bed that is wide enough to hold water
  if (strength && p.rivers && !caveFloor) {
    const { down, area } = hydrology(f);
    const bed = f.H.slice();
    for (let i = 0; i < n; i++) {
      if (down[i] < 0 || area[i] < riverArea) continue;
      const q = Math.sqrt(area[i] / riverArea);
      const radius = Math.min(1.7, 0.62 + 0.18 * q) / cell;
      const depth = Math.min(0.75, 0.26 + 0.1 * q) / cell;
      const R = Math.ceil(radius);
      const x = i % w,
        y = (i / w) | 0;
      if (x <= R || y <= R || x >= w - R - 1 || y >= h - R - 1) continue;
      for (let b = -R; b <= R; b++)
        for (let a = -R; a <= R; a++) {
          const t = Math.hypot(a, b) / radius;
          if (t >= 1) continue;
          const j = i + b * w + a;
          const target = f.H[i] - depth * (1 - t * t);
          if (target < bed[j]) bed[j] = target;
        }
    }
    for (let i = 0; i < n; i++) {
      const cut = f.H[i] - bed[i];
      if (cut <= 0) continue;
      f.wear[i] += Math.max(0, cut - f.sed[i]);
      f.sed[i] = Math.max(0, f.sed[i] - cut);
      f.H[i] = bed[i];
    }
  }

  // height change back onto the SDF
  progress(0.72, "Writing erosion into the SDF");
  const deltaGrid = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let d = (f.H[i] - original[i]) * cell;
    if (caveFloor) {
      d = Math.max(-1.4, Math.min(1, d));
      // keep the pools and the stream bed: sediment does not fill basins below the water table
      if (original[i] * cell < req.waterLevel + 0.25) d = Math.min(d, 0);
    }
    // the block edge is left as it is
    const x = i % w,
      y = (i / w) | 0;
    d *= Math.min(1, Math.min(x, y, w - 1 - x, h - 1 - y) / (2.5 / cell));
    deltaGrid[i] = d;
  }
  const delta = new Float32Array(nx * nz);
  for (let z = 0; z < nz; z++)
    for (let x = 0; x < nx; x++) delta[z * nx + x] = bilinear(deltaGrid, w, h, ((x + 0.5) * v.vox[0]) / cell, ((z + 0.5) * v.vox[2]) / cell);
  if (strength) applyDelta(v, cols, delta);

  if (strength) {
    progress(0.76, "Weathering the rock beds");
    bedrockLedges(v, p, caveFloor ? 0.35 : 1);
    progress(0.8, "3D particles on the cliff walls");
    wallErosion(v, p, (wx, wz, amount) => {
      const x = Math.floor((wx - volMin[0]) / cell),
        y = Math.floor((wz - volMin[2]) / cell);
      if (x >= 0 && y >= 0 && x < w && y < h) f.wear[y * w + x] += amount / cell;
    });
  }
  if (caveFloor) {
    progress(0.86, "Growing dripstone");
    formations(v, p, req.caveStyle, req.keepOut);
  }

  removeFloaters(v);

  /* ---------------- rivers, lakes and the maps that colour the rock */
  progress(0.9, "Finding rivers and lakes");
  const hyd = hydrology(f);
  const map = new Float32Array(n * 4);
  const maxArea = n * 0.08;
  let lakes = 0,
    riverCells = 0,
    removed = 0;
  const water = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const lake = (hyd.filled[i] - f.H[i]) * cell;
    let depth = 0;
    if (!f.fixed[i] && p.rivers) {
      if (lake > 0.22) {
        depth = Math.min(lake, 3);
        lakes++;
      }
      if (hyd.area[i] > riverArea) {
        depth = Math.max(depth, Math.min(0.5, 0.14 + 0.08 * Math.sqrt(hyd.area[i] / riverArea)));
        riverCells++;
      }
    }
    water[i] = depth;
    const drops = Math.log(1 + f.flow[i] * 0.12) / 4.5;
    const drainage = hyd.area[i] > 12 ? Math.log(hyd.area[i] / 12) / Math.log(maxArea / 12) : 0;
    map[i * 4] = Math.min(1, Math.max(drops * 0.65, drainage * 1.25));
    map[i * 4 + 1] = f.sed[i] * cell;
    map[i * 4 + 2] = f.wear[i] * cell;
    map[i * 4 + 3] = depth;
    removed += f.wear[i] * cell * cell * cell;
  }

  const flowCopy = new Float32Array(n);
  for (let i = 0; i < n; i++) flowCopy[i] = map[i * 4];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const blur = (flowCopy[i - 1] + flowCopy[i + 1] + flowCopy[i - w] + flowCopy[i + w]) * 0.15 + flowCopy[i] * 0.4;
      map[i * 4] = Math.max(blur, flowCopy[i] * 0.75);
    }

  /* ---------------- inputs for the 2.5D water */
  progress(0.95, "Preparing the water simulation");
  const S = req.simN;
  const finalCols = columnHeights(v, mode);
  const simFloor = new Float32Array(S * S),
    simTop = new Float32Array(S * S),
    simDepth = new Float32Array(S * S),
    simSource = new Float32Array(S * S);
  const topCols = mode === "top" ? finalCols : columnHeights(v, "top");
  const top = volMin[1] + volSize[1];
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) {
      const o = j * S + i;
      const cx = ((i + 0.5) / S) * nx,
        cz = ((j + 0.5) / S) * nz;
      const fl = bilinear(finalCols, nx, nz, cx, cz);
      simFloor[o] = fl > top - 0.3 ? 1000 : fl;
      simTop[o] = bilinear(topCols, nx, nz, cx, cz);
      const gx = Math.min(w - 1, (((i + 0.5) / S) * w) | 0),
        gy = Math.min(h - 1, (((j + 0.5) / S) * h) | 0);
      const level = fl < req.waterLevel ? req.waterLevel - fl : 0;
      // open terrain adds the water table at reset time, so the level slider keeps working
      simDepth[o] = p.rivers && simFloor[o] < 500 ? water[gy * w + gx] : caveFloor ? level : 0;
    }
  if (p.rivers && !caveFloor) {
    // seepage along the whole network keeps the streams running, strongest at their heads
    const head = new Uint8Array(n).fill(1);
    for (let i = 0; i < n; i++) if (hyd.area[i] > riverArea && hyd.down[i] >= 0) head[hyd.down[i]] = 0;
    for (let i = 0; i < n; i++) {
      if (hyd.area[i] <= riverArea) continue;
      const x = (((i % w) + 0.5) / w) * S,
        y = ((((i / w) | 0) + 0.5) / h) * S;
      if (x < 4 || y < 4 || x > S - 5 || y > S - 5) continue;
      const o = (y | 0) * S + (x | 0);
      simSource[o] = Math.max(simSource[o], head[i] ? 0.5 : 0.07);
      simDepth[o] = Math.max(simDepth[o], water[i]);
    }
  }

  return {
    dist: v.D,
    aux: v.G,
    map,
    mapW: w,
    mapH: h,
    simFloor,
    simTop,
    simDepth,
    simSource,
    info: { droplets: sprinkled, lakes, riverCells, removed, ms: performance.now() - start },
  };
}

self.onmessage = (e: MessageEvent<ErosionRequest>) => {
  try {
    const result = run(e.data);
    post({ type: "done", result }, [
      result.dist.buffer,
      result.aux.buffer,
      result.map.buffer,
      result.simFloor.buffer,
      result.simTop.buffer,
      result.simDepth.buffer,
      result.simSource.buffer,
    ]);
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
