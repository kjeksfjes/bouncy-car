import type { NoiseFunction2D } from 'simplex-noise';
import { MOUNTAIN_ZONE } from './mountain';
import { hash2, smoothstep } from './noise';

type Kind = 'drop' | 'kicker' | 'valley' | 'hill';

/**
 * Terrain presets (see TerrainField): 'classic' has only steep drops, half with a smooth launch
 * hump; 'varied' adds big drops, kickers, valleys and hills, closer together, plus a swell along
 * the fall line and bumpy/smooth stretches. Classic is the default; varied is kept to bring back,
 * perhaps much more rarely.
 */
export type TerrainPreset = 'classic' | 'varied';

/**
 * Classic set pieces: a steep drop in about two of three slots, half of them with a launch hump
 * at the top (ski-jump style, so the long flight lands on a slope instead of flat ground).
 */
const CLASSIC = {
  /** Metres of descent (−Z) per feature slot; at most one feature per slot. */
  slot: 450,
  /** Distance kept from slot edges; must cover the hump, the wave and the drop length. */
  margin: 120,
  chance: 0.65,
  dropMin: 12,
  dropMax: 40,
  lengthMin: 45,
  lengthMax: 90,
  /** Cap on the drop's extra gradient (peak of a smoothstep is 1.5 × drop / length). */
  maxExtraSlope: 0.75,
  jumpChance: 0.5,
  lipMin: 1.6,
  lipMax: 2.8,
  /** The hump's width (m); it peaks a little downhill of the drop's top. */
  lipWidth: 16,
};

/**
 * Varied set pieces, at most one per slot, each spanning the whole slope (its line wiggles across
 * it): drops (some huge, some with a ski-jump lip), kickers (a ramp and a landing slope), valleys
 * to dive into and climb out of, and hills to crest. Feel values, tune freely.
 */
const FEATURES = {
  /** Metres of descent (−Z) per feature slot; at most one feature per slot. */
  slot: 380,
  /** Distance kept from slot edges: covers the line's wiggle (`waveAmp`) with room to spare. */
  margin: 35,
  chance: 0.85,
  /** Slot 0 (the start) stays plain. */
  firstSlot: 1,
  /** How often each kind comes up (relative weights). */
  weights: { drop: 0.3, kicker: 0.25, valley: 0.25, hill: 0.2 } satisfies Record<Kind, number>,
  /** Drops: height (m), with a share of them big; their length keeps the face under `maxExtraSlope`. */
  dropMin: 15,
  dropMax: 45,
  bigDropChance: 0.25,
  bigDropMin: 50,
  bigDropMax: 75,
  lengthMin: 45,
  lengthMax: 90,
  /** Cap on a drop's extra gradient (peak of a smoothstep is 1.5 × drop / length): ≈47° with the base slope. */
  maxExtraSlope: 0.75,
  /** A share of drops get a ski-jump lip: height, run-up and back (m). */
  lipChance: 0.4,
  lipMin: 1.6,
  lipMax: 2.8,
  lipUp: 10,
  lipDown: 5,
  /**
   * Kickers: a curved ramp, steepest at its lip so it launches, a steep back, and a landing slope
   * dropping away behind it. At 2.5 m over 14 m the lip kicks ≈20° up from the slope.
   */
  kickerMin: 1.8,
  kickerMax: 3.4,
  kickerUp: [12, 18],
  kickerDown: 3,
  kickerDrop: [5, 14],
  kickerLength: [30, 55],
  /** Ramp shapes: height rises as t^power along the run-up (2 = steepest at the lip). */
  kickerPower: 2,
  lipPower: 1.5,
  /** Valleys (m deep) and hills (m high), as a cos² bell across the slope. */
  valleyDepth: [12, 35],
  hillHeight: [8, 25],
  /**
   * Half width of a valley or hill relative to its depth: wide enough that its steepest side
   * (π/2 × depth / half width, ≈0.87) leaves the climb out at most ≈29° against the base slope,
   * which the car can manage even from a standstill. Plus up to `bellExtra` × depth wider.
   */
  bellWidth: 1.8,
  bellExtra: 2,
  /** The feature line wiggles across the slope instead of running dead straight. */
  waveAmp: 25,
  waveScale: 220,
};

/**
 * Cliff bands: on the snowy mountain (slots ending by MOUNTAIN_ZONE.gone), the set pieces are
 * bands of rock across the slope instead, dropping the same height all the way across but not in
 * the same way: mostly a short, near-vertical rock face (`cliffSlope` of extra gradient at its
 * steepest: ≈ 63° with the mountain's slope, past where rock shows through the snow); in gaps, a
 * long ramp (`gapSlope`: ≈ 37°) to drive down; and in couloirs, a narrow chute cut back up into
 * the band (`cut` m above its top), between rock walls. Below a cliff the ground is a hollow, where
 * the snow lies deep. Feel values.
 */
const BANDS = {
  chance: 0.9,
  drop: [15, 32] as const,
  cliffSlope: 1.6,
  gapSlope: 0.3,
  /** Kept this far (m) from the slot's ends: covers the line's wiggle (FEATURES.waveAmp) with room to spare. */
  margin: 40,
  /** Gaps where noise at `gapScale` m across passes `gap[0]` (a ramp by `gap[1]`). */
  gapScale: 300,
  gap: [0, 0.6] as const,
  /**
   * One couloir per `couloirCell` m across, with this chance: `width` m wide, its walls `wall` m
   * across, cut up to `cut` m above the band's top up its middle.
   */
  couloirCell: 160,
  couloirChance: 0.5,
  width: [14, 26] as const,
  wall: 5,
  cut: [50, 80] as const,
  /** A couloir counts as cut through the cliff (see couloirsBetween) under this much of a gap. */
  throughCliff: 0.3,
  /** The first band is sure of a couloir through cliff within this many cells either side of x = 0 (see firstCouloir). */
  firstReach: 3,
};

/** Slots beyond this (≈ 3800–4500 km downhill) are treated as a bug, not terrain. */
const MAX_SLOT = 10_000;

interface Feature {
  kind: Kind;
  /** Z where the feature is anchored, before the wave offset: a drop's top, a bell's middle. */
  z: number;
  /** Drops and kickers: the height lost (it carries on into every later slot) and over what length. */
  drop: number;
  length: number;
  /**
   * Lip or kicker ramp: height, run-up and back lengths, and ramp shape (0 height = none). A
   * classic lip is a smooth hump instead (`hump`), `lipUp` wide.
   */
  lip: number;
  hump: boolean;
  lipUp: number;
  lipDown: number;
  lipPower: number;
  /** Valleys (negative) and hills (positive): height at the middle, and half width. */
  bell: number;
  halfWidth: number;
  /** A cliff band (see BANDS): its drop's length in gaps (`length` is the cliff's); null for any other feature. */
  band: { gapLength: number } | null;
}

/** A couloir through a cliff band (see DescentFeatures.couloirsBetween). */
export interface Couloir {
  /** Unique per couloir. */
  key: number;
  /** Its middle across, and its half width between the walls (m). */
  x: number;
  half: number;
  /** The descent z of its head, where the chute starts down into the band. */
  head: number;
}

/** A cliff band (see DescentFeatures.bandsBetween). */
export interface CliffBand {
  /** The descent z its drop starts at, at x. */
  line(x: number): number;
}

/** A spot's height offsets from the descent features, by kind (see DescentFeatures.parts). */
export interface FeatureParts {
  drop: number;
  lip: number;
  bell: number;
}

const _parts: FeatureParts = { drop: 0, lip: 0, bell: 0 };
const _couloir = { couloir: 0, cut: 0 };

/** Height offsets from descent features. Deterministic per seed. */
export class DescentFeatures {
  private readonly features = new Map<number, Feature | null>();
  /** cumulative[k] = total drop of all slots before slot k. */
  private readonly cumulative: number[] = [0];

  private readonly slot: number;
  /** See firstBand and firstCouloir: worked out when first asked. */
  private firstBandSlot: number | null | undefined;
  private firstCouloirCell: number | null | undefined;

  /**
   * @param until no set pieces in slots reaching past this distance downhill (m)
   * @param taken whether something the set pieces below the cliff bands must keep off lies between two distances downhill (m)
   */
  constructor(
    private readonly seed: number,
    private readonly wave: NoiseFunction2D,
    private readonly preset: TerrainPreset,
    private readonly until: number,
    private readonly taken: (from: number, to: number) => boolean,
  ) {
    this.slot = preset === 'classic' ? CLASSIC.slot : FEATURES.slot;
  }

  height(x: number, z: number): number {
    const p = this.parts(x, z, _parts);
    return p.drop + p.lip + p.bell;
  }

  /** The height offsets by kind: drops so far (including the one under way), lip or ramp, valley or hill. */
  parts(x: number, z: number, out: FeatureParts = { drop: 0, lip: 0, bell: 0 }): FeatureParts {
    out.drop = out.lip = out.bell = 0;
    if (z >= 0) return out;
    const F = FEATURES;
    const k = Math.floor(-z / this.slot);
    // The drop sum walks every slot up to k: refuse absurd positions (a body that blew
    // up) loudly instead of looping for ever.
    if (!(k <= MAX_SLOT)) throw new Error(`Terrain height requested at z=${z}, outside the playable range`);
    out.drop = -this.cumulativeDrop(k);
    const f = this.feature(k);
    if (!f) return out;

    const zs = f.z + F.waveAmp * this.wave(x / F.waveScale, k * 7.31);
    if (f.band) {
      out.drop -= f.drop * this.bandAt(f, k, x, z, zs);
      return out;
    }
    if (f.drop > 0) out.drop -= f.drop * smoothstep(0, 1, (zs - z) / f.length);
    if (f.lip > 0 && f.hump) {
      // Smooth hump around the drop's top; its back side runs into the drop.
      const u = (z - (zs + f.lipUp * 0.35)) / (f.lipUp / 2);
      if (Math.abs(u) < 1) out.lip = f.lip * (1 - u * u) ** 2;
    } else if (f.lip > 0) {
      // Peak just uphill of the drop's top: a run-up rising as t^power, then a short steep back.
      const peak = zs + f.lipDown;
      if (z >= peak && z < peak + f.lipUp) out.lip = f.lip * ((peak + f.lipUp - z) / f.lipUp) ** f.lipPower;
      else if (z < peak && z > zs) out.lip = f.lip * smoothstep(0, 1, (z - zs) / f.lipDown);
    }
    if (f.bell !== 0) {
      const u = (z - zs) / f.halfWidth;
      if (Math.abs(u) < 1) out.bell = f.bell * Math.cos((u * Math.PI) / 2) ** 2;
    }
    return out;
  }

  /**
   * The cliff bands (see BANDS) whose line or ramps reach between descents zTop and zBottom (zTop >
   * zBottom), each with how its line runs across x.
   */
  bandsBetween(zTop: number, zBottom: number): CliffBand[] {
    const out: CliffBand[] = [];
    const k0 = Math.max(0, Math.floor(-zTop / this.slot) - 1);
    const k1 = Math.floor(-zBottom / this.slot) + 1;
    for (let k = k0; k <= k1; k++) {
      const f = this.feature(k);
      if (!f?.band) continue;
      const reach = FEATURES.waveAmp + f.band.gapLength;
      if (f.z - reach > zTop || f.z + FEATURES.waveAmp < zBottom - reach) continue;
      out.push({
        line: (x) => f.z + FEATURES.waveAmp * this.wave(x / FEATURES.waveScale, k * 7.31),
      });
    }
    return out;
  }

  /**
   * The couloirs (see BANDS) cut through cliff (not into a gap's ramp: under `throughCliff` of a
   * gap where they cut in) whose heads lie between descents zTop and zBottom (zTop > zBottom) and
   * whose middles lie across x0..x1.
   */
  couloirsBetween(x0: number, x1: number, zTop: number, zBottom: number): Couloir[] {
    const B = BANDS;
    const out: Couloir[] = [];
    const k0 = Math.max(0, Math.floor(-zTop / this.slot) - 1);
    const k1 = Math.floor(-zBottom / this.slot) + 1;
    for (let k = k0; k <= k1; k++) {
      const f = this.feature(k);
      if (!f?.band) continue;
      // A head lies at most the deepest cut above the band's wiggling line.
      if (f.z - FEATURES.waveAmp > zTop || f.z + FEATURES.waveAmp + B.cut[1] < zBottom) continue;
      for (let i = Math.floor(x0 / B.couloirCell) - 1; i <= Math.floor(x1 / B.couloirCell) + 1; i++) {
        const h = (n: number) => hash2(k * 31 + n, i, this.seed + 133);
        if (!this.hasCouloir(k, i)) continue;
        const x = this.couloirCentre(k, i);
        if (x < x0 || x > x1 || this.gapAt(k, x) >= B.throughCliff) continue;
        const head = f.z + FEATURES.waveAmp * this.wave(x / FEATURES.waveScale, k * 7.31) + B.cut[0] + h(3) * (B.cut[1] - B.cut[0]);
        if (head > zTop || head < zBottom) continue;
        out.push({ key: k * 100_003 + i, x, half: (B.width[0] + h(1) * (B.width[1] - B.width[0])) / 2, head });
      }
    }
    return out;
  }

  /**
   * Whether cliff band k has a couloir in cell i (see BANDS): by chance, and on the first band one
   * is sure to cut through the cliff near the spawn line (see firstCouloir).
   */
  private hasCouloir(k: number, i: number): boolean {
    if (hash2(k * 31, i, this.seed + 133) < BANDS.couloirChance) return true;
    return k === this.firstBand() && this.firstCouloir(k) === i;
  }

  /** Where across (x) a couloir in cell i of cliff band k has its middle. */
  private couloirCentre(k: number, i: number): number {
    return (i + 0.5 + (hash2(k * 31 + 2, i, this.seed + 133) - 0.5) * 0.6) * BANDS.couloirCell;
  }

  /**
   * The cell given a couloir on the first cliff band (k), so one cuts through the cliff near the
   * spawn line: the cell through cliff nearest x = 0 (out to `firstReach` cells either side, of the
   * two nearest the seed's pick first), unless it already rolled one; none if all are in a gap.
   * Worked out once.
   */
  private firstCouloir(k: number): number | null {
    if (this.firstCouloirCell !== undefined) return this.firstCouloirCell;
    const B = BANDS;
    const first = hash2(k, 7, this.seed + 134) < 0.5 ? -1 : 0;
    this.firstCouloirCell = null;
    for (let n = 0; n < B.firstReach; n++) {
      // Out from x = 0, a cell either side: -1 and 0, then -2 and 1, ...
      const near = first === -1 ? -1 - n : n;
      const far = first === -1 ? n : -1 - n;
      for (const i of [near, far]) {
        if (this.gapAt(k, this.couloirCentre(k, i)) >= B.throughCliff) continue;
        if (hash2(k * 31, i, this.seed + 133) >= B.couloirChance) this.firstCouloirCell = i;
        return this.firstCouloirCell;
      }
    }
    return null;
  }

  /** The slot of the first cliff band, if any. */
  private firstBand(): number | null {
    if (this.firstBandSlot === undefined) {
      this.firstBandSlot = null;
      for (let k = 0; k * this.slot < MOUNTAIN_ZONE.gone; k++) {
        if (this.feature(k)?.band) {
          this.firstBandSlot = k;
          break;
        }
      }
    }
    return this.firstBandSlot;
  }

  /**
   * The couloir cutting into cliff band k at x, if any (see BANDS): how much of the way into it
   * across (0 outside .. 1 between its walls) and how far (m) it cuts up into the band there.
   */
  private couloirAt(k: number, x: number): { couloir: number; cut: number } {
    const B = BANDS;
    const out = _couloir;
    out.couloir = 0;
    out.cut = 0;
    const i0 = Math.floor(x / B.couloirCell);
    for (let i = i0 - 1; i <= i0 + 1; i++) {
      const h = (n: number) => hash2(k * 31 + n, i, this.seed + 133);
      if (!this.hasCouloir(k, i)) continue;
      const half = (B.width[0] + h(1) * (B.width[1] - B.width[0])) / 2;
      const centre = this.couloirCentre(k, i);
      // Cut deepest up its middle, the head rounded: a chute narrowing up into the band.
      const across = Math.abs(x - centre) / (half + B.wall);
      if (across >= 1) continue;
      const inside = smoothstep(1, half / (half + B.wall), across);
      const depth = (B.cut[0] + h(3) * (B.cut[1] - B.cut[0])) * (1 - across * across);
      if (depth * inside > out.cut * out.couloir) {
        out.couloir = inside;
        out.cut = depth;
      }
    }
    return out;
  }

  /** How much of cliff band k is a gap at x (0 cliff .. 1 ramp: see BANDS). */
  private gapAt(k: number, x: number): number {
    return smoothstep(BANDS.gap[0], BANDS.gap[1], this.wave(x / BANDS.gapScale + 113.3, k * 5.17));
  }

  /**
   * Whether descent z lies at least `margin` m clear of every set piece (its hump or ramp, its drop
   * or its bell, with the line's wiggle), for landforms that mustn't run into one.
   */
  clearOf(z: number, margin: number): boolean {
    const k = Math.floor(-z / this.slot);
    for (let j = Math.max(0, k - 1); j <= k + 1; j++) {
      const f = this.feature(j);
      if (!f) continue;
      const [up, down] = extent(f);
      if (z < f.z + up + FEATURES.waveAmp + margin && z > f.z - down - FEATURES.waveAmp - margin) return false;
    }
    return true;
  }

  private feature(k: number): Feature | null {
    let f = this.features.get(k);
    if (f !== undefined) return f;
    const F = FEATURES;
    const r = (i: number) => hash2(k, i, this.seed + 101);
    const range = ([a, b]: readonly number[], i: number) => a + r(i) * (b - a);
    f = null;
    if ((k + 1) * this.slot > this.until) {
      // Past the last slot allowed: none.
    } else if (k >= FEATURES.firstSlot && (k + 1) * this.slot <= MOUNTAIN_ZONE.gone) {
      f = this.bandFeature(k);
    } else if (this.preset === 'classic') {
      f = this.classicFeature(k, r);
    } else if (k >= F.firstSlot && r(0) < F.chance) {
      const kind = pick(F.weights, r(1));
      const base: Feature = { kind, z: 0, drop: 0, length: 1, lip: 0, hump: false, lipUp: 1, lipDown: 1, lipPower: 1, bell: 0, halfWidth: 1, band: null };
      // How far the feature reaches uphill and downhill of its anchor.
      let up = 0;
      let down = 0;
      if (kind === 'drop') {
        const big = r(2) < F.bigDropChance;
        base.drop = big ? range([F.bigDropMin, F.bigDropMax], 3) : range([F.dropMin, F.dropMax], 3);
        base.length = Math.max(range([F.lengthMin, F.lengthMax], 4), (1.5 * base.drop) / F.maxExtraSlope);
        if (r(5) < F.lipChance) {
          Object.assign(base, { lip: range([F.lipMin, F.lipMax], 6), lipUp: F.lipUp, lipDown: F.lipDown, lipPower: F.lipPower });
        }
        up = base.lipUp + base.lipDown;
        down = base.length;
      } else if (kind === 'kicker') {
        base.drop = range(F.kickerDrop, 3);
        base.length = range(F.kickerLength, 4);
        Object.assign(base, { lip: range([F.kickerMin, F.kickerMax], 5), lipUp: range(F.kickerUp, 6), lipDown: F.kickerDown, lipPower: F.kickerPower });
        up = base.lipUp + base.lipDown;
        down = base.length;
      } else {
        const size = kind === 'valley' ? range(F.valleyDepth, 3) : range(F.hillHeight, 3);
        base.bell = kind === 'valley' ? -size : size;
        base.halfWidth = size * (F.bellWidth + r(4) * F.bellExtra);
        up = down = base.halfWidth;
      }
      // Anchor somewhere in the slot with the whole feature inside its margins.
      const room = F.slot - 2 * F.margin - up - down;
      base.z = -k * F.slot - F.margin - up - r(7) * Math.max(0, room);
      f = base;
    }
    if (f && !f.band) {
      const [up, down] = extent(f);
      if (this.taken(-f.z - up - F.waveAmp, -f.z + down + F.waveAmp)) f = null;
    }
    this.features.set(k, f);
    return f;
  }

  /** A classic slot: a drop in about two of three, half with a launch hump. Draws as it always has, so seeds keep their terrain. */
  private classicFeature(k: number, r: (i: number) => number): Feature | null {
    const C = CLASSIC;
    if (k < FEATURES.firstSlot || r(0) >= C.chance) return null;
    const drop = C.dropMin + r(1) * (C.dropMax - C.dropMin);
    const length = Math.max(C.lengthMin + r(2) * (C.lengthMax - C.lengthMin), (1.5 * drop) / C.maxExtraSlope);
    const room = C.slot - 2 * C.margin - length;
    return {
      kind: 'drop',
      z: -k * C.slot - C.margin - r(3) * Math.max(0, room),
      drop,
      length,
      lip: r(4) < C.jumpChance ? C.lipMin + r(5) * (C.lipMax - C.lipMin) : 0,
      hump: true,
      lipUp: C.lipWidth,
      lipDown: 0,
      lipPower: 1,
      bell: 0,
      halfWidth: 1,
      band: null,
    };
  }

  /** A cliff band (see BANDS) in slot k, on the snowy mountain, or none. */
  private bandFeature(k: number): Feature | null {
    const B = BANDS;
    const r = (i: number) => hash2(k, i, this.seed + 131);
    if (r(0) >= B.chance) return null;
    const drop = B.drop[0] + r(1) * (B.drop[1] - B.drop[0]);
    const length = (1.5 * drop) / B.cliffSlope;
    const gapLength = (1.5 * drop) / B.gapSlope;
    const room = this.slot - 2 * B.margin - B.cut[1] - gapLength - 2 * FEATURES.waveAmp;
    return {
      kind: 'drop',
      z: -k * this.slot - B.margin - FEATURES.waveAmp - B.cut[1] - r(2) * Math.max(0, room),
      drop,
      length,
      lip: 0,
      hump: false,
      lipUp: 1,
      lipDown: 1,
      lipPower: 1,
      bell: 0,
      halfWidth: 1,
      band: { gapLength },
    };
  }

  /**
   * How far down a cliff band in slot k is at (x, z), 0 above it .. 1 below, its line at `zs`: the
   * cliff's, the gap's ramp's and the couloir's chute's profiles, blended across by how much of each
   * is here (blending heights, not lengths, so a buttress tapers over the whole blend).
   */
  private bandAt(f: Feature, k: number, x: number, z: number, zs: number): number {
    const gap = this.gapAt(k, x);
    const { couloir, cut } = this.couloirAt(k, x);
    const cliff = smoothstep(0, 1, (zs - z) / f.length);
    const ramp = smoothstep(0, 1, (zs - z) / f.band!.gapLength);
    const open = cliff + (ramp - cliff) * gap;
    if (couloir <= 0) return open;
    const chute = smoothstep(0, 1, (zs + cut - z) / (cut + f.length));
    return open + (chute - open) * couloir;
  }

  private cumulativeDrop(k: number): number {
    while (this.cumulative.length <= k) {
      const j = this.cumulative.length - 1;
      this.cumulative.push(this.cumulative[j] + (this.feature(j)?.drop ?? 0));
    }
    return this.cumulative[k];
  }
}

/** How far (m) a set piece reaches uphill and downhill of its line. */
function extent(f: Feature): [up: number, down: number] {
  if (f.bell !== 0) return [f.halfWidth, f.halfWidth];
  if (f.band) return [BANDS.cut[1], f.band.gapLength];
  return [f.lipUp + f.lipDown, f.length];
}

/** Picks a key with probability proportional to its weight, from `r` in 0..1. */
function pick<K extends string>(weights: Record<K, number>, r: number): K {
  const entries = Object.entries(weights) as [K, number][];
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  let acc = 0;
  for (const [key, w] of entries) {
    acc += w / total;
    if (r < acc) return key;
  }
  return entries[entries.length - 1][0];
}
