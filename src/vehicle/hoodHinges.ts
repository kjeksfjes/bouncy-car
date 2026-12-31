import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CarBlueprint } from './blueprint';
import type { CarPiece } from './carModel';
import { hingePose, LINKAGE, type Point } from './hoodLinkage';

/**
 * The hood hinge's plate, bolted to an upstand along the fender (built with the bay: see engineParts):
 * out from the car's middle, how thick, and its outline ([z, height]). Shapes here and below are after
 * the photo in hoodLinkage; what's across the car (x) is placed by eye.
 */
export const HINGE_PLATE = {
  x: 0.9355,
  sheet: 0.004,
  outline: [[-1.066, 0.803], [-1.02, 0.788], [-0.975, 0.79], [-0.944, 0.805], [-0.944, 0.905], [-0.985, 0.915], [-1.03, 0.868], [-1.066, 0.862]],
} as const;

const SHEET = 0.005;
/** The parts' layers, from the plate in toward the engine: the toothed parts and the link, the long arm and the strap, the bar over the pins, the spring. */
const LAYER = { teeth: 0.9293, arm: 0.9235, bar: 0.918, spring: 0.89 };
/** The spring: its coils' radius, wire and number, how long its hooks are, and its coils as built (m; stretched from there). */
const SPRING = { radius: 0.0195, wire: 0.0026, coils: 17, hook: 0.04, length: 0.132 };
/** With the hood torn off nothing holds the springs back: they lift the hinges to `up` (rad), at `rate` (1/s). */
const FREED = { up: 1.1, rate: 14 };

const X = new THREE.Vector3(1, 0, 0);

interface Side {
  group: THREE.Group;
  long: THREE.Mesh;
  short: THREE.Mesh;
  link: THREE.Mesh;
  strap: THREE.Mesh;
  coils: THREE.Mesh;
  hooks: [long: THREE.Mesh, short: THREE.Mesh];
  /** The bay's corners at its plate, which dents and crush move: the hinge goes along. */
  corners: number[];
}

/** One car's hood hinges: plain meshes on its root, shown while the hood isn't shut (under it they can't be seen). */
export class HoodHinges {
  private readonly sides: Side[];
  private readonly gy: number;
  private open = 0;
  /** How far open it was last posed. */
  private posed = NaN;

  /** @param bay the piece the hinges' plates are part of */
  constructor(bp: CarBlueprint, private readonly bay: CarPiece, mat: { alloy: THREE.Material; steel: THREE.Material; dark: THREE.Material }, root: THREE.Object3D) {
    const gy = (this.gy = bp.groundY);
    this.sides = [-1, 1].map((side) => {
      const mesh = (parts: THREE.BufferGeometry[], material = mat.alloy) => new THREE.Mesh(merged(parts), material);
      const long = mesh(longArm(side));
      const short = mesh(shortArm(side));
      const link = mesh(linkParts(side));
      const strap = mesh(strapParts(bp, side).map((g) => g.translate(0, gy, 0)));
      const coils = mesh([coilGeometry()], mat.dark);
      const bar = mesh(barParts(side).map((g) => g.translate(0, gy, 0)), mat.steel);
      const hooks: Side['hooks'] = [mesh([hookGeometry()], mat.dark), mesh([hookGeometry()], mat.dark)];
      for (const part of [coils, ...hooks]) part.position.x = side * LAYER.spring;
      const group = new THREE.Group();
      group.add(long, short, link, strap, bar, coils, ...hooks);
      group.visible = false;
      group.traverse((o) => (o.castShadow = o.receiveShadow = true));
      root.add(group);

      const corners: number[] = [];
      const at = new THREE.Vector3();
      for (let i = 0; i < bay.original.length / 3; i++) {
        at.fromArray(bay.original, i * 3).add(bay.origin);
        if (Math.abs(at.x - side * HINGE_PLATE.x) < HINGE_PLATE.sheet && HINGE_PLATE.outline.some(([z, h]) => Math.hypot(at.z - z, at.y - gy - h) < 1e-3)) corners.push(i);
      }
      if (corners.length === 0) throw new Error("The hood hinge's plate isn't in the bay");
      return { group, long, short, link, strap, coils, hooks, corners };
    });
  }

  /** One frame (`dt` s of game time): the hood shut, hanging on its hinge swung open by `swung` (rad), or gone. */
  update(dt: number, hood: CarPiece['state'], swung: number): void {
    this.open = hood === 'gone' ? this.open + (FREED.up - this.open) * (1 - Math.exp(-FREED.rate * dt)) : hood === 'closed' ? 0 : swung;
    for (const { group } of this.sides) group.visible = hood !== 'closed';
    if (hood === 'closed' || Math.abs(this.open - this.posed) < 1e-4) return;
    this.posed = this.open;
    const pose = hingePose(this.open);
    const [a, b] = [pose.hooks.long, pose.hooks.short];
    const pull = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const stretched = Math.hypot(b[0] - a[0], b[1] - a[1]) - 2 * SPRING.hook;
    for (const { long, short, link, strap, coils, hooks } of this.sides) {
      this.lay(long, LINKAGE.pin, pose.long);
      this.lay(short, pose.pin, pose.short);
      this.lay(link, pose.knee, pose.link);
      this.lay(hooks[0], a, pull);
      this.lay(hooks[1], b, pull + Math.PI);
      this.lay(coils, [a[0] + Math.cos(pull) * SPRING.hook, a[1] + Math.sin(pull) * SPRING.hook], pull);
      coils.scale.z = stretched / SPRING.length;
      // The strap is built where it lies shut: swung with the hood, its back joint on the short arm.
      const [z, h] = [SHUT.back[0], SHUT.back[1] + this.gy];
      const [c, s] = [Math.cos(pose.open), Math.sin(pose.open)];
      strap.position.set(0, pose.back[1] + this.gy - (h * c - z * s), pose.back[0] - (h * s + z * c));
      strap.quaternion.setFromAxisAngle(X, pose.open);
    }
  }

  /** Puts `mesh`, built from its origin along +z, at `at`, pointing `angle` (see hoodLinkage). */
  private lay(mesh: THREE.Mesh, at: Point, angle: number): void {
    mesh.position.y = at[1] + this.gy;
    mesh.position.z = at[0];
    mesh.quaternion.setFromAxisAngle(X, -angle);
  }

  /** Moves each hinge along with its plate, after a hit has dented or crushed the bay. */
  settle(): void {
    const now = this.bay.mesh.geometry.getAttribute('position').array;
    const moved = new THREE.Vector3();
    for (const { group, corners } of this.sides) {
      group.position.set(0, 0, 0);
      for (const i of corners) group.position.add(moved.fromArray(now, i * 3)).sub(moved.fromArray(this.bay.original, i * 3));
      group.position.divideScalar(corners.length);
    }
  }
}

const SHUT = hingePose(0);

/** Sheet metal standing along the car at `x`: an outline ([along, up], as [z, height]) `sheet` thick. */
export function standing(points: readonly Point[], sheet: number, x: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map(([u, v]) => new THREE.Vector2(u, v)));
  return new THREE.ExtrudeGeometry(shape, { depth: sheet, bevelEnabled: false }).translate(0, 0, -sheet / 2).rotateY(-Math.PI / 2).translate(x, 0, 0);
}

/** A pin across the car from `x0` to `x1`, at [along, up]. */
const pin = (x0: number, x1: number, [u, v]: Point, radius: number, sides = 8) =>
  new THREE.CylinderGeometry(radius, radius, Math.abs(x1 - x0), sides).rotateZ(Math.PI / 2).translate((x0 + x1) / 2, v, u);

/** A pin's domed head on the engine's side of `x`. */
const head = (side: number, x: number, at: Point) => pin(side * x, side * (x - 0.005), at, 0.0075);

/** A box laid from one point to another: `up` high, standing out from `x0` to `x1`. */
function strip(from: Point, to: Point, up: number, x0: number, x1: number): THREE.BufferGeometry {
  const [du, dv] = [to[0] - from[0], to[1] - from[1]];
  return new THREE.BoxGeometry(Math.abs(x1 - x0), up, Math.hypot(du, dv) + up / 2)
    .rotateX(-Math.atan2(dv, du))
    .translate((x0 + x1) / 2, (from[1] + to[1]) / 2, (from[0] + to[0]) / 2);
}

/**
 * The edge of a toothed circle, from angle `a0` round to `a1`: teeth of the pitch `count` gives where
 * they mesh (`toothed`: from, to), smooth elsewhere. `phase` is the middle of a tooth.
 */
function toothedArc(radius: number, count: number, phase: number, a0: number, a1: number, toothed: readonly [number, number]): Point[] {
  const at = (a: number, r: number): Point => [Math.cos(a) * r, Math.sin(a) * r];
  const pitch = (2 * Math.PI) / count;
  // The usual proportions: a module (diameter / teeth) out from where they meet, a little more in.
  const module = (2 * radius) / count;
  const [root, tip] = [radius - 1.2 * module, radius + 0.9 * module];
  const points: Point[] = [at(a0, root)];
  for (let k = Math.ceil((a0 - phase) / pitch + 0.5); phase + (k + 0.5) * pitch < a1; k++) {
    const middle = phase + k * pitch;
    if (middle < toothed[0] || middle > toothed[1]) points.push(at(middle, root));
    else for (const [share, r] of [[-0.36, root], [-0.13, tip], [0.13, tip], [0.36, root]]) points.push(at(middle + share * pitch, r));
  }
  points.push(at(a1, root));
  return points;
}

/** Which way the other arm's pin is, seen from each arm with the hood shut; opening turns it by at most `turn`. */
const MESH = {
  long: LINKAGE.pinsAngle - LINKAGE.shut.long,
  short: LINKAGE.pinsAngle + Math.PI - LINKAGE.shut.short,
  turn: 1.15,
};

/** The long arm, from its pin along +z: broad at the pin, bent down at its end, its lower edge rolled in; and its teeth. */
function longArm(side: number): THREE.BufferGeometry[] {
  const { gear, teeth, long, hooks } = LINKAGE;
  const arm = side * LAYER.arm;
  const lower: Point[] = [[0.06, 0.029], [0.2085, 0.0255], [0.2815, 0.041]];
  const [reach, off] = hooks.long;
  const hook: Point = [Math.cos(off) * reach, Math.sin(off) * reach];
  const inner = side * (LAYER.arm - 0.0095);
  // A gap of these teeth lies where a tooth of the short arm's comes.
  const phase = MESH.long + Math.PI / teeth.long;
  return [
    standing([[0, -0.021], [0.03, -0.02], [0.076, -0.018], [0.2085, -0.011], [0.292, 0.0165], ...[...lower].reverse(), [0.02, 0.028], [0, 0.026], [-0.017, 0.019], [-0.025, 0.006], [-0.024, -0.008], [-0.014, -0.018]], SHEET, arm),
    standing(toothedArc(gear.long, teeth.long, phase, -Math.PI, Math.PI, [MESH.long - 0.3, MESH.long + MESH.turn + 0.3]).slice(0, -1), SHEET, side * LAYER.teeth),
    strip(lower[0], lower[1], 0.004, arm, inner),
    strip(lower[1], lower[2], 0.004, arm, inner),
    // The tab the spring hooks on.
    strip([hook[0], hook[1] - 0.007], [hook[0], hook[1] + 0.007], 0.004, arm, side * (LAYER.spring - 0.007)),
    pin(side * HINGE_PLATE.x, side * LAYER.bar, [0, 0], 0.007),
    head(side, LAYER.arm - SHEET / 2 + 0.001, [long, 0]),
  ];
}

/** The short arm, from its pin along +z: a toothed disc, the arm with a rib pressed in it, and the spring's hook. */
function shortArm(side: number): THREE.BufferGeometry[] {
  const { gear, teeth, short, hooks } = LINKAGE;
  const x = side * LAYER.teeth;
  const [reach, off] = hooks.short;
  const disc = toothedArc(gear.short, teeth.short, MESH.short, 0.75, 2 * Math.PI - 0.75, [MESH.short - MESH.turn - 0.3, MESH.short + 0.3]);
  return [
    standing([[short, -0.013], [short + 0.01, -0.008], [short + 0.013, 0], [short + 0.01, 0.008], [short, 0.013], [0.06, 0.018], [0.035, 0.024], ...disc, [0.035, -0.024], [0.06, -0.018]], SHEET, x),
    strip([0.085, 0], [short - 0.025, 0], 0.011, x, side * (LAYER.teeth - 0.0045)),
    pin(x, side * (LAYER.spring - 0.008), [Math.cos(off) * reach, Math.sin(off) * reach], 0.0045),
    pin(side * HINGE_PLATE.x, side * LAYER.bar, [0, 0], 0.007),
  ];
}

/** The bar across the arms' two pins, on the engine's side; it stands still. */
function barParts(side: number): THREE.BufferGeometry[] {
  const { pin: at, pinsAngle } = LINKAGE;
  const [to, along]: [Point, Point] = [SHUT.pin, [Math.cos(pinsAngle) * 0.005, Math.sin(pinsAngle) * 0.005]];
  return [
    strip([at[0] - along[0], at[1] - along[1]], [to[0] + along[0], to[1] + along[1]], 0.019, side * (LAYER.bar - 0.0015), side * (LAYER.bar + 0.0015)),
    ...[at, to].map((p) => head(side, LAYER.bar - 0.001, p)),
  ];
}

/** The link, from the long arm's joint along +z, with a rib pressed along it. */
function linkParts(side: number): THREE.BufferGeometry[] {
  const { link } = LINKAGE;
  const x = side * LAYER.teeth;
  return [
    standing([[-0.011, 0], [-0.007, -0.009], [0, -0.012], [link, -0.011], [link + 0.01, 0], [link, 0.011], [0, 0.012], [-0.007, 0.009]], SHEET, x),
    strip([0.03, 0], [link - 0.03, 0], 0.01, x, side * (LAYER.teeth - 0.0045)),
  ];
}

/** The strap under the hood, where it lies with it shut ([z, height]): upright along the arms' joints, its top bent in and bolted up. */
function strapParts(bp: CarBlueprint, side: number): THREE.BufferGeometry[] {
  const { front, back } = SHUT;
  const x = side * LAYER.arm;
  const [z0, z1] = [front[0] - 0.05, back[0] + 0.026];
  const under = (z: number) => hoodUnder(bp, z);
  const width = 0.04;
  const slope = Math.atan2(under(z0) - under(z1), z1 - z0);
  const middle = (z0 + z1) / 2;
  const inward = side * (LAYER.arm + SHEET / 2 - width / 2);
  return [
    standing([[z0, under(z0) - 0.022], [front[0] - 0.012, front[1] - 0.014], [back[0] + 0.012, back[1] - 0.014], [z1, under(z1) - 0.022], [z1, under(z1)], [z0, under(z0)]], SHEET, x),
    new THREE.BoxGeometry(width, SHEET, (z1 - z0) / Math.cos(slope)).rotateX(slope).translate(inward, under(middle) - SHEET / 2, middle),
    ...[z0 + 0.025, z1 - 0.025].map((z) => new THREE.CylinderGeometry(0.009, 0.009, 0.008, 6).translate(inward - side * 0.004, under(z) - SHEET - 0.003, z)),
    ...[front, back].flatMap((at) => [pin(side * LAYER.teeth, x, at, 0.006), head(side, LAYER.arm - SHEET / 2 + 0.001, at)]),
  ];
}

/** The height (over the ground line) of the hood's underside at `z`, out by its sides. */
function hoodUnder(bp: CarBlueprint, z: number): number {
  const i = Math.max(1, bp.deck.findIndex(([at]) => at >= z));
  const [[z0, h0], [z1, h1]] = [bp.deck[i - 1], bp.deck[i]];
  // The paint is 0.03 thick.
  return h0 + ((h1 - h0) * (z - z0)) / (z1 - z0) - 0.03;
}

/** The spring's coils along +z from the origin, ending where they start: on top, where the hooks come in. */
function coilGeometry(): THREE.BufferGeometry {
  const { coils, radius, length, wire } = SPRING;
  const steps = coils * 10;
  const points = Array.from({ length: steps + 1 }, (_, i) => {
    const a = (i / 10) * 2 * Math.PI;
    return new THREE.Vector3(Math.sin(a) * radius, Math.cos(a) * radius, (length * i) / steps);
  });
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, false, 'centripetal'), steps, wire, 5);
}

/** A hook of the spring's, from its end round what it holds at the origin: a wide loop in from the coils at +z. */
function hookGeometry(): THREE.BufferGeometry {
  const { radius: r, hook, wire } = SPRING;
  const points = [[r, hook], [r, 0.6 * hook], [0.85 * r, 0.2 * hook], [0.45 * r, -0.12 * hook], [-0.05 * r, -0.2 * hook], [-0.42 * r, -0.02 * hook], [-0.5 * r, 0.25 * hook]];
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(([y, z]) => new THREE.Vector3(0, y, z)), false, 'centripetal'), 16, wire, 5, false);
}

function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  // Extruded parts come without an index; all must be alike to merge.
  const geo = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  if (!geo) throw new Error('Hood hinge parts failed to merge');
  parts.forEach((p) => p.dispose());
  return geo;
}
