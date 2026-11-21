import * as THREE from 'three';
import { DESERT_WIND } from './biome';

/**
 * A sandstorm now and then in the desert (bc-077.1): rare, a set piece rather than weather. It
 * rises over `rise` s (the wind first, the haze closing in after it), holds at its worst for
 * `hold` s, eases over `ease` s and leaves a thin haze that clears over `linger` s. Feel values.
 *
 * It comes by chance while the camera is in the desert (dryness over `desert`), on average once
 * every `every` s spent there, never sooner than `calm` s after the last one (or the start).
 * Its wind blows along the desert's wind at `wind` m/s, in gusts of ± `gust` of it (three slow
 * waves of `periods` s), its heading wandering by ± `veer` rad.
 */
const SANDSTORM = {
  rise: 25,
  hold: 90,
  ease: 30,
  linger: 40,
  desert: 0.9,
  every: 900,
  calm: 300,
  wind: 18,
  gust: 0.4,
  periods: [6.1, 2.7, 1.3] as const,
  veer: 0.25,
};

type Stage = 'none' | 'rising' | 'holding' | 'easing' | 'lingering';

/** How a sandstorm stands now (see SANDSTORM): its strength each frame and its wind. */
export class Sandstorm {
  private stage: Stage = 'none';
  /** Seconds into the current stage. */
  private time = 0;
  private clock = 0;
  /** Seconds since the last storm ended (or the start), for SANDSTORM.calm. */
  private quiet = 0;
  /**
   * How strong it is now, 0 (none) .. 1 (at its worst): the wind's share. The haze lags behind it
   * (see `haze`), as the dust takes a while to rise and to settle.
   */
  level = 0;
  /** How thick the dust is in the air, 0 .. 1: up behind the wind, down slowly after it. */
  haze = 0;
  private readonly windNow = new THREE.Vector3();

  /** Whether a storm is going (not counting its lingering haze). */
  get active(): boolean {
    return this.stage === 'rising' || this.stage === 'holding' || this.stage === 'easing';
  }

  /** Dev: starts a storm now, or sends a going one on its way (easing off). */
  toggle(): boolean {
    if (this.active) {
      this.stage = 'easing';
      this.time = SANDSTORM.ease * (1 - this.level);
      return false;
    }
    this.stage = 'rising';
    this.time = SANDSTORM.rise * this.level;
    return true;
  }

  /**
   * @param dt game time (s)
   * @param dryness how far toward the desert the camera is (0 .. 1)
   */
  update(dt: number, dryness: number): void {
    const S = SANDSTORM;
    this.clock += dt;
    this.time += dt;
    if (this.stage === 'none') {
      this.quiet += dt;
      if (dryness > S.desert && this.quiet > S.calm && Math.random() < dt / S.every) this.toggle();
    }
    if (this.stage === 'rising' && this.time >= S.rise) this.next('holding');
    if (this.stage === 'holding' && this.time >= S.hold) this.next('easing');
    if (this.stage === 'easing' && this.time >= S.ease) this.next('lingering');
    if (this.stage === 'lingering' && this.time >= S.linger) {
      this.next('none');
      this.quiet = 0;
    }
    const smooth = THREE.MathUtils.smoothstep;
    this.level =
      this.stage === 'rising' ? smooth(this.time, 0, S.rise) : this.stage === 'holding' ? 1 : this.stage === 'easing' ? 1 - smooth(this.time, 0, S.ease) : 0;
    // The dust follows the wind up a little behind it, and settles slowly after it (the linger).
    const goal = this.stage === 'lingering' ? 0.25 * (1 - smooth(this.time, 0, S.linger)) : this.level;
    const rate = goal > this.haze ? 0.35 : 0.08;
    this.haze += (goal - this.haze) * (1 - Math.exp(-rate * dt));
    if (this.stage === 'none' && this.haze < 0.002) this.haze = 0;
  }

  private next(stage: Stage): void {
    this.stage = stage;
    this.time = 0;
  }

  /** The storm's wind now (m/s), along the desert's wind, gusting and wandering; scale it by `level`. */
  wind(): THREE.Vector3 {
    const S = SANDSTORM;
    const t = this.clock;
    const wave = (i: number, phase: number) => Math.sin((t / S.periods[i]) * 2 * Math.PI + phase);
    const gust = 1 + S.gust * (0.5 * wave(0, 0) + 0.3 * wave(1, 1.7) + 0.2 * wave(2, 0.4));
    const turn = S.veer * Math.sin(t / 19);
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    return this.windNow.set(DESERT_WIND.x * c - DESERT_WIND.y * s, 0, DESERT_WIND.x * s + DESERT_WIND.y * c).multiplyScalar(S.wind * gust);
  }
}
