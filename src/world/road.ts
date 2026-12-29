import type { NoiseFunction2D } from 'simplex-noise';
import { frameTimes } from '../frameTimes';
import type * as THREE from 'three';
import { makeNoise, smoothstep } from './noise';
import { desertRoad, findJoint, layRoad, ROAD, ROAD_SPREAD, type Joint, type RoadLine, type Steps } from './roadLine';

/** Where a spot lies to the road: how far (m) from its middle line, how far along it (in points of the line), how far over the ground the road is there (see RoadLine.over), and its height. */
interface RoadSpot {
  x: number;
  z: number;
  distance: number;
  along: number;
  over: number;
  height: number;
}

/** Side (m) of the cells the line's points are looked up by. */
const LOOKUP = 16;

/** What a road is made of at a spot: old asphalt with gravel along its edges, or the desert's sand. */
export type RoadSurface = 'asphalt' | 'gravel' | 'sand';

/** A part of one of the roads (see ROAD.parts). Pure, deterministic per seed. */
export class Road {
  /** The line's points within ROAD.reach of any spot in a cell, by cell. */
  private readonly near = new Map<number, number[]>();
  /** The spot last worked out (see at): each height and what's asked of it ask several times over. */
  private readonly last: RoadSpot = { x: NaN, z: NaN, distance: Infinity, along: 0, over: 0, height: 0 };

  private constructor(
    /** Which road: 0 down the middle, counted to the right and (−) to the left. */
    readonly index: number,
    /** Which part of it: 0 the grassland's, then on down the desert. */
    readonly part: number,
    readonly line: RoadLine,
    private readonly uneven: NoiseFunction2D,
  ) {}

  /**
   * Builds the part of road `index` from joint `top` to joint `foot`, a little at a time.
   * @param ground the lie of the land it's laid on, without its small bumps
   * @param uneven the noise its own bumps come from
   */
  static *build(index: number, part: number, top: Joint, foot: Joint, seed: number, ground: (x: number, z: number) => number, uneven: NoiseFunction2D): Steps<Road> {
    const road = new Road(index, part, yield* layRoad(index, part, top, foot, seed, ground), uneven);
    const reach = ROAD.reach;
    for (let i = 0; i < road.line.count; i++) {
      const x = road.line.x[i];
      const z = road.line.z[i];
      for (let cz = Math.floor((z - reach) / LOOKUP); cz <= Math.floor((z + reach) / LOOKUP); cz++) {
        for (let cx = Math.floor((x - reach) / LOOKUP); cx <= Math.floor((x + reach) / LOOKUP); cx++) {
          const key = lookupKey(cx, cz);
          const list = road.near.get(key);
          if (list) list.push(i);
          else road.near.set(key, [i]);
        }
      }
      if (i % 100 === 0) yield;
    }
    return road;
  }

  /** How far (m) (x, z) lies from the road's middle; Infinity past ROAD.reach. */
  distance(x: number, z: number): number {
    return this.at(x, z).distance;
  }

  /** The ground's height (m) at (x, z), where it would lie at `natural` without the road: the road's own on it, its banks' beside it. */
  shape(x: number, z: number, natural: number): number {
    const R = ROAD;
    const s = this.at(x, z);
    if (s.distance >= R.reach) return natural;
    const out = Math.max(0, s.distance - R.half - R.verge);
    const desert = desertRoad(-z);
    const by = (grass: number, sand: number) => grass + (sand - grass) * desert;
    // How far the ground may lie from the road's height here: any way at all where it starts.
    const start = this.part === 0 ? 1 - smoothstep(0, R.runOut, s.along * R.spacing) : 0;
    const give = by(R.bank, R.desert.bank) * out + by(R.steepen, R.desert.steepen) * out * out + RUN_OUT_GIVE * start;
    const road = this.level(x, z, s);
    // On a bridge the ground goes its own way beneath, only never up to the road.
    const most = road + give - R.bridge.under * s.over;
    const least = road - give - DEEP * s.over * s.over;
    const shaped = Math.min(most, Math.max(least, natural));
    return shaped + (natural - shaped) * smoothstep(by(R.blend, R.desert.blend), R.reach, s.distance);
  }

  /** How far over the ground the road is by (x, z): 0 on it .. 1 on a bridge. */
  over(x: number, z: number): number {
    return this.at(x, z).over;
  }

  /** The height (m) of a bridge's deck at (x, z), out to `half` m from its middle; NaN where there's none. */
  deck(x: number, z: number, half: number): number {
    if (this.line.bridges.length === 0) return NaN;
    const s = this.at(x, z);
    if (s.distance > half) return NaN;
    for (const b of this.line.bridges) if (s.along >= b.from - DECK_ENDS && s.along <= b.to + DECK_ENDS) return this.level(x, z, s);
    return NaN;
  }

  /** The line's point nearest (x, z), by the road. */
  pointBy(x: number, z: number): number {
    return Math.round(this.at(x, z).along);
  }

  /** The road's own height at (x, z), its unevenness with it, whatever carries it there. */
  level(x: number, z: number, s = this.at(x, z)): number {
    const R = ROAD;
    return s.height + R.heave[0] * this.uneven(x / R.heave[1], z / R.heave[1]) + R.bumps[0] * this.uneven(x / R.bumps[1] + 37.1, z / R.bumps[1] - 11.7);
  }

  private at(x: number, z: number): RoadSpot {
    const out = this.last;
    if (x === out.x && z === out.z) return out;
    out.x = x;
    out.z = z;
    out.distance = Infinity;
    out.along = 0;
    out.over = 0;
    out.height = 0;
    const list = this.near.get(lookupKey(Math.floor(x / LOOKUP), Math.floor(z / LOOKUP)));
    if (!list) return out;
    const L = this.line;
    // The height (and how far along) is the points' round it, each counting by its distance to the −6th power: its own
    // stretch's on the road, and evenly over from one leg of a hairpin to the other between them. It counts for nothing
    // by ROAD.reach, as the points further off are in some cells' lists and not in others'.
    let best = Infinity;
    let nearest = 0;
    let height = 0;
    let along = 0;
    let over = 0;
    let weights = 0;
    for (const i of list) {
      const dx = x - L.x[i];
      const dz = z - L.z[i];
      const d2 = dx * dx + dz * dz;
      if (d2 < best) {
        best = d2;
        nearest = i;
      }
      const left = 1 - d2 / (ROAD.reach * ROAD.reach);
      if (left <= 0) continue;
      const w = (left * left) / (d2 + SOFTEN) ** 3;
      height += w * L.y[i];
      along += w * i;
      over += w * L.over[i];
      weights += w;
    }
    if (best >= ROAD.reach * ROAD.reach) return out;
    // Square to the line, not to the nearest point: the points lie a step apart.
    const past = (x - L.x[nearest]) * L.dx[nearest] + (z - L.z[nearest]) * L.dz[nearest];
    const step = ROAD.spacing / 2;
    out.distance = Math.sqrt(Math.max(0, best - Math.min(past * past, step * step)));
    out.along = along / weights;
    out.over = over / weights;
    out.height = height / weights;
    return out;
  }
}

/** How close (m²) to a point of the line its weight stops growing (see Road.at): about its spacing, so the points don't show. */
const SOFTEN = 9;
/** How far (m) the ground may lie below the road on a bridge: more than it ever does. */
const DEEP = 60;
/** How far (m) the ground may lie from the road's height where it starts: more than it ever does. */
const RUN_OUT_GIVE = 12;

function lookupKey(cx: number, cz: number): number {
  return cx * 1_000_003 + cz;
}

/**
 * How far round the player roads are worked out (see Roads.prepare): any whose middle lies within
 * `aside` m to the side, their parts from `behind` m uphill to `before` m downhill. Far enough that it's there before anything asks about its ground:
 * the far view's tiles (1250 m, and half a tile, 128 m), whose trees keep clear of great oaks up to
 * 1080 m further on (see LANDMARKS.oak.cell), which keep clear of roads; and half a road's band
 * (ROAD_SPREAD, 664 m).
 */
const AHEAD = { aside: 3150, before: 3000, behind: 2500 };

/**
 * The asphalt gives way to packed sand through the steppe, from `from` to `to` m downhill, in patches
 * about `patch` m across. Feel values.
 */
const ASPHALT = { from: ROAD.to - 50, to: ROAD.to + 500, patch: 9 };

/** A part of a road, by one number: its road's index × this + its part. More parts than anyone drives. */
const PARTS = 4096;

/** A bridge's deck goes on over the ground this many of the line's points past either end, so there's no gap where the ground falls away. */
export const DECK_ENDS = 2;
/** Half the width (m) of a bridge between its low walls: the asphalt is a little narrower on it. */
export const DECK_HALF = 3.9;

/**
 * All the roads (see ROAD), each part worked out when it's first asked about: at once (≈0.2 s) if the
 * ground there is needed now, or ahead of time, a little every frame (see prepare). Pure,
 * deterministic per seed, whatever order they're asked in.
 */
export class Roads {
  private readonly built = new Map<number, Road>();
  private readonly building = new Map<number, Steps<Road>>();
  /** Where each road's parts begin, by road, as far as they've been asked for. */
  private readonly joints = new Map<number, Joint[]>();
  private readonly uneven: NoiseFunction2D;

  /** @param ground the lie of the land the roads are laid on, without its small bumps */
  constructor(
    private readonly seed: number,
    private readonly ground: (x: number, z: number) => number,
  ) {
    this.uneven = makeNoise(seed + 450);
  }

  /** The part of a road that (x, z) may lie by; null where there can't be one. */
  by(x: number, z: number): Road | null {
    if (-z < ROAD.from - 2 * ROAD.reach) return null;
    const index = Math.round(x / ROAD.apart);
    if (Math.abs(x - index * ROAD.apart) > ROAD_SPREAD) return null;
    const id = index * PARTS + this.partAt(index, -z);
    return this.built.get(id) ?? this.work(id, Infinity);
  }

  /** Which part of road `index` passes `down` m downhill. */
  private partAt(index: number, down: number): number {
    if (down < ROAD.to) return 0;
    // A joint lies up to ROAD.parts.shift m off the even spacing.
    let part = 2 + Math.floor((down - ROAD.to) / ROAD.parts.part);
    while (part > 1 && this.joint(index, part).down > down) part--;
    return part;
  }

  /** Where part `part` of road `index` begins. */
  private joint(index: number, part: number): Joint {
    let list = this.joints.get(index);
    if (!list) this.joints.set(index, (list = []));
    return (list[part] ??= findJoint(index, part, this.seed, this.ground));
  }

  /** The parts of the roads that may reach into x0..x1, z0..z1: numbers to give to `work`. */
  reaching(x0: number, x1: number, z0: number, z1: number): number[] {
    const out: number[] = [];
    if (-z0 < ROAD.from - 2 * ROAD.reach) return out;
    for (let i = Math.ceil((x0 - ROAD_SPREAD) / ROAD.apart); i * ROAD.apart <= x1 + ROAD_SPREAD; i++) {
      for (let part = this.partAt(i, -z1); part <= this.partAt(i, -z0); part++) out.push(i * PARTS + part);
    }
    return out;
  }

  /** Works on a part of a road (see reaching) for up to `ms` ms; it once it's done, else null. */
  work(id: number, ms: number): Road | null {
    return this.built.get(id) ?? frameTimes.time('roads', () => this.workOn(id, ms));
  }

  private workOn(id: number, ms: number): Road | null {
    const index = Math.floor(id / PARTS);
    const part = id - index * PARTS;
    let steps = this.building.get(id);
    if (!steps) this.building.set(id, (steps = Road.build(index, part, this.joint(index, part), this.joint(index, part + 1), this.seed, this.ground, this.uneven)));
    const start = performance.now();
    do {
      const { done, value } = steps.next();
      if (!done) continue;
      this.building.delete(id);
      this.built.set(id, value);
      frameTimes.note(`road ${index}, part ${part} worked out${ms === Infinity ? ', all at once' : ''}`);
      return value;
    } while (performance.now() - start < ms);
    return null;
  }

  /** Works on the nearest part of a road the player at (x, z) may soon see, for up to `ms` ms; false when they're all there. */
  prepare(x: number, z: number, ms: number): boolean {
    const A = AHEAD;
    const aside = A.aside - ROAD_SPREAD;
    let next: number | null = null;
    let nearest = Infinity;
    for (const id of this.reaching(x - aside, x + aside, z - A.before, z + A.behind)) {
      if (this.built.has(id)) continue;
      const index = Math.floor(id / PARTS);
      const down = this.joint(index, id - index * PARTS).down;
      // The part the player is in counts as near, however far up it began.
      const off = Math.abs(index * ROAD.apart - x) + Math.max(0, down + z);
      if (off < nearest) {
        nearest = off;
        next = id;
      }
    }
    if (next === null) return false;
    this.work(next, ms);
    return true;
  }

  /** How far (m) (x, z) lies from the middle of a road; Infinity past ROAD.reach. */
  distance(x: number, z: number): number {
    return this.by(x, z)?.distance(x, z) ?? Infinity;
  }

  /** What the ground at (x, z) is made of where it's road, its edges included: null off the roads, and beneath a bridge. */
  surface(x: number, z: number): RoadSurface | null {
    if (!this.within(x, z, ROAD.gravel)) return null;
    const made = this.madeOf(x, z);
    return made === 'asphalt' && this.distance(x, z) > ROAD.half ? 'gravel' : made;
  }

  /** Whether (x, z) is on the road between its edges, where a desert road's sand is packed. */
  packed(x: number, z: number): boolean {
    return this.within(x, z, ROAD.half);
  }

  /** Whether something reaching `reach` m from (x, z) could touch a road as it's drawn, its edges included. */
  touches(x: number, z: number, reach: number): boolean {
    return this.within(x, z, ROAD.gravel + ROAD.edge + reach);
  }

  /** Whether (x, z) lies within `out` m of a road's middle, on the ground: false beneath a bridge. */
  private within(x: number, z: number, out: number): boolean {
    const road = this.by(x, z);
    return road !== null && road.distance(x, z) <= out && road.over(x, z) < 0.1;
  }

  /** What a road is made of by (x, z): asphalt down to the steppe, then ever more packed sand (see ASPHALT). */
  madeOf(x: number, z: number): 'asphalt' | 'sand' {
    const A = ASPHALT;
    if (-z <= A.from) return 'asphalt';
    if (-z >= A.to) return 'sand';
    return 0.5 + 0.5 * this.uneven(x / A.patch - 71.3, z / A.patch + 19.9) > smoothstep(A.from, A.to, -z) ? 'asphalt' : 'sand';
  }

  /** How far over the ground a road is by (x, z) (see Road.over); 0 away from them. */
  over(x: number, z: number): number {
    return this.by(x, z)?.over(x, z) ?? 0;
  }

  /** The height (m) of a bridge's deck at (x, z); NaN where there's none (see Road.deck). */
  deck(x: number, z: number): number {
    return this.by(x, z)?.deck(x, z, DECK_HALF) ?? NaN;
  }

  /** The height (m) of the road at (x, z), carried on past its edges; NaN away from the roads. */
  level(x: number, z: number): number {
    const road = this.by(x, z);
    return road && road.distance(x, z) < Infinity ? road.level(x, z) : NaN;
  }

  /** The deck's normal at (x, z), on a bridge. */
  deckNormal(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    const road = this.by(x, z)!;
    const e = 0.5;
    return out.set(road.level(x - e, z) - road.level(x + e, z), 2 * e, road.level(x, z - e) - road.level(x, z + e)).normalize();
  }

  /** Where to stand on the bridge at (x, z), facing the way the road goes down: its middle there, or `past` m beyond its lower end. */
  deckPose(x: number, z: number, past: number | null): { x: number; y: number; z: number; yaw: number } {
    const road = this.by(x, z)!;
    const L = road.line;
    let i = road.pointBy(x, z);
    if (past !== null) i = Math.min(L.count - 1, L.bridges.find((b) => i >= b.from - DECK_ENDS && i <= b.to + DECK_ENDS)!.to + Math.round(past / ROAD.spacing));
    return { x: L.x[i], y: road.level(L.x[i], L.z[i]), z: L.z[i], yaw: Math.atan2(-L.dx[i], -L.dz[i]) };
  }

  /** The parts of the roads worked out so far. */
  get known(): Iterable<Road> {
    return this.built.values();
  }

  /** Whether something reaching `margin` m from (x, z) stands clear of the roads (see ROAD.clear). */
  clearOf(x: number, z: number, margin = 0): boolean {
    return this.distance(x, z) > ROAD.clear + margin;
  }

  /** The ground's height (m) at (x, z), where it would lie at `natural` without a road (see Road.shape). */
  shape(x: number, z: number, natural: number): number {
    return this.by(x, z)?.shape(x, z, natural) ?? natural;
  }
}
