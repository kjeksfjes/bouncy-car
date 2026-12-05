/**
 * Car horns: an electric horn's electromagnet makes its diaphragm slap many times a second, and
 * each slap rings the horn's own resonances (the diaphragm, the trumpet's flare). So the source
 * is a train of sharp pulses (every harmonic as strong: `harmonics` of them), never quite even
 * (`jitter`: the pitch wanders by this share, noise below `jitterHz`), through a bank of
 * resonances (`formants`: [Hz, Q, gain]), saturation (`drive`, `clip`: it's what makes it sound
 * like metal) and a high-pass at `lowCut` (a horn makes no bass).
 *
 * A car carries two horns a major third apart (`interval`), its low one at `own` Hz on the
 * player's car and at `low` Hz on the others (between these, per car). Each press comes up over
 * `attack` s, at pitch at once (a `scoop` up from flat over `scoopTime` s sounds like a toy), and
 * dies over `release` s. Patterns (`patterns`): presses as [start, length] in s, a quick
 * honk-honk, one long blast, or a honk-honk then a long one. No two honks quite alike: each
 * press's length is stretched by a factor in `vary.length`, each pause between presses by one in
 * `vary.gap`. Feel values, picked by ear from side-by-side renders (deeper horns won, three times
 * over: over 410/515 Hz, then over 320–360 Hz, then 250 Hz over 289; and then the warm
 * resonances over brighter, harsher and more nasal ones).
 */
export const HORN = {
  own: 250,
  low: [232, 270] as const,
  interval: 1.26,
  harmonics: 40,
  jitter: 0.004,
  jitterHz: 60,
  formants: [
    [380, 1.2, 1],
    [1000, 2.5, 0.65],
    [2200, 3, 0.6],
    [3200, 4, 0.3],
  ] as const,
  /** How hard the slaps ring the resonances (into the saturation), and the saturation's drive. */
  into: 0.5,
  drive: 4,
  clip: 3,
  lowCut: 200,
  /** Brings the horn up to about full scale at `level` 1 (by a render: the bank's output is quiet). */
  makeUp: 0.63,
  attack: 0.008,
  release: 0.03,
  scoop: 0,
  scoopTime: 0.036,
  patterns: {
    double: [
      [0, 0.15],
      [0.25, 0.22],
    ],
    long: [[0, 1.7]],
    doubleLong: [
      [0, 0.15],
      [0.25, 0.18],
      [0.55, 1.3],
    ],
  } as Record<HonkPattern, readonly Press[]>,
  vary: { length: [0.65, 1.4], gap: [0.8, 1.3] } as const,
};

export type HonkPattern = 'double' | 'long' | 'doubleLong';

/** A press of the horn: [start, length] in s. */
export type Press = readonly [number, number];

/** A car's horns (see HORN): their pitches (Hz), the player's car's if `own`. */
export function hornTones(own = false): number[] {
  const H = HORN;
  const low = own ? H.own : between(H.low);
  return [low, low * H.interval];
}

/** A honk under way: its end (context time), and a way to bend its pitch (Doppler, slow motion). */
export interface Honk {
  end: number;
  /** Bends the whole honk by `factor` (1: as built), easing there from `when`. */
  bend(factor: number, when: number): void;
}

/**
 * Sounds `pattern` (one of HORN.patterns, or presses of its own) on horns of these `tones` (Hz)
 * into `out`, about `level` loud at its peak, varied (see HORN.vary).
 * @param noise white noise, for the slaps' unevenness
 */
export function honk(
  ctx: BaseAudioContext,
  out: AudioNode,
  noise: AudioBuffer,
  tones: readonly number[],
  pattern: HonkPattern | readonly Press[],
  level: number,
): Honk {
  const H = HORN;
  const now = ctx.currentTime;
  const presses = varied(typeof pattern === 'string' ? H.patterns[pattern] : pattern);
  const end = now + Math.max(...presses.map(([t, len]) => t + len)) + H.release * 4;
  const horn = hornGraph(ctx, out, noise, tones);
  for (const [t, len] of presses) {
    horn.press(now + t, level);
    horn.envelope.gain.setValueAtTime(level, now + t + len);
    horn.envelope.gain.linearRampToValueAtTime(0, now + t + len + H.release);
  }
  horn.stop(end);
  return { end, bend: horn.bend };
}

/** `presses` as some driver would press them this time: lengths and pauses varied (see HORN.vary). */
function varied(presses: readonly Press[]): [number, number][] {
  const { length, gap } = HORN.vary;
  const out: [number, number][] = [];
  let at = 0;
  presses.forEach(([start, len], i) => {
    if (i > 0) at += (start - presses[i - 1][0] - presses[i - 1][1]) * between(gap);
    const pressed = len * between(length);
    out.push([at, pressed]);
    at += pressed;
  });
  return out;
}

function between([lo, hi]: readonly [number, number]): number {
  return lo + Math.random() * (hi - lo);
}

/** A horn held down (see holdHorn): sounding until let go. */
export interface HeldHorn {
  /** Lets go of it: it dies away over HORN.release s and is done. */
  release(): void;
  bend(factor: number, when: number): void;
}

/** Starts horns of these `tones` (Hz) sounding into `out`, `level` loud, until let go (see HeldHorn). */
export function holdHorn(ctx: BaseAudioContext, out: AudioNode, noise: AudioBuffer, tones: readonly number[], level: number): HeldHorn {
  const H = HORN;
  const horn = hornGraph(ctx, out, noise, tones);
  horn.press(ctx.currentTime, level);
  return {
    release() {
      const now = ctx.currentTime;
      horn.envelope.gain.cancelScheduledValues(now);
      horn.envelope.gain.setValueAtTime(horn.envelope.gain.value, now);
      horn.envelope.gain.linearRampToValueAtTime(0, now + H.release);
      horn.stop(now + H.release * 4);
    },
    bend: horn.bend,
  };
}

/** The horns' sound (see HORN), silent until pressed: their oscillators, the envelope over them. */
function hornGraph(ctx: BaseAudioContext, out: AudioNode, noise: AudioBuffer, tones: readonly number[]) {
  const H = HORN;
  const now = ctx.currentTime;

  // The horn's resonances, rung by the slaps.
  const body = new GainNode(ctx, { gain: 1 });
  const sum = new GainNode(ctx, { gain: 1 });
  for (const [frequency, Q, gain] of H.formants) {
    // A band-pass peaks at 0 dB: make up roughly √Q.
    body
      .connect(new BiquadFilterNode(ctx, { type: 'bandpass', frequency, Q }))
      .connect(new GainNode(ctx, { gain: gain * Math.sqrt(Q) }))
      .connect(sum);
  }
  const envelope = new GainNode(ctx, { gain: 0 });
  sum
    .connect(new GainNode(ctx, { gain: H.drive }))
    .connect(new WaveShaperNode(ctx, { curve: softClip(H.clip), oversample: '2x' }))
    .connect(new BiquadFilterNode(ctx, { type: 'highpass', frequency: H.lowCut, Q: 0.7 }))
    .connect(new GainNode(ctx, { gain: H.makeUp }))
    .connect(envelope)
    .connect(out);

  // The slaps never come quite evenly: the pitch wanders a little, cycle to cycle.
  const jitter = new AudioBufferSourceNode(ctx, { buffer: noise, loop: true });
  const wander = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: H.jitterHz, Q: 0.7 });
  jitter.connect(wander);
  const wave = pulseWave(ctx);
  const oscillators = tones.map((tone) => {
    const osc = new OscillatorNode(ctx, { periodicWave: wave, frequency: tone });
    wander.connect(new GainNode(ctx, { gain: tone * H.jitter })).connect(osc.frequency);
    // Two horns together are each a little quieter.
    osc.connect(new GainNode(ctx, { gain: H.into / Math.sqrt(tones.length) })).connect(body);
    osc.start(now);
    return osc;
  });
  jitter.start(now, Math.random() * noise.duration);
  oscillators[0].onended = () => {
    body.disconnect();
    sum.disconnect();
    envelope.disconnect();
  };

  return {
    envelope,
    /** A press at `at`: up to `level` over HORN.attack, its pitch coming up from flat. */
    press(at: number, level: number) {
      envelope.gain.setValueAtTime(0, at);
      envelope.gain.linearRampToValueAtTime(level, at + H.attack);
      oscillators.forEach((osc, i) => {
        osc.frequency.setValueAtTime(tones[i] * (1 - H.scoop), at);
        osc.frequency.setTargetAtTime(tones[i], at, H.scoopTime / 3);
      });
    },
    stop(at: number) {
      for (const osc of oscillators) osc.stop(at);
      jitter.stop(at);
    },
    bend(factor: number, when: number) {
      const cents = 1200 * Math.log2(factor);
      for (const osc of oscillators) osc.detune.setTargetAtTime(cents, when, 0.03);
    },
  };
}

/** A sharp pulse each cycle: every harmonic as strong (see HORN.harmonics). */
function pulseWave(ctx: BaseAudioContext): PeriodicWave {
  const n = HORN.harmonics;
  const real = new Float32Array(n + 1);
  const imag = new Float32Array(n + 1);
  for (let i = 1; i <= n; i++) real[i] = 1;
  return new PeriodicWave(ctx, { real, imag });
}

/** tanh saturation, `k` hard, scaled to reach ±1. */
function softClip(k: number): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * k) / Math.tanh(k);
  }
  return curve;
}
