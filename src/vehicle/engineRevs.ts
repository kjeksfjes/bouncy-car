/** Simulated gearbox, for the engine's pitch and the exhaust's afterfire: upper speed (m/s) of each gear. */
export const GEAR_TOPS = [9, 17, 27, 40, 70];
export const IDLE_RPM = 750;
export const SHIFT_RPM = 5800;

/** The revs at road speed `speed` (m/s) through the gears, a little higher with `throttle` (0..1) open. */
export function gearRpm(speed: number, throttle: number): number {
  let lo = 0;
  for (const hi of GEAR_TOPS) {
    if (speed <= hi) {
      const t = (speed - lo) / (hi - lo);
      // First gear starts from idle; higher gears pick up where the last shift dropped them.
      const floor = lo === 0 ? IDLE_RPM : SHIFT_RPM * 0.6;
      return floor + t * (SHIFT_RPM - floor) + throttle * 300;
    }
    lo = hi;
  }
  return SHIFT_RPM;
}
