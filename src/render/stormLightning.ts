import * as THREE from 'three';

/**
 * Dry lightning in a sandstorm (see Sandstorm): flashes deep in the dust rather than bolts, as the
 * dust hides the channel and lights up round it. A flash is `strokes` return strokes (min..max)
 * `gap` s apart, each lighting up at once and dying away over `decay` s (to a third), the first
 * the brightest. They come at random at the storm's thickest, `every` s apart on average (any
 * moment as likely as the next, so they come in clusters and lulls rather than to a beat, now and
 * then two close together), never within `least` s of each other (so one never cuts the last
 * one's strokes short).
 *
 * Inside the storm (while its haze is past `inside[0]`, fully past `inside[1]`) a flash lights the
 * dust all round: the sky, the haze and the land (see Stage.setFlash), `bright` (min..max) of full,
 * as strikes near and far. Now and then (`near.chance` of them, never within `near.gap` s of the
 * last) one strikes the ground close by: `near.bright` (min..max) as bright, `near.distance` m off
 * (min..max), within `near.bearing` rad of the way the camera looks (see NearStrike); one that
 * all but hits the car (see closeCall) `near.miss` (min..max) as bright.
 *
 * While its wall rolls in (as much of it as shows), a flash is in the wall (`wallEvery` s apart
 * on average) up to `along` m to either side of its middle, where the camera is (see
 * StormWall.setGlow). Most stay in the cloud:
 * its channel hidden in the dust (`height` m up, min..max, mostly high: the parent storm's
 * charge is up there, though a dense dust cloud can flash lower down), lighting it from inside in
 * `patches` along the channel, `spread` m apart (min..max; now and then, `wide.chance` of them,
 * `wide.spread` instead: the light running far along the wall), each `radius` m across (min..max);
 * each stroke lights one of them most (the rest `aside` as much), so the light jumps about inside.
 * `bolts` of them come out of it as a bolt to the ground (see LightningBolt), lighting the dust it
 * comes out of. Feel values.
 */
const LIGHTNING = {
  every: 6,
  wallEvery: 6.5,
  least: 0.7,
  strokes: [2, 4] as const,
  gap: [0.05, 0.16] as const,
  decay: 0.07,
  inside: [0.6, 0.9] as const,
  bright: [0.35, 1] as const,
  along: 1800,
  height: [60, 330] as const,
  patches: 3,
  spread: [120, 320] as const,
  wide: { chance: 0.3, spread: [300, 750] as const },
  radius: [70, 170] as const,
  aside: 0.3,
  bolts: 0.18,
  near: { chance: 0.5, gap: 8, bright: [1.6, 2.2] as const, distance: [15, 110] as const, bearing: 0.5, miss: [3, 3.8] as const },
};

/** How many patches of the wall's dust a flash lights (see LIGHTNING.patches), for the wall's shader. */
export const LIGHTNING_PATCHES = LIGHTNING.patches;

/** A random number in [lo, hi). */
function between([lo, hi]: readonly [number, number]): number {
  return lo + Math.random() * (hi - lo);
}

/** How long (s) until the next flash (see LIGHTNING.every): at random, any moment as likely as the next. */
function nextWait(): number {
  const L = LIGHTNING;
  return Math.max(L.least, -L.every * Math.log(1 - Math.random()));
}

/** A patch of the wall's dust lit from inside: where (m along the wall in its own frame, see StormWall; m up), its size (m) and how brightly it's lit now. */
export interface GlowPatch {
  along: number;
  height: number;
  radius: number;
  amount: number;
}

/**
 * A flash in the wall: the patches of dust it lights (see LIGHTNING.patches); whether it comes out
 * as a bolt (then the wall puts the first patch where the bolt is, and the rest stay dark), which
 * strike it is (counting up: a new one makes a new bolt) and how bright its first stroke is now
 * (the only one that lights the bolt's forks).
 */
export interface WallGlow {
  patches: GlowPatch[];
  bolt: boolean;
  strike: number;
  first: number;
}

/**
 * A strike close by inside the storm: which (counting up: a new one makes a new bolt), how far off
 * (m) and which way (rad from the way the camera looks, positive to its right), and how bright its
 * strokes are now (all of them, and the first alone, which lights its forks).
 */
export interface NearGlow {
  strike: number;
  distance: number;
  bearing: number;
  amount: number;
  first: number;
}

/**
 * The latest flash, for its thunder: which (counting up), where (in the dust all round, in the
 * wall, or a strike close by), how bright, and when its later strokes came (s after the first).
 */
export interface Flash {
  count: number;
  kind: 'inside' | 'wall' | 'near';
  bright: number;
  strokes: number[];
}

/** Times the storm's lightning (see LIGHTNING) and how bright it is now. */
export class StormLightning {
  /** How brightly the dust all round is lit now (0 .. about 1): see Stage.setFlash. */
  inside = 0;
  /** The flash in the wall now (its patches dark with none). */
  readonly wall: WallGlow = {
    patches: Array.from({ length: LIGHTNING.patches }, () => ({ along: 0, height: 0, radius: 0, amount: 0 })),
    bolt: false,
    strike: 0,
    first: 0,
  };
  /** The latest flash (see Flash). */
  readonly flash: Flash = { count: 0, kind: 'inside', bright: 0, strokes: [] };
  /** The strike close by now (amount 0 with none). */
  readonly near: NearGlow = { strike: 0, distance: 0, bearing: 0, amount: 0, first: 0 };
  /** Whether the current flash is a strike close by, and when (on `clock`) the last was. */
  private isNear = false;
  private lastNear = -Infinity;
  private wait = nextWait();
  private clock = 0;
  /** The current flash's strokes: when each strikes (s on `clock`), how bright, and which patch it lights most. */
  private strokes: { at: number; peak: number; patch: number }[] = [];
  /** Whether the current flash is in the wall (else in the dust all round). */
  private inWall = false;

  /**
   * @param haze how thick the storm's dust is round the camera (Sandstorm.haze)
   * @param wallShows how much of its wall shows (0 with none: see StormWall)
   * @param wallAlong where the camera is along the wall (m, in the wall's frame: see StormWall.along)
   */
  update(dt: number, haze: number, wallShows: number, wallAlong: number): void {
    const L = LIGHTNING;
    this.clock += dt;
    const inside = THREE.MathUtils.smoothstep(haze, L.inside[0], L.inside[1]);
    // How often, as a share of the thickest storm's: in the dust all round, or in the wall.
    const often = Math.max(inside, (wallShows * L.every) / L.wallEvery);
    if (often > 0.01) {
      this.wait -= dt * often;
      if (this.wait <= 0) {
        this.wait = nextWait();
        this.strike(inside >= wallShows, wallAlong);
      }
    }
    const w = this.wall;
    let light = 0;
    let first = 0;
    for (const p of w.patches) p.amount = 0;
    for (const s of this.strokes) {
      if (this.clock < s.at) continue;
      const lit = s.peak * Math.exp(-(this.clock - s.at) / L.decay);
      light += lit;
      if (s === this.strokes[0]) first = lit;
      if (!this.inWall) continue;
      w.patches.forEach((p, i) => {
        p.amount += lit * wallShows * (w.bolt || i === s.patch ? 1 : L.aside);
      });
    }
    if (this.strokes.length > 0 && this.clock > this.strokes[this.strokes.length - 1].at + 6 * L.decay) this.strokes = [];
    this.inside = this.inWall ? 0 : light * inside;
    w.first = this.inWall ? first * wallShows : 0;
    this.near.amount = this.isNear ? light * inside : 0;
    this.near.first = this.isNear ? first * inside : 0;
  }

  /**
   * Dev: a flash now: a strike close by inside the storm (while its haze is thick, see
   * LIGHTNING.inside), else one in its wall while that shows. False with neither.
   */
  strikeNow(haze: number, wallShows: number, wallAlong: number): boolean {
    const inside = haze > LIGHTNING.inside[0];
    if (!inside && wallShows <= 0.01) return false;
    this.strike(inside, wallAlong, inside);
    return true;
  }

  /**
   * The strike close by just made is well off after all (aimed at the car from afar, see
   * StrikeFire.meetPoint): it lights the dust all round, and its bolt, only as brightly as a flash
   * far off does (`bright`, not `near.bright`).
   */
  farOff(): void {
    this.rebright(LIGHTNING.bright);
  }

  /**
   * The strike close by just made all but hits the camera's car (see Game.nearMiss): it whites
   * everything out, `near.miss` (min..max) as bright.
   */
  closeCall(): void {
    this.rebright(LIGHTNING.near.miss);
  }

  /** The current flash at a new brightness, `range` (min..max) of full. */
  private rebright(range: readonly [number, number]): void {
    const bright = between(range);
    const scale = bright / this.flash.bright;
    for (const s of this.strokes) s.peak *= scale;
    this.flash.bright = bright;
    // Its first stroke has already lit this frame.
    this.inside *= scale;
    this.near.amount *= scale;
    this.near.first *= scale;
  }

  /** A flash in the dust all round (`all`, a strike close by with `near`) or in the wall. */
  private strike(all: boolean, wallAlong: number, near?: boolean): void {
    const L = LIGHTNING;
    this.inWall = !all;
    this.isNear = all && (near ?? (this.clock - this.lastNear > L.near.gap && Math.random() < L.near.chance));
    const bright = between(this.isNear ? L.near.bright : L.bright);
    if (this.isNear) {
      this.lastNear = this.clock;
      this.near.strike++;
      this.near.distance = between(L.near.distance);
      this.near.bearing = (Math.random() * 2 - 1) * L.near.bearing;
    }
    const count = Math.floor(between([L.strokes[0], L.strokes[1] + 1]));
    let at = this.clock;
    this.strokes = [];
    for (let i = 0; i < count; i++) {
      this.strokes.push({ at, peak: bright * (i === 0 ? 1 : 0.4 + 0.5 * Math.random()), patch: Math.floor(Math.random() * L.patches) });
      at += between(L.gap);
    }
    const f = this.flash;
    f.count++;
    f.kind = this.inWall ? 'wall' : this.isNear ? 'near' : 'inside';
    f.bright = bright;
    f.strokes = this.strokes.slice(1).map((s) => s.at - this.clock);
    if (!this.inWall) return;
    const w = this.wall;
    w.strike++;
    w.bolt = Math.random() < L.bolts;
    // The hidden channel's patches, wandering along the wall through its upper dust.
    let along = wallAlong + (Math.random() * 2 - 1) * L.along;
    // Mostly high: more of them the higher up (by the root of a uniform draw).
    let height = L.height[0] + (L.height[1] - L.height[0]) * Math.sqrt(Math.random());
    const way = Math.random() < 0.5 ? -1 : 1;
    const spread = Math.random() < L.wide.chance ? L.wide.spread : L.spread;
    for (const p of w.patches) {
      p.along = along;
      p.height = height;
      p.radius = between(L.radius);
      along += way * between(spread);
      height = THREE.MathUtils.clamp(height + (Math.random() * 2 - 1) * 120, L.height[0], L.height[1]);
    }
  }
}
