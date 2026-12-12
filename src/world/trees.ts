import * as THREE from 'three';
import type { Stand } from './biome';
import { FOOTPRINT } from '../vehicle/clearPose';
import { emptySample, type EnvGrid } from './environment';
import { CACTUS_PLANS, cactusReach, pickCactusShape, type TrunkBreak } from './cactus';
import { hash2 } from './noise';
import type { TerrainField } from './terrainField';

/** Grid cell size for tree candidates; at most one tree per cell, so it sets how close a copse can pack. */
export const TREE_CELL = 6;
/**
 * Tree species and their collider per unit of tree scale: radius (a spruce's covers its lowest
 * branches; pines and broadleaf trees branch high, so only the trunk counts) and half height.
 */
export type Species = 'spruce' | 'pine' | 'broadleaf';
export const SPECIES: Record<Species, { radius: number; halfHeight: number }> = {
  spruce: { radius: 0.45, halfHeight: 2.2 },
  pine: { radius: 0.24, halfHeight: 2.6 },
  broadleaf: { radius: 0.28, halfHeight: 2.0 },
};
/**
 * Dead trees, bare and weathered (see Biome.deadTrees), drawn at scale 1 ≈5.3 m tall: sized
 * `scale` (min..max), colliding as their trunk (`radius`, up to twice `halfHeight` m).
 */
export const DEAD_TREE = { radius: 0.25, halfHeight: 2, scale: [0.8, 1.25] as const };
/**
 * The desert's cacti (see cactus.ts, TerrainField.cactusChance): sized `scale` (min..max) × their
 * shape's own, on ground no steeper than `minUp` (normal y, ≈26°).
 */
const CACTI = { scale: [0.75, 1.2] as const, minUp: 0.9 };
/** A young lone cactus out on the steppe (see TerrainField.steppeCactusChance): an armless column, sized `scale` (min..max). */
const STEPPE_CACTI = { scale: [0.5, 0.8] as const };
/** The armless column's shape (see CACTUS.shapes). */
const COLUMN = CACTUS_PLANS.findIndex((p) => p.arms.length === 0);
/** The widest collider radius per unit of scale, for search reach. */
const MAX_RADIUS = Math.max(...Object.values(SPECIES).map((s) => s.radius));
/**
 * Tree size by maturity: young trees (wood fringes) at `young`, old ones (wood cores, lone trees) at
 * `old`, each varied by ±`vary`; then scaled by the treeline (TerrainField.treeScale, ≤ 1).
 */
const SIZE = { young: 0.6, old: 1.45, vary: 0.15 };
/**
 * A landmark's great oak (see LandmarkLayout), drawn with its own model at scale 1 (≈16 m tall,
 * ≈20 m across), varied by `scale` (min..max). Its collider is the trunk (and its roots' bulk) below the limbs.
 */
export const OAK = { radius: 1.8, halfHeight: 2.7, scale: [0.9, 1.1] as const };
/** How far a whole cactus of each shape reaches out with its arms, at scale 1 (m). */
const CACTUS_REACH = CACTUS_PLANS.map((_, i) => cactusReach(i));
/** The widest a tree can reach (m), for search reach. */
const MAX_REACH = Math.max(MAX_RADIUS * SIZE.old * (1 + SIZE.vary), OAK.radius * OAK.scale[1], ...CACTUS_REACH.map((r) => r * CACTI.scale[1]));
/** Cache cap; the cache is simply cleared when full (lookups are cheap to redo). */
const CACHE_LIMIT = 20000;

export interface Tree {
  x: number;
  y: number;
  z: number;
  scale: number;
  yaw: number;
  species: Species | 'cactus' | 'dead';
  /** Which of the cactus shapes it is (see CACTUS_PLANS); 0 for the trees. */
  shape: number;
  /** A broken cactus: where its stump is left standing (see CactusBreaks). */
  cut?: TrunkBreak;
  /** A dead tree snapped: only its stump stands (see DeadTreeBreaks). */
  snapped?: boolean;
  /** A dead tree's limbs broken off (bit k: limb k; see DeadTreeModel), 0 or none for none. */
  lost?: number;
  /** Snow on the branches, 0 (none) .. 1 (weighed down): a spruce standing where the ground is snowy (see Biome.treeSnow). */
  snow: number;
  /** Collider radius (m): a cactus's trunk's. */
  radius: number;
  /** How far it reaches out from its middle (m): its radius, or a whole cactus's arms (see cactusReach). Its footprint for steering and placing round it. */
  reach: number;
  /** A landmark's great oak (species broadleaf, its own model and collider: see OAK). */
  oak: boolean;
}

/**
 * Young living trees (see isLiving) smaller than `upTo`: they bend well over under a car (see
 * BendingTrees), so a bold driver goes through them (see AiDriver).
 */
export const YOUNG = { upTo: 0.6 };

/** Whether `tree` is a living tree: spruce, pine or broadleaf, not a great oak. */
export function isLiving(tree: Tree): boolean {
  return !tree.oak && (tree.species === 'spruce' || tree.species === 'pine' || tree.species === 'broadleaf');
}

/** Whether `tree` is a young tree (see YOUNG). */
export function isYoung(tree: Tree): boolean {
  return isLiving(tree) && tree.scale < YOUNG.upTo;
}

/** A car touches a tree when one of its body's circles (FOOTPRINT) comes within this much more than touching (m). */
const TOUCH_MARGIN = 0.15;

const _n = new THREE.Vector3();
const _touch = new THREE.Vector3();
const _env = emptySample();
const _stand: Stand = { chance: 0, maturity: 0 };

/**
 * Deterministic tree placement. The single source of truth for where trees
 * are: chunks use it to build meshes and colliders, the AI uses it to see
 * trees anywhere without raycasting.
 */
export class TreeLayout {
  private readonly cache = new Map<number, Tree | null>();
  /** Snapped dead trees, by treeKey (see snap). */
  private readonly snapped = new Set<string>();
  /** Dead trees' limbs broken off (see Tree.lost), by treeKey (see loseLimb). */
  private readonly lostLimbs = new Map<string, number>();
  /** Broken cacti: where their stumps were broken, by treeKey (see fell). */
  private readonly cuts = new Map<string, TrunkBreak>();
  /** Cells whose tree is set by hand (see plant), by cellKey: null for none. */
  private readonly planted = new Map<number, Tree | null>();

  constructor(private readonly field: TerrainField) {}

  /** The tree in grid cell (cellX, cellZ), if there is one; `grid`, a chunk's, saves sampling its environment. */
  inCell(cellX: number, cellZ: number, grid?: EnvGrid): Tree | null {
    const key = cellKey(cellX, cellZ);
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;
    const tree = this.place(cellX, cellZ, grid);
    if (this.cache.size >= CACHE_LIMIT) this.cache.clear();
    this.cache.set(key, tree);
    return tree;
  }

  /**
   * The same as inCell, but leaves the cache alone when the cell isn't in it: for the far view,
   * whose thousands of cells would otherwise push out the ones chunks and the AI keep asking for.
   */
  peek(cellX: number, cellZ: number): Tree | null {
    const cached = this.cache.get(cellKey(cellX, cellZ));
    return cached !== undefined ? cached : this.place(cellX, cellZ);
  }

  /**
   * Sets the tree of the cell with (x, z) in by hand, for trying trees out (see plantGrove): a
   * `species` tree of `scale` standing at (x, z), or with no species, none. Before the chunk there
   * is built.
   */
  plant(x: number, z: number, species: Species | null, scale = 1): void {
    const cellX = Math.floor(x / TREE_CELL);
    const cellZ = Math.floor(z / TREE_CELL);
    const tree: Tree | null = species && {
      x,
      y: this.field.height(x, z) - 0.2,
      z,
      scale,
      yaw: hash2(cellX, cellZ, this.field.seed + 15) * Math.PI * 2,
      species,
      snow: 0,
      radius: SPECIES[species].radius * scale,
      reach: SPECIES[species].radius * scale,
      oak: false,
      shape: 0,
    };
    this.planted.set(cellKey(cellX, cellZ), tree);
    this.cache.delete(cellKey(cellX, cellZ));
  }

  private place(cellX: number, cellZ: number, grid?: EnvGrid): Tree | null {
    const planted = this.planted.get(cellKey(cellX, cellZ));
    if (planted !== undefined) return planted;
    const seed = this.field.seed;
    let tree: Tree | null = null;
    const x = (cellX + hash2(cellX, cellZ, seed + 11)) * TREE_CELL;
    const z = (cellZ + hash2(cellX, cellZ, seed + 12)) * TREE_CELL;
    // A landmark keeps the trees off; a great oak is the tree of the cell it stands in.
    const landmark = this.field.landmarks.near(x, z);
    if (landmark) {
      const own = landmark.kind === 'oak' && Math.floor(landmark.x / TREE_CELL) === cellX && Math.floor(landmark.z / TREE_CELL) === cellZ;
      return own ? landmark.tree : null;
    }
    const env = this.field.environment.atNode(x, z, grid, _env);
    const stand = this.field.treeStand(x, z, env, _stand);
    if (
      hash2(cellX, cellZ, seed + 13) < stand.chance &&
      this.field.normal(x, z, _n).y >= 0.82 &&
      // No trees on bare rock (cliffs, rocky ridges).
      !this.field.biome.isRock(x, z, env)
    ) {
      const species = this.field.biome.treeSpecies(x, z, env, hash2(cellX, cellZ, seed + 16), hash2(cellX, cellZ, seed + 17));
      const vary = 1 + SIZE.vary * (2 * hash2(cellX, cellZ, seed + 14) - 1);
      const scale = (SIZE.young + (SIZE.old - SIZE.young) * stand.maturity) * vary * this.field.treeScale(z);
      tree = {
        x,
        y: this.field.height(x, z) - 0.2,
        z,
        scale,
        yaw: hash2(cellX, cellZ, seed + 15) * Math.PI * 2,
        species,
        snow: species === 'spruce' ? this.field.biome.treeSnow(x, z, _n, env, hash2(cellX, cellZ, seed + 18)) : 0,
        radius: SPECIES[species].radius * scale,
        reach: SPECIES[species].radius * scale,
        oak: false,
        shape: 0,
      };
    }
    return tree ?? this.dead(cellX, cellZ, x, z, grid) ?? this.cactus(cellX, cellZ, x, z, grid);
  }

  /** The dead tree standing at (x, z), in cell (cellX, cellZ), if one stands there (see Biome.deadTrees). */
  private dead(cellX: number, cellZ: number, x: number, z: number, grid?: EnvGrid): Tree | null {
    const seed = this.field.seed;
    const chance = this.field.biome.deadTrees(z);
    if (chance <= 0 || hash2(cellX, cellZ, seed + 22) >= chance) return null;
    if (this.field.normal(x, z, _n).y < 0.82) return null;
    if (this.field.biome.isRock(x, z, this.field.environment.atNode(x, z, grid, _env))) return null;
    const D = DEAD_TREE;
    const scale = D.scale[0] + (D.scale[1] - D.scale[0]) * hash2(cellX, cellZ, seed + 23);
    return {
      x,
      // Sunk a little, as the living trees: its trunk stays in the ground on a slope.
      y: this.field.height(x, z) - 0.2,
      z,
      scale,
      yaw: hash2(cellX, cellZ, seed + 15) * Math.PI * 2,
      species: 'dead',
      snow: 0,
      snapped: this.snapped.has(treeKeyAt(x, z)),
      lost: this.lostLimbs.get(treeKeyAt(x, z)) ?? 0,
      radius: D.radius * scale,
      reach: D.radius * scale,
      oak: false,
      shape: 0,
    };
  }

  /** The cactus standing at (x, z), in cell (cellX, cellZ), if the desert grows one there (see TerrainField.cactusChance). */
  private cactus(cellX: number, cellZ: number, x: number, z: number, grid?: EnvGrid): Tree | null {
    const seed = this.field.seed;
    const chance = this.field.cactusChance(x, z);
    const steppe = this.field.steppeCactusChance(x, z);
    const roll = hash2(cellX, cellZ, seed + 19);
    if (roll >= chance + steppe) return null;
    // Past the desert's own share of the roll: a young column out on the steppe.
    const young = roll >= chance;
    if (this.field.normal(x, z, _n).y < CACTI.minUp) return null;
    // Not on a rocky outcrop.
    if (this.field.biome.isRock(x, z, this.field.environment.atNode(x, z, grid, _env))) return null;
    const shape = young ? COLUMN : pickCactusShape(hash2(cellX, cellZ, seed + 20));
    const size = young ? STEPPE_CACTI.scale : CACTI.scale;
    const scale = size[0] + (size[1] - size[0]) * hash2(cellX, cellZ, seed + 21);
    const cut = this.cuts.get(treeKeyAt(x, z));
    return {
      x,
      y: this.field.height(x, z),
      z,
      scale,
      yaw: hash2(cellX, cellZ, seed + 15) * Math.PI * 2,
      species: 'cactus',
      snow: 0,
      radius: CACTUS_PLANS[shape].radius * scale,
      // A stump has no arms left (it's broken below them).
      reach: (cut ? CACTUS_PLANS[shape].radius : CACTUS_REACH[shape]) * scale,
      oak: false,
      shape,
      cut,
    };
  }

  /** Breaks limb `k` off dead tree `tree` for good: it stands without it from now on, wherever it's asked for. */
  loseLimb(tree: Tree, k: number): void {
    const key = treeKey(tree);
    this.lostLimbs.set(key, (this.lostLimbs.get(key) ?? 0) | (1 << k));
    this.cache.delete(cellKey(Math.floor(tree.x / TREE_CELL), Math.floor(tree.z / TREE_CELL)));
  }

  /** Snaps dead tree `tree` for good: only its stump stands from now on, wherever it's asked for. */
  snap(tree: Tree): void {
    this.snapped.add(treeKey(tree));
    this.cache.delete(cellKey(Math.floor(tree.x / TREE_CELL), Math.floor(tree.z / TREE_CELL)));
  }

  /**
   * Breaks cactus `tree` for good, leaving a stump broken at `cut`: it's drawn and collides as one
   * from now on, wherever it's asked for.
   */
  fell(tree: Tree, cut: TrunkBreak): void {
    this.cuts.set(treeKey(tree), cut);
    this.cache.delete(cellKey(Math.floor(tree.x / TREE_CELL), Math.floor(tree.z / TREE_CELL)));
  }

  /** Forgets every cached tree (after the biomes change, see Biome.shift). */
  invalidate(): void {
    this.cache.clear();
  }

  /** How many trees stand within `radius` m of (x, z) (by their middles), but those `skip` says to leave out. */
  countWithin(x: number, z: number, radius: number, skip?: (tree: Tree) => boolean): number {
    let n = 0;
    for (let cz = Math.floor((z - radius) / TREE_CELL); cz <= Math.floor((z + radius) / TREE_CELL); cz++) {
      for (let cx = Math.floor((x - radius) / TREE_CELL); cx <= Math.floor((x + radius) / TREE_CELL); cx++) {
        const t = this.inCell(cx, cz);
        if (t && Math.hypot(t.x - x, t.z - z) <= radius && !skip?.(t)) n++;
      }
    }
    return n;
  }

  /** Nearest tree whose trunk (or a cactus's arms: see Tree.reach) comes within `clearance` of (x, z), or null; but those `skip` says to leave out. */
  blocking(x: number, z: number, clearance: number, skip?: (tree: Tree) => boolean): Tree | null {
    const reach = clearance + MAX_REACH;
    let best: Tree | null = null;
    let bestGap = Infinity;
    for (let cz = Math.floor((z - reach) / TREE_CELL); cz <= Math.floor((z + reach) / TREE_CELL); cz++) {
      for (let cx = Math.floor((x - reach) / TREE_CELL); cx <= Math.floor((x + reach) / TREE_CELL); cx++) {
        const t = this.inCell(cx, cz);
        if (!t || skip?.(t)) continue;
        const gap = Math.hypot(t.x - x, t.z - z) - t.reach;
        if (gap < clearance && gap < bestGap) {
          best = t;
          bestGap = gap;
        }
      }
    }
    return best;
  }

  /**
   * Calls `visit` with each tree a car's body touches, however gently: one of its footprint circles
   * (see FOOTPRINT) at `position`, turned by `quaternion`, within TOUCH_MARGIN of the trunk. A tree
   * two circles touch comes twice.
   */
  touching(position: THREE.Vector3, quaternion: THREE.Quaternion, visit: (tree: Tree) => void): void {
    for (const local of FOOTPRINT.circles) {
      _touch.set(0, 0, local).applyQuaternion(quaternion).add(position);
      const tree = this.blocking(_touch.x, _touch.z, FOOTPRINT.clearance + TOUCH_MARGIN);
      if (tree) visit(tree);
    }
  }
}

/** A key for `tree` by its position, for remembering what happened to it. */
export function treeKey(tree: Tree): string {
  return treeKeyAt(tree.x, tree.z);
}

function treeKeyAt(x: number, z: number): string {
  return `${Math.round(x * 10)}:${Math.round(z * 10)}`;
}

/** Cantor-free key: cells stay well inside ±2^20 for any reachable distance. */
function cellKey(cellX: number, cellZ: number): number {
  return (cellX + 1048576) * 2097152 + (cellZ + 1048576);
}
