import * as THREE from 'three';
import { replaceOnce } from '../render/shaderPatch';
import type { Car } from '../vehicle/car';
import { treeKey, type Tree, type TreeLayout } from './trees';

/**
 * How a living tree sways when a car knocks it (bc-030): it bends away from the knock, its top
 * moving most and its foot not at all, and swings back upright, a damped spring. The car still
 * stops against its trunk as before: this is only how the tree takes it. Per species, at scale 1:
 * - `hz`: swings a second; a tree `scale` times as big swings 1/scale as fast (a trunk's sway goes
 *   as its thickness over its height squared), so a big old tree swings slow and heavy, a young
 *   one quick;
 * - `kick`: how fast it starts to lean (rad/s) per m/s the car closes on it at, over scale³ (its
 *   mass), so the older a tree, the less it gives: a big old one barely moves;
 * - `max`: at most this much lean (rad: its top's sway over its height);
 * - `damping`: of critical.
 * Spruce sways most (springy), pine and broadleaf less (stiffer trunks). At most `max` trees sway
 * at once (the shader's list; a new knock takes the slot of the one that has settled most).
 * Feel values.
 */
const SWAY = {
  species: {
    spruce: { hz: 0.7, kick: 0.015, max: 0.15, damping: 0.12 },
    pine: { hz: 0.6, kick: 0.01, max: 0.1, damping: 0.1 },
    broadleaf: { hz: 0.8, kick: 0.01, max: 0.1, damping: 0.15 },
  },
  max: 8,
};

type Swaying = keyof typeof SWAY.species;

/**
 * The swaying trees, for the shader: each one's root (world m, its instance's origin; w 1 while it
 * sways, unused slots 0), and its lean (rad toward x and z) and model height (m at scale 1). Set
 * every frame by TreeSway; every material given the sway (see swayTrees) reads them.
 */
const uniforms = {
  swayRoots: { value: Array.from({ length: SWAY.max }, () => new THREE.Vector4()) },
  swayBends: { value: Array.from({ length: SWAY.max }, () => new THREE.Vector4()) },
};

/**
 * Bends the swaying trees drawn with `material` (see TreeSway): the vertices of the instance whose
 * root is in the list move along its lean by its height there, as the square of its share of the
 * tree's height (a cantilever's bend), the top by its lean × its height.
 */
export function swayTrees(material: THREE.Material): void {
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.swayRoots = uniforms.swayRoots;
    shader.uniforms.swayBends = uniforms.swayBends;
    shader.vertexShader = replaceOnce(
      replaceOnce(shader.vertexShader, 'void main() {', `uniform vec4 swayRoots[${SWAY.max}];\nuniform vec4 swayBends[${SWAY.max}];\nvoid main() {`, 'Tree sway'),
      '#include <begin_vertex>',
      /* glsl */ `#include <begin_vertex>
#ifdef USE_INSTANCING
	vec3 swayRoot = (modelMatrix * instanceMatrix[3]).xyz;
	for (int i = 0; i < ${SWAY.max}; i++) {
		if (swayRoots[i].w > 0.0 && distance(swayRoot, swayRoots[i].xyz) < 0.01) {
			// Its share of the tree's height, squared; the bend in world m per m of model height,
			// turned back into the model's frame (the instance turns about y and scales evenly).
			float swayUp = max(transformed.y, 0.0) / swayBends[i].z;
			mat3 swayTurn = mat3(instanceMatrix);
			float swayScale = length(swayTurn[0]);
			vec3 swayLean = vec3(swayBends[i].x, 0.0, swayBends[i].y) * swayBends[i].z * swayUp * swayUp;
			transformed += transpose(swayTurn) * swayLean / swayScale;
		}
	}
#endif`,
      'Tree sway',
    );
  };
}

/** A depth material for the trees' shadows, swaying as they do (see swayTrees). */
export function swayingDepthMaterial(): THREE.MeshDepthMaterial {
  const material = new THREE.MeshDepthMaterial();
  swayTrees(material);
  return material;
}

interface Sway {
  tree: Tree;
  species: Swaying;
  /** Its model's height at scale 1 (m). */
  height: number;
  lean: THREE.Vector2;
  rate: THREE.Vector2;
}

const _dir = new THREE.Vector2();

/** Living trees swaying from the cars' knocks (see SWAY). Visual only. */
export class TreeSway {
  private readonly swaying = new Map<string, Sway>();
  /** Trees each car touched last frame (by treeKey), to tell a knock from leaning on it. */
  private readonly touched = new Map<Car, Set<string>>();
  /** Each car's velocity last frame: by the time it touches, a knock has already slowed it. */
  private readonly velocities = new Map<Car, THREE.Vector3>();

  /** @param modelHeight the height of `tree`'s model at scale 1 (m) */
  constructor(
    private readonly trees: TreeLayout,
    private readonly modelHeight: (tree: Tree) => number,
  ) {}

  /**
   * @param dt game time (s): they hang still when paused
   * @param cars every car: a tree one starts touching is knocked by how fast it was closing on it
   */
  update(dt: number, cars: readonly Car[]): void {
    for (const car of cars) {
      const before = this.touched.get(car);
      const now = new Set<string>();
      const velocity = this.velocities.get(car) ?? car.velocity.clone();
      this.trees.touching(car.position, car.model.root.quaternion, (tree) => {
        const key = treeKey(tree);
        if (now.has(key)) return;
        now.add(key);
        if (!before?.has(key)) this.knock(tree, key, car.position, velocity);
      });
      if (now.size > 0) this.touched.set(car, now);
      else this.touched.delete(car);
      this.velocities.set(car, velocity.copy(car.velocity));
    }
    for (const car of this.touched.keys()) if (!cars.includes(car)) this.touched.delete(car);
    for (const car of this.velocities.keys()) if (!cars.includes(car)) this.velocities.delete(car);
    if (dt > 0) this.spring(dt);
    this.publish();
  }

  /** A car at `from`, going at `velocity`, starts touching `tree`: it leans away by how fast the car closed on it. */
  private knock(tree: Tree, key: string, from: THREE.Vector3, velocity: THREE.Vector3): void {
    if (tree.oak || !(tree.species in SWAY.species)) return;
    const species = tree.species as Swaying;
    _dir.set(tree.x - from.x, tree.z - from.z);
    if (_dir.lengthSq() < 1e-6) return;
    _dir.normalize();
    const closing = velocity.x * _dir.x + velocity.z * _dir.y;
    if (closing <= 0) return;
    const kick = (SWAY.species[species].kick * closing) / tree.scale ** 3;
    let sway = this.swaying.get(key);
    if (!sway) {
      if (this.swaying.size >= SWAY.max) this.dropStillest();
      sway = { tree, species, height: this.modelHeight(tree), lean: new THREE.Vector2(), rate: new THREE.Vector2() };
      this.swaying.set(key, sway);
    }
    // Knocked again while swaying toward the knock already, it swings no faster than the knock gives it.
    const along = sway.rate.dot(_dir);
    if (along < kick) sway.rate.addScaledVector(_dir, kick - Math.max(0, along));
  }

  /** Frees a slot: the tree whose sway has died down most. */
  private dropStillest(): void {
    let stillest: string | null = null;
    let least = Infinity;
    for (const [key, sway] of this.swaying) {
      const w = (2 * Math.PI * SWAY.species[sway.species].hz) / sway.tree.scale;
      // Its swing's size: lean, and how far its rate would carry it.
      const size = Math.hypot(sway.lean.length(), sway.rate.length() / w);
      if (size < least) {
        least = size;
        stillest = key;
      }
    }
    if (stillest) this.swaying.delete(stillest);
  }

  /** Swings the knocked trees and springs them back upright. */
  private spring(dt: number): void {
    for (const [key, sway] of this.swaying) {
      const S = SWAY.species[sway.species];
      const w = (2 * Math.PI * S.hz) / sway.tree.scale;
      // A damped spring, stepped semi-implicitly.
      sway.rate.addScaledVector(sway.lean, -w * w * dt).multiplyScalar(Math.max(0, 1 - 2 * S.damping * w * dt));
      sway.lean.addScaledVector(sway.rate, dt);
      if (sway.lean.length() > S.max) sway.lean.setLength(S.max);
      if (sway.lean.lengthSq() < 1e-8 && sway.rate.lengthSq() < 1e-8) this.swaying.delete(key);
    }
  }

  /** Hands the swaying trees to the shader (see uniforms). */
  private publish(): void {
    const roots = uniforms.swayRoots.value;
    const bends = uniforms.swayBends.value;
    let i = 0;
    for (const { tree, lean, height } of this.swaying.values()) {
      roots[i].set(tree.x, tree.y, tree.z, 1);
      bends[i].set(lean.x, lean.y, height, 0);
      i++;
    }
    for (; i < SWAY.max; i++) roots[i].w = 0;
  }
}
