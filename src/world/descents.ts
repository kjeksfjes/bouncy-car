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
 * Two styles of descent (dev: O switches between them and a mix, on reload: see Game). Each: the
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
} satisfies Record<string, DescentShape>;

interface DescentShape {
  drop: readonly [number, number];
  length: readonly [number, number];
  power: number;
  steepest: number;
  calm: number;
}

/**
 * The mixed descents: the gentle ones (laid out just as on their own), and now and then a long
 * steep stretch: one possible per `slot` m with `chance` (≈1.3 per 5–6 km), shaped as `shape`
 * (see DESCENT_STYLES: a bigger drop over a longer run than the steep style's, as steep at its
 * edge), the gentle ones left out where they'd run into one (closer than `clear` m).
 */
export const MIXED_DESCENTS = {
  slot: 3500,
  chance: 0.8,
  shape: { drop: [250, 400], length: [1000, 1500], power: 1.4, steepest: 0.5, calm: 0.15 },
  clear: 150,
} satisfies { slot: number; chance: number; shape: DescentShape; clear: number };

export type DescentStyle = keyof typeof DESCENT_STYLES | 'mixed';

/** The descents' options in the order dev key O steps through them. */
export const DESCENT_CHOICES: readonly DescentStyle[] = ['steep', 'gentle', 'mixed'];

/** The descents a game gets unless another was picked with O. */
export const DEFAULT_DESCENT_STYLE: DescentStyle = 'mixed';

interface Descent {
  /** Where the edge lies (m down the slope from the desert's start, before its wander), how much it drops and over how long. */
  at: number;
  drop: number;
  length: number;
  /** Its profile and how much of the dunes stays on its face (see DESCENT_STYLES). */
  power: number;
  calm: number;
}

/** Height offsets from the desert's descents. Deterministic per seed. */
export class Descents {
  private readonly rows: DescentRow[];

  constructor(seed: number, style: DescentStyle = DEFAULT_DESCENT_STYLE) {
    const wave = makeNoise(seed + 70);
    if (style !== 'mixed') {
      this.rows = [new DescentRow(seed + 701, 0, DESCENTS.slot, DESCENTS.chance, DESCENT_STYLES[style], wave)];
      return;
    }
    const M = MIXED_DESCENTS;
    const steep = new DescentRow(seed + 702, 1, M.slot, M.chance, M.shape, wave);
    // The gentle row is the gentle style's own (same stream), less what would run into a steep stretch.
    const gentle = new DescentRow(seed + 701, 0, DESCENTS.slot, DESCENTS.chance, DESCENT_STYLES.gentle, wave, (from, to) =>
      steep.overlaps(from - M.clear, to + M.clear),
    );
    this.rows = [gentle, steep];
  }

  /** Whether any descent (edge to foot, give or take its wander) reaches into from..to (m down from the desert's start). */
  overlaps(from: number, to: number): boolean {
    return this.rows.some((row) => row.overlaps(from, to));
  }

  /** The height (m, ≤ 0) the descents have taken off the ground at (x, z). */
  height(x: number, z: number): number {
    let h = 0;
    for (const row of this.rows) h += row.height(x, z);
    return h;
  }

  /** How much of the dunes' height to take away at (x, z): 0 off a descent, up to 1 − its style's `calm` on its face. */
  face(x: number, z: number): number {
    let out = 0;
    for (const row of this.rows) out = Math.max(out, row.face(x, z));
    return out;
  }
}

/**
 * One row of descents down the desert: a possible one per stretch of `slotLength` m, with
 * `chance`, shaped as `shape`; drawn from its own `stream` (a hash seed), its edges wandering on
 * the shared `wave` noise at its own `waveRow`; none where `skip` says (its span, m down the slope,
 * edge to foot before wander).
 */
class DescentRow {
  private readonly slots = new Map<number, Descent | null>();
  /** dropBefore[k] = height lost to all descents in the stretches before stretch k. */
  private readonly dropBefore: number[] = [0];

  constructor(
    private readonly stream: number,
    private readonly waveRow: number,
    private readonly slotLength: number,
    private readonly chance: number,
    private readonly shape: DescentShape,
    private readonly wave: NoiseFunction2D,
    private readonly skip?: (from: number, to: number) => boolean,
  ) {}

  height(x: number, z: number): number {
    const along = -z - DESERT_ZONE.desert;
    if (along <= 0) return 0;
    const k = Math.floor(along / this.slotLength);
    let h = -this.before(k);
    // A descent near a stretch's end can reach over into the next with its wander: check both.
    for (const j of [k - 1, k]) {
      const d = j >= 0 ? this.slot(j) : null;
      if (!d) continue;
      const t = (this.edge(d, x, j) - along) / -d.length;
      if (t <= 0) continue;
      // The one in an earlier stretch is already counted in `before` once fully past.
      if (j < k) h += d.drop;
      h -= d.drop * (1 - Math.pow(1 - Math.min(1, t), d.power));
    }
    return h;
  }

  face(x: number, z: number): number {
    if (this.shape.calm >= 1) return 0;
    const along = -z - DESERT_ZONE.desert;
    const D = DESCENTS;
    if (along <= -D.calmBefore) return 0;
    const k = Math.floor(Math.max(0, along) / this.slotLength);
    let out = 0;
    for (const j of [k - 1, k, k + 1]) {
      const d = j >= 0 ? this.slot(j) : null;
      if (!d) continue;
      const past = along - this.edge(d, x, j);
      out = Math.max(out, smoothstep(-D.calmBefore, 0, past) * (1 - smoothstep(d.length * D.calmFoot, d.length + D.calmAfter, past)));
    }
    return out * (1 - this.shape.calm);
  }

  /** Whether any of this row's descents (edge to foot, give or take their wander) reaches into from..to (m down the slope). */
  overlaps(from: number, to: number): boolean {
    const A = DESCENTS.waveAmp;
    const k0 = Math.max(0, Math.floor((from - A) / this.slotLength) - 1);
    const k1 = Math.floor((to + A) / this.slotLength);
    for (let k = k0; k <= k1; k++) {
      const d = this.slot(k);
      if (d && d.at - A < to && d.at + d.length + A > from) return true;
    }
    return false;
  }

  /** Where descent `d` (in stretch j) has its edge across the slope at x (m down the slope). */
  private edge(d: Descent, x: number, j: number): number {
    return d.at - DESCENTS.waveAmp * this.wave(x / DESCENTS.waveScale, j * 7.31 + this.waveRow * 101.3);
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
    const r = (i: number) => hash2(k, i, this.stream);
    d = null;
    if (r(0) < this.chance) {
      const S = this.shape;
      const drop = S.drop[0] + r(1) * (S.drop[1] - S.drop[0]);
      const length = Math.max(S.length[0] + r(2) * (S.length[1] - S.length[0]), (S.power * drop) / S.steepest);
      const room = Math.max(0, this.slotLength - 2 * D.margin - 2 * D.waveAmp - length);
      const at = k * this.slotLength + D.margin + D.waveAmp + r(3) * room;
      if (!this.skip?.(at, at + length)) d = { at, drop, length, power: S.power, calm: S.calm };
    }
    this.slots.set(k, d);
    return d;
  }
}
