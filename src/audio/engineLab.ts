/**
 * Dev: the player's engine held at chosen revs, load or throttle, and its layers one by one, to
 * hear each on its own (see EngineLabPanel). Off, the car runs its engine as usual.
 */
export const ENGINE_LAYERS = ['body', 'bark', 'knock'] as const;
export type EngineLayer = (typeof ENGINE_LAYERS)[number];

export const engineLab = {
  /** Held at this, or null to follow the car. `throttle` works the engine as the pedal would. */
  rpm: null as number | null,
  load: null as number | null,
  throttle: null as number | null,
  /** Out of gear: the throttle revs the engine freely, whatever the car does. */
  neutral: false,
  /** Which layers sound (see PLAYER in engineVoice.ts). */
  layers: { body: true, bark: true, knock: true } as Record<EngineLayer, boolean>,
  /** What the engine is doing now, for the panel; null while it isn't sounding (or it's the legacy one, which this doesn't reach). */
  now: null as { rpm: number; load: number; overrun: number; gear: number } | null,
};

/** Everything held or silenced is let go again. */
export function resetEngineLab(): void {
  Object.assign(engineLab, { rpm: null, load: null, throttle: null, neutral: false });
  for (const layer of ENGINE_LAYERS) engineLab.layers[layer] = true;
}
