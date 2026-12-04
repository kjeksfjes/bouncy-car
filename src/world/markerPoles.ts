import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2 } from './noise';
import type { Couloir } from './features';
import type { ChunkProps } from './props';
import { Sways, type SwayInstance } from './sway';
import type { TerrainField } from './terrainField';

/**
 * Marker poles: a loose funnel of gates, alternating red and blue as on a race course, leading
 * down into each couloir through a cliff band (`couloir`). Fun to run, or to plough through.
 *
 * Each pole is `height` m tall and `radius` m thick, in its gate's colour with black bands near
 * the top. They don't stop anything: whatever moves (a car, a lost wheel, a loose panel) and
 * touches one bends it away, and it springs back upright (`sway`, see SwaySpring), like a
 * fibreglass pole. Feel values.
 */
const POLES = {
  /**
   * Couloir funnels: at the head of each couloir through a cliff band (see
   * DescentFeatures.couloirsBetween), `gates` gates (between these, per couloir) lead loosely down
   * into it. The lowest stands `first` m above the head (negative: below it, at the chute's mouth,
   * where it has cut a few metres in; at the head itself it has barely begun), the rest about every
   * `every` m up the slope (between these, per couloir, ± `wobble` m per gate). A gate is two
   * poles, its half width the couloir's plus `widen` m (from the lowest gate's to the highest's),
   * so they funnel in; each gate sits off the couloir's middle by up to ± `sway` m, the funnel
   * drifting up to `drift` m to one side at the top. Now and then (`single`) a gate is only one
   * of its poles.
   */
  couloir: {
    gates: [3, 4] as const,
    first: [-22, -15] as const,
    every: [15, 20] as const,
    wobble: 3,
    widen: [-1, 5] as const,
    sway: 2.5,
    drift: 6,
    single: 0.2,
  },
  height: 2.2,
  radius: 0.05,
  sides: 6,
  /** Black bands: from .. to, as shares of the height. */
  stripes: [
    [0.72, 0.78],
    [0.86, 0.92],
  ] as const,
  /** The gates' colours, in turn. */
  colours: [new THREE.Color('#d62828'), new THREE.Color('#1f4fd1')],
  black: new THREE.Color('#1c1c1c'),
  sway: { kick: 1.2, max: 1.35, hz: 1.6, damping: 0.18 },
  /** Touches are looked for only near a moving body: within this many metres of one. */
  near: 8,
};

/** A pole of a funnel: where it stands (x, z) and its gate's colour (an index into POLES.colours). */
type FunnelPole = [number, number, number];

/** A pole standing in a loaded chunk. */
interface Pole extends SwayInstance {
  x: number;
  y: number;
  z: number;
}

const _dir = new THREE.Vector3();
const _white = new THREE.Color(1, 1, 1);
const _rot = { x: 0, y: 0, z: 0, w: 1 };
const _at = { x: 0, y: 0, z: 0 };

/** Lays out, draws and sways the marker poles in the loaded terrain chunks. */
export class MarkerPoles {
  private readonly geometry = poleGeometry();
  /** Vertex colours white and black: each instance's colour (its gate's) tints the white. */
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.6 });
  private readonly shape = new RAPIER.Capsule((POLES.height - 2 * POLES.radius) / 2, POLES.radius);
  /** The poles in the loaded chunks, by key. */
  private readonly standing = new Map<number, Pole>();
  private readonly sways = new Sways(POLES.sway, (key) => this.standing.get(key));
  private nextKey = 0;
  /** Each couloir's funnel (see funnel), by couloir: pure, so safe to keep. */
  private readonly funnels = new Map<number, FunnelPole[]>();

  constructor(private readonly field: TerrainField) {}

  /** The poles of the chunk from (x0, z0), `size` m square. */
  populate(x0: number, z0: number, size: number): ChunkProps {
    const spots = this.layout(x0, z0, size);
    if (spots.length === 0) return { objects: [], dispose: () => {} };
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, spots.length);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const keys: number[] = [];
    spots.forEach(([x, z, colour], index) => {
      mesh.setColorAt(index, POLES.colours[colour]);
      const y = this.field.height(x, z);
      // A little turn each, so the flat faces don't all catch the light alike.
      const matrix = new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (x * 7.3 + z * 3.1) % (Math.PI * 2)),
        new THREE.Vector3(1, 1, 1),
      );
      mesh.setMatrixAt(index, matrix);
      const key = this.nextKey++;
      this.standing.set(key, { mesh, index, matrix, x, y, z });
      keys.push(key);
    });
    mesh.computeBoundingSphere();
    mesh.instanceColor!.needsUpdate = true;
    return {
      objects: [mesh],
      dispose: () => {
        for (const key of keys) this.standing.delete(key);
        mesh.dispose();
      },
    };
  }

  /**
   * Bends the poles anything moving touches (looking only near `movers`, the cars: what else moves
   * is near one) and springs them back.
   */
  update(dt: number, world: RAPIER.World, movers: readonly RAPIER.RigidBody[]): void {
    const P = POLES;
    for (const [key, pole] of this.standing) {
      if (!movers.some((b) => near(b, pole))) continue;
      _at.x = pole.x;
      _at.y = pole.y + P.height / 2;
      _at.z = pole.z;
      world.intersectionsWithShape(
        _at,
        _rot,
        this.shape,
        (collider) => {
          const body = collider.parent();
          if (!body) return true;
          const p = body.translation();
          const v = body.linvel();
          _dir.set(pole.x - p.x, 0, pole.z - p.z);
          if (_dir.lengthSq() < 1e-6) _dir.set(v.x, 0, v.z);
          if (_dir.lengthSq() < 1e-6) return true;
          _dir.normalize();
          // Pushed at least a little, so a body resting on it still bends it.
          const speed = Math.max(1, v.x * _dir.x + v.z * _dir.z);
          this.sways.give(key, pole, _dir, speed, P.height);
          return false;
        },
        undefined,
        undefined,
        undefined,
        undefined,
        (collider) => collider.parent()?.isDynamic() ?? false,
      );
    }
    this.sways.update(dt);
  }

  /** The poles standing in the chunk from (x0, z0), `size` m square: the couloirs' funnels (see POLES.couloir). */
  private layout(x0: number, z0: number, size: number): FunnelPole[] {
    const spots: FunnelPole[] = [];
    // The couloirs' funnels: from the lowest gate's distance below a head up to the highest's
    // above it, and their width across.
    const F = POLES.couloir;
    const up = F.first[1] + (F.gates[1] - 1) * (F.every[1] + F.wobble);
    const down = -F.first[0];
    // A couloir is at most 13 m from its middle to a wall (BANDS.width).
    const wide = 13 + F.widen[1] + F.sway + F.drift;
    for (const couloir of this.field.features.couloirsBetween(x0 - wide, x0 + size + wide, z0 + size + down, z0 - up)) {
      for (const pole of this.funnel(couloir)) {
        const [x, z] = pole;
        if (x >= x0 && x < x0 + size && z >= z0 && z < z0 + size) spots.push(pole);
      }
    }
    return spots;
  }

  /** The funnel of gates leading down into a couloir (see POLES.couloir). Worked out once per couloir. */
  private funnel(couloir: Couloir): FunnelPole[] {
    const F = POLES.couloir;
    let poles = this.funnels.get(couloir.key);
    if (poles) return poles;
    poles = [];
    const h = (i: number) => hash2(couloir.key, i, this.field.seed + 514);
    const between = (range: readonly [number, number], i: number) => range[0] + h(i) * (range[1] - range[0]);
    const gates = Math.round(between(F.gates, 0));
    const every = between(F.every, 1);
    const drift = (h(2) * 2 - 1) * F.drift;
    let z = couloir.head + between(F.first, 3);
    for (let g = 0; g < gates; g++) {
      // 0 at the lowest gate .. 1 at the highest.
      const t = gates > 1 ? g / (gates - 1) : 0;
      const middle = couloir.x + drift * t + (h(10 + g) * 2 - 1) * F.sway;
      const half = couloir.half + F.widen[0] + (F.widen[1] - F.widen[0]) * t;
      // Now and then only one of the gate's poles.
      const single = h(20 + g) < F.single ? (h(30 + g) < 0.5 ? -1 : 1) : 0;
      for (const side of [-1, 1]) if (single === 0 || single === side) poles.push([middle + side * half, z, g % 2]);
      z += every + (h(40 + g) * 2 - 1) * F.wobble;
    }
    if (this.funnels.size > 2000) this.funnels.clear();
    this.funnels.set(couloir.key, poles);
    return poles;
  }
}

/** Whether body b is within POLES.near m of the pole, across the ground. */
function near(b: RAPIER.RigidBody, pole: Pole): boolean {
  const p = b.translation();
  const dx = p.x - pole.x;
  const dz = p.z - pole.z;
  return dx * dx + dz * dz < POLES.near * POLES.near;
}

/** A pole standing from its foot (y = 0) up: white (for its instance colour), with black bands near the top. */
function poleGeometry(): THREE.BufferGeometry {
  const P = POLES;
  const cuts = [0, ...P.stripes.flat(), 1];
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const from = cuts[i] * P.height;
    const to = cuts[i + 1] * P.height;
    const part = new THREE.CylinderGeometry(P.radius, P.radius, to - from, P.sides, 1, i < cuts.length - 2).toNonIndexed();
    part.translate(0, (from + to) / 2, 0);
    // Black between a stripe's from and to (every second piece from the first cut); white, for
    // the instance's colour to tint, elsewhere.
    const colour = i % 2 === 1 ? P.black : _white;
    const colours = new Float32Array(part.getAttribute('position').count * 3);
    for (let v = 0; v < colours.length; v += 3) colour.toArray(colours, v);
    part.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    part.deleteAttribute('uv');
    parts.push(part);
  }
  return mergeGeometries(parts)!;
}
