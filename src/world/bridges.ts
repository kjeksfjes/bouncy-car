import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { frameTimes } from '../frameTimes';
import { buildBridge, type BridgeParts, type Triangles } from './bridgeMesh';
import { terrainMeshes } from './hullHooks';
import type { Road } from './road';
import { ROAD, type Bridge } from './roadLine';
import type { TerrainField } from './terrainField';

/**
 * Bridges are drawn within `seen` m of the player, about as far as the ground beyond the chunks
 * shows them well, at most one put up a frame. Feel value.
 */
const SHOW = { seen: 1000 };

interface Standing {
  road: Road;
  bridge: Bridge;
  /** Its middle, and how far (m) from it anything of the bridge reaches. */
  x: number;
  z: number;
  reach: number;
  parts: BridgeParts | null;
  meshes: THREE.Mesh[] | null;
  /** Its colliders, there as long as any loaded chunk it reaches into is (`holds` of them). */
  bodies: { deck: RAPIER.RigidBody; stone: RAPIER.RigidBody } | null;
  holds: number;
}

/** The bridges on the roads worked out so far: what's drawn of them, their colliders, and what they block. */
export class Bridges {
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 });
  private readonly byRoad = new Map<Road, Standing[]>();

  constructor(
    private readonly field: TerrainField,
    private readonly scene: THREE.Scene,
    private readonly world: RAPIER.World,
  ) {}

  /** Puts up the bridges near (x, z) and takes down those left behind. */
  update(x: number, z: number): void {
    let nearest: Standing | null = null;
    let least = SHOW.seen;
    for (const s of this.all()) {
      const off = Math.hypot(s.x - x, s.z - z) - s.reach;
      if (s.meshes && off > SHOW.seen * 1.1) this.takeDown(s);
      else if (!s.meshes && off < least) {
        least = off;
        nearest = s;
      }
    }
    if (nearest) frameTimes.time('bridge picture', () => this.putUp(nearest!));
  }

  /** Keeps the colliders of the bridges reaching into a chunk (its corner, its side) there until the function given back is called. */
  hold(x0: number, z0: number, size: number): () => void {
    const held: Standing[] = [];
    for (const index of this.field.roads.reaching(x0, x0 + size, z0, z0 + size)) {
      this.field.roads.work(index, Infinity);
    }
    for (const s of this.all()) {
      const dx = s.x - Math.min(x0 + size, Math.max(x0, s.x));
      const dz = s.z - Math.min(z0 + size, Math.max(z0, s.z));
      if (Math.hypot(dx, dz) > s.reach) continue;
      held.push(s);
      if (s.holds++ === 0) frameTimes.time('bridge colliders', () => this.makeSolid(s));
    }
    return () => {
      for (const s of held) {
        if (--s.holds > 0 || !s.bodies) continue;
        terrainMeshes.delete(s.bodies.deck.collider(0).handle);
        this.world.removeRigidBody(s.bodies.deck);
        this.world.removeRigidBody(s.bodies.stone);
        s.bodies = null;
      }
    };
  }

  /** Whether a bridge stands in the way within `clearance` m of (x, z), down on the ground: its piers, and where it's too low to go under. */
  blocking(x: number, z: number, clearance: number): boolean {
    for (const s of this.all()) {
      if (Math.hypot(s.x - x, s.z - z) > s.reach + clearance) continue;
      for (const o of this.partsOf(s).solid) if (Math.hypot(o.x - x, o.z - z) < o.radius + clearance) return true;
    }
    return false;
  }

  private *all(): Iterable<Standing> {
    for (const road of this.field.roads.known) {
      let list = this.byRoad.get(road);
      if (!list) {
        const L = road.line;
        list = L.bridges.map((bridge) => {
          const m = (bridge.from + bridge.to) >> 1;
          return { road, bridge, x: L.x[m], z: L.z[m], reach: ((bridge.to - bridge.from) / 2) * ROAD.spacing + 10, parts: null, meshes: null, bodies: null, holds: 0 };
        });
        this.byRoad.set(road, list);
      }
      yield* list;
    }
  }

  private partsOf(s: Standing): BridgeParts {
    return (s.parts ??= frameTimes.time('bridge stones', () => {
      frameTimes.note(`bridge stones laid, ${lengthOf(s)} m`);
      return buildBridge(s.road, s.bridge, (x, z) => this.field.height(x, z), this.field.seed);
    }));
  }

  private putUp(s: Standing): void {
    frameTimes.note(`bridge picture, ${lengthOf(s)} m`);
    const { stone, trim } = this.partsOf(s);
    s.meshes = [stone, trim].map((part) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(part.positions, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(part.colours, 3));
      geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, this.material);
      mesh.castShadow = mesh.receiveShadow = true;
      this.scene.add(mesh);
      return mesh;
    });
  }

  private takeDown(s: Standing): void {
    for (const mesh of s.meshes!) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
    }
    s.meshes = null;
  }

  /** The deck is ground, as the terrain's meshes are; the stonework an obstacle, hard as rock. */
  private makeSolid(s: Standing): void {
    frameTimes.note(`bridge colliders, ${lengthOf(s)} m`);
    const { deck, stone } = this.partsOf(s);
    const deckBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const surface = this.world.createCollider(RAPIER.ColliderDesc.trimesh(deck.vertices, deck.indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(0.6), deckBody);
    terrainMeshes.add(surface.handle);
    const stoneBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    stoneBody.userData = { surface: 'rock' };
    this.world.createCollider(RAPIER.ColliderDesc.trimesh(...indexed(stone)).setFriction(0.6), stoneBody);
    s.bodies = { deck: deckBody, stone: stoneBody };
  }
}

/** How long the bridge is (m). */
function lengthOf(s: Standing): number {
  return (s.bridge.to - s.bridge.from) * ROAD.spacing;
}

/** Loose triangles as a mesh's vertices and indices. */
function indexed(part: Triangles): [Float32Array, Uint32Array] {
  return [new Float32Array(part.positions), Uint32Array.from({ length: part.positions.length / 3 }, (_, i) => i)];
}
