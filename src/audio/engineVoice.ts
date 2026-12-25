import * as THREE from 'three';
import { SHIFT_RPM, IDLE_RPM, gearRpm } from '../vehicle/engineRevs';
import type { Car } from '../vehicle/car';
import { Drivetrain } from '../vehicle/drivetrain';
import { engineLab } from './engineLab';
import type { EngineTune } from './engineTunes';
import { ENGINE_PROCESSOR } from './engineWorklet';

/** One car's engine sound. */
export interface EngineVoice {
  /**
   * Once per frame.
   * @param pitch slow motion lowers the engine (see AudioEngine.setTimeScale)
   * @param doppler bends its pitch as the car comes and goes (see AudioEngine.doppler)
   * @param level how loud it is at full throttle (0 silences it)
   */
  update(dt: number, car: Car, pitch: number, doppler: number, level: number): void;
  /** An afterfire pop in the pipe of `side` (−1 left, 1 right), `strength` 0..1 (see Afterfire). */
  afterfire(side: number, strength: number): void;
  dispose(): void;
}

/** The pedal that drives the car: the brake drives it backwards, unless it only holds the car. */
function drivingPedal(car: Car): number {
  const backing = car.forwardSpeed < 1 && !car.lastInput.holdStill;
  return Math.max(car.lastInput.throttle, backing ? car.lastInput.brake : 0);
}

/**
 * The pulse engine's exhaust after the pulses (see engineWorklet.ts), the same for every tune (see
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

/** An engine synthesised from its combustion pulses alone, in any tune. */
export class PulseVoice implements EngineVoice {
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
  private rpm = IDLE_RPM;
  /** When a dying engine stops sputtering (context time); 0 while it runs or once it's stopped. */
  private stallUntil = 0;
  private wasAlive = true;

  constructor(
    private readonly ctx: BaseAudioContext,
    out: AudioNode,
    private readonly tune: EngineTune,
  ) {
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
      .connect(out);
    // A failing engine's rod knock: mechanical, heard through the block rather than the exhaust.
    split
      .connect(new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 1800, Q: 2 }), 1)
      .connect(new GainNode(ctx, { gain: 3 }))
      .connect(this.engineGain);
  }

  update(dt: number, car: Car, pitch: number, doppler: number, level: number): void {
    const now = this.ctx.currentTime;
    const speed = Math.abs(car.forwardSpeed);
    const throttle = drivingPedal(car);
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
    this.engine.parameters.get('rpm')!.setTargetAtTime(this.rpm * this.tune.revs * pitch * doppler, now, 0.03);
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
    this.engineGain.gain.setTargetAtTime(level * alive * loud, now, 0.08);
  }

  afterfire(side: number, strength: number): void {
    this.engine.port.postMessage({ pop: side < 0 ? 0 : 1, strength });
  }

  dispose(): void {
    this.engine.port.postMessage('stop');
    this.engine.disconnect();
    this.engineGain.disconnect();
    this.bias.stop();
  }
}

/**
 * The player's engine after its pulses, in two layers: the body (the weight, clean) and the bark
 * (everything above it, saturated), balanced so its tone follows the reference recording's from
 * idle to flat out. Feel values. Pairs are at idle and at the shift point.
 */
const PLAYER = {
  /** Where the body ends and the bark begins (Hz). */
  split: 200,
  /** The chest resonance in the body (Hz, dB). */
  chest: { at: 85, q: 0.8, gain: [5, 3] as const },
  /** The body's level on a shut throttle and at full load. */
  body: { shut: 1.1, open: 1.9 },
  /** Into the bark's saturation: more is grittier; and its level after it, shut and at full load. */
  drive: { shut: 0.5, open: 1.1 },
  bark: { shut: 0.6, open: 0.85 },
  /** The growl (Hz, climbing with the revs), and its boost at full load (dB). */
  growl: { at: [380, 620] as const, q: 0.8, open: 5 },
  /** The roar above it (dB): a shelf, shut and at full load. */
  roar: { at: 1100, shut: -8, open: 2 },
  /** The muffler's cutoff (Hz): at idle on a shut throttle, and what revs and load open it by. */
  muffler: { shut: 700, revs: 900, load: 2300 },
  /** Loudness on a shut throttle (idle, high revs, and more by engine braking) and at full load. */
  loud: { shut: [0.8, 0.9] as const, overrun: 0.2, open: [0.8, 1] as const },
  level: 1.35,
};

/**
 * The player's engine: the pulse engine through a tone that follows the load and the revs (see
 * PLAYER), turning as its own Drivetrain says. All its pitch comes from one crank, so it climbs
 * without a step.
 */
export class PlayerVoice implements EngineVoice {
  private readonly drivetrain = new Drivetrain();
  private readonly engine: AudioWorkletNode;
  private readonly chest: BiquadFilterNode;
  private readonly body: GainNode;
  private readonly growl: BiquadFilterNode;
  private readonly drive: GainNode;
  private readonly roar: BiquadFilterNode;
  private readonly muffler: BiquadFilterNode[];
  private readonly bark: GainNode;
  private readonly knock: GainNode;
  private readonly out: GainNode;

  constructor(
    private readonly ctx: BaseAudioContext,
    out: AudioNode,
    tune: EngineTune,
  ) {
    const P = PLAYER;
    this.engine = new AudioWorkletNode(ctx, ENGINE_PROCESSOR, { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { tune: tune.pulses } });
    const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    this.engine.connect(split);
    this.out = new GainNode(ctx, { gain: 0 });
    this.chest = new BiquadFilterNode(ctx, { type: 'peaking', frequency: P.chest.at, Q: P.chest.q, gain: P.chest.gain[0] });
    this.body = new GainNode(ctx, { gain: 0 });
    // Web Audio's low- and high-pass Q is in dB; −3 dB is a flat (Butterworth) corner.
    split
      .connect(new BiquadFilterNode(ctx, { type: 'highpass', frequency: 28, Q: -3 }), 0)
      .connect(this.chest)
      .connect(new BiquadFilterNode(ctx, { type: 'lowpass', frequency: P.split, Q: -3 }))
      .connect(this.body)
      .connect(this.out);
    this.growl = new BiquadFilterNode(ctx, { type: 'peaking', frequency: P.growl.at[0], Q: P.growl.q, gain: 0 });
    this.drive = new GainNode(ctx, { gain: P.drive.shut });
    this.roar = new BiquadFilterNode(ctx, { type: 'highshelf', frequency: P.roar.at, gain: P.roar.shut });
    this.muffler = [0, 1].map(() => new BiquadFilterNode(ctx, { type: 'lowpass', frequency: P.muffler.shut, Q: -3 }));
    this.bark = new GainNode(ctx, { gain: 0 });
    split
      .connect(new BiquadFilterNode(ctx, { type: 'highpass', frequency: P.split, Q: -3 }), 0)
      .connect(this.growl)
      .connect(this.drive)
      .connect(new WaveShaperNode(ctx, { curve: softClip(), oversample: '2x' }))
      .connect(this.roar)
      .connect(this.muffler[0])
      .connect(this.muffler[1])
      .connect(this.bark)
      .connect(this.out);
    // A failing engine's rod knock, through the block rather than the exhaust.
    this.knock = new GainNode(ctx, { gain: 3 });
    split.connect(new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 1800, Q: 2 }), 1).connect(this.knock).connect(this.out);
    this.out.connect(out);
  }

  update(dt: number, car: Car, pitch: number, doppler: number, level: number): void {
    const P = PLAYER;
    const now = this.ctx.currentTime;
    const D = this.drivetrain;
    let spin = 0;
    for (const tyre of car.tyres) if (tyre.attached && tyre.grounded && tyre.driven) spin = Math.max(spin, tyre.spin);
    D.update(dt, {
      speed: car.forwardSpeed,
      spin,
      throttle: engineLab.throttle ?? drivingPedal(car),
      grounded: car.groundedWheels > 0,
      neutral: engineLab.neutral,
      alive: car.engineAlive,
    });
    const rpm = engineLab.rpm ?? D.rpm;
    const load = engineLab.load ?? D.load;
    const overrun = engineLab.load === null ? D.overrun : 0;
    engineLab.now = { rpm, load, overrun, gear: D.gear };
    const revs = THREE.MathUtils.clamp((rpm - IDLE_RPM) / (SHIFT_RPM - IDLE_RPM), 0, 1);
    const { lerp } = THREE.MathUtils;
    const byRevs = (pair: readonly [number, number]) => lerp(pair[0], pair[1], revs);
    const to = (param: AudioParam, value: number, ease = 0.05) => param.setTargetAtTime(value, now, ease);
    const engine = (name: string) => this.engine.parameters.get(name)!;
    to(engine('rpm'), rpm * pitch * doppler, 0.02);
    to(engine('load'), load, 0.03);
    to(engine('health'), car.engineAlive ? 1 : 0, 0.1);
    const on = engineLab.layers;
    to(this.chest.gain, byRevs(P.chest.gain));
    to(this.body.gain, on.body ? lerp(P.body.shut, P.body.open, load) : 0);
    to(this.growl.frequency, byRevs(P.growl.at) * pitch);
    to(this.growl.gain, P.growl.open * load);
    to(this.drive.gain, lerp(P.drive.shut, P.drive.open, load));
    to(this.roar.gain, lerp(P.roar.shut, P.roar.open, load));
    for (const filter of this.muffler) to(filter.frequency, (P.muffler.shut + P.muffler.revs * revs + P.muffler.load * load) * pitch);
    to(this.bark.gain, on.bark ? lerp(P.bark.shut, P.bark.open, load) : 0);
    to(this.knock.gain, on.knock ? 3 : 0);
    // Wound down to a stop, it's silent.
    const turning = THREE.MathUtils.smoothstep(rpm, 80, 400);
    to(this.out.gain, level * P.level * turning * lerp(byRevs(P.loud.shut) + P.loud.overrun * overrun, byRevs(P.loud.open), load));
  }

  afterfire(side: number, strength: number): void {
    this.engine.port.postMessage({ pop: side < 0 ? 0 : 1, strength });
  }

  dispose(): void {
    this.engine.port.postMessage('stop');
    this.engine.disconnect();
    this.out.disconnect();
    engineLab.now = null;
  }
}

/** Soft saturation, for the engine's grit and a crash's weight. */
export function softClip(): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * 2.5);
  }
  return curve;
}
