import * as THREE from 'three';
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
  /** Colours: the skin, its alternate facets (so the ribs read, on up over the tops), and the spines. */
  skin: new THREE.Color('#7d9138'),
  skinDark: new THREE.Color('#687b2e'),
  spines: new THREE.Color('#e6d6a6'),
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
 * on y = 0): its trunk and arms, a separate part each (see bc-077.9.2: it breaks along them).
 * `far` builds a stand-in for the far view: fewer ribs and rings, no spines.
 */
export function buildCactus(i: number, far = false): THREE.BufferGeometry[] {
  const p = CACTUS_PLANS[i];
  const random = mulberry32(p.seed + 1);
  const ribs = far ? 4 : CACTUS.ribs;
  const step = far ? 1.2 : 0.3;
  const parts: THREE.BufferGeometry[] = [];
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
  parts.push(tube(trunk, belly, ribs, far ? 0 : CACTUS.groove, random, far, 0));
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
    // No spines on the stretch inside the trunk (they'd poke out through it).
    parts.push(tube(path, thickness, ribs, far ? 0 : CACTUS.groove, random, far, p.radius));
  }
  return parts;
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
 * tufts of spines along the ridges from `spinesFrom` m along it. Non-indexed, coloured per face.
 */
function tube(
  path: THREE.Vector3[],
  radius: (at: THREE.Vector3) => number,
  ribs: number,
  groove: number,
  random: () => number,
  far: boolean,
  spinesFrom: number,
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
