import * as THREE from 'three';
import type { NoiseFunction2D } from 'simplex-noise';
import type { EnvSample } from './environment';
import type { RoadSurface } from './road';
import { makeNoise, smoothstep } from './noise';
import type { Species } from './trees';

/**
 * Biomes along the descent (distance downhill from the spawn, −Z): snowy mountain and snowy
 * forest, then a thaw where the snow breaks up into patches, then grassland, then a dry steppe
 * into the desert, the last biome. Feel values.
 */
const BIOME = {
  /** The thaw: snow starts breaking up here (m downhill) and is all gone by `thawEnd`. */
  thawStart: 3500,
  thawEnd: 5000,
  /**
   * Snowfall: full from the top, easing off from `snowfallFrom` m downhill and its grey sky gone by
   * `snowfallTo`, just before the thaw. Light flurries (`flurries.most` of full) go on under the
   * breaking clouds, easing off from `flurries.from` and gone by `flurries.to`, where the thaw starts.
   */
  snowfallFrom: 1200,
  snowfallTo: 3300,
  flurries: { most: 0.15, from: 3000, to: 3500 },
  /** Snow patches: noise scales (m) and how much they shift where the snow lingers. */
  patchScale: 46,
  patchDetailScale: 13,
  patchDetail: 0.35,
  patchWeight: 0.7,
  /** Half width of a patch's edge in that noise: small, so each face is snow or bare. */
  patchEdge: 0.025,
  /** Snow lingers longest on flatter ground, on faces turned away from the sun and in hollows; ridges melt first. */
  flatBonus: 0.25,
  shadeBonus: 0.3,
  hollowBonus: 0.3,
  ridgePenalty: 0.3,
  /**
   * Trees: spruce only in the snow; broadleaf trees join from `broadleafFrom` m and pines from
   * `pineFrom` m. In the grassland each copse is mostly one kind (kind noise at `kindScale` m,
   * larger than a copse so a whole copse shares its kind), with `mixing` of its trees picked at
   * random instead.
   */
  broadleafFrom: 4300,
  pineFrom: 4800,
  kindScale: 260,
  mixing: 0.06,
  /**
   * Kind noise below `pineBelow` = pine, above `broadleafAbove` = broadleaf, between = spruce. With
   * the ground's shifts below, that came out at ≈43 % pine, 33 % spruce, 24 % broadleaf (measured
   * over 5.5–10 km, seed 1977).
   */
  pineBelow: 0.02,
  broadleafAbove: 0.48,
  /**
   * The ground moves those boundaries, so kinds sort by the land: pine gains on dry, high and sunny
   * ground, broadleaf on low, sheltered ground, and spruce keeps the moist, shaded hollows. Each is
   * a shift in kind noise per unit of the environment's measure away from its middle.
   */
  pineDry: 0.6,
  pineHigh: 0.5,
  pineSun: 1.0,
  broadleafLow: 0.5,
  broadleafSheltered: 0.2,
  /**
   * Grassland woods: noise at `copseScale` m; trees fill cells where it passes `copseFrom` (fully
   * by `copseTo`, at `copseDensity`). Out in the open, small groups of a few trees (finer noise
   * at `groupScale` m past `groupFrom`, at `groupDensity`, see `groupMaskScale`) and the rare lone tree. The edges are
   * narrow on purpose: a wide fade rings every wood with scattered single trees.
   */
  /** Where (m into the thaw) the trees switch from the snow forest's layout to woods and groups. */
  layoutFrom: 400,
  layoutTo: 1000,
  copseScale: 150,
  copseFrom: 0.45,
  copseTo: 0.48,
  copseDensity: 0.7,
  groupScale: 60,
  groupFrom: 0.68,
  groupTo: 0.7,
  groupDensity: 0.9,
  /**
   * Groups only come up where a sparse mask allows (noise at `groupMaskScale` m past
   * `groupMaskFrom`): so there are few of them, each big enough to be a group. A high threshold on
   * the group noise alone gives few groups too, but mostly as single trees (the noise's tips).
   */
  groupMaskScale: 300,
  groupMaskFrom: 0.25,
  loneTrees: 0.0006,
  /**
   * Woods at their edge: a narrow fringe (this much copse noise below `copseFrom`) of sparser,
   * young trees, so a wood thins out instead of stopping dead. Kept narrow: a wide one rings every
   * wood with scattered single trees.
   */
  fringe: 0.035,
  fringeDensity: 0.3,
  /** Inside a wood, trees grow old and big over this much noise past `copseTo`. */
  matureSpan: 0.12,
  /**
   * Old trees stand wider apart (they crowd the young ones out): a wood's old core holds this much
   * fewer trees than its young edge, so there are gaps to thread between the big trunks.
   */
  oldThinning: 0.45,
  /**
   * Valley floors stay open meadow, framed by the woods on the flanks: the wood and forest
   * thresholds rise by this much on a floor (EnvSample.floor), so the level lane down a valley is
   * clear to drive. Groups and lone trees may still stand there.
   */
  floorClear: 1,
  /** Groups out in the open are middle-aged; lone trees are old. */
  groupMaturity: 0.4,
  /** Bare ground is dry and brown just after the snow, lush green from `greenAt` m further down. */
  greenAt: 900,
  /**
   * The steppe: from `steppeStart` m the grass yellows and thins and sand shows, first in hollows
   * and on lee sides, until it's all sand at `desertStart` (the desert, the last biome). Trees die
   * out over the first `treesGone` m of it.
   */
  steppeStart: 10_000,
  desertStart: 11_000,
  treesGone: 700,
  /**
   * The kinds of tree toward it, by how dry they can stand (m from the steppe's start, from .. to).
   * Spruce gives way to the others over `spruceEnds`. Over `byGround` the ground comes to decide
   * alone: pine above `dryPineAbove` (elevation, 0 valley floor .. 1 ridge top), broadleaf below it, in
   * the hollows, where what water there is gathers. The pines thin out to lone ones and are gone
   * over `pineEnds`; the broadleaf trees, yellowing with the grass and up to `dwarfed` smaller,
   * stand to the last (see treesGone).
   */
  spruceEnds: [-1000, -200] as const,
  byGround: [-500, 0] as const,
  dryPineAbove: 0.45,
  pineEnds: [-200, 550] as const,
  dwarfed: 0.3,
  /**
   * Closed woods (great forests too) end over the last `woodsGone` m before the steppe: out on it
   * only groups and lone trees stand, dying out (see treesLeft).
   */
  woodsGone: 500,
  /**
   * Dead trees (see deadTrees): the chance a 6 m cell holds one through the steppe (full from
   * `deadFrom` m into it), and in the desert, where the odd one lingers over its first `deadLinger` m.
   */
  deadChance: 0.004,
  deadFrom: 300,
  deadDesert: 0.0008,
  deadLinger: 1500,
  /**
   * The grass yellows ahead of the sand: from `yellow[0]` m before the steppe to straw all over
   * `yellow[1]` m into it, so it reads yellow before the sand takes it.
   */
  yellow: [300, 400] as const,
  /** Sand patches through the steppe: noise scale (m), and how much hollows, lee sides and ridges shift where sand lies. */
  sandPatchScale: 70,
  sandHollow: 0.35,
  sandLee: 0.3,
  sandRidge: 0.25,
};

/**
 * Where the grassland lies (m downhill): from the last of the snow to the steppe, by fixed
 * distance: for the roads (see ROAD).
 */
export const GRASSLAND = { from: BIOME.thawEnd, to: BIOME.steppeStart };

/**
 * Where the steppe and the desert begin (m downhill), by fixed distance: for the ground's shape
 * (see Dunes), which mustn't follow the biome shifts B makes.
 */
export const DESERT_ZONE = { steppe: BIOME.steppeStart, desert: BIOME.desertStart };

/**
 * Where the clouds change (m downhill, from .. to: see CLOUDS): the closed sky breaks up as the snow
 * lets go, the heavy weather blows over, the thaw's big clouds shrink to fair-weather ones, and those
 * dissolve toward the desert, over most of the grassland and the steppe, so slowly it's hardly noticed.
 * So the sun first comes out by about 3500 m on half the drives, by 4800 m on nine in ten (measured
 * over 120 skies): the clouds are kilometres wide, and some skies keep the car under one for long.
 */
export const BIOME_CLOUDS = {
  closed: [BIOME.thawStart - 1500, BIOME.thawStart - 600] as const,
  heavy: [BIOME.thawStart - 1100, BIOME.thawStart + 200] as const,
  thaw: [BIOME.thawStart - 100, BIOME.thawEnd - 300] as const,
  gone: [BIOME.thawEnd + 1000, BIOME.desertStart] as const,
};

/** Where the thaw begins (m downhill): the snow starts breaking up. */
export const THAW_START = BIOME.thawStart;

/**
 * The desert's prevailing wind, the way it blows (horizontal, unit): diagonally across and down
 * the slope. Sand settles on the faces it leaves behind (lee sides); the dunes' crests run across it.
 */
export const DESERT_WIND = new THREE.Vector2(1, -1).normalize();

/**
 * The desert's sand: tones drifting slowly between paler and redder (noise at `toneScale` m, so a
 * whole stretch of dunes shares its tone). Its wind ripples: see sandRipples.
 */
export const SAND = {
  toneScale: 260,
  /**
   * Firm and soft sand (see Biome.sandSoftness): wind-packed on the faces the wind blows onto and
   * on the flats between dunes, loose where it settles out of the wind: on lee sides and slip
   * faces (turned from the wind by `lee[0]`..`lee[1]`, measured against the mountain's own slope),
   * over crests (curvature `crest[0]`..`crest[1]`) and on steep faces (normal.y `steep[0]`..`steep[1]`),
   * ± `patchy` in patches `patchScale` m across.
   */
  lee: [0, 0.15] as const,
  crest: [0.1, 0.45] as const,
  steep: [0.93, 0.82] as const,
  patchy: 0.25,
  patchScale: 90,
};

/** Why sand is soft (see Biome.sandLooseness). */
export interface SandLooseness {
  lee: number;
  crest: number;
  steep: number;
  patch: number;
  total: number;
}

const _looseness: SandLooseness = { lee: 0, crest: 0, steep: 0, patch: 0, total: 0 };

/**
 * The way the snowy mountain's prevailing wind blows (rad, from +x toward downhill): across the
 * slope and a little down it. The top's snowstorm blows this way (see Game's WEATHER), and it
 * lays the snow out (see SNOW_PACK).
 */
export const SNOW_WIND_HEADING = 0.25;
/** That wind's direction (horizontal, unit; x and z). */
export const SNOW_WIND = new THREE.Vector2(Math.cos(SNOW_WIND_HEADING), -Math.sin(SNOW_WIND_HEADING));

/**
 * How the snow lies (see Biome.snowPack): not as sand does. Wind, shelter, sun and height lay it
 * out, and it is deep: up to about a metre.
 * - Depth: `depth[0]` m on plain open slope at the top, thinning to `depth[1]` m by the thaw's
 *   start; ± `patchy` in patches `patchScale` m across (one storm left more here than there).
 * - Wind (along SNOW_WIND, weakened by shelter): it strips the faces turned into it and the crests
 *   (scoured: thin, hard, wind-packed, sastrugi), keeping `scouredKeep` of the depth; and drops it
 *   on the faces turned from it and in hollows (wind-loaded: deep, a dense slab), up to
 *   `loadedDepth` × deeper. A face counts as turned into or from the wind by `lee` (its normal's
 *   lean along the wind, against the plain slope's), the ground as a crest or a hollow by
 *   curvature `crest` / `hollow`.
 * - Shelter: trees (the stand's chance as a share of the densest forest's) take `treeShelter`
 *   of the wind away, valley floors `floorShelter`. Out of the wind the snow stays deep, light powder.
 * - Sun: faces turned toward the sun past the plain slope by `sun` take a melt-freeze crust (less
 *   under trees, by `treeShade`); faces turned away keep their powder (`shade` more of it).
 * - Ice: where the snow is drawn icy (polished crests and steep faces: see SNOW_SURFACE), keeping
 *   `iceKeep` of the depth. Faces steeper than `steep` (normal.y, ≈35° .. 45°) shed it, down to
 *   `steepKeep`.
 * - Slush: from `slush[0]` m before the thaw's start to its end (`slush[1]` m past its start) the
 *   snow turns wet and heavy, thinning by up to `slushThin` as it goes.
 * - Calm: plain, unremarkable snow counts as powder by `calm`, so the kinds never all vanish.
 * How soft each kind is (`softness`: 0 hard as ice .. 1 sinking right in) weighs into the pack's
 * softness. Feel values; how snow behaves is from general knowledge, to be judged in the game.
 */
export const SNOW_PACK = {
  depth: [0.8, 0.35] as const,
  patchy: 0.25,
  patchScale: 70,
  lee: [0.04, 0.18] as const,
  crest: [0.08, 0.4] as const,
  hollow: [0.08, 0.4] as const,
  scouredKeep: 0.25,
  loadedDepth: 0.8,
  treeShelter: 0.8,
  floorShelter: 0.5,
  sun: [0.03, 0.15] as const,
  treeShade: 0.6,
  shade: 0.6,
  iceKeep: 0.1,
  steep: [0.82, 0.7] as const,
  steepKeep: 0.3,
  slush: [-400, 1500] as const,
  slushThin: 0.6,
  calm: 0.35,
  softness: { powder: 1, loaded: 0.6, crust: 0.35, scoured: 0.15, ice: 0, slush: 0.5 },
};

/** The kinds of snow (see SNOW_PACK). */
export type SnowKind = keyof typeof SNOW_PACK.softness;

/**
 * How the snow lies at a spot (see Biome.snowPack): how deep (m), how soft (0 hard .. 1 sinking
 * right in) and which kinds it is, each as a share (they add up to 1).
 */
export interface SnowPack extends Record<SnowKind, number> {
  depth: number;
  softness: number;
}

/** The kinds as the dev readout and inspection view name them. */
export const SNOW_KIND_NAMES: Record<SnowKind, string> = {
  powder: 'powder',
  loaded: 'wind-loaded',
  crust: 'sun crust',
  scoured: 'wind-scoured',
  ice: 'ice',
  slush: 'slush',
};

/** The kind that most of the snow in `pack` is. */
export function dominantSnow(pack: Readonly<SnowPack>): SnowKind {
  let best: SnowKind = 'powder';
  for (const k of SNOW_KINDS) if (pack[k] > pack[best]) best = k;
  return best;
}

const _pack: SnowPack = { depth: 0, softness: 0, powder: 0, loaded: 0, crust: 0, scoured: 0, ice: 0, slush: 0 };
export const SNOW_KINDS = Object.keys(SNOW_PACK.softness) as SnowKind[];

/**
 * How icy the snow is drawn on a face (0..1): packed and icy on steep faces and wind-scoured
 * crests (see SNOW_SURFACE), none in hollows, where drifts stay bright, nor on powder ground
 * (`powder`, 0..1: see Biome.powderGround). Shared by the snow's
 * colour and how it lies (see Biome.snowPack), so what looks icy is icy.
 */
function icyShare(normal: THREE.Vector3, env: EnvSample, powder: number): number {
  const S = SNOW_SURFACE;
  const ice = Math.max(smoothstep(S.iceFrom, S.iceTo, normal.y), S.scouredIce * Math.max(0, env.curvature));
  return ice * (1 - Math.max(0, -env.curvature)) * (1 - powder);
}

/**
 * Bare ground (no snow): rock or grass, decided by the landforms, not by single faces, so cliffs
 * read as cliffs and hills as hills. Some country is rocky: there the upper flanks and ridge tops
 * are rock above a wobbling line, the lower flanks and floors green. Anywhere, drop walls and very
 * steep ground are rock. Feel values.
 */
/**
 * How much snow a snowy spruce carries (see Biome.treeSnow), from `base`: more high on the mountain
 * (± `height` from the top to the thaw's end), in sheltered hollows and valley floors, less on
 * ridges the wind strips and on slopes facing the sun; ± `area` in patches `areaScale` m across
 * (one snowfall left more here than there), and ± `tree` per tree.
 */
const TREE_SNOW = {
  base: 0.5,
  height: 0.3,
  hollow: 0.35,
  floor: 0.15,
  ridge: 0.35,
  sun: 0.2,
  area: 0.3,
  areaScale: 220,
  tree: 0.12,
  /** Near the top every tree is weighed down: + `boost`, for the first `from` m, gone by `to` m. */
  start: { boost: 0.5, from: 1000, to: 2200 },
};

const COVER = {
  /** Rocky and grassy country: noise at `geologyScale` m (stretched along the fall line), rocky past `rockyFrom` (fully by `rockyTo`). */
  geologyScale: 600,
  rockyFrom: 0.05,
  rockyTo: 0.25,
  /**
   * In rocky country, rock from this elevation up (0 valley floor, 1 ridge top; open slope is
   * 0.5), the line wobbling ±`lineWobble` (noise at `lineWobbleScale` m).
   */
  rockLine: 0.55,
  lineWobble: 0.12,
  lineWobbleScale: 90,
  /** Steeper ground goes rocky lower down: the line drops by `steepLower` per 10° of landform slope over `steepFrom`°. */
  steepFrom: 20,
  steepLower: 0.1,
  /**
   * Rock anywhere on landform steeper than this (°), and this much steeper in the desert (50°: sand
   * can't lie steeper than ≈34°, so steeper desert faces are sandstone; still above the dunes'
   * slip faces and the descents' edges).
   */
  steepRock: 36,
  steepSand: 14,
  /** Rocky knolls (see Landform) are rock from this share of their height up, lower in rocky country (by `knollRocky`). */
  knollRock: 0.45,
  knollRocky: 0.25,
  /**
   * Drop walls (falling away steeper than `cliffFrom`, rise over run on top of the landform): rock
   * in rocky country (past `cliffRocky`). Elsewhere they're grassy banks, with rock outcrops only on
   * their steepest part (past `outcropFrom`) in patches: noise at `outcropScale` m past
   * `outcropAbove`, about a third of the wall's length. A wall of rock straight across the slope
   * looks laid on, not grown.
   */
  cliffFrom: 0.3,
  cliffRocky: 0.5,
  outcropFrom: 0.5,
  outcropScale: 40,
  outcropAbove: 0.25,
  /** Grass: lush where moisture passes `lushFrom` (full by `lushTo`); parched where it's under `parchedFrom` (fully by `parchedTo`) on sunny faces, at most `parchedMax`. */
  lushFrom: 0.6,
  lushTo: 0.9,
  parchedFrom: 0.35,
  parchedTo: 0.15,
  parchedMax: 0.5,
  /** Sunny: exposure from `sunnyFrom` to `sunnyTo` (the plain slope faces the sun at ≈0.7). */
  sunnyFrom: 0.68,
  sunnyTo: 0.85,
  /**
   * Rock shifts slowly between two greys (noise at `toneScale` m): per-face tones on the 2 m mesh
   * read as a noisy checkerboard.
   */
  toneScale: 30,
};

/**
 * The biomes in order down the mountain, with where each begins (m downhill), for jumping
 * between them (B). The forest begins where the trees have grown in a little (the treeline
 * starts at 400 m, see TerrainField); the thaw and grassland follow BIOME.
 */
export const BIOMES: readonly { name: string; from: number }[] = [
  { name: 'Snowy mountain', from: 0 },
  { name: 'Snowy forest', from: 1200 },
  { name: 'Thaw', from: BIOME.thawStart },
  { name: 'Grassland', from: BIOME.thawEnd },
  { name: 'Steppe', from: BIOME.steppeStart },
  { name: 'Desert', from: BIOME.desertStart },
];

/** The plain mountain slope's sun exposure (measured median, see EnvSample.exposure). */
const PLAIN_EXPOSURE = 0.7;

/** Ground colours. */
export const GROUND = {
  snow: new THREE.Color('#eef3f9'),
  snowShade: new THREE.Color('#dde6f0'),
  /** Ice: wind-polished crests and steep faces (drop walls), a clear glacier blue against the snow. */
  ice: new THREE.Color('#9fc2e4'),
  rock: new THREE.Color('#646872'),
  grass: new THREE.Color('#6b9a48'),
  grassDry: new THREE.Color('#a49a63'),
  /** Grass in moist ground, and on dry, sunny ground. */
  grassLush: new THREE.Color('#5a8e3e'),
  grassParched: new THREE.Color('#9ea05c'),
  /** Steppe grass, yellowed to straw. */
  grassSteppe: new THREE.Color('#c9b458'),
  /** Desert sand: a paler and a redder ochre the tone drifts between (see SAND). */
  sandPale: new THREE.Color('#eba55c'),
  sandRed: new THREE.Color('#dd8644'),
  /** Sandstone, the desert's rock: in tones the faces pick from, and on steep faces. */
  sandstone: new THREE.Color('#b26b49'),
  sandstoneDark: new THREE.Color('#8c4f37'),
  sandstoneFace: new THREE.Color('#a45f43'),
  /** Bare rock, in tones the faces pick from. */
  stone: new THREE.Color('#827d75'),
  stoneDark: new THREE.Color('#6c6862'),
};

/**
 * Snow by face steepness (normal.y). Drop walls peak around 47° (base slope 0.32 + max drop
 * gradient 0.75), so they stay snow with an icy tint; rock only shows on near-vertical faces.
 */
const SNOW_SURFACE = {
  /** snowShade → snow from ≈32° to ≈14°. */
  shadeFrom: 0.85,
  shadeTo: 0.97,
  /** Icy tint fades in from ≈30° and is full at ≈50°. */
  iceFrom: 0.86,
  iceTo: 0.64,
  /** Rock fades in from ≈55° and is full at ≈63°, under snow and bare ground alike. */
  rockFrom: 0.57,
  rockTo: 0.45,
  /**
   * Wind scours convex ground: rock pokes through up to `scouredRock` (in normal.y, ≈8°) sooner,
   * and the snow there takes up to `scouredIce` of the packed, icy tint. Hollows hold drifts: no
   * icy tint at full concavity.
   */
  scouredRock: 0.12,
  scouredIce: 0.6,
  /**
   * Under sand, rock faces show this much later in normal.y; negative, so sooner: from ≈50°, full at
   * ≈59° (sand can't lie steeper than ≈34°: see COVER.steepSand; Biome.rockFace).
   */
  sandRock: -0.07,
};

/** What the ground is made of at a spot: shares of snow and of bare grass, gravel (the asphalt roads' edges), sand and stone (summing to 1). */
export interface GroundMix {
  snow: number;
  grass: number;
  gravel: number;
  sand: number;
  stone: number;
}

/** An empty ground mix, to fill in. */
export function emptyMix(): GroundMix {
  return { snow: 0, grass: 0, gravel: 0, sand: 0, stone: 0 };
}

const _bare = new THREE.Color();
const _sand = new THREE.Color();
const _sandstone = new THREE.Color();
const _rockFace = new THREE.Color();

/** A jump in the biome progression (see Biome.shift): from this far downhill, ramping in over `length`. */
interface Shift {
  from: number;
  length: number;
  amount: number;
}

/**
 * What each kind of tree wants from the ground (see treeSuitability), and how densely it stands.
 * Feel values, after how these trees grow: spruce needs moist ground and stands dense and dark;
 * pine copes with dry, poor, exposed ground (ridges, sunny upper slopes) and grows in open stands;
 * broadleaf likes low, sheltered, moderately moist ground.
 */
const PREFERS: Record<Species, {
  /** Weight of moisture away from `moistureMid` (the moisture it's neutral at). */
  moisture: number;
  moistureMid: number;
  /** Penalty on convex crests and edges, and on ridge tops (negative: drawn to them). */
  convex: number;
  ridge: number;
  /** Weight of low ground (elevation under 0.5) and of sunny faces (exposure over the plain slope's). */
  low: number;
  sun: number;
  /** Tree density in its woods and their fringes, × the BIOME densities. */
  density: number;
}> = {
  spruce: { moisture: 1.2, moistureMid: 0.45, convex: 0.6, ridge: 0.7, low: 0, sun: -1, density: 1.2 },
  pine: { moisture: 0.2, moistureMid: 0.3, convex: 0, ridge: -0.2, low: 0, sun: 1, density: 0.65 },
  broadleaf: { moisture: 0.6, moistureMid: 0.5, convex: 0.4, ridge: 0.6, low: 0.5, sun: 0, density: 0.95 },
};

const SUITABILITY = {
  /** Elevation (0 valley floor, 1 ridge top) from which ridge tops start to count. */
  ridgeFrom: 0.75,
  /** How far the woods' noise thresholds move per unit of suitability: more woods where it suits them. */
  shift: 0.2,
};

/**
 * Open and wooded stretches along the descent, so the drive alternates between open runs and
 * forest: noise at `scale` m down the slope (stretched `across` times wider across it, so a stretch
 * spans the slope, with wobbling edges) moves the woods' noise thresholds from `open` (a few small
 * woods, groups and lone trees) to `wooded` (woods merging into forest round clearings). Most of the
 * way it's one or the other: the change takes `edge` of the noise's range either side of `woodedAbove`. Laid out
 * by position, not by the biome progression, like the woods themselves. Feel values.
 */
const RHYTHM = {
  scale: 900,
  across: 4,
  /** Wooded where the noise passes this (≈ −1..1): ≈30 % of the way wooded, the rest open. */
  woodedAbove: 0.3,
  edge: 0.2,
  /** Added to the woods' thresholds (noise ≈ −1..1): the grassland's woods cover ≈4 % in the open, ≈50 % wooded. */
  open: 0.3,
  wooded: -0.5,
  /**
   * Now and then a great forest: where slower noise at `greatScale` m down the slope (stretched as
   * above) passes `greatAbove`, dense woods come back over a long stretch, valley floors and all,
   * their old cores unthinned (`great` on the thresholds: ≈60 % wooded). Rare on purpose: they're
   * beautiful, but in the way.
   */
  greatScale: 4000,
  greatAbove: 0.65,
  greatEdge: 0.08,
  great: -0.7,
};

/**
 * Lanes through the woods, so even a great forest has a way through: every `spacing` m across the
 * slope a lane runs down the fall line, wandering up to ±`meander` m (noise at `meanderScale` m
 * down the slope, `meanderAcross` m across it, so neighbouring lanes wander differently). No trees
 * within `clear` m of a lane's middle, thinning back to the usual stand over the next `edge` m.
 * The car is ≈2 m wide; a 14 m lane leaves room to steer at speed. Feel values.
 */
const LANES = {
  spacing: 110,
  meander: 35,
  meanderScale: 220,
  meanderAcross: 400,
  clear: 7,
  edge: 6,
};

/**
 * How well a kind of tree takes to the ground here (see PREFERS): roughly −1 (ground it shuns) ..
 * 0.5 (ground it likes). Its woods and forest patches spread or shrink by it.
 */
export function treeSuitability(env: EnvSample, kind: Species): number {
  const P = PREFERS[kind];
  return (
    P.moisture * (env.moisture - P.moistureMid) -
    P.convex * Math.max(0, env.curvature) -
    P.ridge * smoothstep(SUITABILITY.ridgeFrom, 1, env.elevation) +
    P.low * Math.max(0, 0.5 - env.elevation) +
    P.sun * (env.exposure - PLAIN_EXPOSURE)
  );
}

/** A tree stand at a spot: the chance a candidate cell holds a tree, and how mature the trees are (0 young .. 1 old). */
export interface Stand {
  chance: number;
  maturity: number;
}

/** Ground cover across the biomes. Pure functions of position (and the surface's normal). */
export class Biome {
  private readonly patch: NoiseFunction2D;
  private readonly kind: NoiseFunction2D;
  private readonly copse: NoiseFunction2D;
  private readonly geology: NoiseFunction2D;
  private readonly rockLine: NoiseFunction2D;
  private readonly outcrop: NoiseFunction2D;
  private readonly rockTone: NoiseFunction2D;
  private readonly rhythm: NoiseFunction2D;
  private readonly great: NoiseFunction2D;
  private readonly lanes: NoiseFunction2D;
  private readonly snowfall: NoiseFunction2D;
  private readonly sandTone: NoiseFunction2D;
  private readonly shifts: Shift[] = [];

  /**
   * @param powderGround where the snow lies as fresh powder, sheltered and never icy (0..1: see
   *   Forest.pillowGround)
   * @param road what the ground is made of where it's road, else null (see Roads.surface)
   */
  constructor(
    seed: number,
    private readonly sun: THREE.Vector3,
    private readonly powderGround: (x: number, z: number) => number,
    private readonly road: (x: number, z: number) => RoadSurface | null,
  ) {
    this.patch = makeNoise(seed + 20);
    this.kind = makeNoise(seed + 22);
    this.copse = makeNoise(seed + 23);
    this.geology = makeNoise(seed + 30);
    this.rockLine = makeNoise(seed + 31);
    this.outcrop = makeNoise(seed + 32);
    this.rockTone = makeNoise(seed + 33);
    this.rhythm = makeNoise(seed + 34);
    this.great = makeNoise(seed + 35);
    this.lanes = makeNoise(seed + 36);
    this.snowfall = makeNoise(seed + 37);
    this.sandTone = makeNoise(seed + 38);
  }

  /**
   * How far the woods' noise thresholds move at (x, z) on this ground: up in open stretches (fewer,
   * smaller woods, see RHYTHM) and on valley floors (none, see BIOME.floorClear), down in wooded
   * stretches, and furthest down in a great forest. For the grassland's woods and the snow forest's patches.
   */
  woodsShift(x: number, z: number, env: EnvSample): number {
    const R = RHYTHM;
    const usual = R.open + (R.wooded - R.open) * this.woodedStretch(x, z) + BIOME.floorClear * env.floor;
    return usual + (R.great - usual) * this.greatForest(x, z);
  }

  /** 1 in a wooded stretch of the descent, 0 in an open one (see RHYTHM). */
  woodedStretch(x: number, z: number): number {
    const R = RHYTHM;
    return smoothstep(R.woodedAbove - R.edge, R.woodedAbove + R.edge, this.rhythm(x / (R.scale * R.across), z / R.scale));
  }

  /** 1 on a lane through the woods (see LANES), fading to 0 at its edge and between lanes. */
  lane(x: number, z: number): number {
    const L = LANES;
    const u = (x + L.meander * this.lanes(x / L.meanderAcross, z / L.meanderScale)) / L.spacing;
    const off = Math.abs(u - Math.round(u)) * L.spacing;
    return 1 - smoothstep(L.clear, L.clear + L.edge, off);
  }

  /** 1 inside a great forest (see RHYTHM), 0 outside it. */
  greatForest(x: number, z: number): number {
    const R = RHYTHM;
    return smoothstep(R.greatAbove - R.greatEdge, R.greatAbove + R.greatEdge, this.great(x / (R.greatScale * R.across), z / R.greatScale));
  }

  /**
   * How far down the biome progression a spot is (m): its distance downhill (−z), plus any jumps
   * made with `shift`. Every biome rule reads this rather than z itself.
   */
  distance(z: number): number {
    const d = -z;
    let out = d;
    for (const s of this.shifts) out += s.amount * THREE.MathUtils.clamp((d - s.from) / s.length, 0, 1);
    return out;
  }

  /**
   * Moves the biome progression on by `amount` metres for everything downhill of `from` (m
   * downhill), ramped in over `length` m so the change unfolds as you drive into it. Ground uphill
   * of `from` is untouched; callers must rebuild whatever is already built beyond it.
   */
  shift(from: number, amount: number, length: number): void {
    this.shifts.push({ from, length, amount });
  }

  /** How overcast the snowfall makes it here (1 thick cloud .. 0 none; see BIOME.snowfallFrom). */
  overcast(z: number): number {
    return 1 - smoothstep(BIOME.snowfallFrom, BIOME.snowfallTo, this.distance(z));
  }

  /** How hard it snows here (1 full .. 0 none): as hard as it's overcast, and flurries past it (see BIOME.flurries). */
  snowing(z: number): number {
    const { most, from, to } = BIOME.flurries;
    return Math.max(this.overcast(z), most * (1 - smoothstep(from, to, this.distance(z))));
  }

  /** How warm the air is here (0 in the snow, 1 in the grassland), for the sky and fog. */
  warmth(z: number): number {
    return smoothstep(BIOME.thawStart, BIOME.thawEnd + 500, this.distance(z));
  }

  /** How dry it is here: 0 down to the steppe, 1 in the desert. */
  dryness(z: number): number {
    return smoothstep(BIOME.steppeStart, BIOME.desertStart, this.distance(z));
  }

  /** How yellow the grass is here: 0 down to just before the steppe, 1 (straw) a little into it (see BIOME.yellow). */
  parched(z: number): number {
    const B = BIOME;
    return smoothstep(B.steppeStart - B.yellow[0], B.steppeStart + B.yellow[1], this.distance(z));
  }

  /**
   * The chance a tree cell holds a dead tree here (see BIOME.deadChance): none above the steppe,
   * scattered through it as the living trees die out, the odd one lingering into the desert.
   */
  deadTrees(z: number): number {
    const B = BIOME;
    const d = this.distance(z);
    if (d <= B.steppeStart) return 0;
    const desert = smoothstep(B.desertStart - 200, B.desertStart + 200, d);
    const steppe = smoothstep(B.steppeStart, B.steppeStart + B.deadFrom, d) * (1 - desert);
    const linger = desert * (1 - smoothstep(B.desertStart, B.desertStart + B.deadLinger, d));
    return B.deadChance * steppe + B.deadDesert * linger;
  }

  /** How much of the grassland's closed woods still grow here: 1 .. 0 at the steppe's start (see BIOME.woodsGone). */
  woodsLeft(z: number): number {
    const B = BIOME;
    return 1 - smoothstep(B.steppeStart - B.woodsGone, B.steppeStart, this.distance(z));
  }

  /** How much of the usual tree stand still grows here: 1 down to the steppe, dying out to 0 over BIOME.treesGone. */
  treesLeft(z: number): number {
    return 1 - smoothstep(BIOME.steppeStart, BIOME.steppeStart + BIOME.treesGone, this.distance(z));
  }

  /**
   * 1 where bare ground is sand, 0 where it's grass: none above the steppe, patchy through it (first
   * in hollows and on lee sides, see BIOME.sandHollow), all sand in the desert.
   */
  sandCover(x: number, z: number, normal: THREE.Vector3, env: EnvSample): number {
    const B = BIOME;
    const d = this.distance(z);
    if (d <= B.steppeStart) return 0;
    if (d >= B.desertStart + 200) return 1;
    // How far the sand has spread (−1.2 before the steppe, +1.2 past it), shifted by patches and the ground.
    const spread = smoothstep(B.steppeStart, B.desertStart, d) * 2.4 - 1.2;
    const patch = this.patch(x / B.sandPatchScale + 17.3, z / B.sandPatchScale - 52.1) + B.patchDetail * this.patch(x / B.patchDetailScale - 33.7, z / B.patchDetailScale + 9.2);
    const lee = smoothstep(0, 0.3, normal.x * DESERT_WIND.x + normal.z * DESERT_WIND.y);
    const hollow = B.sandHollow * Math.max(0, -env.curvature) - B.sandRidge * Math.max(0, env.curvature);
    // A narrow edge, as with the snow patches: each face reads as sand or grass.
    return smoothstep(-B.patchEdge, B.patchEdge, spread + B.patchWeight * patch + B.sandLee * lee + hollow);
  }

  /**
   * How much of a terrain face here takes wind ripples (0..1): its sand, not its rock (the shader
   * fades them on steep faces itself, see sandRipples).
   */
  ripples(x: number, z: number, normal: THREE.Vector3, env: EnvSample): number {
    const sand = this.sandCover(x, z, normal, env);
    if (sand <= 0 || this.isRock(x, z, env)) return 0;
    return sand * (1 - this.rockFace(normal, env, 0, sand));
  }

  /**
   * How soft the sand is at (x, z) (0 firm, wind-packed .. 1 loose; see SAND.lee), for how a car
   * drives on it. `baseLean` is the plain mountain slope's normal, horizontal part, so a face counts
   * as turned from the wind against the slope it lies on.
   */
  sandSoftness(x: number, z: number, normal: THREE.Vector3, env: EnvSample, baseLean: THREE.Vector2): number {
    return this.sandLooseness(x, z, normal, env, baseLean).total;
  }

  /**
   * Why the sand is soft at (x, z) (see sandSoftness): how loose each reason makes it (lee side,
   * crest, steep face, 0..1 each), the patches' ± and the total. Shared result, overwritten on the next call.
   */
  sandLooseness(x: number, z: number, normal: THREE.Vector3, env: EnvSample, baseLean: THREE.Vector2): Readonly<SandLooseness> {
    const S = SAND;
    const out = _looseness;
    const away = (normal.x - baseLean.x) * DESERT_WIND.x + (normal.z - baseLean.y) * DESERT_WIND.y;
    out.lee = smoothstep(S.lee[0], S.lee[1], away);
    out.crest = smoothstep(S.crest[0], S.crest[1], env.curvature);
    out.steep = smoothstep(S.steep[0], S.steep[1], normal.y);
    out.patch = S.patchy * this.sandTone(x / S.patchScale + 13.7, z / S.patchScale - 8.1);
    out.total = THREE.MathUtils.clamp(Math.max(out.lee, out.crest, out.steep) + out.patch, 0, 1);
    return out;
  }

  /** Sand's colour at (x, z): its slowly drifting tone (see SAND). */
  sandColour(x: number, z: number, out: THREE.Color): THREE.Color {
    const t = 0.5 + 0.5 * this.sandTone(x / SAND.toneScale, z / SAND.toneScale);
    return out.copy(GROUND.sandPale).lerp(GROUND.sandRed, t);
  }

  /** How far into the grassland's tree layout (0 above the thaw, 1 below it). */
  grassland(z: number): number {
    // Short and early: halfway through, the snow forest's even scatter and the grassland's woods
    // average out into trees evenly sprinkled everywhere, so this blend shouldn't linger.
    return smoothstep(BIOME.thawStart + BIOME.layoutFrom, BIOME.thawStart + BIOME.layoutTo, this.distance(z));
  }

  /**
   * The grassland's tree stand: woods (old in the core, young at a sparser fringe), small groups out
   * in the open and the odd lone tree, spreading where the ground suits the area's kind of tree and
   * as dense as that kind grows.
   */
  copseStand(x: number, z: number, env: EnvSample, out: Stand = { chance: 0, maturity: 0 }): Stand {
    const B = BIOME;
    const kind = this.areaKind(x, z, env);
    const shift = SUITABILITY.shift * treeSuitability(env, kind);
    const density = PREFERS[kind].density;
    const woods = this.woodsShift(x, z, env);
    const from = B.copseFrom + woods - shift;
    const to = B.copseTo + woods - shift;
    const n = this.copse(x / B.copseScale, z / B.copseScale);
    const mature = smoothstep(to, to + B.matureSpan, n);
    // A great forest's old trees stand as close as its young ones: no gaps kept open there.
    const thinning = B.oldThinning * (1 - this.greatForest(x, z));
    // Toward the steppe the woods end; groups and lone trees stand on.
    const left = this.woodsLeft(z);
    const wood = density * B.copseDensity * smoothstep(from, to, n) * (1 - thinning * mature) * left;
    const fringe = n > from - B.fringe && n <= from ? density * B.fringeDensity * left : 0;
    // Groups at full density whatever the kind: thinned out, they'd mostly come out as single trees.
    const groupMask = smoothstep(B.groupMaskFrom, B.groupMaskFrom + 0.05, this.copse(x / B.groupMaskScale - 41.9, z / B.groupMaskScale + 88.1));
    const group = B.groupDensity * groupMask * smoothstep(B.groupFrom - shift, B.groupTo - shift, this.copse(x / B.groupScale + 71.3, z / B.groupScale - 19.7));
    // The strongest of wood, fringe, group and lone tree decides, with its maturity.
    out.chance = B.loneTrees;
    out.maturity = 1;
    if (fringe > out.chance) Object.assign(out, { chance: fringe, maturity: 0 });
    if (group > out.chance) Object.assign(out, { chance: group, maturity: B.groupMaturity });
    if (wood > out.chance) Object.assign(out, { chance: wood, maturity: mature });
    return out;
  }

  /**
   * 1 just outside a grassland wood (its copse noise within `band` below where the wood starts),
   * else 0: where shrubs gather.
   */
  woodEdge(x: number, z: number, env: EnvSample, band: number): number {
    if (this.grassland(z) < 0.5 || this.woodsLeft(z) < 0.5) return 0;
    const B = BIOME;
    const from = B.copseFrom + this.woodsShift(x, z, env) - SUITABILITY.shift * treeSuitability(env, this.areaKind(x, z, env));
    const n = this.copse(x / B.copseScale, z / B.copseScale);
    return n > from - band && n <= from ? 1 : 0;
  }

  /** The kind of tree an area at (x, z) grows on this ground: the regional kind, sorted by the ground. */
  areaKind(x: number, z: number, env: EnvSample): Species {
    const B = BIOME;
    const n = this.kind(x / B.kindScale, z / B.kindScale);
    const pineBelow = B.pineBelow + B.pineDry * (0.5 - env.moisture) + B.pineHigh * (env.elevation - 0.5) + B.pineSun * (env.exposure - PLAIN_EXPOSURE);
    const broadleafAbove = B.broadleafAbove - B.broadleafLow * (0.5 - env.elevation) - B.broadleafSheltered * Math.max(0, -env.curvature);
    return n < pineBelow ? 'pine' : n > broadleafAbove ? 'broadleaf' : 'spruce';
  }

  /** Which kind of tree grows at (x, z) on this ground, from two per-tree randoms in 0..1. */
  treeSpecies(x: number, z: number, env: EnvSample, r: number, r2: number): Species {
    const B = BIOME;
    const d = this.distance(z);
    // The area's kind, or now and then a random one.
    let kind = this.areaKind(x, z, env);
    if (r2 < B.mixing) kind = (['spruce', 'pine', 'broadleaf'] as const)[Math.floor((r2 / B.mixing) * 3)];
    // Through the thaw the new kinds take over gradually; until then it stays spruce.
    const arrived = kind === 'broadleaf' ? smoothstep(B.broadleafFrom, B.thawEnd + 300, d) : kind === 'pine' ? smoothstep(B.pineFrom, B.thawEnd + 600, d) : 1;
    if (r >= arrived) kind = 'spruce';
    // Toward the steppe the ground sorts them: no spruce, pine on the high ground, broadleaf in the hollows.
    const [from, to] = kind === 'spruce' ? B.spruceEnds : B.byGround;
    if (r < smoothstep(B.steppeStart + from, B.steppeStart + to, d)) kind = env.elevation > B.dryPineAbove ? 'pine' : 'broadleaf';
    return kind;
  }

  /** How many of the pines still stand here: 1 .. 0 a little into the steppe (see BIOME.pineEnds). */
  pinesLeft(z: number): number {
    const B = BIOME;
    return 1 - smoothstep(B.steppeStart + B.pineEnds[0], B.steppeStart + B.pineEnds[1], this.distance(z));
  }

  /** How big a broadleaf tree grows here, as a share of its size in the grassland: smaller where it's dry (see BIOME.dwarfed). */
  broadleafScale(z: number): number {
    return 1 - BIOME.dwarfed * this.parched(z);
  }

  /**
   * How much snow a spruce at (x, z) carries: 0 off the snow (see snowCover), else 0.05 (a dusting)
   * .. 1 (weighed down), by TREE_SNOW; `r` is a per-tree random in 0..1.
   */
  treeSnow(x: number, z: number, normal: THREE.Vector3, env: EnvSample, r: number): number {
    if (this.snowCover(x, z, normal, env) <= 0.5) return 0;
    const T = TREE_SNOW;
    const d = this.distance(z);
    const high = 1 - 2 * smoothstep(0, BIOME.thawEnd, d);
    const start = T.start.boost * (1 - smoothstep(T.start.from, T.start.to, d));
    const shelter = T.hollow * Math.max(0, -env.curvature) + T.floor * env.floor - T.ridge * Math.max(0, env.curvature) - T.sun * Math.max(0, env.exposure);
    const area = this.snowfall(x / T.areaScale, z / T.areaScale);
    return THREE.MathUtils.clamp(T.base + T.height * high + start + shelter + T.area * area + T.tree * (2 * r - 1), 0.05, 1);
  }

  /**
   * How the snow lies at (x, z) on this face (see SNOW_PACK): its depth, softness and kinds, for
   * where it's snow at all (see snowCover; the depth goes with the cover). `shelter` is how much
   * the trees there keep the wind off (0 open .. 1 the densest forest). Shared result, overwritten
   * on the next call.
   */
  snowPack(x: number, z: number, normal: THREE.Vector3, env: EnvSample, shelter: number, baseLean: THREE.Vector2): Readonly<SnowPack> {
    const S = SNOW_PACK;
    const d = this.distance(z);
    const out = _pack;
    // Wind: how much reaches here, and how this face lies to it. None on powder ground.
    const powder = this.powderGround(x, z);
    const windy = (1 - S.treeShelter * shelter) * (1 - S.floorShelter * env.floor) * (1 - powder);
    const along = (normal.x - baseLean.x) * SNOW_WIND.x + (normal.z - baseLean.y) * SNOW_WIND.y;
    const lee = smoothstep(S.lee[0], S.lee[1], along);
    const windward = smoothstep(S.lee[0], S.lee[1], -along);
    const crest = smoothstep(S.crest[0], S.crest[1], env.curvature);
    const hollow = smoothstep(S.hollow[0], S.hollow[1], -env.curvature);
    const scoured = windy * Math.max(windward, crest) * (1 - hollow);
    const loaded = windy * Math.max(lee, hollow) * (1 - crest);
    const sunny = smoothstep(S.sun[0], S.sun[1], env.exposure - PLAIN_EXPOSURE);
    const shaded = smoothstep(S.sun[0], S.sun[1], PLAIN_EXPOSURE - env.exposure);
    const ice = icyShare(normal, env, powder);
    const steep = smoothstep(S.steep[0], S.steep[1], normal.y);
    const slush = smoothstep(BIOME.thawStart + S.slush[0], BIOME.thawStart + S.slush[1], d);
    // The kinds, as shares; slush takes over all of them through the thaw.
    out.powder = S.calm + (1 - windy) + S.shade * shaded;
    out.loaded = loaded;
    out.crust = sunny * (1 - S.treeShade * shelter);
    out.scoured = scoured;
    out.ice = ice;
    let sum = 0;
    for (const k of SNOW_KINDS) if (k !== 'slush') sum += out[k];
    out.softness = 0;
    for (const k of SNOW_KINDS) {
      if (k !== 'slush') out[k] *= (1 - slush) / sum;
    }
    out.slush = slush;
    for (const k of SNOW_KINDS) out.softness += out[k] * S.softness[k];
    // Depth: deeper higher up, moved about by the wind, shed by steep faces and ice, thinning in the thaw.
    const high = 1 - smoothstep(0, BIOME.thawStart, d);
    let depth = S.depth[1] + (S.depth[0] - S.depth[1]) * high;
    depth *= 1 + S.loadedDepth * loaded - (1 - S.scouredKeep) * scoured;
    depth *= (1 - (1 - S.iceKeep) * ice) * (1 - (1 - S.steepKeep) * steep);
    depth *= 1 + S.patchy * this.snowfall(x / S.patchScale + 23.9, z / S.patchScale - 61.7);
    depth *= 1 - S.slushThin * slush;
    out.depth = Math.max(0, depth) * this.snowCover(x, z, normal, env);
    return out;
  }

  /** 1 where it's all snow, 0 where the snow is gone, patchy through the thaw. */
  snowCover(x: number, z: number, normal: THREE.Vector3, env: EnvSample): number {
    const B = BIOME;
    const d = this.distance(z);
    if (d <= B.thawStart) return 1;
    if (d >= B.thawEnd + 200) return 0;
    // Where the thaw has got to (+1.2 before it, −1.2 after), shifted by patches, flat ground and shade.
    const thaw = (1 - smoothstep(B.thawStart, B.thawEnd, d)) * 2.4 - 1.2;
    const patch = this.patch(x / B.patchScale, z / B.patchScale) + B.patchDetail * this.patch(x / B.patchDetailScale + 40, z / B.patchDetailScale);
    const flat = smoothstep(0.9, 1, normal.y);
    const shade = smoothstep(0.3, -0.1, normal.dot(this.sun));
    const hollow = B.hollowBonus * Math.max(0, -env.curvature) - B.ridgePenalty * Math.max(0, env.curvature);
    // A narrow edge: low-poly faces read best as snow or bare, a half-blend looks washed out.
    return smoothstep(-B.patchEdge, B.patchEdge, thaw + B.patchWeight * patch + B.flatBonus * flat + B.shadeBonus * shade + hollow);
  }

  /** What the ground is made of at (x, z), for a surface with this normal (see GroundMix). */
  mix(x: number, z: number, normal: THREE.Vector3, env: EnvSample, out: GroundMix = emptyMix()): GroundMix {
    // Asphalt drives, sounds and sparks as stone does; a desert road is sand, packed firm (see TerrainField.sandSoftness).
    const road = this.road(x, z);
    if (road) return Object.assign(out, { snow: 0, grass: 0, gravel: road === 'gravel' ? 1 : 0, sand: road === 'sand' ? 1 : 0, stone: road === 'asphalt' ? 1 : 0 });
    const snow = this.snowCover(x, z, normal, env);
    const bare = 1 - snow;
    const rock = bare > 0 && this.isRock(x, z, env);
    const sand = rock ? 0 : bare * this.sandCover(x, z, normal, env);
    out.snow = snow;
    out.stone = rock ? bare : 0;
    out.gravel = 0;
    out.sand = sand;
    out.grass = rock ? 0 : bare - sand;
    return out;
  }

  /** The ground's colour for a terrain face centred on (x, z) with this normal. */
  colour(x: number, z: number, normal: THREE.Vector3, env: EnvSample, out: THREE.Color): THREE.Color {
    const B = BIOME;
    const S = SNOW_SURFACE;
    const C = COVER;
    const snow = this.snowCover(x, z, normal, env);
    if (snow > 0) {
      out.copy(GROUND.snowShade).lerp(GROUND.snow, smoothstep(S.shadeFrom, S.shadeTo, normal.y));
      out.lerp(GROUND.ice, icyShare(normal, env, this.powderGround(x, z)));
    }
    if (snow < 1) {
      if (this.isRock(x, z, env)) {
        // Grey rock, turning to sandstone toward the desert.
        const tone = 0.5 + 0.5 * this.rockTone(x / C.toneScale, z / C.toneScale);
        _bare.copy(GROUND.stone).lerp(GROUND.stoneDark, tone);
        _bare.lerp(_sandstone.copy(GROUND.sandstone).lerp(GROUND.sandstoneDark, tone), this.dryness(z));
      } else {
        const green = smoothstep(B.thawStart, B.thawEnd + B.greenAt, this.distance(z));
        _bare.copy(GROUND.grassDry).lerp(GROUND.grass, green);
        // Moisture and sun only show once the grass has greened up.
        _bare.lerp(GROUND.grassLush, green * smoothstep(C.lushFrom, C.lushTo, env.moisture));
        const sunny = smoothstep(C.sunnyFrom, C.sunnyTo, env.exposure);
        _bare.lerp(GROUND.grassParched, C.parchedMax * green * sunny * smoothstep(C.parchedFrom, C.parchedTo, env.moisture));
        // Toward the desert the grass yellows, and then sand takes over.
        _bare.lerp(GROUND.grassSteppe, this.parched(z));
        const sand = this.sandCover(x, z, normal, env);
        if (sand > 0) _bare.lerp(this.sandColour(x, z, _sand), sand);
      }
      if (snow > 0) out.lerp(_bare, 1 - snow);
      else out.copy(_bare);
    }
    const sand = snow < 1 ? this.sandCover(x, z, normal, env) : 0;
    return out.lerp(_rockFace.copy(GROUND.rock).lerp(GROUND.sandstoneFace, this.dryness(z)), this.rockFace(normal, env, snow, sand));
  }

  /**
   * How much bare rock face shows on ground this steep (0..1), whatever covers the flatter ground
   * around it: the terrain's colouring, and what the car's tyres and body treat as hard (see
   * TerrainField.isHard).
   * @param snow the snow cover there (see snowCover): wind-scoured snowy crests bare their rock sooner
   * @param sand the sand cover there (see sandCover): sand slides off steep faces, so rock shows
   *   a little sooner under it (by `sandRock` in normal.y)
   */
  rockFace(normal: THREE.Vector3, env: EnvSample, snow: number, sand = 0): number {
    const S = SNOW_SURFACE;
    const rockFrom = S.rockFrom + (snow > 0 ? S.scouredRock * Math.max(0, env.curvature) : 0) - S.sandRock * sand;
    return smoothstep(rockFrom, S.rockTo - S.sandRock * sand, normal.y);
  }

  /**
   * 0 in grassy .. 1 in rocky country (see COVER), as the ground cover sees it: sand buries the
   * rocky country toward the desert (rocky desert comes as its own variation: bc-077.14); steep
   * ground, cliffs and knolls stay rock.
   */
  rockiness(x: number, z: number): number {
    return this.rockyCountry(x, z) * (1 - this.dryness(z));
  }

  /** 0 in grassy .. 1 in rocky country, by position alone: for the ground's shape (knolls), which mustn't follow biome shifts. */
  rockyCountry(x: number, z: number): number {
    const C = COVER;
    return smoothstep(C.rockyFrom, C.rockyTo, this.geology(x / C.geologyScale, z / (C.geologyScale * 1.5)));
  }

  /** Whether bare ground at (x, z) is rock (see COVER): from the landforms, so whole forms go rocky together. */
  isRock(x: number, z: number, env: EnvSample): boolean {
    const C = COVER;
    const rocky = this.rockiness(x, z);
    if (env.knoll > 0 && env.knoll > C.knollRock - C.knollRocky * rocky) return true;
    if (env.cliff > C.cliffFrom) {
      if (rocky > C.cliffRocky) return true;
      if (env.cliff > C.outcropFrom && this.outcrop(x / C.outcropScale, z / C.outcropScale) > C.outcropAbove) return true;
    }
    const land = (Math.atan(env.slope) * 180) / Math.PI;
    // Sand lies on steep ground too (a dune's slip face): toward the desert the limit climbs out of reach.
    if (land > C.steepRock + C.steepSand * this.dryness(z)) return true;
    if (rocky <= 0) return false;
    const line = C.rockLine + C.lineWobble * this.rockLine(x / C.lineWobbleScale, z / C.lineWobbleScale) - (C.steepLower * Math.max(0, land - C.steepFrom)) / 10;
    // Fading into grassy country, the line climbs out of reach rather than the rock thinning out.
    return env.elevation > line + (1 - rocky);
  }

}

