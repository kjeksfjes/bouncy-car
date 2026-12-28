import RAPIER from '@dimforge/rapier3d-compat';
import { terrainMeshes } from './hullHooks';
import * as THREE from 'three';
import { emptySample, faceEnvironment } from './environment';
import { CHUNK_RES, CHUNK_SIZE, cellSplit, chunkData, gridCorners, planeHeight, type ChunkData, type FromWorker, type ToWorker } from './chunkData';
import { activeDesertLookName } from '../render/desertLook';
import { FarTerrain } from './farTerrain';
import { hash2 } from './noise';
import { GROUND_ORDER } from '../render/groundOrder';
import { inspectColour, type InspectMode } from './inspect';
import { DetailScatter, type Rock, type RockLayout, type RockShape } from './details';
import { IMPRINT, Imprints, type BedGround, type Imprint } from './imprints';
import { MarkerPoles } from './markerPoles';
import { PropScatter, type ChunkProps } from './props';
import { frameTimes } from '../frameTimes';
import type { Bridges } from './bridges';
import { RoadStrips } from './roadMesh';
import { addSandRipples, rippleFirmness } from '../render/sandRipples';
import type { TerrainField } from './terrainField';
import type { TreeLayout } from './trees';

export { CHUNK_SIZE } from './chunkData';
/** Chunks loaded in each direction around the car; past them the far view (FarTerrain) carries on to the fog's end. */
export const LOAD_RADIUS = 4;

/** A point the terrain must exist around, e.g. the player (full view) or an AI car (physics only). */
export interface StreamCenter {
  position: THREE.Vector3;
  /** In chunks. */
  radius: number;
}

interface Chunk {
  mesh: THREE.Mesh;
  body: RAPIER.RigidBody;
  props: ChunkProps;
}

/**
 * Each chunk's drawn ground hangs a skirt this deep (m) from its rim, facing out, so where it ends
 * the step down to the far view (sunk FAR_TILE.sink m, and coarser, so lower still in places) is
 * closed: no sky shows through it from a raised camera. Only drawn: the colliders have none. Feel value.
 */
const SKIRT = {
  depth: 6,
  /** Points this close (m) to the rim's line are on it. */
  eps: 1e-3,
};

/** Time (ms) a frame to work out the roads ahead (see Roads.prepare). */
const ROAD_BUDGET = 2;

/** Whether points `p` and `q` (in `vertices`) both lie on the same side of chunk (x0, z0)'s rim. */
function onRim(vertices: Float32Array, p: number, q: number, x0: number, z0: number): boolean {
  const on = (a: number, b: number, line: number) => Math.abs(a - line) < SKIRT.eps && Math.abs(b - line) < SKIRT.eps;
  const [px, pz, qx, qz] = [vertices[p * 3], vertices[p * 3 + 2], vertices[q * 3], vertices[q * 3 + 2]];
  return on(px, qx, x0) || on(px, qx, x0 + CHUNK_SIZE) || on(pz, qz, z0) || on(pz, qz, z0 + CHUNK_SIZE);
}

/** Streams terrain chunks (render mesh + trimesh collider + props) around a moving point. */
export class Terrain {
  private readonly chunks = new Map<string, Chunk>();
  /** Loaded chunks whose look is out of date (the biomes changed under them), rebuilt in place. */
  private readonly stale = new Set<string>();
  private readonly material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.95,
  });
  /** The trees on the loaded chunks (the standing cacti among them: see CactusBreaks). */
  readonly props: PropScatter;
  /** The marker poles at the cliff bands' gaps (see MarkerPoles). */
  readonly poles: MarkerPoles;
  /** The roads' asphalt and packed sand (see RoadStrips). */
  private readonly road: RoadStrips;
  /** Boulders, shrubs and grass on the chunks (and the bedded boulders' colliders). */
  readonly details: DetailScatter;
  private inspectMode: InspectMode | null = null;
  /** Hollows left by boulders knocked loose, pressed into the ground of every chunk they reach. */
  private readonly imprints = new Imprints();
  /** The coarse ground beyond the chunks, out to the fog's end. */
  private readonly far: FarTerrain;
  /**
   * Works out chunks' data off the main thread (see TerrainWorker), or null where there are no
   * workers (or it failed): then they're worked out here, as they're built.
   */
  private worker: Worker | null = null;
  /** Chunks asked of the worker and not yet back (by key). */
  private readonly asked = new Set<string>();
  /** Chunks' data back from the worker, waiting to be built. */
  private readonly arrived: Extract<FromWorker, { type: 'chunk' }>[] = [];
  /** How many changes the field has had (see fieldChanged): data worked out before the last is thrown away. */
  private version = 0;

  constructor(
    private readonly field: TerrainField,
    private readonly scene: THREE.Scene,
    private readonly world: RAPIER.World,
    trees: TreeLayout,
    rocks: RockLayout,
    private readonly bridges: Bridges,
  ) {
    addSandRipples(this.material);
    this.props = new PropScatter(trees, world, (x, z) => field.height(x, z));
    this.poles = new MarkerPoles(field);
    this.road = new RoadStrips(field, (x, z) => meshHeight(field, x, z));
    this.details = new DetailScatter(field, trees, rocks, world);
    this.far = new FarTerrain(field, scene, trees, CHUNK_SIZE, {
      ask: (tx, tz) => {
        if (!this.worker) return false;
        this.post({ type: 'tile', tx, tz, version: this.version });
        return true;
      },
      version: () => this.version,
    });
    if (typeof Worker !== 'undefined') {
      const worker = new Worker(new URL('./terrainWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<FromWorker>) => {
        if (e.data.type === 'chunk') this.arrived.push(e.data);
        else this.far.arrive(e.data);
      };
      // Loudly, and the chunks are built here from then on (as without workers), never left unbuilt.
      worker.onerror = (e) => {
        console.error(`Terrain worker failed (${e.message}): building chunks on the main thread`);
        worker.terminate();
        this.worker = null;
        this.asked.clear();
        this.arrived.length = 0;
        this.far.forgetAsked();
      };
      this.worker = worker;
      this.post({ type: 'init', seed: field.seed, preset: field.preset, descentStyle: field.descentStyle, look: activeDesertLookName() });
    }
  }

  private post(message: ToWorker): void {
    this.worker?.postMessage(message);
  }

  /**
   * The field has changed (see ToWorker): passes it on to the worker, whose copy must stay the
   * same, and throws away data worked out before. Call it right after every change to the field
   * that the ground's shape or colours read (the biomes shifting, the sand's colours).
   */
  fieldChanged(change: Exclude<ToWorker, { type: 'init' } | { type: 'chunk' } | { type: 'tile' }>): void {
    this.post(change);
    this.version++;
  }

  /**
   * Keeps chunks loaded within `radius` chunks of each center: builds up to `budget` missing ones
   * a frame (nearest to any center first) and unloads chunks more than radius + 1 from every
   * center. Their data is worked out by the worker (asked a few at a time, built as it comes
   * back), or here and now with `now` (where the ground must be there this frame: a new start).
   */
  update(centers: StreamCenter[], budget: number, now = false): void {
    frameTimes.part('ground');
    const cells = centers.map((c) => ({
      cx: Math.floor(c.position.x / CHUNK_SIZE),
      cz: Math.floor(c.position.z / CHUNK_SIZE),
      radius: c.radius,
    }));

    const missing = new Map<string, [number, number, number]>();
    for (const c of cells) {
      for (let dz = -c.radius; dz <= c.radius; dz++) {
        for (let dx = -c.radius; dx <= c.radius; dx++) {
          const k = key(c.cx + dx, c.cz + dz);
          if (this.chunks.has(k)) continue;
          const dist = dx * dx + dz * dz;
          const prev = missing.get(k);
          if (!prev || dist < prev[2]) missing.set(k, [c.cx + dx, c.cz + dz, dist]);
        }
      }
    }
    const queue = [...missing.values()].sort((a, b) => a[2] - b[2]);
    // Stale chunks, nearest the first center first: the new one is built before the old goes, so
    // there's never a hole in the ground.
    const near = cells[0];
    const order = [...this.stale].sort((a, b) => chunkDistance(a, near) - chunkDistance(b, near));
    const built = now || !this.worker ? this.buildHere(queue, order, budget) : this.buildArrived(queue, order, budget, cells);

    for (const [k, chunk] of this.chunks) {
      const [cx, cz] = k.split(',').map(Number);
      const keep = cells.some((c) => Math.max(Math.abs(cx - c.cx), Math.abs(cz - c.cz)) <= c.radius + 1);
      if (!keep) {
        this.dispose(chunk);
        this.chunks.delete(k);
        this.stale.delete(k);
      }
    }
    // Roads ahead are worked out only in frames the chunks left alone, and the far view built only
    // in those neither used, so they never add up.
    const { x, z } = centers[0].position;
    this.bridges.update(x, z);
    const idle = built === 0 && !this.field.roads.prepare(x, z, ROAD_BUDGET);
    frameTimes.time('distant ground', () => this.far.update(centers[0].position, (cx, cz) => this.chunks.has(key(cx, cz)), idle));
  }

  /** Builds the nearest missing and stale chunks, up to `budget` of each, working their data out here. */
  private buildHere(queue: [number, number, number][], stale: string[], budget: number): number {
    let built = 0;
    for (const [cx, cz] of queue.slice(0, budget)) {
      this.chunks.set(key(cx, cz), this.build(cx, cz));
      built++;
    }
    for (const k of stale.slice(0, budget)) {
      this.stale.delete(k);
      const old = this.chunks.get(k);
      if (!old) continue;
      const [cx, cz] = k.split(',').map(Number);
      this.chunks.set(k, this.build(cx, cz));
      this.dispose(old);
      built++;
    }
    return built;
  }

  /**
   * Builds up to `budget` chunks whose data came back from the worker (if still wanted, and worked
   * out on the field as it is now), then asks it for the nearest missing and stale ones, keeping
   * WORKER_IN_FLIGHT asked.
   */
  private buildArrived(queue: [number, number, number][], stale: string[], budget: number, cells: { cx: number; cz: number; radius: number }[]): number {
    let built = 0;
    while (built < budget && this.arrived.length > 0) {
      const { version, data } = this.arrived.shift()!;
      const k = key(data.cx, data.cz);
      this.asked.delete(k);
      // Worked out before the field last changed: it's asked for again below, if still wanted.
      if (version !== this.version) continue;
      if (import.meta.env.DEV) this.checkAgainstField(data);
      const old = this.chunks.get(k);
      if (old) {
        if (!this.stale.delete(k)) continue;
        this.chunks.set(k, this.build(data.cx, data.cz, data));
        this.dispose(old);
      } else {
        if (!cells.some((c) => Math.max(Math.abs(data.cx - c.cx), Math.abs(data.cz - c.cz)) <= c.radius)) continue;
        this.chunks.set(k, this.build(data.cx, data.cz, data));
      }
      built++;
    }
    const ask = (cx: number, cz: number) => {
      this.asked.add(key(cx, cz));
      this.post({ type: 'chunk', cx, cz, version: this.version });
    };
    for (const [cx, cz] of queue) {
      if (this.asked.size >= WORKER_IN_FLIGHT) break;
      if (!this.asked.has(key(cx, cz))) ask(cx, cz);
    }
    for (const k of stale) {
      if (this.asked.size >= WORKER_IN_FLIGHT) break;
      if (this.asked.has(k)) continue;
      const [cx, cz] = k.split(',').map(Number);
      ask(cx, cz);
    }
    return built;
  }

  /**
   * Dev: whether the worker's field is still the main thread's (see fieldChanged): a chunk's
   * height at its middle and its first triangle's colour, worked out again here.
   */
  private checkAgainstField(data: ChunkData): void {
    const n = CHUNK_RES + 1;
    const step = CHUNK_SIZE / CHUNK_RES;
    const x0 = data.cx * CHUNK_SIZE;
    const z0 = data.cz * CHUNK_SIZE;
    const mid = (n * n) >> 1;
    const height = this.field.height(x0 + (mid % n) * step, z0 + Math.floor(mid / n) * step);
    const [ia, ib, ic] = gridCorners(data.splits, 0);
    const at = (k: number) => new THREE.Vector3(x0 + (k % n) * step, data.env.heights[k], z0 + Math.floor(k / n) * step);
    const a = at(ia);
    const b = at(ib);
    const c = at(ic);
    const normal = new THREE.Vector3().subVectors(b, a).cross(c.clone().sub(a)).normalize();
    const colour = this.field.biome.colour((a.x + b.x + c.x) / 3, (a.z + b.z + c.z) / 3, normal, faceEnvironment(data.env, ia, ib, ic, _env), new THREE.Color());
    const jitter = 1 + (hash2(0, data.cx * 7919 + data.cz, this.field.seed + 7) - 0.5) * 0.06;
    colour.multiplyScalar(jitter);
    const off = Math.abs(colour.r - data.ground[0]) + Math.abs(colour.g - data.ground[1]) + Math.abs(colour.b - data.ground[2]);
    if (Math.abs(height - data.env.heights[mid]) > 0.01 || off > 1e-3) {
      console.error(`Terrain worker's field differs from the main thread's at chunk ${data.cx},${data.cz} (a change not passed on? see Terrain.fieldChanged)`);
    }
  }

  /** Marks every loaded chunk reaching downhill of `z` for rebuilding (its colours and trees changed). */
  refreshBeyond(z: number): void {
    for (const k of this.chunks.keys()) {
      const cz = Number(k.split(',')[1]);
      if (cz * CHUNK_SIZE < z) this.stale.add(k);
    }
    this.far.refreshBeyond(z);
  }

  /** The loaded chunks, as chunk coordinates (CHUNK_SIZE m a side). */
  *loadedChunks(): Iterable<[number, number]> {
    for (const k of this.chunks.keys()) yield k.split(',').map(Number) as [number, number];
  }

  /** Dev: colours the ground by what shapes it (see InspectMode), or by its cover again with null. */
  set inspect(mode: InspectMode | null) {
    this.inspectMode = mode;
    for (const k of this.chunks.keys()) this.stale.add(k);
  }

  /**
   * Presses the hollow a boulder leaves into the ground where it lay bedded (looks and collider),
   * rebuilding the loaded chunks it reaches right away (≈7 ms each), so the loose boulder never
   * meets the old ground. Their bedded boulders get new colliders: call it between physics steps,
   * never while holding one of them.
   */
  imprint(rock: Rock, shape: RockShape, ground: BedGround): void {
    const m = this.imprints.add(rock, shape, ground, (x, z) => meshHeight(this.field, x, z));
    for (let cz = Math.floor((rock.z - m.reach) / CHUNK_SIZE); cz <= Math.floor((rock.z + m.reach) / CHUNK_SIZE); cz++) {
      for (let cx = Math.floor((rock.x - m.reach) / CHUNK_SIZE); cx <= Math.floor((rock.x + m.reach) / CHUNK_SIZE); cx++) {
        const k = key(cx, cz);
        const old = this.chunks.get(k);
        if (!old) continue;
        this.chunks.set(k, this.build(cx, cz));
        this.dispose(old);
        this.stale.delete(k);
      }
    }
  }

  /** Builds the loaded chunk under (x, z) afresh (a tree there changed: see TreeLayout.fell). */
  rebuildAt(x: number, z: number): void {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    const k = key(cx, cz);
    const old = this.chunks.get(k);
    if (!old) return;
    this.chunks.set(k, this.build(cx, cz));
    this.dispose(old);
    this.stale.delete(k);
  }

  /** The drawn ground's height at (x, z), imprints and a road's surface included (see meshHeight), or a bridge's deck over it, for things laid on it. */
  surfaceHeight(x: number, z: number): number {
    const deck = this.field.roads.deck(x, z);
    const lift = this.road.lift(x, z);
    if (!Number.isNaN(deck)) return deck + lift;
    let h = meshHeight(this.field, x, z) + lift;
    for (const m of this.imprints.within(x, z, 0)) h += m.offset(x, z);
    return h;
  }

  /** The chunk's grid cells (by j × CHUNK_RES + i) that imprints reach into, with those imprints. */
  private imprintCells(x0: number, z0: number, step: number): Map<number, Imprint[]> {
    const cells = new Map<number, Imprint[]>();
    for (const m of this.imprints.within(x0, z0, CHUNK_SIZE)) {
      const { x, z } = m.rock;
      const i0 = Math.max(0, Math.floor((x - m.reach - x0) / step));
      const i1 = Math.min(CHUNK_RES - 1, Math.floor((x + m.reach - x0) / step));
      const j0 = Math.max(0, Math.floor((z - m.reach - z0) / step));
      const j1 = Math.min(CHUNK_RES - 1, Math.floor((z + m.reach - z0) / step));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const list = cells.get(j * CHUNK_RES + i);
          if (list) list.push(m);
          else cells.set(j * CHUNK_RES + i, [m]);
        }
      }
    }
    return cells;
  }

  /** Whether ground (with colliders) currently exists at (x, z). */
  isLoadedAt(x: number, z: number): boolean {
    return this.chunks.has(key(Math.floor(x / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE)));
  }

  /**
   * Builds chunk (cx, cz) into the scene and the physics world: from its data (see ChunkData),
   * worked out off the main thread, or here and now without.
   */
  private build(cx: number, cz: number, data?: ChunkData): Chunk {
    frameTimes.note(`ground chunk ${cx},${cz}${data ? '' : ', worked out here'}`);
    return frameTimes.time('ground chunks', () => this.buildFrom(cx, cz, data ?? chunkData(this.field, cx, cz)));
  }

  private buildFrom(cx: number, cz: number, data: ChunkData): Chunk {
    const n = CHUNK_RES + 1;
    const step = CHUNK_SIZE / CHUNK_RES;
    const x0 = cx * CHUNK_SIZE;
    const z0 = cz * CHUNK_SIZE;
    const env = data.env;
    const verts = new Float32Array(n * n * 3);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const o = (j * n + i) * 3;
        verts[o] = x0 + i * step;
        verts[o + 1] = env.heights[j * n + i];
        verts[o + 2] = z0 + j * step;
      }
    }

    // Same triangulation for physics (indexed) and render (non-indexed, one colour per face).
    // Cells a boulder's imprint reaches into are split finer (see addImprintCell); every face
    // remembers the grid triangle it lies in (`coarse`), which sets its colour.
    const cells = this.imprintCells(x0, z0, step);
    const points: number[] = Array.from(verts);
    const offsets: number[] = new Array(n * n).fill(0);
    /** How far inside a hollow's rim each point lies (m; negative outside: see Imprint.rimSide). */
    const rims: number[] = new Array(n * n).fill(-1);
    const faces: number[] = [];
    const coarse: number[] = [];
    /** Finer faces in a cell with a hollow in rock. */
    /** Faces in a hollow that keep the ground's own colour, darker deeper (rock and sand; soil elsewhere). */
    const ownColour = new Set<number>();
    /** The imprints over each finer face (by face index), for colouring it by its centre. */
    const faceImprints = new Map<number, readonly Imprint[]>();
    const splits = data.splits;
    for (let j = 0; j < CHUNK_RES; j++) {
      for (let i = 0; i < CHUNK_RES; i++) {
        const a = j * n + i; // (x0, z0)
        const b = (j + 1) * n + i; // (x0, z1)
        const c = j * n + i + 1; // (x1, z0)
        const d = (j + 1) * n + i + 1; // (x1, z1)
        const t = (j * CHUNK_RES + i) * 2;
        // Both windings are counter-clockwise seen from above, so normals point up.
        const bc = splits[j * CHUNK_RES + i] === 1;
        const imprints = cells.get(j * CHUNK_RES + i);
        if (imprints) {
          const first = faces.length / 3;
          addImprintCell(imprints, bc, [a, b, c, d], t, x0 + i * step, z0 + j * step, step, env.heights, points, offsets, rims, faces, coarse);
          // Hollows in rock or sand keep their own colour (see IMPRINT.rockShade).
          if (imprints.some((m) => m.ground === 'rock' || m.ground === 'sand')) for (let k = first; k < faces.length / 3; k++) ownColour.add(k);
          for (let k = first; k < faces.length / 3; k++) faceImprints.set(k, imprints);
        } else if (bc) {
          faces.push(a, b, c, c, b, d);
          coarse.push(t, t + 1);
        } else {
          faces.push(a, b, d, a, d, c);
          coarse.push(t, t + 1);
        }
      }
    }

    const indices = new Uint32Array(faces);
    const vertices = new Float32Array(points);
    const positions = new Float32Array(indices.length * 3);
    const colors = new Float32Array(indices.length * 3);
    const ripples = new Float32Array(indices.length);
    const sastrugis = new Float32Array(indices.length);
    const sands = new Float32Array(indices.length);
    const va = new THREE.Vector3();
    const vb = new THREE.Vector3();
    const vc = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const col = new THREE.Color();
    const ground = new THREE.Color();
    let groundOf = -1;
    let ripple = 0;
    let sastrugi = 0;
    // How much of the ripples each vertex keeps for the sand's softness there (NaN: not yet known),
    // per vertex so the ripples fade smoothly across faces.
    // The grid points' come with the data; the finer points round a hollow are worked out here.
    const firmness = new Float32Array(vertices.length / 3).fill(NaN);
    /** The faces' edges on the chunk's rim: their two points and the face's first vertex (p, q, f), for the skirt. */
    const skirt: number[] = [];
    firmness.set(data.firmness);
    const firmAt = (i: number) => {
      if (Number.isNaN(firmness[i])) firmness[i] = rippleFirmness(this.field.sandSoftness(vertices[i * 3], vertices[i * 3 + 2]));
      return firmness[i];
    };
    for (let f = 0; f < indices.length; f += 3) {
      const t = coarse[f / 3];
      // The grid triangle's own look (its middle, its slope), shared by the finer faces inside it.
      if (t !== groundOf) {
        groundOf = t;
        if (this.inspectMode) {
          const [ia, ib, ic] = gridCorners(splits, t);
          va.fromArray(verts, ia * 3);
          vb.fromArray(verts, ib * 3);
          vc.fromArray(verts, ic * 3);
          normal.subVectors(vb, va).cross(vc.clone().sub(va)).normalize();
          faceEnvironment(env, ia, ib, ic, _env);
          inspectColour(this.field, this.inspectMode, va, vb, vc, normal, _env, ground);
          ripple = 0;
          sastrugi = 0;
        } else {
          // Its colour and ripples, from the data (see chunkData).
          ground.fromArray(data.ground, t * 3);
          ripple = data.ripple[t];
          sastrugi = data.sastrugi[t];
        }
      }
      col.copy(ground);
      // Imprints: bare soil in the hollow (darker deeper), or darker rock in rock. A face is in the
      // hollow by its corners lying inside the rim, and shaded by their depth; faces the rim ran
      // through were cut along it (see rimCutter), so they lie wholly on one side of it.
      const over = faceImprints.get(f / 3);
      let moved = 0;
      let hollow = false;
      if (over) {
        moved = (offsets[indices[f]] + offsets[indices[f + 1]] + offsets[indices[f + 2]]) / 3;
        hollow = rims[indices[f]] + rims[indices[f + 1]] + rims[indices[f + 2]] > 0;
      }
      if (hollow && ownColour.has(f / 3)) {
        col.multiplyScalar(IMPRINT.rockShade + (IMPRINT.rockDeep - IMPRINT.rockShade) * Math.min(1, -moved / 0.25));
      } else if (hollow) {
        col.copy(IMPRINT.soil).lerp(IMPRINT.soilDark, Math.min(1, -moved / 0.25));
      }

      va.fromArray(vertices, indices[f] * 3);
      vb.fromArray(vertices, indices[f + 1] * 3);
      vc.fromArray(vertices, indices[f + 2] * 3);
      va.toArray(positions, f * 3);
      vb.toArray(positions, f * 3 + 3);
      vc.toArray(positions, f * 3 + 6);
      for (let k = 0; k < 3; k++) col.toArray(colors, (f + k) * 3);
      // How much of it is sand, firm or loose (for the sandstorm's streamers, see sandStreamers).
      sands[f] = sands[f + 1] = sands[f + 2] = Math.max(0, ripple);
      // A hollow's sides have no ripples.
      if (hollow || ripple <= 0) ripples[f] = ripples[f + 1] = ripples[f + 2] = 0;
      else for (let k = 0; k < 3; k++) ripples[f + k] = ripple * firmAt(indices[f + k]);
      // Nor sastrugi: the car has broken the crust there.
      sastrugis[f] = sastrugis[f + 1] = sastrugis[f + 2] = hollow ? 0 : sastrugi;
      // A skirt down from each of its edges on the chunk's rim (see SKIRT), in its colour.
      for (let k = 0; k < 3; k++) {
        const p = indices[f + k];
        const q = indices[f + ((k + 1) % 3)];
        if (onRim(vertices, p, q, x0, z0)) skirt.push(p, q, f);
      }
    }

    // Each rim edge p→q (counter-clockwise round its face, so the chunk lies to its left seen from
    // above) gets two triangles hanging SKIRT.depth m below it, facing out.
    const skirtVerts = (skirt.length / 3) * 6;
    const all = indices.length + skirtVerts;
    const grow = (a: Float32Array, size: number) => {
      const out = new Float32Array(all * size);
      out.set(a);
      return out;
    };
    const allPositions = grow(positions, 3);
    const allColors = grow(colors, 3);
    for (let e = 0, v = indices.length; e < skirt.length; e += 3, v += 6) {
      const [p, q, f] = [skirt[e], skirt[e + 1], skirt[e + 2]];
      va.fromArray(vertices, p * 3);
      vb.fromArray(vertices, q * 3);
      const down = SKIRT.depth;
      // (p, p↓, q) and (q, p↓, q↓).
      const corners = [va.x, va.y, va.z, va.x, va.y - down, va.z, vb.x, vb.y, vb.z, vb.x, vb.y, vb.z, va.x, va.y - down, va.z, vb.x, vb.y - down, vb.z];
      allPositions.set(corners, v * 3);
      for (let k = 0; k < 6; k++) allColors.copyWithin((v + k) * 3, f * 3, f * 3 + 3);
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(allPositions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(allColors, 3));
    geometry.setAttribute('ripple', new THREE.BufferAttribute(grow(ripples, 1), 1));
    geometry.setAttribute('sastrugi', new THREE.BufferAttribute(grow(sastrugis, 1), 1));
    geometry.setAttribute('sand', new THREE.BufferAttribute(grow(sands, 1), 1));
    geometry.computeVertexNormals();
    // The skirt is lit as the ground it hangs from, so it reads as more of it, not as a wall.
    const normals = geometry.getAttribute('normal') as THREE.BufferAttribute;
    for (let e = 0, v = indices.length; e < skirt.length; e += 3, v += 6) {
      const f = skirt[e + 2];
      for (let k = 0; k < 6; k++) normals.setXYZ(v + k, normals.getX(f), normals.getY(f), normals.getZ(f));
    }
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.renderOrder = GROUND_ORDER;
    this.scene.add(mesh);

    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.trimesh(vertices, indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(0.6),
      body,
    );
    // The first collider on the chunk's body: dispose takes it off the list by that.
    terrainMeshes.add(collider.handle);

    const trees = this.props.populate(x0, z0, CHUNK_SIZE, env, body);
    const details = this.details.populate(x0, z0, CHUNK_SIZE, step, env, body);
    const poles = this.poles.populate(x0, z0, CHUNK_SIZE);
    const road = this.road.populate(x0, z0, CHUNK_SIZE, env, splits);
    const letGo = this.bridges.hold(x0, z0, CHUNK_SIZE);
    const props: ChunkProps = {
      objects: [...trees.objects, ...details.objects, ...poles.objects, ...road.objects],
      dispose: () => {
        trees.dispose();
        details.dispose();
        poles.dispose();
        road.dispose();
        letGo();
      },
    };
    props.objects.forEach((o) => this.scene.add(o));

    return { mesh, body, props };
  }

  private dispose(chunk: Chunk): void {
    frameTimes.note('ground chunk removed');
    this.scene.remove(chunk.mesh);
    chunk.mesh.geometry.dispose();
    chunk.props.objects.forEach((o) => this.scene.remove(o));
    chunk.props.dispose();
    terrainMeshes.delete(chunk.body.collider(0).handle);
    this.world.removeRigidBody(chunk.body);
  }
}

const _env = emptySample();
/** Chunks asked of the terrain worker at a time: a little ahead of what's built, nearest first. */
const WORKER_IN_FLIGHT = 2;


/** Chessboard distance (in chunks) from a chunk key to a cell, or 0 without one. */
function chunkDistance(k: string, cell: { cx: number; cz: number } | undefined): number {
  if (!cell) return 0;
  const [cx, cz] = k.split(',').map(Number);
  return Math.max(Math.abs(cx - cell.cx), Math.abs(cz - cell.cz));
}

function key(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

/**
 * The height of the drawn ground mesh at (x, z): the terrain's triangles between the 2 m grid
 * points, with the same diagonals as Terrain.build, rather than the analytic height in between.
 * For things laid flat on the ground that mustn't sink into a face or float over it.
 */
export function meshHeight(field: TerrainField, x: number, z: number): number {
  const step = CHUNK_SIZE / CHUNK_RES;
  const gi = Math.floor(x / step);
  const gj = Math.floor(z / step);
  const tx = x / step - gi;
  const tz = z / step - gj;
  const a = field.height(gi * step, gj * step);
  const b = field.height(gi * step, (gj + 1) * step);
  const c = field.height((gi + 1) * step, gj * step);
  const d = field.height((gi + 1) * step, (gj + 1) * step);
  return planeHeight(cellSplit(field, gi, gj, a, b, c, d), a, b, c, d, tx, tz);
}

/**
 * The drawn ground triangle at (x, z) (see meshHeight): its `middle` and `normal`, which its colour
 * comes from (see chunkData), so what lies on it can go by the ground it shows.
 */
export function meshFace(field: TerrainField, x: number, z: number, middle: THREE.Vector3, normal: THREE.Vector3): void {
  const step = CHUNK_SIZE / CHUNK_RES;
  const gi = Math.floor(x / step);
  const gj = Math.floor(z / step);
  const tx = x / step - gi;
  const tz = z / step - gj;
  const a = field.height(gi * step, gj * step);
  const b = field.height(gi * step, (gj + 1) * step);
  const c = field.height((gi + 1) * step, gj * step);
  const d = field.height((gi + 1) * step, (gj + 1) * step);
  const bc = cellSplit(field, gi, gj, a, b, c, d);
  // The middle, in cells from the corner a: a third of its corners' sum. And its rise per cell.
  const first = bc ? tx + tz <= 1 : tz >= tx;
  const mx = (first ? 1 : 2) / 3;
  const mz = (first === bc ? 1 : 2) / 3;
  const riseX = first === bc ? c - a : d - b;
  const riseZ = first ? b - a : d - c;
  middle.set((gi + mx) * step, planeHeight(bc, a, b, c, d, mx, mz), (gj + mz) * step);
  normal.set(-riseX, step, -riseZ).normalize();
}

/**
 * One grid cell rebuilt finer (IMPRINT.subdivisions per side) with the imprints pressed into it.
 * The finer faces split the same way as the cell, so away from the imprints they lie exactly on
 * its two triangles, and its edges stay on the neighbours' (the imprints don't reach them: see
 * Terrain.imprintCells). Appends the vertices to `points` (with how far each was moved to
 * `offsets`), the faces to `faces`, and for each face the grid triangle it lies in (t or t + 1)
 * to `coarse`.
 */
function addImprintCell(
  imprints: readonly Imprint[],
  bc: boolean,
  [a, b, c, d]: readonly [number, number, number, number],
  t: number,
  cellX: number,
  cellZ: number,
  step: number,
  heights: Float32Array,
  points: number[],
  offsets: number[],
  rims: number[],
  faces: number[],
  coarse: number[],
): void {
  const N = IMPRINT.subdivisions;
  const base = points.length / 3;
  for (let sj = 0; sj <= N; sj++) {
    for (let si = 0; si <= N; si++) {
      const x = cellX + (si / N) * step;
      const z = cellZ + (sj / N) * step;
      const ground = planeHeight(bc, heights[a], heights[b], heights[c], heights[d], si / N, sj / N);
      let moved = 0;
      let rim = -Infinity;
      for (const m of imprints) {
        moved += m.offset(x, z);
        rim = Math.max(rim, m.rimSide(x, z));
      }
      points.push(x, ground + moved, z);
      offsets.push(moved);
      rims.push(rim);
    }
  }
  const at = (si: number, sj: number) => base + sj * (N + 1) + si;
  // Which of the cell's triangles a finer face lies in, from its middle (tx, tz in sub-cells, × 3).
  const side = (tx3: number, tz3: number) => {
    const tx = tx3 / (3 * N);
    const tz = tz3 / (3 * N);
    return (bc ? tx + tz <= 1 : tz >= tx) ? t : t + 1;
  };
  const cut = rimCutter(points, offsets, rims);
  for (let sj = 0; sj < N; sj++) {
    for (let si = 0; si < N; si++) {
      const A = at(si, sj);
      const B = at(si, sj + 1);
      const C = at(si + 1, sj);
      const D = at(si + 1, sj + 1);
      if (bc) {
        cut(A, B, C, side(3 * si + 1, 3 * sj + 1), faces, coarse);
        cut(C, B, D, side(3 * si + 2, 3 * sj + 2), faces, coarse);
      } else {
        cut(A, B, D, side(3 * si + 1, 3 * sj + 2), faces, coarse);
        cut(A, D, C, side(3 * si + 2, 3 * sj + 1), faces, coarse);
      }
    }
  }
}

/**
 * Adds faces to a cell's mesh, cutting each that a hollow's rim (see Imprint.rimSide) runs through
 * along it: the rim then follows the boulder's outline, not the grid. The point where the rim
 * crosses a side is found along it from its ends' distances inside, so the face on the side's other
 * side (in this cell or the next) cuts it at the same point and they still meet. It lies on the
 * ground as it was (the rim is where the hollow starts).
 */
function rimCutter(points: number[], offsets: number[], rims: number[]) {
  const crossings = new Map<number, number>();
  const crossing = (p: number, q: number): number => {
    const key = p < q ? p * 1e7 + q : q * 1e7 + p;
    const known = crossings.get(key);
    if (known !== undefined) return known;
    const s = rims[p] / (rims[p] - rims[q]);
    const v = points.length / 3;
    const lerp = (k: number) => points[p * 3 + k] + (points[q * 3 + k] - points[p * 3 + k]) * s;
    const groundY = points[p * 3 + 1] - offsets[p] + (points[q * 3 + 1] - offsets[q] - points[p * 3 + 1] + offsets[p]) * s;
    points.push(lerp(0), groundY, lerp(2));
    offsets.push(0);
    rims.push(0);
    crossings.set(key, v);
    return v;
  };
  return (p: number, q: number, r: number, side: number, faces: number[], coarse: number[]): void => {
    const ins = [p, q, r].map((v) => rims[v] > 0);
    const count = ins.filter(Boolean).length;
    if (count === 0 || count === 3) {
      faces.push(p, q, r);
      coarse.push(side);
      return;
    }
    // The corner on its own side of the rim first, keeping the winding.
    const lone = ins.findIndex((v) => v === (count === 1));
    const [u, v, w] = lone === 0 ? [p, q, r] : lone === 1 ? [q, r, p] : [r, p, q];
    const uv = crossing(u, v);
    const uw = crossing(u, w);
    faces.push(u, uv, uw, uv, v, w, uv, w, uw);
    coarse.push(side, side, side);
  };
}
