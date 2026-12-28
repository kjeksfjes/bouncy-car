import * as THREE from 'three';
import type { NoiseFunction2D } from 'simplex-noise';
import { SUN_DIR } from '../render/stage';
import { Biome, DESERT_ZONE, treeSuitability, type GroundMix, type SandLooseness, type SnowPack, type Stand } from './biome';
import type { EnvSample } from './environment';
import { emptySample, Environment, GRID_STEP } from './environment';
import { DEFAULT_DESCENT_STYLE, Descents, type DescentStyle } from './descents';
import { Dunes } from './dunes';
import { DescentFeatures, type TerrainPreset } from './features';
import { HeightCache } from './heightCache';
import { Forest, type CreekSpot } from './forest';
import { Landform } from './landform';
import { LandmarkLayout } from './landmarks';
import { Mountain } from './mountain';
import { makeNoise, smoothstep } from './noise';
import { Roads } from './road';

/**
 * Shape of the mountain. These are hand-tuned feel values, not physical
 * constants: tweak them to change how the slope rides.
 */
/** The mountain's plain downhill slope (rise over run, downhill along −Z): see SHAPE.slope. */
export const MOUNTAIN_SLOPE = 0.32;

const SHAPE = {
  /** Downhill gradient along −Z (rise over run). 0.32 ≈ 18°. */
  slope: MOUNTAIN_SLOPE,
  /** Gentle rolling hills under the ridges and valleys (see Landform), so not every rise runs with the fall line. */
  largeScale: 260,
  largeAmp: 5,
  /** Weight of the second, smaller rolling-hill octave. */
  largeDetail: 0.3,
  /**
   * Varied preset only: a broad swell along the fall line, so some stretches run steeper and
   * faster, others gentler (±swellAmp / swellScale ≈ ±0.08 on the slope, more where it turns).
   * Stretched across the slope.
   */
  swellScale: 420,
  swellScaleX: 1600,
  swellAmp: 22,
  /** Moguls – the bumps you bounce over. */
  midScale: 38,
  midAmp: 2.0,
  /** Varied preset only: bumpy and smooth stretches, the moguls swinging between these multiples over `roughScale` m. */
  roughScale: 650,
  roughMin: 0.45,
  roughMax: 1.5,
  /** On the snowy mountain the powder smooths the moguls over: this share of them is left (see Mountain). */
  mountainMoguls: 0.45,
  /** In the desert the moguls give way to sand hummocks: noise at `hummockScale` m, ± `hummockAmp` m. */
  hummockScale: 18,
  hummockAmp: 0.7,
  /** Fine surface roughness – kept subtle so facets read smooth. */
  smallScale: 9,
  smallAmp: 0.06,
  /**
   * Kicker ridges running across the slope (stretched along X). Must stay
   * several car lengths wide: narrow ridges become spikes that high-centre the car.
   */
  ridgeScaleX: 140,
  ridgeScaleZ: 75,
  ridgeAmp: 2.6,
  ridgeSharpness: 3,
  ridgeMaskScale: 180,
  /**
   * Some kicker ridges come up bigger, for an extra launch: up to `bigKickerMax` × as tall where
   * noise at the ridges' own scale passes `bigKickerFrom` (full by `bigKickerTo`), about one in
   * five ridges. Broader too (their shape's sharpness divided by 1 + `bigKickerWiden` × the extra
   * height), so they stay ramps, not spikes.
   */
  bigKickerFrom: 0.2,
  bigKickerTo: 0.55,
  bigKickerMax: 1.7,
  bigKickerWiden: 0.5,
  /** No rocky knolls (see Landform) within this many metres of the start, or of a set piece. */
  knollSpawnClear: 100,
  knollFeatureClear: 30,
  /** Around the origin the ground blends into a plain downhill start pad. */
  spawnPadInner: 15,
  spawnPadOuter: 45,
};

/**
 * Like a real treeline: bare snow at the top, then sparse small trees that
 * grow denser and taller further down, up to a cap.
 * Distance is measured downhill (−Z) from the spawn.
 */
/**
 * The desert's cacti (see TreeLayout): at most `chance` per 6 m cell, in patches (noise at
 * `patchScale` m past `patch[0]`, full by `patch[1]`), on the low ground between the dunes (gone
 * from `low[0]` to `low[1]` m up a dune), in the desert proper (by its dryness, `dry`). Out on the
 * steppe before them, a few young lone columns (`steppe`): at most `chance` per cell, from
 * dryness `from[0]` (full by `from[1]`), fading out over `fade` as the desert's own take over.
 * Feel values.
 */
const CACTI = {
  chance: 0.004,
  patchScale: 300,
  patch: [-0.1, 0.5] as const,
  low: [1.5, 5] as const,
  dry: [0.8, 1] as const,
  steppe: { chance: 0.0008, from: [0.5, 0.8] as const, fade: [0.9, 1] as const },
};

const TREES = {
  rampStart: 400,
  rampEnd: 2500,
  /**
   * Max chance a candidate cell gets a tree, in the densest forest: 0.55 per 9 m cell, scaled to
   * the 6 m cells (× (6/9)², the same trees per area).
   */
  maxChance: 0.245,
  /** Tree size multiplier at the treeline; reaches 1 at rampEnd. */
  treelineScale: 0.4,
  /** Forest patchiness: smaller groves and gaps. */
  patchScale: 160,
  /**
   * Large open meadows inside the forest zone. Where the meadow noise rises
   * past `meadowFrom`, trees fade out, fully gone by `meadowTo`. Lower
   * thresholds = more open land (noise is roughly −1..1).
   */
  meadowScale: 480,
  meadowFrom: 0.05,
  meadowTo: 0.3,
  /** How far the forest patches' noise thresholds move per unit of tree suitability (see treeSuitability). */
  suitabilityShift: 0.3,
};

/**
 * Where sastrugi show (see TerrainField.sastrugi): on faces whose snow is this much wind-scoured
 * (a share of the snow's kinds: plain snow facing the wind comes out at ≈0.6). Feel values.
 */
const SASTRUGI = { scoured: [0.2, 0.5] as const };

/** See TerrainField.surface. */
export interface SurfaceLayers {
  moguls: number;
  kickers: number;
}

/**
 * Hard ground, which metal sparks against and the paint scratches on: past `stone` share of stone
 * or bare rock face (see TerrainField.isHard).
 */
export const HARD_GROUND = { stone: 0.5 };
/**
 * Half the span (m) hard ground reads its slope over: a terrain mesh cell, the scale the ground is
 * coloured and collided at, so a bump finer than the mesh doesn't count as a rock face.
 */
const MESH_SLOPE = GRID_STEP / 2;

const _surface: SurfaceLayers = { moguls: 0, kickers: 0 };
const _hardNormal = new THREE.Vector3();
const _hardEnv = emptySample();
const _colourNormal = new THREE.Vector3();
const _colourEnv = emptySample();
/** The plain mountain slope's normal, horizontal part (it tilts downhill, −Z). */
const _snowStand: Stand = { chance: 0, maturity: 0 };
const _creekSpot: CreekSpot = { sink: 0, bed: 0 };
const PLAIN_LEAN = new THREE.Vector2(0, -MOUNTAIN_SLOPE / Math.hypot(1, MOUNTAIN_SLOPE));
const _plainLean = new THREE.Vector2();
const _hardMix: GroundMix = { snow: 0, grass: 0, dirt: 0, sand: 0, stone: 0 };
const _stand: Stand = { chance: 0, maturity: 0 };

/** Kicker ridges at full height (m), for scaling them in the dev inspection view. */
export const KICKER_HEIGHT = SHAPE.ridgeAmp;

/** A place in the world. */
interface Spot {
  x: number;
  y: number;
  z: number;
}

/** Something this far (m) below a deck's surface still counts as on it: wheels and scrapes reach a little into it. */
const DECK_REACH = 1;
/** What a bridge's deck counts as: as the road's asphalt (see Biome.mix). */
const ASPHALT: Readonly<GroundMix> = { snow: 0, grass: 0, dirt: 0, sand: 0, stone: 1 };

/**
 * Analytic terrain height h(x, z). Everything (meshes, colliders, props,
 * camera clamping, spawning) reads from this one function, so it stays the
 * single source of truth for the ground.
 */
export class TerrainField {
  private readonly large: NoiseFunction2D;
  private readonly mid: NoiseFunction2D;
  private readonly small: NoiseFunction2D;
  private readonly ridge: NoiseFunction2D;
  private readonly ridgeMask: NoiseFunction2D;
  private readonly forest: NoiseFunction2D;
  private readonly meadow: NoiseFunction2D;
  private readonly swell: NoiseFunction2D;
  private readonly rough: NoiseFunction2D;
  private readonly bigKicker: NoiseFunction2D;
  /** Where the desert's cacti grow in patches (see CACTI). */
  private readonly cactusPatch: NoiseFunction2D;
  readonly features: DescentFeatures;
  readonly landforms: Landform;
  /** The desert's dunes, which the landforms give way to (see Dunes). */
  readonly dunes: Dunes;
  /** The desert's long descents (see Descents). */
  readonly descents: Descents;
  /** The snowy mountain's steeper slope and bowls (see Mountain). */
  readonly mountain: Mountain;
  /** The snowy forest's gentler, rolling slope and broader valleys (see Forest). */
  readonly woods: Forest;
  /** The old roads through the grassland and the desert, cut into the ground (see Roads). */
  readonly roads: Roads;
  /** What the ground is like (slope, curvature, moisture, sun exposure, elevation), for whatever grows on it. */
  readonly environment: Environment;
  private readonly spawnHeight: number;
  /** Ground cover (snow, thaw, grassland) along the descent. */
  readonly biome: Biome;
  /** Giant trees and tors to steer by (trees and boulders keep clear of them). */
  readonly landmarks: LandmarkLayout;

  /**
   * @param preset which terrain generator to use (see TerrainPreset)
   * @param descentStyle the desert's descents (see DESCENT_STYLES)
   */
  constructor(
    readonly seed: number,
    readonly preset: TerrainPreset = 'classic',
    readonly descentStyle: DescentStyle = DEFAULT_DESCENT_STYLE,
  ) {
    // The pillow fields' snow lies as powder, and the roads are asphalt or packed sand (both made below, before they're asked).
    this.biome = new Biome(seed, SUN_DIR, (x, z) => this.woods.pillowGround(x, z), (x, z) => this.roads.surface(x, z));
    this.large = makeNoise(seed);
    this.mid = makeNoise(seed + 1);
    this.small = makeNoise(seed + 2);
    this.ridge = makeNoise(seed + 3);
    this.ridgeMask = makeNoise(seed + 4);
    this.forest = makeNoise(seed + 5);
    this.meadow = makeNoise(seed + 7);
    this.swell = makeNoise(seed + 8);
    this.rough = makeNoise(seed + 9);
    this.bigKicker = makeNoise(seed + 10);
    this.cactusPatch = makeNoise(seed + 71);
    // No set pieces past the steppe's start: the dunes are the desert's.
    this.features = new DescentFeatures(seed, makeNoise(seed + 6), preset, DESERT_ZONE.steppe);
    this.descents = new Descents(seed, descentStyle);
    this.mountain = new Mountain(seed);
    this.woods = new Forest(seed);
    // The dunes die down on the descents' faces, so each reads as one long slope.
    this.dunes = new Dunes(seed, (x, z) => this.descents.face(x, z));
    this.landforms = new Landform(
      seed,
      (x, z) => this.baseGround(x, z),
      {
        rockiness: (x, z) => this.biome.rockyCountry(x, z),
        // No knolls where the dunes grow (they'd stay rock-coloured as they flatten).
        clear: (x, z, reach) =>
          Math.hypot(x, z) > SHAPE.knollSpawnClear + reach && this.features.clearOf(z, SHAPE.knollFeatureClear + reach) && -z < DESERT_ZONE.steppe - reach,
      },
      this.dunes,
      this.mountain,
      this.woods,
    );
    this.environment = new Environment(this, SUN_DIR);
    this.landmarks = new LandmarkLayout(this);
    this.roads = new Roads(seed, (x, z) => this.landform(x, z) + this.features.height(x, z) + this.descents.height(x, z));
    this.spawnHeight = this.rawHeight(0, 0);
  }

  height(x: number, z: number): number {
    return this.heightOver(x, z, this.landform(x, z));
  }

  /**
   * The ground's height, within about 3 cm (see HeightCache) and several times quicker:
   * for effects that look it up per particle per frame. Physics and anything that must match the
   * mesh use `height`.
   */
  quickHeight(x: number, z: number): number {
    return this.heights.at(x, z);
  }

  private readonly heights = new HeightCache((x, z) => this.height(x, z));

  /**
   * The ground's height at (x, z) given the landform there (see landform): adds the moguls, kicker
   * ridges and set pieces, and the spawn pad. For callers that already have the landform.
   */
  heightOver(x: number, z: number, landform: number): number {
    const raw = this.rawHeight(x, z, landform);
    const pad = smoothstep(SHAPE.spawnPadOuter, SHAPE.spawnPadInner, Math.hypot(x, z));
    if (pad <= 0) return raw;
    return raw + (this.spawnHeight + z * SHAPE.slope - raw) * pad;
  }

  /**
   * The smooth lie of the land: the downhill slope, ridges and valleys with gullies down their
   * flanks, gentle hills (and the varied preset's swell), without the moguls, kicker ridges and set pieces laid over it.
   */
  landform(x: number, z: number): number {
    return this.landforms.height(x, z);
  }

  /** The ground under the landforms: the downhill slope, gentle hills and the varied preset's swell. */
  private baseGround(x: number, z: number): number {
    const s = SHAPE;
    const large =
      (this.large(x / s.largeScale, z / s.largeScale) +
        s.largeDetail * this.large(x / (s.largeScale * 0.42) + 31.7, z / (s.largeScale * 0.42) - 12.3)) *
      s.largeAmp;
    const swell = this.preset === 'varied' ? this.swell(x / s.swellScaleX, z / s.swellScale) * s.swellAmp : 0;
    const rolls = this.woods.rolls(x, z, s.slope - this.woods.lessSlope(z));
    return z * s.slope + this.mountain.steeper(z) + this.woods.gentler(z) + rolls + swell + large;
  }

  /** The small-scale layers laid over the landform: moguls (with the fine roughness) and kicker ridges, in m. */
  surface(x: number, z: number, out: SurfaceLayers = { moguls: 0, kickers: 0 }): SurfaceLayers {
    const s = SHAPE;
    const roughness =
      this.preset === 'varied'
        ? s.roughMin + (s.roughMax - s.roughMin) * smoothstep(-0.4, 0.6, this.rough(x / s.roughScale, z / s.roughScale))
        : 1;
    // Toward the desert the moguls turn into hummocks and the kicker ridges flatten (the dunes take over).
    const desert = this.dunes.share(z);
    const top = this.mountain.share(z);
    let mid = this.mid(x / s.midScale, z / s.midScale) * s.midAmp * roughness * (1 - (1 - s.mountainMoguls) * top);
    if (desert > 0) mid += (this.mid(x / s.hummockScale + 57.1, z / s.hummockScale - 13.9) * s.hummockAmp - mid) * desert;
    const small = this.small(x / s.smallScale, z / s.smallScale) * s.smallAmp;
    const big = smoothstep(s.bigKickerFrom, s.bigKickerTo, this.bigKicker(x / s.ridgeScaleX, z / s.ridgeScaleZ));
    const size = 1 + (s.bigKickerMax - 1) * big;
    const ridgeShape = 1 - Math.abs(this.ridge(x / s.ridgeScaleX, z / s.ridgeScaleZ));
    const ridgeMask = smoothstep(-0.1, 0.5, this.ridgeMask(x / s.ridgeMaskScale, z / s.ridgeMaskScale));
    out.moguls = mid + small;
    out.kickers = Math.pow(ridgeShape, s.ridgeSharpness / (1 + (size - 1) * s.bigKickerWiden)) * s.ridgeAmp * size * ridgeMask * (1 - desert);
    return out;
  }

  private rawHeight(x: number, z: number, landform = this.landform(x, z)): number {
    const layers = this.surface(x, z, _surface);
    const natural = landform + layers.moguls + layers.kickers + this.features.height(x, z) + this.descents.height(x, z);
    return this.roads.shape(x, z, natural);
  }

  /** True on hard ground (see HARD_GROUND): mostly stone, or where the terrain shows mostly bare rock face. */
  isHard(x: number, z: number): boolean {
    const n = this.normal(x, z, _hardNormal, MESH_SLOPE);
    const env = this.environment.at(x, z, _hardEnv);
    const mix = this.biome.mix(x, z, n, env, _hardMix);
    return Math.max(mix.stone, this.biome.rockFace(n, env, mix.snow, mix.sand)) > HARD_GROUND.stone;
  }

  /**
   * How much of the ground at (x, z) shows grass or dirt (0..1): its cover's grass and dirt share,
   * less any bare rock face showing on steep ground (see Biome.rockFace). Ground the car can tear up.
   */
  softShare(x: number, z: number): number {
    const n = this.normal(x, z, _hardNormal, MESH_SLOPE);
    const env = this.environment.at(x, z, _hardEnv);
    const mix = this.biome.mix(x, z, n, env, _hardMix);
    const total = mix.snow + mix.grass + mix.dirt + mix.sand + mix.stone;
    if (total <= 0) return 0;
    return ((mix.grass + mix.dirt) / total) * (1 - this.biome.rockFace(n, env, mix.snow, mix.sand));
  }

  /** True where the terrain shows mostly bare rock face (see Biome.rockFace): steep ground, whatever its cover. */
  isRockFace(x: number, z: number): boolean {
    const n = this.normal(x, z, _hardNormal, MESH_SLOPE);
    const env = this.environment.at(x, z, _hardEnv);
    return this.biome.rockFace(n, env, this.biome.snowCover(x, z, n, env), this.biome.sandCover(x, z, n, env)) > HARD_GROUND.stone;
  }

  /** The ground's colour at (x, z), into `out`: as the terrain is drawn there (see Biome.colour), the roads' asphalt left out. */
  groundColour(x: number, z: number, out: THREE.Color): THREE.Color {
    return this.biome.colour(x, z, this.normal(x, z, _colourNormal), this.environment.at(x, z, _colourEnv), out);
  }

  /** The deck under something at `at`, by its height (m); NaN off the bridges, and beneath them. */
  deckUnder(at: Readonly<Spot>): number {
    const deck = this.roads.deck(at.x, at.z);
    return at.y > deck - DECK_REACH ? deck : NaN;
  }

  /** The height (m) of what's under something at `at`: a bridge's deck, or the ground. */
  heightUnder(at: Readonly<Spot>): number {
    const deck = this.deckUnder(at);
    return Number.isNaN(deck) ? this.height(at.x, at.z) : deck;
  }

  /** The normal of what's under something at `at` (see heightUnder). */
  normalUnder(at: Readonly<Spot>, out = new THREE.Vector3()): THREE.Vector3 {
    return Number.isNaN(this.deckUnder(at)) ? this.normal(at.x, at.z, out) : this.roads.deckNormal(at.x, at.z, out);
  }

  /** What's under something at `at` is made of (see groundMix): a bridge's deck is asphalt. Shared result, overwritten on the next call. */
  mixUnder(at: Readonly<Spot>): Readonly<GroundMix> {
    return Number.isNaN(this.deckUnder(at)) ? this.groundMix(at.x, at.z) : ASPHALT;
  }

  /** Whether it's hard under something at `at` (see isHard). */
  hardUnder(at: Readonly<Spot>): boolean {
    return !Number.isNaN(this.deckUnder(at)) || this.isHard(at.x, at.z);
  }

  /** How soft the sand is at (x, z), 0 firm .. 1 loose (see Biome.sandSoftness); 0 where there's no sand, and on a road, where it's packed. */
  sandSoftness(x: number, z: number): number {
    if (this.roads.surface(x, z)) return 0;
    const n = this.normal(x, z, _hardNormal, MESH_SLOPE);
    const env = this.environment.at(x, z, _hardEnv);
    if (this.biome.sandCover(x, z, n, env) <= 0) return 0;
    return this.biome.sandSoftness(x, z, n, env, PLAIN_LEAN);
  }

  /**
   * How the snow lies at (x, z) (see Biome.snowPack): its depth, softness and kinds, sheltered by
   * the trees standing there; null where there's no snow. Shared result, overwritten on the next call.
   */
  snowPack(x: number, z: number): Readonly<SnowPack> | null {
    return this.snowPackOn(x, z, this.normal(x, z, _hardNormal, MESH_SLOPE), this.environment.at(x, z, _hardEnv));
  }

  /** How the snow lies at (x, z) on ground with this normal and environment (see snowPack). */
  private snowPackOn(x: number, z: number, n: THREE.Vector3, env: EnvSample): Readonly<SnowPack> | null {
    if (this.biome.snowCover(x, z, n, env) <= 0) return null;
    const shelter = Math.min(1, this.treeStand(x, z, env, _snowStand).chance / TREES.maxChance);
    // Faces count as turned to or from the wind against the plain slope here, steeper at the top.
    const slope = MOUNTAIN_SLOPE + this.mountain.extraSlope(z) - this.woods.lessSlope(z);
    return this.biome.snowPack(x, z, n, env, shelter, _plainLean.set(0, -slope / Math.hypot(1, slope)));
  }

  /**
   * How much of a terrain face at (x, z), with this normal and environment, takes sastrugi (0..1):
   * wind-scoured snow (past SASTRUGI.scoured[0] of it, fully by [1]) up on the snowy mountain
   * (see Mountain.share), not its rock faces. See render/sastrugi.
   */
  sastrugi(x: number, z: number, n: THREE.Vector3, env: EnvSample): number {
    const top = this.mountain.share(z);
    if (top <= 0) return 0;
    const pack = this.snowPackOn(x, z, n, env);
    if (!pack) return 0;
    const S = SASTRUGI;
    return top * smoothstep(S.scoured[0], S.scoured[1], pack.scoured) * (1 - this.biome.rockFace(n, env, this.biome.snowCover(x, z, n, env)));
  }

  /**
   * Why the sand is soft at (x, z) (see Biome.sandLooseness), sampled as sandSoftness does, or null
   * where there's no sand (nor any loose: on a road). Shared result, overwritten on the next call.
   */
  sandLooseness(x: number, z: number): Readonly<SandLooseness> | null {
    if (this.roads.surface(x, z)) return null;
    const n = this.normal(x, z, _hardNormal, MESH_SLOPE);
    const env = this.environment.at(x, z, _hardEnv);
    if (this.biome.sandCover(x, z, n, env) <= 0) return null;
    return this.biome.sandLooseness(x, z, n, env, PLAIN_LEAN);
  }

  /**
   * What the ground is made of at (x, z) (see Biome.mix). Shared result, overwritten on the next call.
   * @param normal the ground's normal there, if already at hand
   */
  groundMix(x: number, z: number, normal = this.normal(x, z, _hardNormal)): Readonly<GroundMix> {
    return this.biome.mix(x, z, normal, this.environment.at(x, z, _hardEnv), _hardMix);
  }

  /**
   * Surface normal via central differences.
   * @param e half the span (m) the slope is measured over
   */
  normal(x: number, z: number, out = new THREE.Vector3(), e = 0.5): THREE.Vector3 {
    const dx = this.height(x + e, z) - this.height(x - e, z);
    const dz = this.height(x, z + e) - this.height(x, z - e);
    return out.set(-dx, 2 * e, -dz).normalize();
  }

  /**
   * The tree stand at (x, z) on this ground: the chance a candidate cell holds a tree, and how
   * mature its trees are (see Stand). The snow forest's patches spread where the ground suits trees,
   * old in their dense middles.
   */
  treeStand(x: number, z: number, env: EnvSample, out: Stand = { chance: 0, maturity: 0 }): Stand {
    const T = TREES;
    // The snow forest is spruce.
    const shift = T.suitabilityShift * treeSuitability(env, 'spruce') - this.biome.woodsShift(x, z, env);
    const patches = smoothstep(-0.25 - shift, 0.45 - shift, this.forest(x / T.patchScale, z / T.patchScale));
    const open = smoothstep(T.meadowFrom, T.meadowTo, this.meadow(x / T.meadowScale, z / T.meadowScale));
    // Lanes keep a way open through every wood (see Biome.lane), and no tree stands in a creek or
    // among the pillows or on a road.
    const keep = (this.roads.clearOf(x, z) ? 1 : 0) * (1 - this.biome.lane(x, z)) * (1 - this.woods.creek(x, z, _creekSpot).bed) * (1 - this.woods.pillowGround(x, z));
    // Toward the desert the trees die out (see Biome.treesLeft).
    const forest = patches * (1 - open) * this.treeline(z) * T.maxChance * keep * this.biome.treesLeft(z);
    // In the grassland the trees gather into woods and groups instead.
    const g = this.biome.grassland(z);
    if (g <= 0) return Object.assign(out, { chance: forest, maturity: patches });
    const copse = this.biome.copseStand(x, z, env, _stand);
    out.chance = forest + (copse.chance * keep * this.biome.treesLeft(z) - forest) * g;
    out.maturity = patches + (copse.maturity - patches) * g;
    return out;
  }

  /**
   * The chance a 6 m cell holds a cactus at (x, z) (see CACTI): none outside the desert proper, on
   * the dunes' slopes or on a descent's calmed face.
   */
  cactusChance(x: number, z: number): number {
    const C = CACTI;
    const dry = smoothstep(C.dry[0], C.dry[1], this.biome.dryness(z));
    if (dry <= 0 || !this.roads.clearOf(x, z)) return 0;
    const low = 1 - smoothstep(C.low[0], C.low[1], this.dunes.height(x, z) * this.dunes.share(z));
    if (low <= 0) return 0;
    const patch = smoothstep(C.patch[0], C.patch[1], this.cactusPatch(x / C.patchScale, z / C.patchScale));
    return C.chance * dry * low * patch * (1 - this.descents.face(x, z));
  }

  /**
   * The chance a 6 m cell holds a young lone column cactus out on the steppe at (x, z) (see
   * CACTI.steppe), on top of the desert's own (see cactusChance): not on a dune's slope or a
   * descent's calmed face.
   */
  steppeCactusChance(x: number, z: number): number {
    const C = CACTI;
    const S = C.steppe;
    const dry = this.biome.dryness(z);
    const share = smoothstep(S.from[0], S.from[1], dry) * (1 - smoothstep(S.fade[0], S.fade[1], dry));
    if (share <= 0 || !this.roads.clearOf(x, z)) return 0;
    const low = 1 - smoothstep(C.low[0], C.low[1], this.dunes.height(x, z) * this.dunes.share(z));
    return S.chance * share * low * (1 - this.descents.face(x, z));
  }

  /** Tree size multiplier: small near the treeline, full size further down. */
  treeScale(z: number): number {
    return TREES.treelineScale + (1 - TREES.treelineScale) * this.treeline(z);
  }

  /** 0 above the treeline, rising to 1 at TREES.rampEnd. */
  private treeline(z: number): number {
    return smoothstep(TREES.rampStart, TREES.rampEnd, this.biome.distance(z));
  }
}
