import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CarBlueprint } from './blueprint';
import type { CarPiece } from './carModel';

/**
 * The hood's two hinges, in the bay's rear corners, after the sprung ones of 70s American cars. On a
 * plate standing on the apron (`HINGE_PLATE`, built with the bay: see engineParts) turns the lower
 * link; the upper link joins its end, the knee, to an arm bolted under the hood; and a big coil spring
 * pulls the knee back, which holds the hood up. The physics just swing the hood about its rear edge:
 * the hinge follows, folded flat with it shut and nearly straight with it open.
 *
 * [height over the ground line, z] in the hinge's own plane, with the hood shut; `x` out from the car's
 * middle. Placed by eye, inside the fender and under the hood's underside (≈0.99 here).
 */
export const HINGE_PLATE = {
  x: 0.93,
  thickness: 0.006,
  /** Where the lower link turns, and where the spring's fixed end hooks on. */
  pivot: [0.865, -0.925],
  post: [0.935, -0.825],
} as const;
const HINGE = {
  /** Where the upper link meets the hood's arm. */
  joint: [0.967, -0.96],
  lower: 0.165,
  upper: 0.16,
  x: { lower: 0.9205, upper: 0.913, arm: 0.904, spring: 0.877 },
  /** The links' width and thickness. */
  link: { width: 0.028, sheet: 0.007 },
  /** The arm's flange against the hood: from and to (z), and how wide it is. */
  flange: { z: [-1.09, -0.87], width: 0.05, sheet: 0.006 },
  spring: { radius: 0.0165, wire: 0.003, coils: 14, hook: 0.018 },
  /** With the hood torn off nothing holds the springs back: they lift the hinges to `up` (rad), at `rate` (1/s). */
  freed: { up: 1.1, rate: 14 },
};
/** The spring's length as built (m), stretched from there. */
const SPRING_LENGTH = 0.22;

const X = new THREE.Vector3(1, 0, 0);

interface Side {
  group: THREE.Group;
  lower: THREE.Mesh;
  upper: THREE.Mesh;
  arm: THREE.Mesh;
  spring: THREE.Mesh;
  /** The bay's corners at its plate, which dents and crush move: the hinge goes along. */
  corners: number[];
}

/** One car's hood hinges: plain meshes on its root, shown while the hood isn't shut (under it they can't be seen). */
export class HoodHinges {
  private readonly sides: Side[];
  private readonly gy: number;
  private angle = 0;
  /** The angle it was last posed at. */
  private posed = NaN;

  /**
   * @param axis what the hood swings about (car-local, on the middle of the car)
   * @param bay the piece the hinges' plates are part of
   */
  constructor(
    bp: CarBlueprint,
    private readonly axis: THREE.Vector3,
    private readonly bay: CarPiece,
    mat: { steel: THREE.Material; alloy: THREE.Material },
    root: THREE.Object3D,
  ) {
    const gy = (this.gy = bp.groundY);
    const { flange, link: L, spring: S, x } = HINGE;
    this.sides = [-1, 1].map((side) => {
      const link = (length: number, pins: THREE.BufferGeometry[]) =>
        merged([new THREE.BoxGeometry(L.sheet, L.width, length + L.width * 0.8).translate(0, 0, -length / 2), ...pins]);
      /** A pin across the car, `from` and `to` x from the link's middle (+ outward), at `z` along it. */
      const pin = (from: number, to: number, z: number, radius = 0.0075) =>
        new THREE.CylinderGeometry(radius, radius, Math.abs(to - from), 8).rotateZ(Math.PI / 2).translate((side * (from + to)) / 2, 0, z);
      const lower = new THREE.Mesh(link(HINGE.lower, [
        pin(HINGE_PLATE.x - x.lower, -0.009, 0, 0.011),
        pin(0.005, x.spring - x.lower - 0.005, -HINGE.lower),
      ]), mat.alloy);
      const upper = new THREE.Mesh(link(HINGE.upper, [pin(0.005, x.arm - x.upper - 0.006, -HINGE.upper)]), mat.alloy);
      // Under the hood: a flange against it, an ear down from it to the joint, two bolts.
      const { arm: ax } = x;
      const [jointH, jointZ] = HINGE.joint;
      const under = (z: number) => hoodUnder(bp, z);
      const [z0, z1] = flange.z;
      const mid = (z0 + z1) / 2;
      const slope = Math.atan2(under(z0) - under(z1), z1 - z0);
      const flangeAt = side * (ax - flange.width / 2 + 0.002);
      const arm = new THREE.Mesh(merged([
        new THREE.BoxGeometry(flange.width, flange.sheet, z1 - z0).rotateX(slope).translate(flangeAt, under(mid) - flange.sheet / 2, mid),
        new THREE.BoxGeometry(flange.sheet, under(jointZ) - jointH + 0.012, 0.08).translate(side * ax, (under(jointZ) + jointH - 0.012) / 2 - 0.001, jointZ),
        ...[z0 + 0.03, z1 - 0.03].map((z) => new THREE.CylinderGeometry(0.009, 0.009, 0.008, 6).translate(flangeAt, under(z) - flange.sheet - 0.003, z)),
      ]).translate(0, gy, 0), mat.steel);
      const spring = new THREE.Mesh(springGeometry(S), mat.alloy);
      const group = new THREE.Group();
      lower.position.x = side * x.lower;
      upper.position.x = side * x.upper;
      spring.position.x = side * x.spring;
      group.add(lower, upper, arm, spring);
      group.visible = false;
      group.traverse((o) => (o.castShadow = o.receiveShadow = true));
      root.add(group);

      const corners: number[] = [];
      const at = new THREE.Vector3();
      for (let i = 0; i < bay.original.length / 3; i++) {
        at.fromArray(bay.original, i * 3).add(bay.origin);
        if (Math.abs(at.x - side * HINGE_PLATE.x) < HINGE_PLATE.thickness && at.y > 0.82 + gy && at.z > -1.02) corners.push(i);
      }
      if (corners.length === 0) throw new Error("The hood hinge's plate isn't in the bay");
      return { group, lower, upper, arm, spring, corners };
    });
  }

  /** One frame (`dt` s of game time): the hood shut, hanging on its hinge swung open by `swung` (rad), or gone. */
  update(dt: number, hood: CarPiece['state'], swung: number): void {
    const F = HINGE.freed;
    this.angle = hood === 'gone' ? this.angle + (F.up - this.angle) * (1 - Math.exp(-F.rate * dt)) : hood === 'closed' ? 0 : swung;
    for (const { group } of this.sides) group.visible = hood !== 'closed';
    if (hood === 'closed' || Math.abs(this.angle - this.posed) < 1e-4) return;
    this.posed = this.angle;
    const { axis, gy } = this;
    const [c, s] = [Math.cos(this.angle), Math.sin(this.angle)];
    // The joint, swung about the hood's axis with it (y up, z back).
    const [jy, jz] = [HINGE.joint[0] + gy - axis.y, HINGE.joint[1] - axis.z];
    const joint = { y: axis.y + jy * c - jz * s, z: axis.z + jy * s + jz * c };
    // The knee, where the two links reach each other, on the front side of the line between their ends.
    const pivot = { y: HINGE_PLATE.pivot[0] + gy, z: HINGE_PLATE.pivot[1] };
    const [dy, dz] = [joint.y - pivot.y, joint.z - pivot.z];
    const apart = Math.min(Math.hypot(dy, dz), HINGE.lower + HINGE.upper - 1e-3);
    const along = (apart ** 2 + HINGE.lower ** 2 - HINGE.upper ** 2) / (2 * apart);
    const out = Math.sqrt(Math.max(0, HINGE.lower ** 2 - along ** 2));
    const [uy, uz] = [dy / apart, dz / apart];
    const knee = { y: pivot.y + uy * along + uz * out, z: pivot.z + uz * along - uy * out };
    const post = { y: HINGE_PLATE.post[0] + gy, z: HINGE_PLATE.post[1] };
    for (const { lower, upper, arm, spring } of this.sides) {
      lay(lower, pivot, knee);
      lay(upper, knee, joint);
      arm.position.set(0, axis.y - (axis.y * c - axis.z * s), axis.z - (axis.y * s + axis.z * c));
      arm.quaternion.setFromAxisAngle(X, this.angle);
      spring.scale.z = lay(spring, post, knee) / SPRING_LENGTH;
    }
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

/** The height (over the ground line) of the hood's underside at `z`, out by its sides. */
function hoodUnder(bp: CarBlueprint, z: number): number {
  const i = Math.max(1, bp.deck.findIndex(([at]) => at >= z));
  const [[z0, h0], [z1, h1]] = [bp.deck[i - 1], bp.deck[i]];
  // The paint is 0.03 thick.
  return h0 + ((h1 - h0) * (z - z0)) / (z1 - z0) - 0.03;
}

/** Lays `mesh`, built along −Z from its origin, from one point to another in the hinge's plane; returns how far apart they are. */
function lay(mesh: THREE.Mesh, from: { y: number; z: number }, to: { y: number; z: number }): number {
  mesh.position.y = from.y;
  mesh.position.z = from.z;
  mesh.quaternion.setFromAxisAngle(X, Math.atan2(to.y - from.y, from.z - to.z));
  return Math.hypot(to.y - from.y, to.z - from.z);
}

/** A coil spring along −Z from the origin, SPRING_LENGTH long, with a straight hook at either end. */
function springGeometry(S: typeof HINGE.spring): THREE.BufferGeometry {
  const steps = S.coils * 10;
  const points = [new THREE.Vector3()];
  for (let i = 0; i <= steps; i++) {
    const a = (i / 10) * 2 * Math.PI;
    points.push(new THREE.Vector3(Math.cos(a) * S.radius, Math.sin(a) * S.radius, -S.hook - ((SPRING_LENGTH - 2 * S.hook) * i) / steps));
  }
  points.push(new THREE.Vector3(0, 0, -SPRING_LENGTH));
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, false, 'centripetal'), steps + 10, S.wire, 5);
}

function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const geo = mergeGeometries(parts);
  if (!geo) throw new Error('Hood hinge parts failed to merge');
  parts.forEach((p) => p.dispose());
  return geo;
}
