import type { NoiseFunction2D } from 'simplex-noise';
import { makeNoise, smoothstep } from './noise';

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

  constructor(seed: number) {
    this.wander = makeNoise(seed + 420);
    this.steps = makeNoise(seed + 421);
    this.periods = makeNoise(seed + 422);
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
}

/** ∫₀^d smoothstep(a, b, x) dx, in closed form. */
function rampIntegral(d: number, a: number, b: number): number {
  if (d <= a) return 0;
  const w = b - a;
  if (d >= b) return w / 2 + (d - b);
  const t = (d - a) / w;
  return w * (t * t * t - (t * t * t * t) / 2);
}
