import type { NoiseFunction2D } from 'simplex-noise';
import { frameTimes } from '../frameTimes';
import type * as THREE from 'three';
import { makeNoise, smoothstep } from './noise';
import { layRoad, ROAD, ROAD_SPREAD, type RoadLine, type Steps } from './roadLine';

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

/** One of the roads (see ROAD). Pure, deterministic per seed. */
export class Road {
  /** The line's points within ROAD.reach of any spot in a cell, by cell. */
  private readonly near = new Map<number, number[]>();
  /** The spot last worked out (see at): each height and what's asked of it ask several times over. */
  private readonly last: RoadSpot = { x: NaN, z: NaN, distance: Infinity, along: 0, over: 0, height: 0 };

  private constructor(
    /** Which one: 0 down the middle, counted to the right and (−) to the left. */
    readonly index: number,
    readonly line: RoadLine,
    private readonly uneven: NoiseFunction2D,
  ) {}

  /**
   * Builds road `index`, a little at a time.
   * @param ground the lie of the land it's laid on, without its small bumps
   * @param uneven the noise its own bumps come from
   */
  static *build(index: number, seed: number, ground: (x: number, z: number) => number, uneven: NoiseFunction2D): Steps<Road> {
    const road = new Road(index, yield* layRoad(index, seed, ground), uneven);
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
    const toEnd = Math.min(s.along, this.line.count - 1 - s.along) * R.spacing;
    // How far the ground may lie from the road's height here: any way at all where it runs out.
    const give = R.bank * out + R.steepen * out * out + RUN_OUT_GIVE * (1 - smoothstep(0, R.runOut, toEnd));
    const road = this.level(x, z, s);
    // On a bridge the ground goes its own way beneath, only never up to the road.
    const most = road + give - R.bridge.under * s.over;
    const least = road - give - DEEP * s.over * s.over;
    const shaped = Math.min(most, Math.max(least, natural));
    return shaped + (natural - shaped) * smoothstep(R.blend, R.reach, s.distance);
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
/** How far (m) the ground may lie from the road's height where it ends: more than it ever does. */
const RUN_OUT_GIVE = 12;

function lookupKey(cx: number, cz: number): number {
  return cx * 1_000_003 + cz;
}

/**
 * How far ahead of the player roads are worked out (see Roads.prepare): any whose middle lies within
 * `aside` m to the side, from `before` m above the first of them. Far enough that it's there before anything asks about its ground:
 * the far view's tiles (1250 m, and half a tile, 128 m), whose trees keep clear of great oaks up to
 * 1080 m further on (see LANDMARKS.oak.cell), which keep clear of roads; and half a road's band
 * (ROAD_SPREAD, 664 m).
 */
const AHEAD = { aside: 3150, before: 3000 };

/** A bridge's deck goes on over the ground this many of the line's points past either end, so there's no gap where the ground falls away. */
export const DECK_ENDS = 2;
/** Half the width (m) of a bridge between its low walls: the asphalt is a little narrower on it. */
export const DECK_HALF = 3.9;

/**
 * All the roads (see ROAD), each worked out when it's first asked about: at once (≈0.2 s) if the
 * ground there is needed now, or ahead of time, a little every frame (see prepare). Pure,
 * deterministic per seed, whatever order they're asked in.
 */
export class Roads {
  private readonly built = new Map<number, Road>();
  private readonly building = new Map<number, Steps<Road>>();
  private readonly uneven: NoiseFunction2D;

  /** @param ground the lie of the land the roads are laid on, without its small bumps */
  constructor(
    private readonly seed: number,
    private readonly ground: (x: number, z: number) => number,
  ) {
    this.uneven = makeNoise(seed + 450);
  }

  /** The road that (x, z) may lie by; null where there can't be one. */
  by(x: number, z: number): Road | null {
    if (-z < ROAD.from - 2 * ROAD.reach || -z > ROAD.to + 2 * ROAD.reach) return null;
    const index = Math.round(x / ROAD.apart);
    if (Math.abs(x - index * ROAD.apart) > ROAD_SPREAD) return null;
    return this.built.get(index) ?? this.work(index, Infinity);
  }

  /** The roads that may reach into x0..x1, z0..z1, by index. */
  reaching(x0: number, x1: number, z0: number, z1: number): number[] {
    const out: number[] = [];
    if (-z0 < ROAD.from - 2 * ROAD.reach || -z1 > ROAD.to + 2 * ROAD.reach) return out;
    for (let i = Math.ceil((x0 - ROAD_SPREAD) / ROAD.apart); i * ROAD.apart <= x1 + ROAD_SPREAD; i++) out.push(i);
    return out;
  }

  /** Works on road `index` for up to `ms` ms; the road once it's done, else null. */
  work(index: number, ms: number): Road | null {
    return this.built.get(index) ?? frameTimes.time('roads', () => this.workOn(index, ms));
  }

  private workOn(index: number, ms: number): Road | null {
    let steps = this.building.get(index);
    if (!steps) this.building.set(index, (steps = Road.build(index, this.seed, this.ground, this.uneven)));
    const start = performance.now();
    do {
      const { done, value } = steps.next();
      if (!done) continue;
      this.building.delete(index);
      this.built.set(index, value);
      frameTimes.note(`road ${index} worked out${ms === Infinity ? ', all at once' : ''}`);
      return value;
    } while (performance.now() - start < ms);
    return null;
  }

  /** Works on the nearest road the player at (x, z) may soon see, for up to `ms` ms; false when they're all there. */
  prepare(x: number, z: number, ms: number): boolean {
    if (-z < ROAD.from - AHEAD.before || -z > ROAD.to + AHEAD.aside) return false;
    const middle = Math.round(x / ROAD.apart);
    const reach = Math.ceil(AHEAD.aside / ROAD.apart);
    let next: number | null = null;
    for (let i = middle - reach; i <= middle + reach; i++) {
      const off = Math.abs(i * ROAD.apart - x);
      if (off <= AHEAD.aside && !this.built.has(i) && (next === null || off < Math.abs(next * ROAD.apart - x))) next = i;
    }
    if (next === null) return false;
    this.work(next, ms);
    return true;
  }

  /** How far (m) (x, z) lies from the middle of a road; Infinity past ROAD.reach. */
  distance(x: number, z: number): number {
    return this.by(x, z)?.distance(x, z) ?? Infinity;
  }

  /** Whether the ground at (x, z) is asphalt: not beneath a bridge. */
  paved(x: number, z: number): boolean {
    const road = this.by(x, z);
    return road !== null && road.distance(x, z) <= ROAD.half && road.over(x, z) < 0.1;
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

  /** The roads worked out so far. */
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
