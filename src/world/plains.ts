import type { NoiseFunction2D } from 'simplex-noise';
import { BIOMES, DESERT_ZONE, type BiomeName } from './biome';
import { MOUNTAIN_ZONE } from './mountain';
import { hash2, makeNoise, rampIntegral, smoothstep } from './noise';

/**
 * Plains: now and then, in the grassland and the desert, the slope levels off into a broad
 * shelf right across it with only light bumps, to pick up speed on. The valleys, moguls, kicker
 * ridges and dunes die down onto it, the set pieces keep off it, and few trees, boulders and cacti
 * stand there. It keeps off the desert's descents itself. The height the gentler slope saves carries on downhill.
 * Laid out by fixed distance down the slope, not by the biome jumps B makes (the ground's shape
 * mustn't move under built chunks). Feel values, to be tuned.
 */
export const PLAINS = {
  /** The biomes above the desert that have plains; the desert always does. */
  biomes: ['Grassland'] as readonly BiomeName[],
  /** Each biome is split into stretches about this long (m), with one plain in each by `chance`. */
  spacing: 1700,
  chance: 0.85,
  /** The plain proper (m), and how far the ground takes to level off into it and to roll over out of it. */
  length: [300, 500] as const,
  ease: 120,
  /** How much gentler it falls (rise over run) than the slope around it: ≈8° against the plain slope's 18°. */
  gentler: 0.18,
  /** How far (m) its ends wander up and down the slope, over noise at `waveScale` m across it. */
  waveAmp: 40,
  waveScale: 350,
  /** How much is left on it of the moguls (or the desert's hummocks), the broad hills and the dunes. */
  moguls: 0.33,
  hills: 0.4,
  dunes: 0.06,
  /**
   * How far (m) below the ridge tops it lies: about the ground's mean depth (measured in the grassland: 17.5), so it
   * neither climbs far onto it out of the valleys nor off it onto the ridges.
   */
  below: 17,
  /** How much of the trees, boulders and cacti it takes away. */
  clear: 0.95,
  /** How many places in its stretch a plain tries, to keep off the desert's descents (none clear: no plain). */
  tries: 16,
};

interface Plain {
  /** Where it starts levelling off (m downhill, before the ends' wander), and how long the plain proper is. */
  at: number;
  length: number;
}

/** A stretch of the descent (m downhill) that may hold a plain. */
interface Stretch {
  from: number;
  to: number;
  chance: number;
}

/** The desert's start: from there the stretches go on for ever, `spacing` m each. */
const DESERT = DESERT_ZONE.desert;

/** The stretches above the desert, biome by biome. */
const STRETCHES: readonly Stretch[] = BIOMES.flatMap((biome, i) => {
  const next = BIOMES[i + 1];
  if (!next || next.from <= MOUNTAIN_ZONE.gone) return [];
  const from = Math.max(biome.from, MOUNTAIN_ZONE.gone);
  const n = Math.max(1, Math.round((next.from - from) / PLAINS.spacing));
  const length = (next.from - from) / n;
  const chance = PLAINS.biomes.includes(biome.name) ? PLAINS.chance : 0;
  return Array.from({ length: n }, (_, k) => ({ from: from + k * length, to: from + (k + 1) * length, chance }));
});

/** The plains (see PLAINS). Pure, deterministic per seed. */
export class Plains {
  private readonly slots = new Map<number, Plain | null>();
  /** gainBefore[k] = height saved by all plains in the stretches before stretch k. */
  private readonly gainBefore: number[] = [0];
  private readonly wave: NoiseFunction2D;
  /** The spot last worked out (see at): each height asks for it several times over. */
  private readonly last = { x: NaN, z: NaN, calm: 0, height: 0 };

  /** @param taken whether something a plain must keep off lies between two distances downhill (m) */
  constructor(
    private readonly seed: number,
    private readonly taken: (from: number, to: number) => boolean,
  ) {
    this.wave = makeNoise(seed + 440);
  }

  /** How much of a plain (x, z) is: 0 off one .. 1 on it. */
  calm(x: number, z: number): number {
    return this.at(x, z).calm;
  }

  /** The height (m, ≥ 0) the plains' gentler slope has saved down to (x, z), on top of the plain slope's. */
  height(x: number, z: number): number {
    return this.at(x, z).height;
  }

  /** The share of the trees, boulders and cacti left at (x, z). */
  growth(x: number, z: number): number {
    return 1 - PLAINS.clear * this.calm(x, z);
  }

  /** Whether any plain, levelling off to rolling over, give or take its wander, reaches into from..to (m downhill). */
  overlaps(from: number, to: number): boolean {
    for (let k = Math.max(0, this.index(from)); k <= this.index(to); k++) {
      const p = this.slot(k);
      if (p && p.at - PLAINS.waveAmp < to && p.at + reach(p) + PLAINS.waveAmp > from) return true;
    }
    return false;
  }

  private at(x: number, z: number): { calm: number; height: number } {
    const out = this.last;
    if (x === out.x && z === out.z) return out;
    out.x = x;
    out.z = z;
    out.calm = out.height = 0;
    // A plain stays inside its stretch, wander and all, so a spot only needs its own stretch's.
    const k = this.index(-z);
    if (k < 0) return out;
    out.height = this.before(k);
    const p = this.slot(k);
    if (!p) return out;
    const P = PLAINS;
    const d = -z - p.at + P.waveAmp * this.wave(x / P.waveScale, k * 7.31);
    const end = P.ease + p.length;
    out.calm = smoothstep(0, P.ease, d) * (1 - smoothstep(end, end + P.ease, d));
    out.height += P.gentler * (rampIntegral(d, 0, P.ease) - rampIntegral(d, end, end + P.ease));
    return out;
  }

  /** The stretch `d` m downhill lies in; −1 above the first. */
  private index(d: number): number {
    if (!(d >= STRETCHES[0].from)) return -1;
    if (d >= DESERT) return STRETCHES.length + Math.floor((d - DESERT) / PLAINS.spacing);
    return STRETCHES.findIndex((s) => d < s.to);
  }

  private stretch(k: number): Stretch {
    if (k < STRETCHES.length) return STRETCHES[k];
    const from = DESERT + (k - STRETCHES.length) * PLAINS.spacing;
    return { from, to: from + PLAINS.spacing, chance: PLAINS.chance };
  }

  private before(k: number): number {
    while (this.gainBefore.length <= k) {
      const j = this.gainBefore.length - 1;
      const p = this.slot(j);
      // The gentler slope's integral over the whole plain: its eases count half each.
      this.gainBefore.push(this.gainBefore[j] + (p ? PLAINS.gentler * (p.length + PLAINS.ease) : 0));
    }
    return this.gainBefore[k];
  }

  /** The plain in stretch k, or null. */
  private slot(k: number): Plain | null {
    let p = this.slots.get(k);
    if (p !== undefined) return p;
    const P = PLAINS;
    const r = (i: number) => hash2(k, i, this.seed + 441);
    const { from, to, chance } = this.stretch(k);
    p = null;
    if (r(0) < chance) {
      const length = P.length[0] + r(1) * (P.length[1] - P.length[0]);
      const plain: Plain = { at: 0, length };
      const room = to - from - 2 * P.waveAmp - reach(plain);
      if (room < 0) throw new Error(`A plain of ${length.toFixed(0)} m doesn't fit its stretch, ${from.toFixed(0)}–${to.toFixed(0)} m`);
      for (let i = 0; i < P.tries && !p; i++) {
        plain.at = from + P.waveAmp + r(2 + i) * room;
        if (!this.taken(plain.at - P.waveAmp, plain.at + reach(plain) + P.waveAmp)) p = plain;
      }
    }
    this.slots.set(k, p);
    return p;
  }
}

/** How far (m) a plain reaches from where it starts levelling off to where it has rolled over. */
function reach(p: Plain): number {
  return p.length + 2 * PLAINS.ease;
}
