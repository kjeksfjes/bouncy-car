import { between, type Band, Render } from './cactus';

/** What the hood does, to be heard: let go by its latch, up on its stay, or slammed shut. */
export type HoodMove = 'unlatched' | 'propped' | 'shut';

/**
 * The hood opened and shut by hand (see HingedPanels.open): a big sheet of steel, stiffened
 * underneath, so it thumps more than it rings.
 *
 * Rendered as the cacti's sounds are (see Render in cactus.ts). Feel values: change freely. Each
 * sound: its `layers` (`at` s in; see Band), then `sheet`, the steel sounding with it: that many
 * wide resonances at random spots in `band`, never the same twice. `level` is its peak.
 * - `unlatched`: the catch letting go, the hood popping up against it a moment later.
 * - `propped`: the stay knocking into its slot.
 * - `shut`: the hood's weight landing on its rubbers, the latch catching right after, and the
 *   sheet's last small bounce.
 */
export const HOOD_SOUND: Record<HoodMove, { layers: ({ at: number } & Band)[]; sheet: { at: number; count: number; band: [number, number]; q: number; decay: [number, number]; level: number }; level: number }> = {
  unlatched: {
    layers: [
      { at: 0, f: 1500, q: 1.2, attack: 0.0005, decay: 0.035, level: 0.7 },
      { at: 0.045, f: 1050, q: 1.2, attack: 0.0005, decay: 0.045, level: 0.5 },
      { at: 0.045, f: 210, to: 175, q: 1.3, attack: 0.003, decay: 0.16, level: 0.9 },
    ],
    sheet: { at: 0.045, count: 9, band: [320, 1200], q: 8, decay: [0.1, 0.2], level: 0.16 },
    level: 0.5,
  },
  propped: {
    layers: [
      { at: 0, f: 900, q: 3, attack: 0.0005, decay: 0.045, level: 0.7 },
      { at: 0, f: 330, to: 290, q: 1.5, attack: 0.002, decay: 0.08, level: 0.8 },
    ],
    sheet: { at: 0, count: 6, band: [350, 1000], q: 8, decay: [0.07, 0.13], level: 0.12 },
    level: 0.25,
  },
  shut: {
    layers: [
      { at: 0, f: 115, to: 85, q: 1, attack: 0.003, decay: 0.24, level: 1 },
      { at: 0, f: 260, to: 205, q: 1.2, attack: 0.002, decay: 0.15, level: 0.9 },
      { at: 0.012, f: 1800, q: 1.2, attack: 0.0005, decay: 0.03, level: 0.5 },
      { at: 0.075, f: 230, to: 200, q: 1.3, attack: 0.003, decay: 0.09, level: 0.25 },
    ],
    sheet: { at: 0, count: 14, band: [280, 1400], q: 8, decay: [0.12, 0.26], level: 0.2 },
    level: 0.9,
  },
};

/** How long the longest of them takes to die away (s). */
export const HOOD_SECONDS = 0.5;

/** The hood opened or shut. `pitch` below 1 is slow motion. */
export function hoodSound(ctx: BaseAudioContext, out: AudioNode, move: HoodMove, pitch = 1): void {
  const { layers, sheet, level } = HOOD_SOUND[move];
  const r = new Render(ctx, HOOD_SECONDS);
  for (const layer of layers) r.band(layer.at, layer);
  for (let i = 0; i < sheet.count; i++) {
    r.band(sheet.at, { f: between(sheet.band), q: sheet.q, attack: 0.001, decay: between(sheet.decay), level: sheet.level * (0.5 + Math.random() * 0.5) });
  }
  r.play(out, level, pitch);
}
