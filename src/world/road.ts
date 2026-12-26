import type { NoiseFunction2D } from 'simplex-noise';
import { makeNoise, smoothstep } from './noise';

/**
 * An old road winding down the mountain: a route found over the lie of the land that keeps to
 * about `grade`, so it swings back and forth across the slope and bends round what's in its way,
 * and is cut into the ground: dug into the uphill side, filled up on the downhill side. Gentler and
 * smoother than the ground beside it, but far longer than straight down. One stretch, in the
 * grassland. Laid out by fixed distance down the slope, not by the biome jumps B makes (the ground's
 * shape mustn't move under built chunks). Feel values, to be tuned.
 */
export const ROAD = {
  /** Where it starts and ends (m downhill), and how far (m) across it may swing either side of x = 0. */
  from: 6400,
  to: 8300,
  across: 280,
  /** Half the asphalt's width (m), and the level verge beside it: wider than a mesh cell's diagonal less a little, so the drawn ground lies flat under the asphalt. */
  half: 4,
  verge: 2,
  /**
   * The route (see findRoute), on a grid of `cell` m. Rise over run past `grade` costs `over` × as
   * much again per unit of it, and `overSquared` × its square; the ground falling across the road
   * past `side` costs `sideCost` × (more digging). A bend costs `turn` m per rad², and none turns
   * more than `sharpest` rad at a grid point, so a hairpin takes two or more.
   */
  cell: 20,
  grade: 0.16,
  over: 30,
  overSquared: 400,
  side: 0.4,
  sideCost: 3,
  turn: 12,
  sharpest: 1.35,
  /** The line's points lie `spacing` m apart; its bends are rounded over `round` m along it, its rises and dips over `level` m. */
  spacing: 2,
  round: 11,
  level: 22,
  /**
   * The banks: past the verge the ground may lie `bank` m higher or lower than the road per m out,
   * and `steepen` × the square of that distance more, so on steep ground they steepen until they
   * meet it, by `reach` m from the road's middle.
   */
  bank: 0.5,
  steepen: 0.035,
  reach: 34,
  /** At its ends it runs out into the ground beside it over this far (m). */
  runOut: 40,
  /** Its own unevenness: how high (m) and how long (m) the slow heaves and the small bumps are. */
  heave: [0.12, 26] as const,
  bumps: [0.04, 7] as const,
  /** Trees, boulders and landmarks stand at least this far (m) from its middle. */
  clear: 8.5,
};

/** The road's line: points ROAD.spacing m apart, each with the road's height there and which way it runs (unit). */
export interface RoadLine {
  count: number;
  x: Float64Array;
  z: Float64Array;
  y: Float64Array;
  dx: Float64Array;
  dz: Float64Array;
}

/** Where a spot lies to the road: how far (m) from its middle line, how far along it (in points of the line), and the road's height there. */
interface RoadSpot {
  x: number;
  z: number;
  distance: number;
  along: number;
  height: number;
}

/** Side (m) of the cells the line's points are looked up by. */
const LOOKUP = 16;

/** The road (see ROAD). Pure, deterministic per seed. */
export class Road {
  readonly line: RoadLine;
  /** The line's points within ROAD.reach of any spot in a cell, by cell. */
  private readonly near = new Map<number, number[]>();
  private readonly uneven: NoiseFunction2D;
  /** The spot last worked out (see at): each height and what's asked of it ask several times over. */
  private readonly last: RoadSpot = { x: NaN, z: NaN, distance: Infinity, along: 0, height: 0 };

  /** @param ground the lie of the land the road is laid on, without its small bumps */
  constructor(seed: number, ground: (x: number, z: number) => number) {
    this.uneven = makeNoise(seed + 450);
    this.line = layLine(findRoute(ground), ground);
    const reach = ROAD.reach;
    for (let i = 0; i < this.line.count; i++) {
      const x = this.line.x[i];
      const z = this.line.z[i];
      for (let cz = Math.floor((z - reach) / LOOKUP); cz <= Math.floor((z + reach) / LOOKUP); cz++) {
        for (let cx = Math.floor((x - reach) / LOOKUP); cx <= Math.floor((x + reach) / LOOKUP); cx++) {
          const key = lookupKey(cx, cz);
          const list = this.near.get(key);
          if (list) list.push(i);
          else this.near.set(key, [i]);
        }
      }
    }
  }

  /** How far (m) (x, z) lies from the road's middle; Infinity past ROAD.reach. */
  distance(x: number, z: number): number {
    return this.at(x, z).distance;
  }

  /** Whether (x, z) is on the asphalt. */
  paved(x: number, z: number): boolean {
    return this.at(x, z).distance <= ROAD.half;
  }

  /** Whether something reaching `margin` m from (x, z) stands clear of the road (see ROAD.clear). */
  clearOf(x: number, z: number, margin = 0): boolean {
    return this.at(x, z).distance > ROAD.clear + margin;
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
    const road = s.height + R.heave[0] * this.uneven(x / R.heave[1], z / R.heave[1]) + R.bumps[0] * this.uneven(x / R.bumps[1] + 37.1, z / R.bumps[1] - 11.7);
    return Math.min(road + give, Math.max(road - give, natural));
  }

  private at(x: number, z: number): RoadSpot {
    const out = this.last;
    if (x === out.x && z === out.z) return out;
    out.x = x;
    out.z = z;
    out.distance = Infinity;
    out.along = 0;
    out.height = 0;
    if (-z < ROAD.from - 2 * ROAD.reach || -z > ROAD.to + 2 * ROAD.reach) return out;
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
      weights += w;
    }
    if (best >= ROAD.reach * ROAD.reach) return out;
    // Square to the line, not to the nearest point: the points lie a step apart.
    const past = (x - L.x[nearest]) * L.dx[nearest] + (z - L.z[nearest]) * L.dz[nearest];
    const step = ROAD.spacing / 2;
    out.distance = Math.sqrt(Math.max(0, best - Math.min(past * past, step * step)));
    out.along = along / weights;
    out.height = height / weights;
    return out;
  }
}

/** How close (m²) to a point of the line its weight stops growing (see Road.at): about its spacing, so the points don't show. */
const SOFTEN = 9;
/** How far (m) the ground may lie from the road's height where it ends: more than it ever does. */
const RUN_OUT_GIVE = 12;

function lookupKey(cx: number, cz: number): number {
  return cx * 1_000_003 + cz;
}

/** The ways a route may go from a grid point: to the points up to 3 cells off, one per direction. */
const WAYS: readonly { i: number; j: number; length: number; angle: number }[] = (() => {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const out = [];
  for (let i = -3; i <= 3; i++) {
    for (let j = -3; j <= 3; j++) if (gcd(Math.abs(i), Math.abs(j)) === 1) out.push({ i, j, length: Math.hypot(i, j), angle: Math.atan2(j, i) });
  }
  return out;
})();

/**
 * The cheapest way down over the ground from ROAD.from to ROAD.to (see ROAD.cell), as corner points
 * [x, z]: Dijkstra's search over the grid's points and the way each was reached, so bends can cost.
 */
function findRoute(ground: (x: number, z: number) => number): [number, number][] {
  const R = ROAD;
  const C = R.cell;
  const half = Math.round(R.across / C);
  const w = 2 * half + 1;
  const rows = Math.round((R.to - R.from) / C) + 1;
  const h = new Float64Array(w * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < w; i++) h[j * w + i] = ground((i - half) * C, -(R.from + j * C));
  /** The ground's height between grid points (cells). */
  const between = (x: number, y: number) => {
    const i = Math.min(w - 2, Math.floor(x));
    const j = Math.min(rows - 2, Math.floor(y));
    const tx = x - i;
    const ty = y - j;
    const o = j * w + i;
    return (h[o] * (1 - tx) + h[o + 1] * tx) * (1 - ty) + (h[o + w] * (1 - tx) + h[o + w + 1] * tx) * ty;
  };
  const K = WAYS.length;
  /** The bend's cost from way k to way q; Infinity where it's too sharp. */
  const bends = new Float64Array(K * K);
  for (let k = 0; k < K; k++) {
    for (let q = 0; q < K; q++) {
      const turn = Math.abs(((WAYS[q].angle - WAYS[k].angle + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
      bends[k * K + q] = turn > R.sharpest ? Infinity : R.turn * turn * turn;
    }
  }
  /** What going way q from point n costs, in m of easy road; NaN until worked out, Infinity off the grid. */
  const costs = new Float64Array(w * rows * K).fill(NaN);
  const cost = (n: number, q: number): number => {
    const known = costs[n * K + q];
    if (!Number.isNaN(known)) return known;
    const way = WAYS[q];
    const i = n % w;
    const j = (n - i) / w;
    const [a, b] = [i + way.i, j + way.j];
    let out = Infinity;
    if (a >= 0 && b >= 0 && a < w && b < rows) {
      // In pieces of about a cell, so it can't leap over a gully or a drop.
      const pieces = Math.max(1, Math.round(way.length));
      const piece = (way.length * C) / pieces;
      out = 0;
      let from = h[n];
      for (let p = 1; p <= pieces; p++) {
        const x = i + (way.i * p) / pieces;
        const y = j + (way.j * p) / pieces;
        const to = between(x, y);
        const over = Math.max(0, Math.abs(to - from) / piece - R.grade);
        // Across it, half a cell to either side.
        const sx = (-way.j / way.length) * 0.5;
        const sy = (way.i / way.length) * 0.5;
        const inside = (v: number, most: number) => Math.min(most, Math.max(0, v));
        const side = Math.abs(between(inside(x + sx, w - 1), inside(y + sy, rows - 1)) - between(inside(x - sx, w - 1), inside(y - sy, rows - 1))) / C;
        out += piece * (1 + R.over * over + R.overSquared * over * over + R.sideCost * Math.max(0, side - R.side));
        from = to;
      }
    }
    costs[n * K + q] = out;
    return out;
  };

  const best = new Float64Array(w * rows * K).fill(Infinity);
  const from = new Int32Array(w * rows * K).fill(-1);
  const queue = new Queue();
  // It may set off any way downhill.
  for (let k = 0; k < K; k++) {
    if (WAYS[k].j <= 0) continue;
    best[half * K + k] = 0;
    queue.push(0, half * K + k);
  }
  while (queue.size > 0) {
    const state = queue.pop();
    const so = queue.lastKey;
    if (so > best[state]) continue;
    const k = state % K;
    const n = (state - k) / K;
    if (n >= (rows - 1) * w) {
      const route: [number, number][] = [];
      for (let s = state; s >= 0; s = from[s]) {
        const point = (s - (s % K)) / K;
        const i = point % w;
        route.push([(i - half) * C, -(R.from + ((point - i) / w) * C)]);
      }
      return route.reverse();
    }
    for (let q = 0; q < K; q++) {
      const bend = bends[k * K + q];
      if (bend === Infinity) continue;
      const total = so + bend + cost(n, q);
      const to = (n + WAYS[q].j * w + WAYS[q].i) * K + q;
      if (total < Infinity && total < best[to]) {
        best[to] = total;
        from[to] = state;
        queue.push(total, to);
      }
    }
  }
  throw new Error('No way down for the road');
}

/** Turns a route's corners into the road's line: evenly spaced points, bends and heights rounded off (see ROAD.round, ROAD.level). */
function layLine(route: readonly [number, number][], ground: (x: number, z: number) => number): RoadLine {
  const R = ROAD;
  const x = blur(resample(route.map((p) => p[0]), route, R.spacing), R.round / R.spacing);
  const z = blur(resample(route.map((p) => p[1]), route, R.spacing), R.round / R.spacing);
  // Rounding shortens the bends: space the points evenly again.
  const smooth = Array.from(x, (v, i): [number, number] => [v, z[i]]);
  const lx = resample(smooth.map((p) => p[0]), smooth, R.spacing);
  const lz = resample(smooth.map((p) => p[1]), smooth, R.spacing);
  const count = lx.length;
  const y = blur(Float64Array.from(lx, (v, i) => ground(v, lz[i])), R.level / R.spacing);
  const dx = new Float64Array(count);
  const dz = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(count - 1, i + 1);
    const length = Math.hypot(lx[b] - lx[a], lz[b] - lz[a]);
    dx[i] = (lx[b] - lx[a]) / length;
    dz[i] = (lz[b] - lz[a]) / length;
  }
  return { count, x: lx, z: lz, y, dx, dz };
}

/** `values` at the corners of `path`, read off every `spacing` m along it. */
function resample(values: readonly number[], path: readonly (readonly [number, number])[], spacing: number): Float64Array {
  const at = [0];
  for (let i = 1; i < path.length; i++) at.push(at[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  const count = Math.floor(at[at.length - 1] / spacing) + 1;
  const out = new Float64Array(count);
  for (let k = 0, i = 1; k < count; k++) {
    while (i < path.length - 1 && at[i] < k * spacing) i++;
    const t = (k * spacing - at[i - 1]) / (at[i] - at[i - 1]);
    out[k] = values[i - 1] + (values[i] - values[i - 1]) * t;
  }
  return out;
}

/** `values` blurred along (Gaussian, `sigma` in points), its ends kept in place: past them it goes on mirrored through them. */
function blur(values: Float64Array, sigma: number): Float64Array {
  const reach = Math.ceil(3 * sigma);
  const last = values.length - 1;
  const read = (i: number) => (i < 0 ? 2 * values[0] - values[Math.min(last, -i)] : i > last ? 2 * values[last] - values[Math.max(0, 2 * last - i)] : values[i]);
  return values.map((_, i) => {
    let sum = 0;
    let weights = 0;
    for (let k = -reach; k <= reach; k++) {
      const w = Math.exp(-(k * k) / (2 * sigma * sigma));
      sum += w * read(i + k);
      weights += w;
    }
    return sum / weights;
  });
}

/** A smallest-first queue of numbers by key (a binary heap). */
class Queue {
  private readonly keys: number[] = [];
  private readonly values: number[] = [];
  /** The key of what was popped last. */
  lastKey = 0;

  get size(): number {
    return this.keys.length;
  }

  push(key: number, value: number): void {
    const { keys, values } = this;
    let i = keys.length;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (keys[up] <= key) break;
      keys[i] = keys[up];
      values[i] = values[up];
      i = up;
    }
    keys[i] = key;
    values[i] = value;
  }

  pop(): number {
    const { keys, values } = this;
    const out = values[0];
    this.lastKey = keys[0];
    const key = keys.pop()!;
    const value = values.pop()!;
    const n = keys.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let down = 2 * i + 1;
        if (down >= n) break;
        if (down + 1 < n && keys[down + 1] < keys[down]) down++;
        if (keys[down] >= key) break;
        keys[i] = keys[down];
        values[i] = values[down];
        i = down;
      }
      keys[i] = key;
      values[i] = value;
    }
    return out;
  }
}
