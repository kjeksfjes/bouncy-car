/**
 * How the hood's sprung hinges move, after those of the 1970–74 Challenger and Barracuda (shapes and
 * lengths measured off a shop's photo of new ones). On a plate by the fender turn two arms with
 * meshing teeth, so they go opposite ways: shutting the hood lays the long one down forward and the
 * short one down backward. The short arm carries the back of a strap bolted under the hood; a link from
 * the long arm carries its front. So the hood doesn't just swing: its rear edge rises and moves forward.
 *
 * Fitted to open as far as this hood does (the real one stops at about 40°) in this bay: each length is
 * within 8 % of the photo's, but the link's, 18 % longer.
 *
 * Points are [z, height over the ground line]; angles go from backward (+z) toward up.
 */
export type Point = readonly [z: number, h: number];

const TEETH = { long: 20, short: 24 };
/** How far apart the arms' pins are, and so how big their toothed circles. */
const PINS = 0.067;

export const LINKAGE = {
  teeth: TEETH,
  /** The toothed circles' radii, where they meet. */
  gear: { long: (PINS * TEETH.long) / (TEETH.long + TEETH.short), short: (PINS * TEETH.short) / (TEETH.long + TEETH.short) },
  /** The long arm's pin on the plate, and which way the short arm's is from there. */
  pin: [-1.0034, 0.8148] as Point,
  pinsAngle: 1.3746,
  /** From its pin to where the link joins the long arm, the short arm, the link, and the strap between its two joints. */
  long: 0.2323,
  short: 0.1843,
  link: 0.2177,
  strap: 0.2042,
  /** Which way the arms point with the hood shut. */
  shut: { long: 2.9198, short: 0.5677 },
  /** Where the spring hooks on: how far out on each arm, and how far off its line (rad). */
  hooks: { long: [0.287, 0.0935], short: [0.057, 0.022] },
} as const;

export interface HingePose {
  /** How far the hood has swung open (rad). */
  open: number;
  /** Which way the arms and the link (from the long arm up to the strap) point. */
  long: number;
  short: number;
  link: number;
  /** The short arm's pin; the link's joint on the long arm; the strap's front and back joints; the spring's ends. */
  pin: Point;
  knee: Point;
  front: Point;
  back: Point;
  hooks: { long: Point; short: Point };
}

const from = ([z, h]: Point, angle: number, length: number): Point => [z + Math.cos(angle) * length, h + Math.sin(angle) * length];

/** The linkage with the long arm lifted `lift` rad from where it lies with the hood shut; null if the link can't reach. */
function solve(lift: number): Omit<HingePose, 'open'> & { strap: number } | null {
  const L = LINKAGE;
  const long = L.shut.long - lift;
  const short = L.shut.short + (lift * L.teeth.long) / L.teeth.short;
  const pin = from(L.pin, L.pinsAngle, PINS);
  const knee = from(L.pin, long, L.long);
  const back = from(pin, short, L.short);
  // The strap's front joint, where link and strap reach each other, above the line between their ends.
  const [dz, dh] = [back[0] - knee[0], back[1] - knee[1]];
  const apart = Math.hypot(dz, dh);
  const cos = (L.link ** 2 + apart ** 2 - L.strap ** 2) / (2 * L.link * apart);
  if (Math.abs(cos) > 1) return null;
  const link = Math.atan2(dh, dz) + Math.acos(cos);
  const front = from(knee, link, L.link);
  return {
    long, short, link, pin, knee, front, back,
    strap: Math.atan2(front[1] - back[1], back[0] - front[0]),
    hooks: {
      long: from(L.pin, long + L.hooks.long[1], L.hooks.long[0]),
      short: from(pin, short + L.hooks.short[1], L.hooks.short[0]),
    },
  };
}

/** The poses from shut to as far as the linkage goes, close enough together to go straight between (long arm's lift, rad). */
const STEP = 0.01;
/** Past the hood's furthest (see its hinge's `max`) by a little. */
const FURTHEST = 1.35;
const swings: { lift: number; open: number }[] = [];
for (let lift = 0, shut = solve(0)!.strap; ; lift += STEP) {
  const pose = solve(lift);
  const open = pose ? pose.strap - shut : NaN;
  if (!(open <= FURTHEST) || (swings.length > 0 && open <= swings[swings.length - 1].open)) break;
  swings.push({ lift, open });
}

/** How far (rad) the linkage lets the hood swing open. */
export const HOOD_FURTHEST = swings[swings.length - 1].open;

/** The hinge with the hood swung `open` rad, kept to what the linkage can do. */
export function hingePose(open: number): HingePose {
  const angle = Math.min(Math.max(open, 0), HOOD_FURTHEST);
  const i = Math.max(1, swings.findIndex((s) => s.open >= angle));
  const [a, b] = [swings[i - 1], swings[i]];
  const pose = solve(a.lift + ((b.lift - a.lift) * (angle - a.open)) / (b.open - a.open))!;
  return { ...pose, open: angle };
}

const SHUT = hingePose(0);

/** How far [back, up] the hinges have carried the hood's rear edge (`edge`) from where it lies shut, swung `open` rad. */
export function hoodCarried(open: number, edge: Point): Point {
  const { back, open: angle } = hingePose(open);
  const [z, h] = [edge[0] - SHUT.back[0], edge[1] - SHUT.back[1]];
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return [back[0] + z * c + h * s - edge[0], back[1] - z * s + h * c - edge[1]];
}
