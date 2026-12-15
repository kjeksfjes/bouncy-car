import * as THREE from 'three';
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js';
import { GRAVITY } from '../constants';
import FRESHENER_SVG from './freshener.svg?raw';

/**
 * A pine air freshener hanging from the rear-view mirror: a card cut as the tree, white,
 * printed green on both faces (the vector artwork in freshener.svg: the tree, its lettering and
 * label left white), on a thread through a hole near its tip. `height` m tall, `thick` m thick;
 * the hole `hole.at` of the height down from the tip; the thread hangs `below` m past what it
 * clears (the mirror's housing). It swings as a pendulum on the thread, pulled by gravity and the
 * car's own acceleration (felt from its velocity, smoothed over `smoothing` s), damped by
 * `damping` (1/s), never more than `maxSwing` (rad) from hanging straight down the car (or it
 * would swing through the glass). Sizes by eye after the real thing; damping a feel value.
 */
const FRESHENER = {
  height: 0.11,
  thick: 0.0015,
  hole: { at: 0.087, radius: 0.0018 },
  below: 0.03,
  /** How far (m) the print stands off the card's faces, so it doesn't flicker against them. */
  print: 0.0002,
  /** The longest straight piece (m) a curve of the artwork is drawn with, and the points round the thread's hole. */
  piece: 0.001,
  holePoints: 20,
  threadRadius: 0.0005,
  /** How far (m) above the card's tip the thread parts into the loop's two strands. */
  knot: 0.012,
  smoothing: 0.05,
  damping: 1.2,
  maxSwing: (60 * Math.PI) / 180,
  green: new THREE.Color('#00643e'),
  white: new THREE.Color('#f2f1ea'),
  thread: new THREE.Color('#d8d4c8'),
};

// A faint glow of their own: in the cabin's shade, under the roof, they'd read as near black.
const materials = {
  print: new THREE.MeshStandardMaterial({ color: FRESHENER.green, emissive: FRESHENER.green, emissiveIntensity: 0.3, roughness: 0.9 }),
  card: new THREE.MeshStandardMaterial({ color: FRESHENER.white, emissive: FRESHENER.white, emissiveIntensity: 0.25, roughness: 0.9 }),
  thread: new THREE.MeshStandardMaterial({ color: FRESHENER.thread, roughness: 0.9 }),
};

/**
 * The artwork in metres: its tip at the origin, y up (the tree hangs below), `height` tall, with
 * the thread's hole punched through. The card is the first outline (the tree's); the print every
 * green shape (holes where it's white). Built once.
 */
let artwork: { card: THREE.BufferGeometry; print: THREE.BufferGeometry } | null = null;

/**
 * `path`'s outline as points, each of its curves cut into pieces no longer than `step` (a long
 * sweep gets many, a short bend few; a straight one stays one), without repeating its first point.
 */
function pointsAlong(path: THREE.Path, step: number): THREE.Vector2[] {
  const points: THREE.Vector2[] = [];
  for (const curve of path.curves) {
    const n = (curve as THREE.LineCurve).isLineCurve ? 1 : Math.max(1, Math.ceil(curve.getLength() / step));
    for (let i = points.length > 0 ? 1 : 0; i <= n; i++) {
      const p = curve.getPoint(i / n) as THREE.Vector2;
      if (points.length === 0 || p.distanceTo(points[points.length - 1]) > step * 1e-3) points.push(p);
    }
  }
  if (points.length > 1 && points[0].distanceTo(points[points.length - 1]) <= step * 1e-3) points.pop();
  return points;
}

function buildArtwork(): { card: THREE.BufferGeometry; print: THREE.BufferGeometry } {
  const F = FRESHENER;
  const paths = new SVGLoader().parse(FRESHENER_SVG).paths;
  // Its size from a fine pass round the tree's outline first, which sets how long a piece is in the artwork's units.
  const rough = paths[0].subPaths[0].getPoints(24);
  const top = Math.min(...rough.map((p) => p.y));
  const bottom = Math.max(...rough.map((p) => p.y));
  const tip = rough.reduce((a, b) => (b.y < a.y ? b : a));
  const scale = F.height / (bottom - top);
  const step = F.piece / scale;
  const toMetres = (points: THREE.Vector2[]) => points.map((p) => new THREE.Vector2((p.x - tip.x) * scale, -(p.y - top) * scale));
  const hole = () => {
    const points: THREE.Vector2[] = [];
    for (let i = 0; i < F.holePoints; i++) {
      const a = (-i / F.holePoints) * Math.PI * 2;
      points.push(new THREE.Vector2(F.hole.radius * Math.cos(a), -F.hole.at * F.height + F.hole.radius * Math.sin(a)));
    }
    return new THREE.Path(points);
  };

  const card = new THREE.Shape(toMetres(pointsAlong(paths[0].subPaths[0], step)));
  card.holes.push(hole());
  const printShapes = paths.flatMap((path) =>
    SVGLoader.createShapes(path).map((shape) => {
      const out = new THREE.Shape(toMetres(pointsAlong(shape, step)));
      out.holes = shape.holes.map((h) => new THREE.Path(toMetres(pointsAlong(h, step))));
      return out;
    }),
  );
  // The hole goes through the print too: through the largest shape, the tree's.
  const area = (s: THREE.Shape) => Math.abs(THREE.ShapeUtils.area(s.getPoints()));
  printShapes.reduce((a, b) => (area(b) > area(a) ? b : a)).holes.push(hole());
  return {
    card: new THREE.ExtrudeGeometry(card, { depth: F.thick, bevelEnabled: false, curveSegments: 1 }).translate(0, 0, -F.thick / 2),
    print: new THREE.ShapeGeometry(printShapes, 1),
  };
}

/**
 * The freshener (see FRESHENER), its own geometry (the car disposes it with the rest), hanging
 * from a group at `at` (car-local) that turns to swing it: the thread clears `clear` m below.
 * Returns the group and the length to the card's middle, which it swings about.
 */
export function buildFreshener(at: THREE.Vector3, clear: number): { pivot: THREE.Group; length: number } {
  const F = FRESHENER;
  const H = F.height;
  artwork ??= buildArtwork();
  const thread = clear + F.below;
  // Hung by the hole, at the thread's end.
  const drop = F.hole.at * H - thread;
  const card = artwork.card.clone().translate(0, drop, 0);
  // Printed on both faces, the back one turned round so it reads the right way from behind.
  const front = artwork.print.clone().translate(0, drop, F.thick / 2 + F.print);
  const back = artwork.print.clone().translate(0, drop, F.thick / 2 + F.print).rotateY(Math.PI);
  const tip = drop;
  const knot = tip + F.knot;
  const string = new THREE.CylinderGeometry(F.threadRadius, F.threadRadius, -knot, 4).translate(0, knot / 2, 0);
  const loop = threadLoop(knot, tip, -thread + F.hole.radius);

  const pivot = new THREE.Group();
  pivot.position.copy(at);
  for (const [geometry, material] of [[card, materials.card], [front, materials.print], [back, materials.print], [string, materials.thread], [loop, materials.thread]] as const) {
    pivot.add(new THREE.Mesh(geometry, material));
  }
  return { pivot, length: thread + (1 - F.hole.at) * H * 0.5 };
}

/**
 * The thread's loop through the hole (pivot-local, the card in the z = 0 plane): from the knot
 * down over the tip onto the card's front face, down it to the hole's top edge, round that edge
 * through the hole (where the card's weight hangs on it) and back up the back face to the knot.
 */
function threadLoop(knot: number, tip: number, holeTop: number): THREE.BufferGeometry {
  const F = FRESHENER;
  // Its middle's distance from the card's middle plane, lying on either face.
  const off = F.thick / 2 + F.threadRadius;
  const points = [new THREE.Vector3(0, knot, 0), new THREE.Vector3(0, tip + 0.002, off), new THREE.Vector3(0, holeTop + 0.002, off)];
  const ARC = 8;
  for (let i = 0; i <= ARC; i++) {
    const a = (i / ARC) * Math.PI;
    points.push(new THREE.Vector3(0, holeTop - off * Math.sin(a), off * Math.cos(a)));
  }
  points.push(new THREE.Vector3(0, holeTop + 0.002, -off), new THREE.Vector3(0, tip + 0.002, -off), new THREE.Vector3(0, knot, 0));
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, false, 'centripetal'), 64, F.threadRadius, 5, false);
}

const DOWN = new THREE.Vector3(0, -1, 0);
const _acc = new THREE.Vector3();
const _g = new THREE.Vector3();
const _inverse = new THREE.Quaternion();
const _horizontal = new THREE.Vector3();

/** Swings the freshener (see FRESHENER): a spherical pendulum in the car's own frame. */
export class FreshenerSwing {
  /** Which way it hangs from the pivot, car-local (unit), and how its card moves (m/s). */
  private readonly hang = DOWN.clone();
  private readonly speed = new THREE.Vector3();
  /** The car's acceleration, smoothed (world, m/s²), and its velocity last frame. */
  private readonly accel = new THREE.Vector3();
  private readonly lastVelocity = new THREE.Vector3();
  private primed = false;

  constructor(
    private readonly pivot: THREE.Object3D,
    private readonly length: number,
  ) {}

  /** Hangs it straight down again, at rest (a car put somewhere new). */
  reset(): void {
    this.hang.copy(DOWN);
    this.speed.set(0, 0, 0);
    this.accel.set(0, 0, 0);
    this.primed = false;
    this.pivot.quaternion.identity();
  }

  /** One frame of `dt` s, the car moving at `velocity` (world) and turned by `quaternion`. */
  update(dt: number, velocity: THREE.Vector3, quaternion: THREE.Quaternion): void {
    if (dt <= 0) return;
    const F = FRESHENER;
    dt = Math.min(dt, 1 / 30);
    if (!this.primed) {
      this.lastVelocity.copy(velocity);
      this.primed = true;
    }
    _acc.subVectors(velocity, this.lastVelocity).divideScalar(dt);
    this.lastVelocity.copy(velocity);
    this.accel.lerp(_acc, 1 - Math.exp(-dt / F.smoothing));
    // What it feels in the car: gravity, less the car's acceleration, in the car's frame.
    _g.set(0, -GRAVITY, 0).sub(this.accel).applyQuaternion(_inverse.copy(quaternion).invert());
    // Only the pull across the thread swings it; the thread takes the rest.
    _g.addScaledVector(this.hang, -_g.dot(this.hang)).addScaledVector(this.speed, -F.damping);
    this.speed.addScaledVector(_g, dt);
    this.speed.addScaledVector(this.hang, -this.speed.dot(this.hang));
    this.hang.multiplyScalar(this.length).addScaledVector(this.speed, dt).normalize();
    // Kept off the glass: no further than maxSwing from straight down the car.
    if (-this.hang.y < Math.cos(F.maxSwing)) {
      _horizontal.set(this.hang.x, 0, this.hang.z).normalize();
      this.hang.copy(DOWN).multiplyScalar(Math.cos(F.maxSwing)).addScaledVector(_horizontal, Math.sin(F.maxSwing));
      this.speed.multiplyScalar(0.5);
    }
    this.pivot.quaternion.setFromUnitVectors(DOWN, this.hang);
  }
}
