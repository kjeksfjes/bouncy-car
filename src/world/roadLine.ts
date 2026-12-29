import type { NoiseFunction2D } from 'simplex-noise';
import { GRASSLAND } from './biome';
import { hash2, makeNoise, smoothstep } from './noise';

/**
 * Old roads winding down the mountain, side by side across it: each a route found over the lie of
 * the land that keeps to about `grade`, so it swings back and forth across the slope and bends
 * round what's in its way, and is cut into the ground: dug into the uphill side, filled up on the
 * downhill side. Gentler and smoother than the ground beside it, but far longer than straight
 * down. They run through the whole grassland, and on through the desert as far as it goes, in wider
 * bends (see ROAD.desert). Laid out by fixed distance down the slope, not by the biome jumps B makes
 * (the ground's shape mustn't move under built chunks). Feel values, to be tuned.
 */
export const ROAD = {
  /** Where they start, and where the grassland's part of them ends and the desert's begins (m downhill). */
  from: GRASSLAND.from,
  to: GRASSLAND.to,
  /**
   * One road in every `apart` m across, the first down the middle (x = 0), the others up to
   * `shift` m off the middle of theirs. Each has a band to swing in, `across` m to either side at
   * its narrowest and widest (noise at `acrossScale` m), whose middle drifts by up to `drift` m
   * (at `driftScale` m).
   */
  apart: 2800,
  shift: 150,
  across: [150, 380] as readonly [number, number],
  acrossScale: 700,
  drift: 100,
  driftScale: 1500,
  /** Half the asphalt's width (m), and the level verge beside it: wider than a mesh cell's diagonal less a little, so the drawn ground lies flat under the asphalt. */
  half: 4,
  verge: 2,
  /** The gravel along the asphalt (loose sand along the desert's road) reaches this far (m) from the road's middle; its drawn edge, like the asphalt's, wanders up to `edge` m either way. */
  gravel: 5,
  edge: 0.45,
  /**
   * The route (see findRoute), on a grid of `cell` m. Rise over run past `grade` costs `over` × as
   * much again per unit of it, and `overSquared` × its square; the ground falling across the road
   * past `side` costs `sideCost` × (more digging). A bend costs `turn` m per rad², and none turns
   * more than `sharpest` rad at a grid point, so a hairpin takes two or more. Near its band's edge a
   * metre costs up to `stray` more, so it turns back where the ground suits it, not at the edge.
   */
  cell: 20,
  grade: 0.16,
  over: 30,
  overSquared: 400,
  side: 0.4,
  sideCost: 3,
  turn: 12,
  sharpest: 1.35,
  stray: 0.6,
  /**
   * Bridges: straight on over a hollow, `length` m from one side's ground to the other's (least,
   * most), falling or climbing at most `grade`, with the ground at least `depth` m below somewhere
   * and nowhere more than `poke` m above. One costs `toll` m of easy road on top of its length, so
   * they're few and where the way round is worse. The structure itself (see Bridge) spans where the
   * road ends up more than `from` m over the ground; the ground is left alone beneath it, eased into over
   * `ease` m at either end, and kept `under` m below the road.
   */
  bridge: { length: [56, 125] as const, grade: 0.13, depth: 7, poke: 0.8, toll: 25, from: 1.3, ease: 7, under: 1.8 },
  /** The line's points lie `spacing` m apart; its bends are rounded over `round` m along it, its rises and dips over `level` m. */
  spacing: 2,
  round: 11,
  level: 16,
  /**
   * Rises: about one in every `every` m of road, where it's straightest and falls least, a share
   * `chance` of them made. The road dips below where it would lie, climbs at `up` (rise over run) at
   * its steepest and tops out as far above it. `long` m is a rise's scale: most of the climb lies
   * within half of it either side of its middle, and the whole of it within REACH ×. None where the
   * road bends more than `bend` rad, or anywhere near falls more than `falls` or climbs by itself,
   * as it does over the ground's own dips.
   */
  rise: { every: 260, chance: 0.85, up: [0.05, 0.11] as const, long: [20, 32] as const, falls: 0.24, bend: 0.8 },
  /**
   * The banks: past the verge the ground may lie `bank` m higher or lower than the road per m out,
   * and `steepen` × the square of that distance more, so on steep ground they steepen until they
   * meet it. From `blend` m to `reach` m from the road's middle what's left of them goes over into
   * the ground, whatever the hillside.
   */
  bank: 0.5,
  steepen: 0.08,
  blend: 18,
  reach: 34,
  /** Where it starts it runs out into the ground beside it over this far (m). */
  runOut: 40,
  /**
   * The desert's part, instead of the above: straighter and steeper, in long easy bends, over the
   * dunes' passes rather than round every dune, with no bridges or rises of its own. Its banks lie
   * no steeper than sand does. The one goes over into the other from `blendIn[0]` to `blendIn[1]` m
   * before it begins.
   */
  desert: { across: [260, 380] as readonly [number, number], cell: 40, grade: 0.34, over: 8, overSquared: 40, side: 0.5, sideCost: 1, turn: 160, sharpest: 1, stray: 0.6, round: 30, level: 24, bank: 0.35, steepen: 0, blend: 14 },
  blendIn: [500, 200] as const,
  /**
   * The desert goes on for ever, so its roads are laid in parts about `part` m long, each worked out
   * on its own. Two parts meet where the road runs straight down for `straight` m either side, the
   * best such place within `shift` m up or down of the even spacing and `aside` m to the sides; each
   * part's line goes on `past` m into the next, further than ROAD.reach, so there's no seam.
   */
  parts: { part: 2400, straight: 160, shift: 400, aside: 200, past: 50 },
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
  /** How far the road has left the ground at each point: 0 on it .. 1 on a bridge. */
  over: Float64Array;
  bridges: Bridge[];
  /** The points this part of the road begins and ends at: past them the line goes on into the parts beside it. */
  from: number;
  to: number;
}

/** Where a part of a road begins, and the one before it ends. */
export interface Joint {
  x: number;
  /** m downhill. */
  down: number;
}

/** How far into the desert's way of doing things a road is at `down` m downhill (see ROAD.desert): 0 .. 1. */
export function desertRoad(down: number): number {
  return smoothstep(ROAD.to - ROAD.blendIn[0], ROAD.to - ROAD.blendIn[1], down);
}

/** A bridge: the structure reaches from one of the line's points to another. */
export interface Bridge {
  from: number;
  to: number;
}

/** A route's corner points [x, z], and which of them (the first of two) a bridge goes on from. */
interface Route {
  corners: [number, number][];
  bridges: number[];
}

/** The most (m) a road or its banks can lie off the middle of its own ROAD.apart m: the next one's must stay clear of it. */
export const ROAD_SPREAD = ROAD.shift + ROAD.drift + ROAD.across[1] + ROAD.reach;

function commonFactor(a: number, b: number): number {
  return b ? commonFactor(b, a % b) : Math.abs(a);
}

/** The ways a route may go from a grid point: to the points up to 3 cells off, one per direction. */
const WAYS: readonly { i: number; j: number; length: number; angle: number }[] = (() => {
  const out = [];
  for (let i = -3; i <= 3; i++) {
    for (let j = -3; j <= 3; j++) if (commonFactor(i, j) === 1) out.push({ i, j, length: Math.hypot(i, j), angle: Math.atan2(j, i) });
  }
  return out;
})();

/** A long piece of work, done a little at a time: each step is well under a millisecond or two, the last gives the result. */
export type Steps<T> = Generator<void, T, void>;

/** Where road `index` may swing at `down` m downhill: its band's middle (x) and half width (m). */
function band(index: number, down: number, seed: number, wander: NoiseFunction2D, across = ROAD.across): { middle: number; half: number } {
  const R = ROAD;
  const shift = index === 0 ? 0 : R.shift * (2 * hash2(index, 0, seed + 461) - 1);
  const drift = R.drift * wander(down / R.driftScale, index * 13.7);
  const half = across[0] + (across[1] - across[0]) * smoothstep(-0.6, 0.6, wander(down / R.acrossScale, index * 13.7 + 500));
  return { middle: index * R.apart + shift + drift, half };
}

/**
 * Where part `part` of road `index` begins (see ROAD.parts): the first at the top of the grassland,
 * the second where the grassland ends, the others where the way straight down is easiest.
 */
export function findJoint(index: number, part: number, seed: number, ground: (x: number, z: number) => number): Joint {
  const R = ROAD;
  const P = R.parts;
  const wander = makeNoise(seed + 462);
  const middle = (down: number, C: number) => Math.round(band(index, down, seed, wander).middle / C) * C;
  if (part === 0) return { x: middle(R.from, R.cell), down: R.from };
  const C = R.desert.cell;
  const nominal = R.to + (part - 1) * P.part;
  const shift = part === 1 ? 0 : P.shift;
  const best: Joint = { x: 0, down: nominal };
  let least = Infinity;
  for (let down = nominal - shift; down <= nominal + shift; down += 2 * C) {
    const x0 = middle(down, C);
    // The grassland's band may be narrower.
    const aside = part === 1 ? Math.floor(R.across[0] / C) * C : P.aside;
    for (let x = x0 - aside; x <= x0 + aside; x += C) {
      let cost = 0;
      let last = NaN;
      for (let d = -P.straight; d <= P.straight; d += C) {
        const h = ground(x, -(down + d));
        // Falling as the mountain does is best: neither steep nor climbing.
        if (d > -P.straight) cost += ((last - h) / C - MOUNTAIN_FALL) ** 2;
        last = h;
      }
      if (cost < least) {
        least = cost;
        best.x = x;
        best.down = down;
      }
    }
  }
  return best;
}

/** What the mountain falls on the whole (rise over run), dunes and descents aside. */
const MOUNTAIN_FALL = 0.32;

/**
 * The cheapest way down over the ground from joint `top` to joint `foot` for a part of road `index`
 * (see ROAD.cell), as corner points [x, z]: Dijkstra's search over the grid's points and the way
 * each was reached, so bends can cost. Straight down to and from a joint with another part.
 */
function* findRoute(index: number, part: number, top: Joint, foot: Joint, seed: number, ground: (x: number, z: number) => number): Steps<Route> {
  const desert = part > 0;
  const R = desert ? { ...ROAD, ...ROAD.desert } : ROAD;
  const C = R.cell;
  const downFrom = top.down + (desert ? R.parts.straight : 0);
  const downTo = foot.down - R.parts.straight;
  const half = Math.ceil((R.shift + R.drift + R.across[1]) / C);
  const w = 2 * half + 1;
  const rows = Math.round((downTo - downFrom) / C) + 1;
  const x0 = Math.round((index * R.apart) / C - half) * C;
  const wander = makeNoise(seed + 462);
  const bands = Array.from({ length: rows }, (_, j) => band(index, downFrom + j * C, seed, wander, R.across));
  /** The ground's height at a grid point, worked out when first asked. */
  const h = new Float64Array(w * rows).fill(NaN);
  const height = (o: number) => {
    if (Number.isNaN(h[o])) h[o] = ground(x0 + (o % w) * C, -(downFrom + Math.floor(o / w) * C));
    return h[o];
  };
  /** The ground's height between grid points (cells). */
  const between = (x: number, y: number) => {
    const i = Math.min(w - 2, Math.floor(x));
    const j = Math.min(rows - 2, Math.floor(y));
    const tx = x - i;
    const ty = y - j;
    const o = j * w + i;
    return (height(o) * (1 - tx) + height(o + 1) * tx) * (1 - ty) + (height(o + w) * (1 - tx) + height(o + w + 1) * tx) * ty;
  };
  /** How far out in its band a grid point lies: 0 its middle .. 1 its edge. */
  const outward = (i: number, j: number) => Math.abs(x0 + i * C - bands[j].middle) / bands[j].half;
  const K = WAYS.length;
  /** The bend's cost from way k to way q; Infinity where it's too sharp. */
  const bends = new Float64Array(K * K);
  for (let k = 0; k < K; k++) {
    for (let q = 0; q < K; q++) {
      const turn = Math.abs(((WAYS[q].angle - WAYS[k].angle + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
      bends[k * K + q] = turn > R.sharpest ? Infinity : R.turn * turn * turn;
    }
  }
  /** What going way q from point n costs, in m of easy road; NaN until worked out, Infinity out of its band. */
  const costs = new Float64Array(w * rows * K).fill(NaN);
  const cost = (n: number, q: number): number => {
    const known = costs[n * K + q];
    if (!Number.isNaN(known)) return known;
    const way = WAYS[q];
    const i = n % w;
    const j = (n - i) / w;
    const [a, b] = [i + way.i, j + way.j];
    let out = Infinity;
    const outside = a >= 0 && b >= 0 && a < w && b < rows ? outward(a, b) : Infinity;
    if (outside <= 1) {
      // In pieces of about a cell, so it can't leap over a gully or a drop.
      const pieces = Math.max(1, Math.round(way.length));
      const piece = (way.length * C) / pieces;
      out = 0;
      let from = height(n);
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
        out += piece * (1 + R.stray * outside ** 4 + R.over * over + R.overSquared * over * over + R.sideCost * Math.max(0, side - R.side));
        from = to;
      }
    }
    costs[n * K + q] = out;
    return out;
  };

  /** What a bridge from point n on along way q, `times` its length, costs; Infinity where none goes. */
  const B = R.bridge;
  const bridge = (n: number, q: number, times: number): number => {
    const way = WAYS[q];
    const length = way.length * times * C;
    const i = n % w;
    const j = (n - i) / w;
    const [a, b] = [i + way.i * times, j + way.j * times];
    if (a < 0 || b < 0 || a >= w || b >= rows || outward(a, b) > 1) return Infinity;
    const [h0, h1] = [height(n), height(b * w + a)];
    if (Math.abs(h1 - h0) > B.grade * length) return Infinity;
    const pieces = Math.round(length / 10);
    let deepest = 0;
    for (let p = 1; p < pieces; p++) {
      const t = p / pieces;
      const air = h0 + (h1 - h0) * t - between(i + (a - i) * t, j + (b - j) * t);
      if (air < -B.poke) return Infinity;
      deepest = Math.max(deepest, air);
    }
    return deepest < B.depth ? Infinity : B.toll + length;
  };

  const best = new Float64Array(w * rows * K).fill(Infinity);
  const from = new Int32Array(w * rows * K).fill(-1);
  const queue = new Queue();
  // From the top any way downhill, from another part straight down, as it came.
  const start = Math.round((top.x - x0) / C);
  const straight = WAYS.findIndex((way) => way.i === 0 && way.j === 1);
  const goal = ((rows - 1) * w + Math.round((foot.x - x0) / C)) * K + straight;
  for (let k = 0; k < K; k++) {
    if (desert ? k !== straight : WAYS[k].j <= 0) continue;
    best[start * K + k] = 0;
    queue.push(0, start * K + k);
  }
  /** Goes on with the search for up to `most` states; the state that got there, or −1. Apart from the steps' own loop, which the browser doesn't speed up. */
  const search = (most: number): number => {
    for (let count = 0; count < most && queue.size > 0; count++) {
      const state = queue.pop();
      const so = queue.lastKey;
      if (so > best[state]) continue;
      const k = state % K;
      const n = (state - k) / K;
      if (state === goal) return state;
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
      if (desert) continue;
      // Straight on over a hollow.
      const way = WAYS[k];
      for (let times = 2; way.length * times * C <= B.length[1]; times++) {
        if (way.length * times * C < B.length[0]) continue;
        const total = so + bridge(n, k, times);
        const to = (n + times * (way.j * w + way.i)) * K + k;
        if (total < Infinity && total < best[to]) {
          best[to] = total;
          from[to] = state;
          queue.push(total, to);
        }
      }
    }
    return -1;
  };
  while (queue.size > 0) {
    const last = search(150);
    if (last >= 0) {
      const corners: [number, number][] = [];
      const bridges: number[] = [];
      let before: [number, number] | null = null;
      for (let s = last; s >= 0; s = from[s]) {
        const point = (s - (s % K)) / K;
        const i = point % w;
        const j = (point - i) / w;
        // Longer than any way goes in one: a bridge from here (the route is read backwards).
        if (before && Math.hypot(before[0] - i, before[1] - j) > 0 && commonFactor(before[0] - i, before[1] - j) > 1) bridges.push(corners.length);
        before = [i, j];
        corners.push([x0 + i * C, -(downFrom + j * C)]);
      }
      return { corners: corners.reverse(), bridges: bridges.map((c) => corners.length - 1 - c) };
    }
    yield;
  }
  throw new Error(`No way down for road ${index}, part ${part}`);
}

/**
 * Turns a route's corners into the road's line: evenly spaced points, bends and heights rounded off
 * (see ROAD.round, ROAD.level). It's laid on past the joints with other parts, far enough that both
 * parts round it off alike there, and then cut down to ROAD.parts.past.
 */
function* layLine({ corners: between, bridges: over }: Route, index: number, part: number, top: Joint, foot: Joint, seed: number, ground: (x: number, z: number) => number): Steps<RoadLine> {
  const R = ROAD;
  const before = part > 0 ? 1 : 0;
  const lead = R.parts.past + LEAD_MORE;
  const route: [number, number][] = [...between, [foot.x, -(foot.down + lead)]];
  if (before) route.unshift([top.x, -(top.down - lead)]);
  const bridges = over.map((c) => c + before);
  const rough = resample(route.map((p) => p[1]), route, R.spacing);
  /** How far (in points) the bends are rounded, by how far down each point lies. */
  const round = rough.map((v) => mix(R.round, R.desert.round, desertRoad(-v)) / R.spacing);
  const x = blur(resample(route.map((p) => p[0]), route, R.spacing), round);
  yield;
  const z = blur(rough, round);
  yield;
  // Rounding shortens the bends: space the points evenly again.
  const smooth = Array.from(x, (v, i): [number, number] => [v, z[i]]);
  const lx = resample(smooth.map((p) => p[0]), smooth, R.spacing);
  const lz = resample(smooth.map((p) => p[1]), smooth, R.spacing);
  const count = lx.length;
  const heights = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    heights[i] = ground(lx[i], lz[i]);
    if (i % 150 === 0) yield;
  }
  // Along (in points of the line) to each corner: the bends' rounding shortens it a little.
  const cornerAt = alongTo(smooth);
  const corner = alongTo(route);
  const point = (c: number) => Math.min(count - 1, Math.round(cornerAt[Math.min(smooth.length - 1, Math.round(corner[c] / R.spacing))] / R.spacing));
  const spans = bridges.map((c) => ({ from: point(c), to: point(c + 1) })).sort((a, b) => a.from - b.from);
  // Over a hollow it goes straight from side to side.
  for (const { from, to } of spans) for (let i = from + 1; i < to; i++) heights[i] = heights[from] + ((heights[to] - heights[from]) * (i - from)) / (to - from);
  const y = blur(heights, lz.map((v) => mix(R.level, R.desert.level, desertRoad(-v)) / R.spacing));
  yield;
  const dx = new Float64Array(count);
  const dz = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(count - 1, i + 1);
    const length = Math.hypot(lx[b] - lx[a], lz[b] - lz[a]);
    dx[i] = (lx[b] - lx[a]) / length;
    dz[i] = (lz[b] - lz[a]) / length;
  }
  // Cut the extra off.
  const extra = Math.round(LEAD_MORE / R.spacing);
  const past = Math.round(R.parts.past / R.spacing);
  const cut = (values: Float64Array) => values.slice(before * extra, count - extra);
  const left = count - (1 + before) * extra;
  const line: RoadLine = { count: left, x: cut(lx), z: cut(lz), y: cut(y), dx: cut(dx), dz: cut(dz), over: new Float64Array(left), bridges: [], from: before * past, to: left - 1 - past };
  if (part > 0) return line;
  addRises(line, spans, index, seed);
  for (const span of spans) addBridge(line, span, ground);
  return line;
}

/** How much further (m) than ROAD.parts.past a line is laid before it's cut: the rounding's reach (see blur). */
const LEAD_MORE = 80;

/** Puts the bridge up over a span of the line, where the road is well over the ground (see ROAD.bridge). */
function addBridge(line: RoadLine, span: Bridge, ground: (x: number, z: number) => number): void {
  const B = ROAD.bridge;
  const above = (i: number) => line.y[i] - ground(line.x[i], line.z[i]);
  let from = span.from;
  let to = span.to;
  while (from < to && above(from) < B.from) from++;
  while (to > from && above(to) < B.from) to--;
  // The hollow may be gone, the road rounded off into it.
  if ((to - from) * ROAD.spacing < B.length[0] / 3) return;
  line.bridges.push({ from, to });
  for (let i = from; i <= to; i++) line.over[i] = smoothstep(0, B.ease, Math.min(i - from, to - i) * ROAD.spacing);
}

/** How far (× its `long`) either side of its middle a rise reaches: past it there's next to nothing left of it. */
const REACH = 3;

/** Gives the road its rises (see ROAD.rise). */
function addRises(line: RoadLine, spans: readonly Bridge[], index: number, seed: number): void {
  const R = ROAD.rise;
  const { y, dx, dz } = line;
  const step = ROAD.spacing;
  const span = Math.round(R.every / step);
  /** Whether the road falls steadily within `near` points of point i: neither too steeply nor climbing. */
  const even = (i: number, near: number) => {
    for (let j = i - near; j < i + near; j++) if (y[j + 1] > y[j] || y[j] - y[j + 1] > R.falls * step) return false;
    return true;
  };
  // Not by the joint with the next part, which doesn't have them.
  const last = line.to - Math.round(ROAD.parts.straight / step);
  for (let s = 0; (s + 1) * span < last; s++) {
    const draw = (n: number) => hash2(index * 4001 + s, n, seed + 463);
    if (draw(0) >= R.chance) continue;
    const long = R.long[0] + (R.long[1] - R.long[0]) * draw(1);
    const reach = Math.ceil((REACH * long) / step);
    const near = Math.round((1.5 * long) / step);
    let middle = -1;
    let fall = 0;
    let least = Infinity;
    for (let i = Math.max(s * span, reach); i < Math.min((s + 1) * span, last - reach); i++) {
      const down = (y[i - near] - y[i + near]) / (2 * near * step);
      const bend = Math.acos(Math.min(1, dx[i - near] * dx[i + near] + dz[i - near] * dz[i + near]));
      const score = down / R.falls + bend / R.bend;
      if (bend <= R.bend && score < least && even(i, near) && spans.every((b) => i + reach < b.from || i - reach > b.to)) {
        least = score;
        middle = i;
        fall = down;
      }
    }
    if (middle < 0) continue;
    // A bell curve's slope: below, up through its middle, above. It climbs `up` on top of undoing the fall.
    const climb = fall + R.up[0] + (R.up[1] - R.up[0]) * draw(2);
    for (let i = middle - reach; i <= middle + reach; i++) {
      const t = ((i - middle) * step) / long;
      y[i] += climb * long * t * Math.exp((-t * t) / 2);
    }
  }
}

/** How far (m) along `path` each of its corners lies. */
function alongTo(path: readonly (readonly [number, number])[]): number[] {
  const at = [0];
  for (let i = 1; i < path.length; i++) at.push(at[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  return at;
}

/** `values` at the corners of `path`, read off about every `spacing` m along it, from its one end to the other. */
function resample(values: readonly number[], path: readonly (readonly [number, number])[], spacing: number): Float64Array {
  const at = alongTo(path);
  const count = Math.round(at[at.length - 1] / spacing) + 1;
  const step = at[at.length - 1] / (count - 1);
  const out = new Float64Array(count);
  for (let k = 0, i = 1; k < count; k++) {
    while (i < path.length - 1 && at[i] < k * step) i++;
    const t = (k * step - at[i - 1]) / (at[i] - at[i - 1]);
    out[k] = values[i - 1] + (values[i] - values[i - 1]) * t;
  }
  return out;
}

/** `values` blurred along (Gaussian, each by its own `sigmas`, in points), its ends kept in place: past them it goes on mirrored through them. */
function blur(values: Float64Array, sigmas: Float64Array): Float64Array {
  const last = values.length - 1;
  const read = (i: number) => (i < 0 ? 2 * values[0] - values[Math.min(last, -i)] : i > last ? 2 * values[last] - values[Math.max(0, 2 * last - i)] : values[i]);
  return values.map((_, i) => {
    const sigma = sigmas[i];
    const reach = Math.ceil(3 * sigma);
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

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Finds the way down the ground (without its small bumps) for part `part` of road `index`, from joint `top` to joint `foot`, and lays its line. */
export function* layRoad(index: number, part: number, top: Joint, foot: Joint, seed: number, ground: (x: number, z: number) => number): Steps<RoadLine> {
  return yield* layLine(yield* findRoute(index, part, top, foot, seed, ground), index, part, top, foot, seed, ground);
}
