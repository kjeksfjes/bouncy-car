import type { Obstacles } from '../world/details';
import type { TerrainField } from '../world/terrainField';

/**
 * The car's body seen from above, for keeping it clear of trunks and boulders: circles along its
 * middle at these car-local z (m, front negative), each touching an obstacle that comes within
 * `clearance` m of its centre (≈ the body's half-width plus a little).
 */
export const FOOTPRINT = {
  circles: [-1.7, 0, 1.7],
  clearance: 1.15,
};

/**
 * The car seen from the side, for whether it fits the ground's shape: its wheels touch down at these
 * car-local z (m, front negative), its body runs `front` to `rear`, and the ground may come no
 * closer than `clear` m under the line through the wheels' contacts (the body's underside sits
 * ≈ 0.31 m up, less for sag): in a dip shorter than the car its ends would rest on the banks.
 */
export const PROFILE = { wheels: [-1.505, 1.335], front: -2.46, rear: 2.44, step: 0.35, clear: 0.2 };

/**
 * Where a reset puts a car: rings round it, `ringStep` m apart out to `maxReach` m, `perRing` spots
 * on the first ring (more further out, so they stay about as far apart), each tried at `yaws`
 * headings. A spot fits when the whole footprint is `margin` m clearer than touching a trunk or
 * boulder and the ground under it tilts no more than `maxTilt` (rise per m) along or across. From
 * a fit, the car can drive on as far as nothing touches its footprint, the ground ahead rises no
 * more than `maxRise` per m (no climbing a wall) and the car fits its shape (see PROFILE), up to
 * `lookAhead` m; a fit is good when that's
 * at least `minRun` m. Of the good fits on the nearest ring, the best faces the longest run, less
 * `costOffDownhill` per radian off downhill; with no good fit in reach, the longest run of any.
 */
const RESET = {
  ringStep: 0.75,
  maxReach: 20,
  perRing: 8,
  yaws: 16,
  margin: 0.3,
  lookAhead: 15,
  minRun: 6,
  maxTilt: 0.7,
  maxRise: 0.7,
  costOffDownhill: 3,
};

/** The headings a reset tries (RESET.yaws of them round), nearest downhill first: the likeliest best come first. */
const HEADINGS = Array.from({ length: RESET.yaws }, (_, k) => ((k / RESET.yaws) * 2 - 1) * Math.PI).sort((a, b) => Math.abs(a) - Math.abs(b));

/** The ground's height (m) at (x, z), for whether a car can stand and drive there. */
export type GroundHeight = (x: number, z: number) => number;

export interface Pose {
  x: number;
  z: number;
  /** From straight downhill (−Z), positive turned left (toward −X). */
  yaw: number;
}

/** Whether footprint circle `local` (car-local z) at pose (x, z, yaw) touches an obstacle within `clearance` m. */
export function circleBlocked(obstacles: Obstacles, x: number, z: number, yaw: number, local: number, clearance = FOOTPRINT.clearance): boolean {
  return obstacles.blocking(x + Math.sin(yaw) * local, z + Math.cos(yaw) * local, clearance);
}

/** Whether the whole footprint at (x, z, yaw) is clear of obstacles by `clearance` m. */
export function footprintClear(obstacles: Obstacles, x: number, z: number, yaw: number, clearance = FOOTPRINT.clearance): boolean {
  return FOOTPRINT.circles.every((local) => !circleBlocked(obstacles, x, z, yaw, local, clearance));
}

/**
 * Where to put a car back on its wheels: where it is, facing as it was, if it can drive on from
 * there (see RESET); otherwise the nearest spot (from `from` m out) where it fits and can drive on,
 * facing the most open way (leaning downhill): turned on the spot when that's enough. Null for
 * where it is, facing as it was: when it can drive on from there, or when nothing fits in reach.
 */
export function clearPose(obstacles: Obstacles, ground: GroundHeight, x: number, z: number, yaw: number, from = 0): Pose | null {
  const R = RESET;
  const clearance = FOOTPRINT.clearance + R.margin;
  if (from === 0 && footprintClear(obstacles, x, z, yaw, FOOTPRINT.clearance) && level(ground, x, z, yaw) && clearRun(obstacles, ground, x, z, yaw) >= R.minRun) return null;
  let fallback: Pose | null = null;
  let fallbackRun = -1;
  for (let r = from; r <= R.maxReach + 1e-6; r += R.ringStep) {
    const spots = r === 0 ? 1 : Math.max(R.perRing, Math.round((R.perRing * r) / R.ringStep));
    let best: Pose | null = null;
    let bestScore = -Infinity;
    for (let s = 0; s < spots; s++) {
      const angle = (s / spots) * Math.PI * 2;
      const sx = x + Math.cos(angle) * r;
      const sz = z + Math.sin(angle) * r;
      for (const facing of HEADINGS) {
        // Not when even the longest run couldn't beat the best here, once there's a fallback.
        const most = R.lookAhead - Math.abs(facing) * R.costOffDownhill;
        if (most <= bestScore && fallback) continue;
        if (!footprintClear(obstacles, sx, sz, facing, clearance) || !level(ground, sx, sz, facing)) continue;
        const run = clearRun(obstacles, ground, sx, sz, facing);
        if (run > fallbackRun) {
          fallbackRun = run;
          fallback = { x: sx, z: sz, yaw: facing };
        }
        if (run < R.minRun) continue;
        const score = run - Math.abs(facing) * R.costOffDownhill;
        if (score > bestScore) {
          bestScore = score;
          best = { x: sx, z: sz, yaw: facing };
        }
      }
    }
    if (best) return best;
  }
  return fallback;
}

/**
 * Where a new car goes in place of the one at `at`, which faced `yaw`: on a bridge in the middle of
 * it, facing down the road; otherwise clear of a trunk or boulder, where it can drive on (see
 * clearPose). Its `y` is the height (m) of what it stands on there.
 */
export function newCarPose(field: TerrainField, obstacles: Obstacles, at: Readonly<{ x: number; y: number; z: number }>, yaw: number): Pose & { y: number } {
  if (!Number.isNaN(field.deckUnder(at))) return field.roads.deckPose(at.x, at.z, null);
  const to = clearPose(obstacles, (x, z) => field.height(x, z), at.x, at.z, yaw) ?? { x: at.x, z: at.z, yaw };
  return { ...to, y: field.height(to.x, to.z) };
}

/**
 * Whether the ground under a car at (x, z, yaw) tilts no more than RESET.maxTilt along and across
 * it, and the car fits its shape (see fits).
 */
function level(ground: GroundHeight, x: number, z: number, yaw: number): boolean {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const along = Math.abs(ground(x + fx * 1.7, z + fz * 1.7) - ground(x - fx * 1.7, z - fz * 1.7)) / 3.4;
  const across = Math.abs(ground(x - fz * 0.9, z + fx * 0.9) - ground(x + fz * 0.9, z - fx * 0.9)) / 1.8;
  return along <= RESET.maxTilt && across <= RESET.maxTilt && fits(ground, x, z, yaw);
}

/**
 * Whether a car at (x, z, yaw) stands on its wheels with its body clear of the ground (see
 * PROFILE): not lodged in a dip with its nose and tail on the banks, or bellied on a crest.
 */
function fits(ground: GroundHeight, x: number, z: number, yaw: number): boolean {
  const P = PROFILE;
  const sx = Math.sin(yaw);
  const cz = Math.cos(yaw);
  const at = (local: number) => ground(x + sx * local, z + cz * local);
  const [zf, zr] = P.wheels;
  const hf = at(zf);
  const hr = at(zr);
  for (let local = P.front; local <= P.rear + 1e-6; local += P.step) {
    const under = hf + ((hr - hf) * (local - zf)) / (zr - zf);
    if (at(local) > under + P.clear) return false;
  }
  return true;
}

/**
 * How far (m, up to RESET.lookAhead) the car could drive straight on from (x, z, yaw) before its
 * footprint touches anything, the ground ahead rises too steeply to climb (RESET.maxRise) or the
 * car no longer fits its shape (see fits).
 */
function clearRun(obstacles: Obstacles, ground: GroundHeight, x: number, z: number, yaw: number): number {
  const dx = -Math.sin(yaw);
  const dz = -Math.cos(yaw);
  let height = ground(x, z);
  for (let d = 1; d <= RESET.lookAhead; d++) {
    const ax = x + dx * d;
    const az = z + dz * d;
    const next = ground(ax, az);
    if (next - height > RESET.maxRise || !footprintClear(obstacles, ax, az, yaw) || !fits(ground, ax, az, yaw)) return d - 1;
    height = next;
  }
  return RESET.lookAhead;
}
