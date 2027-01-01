import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CarPiece } from './carModel';
import { fallRate, settles } from './snowCover';

/**
 * The windshield's two wipers, after shop photos of the 1970–74 Challenger and Barracuda's: an arm of a
 * folded cover and a flat bar, and a 16-inch blade; the driver's has a second bar that turns the blade
 * as it goes, so it ends up along the pillar. (On the real car they rest hidden under the hood's
 * rear edge; this hood ends at the glass, so they rest on its foot.) The marks they leave on the glass
 * and the snow they take off it (see paneShine) come from the same numbers.
 *
 * On the glass, points are [x, up along it from its middle] (m) and angles go from the car's right
 * toward up. The lengths are the photos', against the blade's 16 inches; where they stand and how far they turn is by eye.
 */
export interface Wiper {
  /** Where it turns, just below the glass's foot. */
  pivot: readonly [x: number, up: number];
  /** From there to the blade's middle. */
  arm: number;
  blade: number;
  /** Which way the arm points at rest and at the end of its sweep. */
  sweep: readonly [rest: number, end: number];
  /** How far the blade has turned back against the arm at the end (evenly on the way there). */
  turn: number;
}

export const WIPERS: readonly Wiper[] = [
  { pivot: [-0.5, -0.319], arm: 0.39, blade: 0.406, sweep: [0.015, 2.04], turn: 0.62 },
  { pivot: [0.14, -0.319], arm: 0.39, blade: 0.406, sweep: [0.015, 1.85], turn: 0 },
];

/**
 * When they run: while it snows harder than `from` (0..1) or snow lies thicker than `lying` on the glass
 * between passes, and then to the end of their sweep. Once up and down takes `time` s, in light and in
 * the heaviest snow (about the two speeds of wipers of the time). Checked every `every` s. By feel.
 */
const RUN = { from: 0.03, lying: 0.08, time: [1.45, 0.95], every: 0.25 };
/**
 * Without the windshield, the spring that holds an arm to the glass snaps it into the opening (at `pull`
 * rad/s²) until it lands on something, at most `furthest` (rad), bouncing back with `bounce` of its speed. By feel.
 */
const FOLD = { pull: 60, furthest: 0.9, bounce: 0.3 };
/** How high over the glass (m) the arms' heads sit on their spindles, where they fold. */
const HEAD = 0.02;
/** Pushed further than this (m) by a crash, a wiper is stuck. */
const STUCK = 0.03;

/**
 * The second bar: how far its spindle stands from the arm's (across the car), and where it joins the
 * blade, along it and beside it from its middle: chosen so the bar keeps its length (within 1 %) as the blade turns.
 */
const BAR = { spindle: -0.02, along: -0.04, beside: 0.0374 };

type Point = readonly [x: number, up: number, off: number];

/** Finds points on the undamaged windshield (`glass`: its triangles, car-local): `off` it at [x, up] (see Wiper), and the way it faces. */
function onGlass(glass: readonly number[]): { at: (p: Point) => THREE.Vector3; out: THREE.Vector3 } {
  const box = new THREE.Box3().setFromArray(glass as number[]);
  const middle = box.getCenter(new THREE.Vector3()).setX(0);
  const triangles: THREE.Triangle[] = [];
  const out = new THREE.Vector3();
  for (let i = 0; i < glass.length; i += 9) {
    const t = new THREE.Triangle(...[0, 3, 6].map((k) => new THREE.Vector3().fromArray(glass, i + k)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]);
    const n = t.getNormal(new THREE.Vector3());
    // Its outer face: turned up and forward.
    if (n.y < 0.3 || n.z > -0.3) continue;
    triangles.push(t);
    out.addScaledVector(n, t.getArea());
  }
  out.setX(0).normalize();
  // Up along it: square to the way it faces, across the car.
  const along = new THREE.Vector3(0, -out.z, out.y);
  const plane = new THREE.Plane();
  const near = new THREE.Vector3();
  const p = new THREE.Vector3();
  /** How far out the glass is there; past its edges, as if its nearest triangle went on. */
  const height = (x: number, up: number): number => {
    p.copy(middle).addScaledVector(along, up).setX(x);
    let best = Infinity;
    let off = 0;
    for (const t of triangles) {
      const h = -t.getPlane(plane).distanceToPoint(p) / plane.normal.dot(out);
      near.copy(p).addScaledVector(out, h);
      const away = t.closestPointToPoint(near, new THREE.Vector3()).distanceTo(near);
      if (away < best) [best, off] = [away, h];
    }
    return off;
  };
  return {
    out,
    at: ([x, up, off]) => middle.clone().addScaledVector(along, up).addScaledVector(out, height(x, up) + off).setX(x),
  };
}

/** Where a part is (car-local), its geometry built along +x from its origin, +y off the glass, +z beside it (up the glass, at rest). */
interface Pose {
  at: THREE.Vector3;
  turn: THREE.Quaternion;
}

interface Shape {
  arm: THREE.BufferGeometry;
  blade: THREE.BufferGeometry;
  /** The spindle(s) it turns on, standing in the cowl: car-local, from the arm's at rest. */
  spindles: THREE.BufferGeometry;
  /** The driver's second bar, and how long it is. */
  bar: THREE.BufferGeometry | null;
  barLength: number;
  /** The arm, the blade and the second bar, evenly through the sweep, rest first. */
  poses: { arm: Pose; blade: Pose; bar: Pose; barLength: number }[];
  /** How far (rad) the arm folds in at each pose before it lands on something, with no glass to rest on. */
  folds: number[];
}

const POSES = 24;

/** Each wiper's shape, by the windshield it's on: the same for every car of a model. */
const shapes = new WeakMap<readonly number[], Shape[]>();

/** How far a wiper lying like `pose` can fold in about its head before it meets one of `under` (see FOLD). */
function foldOf({ arm, blade, bar, barLength }: Shape['poses'][number], wiper: Wiper, under: readonly THREE.Triangle[]): number {
  const axis = new THREE.Vector3(0, 0, -1).applyQuaternion(arm.turn);
  // Every 2 cm along the undersides of the arm and the second bar (past their heads, which stand in the cowl) and the rubber, from the head.
  const points: THREE.Vector3[] = [];
  const head = new THREE.Vector3(0, HEAD, 0).applyQuaternion(arm.turn).add(arm.at);
  const along = (pose: Pose, from: number, to: number, height: number) => {
    for (let x = from; x <= to; x += 0.02) points.push(new THREE.Vector3(x, height, 0).applyQuaternion(pose.turn).add(pose.at).sub(head));
  };
  along(arm, 0.08, wiper.arm, 0.024);
  along(blade, -wiper.blade / 2, wiper.blade / 2, 0);
  if (wiper.turn > 0) along(bar, 0.08, barLength, 0.016);
  const ray = new THREE.Ray();
  const hit = new THREE.Vector3();
  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  const step = 0.06;
  for (let a = 0; a < FOLD.furthest; a += step) {
    let least = 1;
    for (const p of points) {
      from.copy(p).applyAxisAngle(axis, a).add(head);
      to.copy(p).applyAxisAngle(axis, a + step).add(head);
      const length = to.distanceTo(from);
      ray.set(from, to.sub(from).normalize());
      for (const t of under) if (ray.intersectTriangle(t.a, t.b, t.c, false, hit)) least = Math.min(least, hit.distanceTo(from) / length);
    }
    if (least < 1) return a + least * step;
  }
  return FOLD.furthest;
}

/** The triangles (car-local) of the undamaged `pieces` that a wiper turning about `spindle` could reach. */
function near(pieces: readonly CarPiece[], spindle: THREE.Vector3, reach: number): THREE.Triangle[] {
  const sphere = new THREE.Sphere(spindle, reach);
  const box = new THREE.Box3();
  const out: THREE.Triangle[] = [];
  for (const { original, origin } of pieces) {
    for (let i = 0; i < original.length; i += 9) {
      const [a, b, c] = [0, 3, 6].map((k) => new THREE.Vector3().fromArray(original, i + k).add(origin));
      if (box.setFromPoints([a, b, c]).intersectsSphere(sphere)) out.push(new THREE.Triangle(a, b, c));
    }
  }
  return out;
}

/** One wiper's parts and how they lie on the undamaged windshield (`glass`: its triangles, car-local) through its sweep; `under`: what's behind the glass. */
function shapeOf(glass: readonly number[], wiper: Wiper, under: readonly CarPiece[]): Shape {
  const { at, out } = onGlass(glass);
  const { pivot, arm, blade, sweep: [rest, end], turn } = wiper;
  const pose = (from: THREE.Vector3, to: THREE.Vector3): Pose => {
    const x = to.clone().sub(from).normalize();
    const z = new THREE.Vector3().crossVectors(x, out).normalize();
    return { at: from, turn: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, new THREE.Vector3().crossVectors(z, x), z)) };
  };
  const half = blade / 2;
  const poses = Array.from({ length: POSES + 1 }, (_, i) => {
    const share = i / POSES;
    const a = rest + (end - rest) * share;
    const b = a - turn * share;
    const middle = [pivot[0] + arm * Math.cos(a), pivot[1] + arm * Math.sin(a)];
    /** On the glass, `along` the blade from its middle and `beside` it. */
    const on = (along: number, beside = 0) => at([middle[0] + along * Math.cos(b) - beside * Math.sin(b), middle[1] + along * Math.sin(b) + beside * Math.cos(b), 0]);
    const [from, to] = [on(-half), on(half)];
    const lies = pose(from.clone().lerp(to, 0.5), to);
    // Over the ridge down the glass's middle it rests on that.
    const high = Math.max(...[-0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75].map((k) => on(half * k).sub(lies.at).dot(out)));
    lies.at.addScaledVector(out, Math.max(0, high));
    const stands = at([pivot[0] + BAR.spindle, pivot[1], 0]);
    const joint = on(BAR.along, BAR.beside);
    return { arm: pose(at([...pivot, 0]), lies.at.clone()), blade: lies, bar: pose(stands, joint), barLength: stands.distanceTo(joint) };
  });

  const metal: THREE.BufferGeometry[] = [];
  // The arm: a domed head, the folded cover narrowing outward, the flat bar, and its end over the blade.
  strip(metal, [[-0.012, 0, 0.022, 0.012, 0.008], [0, 0, 0.026, 0.021, 0.014], [0.03, 0, 0.03, 0.021, 0.014], [0.045, 0, 0.031, 0.02, 0.013]]);
  strip(metal, [[0.04, 0, 0.033, 0.023, 0.013], [0.19, 0, 0.035, 0.013, 0.009]]);
  strip(metal, [[0.18, 0, 0.034, 0.008, 0.004], [0.35, 0, 0.034, 0.008, 0.004], [arm - 0.012, 0, 0.029, 0.008, 0.004], [arm, 0, 0.028, 0.01, 0.006]]);
  const armShape = merged(metal);

  // The blade: a bowed bar over it, a claw under each end holding the rubber, and the rubber on the glass.
  const steps = (from: number, to: number, n: number) => Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n);
  const frame: THREE.BufferGeometry[] = [];
  strip(frame, steps(-half * 0.96, half * 0.96, 6).map((a) => [a, 0, 0.023 - 0.009 * (a / half) ** 2, 0.008 - 0.003 * Math.abs(a / half), 0.004] as const));
  for (const side of [-1, 1]) {
    strip(frame, steps(0.4, 0.78, 3).map((a) => [side * half * a, 0, 0.0125 + 0.004 * (1 - ((a - 0.6) / 0.2) ** 2), 0.006, 0.003] as const));
  }
  const rubber: THREE.BufferGeometry[] = [];
  strip(rubber, [[-half, 0, 0.0045, 0.0055, 0.009], [half, 0, 0.0045, 0.0055, 0.009]]);

  // The second bar runs under the arm's cover to a bracket on the blade.
  let bar: THREE.BufferGeometry | null = null;
  const { barLength } = poses[0];
  if (turn > 0) {
    strip(frame, [[0.004, -0.002, 0.026, 0.012, 0.004], [BAR.along - 0.002, BAR.beside + 0.004, 0.023, 0.012, 0.004]]);
    const parts: THREE.BufferGeometry[] = [];
    strip(parts, [[-0.006, 0, 0.02, 0.01, 0.005], [0.02, 0, 0.02, 0.007, 0.004], [barLength, 0, 0.02, 0.007, 0.004]]);
    bar = merged(parts);
  }
  const bladeShape = merged([...frame, ...rubber]);
  const upright = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), out);
  const spindles = [spindle(0.009).applyQuaternion(upright)];
  if (turn > 0) spindles.push(spindle(0.007).applyQuaternion(upright).translate(...poses[0].bar.at.clone().sub(poses[0].arm.at).toArray()));
  const reachable = near(under, poses[0].arm.at, arm + half);
  const folds = poses.map((p) => foldOf(p, wiper, reachable));
  return { arm: armShape, blade: bladeShape, spindles: merged(spindles), bar, barLength, poses, folds };
}

/** Adds a bar through points [along, beside, off the glass, width, height], its sides upright off the glass. */
function strip(into: THREE.BufferGeometry[], points: readonly (readonly [number, number, number, number, number])[]): void {
  const middles = points.map(([a, b, o]) => new THREE.Vector3(a, o, b));
  const rings = points.map(([, , , width, height], i) => {
    const way = middles[Math.min(i + 1, points.length - 1)].clone().sub(middles[Math.max(i - 1, 0)]).normalize();
    const side = new THREE.Vector3(0, 1, 0).cross(way).normalize().multiplyScalar(width / 2);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => middles[i].clone().addScaledVector(side, u).setY(middles[i].y + (v * height) / 2));
  });
  const flat: number[] = [];
  const quad = (p: THREE.Vector3, q: THREE.Vector3, r: THREE.Vector3, t: THREE.Vector3) => {
    for (const v of [p, q, r, p, r, t]) flat.push(v.x, v.y, v.z);
  };
  for (let i = 0; i + 1 < rings.length; i++) {
    for (let k = 0; k < 4; k++) quad(rings[i][k], rings[i][(k + 1) % 4], rings[i + 1][(k + 1) % 4], rings[i + 1][k]);
  }
  const [first, last] = [rings[0], rings[rings.length - 1]];
  quad(first[3], first[2], first[1], first[0]);
  quad(last[0], last[1], last[2], last[3]);
  into.push(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(flat, 3)));
}

/** A spindle at the origin, from down in the cowl to under the arm's head. */
function spindle(radius: number): THREE.BufferGeometry {
  return plain(new THREE.CylinderGeometry(radius * 0.85, radius, 0.056, 10).translate(0, -0.002, 0));
}

/** What `Wipers` needs to add an arm as one of the car's pieces, its mesh's origin at `at`; returns the piece. */
type AddPiece = (name: string, geometry: THREE.BufferGeometry, material: THREE.Material, at: THREE.Vector3) => CarPiece;

interface Moving {
  shape: Shape;
  piece: CarPiece;
  /** Turns the arm back from its rest, as its geometry is built there. */
  fromRest: THREE.Quaternion;
  blade: THREE.Mesh;
  bar: THREE.Mesh | null;
  spindles: THREE.Mesh;
  /** How far through its sweep it is (0..1), and how far it has folded in without the glass (rad), how fast (rad/s). */
  share: number;
  fold: number;
  folding: number;
  /** How far a crash has pushed it (car-local), and whether that has it stuck. */
  pushed: THREE.Vector3;
  stuck: boolean;
  /** Its two of the windshield's numbers (see newWiped). */
  now: THREE.Vector4;
  before: THREE.Vector4;
}

/**
 * A car's wipers: they run by themselves while there's snow to clear (see RUN). The arms are pieces of
 * the car, which hits can knock off; the blade and the second bar hang on them.
 */
export class Wipers {
  private readonly moving: Moving[];
  /** Where in going up and down (0..1), 0 at rest. */
  private cycle = 0;
  private running = false;
  private wait = 0;
  /** The windshield's vertices down its middle; how much thrown-up snow lay there at the last look, and how fast it came (cover per second). */
  private readonly middle: number[] = [];
  private thrown = 0;
  private throwing = 0;

  /** @param pane the windshield, `glass` its triangles as built (car-local), and `under` the pieces behind it */
  constructor(private readonly pane: CarPiece, glass: readonly number[], under: readonly CarPiece[], add: AddPiece, readonly wiped: THREE.Vector4[], material: THREE.Material) {
    let made = shapes.get(glass);
    if (!made) shapes.set(glass, (made = WIPERS.map((wiper) => shapeOf(glass, wiper, under))));
    this.moving = made.map((shape, i) => {
      const rest = shape.poses[0].arm;
      const piece = add(WIPER_NAMES[i], shape.arm.clone().applyQuaternion(rest.turn), material, rest.at.clone());
      // Small and hard: it takes hits, but doesn't dent, and shakes off what lands on it.
      piece.rides = 'shell';
      // So thin that their shadows hardly show.
      piece.mesh.castShadow = false;
      const child = (geometry: THREE.BufferGeometry) => {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.receiveShadow = true;
        piece.mesh.add(mesh);
        return mesh;
      };
      return {
        shape,
        piece,
        fromRest: rest.turn.clone().invert(),
        blade: child(shape.blade),
        bar: shape.bar && child(shape.bar),
        spindles: child(shape.spindles),
        share: 0,
        fold: 0,
        folding: 0,
        pushed: new THREE.Vector3(),
        stuck: false,
        now: wiped[i * 2],
        before: wiped[i * 2 + 1],
      };
    });
    // Down the glass's middle, on its outside.
    const at = pane.mesh.geometry.getAttribute('position');
    const normal = pane.mesh.geometry.getAttribute('normal');
    for (let i = 0; i < at.count; i++) if (Math.abs(at.getX(i)) < 0.1 && normal.getY(i) > 0.3) this.middle.push(i);
    this.lay();
  }

  /** One frame (`dt` s of game time), snowing `snowfall` hard (0..1). Too `far` off to see, they aren't drawn. */
  update(dt: number, snowfall: number, far: boolean): void {
    for (const w of this.moving) w.piece.mesh.visible = !far || w.piece.state !== 'closed';
    if (this.pane.state === 'gone') {
      this.fallIn(dt);
      return;
    }
    if ((this.wait -= dt) <= 0) {
      this.look(RUN.every - this.wait);
      this.wait = RUN.every;
      this.running = this.moving.some((w) => works(w) && (snowfall > RUN.from || this.lying(w) > RUN.lying));
    }
    const root = this.pane.mesh.parent!.quaternion;
    const rate = fallRate(snowfall) * settles(_v.set(0, 1, 0).applyQuaternion(root).y) + this.throwing;
    const moving = this.running || this.cycle > 0;
    for (const w of this.moving) if (!moving || !works(w)) w.now.z += rate * dt;
    if (!moving) return;
    const time = THREE.MathUtils.lerp(RUN.time[0], RUN.time[1], snowfall);
    const starts = this.cycle === 0;
    this.cycle += dt / time;
    const round = this.cycle >= 1;
    if (round) this.cycle = this.running ? this.cycle % 1 : 0;
    for (const w of this.moving) {
      if (!works(w)) continue;
      const { now, before } = w;
      if (starts) {
        // What lies there from before, until it's passed; never wiped, that's all the snow there is.
        before.set(now.x > 0 ? now.z : -1, now.y, 0, 0);
        now.set(0, rate * time, 0, 0);
      }
      now.x = (round || now.x >= 1 ? 1 : 0) + this.cycle;
      now.y = THREE.MathUtils.damp(now.y, rate * time, 2, dt);
    }
    this.lay();
  }

  /** Sees how much snow has been thrown up on the glass in the last `seconds`. */
  private look(seconds: number): void {
    const snow = this.pane.mesh.geometry.getAttribute('aSnow');
    let sum = 0;
    for (const i of this.middle) sum += snow.getX(i);
    const thrown = sum / this.middle.length;
    this.throwing = Math.max(0, thrown - this.thrown) / seconds;
    this.thrown = thrown;
  }

  /** How much snow lies where `w` wipes, at most. */
  private lying(w: Moving): number {
    const { geometry } = this.pane.mesh;
    const [thrown, fallen] = [geometry.getAttribute('aSnow'), geometry.getAttribute('aFall')];
    let most = 0;
    for (const i of this.middle) most = Math.max(most, thrown.getX(i) + fallen.getX(i));
    return w.now.x > 0 ? Math.min(most, w.now.z) : most;
  }

  /** With no glass left: they finish their sweep and stay down, folded in on what's behind it (see FOLD). */
  private fallIn(dt: number): void {
    this.running = false;
    const moving = this.cycle > 0;
    if (moving) this.cycle += dt / RUN.time[0];
    if (this.cycle >= 1) this.cycle = 0;
    if (moving) this.lay();
    for (const w of this.moving) {
      if (w.piece.state !== 'closed') continue;
      const at = w.share * POSES;
      const i = Math.min(Math.floor(at), POSES - 1);
      const landed = THREE.MathUtils.lerp(w.shape.folds[i], w.shape.folds[i + 1], at - i);
      if (w.fold === landed && w.folding === 0) continue;
      w.folding += FOLD.pull * dt;
      w.fold = Math.max(0, w.fold + w.folding * dt);
      if (w.fold >= landed) {
        w.fold = landed;
        // Too slow to bounce, it lies still.
        w.folding = w.folding > 2 ? -FOLD.bounce * w.folding : 0;
      }
      this.place(w);
    }
  }

  /** Moves the blade and the second bar along with an arm a crash has pushed, and sees whether it's stuck. */
  settle(): void {
    for (const w of this.moving) {
      if (w.piece.state !== 'closed') continue;
      const now = w.piece.mesh.geometry.getAttribute('position').array;
      const rest = w.piece.original;
      w.pushed.set(0, 0, 0);
      for (let i = 0; i < rest.length; i += 3) w.pushed.add(_v.set(now[i] - rest[i], now[i + 1] - rest[i + 1], now[i + 2] - rest[i + 2]));
      w.pushed.divideScalar(rest.length / 3);
      w.stuck = w.pushed.length() > STUCK;
      this.place(w);
    }
  }

  /** Lays the working wipers where they are in their cycle. */
  private lay(): void {
    // Slowing at either end, as a crank drives them.
    const share = (1 - Math.cos(this.cycle * 2 * Math.PI)) / 2;
    for (const w of this.moving) {
      if (!works(w)) continue;
      w.share = share;
      if (w.piece.mesh.visible) this.place(w);
    }
  }

  /** Puts a wiper's parts where its share of the sweep and its fold have it. */
  private place(w: Moving): void {
    const at = w.share * POSES;
    const i = Math.min(Math.floor(at), POSES - 1);
    const between = at - i;
    const [from, to] = [w.shape.poses[i], w.shape.poses[i + 1]];
    const { mesh } = w.piece;
    mesh.position.copy(from.arm.at);
    _arm.slerpQuaternions(from.arm.turn, to.arm.turn, between);
    mesh.quaternion.copy(_arm).multiply(w.fromRest);
    // The arm's mesh carries the others: theirs as seen from it.
    _back.copy(mesh.quaternion).invert();
    const hang = (part: THREE.Mesh, a: Pose, b: Pose) => {
      part.position.lerpVectors(a.at, b.at, between).sub(mesh.position).applyQuaternion(_back).add(w.pushed);
      part.quaternion.slerpQuaternions(a.turn, b.turn, between).premultiply(_back);
    };
    hang(w.blade, from.blade, to.blade);
    if (w.bar) {
      hang(w.bar, from.bar, to.bar);
      w.bar.scale.x = THREE.MathUtils.lerp(from.barLength, to.barLength, between) / w.shape.barLength;
    }
    // Folded, they all go along with the arm, about its head.
    if (w.fold > 0) {
      const head = _v.set(0, HEAD, 0).applyQuaternion(_arm);
      mesh.position.add(head);
      _back.setFromAxisAngle(_axis.set(0, 0, -1).applyQuaternion(_arm), w.fold);
      mesh.position.sub(head.applyQuaternion(_back));
      mesh.quaternion.premultiply(_back);
    }
    // The spindles stay standing.
    _back.copy(mesh.quaternion).invert();
    w.spindles.quaternion.copy(_back);
    w.spindles.position.copy(from.arm.at).sub(mesh.position).applyQuaternion(_back).add(w.pushed);
  }
}

/**
 * What a car's wipers have done to the snow, for its windshield's shading (see wiperLeaves), two vectors a wiper:
 *  - now: where it is in going up and down (0..1 the first time since it stood still, then 1..2), how much
 *    snow lands while it does that, and how much has landed since it stopped
 *  - before: how much lay there as it set off: landed while it stood (−1: it has never run), and, as
 *    now's, while it last went up and down
 */
export function newWiped(): THREE.Vector4[] {
  return WIPERS.flatMap(() => [new THREE.Vector4(), new THREE.Vector4(-1, 0, 0, 0)]);
}

const WIPER_NAMES = ['wiper-left', 'wiper-right'];
const works = (w: Moving) => w.piece.state === 'closed' && !w.stuck;
const _v = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _arm = new THREE.Quaternion();
const _back = new THREE.Quaternion();

/** Without an index or anything but positions, as the parts merged with it. */
function plain(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  return new THREE.BufferGeometry().setAttribute('position', flat.getAttribute('position'));
}

function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const geometry = mergeGeometries(parts);
  if (!geometry) throw new Error('Wiper parts failed to merge');
  geometry.computeVertexNormals();
  return geometry;
}

const f = (n: number) => n.toFixed(4);

/**
 * GLSL: `wiperSwept(p, i)`, what wiper `i` does at `p` on the glass: whether its blade passes there
 * (0..1), where along the blade (m from its middle), how near the edge of what it wipes, where it
 * leaves its dirt (0..1), and how far through its sweep it is there (0..1). `wiperLeaves`: how much of
 * `snow` lies there after its passes.
 */
export const SWEPT_GLSL = /* glsl */ `
// How far p is ahead of the blade with the arm turned to a.
float wiperAhead( vec2 q, float a, vec4 sweep, float arm, out float along ) {
  float b = a - sweep.z * ( a - sweep.x ) / ( sweep.y - sweep.x );
  vec2 d = q - arm * vec2( cos( a ), sin( a ) );
  vec2 way = vec2( cos( b ), sin( b ) );
  along = dot( d, way );
  return way.x * d.y - way.y * d.x;
}
vec4 wiperSwept( vec2 p, int i ) {
  vec2 q = p - ( i == 0 ? ${WIPERS.map((w) => `vec2( ${f(w.pivot[0])}, ${f(w.pivot[1])} )`).join(' : ')} );
  // Rest, end, the blade's turn; its half length.
  vec4 sweep = i == 0 ? ${WIPERS.map((w) => `vec4( ${f(w.sweep[0])}, ${f(w.sweep[1])}, ${f(w.turn)}, ${f(w.blade / 2)} )`).join(' : ')};
  float arm = i == 0 ? ${WIPERS.map((w) => f(w.arm)).join(' : ')};
  float along;
  float first = wiperAhead( q, sweep.x, sweep, arm, along );
  float last = wiperAhead( q, sweep.y, sweep, arm, along );
  float atEnd = abs( along ) < sweep.w ? exp( - pow( last / 0.006, 2.0 ) ) : 0.0;
  // Where in its sweep the blade is over p.
  float lo = sweep.x;
  float hi = sweep.y;
  for ( int k = 0; k < 9; k ++ ) {
    float mid = 0.5 * ( lo + hi );
    if ( wiperAhead( q, mid, sweep, arm, along ) > 0.0 ) lo = mid; else hi = mid;
  }
  float over = sweep.w - abs( along );
  float between = smoothstep( -0.004, 0.004, first ) * smoothstep( -0.004, 0.004, - last );
  return vec4( between * smoothstep( -0.004, 0.004, over ), along, max( atEnd, between * exp( - pow( over / 0.007, 2.0 ) ) * step( 0.0, along ) ), ( lo - sweep.x ) / ( sweep.y - sweep.x ) );
}
// now, before: as Wipers hands them over (see newWiped).
float wiperLeaves( float snow, vec4 swept, vec4 now, vec4 before ) {
  if ( now.x <= 0.0 && before.x < 0.0 ) return snow;
  // When in its cycle the blade goes up over here; it comes down again as long before the end.
  float up = acos( 1.0 - 2.0 * clamp( swept.w, 0.0, 1.0 ) ) / 6.28319;
  bool first = now.x < 1.0;
  float at = first ? now.x : now.x - 1.0;
  float fresh;
  if ( first && at < up ) {
    fresh = before.x < 0.0 ? snow : before.x + before.y * up;
  } else {
    float last = at >= 1.0 - up ? 1.0 - up : at >= up ? up : - up;
    fresh = now.z + now.y * ( at - last );
  }
  // What it pushes aside makes a thin ridge along its edges.
  return mix( snow + 0.35 * swept.z * min( 1.0, 2.0 * snow ), min( snow, fresh ), swept.x );
}
`;
