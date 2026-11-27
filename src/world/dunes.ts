import type { NoiseFunction2D } from 'simplex-noise';
import { DESERT_WIND, DESERT_ZONE } from './biome';
import { makeNoise, smoothstep } from './noise';

/**
 * The desert's dunes, replacing the mountain's valleys and ridges as the landform (see Landform's
 * desert hook). Transverse dunes: crests across the desert wind (DESERT_WIND), so with the wind
 * blowing diagonally down the slope they run diagonally across it. Each dune has a long gentle
 * windward side, a sharp crest and a steep slip face in its lee, with a flat corridor of firmer
 * sand before the next. Noise bends the crests, so they wind, now and then fork and join, and
 * dunes rise and fall along their length, opening passes between them; a slower bend swings the
 * crests' run regionally, so some country is crossed by the dunes and some runs along them. Medium
 * dunes ride on the big ones and lie out on the flats.
 *
 * Laid out by fixed distance down the slope (DESERT_ZONE), not by the biome progression B shifts:
 * the ground's shape must never change under chunks and colliders already built. Feel values.
 */
export const DUNES = {
  /**
   * They grow in from nothing at the steppe's start, to full height `growFull` m into the desert:
   * none, so they rise as the mountain's valleys flatten (see flatten) and the steppe never lies flat.
   */
  growFull: 0,
  big: {
    /** Distance between crests (m), along the wind. */
    spacing: 300,
    /** Crest height (m) over the corridor: most dunes between these, now and then a giant up to `giant`. */
    height: [18, 34] as const,
    giant: 42,
    /** Noise scale (m) of how tall a dune stands along its crest, and of where it sinks away to a pass. */
    heightScale: 350,
    passScale: 500,
    /**
     * A pass where the pass noise is below the first, the dune full again past the second: wide
     * apart, so a crest slopes down into its saddle over a long stretch rather than ending in a wall.
     */
    pass: [-0.85, -0.25] as const,
    /** Giants where noise at `giantScale` m passes the first, fully by the second (wide apart, as the passes). */
    giantScale: 900,
    giantAt: [0.5, 0.8] as const,
  },
  medium: {
    spacing: 55,
    height: [3, 8] as const,
    heightScale: 120,
    /** Out in patches: noise at `patchScale` m past the first, fully by the second. */
    patchScale: 260,
    patch: [-0.2, 0.35] as const,
  },
  /**
   * The profile's nominal slopes (°) against level: the windward side and the slip face. Their
   * profiles round off at the foot, so the steepest stretch comes out ≈1.3 × as steep: ≈13° and
   * ≈23°. The mountain's own fall adds ≈13° along the wind (it blows partly downhill), so the slip
   * faces end up at ≈34°, about sand's angle of repose, and the windward sides about level.
   */
  windward: 10,
  slipFace: 18,
  /**
   * How much of each side is rounded: the windward side's foot and crest, the slip face's crest and
   * toe. None at the crest: the two sides meet in a knife edge, sunlit on one side, in shade on the other.
   */
  windwardFoot: 0.35,
  windwardCrest: 0,
  slipCrest: 0,
  slipToe: 0.4,
  /**
   * How the crests bend (m pushed along the wind, over noise at the scale beside it): winding, the
   * smaller wiggle, and the slow regional swing of their run (±≈20°).
   */
  wind: [
    [70, 450],
    [18, 130],
    [450, 2400],
  ] as const,
};

/** The dune field's height (m) over the corridors. Pure, deterministic per seed. */
export class Dunes {
  private readonly warp: NoiseFunction2D[];
  private readonly tall: NoiseFunction2D;
  private readonly pass: NoiseFunction2D;
  private readonly giant: NoiseFunction2D;
  private readonly mediumWarp: NoiseFunction2D;
  private readonly mediumTall: NoiseFunction2D;
  private readonly patch: NoiseFunction2D;

  /** @param calm how much of the dunes' height to take away at (x, z), 0..1 (on a descent's face, see Descents.face) */
  constructor(
    seed: number,
    private readonly calm: (x: number, z: number) => number = () => 0,
  ) {
    this.warp = [makeNoise(seed + 60), makeNoise(seed + 61), makeNoise(seed + 62)];
    this.tall = makeNoise(seed + 63);
    this.pass = makeNoise(seed + 64);
    this.giant = makeNoise(seed + 65);
    this.mediumWarp = makeNoise(seed + 66);
    this.mediumTall = makeNoise(seed + 67);
    this.patch = makeNoise(seed + 68);
  }

  /**
   * How far the mountain's valleys, gullies and knolls have flattened out at descent z (0 above the
   * steppe .. 1 from the desert's start), so the desert starts clear of them.
   */
  flatten(z: number): number {
    return smoothstep(DESERT_ZONE.steppe, DESERT_ZONE.desert, -z);
  }

  /** How far the dunes have grown in at descent z (0 above the steppe .. 1 from DUNES.growFull into the desert). */
  share(z: number): number {
    return smoothstep(DESERT_ZONE.steppe, DESERT_ZONE.desert + DUNES.growFull, -z);
  }

  /** The dunes' height (m) at (x, z), at full growth. */
  height(x: number, z: number): number {
    const p = this.parts(x, z);
    return (p.big + p.medium) * (1 - p.calm);
  }

  /**
   * The big and medium dunes' heights (m) at (x, z), at full growth, before `calm` (how much of
   * them a descent takes away there) is taken off. Shared result, overwritten on the next call.
   */
  parts(x: number, z: number): Readonly<DuneParts> {
    const D = DUNES;
    const along = x * DESERT_WIND.x + z * DESERT_WIND.y;
    const u = this.bent(x, z);
    const B = D.big;
    let h = B.height[0] + (B.height[1] - B.height[0]) * smoothstep(-0.6, 0.6, this.tall(x / B.heightScale, z / B.heightScale));
    h += (B.giant - h) * smoothstep(B.giantAt[0], B.giantAt[1], this.giant(x / B.giantScale, z / B.giantScale));
    h *= smoothstep(B.pass[0], B.pass[1], this.pass(x / B.passScale, z / B.passScale));
    const big = dune(u, BIG_ROW, h);

    const M = D.medium;
    const m = M.height[0] + (M.height[1] - M.height[0]) * (0.5 + 0.5 * this.mediumTall(x / M.heightScale, z / M.heightScale));
    const patch = smoothstep(M.patch[0], M.patch[1], this.patch(x / M.patchScale, z / M.patchScale));
    const mu = along + 0.4 * D.wind[0][0] * this.mediumWarp(x / D.wind[1][1], z / D.wind[1][1]) + (u - along) * 0.5;
    const medium = patch > 0 ? dune(mu, MEDIUM_ROW, m * patch) : 0;
    const out = _parts;
    out.big = big;
    out.medium = medium;
    out.calm = this.calm(x, z);
    return out;
  }

  /**
   * The big dunes' crest nearest (x, z) along the wind (within half their spacing either way): sets
   * `out` to it and returns how tall that dune stands there (m, grown in and calmed as the ground
   * has it), 0 with none (or none found within a metre).
   */
  crestNear(x: number, z: number, out: { x: number; z: number }): number {
    const spacing = DUNES.big.spacing;
    // Newton's steps along the wind: the bends stretch and squeeze the rows, so a metre along the
    // wind moves through the profile by more or less than a metre (measured `probe` m on).
    const probe = 2;
    let off = Infinity;
    for (let i = 0; i < 4; i++) {
      const u = this.bent(x, z);
      const s = (((u / spacing) % 1) + 1) % 1 * spacing;
      let d = BIG_ROW.crest - s;
      if (d > spacing / 2) d -= spacing;
      if (d < -spacing / 2) d += spacing;
      off = Math.abs(d);
      if (off < 0.05) break;
      const rate = (this.bent(x + DESERT_WIND.x * probe, z + DESERT_WIND.y * probe) - u) / probe;
      const step = d / Math.max(rate, 0.2);
      x += DESERT_WIND.x * step;
      z += DESERT_WIND.y * step;
    }
    out.x = x;
    out.z = z;
    // Not settled on one (where the bends fold the rows tight): none here.
    if (off > 1) return 0;
    const p = this.parts(x, z);
    return p.big * (1 - p.calm) * this.share(z);
  }

  /** How far (m) along the wind (x, z) lies, the crests' bends taken in: the big dunes' rows run across it. */
  private bent(x: number, z: number): number {
    let u = x * DESERT_WIND.x + z * DESERT_WIND.y;
    for (let i = 0; i < DUNES.wind.length; i++) {
      const [amount, scale] = DUNES.wind[i];
      u += amount * this.warp[i](x / scale, z / scale);
    }
    return u;
  }
}

/** The dunes at a spot (see Dunes.parts). */
export interface DuneParts {
  big: number;
  medium: number;
  calm: number;
}

const _parts: DuneParts = { big: 0, medium: 0, calm: 0 };

const RAD = Math.PI / 180;

/** How far (m) a dune's sides reach out per m of its height: the windward side, the slip face. */
const TO_WINDWARD = 1 / Math.tan(DUNES.windward * RAD);
const TO_SLIP = 1 / Math.tan(DUNES.slipFace * RAD);

/** A row of dunes `spacing` m apart: the tallest that fits, and where its crest stands (m along the wind from the row's start). */
interface Row {
  spacing: number;
  tallest: number;
  crest: number;
}

function row(spacing: number): Row {
  const tallest = (0.92 * spacing) / (TO_WINDWARD + TO_SLIP);
  return { spacing, tallest, crest: spacing - tallest * TO_SLIP };
}

const BIG_ROW = row(DUNES.big.spacing);
const MEDIUM_ROW = row(DUNES.medium.spacing);

/**
 * One dune's profile at `u` (m along the wind) in a row `r`, `height` tall: the
 * corridor floor, then the windward side rising to the crest, then the slip face down to the next
 * floor. A dune too tall for its spacing is lowered to fit. Its crest stands at the same place
 * whatever its height (where the tallest that fits has it), its sides reaching out either way as
 * far as its height takes them: so where a dune grows or sinks along its crest (into a pass, up
 * to a giant) it only rises or falls in place, rather than sweeping a whole face across the ground
 * (which turned a fast change of height into a wall far steeper than its faces).
 */
function dune(u: number, r: Row, height: number): number {
  if (height <= 0) return 0;
  const D = DUNES;
  const { spacing, crest } = r;
  const h = Math.min(height, r.tallest);
  const rise = h * TO_WINDWARD;
  const fall = h * TO_SLIP;
  const s = (((u / spacing) % 1) + 1) % 1 * spacing;
  if (s < crest - rise || s >= crest + fall) return 0;
  if (s < crest) return h * slope((s - crest + rise) / rise, D.windwardFoot, D.windwardCrest);
  return h * (1 - slope((s - crest) / fall, D.slipCrest, D.slipToe));
}

/**
 * 0 at t ≤ 0 to 1 at t ≥ 1: a straight slope whose steepness builds up over `start` of it and eases
 * off over `end`, both ends rounded. Steepest: 1 / (1 − (start + end) / 2).
 */
function slope(t: number, start: number, end: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const m = 1 / (1 - (start + end) / 2);
  if (t < start) return (m * t * t) / (2 * start);
  if (t > 1 - end) return 1 - (m * (1 - t) * (1 - t)) / (2 * end);
  return m * (t - start / 2);
}
