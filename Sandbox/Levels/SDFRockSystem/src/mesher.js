/**
 * mesher.js — turns an SDF into a triangle mesh with Surface Nets.
 *
 * Why Surface Nets (not marching cubes / marching tetrahedra)?
 *   - No 256-entry case tables to get wrong; the algorithm is ~80 lines.
 *   - Its vertices sit at the average of edge crossings, which gives smooth,
 *     organic rock instead of marching-cubes' occasional pinched cells.
 *   - Quad connectivity between neighbouring cells makes winding trivial to
 *     auto-orient against the field gradient (done below as a safety net).
 *
 * Pipeline:
 *   1. sampleFieldAsync  — evaluate f(x,y,z) on a regular 3D grid (Float32Array),
 *                          chunked by z-slab so the UI stays alive.
 *   2. meshSurfaceNets   — one vertex per sign-changing cell, quads between them,
 *                          normals from the field gradient (central differences
 *                          on the grid, trilinearly interpolated).
 *   3. colorize          — per-vertex paint function + baked ambient occlusion
 *                          sampled from the grid field along the normal.
 *
 * Pure JS (no Three.js) so it can also bake meshes headlessly in Node.
 */
import { clamp } from "./sdf.js";

export function makeGrid(min, max, cell) {
  const nx = Math.max(2, Math.round((max[0] - min[0]) / cell));
  const ny = Math.max(2, Math.round((max[1] - min[1]) / cell));
  const nz = Math.max(2, Math.round((max[2] - min[2]) / cell));
  // Re-derive the true cell size per axis so max/min land exactly on grid nodes.
  return {
    origin: [...min],
    dims: [nx + 1, ny + 1, nz + 1],           // node counts
    cell: [(max[0] - min[0]) / nx, (max[1] - min[1]) / ny, (max[2] - min[2]) / nz],
    min: [...min], max: [...max],
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/** Evaluate a field on the grid. onProgress(fraction, phase) is optional. */
export async function sampleFieldAsync(fieldFn, grid, onProgress) {
  const [nx, ny, nz] = grid.dims;
  const [ox, oy, oz] = grid.origin;
  const [hx, hy, hz] = grid.cell;
  const data = new Float32Array(nx * ny * nz);
  const evals0 = performance.now();
  let idx = 0;
  for (let k = 0; k < nz; k++) {
    const z = oz + k * hz;
    for (let j = 0; j < ny; j++) {
      const y = oy + j * hy;
      for (let i = 0; i < nx; i++) {
        data[idx++] = fieldFn(ox + i * hx, y, z);
      }
    }
    if (onProgress && (k & 3) === 0) {
      onProgress((k + 1) / nz, "Sampling SDF field");
      await tick();
    }
  }
  return { data, ms: performance.now() - evals0 };
}

/** Synchronous sampling (tests / small grids). */
export function sampleFieldSync(fieldFn, grid) {
  const [nx, ny, nz] = grid.dims;
  const [ox, oy, oz] = grid.origin;
  const [hx, hy, hz] = grid.cell;
  const data = new Float32Array(nx * ny * nz);
  let idx = 0;
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++)
        data[idx++] = fieldFn(ox + i * hx, oy + j * hy, oz + k * hz);
  return data;
}

/** Trilinear sample of a grid field at world position (x,y,z). */
export function sampleGrid(data, grid, x, y, z) {
  const [nx, ny, nz] = grid.dims;
  const [ox, oy, oz] = grid.origin;
  const [hx, hy, hz] = grid.cell;
  const gx = clamp((x - ox) / hx, 0, nx - 1.001);
  const gy = clamp((y - oy) / hy, 0, ny - 1.001);
  const gz = clamp((z - oz) / hz, 0, nz - 1.001);
  const i0 = Math.floor(gx), j0 = Math.floor(gy), k0 = Math.floor(gz);
  const fx = gx - i0, fy = gy - j0, fz = gz - k0;
  const at = (i, j, k) => data[i + nx * (j + ny * k)];
  const c000 = at(i0, j0, k0), c100 = at(i0 + 1, j0, k0);
  const c010 = at(i0, j0 + 1, k0), c110 = at(i0 + 1, j0 + 1, k0);
  const c001 = at(i0, j0, k0 + 1), c101 = at(i0 + 1, j0, k0 + 1);
  const c011 = at(i0, j0 + 1, k0 + 1), c111 = at(i0 + 1, j0 + 1, k0 + 1);
  const x00 = c000 + (c100 - c000) * fx, x10 = c010 + (c110 - c010) * fx;
  const x01 = c001 + (c101 - c001) * fx, x11 = c011 + (c111 - c011) * fx;
  return x00 + (x10 - x00) * fy + ((x01 + (x11 - x01) * fx) - (x00 + (x10 - x00) * fx)) * fz;
}

/** Field gradient (outward normal direction) at a world position, from the grid. */
export function gridGradient(data, grid, x, y, z, out) {
  const e = Math.min(grid.cell[0], grid.cell[1], grid.cell[2]) * 0.9;
  out[0] = sampleGrid(data, grid, x + e, y, z) - sampleGrid(data, grid, x - e, y, z);
  out[1] = sampleGrid(data, grid, x, y + e, z) - sampleGrid(data, grid, x, y - e, z);
  out[2] = sampleGrid(data, grid, x, y, z + e) - sampleGrid(data, grid, x, y, z - e);
  const l = Math.hypot(out[0], out[1], out[2]) || 1;
  out[0] /= l; out[1] /= l; out[2] /= l;
  return out;
}

/**
 * Surface Nets over a sampled field.
 * Returns { positions, normals, indices, cols (RGB per-vertex attribute name
 * prefix), vertexCount, triangleCount } with plain Float32/Uint32 arrays,
 * ready to hand to THREE.BufferGeometry.
 */
export function meshSurfaceNets(data, grid) {
  const [nx, ny, nz] = grid.dims;
  const [ox, oy, oz] = grid.origin;
  const [hx, hy, hz] = grid.cell;
  const cxN = nx - 1, cyN = ny - 1, czN = nz - 1;
  const cellVert = new Int32Array(cxN * cyN * czN).fill(-1);
  const cellIndex = (i, j, k) => i + cxN * (j + cyN * k);
  const nodeIndex = (i, j, k) => i + nx * (j + ny * k);

  const positions = [];
  const normals = [];
  const grad = [0, 0, 0];

  // corner offsets inside a cell
  const CORNERS = [
    [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
    [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
  ];
  // 12 edges as corner pairs
  const EDGES = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];

  for (let k = 0; k < czN; k++) {
    for (let j = 0; j < cyN; j++) {
      for (let i = 0; i < cxN; i++) {
        let mask = 0;
        const vals = new Array(8);
        for (let c = 0; c < 8; c++) {
          const v = data[nodeIndex(i + CORNERS[c][0], j + CORNERS[c][1], k + CORNERS[c][2])];
          vals[c] = v;
          if (v < 0) mask |= (1 << c);
        }
        if (mask === 0 || mask === 255) continue;

        // vertex = average of edge/zero crossings inside this cell
        let px = 0, py = 0, pz = 0, cnt = 0;
        for (const [a, b] of EDGES) {
          const va = vals[a], vb = vals[b];
          if ((va < 0) === (vb < 0)) continue;
          const t = va / (va - vb); // 0 at a, 1 at b
          px += (CORNERS[a][0] + (CORNERS[b][0] - CORNERS[a][0]) * t) * hx;
          py += (CORNERS[a][1] + (CORNERS[b][1] - CORNERS[a][1]) * t) * hy;
          pz += (CORNERS[a][2] + (CORNERS[b][2] - CORNERS[a][2]) * t) * hz;
          cnt++;
        }
        if (!cnt) continue;
        const wx = ox + (i + 0.5) * hx + (px / cnt - hx * 0.5);
        const wy = oy + (j + 0.5) * hy + (py / cnt - hy * 0.5);
        const wz = oz + (k + 0.5) * hz + (pz / cnt - hz * 0.5);
        cellVert[cellIndex(i, j, k)] = positions.length / 3;
        positions.push(wx, wy, wz);
        gridGradient(data, grid, wx, wy, wz, grad);
        normals.push(grad[0], grad[1], grad[2]);
      }
    }
  }

  // Quads: every grid edge whose endpoints have opposite signs is shared by
  // 4 cells; connect their vertices into a quad (2 triangles).
  const indices = [];
  const pushQuad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) indices.push(a, d, c, a, c, b);
    else indices.push(a, b, c, a, c, d);
  };
  const vAt = (i, j, k) => cellVert[cellIndex(i, j, k)];

  // For an edge along axis e with cyclic axes (e,u,v) (u×v=e), the four cells
  // around it in CCW order (u-,v-) (u+,v-) (u+,v+) (u-,v+) give a quad whose
  // normal is +e. The outward normal points from the negative (inside) node
  // to the positive (outside) node, so when the low node is the positive one
  // the quad must be reversed. `flip = (lowNodeValue > 0)` handles both cases.
  // X-edges (vary i), u=Y, v=Z
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const a = data[nodeIndex(i, j, k)], b = data[nodeIndex(i + 1, j, k)];
        if ((a < 0) === (b < 0)) continue;
        pushQuad(vAt(i, j - 1, k - 1), vAt(i, j, k - 1), vAt(i, j, k), vAt(i, j - 1, k), a > 0);
      }
  // Y-edges (vary j), u=Z, v=X
  for (let k = 1; k < nz - 1; k++)
    for (let i = 1; i < nx - 1; i++)
      for (let j = 0; j < ny - 1; j++) {
        const a = data[nodeIndex(i, j, k)], b = data[nodeIndex(i, j + 1, k)];
        if ((a < 0) === (b < 0)) continue;
        pushQuad(vAt(i - 1, j, k - 1), vAt(i - 1, j, k), vAt(i, j, k), vAt(i, j, k - 1), a > 0);
      }
  // Z-edges (vary k), u=X, v=Y
  for (let j = 1; j < ny - 1; j++)
    for (let i = 1; i < nx - 1; i++)
      for (let k = 0; k < nz - 1; k++) {
        const a = data[nodeIndex(i, j, k)], b = data[nodeIndex(i, j, k + 1)];
        if ((a < 0) === (b < 0)) continue;
        pushQuad(vAt(i - 1, j - 1, k), vAt(i, j - 1, k), vAt(i, j, k), vAt(i - 1, j, k), a > 0);
      }

  const posArr = new Float32Array(positions);
  const normArr = new Float32Array(normals);
  let idxArr = new Uint32Array(indices);

  // Auto-orient: compare the first quad's geometric normal with the field
  // gradient normal. If they oppose, flip every triangle — winding-proof.
  if (idxArr.length >= 3 && posArr.length >= 9) {
    const [a, b, c] = [0, 1, 2].map((n) => idxArr[n] * 3);
    const ux = posArr[b] - posArr[a], uy = posArr[b + 1] - posArr[a + 1], uz = posArr[b + 2] - posArr[a + 2];
    const vx = posArr[c] - posArr[a], vy = posArr[c + 1] - posArr[a + 1], vz = posArr[c + 2] - posArr[a + 2];
    const fnx = uy * vz - uz * vy, fny = uz * vx - ux * vz, fnz = ux * vy - uy * vx;
    const dot = fnx * normArr[a] + fny * normArr[a + 1] + fnz * normArr[a + 2];
    if (dot < 0) {
      const flipped = new Uint32Array(idxArr.length);
      for (let t = 0; t < idxArr.length; t += 3) {
        flipped[t] = idxArr[t]; flipped[t + 1] = idxArr[t + 2]; flipped[t + 2] = idxArr[t + 1];
      }
      idxArr = flipped;
    }
  }

  return {
    positions: posArr,
    normals: normArr,
    indices: idxArr,
    vertexCount: posArr.length / 3,
    triangleCount: idxArr.length / 3,
  };
}

/**
 * Baked ambient occlusion from the grid field: march from the surface along
 * the (outward) normal and compare the field with the free-space distance —
 * concave nooks (canyon floor corners, cave mouth, under the arch) darken.
 */
export function bakedAO(data, grid, x, y, z, nx, ny, nz) {
  const steps = [0.7, 1.4, 2.6, 4.2];
  let sum = 0;
  for (const t of steps) {
    const f = sampleGrid(data, grid, x + nx * t, y + ny * t, z + nz * t);
    sum += clamp(f / t, 0, 1);
  }
  const ao = sum / steps.length;           // 1 = fully exposed
  return 0.32 + 0.68 * ao * ao;
}

/**
 * Fill a per-vertex colour attribute.
 * colorFn(x,y,z, nx,ny,nz, ao, out[3]) writes linear RGB 0..1 into out.
 */
export function colorize(mesh, data, grid, colorFn) {
  const n = mesh.vertexCount;
  const colors = new Float32Array(n * 3);
  const out = [0, 0, 0];
  const p = mesh.positions, nor = mesh.normals;
  for (let i = 0; i < n; i++) {
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
    const nx = nor[i * 3], ny = nor[i * 3 + 1], nz = nor[i * 3 + 2];
    const ao = bakedAO(data, grid, x, y, z, nx, ny, nz);
    colorFn(x, y, z, nx, ny, nz, ao, out);
    colors[i * 3] = clamp(out[0] * ao, 0, 1);
    colors[i * 3 + 1] = clamp(out[1] * ao, 0, 1);
    colors[i * 3 + 2] = clamp(out[2] * ao, 0, 1);
  }
  mesh.colors = colors;
  return mesh;
}

/** Export a mesh as Wavefront OBJ (with per-vertex colours appended: v x y z r g b). */
export function meshToOBJ(mesh, name = "sdf_rock") {
  const lines = [`# ${name} — baked from SDF (Frontier SDF Rock System)`, `o ${name}`];
  const p = mesh.positions, n = mesh.normals, c = mesh.colors;
  for (let i = 0; i < mesh.vertexCount; i++) {
    let line = `v ${p[i * 3].toFixed(3)} ${p[i * 3 + 1].toFixed(3)} ${p[i * 3 + 2].toFixed(3)}`;
    if (c) line += ` ${(c[i * 3] * 255) | 0} ${(c[i * 3 + 1] * 255) | 0} ${(c[i * 3 + 2] * 255) | 0}`;
    lines.push(line);
  }
  for (let i = 0; i < mesh.vertexCount; i++)
    lines.push(`vn ${n[i * 3].toFixed(4)} ${n[i * 3 + 1].toFixed(4)} ${n[i * 3 + 2].toFixed(4)}`);
  const idx = mesh.indices;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] + 1, b = idx[t + 1] + 1, d = idx[t + 2] + 1;
    lines.push(`f ${a}//${a} ${b}//${b} ${d}//${d}`);
  }
  return lines.join("\n");
}
