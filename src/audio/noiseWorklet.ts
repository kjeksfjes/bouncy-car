/**
 * AudioWorklet processor for white noise that never repeats: fresh random samples every block, for
 * the sounds that run on and on (the rush of air, the storm). A looped noise buffer repeats, and the
 * ear picks the repeat up as a rhythm in long, steady noise within a few loops. Each node is its
 * own noise, so two of them (left and right) don't match. Loaded from a Blob URL like the engine's
 * (see loadNoiseWorklet).
 */
const SOURCE = /* js */ `
class WhiteNoise extends AudioWorkletProcessor {
  process(_inputs, outputs) {
    for (const channel of outputs[0]) {
      for (let i = 0; i < channel.length; i++) channel[i] = Math.random() * 2 - 1;
    }
    return true;
  }
}
registerProcessor('white-noise', WhiteNoise);
`;

export const NOISE_PROCESSOR = 'white-noise';

export function loadNoiseWorklet(ctx: AudioContext): Promise<void> {
  const url = URL.createObjectURL(new Blob([SOURCE], { type: 'application/javascript' }));
  return ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
}

/** A running source of never-repeating white noise, one channel (the worklet must be loaded). */
export function noiseNode(ctx: AudioContext): AudioWorkletNode {
  return new AudioWorkletNode(ctx, NOISE_PROCESSOR, { numberOfInputs: 0, outputChannelCount: [1] });
}
