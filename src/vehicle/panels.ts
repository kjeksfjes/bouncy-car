import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Debris } from '../world/debris';
import { terrainMeshes } from '../world/hullHooks';
import type { CarPiece, HingeSpec } from './carModel';

export interface PanelTuning {
  /** A hinged panel tears off once its hp drops this far below zero. */
  tearHp: number;
  /** ...or when it flaps faster than this relative to the car (rad/s). */
  tearSwingSpeed: number;
  /** Air drag on loose panels (N per (m/s)²): shuts open doors and flips hoods up at speed. */
  panelAeroDrag: number;
}

interface HingedPanel {
  piece: CarPiece;
  body: RAPIER.RigidBody;
  joint: RAPIER.ImpulseJoint;
  /** Its hinge and, from there, its mesh's origin while closed (car-local). */
  anchor: THREE.Vector3;
  axis: THREE.Vector3;
  arm: THREE.Vector3;
  carried: HingeSpec['carried'];
  /** How far it has swung open (rad) at the last two physics steps, and as drawn (see sync). */
  prevAngle: number;
  currAngle: number;
  drawnAngle: number;
  /** Swung by hand (see open, close): how far it is along, or null left to itself. */
  hand: { path: Swing; t: number; root: THREE.Object3D | null } | null;
}

/** A swing by hand: how far open it is (rad) and how fast it goes (rad/s) `t` s in, and how long it takes (s). */
interface Swing {
  at(t: number): [angle: number, speed: number];
  time: number;
}

/**
 * How long (s of game time) a drawn panel takes to catch up with its physics' swing: knocked on the
 * ground it can turn tens of degrees in one step, which slow motion would show as a jerk. Feel value.
 */
const SWING_EASE = 0.05;

/** How firmly a propped panel is pulled to its angle (1/s²), and what stops it swinging past (1/s; just enough: 2·√stiffness). */
const PROP = { stiffness: 2000, damping: 90 };

/**
 * A lid opened and shut by hand. Up in `lift` s: it springs off its latch, fastest at once, and slows
 * toward the top. Down: pulled shut, faster by `pull` rad/s every second all the way (from the prop
 * about 0.4 s). It counts as shut within `latch` rad, or `patience` s late (something's in its way:
 * it's put shut anyway). Feel values.
 */
const HAND = { lift: 0.7, pull: 14, latch: 0.015, patience: 0.5 };

const _m = new THREE.Matrix4();
const _rel = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _turn = new THREE.Quaternion();
const _s = new THREE.Vector3();

/**
 * Panels that have broken loose but still hang on their hinges: each is its
 * own rigid body, tied to the car by a revolute joint with limits, until it
 * tears off and becomes debris.
 */
export class HingedPanels {
  private readonly panels: HingedPanel[] = [];
  private readonly bodies = new Set<number>();
  /** Called when a panel tears off its hinge (mesh already in world space). */
  onTear?: (piece: CarPiece) => void;
  /** Called when a panel opened by hand is all the way up, and when one is shut again. */
  onHand?: (piece: CarPiece, move: 'propped' | 'shut') => void;

  constructor(
    private readonly world: RAPIER.World,
    private readonly scene: THREE.Scene,
    private readonly debris: Debris,
    private readonly carBody: RAPIER.RigidBody,
    private readonly tuning: PanelTuning,
  ) {}

  get count(): number {
    return this.panels.length;
  }

  /** True for colliders of this car's hinged panels (the wheel rays ignore them). */
  owns(collider: RAPIER.Collider): boolean {
    const parent = collider.parent();
    return parent !== null && this.bodies.has(parent.handle);
  }

  /**
   * Swings a closed panel open on its hinge. The car's visual root must sit at the
   * physics pose (the panel leaves from where its mesh is).
   * @param impact car-local hit point; a bumper's struck end is the one that breaks free
   * @param boxes the panel's collision boxes (mesh-local; see createPanelBody)
   */
  hinge(piece: CarPiece, spec: HingeSpec, impact: THREE.Vector3, velocityAt: (world: THREE.Vector3) => THREE.Vector3, boxes?: readonly THREE.Box3[]): void {
    const hinge = spec.mirrorable && impact.x > 0 ? mirrored(spec) : spec;
    piece.state = 'hinged';
    const mesh = piece.mesh;
    // Both anchors are in their bodies' local frames, which coincide in orientation right now.
    const anchorOnPanel = hinge.anchor.clone().sub(mesh.position);
    const swing = new THREE.Vector3().crossVectors(hinge.axis, mesh.position.clone().sub(hinge.anchor));
    this.scene.attach(mesh);

    const body = createPanelBody(this.world, mesh, hinge.mass, velocityAt(mesh.position), boxes);
    const params = RAPIER.JointData.revolute(hinge.anchor, anchorOnPanel, hinge.axis);
    const joint = this.world.createImpulseJoint(params, this.carBody, body, true) as RAPIER.RevoluteImpulseJoint;
    // Limits must be set on the created joint: JointData.limits is ignored for revolute joints.
    joint.setLimits(hinge.min, hinge.max);
    joint.setContactsEnabled(false);
    // A motor holding zero speed acts as hinge friction, so panels don't flap forever.
    joint.configureMotorVelocity(0, hinge.damping);

    // Nudge it open in its allowed direction so the break is visible.
    const r = this.carBody.rotation();
    swing.applyQuaternion(_q.set(r.x, r.y, r.z, r.w)).normalize().multiplyScalar(hinge.max > 0 ? 1 : -1);
    body.applyImpulse(swing.multiplyScalar(hinge.mass * 2), true);

    this.panels.push({ piece, body, joint, anchor: hinge.anchor.clone(), axis: hinge.axis.clone(), arm: anchorOnPanel.clone().negate(), carried: hinge.carried, prevAngle: 0, currAngle: 0, drawnAngle: 0, hand: null });
    this.bodies.add(body.handle);
  }

  /** Lifts a hanging lid to `angle` (rad) by hand and keeps it there, as on a prop. */
  open(piece: CarPiece, angle: number): void {
    const panel = this.panelOf(piece);
    panel.hand = { path: lifted(panel.currAngle, angle), t: 0, root: null };
  }

  /** Pulls a hanging lid shut by hand on the car (`root`), where it was when it came loose. */
  close(piece: CarPiece, root: THREE.Object3D): void {
    const panel = this.panelOf(piece);
    // All the way: hanging loose, its limit stops it ajar.
    (panel.joint as RAPIER.RevoluteImpulseJoint).setLimits(0, piece.hinge!.max);
    panel.hand = { path: lowered(panel.currAngle), t: 0, root };
  }

  /** How far (rad) a panel is drawn swung open; 0 if it isn't hanging on its hinge. */
  drawnAngle(piece: CarPiece): number {
    return this.panels.find((p) => p.piece === piece)?.drawnAngle ?? 0;
  }

  /** Whether a panel is on its way shut by hand. */
  closing(piece: CarPiece): boolean {
    return this.panelOf(piece).hand?.root != null;
  }

  private shut(panel: HingedPanel, root: THREE.Object3D): void {
    const { piece } = panel;
    this.panels.splice(this.panels.indexOf(panel), 1);
    this.bodies.delete(panel.body.handle);
    // Takes the joint with it.
    this.world.removeRigidBody(panel.body);
    root.add(piece.mesh);
    piece.mesh.position.copy(panel.anchor).add(panel.arm);
    piece.mesh.quaternion.identity();
    piece.state = 'closed';
  }

  /** Dev: takes a hanging panel off its hinge, thrown off with `kick` (m/s, world) on top of its motion. */
  takeOff(piece: CarPiece, kick: THREE.Vector3): void {
    const panel = this.panelOf(piece);
    const v = panel.body.linvel();
    panel.body.setLinvel({ x: v.x + kick.x, y: v.y + kick.y, z: v.z + kick.z }, true);
    this.tear(this.panels.indexOf(panel));
  }

  private panelOf(piece: CarPiece): HingedPanel {
    const panel = this.panels.find((p) => p.piece === piece);
    if (!panel) throw new Error(`"${piece.name}" isn't hanging on a hinge`);
    return panel;
  }

  /** Air drag on every hanging panel, and the hand on those opened or shut. Call before world.step(). */
  step(dt: number): void {
    for (const { hand, joint } of this.panels) {
      if (!hand) continue;
      hand.t += dt;
      const [angle, speed] = hand.path.at(Math.min(hand.t, hand.path.time));
      (joint as RAPIER.RevoluteImpulseJoint).configureMotor(angle, speed, PROP.stiffness, PROP.damping);
    }
    for (const { body } of this.panels) {
      const v = body.linvel();
      const k = -Math.hypot(v.x, v.y, v.z) * this.tuning.panelAeroDrag * dt;
      body.applyImpulse({ x: v.x * k, y: v.y * k, z: v.z * k }, true);
    }
  }

  /** Tears off panels that are too damaged or flapping too hard. Call after world.step(). */
  afterStep(): void {
    const w = this.carBody.angvel();
    for (let i = this.panels.length - 1; i >= 0; i--) {
      const p = this.panels[i];
      const a = p.body.angvel();
      const swing = Math.hypot(a.x - w.x, a.y - w.y, a.z - w.z);
      if (p.piece.hp <= -this.tuning.tearHp || swing > this.tuning.tearSwingSpeed) this.tear(i);
      else {
        this.capture(p);
        this.handDone(p);
      }
    }
  }

  /** Ends a swing by hand that has got there: up, held as on a prop; or down, shut. */
  private handDone(p: HingedPanel): void {
    const { hand, piece } = p;
    if (!hand || hand.t < hand.path.time) return;
    if (hand.root) {
      if (p.currAngle > HAND.latch && hand.t < hand.path.time + HAND.patience) return;
      this.shut(p, hand.root);
    } else {
      (p.joint as RAPIER.RevoluteImpulseJoint).configureMotorPosition(hand.path.at(hand.path.time)[0], PROP.stiffness, PROP.damping);
      p.hand = null;
    }
    this.onHand?.(piece, hand.root ? 'shut' : 'propped');
  }

  /**
   * Hangs the panel meshes on the car as drawn (`root`, placed for this frame), swung as far as
   * their physics are, between the last two steps (`alpha`), eased over `dt` s of game time (see
   * SWING_EASE). Only the swing comes from the physics: a hard knock pulls the physics' hinge
   * several centimetres apart for a few steps, and drawn there the panel would jerk off the car.
   */
  sync(alpha: number, root: THREE.Object3D, dt: number): void {
    const ease = 1 - Math.exp(-dt / SWING_EASE);
    for (const p of this.panels) {
      // By hand it goes on at the hand's speed meanwhile, so it doesn't lag behind when it lands.
      if (p.hand && p.hand.t < p.hand.path.time) p.drawnAngle += p.hand.path.at(p.hand.t)[1] * dt;
      p.drawnAngle += (THREE.MathUtils.lerp(p.prevAngle, p.currAngle, alpha) - p.drawnAngle) * ease;
      const { position, quaternion } = p.piece.mesh;
      quaternion.setFromAxisAngle(p.axis, p.drawnAngle);
      position.copy(p.arm).applyQuaternion(quaternion).add(p.anchor);
      if (p.carried) {
        const [z, y] = p.carried(p.drawnAngle);
        position.z += z;
        position.y += y;
      }
      position.applyQuaternion(root.quaternion).add(root.position);
      quaternion.premultiply(root.quaternion);
    }
  }

  /**
   * Moves every hanging panel by a world-space offset, keeping its motion: the car is carried
   * on by its crush mid-crash (see Car.advanceIntoCrush), and the panels go with it so the
   * hinges aren't yanked (drawn, they hang on the car anyway: see sync). One pressed against a trunk or rock is torn off instead: moved on
   * into it, it would be shoved back out, and its hinge would fling the car back with it.
   */
  shift(delta: THREE.Vector3): void {
    for (let i = this.panels.length - 1; i >= 0; i--) {
      if (this.againstObstacle(this.panels[i].body)) this.tear(i);
    }
    for (const { body } of this.panels) {
      const t = body.translation();
      body.setTranslation({ x: t.x + delta.x, y: t.y + delta.y, z: t.z + delta.z }, true);
    }
  }

  /** Carries hanging panels along when the car is teleported (reset). */
  teleport(before: THREE.Matrix4, after: THREE.Matrix4): void {
    const inverse = before.clone().invert();
    for (const { body } of this.panels) {
      const t = body.translation();
      const r = body.rotation();
      _m.compose(_p.set(t.x, t.y, t.z), _q.set(r.x, r.y, r.z, r.w), _s.set(1, 1, 1));
      _rel.multiplyMatrices(inverse, _m);
      _m.multiplyMatrices(after, _rel).decompose(_p, _q, _s);
      body.setTranslation(_p, true);
      body.setRotation(_q, true);
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
    // A teleport is a cut: no interpolating across it.
    for (const p of this.panels) {
      this.capture(p);
      p.prevAngle = p.drawnAngle = p.currAngle;
    }
  }

  dispose(): void {
    for (const { piece, body } of this.panels) {
      this.world.removeRigidBody(body);
      this.scene.remove(piece.mesh);
      piece.mesh.geometry.dispose();
    }
    this.panels.length = 0;
    this.bodies.clear();
  }

  /** Reads how far the panel has swung now: its turn against the car, about its hinge (−π..π). */
  private capture(p: HingedPanel): void {
    p.prevAngle = p.currAngle;
    const car = this.carBody.rotation();
    const r = p.body.rotation();
    _q.set(car.x, car.y, car.z, car.w).invert().multiply(_turn.set(r.x, r.y, r.z, r.w));
    const along = _q.x * p.axis.x + _q.y * p.axis.y + _q.z * p.axis.z;
    // The same turn either way round (q = −q): the short one.
    p.currAngle = 2 * Math.atan2(_q.w < 0 ? -along : along, Math.abs(_q.w));
  }

  private tear(index: number): void {
    const [{ piece, body, joint }] = this.panels.splice(index, 1);
    this.world.removeImpulseJoint(joint, true);
    this.bodies.delete(body.handle);
    piece.state = 'gone';
    this.debris.adopt(piece.mesh, body, true);
    this.onTear?.(piece);
  }

  /** Whether `body` touches something fixed that isn't the ground: a trunk, a rock. */
  private againstObstacle(body: RAPIER.RigidBody): boolean {
    let against = false;
    for (let i = 0; i < body.numColliders() && !against; i++) {
      const collider = body.collider(i);
      this.world.contactPairsWith(collider, (other) => {
        const parent = other.parent();
        if (against || terrainMeshes.has(other.handle) || (parent !== null && !parent.isFixed())) return;
        this.world.contactPair(collider, other, (manifold) => {
          if (manifold.numContacts() > 0) against = true;
        });
      });
    }
    return against;
  }
}

/**
 * Dynamic body for a panel mesh already in world space, with a box collider for each of `boxes`
 * (mesh-local; its geometry's build-time bounds unless given), sharing its mass.
 */
export function createPanelBody(
  world: RAPIER.World,
  mesh: THREE.Mesh,
  mass: number,
  velocity: THREE.Vector3,
  boxes: readonly THREE.Box3[] = [mesh.geometry.boundingBox!],
): RAPIER.RigidBody {
  const p = mesh.position;
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(p.x, p.y, p.z)
      .setRotation(mesh.quaternion)
      .setLinvel(velocity.x, velocity.y, velocity.z)
      .setCcdEnabled(true),
  );
  for (const box of boxes) {
    const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5).max(new THREE.Vector3(0.03, 0.03, 0.03));
    const center = box.getCenter(new THREE.Vector3());
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z)
        .setTranslation(center.x, center.y, center.z)
        .setMass(mass / boxes.length)
        .setFriction(0.7),
      body,
    );
  }
  return body;
}

/** Lifting a lid from `from` to `to` (rad; see HAND). */
function lifted(from: number, to: number): Swing {
  const time = HAND.lift;
  return {
    time,
    at: (t) => {
      const u = t / time;
      return [from + (to - from) * u * (2 - u), ((to - from) * 2 * (1 - u)) / time];
    },
  };
}

/** Pulling a lid shut from `from` (rad; see HAND). */
function lowered(from: number): Swing {
  const { pull } = HAND;
  const top = Math.max(0, from);
  return { time: Math.sqrt((2 * top) / pull), at: (t) => [top - (pull * t * t) / 2, -pull * t] };
}

/** The same hinge at the opposite end (bumpers can break loose at either end). */
function mirrored(spec: HingeSpec): HingeSpec {
  return { ...spec, anchor: spec.anchor.clone().setX(-spec.anchor.x), min: -spec.max, max: -spec.min };
}
