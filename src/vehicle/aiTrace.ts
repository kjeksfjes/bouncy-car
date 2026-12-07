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
 * Numbers are rounded to centimetres and hundredths, to keep the files small.
 */
export const TRACE = {
  keep: 30,
  driveEvery: 0.25,
  pathEvery: 2,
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
  /** A heading it got stuck on lately. */
  taboo: number;
  /** Off the way to a cairn it's going for. */
  cairn: number;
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
      reset?: boolean;
      newCar?: boolean;
    }
  | { t: number; kind: 'route'; x: number; z: number; was: number; chosen: number; reason: string; candidates: RouteCandidate[] }
  | { t: number; kind: 'woods'; x: number; z: number; path: [number, number][] | null; openYaw: number | null }
  | { t: number; kind: 'event'; x: number; z: number; what: string };

/** Rounds to hundredths. */
export function r2(v: number): number {
  return Math.round(v * 100) / 100;
}

export class AiTrace {
  readonly records: TraceRecord[] = [];
  private lastDrive = -Infinity;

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
}
