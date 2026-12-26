import * as THREE from 'three';
import { frameTimes } from '../frameTimes';
import { replaceOnce as patchOnce } from '../render/shaderPatch';
import { addStormFront } from '../render/stormFront';
import type { FarTileReply } from './chunkData';
import { FAR_TILE, farTileData, type FarTileData } from './farTileData';
import { buildFarTrees, kindOf, type TreeKind } from './props';
import type { TerrainField } from './terrainField';
import { TREE_CELL, type Tree, type TreeLayout } from './trees';

/**
 * The far view: the ground beyond the streamed chunks, out to the fog's end, as coarse tiles (no
 * colliders, no props: see FAR_TILE), coloured like the chunks. It sits FAR_TILE.sink m lower and
 * is cut away wherever a chunk is loaded (a mask of chunks round the player), so the detailed ground
 * always covers it and the step at the chunks' edge is too small to see from there. Feel values.
 */
const FAR = {
  /** Tiles are kept whose middle is within this far (m) of the player: past the fog's end at the corners. */
  radius: 1250,
  /**
   * The trees on a tile come from the tree layout itself (TreeLayout.peek), so they stand exactly
   * where the chunks will put the real ones: ≈9 µs a cell, ≈17 ms a tile, so worked through at most
   * `treeBudget` ms a frame, nearest tile first, checking the clock every `treeSlice` cells.
   */
  treeBudget: 2,
  treeSlice: 32,
};

/** Chunks round the player's chunk the mask covers, each way: the loaded radius plus the unload margin and one spare. */
const MASK_REACH = 7;
const MASK_SIZE = 2 * MASK_REACH + 1;

interface Tile {
  mesh: THREE.Mesh;
  /** Its trees, one instanced mesh per kind; null until worked out (see FAR.treeBudget). */
  trees: THREE.InstancedMesh[] | null;
  /** Rebuild pending: the biomes changed under it. */
  stale: boolean;
}

/** A tile's trees being worked out, a slice of cells a frame. */
interface TreeJob {
  key: string;
  tx: number;
  tz: number;
  /** The next cell to look at, counting row by row over the tile's cells. */
  next: number;
  found: Tree[];
}

/**
 * Where tiles' data is worked out: the terrain worker (see Terrain), which answers through
 * FarTerrain.arrive, or here and now where it can't (ask is false).
 */
export interface FarTileSource {
  /** Asks the worker for tile (tx, tz)'s data; false where there is no worker. */
  ask(tx: number, tz: number): boolean;
  /** How many changes the field has had: data worked out at another version is stale. */
  version(): number;
}

/** Streams the far view's tiles round the player and keeps its chunk mask up to date. */
export class FarTerrain {
  private readonly tiles = new Map<string, Tile>();
  private readonly maskData = new Uint8Array(MASK_SIZE * MASK_SIZE);
  private readonly mask = new THREE.DataTexture(this.maskData, MASK_SIZE, MASK_SIZE, THREE.RedFormat);
  private readonly maskOrigin = new THREE.Vector2();
  private readonly material: THREE.MeshStandardMaterial;
  private readonly treeGeometries = buildFarTrees();
  private job: TreeJob | null = null;
  /** The tile asked of the worker and not yet back (one at a time, so the chunks' asks never wait long behind it). */
  private asked: string | null = null;
  /** Tiles' data back from the worker, waiting to be placed. */
  private readonly arrived: FarTileReply[] = [];

  constructor(
    private readonly field: TerrainField,
    private readonly scene: THREE.Scene,
    private readonly trees: TreeLayout,
    /** Chunk size (m): the mask's cell. */
    private readonly chunk: number,
    private readonly source: FarTileSource,
  ) {
    this.mask.magFilter = THREE.NearestFilter;
    this.mask.minFilter = THREE.NearestFilter;
    this.mask.needsUpdate = true;
    const uniforms = {
      farMask: { value: this.mask },
      farMaskOrigin: { value: this.maskOrigin },
      farMaskSize: { value: MASK_SIZE },
      farChunk: { value: chunk },
    };
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 });
    // Cut away wherever a chunk is loaded (see MASK_REACH): the chunks draw the ground there. A far
    // tree goes as a whole when the chunk its trunk stands in is loaded, as that chunk draws it then.
    // One material for both: three compiles the instanced (trees) and plain (ground) shaders apart.
    this.material.onBeforeCompile = (shader, renderer) => {
      // The haze's shared uniforms come through the prototype's hook (see installFogFade).
      THREE.Material.prototype.onBeforeCompile.call(this.material, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = replaceOnce(
        replaceOnce(shader.vertexShader, 'void main() {', 'varying vec2 vFarWorld;\nvoid main() {'),
        '#include <project_vertex>',
        [
          '#include <project_vertex>',
          '#ifdef USE_INSTANCING',
          '\tvFarWorld = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;',
          '#else',
          '\tvFarWorld = (modelMatrix * vec4(transformed, 1.0)).xz;',
          '#endif',
        ].join('\n'),
      );
      shader.fragmentShader = replaceOnce(
        shader.fragmentShader,
        'void main() {',
        [
          'varying vec2 vFarWorld;',
          'uniform sampler2D farMask;',
          'uniform vec2 farMaskOrigin;',
          'uniform float farMaskSize;',
          'uniform float farChunk;',
          'void main() {',
          '\tvec2 farCell = floor((vFarWorld - farMaskOrigin) / farChunk);',
          '\tif (all(greaterThanEqual(farCell, vec2(0.0))) && all(lessThan(farCell, vec2(farMaskSize))) && texture2D(farMask, (farCell + 0.5) / farMaskSize).r > 0.5) discard;',
        ].join('\n'),
      );
      // A sandstorm's front darkens the ground at its foot (see stormFront), the far trees too.
      addStormFront(shader);
    };
  }

  /**
   * Keeps the tiles round `center` (the player) and the chunk mask current, and drops the tiles out
   * of range. Places the tiles back from the worker and asks it for the nearest missing or stale
   * one. In a frame that's otherwise `idle` (no chunks built), works on the nearest tile's trees
   * (FAR.treeBudget), and without a worker builds that tile here.
   * @param loaded whether chunk (cx, cz) is loaded
   */
  update(center: { x: number; z: number }, loaded: (cx: number, cz: number) => boolean, idle: boolean): void {
    const F = FAR;
    const pcx = Math.floor(center.x / this.chunk);
    const pcz = Math.floor(center.z / this.chunk);
    this.maskOrigin.set((pcx - MASK_REACH) * this.chunk, (pcz - MASK_REACH) * this.chunk);
    let changed = false;
    for (let j = 0; j < MASK_SIZE; j++) {
      for (let i = 0; i < MASK_SIZE; i++) {
        const v = loaded(pcx - MASK_REACH + i, pcz - MASK_REACH + j) ? 255 : 0;
        if (this.maskData[j * MASK_SIZE + i] !== v) {
          this.maskData[j * MASK_SIZE + i] = v;
          changed = true;
        }
      }
    }
    if (changed) this.mask.needsUpdate = true;

    const wanted: [string, number, number, number][] = [];
    const reach = Math.ceil(F.radius / FAR_TILE.size);
    const ptx = Math.floor(center.x / FAR_TILE.size);
    const ptz = Math.floor(center.z / FAR_TILE.size);
    for (let tz = ptz - reach; tz <= ptz + reach; tz++) {
      for (let tx = ptx - reach; tx <= ptx + reach; tx++) {
        const d = Math.hypot((tx + 0.5) * FAR_TILE.size - center.x, (tz + 0.5) * FAR_TILE.size - center.z);
        if (d <= F.radius) wanted.push([`${tx},${tz}`, tx, tz, d]);
      }
    }
    const keep = new Set(wanted.map((w) => w[0]));
    for (const [k, tile] of this.tiles) {
      if (keep.has(k)) continue;
      this.dispose(tile);
      this.tiles.delete(k);
    }
    // A tile wholly under loaded chunks is never seen: skip drawing it.
    const per = FAR_TILE.size / this.chunk;
    for (const [k, tx, tz] of wanted) {
      const tile = this.tiles.get(k);
      if (!tile) continue;
      let covered = true;
      for (let j = 0; j < per && covered; j++) for (let i = 0; i < per && covered; i++) covered = loaded(tx * per + i, tz * per + j);
      tile.mesh.visible = !covered;
      for (const m of tile.trees ?? []) m.visible = !covered;
    }
    for (const { version, data } of this.arrived.splice(0)) {
      const k = `${data.tx},${data.tz}`;
      if (k === this.asked) this.asked = null;
      // Worked out before the field last changed: it's asked for again below, if still wanted.
      if (version === this.source.version() && keep.has(k)) this.place(k, data);
    }
    const next = wanted.filter(([k]) => !this.tiles.has(k) || this.tiles.get(k)!.stale).sort((a, b) => a[3] - b[3])[0];
    if (next && this.asked === null) {
      const [k, tx, tz] = next;
      if (this.source.ask(tx, tz)) this.asked = k;
      else if (idle) this.place(k, farTileData(this.field, tx, tz));
    }
    if (idle) this.workOnTrees(wanted, F.treeBudget);
  }

  /** A tile's data back from the worker (see FarTileSource), placed in the next update. */
  arrive(reply: FarTileReply): void {
    this.arrived.push(reply);
  }

  /** The worker is gone: nothing asked of it will come back, so tiles are worked out here from now on. */
  forgetAsked(): void {
    this.asked = null;
    this.arrived.length = 0;
  }

  /** Builds tile `k` from its data, in place of the one there (so there's never a hole). */
  private place(k: string, data: FarTileData): void {
    frameTimes.note(`distant tile ${k}`);
    const old = this.tiles.get(k);
    if (old) this.dispose(old);
    this.tiles.set(k, { mesh: this.build(data), trees: null, stale: false });
    if (this.job?.key === k) this.job = null;
  }

  /** Works out trees for the nearest tile without them, for up to `ms` ms (see FAR.treeBudget). */
  private workOnTrees(wanted: [string, number, number, number][], ms: number): void {
    const F = FAR;
    if (this.job && !this.tiles.has(this.job.key)) this.job = null;
    if (!this.job) {
      const next = wanted.filter(([k]) => this.tiles.get(k)?.trees === null).sort((a, b) => a[3] - b[3])[0];
      if (!next) return;
      this.job = { key: next[0], tx: next[1], tz: next[2], next: 0, found: [] };
    }
    const job = this.job;
    const x0 = job.tx * FAR_TILE.size;
    const z0 = job.tz * FAR_TILE.size;
    // Cells don't align with tiles (256 / 6): scan one extra and keep the trees standing inside.
    const cx0 = Math.floor(x0 / TREE_CELL);
    const cz0 = Math.floor(z0 / TREE_CELL);
    const across = Math.floor((x0 + FAR_TILE.size) / TREE_CELL) - cx0 + 1;
    const total = across * (Math.floor((z0 + FAR_TILE.size) / TREE_CELL) - cz0 + 1);
    const until = performance.now() + ms;
    while (job.next < total) {
      for (let k = 0; k < F.treeSlice && job.next < total; k++, job.next++) {
        const t = this.trees.peek(cx0 + (job.next % across), cz0 + Math.floor(job.next / across));
        if (t && t.x >= x0 && t.x < x0 + FAR_TILE.size && t.z >= z0 && t.z < z0 + FAR_TILE.size) job.found.push(t);
      }
      if (performance.now() > until) return;
    }
    this.job = null;
    const tile = this.tiles.get(job.key);
    if (!tile) return;
    tile.trees = this.plant(job.found);
    frameTimes.note(`trees on distant tile ${job.key}`);
  }

  /** The far trees for a tile: one instanced mesh per kind, sunk with the far ground. */
  private plant(trees: Tree[]): THREE.InstancedMesh[] {
    const byKind = new Map<TreeKind, Tree[]>();
    for (const t of trees) {
      // A broken cactus's stump is too small to see from this far.
      if (t.cut !== undefined) continue;
      const kind = kindOf(t);
      const list = byKind.get(kind);
      if (list) list.push(t);
      else byKind.set(kind, [t]);
    }
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const m = new THREE.Matrix4();
    const up = new THREE.Vector3(0, 1, 0);
    const meshes: THREE.InstancedMesh[] = [];
    for (const [kind, list] of byKind) {
      const mesh = new THREE.InstancedMesh(this.treeGeometries[kind], this.material, list.length);
      list.forEach((t, i) => mesh.setMatrixAt(i, m.compose(p.set(t.x, t.y - FAR_TILE.sink, t.z), q.setFromAxisAngle(up, t.yaw), s.setScalar(t.scale))));
      mesh.computeBoundingSphere();
      this.scene.add(mesh);
      meshes.push(mesh);
    }
    return meshes;
  }

  /** Marks every tile reaching downhill of `z` for rebuilding (its colours changed: see Terrain.refreshBeyond). */
  refreshBeyond(z: number): void {
    for (const [k, tile] of this.tiles) if (Number(k.split(',')[1]) * FAR_TILE.size < z) tile.stale = true;
  }

  private build(data: FarTileData): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, this.material);
    this.scene.add(mesh);
    return mesh;
  }

  private dispose(tile: Tile): void {
    this.scene.remove(tile.mesh);
    tile.mesh.geometry.dispose();
    for (const m of tile.trees ?? []) {
      this.scene.remove(m);
      m.dispose();
    }
  }
}

function replaceOnce(source: string, find: string, replace: string): string {
  return patchOnce(source, find, replace, 'Far terrain');
}
