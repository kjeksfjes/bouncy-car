import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PHYSICS_STEP } from '../constants';
import { CACTUS_PLANS, cactusPieces, type CactusPiece } from './cactus';
import type { Debris } from './debris';
import type { StandingCactus } from './props';
import type { Terrain } from './terrain';
import type { TreeLayout } from './trees';

/**
 * Cacti hit by a car (see CactusBreaks). A cactus's flesh is `density` kg/m³ (a real one is mostly
 * water, ≈950: lighter here, so a car can still knock one over). A hit that would set the piece it
 * lands on (the trunk between the cuts) moving at `breakSpeed` m/s or more breaks it: the trunk
 * snaps `cut` m up (min..max, at scale 1; the stump stays) and again `split` of its height up, and
 * the arms come off; the pieces topple away from the hit, turning `topple` × as fast as the hit
 * piece's speed over half the height above the stump would. A lighter hit makes it give: it leans
 * away (`sway.kick` × the speed the hit would give its trunk, over half its height, in rad/s; at
 * most `sway.max` rad) and springs back upright, `sway.hz` times a second, damped by `sway.damping`
 * (of critical). Feel values.
 */
const BREAK = {
  density: 450,
  breakSpeed: 9,
  cut: [0.5, 1.1] as const,
  split: [0.45, 0.65] as const,
  topple: 0.6,
  sway: { kick: 0.5, max: 0.12, hz: 0.9, damping: 0.2 },
};

/** A cactus that broke this step, to set in pieces once the cars have read their contacts. */
interface Breaking {
  cactus: StandingCactus;
  hitter: RAPIER.RigidBody;
  /** The impulse the fixed cactus gave the hitter (N·s), and its way from hitter to cactus (level). */
  impulse: number;
  dir: THREE.Vector3;
  /** Where it breaks (m up, at scale 1), and the mass of the piece hit (kg). */
  cut: number;
  split: number;
  mass: number;
}

/** A cactus leaning from a knock and springing back (see BREAK.sway): its lean toward x and z (rad) and how fast it changes. */
interface Swaying {
  cactus: StandingCactus;
  lean: THREE.Vector2;
  rate: THREE.Vector2;
}

const UP = new THREE.Vector3(0, 1, 0);
const _f = new THREE.Vector3();
const _v = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _yaw = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();
const between = ([lo, hi]: readonly [number, number]) => lo + Math.random() * (hi - lo);

/**
 * The desert's cacti giving and breaking when cars hit them (see BREAK). As with boulders (see
 * Boulders), a cactus only learns it was hit after the physics step has treated it as fixed, so
 * on breaking the impulse J is shared as in a collision with a free piece of mass M: the hitter
 * (mass m) gets J × m / (m + M) back and feels the impact scaled by M / (m + M).
 */
export class CactusBreaks {
  private readonly pending = new Map<number, Breaking>();
  private readonly swaying = new Map<number, Swaying>();
  /** The pieces are drawn with their own plain material (the trees' thins near the car: see cutSightLine). */
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85 });

  /** @param onBreak called with a broken cactus's foot, the hit piece's velocity and the trunk's radius */
  constructor(
    private readonly world: RAPIER.World,
    private readonly scene: THREE.Scene,
    private readonly terrain: Terrain,
    private readonly trees: TreeLayout,
    private readonly debris: Debris,
    private readonly onBreak: (at: THREE.Vector3, velocity: THREE.Vector3, radius: number) => void,
  ) {}

  /**
   * Reads a contact-force event: a cactus hit hard enough breaks (queued, see afterStep), a lighter
   * hit makes it give. Returns the force the hitter should take as its impact (`force` unless a
   * cactus breaks: then its share in a collision with a free piece).
   */
  contact(event: RAPIER.TempContactForceEvent, force: number): number {
    const h1 = event.collider1();
    const h2 = event.collider2();
    const cacti = this.terrain.props.cacti;
    const cactus = cacti.get(h1) ?? cacti.get(h2);
    if (!cactus) return force;
    const hitter = this.world.getCollider(cactus.collider.handle === h1 ? h2 : h1)?.parent();
    if (!hitter || !hitter.isDynamic()) return force;
    const t = cactus.tree;
    const plan = CACTUS_PLANS[t.shape];

    // The push's way, level, from the hitter at the cactus.
    const total = event.totalForce();
    const at = hitter.translation();
    _f.set(total.x, 0, total.z);
    _v.set(t.x - at.x, 0, t.z - at.z);
    if (_f.lengthSq() < 1e-9) _f.copy(_v);
    if (_f.dot(_v) < 0) _f.negate();
    if (_f.lengthSq() < 1e-9) return force;
    const dir = _f.normalize();

    const impulse = force * PHYSICS_STEP;
    const cut = Math.round(between(BREAK.cut) * 20) / 20;
    const split = between(BREAK.split) * plan.height;
    const s = t.scale;
    const mass = BREAK.density * Math.PI * (plan.radius * s) ** 2 * (split - cut) * s;
    const speed = impulse / mass;
    if (speed < BREAK.breakSpeed) {
      this.give(cactus, dir, speed);
      return force;
    }
    const prev = this.pending.get(cactus.collider.handle);
    if (!prev || prev.impulse < impulse) this.pending.set(cactus.collider.handle, { cactus, hitter, impulse, dir: dir.clone(), cut, split, mass });
    const m = hitter.mass();
    return (force * mass) / (m + mass);
  }

  /** Sets this step's broken cacti in pieces. Call after the cars' afterStep (they read the fixed colliders' contacts). */
  afterStep(): void {
    for (const b of this.pending.values()) this.shatter(b);
    // Only now, with all of them out: rebuilding a chunk takes the colliders of the cacti still standing in it.
    for (const b of this.pending.values()) this.terrain.rebuildAt(b.cactus.tree.x, b.cactus.tree.z);
    this.pending.clear();
  }

  /** Leans the knocked cacti and springs them back (see BREAK.sway). */
  update(dt: number): void {
    const S = BREAK.sway;
    const w = 2 * Math.PI * S.hz;
    for (const [handle, sw] of this.swaying) {
      const c = sw.cactus;
      // Its chunk went (or it broke): forget it.
      if (this.terrain.props.cacti.get(handle) !== c) {
        this.swaying.delete(handle);
        continue;
      }
      // A damped spring, stepped semi-implicitly.
      sw.rate.addScaledVector(sw.lean, -w * w * dt).multiplyScalar(Math.max(0, 1 - 2 * S.damping * w * dt));
      sw.lean.addScaledVector(sw.rate, dt);
      if (sw.lean.length() > S.max) sw.lean.setLength(S.max);
      const settled = sw.lean.lengthSq() < 1e-6 && sw.rate.lengthSq() < 1e-6;
      if (settled) sw.lean.set(0, 0);
      this.pose(c, sw.lean);
      if (settled) this.swaying.delete(handle);
    }
  }

  /** A knock on `cactus` toward `dir` that would set its trunk moving at `speed` m/s: it gives. */
  private give(cactus: StandingCactus, dir: THREE.Vector3, speed: number): void {
    const S = BREAK.sway;
    const t = cactus.tree;
    const kick = (S.kick * speed) / ((CACTUS_PLANS[t.shape].height * t.scale) / 2);
    let sw = this.swaying.get(cactus.collider.handle);
    if (!sw) this.swaying.set(cactus.collider.handle, (sw = { cactus, lean: new THREE.Vector2(), rate: new THREE.Vector2() }));
    // Pressed on, it leans no faster than the push gives it (a car leaning on it doesn't wind it up).
    const along = sw.rate.x * dir.x + sw.rate.y * dir.z;
    if (along < kick) sw.rate.add(new THREE.Vector2(dir.x, dir.z).multiplyScalar(kick - Math.max(0, along)));
  }

  /** Draws `cactus` leaning by `lean` (rad toward x and z), pivoting at its foot. */
  private pose(cactus: StandingCactus, lean: THREE.Vector2): void {
    cactus.matrix.decompose(_p, _yaw, _s);
    const angle = lean.length();
    if (angle > 1e-6) {
      // Its top toward the lean: about the level axis across it.
      _axis.set(lean.y, 0, -lean.x).normalize();
      _q.setFromAxisAngle(_axis, angle).multiply(_yaw);
    } else _q.copy(_yaw);
    cactus.mesh.setMatrixAt(cactus.index, _m.compose(_p, _q, _s));
    cactus.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Breaks a cactus: it falls for good to a stump (see TreeLayout.fell) and its pieces topple away from the hit. */
  private shatter(b: Breaking): void {
    const t = b.cactus.tree;
    const s = t.scale;
    this.trees.fell(t, b.cut);
    const m = b.hitter.mass();
    const hit = _v.copy(b.dir).multiplyScalar(b.impulse / (m + b.mass)).clone();
    // The hitter bounced off as if from something fixed: give back what a free piece wouldn't have taken.
    b.hitter.applyImpulse(_f.copy(b.dir).multiplyScalar((b.impulse * m) / (m + b.mass)), true);

    _yaw.setFromAxisAngle(UP, t.yaw);
    const foot = new THREE.Vector3(t.x, t.y, t.z);
    const pivot = foot.clone().add(new THREE.Vector3(0, b.cut * s, 0));
    const above = (CACTUS_PLANS[t.shape].height - b.cut) * s;
    // Toppling away from the hit, about the level axis across it.
    const spin = new THREE.Vector3().crossVectors(UP, b.dir).multiplyScalar((BREAK.topple * hit.length()) / Math.max(0.5, above / 2));
    cactusPieces(t.shape, b.cut, b.split).forEach((piece, i) => {
      const centre = this.place(piece, t, foot);
      // The hit piece takes the hit; the rest go with it, turning about the stump's top as one.
      const velocity = (i === 0 ? hit.clone() : hit.clone().multiplyScalar(0.4)).add(new THREE.Vector3().crossVectors(spin, centre.clone().sub(pivot)));
      this.spawn(piece, t.scale, centre, velocity, spin);
    });
    this.onBreak(pivot, hit, CACTUS_PLANS[t.shape].radius * s);
  }

  /** Where `piece`'s middle lands in the world, of cactus `t` standing at `foot`. */
  private place(piece: CactusPiece, t: { scale: number }, foot: THREE.Vector3): THREE.Vector3 {
    return piece.shape.centre.clone().multiplyScalar(t.scale).applyQuaternion(_yaw).add(foot);
  }

  /** Sets `piece` (scaled by `scale`) loose with its middle at `centre`. */
  private spawn(piece: CactusPiece, scale: number, centre: THREE.Vector3, velocity: THREE.Vector3, spin: THREE.Vector3): void {
    const shape = piece.shape;
    const c = shape.centre.clone().multiplyScalar(scale);
    const geometry = piece.geometry.clone().scale(scale, scale, scale).translate(-c.x, -c.y, -c.z);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.position.copy(centre);
    mesh.quaternion.copy(_yaw);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    let desc: RAPIER.ColliderDesc | null;
    if (shape.kind === 'cylinder') desc = RAPIER.ColliderDesc.cylinder(((shape.y1 - shape.y0) / 2) * scale, shape.radius * scale);
    else {
      const points = new Float32Array(shape.points.length);
      for (let k = 0; k < points.length; k += 3) {
        points[k] = shape.points[k] * scale - c.x;
        points[k + 1] = shape.points[k + 1] * scale - c.y;
        points[k + 2] = shape.points[k + 2] * scale - c.z;
      }
      desc = RAPIER.ColliderDesc.convexHull(points);
    }
    if (!desc) throw new Error('A cactus piece has no collider shape (its hull failed)');
    desc.setDensity(BREAK.density).setFriction(0.7).setRestitution(0.05);
    this.debris.spawn(mesh, [desc], velocity, spin);
  }
}
