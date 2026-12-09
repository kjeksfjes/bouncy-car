/**
 * Dev: what an AI driver did and weighed over the last `keep` s of game time, to save to a file
 * (Shift+S, see Game.saveAiLog) and read back when it drove oddly.
 * - A `drive` record every `driveEvery` s (and on every reset or new car): where the car is, how
 *   fast, which way it faces, the heading it steers for, its route's heading, the speed it's after,
 *   its controls and what it's doing (the debug view's ticker line).
 * - A `route` record each time the long-range route is planned: every heading it weighed (yaw, rad
 *   from downhill, which is south; + turns toward the east, −x) and what each costs.
 * - A `woods` record each time it plans a way out of a wood: the way, every `pathEvery`th point.
 * - An `event` record when it gets stuck, gives up, or backs and turns.
 * - A `hit` record when one physics step changes the car's level velocity by over `hitDv` m/s (a
 *   hit, or the physics shoving it), with its velocity before and after and what it touches; then a
 *   `step` record every physics step for `burst` s, to see what followed.
 * Numbers are rounded to centimetres and hundredths, to keep the files small.
 */
export const TRACE = {
  keep: 30,
  driveEvery: 0.25,
  pathEvery: 2,
  hitDv: 1,
  burst: 0.5,
};

/** The traces' shared clock: game seconds, moved on by Game each frame. */
export interface TraceClock {
  t: number;
}

/** One heading the long-range route weighed, and what it costs (see AiDriver.planRoute). */
export interface RouteCandidate {
  yaw: number;
  total: number;
  /** Turning off downhill. */
  off: number;
  trees: number;
  rock: number;
  tilt: number;
  /** Rising more than its speed carries it up (see AI.climbFull). */
  climb: number;
  /** A heading it got stuck on lately. */
  taboo: number;
  /** Off the way to a cairn it's going for. */
  cairn: number;
}

/** Something the car's body touches: what, with which of its boxes (see Car), and how deep its deepest point is in (m). */
export interface Touch {
  surface: string;
  part: 'lower' | 'cabin' | 'ground';
  depth: number;
}

/** The car's body as a physics step left it (see Car.stepSample). */
export interface StepSample {
  x: number;
  z: number;
  /** Level velocity (m/s). */
  vx: number;
  vz: number;
  /** Speed along its nose (m/s; − backing). */
  fwd: number;
  /** How fast it turns about the vertical (rad/s; + toward the east, −x, from downhill). */
  yawRate: number;
  touching: Touch[];
}

export type TraceRecord =
  | {
      t: number;
      kind: 'drive';
      x: number;
      y: number;
      z: number;
      speed: number;
      facing: number;
      steerFor: number;
      route: number;
      target: number;
      throttle: number;
      brake: number;
      steer: number;
      doing: string;
      forest: boolean;
      integrity: number;
      /** How hard it has found it slows braking (m/s²; null: not braked hard yet). */
      braking: number | null;
      reset?: boolean;
      newCar?: boolean;
    }
  | { t: number; kind: 'route'; x: number; z: number; was: number; chosen: number; reason: string; candidates: RouteCandidate[] }
  | { t: number; kind: 'woods'; x: number; z: number; path: [number, number][] | null; openYaw: number | null }
  | { t: number; kind: 'event'; x: number; z: number; what: string }
  | {
      t: number;
      kind: 'hit';
      x: number;
      z: number;
      /** Level speed and speed along the nose, the step before and after. */
      before: { speed: number; fwd: number };
      after: { speed: number; fwd: number };
      /** How much the level velocity changed (m/s). */
      dv: number;
      touching: Touch[];
    }
  | { t: number; kind: 'step'; x: number; z: number; speed: number; fwd: number; yawRate: number; touching: Touch[] };

/** Rounds to hundredths. */
export function r2(v: number): number {
  return Math.round(v * 100) / 100;
}

export class AiTrace {
  readonly records: TraceRecord[] = [];
  private lastDrive = -Infinity;
  /** The last physics step's sample, to compare the next with. */
  private last: StepSample | null = null;
  /** Until when (game s) every step is recorded, after a hit. */
  private burstUntil = -Infinity;

  constructor(private readonly clock: TraceClock) {}

  get now(): number {
    return r2(this.clock.t);
  }

  /** Whether a drive record is due (every TRACE.driveEvery s); counts it as taken if so. */
  driveDue(): boolean {
    if (this.clock.t - this.lastDrive < TRACE.driveEvery) return false;
    this.lastDrive = this.clock.t;
    return true;
  }

  push(record: TraceRecord): void {
    this.records.push(record);
    const from = record.t - TRACE.keep;
    let old = 0;
    while (old < this.records.length && this.records[old].t < from) old++;
    if (old > 0) this.records.splice(0, old);
  }

  event(what: string, at: { x: number; z: number }): void {
    this.push({ t: this.now, kind: 'event', x: r2(at.x), z: r2(at.z), what });
  }

  /**
   * After each physics step, with the car as the step left it and that step's game time `t`: notes
   * a hit (see TRACE.hitDv), and every step for a while after one.
   */
  afterStep(sample: StepSample, t: number): void {
    const last = this.last;
    this.last = sample;
    if (!last) return;
    const touching = sample.touching.map((c) => ({ ...c, depth: r2(c.depth) }));
    const dv = Math.hypot(sample.vx - last.vx, sample.vz - last.vz);
    if (dv > TRACE.hitDv) {
      this.burstUntil = t + TRACE.burst;
      this.push({
        t: r2(t),
        kind: 'hit',
        x: r2(sample.x),
        z: r2(sample.z),
        before: { speed: r2(Math.hypot(last.vx, last.vz)), fwd: r2(last.fwd) },
        after: { speed: r2(Math.hypot(sample.vx, sample.vz)), fwd: r2(sample.fwd) },
        dv: r2(dv),
        touching,
      });
    } else if (t <= this.burstUntil) {
      this.push({
        t: r2(t),
        kind: 'step',
        x: r2(sample.x),
        z: r2(sample.z),
        speed: r2(Math.hypot(sample.vx, sample.vz)),
        fwd: r2(sample.fwd),
        yawRate: r2(sample.yawRate),
        touching,
      });
    }
  }

  /** Forgets the last step (a new or reset car: the jump to it is no hit). */
  forgetStep(): void {
    this.last = null;
  }
}
