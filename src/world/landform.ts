import type { NoiseFunction2D } from 'simplex-noise';
import type { CreekSpot, Forest } from './forest';
import type { Mountain } from './mountain';
import { PLAINS } from './plains';
import { hash2, makeNoise, smoothstep } from './noise';

/**
 * Valleys running roughly with the fall line (−Z), with ridges between them. Each valley follows
 * its own meandering line; the ground rises with the distance from the nearest line, so flank
 * steepness stays under control (see `depth`). Feel values, tuned on relief maps
 * (`node scripts/terrain-map.mjs`).
 */
const VALLEYS = {
  /** Average distance (m) between neighbouring valley lines across the slope. */
  spacing: 360,
  /** How far (× spacing) each line sits off its column's middle, and wanders with `meanderScale` m of descent. */
  jitter: 0.32,
  meanderScale: 700,
  /** All lines bend together: sideways shift (m) from noise at `bendScale` m. */
  bendScale: 900,
  bendAmp: 120,
  /**
   * Ridge tops above the deepest valley floors (m), and the flank's width (m) from a floor's edge
   * to the crest. Exaggerated on purpose, so the valleys read against the base slope (−32 m per
   * 100 m). Steepest flank ≈ 1.5 × depth / flank: 0.5 here (×1.1–1.2 where the lines bend).
   */
  depth: 60,
  flank: 180,
  /**
   * Flank profile: the slope builds up over this share of the flank at the floor's edge and eases
   * off over this share below the crest. A short bottom makes the floor's edge read as one.
   */
  roundFloor: 0.15,
  roundCrest: 0.5,
  /** Flat valley floor either side of the line (m), varying per valley up to + `floorExtra`. */
  floor: 10,
  floorExtra: 20,
  /** Where two flanks meet below their crests, the ridge line is rounded over about this height (m). */
  crestRounding: 3,
  /**
   * Each valley deepens and shallows along its length (fading out entirely where its noise is
   * lowest, so ridges now and then join up), from noise at `fadeScale` m of descent.
   */
  fadeScale: 800,
  /**
   * Some country is deeply cut, some open broad slope: valley depth swings between `reliefMin` and
   * 1 × over `reliefScale` m (stretched along the fall line). The ridge tops stay put, so a
   * shallower valley has a higher floor, never a tilted one.
   */
  reliefScale: 900,
  reliefMin: 0.5,
};

/**
 * Ledges: shoulders along a valley's flank where it levels off for a stretch, steeper above and
 * below to make up the height. Each side of each valley has its own ledge height, and ledges come
 * and go along the valley. Feel values.
 */
const LEDGES = {
  /** Where up the flank (0 floor .. 1 crest) a side's ledge sits: per side, between these. */
  at: [0.3, 0.65] as const,
  /**
   * Half width of the ledge, as a share of the flank (× VALLEYS.flank m: ≈22 m). At full strength
   * its middle is level and the rest of the flank steepens by 1 / (1 − width): ≈14 %.
   */
  width: 0.12,
  /** Ledges come and go along the valley: strength from noise at `scale` m of descent, full past `fullAt`. */
  scale: 450,
  from: -0.1,
  fullAt: 0.35,
};

/**
 * Gullies: grooves cut down the valley flanks, following the ground's own fall line (so they run
 * slantwise into the valleys and bend with them), forking and joining. An analytic erosion filter:
 * stripes along the fall line, blended between jittered points so their phase wanders. Feel values.
 */
const GULLIES = {
  /** Roughly the distance (m) between neighbouring gullies. */
  cell: 55,
  /**
   * Groove depth scale (m). Blending the stripes averages them down, so actual grooves come out
   * around a third of this below the ribs, more where several line up.
   */
  depth: 14,
  /**
   * The fall line the gullies follow is worked out on a grid of this spacing (m) and blended in
   * between: it turns smoothly over ridge lines (no notches where it swings round) and is cached.
   */
  directionGrid: 16,
  /**
   * Where the fall line turns sharply from one grid node to the next (ridge lines, ledges, floor
   * edges) the stripes would spin round and leave notches: gullies fade out as neighbouring
   * directions part from `turnFrom`° to `turnTo`°.
   */
  turnFrom: 10,
  turnTo: 80,
  /** How quickly a jittered point's stripes fade with distance (per cell², Gaussian). */
  falloff: 2.5,
  /** On a valley's flank: grow in over this share above the floor, fade out above `crestFade`. */
  floorFade: 0.15,
  crestFade: [0.6, 1] as const,
  /**
   * Gullies start below a ridge line between two valleys: they fade in until the ground lies this
   * far (m) below where the two valleys' flanks meet. At the line itself the fall line flips side,
   * and the stripes would jump with it.
   */
  ridgeFade: 10,
  /** Valleys shallower than `openBelow` m count as open slope, where gullies are this much weaker. */
  open: 0.3,
  openBelow: [8, 25] as const,
  /** Some stretches gully up more than others: patches of noise at `patchScale` m. */
  patchScale: 350,
  patchMin: 0.4,
};

/**
 * Rocky knolls: small stone hills shaped like glacier-worn rock (roches moutonnées), a long gentle
 * ramp on the uphill side where the ice rode up and a short steep face downhill where it plucked
 * the rock away, steep sides between. Coming down the mountain you run up the ramp and fly off the
 * face, or swing round it. Their steep faces and crowns are rock (Biome.isRock). Feel values.
 */
const KNOLLS = {
  /** One candidate knoll per square cell this size (m), jittered inside it. */
  cell: 150,
  /** The chance a cell holds one: in grassy and in fully rocky country (Biome.rockiness). */
  chance: 0.1,
  rockyChance: 0.55,
  /** Valley floors hold fewer (× `floorShare`): knolls stand on flanks, ledges and open slope. */
  floorShare: 0.3,
  /** Height (m), and half width across the slope as a multiple of it, so all are about as steep. */
  height: [4, 8] as const,
  widthPerHeight: [2.0, 2.8] as const,
  /**
   * Along the slope, as a multiple of the half width: the ramp uphill and the face downhill. The
   * crown (this share of the way out) is rounded; the steepest slope is 1.5 × height / ((1 − crown) × length):
   * sides ≈ 42°, face ≈ 52° (≈ 60° falling away with the base slope), ramp ≈ 18° (about level against it).
   */
  ramp: 2.6,
  face: 0.7,
  crown: 0.3,
  /** Each knoll turns up to this far (radians) off the fall line. */
  yaw: 0.35,
  /** Ragged outline and crown: the distance out wobbles by ± this share (noise at `raggedScale` m). */
  ragged: 0.12,
  raggedScale: 9,
};

/** Where knolls may stand and how rocky the country is there (from the terrain around the landforms). */
export interface KnollSites {
  /** 0 grassy .. 1 rocky country. */
  rockiness(x: number, z: number): number;
  /** Whether a knoll reaching `reach` m from (x, z) stays clear of the set pieces and the start. */
  clear(x: number, z: number, reach: number): boolean;
}

interface Knoll {
  x: number;
  z: number;
  height: number;
  /** Half width across, and lengths up the ramp and down the face (m). */
  half: number;
  ramp: number;
  face: number;
  cos: number;
  sin: number;
  /** Farthest any of it reaches from (x, z), ragged edge included. */
  reach: number;
}

/** Where a spot sits among the valleys and what shapes it (see Landform.sample). */
export interface LandformSpot {
  /** How far (m) the ground lies below the ridge tops. */
  below: number;
  /** Position across the lowest valley's flank: < 0 on its floor, 0..1 up the flank, ≥ 1 at the top. */
  flank: number;
  /** Distance (m) from that valley's line. */
  fromLine: number;
  /** That valley's depth here (m): little where the country is open, and it fades in and out along its length. */
  depth: number;
  /** Ledge strength here (0..1): 1 in the level middle of a full ledge. */
  ledge: number;
  /** How far (m) the ground lies below the next-lowest valley's flank: 0 on a ridge line between two valleys. */
  ridgeGap: number;
  /** The gullies' height offset (m): negative in a groove, positive on the rib between two. */
  gully: number;
  /** How far up a rocky knoll (0 off one .. 1 on its crown), as a share of its height. */
  knoll: number;
}

/**
 * The desert's dunes, which take over from the valleys, gullies and knolls: how far those have
 * flattened out at descent z (0..1), how far the dunes have grown in (0..1), and the dunes' height
 * at full growth (see Dunes).
 */
export interface DesertLand {
  flatten(z: number): number;
  share(z: number): number;
  height(x: number, z: number): number;
}

/** The plains, which the landforms level off onto: how much of one (x, z) is (0..1, see Plains). */
export interface PlainLand {
  calm(x: number, z: number): number;
}

/**
 * The terrain's large landforms, without the moguls, kicker ridges and set pieces laid over them.
 * A pure function of position, independent of the biomes.
 */
export class Landform {
  private readonly meander: NoiseFunction2D;
  private readonly bend: NoiseFunction2D;
  private readonly fade: NoiseFunction2D;
  private readonly relief: NoiseFunction2D;
  private readonly patch: NoiseFunction2D;
  private readonly ledgeNoise: NoiseFunction2D;
  private readonly ragged: NoiseFunction2D;
  private readonly scratch: LandformSpot = emptySpot();
  /** Fall-line direction at directionGrid nodes, by node key: pure, so safe to keep. */
  private readonly directions = new Map<number, [number, number]>();
  private readonly coherences = new Map<number, number>();
  /** Knoll (or none) per knoll cell, by cell key: pure, so safe to keep. */
  private readonly knolls = new Map<number, Knoll | null>();

  /**
   * @param base the smooth ground the landforms are laid on (the downhill slope and gentle hills),
   *   which the gullies follow down along with the valleys
   * @param sites where rocky knolls may stand
   * @param desert the dunes the landforms give way to down in the desert
   * @param mountain the snowy mountain's bowls, which stand in for the valleys and gullies at the top
   * @param forest the snowy forest's shallower, broader valleys and softer gullies
   * @param plains the plains the landforms level off onto
   */
  constructor(
    private readonly seed: number,
    private readonly base: (x: number, z: number) => number,
    private readonly sites: KnollSites,
    private readonly desert: DesertLand,
    private readonly mountain: Mountain,
    private readonly forest: Forest,
    private readonly plains: PlainLand,
  ) {
    this.meander = makeNoise(seed + 20);
    this.bend = makeNoise(seed + 21);
    this.fade = makeNoise(seed + 22);
    this.relief = makeNoise(seed + 23);
    this.patch = makeNoise(seed + 24);
    this.ledgeNoise = makeNoise(seed + 25);
    this.ragged = makeNoise(seed + 26);
    const K = KNOLLS;
    const biggest = (K.height[1] * K.widthPerHeight[1] * Math.max(K.ramp, 1)) / (1 - K.ragged);
    if (biggest >= K.cell / 2) throw new Error(`Knolls reach up to ${biggest.toFixed(0)} m, more than half their ${K.cell} m cell`);
  }

  /** The smooth lie of the land at (x, z): the base with valleys and gullies cut into it, and rocky knolls on it. */
  height(x: number, z: number): number {
    return this.evaluate(x, z, this.scratch);
  }

  /** The landform's height at (x, z), filling `spot` with what shapes it there. */
  sample(x: number, z: number, spot: LandformSpot): number {
    return this.evaluate(x, z, spot);
  }

  /** What shapes the ground at (x, z): for the dev inspection view. */
  inspect(x: number, z: number): LandformSpot {
    const spot = emptySpot();
    this.evaluate(x, z, spot);
    return spot;
  }

  /** The ledge on one side of valley k at descent z, applied to flank position t. */
  private ledge(k: number, right: boolean, z: number, t: number): { t: number; here: number } {
    const L = LEDGES;
    if (t <= 0 || t >= 1) return { t, here: 0 };
    const side = right ? 1 : 0;
    const at = L.at[0] + (L.at[1] - L.at[0]) * hash2(k, side, this.seed + 251);
    const strength = smoothstep(L.from, L.fullAt, this.ledgeNoise(k * 7.7 + side * 3.1, z / L.scale));
    return ledgeShift(t, at, L.width, strength);
  }

  private evaluate(x: number, z: number, spot: LandformSpot): number {
    const share = this.desert.share(z);
    const flat = this.desert.flatten(z);
    // In the desert: dunes on the base, nothing of the valleys (open ground to the environment).
    if (flat >= 1) {
      Object.assign(spot, emptySpot());
      return this.base(x, z) + this.desert.height(x, z) * share;
    }
    const calm = this.plains.calm(x, z);
    // Out on a plain: level at its depth below the ridge tops, easing down to the desert's ground.
    if (calm >= 1) {
      Object.assign(spot, emptySpot(), { below: PLAINS.below });
      return this.base(x, z) + (VALLEYS.depth - PLAINS.below) * (1 - flat) + this.desert.height(x, z) * share;
    }
    const top = this.mountain.share(z);
    // At the top, bowls instead of the valleys and gullies (the bowls' ridges at the valleys' crest
    // height), easing over into them below it.
    let valleys: number;
    let knoll: number;
    if (top >= 1) {
      valleys = VALLEYS.depth - this.mountain.sample(x, z, spot);
      spot.ledge = 0;
      knoll = this.knoll(x, z, spot);
      // No gullies down the bowls: the snow fills them smooth.
      spot.gully = 0;
    } else {
      valleys = this.valleys(x, z, spot);
      knoll = this.knoll(x, z, spot);
      // The gullies read the valley's spot, so they fade out with it rather than jump.
      spot.gully = this.gullies(x, z, spot) * (1 - top);
      if (top > 0) {
        const bowls = VALLEYS.depth - this.mountain.sample(x, z, _bowlSpot);
        valleys += (bowls - valleys) * top;
        // The spot is the bowl's or the valley's, whichever shape holds more here; its depth both's.
        const depth = spot.depth * (1 - top) + _bowlSpot.depth * top;
        if (top >= 0.5) {
          Object.assign(spot, _bowlSpot);
          spot.ledge = 0;
        }
        spot.depth = depth;
      }
    }
    spot.below = VALLEYS.depth - valleys;
    // The snowy forest's creeks cut in, and its pillows stand on the rest.
    const creek = this.forest.creek(x, z, _creek);
    const pillows = this.forest.pillows(x, z, creek.bed, this.sites.clear);
    let relief = valleys + spot.gully + knoll - creek.sink + pillows;
    if (calm > 0) {
      relief += (VALLEYS.depth - PLAINS.below - relief) * calm;
      spot.below += (PLAINS.below - spot.below) * calm;
      const keep = 1 - calm;
      spot.depth *= keep;
      spot.gully *= keep;
      spot.knoll *= keep;
      spot.ledge *= keep;
    }
    if (flat <= 0) return this.base(x, z) + relief;
    // Through the steppe the valleys, gullies and knolls flatten out as the dunes grow in.
    const keep = 1 - flat;
    spot.depth *= keep;
    spot.gully *= keep;
    spot.knoll *= keep;
    spot.ledge *= keep;
    return this.base(x, z) + relief * keep + this.desert.height(x, z) * share;
  }

  /** The rocky knoll's height (m) at (x, z), if one stands here, setting `spot.knoll`. */
  private knoll(x: number, z: number, spot: LandformSpot): number {
    const K = KNOLLS;
    const k = this.knollIn(Math.floor(x / K.cell), Math.floor(z / K.cell));
    spot.knoll = 0;
    if (!k) return 0;
    const dx = x - k.x;
    const dz = z - k.z;
    if (dx * dx + dz * dz >= k.reach * k.reach) return 0;
    // Uphill (+z) is the ramp side, turned by the knoll's yaw.
    const along = dz * k.cos + dx * k.sin;
    const across = dx * k.cos - dz * k.sin;
    const a = along >= 0 ? along / k.ramp : -along / k.face;
    const out = Math.hypot(a, across / k.half) * (1 + K.ragged * this.ragged(x / K.raggedScale, z / K.raggedScale));
    spot.knoll = 1 - smoothstep(K.crown, 1, out);
    return k.height * spot.knoll;
  }

  /**
   * The knoll in cell (ix, iz), or null. Jittered only so far that it stays inside its cell, so a
   * spot only ever needs its own cell's knoll.
   */
  private knollIn(ix: number, iz: number): Knoll | null {
    const K = KNOLLS;
    const key = nodeKey(ix, iz);
    let k = this.knolls.get(key);
    if (k !== undefined) return k;
    const r = (i: number) => hash2(ix * 31 + i, iz, this.seed + 261);
    const height = K.height[0] + r(0) * (K.height[1] - K.height[0]);
    const half = height * (K.widthPerHeight[0] + r(1) * (K.widthPerHeight[1] - K.widthPerHeight[0]));
    const ramp = half * K.ramp;
    const face = half * K.face;
    const reach = Math.max(ramp, half) / (1 - K.ragged);
    const room = K.cell / 2 - reach;
    const x = (ix + 0.5) * K.cell + (r(2) * 2 - 1) * room;
    const z = (iz + 0.5) * K.cell + (r(3) * 2 - 1) * room;
    k = null;
    if (this.sites.clear(x, z, reach)) {
      const rocky = this.sites.rockiness(x, z);
      const spot = emptySpot();
      this.valleys(x, z, spot);
      const onFloor = spot.flank < 0 && spot.depth > VALLEYS.depth * 0.25;
      const chance = (K.chance + (K.rockyChance - K.chance) * rocky) * (onFloor ? K.floorShare : 1);
      if (r(4) < chance) {
        const yaw = (r(5) * 2 - 1) * K.yaw;
        k = { x, z, height, half, ramp, face, cos: Math.cos(yaw), sin: Math.sin(yaw), reach };
      }
    }
    if (this.knolls.size > 100_000) this.knolls.clear();
    this.knolls.set(key, k);
    return k;
  }

  /**
   * The ground's gradient (base and valleys) at (x, z), blended from the direction grid, and how
   * steady the direction is around here (see gridCoherence), blended the same way.
   */
  private fallLine(x: number, z: number): [number, number, number] {
    const n = GULLIES.directionGrid;
    const fx = x / n;
    const fz = z / n;
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const a = this.gridGradient(ix, iz);
    const b = this.gridGradient(ix + 1, iz);
    const c = this.gridGradient(ix, iz + 1);
    const d = this.gridGradient(ix + 1, iz + 1);
    const gx = (a[0] * (1 - tx) + b[0] * tx) * (1 - tz) + (c[0] * (1 - tx) + d[0] * tx) * tz;
    const gz = (a[1] * (1 - tx) + b[1] * tx) * (1 - tz) + (c[1] * (1 - tx) + d[1] * tx) * tz;
    const ca = this.gridCoherence(ix, iz);
    const cb = this.gridCoherence(ix + 1, iz);
    const cc = this.gridCoherence(ix, iz + 1);
    const cd = this.gridCoherence(ix + 1, iz + 1);
    const coherence = (ca * (1 - tx) + cb * tx) * (1 - tz) + (cc * (1 - tx) + cd * tx) * tz;
    return [gx, gz, coherence];
  }

  /** Cosine of the widest angle between a grid node's direction and its four neighbours'. */
  private gridCoherence(ix: number, iz: number): number {
    const key = nodeKey(ix, iz);
    let c = this.coherences.get(key);
    if (c !== undefined) return c;
    const unit = (g: [number, number]) => {
      const len = Math.hypot(g[0], g[1]);
      return [g[0] / len, g[1] / len];
    };
    const [ux, uz] = unit(this.gridGradient(ix, iz));
    c = 1;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const [vx, vz] = unit(this.gridGradient(ix + dx, iz + dz));
      c = Math.min(c, ux * vx + uz * vz);
    }
    if (this.coherences.size > 200_000) this.coherences.clear();
    this.coherences.set(key, c);
    return c;
  }

  private gridGradient(ix: number, iz: number): [number, number] {
    const key = nodeKey(ix, iz);
    let g = this.directions.get(key);
    if (g) return g;
    const n = GULLIES.directionGrid;
    const x = ix * n;
    const z = iz * n;
    const e = n / 2;
    const ground = (px: number, pz: number) => this.base(px, pz) + this.valleys(px, pz);
    g = [(ground(x + e, z) - ground(x - e, z)) / (2 * e), (ground(x, z + e) - ground(x, z - e)) / (2 * e)];
    // The streamed terrain uses a few thousand nodes; drop them all now and then rather than track use.
    if (this.directions.size > 200_000) this.directions.clear();
    this.directions.set(key, g);
    return g;
  }

  /** Gully height offset at (x, z). */
  private gullies(x: number, z: number, spot: LandformSpot): number {
    const G = GULLIES;
    const onFlank = smoothstep(0, G.floorFade, spot.flank) * smoothstep(G.crestFade[1], G.crestFade[0], spot.flank);
    const valley = smoothstep(G.openBelow[0], G.openBelow[1], spot.depth);
    const patch = G.patchMin + (1 - G.patchMin) * smoothstep(-0.3, 0.3, this.patch(x / G.patchScale, z / G.patchScale));
    const belowRidge = smoothstep(0, G.ridgeFade, spot.ridgeGap);
    // Across a ledge the fall line swings round within metres (as on a ridge line): fade them out.
    // Knolls are whole rock: no grooves up them.
    const offLedge = 1 - spot.ledge;
    const offKnoll = 1 - smoothstep(0, 0.3, spot.knoll);
    const strength = (G.open + (onFlank - G.open) * valley) * patch * belowRidge * offLedge * offKnoll;
    if (strength <= 0) return 0;
    // Stripes run along the fall line: their phase advances across it.
    const [gx, gz, coherence] = this.fallLine(x, z);
    const steady = smoothstep(Math.cos((G.turnTo * Math.PI) / 180), Math.cos((G.turnFrom * Math.PI) / 180), coherence);
    if (steady <= 0) return 0;
    const len = Math.hypot(gx, gz);
    const ax = gz / len;
    const az = -gx / len;
    const cx = x / G.cell;
    const cz = z / G.cell;
    const ix = Math.floor(cx - 0.5);
    const iz = Math.floor(cz - 0.5);
    let sum = 0;
    let weights = 0;
    // 4 × 4 jittered points around the spot; any point left out is over 1.5 cells away, where its
    // weight is under exp(−2.5 × 1.5²) ≈ 0.4 %, so the seams it leaves are about a centimetre.
    for (let j = -1; j <= 2; j++) {
      for (let i = -1; i <= 2; i++) {
        const dx = cx - (ix + i + hash2(ix + i, iz + j, this.seed + 241));
        const dz = cz - (iz + j + hash2(ix + i, iz + j, this.seed + 242));
        const w = Math.exp(-(dx * dx + dz * dz) * G.falloff);
        sum += w * Math.cos(2 * Math.PI * (dx * ax + dz * az));
        weights += w;
      }
    }
    return (G.depth / 2) * this.forest.gullies(z) * strength * steady * (sum / weights);
  }

  /** Height offset (m) of the valleys: 0 on the deepest floors, up to VALLEYS.depth on a crest. */
  private valleys(x: number, z: number, spot?: LandformSpot): number {
    const V = VALLEYS;
    // Shallower and broader in the snowy forest.
    const scale = this.forest.valleys(z, _forestValleys);
    const flank = V.flank * scale.flank;
    const u = x + V.bendAmp * this.bend(x / (V.bendScale * 2), z / V.bendScale);
    const k0 = Math.floor(u / V.spacing);
    // The ground is as low as the lowest valley profile around it: where two lines come close, the
    // ridge between them sinks and the valleys merge. Lines more than two columns away sit over
    // 2 × spacing off, beyond any floor + flank (keep it so), so they can't lower the ground here.
    let h = V.depth;
    let lowest = V.depth;
    let second = V.depth;
    // Start from a clean slate: on a crest no valley lies below, and stale values from the last
    // spot would leak in (the gullies read them).
    if (spot) Object.assign(spot, emptySpot());
    for (let k = k0 - 2; k <= k0 + 2; k++) {
      const line = (k + 0.5 + V.jitter * this.meander(k * 13.7, z / V.meanderScale)) * V.spacing;
      const floor = (V.floor + hash2(k, 0, this.seed + 211) * V.floorExtra) * scale.floor;
      // Relief read at the valley's line, not here, so the whole valley shares one floor height.
      const relief = V.reliefMin + (1 - V.reliefMin) * smoothstep(-0.4, 0.4, this.relief(line / V.reliefScale, z / (V.reliefScale * 2)));
      const depth = V.depth * scale.depth * relief * smoothstep(-0.8, 0.0, this.fade(k * 9.3, z / V.fadeScale));
      const t = (Math.abs(u - line) - floor) / flank;
      const ledge = this.ledge(k, u > line, z, t);
      const profile = V.depth - depth * (1 - flankProfile(ledge.t, V.roundFloor, V.roundCrest));
      h = smoothMin(h, profile, V.crestRounding);
      if (spot && profile < lowest) {
        second = lowest;
        lowest = profile;
        Object.assign(spot, { flank: t, fromLine: Math.abs(u - line), depth, ledge: ledge.here });
      } else if (profile < second) {
        second = profile;
      }
    }
    if (spot) spot.ridgeGap = second - lowest;
    return h;
  }
}

const _creek: CreekSpot = { sink: 0, bed: 0 };
const _forestValleys = { depth: 1, flank: 1, floor: 1 };
const _bowlSpot = { below: 0, flank: 0, fromLine: 0, depth: 0, ridgeGap: 0 };

/** A numeric cache key for grid node (ix, iz), unique while |iz| < 500 000 (far beyond any reachable distance). */
function nodeKey(ix: number, iz: number): number {
  return ix * 1_000_003 + iz;
}

export function emptySpot(): LandformSpot {
  return { below: 0, flank: Infinity, fromLine: Infinity, depth: 0, ledge: 0, ridgeGap: Infinity, gully: 0, knoll: 0 };
}

/**
 * 0 on the floor (t ≤ 0) to 1 at the crest (t ≥ 1): a straight flank whose slope builds up over
 * `bottom` of it and eases off over `top`, so both ends are rounded. Steepest: 1 / (1 − (bottom + top) / 2).
 */
function flankProfile(t: number, bottom: number, top: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const m = 1 / (1 - (bottom + top) / 2);
  if (t < bottom) return (m * t * t) / (2 * bottom);
  if (t > 1 - top) return 1 - (m * (1 - t) * (1 - t)) / (2 * top);
  return m * (t - bottom / 2);
}

/**
 * Moves position `t` along a flank (0..1) so the flank levels off around `at` (half width `w`)
 * with `strength` 0..1, steepening the rest to keep both ends in place. Returns the moved
 * position and how level it is here (0..1).
 */
function ledgeShift(t: number, at: number, w: number, strength: number): { t: number; here: number } {
  if (strength <= 0 || t <= 0 || t >= 1) return { t, here: 0 };
  // A cosine bump of area w around `at`, and its integral up to t.
  const d = t - at;
  const bump = Math.abs(d) < w ? 0.5 * (1 + Math.cos((Math.PI * d) / w)) : 0;
  const area = d <= -w ? 0 : d >= w ? w : 0.5 * (d + w) + (w / (2 * Math.PI)) * Math.sin((Math.PI * d) / w);
  // The slope dt'/dt is 1 − a (bump − w): level at the middle when a = 1 / (1 − w).
  const a = strength / (1 - w);
  return { t: t - a * (area - w * t), here: strength * bump };
}

/** Polynomial smooth minimum: like Math.min, but rounded where a and b are within k of each other. */
function smoothMin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * k) / 4;
}
