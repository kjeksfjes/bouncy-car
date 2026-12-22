import * as THREE from 'three';
import type { Car, CarEvents, ContactSurface, TyreState } from '../vehicle/car';
import { caw, wingFlutter } from './birdSounds';
import { cactusBreak, cactusKnock, cactusLand, type CactusLanding } from './cactus';
import { deadWoodKnock, deadWoodLand, deadWoodSnap, type DeadWoodLanding } from './deadWood';
import { glassBreak, prepareGlass } from './glass';
import { holdHorn, honk, hornTones, type HeldHorn, type Honk, type HonkPattern, type Press } from './horn';
import { THUNDER, echoShare, thunderBuffer, thunderEcho, type Strike } from './thunder';
import { ENGINE_TUNES, type EngineTune, type EngineTuneName } from './engineTunes';
import { ENGINE_PROCESSOR, loadEngineWorklet } from './engineWorklet';
import { IDLE_RPM, SHIFT_RPM, gearRpm } from '../vehicle/engineRevs';
import { loadNoiseWorklet, noiseNode } from './noiseWorklet';
import { DragChain, GrindChain, SCRAPE, blendDrag, blendGrind, scrapeGrains, surfaceProfile, type GrindSound } from './scrape';
import { Squeal, TYRE_ROLL, TYRE_SLIDE, loadLoudness, slideWildness, wilder } from './tyres';

/** Mix levels. Everything is synthesised; these are by-ear starting points. */
/** The slow-motion low-pass: wide open at normal speed, and the lowest it closes down to (Hz). */
const SLOW_OPEN = 20000;
/**
 * Heavy snow hushes the world: snow in the air and on the ground soaks up sound, so what's further
 * off fades and dulls quickly while what's close stays much the same. At full snowfall: sounds
 * fade with distance by `rolloff` (the panners' roll-off, in place of PANNER's) and dull with it,
 * closing to e^(−distance / `dullOver`) of the full range (a car 50 m off loses everything above
 * ≈3 kHz); the whole mix dips by `dip` dB, and its treble above `shelf` Hz by `cut` dB more (the
 * game's sound is mostly low, so this is only a touch). It eases in over `ease` s. All by how hard
 * it snows.
 */
/**
 * The storm's wind (the weather's, not the car's own rush of air): noise in two channels, left and
 * right, for width. Each a broad `roar` (band-pass, Q) and a narrow `howl`, rising with the wind
 * (Hz at rest plus per m/s), the howl drifting on its own slow wobble. Heard from `from` m/s,
 * full at `full` m/s; it follows the gusts over `ease` s.
 */
const STORM = {
  from: 3,
  full: 14,
  roar: { at: 260, perSpeed: 30, q: 0.6, level: 1 },
  howl: { at: 360, perSpeed: 22, q: 9, level: 0.35, wobble: 0.12 },
  ease: 0.25,
};

const SNOW_HUSH = { rolloff: 3.5, dullOver: 25, dip: -2.5, shelf: 2000, cut: -5, ease: 0.5 };
const SLOW_FLOOR = 300;

const MIX = {
  master: 0.7,
  /** The storm's wind at full strength (see STORM). */
  storm: 0.32,
  engine: 0.5,
  /** AI engines sit well under the player's own (a share of `engine`). */
  aiEngine: 0.25,
  tyres: 0.3,
  scrape: 0.35,
  wind: 0.35,
  crunch: 1,
  /** How far engine and wind dip under a full-strength hit (0..1). */
  duck: 0.6,
  glass: 0.6,
  clank: 0.5,
  thud: 0.8,
  /** Rocks: knocked loose, clacking on each other, landing. */
  rock: 0.7,
  /** Cacti: knocked, breaking, their pieces landing (see cactus.ts). */
  cactus: 0.8,
  /** Dead trees: knocked and snapping (see deadWood.ts). Loud enough to come through the car's own crash (by ear: at the cacti's level they were lost under it). */
  deadWood: 1.6,
  /** Rooks: a group's wingbeats lifting off, and their caws. */
  wings: 0.3,
  caw: 0.38,
  /** Thunder (it falls off with distance on its own: see THUNDER). */
  thunder: 1.8,
  /** An AI car's horn as it passes (see HONKS). */
  horn: 1,
  /** The player's own horn, while H is held. */
  ownHorn: 0.8,
};

/**
 * AI cars honk as they pass the player or each other (see horn.ts). A car about to pass (coming within `within`
 * m at its closest, now under `near` m off) honks with `chance`, at most once every `gap` s, a
 * pattern picked by the weights in `patterns`, timed by `lead` (s before it's closest): a
 * honk-honk right as it passes, a long blast or a honk-honk-hooonk starting earlier, so it sounds
 * out across the pass. When the player honks, each AI car within `answer.near` m may answer
 * (`answer.chance`, again `answer.gap` s after its last answer): once the player's horn has been quiet `answer.settle` s
 * (their honking done), after another `answer.delay` s, a pattern of its own, or with
 * `answer.mimic` the player's own presses back (the first `answer.presses`, none over
 * `answer.longest` s). AI cars answer each other's honks the same way (the `gap` apart), but
 * never an answer. An AI car in a bump with another car (their bodies knocking together, however
 * gently: see CarEvents.bump) leans on its horn with `bump.chance`: one of the angry honks in
 * `bump.honks` (each a list of presses, see Press) after `bump.delay` s, at most once every `bump.gap` s. One blocked by
 * another car (see AiDriver.blocked) keeps at it: one of those honks, then again `blocked.pause` s
 * after it ends, for as long as it's blocked. Pitch shifts with
 * the cars' motion toward or away from the listener (Doppler, the speed of sound `sound` m/s),
 * `doppler` × as strong as real (1: true to life), within `bend` either way.
 */
const HONKS = {
  within: 14,
  near: 60,
  chance: 1 / 3,
  gap: 8,
  patterns: { double: 0.4, long: 0.35, doubleLong: 0.25 } as Record<HonkPattern, number>,
  lead: { double: 0.35, long: 0.9, doubleLong: 0.6 } as Record<HonkPattern, number>,
  answer: { near: 45, chance: 0.8, gap: 2, mimic: 0.4, settle: 0.35, delay: [0.15, 0.7] as const, presses: 6, longest: 3 },
  bump: {
    chance: 0.7,
    gap: 4,
    delay: [0.15, 0.5] as const,
    // A jab and a long blast; one long lean; a burst of jabs; two long blasts; three jabs and a long one.
    honks: [
      [[0, 0.3], [0.42, 2.2]],
      [[0, 3]],
      [[0, 0.12], [0.2, 0.12], [0.4, 0.12], [0.6, 0.12], [0.8, 0.5]],
      [[0, 1.1], [1.3, 1.6]],
      [[0, 0.18], [0.28, 0.18], [0.56, 0.18], [0.86, 1.9]],
    ] as readonly (readonly Press[])[],
  },
  blocked: { pause: [1.5, 4] as const },
  sound: 343,
  doppler: 1,
  bend: [0.85, 1.18] as const,
};

/**
 * At most `voices` far thunders rolling at once (a storm's flashes come every few seconds; each
 * rolls on for several, a far one from long after its flash). A strike within `close` m always
 * sounds: its crack matters more than any far roll.
 */
const THUNDER_VOICES = { voices: 4, close: 300 };

/**
 * Rooks lifting off: one caw, plus one for every `cawPerBirds` birds, up to `cawsMax`, spread over the
 * first `cawSpread` s. At most `cawVoices` caws start within `cawWindow` s, so a big flock doesn't
 * pile up a choir. Their wings come from up to `wingSpots` of the birds, one per `birdsPerSpot`, each
 * carrying its share of the group. Every rook sound follows the bird it comes from as it flies, for
 * `follow` s (wings) or `call` s (a caw; longer than the caws, as they can start late).
 */
const ROOKS = { cawPerBirds: 4, cawsMax: 4, cawSpread: 1.2, cawVoices: 3, cawWindow: 0.6, wingSpots: 3, birdsPerSpot: 4, follow: 3.5, call: 1 };

/** At most this many rock clacks and thuds start within ROCK_WINDOW s: a collapsing heap would otherwise pile up voices. */
const ROCK_VOICES = 6;
/**
 * Stone on stone (see stoneStrike): an irregular, heavily damped body with no clear pitch. A burst
 * of noise `strike` s long rings `modes` broad resonances (Q within `q`), each at a random spot
 * from `from` Hz up to `spread` times that (spread evenly in octaves), so no two strikes share a
 * pitch; the higher ones quieter (∝ 1 / √f). `from` is for a stone `stoneSize` m in radius (∝ 1 /
 * size, within `pitch` of that). Under them, the stones' weight: a short knock of low-passed noise
 * at `knock.at` × `from`. Picked by ear (15.12.2026) over a single crack and a crack with rebounds:
 * fewer, narrower modes (Q 40–60) read as wood.
 */
const ROCK = {
  from: 700,
  stoneSize: 0.4,
  pitch: [0.6, 1.6],
  modes: 18,
  spread: 8,
  q: [6, 12],
  strike: 0.004,
  /** Make-up gain: a short burst through narrow-ish filters comes out quiet; this brings its peak up to the other one-shots'. */
  gain: 2.2,
  knock: { at: 0.93, level: 0.8, decay: 0.035 },
};
const ROCK_WINDOW = 0.1;

/** What a loose rock struck (see Boulders): another rock, the ground (earth) or sand. */
export type RockStrikes = 'stone' | 'ground' | 'sand';

/**
 * A rock landing in sand, by ear (the sand gives way: no ring, little low end, a dry hiss): its
 * loudness (a share of MIX.rock) from a light to a full hit; a short, soft thud low-passed at
 * `thud` Hz; the sand thrown, a hiss around `hiss` Hz; and `grains` (light .. full) tiny grain ticks
 * around `grain` Hz scattered over `spread` s.
 */
const SAND_HIT = {
  level: [0.15, 0.5] as const,
  thud: 260,
  thudLevel: 0.6,
  thudDecay: 0.04,
  hiss: 3200,
  hissLevel: 0.45,
  hissDecay: 0.09,
  grains: [2, 7] as const,
  grain: 5000,
  grainLevel: 0.25,
  spread: 0.06,
};

/**
 * The car landing in sand, by ear: the sand gives way, so its wheels' thunk is softer (× `thunk`,
 * without its pitched knock) under a long, muffled whumpf, noise low-passed at `whumpf` Hz,
 * `level` loud, lasting `decay[0]` s, `decay[1]` s longer for a full landing. A belly-flop into
 * sand whumpfs the same way. Weighed by the sand's share of the ground.
 */
const SAND_LANDING = { thunk: 0.45, whumpf: 240, level: 1.4, decay: [0.28, 0.15] as const };

/**
 * The engine's exhaust after the pulses (see engineWorklet.ts), the same for every tune (see
 * engineTunes.ts for the rest), by ear.
 */
const ENGINE = {
  /** The chest resonance (Hz): the low rumble. */
  chestAt: 80,
  /** The body (Hz, dB): weight in the range small speakers can still play. */
  bodyAt: 170,
  body: 6,
  /**
   * High revs lift the engine's notes out of the bass, so what's left below `at` (Hz) is raised by
   * up to `gain` dB to keep it heavy: from `from` of the shift point's revs, in full at `to`.
   */
  heft: { at: 220, gain: 7, from: 0.65, to: 1 },
};

/** How long (s) a dying engine sputters and winds down before it's silent. */
const STALL = 1.6;

/** Panners: full volume within `ref` metres, fading with distance. */
const PANNER: PannerOptions = {
  panningModel: 'equalpower',
  distanceModel: 'inverse',
  refDistance: 10,
  maxDistance: 250,
  rolloffFactor: 1.2,
};

/**
 * Landing speeds (m/s downward) mapped onto the thunk's strength: on this steep,
 * fast mountain ordinary jumps land at 10–20 m/s.
 */
const LANDING = { from: 3, full: 22 };

/** Minimum gap between crunches from the same car, so scraping contacts don't machine-gun. */
const CRUNCH_GAP = 0.09;

/** Engine, tyre and scrape loops for one car. */
class CarVoice {
  readonly panner: PannerNode;
  /** Dulls the car with distance while it snows (see SNOW_HUSH). */
  private readonly dull: BiquadFilterNode;
  private readonly engine: AudioWorkletNode;
  private readonly chest: BiquadFilterNode;
  private readonly growl: BiquadFilterNode;
  private readonly rasp: BiquadFilterNode;
  /** Keeps the bass up as the revs climb (see ENGINE.heft). */
  private readonly heft: BiquadFilterNode;
  private readonly drive: GainNode;
  /** Holds the saturation off centre (see EngineTune.bias). */
  private readonly bias: ConstantSourceNode;
  private readonly muffler: BiquadFilterNode[];
  private readonly engineGain: GainNode;
  /** Tyres rolling and sliding, by the ground under them (see tyres.ts). */
  private readonly tyreRoll: GrindChain;
  private readonly tyreSlide: DragChain;
  private readonly squeal: Squeal;
  /** Body scraping: hard surfaces (rock, trees, cars) and soft ground (grass, snow, dirt). */
  private readonly grind: GrindChain;
  private readonly drag: DragChain;
  private rpm = IDLE_RPM;
  /** When a dying engine stops sputtering (context time); 0 while it runs or once it's stopped. */
  private stallUntil = 0;
  private wasAlive = true;
  lastCrunch = 0;
  /** Its horn's tones (see hornTones), the honk sounding now, and when it may honk next. */
  private readonly horn: number[];
  honk: Honk | null = null;
  nextHonk = 0;
  /** When it may next honk at being bumped (context time: see HONKS.bump). */
  nextBump = 0;
  /** Its horn while held down (the player's: see hold). */
  private held: HeldHorn | null = null;
  /** What its next honk will be (picked ahead, so it waits for the right moment: see HONKS). */
  nextPattern: HonkPattern = pickHonk();
  /**
   * Its answer to the player's horn, if it's going to: in kind (`mimic`) or not, and once the
   * player's honking is done, when (context time) and with what.
   */
  answer: { mimic: boolean; at: number | null; pattern: HonkPattern | readonly Press[]; fresh: boolean } | null = null;
  /** When it may next answer the player's horn (context time: see HONKS.answer.gap). */
  nextAnswer = 0;

  constructor(
    private readonly ctx: AudioContext,
    out: AudioNode,
    private readonly noise: AudioBuffer,
    profile: AudioBuffer,
    private readonly level: number,
    own: boolean,
    private tune: EngineTune,
  ) {
    this.horn = hornTones(own);
    this.panner = new PannerNode(ctx, PANNER);
    this.dull = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: SLOW_OPEN, Q: 0.5 });
    this.panner.connect(this.dull).connect(out);

    // Engine: combustion pulses (worklet) → exhaust resonances → soft saturation → muffler.
    this.engine = new AudioWorkletNode(ctx, ENGINE_PROCESSOR, { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { tune: tune.pulses } });
    const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    this.engine.connect(split);
    this.chest = new BiquadFilterNode(ctx, { type: 'peaking', frequency: ENGINE.chestAt, Q: 0.9, gain: tune.chest });
    this.growl = new BiquadFilterNode(ctx, { type: 'peaking', frequency: tune.growlAt, Q: 0.8, gain: 0 });
    this.rasp = new BiquadFilterNode(ctx, { type: 'peaking', frequency: tune.raspAt, Q: 1.2, gain: 0 });
    this.heft = new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: ENGINE.heft.at, gain: 0 });
    this.drive = new GainNode(ctx, { gain: tune.drive });
    this.bias = new ConstantSourceNode(ctx, { offset: tune.bias });
    const saturation = new WaveShaperNode(ctx, { curve: softClip(), oversample: '2x' });
    this.bias.connect(saturation);
    this.bias.start();
    // Two low-passes in a row (24 dB/octave): a big muffler takes the fizz off steeply. Web Audio's
    // low-pass Q is in dB; −3 dB is a flat (Butterworth) corner.
    this.muffler = [0, 1].map(() => new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 600, Q: -3 }));
    this.engineGain = new GainNode(ctx, { gain: 0 });
    split
      .connect(new BiquadFilterNode(ctx, { type: 'highpass', frequency: 30 }), 0)
      // Chest: the big, low exhaust resonance that makes a V8 rumble, and weight below it.
      .connect(this.chest)
      .connect(new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: 180, gain: 4 }))
      .connect(new BiquadFilterNode(ctx, { type: 'peaking', frequency: ENGINE.bodyAt, Q: 0.9, gain: ENGINE.body }))
      .connect(this.growl)
      .connect(this.rasp)
      .connect(this.drive)
      .connect(saturation)
      .connect(this.muffler[0])
      .connect(this.muffler[1])
      // Takes out the constant push the bias leaves behind.
      .connect(new BiquadFilterNode(ctx, { type: 'highpass', frequency: 25 }))
      .connect(this.heft)
      .connect(this.engineGain)
      .connect(this.panner);
    // A failing engine's rod knock: mechanical, heard through the block rather than the exhaust.
    split
      .connect(new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 1800, Q: 2 }), 1)
      .connect(new GainNode(ctx, { gain: 3 }))
      .connect(this.engineGain);

    this.tyreRoll = new GrindChain(ctx, profile, noise, this.panner);
    this.tyreSlide = new DragChain(ctx, noise, this.panner);
    this.squeal = new Squeal(ctx, noise, this.panner);
    this.grind = new GrindChain(ctx, profile, noise, this.panner);
    this.drag = new DragChain(ctx, noise, this.panner);
  }

  /** Another engine sound, from now on (see ENGINE_TUNES); what throttle and revs move follows in update. */
  setTune(tune: EngineTune): void {
    const now = this.ctx.currentTime;
    this.tune = tune;
    this.engine.port.postMessage({ tune: tune.pulses });
    this.chest.gain.setTargetAtTime(tune.chest, now, 0.05);
    this.growl.frequency.setTargetAtTime(tune.growlAt, now, 0.05);
    this.rasp.frequency.setTargetAtTime(tune.raspAt, now, 0.05);
    this.bias.offset.setTargetAtTime(tune.bias, now, 0.05);
  }

  /** Sounds its horn (see horn.ts), from where it is. */
  sound(pattern: HonkPattern | readonly Press[], level: number): void {
    this.honk = honk(this.ctx, this.panner, this.noise, this.horn, pattern, level);
  }

  /** Its horn held down, from where it is: sounding while `on`, `bend` its pitch (see HeldHorn). */
  hold(on: boolean, level: number, bend: number): void {
    if (on && !this.held) this.held = holdHorn(this.ctx, this.panner, this.noise, this.horn, level);
    else if (!on && this.held) {
      this.held.release();
      this.held = null;
    }
    this.held?.bend(bend, this.ctx.currentTime);
  }

  /** How the snow hushes it now: its panner's roll-off and its dulling cutoff (Hz; see SNOW_HUSH). */
  hush(rolloff: number, cutoff: number): void {
    this.panner.rolloffFactor = rolloff;
    this.dull.frequency.setTargetAtTime(cutoff, this.ctx.currentTime, 0.1);
  }

  /**
   * @param pitch slow motion lowers the engine (see AudioEngine.setTimeScale)
   * @param engineOn false silences the engine (the rest of the car is still heard)
   */
  update(dt: number, car: Car, pitch: number, engineOn: boolean): void {
    const now = this.ctx.currentTime;
    const p = car.position;
    this.panner.positionX.setTargetAtTime(p.x, now, 0.02);
    this.panner.positionY.setTargetAtTime(p.y, now, 0.02);
    this.panner.positionZ.setTargetAtTime(p.z, now, 0.02);

    const speed = Math.abs(car.forwardSpeed);
    const throttle = Math.max(car.lastInput.throttle, car.forwardSpeed < 1 ? car.lastInput.brake : 0);
    const airborne = car.groundedWheels === 0;
    // A dying engine sputters down to a stop over STALL seconds instead of cutting out.
    if (this.wasAlive && !car.engineAlive) this.stallUntil = now + STALL;
    this.wasAlive = car.engineAlive;
    const stalling = !car.engineAlive && now < this.stallUntil;
    // Free-revving in the air, otherwise RPM follows road speed through the gears.
    const target = !car.engineAlive ? 0 : airborne && throttle > 0 ? SHIFT_RPM : gearRpm(speed, throttle);
    this.rpm += (target - this.rpm) * Math.min(1, dt * (stalling ? 1.5 : target > this.rpm ? 6 : 3));
    const alive = car.engineAlive || stalling ? 1 : 0;
    const load = car.engineAlive ? throttle : 0;
    const revs = this.rpm / SHIFT_RPM;
    this.engine.parameters.get('rpm')!.setTargetAtTime(this.rpm * pitch, now, 0.03);
    this.engine.parameters.get('load')!.setTargetAtTime(load, now, 0.05);
    // Runs clean while alive; dying, it misfires, backfires and knocks as it stalls.
    this.engine.parameters.get('health')!.setTargetAtTime(car.engineAlive ? 1 : 0, now, 0.1);
    const tune = this.tune;
    // Open throttle brings out the growl, the rasp and the grit; revs and throttle open the muffler up.
    this.growl.gain.setTargetAtTime(tune.growlShut + load * tune.growlOpen, now, 0.06);
    this.rasp.gain.setTargetAtTime(tune.raspShut + load * tune.raspOpen, now, 0.06);
    this.heft.gain.setTargetAtTime(ENGINE.heft.gain * THREE.MathUtils.smoothstep(revs, ENGINE.heft.from, ENGINE.heft.to), now, 0.06);
    this.drive.gain.setTargetAtTime(tune.drive + load * tune.driveLoad, now, 0.06);
    const muffler = (tune.muffler + revs * tune.mufflerRevs + load * tune.mufflerLoad) * pitch;
    for (const filter of this.muffler) filter.frequency.setTargetAtTime(muffler, now, 0.05);
    const loud = (0.7 + 0.3 * load) * THREE.MathUtils.lerp(tune.levelShut, tune.levelOpen, load);
    this.engineGain.gain.setTargetAtTime(MIX.engine * this.level * alive * (engineOn ? 1 : 0) * loud, now, 0.08);

    this.tyres(dt, car, speed, pitch);
    this.scrape(dt, car, pitch);
  }

  private tyres(dt: number, car: Car, speed: number, pitch: number): void {
    const now = this.ctx.currentTime;
    // The squeal weighs the load itself (it also sets its pitch); the rest gets louder with it.
    const base = MIX.tyres * this.level * (car.groundedWheels / 4);
    const level = base * loadLoudness(car.tyreLoad);
    if (level <= 0) {
      this.tyreRoll.set(TYRE_ROLL.snow, 0, 0, pitch, now);
      this.tyreSlide.set(TYRE_SLIDE.snow, 0, 0, pitch, now);
      this.squeal.set(0, 0, 0, 0, pitch, now);
      return;
    }
    const g = car.tyreGround;
    const roll = blendGrind([
      [TYRE_ROLL.snow, g.snow],
      [TYRE_ROLL.grass, g.grass],
      [TYRE_ROLL.dirt, g.dirt],
      [TYRE_ROLL.sand, g.sand],
      [TYRE_ROLL.stone, g.stone],
    ]);
    const blended = blendDrag([
      [TYRE_SLIDE.snow, g.snow],
      [TYRE_SLIDE.grass, g.grass],
      [TYRE_SLIDE.dirt, g.dirt],
      [TYRE_SLIDE.sand, g.sand],
      [TYRE_SLIDE.stone, g.stone],
    ]);
    const slide = wilder(blended, slideWildness(car.slip, speed));
    this.tyreRoll.set(roll, speed, level, pitch, now);
    this.tyreSlide.set(slide, car.slip, level, pitch, now);
    // The squeal follows the tyre sliding hardest, by its own slip (sideways, spinning, or
    // skidding locked along the ground) and load: one rear wheel sliding while the others grip
    // squeals as hard as it slides, not averaged down by them.
    const slipOf = (tyre: TyreState) => Math.hypot(tyre.slip, tyre.locked ? tyre.roll : tyre.spin);
    let hardest: TyreState | undefined;
    for (const tyre of car.tyres) if (tyre.attached && tyre.grounded && (!hardest || slipOf(tyre) > slipOf(hardest))) hardest = tyre;
    if (hardest) this.squeal.set(slipOf(hardest), hardest.roll, hardest.load, MIX.tyres * this.level * g.stone, pitch, now);
    else this.squeal.set(0, 0, 0, 0, pitch, now);
    scrapeGrains(this.ctx, this.noise, this.panner, roll.grains, speed, level, pitch, dt, now);
    scrapeGrains(this.ctx, this.noise, this.panner, slide.grains, car.slip, level, pitch, dt, now, slide.full);
  }

  /**
   * The body's fastest-sliding contact, as a hard grind and a soft drag: on the ground, its
   * stony share grinds like rock and the rest drags by what it's made of.
   */
  private scrape(dt: number, car: Car, pitch: number): void {
    const now = this.ctx.currentTime;
    const slide = car.scraping ? car.scrapeSpeed : 0;
    const surface = car.scrapeSurface;
    const ground = car.scrapeGround;
    const hard: GrindSound = surface === 'metal' ? SCRAPE.metal : surface === 'tree' ? SCRAPE.tree : SCRAPE.rock;
    const hardShare = surface === 'ground' ? THREE.MathUtils.smoothstep(ground.stone, 0.25, 0.5) : 1;
    // Not scraping: fade both out (the sound only matters for its zero level).
    if (slide < SCRAPE.from) {
      this.grind.set(hard, 0, 0, pitch, now);
      this.drag.set(SCRAPE.snow, 0, 0, pitch, now);
      return;
    }
    // Sand by how loose it is: loose sand drags (ploughed aside), firm sand grinds (rubbing the panels).
    const loose = ground.sand * car.scrapeSoftness;
    const firm = ground.sand - loose;
    const softWeight = ground.grass + ground.snow + ground.dirt + ground.sand;
    const firmShare = softWeight > 0 ? ((1 - hardShare) * firm) / softWeight : 0;
    const dragShare = 1 - hardShare - firmShare;
    const grinding = blendGrind([
      [hard, hardShare],
      [SCRAPE.firmSand, firmShare],
    ]);
    const soft = blendDrag([
      [SCRAPE.grass, ground.grass],
      [SCRAPE.snow, ground.snow],
      [SCRAPE.dirt, ground.dirt],
      [SCRAPE.sand, loose],
    ]);
    const level = MIX.scrape * this.level;
    const grindShare = hardShare + firmShare;
    this.grind.set(grinding, slide, level * grindShare, pitch, now);
    this.drag.set(soft, slide, level * dragShare, pitch, now);
    if (grindShare > 0.02) scrapeGrains(this.ctx, this.noise, this.panner, grinding.grains, slide, level * grindShare, pitch, dt, now);
    if (dragShare > 0.02) scrapeGrains(this.ctx, this.noise, this.panner, soft.grains, slide, level * dragShare, pitch, dt, now);
  }

  /** An afterfire pop in the pipe of `side` (−1 left, 1 right), `strength` 0..1 (see Afterfire). */
  afterfire(side: number, strength: number): void {
    this.engine.port.postMessage({ pop: side < 0 ? 0 : 1, strength });
  }

  dispose(): void {
    const now = this.ctx.currentTime;
    this.panner.disconnect();
    this.engine.port.postMessage('stop');
    this.engine.disconnect();
    this.bias.stop();
    this.grind.stop(now + 0.05);
    this.tyreRoll.stop(now + 0.05);
    this.tyreSlide.stop(now + 0.05);
    this.squeal.stop(now + 0.05);
    this.drag.stop(now + 0.05);
  }
}

/**
 * All game sound, synthesised with the Web Audio API: per-car engine/tyre/scrape
 * loops, wind for the listener, and positional one-shots for car events.
 *
 * Browsers only allow an AudioContext after a user gesture, so the real engine is
 * created on the first key press or click; until then every call is a no-op.
 */
export class GameAudio implements CarEvents {
  private engine: AudioEngine | null = null;
  private muted = false;
  private paused = false;
  private volume = 1;
  private enginesOff = false;
  private tune: EngineTuneName = 'stock';
  private eagerHonks = false;
  private snow = 0;
  private wind = 0;

  constructor() {
    const start = () => {
      if (this.engine) return;
      this.engine = new AudioEngine();
      this.engine.setMuted(this.muted || this.paused);
      this.engine.setVolume(this.volume);
      this.engine.setEnginesOff(this.enginesOff);
      this.engine.setTune(this.tune);
      this.engine.setEagerHonks(this.eagerHonks);
      this.engine.setSnow(this.snow);
      this.engine.setWind(this.wind);
    };
    window.addEventListener('keydown', start, { once: true });
    window.addEventListener('pointerdown', start, { once: true });
  }

  toggleMute(): void {
    this.muted = !this.muted;
    this.engine?.setMuted(this.muted || this.paused);
  }

  /** The player's volume setting (0..1, see Settings.volume). */
  setVolume(volume: number): void {
    this.volume = volume;
    this.engine?.setVolume(volume);
  }

  /** Dev: silences the cars' engines (tyres, scrapes and the rest go on), to hear everything else better. Returns whether they're off. */
  toggleEngines(): boolean {
    this.setEnginesOff(!this.enginesOff);
    return this.enginesOff;
  }

  setEnginesOff(off: boolean): void {
    this.enginesOff = off;
    this.engine?.setEnginesOff(off);
  }

  /** Which engine sound the cars have (see ENGINE_TUNES). */
  setTune(tune: EngineTuneName): void {
    this.tune = tune;
    this.engine?.setTune(tune);
  }

  /** Dev: AI cars honk at every pass and answer every honk (see HONKS). Returns whether they do. */
  toggleEagerHonks(): boolean {
    this.setEagerHonks(!this.eagerHonks);
    return this.eagerHonks;
  }

  setEagerHonks(eager: boolean): void {
    this.eagerHonks = eager;
    this.engine?.setEagerHonks(eager);
  }

  /** A calm start: the AI cars honk only when blocked (see AudioEngine.calm). */
  setCalm(calm: boolean): void {
    if (this.engine) this.engine.calm = calm;
  }

  /** Slow motion (game time per real time, 1 = normal): sounds drop in pitch and stretch out. */
  setTimeScale(scale: number): void {
    this.engine?.setTimeScale(scale);
  }

  /** How hard it snows (0..1): heavy snow muffles everything a little (see SNOW_HUSH). */
  setSnow(amount: number): void {
    if (Math.abs(amount - this.snow) < 0.01) return;
    this.snow = amount;
    this.engine?.setSnow(amount);
  }

  /** The weather's wind speed (m/s), gusts and all: a strong one howls (see STORM). */
  setWind(speed: number): void {
    this.wind = speed;
    this.engine?.setWind(speed);
  }

  /** The player's horn: sounding while `held`. */
  setHorn(held: boolean): void {
    this.engine?.setHorn(held);
  }

  /** Silences everything while the game is paused (the mute setting is kept apart). */
  setPaused(paused: boolean): void {
    this.paused = paused;
    this.engine?.setMuted(this.muted || this.paused);
  }

  update(dt: number, camera: THREE.Camera, cars: readonly Car[]): void {
    this.engine?.update(dt, camera, cars);
  }

  impact(car: Car, at: THREE.Vector3, severity: number, surface: ContactSurface): void {
    this.engine?.impact(car, at, severity, surface);
  }

  glass(car: Car, at: THREE.Vector3, shattered: boolean): void {
    this.engine?.glass(car, at, shattered);
  }

  clank(car: Car, at: THREE.Vector3, size: number): void {
    this.engine?.clank(car, at, size);
  }

  land(car: Car, at: THREE.Vector3, strength: number): void {
    this.engine?.land(car, at, strength);
  }

  afterfire(car: Car, side: number, strength: number): void {
    this.engine?.afterfire(car, side, strength);
  }

  bump(car: Car): void {
    this.engine?.bumped(car);
  }

  /** An AI car blocked by another (see AiDriver.blocked): it leans on its horn now and then. */
  blocked(car: Car): void {
    this.engine?.blocked(car);
  }

  /** A rock knocked loose (a boulder, a varde's stones) at `at`, `size` m across its radius. */
  rockKnock(at: THREE.Vector3, size: number): void {
    this.engine?.rockKnock(at, size);
  }

  /** Loose rocks striking each other (`stone`), the ground or sand, `k` 0..1 how hard, the smaller rock `size` m in radius. */
  rockHit(at: THREE.Vector3, k: number, size: number, on: RockStrikes): void {
    this.engine?.rockHit(at, k, size, on);
  }

  /** A cactus knocked (it leans), `k` 0..1 how hard, its trunk `size` m in radius. */
  cactusKnock(at: THREE.Vector3, k: number, size: number): void {
    this.engine?.cactusKnock(at, k, size);
  }

  /** A cactus breaking, `k` 0..1 how hard, its trunk `size` m in radius. */
  cactusBreak(at: THREE.Vector3, k: number, size: number): void {
    this.engine?.cactusBreak(at, k, size);
  }

  /** A piece of a broken cactus landing on `on`, `k` 0..1 how hard, `size` m in radius. */
  cactusLand(at: THREE.Vector3, k: number, size: number, on: CactusLanding): void {
    this.engine?.cactusLand(at, k, size, on);
  }

  /** A dead tree knocked, `k` 0..1 how hard, its trunk `size` m in radius. */
  deadWoodKnock(at: THREE.Vector3, k: number, size: number): void {
    this.engine?.deadWoodKnock(at, k, size);
  }

  /** A dead tree snapping, `k` 0..1 how hard, its trunk `size` m in radius. */
  deadWoodSnap(at: THREE.Vector3, k: number, size: number): void {
    this.engine?.deadWoodSnap(at, k, size);
  }

  /** A fallen piece of dead tree landing on `on`, `k` 0..1 how hard, its trunk `size` m in radius. */
  deadWoodLand(at: THREE.Vector3, k: number, size: number, on: DeadWoodLanding): void {
    this.engine?.deadWoodLand(at, k, size, on);
  }

  /** Rooks lifting off together, at `birds` (kept moving as they fly): their wingbeats and a few alarm caws. */
  birdsUp(birds: readonly THREE.Vector3[]): void {
    this.engine?.birdsUp(birds);
  }

  /** One rook calling at `at` (kept moving as it flies). */
  birdCall(at: THREE.Vector3): void {
    this.engine?.birdCall(at);
  }

  /** A lightning strike's thunder (see Strike), coming from the way `from` points (horizontal, from the listener). */
  thunder(strike: Strike, from: THREE.Vector3): void {
    this.engine?.thunder(strike, from);
  }
}

const _rel = new THREE.Vector3();
const _relV = new THREE.Vector3();

class AudioEngine {
  private readonly ctx = new AudioContext();
  private readonly master: GainNode;
  private readonly noise: AudioBuffer;
  /** A rough surface for grinding scrapes (see surfaceProfile). */
  private readonly profile: AudioBuffer;
  private readonly voices = new Map<Car, CarVoice>();
  private readonly windGain: GainNode;
  private readonly windFilter: BiquadFilterNode;
  /** The storm's wind (see STORM): its level, and each channel's roar and howl. */
  private readonly storm: GainNode;
  private readonly stormBands: { roar: BiquadFilterNode; howl: BiquadFilterNode; seed: number }[] = [];
  /** Engines, tyres and wind; ducked under hits so impacts punch through. */
  private readonly loops: GainNode;
  /** The car the listener is following (first in `update`'s list). */
  private player: Car | null = null;
  /** Car voices need the engine worklet, which loads asynchronously. */
  private engineReady = false;
  /**
   * Slow motion's pitch factor: √(time scale), so ¼ speed sounds an octave down and 1/16 two,
   * rather than dropping to an inaudible rumble. One-shots stretch by its inverse.
   */
  private pitch = 1;
  /** Closes down in slow motion for a muffled, underwater feel. */
  private readonly slowFilter: BiquadFilterNode;
  /** Heavy snow's hush (see SNOW_HUSH): how hard it snows, the whole mix's dip and its treble cut. */
  private snow = 0;
  private readonly snowDip: GainNode;
  private readonly snowShelf: BiquadFilterNode;
  /** Where the listener is (the camera), for how far off a sound starts, and how it moves (m/s, for Doppler). */
  private readonly ear = new THREE.Vector3();
  private readonly earBefore = new THREE.Vector3();
  private readonly earVelocity = new THREE.Vector3();
  /** When the latest rock clacks and thuds started (see ROCK_VOICES). */
  private rockTimes: number[] = [];
  private cactusTimes: number[] = [];
  /** When the latest caws start (see ROOKS). */
  private cawTimes: number[] = [];
  /** When the thunders rolling now end (see THUNDER_VOICES). */
  private thunderEnds: number[] = [];
  /** The thunder's echo off the haze and the land (see THUNDER_ECHO), made when first needed. */
  private thunderEcho: ConvolverNode | null = null;
  /** One-shots following a moving source (see followOut). */
  private followers: { panner: PannerNode; dull: AudioNode; at: THREE.Vector3; until: number }[] = [];
  /** Dev: the cars' engines silenced, to hear the rest better. */
  private enginesOff = false;
  private tune: EngineTune = ENGINE_TUNES.stock;
  /** Dev: AI cars honk at every pass and answer every honk, with no pause between (see HONKS). */
  private eagerHonks = false;
  /**
   * A calm start: the AI cars honk only when blocked (see blocked), and nobody answers; no honks
   * at passes or bumps, answers to the player's horn aside (see Game.calmStart).
   */
  calm = false;
  /** The player holding the horn down, and as of the last update (to catch a new press). */
  private horn = false;
  private hornBefore = false;
  /** The player's honking under way: their presses (from its first, see Press), when it began, when last let go. */
  private hornPresses: [number, number][] = [];
  private hornStart = 0;
  private hornUp = 0;

  constructor() {
    prepareGlass(this.ctx);
    loadEngineWorklet(this.ctx).then(
      () => (this.engineReady = true),
      (error) => console.error('Engine sound failed to load', error),
    );
    // Safety limiter only: set high so it catches peaks without flattening every hit.
    const limiter = new DynamicsCompressorNode(this.ctx, { threshold: -4, knee: 4, ratio: 8, attack: 0.002, release: 0.15 });
    this.master = new GainNode(this.ctx, { gain: MIX.master });
    this.slowFilter = new BiquadFilterNode(this.ctx, { type: 'lowpass', frequency: SLOW_OPEN, Q: 0.7 });
    this.snowDip = new GainNode(this.ctx, { gain: 1 });
    this.snowShelf = new BiquadFilterNode(this.ctx, { type: 'highshelf', frequency: SNOW_HUSH.shelf, gain: 0 });
    this.master.connect(this.slowFilter).connect(this.snowDip).connect(this.snowShelf).connect(limiter).connect(this.ctx.destination);
    this.loops = new GainNode(this.ctx, { gain: 1 });
    this.loops.connect(this.master);
    this.noise = whiteNoise(this.ctx, 2);
    this.profile = surfaceProfile(this.ctx);

    // The rush of air and the storm run on and on: their noise never repeats (see noiseWorklet.ts),
    // joining in once the worklet has loaded (silent until then).
    const airs: AudioNode[] = [];
    this.windGain = new GainNode(this.ctx, { gain: 0 });
    this.windFilter = new BiquadFilterNode(this.ctx, { type: 'lowpass', frequency: 500, Q: 0.5 });
    this.windFilter.connect(this.windGain).connect(this.loops);
    airs.push(this.windFilter);

    // The storm: two noise channels, each its own noise, spread left and right.
    const S = STORM;
    this.storm = new GainNode(this.ctx, { gain: 0 });
    this.storm.connect(this.loops);
    for (const side of [-0.7, 0.7]) {
      const pan = new StereoPannerNode(this.ctx, { pan: side });
      const roar = new BiquadFilterNode(this.ctx, { type: 'bandpass', frequency: S.roar.at, Q: S.roar.q });
      const howl = new BiquadFilterNode(this.ctx, { type: 'bandpass', frequency: S.howl.at, Q: S.howl.q });
      // A band-pass peaks at 0 dB: make up roughly √Q.
      roar.connect(new GainNode(this.ctx, { gain: S.roar.level * Math.sqrt(S.roar.q) })).connect(pan);
      howl.connect(new GainNode(this.ctx, { gain: S.howl.level * Math.sqrt(S.howl.q) })).connect(pan);
      pan.connect(this.storm);
      // Both bands of a channel hear the same noise, as from one stretch of the noise before.
      const channel = new GainNode(this.ctx);
      channel.connect(roar);
      channel.connect(howl);
      airs.push(channel);
      this.stormBands.push({ roar, howl, seed: side * 13 });
    }
    loadNoiseWorklet(this.ctx).then(
      () => airs.forEach((to) => noiseNode(this.ctx).connect(to)),
      (error) => console.error('Wind sound failed to load', error),
    );
  }

  setWind(speed: number): void {
    const S = STORM;
    const now = this.ctx.currentTime;
    const strength = THREE.MathUtils.clamp((speed - S.from) / (S.full - S.from), 0, 1);
    this.storm.gain.setTargetAtTime(MIX.storm * strength ** 1.5, now, S.ease);
    for (const b of this.stormBands) {
      // The howl wanders a little on its own, each channel differently.
      const wobble = 1 + S.howl.wobble * Math.sin(now * 0.37 + b.seed) * Math.sin(now * 0.11 + b.seed * 2);
      b.roar.frequency.setTargetAtTime((S.roar.at + S.roar.perSpeed * speed) * this.pitch, now, S.ease);
      b.howl.frequency.setTargetAtTime((S.howl.at + S.howl.perSpeed * speed) * wobble * this.pitch, now, S.ease);
    }
  }

  private silenced = false;
  private volume = 1;

  setMuted(muted: boolean): void {
    this.silenced = muted;
    this.setLoudness();
  }

  /** The player's volume setting (0..1), on top of the mix. */
  setVolume(volume: number): void {
    this.volume = volume;
    this.setLoudness();
  }

  private setLoudness(): void {
    this.master.gain.setTargetAtTime(this.silenced ? 0 : MIX.master * this.volume, this.ctx.currentTime, 0.05);
  }

  setEnginesOff(off: boolean): void {
    this.enginesOff = off;
  }

  setTune(name: EngineTuneName): void {
    this.tune = ENGINE_TUNES[name];
    for (const voice of this.voices.values()) voice.setTune(this.tune);
  }

  setEagerHonks(eager: boolean): void {
    this.eagerHonks = eager;
  }

  setHorn(held: boolean): void {
    this.horn = held;
  }

  setSnow(amount: number): void {
    const H = SNOW_HUSH;
    const now = this.ctx.currentTime;
    this.snow = amount;
    this.snowDip.gain.setTargetAtTime(10 ** ((H.dip * amount) / 20), now, H.ease);
    this.snowShelf.gain.setTargetAtTime(H.cut * amount, now, H.ease);
  }

  /** The panners' roll-off now (see SNOW_HUSH). */
  private rolloff(): number {
    return THREE.MathUtils.lerp(PANNER.rolloffFactor!, SNOW_HUSH.rolloff, this.snow);
  }

  /** The dulling cutoff (Hz) for a sound `distance` m off now (see SNOW_HUSH). */
  private dullAt(distance: number): number {
    return SLOW_OPEN * Math.exp((-Math.max(0, distance - PANNER.refDistance!) / SNOW_HUSH.dullOver) * this.snow);
  }

  setTimeScale(scale: number): void {
    this.pitch = Math.sqrt(THREE.MathUtils.clamp(scale, 0.01, 1));
    // Fully open at normal speed, ≈2.5 kHz at ¼, closing to SLOW_FLOOR further down.
    const cutoff = Math.max(SLOW_FLOOR, SLOW_OPEN * this.pitch ** 3);
    this.slowFilter.frequency.setTargetAtTime(cutoff, this.ctx.currentTime, 0.05);
  }

  /** Call once per frame with every car that should be heard; the first is the player's. */
  update(dt: number, camera: THREE.Camera, cars: readonly Car[]): void {
    if (this.ctx.state !== 'running' || !this.engineReady) return;
    this.earBefore.copy(this.ear);
    this.placeListener(camera);
    if (dt > 0) this.earVelocity.subVectors(this.ear, this.earBefore).divideScalar(dt);
    this.follow();

    for (const [car, voice] of this.voices) {
      if (!cars.includes(car)) {
        voice.dispose();
        this.voices.delete(car);
      }
    }
    cars.forEach((car, i) => {
      let voice = this.voices.get(car);
      if (!voice) this.voices.set(car, (voice = new CarVoice(this.ctx, this.loops, this.noise, this.profile, i === 0 ? 1 : MIX.aiEngine, i === 0, this.tune)));
      voice.update(dt, car, this.pitch, !this.enginesOff);
      voice.hush(this.rolloff(), this.dullAt(car.position.distanceTo(this.ear)));
    });

    const player = cars[0];
    this.player = player;
    this.voices.get(player)?.hold(this.horn, MIX.ownHorn, this.doppler(player) * this.pitch);
    this.playerHonking(cars);
    this.honks(cars);
    const speed = player.velocity.length();
    const now = this.ctx.currentTime;
    this.windGain.gain.setTargetAtTime(MIX.wind * Math.min(1, (speed / 45) ** 2), now, 0.1);
    this.windFilter.frequency.setTargetAtTime((350 + speed * 25) * this.pitch, now, 0.1);
  }

  /**
   * AI cars honking as they pass another car (the player or each other), their answers and angry
   * honks sounding when due, and their honks' pitch bent by their motion (see HONKS).
   */
  private honks(cars: readonly Car[]): void {
    const H = HONKS;
    const now = this.ctx.currentTime;
    for (let i = 1; i < cars.length; i++) {
      const car = cars[i];
      const voice = this.voices.get(car);
      if (!voice) continue;
      if (voice.honk && now > voice.honk.end) voice.honk = null;
      if (voice.honk) {
        voice.honk.bend(this.doppler(car) * this.pitch, now);
        continue;
      }
      if (voice.answer) {
        if (voice.answer.at === null || now < voice.answer.at) continue;
        const { pattern, fresh } = voice.answer;
        voice.answer = null;
        this.sound(cars, car, voice, pattern, fresh);
        voice.nextHonk = now + H.gap;
        voice.nextAnswer = voice.honk!.end + H.answer.gap;
        continue;
      }
      if (this.calm || now < voice.nextHonk) continue;
      const pattern = voice.nextPattern;
      if (!cars.some((other) => other !== car && this.passing(car, other, H.lead[pattern]))) continue;
      voice.nextHonk = now + H.gap;
      voice.nextPattern = pickHonk();
      if (!this.eagerHonks && Math.random() >= H.chance) continue;
      this.sound(cars, car, voice, pattern, true);
    }
  }

  /** Whether `car` is about to pass `other`: closest within `lead` s, and close enough (see HONKS). */
  private passing(car: Car, other: Car, lead: number): boolean {
    const H = HONKS;
    // When it comes closest to the other, and how close, at the speeds they have now.
    _rel.subVectors(car.position, other.position);
    _relV.subVectors(car.velocity, other.velocity);
    if (_rel.length() > H.near) return false;
    const vv = _relV.lengthSq();
    if (vv < 1) return false;
    const t = -_rel.dot(_relV) / vv;
    if (t < 0 || t > lead) return false;
    return _rel.addScaledVector(_relV, t).length() <= H.within;
  }

  /**
   * Follows the player's honking: its presses, AI cars near deciding at its first press whether to
   * answer, and their answers timed once it's done (see HONKS.answer).
   */
  private playerHonking(cars: readonly Car[]): void {
    const A = HONKS.answer;
    const now = this.ctx.currentTime;
    const presses = this.hornPresses;
    if (this.horn && !this.hornBefore) {
      if (presses.length === 0) {
        this.hornStart = now;
        this.playerAnswerers(cars);
      }
      presses.push([now - this.hornStart, 0]);
    }
    if (this.horn) presses[presses.length - 1][1] = now - this.hornStart - presses[presses.length - 1][0];
    else if (this.hornBefore) this.hornUp = now;
    this.hornBefore = this.horn;
    if (this.horn || presses.length === 0 || now - this.hornUp < A.settle) return;

    const theirs: Press[] = presses.slice(0, A.presses).map(([start, len]) => [start, Math.min(len, A.longest)]);
    for (const voice of this.voices.values()) {
      if (!voice.answer || voice.answer.at !== null) continue;
      voice.answer.at = now + between(A.delay);
      if (voice.answer.mimic) voice.answer.pattern = theirs;
    }
    this.hornPresses = [];
  }

  /**
   * AI cars near the player who'll answer the horn they've just started honking (see HONKS.answer):
   * each may again `answer.gap` s after its last answer, so the player can keep a honking match going.
   */
  private playerAnswerers(cars: readonly Car[]): void {
    const A = HONKS.answer;
    const now = this.ctx.currentTime;
    for (let i = 1; i < cars.length; i++) {
      const voice = this.voices.get(cars[i]);
      if (!voice || voice.honk || voice.answer || (!this.eagerHonks && now < voice.nextAnswer)) continue;
      if (cars[i].position.distanceTo(cars[0].position) > A.near) continue;
      voice.nextAnswer = now + A.gap;
      if (!this.eagerHonks && Math.random() >= A.chance) continue;
      voice.answer = { mimic: Math.random() < A.mimic, at: null, pattern: pickHonk(), fresh: false };
    }
  }

  /**
   * AI cars near `source`, an AI car that has just started a honk of its own ending at `end`, who'll
   * answer it (see HONKS.answer). Their answers are answered by no AI car: two of them would
   * never stop.
   */
  private aiAnswerers(cars: readonly Car[], source: Car, pattern: HonkPattern | readonly Press[], end: number): void {
    if (this.calm) return;
    const A = HONKS.answer;
    const now = this.ctx.currentTime;
    for (let i = 1; i < cars.length; i++) {
      const voice = this.voices.get(cars[i]);
      if (cars[i] === source || !voice || voice.honk || voice.answer || (!this.eagerHonks && now < voice.nextHonk)) continue;
      if (cars[i].position.distanceTo(source.position) > A.near) continue;
      voice.nextHonk = now + HONKS.gap;
      if (!this.eagerHonks && Math.random() >= A.chance) continue;
      const mimic = Math.random() < A.mimic;
      voice.answer = { mimic, at: end + A.settle + between(A.delay), pattern: mimic ? pattern : pickHonk(), fresh: false };
    }
  }

  /** An AI car in a bump with another car (see CarEvents.bump) may lean on its horn (see HONKS.bump). */
  bumped(car: Car): void {
    const B = HONKS.bump;
    const now = this.ctx.currentTime;
    const voice = this.voices.get(car);
    if (!voice || car === this.player || this.calm) return;
    if (voice.honk || voice.answer || now < voice.nextBump) return;
    voice.nextBump = now + B.gap;
    if (!this.eagerHonks && Math.random() >= B.chance) return;
    voice.answer = { mimic: false, at: now + between(B.delay), pattern: B.honks[Math.floor(Math.random() * B.honks.length)], fresh: true };
  }

  /** An AI car blocked by another car (see AiDriver.blocked) honks, and again a while after (see HONKS.blocked). */
  blocked(car: Car): void {
    const B = HONKS.bump;
    const now = this.ctx.currentTime;
    const voice = this.voices.get(car);
    if (!voice || car === this.player) return;
    if (voice.honk || voice.answer || now < voice.nextBump) return;
    const presses = B.honks[Math.floor(Math.random() * B.honks.length)];
    const [start, length] = presses[presses.length - 1];
    const at = now + between(B.delay);
    voice.answer = { mimic: false, at, pattern: presses, fresh: true };
    voice.nextBump = at + start + length + between(HONKS.blocked.pause);
  }

  /**
   * `car` honks `pattern`, bent by its motion. A `fresh` honk (its own, no answer) may be answered
   * by the AI cars near it.
   */
  private sound(cars: readonly Car[], car: Car, voice: CarVoice, pattern: HonkPattern | readonly Press[], fresh: boolean): void {
    voice.sound(pattern, MIX.horn);
    voice.honk!.bend(this.doppler(car) * this.pitch, this.ctx.currentTime);
    if (fresh) this.aiAnswerers(cars, car, pattern, voice.honk!.end);
  }

  /** How much the listener hears `car`'s sounds shifted in pitch by its and their motion (see HONKS). */
  private doppler(car: Car): number {
    const H = HONKS;
    _rel.subVectors(car.position, this.ear);
    const distance = _rel.length();
    if (distance < 0.1) return 1;
    _rel.divideScalar(distance);
    // Speeds away from each other along the line between: the source's, and the listener's toward it.
    const away = car.velocity.dot(_rel);
    const toward = this.earVelocity.dot(_rel);
    const real = (H.sound + toward) / (H.sound + away);
    return THREE.MathUtils.clamp(real ** H.doppler, H.bend[0], H.bend[1]);
  }

  // --- Positional one-shots for car events.

  impact(car: Car, at: THREE.Vector3, severity: number, surface: ContactSurface): void {
    const voice = this.voices.get(car);
    const now = this.ctx.currentTime;
    if (!voice || now - voice.lastCrunch < CRUNCH_GAP) return;
    voice.lastCrunch = now;
    const k = Math.min(1, severity / 10);
    const out = this.oneShotOut(at, MIX.crunch * (0.2 + 0.8 * k), true);
    if (surface === 'ground') {
      // Belly-flopping into snow: a muffled whumpf; into sand, a deeper, longer one (the ground
      // under its wheels taken as where it lands). Metal only joins in on violent hits.
      const sand = car.tyreGround.sand;
      this.bodyHit(out, 0.3 * k, 0.4 + 0.5 * k, 0.12 + 0.15 * k);
      if (sand < 1) this.noiseBurst(out, 'lowpass', 500, 0.7, 0.9 * (1 - sand), 0.12 + 0.15 * k);
      if (sand > 0) this.sandWhumpf(out, k, sand);
      if (k > 0.5) this.crumple(out, (k - 0.5) * 2);
      this.duck(car, k * 0.5);
      return;
    }
    // Trees and cars: click for the attack, a heavy body hit, sheet metal crumpling,
    // then the panels ringing.
    this.noiseBurst(out, 'highpass', 1800, 0.7, 0.9, 0.025);
    this.bodyHit(out, k, 0.5 + 0.7 * k, 0.25 + 0.35 * k);
    this.crumple(out, k);
    this.panelRing(out, k);
    this.duck(car, k);
  }

  glass(_car: Car, at: THREE.Vector3, shattered: boolean): void {
    // Toughened glass: a pop and a rush of small cubes, not a house window's ringing shards.
    glassBreak(this.ctx, this.oneShotOut(at, MIX.glass), shattered, this.pitch);
  }

  clank(_car: Car, at: THREE.Vector3, size: number): void {
    const out = this.oneShotOut(at, MIX.clank * (0.5 + 0.5 * size));
    this.tone(out, 'triangle', 200 + Math.random() * 120, 0.5, 0.35);
    this.tone(out, 'triangle', 430 + Math.random() * 200, 0.3, 0.25);
    this.noiseBurst(out, 'bandpass', 1500, 1.5, 0.5, 0.12);
  }

  land(car: Car, at: THREE.Vector3, strength: number): void {
    const k = THREE.MathUtils.clamp((strength - LANDING.from) / (LANDING.full - LANDING.from), 0, 1);
    if (k <= 0) return;
    const out = this.oneShotOut(at, MIX.thud * (0.3 + 0.7 * k), true);
    // A firm suspension thunk, never a sub boom: landings happen constantly. Softer in sand, which
    // whumpfs as it gives way (see SAND_LANDING).
    const sand = car.tyreGround.sand;
    const firm = 1 - (1 - SAND_LANDING.thunk) * sand;
    this.bodyHit(out, 0, (0.3 + 0.4 * k) * firm, 0.1 + 0.08 * k);
    this.noiseBurst(out, 'bandpass', 320, 1, 0.7 * firm, 0.09);
    if (sand < 1) this.tone(out, 'triangle', 210 + Math.random() * 40, 0.35 * (1 - sand), 0.08);
    if (sand > 0) this.sandWhumpf(out, k, sand);
    this.duck(car, k * k * 0.4);
  }

  rockKnock(at: THREE.Vector3, size: number): void {
    const s = THREE.MathUtils.clamp(size / 1.5, 0, 1);
    const out = this.oneShotOut(at, MIX.rock, true);
    // A solid stony knock (noise only: a pitched thump reads as rubber), deeper for a bigger rock,
    // with grit over it and the stones' clack.
    this.noiseBurst(out, 'lowpass', 450 - 200 * s, 0.7, 0.9, 0.08 + 0.06 * s);
    this.noiseBurst(out, 'bandpass', 1000 - 400 * s, 1.2, 0.7, 0.07);
    this.noiseBurst(out, 'highpass', 3000, 0.8, 0.35, 0.05);
    this.rockHit(at, 1, size * 0.6, 'stone');
  }

  /** An afterfire pop out of `car`'s exhaust: in its own engine's pipe, so only for a car that has a voice. */
  afterfire(car: Car, side: number, strength: number): void {
    this.voices.get(car)?.afterfire(side, strength);
  }

  cactusKnock(at: THREE.Vector3, k: number, size: number): void {
    if (this.cactusVoice()) cactusKnock(this.ctx, this.oneShotOut(at, MIX.cactus, true), k, size, this.pitch);
  }

  cactusBreak(at: THREE.Vector3, k: number, size: number): void {
    // A break always sounds: it matters more than the pieces' thuds.
    this.cactusTimes.push(this.ctx.currentTime);
    cactusBreak(this.ctx, this.oneShotOut(at, MIX.cactus, true), k, size, this.pitch);
  }

  cactusLand(at: THREE.Vector3, k: number, size: number, on: CactusLanding): void {
    if (this.cactusVoice()) cactusLand(this.ctx, this.oneShotOut(at, MIX.cactus), k, size, on, this.pitch);
  }

  deadWoodKnock(at: THREE.Vector3, k: number, size: number): void {
    if (this.cactusVoice()) deadWoodKnock(this.ctx, this.oneShotOut(at, MIX.deadWood, true), k, size, this.pitch);
  }

  // Always heard (a tree snapping is the event), counted against the knocks.
  deadWoodSnap(at: THREE.Vector3, k: number, size: number): void {
    this.cactusTimes.push(this.ctx.currentTime);
    deadWoodSnap(this.ctx, this.oneShotOut(at, MIX.deadWood, true), k, size, this.pitch);
  }

  deadWoodLand(at: THREE.Vector3, k: number, size: number, on: DeadWoodLanding): void {
    if (this.cactusVoice()) deadWoodLand(this.ctx, this.oneShotOut(at, MIX.deadWood), k, size, on, this.pitch);
  }

  /** Whether another cactus sound may start: at most ROCK_VOICES within ROCK_WINDOW s, as for rocks (a broken cactus's pieces all land at once). */
  private cactusVoice(): boolean {
    const now = this.ctx.currentTime;
    this.cactusTimes = this.cactusTimes.filter((t) => now - t < ROCK_WINDOW);
    if (this.cactusTimes.length >= ROCK_VOICES) return false;
    this.cactusTimes.push(now);
    return true;
  }

  birdsUp(birds: readonly THREE.Vector3[]): void {
    const R = ROOKS;
    const count = birds.length;
    if (count === 0) return;
    // A bigger group heard from a few of its birds, so it has some width and spreads as they fly.
    const spots = Math.min(R.wingSpots, Math.ceil(count / R.birdsPerSpot));
    const from = pick(birds, spots);
    for (const at of from) wingFlutter(this.ctx, this.followOut(at, MIX.wings, R.follow), this.noise, Math.round(count / spots), this.pitch);
    const caws = Math.min(R.cawsMax, 1 + Math.floor(count / R.cawPerBirds));
    for (const at of pick(birds, caws)) this.birdCall(at, Math.random() * R.cawSpread);
  }

  birdCall(at: THREE.Vector3, delay = 0): void {
    const R = ROOKS;
    const start = this.ctx.currentTime + delay / this.pitch;
    this.cawTimes = this.cawTimes.filter((t) => Math.abs(start - t) < R.cawWindow);
    if (this.cawTimes.length >= R.cawVoices) return;
    this.cawTimes.push(start);
    caw(this.ctx, this.followOut(at, MIX.caw, delay + R.call), this.pitch, delay / this.pitch);
  }

  thunder(strike: Strike, from: THREE.Vector3): void {
    const now = this.ctx.currentTime;
    this.thunderEnds = this.thunderEnds.filter((t) => t > now);
    if (strike.near > THUNDER_VOICES.close && this.thunderEnds.length >= THUNDER_VOICES.voices) return;
    const buffer = thunderBuffer(this.ctx, strike);
    // It arrives as late as sound takes from the channel's nearest point.
    const start = now + strike.near / THUNDER.speed / this.pitch;
    this.thunderEnds.push(start + buffer.duration / this.pitch);
    const source = new AudioBufferSourceNode(this.ctx, { buffer, playbackRate: this.pitch });
    // From its way, not its distance: the panner only places it (its distance is in the buffer).
    const at = this.ear.clone().addScaledVector(from, PANNER.refDistance!);
    const panner = new PannerNode(this.ctx, { ...PANNER, rolloffFactor: 0, positionX: at.x, positionY: at.y, positionZ: at.z });
    const level = new GainNode(this.ctx, { gain: MIX.thunder });
    source.connect(level).connect(panner).connect(this.master);
    // And its echo all round, more of it the further off.
    if (!this.thunderEcho) {
      this.thunderEcho = new ConvolverNode(this.ctx, { buffer: thunderEcho(this.ctx), disableNormalization: false });
      this.thunderEcho.connect(this.master);
    }
    const wet = new GainNode(this.ctx, { gain: echoShare(strike.near) });
    level.connect(wet).connect(this.thunderEcho);
    source.onended = () => {
      panner.disconnect();
      wet.disconnect();
    };
    source.start(start);
  }

  rockHit(at: THREE.Vector3, k: number, size: number, on: RockStrikes): void {
    const now = this.ctx.currentTime;
    this.rockTimes = this.rockTimes.filter((t) => now - t < ROCK_WINDOW);
    if (this.rockTimes.length >= ROCK_VOICES) return;
    this.rockTimes.push(now);
    // Smaller stones ring higher; each strike lands a little differently.
    const pitch = THREE.MathUtils.clamp(0.4 / Math.max(0.15, size), 0.5, 2) * (0.85 + Math.random() * 0.3);
    if (on === 'stone') {
      // Stone on stone: a hard strike rings broad resonances at random spots, over the knock of their weight (see ROCK).
      const out = this.oneShotOut(at, MIX.rock * (0.25 + 0.75 * k));
      this.stoneStrike(out, ROCK.from * THREE.MathUtils.clamp(ROCK.stoneSize / Math.max(0.1, size), ROCK.pitch[0], ROCK.pitch[1]));
      return;
    }
    if (on === 'sand') {
      // Into sand: it gives way and swallows the hit, so a soft, short, quiet thud with hardly any
      // low end, and the dry hiss of the sand it throws, as a few grains scattered over the first
      // tens of ms (see SAND_HIT).
      const S = SAND_HIT;
      const out = this.oneShotOut(at, MIX.rock * (S.level[0] + (S.level[1] - S.level[0]) * k));
      this.noiseBurst(out, 'lowpass', S.thud * pitch, 0.7, S.thudLevel, S.thudDecay);
      this.noiseBurst(out, 'bandpass', S.hiss * (0.85 + Math.random() * 0.3), 0.9, S.hissLevel * (0.5 + 0.5 * k), S.hissDecay * (0.7 + 0.6 * k));
      const grains = Math.round(S.grains[0] + (S.grains[1] - S.grains[0]) * k);
      for (let i = 0; i < grains; i++) {
        this.noiseBurst(out, 'bandpass', S.grain * (0.7 + Math.random() * 0.6), 2, S.grainLevel * (0.5 + Math.random() * 0.5), 0.012, Math.random() * S.spread);
      }
      return;
    }
    // On the ground: the earth takes the hit, so the strike is soft and long, a dull thump with no ring.
    const out = this.oneShotOut(at, MIX.rock * (0.2 + 0.6 * k), true);
    this.noiseBurst(out, 'lowpass', 380 * pitch, 0.7, 1, 0.05);
    this.noiseBurst(out, 'bandpass', 160 * pitch, 1.2, 0.7, 0.035);
  }

  /** A stone striking stone (see ROCK), its resonances from `from` Hz. */
  private stoneStrike(out: AudioNode, from: number): void {
    const R = ROCK;
    from *= this.pitch;
    const strike = R.strike / this.pitch;
    const t = this.ctx.currentTime;
    const src = new AudioBufferSourceNode(this.ctx, { buffer: this.noise, playbackRate: this.pitch });
    const hit = new GainNode(this.ctx, { gain: 0 });
    hit.gain.setValueAtTime(1, t);
    hit.gain.exponentialRampToValueAtTime(0.0001, t + strike);
    src.connect(hit);
    for (let i = 0; i < R.modes; i++) {
      const f = from * Math.exp(Math.random() * Math.log(R.spread));
      const filter = new BiquadFilterNode(this.ctx, { type: 'bandpass', frequency: f, Q: R.q[0] + Math.random() * (R.q[1] - R.q[0]) });
      hit.connect(filter).connect(new GainNode(this.ctx, { gain: R.gain * (0.5 + Math.random() * 0.5) * Math.sqrt(1000 / f) })).connect(out);
    }
    // Long enough for the lowest, most ringing band to die out.
    src.start(t, Math.random() * (this.noise.duration - 1), 0.15 / this.pitch);
    this.noiseBurst(out, 'lowpass', (from / this.pitch) * R.knock.at, 0.7, R.knock.level, R.knock.decay);
  }

  // --- Impact layers.

  /**
   * The weight of a hit: a falling thump plus an octave above it (so small speakers
   * hear it). `depth` 0..1: light hits stay a higher thunk, heavy ones drop to a sub boom.
   */
  private bodyHit(out: AudioNode, depth: number, peak: number, decay: number): void {
    // Floor at ~45 Hz: lower is felt more than heard, and just sounds odd on headphones.
    const from = THREE.MathUtils.lerp(150, 100, depth);
    const to = THREE.MathUtils.lerp(85, 45, depth);
    this.sweep(out, 'sine', from, to, peak, decay);
    this.sweep(out, 'triangle', from * 1.8, to * 1.8, peak * 0.45, decay * 0.7);
  }

  /** Sand giving way under a landing `k` 0..1 hard, `share` of the ground sand (see SAND_LANDING). */
  private sandWhumpf(out: AudioNode, k: number, share: number): void {
    const S = SAND_LANDING;
    this.noiseBurst(out, 'lowpass', S.whumpf, 0.7, S.level * share, S.decay[0] + S.decay[1] * k);
  }

  /** Sheet metal folding: a cluster of short, differently pitched noise grains. */
  private crumple(out: AudioNode, k: number): void {
    const grains = 3 + Math.round(7 * k);
    const spread = 0.08 + 0.2 * k;
    for (let i = 0; i < grains; i++) {
      this.noiseBurst(out, 'bandpass', 400 + Math.random() * 2200, 1.6, 0.5 + Math.random() * 0.5, 0.02 + Math.random() * 0.05, Math.random() * spread);
    }
  }

  /** Body panels ringing after the hit: a few inharmonic partials. */
  private panelRing(out: AudioNode, k: number): void {
    for (const f of [173, 281, 397, 563, 811]) {
      this.tone(out, 'triangle', f * (0.85 + Math.random() * 0.3), 0.06 + 0.1 * k, 0.3 + 0.6 * k * Math.random());
    }
  }

  /**
   * Dips engines and wind for a moment so a hit punches through the mix. Only the
   * player's own car ducks: other cars' hits pumping your engine sounds like a fault.
   */
  private duck(car: Car, k: number): void {
    if (car !== this.player || k < 0.05) return;
    const g = this.loops.gain;
    const t = this.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(1 - MIX.duck * k, t + 0.01);
    g.setTargetAtTime(1, t + 0.06, 0.15);
  }

  // --- Building blocks.

  private placeListener(camera: THREE.Camera): void {
    const l = this.ctx.listener;
    const now = this.ctx.currentTime;
    const p = camera.getWorldPosition(this.ear);
    const f = camera.getWorldDirection(new THREE.Vector3());
    const u = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    // Firefox's listener has no AudioParams to glide, only the older setters: it's placed outright.
    if (!l.positionX) {
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(f.x, f.y, f.z, u.x, u.y, u.z);
      return;
    }
    l.positionX.setTargetAtTime(p.x, now, 0.02);
    l.positionY.setTargetAtTime(p.y, now, 0.02);
    l.positionZ.setTargetAtTime(p.z, now, 0.02);
    l.forwardX.setTargetAtTime(f.x, now, 0.02);
    l.forwardY.setTargetAtTime(f.y, now, 0.02);
    l.forwardZ.setTargetAtTime(f.z, now, 0.02);
    l.upX.setTargetAtTime(u.x, now, 0.02);
    l.upY.setTargetAtTime(u.y, now, 0.02);
    l.upZ.setTargetAtTime(u.z, now, 0.02);
  }

  /**
   * A short-lived panner at `at` feeding the master bus; disconnects itself when done.
   * `saturate` drives the layers through a soft clipper, which glues them and adds
   * harmonics so low thumps are audible on small speakers.
   */
  /**
   * Like oneShotOut, but the panner keeps following `at` (a position the caller keeps moving) for
   * `life` s of game time, then disconnects.
   */
  private followOut(at: THREE.Vector3, level: number, life: number): GainNode {
    const gain = new GainNode(this.ctx, { gain: level });
    const panner = new PannerNode(this.ctx, { ...PANNER, rolloffFactor: this.rolloff(), positionX: at.x, positionY: at.y, positionZ: at.z });
    const dull = this.dulled(at);
    gain.connect(panner).connect(dull).connect(this.master);
    this.followers.push({ panner, dull, at, until: this.ctx.currentTime + life / this.pitch });
    return gain;
  }

  /** Moves the following panners (see followOut) to where their sources are now, and lets the finished ones go. */
  private follow(): void {
    const now = this.ctx.currentTime;
    this.followers = this.followers.filter((f) => {
      if (now > f.until) {
        f.panner.disconnect();
        f.dull.disconnect();
        return false;
      }
      f.panner.positionX.setTargetAtTime(f.at.x, now, 0.02);
      f.panner.positionY.setTargetAtTime(f.at.y, now, 0.02);
      f.panner.positionZ.setTargetAtTime(f.at.z, now, 0.02);
      return true;
    });
  }

  private oneShotOut(at: THREE.Vector3, level: number, saturate = false): GainNode {
    const gain = new GainNode(this.ctx, { gain: level });
    const panner = new PannerNode(this.ctx, { ...PANNER, rolloffFactor: this.rolloff(), positionX: at.x, positionY: at.y, positionZ: at.z });
    if (saturate) gain.connect(new WaveShaperNode(this.ctx, { curve: softClip(), oversample: '2x' })).connect(panner);
    else gain.connect(panner);
    const dull = this.dulled(at);
    panner.connect(dull).connect(this.master);
    // Slow motion stretches the one-shots, so they need longer before the panner goes.
    setTimeout(() => {
      panner.disconnect();
      dull.disconnect();
    }, 2000 / this.pitch);
    return gain;
  }

  /** A filter dulling a sound at `at` for how far off it is in the snow (see SNOW_HUSH); a plain pass without snow. */
  private dulled(at: THREE.Vector3): AudioNode {
    if (this.snow <= 0.001) return new GainNode(this.ctx, { gain: 1 });
    return new BiquadFilterNode(this.ctx, { type: 'lowpass', frequency: this.dullAt(at.distanceTo(this.ear)), Q: 0.5 });
  }

  private noiseBurst(out: AudioNode, type: BiquadFilterType, freq: number, q: number, peak: number, decay: number, delay = 0): void {
    // Slow motion: lower and longer.
    freq *= this.pitch;
    decay /= this.pitch;
    delay /= this.pitch;
    const t = this.ctx.currentTime + delay;
    const src = new AudioBufferSourceNode(this.ctx, { buffer: this.noise, playbackRate: this.pitch });
    const env = envelope(this.ctx, t, peak, decay);
    src.connect(new BiquadFilterNode(this.ctx, { type, frequency: freq, Q: q })).connect(env).connect(out);
    src.start(t, Math.random() * (this.noise.duration - decay - 0.1), decay + 0.05);
  }

  private tone(out: AudioNode, type: OscillatorType, freq: number, peak: number, decay: number, delay = 0): void {
    freq *= this.pitch;
    decay /= this.pitch;
    delay /= this.pitch;
    const t = this.ctx.currentTime + delay;
    const osc = new OscillatorNode(this.ctx, { type, frequency: freq });
    osc.connect(envelope(this.ctx, t, peak, decay)).connect(out);
    osc.start(t);
    osc.stop(t + decay + 0.05);
  }

  private sweep(out: AudioNode, type: OscillatorType, from: number, to: number, peak: number, decay: number): void {
    from *= this.pitch;
    to *= this.pitch;
    decay /= this.pitch;
    const t = this.ctx.currentTime;
    const osc = new OscillatorNode(this.ctx, { type, frequency: from });
    osc.frequency.exponentialRampToValueAtTime(to, t + decay);
    osc.connect(envelope(this.ctx, t, peak, decay)).connect(out);
    osc.start(t);
    osc.stop(t + decay + 0.05);
  }
}

/** Gain node with a fast attack and exponential decay starting at `t`. */
function envelope(ctx: AudioContext, t: number, peak: number, decay: number): GainNode {
  const g = new GainNode(ctx, { gain: 0 });
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  return g;
}

function whiteNoise(ctx: AudioContext, seconds: number): AudioBuffer {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

/** A honk's pattern, at random by its weight (see HONKS.patterns). */
function pickHonk(): HonkPattern {
  const weights = Object.entries(HONKS.patterns) as [HonkPattern, number][];
  let roll = Math.random() * weights.reduce((sum, [, w]) => sum + w, 0);
  for (const [pattern, weight] of weights) if ((roll -= weight) < 0) return pattern;
  return weights[weights.length - 1][0];
}

function softClip(): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * 2.5);
  }
  return curve;
}

/** Up to `n` of `items`, different ones, picked at random. */
function pick<T>(items: readonly T[], n: number): T[] {
  const pool = items.slice();
  for (let i = 0; i < Math.min(n, pool.length); i++) {
    const j = i + Math.floor(Math.random() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, n);
}

function between([lo, hi]: readonly [number, number]): number {
  return lo + Math.random() * (hi - lo);
}
