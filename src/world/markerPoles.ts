import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2 } from './noise';
import type { ChunkProps } from './props';
import { Sways, type SwayInstance } from './sway';
import type { TerrainField } from './terrainField';

/**
 * Slalom poles: now and then, a slalom course set out on the snowy mountain, its gates
 * alternating red and blue as on a race course. Fun to run, or to plough through.
 *
 * Courses are rare (`course`): at most one per `cell` m across and `row` m down the slope (rows
 * from `start` m below the spawn), with `chance`, starting somewhere in its cell (`jitter` of it
 * either way across, anywhere in the first `room` of the row down). From there it runs `length` m
 * (between these, per course) down the ground's fall line, ending early before a cliff band (within
 * `clear` m above, below its line) or where the mountain's shape gives way (under `mountain` of
 * it); shorter than `shortest` m, it isn't set at all. Each course keeps its own rhythm: a gate
 * every `every` m (between these, per course, ± `wobble` m per gate), swinging `swing` m (between
 * these, per course) to alternate sides of the line; a gate is two poles `width` m apart.
 *
 * Each pole is `height` m tall and `radius` m thick, in its gate's colour with black bands near
 * the top. They don't stop anything: whatever moves (a car, a lost wheel, a loose panel) and
 * touches one bends it away, and it springs back upright (`sway`, see SwaySpring), like a
 * fibreglass pole. Feel values.
 */
const POLES = {
  course: {
    cell: 1000,
    row: 600,
    start: 150,
    chance: 0.6,
    jitter: 0.3,
    room: 0.4,
    length: [300, 480] as const,
    shortest: 200,
    clear: [15, 40] as const,
    mountain: 0.7,
    every: [24, 30] as const,
    wobble: 2,
    swing: [6, 9] as const,
    width: 6,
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

/** A pole of a course: where it stands (x, z) and its gate's colour (an index into POLES.colours). */
type CoursePole = [number, number, number];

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
  /** Each course cell's poles (see course), by cell: pure, so safe to keep. */
  private readonly courses = new Map<number, CoursePole[]>();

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

  /** The course poles standing in the chunk from (x0, z0), `size` m square (see POLES.course). */
  private layout(x0: number, z0: number, size: number): CoursePole[] {
    const C = POLES.course;
    const spots: CoursePole[] = [];
    // A course reaches at most a cell's jitter plus its length from its cell (and its swing).
    const reach = C.length[1] + C.swing[1] + C.width;
    const d0 = -(z0 + size) - reach;
    const d1 = -z0 + reach;
    for (let r = Math.max(0, Math.floor((d0 - C.start) / C.row)); r <= Math.floor((d1 - C.start) / C.row); r++) {
      for (let c = Math.floor((x0 - reach) / C.cell); c <= Math.floor((x0 + size + reach) / C.cell); c++) {
        for (const pole of this.course(r, c)) {
          const [x, z] = pole;
          if (x >= x0 && x < x0 + size && z >= z0 && z < z0 + size) spots.push(pole);
        }
      }
    }
    return spots;
  }

  /** The course in cell (row r, column c), if there is one (see POLES.course). Worked out once per cell. */
  private course(r: number, c: number): CoursePole[] {
    const C = POLES.course;
    const key = r * 100_003 + c;
    let poles = this.courses.get(key);
    if (poles) return poles;
    poles = [];
    const h = (i: number) => hash2(r * 13 + i, c, this.field.seed + 511);
    const between = (range: readonly [number, number], i: number) => range[0] + h(i) * (range[1] - range[0]);
    let x = (c + 0.5 + (h(1) * 2 - 1) * C.jitter) * C.cell;
    let z = -(C.start + (r + h(2) * C.room) * C.row);
    if (h(0) < C.chance && this.open(x, z)) {
      const length = between(C.length, 3);
      const every = between(C.every, 4);
      const swing = between(C.swing, 5);
      const gates: [number, number, number, number][] = [];
      for (let travelled = 0, i = 0; travelled <= length; i++) {
        // Downhill here, along the landform (moguls and such left out).
        const e = 3;
        let gx = this.field.landform(x + e, z) - this.field.landform(x - e, z);
        let gz = this.field.landform(x, z + e) - this.field.landform(x, z - e);
        const len = Math.hypot(gx, gz);
        gx /= len;
        gz /= len;
        if (i > 0) {
          const step = every + (hash2(key, i, this.field.seed + 512) * 2 - 1) * C.wobble;
          x -= gx * step;
          z -= gz * step;
          travelled += step;
        }
        // It ends before a cliff band or the mountain's end.
        if (!this.open(x, z)) break;
        gates.push([x, z, gx, gz]);
      }
      if (gates.length * every >= C.shortest) {
        let side = h(6) < 0.5 ? 1 : -1;
        gates.forEach(([gx0, gz0, gx, gz], i) => {
          // Across the fall line, to this gate's side.
          for (const pole of [-1, 1]) {
            const out = side * swing + (pole * C.width) / 2;
            poles!.push([gx0 - gz * out, gz0 + gx * out, i % 2]);
          }
          side = -side;
        });
      }
    }
    if (this.courses.size > 2000) this.courses.clear();
    this.courses.set(key, poles);
    return poles;
  }

  /** Whether a course may run at (x, z): on the mountain proper and clear of the cliff bands (see POLES.course). */
  private open(x: number, z: number): boolean {
    return this.field.mountain.share(z) >= POLES.course.mountain && !this.nearBand(x, z);
  }

  /** Whether (x, z) lies within POLES.course.clear m (above, below) of a cliff band's line. */
  private nearBand(x: number, z: number): boolean {
    const [above, below] = POLES.course.clear;
    return this.field.features.bandsBetween(z + below, z - above).some((band) => {
      const line = band.line(x);
      return z < line + above && z > line - below;
    });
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
