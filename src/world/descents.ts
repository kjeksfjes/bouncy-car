import type { NoiseFunction2D } from 'simplex-noise';
import { DESERT_ZONE } from './biome';
import { hash2, makeNoise, smoothstep } from './noise';

/**
 * The desert's long descents: now and then the whole slope drops away over a long stretch, like a
 * great sand escarpment across the desert. Each starts at a sharp edge (the slope steepens all at
 * once, so you can fly off it), is steepest just past it and eases out to the plain slope at its
 * foot. The dunes die down on its face (see face), so it reads as one long, clean slope, and come
 * back on the run-out. The height lost carries on downhill (as the set pieces' drops do). Its edge
 * wanders across the slope. Laid out by fixed distance down the slope from the
 * desert's start, not by the biome jumps B makes (the ground's shape mustn't move under built
 * chunks). Feel values, to be tuned.
 */
export const DESCENTS = {
  /** One possible descent per stretch this long (m), with this chance. */
  slot: 1200,
  chance: 0.75,
  /**
   * Where the dunes die down on a descent's face (how far: its style's `calm`): fading in from
   * `calmBefore` m above its edge and back out from `calmFoot` of its length to `calmAfter` m past its foot.
   */
  calmBefore: 60,
  calmFoot: 0.75,
  calmAfter: 80,
  /** Kept clear of each stretch's ends (m), so neighbouring descents never run together. */
  margin: 60,
  /** How far (m) the edge wanders up and down the slope, over noise at `waveScale` m across it. */
  waveAmp: 40,
  waveScale: 350,
};

/**
 * Two styles of descent, to choose between (dev: O switches, on reload: see Game). Each: the
 * height lost (m) and over how long (m), picked per descent; the profile, height lost by t (0 at
 * the edge .. 1 at the foot) being 1 − (1 − t)^`power`, so it's steepest at the edge (`power` ×
 * the average steepness, on top of the slope's own) and level with the plain slope at its foot; a
 * descent lengthened if need be so its edge adds at most `steepest` (rise over run) to the slope;
 * and how much of the dunes stays on its face (`calm`, 1: all of them).
 * - `steep`: long, steep faces with the dunes smoothed away, so each reads as one long slope:
 *   ≈39° at the edge at most, ≈37° at an average one's, ≈32° over its length (the slope's own 18° included).
 * - `gentle`: shallower and longer, dunes and all over it: ≈29° at an average one's edge.
 */
export const DESCENT_STYLES = {
  steep: { drop: [150, 250], length: [500, 800], power: 1.4, steepest: 0.5, calm: 0.15 },
  gentle: { drop: [80, 150], length: [600, 1000], power: 1.8, steepest: Infinity, calm: 1 },
} satisfies Record<string, { drop: readonly [number, number]; length: readonly [number, number]; power: number; steepest: number; calm: number }>;

export type DescentStyle = keyof typeof DESCENT_STYLES;

interface Descent {
  /** Where the edge lies (z, before its wander), how much it drops and over how long. */
  z: number;
  drop: number;
  length: number;
}

/** Height offsets from the desert's descents. Deterministic per seed. */
export class Descents {
  private readonly slots = new Map<number, Descent | null>();
  /** dropBefore[k] = height lost to all descents in the stretches before stretch k. */
  private readonly dropBefore: number[] = [0];
  private readonly wave: NoiseFunction2D;

  private readonly style: (typeof DESCENT_STYLES)[DescentStyle];

  constructor(
    private readonly seed: number,
    style: DescentStyle = 'steep',
  ) {
    this.style = DESCENT_STYLES[style];
    this.wave = makeNoise(seed + 70);
  }

  /** The height (m, ≤ 0) the descents have taken off the ground at (x, z). */
  height(x: number, z: number): number {
    const along = -z - DESERT_ZONE.desert;
    if (along <= 0) return 0;
    const D = DESCENTS;
    const k = Math.floor(along / D.slot);
    let h = -this.before(k);
    // A descent near a stretch's end can reach over into the next with its wander: check both.
    for (const j of [k - 1, k]) {
      const d = j >= 0 ? this.slot(j) : null;
      if (!d) continue;
      const edge = d.z + D.waveAmp * this.wave(x / D.waveScale, j * 7.31);
      const t = (edge - z) / d.length;
      if (t <= 0) continue;
      // The one in an earlier stretch is already counted in `before` once fully past.
      if (j < k) h += d.drop;
      h -= d.drop * (1 - Math.pow(1 - Math.min(1, t), this.style.power));
    }
    return h;
  }

  /** How much of the dunes' height to take away at (x, z): 0 off a descent, up to 1 − its style's `calm` on its face. */
  face(x: number, z: number): number {
    if (this.style.calm >= 1) return 0;
    const along = -z - DESERT_ZONE.desert;
    if (along <= -DESCENTS.calmBefore) return 0;
    const D = DESCENTS;
    const k = Math.floor(Math.max(0, along) / D.slot);
    let out = 0;
    for (const j of [k - 1, k, k + 1]) {
      const d = j >= 0 ? this.slot(j) : null;
      if (!d) continue;
      const past = d.z + D.waveAmp * this.wave(x / D.waveScale, j * 7.31) - z;
      out = Math.max(out, smoothstep(-D.calmBefore, 0, past) * (1 - smoothstep(d.length * D.calmFoot, d.length + D.calmAfter, past)));
    }
    return out * (1 - this.style.calm);
  }

  private before(k: number): number {
    while (this.dropBefore.length <= k) {
      const j = this.dropBefore.length - 1;
      this.dropBefore.push(this.dropBefore[j] + (this.slot(j)?.drop ?? 0));
    }
    return this.dropBefore[k];
  }

  /** The descent in stretch k (counted from the desert's start), or null. */
  private slot(k: number): Descent | null {
    let d = this.slots.get(k);
    if (d !== undefined) return d;
    const D = DESCENTS;
    const r = (i: number) => hash2(k, i, this.seed + 701);
    d = null;
    if (r(0) < D.chance) {
      const S = this.style;
      const drop = S.drop[0] + r(1) * (S.drop[1] - S.drop[0]);
      const length = Math.max(S.length[0] + r(2) * (S.length[1] - S.length[0]), (S.power * drop) / S.steepest);
      const room = Math.max(0, D.slot - 2 * D.margin - 2 * D.waveAmp - length);
      const start = DESERT_ZONE.desert + k * D.slot + D.margin + D.waveAmp + r(3) * room;
      d = { z: -start, drop, length };
    }
    this.slots.set(k, d);
    return d;
  }
}
