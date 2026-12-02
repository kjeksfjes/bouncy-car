import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CliffBand } from './features';
import type { Bowl } from './mountain';
import { hash2 } from './noise';
import type { ChunkProps } from './props';
import { Sways, type SwayInstance } from './sway';
import type { TerrainField } from './terrainField';

/**
 * Marker poles: flexible orange poles on the snowy mountain, set as slalom gates (`gate`): two
 * poles `width` m apart, the next one `every` m (between these) further down, swinging `swing` m
 * (between these) either side of the line, the other way each time. Fun to plough through.
 * - Down the cliff bands' gaps (see DescentFeatures.bandsBetween), so the ramps read in the
 *   snowstorm at the top: from `above` m over the band's line, straight down the middle of the
 *   ramp to its foot, swinging at most so far that the poles stay `margin` m inside it; on gaps
 *   (where the band is past `edge` of a ramp, found on a `scan` m grid) at least `minWidth` m wide.
 * - Down a share (`slalom.chance`) of the bowls (see Mountain): along the ground's fall line, from
 *   `from` of the headwall's radius above the deepest point, as far as `to` of the run-out's below
 *   it; not where the mountain's shape has mostly given way (under `mountain` of it), nor within
 *   `clear` m (above, below) of a cliff band's line.
 * Feel values.
 *
 * Each is `height` m tall and `radius` m thick, orange with black bands near the top, glowing
 * faintly (`glow`) so it shows in the snowstorm. They don't stop anything: whatever moves (a car,
 * a lost wheel, a loose panel) and touches one bends it away, and it springs back upright (`sway`,
 * see SwaySpring), like a fibreglass snow pole.
 */
const POLES = {
  gate: { width: 7, every: [22, 40] as const, swing: [5, 12] as const },
  edge: 0.6,
  above: 4,
  margin: 2,
  minWidth: 16,
  scan: 2,
  slalom: { chance: 0.75, from: 0.3, to: 0.75, mountain: 0.7, clear: [15, 30] as const },
  height: 2.2,
  radius: 0.05,
  sides: 6,
  /** Black bands: from .. to, as shares of the height. */
  stripes: [
    [0.72, 0.78],
    [0.86, 0.92],
  ] as const,
  orange: new THREE.Color('#ff6a13'),
  black: new THREE.Color('#1c1c1c'),
  glow: 0.25,
  sway: { kick: 1.2, max: 1.35, hz: 1.6, damping: 0.18 },
  /** Touches are looked for only near a moving body: within this many metres of one. */
  near: 8,
};

/** A pole standing in a loaded chunk. */
interface Pole extends SwayInstance {
  x: number;
  y: number;
  z: number;
}

const _dir = new THREE.Vector3();
const _rot = { x: 0, y: 0, z: 0, w: 1 };
const _at = { x: 0, y: 0, z: 0 };

/** Lays out, draws and sways the marker poles in the loaded terrain chunks. */
export class MarkerPoles {
  private readonly geometry = poleGeometry();
  private readonly material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.6,
    emissive: POLES.orange,
    emissiveIntensity: POLES.glow,
  });
  private readonly shape = new RAPIER.Capsule((POLES.height - 2 * POLES.radius) / 2, POLES.radius);
  /** The poles in the loaded chunks, by key. */
  private readonly standing = new Map<number, Pole>();
  private readonly sways = new Sways(POLES.sway, (key) => this.standing.get(key));
  private nextKey = 0;
  /** Each bowl's and each gap's gates' poles (see bowlGates, gapGates): pure, so safe to keep. */
  private readonly bowlCache = new Map<number, [number, number][]>();
  private readonly gapCache = new Map<string, [number, number][]>();

  constructor(private readonly field: TerrainField) {}

  /** The poles of the chunk from (x0, z0), `size` m square. */
  populate(x0: number, z0: number, size: number): ChunkProps {
    const spots = this.layout(x0, z0, size);
    if (spots.length === 0) return { objects: [], dispose: () => {} };
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, spots.length);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const keys: number[] = [];
    spots.forEach(([x, z], index) => {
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

  /** Where the poles stand in the chunk from (x0, z0), `size` m square (see POLES). */
  private layout(x0: number, z0: number, size: number): [number, number][] {
    const P = POLES;
    const spots: [number, number][] = [];
    const keep = ([x, z]: [number, number]) => {
      if (x >= x0 && x < x0 + size && z >= z0 && z < z0 + size) spots.push([x, z]);
    };
    // Chunks run toward +z from z0: the band must reach between z0 + size (top) and z0 (bottom).
    for (const band of this.field.features.bandsBetween(z0 + size + P.above, z0)) {
      for (const [start, end] of this.gaps(band, x0 - P.gate.swing[1] - P.gate.width, x0 + size + P.gate.swing[1] + P.gate.width)) {
        this.gapGates(band, start, end).forEach(keep);
      }
    }
    // Bowls whose gates may reach into the chunk: theirs run a few hundred metres down the floor.
    const mountain = this.field.mountain;
    if (mountain.share(z0 + size) > 0) {
      const margin = 350;
      for (const b of mountain.bowlsAround(x0 - margin, x0 + size + margin, -(z0 + size) - margin, -z0 + margin)) {
        this.bowlGates(b).forEach(keep);
      }
    }
    return spots;
  }

  /**
   * The gaps of `band` reaching between x0 and x1 across, each as where it starts and ends: found
   * on a fixed grid, and followed past x0 and x1 to their real ends, so every chunk finds the same.
   */
  private gaps(band: CliffBand, x0: number, x1: number): [number, number][] {
    const P = POLES;
    const open = (x: number) => band.gap(x) >= P.edge;
    const out: [number, number][] = [];
    let x = Math.floor(x0 / P.scan) * P.scan;
    // A gap already open at x0: back to its start.
    while (open(x)) x -= P.scan;
    for (x += P.scan; x <= x1; x += P.scan) {
      if (!open(x)) continue;
      const start = x;
      while (open(x + P.scan)) x += P.scan;
      if (x - start >= P.minWidth) out.push([start, x]);
    }
    return out;
  }

  /** The gates down the gap from `start` to `end` across in `band` (see POLES). Worked out once per gap. */
  private gapGates(band: CliffBand, start: number, end: number): [number, number][] {
    const P = POLES;
    const key = `${band.slot}:${start}`;
    let poles = this.gapCache.get(key);
    if (poles) return poles;
    const middle = (start + end) / 2;
    const room = (end - start) / 2 - P.gate.width / 2 - P.margin;
    poles = [];
    if (room >= 0) {
      const top = band.line(middle) + P.above;
      // Straight down the ramp (−z).
      this.walk(poles, band.slot * 977 + start, middle, top, P.above + band.gapLength, room, null);
    }
    if (this.gapCache.size > 2000) this.gapCache.clear();
    this.gapCache.set(key, poles);
    return poles;
  }

  /**
   * Bowl b's slalom gates' poles, or none (see POLES.slalom): from a little above its deepest
   * point, walking down the ground's fall line (so the gates follow the floor wherever the warp
   * has moved it, out through the run-out). Worked out once per bowl.
   */
  private bowlGates(b: Bowl): [number, number][] {
    const S = POLES.slalom;
    const key = b.row * 100_003 + b.column;
    let poles = this.bowlCache.get(key);
    if (poles) return poles;
    poles = [];
    if (hash2(b.row * 7, b.column, this.field.seed + 501) < S.chance) {
      const mountain = this.field.mountain;
      const skip = (x: number, z: number) => mountain.share(z) < S.mountain || this.nearBand(x, z);
      this.walk(poles, b.row * 7919 + b.column, b.x, -(b.d - S.from * b.head), S.to * b.tail + S.from * b.head, Infinity, skip);
    }
    if (this.bowlCache.size > 2000) this.bowlCache.clear();
    this.bowlCache.set(key, poles);
    return poles;
  }

  /**
   * Gates' poles into `poles`, from (x, z) for `length` m downhill (see POLES.gate): straight down
   * (−z) with no `skip` given, else along the landform's fall line, leaving out gates where `skip`
   * says. Swinging at most `room` m off the line.
   */
  private walk(
    poles: [number, number][],
    name: number,
    x: number,
    z: number,
    length: number,
    room: number,
    skip: ((x: number, z: number) => boolean) | null,
  ): void {
    const G = POLES.gate;
    const h = (i: number, j: number) => hash2(name, i * 4 + j, this.field.seed + 503);
    let side = h(0, 0) < 0.5 ? -1 : 1;
    let travelled = 0;
    for (let i = 0; travelled <= length; i++) {
      // Downhill here: straight down, or along the landform (moguls and such left out).
      let gx = 0;
      let gz = 1;
      if (skip) {
        const e = 3;
        gx = this.field.landform(x + e, z) - this.field.landform(x - e, z);
        gz = this.field.landform(x, z + e) - this.field.landform(x, z - e);
        const len = Math.hypot(gx, gz);
        gx /= len;
        gz /= len;
      }
      if (i > 0) {
        const step = G.every[0] + h(i, 1) * (G.every[1] - G.every[0]);
        x -= gx * step;
        z -= gz * step;
        travelled += step;
        if (travelled > length) break;
      }
      side = -side;
      if (skip?.(x, z)) continue;
      // Across the line, to this gate's side.
      const swing = side * Math.min(room, G.swing[0] + h(i, 2) * (G.swing[1] - G.swing[0]));
      for (const pole of [-1, 1]) {
        const out = swing + (pole * G.width) / 2;
        poles.push([x - gz * out, z + gx * out]);
      }
    }
  }

  /** Whether (x, z) lies within POLES.slalom.clear m (above, below) of a cliff band's line. */
  private nearBand(x: number, z: number): boolean {
    const [above, below] = POLES.slalom.clear;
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

/** A pole standing from its foot (y = 0) up: orange, with black bands near the top. */
function poleGeometry(): THREE.BufferGeometry {
  const P = POLES;
  const cuts = [0, ...P.stripes.flat(), 1];
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const from = cuts[i] * P.height;
    const to = cuts[i + 1] * P.height;
    const part = new THREE.CylinderGeometry(P.radius, P.radius, to - from, P.sides, 1, i < cuts.length - 2).toNonIndexed();
    part.translate(0, (from + to) / 2, 0);
    // Black between a stripe's from and to: every second piece from the first cut.
    const colour = i % 2 === 1 ? P.black : P.orange;
    const colours = new Float32Array(part.getAttribute('position').count * 3);
    for (let v = 0; v < colours.length; v += 3) colour.toArray(colours, v);
    part.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    part.deleteAttribute('uv');
    parts.push(part);
  }
  return mergeGeometries(parts)!;
}
