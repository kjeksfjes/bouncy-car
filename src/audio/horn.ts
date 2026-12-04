/**
 * Car horns: an electric horn's electromagnet makes its diaphragm slap many times a second, and
 * each slap rings the horn's own resonances (the diaphragm, the trumpet's flare). So the source
 * is a train of sharp pulses (every harmonic as strong: `harmonics` of them), never quite even
 * (`jitter`: the pitch wanders by this share, noise below `jitterHz`), through a bank of
 * resonances (`formants`: [Hz, Q, gain]), light saturation (`drive`, `clip`) and a high-pass at
 * `lowCut` (a small horn makes no bass).
 *
 * A car carries two horns a major third apart (`interval`), its low one at `low` Hz (between
 * these, per car). Each press comes up over `attack` s from `scoop` flat (the diaphragm getting
 * going) to pitch over `scoopTime` s, and dies over `release` s. Patterns (`patterns`): presses
 * as [start, length] in s, a quick honk-honk or one long blast. Feel values, picked by ear from
 * side-by-side renders (deeper horns won over 410/515 Hz).
 */
export const HORN = {
  low: [320, 360] as const,
  interval: 1.26,
  harmonics: 40,
  jitter: 0.02,
  jitterHz: 60,
  formants: [
    [520, 1.4, 1],
    [1150, 3, 0.55],
    [2600, 4, 0.9],
    [3900, 6, 0.35],
  ] as const,
  /** How hard the slaps ring the resonances (into the saturation), and the saturation's drive. */
  into: 0.35,
  drive: 1.6,
  clip: 1.8,
  lowCut: 250,
  /** Brings the horn up to about full scale at `level` 1 (by a render: the bank's output is quiet). */
  makeUp: 2,
  attack: 0.008,
  release: 0.045,
  scoop: 0.05,
  scoopTime: 0.036,
  patterns: {
    double: [
      [0, 0.15],
      [0.25, 0.22],
    ],
    long: [[0, 1.7]],
  } as Record<HonkPattern, readonly (readonly [number, number])[]>,
};

export type HonkPattern = 'double' | 'long';

/** A car's own horns (see HORN): their pitches (Hz). */
export function hornTones(): number[] {
  const H = HORN;
  const low = H.low[0] + Math.random() * (H.low[1] - H.low[0]);
  return [low, low * H.interval];
}

/** A honk under way: its end (context time), and a way to bend its pitch (Doppler, slow motion). */
export interface Honk {
  end: number;
  /** Bends the whole honk by `factor` (1: as built), easing there from `when`. */
  bend(factor: number, when: number): void;
}

/**
 * Sounds `pattern` on horns of these `tones` (Hz) into `out`, about `level` loud at its peak.
 * @param noise white noise, for the slaps' unevenness
 */
export function honk(
  ctx: BaseAudioContext,
  out: AudioNode,
  noise: AudioBuffer,
  tones: readonly number[],
  pattern: HonkPattern,
  level: number,
): Honk {
  const H = HORN;
  const now = ctx.currentTime;
  const presses = H.patterns[pattern];
  const end = now + Math.max(...presses.map(([t, len]) => t + len)) + H.release * 4;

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
    for (const [t] of presses) {
      // Each press starts flat and comes up to pitch.
      osc.frequency.setValueAtTime(tone * (1 - H.scoop), now + t);
      osc.frequency.setTargetAtTime(tone, now + t, H.scoopTime / 3);
    }
    // Two horns together are each a little quieter.
    osc.connect(new GainNode(ctx, { gain: H.into / Math.sqrt(tones.length) })).connect(body);
    osc.start(now);
    osc.stop(end);
    return osc;
  });
  jitter.start(now, Math.random() * noise.duration);
  jitter.stop(end);

  for (const [t, len] of presses) {
    envelope.gain.setValueAtTime(0, now + t);
    envelope.gain.linearRampToValueAtTime(level, now + t + H.attack);
    envelope.gain.setValueAtTime(level, now + t + len);
    envelope.gain.linearRampToValueAtTime(0, now + t + len + H.release);
  }
  oscillators[0].onended = () => {
    body.disconnect();
    sum.disconnect();
  };

  return {
    end,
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
