import * as THREE from 'three';

/**
 * A sandstorm in the desert (bc-077.1): a set piece rather than weather, a wall of dust rolling
 * in once a descent. Feel values.
 *
 * Its stages: the wall rises `approach.from` m away, out past where anything shows, and rolls in at
 * `approach.speed` m/s, coming out of the distance as it nears (fully there by `approach.shows` of
 * that distance; the wind freshening to `approach.breeze` of the storm's meanwhile, the air ahead
 * of it browning and the sun dimming up to `approach.tint` of the storm's by `approach.browns` of
 * the distance, see `tint`); within `gust` m of the camera its gust front hits (the wind at
 * `gustLevel`); it swallows the view, the dust closing in over `rise` s; the storm holds at its
 * worst for `hold` s, then eases over `ease` s as the wall moves off the other way at the same
 * speed (fading back into the distance as it came), and leaves a thin haze that clears over
 * `linger` s. The haze closes in as the wall comes from `hazeFrom` m to `hazeTo` m, where the wall
 * is about half faded (see StormWall's `near`): full before the wall is gone, so the view never
 * shows the pale sky of a storm not yet all there.
 *
 * It comes as the car passes `at` m downhill (± `vary`, picked afresh each time: never quite at
 * the same dune), driving down past it, not starting below it; once a descent: again only after
 * the car has been back up more than `rearm` m above it.
 * It comes from `from` (horizontal: downhill and a little across, so a car driving down the
 * mountain sees it coming and drives into it), its wind blowing the other way at `wind` m/s in
 * gusts of ± `gust` of it (three slow waves of `periods` s), its heading wandering by ± `veer` rad.
 *
 * It belongs to the desert: it dies out over the last `ends` m before the sand ends ahead of the
 * car. Put somewhere else within `carries` m, still in the desert, the car is still in it.
 */
const SANDSTORM = {
  approach: { from: 2500, speed: 20, shows: 0.55, browns: 0.4, breeze: 0.25, tint: 0.55 },
  gust: 90,
  gustLevel: 0.75,
  hazeFrom: 130,
  hazeTo: 40,
  rise: 6,
  hold: 90,
  ease: 30,
  linger: 40,
  at: 13000,
  vary: 300,
  rearm: 1000,
  from: new THREE.Vector3(-0.35, 0, -1).normalize(),
  wind: 18,
  gustiness: 0.4,
  periods: [6.1, 2.7, 1.3] as const,
  veer: 0.25,
  ends: 400,
  carries: 3000,
};

/** How many spots over SANDSTORM.ends the sand ahead is read at (see Sandstorm.sandAhead). */
const SAND_SAMPLES = 8;

/** Where (m downhill) a storm comes as the car passes (see SANDSTORM.at). */
function pickTrigger(): number {
  return SANDSTORM.at + (Math.random() * 2 - 1) * SANDSTORM.vary;
}

type Stage = 'none' | 'approaching' | 'rising' | 'holding' | 'easing' | 'lingering';

/** How a sandstorm stands now (see SANDSTORM): its strength each frame, its wind and its wall. */
export class Sandstorm {
  private stage: Stage = 'none';
  /** Seconds into the current stage. */
  private time = 0;
  private clock = 0;
  /** Where (m downhill) the next storm comes as the car passes, and where the car was last frame (null: not yet seen). */
  private trigger = pickTrigger();
  private lastDownhill: number | null = null;
  /** Whether passing `trigger` brings a storm (once a descent: see SANDSTORM.rearm). */
  private armed = true;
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
  /** The way the storm comes from (horizontal, unit): its wall stands that way while it rolls in. Turned only by arriveFrom. */
  readonly from = SANDSTORM.from.clone();
  /** The way its wind blows on the whole (horizontal, unit; it gusts and wanders round this: see wind). */
  readonly way = SANDSTORM.from.clone().negate();
  /** Its wall: how far off (m, the way `wallFrom` points) or null with none, and how much of it shows. */
  wallDistance: number | null = null;
  readonly wallFrom = new THREE.Vector3();
  wallFade = 0;
  private readonly windNow = new THREE.Vector3();
  /** Seconds since the wall began moving off (it goes on after the storm's stages), or null while it isn't. */
  private receding: number | null = null;
  /** How thick the dust would be with sand all round (see `haze`). */
  private dust = 0;
  /** Whether this storm dies out where the sand ends: once it has been in the desert (one started elsewhere, a dev key's, blows on there). */
  private native = false;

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
    this.facing(SANDSTORM.from);
    this.next('approaching');
    this.receding = null;
    this.native = false;
    return true;
  }

  /**
   * Dev: a storm rolling in with its wall `distance` m off, the way `from` points (horizontal), its
   * wind turned to blow from there: to drive into it at once.
   */
  arriveFrom(from: THREE.Vector3, distance: number): void {
    this.facing(from);
    this.next('approaching');
    this.receding = null;
    this.native = false;
    this.time = Math.max(0, SANDSTORM.approach.from - distance) / SANDSTORM.approach.speed;
  }

  /** A new run, or the car put somewhere else: clear air at once, and a storm to come as the car next drives down past its place. */
  clear(): void {
    this.end();
    this.trigger = pickTrigger();
    this.lastDownhill = null;
    this.armed = true;
  }

  /** The car is put `distance` m away, in the desert or not: near enough there, a storm goes on as it was; else it stays behind (see clear). */
  carPut(distance: number, inDesert: boolean): void {
    const going = this.stage !== 'none' || this.receding !== null;
    if (!going || !inDesert || distance > SANDSTORM.carries) this.clear();
  }

  /** No storm, at once. */
  private end(): void {
    this.next('none');
    this.receding = null;
    this.native = false;
    this.dust = this.haze = this.tint = this.level = 0;
    this.wallDistance = null;
    this.wallFade = 0;
  }

  /** How much of the next SANDSTORM.ends m down from `downhill` is desert (0..1), by `dryness` (see Biome.dryness). */
  private sandAhead(downhill: number, dryness: (downhill: number) => number): number {
    let sum = 0;
    for (let i = 0; i < SAND_SAMPLES; i++) sum += dryness(downhill + (i / (SAND_SAMPLES - 1)) * SANDSTORM.ends);
    return sum / SAND_SAMPLES;
  }

  private facing(from: THREE.Vector3): void {
    this.from.set(from.x, 0, from.z).normalize();
    this.way.copy(this.from).negate();
  }

  /**
   * @param dt game time (s)
   * @param downhill how far down the mountain the car is (m, −z)
   * @param dryness how much of a desert it is so far down (0..1, see Biome.dryness)
   */
  update(dt: number, downhill: number, dryness: (downhill: number) => number): void {
    const S = SANDSTORM;
    const A = S.approach;
    this.clock += dt;
    this.time += dt;
    // Passing the place where it comes (driving down past it), once a descent.
    const last = this.lastDownhill;
    if (this.armed && last !== null && last < this.trigger && downhill >= this.trigger) {
      this.armed = false;
      if (this.stage === 'none') {
        this.toggle();
        this.native = true;
      }
    }
    if (!this.armed && downhill < this.trigger - S.rearm) {
      this.armed = true;
      this.trigger = pickTrigger();
    }
    this.lastDownhill = downhill;
    if (this.stage === 'approaching' && this.time >= A.from / A.speed) this.next('rising');
    if (this.stage === 'rising' && this.time >= S.rise) this.next('holding');
    if (this.stage === 'holding' && this.time >= S.hold) this.next('easing');
    if (this.stage === 'easing' && this.receding === null) this.receding = 0;
    if (this.stage === 'easing' && this.time >= S.ease) this.next('lingering');
    if (this.stage === 'lingering' && this.time >= S.linger) {
      this.next('none');
    }
    const smooth = THREE.MathUtils.smoothstep;
    // The wall: rolling in steadily out of the distance, then moving off the other way as the
    // storm passes, back into it.
    const outOfDistance = (d: number) => 1 - smooth(d, A.from * A.shows, A.from);
    this.wallDistance = null;
    if (this.receding !== null) {
      this.receding += dt;
      if (this.receding * A.speed >= A.from) this.receding = null;
    }
    if (this.stage === 'approaching') {
      this.wallDistance = Math.max(0, A.from - A.speed * this.time);
      this.wallFrom.copy(this.from);
      this.wallFade = outOfDistance(this.wallDistance);
    } else if (this.receding !== null) {
      this.wallDistance = A.speed * this.receding;
      this.wallFrom.copy(this.from).negate();
      // Coming out of the clearing dust.
      this.wallFade = (1 - this.dust) * outOfDistance(this.wallDistance);
    }
    // The wind: freshening as the wall comes, a gust front just ahead of it, then the storm.
    let level = 0;
    let goal = 0;
    let rate = 0.35;
    if (this.stage === 'approaching') {
      const d = this.wallDistance!;
      level = Math.max(A.breeze * (1 - d / A.from), S.gustLevel * (1 - smooth(d, S.gust * 0.3, S.gust)));
      // Thick by the time the wall fades out round the camera.
      goal = 1 - smooth(d, S.hazeTo, S.hazeFrom);
      rate = 6;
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
    this.dust += (goal - this.dust) * (1 - Math.exp(-rate * dt));
    if (this.stage === 'none' && this.dust < 0.002) this.dust = 0;
    this.haze = this.dust;
    // Early: the air before the wall browns while it's still far off; it stays so through the storm
    // (under its dust) and clears as it passes.
    const ahead =
      this.stage === 'approaching'
        ? A.tint * (1 - smooth(this.wallDistance!, A.from * A.browns, A.from))
        : this.stage === 'rising' || this.stage === 'holding'
          ? A.tint
          : this.stage === 'easing'
            ? A.tint * (1 - smooth(this.time, 0, S.ease))
            : 0;
    this.tint = Math.max(this.haze, ahead);
    // Dying out where the sand ends.
    if (this.stage === 'none' && this.receding === null) return;
    const sand = this.sandAhead(downhill, dryness);
    if (sand === 1) this.native = true;
    if (!this.native || sand === 1) return;
    if (sand === 0) {
      this.end();
      return;
    }
    this.level *= sand;
    this.haze *= sand;
    this.tint *= sand;
    this.wallFade *= sand;
  }

  private next(stage: Stage): void {
    this.stage = stage;
    this.time = 0;
  }

  /** The storm's wind now (m/s), blowing away from where it comes from, gusting and wandering; scale it by `level`. */
  wind(): THREE.Vector3 {
    return this.windAt(this.clock, this.windNow);
  }

  /**
   * Its wind on average over the next `seconds` (as `wind`, unscaled by `level`), for aiming
   * something it carries that long.
   */
  meanWind(seconds: number, out: THREE.Vector3): THREE.Vector3 {
    const samples = 16;
    out.set(0, 0, 0);
    for (let i = 0; i < samples; i++) out.add(this.windAt(this.clock + ((i + 0.5) / samples) * seconds, _windSample));
    return out.divideScalar(samples);
  }

  /** Its wind at `t` on its clock (see wind). */
  private windAt(t: number, out: THREE.Vector3): THREE.Vector3 {
    const S = SANDSTORM;
    const wave = (i: number, phase: number) => Math.sin((t / S.periods[i]) * 2 * Math.PI + phase);
    const gust = 1 + S.gustiness * (0.5 * wave(0, 0) + 0.3 * wave(1, 1.7) + 0.2 * wave(2, 0.4));
    const turn = S.veer * Math.sin(t / 19);
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const x = -this.from.x;
    const z = -this.from.z;
    return out.set(x * c - z * s, 0, x * s + z * c).multiplyScalar(S.wind * gust);
  }
}

const _windSample = new THREE.Vector3();
