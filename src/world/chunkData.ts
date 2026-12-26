import * as THREE from 'three';
import { faceEnvironment, emptySample, GRID_STEP, type EnvGrid } from './environment';
import { hash2 } from './noise';
import { rippleFirmness } from '../render/sandRipples';
import type { DesertLookName } from '../render/desertLook';
import type { DescentStyle } from './descents';
import type { FarTileData } from './farTileData';
import type { TerrainPreset } from './features';
import type { TerrainField } from './terrainField';

export const CHUNK_SIZE = 64;
/** Cells per side of a chunk. */
export const CHUNK_RES = CHUNK_SIZE / GRID_STEP;

/**
 * What a terrain chunk's build works out from the terrain field alone (no scene, no physics, no
 * imprints): the dear part of a build, so it can be done off the main thread (see TerrainWorker)
 * and the chunk only assembled on it (see Terrain.build). Plain typed arrays, handed across whole.
 */
export interface ChunkData {
  cx: number;
  cz: number;
  /** The heights and the ground's environment on the chunk's grid (see Environment.grid). */
  env: EnvGrid;
  /** Each cell's diagonal (by j × CHUNK_RES + i): 1 from b (x0, z1) to c (x1, z0), else a to d (see cellSplit). */
  splits: Uint8Array;
  /** Each grid triangle's ground colour (rgb, by triangle: cell × 2, + 1 for its second). */
  ground: Float32Array;
  /** Each grid triangle's sand ripples (see Biome.ripples). */
  ripple: Float32Array;
  /** Each grid triangle's sastrugi (see TerrainField.sastrugi). */
  sastrugi: Float32Array;
  /** How much of the ripples each grid point keeps for the sand's softness (see rippleFirmness); NaN where no rippled triangle needs it. */
  firmness: Float32Array;
}

/**
 * What the main thread tells the terrain worker (see TerrainWorker): how to build its own copy of
 * the terrain field, every change made to the field since (it must stay the same as the main
 * thread's), and which chunks and far tiles (see FarTerrain) to work out. `version` counts the
 * changes: a chunk's or tile's data comes back with the version it was worked out at.
 */
export type ToWorker =
  | { type: 'init'; seed: number; preset: TerrainPreset; descentStyle: DescentStyle; look: DesertLookName }
  | { type: 'shift'; from: number; amount: number; ramp: number }
  | { type: 'look'; look: DesertLookName }
  | { type: 'chunk'; cx: number; cz: number; version: number }
  | { type: 'tile'; tx: number; tz: number; version: number };

export type FromWorker = { type: 'chunk'; version: number; data: ChunkData } | FarTileReply;

export type FarTileReply = { type: 'tile'; version: number; data: FarTileData };

/** The buffers of a chunk's data, to hand across to or from a worker without copying. */
export function chunkBuffers(d: ChunkData): ArrayBuffer[] {
  const e = d.env;
  return [e.heights, e.slope, e.curvature, e.moisture, e.exposure, e.elevation, e.cliff, e.knoll, e.floor, d.splits, d.ground, d.ripple, d.sastrugi, d.firmness].map(
    (a) => a.buffer as ArrayBuffer,
  );
}

const _env = emptySample();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _n = new THREE.Vector3();
const _colour = new THREE.Color();

/** Works out a chunk's data (see ChunkData) from the field. */
export function chunkData(field: TerrainField, cx: number, cz: number): ChunkData {
  const n = CHUNK_RES + 1;
  const step = GRID_STEP;
  const x0 = cx * CHUNK_SIZE;
  const z0 = cz * CHUNK_SIZE;
  // Heights and the ground's environment in one pass (see Environment.grid).
  const env = field.environment.grid(x0, z0, n, step);
  const h = env.heights;
  const splits = new Uint8Array(CHUNK_RES * CHUNK_RES);
  for (let j = 0; j < CHUNK_RES; j++) {
    for (let i = 0; i < CHUNK_RES; i++) {
      const a = j * n + i;
      const b = (j + 1) * n + i;
      const c = a + 1;
      const d = b + 1;
      splits[j * CHUNK_RES + i] = cellSplit(field, cx * CHUNK_RES + i, cz * CHUNK_RES + j, h[a], h[b], h[c], h[d]) ? 1 : 0;
    }
  }
  // Each grid triangle's look: coloured by the ground at its middle (snow, thaw patches, grass,
  // sand, rock) and its slope, a little jittered so the faces don't read as one flat sheet.
  const triangles = CHUNK_RES * CHUNK_RES * 2;
  const ground = new Float32Array(triangles * 3);
  const ripple = new Float32Array(triangles);
  const sastrugi = new Float32Array(triangles);
  const firmness = new Float32Array(n * n).fill(NaN);
  const point = (k: number, out: THREE.Vector3) => out.set(x0 + (k % n) * step, h[k], z0 + Math.floor(k / n) * step);
  for (let t = 0; t < triangles; t++) {
    const [ia, ib, ic] = gridCorners(splits, t);
    point(ia, _a);
    point(ib, _b);
    point(ic, _c);
    _n.subVectors(_b, _a).cross(_c.clone().sub(_a)).normalize();
    faceEnvironment(env, ia, ib, ic, _env);
    const mx = (_a.x + _b.x + _c.x) / 3;
    const mz = (_a.z + _b.z + _c.z) / 3;
    field.biome.colour(mx, mz, _n, _env, _colour);
    const jitter = 1 + (hash2(t * 3, cx * 7919 + cz, field.seed + 7) - 0.5) * 0.06;
    _colour.multiplyScalar(jitter);
    _colour.toArray(ground, t * 3);
    const r = field.biome.ripples(mx, mz, _n, _env);
    ripple[t] = r;
    if (r <= 0) sastrugi[t] = field.sastrugi(mx, mz, _n, _env);
    if (r > 0) {
      for (const k of [ia, ib, ic]) {
        if (Number.isNaN(firmness[k])) firmness[k] = rippleFirmness(field.sandSoftness(x0 + (k % n) * step, z0 + Math.floor(k / n) * step));
      }
    }
  }
  return { cx, cz, env, splits, ground, ripple, sastrugi, firmness };
}

/** A grid triangle's corners (grid point indices, counter-clockwise from above): triangle t is cell t >> 1's first or second. */
export function gridCorners(splits: Uint8Array, t: number): [number, number, number] {
  const n = CHUNK_RES + 1;
  const cell = t >> 1;
  const i = cell % CHUNK_RES;
  const j = (cell - i) / CHUNK_RES;
  const a = j * n + i;
  const b = (j + 1) * n + i;
  const c = a + 1;
  const d = b + 1;
  const first = (t & 1) === 0;
  return splits[cell] ? (first ? [a, b, c] : [c, b, d]) : first ? [a, b, d] : [a, d, c];
}

/**
 * Whether the mesh cell at grid (gi, gj) is split from (x0, z1) to (x1, z0), else from (x0, z0) to
 * (x1, z1), given its corner heights a (x0, z0), b (x0, z1), c (x1, z0), d (x1, z1). A random
 * diagonal breaks up the grid for a more organic low-poly look; where dunes grow, the diagonal
 * that better fits the ground (its middle closer to the true height at the cell's middle), so the
 * triangles' edges follow the dunes' sharp crests instead of chopping them into steps.
 */
export function cellSplit(field: TerrainField, gi: number, gj: number, a: number, b: number, c: number, d: number): boolean {
  const step = GRID_STEP;
  const z = (gj + 0.5) * step;
  if (field.dunes.share(z) <= 0) return hash2(gi, gj, field.seed) < 0.5;
  const middle = field.height((gi + 0.5) * step, z);
  return Math.abs((b + c) / 2 - middle) < Math.abs((a + d) / 2 - middle);
}

/** The height at (tx, tz) (0..1) in a mesh cell with corners a (0, 0), b (0, 1), c (1, 0) and d (1, 1), split from b to c (`bc`) or from a to d. */
export function planeHeight(bc: boolean, a: number, b: number, c: number, d: number, tx: number, tz: number): number {
  if (bc) return tx + tz <= 1 ? a + (c - a) * tx + (b - a) * tz : d + (b - d) * (1 - tx) + (c - d) * (1 - tz);
  return tz >= tx ? a + (d - b) * tx + (b - a) * tz : a + (c - a) * tx + (d - c) * tz;
}
