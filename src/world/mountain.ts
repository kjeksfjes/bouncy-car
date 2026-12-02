import type { NoiseFunction2D } from 'simplex-noise';
import { hash2, makeNoise, smoothstep } from './noise';

/**
 * Where the snowy mountain's own shape holds (m downhill, by fixed distance: the ground's shape
 * mustn't follow the biome shifts B makes): all of it down to `full`, easing into the forest's
 * valleys by `gone`. The Snowy forest biome begins at 1200 m (see BIOMES).
 */
export const MOUNTAIN_ZONE = { full: 1000, gone: 1400 };

/**
 * The snowy mountain's slope: steeper than the rest (≈23° against 18°), from `from[0]` m below the
 * spawn (full by `from[1]`, so the start stays gentle), back to the plain slope over MOUNTAIN_ZONE.
 * Rise over run on top of the plain slope. Feel values.
 */
const STEEPER = { extra: 0.1, from: [80, 250] as const };

/**
 * Bowls: wide basins with sharp ridges between them, in staggered rows down the slope. Each is
 * deepest a third of the way down, with a steep headwall above and a long, gentle run-out below
 * that meets the next row's headwalls at a rollover. Across, its walls are concave (a cirque:
 * flat floor, steepening to the rim), and where two bowls meet the ridge between them is sharp.
 * Feel values, tuned on relief maps (`node scripts/terrain-map.mjs --z 0 --size 1600`).
 */
const BOWLS = {
  /** The first row's headwalls (m below the spawn), and rows every `row` m, each bowl's ± `rowJitter`. */
  start: 150,
  row: 500,
  rowJitter: 110,
  /** A bowl runs this × `row` down the slope (per bowl, between these), so it reaches into the next row's headwalls. */
  length: [1.1, 1.3] as const,
  /** Deepest this share of the way down (per bowl, between these; the rest is the run-out). */
  deepest: [0.42, 0.55] as const,
  /** Bowls every `spacing` m across (each row shifted half of it), ± `jitter` × spacing. */
  spacing: 430,
  jitter: 0.15,
  /**
   * Half width, × spacing (per bowl, between these): mostly over a half, so neighbouring bowls cut
   * into each other in a sharp ridge; a narrow one leaves a broad shoulder beside it.
   */
  halfWidth: [0.46, 0.68] as const,
  /** Depth (m) below the ridges. */
  depth: [30, 55] as const,
  /**
   * Ragged rims: the spot is shifted up to ± `warp` m (noise at `warpScale` m) before the bowls
   * are read there, so no rim is a clean ellipse.
   */
  warp: 40,
  warpScale: 160,
  /**
   * Wall profile: the depression is depth × (1 − r^p), r 0 at the deepest point .. 1 at the rim,
   * so a higher p is a flatter floor under a steeper rim (steepest p × depth / radius, at the rim).
   * The wall facing downwind (lee: the wind piles snow over its rim) is steep at the top; the
   * wall facing into the wind (scoured) is gentler; the headwall and run-out between.
   */
  leeWall: 3,
  windWall: 1.6,
  headwall: 1.3,
  runOut: 1.6,
  /** The floor (for the environment: sheltered, gathering snow) is inside this share of the radius. */
  floor: 0.45,
  /**
   * Cornices: on a ridge, the wind builds a lip of snow out over the lee bowl. A heightfield can't
   * overhang, so it is a raised lip instead, `height` m (per bowl, between these) over the ridge,
   * just over the crest: it rises over the lee wall's first `out` m of fall (in height below the
   * ridge), holding the ridge's height as the wall falls away beneath it, then breaks off into the
   * bowl over the next `in` m. They come and go along the ridge: strength from noise at `scale` m,
   * past `from` (full by `to`). A neighbouring bowl less than `neighbour` m deep here counts as
   * plain ridge top.
   */
  cornice: { height: [1.5, 3] as const, out: 4, in: 6, scale: 90, from: -0.2, to: 0.3, neighbour: 2 },
};

/** What a bowl leaves at a spot (see Bowls.sample). */
export interface BowlSpot {
  /** How far (m) the ground lies below the ridges (negative up on a cornice). */
  below: number;
  /** Position up the deepest bowl's wall: < 0 on its floor, 0..1 up the wall, ≥ 1 on the rim. */
  flank: number;
  /** Distance (m) from that bowl's deepest point. */
  fromLine: number;
  /** That bowl's depth (m). */
  depth: number;
  /** How far (m) the ground lies above the next-deepest bowl here: 0 on the ridge between two. */
  ridgeGap: number;
}

/**
 * A bowl, laid out as its sampler sees the ground: the ground is read through a warp (see
 * BOWLS.warp), so in the world it lies up to that far off.
 */
export interface Bowl {
  /** Its row down the slope and column across, which name it. */
  row: number;
  column: number;
  /** The deepest point. */
  x: number;
  d: number;
  /** Radii (m) across, up the headwall and down the run-out. */
  half: number;
  head: number;
  tail: number;
  depth: number;
  /** The cornice's height (m). */
  cornice: number;
}

const _none: BowlSpot = { below: 0, flank: Infinity, fromLine: Infinity, depth: 0, ridgeGap: Infinity };

/**
 * The snowy mountain's own shape (see MOUNTAIN_ZONE): its steeper slope, and the bowls the
 * landforms take from it there instead of the valleys. A pure function of position.
 */
export class Mountain {
  /** Bowl per (row, column), by key: pure, so safe to keep. */
  private readonly bowls = new Map<number, Bowl>();
  private readonly warp: NoiseFunction2D;

  constructor(private readonly seed: number) {
    this.warp = makeNoise(seed + 400);
  }

  /** How much the mountain's shape holds at descent z (0..1), by fixed distance. */
  share(z: number): number {
    return 1 - smoothstep(MOUNTAIN_ZONE.full, MOUNTAIN_ZONE.gone, -z);
  }

  /**
   * The height (m, ≤ 0) the steeper slope adds at descent z, on top of the plain slope's. Its
   * integral in closed form: every spot further down sits that much lower.
   */
  steeper(z: number): number {
    const d = -z;
    return -STEEPER.extra * (rampIntegral(d, STEEPER.from[0], STEEPER.from[1]) - rampIntegral(d, MOUNTAIN_ZONE.full, MOUNTAIN_ZONE.gone));
  }

  /** The extra slope (rise over run) the mountain has at descent z. */
  extraSlope(z: number): number {
    return STEEPER.extra * smoothstep(STEEPER.from[0], STEEPER.from[1], -z) * this.share(z);
  }

  /** How far (m) the bowls sink the ground at (x, z), filling `spot` (see BowlSpot). */
  sample(x: number, z: number, spot: BowlSpot): number {
    const B = BOWLS;
    Object.assign(spot, _none);
    const wx = x / B.warpScale;
    const wz = z / B.warpScale;
    x += this.warp(wx, wz) * B.warp;
    const d = -z + this.warp(wx + 31.4, wz - 17.2) * B.warp;
    let deepest = 0;
    let second = 0;
    // Which way (−1 lee .. 1 windward, see below) the deepest two bowls' walls face here, and the
    // deepest's cornice; plain ridge top counts as windward.
    let deepSide = 1;
    let secondSide = 1;
    let deepLip = 0;
    // A bowl reaches up to rowJitter above its row's top, and length[1] × row below it.
    const r0 = Math.floor((d - B.start) / B.row);
    for (let r = r0 - 1; r <= r0 + 1; r++) {
      if (r < 0) continue;
      const shift = (r & 1) * 0.5;
      const c0 = Math.floor(x / B.spacing - shift);
      for (let c = c0 - 1; c <= c0 + 1; c++) {
        const b = this.bowl(r, c);
        const across = (x - b.x) / b.half;
        const along = (d - b.d) / (d < b.d ? b.head : b.tail);
        const rr = across * across + along * along;
        if (rr >= 1) continue;
        const rad = Math.sqrt(rr);
        // Lee or windward wall across (the wind blows toward +x: the wall west of the deepest point
        // faces downwind), headwall or run-out along, blended by direction.
        const side = rad > 1e-6 ? across / rad : 0;
        const wall = side < 0 ? B.leeWall : B.windWall;
        const end = d < b.d ? B.headwall : B.runOut;
        const p = end + (wall - end) * side * side;
        const sink = b.depth * (1 - Math.pow(rad, p));
        if (sink > deepest) {
          second = deepest;
          secondSide = deepSide;
          deepest = sink;
          deepSide = side;
          deepLip = b.cornice;
          spot.flank = (rad - B.floor) / (1 - B.floor);
          spot.fromLine = rad * b.half;
          spot.depth = b.depth;
        } else if (sink > second) {
          second = sink;
          secondSide = side;
        }
      }
    }
    // A neighbour only just below the ridge is as good as plain ridge top (windward), so the
    // cornice doesn't switch as its rim passes.
    const other = 1 + (secondSide - 1) * smoothstep(0, BOWLS.cornice.neighbour, second);
    const lip = this.cornice(x, z, deepest - second, deepSide, other, deepLip);
    spot.below = deepest - lip;
    spot.ridgeGap = deepest - second;
    return deepest - lip;
  }

  /**
   * The cornice's height (m) over the ground at a spot (see BOWLS.cornice): on the deepest bowl's
   * wall there, `into` m below the ridge with the next-deepest bowl (or plain ridge top), if that
   * wall faces downwind (`side` < 0) and the other way faces into the wind (`other` > 0).
   */
  private cornice(x: number, z: number, into: number, side: number, other: number, height: number): number {
    const C = BOWLS.cornice;
    if (side >= 0 || into >= C.out + C.in) return 0;
    const facing = side * side * smoothstep(0, 0.3, other);
    if (facing <= 0) return 0;
    // It rises over the wall's first `out` m of fall, cancelling it, and breaks off over the next `in` m.
    const lip = into <= C.out ? into + height * smoothstep(0, C.out, into) : (into + height) * smoothstep(C.out + C.in, C.out, into);
    return lip * facing * smoothstep(C.from, C.to, this.warp(x / C.scale - 71.3, z / C.scale + 5.9));
  }

  /**
   * The bowls whose deepest points lie between x0 and x1 across and descent d0 and d1 (m downhill),
   * in the bowls' own layout (see Bowl).
   */
  bowlsAround(x0: number, x1: number, d0: number, d1: number): Bowl[] {
    const B = BOWLS;
    const out: Bowl[] = [];
    const r0 = Math.max(0, Math.floor((d0 - B.start - B.row) / B.row));
    const r1 = Math.floor((d1 - B.start) / B.row) + 1;
    for (let r = r0; r <= r1; r++) {
      const shift = (r & 1) * 0.5;
      for (let c = Math.floor(x0 / B.spacing - shift) - 1; c <= Math.floor(x1 / B.spacing - shift) + 1; c++) {
        const b = this.bowl(r, c);
        if (b.x >= x0 && b.x < x1 && b.d >= d0 && b.d < d1) out.push(b);
      }
    }
    return out;
  }

  private bowl(r: number, c: number): Bowl {
    const B = BOWLS;
    const key = r * 100_003 + c;
    let b = this.bowls.get(key);
    if (b) return b;
    const h = (i: number) => hash2(r * 17 + i, c, this.seed + 401);
    const between = (range: readonly [number, number], i: number) => range[0] + h(i) * (range[1] - range[0]);
    const top = B.start + r * B.row + (h(2) * 2 - 1) * B.rowJitter;
    const length = B.row * between(B.length, 3);
    const deepest = between(B.deepest, 4);
    b = {
      row: r,
      column: c,
      x: (c + 0.5 + (r & 1) * 0.5 + (h(0) * 2 - 1) * B.jitter) * B.spacing,
      d: top + length * deepest,
      half: B.spacing * between(B.halfWidth, 5),
      head: length * deepest,
      tail: length * (1 - deepest),
      depth: between(B.depth, 1),
      cornice: between(B.cornice.height, 6),
    };
    if (this.bowls.size > 10_000) this.bowls.clear();
    this.bowls.set(key, b);
    return b;
  }
}

/** ∫₀^d smoothstep(a, b, x) dx, in closed form. */
function rampIntegral(d: number, a: number, b: number): number {
  if (d <= a) return 0;
  const w = b - a;
  if (d >= b) return w / 2 + (d - b);
  const t = (d - a) / w;
  return w * (t * t * t - (t * t * t * t) / 2);
}
