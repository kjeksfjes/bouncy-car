import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { fitBeamGround, HEAD_BEAM_SHAPE, headBeamStrength } from './vehicle/headBeams';
import { lightGround } from './render/headlightGround';
import { DEV_FROM_URL, DEV_WORD, FEATURES, GRAVITY, PHYSICS_STEP } from './constants';
import { frameTimes } from './frameTimes';
import { GameAudio } from './audio/audio';
import { ENGINE_TUNES, type EngineTune } from './audio/engineTunes';
import { engineLab } from './audio/engineLab';
import { EngineLabPanel } from './engineLabPanel';
import { Hud } from './hud';
import { MapOverlay } from './mapOverlay';
import { Input } from './input';
import { Pedals } from './pedals';
import { AiDebugView } from './render/aiDebug';
import { ColliderView } from './render/colliderView';
import { OrbitCamera } from './render/orbitCamera';
import { CrashCamera } from './render/crashCamera';
import { HeliCamera } from './render/heliCamera';
import { MapCamera } from './render/mapCamera';
import { Bridges } from './world/bridges';
import { RoadMarks } from './render/roadMarks';
import { CLOUD_SEEDS, Clouds } from './render/clouds';
import { PhotoCamera } from './render/photoCamera';
import { GroundSection } from './render/groundSection';
import { PointerOrbit } from './render/pointerOrbit';
import { SightCut } from './render/sightCut';
import { Juice } from './render/juice';
import { LensDirt } from './render/lensDirt';
import { Stage } from './render/stage';
import { Visibility } from './render/visibility';
import { Traffic } from './traffic';
import { AiDriver, emptyAiDebug } from './vehicle/aiDriver';
import { Car, crashWarmUpObjects, type CarEvents, type CarInput, type ContactSurface } from './vehicle/car';
import { smashedLensWarmUp } from './vehicle/smashedLens';
import { HULL_HOOKS } from './world/hullHooks';
import { clearPose, newCarPose, type Pose } from './vehicle/clearPose';
import { COUPE_70S } from './vehicle/carConfig';
import { Debris } from './world/debris';
import { applySandColours, DESERT_LOOKS, storedDesertLook, storeDesertLook, type DesertLookName } from './render/desertLook';
import { DEFAULT_DESCENT_STYLE, DESCENT_CHOICES, type DescentStyle } from './world/descents';
import { BIOMES, SNOW_KIND_NAMES, SNOW_WIND_HEADING, dominantSnow } from './world/biome';
import type { TerrainPreset } from './world/features';
import { INSPECT_LEGENDS, INSPECT_MODES, type InspectMode } from './world/inspect';
import { LOAD_RADIUS, Terrain, type StreamCenter } from './world/terrain';
import { TerrainField } from './world/terrainField';
import { Boulders } from './world/boulders';
import { CactusBreaks } from './world/cactusBreaks';
import { DeadTreeBreaks } from './world/deadTreeBreaks';
import { Birds } from './world/birds';
import { Litter } from './world/litter';
import { TreeSway } from './world/treeSway';
import { BendingTrees } from './world/bendingTrees';
import { SAND_GRIT, Snowfall } from './render/snowfall';
import { DustDevils } from './render/dustDevils';
import { Sandstorm } from './world/sandstorm';
import { StormWall } from './render/stormWall';
import { updateSandStreamers } from './render/sandStreamers';
import { StormLightning } from './render/stormLightning';
import { NearStrike } from './render/nearStrike';
import { smokeWind } from './render/smoke';
import { smokeBody } from './render/smokeBody';
import { StrikeFire } from './render/strikeFire';
import { StormSparks } from './render/stormSparks';
import { CarLabels } from './render/carLabels';
import { PauseMenu } from './pauseMenu';
import { levelName, PositionBoard, type Racer } from './positionBoard';
import { loadSettings, saveSettings, SHAKE_SCALE } from './settings';
import { Compass } from './compass';
import { SplitTimer } from './splitTimer';
import { clock, drawField, Race, RACE, type RaceDriver } from './race';
import { FinishLine } from './world/finishLine';
import { Clods } from './world/clods';
import { Obstacles, RockLayout, UNIT_HEIGHT } from './world/details';
import { isYoung, TreeLayout } from './world/trees';
import { AiTrace, r2, TRACE, type TraceClock } from './vehicle/aiTrace';

const CAMERA_MODES = ['orbit', 'heli'] as const;
/** Slow-motion speeds (game time per real time) and their HUD labels; it starts at ¼. */
const SLOW_SPEEDS = [1 / 2, 1 / 4, 1 / 8, 1 / 16];
/**
 * The crash cam (see crashed). How hard a hit on the player's car must be to set it off (m/s of
 * severity, see CarEvents.impact): into a tree, a rock or a car, and into the ground (a landing or
 * a roll, which takes harder); or `breaking` hard and breaking something (see broke). Either way
 * the car as a whole must change speed by `jolt` m/s or more in it (see jolt): a crash, not a
 * glancing knock. How slow time runs then (× normal) for `hold` s of real time, before
 * it speeds back up over `ramp` s and cuts back; and how long after one before another can start
 * (s), so it stays rare, and a car still tumbling doesn't set it off again (only `restMissed` after a
 * foreseen crash that didn't come, so the real one after it isn't missed). While the car is still tumbling (turning
 * over at `tumble` rad/s or more, about a level axis) it stays on, till `afterTumble` s after, and
 * past `hold` time eases up over `ease` s to `tumbleScale`; never longer than `longest` s in all.
 * Feel values.
 */
const CRASH_CAM = { severity: 9, groundSeverity: 18, breaking: 4, jolt: 16, timeScale: 0.2, hold: 2.2, ramp: 0.8, rest: 12, restMissed: 2, tumble: 1.5, afterTumble: 0.5, tumbleScale: 0.5, ease: 1, longest: 15 };
/**
 * Seeing a crash coming (see foreseeCrash): how far ahead it looks (s of game time), and how fast
 * the car must close on what it's about to hit (m/s: well over CRASH_CAM.jolt, as the
 * car seldom loses all its speed in a hit). Its way is checked every `step` m,
 * `halfWidth` m either side of its middle (it measures about 2.05 m across: narrower, so it's a
 * hit squarely enough to be sure of, not a close pass), for trees and boulders standing
 * `rockHeight` m or more above the ground (see crashObstacle; measured at 26 m/s: from 1 m up they
 * all stop it, over a third of the lower ones it rides or jumps over), and for a bridge whose road
 * lies more than `bridgeOver` m over the car's middle (lower, the car is driving onto it), from its nose (`nose` m
 * ahead of its middle: it's about 4.9 m long); another car is a hit where their middles come
 * within `carLength` m along the car's way and `carWidth` across it: a clear overlap, short of the
 * car's length and width (a graze or a close pass isn't a crash). Higher than `airborne` m off the ground it doesn't look. Once
 * foreseen, it looks on for the crash still coming at `keepSpeed` m/s or more within `keepWithin`
 * s (braking puts it off), up to `longest` s of game time in all; one that hasn't come `late` s
 * after it was last due was a near miss: time speeds back up. Feel values.
 */
/**
 * Coming down wrong (see foreseeLanding, crashed): on the roof, a side or the nose, its up no more
 * than `upright` along the ground's (see upOffGround: 0 is on its side; a car tilted down a
 * slope lands on it the right way). Seen coming in the air: higher than
 * `air` m off the ground (its middle), checked every `step` s of game time down to `touch` m (its
 * middle, lying on its roof) at `speed` m/s or faster into the ground (straight at it: coming down
 * along a slope is no hard landing), and only once it's tilted already (its
 * up no more than `tilted` up, ≈ 45°: less, and the air's levelling, see Car, mostly rights it in
 * time). It comes only as a hit on the ground lying wrong, not one on its wheels. As it comes: a hit on the ground
 * `severity` hard (m/s over the car's toughness, see CRASH_CAM) lying that way, changing the car's
 * speed by `jolt` m/s or more (a car just rolling over isn't one). Feel values.
 */
const CRASH_LANDING = { upright: 0.4, tilted: 0.7, air: 1.5, step: 0.02, touch: 1, speed: 10, severity: 5, jolt: 8 };
/**
 * A tumble (see tumbled): turning over about a level axis at `rate` rad/s or more, without a break
 * longer than `gap` s, it has gone `turned` rad round (past its roof, so not one just ending up on
 * it), been upside down and hit the ground with its body, still going `speed` m/s or faster. No
 * single hit in a tumble need be hard. Feel values.
 */
const CRASH_TUMBLE = { rate: 2.5, gap: 0.3, turned: 3.8, speed: 8 };
/**
 * Dev: a note of the crash cam in the AI log (see Game.noteCrash): a crash that `started` it, or one
 * `foreseen` (`within` s ahead); and while it waits for that one, a hit that was it (`came`), one
 * that wasn't (`passed over`), or none in time (`near miss`). With the car's speed, how fast it goes
 * into the ground under it (m/s), how high over that its middle is (m), its up along the ground's
 * (see Game.upOffGround) and the hardest change of speed this frame (m/s).
 */
interface CrashNote {
  t: number;
  event: 'started' | 'foreseen' | 'came' | 'passed over' | 'near miss';
  why: string;
  within: number | null;
  x: number;
  z: number;
  speed: number;
  into: number;
  height: number;
  up: number;
  jolt: number;
}
const CRASH_AHEAD = { within: 0.35, speed: 22, step: 0.75, halfWidth: 0.6, rockHeight: 1, bridgeOver: 0.5, nose: 2.4, carLength: 4.2, carWidth: 1.6, airborne: 2.5, late: 0.25, keepSpeed: 5, keepWithin: 0.6, longest: 1.2 };
const SLOW_LABELS = ['½×', '¼×', '⅛×', '1/16×'];
/** How quickly slow motion eases in and out (1/s): about 0.3 s. */
const SLOW_RAMP = 10;
/**
 * B starts the next biome this far ahead (m): just past the fog's end (1000 m from the camera),
 * so the change can't be seen happening; and ramps it in over `ramp` m. Shift+B looks up to
 * `searchRange` m downhill for where the next biome starts.
 */
/**
 * The player's car reset again within `within` s, still within `near` m of where the last reset
 * put it, is put `further` m further out than the last one looked (up to `most` m): that spot
 * didn't get it out. Feel values.
 */
const RESET_AGAIN = { within: 8, near: 3, further: 4, most: 16 };

/**
 * How fast the controller's right stick, held all the way, turns the helicopter and photo cameras:
 * as a mouse drag of this many px a second. Feel value.
 */
const STICK_LOOK = 400;
/** How quickly the sky and fog follow the biome's warmth (1/s): a few seconds. */
const WARMTH_EASE = 0.8;
const BIOME_JUMP = { ahead: 1010, ramp: 400, searchRange: 20_000 };
type CameraMode = (typeof CAMERA_MODES)[number];

/** No car legitimately goes this fast (m/s); beyond it the physics has blown up. */
const SANE_SPEED = 400;
/** Dev Shift+F drops the car from rest with its nose `height` m up, tipped `pitch` (rad, 80°) nose down. */
const NOSE_DROP = { height: 15, pitch: (80 * Math.PI) / 180 };
/**
 * Dev key 6: how much faster upward (m/s) it kicks the car, to land hard (see Car.launchUp): 12.5
 * m/s carries it about 8 m up (v²/2g). A feel value.
 */
const LAUNCH_UP = 12.5;
/** The hood opens by hand only below this speed (m/s): all but stopped. It shuts at any speed. By feel. */
const HOOD_OPENS_BELOW = 2;
/** Avoid a spiral of death after a long stall (tab switch, breakpoint). */
const MAX_STEPS_PER_FRAME = 5;
/**
 * Paused, the picture goes still (no redrawing) once the camera has stood and no key, click, wheel
 * or resize has come for `after` s: by then what eases after a move (exposure from the sun's glare,
 * the trees fading back in front of the car) has settled. Stood: moved under `move` m, turned under
 * `turn` rad and zoomed under `zoom`° since, each about a tenth of a pixel on a laptop screen.
 */
const PAUSE_STILL = { after: 2, move: 0.001, turn: 1e-4, zoom: 0.005 };/**
 * Chunks built per frame while streaming; the first batch is built up front. One (about 4 ms) keeps
 * up at full speed (it needs two or three a second at 30 m/s); two in a frame made it a hitch.
 */
const STREAM_BUDGET = 1;
const INITIAL_CHUNKS = 25;
/** AI cars only need ground under them (they're beyond the fog when far away). */
const AI_STREAM_RADIUS = 1;

/** Whether the AI cars' driving is recorded (see AiTrace): always on the dev server, so dev mode can be switched on to save what just happened. */
const TRACING = import.meta.env.DEV;
/** Dev only: ?nohood (see newCar). */
const NO_HOOD = import.meta.env.DEV && new URLSearchParams(location.search).has('nohood');

/**
 * The weather: it snows as hard as `strength` × the biome's snowfall where the camera is (full at
 * the top, easing off to light flurries before the thaw: see Biome.snowing). The wind drifts round at `wind` m/s; at
 * the top a storm blows across the slope instead, at `storm.speed` m/s in gusts (± `storm.gust` of
 * it, three slow waves of `storm.periods` s), its heading wandering by ± `storm.veer` rad. The
 * storm holds for the first `storm.hold` m and has eased to the plain wind by `storm.calm` m.
 */
const WEATHER = {
  strength: 1,
  wind: 1.5,
  storm: { speed: 14, gust: 0.45, periods: [7.3, 3.1, 1.7] as const, veer: 0.3, hold: 300, calm: 1500 },
};
/**
 * Where a flash's thunder comes from (see Game.thunder): a flash in the dust all round is
 * `inside` m off (min..max), the nearer the brighter it was (from `bright[0]`, the faintest
 * flash's, to `bright[1]`, the brightest's: see StormLightning); the channel goes on through the cloud
 * for `inCloud` m more (min..max), rumbling on after its nearer part; a flash in the wall is
 * `wall` as strong (most stay in the cloud).
 */
const THUNDER_FROM = { inside: [500, 3000] as const, bright: [0.35, 1] as const, inCloud: [600, 1600] as const, wall: 0.8 };
/**
 * Lightning striking the ground inside a sandstorm (see StormLightning.near; the kinds are laid
 * out in BRIEF.md, "Storm lightning") is one of: `far` of them far off (see FAR_STRIKE); `miss` of
 * them a near miss (see NEAR_MISS); the rest close by ahead, seen whole (see NearStrike).
 */
const STRIKES = { far: 2 / 3, miss: 1 / 8 };
/**
 * A strike far off: `distance` m (min..max), lighting things up only as a flash far off does (see
 * StormLightning.farOff), its flames and the like mostly lost in the haze. `meets` of them are aimed:
 * upwind of the car, so the wind brings their sparks to it (see StrikeFire.meetPoint); the rest
 * strike ahead, within `bearing` rad of the way the camera looks, their sparks blowing wherever
 * the wind takes them.
 */
const FAR_STRIKE = { meets: 0.5, distance: [150, 280] as const, bearing: 0.5 };
/**
 * A near miss: lightning striking `distance` m from the car (min..max), `angle` rad (min..max) to
 * either side of the way the camera looks at it, so beside it or ahead. Its flash whites
 * everything out (see StormLightning.closeCall), sand blasts the car (see Juice.strike), and the
 * camera's shaken (`shake`, trauma) and jolted (`kick`). Feel values.
 */
const NEAR_MISS = { distance: [3, 8] as const, angle: [0.3, 1.7] as const, shake: 0.6, kick: 0.3 };
const _thunderWay = new THREE.Vector3();
/**
 * The player's headlights lighting the ground ahead (one spotlight from between the lamps, aimed
 * `ahead` m on and `drop` m down, nearly level: wide (`angle`, rad) and soft all the way out from
 * its middle (`penumbra`), so it lights a fan from just in front of the bumper out under both
 * beams, fading as it goes). From `lift` m above the lamps and `back` m behind them, with a
 * gentle falloff (`decay`): from the lamps, the light close by grows so strong that the ground just
 * ahead of the bumper burns in a hot spot with a hard edge, where real low beams light it faintly: `intensity` (cd) in a sandstorm's thickest dust, nothing out of one
 * (by day they'd hardly show). A faint fill under the brighter patches where the beams land (see
 * headlightGround), lighting the car's nose and what stands ahead too. Always in the scene, only its strength changing: adding or removing
 * a light rebuilds every shader, a stutter. No shadows. Feel values.
 */
const HEADLIGHT_POOL = { intensity: 4, decay: 1, lift: 1.3, back: 1.2, distance: 35, angle: 0.75, penumbra: 1, ahead: 14, drop: 1.2, colour: '#ffe8c8' };
const _beamFrom = new THREE.Vector3();
/** Dev: how far ahead Shift+X puts a sandstorm's wall (m). */
const STORM_AHEAD = 300;
const _stormAhead = new THREE.Vector3();
/** Glares hidden behind a car or the ground (see Game.seeGlares). */
const GLARE_SIGHT = { steps: 12, margin: 0.15, rate: 25 };
const _lamps = new THREE.Vector3();
const _sight = new THREE.Vector3();
/** The player's beams that shine, for the grit they light (see Snowfall.lightBeams). */
const _shining = [0, 1].map(() => ({ from: new THREE.Vector3(), dir: new THREE.Vector3() }));
const _beamTo = new THREE.Vector3();
const _strikeWay = new THREE.Vector3();

/** A random number in [lo, hi). */
function between([lo, hi]: readonly [number, number]): number {
  return lo + Math.random() * (hi - lo);
}
const _thunderRight = new THREE.Vector3();
const _breeze = new THREE.Vector3();
const _gale = new THREE.Vector3();
/** ?snow=0..1 holds the snowfall at that strength (for looking at it). */
const SNOW_PARAM = new URLSearchParams(location.search).get('snow');
const SNOW_FIXED = SNOW_PARAM === null ? null : THREE.MathUtils.clamp(Number(SNOW_PARAM) || 0, 0, 1);
/**
 * The clouds' own seed (see Clouds): another sky each time the page loads, whatever the mountain's
 * seed. ?sky=0..999 (dev) holds one, to see the same sky again; saved logs say which it was.
 */
const SKY_PARAM = import.meta.env.DEV ? new URLSearchParams(location.search).get('sky') : null;
const SKY_SEED = SKY_PARAM === null ? Math.floor(Math.random() * CLOUD_SEEDS) : Number(SKY_PARAM) || 0;
/** A dev URL parameter 0..1, or null if it isn't given. */
const unitParam = (name: string): number | null => {
  const value = new URLSearchParams(location.search).get(name);
  return value === null ? null : THREE.MathUtils.clamp(Number(value) || 0, 0, 1);
};
/**
 * ?bold=0..1 and ?precise=0..1 (dev, see AiDriver's DriverStyle; ?skill=0..1 sets both): the
 * lined-up cars and the autopilot drive so, the one not given at 1. Without either, the
 * autopilot is a top-tier driver and the lined-up cars a mixed field (see drawField).
 */
const SKILL = unitParam('skill');
const BOLD = unitParam('bold') ?? SKILL;
const PRECISE = unitParam('precise') ?? SKILL;
const STYLE = { bold: BOLD ?? 1, precise: PRECISE ?? 1 };
/** A race's drivers (see lineUp): all alike if ?bold, ?precise or ?skill is given, else a mixed field drawn for the race. */
const raceField = (): RaceDriver[] => (BOLD === null && PRECISE === null ? drawField() : drawField().map(() => ({ ...STYLE })));

const _crashVel = new THREE.Vector3();
const _crashAt = new THREE.Vector3();
const _crashFwd = new THREE.Vector3();
const _crashGround = new THREE.Vector3();
const _crashUp = new THREE.Vector3();
const _crashAxis = new THREE.Vector3();
const _crashTurn = new THREE.Quaternion();
const _lag = new THREE.Vector3();

export class Game {
  readonly stage: Stage;
  readonly world: RAPIER.World;
  readonly field: TerrainField;
  car: Car;
  readonly traffic: Traffic;
  private readonly view = new Visibility();
  private readonly events = new RAPIER.EventQueue(true);
  private readonly terrain: Terrain;
  /** The ground cut open when the camera goes under it, if it may (see FEATURES.groundSection). */
  private readonly section: GroundSection | null;
  private readonly debris: Debris;
  private readonly orbit: OrbitCamera;
  private readonly heli: HeliCamera;
  private readonly crashCam: CrashCamera;
  /** Real time (s) into the crash cam's shot, or null when it isn't on (see crashed). */
  private crashFor: number | null = null;
  /** When (in crashFor's time) the crash came, or null while a foreseen one is still coming. */
  private crashHit: number | null = null;
  /** Game time (s) a foreseen crash has left to come before the crash cam gives up on it. */
  private crashWait = 0;
  /** Dev: what the crash cam last saw coming (see crashAhead), for why it starts. */
  private crashWhy = '';
  /** Dev: what the crash cam did over the last TRACE.keep s, for the AI log (see noteCrash). */
  private readonly crashNotes: CrashNote[] = [];
  /** The hardest hit on the player's car in this frame's physics (m/s of severity), for what it breaks (see broke). */
  private hitHard = 0;
  /** The most the player's car as a whole changed speed in a hit in this frame's physics (m/s, see jolt). */
  private hitJolt = 0;
  /** The player's car's velocity before the physics step under way, for how much a hit changes it (see jolt). */
  private readonly stepVelocity = new THREE.Vector3();
  /** When (in crashFor's time) the car was last seen tumbling in the crash cam (see tumbling). */
  private crashTumbled = -Infinity;
  /** The tumble under way (see CRASH_TUMBLE): how far round it has gone (rad), the s since it last turned fast enough, and whether it has been upside down and hit the ground. */
  private readonly tumble = { turned: 0, still: 0, over: false, touched: false };
  /** Game time (s) the crash cam has waited for a foreseen crash. */
  private crashWaited = 0;
  /** It gave up on a foreseen crash and is speeding back up (see CRASH_AHEAD.late): if it comes after all, it's on again. */
  private crashMissed = false;
  /** Real time (s) since the last crash cam ended, while driving. */
  private sinceCrash = Infinity;
  /** Active camera; C cycles through CAMERA_MODES. */
  private cameraMode: CameraMode = 'orbit';
  /** Esc pauses: the simulation stops, the camera keeps running. */
  private paused = false;
  /**
   * Paused: how long (s) the camera has stood with no input (see PAUSE_STILL), where it stood,
   * and whether input came since the last frame.
   */
  private stillFor = 0;
  private readonly stillAt = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), fov: 0, aspect: 0, zoom: 0 };
  private stirred = false;
  /** Photo mode (from a right-drag, Shift+drag or Option+drag): a free camera and no UI. */
  private photoMode = false;
  /** T toggles slow motion; ' and Shift+' pick its speed from SLOW_SPEEDS. timeScale eases toward it. */
  private slowMotion = false;
  private slowLevel = 1;
  /** Dev: the terrain inspection view shown (I cycles), or null for the normal ground. */
  private inspectMode: InspectMode | null = null;
  /** Dev mode: the test shortcuts, their legend and where the car is (see DEV_WORD). */
  private devMode = DEV_FROM_URL;
  private devKept = storedDev();
  private readonly engineLab = new EngineLabPanel();
  /** Dev: the camera straight above (V), and the 2D map over the screen (Shift+V). */
  private mapView = false;
  private mapOverlay: MapOverlay | null = null;
  private timeScale = 1;
  /** The desert's look (see DESERT_LOOKS; dev: K switches). */
  private desertLook: DesertLookName;
  /** The atmosphere's warmth and dryness (see Stage.setWarmth, setDryness), eased toward the biome's. */
  private warmth = 0;
  private dryness = 0;
  private readonly input = new Input();
  private readonly hud = new Hud();
  /** The player's settings (see PauseMenu), as kept in the browser. */
  private settings = loadSettings();
  private readonly pauseMenu: PauseMenu;
  private readonly pointer = new PointerOrbit();
  /** Trees hiding most of the car dissolve in front of it, except in photo mode, where the shot shows them whole. */
  private readonly sight = new SightCut();
  /** The terrain's height at (x, z), for the exposure's check on whether a ridge hides the sun, and where a reset puts a car (see clearPose). */
  private readonly groundHeight = (x: number, z: number): number => this.field.height(x, z);
  private readonly photo: PhotoCamera;
  private readonly map: MapCamera;
  private readonly roadMarks: RoadMarks;
  private readonly bridges: Bridges;
  private readonly audio = new GameAudio();
  private readonly juice: Juice;
  /** What the spray leaves stuck on the camera's lens (see LensDirt). */
  private readonly lensDirt: LensDirt;
  /** Whether the first frame has drawn the glass shards' warm-up (see Shards.warmUp). */
  private warmedUp = false;
  /** Where the last reset of the player's car put it (m), when (s, see lastTime) and how far out it looked (see resetCar). */
  private lastReset: { x: number; z: number; at: number; from: number } | null = null;
  /** Last sane position of the player's car, where N respawns if the physics blew up. */
  private readonly lastSafe = new THREE.Vector3();
  private readonly bufferSize = new THREE.Vector2();
  private readonly trees: TreeLayout;
  private readonly rocks: RockLayout;
  private readonly boulders: Boulders;
  /** Cacti giving to a knock and breaking under a hard hit. */
  private readonly cacti: CactusBreaks;
  private readonly deadTrees: DeadTreeBreaks;
  private readonly clods: Clods;
  /** Rooks, that burst out of rookery trees when a car hits one. */
  private readonly birds: Birds;
  /** Leaves and twigs shaken out of the trees cars hit. */
  private readonly litter: Litter;
  /** Living trees swaying from the cars' knocks. */
  private readonly treeSway: TreeSway;
  /** Living trees bending over under the cars pushing through them, grown ones once hit hard enough. */
  private readonly bendingTrees: BendingTrees;
  /** Falling snow round the camera. */
  private readonly snowfall: Snowfall;
  /** A sandstorm now and then in the desert (see Sandstorm), and its grit in the air. */
  private readonly sandstorm = new Sandstorm();
  /** How much of a desert it is `downhill` m down (see Biome.dryness). */
  private readonly drynessAt = (downhill: number) => this.field.biome.dryness(-downhill);
  /** Its dry lightning, flashing in the dust and in its wall. */
  private readonly lightning = new StormLightning();
  /** Its strikes close by, inside it (see NearStrike). */
  private readonly nearStrike: NearStrike;
  /** The fires its strikes close by light on the ground. */
  private readonly strikeFire: StrikeFire;
  /** Stray sparks drifting by on its wind, now and then. */
  private readonly stormSparks: StormSparks;
  /** The AI cars' names over them, while they're near. */
  private readonly carLabels: CarLabels;
  /** The race order of the cars about now. */
  private readonly positions: PositionBoard;
  /** The race on (Shift+R, see lineUp), and its finish line; null out of one. */
  private race: Race | null = null;
  private finishLine: FinishLine | null = null;
  /** A race's calm start under way: the AI cars honk only when blocked (see RACE.calm). */
  private calmStart = false;
  /** Which way is downhill and where the AI cars are, along the top (see Compass). */
  private readonly compass: Compass;
  /** Dev: times the run from the start line (see SplitTimer). */
  private readonly splits = new SplitTimer();
  /** A strike aimed at the car this frame: the s until its sparks get there (see StrikeFire.meetPoint). */
  private aimedMeet: number | undefined;
  /** The latest strike to the ground whose kind was rolled for (see StormLightning.near.strike). */
  private nearRolled = 0;
  /**
   * Dev: a strike asked for this frame, so not rolled for (see STRIKES): close by (Z), a near
   * miss (Shift+Z) or far off with its sparks aimed at the car (<).
   */
  private devStrike: 'near' | 'miss' | 'meets' | undefined;
  /** The latest flash whose thunder is on its way (see StormLightning.flash). */
  private heardFlash = 0;
  private readonly grit: Snowfall;
  /** Dust devils over the desert in clear weather (see DustDevils). */
  private readonly devils: DustDevils;
  /** The clouds between the snow and the desert (see Clouds). */
  private readonly clouds: Clouds;
  private readonly stormWall: StormWall;
  private readonly wind = new THREE.Vector3();
  /** Game time for the wind's turning (s). */
  private snowClock = 0;
  /** Trees, boulders and tors: what resets keep a car clear of. */
  private readonly obstacles: Obstacles;
  /** Drives the player's car while the autopilot is on. */
  private readonly ai: AiDriver;
  /** What the autopilot weighs, drawn on the ground while it drives (see AiDebugView). */
  private readonly aiDebug: AiDebugView;
  /** Dev: the physics colliders near the car, as wireframe (0). */
  private readonly colliderView: ColliderView;
  /** The player's headlights on the ground ahead (see HEADLIGHT_POOL). */
  private readonly headlightPool: THREE.SpotLight;
  private autopilot = false;
  /** The player's brake and handbrake (see Pedals). */
  private readonly pedals = new Pedals();
  /** The autopilot has asked for a new car (see drive). */
  private autopilotWantsCar = false;
  private showAiDebug = false;
  /** Where this run started (m downhill, m across), to restart it there, and a new run asked for in the pause menu (see newRun). */
  private run: { start: number; x: number };
  private runWanted: { start: number; x: number } | null = null;
  /** Dev: game time for the AI cars' traces (see AiTrace), and Shift+S saves them (see saveAiLog). */
  private readonly traceClock: TraceClock = { t: 0 };
  private accumulator = 0;
  /** Game time the physics has run (s): what the smoke tests wait on, as a slow machine runs it slower than real time. */
  simulated = 0;
  private lastTime = 0;

  /**
   * @param start metres downhill to spawn at (dev: to test the lower biomes)
   * @param terrain which terrain generator to use
   * @param startX metres across the slope to spawn at (dev: to get back to a spot)
   */
  constructor(container: HTMLElement, seed: number, start = 0, terrain: TerrainPreset = 'classic', startX = 0) {
    this.stage = new Stage(container);
    // The desert's look chosen last time (dev: K switches), before any ground is built.
    this.desertLook = storedDesertLook();
    applySandColours(DESERT_LOOKS[this.desertLook]);
    this.stage.setDesertLook(DESERT_LOOKS[this.desertLook]);
    this.world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
    this.world.timestep = PHYSICS_STEP;
    // The desert's descents chosen last time (dev: O switches, on reload).
    this.field = new TerrainField(seed, terrain, storedDescentStyle());
    this.trees = new TreeLayout(this.field);
    this.rocks = new RockLayout(this.field, this.trees);
    this.bridges = new Bridges(this.field, this.stage.scene, this.world);
    const obstacles = new Obstacles(this.trees, this.rocks, this.field.landmarks, this.bridges);
    this.obstacles = obstacles;
    this.terrain = new Terrain(this.field, this.stage.scene, this.world, this.trees, this.rocks, this.bridges);
    const H = HEADLIGHT_POOL;
    this.headlightPool = new THREE.SpotLight(H.colour, 0, H.distance, H.angle, H.penumbra, H.decay);
    this.stage.scene.add(this.headlightPool, this.headlightPool.target);
    this.section = FEATURES.groundSection ? new GroundSection(this.stage.scene, (x, z) => this.terrain.surfaceHeight(x, z)) : null;
    this.ai = new AiDriver(this.field, obstacles, STYLE);
    this.aiDebug = new AiDebugView(this.stage.scene, (x, z) => this.terrain.surfaceHeight(x, z));
    this.colliderView = new ColliderView(this.stage.scene);
    this.debris = new Debris(this.stage.scene, this.world, this.field, (x, z) => this.terrain.surfaceHeight(x, z));
    this.traffic = new Traffic(this.field, obstacles, this.terrain, (at, yaw, paint, engine, plate) => this.newCar(at, yaw, engine, paint, plate), COUPE_70S.look.paint);
    this.carLabels = new CarLabels(this.stage.scene, this.field, () => this.stage.renderer.getPixelRatio());
    this.positions = new PositionBoard(document.getElementById('hud')!);
    this.compass = new Compass(document.getElementById('hud')!);
    // Both cameras orbit with the mouse; only the active one takes the input.
    this.pointer.attach(this.stage.renderer.domElement);
    if (this.devMode) this.restoreDev();
    this.orbit = new OrbitCamera(this.stage.camera, this.field, this.pointer);
    this.heli = new HeliCamera(this.stage.camera, this.field, this.pointer);
    this.crashCam = new CrashCamera(this.stage.camera, this.field);
    const ground = (x: number, z: number) => this.terrain.surfaceHeight(x, z);
    this.map = new MapCamera(this.stage.camera, this.pointer);
    this.roadMarks = new RoadMarks(this.stage.scene, this.field.roads);
    this.photo = new PhotoCamera(this.stage.camera, this.pointer, (ndc, out) => this.stage.surfaceAt(ndc, out), FEATURES.groundSection ? null : ground);
    this.clods = new Clods(this.stage.scene, ground, (x, z, out) => this.field.groundColour(x, z, out));
    this.birds = new Birds(this.stage.scene, this.field, this.trees, ground, {
      up: (birds) => this.audio.birdsUp(birds),
      call: (at) => this.audio.birdCall(at),
    });
    this.litter = new Litter(this.stage.scene, this.trees, ground);
    this.treeSway = new TreeSway(this.trees, (tree) => this.terrain.props.modelHeight(tree));
    this.bendingTrees = new BendingTrees(
      this.world,
      this.trees,
      this.terrain.props,
      this.treeSway,
      (tree) => this.terrain.props.modelHeight(tree),
      (x, z) => this.field.height(x, z),
    );
    this.snowfall = new Snowfall(this.stage.scene);
    this.grit = new Snowfall(this.stage.scene, SAND_GRIT);
    this.clouds = new Clouds(this.stage.renderer, this.field.biome, SKY_SEED);
    this.devils = new DustDevils(this.stage.scene, this.field, (at, out) => this.juice.dustAt(at, out));
    this.stormWall = new StormWall(this.stage.scene, (x, z) => this.field.height(x, z));
    this.nearStrike = new NearStrike(this.stage.scene, (x, z) => this.field.height(x, z));
    this.strikeFire = new StrikeFire(this.stage.scene, this.field, ground);
    this.stormSparks = new StormSparks(this.stage.scene, this.field);
    this.juice = new Juice(
      this.stage.scene, this.field, this.orbit, this.stage.camera,
      (car) => car === this.car,
      ground,
      this.clods,
    );
    this.lensDirt = new LensDirt(this.stage.camera);
    this.juice.lens = this.lensDirt;
    this.juice.onSandPressed((from, to, width) => this.debris.fluids.press(from, to, width));
    this.stage.lens = this.lensDirt;
    this.pauseMenu = new PauseMenu(document.getElementById('paused')!, this.settings, (settings) => {
      this.settings = settings;
      saveSettings(settings);
      this.applySettings();
    }, () => {
      // The controller's Cross may have chosen it: held from here, it isn't a new press of the handbrake.
      this.pedals.follow(this.input.car());
      this.togglePause();
    }, (biome) => {
      // At the next frame, not amid the menu's own handling.
      this.runWanted = biome === null ? this.run : { start: this.biomeStart(biome), x: 0 };
    });
    this.applySettings();
    this.boulders = new Boulders(this.world, this.stage.scene, this.field, this.terrain, this.debris, (at, velocity, radius, ground) => {
      this.juice.uproot(at, velocity, radius, ground);
      this.clods.burst(at, velocity, radius, ground);
    }, this.audio);
    this.cacti = new CactusBreaks(this.world, this.stage.scene, this.terrain, this.trees, this.debris, (at, velocity, radius) => {
      this.juice.uproot(at, velocity, radius, 'sand');
    }, this.audio);
    this.deadTrees = new DeadTreeBreaks(this.world, this.stage.scene, this.terrain, this.trees, this.debris, (at, velocity, radius) => {
      this.juice.uproot(at, velocity, radius, this.field.groundMix(at.x, at.z).sand > 0.5 ? 'sand' : 'soil');
    }, this.audio);

    const spawn = new THREE.Vector3(startX, this.terrain.surfaceHeight(startX, -start) + 1.5, -start);
    this.terrain.update([{ position: spawn, radius: LOAD_RADIUS }], INITIAL_CHUNKS, true);
    this.car = this.newCar(spawn, 0, ENGINE_TUNES.bigCam);
    this.car.hangFreshener();
    this.splits.setStart(start);
    this.run = { start, x: startX };
    if (this.devMode && this.devKept.grid) this.lineUp();
  }

  start(): void {
    document.addEventListener('visibilitychange', () => frameTimes.skip());
    // Any of these may change the paused picture without moving the camera (see PAUSE_STILL).
    for (const type of ['keydown', 'keyup', 'pointerdown', 'pointerup', 'wheel', 'resize']) {
      addEventListener(type, () => (this.stirred = true), { passive: true });
    }
    requestAnimationFrame((t) => {
      this.lastTime = t;
      requestAnimationFrame(this.frame);
    });
  }

  /** The player's car and the named AI cars, for the position board. */
  private racers(): Racer[] {
    const racers: Racer[] = [{ name: 'Player', paint: COUPE_70S.look.paint, player: true, down: -this.car.position.z, x: this.car.position.x }];
    for (const { car, driver, name, paint } of this.traffic.cars) {
      if (!name) continue;
      // Dev: who drives it (see levelName).
      const level = this.devMode ? levelName(driver.level) : null;
      racers.push({ name, paint, player: false, down: -car.position.z, x: car.position.x, level });
    }
    return racers;
  }

  private updateCarLabels(dt: number): void {
    const canvas = this.stage.renderer.domElement;
    this.carLabels.update(dt, this.traffic.cars, this.car.position, this.stage.camera, canvas.clientHeight, !this.photoMode && !this.mapView);
  }

  private newCar(position: THREE.Vector3, yaw: number, engine: EngineTune, paint?: string, plate?: string): Car {
    const car = new Car(COUPE_70S, this.world, this.stage.scene, this.debris, position, yaw, engine, paint, plate);
    car.events = fanOut(this.audio, this.juice, this.birds, this.litter, {
      impact: (...hit) => this.crashed(...hit),
      glass: (broken) => this.broke(broken),
      // A panel knocked loose on its hinge (0.5), or one or a wheel torn off (1); not a hubcap or a trim piece.
      clank: (broken, _at, size) => size >= 0.5 && this.broke(broken),
    });
    // Dev only: ?nohood leaves the hood off (only its look: it still collides), to see into the bay.
    if (import.meta.env.DEV && NO_HOOD) car.model.pieces.find((p) => p.name === 'hood')!.mesh.visible = false;
    return car;
  }

  private get allCars(): Car[] {
    return [this.car, ...this.traffic.cars.map((a) => a.car)];
  }

  /**
   * One frame. Errors are shown on screen and logged (once per message) instead of
   * silently killing the loop, so a crash leaves something to report.
   */
  private frame = (now: number): void => {
    frameTimes.on = this.devMode;
    frameTimes.begin(now);
    const simulated = this.simulated;
    try {
      this.tick(now);
    } catch (error) {
      this.reportError(error);
    }
    if (frameTimes.on) this.endFrameTimes(this.simulated - simulated);
    requestAnimationFrame(this.frame);
  };

  /** Dev: tells the stopwatch how the frame was, `simulated` s of physics in it (see FrameTimes). */
  private endFrameTimes(simulated: number): void {
    const { x, z } = this.car.position;
    const { programs, memory } = this.stage.renderer.info;
    frameTimes.end({
      paused: this.paused,
      t: this.traceClock.t,
      x,
      z,
      speed: this.car.velocity.length(),
      steps: Math.round(simulated / PHYSICS_STEP),
      counts: { shaders: programs?.length ?? 0, textures: memory.textures, geometries: memory.geometries, 'AI cars': this.traffic.cars.length },
    });
  }

  private readonly reportedErrors = new Set<string>();

  private reportError(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    if (this.reportedErrors.has(message)) return;
    this.reportedErrors.add(message);
    console.error(error);
    const box = document.getElementById('error')!;
    // A Rapier (WebAssembly) panic leaves the physics world unusable; only a reload helps.
    const fatal = error instanceof WebAssembly.RuntimeError || /recursive use of an object/.test(message);
    box.textContent = `Something broke: ${message}${fatal ? ' – please reload the page' : ''} (details in the browser console)`;
    box.hidden = false;
  }

  private tick(now: number): void {
    const dt = Math.min(0.1, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.input.poll();
    // The controller's right stick: the chase camera looks where it points (see OrbitCamera.look);
    // the others it turns as a mouse drag does.
    const pad = this.input.controller;
    const chase = this.cameraMode === 'orbit' && !this.photoMode;
    this.orbit.look.set(chase ? pad.lookX : 0, chase ? pad.lookY : 0);
    if (!chase && (pad.lookX !== 0 || pad.lookY !== 0)) this.pointer.nudge(pad.lookX * STICK_LOOK * dt, pad.lookY * STICK_LOOK * dt);

    if (this.input.consume('KeyT')) {
      this.slowMotion = !this.slowMotion;
      if (this.slowMotion) this.hud.flashSlowMotion();
    }
    // ' slows slow motion down a step, Shift+' speeds it up one, stopping at the slowest and the
    // fastest; from normal speed either first switches to the current one.
    const faster = this.input.consumeShifted("'");
    const slower = this.input.consume("char:'");
    if (faster || slower) {
      if (this.slowMotion) this.slowLevel = THREE.MathUtils.clamp(this.slowLevel + (faster ? -1 : 1), 0, SLOW_SPEEDS.length - 1);
      this.slowMotion = true;
      this.hud.flashSlowMotion();
    }
    // Esc pauses and resumes; in photo mode it leaves it, back to the game paused. There Enter plays
    // and pauses instead: the action plays on as seen from the photo camera.
    if (this.input.consume('Escape')) {
      if (this.photoMode) {
        this.setPhotoMode(false);
        if (!this.paused) this.togglePause();
      } else this.togglePause();
    }
    if (this.photoMode && this.input.consume('Enter')) this.togglePause();
    // Paused, the card's keys: its tabs and settings (see PauseMenu). The controller's Circle, if
    // the card didn't take it (back out of its controller guide), resumes.
    if (this.paused && !this.photoMode) {
      this.pauseMenu.keys(this.input);
      if (this.input.consume('pad:Circle')) {
        this.togglePause();
        this.input.quietHorn();
      }
    }
    if (this.runWanted) {
      if (this.paused) this.togglePause();
      this.newRun(this.runWanted);
      this.runWanted = null;
    }
    // ? (by the character, wherever it sits on the keyboard): in photo mode or dev mode it hides and
    // shows their card; else it pauses with the controls open, or resumes if they're open.
    if (this.input.consume('char:?')) {
      if (this.photoMode || this.devMode) this.hud.toggleLegend();
      else if (this.paused && this.pauseMenu.showing === 'controls') this.togglePause();
      else {
        if (!this.paused) this.togglePause();
        this.pauseMenu.open('controls');
      }
    }
    // While paused, only the camera and mute keys act; the rest are dropped, not queued.
    // Dev: Shift+N lines the AI cars up beside you, now and at every start (it also presses N, so it goes first).
    // Dev: Shift+S saves what the AI cars did and weighed lately to ai-logs/ (it also presses S, the brake, for a moment).
    if (this.devMode && this.input.consume('shift:KeyS')) void this.saveAiLog();
    const grid = this.devMode && this.input.consume('shift:KeyN');
    if (grid) this.input.consume('KeyN');
    // Shift+R starts a race where you are, or ends the one on (it also presses R, so it goes first).
    const race = this.input.consume('shift:KeyR');
    if (race) this.input.consume('KeyR');
    const reset = this.input.consume('KeyR');
    const replace = this.input.consume('KeyN');
    const nextBiome = this.input.consume('KeyB');
    const jumpBiome = this.input.consume('shift:KeyB');
    const autopilot = this.input.consume('KeyP');
    // Dev: Shift+L smashes the car's lights (it also presses L, so it goes first).
    const smashLights = this.devMode && this.input.consume('shift:KeyL');
    const headlights = this.input.consume('KeyL') && !smashLights;
    // Dev: Shift+9 takes the hood off (it also presses 9, so it goes first).
    const hoodOff = this.devMode && this.input.consume('shift:Digit9');
    const hood = this.input.consume('Digit9') && !hoodOff;
    // Typing the dev word turns dev mode on or off; its letters' own keys do nothing this time.
    if (this.input.typed(DEV_WORD)) {
      this.setDevMode(!this.devMode);
      for (const c of DEV_WORD) this.input.consume(`Key${c.toUpperCase()}`);
    }
    // Shift+F also presses F, so it goes first.
    const drop = this.devMode && this.input.consume('shift:KeyF');
    const tip = this.devMode && this.input.consume('KeyF') && !drop;
    const lift = this.devMode && this.input.consume('Digit6');
    if (!this.paused) {
      if (grid) {
        const on = !this.devKept.grid;
        this.keepDev({ grid: on });
        if (on) this.lineUp();
        this.hud.toast(on ? 'GRID START: AI CARS LINE UP BESIDE YOU' : 'GRID START: OFF');
      }
      if (race && this.traffic.racing) {
        this.traffic.endRace();
        this.setRace(null);
        this.hud.toast('RACE OVER: TRAFFIC COMES AND GOES AGAIN');
      } else if (race) {
        this.lineUp();
        this.hud.toast('RACE: GO WHEN YOU’RE READY');
      }
      if (reset) this.resetCar(this.car);
      if (replace || this.autopilotWantsCar) this.replaceCar();
      this.autopilotWantsCar = false;
      if (jumpBiome) this.jumpToNextBiome();
      else if (nextBiome) this.startNextBiome();
      if (autopilot) this.toggleAutopilot(this.input.shift);
      if (drop) this.car.dropOnNose(this.field, NOSE_DROP.height, NOSE_DROP.pitch);
      else if (tip) this.car.blast();
      if (lift) this.car.launchUp(LAUNCH_UP);
      if (headlights) this.car.headlightsOn = !this.car.headlightsOn;
      if (hood) this.toggleHood();
      if (hoodOff) {
        this.car.detachHood();
        this.hud.toast('Hood: off (N: new car)');
      }
      if (smashLights) {
        const did = this.car.smashLights();
        this.hud.toast(did ? `Lights: ${did.smashed} smashed, ${did.popped} popped out` : 'No lights left in their sockets');
      }
    }
    if (this.input.consume('KeyM')) this.audio.toggleMute();
    // Dev: Shift+E makes the AI cars honk at every pass and answer every honk, for trying the horns.
    if (this.devMode && this.input.consume('shift:KeyE')) {
      this.input.consume('KeyE');
      const eagerHonks = this.audio.toggleEagerHonks();
      this.keepDev({ eagerHonks });
      this.hud.toast(eagerHonks ? 'HONKS: ALWAYS' : 'HONKS: NOW AND THEN');
    }
    // Dev: 5 opens the engine lab.
    if (this.devMode && this.input.consume('Digit5')) this.engineLab.toggle();
    // Dev: E silences the engines, to hear the rest better (not the E in typing the dev word).
    if (this.devMode && this.input.consume('KeyE') && !this.input.startsTyping(DEV_WORD)) {
      const enginesOff = this.audio.toggleEngines();
      this.keepDev({ enginesOff });
      this.hud.toast(enginesOff ? 'ENGINES OFF' : 'ENGINES ON');
    }
    // Photo mode: 1 to 4 set what the camera keeps to (see PhotoLock).
    const lock = this.input.consume('Digit1') ? 'free' : this.input.consume('Digit2') ? 'look' : this.input.consume('Digit3') ? 'follow' : this.photoMode && this.input.consume('Digit4') ? 'fixed' : null;
    // (The same one again goes back to the whole car.)
    if (lock && this.photoMode) {
      this.photo.setLock(lock, this.car.model.root);
      this.hud.setPhotoLock(lock);
      this.hud.toast(lock === 'free' ? 'FREE CAMERA' : lock === 'look' ? 'LOOKING AT THE CAR' : lock === 'follow' ? 'FOLLOWING THE CAR' : 'FIXED TO THE CAR');
    }
    // C cycles the cameras; in photo mode it goes back to the one you had.
    if (this.input.consume('KeyC')) {
      if (this.photoMode) this.setPhotoMode(false);
      else this.cycleCamera();
    }
    // Dev: the next inspection view (I) or the one before (Shift+I, which also presses I, so it goes first).
    if (this.devMode) {
      const back = this.input.consume('shift:KeyI');
      const next = this.input.consume('KeyI');
      if (back || next) this.cycleInspect(back ? -1 : 1);
    }
    // Dev: the map view (V) and the 2D map (Shift+V, which also presses V, so it goes first).
    if (this.devMode) {
      const flat = this.input.consume('shift:KeyV');
      const above = this.input.consume('KeyV');
      if (flat) this.toggleMapOverlay();
      else if (above && !this.photoMode) this.setMapView(!this.mapView);
      this.mapOverlay?.update({ position: this.car.position, quaternion: this.car.model.root.quaternion }, this.paused, this.terrain.loadedChunks());
    }
    // Dev: Shift+K draws smoke as one body or puff by puff (it also presses K, so it goes first).
    if (this.devMode && this.input.consume('shift:KeyK')) {
      this.input.consume('KeyK');
      smokeBody.on = !smokeBody.on;
      this.hud.toast(smokeBody.on ? 'Smoke: one body' : 'Smoke: separate puffs');
    }
    // Dev: switch the desert's look (K), to compare them over a while; kept for the next visit.
    if (this.devMode && this.input.consume('KeyK')) {
      this.desertLook = this.desertLook === 'reference' ? 'previous' : 'reference';
      storeDesertLook(this.desertLook);
      const look = DESERT_LOOKS[this.desertLook];
      applySandColours(look);
      this.terrain.fieldChanged({ type: 'look', look: this.desertLook });
      this.stage.setDesertLook(look);
      // Every loaded chunk again, in the sand's new colours.
      this.terrain.refreshBeyond(Infinity);
      this.hud.toast(this.desertLook === 'reference' ? 'Desert look: new (reference)' : 'Desert look: previous');
    }
    // Dev: switch the sand spray's grains (Y), to compare them over a while; kept for the next visit.
    if (this.devMode && this.input.consume('KeyY')) {
      this.hud.toast(this.juice.toggleGrainLook() === 'fine' ? 'Sand grains: fine and many' : 'Sand grains: coarse dots');
    }
    // Dev: start a sandstorm (X), or send one on its way; or have one's wall STORM_AHEAD m ahead of
    // the camera, to drive straight into (Shift+X, which also presses X, so it goes first).
    if (this.devMode) {
      if (this.input.consume('shift:KeyX')) {
        this.input.consume('KeyX');
        this.stage.camera.getWorldDirection(_stormAhead);
        this.sandstorm.arriveFrom(_stormAhead, STORM_AHEAD);
        this.hud.toast(`Sandstorm ${STORM_AHEAD} m ahead`);
      } else if (this.input.consume('KeyX')) {
        this.hud.toast(this.sandstorm.toggle() ? 'Sandstorm coming' : 'Sandstorm easing off');
      }
    }
    // Dev: a dust devil ahead (Q).
    if (this.devMode && this.input.consume('KeyQ')) {
      if (!this.devils.spawnAhead(this.stage.camera)) this.hud.toast('No desert sand for a dust devil');
    }
    // Dev: lightning now (Z): a strike close by inside a sandstorm, seen whole, else in its wall;
    // with Shift a near miss (Shift+Z also presses Z, so it goes first); with < (by the character:
    // the key beside Z on Nordic keyboards) one aimed for the wind to bring its sparks to the car
    // from well off (see STRIKES).
    if (this.devMode) {
      const miss = this.input.consume('shift:KeyZ');
      const aimed = this.input.consume('char:<');
      const near = this.input.consume('KeyZ');
      if (miss || aimed || near) {
        const storm = this.sandstorm;
        this.devStrike = miss ? 'miss' : aimed ? 'meets' : 'near';
        const struck = this.lightning.strikeNow(storm.active ? storm.haze : 0, storm.active ? this.stormWall.shows : 0, this.stormWall.along);
        if (!struck) this.hud.toast('No sandstorm to strike from');
      }
    }
    // Dev: cover the car in dust (U) or wipe it off (Shift+U, which also presses U, so it goes first).
    if (this.devMode) {
      const wipe = this.input.consume('shift:KeyU');
      const coat = this.input.consume('KeyU');
      if (wipe || coat) {
        this.juice.dustCar(this.car, !wipe);
        this.hud.toast(wipe ? 'Dust wiped off' : 'Car covered in dust');
      }
    }
    // Dev: switch the desert's descents (O: steep, gentle, mixed, round again), in the desert only:
    // elsewhere it'd start the game over for a change not to be seen. The ground's shape can't change
    // under built chunks and their colliders, so it reloads with the other style (kept for the next
    // visit), from where the car is, and says which it switched to (see DESCENT_SWITCHED).
    if (this.devMode && this.input.consume('KeyO')) {
      const { x, z } = this.car.position;
      if (this.field.biome.treesLeft(z) > 0) this.hud.toast('DESERT DESCENTS: SWITCH THEM IN THE DESERT');
      else {
        const next = DESCENT_CHOICES[(DESCENT_CHOICES.indexOf(storedDescentStyle()) + 1) % DESCENT_CHOICES.length];
        let kept = true;
        try {
          localStorage.setItem(DESCENT_STORE, next);
          sessionStorage.setItem(DESCENT_SWITCHED, next);
        } catch {
          kept = false;
        }
        if (!kept) this.hud.toast('Could not keep the descents choice in this browser');
        else {
          setAddress((params) => {
            params.set('start', String(Math.round(-z)));
            params.set('x', String(Math.round(x)));
          });
          location.reload();
        }
      }
    }
    // Dev: splash the camera's lens with everything that sticks to it (4), or clean it (Shift+4).
    if (this.devMode && this.input.consume('shift:Digit4')) {
      this.input.consume('Digit4');
      this.lensDirt.clear();
    }
    if (this.devMode && this.input.consume('Digit4')) this.lensDirt.splash();
    // Dev: open or close a coolant leak (7) or an oil leak (8) on the car.
    if (this.devMode) {
      if (this.input.consume('Digit7')) this.hud.toast(this.car.toggleLeak('coolant') ? 'Coolant leak: on' : 'Coolant leak: off');
      if (this.input.consume('Digit8')) this.hud.toast(this.car.toggleLeak('oil') ? 'Oil leak: on' : 'Oil leak: off');
    }
    // Dev: show the physics colliders near the car (0).
    if (this.devMode && this.input.consume('Digit0')) {
      const colliders = this.colliderView.toggle();
      this.keepDev({ colliders });
      this.hud.toast(colliders ? 'Colliders: shown' : 'Colliders: hidden');
    }
    // Dev: go to a distance downhill and across (J), asked for in a small form.
    if (this.devMode && this.input.consume('KeyJ')) {
      const { x, z } = this.car.position;
      this.hud.askWhere(Math.round(-z), Math.round(x), (start, across) => {
        this.placeCar(across, start);
        this.hud.toast(`start=${start} x=${across}`);
        // The address follows, so a reload starts there (see main.ts).
        setAddress((params) => {
          params.set('start', String(start));
          params.set('x', String(across));
        });
      });
    }
    // Dev: a rook flock in front of the car to drive into (G), or set off right away (Shift+G).
    if (this.devMode) {
      // Shift+G also presses G, so it goes first.
      const now = this.input.consume('shift:KeyG');
      const ahead = this.input.consume('KeyG');
      if (!this.paused && (now || ahead)) this.birds.devFlock(this.car, now);
    }
    this.input.endFrame();
    const slowTarget = this.slowMotion ? SLOW_SPEEDS[this.slowLevel] : 1;
    this.timeScale += (slowTarget - this.timeScale) * (1 - Math.exp(-SLOW_RAMP * dt));
    if (Math.abs(slowTarget - this.timeScale) < 0.002) this.timeScale = slowTarget;
    if (this.crashFor !== null) this.timeScale = Math.min(this.timeScale, this.crashTimeScale(this.crashFor));
    this.hud.setSlowMotion(this.slowMotion ? SLOW_LABELS[this.slowLevel] : null);
    this.audio.setTimeScale(this.timeScale);
    /** Game time this frame: slowed down in slow motion. */
    const gt = dt * this.timeScale;
    // The traces' clock stands still while paused, so a long look round doesn't push their records out.
    if (TRACING && !this.paused) this.traceDrivers(gt);

    if (this.paused) {
      this.pedals.follow(this.input.car());
      // Everything stands still except the camera, which runs on real time so the frozen
      // scene can be looked around. A right-drag, Shift+drag or Option+drag hands it to photo mode's free camera.
      if (!this.photoMode && !this.mapView && this.pointer.freeLook) this.setPhotoMode(true);
      if (this.mapView) this.updateMapView(dt);
      else if (this.photoMode) {
        const keys = this.input.car();
        this.holdTurning();
        this.photo.update(dt, keys.steer, keys.throttle - keys.brake, this.input.shift, this.car.model.root);
      } else {
        (this.cameraMode === 'orbit' ? this.orbit : this.heli).update(dt, this.car.model.root, this.car.velocity, true);
      }
      // A still picture isn't drawn again: the canvas keeps showing the last one.
      if (this.pauseStill(dt)) return;
      this.view.update(this.stage.camera, this.stage.viewDistance);
      this.stage.follow(this.car.position);
      // The clouds stand still, seen from where the camera is.
      this.clouds.update(0, this.car.position, this.stage.camera.position, this.overcastAmount());
      this.stage.setSunBehind(this.clouds.sunBehind, this.clouds.heavy);
      // The camera moves round the frozen smoke: the snow in front of it changes.
      this.snowfall.smokeAt(this.nearestSmoke());
      // And round the cars: a car or dune comes between it and a headlamp (on real time, as the camera).
      this.seeGlares(dt, this.allCars);
      // Nothing moves, so this only rebuilds chunks marked stale (e.g. by switching the inspection view).
      this.terrain.update(this.streamCenters(), STREAM_BUDGET);
      this.sight.update(dt, this.stage.camera, this.car.model.root, !this.photoMode && !this.mapView);
      this.stage.expose(dt, this.groundHeight);
      this.updateCarLabels(dt);
      this.compass.update(dt, this.stage.camera, this.racers());
      this.section?.update(this.stage.camera);
      this.stage.render();
      this.section?.restore(this.stage.camera);
      return;
    }

    frameTimes.part('AI driving');
    const controls = new Map<Car, CarInput>();
    // In dev mode the autopilot is for testing how the AI drives: it races (no cairn hunting), as
    // the lined-up cars do.
    this.ai.racing = this.devMode;
    const own = this.autopilot ? this.drive(this.ai, this.car, gt) : this.pedals.apply(dt, this.input.car(), this.car.forwardSpeed, this.car.velocity.length());
    // The AI drives with traction control and ABS (see Car.tractionControl, Car.abs); the player as they've set them.
    this.car.tractionControl = this.autopilot || this.settings.tractionControl;
    this.car.engineHeld = engineLab;
    this.car.abs = this.autopilot || this.settings.abs;
    // Lined up (dev, see lineUp): every car holds still on the line until the player's throttle. With
    // the handbrake on, that only revs the engine (see Car.neutral).
    if (this.traffic.holding && own.throttle > 0 && !own.handbrake) {
      this.traffic.go();
      this.race?.start();
    }
    this.splits.update(gt, -this.car.position.z, own.handbrake ? 0 : own.throttle);
    controls.set(this.car, this.traffic.holding ? { ...own, brake: 1, holdStill: true } : own);
    for (const a of this.traffic.cars) {
      controls.set(a.car, this.traffic.holding ? HOLD_STILL : this.drive(a.driver, a.car, gt));
      // A car in its way: it leans on the horn.
      if (!this.traffic.holding && a.driver.blocked) this.audio.blocked(a.car);
    }

    this.keepCalm();

    frameTimes.part('physics');
    const cars = this.allCars;
    // Slow motion feeds physics less time: it still steps at PHYSICS_STEP (damage and the rest
    // are tuned per step), just less often, and everything is drawn interpolated between steps.
    this.hitHard = this.hitJolt = 0;
    this.accumulator = Math.min(this.accumulator + gt, PHYSICS_STEP * MAX_STEPS_PER_FRAME);
    while (this.accumulator >= PHYSICS_STEP) {
      for (const car of cars) car.step(PHYSICS_STEP, controls.get(car)!);
      const bodies = cars.map((car) => car.body);
      this.cacti.beforeStep(bodies);
      this.deadTrees.beforeStep(bodies);
      this.bendingTrees.beforeStep(cars, PHYSICS_STEP);
      const before = this.car.body.linvel();
      this.stepVelocity.set(before.x, before.y, before.z);
      this.world.step(this.events, HULL_HOOKS);
      this.events.drainContactForceEvents((e) => {
        // A boulder knocked loose, a cactus broken, a dead tree snapped or a living one given way
        // takes its share of the hit (see Boulders, CactusBreaks, DeadTreeBreaks, BendingTrees).
        const force = this.bendingTrees.contact(e, this.deadTrees.contact(e, this.cacti.contact(e, this.boulders.contact(e))));
        for (const car of cars) car.handleContactForce(e.collider1(), e.collider2(), force);
      });
      for (const car of cars) car.afterStep();
      if (TRACING) this.traceSteps();
      this.boulders.afterStep();
      this.cacti.afterStep();
      this.deadTrees.afterStep();
      this.bendingTrees.afterStep();
      this.debris.afterStep();
      this.accumulator -= PHYSICS_STEP;
      this.simulated += PHYSICS_STEP;
    }

    this.checkPhysicsSanity(cars);

    const alpha = this.accumulator / PHYSICS_STEP;
    // The sanity check can remove cars, so take a fresh list: touching a removed car's
    // physics body is a fatal Rapier panic.
    for (const car of this.allCars) car.syncVisual(alpha, gt);
    const pos = this.car.position;
    this.terrain.update(this.streamCenters(), STREAM_BUDGET);
    frameTimes.part('cameras');
    // While driving, a right-drag, Shift+drag or Option+drag hands the camera to photo mode at once,
    // following the car (paused, the same drag starts it free, see above).
    if (!this.photoMode && !this.mapView && this.pointer.freeLook) {
      this.setPhotoMode(true);
      this.photo.setLock('follow', this.car.model.root);
      this.hud.setPhotoLock('follow');
    }
    this.foreseeCrash();
    if (this.tumbled(gt) && this.crashCamMayStart()) this.beginCrashCam(this.car.position, null, 'TUMBLING');
    if (this.photoMode) {
      // While the action runs, the keys drive the car as usual; the photo camera takes the mouse.
      this.holdTurning();
      this.photo.update(dt, 0, 0, false, this.car.model.root);
    } else if (this.mapView) {
      this.updateMapView(dt);
    } else if (this.crashFor !== null) {
      this.crashFor += dt;
      this.crashCam.update(dt, this.car.position, this.car.velocity);
      if (this.crashHit === null) this.awaitCrash(gt);
      // Still turning over: it stays on till the car's done (up to CRASH_CAM.longest).
      else if (!this.crashMissed && this.crashFor < CRASH_CAM.longest && this.tumbling()) this.crashTumbled = this.crashFor;
      const ends = this.crashSpeedsUp();
      if (ends !== null && this.crashFor >= ends + CRASH_CAM.ramp) this.endCrashCam();
    } else {
      this.sinceCrash += dt;
      const camera = this.cameraMode === 'orbit' ? this.orbit : this.heli;
      camera.update(dt, this.car.model.root, this.car.velocity, false, this.timeScale);
    }
    this.view.update(this.stage.camera, this.stage.viewDistance);
    // The map's camera is no camera on the scene: no lens.
    this.lensDirt.visible = !this.mapView && this.settings.lensDirt;
    this.lensDirt.downhill = this.field.biome.distance(pos.z);
    this.lensDirt.update(gt);
    frameTimes.part('loose things and weather');
    this.debris.update(gt, pos, this.view, alpha);
    this.cacti.update(gt);
    this.deadTrees.update(gt);
    this.terrain.poles.update(gt, this.world, this.allCars.map((car) => car.body));
    this.clods.update(gt);
    this.birds.update(gt, this.stage.camera.position, pos, this.allCars);
    this.litter.update(gt, this.stage.camera.position, this.allCars);
    this.bendingTrees.update();
    this.treeSway.update(gt, this.allCars, this.stage.camera.position);
    this.snowClock += gt;
    this.sandstorm.update(gt, -this.car.position.z, this.drynessAt);
    this.clouds.update(gt, pos, this.stage.camera.position, this.overcastAmount());
    this.stage.setSunBehind(this.clouds.sunBehind, this.clouds.heavy);
    const wind = this.windNow();
    this.snowfall.update(gt, this.stage.camera.position, this.snowAmount(), wind);
    this.snowfall.smokeAt(this.nearestSmoke());
    this.grit.update(gt, this.stage.camera.position, this.sandstorm.level, wind);
    this.grit.smokeAt(this.nearestSmoke());
    const storm = this.sandstorm;
    this.stormWall.update(gt, this.stage.camera.position, storm.wallFrom, storm.wallDistance, storm.wallFade);
    updateSandStreamers(gt, storm.level, storm.way, wind);
    this.lightning.update(gt, storm.active ? storm.haze : 0, storm.active ? this.stormWall.shows : 0, this.stormWall.along);
    // Dust devils in the desert, none once a sandstorm's gloom is about.
    this.devils.update(gt, this.stage.camera, THREE.MathUtils.smoothstep(this.dryness, 0.9, 1) * (1 - THREE.MathUtils.smoothstep(storm.tint, 0.02, 0.15)), this.stage.renderer.getDrawingBufferSize(this.bufferSize).y / 2);
    this.stormWall.setGlow(this.lightning.wall);
    // A new strike to the ground: which kind (see STRIKES); a dev one as asked.
    let missed = false;
    if (this.lightning.near.strike !== this.nearRolled) {
      this.nearRolled = this.lightning.near.strike;
      const roll = Math.random();
      const kind = this.devStrike ?? (roll < STRIKES.far ? 'far' : roll < STRIKES.far + STRIKES.miss ? 'miss' : 'near');
      if (kind === 'far' || kind === 'meets') this.farStrike(kind === 'meets' || Math.random() < FAR_STRIKE.meets);
      if (kind === 'miss') missed = this.nearMiss();
    }
    this.devStrike = undefined;
    const hit = this.nearStrike.update(this.lightning.near, this.stage.camera);
    if (hit) {
      this.juice.strike(hit, missed ? this.car.position : undefined);
      this.strikeFire.start(hit, this.nearStrike.channel, this.aimedMeet);
      if (missed) {
        this.orbit.addTrauma(NEAR_MISS.shake);
        this.orbit.kick(NEAR_MISS.kick);
      }
    }
    this.aimedMeet = undefined;
    if (this.lightning.flash.count !== this.heardFlash) {
      this.heardFlash = this.lightning.flash.count;
      this.thunder(hit);
    }
    this.stage.setFlash(this.lightning.inside);
    frameTimes.time('traffic', () => this.traffic.update(gt, pos, this.view));
    this.stage.follow(pos);
    this.updateWarmth(dt);
    this.ai.debug = this.autopilot && this.showAiDebug ? (this.ai.debug ?? emptyAiDebug()) : null;
    this.aiDebug.update(this.ai.debug, this.ai.woodsPath, this.car.model.root, this.stage.camera, this.mapView);
    this.colliderView.update(this.world, pos, this.car.drawnLag(_lag));
    frameTimes.part('smoke, dust and sparks');
    // Traffic may have despawned cars just now; again use a fresh list.
    const live = this.allCars;
    this.juice.snowfall = this.snowAmount();
    this.juice.sandstorm = this.sandstorm.level;
    this.juice.stormWind.copy(this.sandstorm.wind());
    smokeWind.copy(this.sandstorm.wind()).multiplyScalar(this.sandstorm.level);
    smokeBody.update(gt, smokeWind);
    smokeBody.focus.copy(this.car.position);
    this.juice.stormDust = this.sandstorm.tint;
    this.juice.stormShade = this.stage.sunShade;
    this.juice.sunshine = this.stage.sunShining;
    this.juice.stormHaze = this.sandstorm.haze;
    this.aimHeadlights(this.sandstorm.haze);
    this.seeGlares(dt, live);
    this.juice.update(gt, live, this.stage.renderer.getDrawingBufferSize(this.bufferSize).y / 2);
    this.strikeFire.update(gt, this.stage.camera.position, this.stage.renderer.getDrawingBufferSize(this.bufferSize).y / 2);
    this.stormSparks.update(gt, this.stage.camera, storm.active ? storm.haze : 0, this.stage.renderer.getDrawingBufferSize(this.bufferSize).y / 2);
    frameTimes.part('sound');
    this.audio.setHorn(this.input.horn && !this.paused);
    this.audio.update(gt, this.stage.camera, live);
    frameTimes.part('HUD');
    this.hud.update(this.car, this.autopilot, this.pedals.dragging);
    this.hud.followGround(this.warmth);
    this.hud.setController(this.input.controller.name !== null);
    this.updateCarLabels(dt);
    const racers = this.racers();
    if (this.race) this.timeRace(gt, racers);
    // The race order only in a race (free riding, it's just noise), or in dev mode.
    this.positions.update(racers, this.race, !!this.race || this.devMode);
    this.compass.update(dt, this.stage.camera, racers);
    if (this.devMode) this.hud.setWhere(this.describeWhere(), this.splits.text);
    frameTimes.part('other');
    // The first frame compiles what a crash first shows (glass shards, cracked panes, smashed
    // lenses, light wires, and the sun's flare as the camera swings round) and works out what the
    // car's first crash needs (see Car.warmCrash), so it doesn't stall on them.
    if (!this.warmedUp) {
      this.debris.warmUp();
      this.car.warmCrash();
      const lenses = [...Object.values(this.car.model.smashedLens), ...this.car.model.lights.flatMap((l) => (l.smashed ? [l.smashed] : []))];
      this.stage.warmUp([...crashWarmUpObjects(), ...smashedLensWarmUp(lenses, this.car.model.lampGlows[0].lens)]);
      this.warmedUp = true;
      this.announceDescents();
    }
    this.sight.update(dt, this.stage.camera, this.car.model.root, !this.photoMode && !this.mapView);
    this.stage.expose(dt, this.groundHeight);
    this.section?.update(this.stage.camera);
    this.stage.render();
    this.section?.restore(this.stage.camera);
  }

  /**
   * Dev: where the car is, as the URL params that spawn there (?start= metres downhill, ?x= across),
   * with the biome and, where trees grow, whether it's an open or wooded stretch or a great forest
   * (in the desert, which descents and look are on instead).
   */
  /** Dev: moves the traces' clock on, and gives every AI driver without a trace one (see AiTrace). */
  private traceDrivers(gt: number): void {
    this.traceClock.t += gt;
    if (!this.ai.trace) this.ai.trace = new AiTrace(this.traceClock);
    for (const { driver } of this.traffic.cars) if (!driver.trace) driver.trace = new AiTrace(this.traceClock);
  }

  /** Dev: hands each traced car's state after this physics step to its trace (see AiTrace.afterStep). */
  private traceSteps(): void {
    // This step's game time: the frame's, less what's still to step.
    const t = this.traceClock.t - this.accumulator + PHYSICS_STEP;
    this.ai.trace?.afterStep(this.car.stepSample(), t);
    for (const { driver, car } of this.traffic.cars) driver.trace?.afterStep(car.stepSample(), t);
  }

  /**
   * Dev: saves the AI cars' traces (the last TRACE.keep s) and the latest hitches (see FrameTimes) as JSON through the dev server, to
   * ai-logs/ in the project (see vite.config.ts), with where it happened and the address to start
   * there again.
   */
  private async saveAiLog(): Promise<void> {
    const { x, z } = this.car.position;
    const log = {
      saved: new Date().toISOString(),
      address: location.search,
      sky: SKY_SEED,
      where: this.describeWhere(),
      player: { x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, autopilot: this.autopilot },
      gameTime: Math.round(this.traceClock.t * 100) / 100,
      keep: TRACE.keep,
      crashCam: this.crashNotes,
      frames: frameTimes.report(),
      cars: [
        { name: 'your car (autopilot)', records: this.ai.trace?.records ?? [] },
        ...this.traffic.cars.map((a) => ({ name: a.name ?? a.paint, records: a.driver.trace?.records ?? [] })),
      ],
    };
    try {
      const response = await fetch('/__ai-log', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(log) });
      if (!response.ok) throw new Error(`${response.status}`);
      const { file } = (await response.json()) as { file: string };
      const hitches = frameTimes.hitches.length;
      this.hud.toast(`Log saved: ${file} (${hitches} ${hitches === 1 ? 'hitch' : 'hitches'})`);
    } catch (error) {
      console.error('Saving the AI log failed', error);
      this.hud.toast('Could not save the AI log: only the dev server (npm run dev) can');
    }
  }

  /** Dev: after O reloaded the game with other descents (see DESCENT_SWITCHED), says which. */
  private announceDescents(): void {
    let switched: string | null = null;
    try {
      switched = sessionStorage.getItem(DESCENT_SWITCHED);
      sessionStorage.removeItem(DESCENT_SWITCHED);
    } catch {
      return;
    }
    if (switched) this.hud.toast(`DESERT DESCENTS: ${switched.toUpperCase()}`);
  }

  private describeWhere(): string {
    const { x, z } = this.car.position;
    const biome = this.field.biome;
    const name = [...BIOMES].reverse().find((b) => b.from <= biome.distance(z))?.name ?? BIOMES[0].name;
    const where = `start=${Math.round(-z)} x=${Math.round(x)} · ${name}`;
    // In the desert: which descents (O) and which look (K) are on, to compare them.
    if (biome.treesLeft(z) <= 0) return `${where} · ${storedDescentStyle()} descents · ${this.desertLook === 'reference' ? 'golden' : 'previous'} look`;
    const woods = biome.greatForest(x, z) > 0.5 ? 'great forest' : biome.woodedStretch(x, z) > 0.5 ? 'wooded' : 'open';
    // In the snow: how it lies under the car (see Biome.snowPack).
    const pack = this.field.snowPack(x, z);
    const snow = pack ? ` · ${SNOW_KIND_NAMES[dominantSnow(pack)]}, ${Math.round(pack.depth * 100)} cm, soft ${pack.softness.toFixed(2)}` : '';
    return `${where} · ${woods}${snow}`;
  }

  /** How far the camera is from the nearest car smoke (m), or null with none (see Snowfall.smokeAt). */
  private nearestSmoke(): number | null {
    let best: number | null = null;
    for (const car of this.allCars) {
      const d = car.smokeFrom(this.stage.camera.position);
      if (d !== null && (best === null || d < best)) best = d;
    }
    return best;
  }

  /** How hard it snows now, where the camera is (see WEATHER). */
  private snowAmount(): number {
    if (SNOW_FIXED !== null) return SNOW_FIXED;
    return WEATHER.strength * this.field.biome.snowing(this.stage.camera.position.z);
  }

  /** How overcast the snowfall makes it where the camera is (0..1): less than it snows in the last light flurries (see Biome.overcast). */
  private overcastAmount(): number {
    if (SNOW_FIXED !== null) return SNOW_FIXED;
    return WEATHER.strength * this.field.biome.overcast(this.stage.camera.position.z);
  }

  /**
   * Makes this frame's strike to the ground one far off (see FAR_STRIKE), lighting things up only
   * as a flash far off does. If it `meets` the car, upwind of it, so the storm's wind brings its
   * sparks to it (see StrikeFire.meetPoint); else ahead.
   */
  private farStrike(meets: boolean): void {
    const F = FAR_STRIKE;
    const storm = this.sandstorm;
    const distance = between(F.distance);
    const at = new THREE.Vector3();
    if (meets) {
      this.aimedMeet = this.strikeFire.meetPoint(this.car.position, this.car.velocity, distance, (s, out) => storm.meanWind(s, out).multiplyScalar(storm.level), at);
    } else {
      const way = this.stage.camera.getWorldDirection(_strikeWay).setY(0);
      // Looking straight down (the heli camera can): downhill instead.
      if (way.lengthSq() < 1e-6) way.set(0, 0, -1);
      way.normalize().applyAxisAngle(THREE.Object3D.DEFAULT_UP, (Math.random() * 2 - 1) * F.bearing);
      at.copy(this.stage.camera.position).addScaledVector(way, distance);
    }
    this.nearStrike.aim = at;
    this.lightning.farOff();
  }

  /**
   * Makes this frame's strike to the ground a near miss (see NEAR_MISS): placed right by the car,
   * whiting everything out. True if it is (not with no car's way to see it from).
   */
  private nearMiss(): boolean {
    const M = NEAR_MISS;
    const way = _strikeWay.subVectors(this.car.position, this.stage.camera.position).setY(0);
    if (way.lengthSq() < 1e-6) return false;
    way.normalize().applyAxisAngle(THREE.Object3D.DEFAULT_UP, (Math.random() < 0.5 ? -1 : 1) * between(M.angle));
    this.nearStrike.aim = this.car.position.clone().addScaledVector(way, between(M.distance));
    this.lightning.closeCall();
    return true;
  }

  /** The wind now: slowly turning (see WEATHER). */
  /**
   * The thunder of the storm's latest flash (see THUNDER_FROM): from its channel's nearest and
   * furthest points from the camera, its way, and its strokes. `hit`: where a strike close by met
   * the ground, if it was one.
   */
  private thunder(hit: THREE.Vector3 | null): void {
    const T = THUNDER_FROM;
    const f = this.lightning.flash;
    const eye = this.stage.camera.position;
    const between = ([lo, hi]: readonly [number, number]) => lo + Math.random() * (hi - lo);
    const strength = THREE.MathUtils.clamp(f.bright, 0, 1);
    if (f.kind === 'near' && hit) {
      // Its foot first (a crack), then up its channel to the cloud, and on through the cloud.
      const near = Math.hypot(hit.x - eye.x, hit.z - eye.z);
      const far = Math.hypot(near, this.nearStrike.top) + between(T.inCloud);
      _thunderWay.set(hit.x - eye.x, 0, hit.z - eye.z).normalize();
      this.audio.thunder({ near, far, strength: 1, strokes: f.strokes, strokeReach: this.nearStrike.top }, _thunderWay);
      return;
    }
    const storm = this.sandstorm;
    if (f.kind === 'wall' && storm.wallDistance !== null) {
      // Its patches in the wall: the nearest and furthest, up in the dust.
      const right = _thunderRight.set(storm.wallFrom.z, 0, -storm.wallFrom.x);
      let near = Infinity;
      let far = 0;
      let across = 0;
      for (const p of this.lightning.wall.patches) {
        const aside = p.along - this.stormWall.along;
        const r = Math.hypot(storm.wallDistance, aside, p.height);
        if (r < near) {
          near = r;
          across = aside;
        }
        far = Math.max(far, r);
      }
      _thunderWay.copy(storm.wallFrom).multiplyScalar(storm.wallDistance).addScaledVector(right, across).setY(0).normalize();
      this.audio.thunder({ near, far: far + between(T.inCloud) * 0.5, strength: strength * T.wall }, _thunderWay);
      return;
    }
    // In the dust all round: unseen, any way; the brighter, the nearer (so its thunder comes the
    // sooner and the louder, as with a real storm's).
    const nearness = THREE.MathUtils.clamp((f.bright - T.bright[0]) / (T.bright[1] - T.bright[0]), 0, 1);
    const near = THREE.MathUtils.lerp(T.inside[1], T.inside[0], nearness) * (0.85 + 0.3 * Math.random());
    const angle = Math.random() * Math.PI * 2;
    _thunderWay.set(Math.cos(angle), 0, Math.sin(angle));
    this.audio.thunder({ near, far: near + between(T.inCloud), strength }, _thunderWay);
  }

  private windNow(): THREE.Vector3 {
    const W = WEATHER.storm;
    const t = this.snowClock;
    const a = t / 47;
    const breeze = _breeze.set(Math.cos(a), 0, Math.sin(a * 0.7)).multiplyScalar(WEATHER.wind);
    const d = this.field.biome.distance(this.stage.camera.position.z);
    const storm = 1 - THREE.MathUtils.smoothstep(d, W.hold, W.calm);
    const wave = (i: number, phase: number) => Math.sin((t / W.periods[i]) * 2 * Math.PI + phase);
    const gust = 1 + W.gust * (0.5 * wave(0, 0) + 0.3 * wave(1, 1.3) + 0.2 * wave(2, 2.1));
    // Across the slope (+x), a little downhill, wandering.
    const heading = SNOW_WIND_HEADING + W.veer * Math.sin(t / 23);
    const gale = _gale.set(Math.cos(heading), 0, -Math.sin(heading)).multiplyScalar(W.speed * gust);
    this.wind.copy(breeze).lerp(gale, storm);
    // A sandstorm's wind over it (see Sandstorm).
    if (this.sandstorm.level > 0) this.wind.lerp(this.sandstorm.wind(), this.sandstorm.level);
    this.audio.setWind(this.wind.length());
    return this.wind;
  }

  /**
   * Eases the sky and fog toward the warmth and dryness of the biome the car is in (so Shift+B doesn't jump it),
   * overcast with the snowfall (and the sound hushed by it).
   */
  private updateWarmth(dt: number): void {
    // Snow falls from cloud: the sky is overcast, and sound muffled as hard as it snows.
    this.stage.setOvercast(this.overcastAmount());
    this.audio.setSnow(this.snowAmount());
    const target = this.field.biome.warmth(this.car.position.z);
    this.warmth += (target - this.warmth) * (1 - Math.exp(-WARMTH_EASE * dt));
    if (Math.abs(target - this.warmth) < 0.002) this.warmth = target;
    const dry = this.field.biome.dryness(this.car.position.z);
    this.dryness += (dry - this.dryness) * (1 - Math.exp(-WARMTH_EASE * dt));
    if (Math.abs(dry - this.dryness) < 0.002) this.dryness = dry;
    this.stage.setDryness(this.dryness);
    this.stage.setDust(this.sandstorm.haze, this.sandstorm.tint);
    this.stage.setWarmth(this.warmth);
  }

  /** Puts the player's settings (see Settings) into effect. */
  private applySettings(): void {
    const s = this.settings;
    this.orbit.shakeScale = SHAKE_SCALE[s.shake];
    if (!s.lensDirt) this.lensDirt.clear();
    this.hud.setSpeedUnit(s.speedUnit);
    this.audio.setVolume(s.volume);
    this.audio.setLegacyEngine(s.engine === 'legacy');
  }

  /**
   * The crash cam: time slows right down and the crash camera watches from beside the crash,
   * letterboxed, until time speeds back up and it cuts back. It starts a moment before a crash it
   * sees coming (see foreseeCrash), so the car is seen going in, else at a hit hard enough (see
   * CRASH_CAM, and CRASH_LANDING for coming down wrong) as it comes, or once the car is tumbling (see
   * tumbled). Pausing, a reset, a new car, photo mode, the map or another camera ends it early.
   *
   * A hit on a car (see CarEvents.impact): on the player's, the crash a foreseen crash cam waits
   * for, or one hard enough to start it.
   */
  private crashed(car: Car, at: THREE.Vector3, severity: number, surface: ContactSurface): void {
    if (car !== this.car) return;
    this.hitHard = Math.max(this.hitHard, severity);
    this.hitJolt = Math.max(this.hitJolt, this.jolt());
    // On the ground: a hard hit, or a lesser one coming down on its roof, a side or its nose.
    const wrong = surface === 'ground' && severity >= CRASH_LANDING.severity && this.hitJolt >= CRASH_LANDING.jolt && this.upOffGround(car) < CRASH_LANDING.upright;
    const hard = wrong || (severity >= (surface === 'ground' ? CRASH_CAM.groundSeverity : CRASH_CAM.severity) && this.hitJolt >= CRASH_CAM.jolt);
    // A foreseen crash comes as a hit on what it saw coming: not a bump on the ground on the way, nor
    // a landing on its wheels after all, unless a hard one.
    this.crashCamHit(at, surface !== 'ground' || hard, hard, wrong ? 'LANDED WRONG' : `${hard ? 'HARD HIT' : 'HIT'} (${severity.toFixed(1)})`);
  }

  /**
   * Something on a car broken (glass cracked or shattered, a panel knocked loose or torn off, a
   * wheel off): on the player's, by a hit hard enough (see CRASH_CAM.breaking), a crash. Not by a
   * lighter one, which only finishes off what earlier hits wore down.
   */
  private broke(car: Car): void {
    if (car === this.car && this.hitHard >= CRASH_CAM.breaking && this.hitJolt >= CRASH_CAM.jolt) this.crashCamHit(car.position, true, true, `HIT BROKE SOMETHING (${this.hitHard.toFixed(1)})`);
  }

  /**
   * How much the player's car as a whole has changed speed in the physics step under way (m/s): a
   * hit's severity is how hard it is where it lands, which a spinning car's corner clipping a tree
   * makes high, though the car itself goes on much as before (see CRASH_CAM.jolt).
   */
  private jolt(): number {
    const v = this.car.body.linvel();
    return Math.hypot(v.x - this.stepVelocity.x, v.y - this.stepVelocity.y, v.z - this.stepVelocity.z);
  }

  /**
   * A hit on the player's car at `at`, for the crash cam: `comes` whether it's the foreseen crash
   * coming, if one is (even once given up on, late: slowed right down again from here), and `hard`
   * whether it's one to start the crash cam.
   */
  private crashCamHit(at: THREE.Vector3, comes: boolean, hard: boolean, why: string): void {
    if (this.crashFor !== null) {
      if (this.crashHit === null || this.crashMissed) this.noteCrash(comes ? 'came' : 'passed over', why);
      if ((this.crashHit === null || this.crashMissed) && comes) {
        this.crashHit = this.crashFor;
        this.crashMissed = false;
      }
      return;
    }
    if (hard && this.crashCamMayStart()) this.beginCrashCam(at, null, why);
  }

  /** Whether the crash cam may start now: on in the settings, while driving, a while after the last. */
  private crashCamMayStart(): boolean {
    return this.settings.crashCam && !this.paused && !this.photoMode && !this.mapView && this.crashFor === null && this.sinceCrash >= CRASH_CAM.rest;
  }

  /**
   * Starts the crash cam for a crash at `at`: one that has happened (`within` null), or one foreseen
   * `within` s of game time ahead, which it waits for (see CRASH_AHEAD.late).
   */
  private beginCrashCam(at: THREE.Vector3, within: number | null, why: string): void {
    // Dev: why it started.
    if (this.devMode) this.hud.toast(`CRASH CAM: ${why}`);
    this.noteCrash(within === null ? 'started' : 'foreseen', why, within);
    this.crashFor = 0;
    this.crashTumbled = -Infinity;
    this.crashWaited = 0;
    this.crashMissed = false;
    this.crashHit = within === null ? 0 : null;
    this.crashWait = (within ?? 0) + CRASH_AHEAD.late;
    const car = this.car;
    this.crashCam.begin(at, car.velocity, new THREE.Vector3(0, 0, -1).applyQuaternion(car.model.root.quaternion));
    // Another camera, a clean lens.
    this.lensDirt.clear();
    this.hud.setCrashCam(true);
  }

  /**
   * Looks ahead for a crash (see CRASH_AHEAD) and starts the crash cam for it: a tree, boulder or tor
   * across the car's way (young trees bend out of it), or another car closing on it, hit fast enough
   * within a moment from now; or, in the air, coming down wrong (see foreseeLanding). The way ahead
   * isn't looked along while the car is high in the air, where its way on the map isn't where it goes.
   */
  private foreseeCrash(): void {
    if (!this.crashCamMayStart()) return;
    const ahead = this.crashAhead(CRASH_AHEAD.speed, CRASH_AHEAD.within);
    if (ahead !== null) this.beginCrashCam(_crashAt, ahead, this.crashWhy);
  }

  /**
   * The crash coming (see foreseeCrash) at `minSpeed` m/s or faster within `within` s of game time:
   * how soon, with where in _crashAt; or null if none is.
   */
  private crashAhead(minSpeed: number, within: number): number | null {
    const A = CRASH_AHEAD;
    const car = this.car;
    const p = car.position;
    const landing = this.foreseeLanding(within);
    if (landing !== null) {
      this.crashWhy = 'BAD LANDING AHEAD';
      return landing;
    }
    if (p.y - this.field.heightUnder(p) > A.airborne) return null;
    const v = _crashVel.copy(car.velocity).setY(0);
    const speed = v.length();
    let soonest = Infinity;
    if (speed >= minSpeed) {
      // From its nose on: d m on from it is d / speed s away.
      const reach = speed * within;
      for (let d = 0; d <= reach; d += A.step) {
        const ahead = (A.nose + d) / speed;
        // In the air it may pass over a rock: how high its middle is by then.
        const y = car.groundedWheels > 0 ? -Infinity : p.y + (car.velocity.y - 0.5 * GRAVITY * ahead) * ahead;
        const what = this.crashObstacle(p.x + v.x * ahead, p.z + v.z * ahead, y);
        if (what !== null) {
          soonest = d / speed;
          this.crashWhy = what;
          break;
        }
      }
    }
    // Other cars: where the two come closest, going on as they are, and whether the bodies overlap
    // there, along and across the car's way (as if the other lay the same way).
    _crashFwd.set(0, 0, -1).applyQuaternion(car.model.root.quaternion).setY(0).normalize();
    for (const other of this.allCars) {
      if (other === car) continue;
      const rx = other.position.x - p.x;
      const rz = other.position.z - p.z;
      const wx = other.velocity.x - v.x;
      const wz = other.velocity.z - v.z;
      const closing = Math.hypot(wx, wz);
      if (closing < minSpeed) continue;
      const t = -(rx * wx + rz * wz) / (closing * closing);
      if (t <= 0 || t > within || t >= soonest) continue;
      const atX = rx + wx * t;
      const atZ = rz + wz * t;
      const along = Math.abs(atX * _crashFwd.x + atZ * _crashFwd.z);
      const across = Math.abs(atX * _crashFwd.z - atZ * _crashFwd.x);
      if (along < A.carLength && across < A.carWidth) {
        soonest = t;
        this.crashWhy = 'CAR AHEAD';
      }
    }
    if (soonest === Infinity) return null;
    _crashAt.copy(p).addScaledVector(v, soonest + A.nose / Math.max(speed, 1));
    return soonest;
  }

  /**
   * What a car's nose at (x, z) would crash into (see CRASH_AHEAD.halfWidth): a tree (not a young
   * one, which bends out of the way) or a boulder standing tall enough to stop it, not one it'd
   * bump over (see CRASH_AHEAD.rockHeight) or, its middle at height `y`, fly over; null if neither. Not a cairn, which goes over.
   */
  private crashObstacle(x: number, z: number, y: number): 'TREE AHEAD' | 'ROCK AHEAD' | 'BRIDGE AHEAD' | null {
    const A = CRASH_AHEAD;
    if (this.trees.blocking(x, z, A.halfWidth, isYoung)) return 'TREE AHEAD';
    // A bridge's stonework, for a car on the ground beneath it: not one about to drive onto it.
    if (y === -Infinity && this.field.roads.level(x, z) - this.car.position.y > A.bridgeOver && this.bridges.blocking(x, z, A.halfWidth)) return 'BRIDGE AHEAD';
    const rock = this.rocks.blocking(x, z, A.halfWidth);
    if (!rock) return null;
    const top = rock.y + UNIT_HEIGHT * rock.sy;
    return top >= y && top - this.field.height(rock.x, rock.z) >= A.rockHeight ? 'ROCK AHEAD' : null;
  }

  /**
   * Waiting for a foreseen crash, `gt` s of game time on: while it's still coming (looked for again,
   * at a slower speed and further ahead, as braking puts it off), up to CRASH_AHEAD.longest, it
   * waits on. One that hasn't come CRASH_AHEAD.late after it last looked due (swerved round, or it
   * gave way) was a near miss: time speeds back up now.
   */
  private awaitCrash(gt: number): void {
    const A = CRASH_AHEAD;
    this.crashWaited += gt;
    const still = this.crashWaited < A.longest ? this.crashAhead(A.keepSpeed, A.keepWithin) : null;
    if (still !== null) this.crashWait = still + A.late;
    else this.crashWait -= gt;
    if (this.crashWait > 0) return;
    this.crashHit = this.crashFor! - CRASH_CAM.hold;
    this.crashMissed = true;
    if (this.devMode) this.hud.toast('CRASH CAM: NEAR MISS');
    this.noteCrash('near miss', this.crashWhy);
  }

  /** Dev: notes what the crash cam did and why, with how the car was, for the AI log (see saveAiLog); `within` s ahead, if foreseen. */
  private noteCrash(event: CrashNote['event'], why: string, within: number | null = null): void {
    if (!this.devMode) return;
    const p = this.car.position;
    const v = this.car.velocity;
    const t = this.traceClock.t;
    const into = -v.dot(this.field.normalUnder(p, _crashGround));
    const note: CrashNote = {
      t: r2(t),
      event,
      why,
      within: within === null ? null : r2(within),
      x: r2(p.x),
      z: r2(p.z),
      speed: r2(v.length()),
      into: r2(into),
      height: r2(p.y - this.field.heightUnder(p)),
      up: r2(this.upOffGround(this.car)),
      jolt: r2(this.hitJolt),
    };
    this.crashNotes.push(note);
    while (this.crashNotes[0].t < t - TRACE.keep) this.crashNotes.shift();
  }

  /**
   * How far `car`'s up points along the ground's under it, as its body lies now: 1 the right way up
   * on it (a slope's tilt is the right way to land on the slope), 0 on its side, −1 on its roof.
   */
  private upOffGround(car: Car): number {
    const r = car.body.rotation();
    _crashUp.set(0, 1, 0).applyQuaternion(_crashTurn.set(r.x, r.y, r.z, r.w));
    return _crashUp.dot(this.field.normalUnder(car.position, _crashGround));
  }

  /**
   * In the air: whether the car comes down wrong (see CRASH_LANDING) within `within` s of game time,
   * going on as it is (falling, and turning as it spins). When it does, the game time until it
   * does, and where in _crashAt; else null.
   */
  private foreseeLanding(within: number): number | null {
    const L = CRASH_LANDING;
    const car = this.car;
    const p = car.position;
    if (car.groundedWheels > 0 || p.y - this.field.heightUnder(p) < L.air || this.upOffGround(car) > L.tilted) return null;
    const v = car.velocity;
    for (let t = L.step; t <= within; t += L.step) {
      const x = p.x + v.x * t;
      const z = p.z + v.z * t;
      const y = p.y + v.y * t - 0.5 * GRAVITY * t * t;
      _crashAt.set(x, y, z);
      if (y - this.field.heightUnder(_crashAt) > L.touch) continue;
      const n = this.field.normalUnder(_crashAt, _crashGround);
      if (-(v.x * n.x + (v.y - GRAVITY * t) * n.y + v.z * n.z) < L.speed) return null;
      const r = car.body.rotation();
      const w = car.body.angvel();
      const spin = Math.hypot(w.x, w.y, w.z);
      _crashUp.set(0, 1, 0).applyQuaternion(_crashTurn.set(r.x, r.y, r.z, r.w));
      if (spin > 0) _crashUp.applyAxisAngle(_crashAxis.set(w.x, w.y, w.z).divideScalar(spin), spin * t);
      if (_crashUp.dot(n) > L.upright) return null;
      _crashAt.set(x, y, z);
      return t;
    }
    return null;
  }

  /** How fast time runs `t` s (real) into the crash cam: slow until the crash and a while after, then back up to normal (see CRASH_CAM). */
  private crashTimeScale(t: number): number {
    const C = CRASH_CAM;
    const up = this.crashSpeedsUp();
    if (up === null || t < up) return this.crashSlow(t);
    return THREE.MathUtils.lerp(this.crashSlow(up), 1, THREE.MathUtils.smoothstep(t, up, up + C.ramp));
  }

  /**
   * How slow time runs `t` s (real) into the crash cam before it speeds back up: right down until
   * CRASH_CAM.hold after the crash, then, while the car's still tumbling, easing up toward
   * CRASH_CAM.tumbleScale, so a long tumble doesn't drag.
   */
  private crashSlow(t: number): number {
    const C = CRASH_CAM;
    if (this.crashHit === null) return C.timeScale;
    const held = this.crashHit + C.hold;
    return THREE.MathUtils.lerp(C.timeScale, C.tumbleScale, THREE.MathUtils.smoothstep(t, held, held + C.ease));
  }

  /**
   * When (in crashFor's time) the crash cam starts speeding back up: CRASH_CAM.hold after the
   * crash, or CRASH_CAM.afterTumble after the car last tumbled if that's later; null while a
   * foreseen crash is still coming.
   */
  private crashSpeedsUp(): number | null {
    if (this.crashHit === null) return null;
    return Math.max(this.crashHit + CRASH_CAM.hold, this.crashTumbled + CRASH_CAM.afterTumble);
  }

  /** Whether the player's car is turning over: rolling or flipping (see CRASH_CAM.tumble), not just spinning flat. */
  private tumbling(): boolean {
    return this.turningOver() >= CRASH_CAM.tumble;
  }

  /** How fast the player's car turns over (rad/s): its turning about the vertical left out. */
  private turningOver(): number {
    const w = this.car.body.angvel();
    return Math.hypot(w.x, w.z);
  }

  /** Follows the player's car turning over, `gt` s of game time on; true while it's in a real tumble (see CRASH_TUMBLE). */
  private tumbled(gt: number): boolean {
    const T = CRASH_TUMBLE;
    const t = this.tumble;
    const rate = this.turningOver();
    if (rate >= T.rate) {
      t.still = 0;
      t.turned += rate * gt;
      t.over ||= this.upOffGround(this.car) < 0;
      t.touched ||= this.car.scraping;
    } else if ((t.still += gt) > T.gap) {
      this.endTumble();
    }
    return t.turned >= T.turned && t.over && t.touched && this.car.velocity.length() >= T.speed;
  }

  private endTumble(): void {
    this.tumble.turned = 0;
    this.tumble.over = this.tumble.touched = false;
  }

  /** Cuts from the crash cam back to the camera before it, if it's on. */
  private endCrashCam(): void {
    if (this.crashFor === null) return;
    this.crashFor = null;
    this.sinceCrash = this.crashMissed ? CRASH_CAM.rest - CRASH_CAM.restMissed : 0;
    this.crashCam.end();
    (this.cameraMode === 'orbit' ? this.orbit : this.heli).reset();
    this.lensDirt.clear();
    this.hud.setCrashCam(false);
  }

  private togglePause(): void {
    this.endCrashCam();
    this.paused = !this.paused;
    // Each pause opens on the small first tab, to keep the scene in view.
    if (this.paused) {
      this.pauseMenu.setRun(this.biomeAt(-this.car.position.z), this.biomeAt(this.run.start));
      this.pauseMenu.open('pause');
    }
    this.stillFor = 0;
    this.hud.setPaused(this.paused);
    this.audio.setPaused(this.paused);
  }

  /**
   * Paused: whether the picture has gone still (see PAUSE_STILL), counting `dt` s more since
   * the camera last moved (position, turn or zoom) or input came.
   */
  private pauseStill(dt: number): boolean {
    const camera = this.stage.camera;
    const at = this.stillAt;
    // Moved by under about a tenth of a pixel counts as still: an easing camera creeps on for long.
    const S = PAUSE_STILL;
    const turned = 2 * Math.acos(Math.min(1, Math.abs(camera.quaternion.dot(at.quaternion))));
    // Zoom, not the whole projection: its near and far planes creep for a while (see GroundSection).
    const zoomed = Math.abs(camera.fov - at.fov) > S.zoom || camera.aspect !== at.aspect || camera.zoom !== at.zoom;
    const moved = camera.position.distanceTo(at.position) > S.move || turned > S.turn || zoomed;
    if (moved || this.stirred) {
      at.position.copy(camera.position);
      at.quaternion.copy(camera.quaternion);
      at.fov = camera.fov;
      at.aspect = camera.aspect;
      at.zoom = camera.zoom;
      this.stirred = false;
      this.stillFor = 0;
      return false;
    }
    this.stillFor += dt;
    return this.stillFor > PAUSE_STILL.after;
  }

  /**
   * Under the ground photo mode can't turn (see PhotoCamera.noTurning), and a drag there doesn't
   * mark a point to orbit. Goes by the last frame's look.
   */
  private holdTurning(): void {
    const underground = this.section?.underground ?? false;
    this.photo.noTurning = underground;
    this.pointer.orbitsCursor = !underground;
  }

  /**
   * Photo mode on: the free camera takes over from the view as it is, and the UI
   * hides. Off (C): the camera you had, its field of view and the UI come back. The game can run on
   * in photo mode (Esc, see tick).
   */
  private setPhotoMode(on: boolean): void {
    if (on === this.photoMode) return;
    this.endCrashCam();
    this.photoMode = on;
    this.hud.setPhotoMode(on);
    this.pointer.orbitsCursor = on;
    // Photo mode's camera is another camera, with a lens of its own; the one left keeps its dirt.
    if (!on) {
      this.photo.end();
      this.lensDirt.bringBack();
      return;
    }
    this.lensDirt.putAway();
    this.photo.begin();
    this.hud.setPhotoLock(this.photo.lock);
  }

  /**
   * Dev mode on, or off and the game back as it plays: no inspection, map or silenced engines. The
   * address gains or loses ?dev, so a reload keeps it (see DEV_FROM_URL).
   */
  private setDevMode(on: boolean): void {
    this.devMode = on;
    setAddress((params) => (on ? params.set('dev', '') : params.delete('dev')));
    this.hud.setDevMode(on);
    this.hud.toast(on ? 'DEV MODE ON' : 'DEV MODE OFF');
    if (on) return;
    if (this.mapOverlay) this.toggleMapOverlay();
    this.setMapView(false);
    this.inspectMode = null;
    this.terrain.inspect = null;
    this.hud.setInspect(null);
    this.engineLab.close();
    this.audio.setEnginesOff(false);
    this.audio.setEagerHonks(false);
    if (this.devKept.colliders) this.colliderView.toggle();
    this.keepDev(DEV_DEFAULTS);
  }

  /** Dev: a setting changed, kept in the browser so a reload comes back with it (see DEV_STORE). */
  private keepDev(change: Partial<DevSettings>): void {
    this.devKept = { ...this.devKept, ...change };
    localStorage.setItem(DEV_STORE, JSON.stringify(this.devKept));
    this.markDevCard();
  }

  /** Dev: lights up the dev card's rows for what's on now. */
  private markDevCard(): void {
    const { enginesOff, eagerHonks, colliders, grid } = this.devKept;
    this.hud.setDevActive({ enginesOff, eagerHonks, colliders, grid, inspect: this.inspectMode !== null, mapView: this.mapView, mapOverlay: this.mapOverlay !== null });
  }

  /** Dev: the settings as they were left last time (see DEV_STORE). */
  private restoreDev(): void {
    const kept = this.devKept;
    this.audio.setEnginesOff(kept.enginesOff);
    this.audio.setEagerHonks(kept.eagerHonks);
    if (kept.colliders) this.colliderView.toggle();
    this.inspectMode = kept.inspect;
    this.terrain.inspect = kept.inspect;
    this.hud.setInspect(kept.inspect && INSPECT_LEGENDS[kept.inspect]);
    this.markDevCard();
  }

  /** Dev: the camera straight above the car, in clear air (see MapCamera), or back to the camera before. */
  private setMapView(on: boolean): void {
    if (on === this.mapView) return;
    this.endCrashCam();
    this.mapView = on;
    this.stage.setHaze(!on);
    if (on) this.map.begin();
    else {
      this.map.end();
      this.roadMarks.hide();
      (this.cameraMode === 'orbit' ? this.orbit : this.heli).reset();
    }
    this.markDevCard();
  }

  private updateMapView(dt: number): void {
    this.map.update(dt, this.car.position);
    this.roadMarks.update(this.car.position, this.map.above);
  }

  /** Dev: opens the 2D map round where the view is (the map view's middle, or the car), or closes it. */
  private toggleMapOverlay(): void {
    if (this.mapOverlay) {
      this.mapOverlay.dispose();
      this.mapOverlay = null;
      // The legend goes back to the world's inspection view.
      this.hud.setInspect(this.inspectMode && INSPECT_LEGENDS[this.inspectMode]);
      this.markDevCard();
      return;
    }
    const at = this.mapView ? this.map.centre : this.car.position;
    // It starts in the world's inspection view; I and Shift+I then change only the map's.
    this.mapOverlay = new MapOverlay(this.field, this.trees, this.rocks, { x: at.x, z: at.z }, this.inspectMode);
    this.markDevCard();
  }

  /** Where the terrain is kept loaded: round the player's car, and less round the traffic. */
  private streamCenters(): StreamCenter[] {
    return [
      { position: this.car.position, radius: LOAD_RADIUS },
      ...this.traffic.cars.map((a) => ({ position: a.car.position, radius: AI_STREAM_RADIUS })),
    ];
  }

  /**
   * Dev: off → each inspection view in turn → off, forward (1) or back (−1): the 2D map's while it's
   * open, else the world's.
   */
  private cycleInspect(way: 1 | -1): void {
    const current = this.mapOverlay ? this.mapOverlay.mode : this.inspectMode;
    // Off sits between the last view and the first, as index −1.
    const at = current === null ? -1 : INSPECT_MODES.indexOf(current);
    const n = INSPECT_MODES.length + 1;
    const i = ((at + 1 + way + n) % n) - 1;
    const mode = i < 0 ? null : INSPECT_MODES[i];
    if (this.mapOverlay) this.mapOverlay.mode = mode;
    else {
      this.inspectMode = mode;
      this.terrain.inspect = mode;
      this.keepDev({ inspect: mode });
    }
    this.hud.setInspect(mode && INSPECT_LEGENDS[mode]);
  }

  private cycleCamera(): void {
    // During the crash cam, C cuts back to the camera it left, and only that.
    if (this.crashFor !== null) return this.endCrashCam();
    // From the map view, C goes back to the camera before it.
    if (this.mapView) return this.setMapView(false);
    this.cameraMode = CAMERA_MODES[(CAMERA_MODES.indexOf(this.cameraMode) + 1) % CAMERA_MODES.length];
    (this.cameraMode === 'orbit' ? this.orbit : this.heli).reset();
    // Another camera, a clean lens.
    this.lensDirt.clear();
  }

  /** P toggles the autopilot; Shift+P toggles its debug view (switching the autopilot on if needed). */
  private toggleAutopilot(withDebug: boolean): void {
    this.pedals.release();
    if (withDebug) {
      this.showAiDebug = !this.autopilot || !this.showAiDebug;
      this.autopilot = true;
    } else {
      this.autopilot = !this.autopilot;
      this.showAiDebug = false;
    }
  }

  /**
   * Catches a car whose simulation blew up (non-finite or absurd speed) before its
   * garbage position reaches terrain, AI or audio code. AI cars are removed; the
   * player's car is reported on screen.
   */
  private checkPhysicsSanity(cars: readonly Car[]): void {
    for (const car of cars) {
      const v = car.body.linvel();
      const t = car.body.translation();
      const speed = Math.hypot(v.x, v.y, v.z);
      if (speed < SANE_SPEED && Number.isFinite(t.x + t.y + t.z)) {
        if (car === this.car) this.lastSafe.set(t.x, t.y, t.z);
        continue;
      }
      console.error('Car physics blew up', { player: car === this.car, position: { ...t }, velocity: { ...v } });
      if (car !== this.car) this.traffic.remove(car);
      else throw new Error(`Your car's physics blew up (speed ${speed.toFixed(0)} m/s). Press N for a new car.`);
    }
  }

  private drive(driver: AiDriver, car: Car, dt: number): CarInput {
    const others = this.allCars.filter((c) => c !== car);
    const decision = driver.update(dt, car, others);
    if (decision.reset) this.resetCar(car, decision.resetTo);
    // The autopilot's wreck is replaced next frame, as N would; a racing car's too (see Traffic.renew).
    if (decision.newCar && car === this.car) this.autopilotWantsCar = true;
    else if (decision.newCar) this.traffic.renew(car);
    return decision.input;
  }

  /**
   * B: the next biome starts. From just beyond the fog ahead, the biome progression jumps to where
   * the next biome begins (from the last, back to the top), ramped in so it unfolds as you drive
   * into it. The ground's shape doesn't change; chunks already built out there get rebuilt.
   */
  private startNextBiome(): void {
    const biome = this.field.biome;
    const here = -this.car.body.translation().z;
    const from = here + BIOME_JUMP.ahead;
    // Where the progression ends up past the ramp (earlier jumps included), and what comes next.
    const reached = biome.distance(-(from + BIOME_JUMP.ramp));
    const next = BIOMES.find((b) => b.from > reached + 50) ?? BIOMES[0];
    biome.shift(from, next.from - reached, BIOME_JUMP.ramp);
    this.terrain.fieldChanged({ type: 'shift', from, amount: next.from - reached, ramp: BIOME_JUMP.ramp });
    this.trees.invalidate();
    this.field.landmarks.invalidate();
    this.rocks.invalidate();
    this.terrain.refreshBeyond(-from);
    this.hud.toast(`${next.name} ahead`);
  }

  /**
   * Shift+B: puts the car at the start of the next biome (from the last, back to the top), facing
   * downhill and keeping its damage, with the terrain there built first. The start is the first
   * spot downhill whose biome distance has reached it, so jumps made with B count.
   */
  private jumpToNextBiome(): void {
    const biome = this.field.biome;
    const t = this.car.body.translation();
    const here = -t.z;
    const next = BIOMES.find((b) => b.from > biome.distance(t.z) + 50) ?? BIOMES[0];
    let target = 0;
    if (next.from > 0) {
      target = here + (next.from - biome.distance(t.z));
      for (let d = here; d < here + BIOME_JUMP.searchRange; d += 10) {
        if (biome.distance(-d) >= next.from) {
          target = d;
          break;
        }
      }
    }
    this.placeCar(t.x, target);
    this.hud.toast(next.name);
  }

  /**
   * Puts the car `start` m downhill from the top and `x` m across, upright and facing downhill,
   * keeping its damage, with the terrain there built first. A sandstorm goes on
   * round it only a short way off in the desert (see Sandstorm.carPut).
   */
  private placeCar(x: number, start: number): void {
    this.carPut();
    this.sandstorm.carPut(Math.hypot(x - this.car.position.x, start + this.car.position.z), this.drynessAt(start) === 1);
    const to = new THREE.Vector3(x, this.terrain.surfaceHeight(x, -start), -start);
    this.terrain.update([{ position: to, radius: LOAD_RADIUS }], INITIAL_CHUNKS, true);
    this.car.resetUpright(this.field, { x: to.x, z: to.z, yaw: 0 });
    this.splits.setStart(start);
    this.lastSafe.copy(to);
    this.clouds.settle();
    (this.cameraMode === 'orbit' ? this.orbit : this.heli).reset();
  }

  /**
   * Puts a car back on its wheels where it can drive on: clear of a trunk or boulder, not facing a
   * wall (the nearest such spot, facing the most open way, see clearPose), otherwise at `fallback`
   * or where it is. The player's car reset again soon where the last reset put it (see
   * RESET_AGAIN) goes further each time: that spot didn't get it out.
   */
  private resetCar(car: Car, fallback?: Pose): void {
    if (car === this.car) {
      this.endCrashCam();
      this.carPut();
    }
    const p = car.position;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(car.model.root.quaternion);
    const yaw = Math.atan2(-fwd.x, -fwd.z);
    const R = RESET_AGAIN;
    const last = this.lastReset;
    const again = car === this.car && last !== null && this.lastTime / 1000 - last.at < R.within && Math.hypot(p.x - last.x, p.z - last.z) < R.near;
    const from = again ? Math.min(last.from + R.further, R.most) : 0;
    // On a bridge: in the middle of it, or past its end when that didn't help.
    const onBridge = !Number.isNaN(this.field.deckUnder(p));
    const to = onBridge ? this.field.roads.deckPose(p.x, p.z, again ? 6 + from : null) : (clearPose(this.obstacles, this.groundHeight, p.x, p.z, yaw, from) ?? fallback);
    car.resetUpright(this.field, to);
    if (car === this.car) this.lastReset = { x: to?.x ?? p.x, z: to?.z ?? p.z, at: this.lastTime / 1000, from };
  }

  /** A race from here: the AI cars in a line across the slope beside the player's car, set upright facing downhill where it is (see Traffic.lineUp). */
  private lineUp(): void {
    this.carPut();
    const { x, z } = this.car.position;
    this.car.resetUpright(this.field, { x, z, yaw: 0 });
    this.splits.setStart(-z);
    this.run = { start: -z, x };
    this.traffic.lineUp(x, z, raceField());
    this.setRace(new Race(-z), x);
  }

  /** Puts `race` on (its finish line across the slope, centred on `x`), or none. */
  private setRace(race: Race | null, x = 0): void {
    this.finishLine?.dispose();
    this.race = race;
    this.finishLine = race && new FinishLine(this.stage.scene, x, race.finish, (px, pz) => this.terrain.surfaceHeight(px, pz));
    this.calmStart = race !== null;
  }

  /** Ends a race's calm start once it's had its time or the field has spread out (see RACE.calm), and tells the horns. */
  private keepCalm(): void {
    if (this.calmStart) {
      const cars = this.allCars;
      const spread = cars.every((a, i) => cars.every((b, j) => j <= i || a.position.distanceTo(b.position) > RACE.calmSpread));
      if (!this.race || (this.race.clock ?? 0) > RACE.calm || spread) this.calmStart = false;
    }
    this.audio.setCalm(this.calmStart);
  }

  /** Moves the race's clock on, and tells the player their place and time as they finish. */
  private timeRace(gt: number, racers: readonly Racer[]): void {
    const race = this.race!;
    const player = racers.find((r) => r.player)!;
    const was = race.finishTime(player.name);
    race.update(gt, racers);
    const time = race.finishTime(player.name);
    if (was !== null || time === null) return;
    const place = racers.filter((r) => (race.finishTime(r.name) ?? Infinity) < time).length + 1;
    this.hud.toast(`FINISHED ${ordinal(place)} · ${clock(time)}`);
  }

  /** Opens the hood by hand, with the car all but stopped (in dev mode at any speed), or shuts it. */
  private toggleHood(): void {
    const { hood } = this.car;
    if (hood === 'gone') this.hud.toast('THE HOOD IS GONE');
    else if (hood === 'closed' && !this.devMode && this.car.velocity.length() > HOOD_OPENS_BELOW) this.hud.toast('STOP TO OPEN THE HOOD');
    else this.car.toggleHood();
  }

  /**
   * The headlights in a sandstorm, as thick as the dust in the air (0..1): their beams and glare on
   * every car (they show only where dust catches their light), and the player's lighting the grit
   * blowing through them and the ground ahead (see HEADLIGHT_POOL, headlightGround: in the clear
   * air before the storm's wall the day is still too bright for them to show on the sand).
   */
  private aimHeadlights(dust: number): void {
    const H = HEADLIGHT_POOL;
    headBeamStrength.value = dust;
    // Each beam fades out above the ground under it (see fitBeamGround).
    if (dust > 0) for (const car of this.allCars) for (const beam of car.headBeams) if (beam.parent?.visible) fitBeamGround(beam, this.groundHeight);
    const beams = dust > 0 ? this.car.shiningBeams(_shining) : 0;
    this.grit.lightBeams(_shining.slice(0, beams), HEAD_BEAM_SHAPE, dust);
    lightGround(_shining.slice(0, beams), dust);
    const lit = dust > 0 && this.car.headlightAim(_beamFrom, _beamTo, H.ahead, H.drop, H.lift, H.back);
    this.headlightPool.intensity = lit ? H.intensity * dust : 0;
    if (!lit) return;
    this.headlightPool.position.copy(_beamFrom);
    this.headlightPool.target.position.copy(_beamTo);
  }

  /**
   * How much of each car's headlamps the camera sees, for their glare (see Car.glareSeen): none
   * behind another car's body or behind the ground (sampled at GLARE_SIGHT.steps points along the
   * line, `margin` m under it counting), easing there at GLARE_SIGHT.rate (1/s) so a glare doesn't
   * blink as an edge passes. Feel values.
   */
  private seeGlares(dt: number, cars: readonly Car[]): void {
    if (headBeamStrength.value <= 0) return;
    const S = GLARE_SIGHT;
    const eye = this.stage.camera.position;
    const ease = 1 - Math.exp(-S.rate * dt);
    for (const car of cars) {
      if (!car.headlampsAt(_lamps)) continue;
      let seen = 1;
      for (let i = 1; i < S.steps && seen > 0; i++) {
        _sight.lerpVectors(eye, _lamps, i / S.steps);
        if (_sight.y < this.field.height(_sight.x, _sight.z) - S.margin) seen = 0;
      }
      for (const other of cars) if (seen > 0 && other !== car && other.blocks(eye, _lamps)) seen = 0;
      car.glareSeen.value += (seen - car.glareSeen.value) * ease;
    }
  }

  /** Which biome it is `down` m downhill (its index in BIOMES), jumps made with B counted. */
  private biomeAt(down: number): number {
    const reached = this.field.biome.distance(-down);
    return Math.max(0, BIOMES.filter((b) => b.from <= reached).length - 1);
  }

  /** Where the biome at `index` in BIOMES begins (m downhill): the first spot from the top that has reached it, so jumps made with B count. */
  private biomeStart(index: number): number {
    const { from } = BIOMES[index];
    for (let d = 0; d < BIOME_JUMP.searchRange; d += 10) if (this.field.biome.distance(-d) >= from) return d;
    return from;
  }

  /**
   * A new run, from `start` m downhill and `x` m across: a new car there (clear of trees and rocks),
   * facing downhill, the traffic gone and the air clear; racing, the race is lined up again there. What earlier
   * runs did to the mountain stays.
   */
  private newRun(run: { start: number; x: number }): void {
    this.endCrashCam();
    this.carPut();
    this.run = run;
    const z = -run.start;
    const to = clearPose(this.obstacles, this.groundHeight, run.x, z, 0) ?? { x: run.x, z, yaw: 0 };
    const at = new THREE.Vector3(to.x, this.field.height(to.x, to.z) + 1.5, to.z);
    this.terrain.update([{ position: at, radius: LOAD_RADIUS }], INITIAL_CHUNKS, true);
    const racing = this.traffic.racing;
    this.traffic.clear();
    this.setRace(null);
    this.car.dispose();
    this.car = this.newCar(at, to.yaw, ENGINE_TUNES.bigCam);
    this.car.hangFreshener();
    this.lastSafe.copy(at);
    this.lastReset = null;
    this.autopilotWantsCar = false;
    this.sinceCrash = Infinity;
    this.sandstorm.clear();
    // The sky at once as it is there: a new start, not a drive into it.
    this.warmth = this.field.biome.warmth(at.z);
    this.dryness = this.field.biome.dryness(at.z);
    this.clouds.settle();
    this.lensDirt.clear();
    this.splits.setStart(run.start);
    (this.cameraMode === 'orbit' ? this.orbit : this.heli).reset();
    if (racing || (this.devMode && this.devKept.grid)) this.lineUp();
    this.hud.toast(racing ? 'RACE: GO WHEN YOU’RE READY' : BIOMES[this.biomeAt(run.start)].name);
  }

  /** The player's car is put somewhere afresh: the handbrake off, and no tumble under way. */
  private carPut(): void {
    this.pedals.release();
    this.endTumble();
  }

  private replaceCar(): void {
    this.endCrashCam();
    this.carPut();
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.car.model.root.quaternion);
    const to = newCarPose(this.field, this.obstacles, this.lastSafe, Math.atan2(-fwd.x, -fwd.z));
    this.car.dispose();
    this.car = this.newCar(new THREE.Vector3(to.x, to.y + 2, to.z), to.yaw, ENGINE_TUNES.bigCam);
    this.car.hangFreshener();
  }
}

/** 1ST, 2ND, 3RD, 4TH … (up to 20TH, all a race has). */
function ordinal(n: number): string {
  return `${n}${n === 1 ? 'ST' : n === 2 ? 'ND' : n === 3 ? 'RD' : 'TH'}`;
}


/** Forwards every car event to several listeners (sound, visual effects, birds, litter), each taking the ones it handles. */
function fanOut(...targets: Partial<CarEvents>[]): CarEvents {
  return {
    impact: (...args) => targets.forEach((t) => t.impact?.(...args)),
    glass: (...args) => targets.forEach((t) => t.glass?.(...args)),
    clank: (...args) => targets.forEach((t) => t.clank?.(...args)),
    land: (...args) => targets.forEach((t) => t.land?.(...args)),
    bump: (...args) => targets.forEach((t) => t.bump?.(...args)),
    hood: (...args) => targets.forEach((t) => t.hood?.(...args)),
    afterfire: (...args) => targets.forEach((t) => t.afterfire?.(...args)),
  };
}

/**
 * Dev mode's settings that stay on until switched off: silenced engines (E), AI cars that always
 * honk (Shift+E), the collider view (0), the terrain inspection view (I), starting with the AI
 * cars lined up beside you (Shift+N). Kept in the browser under DEV_STORE, so a reload in dev mode
 * comes back with them; leaving dev mode clears them.
 */
interface DevSettings {
  enginesOff: boolean;
  eagerHonks: boolean;
  colliders: boolean;
  inspect: InspectMode | null;
  grid: boolean;
}
const DEV_DEFAULTS: DevSettings = { enginesOff: false, eagerHonks: false, colliders: false, inspect: null, grid: false };

/** What a lined-up car does while it waits for the player's throttle. */
const HOLD_STILL: CarInput = { throttle: 0, brake: 1, steer: 0, handbrake: false, holdStill: true };
const DEV_STORE = 'bouncy.dev';

/** Dev mode's settings as kept last time, or all off when nothing is kept (see DevSettings). */
function storedDev(): DevSettings {
  const kept = localStorage.getItem(DEV_STORE);
  if (!kept) return { ...DEV_DEFAULTS };
  const parsed = JSON.parse(kept) as Partial<DevSettings>;
  return {
    ...DEV_DEFAULTS,
    ...parsed,
    // A view kept by name may be gone from a later build.
    inspect: INSPECT_MODES.find((mode) => mode === parsed.inspect) ?? null,
  };
}

/** Where the choice of the desert's descents is kept in the browser (see DESCENT_STYLES). */
const DESCENT_STORE = 'bouncy.descents';

/**
 * Set as O reloads the game with other descents, for the game it reloads into to say which (see
 * announceDescents); only for this tab, and gone once said.
 */
const DESCENT_SWITCHED = 'bouncy.descents.switched';

/** The desert's descents chosen last time: the default unless another was picked (or nothing is kept). */
function storedDescentStyle(): DescentStyle {
  try {
    const kept = localStorage.getItem(DESCENT_STORE);
    return DESCENT_CHOICES.find((c) => c === kept) ?? DEFAULT_DESCENT_STYLE;
  } catch {
    return DEFAULT_DESCENT_STYLE;
  }
}

/** Changes the address's query with `change`, in place (no new history entry, no reload). */
function setAddress(change: (params: URLSearchParams) => void): void {
  const url = new URL(location.href);
  change(url.searchParams);
  // URLSearchParams writes a bare ?dev as ?dev=; keep it as typed.
  history.replaceState(null, '', url.href.replace(/([?&]dev)=(?=&|$)/, '$1'));
}
