import * as THREE from 'three';
import { emptySample, faceEnvironment } from './environment';
import { hash2, smoothstep } from './noise';
import { ROAD } from './roadLine';
import { roadFar } from './roadMesh';
import type { TerrainField } from './terrainField';

/**
 * The far view's tiles (see FarTerrain): their size (m, a whole number of chunks), grid spacing (m,
 * a multiple of the mesh grid's), and how far below the chunks' ground they sit (m).
 */
export const FAR_TILE = { size: 256, step: 8, sink: 1.5 };

/**
 * What a far tile's mesh is made of, worked out from the terrain field alone, so it can be done off
 * the main thread (see TerrainWorker): its triangles' corners and their colours (xyz and rgb, three
 * corners a triangle, non-indexed so each face has its own colour).
 */
export interface FarTileData {
  tx: number;
  tz: number;
  positions: Float32Array;
  colors: Float32Array;
}

const _env = emptySample();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _ca = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _colour = new THREE.Color();
const _road = new THREE.Color();

/** Works out far tile (tx, tz)'s mesh data (see FarTileData) from the field. */
export function farTileData(field: TerrainField, tx: number, tz: number): FarTileData {
  const { size, step, sink } = FAR_TILE;
  const n = size / step + 1;
  const x0 = tx * size;
  const z0 = tz * size;
  const env = field.environment.grid(x0, z0, n, step);
  const cells = n - 1;
  const positions = new Float32Array(cells * cells * 18);
  const colors = new Float32Array(cells * cells * 18);
  let o = 0;
  const corner = (i: number, j: number, v: THREE.Vector3) => v.set(x0 + i * step, env.heights[j * n + i] - sink, z0 + j * step);
  const face = (ia: number, ja: number, ib: number, jb: number, ic: number, jc: number) => {
    corner(ia, ja, _a);
    corner(ib, jb, _b);
    corner(ic, jc, _c);
    _normal.subVectors(_b, _a).cross(_ca.subVectors(_c, _a)).normalize();
    faceEnvironment(env, ja * n + ia, jb * n + ib, jc * n + ic, _env);
    const mx = (_a.x + _b.x + _c.x) / 3;
    const mz = (_a.z + _b.z + _c.z) / 3;
    field.biome.colour(mx, mz, _normal, _env, _colour);
    // The road runs over a tile's coarse faces: each takes its colour by how near its middle lies.
    const road = (1 - smoothstep(ROAD.half / 2, ROAD.half + step / 2, field.roads.distance(mx, mz))) * (1 - field.roads.over(mx, mz));
    if (road > 0) _colour.lerp(roadFar(field, mx, mz, _road), road);
    for (const v of [_a, _b, _c]) {
      v.toArray(positions, o);
      _colour.toArray(colors, o);
      o += 3;
    }
  };
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      // A random diagonal per cell, like the chunks', so the grid doesn't show; both wind
      // counter-clockwise seen from above.
      if (hash2(tx * cells + i, tz * cells + j, field.seed + 3) < 0.5) {
        face(i, j, i, j + 1, i + 1, j);
        face(i + 1, j, i, j + 1, i + 1, j + 1);
      } else {
        face(i, j, i, j + 1, i + 1, j + 1);
        face(i, j, i + 1, j + 1, i + 1, j);
      }
    }
  }
  return { tx, tz, positions, colors };
}
