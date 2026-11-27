import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PHYSICS_STEP } from '../constants';
import type { CactusLanding } from '../audio/cactus';
import { CACTUS_PLANS, cactusPieces, lowestArm, type CactusPiece, type TrunkBreak } from './cactus';
import type { Debris } from './debris';
import type { StandingCactus } from './props';
import type { Terrain } from './terrain';
import type { TreeLayout } from './trees';

/**
 * Cacti hit by a car (see CactusBreaks). A cactus's flesh is `density` kg/m³ (a real one is mostly
 * water, ≈950: lighter here, so a car can still knock one over). A hit closing on it at
 * `breakSpeed` m/s or more breaks one whose trunk is up to `typical` m thick (a thicker one takes
 * a harder hit, by the square root of its thickness; none breaks slower), where it was hit: the trunk snaps there (no lower than `low` m, at scale 1, and below its lowest
 * arm; the stump stays), the break sloping up away from the hit by `slant` (min..max, rad: the
 * more the harder the hit, up to twice the breaking speed). A hit just hard enough breaks it only
 * there: the rest falls whole. From `more[0]` × the breaking speed the trunk breaks again above,
 * from `more[1]` × twice, at random heights at least `gap` m apart and `gap` m under its top, each
 * a little aslant (up to `tilt`); each arm comes off with a chance rising from none at `arms[0]` ×
 * the breaking speed to sure at `arms[1]` × (else it stays on its stretch of trunk). A hit on an
 * arm counts as one on the trunk just below its arms, and breaking, it takes that arm off. The
 * pieces topple away from the hit, turning `topple` × as fast as the hit piece's speed over half
 * the height above the stump would. A lighter hit makes it give: it leans
 * away (`sway.kick` × the speed the hit would give its trunk, over half its height, in rad/s; at
 * most `sway.max` rad) and springs back upright, `sway.hz` times a second, damped by `sway.damping`
 * (of critical). Feel values.
 */
const BREAK = {
  density: 450,
  breakSpeed: 13.9,
  typical: 0.55,
  low: 0.3,
  slant: [0.15, 0.55] as const,
  more: [1.4, 2] as const,
  arms: [1.2, 2] as const,
  gap: 0.8,
  tilt: 0.15,
  topple: 0.6,
  sway: { kick: 0.5, max: 0.12, hz: 0.9, damping: 0.2 },
};

/**
 * When cacti are heard (see CactusSounds). Feel values. A knock from `knock` m/s closing on it,
 * at full strength at its breaking speed, no sooner than `knockGap` s after the last from it. A
 * piece landing from `land` m/s closing on what it strikes, full at `landFull`, no sooner than
 * `landGap` physics steps after its last.
 */
const SOUND = { knock: 1.5, knockGap: 0.4, land: 0.8, landFull: 7, landGap: 6 };

/** What CactusBreaks plays: GameAudio. */
export interface CactusSounds {
  cactusKnock(at: THREE.Vector3, k: number, size: number): void;
  cactusBreak(at: THREE.Vector3, k: number, size: number): void;
  cactusLand(at: THREE.Vector3, k: number, size: number, on: CactusLanding): void;
}

/** A piece of a broken cactus, heard as it lands (see SOUND): its trunk's radius (m) and the physics step it was last heard on. */
interface LoosePiece {
  size: number;
  heard: number;
}

/** A cactus that broke this step, to set in pieces once the cars have read their contacts. */
interface Breaking {
  cactus: StandingCactus;
  hitter: RAPIER.RigidBody;
  /** The impulse the fixed cactus gave the hitter (N·s), and its way from hitter to cactus (level). */
  impulse: number;
  dir: THREE.Vector3;
  /** Where its trunk breaks (lowest first: the stump's), which arms come off, and the mass of the piece hit (kg). */
  breaks: TrunkBreak[];
  armsOff: boolean[];
  mass: number;
  /** How hard it was hit: × the breaking speed. */
  hard: number;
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
/** To the cm: a stump's break is a key for its drawn geometry (see PropScatter.stump). */
const round = (n: number) => Math.round(n * 100) / 100;

/**
 * The desert's cacti giving and breaking when cars hit them (see BREAK). As with boulders (see
 * Boulders), a cactus only learns it was hit after the physics step has treated it as fixed, so
 * on breaking the impulse J is shared as in a collision with a free piece of mass M: the hitter
 * (mass m) gets J × m / (m + M) back and feels the impact scaled by M / (m + M).
 */
export class CactusBreaks {
  private readonly pending = new Map<number, Breaking>();
  /** The cars' velocities before this step, by body handle (see beforeStep). */
  private readonly before = new Map<number, RAPIER.Vector>();
  private readonly swaying = new Map<number, Swaying>();
  /** Each standing cactus's last knock heard (physics step), by trunk collider handle. */
  private readonly knocked = new Map<number, number>();
  /** The broken cacti's pieces, by collider handle (see listen). */
  private readonly loose = new Map<number, LoosePiece>();
  private steps = 0;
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
    private readonly sounds: CactusSounds,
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
    if (!cactus) {
      this.listen(h1, h2);
      return force;
    }
    // Its trunk or one of its arms, whichever was hit.
    const own = cacti.get(h1) === cactus ? h1 : h2;
    const struck = this.world.getCollider(own);
    const other = this.world.getCollider(own === h1 ? h2 : h1);
    const hitter = other?.parent();
    if (!other || !hitter || !hitter.isDynamic()) return force;
    const arm = cactus.arms.findIndex((stretches) => stretches.some((c) => c.handle === own));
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

    // Where it was hit: the contacts' height up the trunk (at scale 1); an arm hit breaks the trunk below its arms.
    const s = t.scale;
    let sum = 0;
    let n = 0;
    this.world.contactPair(struck, other, (manifold) => {
      for (let k = 0; k < manifold.numSolverContacts(); k++) {
        const point = manifold.solverContactPoint(k);
        if (!point) continue;
        sum += point.y;
        n++;
      }
    });
    // A force with no solver contacts left (rare: the pair parted within the step): the hitter's middle.
    const hitY = ((n > 0 ? sum / n : at.y) - t.y) / s;
    const cut = THREE.MathUtils.clamp(hitY, BREAK.low, Math.min(lowestArm(t.shape) - 0.25, plan.height - 2 * BREAK.gap));

    // How hard: how fast the hitter was closing on it before the step (the contact force a fixed
    // collider reports runs far above what the hitter's momentum could give: no measure of the hit).
    const before = this.before.get(hitter.handle) ?? hitter.linvel();
    const closing = Math.max(0, before.x * dir.x + before.z * dir.z);
    // A thicker trunk (at its size) than `typical` takes a harder hit to break; none breaks under `breakSpeed`.
    const tough = BREAK.breakSpeed * Math.max(1, Math.sqrt((plan.radius * s) / BREAK.typical));
    if (closing < tough) {
      this.give(cactus, dir, closing);
      this.knock(cactus, closing, tough, hitY * s + t.y);
      return force;
    }
    const m = hitter.mass();
    // What the hit carries into it: no more than stopping the hitter, a little bounce besides.
    const impulse = Math.min(force * PHYSICS_STEP, m * closing * 1.2);
    const area = Math.PI * (plan.radius * s) ** 2;
    const prev = this.pending.get(cactus.collider.handle);
    if (prev && prev.impulse >= impulse) return (force * prev.mass) / (m + prev.mass);
    const hard = closing / tough;
    const breaks = this.breaks(t, cut, hard, dir);
    const off = THREE.MathUtils.clamp((hard - BREAK.arms[0]) / (BREAK.arms[1] - BREAK.arms[0]), 0, 1);
    // The arm hit comes off.
    const armsOff = plan.arms.map((_, k) => k === arm || Math.random() < off);
    const mass = BREAK.density * area * (breaks[1] ? breaks[1].y - cut : plan.height - cut) * s;
    this.pending.set(cactus.collider.handle, { cactus, hitter, impulse, dir: dir.clone(), breaks, armsOff, mass, hard });
    return (force * mass) / (m + mass);
  }

  /**
   * Where cactus `t`'s trunk breaks, hit `cut` m up (at scale 1) toward `dir` (world, level) by
   * `hard` × the breaking speed (see BREAK): lowest first.
   */
  private breaks(t: { shape: number; yaw: number }, cut: number, hard: number, dir: THREE.Vector3): TrunkBreak[] {
    const B = BREAK;
    const height = CACTUS_PLANS[t.shape].height;
    // The hit's way in the cactus's own frame (it's turned by its yaw about y).
    const c = Math.cos(t.yaw);
    const sn = Math.sin(t.yaw);
    const localX = dir.x * c - dir.z * sn;
    const localZ = dir.x * sn + dir.z * c;
    const slant = Math.tan(THREE.MathUtils.lerp(B.slant[0], B.slant[1], THREE.MathUtils.clamp(hard - 1, 0, 1)));
    const breaks: TrunkBreak[] = [{ y: round(cut), slope: [round(localX * slant), round(localZ * slant)] }];
    const count = (hard >= B.more[0] ? 1 : 0) + (hard >= B.more[1] ? 1 : 0);
    // Spread over the trunk above, each in its own share of it, at least `gap` apart.
    const from = cut + B.gap;
    const span = height - B.gap - from;
    const fits = Math.min(count, Math.max(0, Math.floor(span / B.gap)));
    for (let k = 0; k < fits; k++) {
      const share = span / fits;
      const y = from + share * k + Math.random() * Math.max(0, share - B.gap);
      const a = Math.random() * Math.PI * 2;
      const tilt = Math.random() * B.tilt;
      breaks.push({ y: round(y), slope: [round(Math.cos(a) * tilt), round(Math.sin(a) * tilt)] });
    }
    return breaks;
  }

  /** Notes how fast `bodies` (the cars) move before a step, to tell how hard they hit a cactus. */
  beforeStep(bodies: readonly RAPIER.RigidBody[]): void {
    this.before.clear();
    for (const body of bodies) this.before.set(body.handle, body.linvel());
    this.steps++;
  }

  /** A knock on `cactus` closing at `closing` m/s (it breaks at `tough`), `y` m up the world: heard unless it was just heard. */
  private knock(cactus: StandingCactus, closing: number, tough: number, y: number): void {
    if (closing < SOUND.knock) return;
    const handle = cactus.collider.handle;
    const last = this.knocked.get(handle);
    if (last !== undefined && (this.steps - last) * PHYSICS_STEP < SOUND.knockGap) return;
    this.knocked.set(handle, this.steps);
    if (this.knocked.size > 64) for (const [h, step] of this.knocked) if ((this.steps - step) * PHYSICS_STEP > SOUND.knockGap) this.knocked.delete(h);
    const t = cactus.tree;
    const k = (closing - SOUND.knock) / (tough - SOUND.knock);
    this.sounds.cactusKnock(new THREE.Vector3(t.x, y, t.z), k, CACTUS_PLANS[t.shape].radius * t.scale);
  }

  /**
   * Plays a piece landing on the ground, another piece or a standing cactus, from how fast they
   * close (see SOUND). Cars make their own sound.
   */
  private listen(h1: number, h2: number): void {
    const a = this.loose.get(h1);
    const b = this.loose.get(h2);
    if (!a && !b) return;
    const pieces = [a, b].filter((p): p is LoosePiece => p !== undefined);
    if (pieces.some((p) => this.steps - p.heard < SOUND.landGap)) return;
    const b1 = this.world.getCollider(h1)?.parent();
    const b2 = this.world.getCollider(h2)?.parent();
    if (!b1 || !b2) return;
    const other = a ? b2 : b1;
    const otherHandle = a ? h2 : h1;
    const onCactus = (a && b) || this.terrain.props.cacti.has(otherHandle);
    if (!onCactus && other.isDynamic()) return;
    const v1 = b1.linvel();
    const v2 = b2.linvel();
    const closing = Math.hypot(v1.x - v2.x, v1.y - v2.y, v1.z - v2.z);
    if (closing < SOUND.land) return;
    for (const p of pieces) p.heard = this.steps;
    const at = (a ? b1 : b2).translation();
    const field = this.debris.field;
    const on: CactusLanding = onCactus ? 'cactus' : field.groundMix(at.x, at.z).sand > 0.5 && !field.isHard(at.x, at.z) ? 'sand' : 'ground';
    const k = (closing - SOUND.land) / (SOUND.landFull - SOUND.land);
    this.sounds.cactusLand(new THREE.Vector3(at.x, at.y, at.z), k, Math.max(...pieces.map((p) => p.size)), on);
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

  /** A knock on `cactus` toward `dir`, closing on it at `speed` m/s: it gives. */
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
    this.trees.fell(t, b.breaks[0]);
    const m = b.hitter.mass();
    const hit = _v.copy(b.dir).multiplyScalar(b.impulse / (m + b.mass)).clone();
    // The hitter bounced off as if from something fixed: give back what a free piece wouldn't have taken.
    b.hitter.applyImpulse(_f.copy(b.dir).multiplyScalar((b.impulse * m) / (m + b.mass)), true);

    _yaw.setFromAxisAngle(UP, t.yaw);
    const foot = new THREE.Vector3(t.x, t.y, t.z);
    const cut = b.breaks[0].y;
    const pivot = foot.clone().add(new THREE.Vector3(0, cut * s, 0));
    const above = (CACTUS_PLANS[t.shape].height - cut) * s;
    // Toppling away from the hit, about the level axis across it.
    const spin = new THREE.Vector3().crossVectors(UP, b.dir).multiplyScalar((BREAK.topple * hit.length()) / Math.max(0.5, above / 2));
    cactusPieces(t.shape, b.breaks, b.armsOff).forEach((piece, i) => {
      const centre = this.place(piece, t, foot);
      // The hit piece takes the hit; the rest go with it, turning about the stump's top as one.
      const velocity = (i === 0 ? hit.clone() : hit.clone().multiplyScalar(0.4)).add(new THREE.Vector3().crossVectors(spin, centre.clone().sub(pivot)));
      this.spawn(piece, t.scale, centre, velocity, spin, CACTUS_PLANS[t.shape].radius * s);
    });
    this.onBreak(pivot, hit, CACTUS_PLANS[t.shape].radius * s);
    this.sounds.cactusBreak(pivot, Math.min(1, b.hard - 1), CACTUS_PLANS[t.shape].radius * s);
  }

  /** Where `piece`'s middle lands in the world, of cactus `t` standing at `foot`. */
  private place(piece: CactusPiece, t: { scale: number }, foot: THREE.Vector3): THREE.Vector3 {
    return piece.centre.clone().multiplyScalar(t.scale).applyQuaternion(_yaw).add(foot);
  }

  /** Sets `piece` (scaled by `scale`, its trunk `size` m in radius) loose with its middle at `centre`. */
  private spawn(piece: CactusPiece, scale: number, centre: THREE.Vector3, velocity: THREE.Vector3, spin: THREE.Vector3, size: number): void {
    const c = piece.centre.clone().multiplyScalar(scale);
    const geometry = piece.geometry.clone().scale(scale, scale, scale).translate(-c.x, -c.y, -c.z);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.position.copy(centre);
    mesh.quaternion.copy(_yaw);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    const colliders = piece.shapes.map((shape) => {
      let desc: RAPIER.ColliderDesc | null;
      if (shape.kind === 'cylinder') {
        desc = RAPIER.ColliderDesc.cylinder(((shape.y1 - shape.y0) / 2) * scale, shape.radius * scale);
        desc?.setTranslation(shape.centre.x * scale - c.x, shape.centre.y * scale - c.y, shape.centre.z * scale - c.z);
      } else {
        const points = new Float32Array(shape.points.length);
        for (let k = 0; k < points.length; k += 3) {
          points[k] = shape.points[k] * scale - c.x;
          points[k + 1] = shape.points[k + 1] * scale - c.y;
          points[k + 2] = shape.points[k + 2] * scale - c.z;
        }
        desc = RAPIER.ColliderDesc.convexHull(points);
      }
      if (!desc) throw new Error('A cactus piece has no collider shape (its hull failed)');
      return desc.setDensity(BREAK.density).setFriction(0.7).setRestitution(0.05);
    });
    const body = this.debris.spawn(mesh, colliders, velocity, spin);
    // To the cars it's a plant, not a rock or a car part (see surfaceOf).
    body.userData = { surface: 'tree' };
    // It reports its strikes (see listen) from a force a little under its whole weight's worth of a hit.
    const threshold = (body.mass() * SOUND.land) / PHYSICS_STEP;
    for (let i = 0; i < body.numColliders(); i++) {
      const c = body.collider(i);
      c.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
      c.setContactForceEventThreshold(threshold);
      this.loose.set(c.handle, { size, heard: this.steps });
    }
    if (this.loose.size > 200) for (const h of this.loose.keys()) if (!this.world.getCollider(h)) this.loose.delete(h);
  }
}
