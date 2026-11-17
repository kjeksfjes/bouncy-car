import type { NoiseFunction2D } from 'simplex-noise';
import { DESERT_ZONE } from './biome';
import { hash2, makeNoise } from './noise';

/**
 * The desert's long descents: now and then the whole slope drops away over a long stretch, like a
 * great sand escarpment across the desert. Each starts at a sharp edge (the slope steepens all at
 * once, so you can fly off it), is steepest just past it and eases out to the plain slope at its
 * foot; the dunes carry on over it. The height lost carries on downhill (as the set pieces' drops
 * do). Its edge wanders across the slope. Laid out by fixed distance down the slope from the
 * desert's start, not by the biome jumps B makes (the ground's shape mustn't move under built
 * chunks). Feel values, to be tuned.
 */
export const DESCENTS = {
  /** One possible descent per stretch this long (m), with this chance. */
  slot: 1200,
  chance: 0.75,
  /** Height lost (m) and over how long (m), each picked per descent. */
  drop: [80, 150] as const,
  length: [600, 1000] as const,
  /**
   * Profile: height lost by t (0 at the edge .. 1 at the foot) is 1 − (1 − t)^`power`, so it's
   * steepest at the edge (`power` × the average steepness, on top of the slope's own) and level
   * with the plain slope at its foot. ≈29° at the edge for an average descent.
   */
  power: 1.8,
  /** Kept clear of each stretch's ends (m), so neighbouring descents never run together. */
  margin: 60,
  /** How far (m) the edge wanders up and down the slope, over noise at `waveScale` m across it. */
  waveAmp: 40,
  waveScale: 350,
};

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

  constructor(private readonly seed: number) {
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
      h -= d.drop * (1 - Math.pow(1 - Math.min(1, t), D.power));
    }
    return h;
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
      const drop = D.drop[0] + r(1) * (D.drop[1] - D.drop[0]);
      const length = D.length[0] + r(2) * (D.length[1] - D.length[0]);
      const room = Math.max(0, D.slot - 2 * D.margin - 2 * D.waveAmp - length);
      const start = DESERT_ZONE.desert + k * D.slot + D.margin + D.waveAmp + r(3) * room;
      d = { z: -start, drop, length };
    }
    this.slots.set(k, d);
    return d;
  }
}
