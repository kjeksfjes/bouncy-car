import * as THREE from 'three';

/**
 * A sandstorm now and then in the desert (bc-077.1): rare, a set piece rather than weather, a
 * wall of dust rolling in. Feel values.
 *
 * Its stages: the wall forms on the horizon `approach.from` m away (inside the ≈800 m past which the
 * scene's haze swallows everything) and rolls in over `approach.time`
 * s (the wind freshening to `approach.breeze` of the storm's meanwhile, the air ahead of it browning
 * and the sun dimming up to `approach.tint` of the storm's, see `tint`); within `gust` m of the
 * camera its gust front hits (the wind at `gustLevel`); it swallows the view, the dust closing in
 * over `rise` s; the storm holds at its worst for `hold` s, then eases over `ease` s as the wall
 * moves off the other way (out to `approach.from` m), and leaves a thin haze that clears over
 * `linger` s. The haze starts closing in once the wall is within `hazeFrom` m.
 *
 * It comes by chance while the camera is in the desert (dryness over `desert`), on average once
 * every `every` s spent there, never sooner than `calm` s after the last one (or the start).
 * It comes from `from` (horizontal: downhill and a little across, so a car driving down the
 * mountain sees it coming and drives into it), its wind blowing the other way at `wind` m/s in
 * gusts of ± `gust` of it (three slow waves of `periods` s), its heading wandering by ± `veer` rad.
 */
const SANDSTORM = {
  approach: { from: 550, time: 45, breeze: 0.25, tint: 0.55 },
  gust: 90,
  gustLevel: 0.75,
  hazeFrom: 140,
  rise: 6,
  hold: 90,
  ease: 30,
  linger: 40,
  desert: 0.9,
  every: 900,
  calm: 300,
  from: new THREE.Vector3(-0.35, 0, -1).normalize(),
  wind: 18,
  gustiness: 0.4,
  periods: [6.1, 2.7, 1.3] as const,
  veer: 0.25,
};

type Stage = 'none' | 'approaching' | 'rising' | 'holding' | 'easing' | 'lingering';

/** How a sandstorm stands now (see SANDSTORM): its strength each frame, its wind and its wall. */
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
  /**
   * How far the storm's colour and gloom reach (0 .. 1, at least `haze`): the air ahead of its wall
   * turning brown and the sun dimming as it rolls in (up to `approach.tint`), the view still clear.
   */
  tint = 0;
  /** The way the storm comes from (horizontal, unit): its wall stands that way while it rolls in. */
  readonly from = SANDSTORM.from;
  /** Its wall: how far off (m, the way `wallFrom` points) or null with none, and how much of it shows. */
  wallDistance: number | null = null;
  readonly wallFrom = new THREE.Vector3();
  wallFade = 0;
  private readonly windNow = new THREE.Vector3();

  /** Whether a storm is going (not counting its lingering haze). */
  get active(): boolean {
    return this.stage !== 'none' && this.stage !== 'lingering';
  }

  /** Dev: brings a storm in (its wall on the horizon), or sends a going one on its way (easing off). */
  toggle(): boolean {
    if (this.active && this.stage !== 'easing') {
      this.next('easing');
      return false;
    }
    this.next('approaching');
    return true;
  }

  /**
   * @param dt game time (s)
   * @param dryness how far toward the desert the camera is (0 .. 1)
   */
  update(dt: number, dryness: number): void {
    const S = SANDSTORM;
    const A = S.approach;
    this.clock += dt;
    this.time += dt;
    if (this.stage === 'none') {
      this.quiet += dt;
      if (dryness > S.desert && this.quiet > S.calm && Math.random() < dt / S.every) this.toggle();
    }
    if (this.stage === 'approaching' && this.time >= A.time) this.next('rising');
    if (this.stage === 'rising' && this.time >= S.rise) this.next('holding');
    if (this.stage === 'holding' && this.time >= S.hold) this.next('easing');
    if (this.stage === 'easing' && this.time >= S.ease) this.next('lingering');
    if (this.stage === 'lingering' && this.time >= S.linger) {
      this.next('none');
      this.quiet = 0;
    }
    const smooth = THREE.MathUtils.smoothstep;
    // The wall: rolling in steadily, then moving off the other way as the storm passes.
    this.wallDistance = null;
    if (this.stage === 'approaching') {
      this.wallDistance = A.from * (1 - this.time / A.time);
      this.wallFrom.copy(this.from);
      // Forming on the horizon, as the air ahead of it browns and clears (see tint).
      this.wallFade = smooth(this.time, 0, 12);
    } else if (this.stage === 'easing') {
      this.wallDistance = A.from * smooth(this.time, 0, S.ease);
      this.wallFrom.copy(this.from).negate();
      // Coming out of the clearing dust.
      this.wallFade = 1 - this.haze;
    }
    // The wind: freshening as the wall comes, a gust front just ahead of it, then the storm.
    let level = 0;
    let goal = 0;
    let rate = 0.35;
    if (this.stage === 'approaching') {
      const d = this.wallDistance!;
      level = Math.max(A.breeze * smooth(this.time, 0, A.time), S.gustLevel * (1 - smooth(d, S.gust * 0.3, S.gust)));
      // Thick by the time the wall reaches the camera (it fades out there).
      goal = 1 - smooth(d, 0, S.hazeFrom);
      rate = 2.5;
    } else if (this.stage === 'rising') {
      level = THREE.MathUtils.lerp(S.gustLevel, 1, smooth(this.time, 0, S.rise));
      goal = 1;
      rate = 1.2;
    } else if (this.stage === 'holding') {
      level = goal = 1;
    } else if (this.stage === 'easing') {
      level = goal = 1 - smooth(this.time, 0, S.ease);
      rate = 0.08;
    } else if (this.stage === 'lingering') {
      goal = 0.25 * (1 - smooth(this.time, 0, S.linger));
      rate = 0.08;
    }
    this.level = level;
    this.haze += (goal - this.haze) * (1 - Math.exp(-rate * dt));
    if (this.stage === 'none' && this.haze < 0.002) this.haze = 0;
    // Early: the air before the wall browns while it's still far off; it stays so through the storm
    // (under its dust) and clears as it passes.
    const ahead =
      this.stage === 'approaching'
        ? A.tint * smooth(this.time, 0, 12)
        : this.stage === 'rising' || this.stage === 'holding'
          ? A.tint
          : this.stage === 'easing'
            ? A.tint * (1 - smooth(this.time, 0, S.ease))
            : 0;
    this.tint = Math.max(this.haze, ahead);
  }

  private next(stage: Stage): void {
    this.stage = stage;
    this.time = 0;
  }

  /** The storm's wind now (m/s), blowing away from where it comes from, gusting and wandering; scale it by `level`. */
  wind(): THREE.Vector3 {
    const S = SANDSTORM;
    const t = this.clock;
    const wave = (i: number, phase: number) => Math.sin((t / S.periods[i]) * 2 * Math.PI + phase);
    const gust = 1 + S.gustiness * (0.5 * wave(0, 0) + 0.3 * wave(1, 1.7) + 0.2 * wave(2, 0.4));
    const turn = S.veer * Math.sin(t / 19);
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const x = -this.from.x;
    const z = -this.from.z;
    return this.windNow.set(x * c - z * s, 0, x * s + z * c).multiplyScalar(S.wind * gust);
  }
}
