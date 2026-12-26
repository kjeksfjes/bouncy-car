import type { NoiseFunction2D } from 'simplex-noise';
import { hash2, makeNoise, smoothstep } from './noise';

/**
 * Where the snowy forest's own shape holds (m downhill, by fixed distance: the ground's shape
 * mustn't follow the biome shifts B makes): growing in over `from` (as the mountain's bowls give
 * way, see MOUNTAIN_ZONE), easing out over `to` into the thaw (which begins at 3500 m, see
 * BIOMES).
 */
export const FOREST_ZONE = { from: [1250, 1550] as const, to: [3300, 3800] as const };

/**
 * The forest's lie of the land. Feel values, tuned on relief maps
 * (`node scripts/terrain-map.mjs --z 1200,2400 --size 1200`).
 * - Gentler: `gentler` less rise over run than the plain slope (≈16° against 18°).
 * - Rolls: the slope comes in steps down the fall line, a long bench, then a steep roll over onto
 *   the next, the roll the last `roll` of each step: about every `period` m, the steps' phase
 *   pushed about by `vary` steps with noise at `varyScale` m (so some come closer, some further
 *   apart) and by `wanderBy` steps with noise at `wander` m across (`wanderAlong` m down), so the
 *   rolls curve across the slope. Both kept small enough that the phase moves on down the slope
 *   and a bench keeps falling (on seed 1977 the rolls alone rise anywhere for 0.6 % of 2 m steps
 *   down, at most a 7 % grade: lost under the rest of the ground). How stepped (`step`: 0 a plain slope .. 1 level benches) swings
 *   between these with noise at `stepScale` m. At `step` 0.4 and `roll` 0.5 a bench falls at
 *   0.6 × the slope (≈10°) and a roll at ≈1.8 × (≈27°).
 * - Valleys: shallower (`depth` × as deep) and broader (`flank` × their flanks' width, `floor` ×
 *   their floors'), their floors still open lanes between the trees.
 * - Gullies: `gullies` × as deep (the creeks among the trees are its own: see bc-083.4).
 */
const FOREST = {
  gentler: 0.035,
  period: 165,
  vary: 1.2,
  varyScale: 900,
  wander: 300,
  wanderAlong: 900,
  wanderBy: 0.35,
  roll: 0.5,
  step: [0.1, 0.45] as const,
  stepScale: 500,
  depth: 0.6,
  flank: 1.4,
  floor: 1.6,
  gullies: 0.5,
};

/** The snowy forest's own shape (see FOREST_ZONE): its gentler slope, its rolls, and how its valleys differ. */
export class Forest {
  private readonly wander: NoiseFunction2D;
  private readonly steps: NoiseFunction2D;
  private readonly periods: NoiseFunction2D;
  private readonly creekDrift: NoiseFunction2D;
  private readonly creekWind: NoiseFunction2D;
  private readonly creekSize: NoiseFunction2D;
  private readonly creekFade: NoiseFunction2D;
  private readonly pillowPatch: NoiseFunction2D;

  constructor(private readonly seed: number) {
    this.wander = makeNoise(seed + 420);
    this.steps = makeNoise(seed + 421);
    this.periods = makeNoise(seed + 422);
    this.creekDrift = makeNoise(seed + 423);
    this.creekWind = makeNoise(seed + 424);
    this.creekSize = makeNoise(seed + 425);
    this.creekFade = makeNoise(seed + 426);
    this.pillowPatch = makeNoise(seed + 427);
  }

  /** How much the forest's shape holds at descent z (0..1), by fixed distance. */
  share(z: number): number {
    const d = -z;
    const Z = FOREST_ZONE;
    return smoothstep(Z.from[0], Z.from[1], d) * (1 - smoothstep(Z.to[0], Z.to[1], d));
  }

  /**
   * The height (m, ≥ 0) the gentler slope adds at descent z, on top of the plain slope's: its
   * integral in closed form, so every spot further down sits that much higher.
   */
  gentler(z: number): number {
    const d = -z;
    const Z = FOREST_ZONE;
    return FOREST.gentler * (rampIntegral(d, Z.from[0], Z.from[1]) - rampIntegral(d, Z.to[0], Z.to[1]));
  }

  /** The slope (rise over run) the forest takes off the plain slope at descent z. */
  lessSlope(z: number): number {
    return FOREST.gentler * this.share(z);
  }

  /**
   * The rolls' height (m) at (x, z), around the plain slope (see FOREST): it averages out to
   * nothing over a period, so the slope keeps its fall.
   * @param slope the slope (rise over run) the rolls step down
   */
  rolls(x: number, z: number, slope: number): number {
    const share = this.share(z);
    if (share <= 0) return 0;
    const F = FOREST;
    const d = -z;
    const step = F.step[0] + (F.step[1] - F.step[0]) * smoothstep(-0.5, 0.5, this.steps(x / F.stepScale, d / F.stepScale));
    const t = d / F.period + F.vary * this.periods(x / F.varyScale, d / F.varyScale) + F.wanderBy * this.wander(x / F.wander, d / F.wanderAlong);
    // The local length of a step, for the height a step's fall makes.
    const period = F.period;
    const u = t - Math.floor(t);
    // Down a period: the plain slope's even fall (u) against the stepped one (level, then the roll).
    const stepped = smoothstep(1 - F.roll, 1, u);
    // Height above the even fall, in periods of fall: (u − stepped) at full step. 0 at the ends.
    return share * step * (u - stepped) * slope * period;
  }

  /** How the valleys' depth, flank width and floor width scale at descent z (see FOREST). */
  valleys(z: number, out: { depth: number; flank: number; floor: number }): { depth: number; flank: number; floor: number } {
    const share = this.share(z);
    const F = FOREST;
    out.depth = 1 + (F.depth - 1) * share;
    out.flank = 1 + (F.flank - 1) * share;
    out.floor = 1 + (F.floor - 1) * share;
    return out;
  }

  /** How deep the gullies cut at descent z (× their own depth). */
  gullies(z: number): number {
    return 1 + (FOREST.gullies - 1) * this.share(z);
  }

  /**
   * How much of a pillow field's ground (x, z) is (0..1): reaching a little past its pillows (see
   * PILLOWS.trees), where the trees keep out and the snow lies soft.
   */
  pillowGround(x: number, z: number): number {
    const share = this.share(z);
    if (share <= 0) return 0;
    const P = PILLOWS;
    return share * smoothstep(P.patch[0] - P.trees, P.patch[0], this.pillowPatch(x / P.patchScale, z / P.patchScale));
  }

  /** The creeks at (x, z), into `out` (see CreekSpot, CREEKS). */
  creek(x: number, z: number, out: CreekSpot): CreekSpot {
    out.sink = 0;
    out.bed = 0;
    const share = this.share(z);
    if (share <= 0) return out;
    const C = CREEKS;
    const d = -z;
    // A creek's line stays within drift × spacing + wind of its column's middle (simplex noise
    // stays within ±1): only the columns whose lines may come that near are read.
    const reach = C.halfWidth[1] * C.clear * 1.5;
    const off = C.drift * C.spacing + C.wind + reach;
    for (let k = Math.floor((x - off) / C.spacing - 0.5); k <= Math.floor((x + off) / C.spacing - 0.5); k++) {
      const line = this.creekLine(k, d);
      const from = Math.abs(x - line);
      if (from >= reach) continue;
      // Across the creek, not along x: it winds off the fall line.
      const lean = (this.creekLine(k, d + 1) - this.creekLine(k, d - 1)) / 2;
      const across = from / Math.sqrt(1 + lean * lean);
      const size = 0.5 + 0.5 * this.creekSize(k * 4.1, d / C.sizeScale);
      const half = C.halfWidth[0] + (C.halfWidth[1] - C.halfWidth[0]) * size;
      const r = across / half;
      if (r >= C.clear) continue;
      const strength = share * smoothstep(C.from, C.to, this.creekFade(k * 5.7, d / C.fadeScale));
      if (strength <= 0) continue;
      const depth = (C.depth[0] + (C.depth[1] - C.depth[0]) * size) * strength;
      out.sink = Math.max(out.sink, depth * (1 - smoothstep(C.bed, 1, r)));
      out.bed = Math.max(out.bed, smoothstep(0, 0.3, strength) * (1 - smoothstep(1, C.clear, r)));
    }
    return out;
  }

  /** Where creek k's line runs (x, m) at d m down (see CREEKS). */
  private creekLine(k: number, d: number): number {
    const C = CREEKS;
    return (k + 0.5 + C.drift * this.creekDrift(k * 7.1, d / C.driftScale)) * C.spacing + C.wind * this.creekWind(k * 3.3, d / C.windScale);
  }

  /**
   * The pillows' height (m) at (x, z) (see PILLOWS).
   * @param bed how much of a creek is here (see CreekSpot.bed): none in one
   * @param clear whether a pillow at (x, z) reaching `reach` m may stand there (clear of the set pieces)
   */
  pillows(x: number, z: number, bed: number, clear: (x: number, z: number, reach: number) => boolean): number {
    const share = this.share(z) * (1 - bed);
    if (share <= 0) return 0;
    const P = PILLOWS;
    // The patch read here, not at each pillow's middle: over a pillow's few metres it barely changes.
    const patch = share * smoothstep(P.patch[0], P.patch[1], this.pillowPatch(x / P.patchScale, z / P.patchScale));
    if (patch <= 0) return 0;
    const ci = Math.floor(x / P.cell);
    const cj = Math.floor(z / P.cell);
    let top = 0;
    for (let j = cj - 1; j <= cj + 1; j++) {
      for (let i = ci - 1; i <= ci + 1; i++) {
        if (hash2(i, j, this.seed + 430) >= P.chance) continue;
        const px = (i + 0.5 + (2 * hash2(i, j, this.seed + 431) - 1) * P.jitter) * P.cell;
        const pz = (j + 0.5 + (2 * hash2(i, j, this.seed + 432) - 1) * P.jitter) * P.cell;
        const height = (P.height[0] + (P.height[1] - P.height[0]) * Math.pow(hash2(i, j, this.seed + 433), P.low)) * patch;
        if (height <= top) continue;
        const radius = P.reach + P.spread * height;
        const r = Math.hypot(x - px, z - pz) / radius;
        if (r >= 1) continue;
        const h = height * 0.5 * (1 + Math.cos(Math.PI * r));
        if (h > top && clear(px, pz, radius)) top = h;
      }
    }
    return top;
  }
}

/**
 * Creeks: narrow, winding grooves down through the trees, a half-pipe to follow. Each runs down
 * its own column (one every `spacing` m across), off its middle by up to `drift` × spacing (noise
 * at `driftScale` m down) and winding by ± `wind` m (noise at `windScale` m down). Across, a flat
 * bed over the inner `bed` of its half width, walls rising to a rounded rim at `halfWidth` m
 * (between these, with noise at `sizeScale` m down), `depth` m deep (the same). They come and go
 * along their length: strength from noise at `fadeScale` m, past `from` (full by `to`). The trees
 * keep out of them out to `clear` × their half width. Steepest wall ≈ 1.5 × depth / ((1 − bed) ×
 * half width): ≈34° at the deepest, narrowest. Feel values.
 */
const CREEKS = {
  spacing: 300,
  drift: 0.3,
  driftScale: 700,
  wind: 14,
  windScale: 130,
  halfWidth: [9, 12] as const,
  depth: [2, 3] as const,
  bed: 0.25,
  sizeScale: 300,
  fadeScale: 450,
  from: -0.25,
  to: 0.25,
  clear: 1.3,
};

/**
 * Pillow fields: patches of rounded snow mounds over buried boulders, scattered loosely. A patch
 * where noise at `patchScale` m passes `patch[0]` (full by `patch[1]`); in it, one pillow per
 * `cell` m cell with `chance`, anywhere within ± `jitter` × cell of the cell's middle (so no rows
 * show), `height` m tall (between these, per pillow, more of them low: the roll to the power
 * `low`) and `reach` m + `spread` × its height across (radius), a cosine dome. Overlapping
 * pillows don't add up: the higher one shows. Steepest side ≈ 1.57 × height / radius: ≈27°, so
 * they stay snow, not rock (see SNOW_SURFACE.rockFrom). None in a creek, nor near a set piece (as
 * the knolls: see KnollSites). The trees keep out of a field, from `trees` below `patch[0]` in
 * the noise (see pillowGround), and its snow lies as fresh powder, never icy. Feel values.
 */
const PILLOWS = {
  patchScale: 220,
  patch: [0.25, 0.55] as const,
  trees: 0.15,
  cell: 11,
  chance: 0.55,
  jitter: 0.45,
  height: [0.8, 2.6] as const,
  low: 1.6,
  reach: 1.2,
  spread: 2.6,
};

/** Where a spot lies to the creeks (see Forest.creek). */
export interface CreekSpot {
  /** How far (m) the creek sinks the ground. */
  sink: number;
  /** 1 in the creek, out to CREEKS.clear × its half width .. 0 outside (where the trees may stand). */
  bed: number;
}

/** ∫₀^d smoothstep(a, b, x) dx, in closed form. */
function rampIntegral(d: number, a: number, b: number): number {
  if (d <= a) return 0;
  const w = b - a;
  if (d >= b) return w / 2 + (d - b);
  const t = (d - a) / w;
  return w * (t * t * t - (t * t * t * t) / 2);
}
