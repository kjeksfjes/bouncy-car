import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from './noise';

/**
 * The desert's cacti (after a low-poly saguaro: a tall ribbed trunk, arms curving up, rounded tops,
 * pale spines in tufts along the ribs). A handful of shapes, each built from its own seed at load
 * and drawn many times over (see PropScatter), each tree turned and sized its own way; how often
 * each shape is picked is its `weight` (the two-armed one, the reference's, most often). Plain
 * columns are young cacti: shorter, slimmer (`column`), the armed ones `armed`, (min..max each:
 * height, m; trunk radius, m).
 *
 * The trunk and each arm: `ribs` ridges round, the grooves between them `groove` of the radius
 * deep, a rounded top; not quite regular, as a grown thing isn't: swelling and narrowing along its
 * length by up to `bulge` of its radius (over waves a metre or two long), each point of it
 * `jitter` of its radius in or out (so the ribs' facets catch the light unevenly). The trunk has a
 * belly: thickest about its middle, `belly` of its radius slimmer at its foot and top, and another
 * `taper` slimmer toward its top. An arm leaves the trunk `armAt` of its height up (min..max), runs
 * out level just `armOut` m (min..max) past its surface and bends up straight away, round a broad
 * elbow `elbow` × its radius (min..max), and
 * rises to `armTop` of the trunk's height; it's `armRadius` × as thick as the trunk (min..max), and
 * arms spread round the trunk as evenly as their number allows, give or take `armSpread` rad, each
 * leaning out from the trunk by `armTilt` rad (min..max) as it rises, and narrowing toward its tip
 * by `armTaper` of its radius.
 * Spines: a tuft every `areole` m up every other rib and on over its dome (give or take 25 %,
 * staggered against the next such rib's), one on its tip, `tufts` of them there, of `perTuft` spines (min..max) `width` m thick at
 * the base: a main one nearly straight out, `main` m long (min..max), the rest `spine` m long
 * (min..max) and fanned out round it by up to `splay`; all raked toward the top by `rake` (× along
 * it, to 1 straight out). Feel values.
 */
export const CACTUS = {
  shapes: [
    { arms: 2, weight: 0.15 },
    { arms: 2, weight: 0.15 },
    { arms: 2, weight: 0.15 },
    { arms: 1, weight: 0.1 },
    { arms: 1, weight: 0.1 },
    { arms: 0, weight: 0.15 },
    { arms: 3, weight: 0.1 },
    // An odd one: arms at all heights, one of them only a stub.
    { arms: 4, weight: 0.1 },
  ],
  column: { height: [2.2, 3.6] as const, radius: [0.3, 0.38] as const },
  armed: { height: [5, 7.5] as const, radius: [0.5, 0.6] as const },
  ribs: 8,
  groove: 0.1,
  bulge: 0.02,
  belly: 0.08,
  taper: 0.04,
  jitter: 0.012,
  armTilt: [0.04, 0.16] as const,
  armAt: [0.28, 0.55] as const,
  armOut: [0, 0.1] as const,
  elbow: [2, 2.8] as const,
  armTop: [0.55, 0.85] as const,
  armRadius: [0.6, 0.7] as const,
  armTaper: 0.1,
  armSpread: 0.5,
  areole: 0.45,
  tufts: 0.9,
  perTuft: [3, 5] as const,
  spine: [0.07, 0.13] as const,
  main: [0.13, 0.17] as const,
  width: 0.022,
  splay: 0.55,
  rake: 0.2,
  /** Colours: the skin, its alternate facets (so the ribs read, on up over the tops), the spines, and the flesh where it's broken. */
  skin: new THREE.Color('#7d9138'),
  skinDark: new THREE.Color('#687b2e'),
  spines: new THREE.Color('#e6d6a6'),
  flesh: new THREE.Color('#c8cc86'),
};

/** How many cactus shapes there are (see CACTUS.shapes). */
export const CACTUS_SHAPES = CACTUS.shapes.length;

/** A cactus arm: where it leaves the trunk and how it runs (see CACTUS). */
interface Arm {
  /** Its way round the trunk (rad) and its height on it (m). */
  turn: number;
  at: number;
  out: number;
  /** How far it leans out as it rises (rad). */
  tilt: number;
  elbow: number;
  top: number;
  radius: number;
}

/** A cactus shape's measures at scale 1 (m): its trunk's height and radius, and its arms. */
export interface CactusPlan {
  height: number;
  radius: number;
  arms: Arm[];
  seed: number;
}

const between = ([lo, hi]: readonly [number, number], r: number) => lo + r * (hi - lo);

/** The plan of cactus shape `i` (see CACTUS): the same every time. */
function plan(i: number): CactusPlan {
  const C = CACTUS;
  const seed = 9100 + i * 37;
  const random = mulberry32(seed);
  const count = C.shapes[i].arms;
  const size = count === 0 ? C.column : C.armed;
  const height = between(size.height, random());
  const radius = between(size.radius, random());
  const arms: Arm[] = [];
  const first = random() * Math.PI * 2;
  for (let k = 0; k < count; k++) {
    // An odd one's arms reach higher up the trunk, one by one.
    const at = count === 4 ? between([0.25, 0.7], k / 3) : between(C.armAt, random());
    const stub = count === 4 && k === 3;
    const top = Math.max(at + 0.12, stub ? at + 0.1 : between(C.armTop, random()));
    arms.push({
      turn: first + (k / count) * Math.PI * 2 + (random() * 2 - 1) * C.armSpread,
      at: at * height,
      out: between(C.armOut, random()) * (stub ? 0.5 : 1),
      tilt: between(C.armTilt, random()),
      elbow: between(C.elbow, random()),
      top: top * height,
      radius: radius * between(C.armRadius, random()) * (stub ? 0.8 : 1),
    });
  }
  return { height, radius, arms, seed };
}

/** Every cactus shape's plan, by index. */
export const CACTUS_PLANS: readonly CactusPlan[] = CACTUS.shapes.map((_, i) => plan(i));

/** The cactus shape a uniform draw `r` (0..1) picks, by the shapes' weights. */
export function pickCactusShape(r: number): number {
  let sum = 0;
  for (let i = 0; i < CACTUS.shapes.length; i++) {
    sum += CACTUS.shapes[i].weight;
    if (r < sum) return i;
  }
  return CACTUS.shapes.length - 1;
}

/**
 * The geometry of cactus shape `i` (non-indexed, with flat colours per face, at scale 1, standing
 * on y = 0): its trunk and arms, a separate part each. `far` builds a stand-in for the far view:
 * fewer ribs and rings, no spines.
 */
export function buildCactus(i: number, far = false): THREE.BufferGeometry[] {
  const m = cactusModel(i, far);
  return [m.trunk, ...m.arms.map((a) => a.geometry)];
}

/** A cactus shape's parts, and where its trunk runs (see buildCactus). */
interface CactusModel {
  trunk: THREE.BufferGeometry;
  /** Each arm, the way it leaves the trunk (level, out from the trunk's middle line), and what it collides as standing (see cactusArms). */
  arms: { geometry: THREE.BufferGeometry; dir: THREE.Vector3; segments: ArmSegment[] }[];
  /** The trunk's middle line `y` m up, and how thick it is there (m). */
  axis: (y: number) => THREE.Vector3;
  radius: (y: number) => number;
}

function cactusModel(i: number, far: boolean): CactusModel {
  const p = CACTUS_PLANS[i];
  const random = mulberry32(p.seed + 1);
  const ribs = far ? 4 : CACTUS.ribs;
  const step = far ? 1.2 : 0.3;
  const arms: CactusModel['arms'] = [];
  // The trunk: from under the ground up, bowing a little.
  const lean = new THREE.Vector3(random() * 2 - 1, 0, random() * 2 - 1).multiplyScalar(0.04 * p.height);
  const trunk: THREE.Vector3[] = [];
  const n = Math.max(2, Math.ceil((p.height + 0.3) / step));
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    trunk.push(new THREE.Vector3(0, -0.3 + t * (p.height + 0.3), 0).addScaledVector(lean, t * t));
  }
  const belly = (at: THREE.Vector3) => {
    const t = THREE.MathUtils.clamp(at.y / p.height, 0, 1);
    return p.radius * (1 - CACTUS.belly * (1 - Math.sin(Math.PI * t)) - CACTUS.taper * t);
  };
  const trunkGeometry = tube(trunk, belly, ribs, far ? 0 : CACTUS.groove, random, far, 0);
  for (const arm of p.arms) {
    const dir = new THREE.Vector3(Math.cos(arm.turn), 0, Math.sin(arm.turn));
    const base = trunkAt(trunk, arm.at);
    const bend = arm.elbow * arm.radius;
    const path: THREE.Vector3[] = [];
    // Level out from the trunk's middle (its open end hidden in it), round the elbow, then up.
    const level = p.radius + arm.out;
    for (let d = 0; d < level; d += step) path.push(base.clone().addScaledVector(dir, d));
    const corner = base.clone().addScaledVector(dir, level);
    const arcSteps = far ? 2 : 6;
    const elbow = path.length + arcSteps / 2;
    for (let k = 0; k <= arcSteps; k++) {
      const a = (k / arcSteps) * (Math.PI / 2);
      path.push(corner.clone().addScaledVector(dir, Math.sin(a) * bend).add(new THREE.Vector3(0, (1 - Math.cos(a)) * bend, 0)));
    }
    const rise = corner.clone().addScaledVector(dir, bend);
    const from = arm.at + bend;
    const up = Math.max(arm.top, from + 0.05);
    const m = Math.max(1, Math.ceil((up - from) / step));
    // Leaning out as it rises, and bowing a little with the trunk.
    const outward = Math.tan(arm.tilt);
    for (let k = 1; k <= m; k++) {
      const y = from + ((up - from) * k) / m;
      path.push(
        rise
          .clone()
          .setY(y)
          .addScaledVector(dir, (y - from) * outward)
          .addScaledVector(lean, ((y / p.height) ** 2 - (from / p.height) ** 2) * 0.5),
      );
    }
    // As thick all along into the trunk (thinner than its grooves are deep, so it never shows
    // through them), narrowing toward its tip as it rises (see armTaper).
    const thickness = (at: THREE.Vector3) =>
      arm.radius * (1 - CACTUS.armTaper * THREE.MathUtils.clamp((at.y - arm.at) / Math.max(arm.top - arm.at, 0.1), 0, 1));
    // What it collides as: straight stretches from the trunk's skin out, across the elbow in two
    // and up to the tip of its dome, each as thick as the arm is in its middle.
    const tip = path[path.length - 1];
    const dome = tip.clone().addScaledVector(tip.clone().sub(path[path.length - 2]).normalize(), thickness(tip) * 0.75);
    const knots = [base.clone().addScaledVector(dir, p.radius * 0.8), corner, path[elbow], rise.clone().setY(from), dome];
    const segments = knots.slice(1).map((to, k) => ({ from: knots[k], to, radius: thickness(knots[k].clone().lerp(to, 0.5)) * 0.95 }));
    // No spines on the stretch inside the trunk (they'd poke out through it).
    arms.push({ geometry: tube(path, thickness, ribs, far ? 0 : CACTUS.groove, random, far, p.radius, !far), dir, segments });
  }
  return {
    trunk: trunkGeometry,
    arms,
    axis: (y) => trunkAt(trunk, y),
    radius: (y) => belly(new THREE.Vector3(0, y, 0)),
  };
}

/** The point on the trunk's middle line `y` m up. */
function trunkAt(trunk: THREE.Vector3[], y: number): THREE.Vector3 {
  for (let k = 1; k < trunk.length; k++) {
    if (trunk[k].y >= y) return trunk[k - 1].clone().lerp(trunk[k], (y - trunk[k - 1].y) / (trunk[k].y - trunk[k - 1].y));
  }
  return trunk[trunk.length - 1].clone();
}

const _t = new THREE.Vector3();
const _n = new THREE.Vector3();
const _b = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();

/**
 * A ribbed tube along `path` (its start open, inside the ground or the trunk; its end domed),
 * `radius` thick at each point of it, `ribs` ridges round with grooves `groove` of its radius deep, and (unless `far`)
 * tufts of spines along the ridges from `spinesFrom` m along it; its start closed with flesh with `capStart`. Non-indexed, coloured per face.
 */
function tube(
  path: THREE.Vector3[],
  radius: (at: THREE.Vector3) => number,
  ribs: number,
  groove: number,
  random: () => number,
  far: boolean,
  spinesFrom: number,
  capStart = false,
): THREE.BufferGeometry {
  const C = CACTUS;
  const round = ribs * 2;
  // Rings along the path, each turned to follow it without twisting (parallel transport).
  const rings: THREE.Vector3[][] = [];
  const tangent = path[1].clone().sub(path[0]).normalize();
  const normal = new THREE.Vector3(1, 0, 0);
  if (Math.abs(tangent.dot(normal)) > 0.9) normal.set(0, 0, 1);
  normal.sub(_v.copy(tangent).multiplyScalar(normal.dot(tangent))).normalize();
  const ridges: { at: THREE.Vector3; out: THREE.Vector3 }[][] = [];
  const jitter = far ? 0 : C.jitter;
  const ring = (centre: THREE.Vector3, r: number, deep: number) => {
    _b.crossVectors(tangent, normal);
    const out: THREE.Vector3[] = [];
    const tops: { at: THREE.Vector3; out: THREE.Vector3 }[] = [];
    for (let j = 0; j < round; j++) {
      const a = (j / round) * Math.PI * 2;
      _v.copy(normal).multiplyScalar(Math.cos(a)).addScaledVector(_b, Math.sin(a));
      const rr = (j % 2 === 0 ? r : r * (1 - deep)) * (1 + (random() * 2 - 1) * jitter);
      out.push(centre.clone().addScaledVector(_v, rr));
      if (j % 2 === 0) tops.push({ at: out[j].clone(), out: _v.clone() });
    }
    rings.push(out);
    ridges.push(tops);
  };
  // Swelling and narrowing along it, by distance along it (m).
  const phase = [random() * 6.28, random() * 6.28];
  const bulge = (s: number) => 1 + C.bulge * (0.6 * Math.sin(s * 2.4 + phase[0]) + 0.4 * Math.sin(s * 4.9 + phase[1]));
  let s = 0;
  for (let k = 0; k < path.length; k++) {
    if (k > 0) s += path[k].distanceTo(path[k - 1]);
    if (k > 0) {
      const next = (k < path.length - 1 ? path[k + 1] : path[k]).clone().sub(path[k - 1]).normalize();
      _q.setFromUnitVectors(tangent, next);
      normal.applyQuaternion(_q);
      tangent.copy(next);
    }
    ring(path[k], radius(path[k]) * bulge(s), groove);
  }
  // The domed top: rings closing in, the ribs and grooves running on over it to its tip.
  const end = path[path.length - 1];
  const r = radius(end) * bulge(s);
  const domeSteps = far ? 2 : 4;
  for (let k = 1; k < domeSteps; k++) {
    const a = (k / domeSteps) * (Math.PI / 2);
    ring(end.clone().addScaledVector(tangent, Math.sin(a) * r * 0.75), Math.cos(a) * r, groove);
  }
  const tip = end.clone().addScaledVector(tangent, r * 0.75);

  const positions: number[] = [];
  const colours: number[] = [];
  const domeFrom = path.length - 1;
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, colour: THREE.Color) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (let k = 0; k < 3; k++) colours.push(colour.r, colour.g, colour.b);
  };
  for (let k = 0; k < rings.length - 1; k++) {
    for (let j = 0; j < round; j++) {
      const a = rings[k][j];
      const b = rings[k][(j + 1) % round];
      const c = rings[k + 1][(j + 1) % round];
      const d = rings[k + 1][j];
      const colour = j % 2 === 0 ? C.skin : C.skinDark;
      tri(a, b, c, colour);
      tri(a, c, d, colour);
    }
  }
  const last = rings[rings.length - 1];
  for (let j = 0; j < round; j++) tri(last[j], last[(j + 1) % round], tip, j % 2 === 0 ? C.skin : C.skinDark);
  // Its start closed with flesh (an arm's, hidden in the trunk until it breaks off). The rings run
  // round its way along, so this way round the cap faces back.
  if (capStart) for (let j = 0; j < round; j++) tri(path[0], rings[0][(j + 1) % round], rings[0][j], C.flesh);

  // Spines: tufts along every other ridge, every `areole` m or so, each such ridge's staggered
  // against its neighbours', on over the dome (facing out from its middle there), and one on its
  // tip; none underground.
  if (!far) {
    for (const ridge of ridges.slice(domeFrom + 1)) for (const top of ridge) top.out.copy(top.at).sub(end).normalize();
    for (let r = 0; r < ridges[0].length; r += 2) {
      let next = spinesFrom + (r % 4 ? 0.5 : 1) * C.areole;
      let along = 0;
      for (let k = 1; k < ridges.length; k++) {
        const a = ridges[k - 1][r];
        const b = ridges[k][r];
        const len = a.at.distanceTo(b.at);
        for (; next <= along + len; next += C.areole * (0.75 + 0.5 * random())) {
          const t = (next - along) / len;
          const at = a.at.clone().lerp(b.at, t);
          if (at.y < 0.1 || random() > C.tufts) continue;
          tuft(at, a.out.clone().lerp(b.out, t).normalize(), b.at.clone().sub(a.at).normalize(), random, tri);
        }
        along += len;
      }
    }
    tuft(tip, tangent, tangent, random, tri);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  return g;
}

type Tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, colour: THREE.Color) => void;

/**
 * A tuft of spines on the rib at `at`, facing `out`, the cactus growing on `along` there: one long
 * main spine nearly straight out, the rest shorter and fanned round it, all raked a little toward
 * its top (see CACTUS: perTuft, main, spine, splay, rake).
 */
function tuft(at: THREE.Vector3, out: THREE.Vector3, along: THREE.Vector3, random: () => number, tri: Tri): void {
  const C = CACTUS;
  const count = Math.round(between(C.perTuft, random()));
  const facing = out.clone().addScaledVector(along, C.rake).normalize();
  spine(at, facing, 0.15, between(C.main, random()), random, tri);
  for (let s = 1; s < count; s++) spine(at, facing, C.splay, between(C.spine, random()), random, tri);
}

/** One spine: a thin three-sided point `length` m long from the rib at `at`, splayed out from `out` by up to `splay` rad-ish. */
function spine(at: THREE.Vector3, out: THREE.Vector3, splay: number, length: number, random: () => number, tri: Tri): void {
  const C = CACTUS;
  const dir = out.clone().add(new THREE.Vector3(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1).multiplyScalar(splay)).normalize();
  const tip = at.clone().addScaledVector(dir, length);
  _t.copy(dir);
  _n.set(0, 1, 0);
  if (Math.abs(_t.dot(_n)) > 0.9) _n.set(1, 0, 0);
  _n.cross(_t).normalize();
  _b.crossVectors(_t, _n);
  const w = C.width;
  const base = [0, 1, 2].map((k) => {
    const a = (k / 3) * Math.PI * 2;
    return at.clone().addScaledVector(_n, Math.cos(a) * w).addScaledVector(_b, Math.sin(a) * w);
  });
  for (let k = 0; k < 3; k++) tri(base[k], base[(k + 1) % 3], tip, C.spines);
}

/**
 * What part of a piece of a broken cactus collides as, in the cactus's own frame at scale 1: a
 * stretch of trunk an upright cylinder `radius` thick from `y0` to `y1` round `centre`, an arm the
 * hull of `points`.
 */
export type PieceShape =
  | { kind: 'cylinder'; centre: THREE.Vector3; radius: number; y0: number; y1: number }
  | { kind: 'hull'; points: Float32Array };

/**
 * What a piece of a broken cactus is, to break it again: a stretch of trunk between breaks `lower`
 * and `upper` (null: up over the dome) with arms `arms` still on it (its shapes after the trunk's,
 * in this order); an arm whole; or one of an arm's halves, snapped at its elbow (see armHalves).
 */
export type PiecePart =
  | { kind: 'trunk'; lower: TrunkBreak; upper: TrunkBreak | null; arms: number[] }
  | { kind: 'arm'; arm: number }
  | { kind: 'half' };

/**
 * A piece of a broken cactus (see cactusPieces): its geometry (the cactus's own frame, scale 1),
 * where its middle is, what it collides as (a stretch of trunk with any arms still on it, or an
 * arm on its own) and what it is.
 */
export interface CactusPiece {
  geometry: THREE.BufferGeometry;
  centre: THREE.Vector3;
  shapes: PieceShape[];
  part: PiecePart;
}

/** At most this many of an arm's points go into its hull. */
const HULL_POINTS = 300;

const models = new Map<number, CactusModel>();
const nearModel = (i: number) => {
  let m = models.get(i);
  if (!m) models.set(i, (m = cactusModel(i, false)));
  return m;
};

/**
 * A break across a cactus's trunk: `y` m up its middle (at scale 1), rising by `slope` (m per m,
 * along x and z of the cactus's own frame) across it; torn (see breakLine).
 */
export interface TrunkBreak {
  y: number;
  slope: readonly [number, number];
}

/** A straight stretch of a standing cactus's arm, in the cactus's own frame at scale 1 (m): a cylinder `radius` thick from `from` to `to`. */
export interface ArmSegment {
  from: THREE.Vector3;
  to: THREE.Vector3;
  radius: number;
}

/** What each arm of cactus shape `i` collides as while it stands (see PropScatter.populate). */
export function cactusArms(i: number): readonly ArmSegment[][] {
  return nearModel(i).arms.map((a) => a.segments);
}

/** How far (m, at scale 1) cactus shape `i` reaches out from its middle line at most: its trunk, or its arms. */
export function cactusReach(i: number): number {
  let reach = CACTUS_PLANS[i].radius;
  for (const arm of cactusArms(i)) for (const g of arm) reach = Math.max(reach, Math.hypot(g.to.x, g.to.z) + g.radius, Math.hypot(g.from.x, g.from.z) + g.radius);
  return reach;
}

/** How high (m, at scale 1) the trunk of cactus shape `i` can break and still leave every arm above the break. */
export function lowestArm(i: number): number {
  return Math.min(Infinity, ...CACTUS_PLANS[i].arms.map((a) => a.at - a.radius));
}

/**
 * Cactus shape `i`'s trunk from the first of `breaks` up to `upper` (null: over its dome), with
 * arms `arms` on it, broken at the rest of `breaks` (lowest first): it comes off in pieces
 * between them; each of those arms comes off on its own if `armsOff` (by arm) says so for it,
 * else it stays on its stretch of trunk. Every break is closed with flesh. A whole cactus broken
 * at `breaks` comes off in these pieces from the first up (the stump below stays standing: see
 * cactusStump).
 */
export function cactusPieces(
  i: number,
  breaks: readonly TrunkBreak[],
  armsOff: readonly boolean[],
  upper: TrunkBreak | null = null,
  arms: readonly number[] = CACTUS_PLANS[i].arms.map((_, k) => k),
): CactusPiece[] {
  const m = nearModel(i);
  const plan = CACTUS_PLANS[i];
  const top = plan.height + m.radius(plan.height) * 0.75;
  const trunk = breaks.map((below, k) => {
    const above = breaks[k + 1] ?? upper;
    const y0 = below.y;
    const y1 = above?.y ?? top;
    const centre = m.axis((y0 + y1) / 2);
    const shape: PieceShape = { kind: 'cylinder', centre, radius: m.radius((y0 + y1) / 2) * 0.95, y0, y1 };
    const shapes: PieceShape[] = [shape];
    return { geometries: [band(m, i, below, above)], centre, shapes, y0, y1, lower: below, upper: above, arms: [] as number[] };
  });
  const loose: CactusPiece[] = [];
  for (const k of arms) {
    const arm = m.arms[k];
    const shape = armHull(m, arm.geometry);
    const at = plan.arms[k].at;
    const on = trunk.find((t) => at >= t.y0 && at < t.y1);
    if (!armsOff[k] && on) {
      on.geometries.push(arm.geometry);
      on.shapes.push(shape);
      on.arms.push(k);
      continue;
    }
    loose.push({ geometry: arm.geometry.clone(), centre: hullCentre(shape.points), shapes: [shape], part: { kind: 'arm', arm: k } });
  }
  // The trunk's pieces first, lowest first (the one hit), then the loose arms.
  const pieces = trunk.map((t): CactusPiece => {
    const geometry = t.geometries.length > 1 ? mergeGeometries(t.geometries) : t.geometries[0];
    if (!geometry) throw new Error('Cactus piece merge failed: part attributes differ');
    return { geometry, centre: t.centre, shapes: t.shapes, part: { kind: 'trunk', lower: t.lower, upper: t.upper, arms: t.arms } };
  });
  return [...pieces, ...loose];
}

/**
 * The hull an arm (or part of one) of model `m` collides as: its points (`geometry`'s, at most
 * HULL_POINTS of them, and `extra`), leaving out the stretch inside the trunk (the arm and the
 * trunk would start inside each other).
 */
function armHull(m: CactusModel, geometry: THREE.BufferGeometry, extra: readonly THREE.Vector3[] = []): { kind: 'hull'; points: Float32Array } {
  const pos = geometry.getAttribute('position');
  const kept: number[] = [];
  const keep = (x: number, y: number, z: number) => {
    const axis = m.axis(y);
    if (Math.hypot(x - axis.x, z - axis.z) >= m.radius(y) * 1.05) kept.push(x, y, z);
  };
  const every = Math.max(1, Math.floor(pos.count / HULL_POINTS));
  for (let v = 0; v < pos.count; v += every) keep(pos.getX(v), pos.getY(v), pos.getZ(v));
  for (const p of extra) keep(p.x, p.y, p.z);
  return { kind: 'hull', points: new Float32Array(kept) };
}

/** The middle of a hull's `points` (x, y, z after each other). */
function hullCentre(points: Float32Array): THREE.Vector3 {
  const centre = new THREE.Vector3();
  for (let v = 0; v < points.length; v += 3) centre.add(_v.set(points[v], points[v + 1], points[v + 2]));
  return centre.divideScalar(Math.max(1, points.length / 3));
}

/** How far apart (m) two breaks across the trunk must keep all round it, so their torn edges never cross. */
const BREAK_CLEAR = 0.1;

/**
 * Whether breaks `lower` and `upper` (null: the top of the trunk, under its dome) across cactus
 * shape `i`'s trunk keep BREAK_CLEAR apart all round its skin, torn as they are (see breakLine).
 */
export function breaksClear(i: number, lower: TrunkBreak, upper: TrunkBreak | null): boolean {
  const m = nearModel(i);
  const below = breakLine(i, lower);
  const above = upper ? breakLine(i, upper) : () => CACTUS_PLANS[i].height;
  // Every tooth's tip and notch (see breakLine), and halfway between.
  const n = CACTUS.ribs * 8;
  const r = m.radius(lower.y);
  const R = m.radius(upper?.y ?? CACTUS_PLANS[i].height);
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    if (above(R * Math.cos(a), R * Math.sin(a), a) - below(r * Math.cos(a), r * Math.sin(a), a) < BREAK_CLEAR) return false;
  }
  return true;
}

/**
 * Arm `k` of cactus shape `i`, off on its own, snapped at its elbow: the stretch from the trunk
 * to the elbow and the rest up to its tip, each closed with flesh where it tore.
 */
export function armHalves(i: number, k: number): CactusPiece[] {
  const m = nearModel(i);
  const arm = m.arms[k];
  const [, inward, outward] = arm.segments;
  // Across the arm at its elbow: square to its way there (from the elbow's corner up to where it rises).
  const at = inward.to;
  const along = outward.to.clone().sub(inward.from).normalize();
  const u = arm.dir.clone().addScaledVector(along, -arm.dir.dot(along)).normalize();
  const w = new THREE.Vector3().crossVectors(along, u);
  const radius = inward.radius / 0.95;
  // Torn like the trunk (see BREAK_EDGE), as deep for its thickness.
  const random = mulberry32(CACTUS_PLANS[i].seed + 31 * (k + 1));
  const tear = tearLine(random, (BREAK_EDGE.depth * radius) / CACTUS_PLANS[i].radius);
  const off = (p: THREE.Vector3) => {
    const o = _v.copy(p).sub(at);
    return o.dot(along) - tear(Math.atan2(o.dot(w), o.dot(u)));
  };
  const halves = [-1, 1].map((sign) => {
    const positions: number[] = [];
    const colours: number[] = [];
    const rim: THREE.Vector3[] = [];
    const pos = arm.geometry.getAttribute('position');
    const col = arm.geometry.getAttribute('color');
    for (let v = 0; v < pos.count; v += 3) {
      const poly = clip(
        [0, 1, 2].map((j) => ({
          p: new THREE.Vector3(pos.getX(v + j), pos.getY(v + j), pos.getZ(v + j)),
          c: new THREE.Color(col.getX(v + j), col.getY(v + j), col.getZ(v + j)),
        })),
        (q) => sign * off(q.p),
        (p) => rim.push(p),
      );
      for (let j = 1; j + 1 < poly.length; j++) {
        for (const q of [poly[0], poly[j], poly[j + 1]]) {
          positions.push(q.p.x, q.p.y, q.p.z);
          colours.push(q.c.r, q.c.g, q.c.b);
        }
      }
    }
    // Closed with flesh, round it in order, leaving out the spines cut through near it; facing out of this half.
    const ring = rim
      .filter((p) => _v.copy(p).sub(at).addScaledVector(along, -_v.dot(along)).length() < radius * 1.1)
      .map((p) => ({ p, a: Math.atan2(_v.copy(p).sub(at).dot(w), _v.dot(u)) }))
      .sort((p, q) => p.a - q.a)
      .filter((p, j, all) => j === 0 || p.a - all[j - 1].a > 1e-4)
      .map((p) => p.p);
    const facing = along.clone().multiplyScalar(-sign);
    const c = CACTUS.flesh;
    const _e1 = new THREE.Vector3();
    const _e2 = new THREE.Vector3();
    for (let j = 0; j < ring.length; j++) {
      let a = ring[j];
      let b = ring[(j + 1) % ring.length];
      _e1.copy(a).sub(at);
      _e2.copy(b).sub(at);
      if (_e1.cross(_e2).dot(facing) < 0) [a, b] = [b, a];
      positions.push(at.x, at.y, at.z, a.x, a.y, a.z, b.x, b.y, b.z);
      for (let n = 0; n < 3; n++) colours.push(c.r, c.g, c.b);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
    const shape = armHull(m, geometry, ring);
    return { geometry, centre: hullCentre(shape.points), shapes: [shape], part: { kind: 'half' } } satisfies CactusPiece;
  });
  return halves;
}

/** The stump left standing of cactus shape `i` broken at `cut` (see cactusPieces). */
export function cactusStump(i: number, cut: TrunkBreak): THREE.BufferGeometry {
  return band(nearModel(i), i, null, cut);
}

/**
 * How a break runs round the trunk (see breakLine): torn, a tooth of skin up or a notch down at
 * every edge between the ribs' facets (the cut can only bend where the skin has corners: in
 * between it runs straight), each up to `depth` m higher or lower than its neighbours, over a
 * slower wander of up to `wander` m.
 */
const BREAK_EDGE = { depth: 0.22, wander: 0.04 };

/**
 * The height of break `b` across the trunk of cactus shape `i` at a point on it `off` its middle
 * (x and z) at angle `a` round it (rad): torn (see BREAK_EDGE), and sloping; the same each time
 * for the same break (so the pieces either side of it, and a stump drawn again later, match).
 */
function breakLine(i: number, b: TrunkBreak): (offX: number, offZ: number, a: number) => number {
  const E = BREAK_EDGE;
  const { y, slope } = b;
  const random = mulberry32(CACTUS_PLANS[i].seed + Math.round(y * 1000) + Math.round(slope[0] * 997) * 7 + Math.round(slope[1] * 991) * 13);
  const tear = tearLine(random, E.depth);
  return (offX, offZ, a) => y + slope[0] * offX + slope[1] * offZ + tear(a);
}

/**
 * How far a tear round a cactus's skin runs off straight at angle `a` round it (rad): a tooth or
 * a notch at every edge between the ribs' facets, by up to `depth` m in all, over a slower wander
 * (see BREAK_EDGE). Drawn from `random`.
 */
function tearLine(random: () => number, depth: number): (a: number) => number {
  const p1 = random() * 6.28;
  const p2 = random() * 6.28;
  // Each tooth's tip or notch, on the skin's edges (they sit at even steps round it: see tube):
  // alternately up and down, by a random share of `depth`.
  const teeth = CACTUS.ribs * 2;
  const tips = Array.from({ length: teeth }, (_, k) => (k % 2 ? 1 : -1) * (0.3 + 0.7 * random()) * depth * 0.5);
  return (a) => {
    const t = ((a / (2 * Math.PI)) % 1 + 1) % 1 * teeth;
    const k = Math.floor(t);
    const tooth = THREE.MathUtils.lerp(tips[k], tips[(k + 1) % teeth], t - k);
    return tooth + BREAK_EDGE.wander * (0.6 * Math.sin(2 * a + p1) + 0.4 * Math.sin(3 * a + p2));
  };
}

/**
 * The trunk between breaks `lower` and `upper` (see breakLine; null for none: down into the
 * ground, up over the dome): its faces cut along each break, which is closed with flesh out to
 * exactly where the cut crossed its skin.
 */
function band(m: CactusModel, i: number, lower: TrunkBreak | null, upper: TrunkBreak | null): THREE.BufferGeometry {
  const pos = m.trunk.getAttribute('position');
  const col = m.trunk.getAttribute('color');
  const below = lower ? breakLine(i, lower) : null;
  const above = upper ? breakLine(i, upper) : null;
  // How far a point is inside the band (≥ 0 inside), against each break.
  const side = (line: ReturnType<typeof breakLine>, sign: number) => (v: Vertex) => {
    const axis = m.axis(v.p.y);
    const offX = v.p.x - axis.x;
    const offZ = v.p.z - axis.z;
    return sign * (v.p.y - line(offX, offZ, Math.atan2(offZ, offX)));
  };
  const positions: number[] = [];
  const colours: number[] = [];
  // Where the cut crossed the skin, along each break.
  const rimBelow: THREE.Vector3[] = [];
  const rimAbove: THREE.Vector3[] = [];
  for (let k = 0; k < pos.count; k += 3) {
    let poly: Vertex[] = [0, 1, 2].map((v) => ({
      p: new THREE.Vector3(pos.getX(k + v), pos.getY(k + v), pos.getZ(k + v)),
      c: new THREE.Color(col.getX(k + v), col.getY(k + v), col.getZ(k + v)),
    }));
    if (below) poly = clip(poly, side(below, 1), (p) => rimBelow.push(p));
    if (above) poly = clip(poly, side(above, -1), (p) => rimAbove.push(p));
    for (let v = 1; v + 1 < poly.length; v++) {
      for (const q of [poly[0], poly[v], poly[v + 1]]) {
        positions.push(q.p.x, q.p.y, q.p.z);
        colours.push(q.c.r, q.c.g, q.c.b);
      }
    }
  }
  const cap = (y: number, rim: THREE.Vector3[], up: boolean) => {
    const centre = m.axis(y);
    const r = m.radius(y);
    // Round it in order, leaving out the spines cut through near it (they stand off the skin).
    const ring = rim
      .filter((p) => Math.hypot(p.x - centre.x, p.z - centre.z) < r * 1.1)
      .map((p) => ({ p, a: Math.atan2(p.z - centre.z, p.x - centre.x) }))
      .sort((u, v) => u.a - v.a)
      .filter((u, j, all) => j === 0 || u.a - all[j - 1].a > 1e-4)
      .map((u) => u.p);
    const n = ring.length;
    const c = CACTUS.flesh;
    for (let j = 0; j < n; j++) {
      // Round the way the angle grows, (centre, j + 1, j) faces up.
      const [a, b] = up ? [ring[(j + 1) % n], ring[j]] : [ring[j], ring[(j + 1) % n]];
      positions.push(centre.x, y, centre.z, a.x, a.y, a.z, b.x, b.y, b.z);
      for (let v = 0; v < 3; v++) colours.push(c.r, c.g, c.b);
    }
  };
  if (lower) cap(lower.y, rimBelow, false);
  if (upper) cap(upper.y, rimAbove, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  return g;
}

interface Vertex {
  p: THREE.Vector3;
  c: THREE.Color;
}

/**
 * The part of polygon `poly` where `inside` is ≥ 0 (Sutherland–Hodgman), new corners found along
 * its edges (each told to `cut`).
 */
function clip(poly: Vertex[], inside: (v: Vertex) => number, cut: (p: THREE.Vector3) => void): Vertex[] {
  const out: Vertex[] = [];
  for (let k = 0; k < poly.length; k++) {
    const a = poly[k];
    const b = poly[(k + 1) % poly.length];
    const da = inside(a);
    const db = inside(b);
    if (da >= 0) out.push(a);
    if (da >= 0 !== db >= 0) {
      const t = da / (da - db);
      const p = a.p.clone().lerp(b.p, t);
      out.push({ p, c: a.c.clone().lerp(b.c, t) });
      cut(p);
    }
  }
  return out;
}
