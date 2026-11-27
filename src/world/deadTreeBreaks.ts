import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PHYSICS_STEP } from '../constants';
import type { DeadWoodLanding } from '../audio/deadWood';
import type { Debris } from './debris';
import { DEAD_SNAP, deadTreeModel, type DeadTreePart } from './props';
import { Sways } from './sway';
import type { Terrain } from './terrain';
import type { Tree, TreeLayout } from './trees';

/**
 * Dead trees hit by a car (see DeadTreeBreaks). Their wood is dry and light (`density` kg/m³) and
 * brittle: a hit closing on one at `speed` m/s or more (a bigger one: by the square root of its
 * scale) snaps its trunk at DEAD_SNAP, low down; the rest topples away from the hit with `carry` ×
 * the speed the hit gives it (the splintering wood soaks up the rest), turning `topple` × as fast
 * as its speed over half its height would. The pieces don't bounce (`bounce`), and their tumbling
 * dies away (`damping`: linear, angular), so they come to rest where they fall. From `limbs[0]` ×
 * that speed a limb comes off on its own, from `limbs[1]` × two, flying off with `limbKick` × the
 * hit and a little spin (up to `limbSpin` rad/s); from `split[0]` × the trunk above breaks across
 * once too, from `split[1]` × at both its joints (see DeadTreeModel), its lengths parting with up
 * to `part` m/s between them and as much spin. A limb hit on its own breaks off from `limb.speed`
 * m/s (by the square root of the tree's scale): thin, it gives far sooner. It flies off with
 * `limb.carry` × the hitter's velocity, a little lift and tumble (`limbSpin`); breaking it takes
 * `limb.hold` × that speed off the hitter. A softer hit on a limb shakes the tree. Rooted, it holds until it snaps: breaking it takes `hold` × its
 * snapping speed off the hitter, as something fixed would. A lighter hit only knocks it. Feel values.
 */
const SNAP = {
  density: 380,
  speed: 12,
  topple: 0.6,
  carry: 0.45,
  bounce: 0,
  damping: [0.3, 1.5] as const,
  limbs: [1.5, 2.2] as const,
  split: [1.5, 2] as const,
  part: 1.2,
  limb: { speed: 5.5, carry: 0.5, hold: 0.1 },
  limbKick: 0.5,
  limbSpin: 3,
  hold: 0.35,
};

/**
 * A dead tree knocked harder than `from` × its snapping speed shakes: stiff and dry, it leans a
 * little and springs back quickly (see SwaySpring). Feel values.
 */
const SHAKE = { from: 0.35, kick: 0.25, max: 0.05, hz: 2.2, damping: 0.18 };

/** How tall a dead tree stands at scale 1 (m; see deadTreeModel). */
const HEIGHT = 5.3;

/** A limb hit hard enough to break off on its own this step (see SNAP.limb): which tree and limb, by what, and how hard (× its breaking speed). */
interface LimbBreak {
  tree: Tree;
  trunk: number;
  limb: number;
  hitter: RAPIER.RigidBody;
  hard: number;
}

/**
 * When dead trees are heard (see DeadWoodSounds). A knock from `knock` m/s closing on it (full at
 * its snapping speed), no sooner than `knockGap` s after the last from it. A fallen piece landing
 * when a strike stops it by `land` m/s or more in one physics step (full at `landFull`; sliding or
 * rolling on steadily isn't heard), no sooner than `landGap` physics steps after its last. Feel values.
 */
const SOUND = { knock: 1.5, knockGap: 0.4, land: 1.2, landFull: 6, landGap: 6 };

/** A dead tree's trunk at its snap (m, at scale 1): how thick it sounds. */
const TRUNK = 0.27;

/** What DeadTreeBreaks plays: GameAudio. */
export interface DeadWoodSounds {
  deadWoodKnock(at: THREE.Vector3, k: number, size: number): void;
  deadWoodSnap(at: THREE.Vector3, k: number, size: number): void;
  deadWoodLand(at: THREE.Vector3, k: number, size: number, on: DeadWoodLanding): void;
}

/**
 * A fallen piece, heard as it lands: its trunk's radius (m), the physics step it was last heard on,
 * its body (handle) and its velocity before this step (see beforeStep).
 */
interface LoosePiece {
  size: number;
  heard: number;
  body: number;
  before: THREE.Vector3;
}

/** A dead tree that snapped this step, to set in pieces once the cars have read their contacts (see CactusBreaks's Breaking). */
interface Snapping {
  tree: Tree;
  hitter: RAPIER.RigidBody;
  /** The impulse the fixed trunk gave the hitter (N·s), what of it snapping took, and its way from hitter to tree (level). */
  impulse: number;
  held: number;
  dir: THREE.Vector3;
  /** The mass of all of it above the snap (kg), and how hard it was hit (× its snapping speed). */
  mass: number;
  hard: number;
}

const UP = new THREE.Vector3(0, 1, 0);
const _f = new THREE.Vector3();
const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _turn = new THREE.Quaternion();

/**
 * The dead trees snapping when cars hit them (see SNAP). As with cacti (see CactusBreaks), a tree
 * only learns it was hit after the physics step has treated it as fixed: the hitter (mass m) keeps
 * the impulse H that snapping it took, and the rest of the impulse J is shared as in a collision
 * with a free piece of mass M (all of it above the snap).
 */
export class DeadTreeBreaks {
  private readonly pending = new Map<number, Snapping>();
  /** Limbs breaking off this step, by trunk handle and limb (see LimbBreak). */
  private readonly limbs = new Map<string, LimbBreak>();
  /** The cars' velocities before this step, by body handle (see beforeStep). */
  private readonly before = new Map<number, RAPIER.Vector>();
  /** Each tree's last knock heard (physics step), by trunk collider handle. */
  private readonly knocked = new Map<number, number>();
  private steps = 0;
  private readonly sways: Sways;
  /** The fallen pieces, by collider handle (see listen), and each once. */
  private readonly loose = new Map<number, LoosePiece>();
  private readonly pieces = new Set<LoosePiece>();
  /** The pieces' own material, casting their shadows from their faces toward the sun (see CactusBreaks.material). */
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, shadowSide: THREE.FrontSide });

  /** @param onBreak called with where a tree snapped, the hit's velocity on it and its trunk's radius */
  constructor(
    private readonly world: RAPIER.World,
    private readonly scene: THREE.Scene,
    private readonly terrain: Terrain,
    private readonly trees: TreeLayout,
    private readonly debris: Debris,
    private readonly onBreak: (at: THREE.Vector3, velocity: THREE.Vector3, radius: number) => void,
    private readonly sounds: DeadWoodSounds,
  ) {
    this.sways = new Sways(SHAKE, (key) => this.terrain.props.deadTrees.get(key));
  }

  /** Shakes the knocked dead trees and springs them back (see SHAKE). */
  update(dt: number): void {
    this.sways.update(dt);
  }

  /** Notes how fast `bodies` (the cars) and the fallen pieces move before a step, to tell how hard they strike. */
  beforeStep(bodies: readonly RAPIER.RigidBody[]): void {
    this.before.clear();
    for (const body of bodies) this.before.set(body.handle, body.linvel());
    for (const p of this.pieces) {
      const body = this.world.getRigidBody(p.body);
      // Cleared away (see Debris).
      if (!body) {
        this.pieces.delete(p);
        for (const [h, q] of this.loose) if (q === p) this.loose.delete(h);
        continue;
      }
      const v = body.linvel();
      p.before.set(v.x, v.y, v.z);
    }
    this.steps++;
  }

  /**
   * Reads a contact-force event: a dead tree hit hard enough snaps (queued, see afterStep), a
   * lighter hit knocks it. Returns the force the hitter should take as its impact (`force` unless
   * it snaps: then what snapping it took and its share of the rest).
   */
  contact(event: RAPIER.TempContactForceEvent, force: number): number {
    const h1 = event.collider1();
    const h2 = event.collider2();
    const dead = this.terrain.props.deadTrees;
    const own = dead.has(h1) ? h1 : dead.has(h2) ? h2 : undefined;
    if (own === undefined) {
      this.listen(h1, h2);
      return force;
    }
    const struck = dead.get(own)!;
    // The trunk's own entry: the one the tree shakes by (see Sways).
    const standing = dead.get(struck.trunk)!;
    const t = struck.tree;
    const other = this.world.getCollider(own === h1 ? h2 : h1);
    const hitter = other?.parent();
    if (!other || !hitter || !hitter.isDynamic()) return force;
    if (struck.limb >= 0) return this.limbHit(event, struck.trunk, t, struck.limb, hitter, force);

    // The push's way, level, from the hitter at the tree.
    const total = event.totalForce();
    const at = hitter.translation();
    _f.set(total.x, 0, total.z);
    _v.set(t.x - at.x, 0, t.z - at.z);
    if (_f.lengthSq() < 1e-9) _f.copy(_v);
    if (_f.dot(_v) < 0) _f.negate();
    if (_f.lengthSq() < 1e-9) return force;
    const dir = _f.normalize();

    // How hard: how fast the hitter was closing on it before the step (see CactusBreaks.contact).
    const before = this.before.get(hitter.handle) ?? hitter.linvel();
    const closing = Math.max(0, before.x * dir.x + before.z * dir.z);
    const tough = SNAP.speed * Math.sqrt(t.scale);
    if (closing < tough) {
      if (closing >= SHAKE.from * tough) this.sways.give(own, standing, dir, closing, HEIGHT * t.scale);
      this.knock(own, t, closing, tough);
      return force;
    }
    const m = hitter.mass();
    // What the hit carries into it: no more than stopping the hitter, a little bounce besides.
    const impulse = Math.min(force * PHYSICS_STEP, m * closing * 1.2);
    const prev = this.pending.get(own);
    if (prev && prev.impulse >= impulse) return force * this.felt(prev, m);
    const model = deadTreeModel();
    const volume = [...model.sections, ...model.limbs.filter((_, k) => !lostLimb(t, k))].reduce((sum, p) => sum + p.volume, 0);
    const mass = SNAP.density * volume * t.scale ** 3;
    const held = Math.min(impulse, m * SNAP.hold * tough);
    const snapping: Snapping = { tree: t, hitter, impulse, held, dir: dir.clone(), mass, hard: closing / tough };
    this.pending.set(own, snapping);
    return force * this.felt(snapping, m);
  }

  /**
   * A hit on limb `k` of tree `t` (its trunk collider `trunk`): from SNAP.limb.speed closing on it,
   * it breaks off (queued, see afterStep); softer, the tree shakes. Returns the force the hitter
   * should take as its impact.
   */
  private limbHit(event: RAPIER.TempContactForceEvent, trunk: number, t: Tree, k: number, hitter: RAPIER.RigidBody, force: number): number {
    const L = SNAP.limb;
    // Which way: the push, from the hitter toward the limb's middle (it can be hit from below, in the air).
    const middle = deadTreeModel().limbs[k].centre.clone().multiplyScalar(t.scale).applyAxisAngle(UP, t.yaw).add(_a.set(t.x, t.y, t.z));
    const from = hitter.translation();
    const toward = _b.set(middle.x - from.x, middle.y - from.y, middle.z - from.z);
    const total = event.totalForce();
    const dir = new THREE.Vector3(total.x, total.y, total.z);
    if (dir.lengthSq() < 1e-9) dir.copy(toward);
    if (dir.dot(toward) < 0) dir.negate();
    if (dir.lengthSq() < 1e-9) return force;
    dir.normalize();
    const before = this.before.get(hitter.handle) ?? hitter.linvel();
    const closing = Math.max(0, before.x * dir.x + before.y * dir.y + before.z * dir.z);
    const tough = L.speed * Math.sqrt(t.scale);
    if (closing < tough) {
      const level = _f.set(dir.x, 0, dir.z);
      if (level.lengthSq() > 1e-6) this.sways.give(trunk, this.terrain.props.deadTrees.get(trunk)!, level.normalize(), closing, HEIGHT * t.scale);
      this.knock(trunk, t, closing, tough);
      return force;
    }
    const key = `${trunk}:${k}`;
    const hard = closing / tough;
    if ((this.limbs.get(key)?.hard ?? 0) < hard) this.limbs.set(key, { tree: t, trunk, limb: k, hitter, hard });
    // It gives at once: the hitter feels little of it (see SNAP.limb.hold).
    const m = hitter.mass();
    const impulse = Math.min(force * PHYSICS_STEP, m * closing * 1.2);
    return impulse > 0 ? (force * Math.min(impulse, m * L.hold * tough)) / impulse : force;
  }

  /** How much of snapping `b`'s hit its hitter (mass `m`) feels: what snapping it took, and its share of the rest. */
  private felt(b: Snapping, m: number): number {
    return (b.held + ((b.impulse - b.held) * b.mass) / (m + b.mass)) / b.impulse;
  }

  /** A knock on dead tree `t` (its trunk collider `key`) closing at `closing` m/s (it snaps at `tough`): heard unless it was just heard. */
  private knock(key: number, t: Tree, closing: number, tough: number): void {
    if (closing < SOUND.knock) return;
    const last = this.knocked.get(key);
    if (last !== undefined && (this.steps - last) * PHYSICS_STEP < SOUND.knockGap) return;
    this.knocked.set(key, this.steps);
    if (this.knocked.size > 64) for (const [h, step] of this.knocked) if ((this.steps - step) * PHYSICS_STEP > SOUND.knockGap) this.knocked.delete(h);
    const k = Math.min(1, (closing - SOUND.knock) / (tough - SOUND.knock));
    this.sounds.deadWoodKnock(new THREE.Vector3(t.x, t.y + t.scale, t.z), k, TRUNK * t.scale);
  }

  /** Plays a fallen piece landing on the ground or another piece, from how much the strike stopped it (see SOUND). Cars make their own sound. */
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
    if (!(a && b) && other.isDynamic()) return;
    // How much the strike changed each piece's velocity this step.
    const stopped = Math.max(
      ...pieces.map((p) => {
        const v = this.world.getRigidBody(p.body)?.linvel();
        return v ? Math.hypot(v.x - p.before.x, v.y - p.before.y, v.z - p.before.z) : 0;
      }),
    );
    if (stopped < SOUND.land) return;
    for (const p of pieces) p.heard = this.steps;
    const at = (a ? b1 : b2).translation();
    const field = this.debris.field;
    const on: DeadWoodLanding = field.groundMix(at.x, at.z).sand > 0.5 && !field.isHard(at.x, at.z) ? 'sand' : 'ground';
    const k = Math.min(1, (stopped - SOUND.land) / (SOUND.landFull - SOUND.land));
    this.sounds.deadWoodLand(new THREE.Vector3(at.x, at.y, at.z), k, Math.max(...pieces.map((p) => p.size)), on);
  }

  /** Sets this step's snapped trees in pieces. Call after the cars' afterStep (they read the fixed colliders' contacts). */
  afterStep(): void {
    for (const b of this.pending.values()) this.snap(b);
    // A tree that snapped takes its limbs down with it.
    for (const l of this.limbs.values()) if (!this.pending.has(l.trunk)) this.breakLimb(l);
    // Only now, with all of them out: rebuilding a chunk takes the colliders of the trees still standing in it.
    for (const b of this.pending.values()) this.terrain.rebuildAt(b.tree.x, b.tree.z);
    for (const l of this.limbs.values()) if (!this.pending.has(l.trunk)) this.terrain.rebuildAt(l.tree.x, l.tree.z);
    this.pending.clear();
    this.limbs.clear();
  }

  /** Breaks limb `l.limb` off its tree for good (see TreeLayout.loseLimb): it flies off the way it was hit. */
  private breakLimb(l: LimbBreak): void {
    const t = l.tree;
    const s = t.scale;
    this.trees.loseLimb(t, l.limb);
    const limb = deadTreeModel().limbs[l.limb];
    const yaw = new THREE.Quaternion().setFromAxisAngle(UP, t.yaw);
    const at = limb.centre.clone().multiplyScalar(s).applyQuaternion(yaw).add(_a.set(t.x, t.y, t.z));
    const before = this.before.get(l.hitter.handle) ?? l.hitter.linvel();
    const velocity = new THREE.Vector3(before.x, before.y, before.z).multiplyScalar(SNAP.limb.carry);
    velocity.y += 1 + Math.random();
    const tumble = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2 * SNAP.limbSpin);
    this.spawn(limb, s, at, yaw, velocity, tumble, TRUNK * s * 0.4);
    this.sounds.deadWoodSnap(at, Math.min(1, l.hard - 1), TRUNK * s * 0.4);
  }

  /** Snaps a dead tree: its stump stays for good (see TreeLayout.snap), the rest topples away from the hit, limbs flying off a hard one. */
  private snap(b: Snapping): void {
    const t = b.tree;
    const s = t.scale;
    this.trees.snap(t);
    const m = b.hitter.mass();
    // What snapping it took stays with the hitter; the rest is shared as with a free piece.
    const free = b.impulse - b.held;
    const hit = b.dir.clone().multiplyScalar((SNAP.carry * free) / (m + b.mass));
    // The hitter bounced off as if from something fixed: give back what a free piece wouldn't have taken.
    b.hitter.applyImpulse(_f.copy(b.dir).multiplyScalar((free * m) / (m + b.mass)), true);

    const yaw = new THREE.Quaternion().setFromAxisAngle(UP, t.yaw);
    const foot = new THREE.Vector3(t.x, t.y, t.z);
    const pivot = foot.clone().add(new THREE.Vector3(0, DEAD_SNAP * s, 0));
    const model = deadTreeModel();
    const above = (middle([...model.sections, ...model.limbs]).y - DEAD_SNAP) * 2 * s;
    // Toppling away from the hit, about the level axis across it.
    const spin = new THREE.Vector3().crossVectors(UP, b.dir).multiplyScalar((SNAP.topple * hit.length()) / Math.max(0.5, above / 2));
    // A hard hit knocks a limb or two off on their own.
    const count = b.hard >= SNAP.limbs[1] ? 2 : b.hard >= SNAP.limbs[0] ? 1 : 0;
    const order = model.limbs.map((_, k) => k).filter((k) => !lostLimb(t, k)).sort(() => Math.random() - 0.5);
    const off = new Set(order.slice(0, count));
    // A harder one breaks the trunk across too, at one joint or both: lengths of it, each with its own limbs.
    const splits = b.hard >= SNAP.split[1] ? 2 : b.hard >= SNAP.split[0] ? 1 : 0;
    const broken = new Set(model.joints.map((_, j) => j).sort(() => Math.random() - 0.5).slice(0, splits));
    const lengths: number[][] = [[0]];
    for (let j = 0; j < model.joints.length; j++) {
      if (broken.has(j)) lengths.push([j + 1]);
      else lengths[lengths.length - 1].push(j + 1);
    }
    const place = (part: DeadTreePart) => part.centre.clone().multiplyScalar(s).applyQuaternion(yaw).add(foot);
    lengths.forEach((sections, n) => {
      const first = sections[0];
      const last = sections[sections.length - 1];
      // Raw and splintered at the breaks it ends at.
      const ends = [...(first > 0 ? [model.joints[first - 1].upper] : []), ...(broken.has(last) ? [model.joints[last].lower] : [])];
      const piece = joined(
        [...sections.map((k) => model.sections[k]), ...model.limbs.filter((_, k) => !off.has(k) && !lostLimb(t, k) && sections.includes(model.limbOn[k]))],
        ends,
      );
      const centre = place(piece);
      const velocity = hit.clone().add(_v.crossVectors(spin, _a.subVectors(centre, pivot)));
      const turning = spin.clone();
      // The lengths above the lowest part from it.
      if (n > 0) {
        velocity.add(_v.set(Math.random() - 0.5, Math.random() * 0.5, Math.random() - 0.5).multiplyScalar(2 * SNAP.part));
        turning.add(_v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2 * SNAP.part));
      }
      this.spawn(piece, s, centre, yaw, velocity, turning, TRUNK * s * (n === 0 ? 1 : 0.6));
    });
    for (const k of off) {
      const limb = model.limbs[k];
      const at = place(limb);
      const velocity = hit.clone().multiplyScalar(SNAP.limbKick).add(_v.crossVectors(spin, _a.subVectors(at, pivot)));
      velocity.y += 1 + Math.random();
      const tumble = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2 * SNAP.limbSpin);
      this.spawn(limb, s, at, yaw, velocity, tumble, TRUNK * s * 0.4);
    }
    this.onBreak(pivot, hit, TRUNK * s);
    this.sounds.deadWoodSnap(pivot, Math.min(1, b.hard - 1), TRUNK * s);
  }

  /**
   * Sets `part` (scaled by `scale`, turned by `turn`) loose with its middle at `centre`: colliding as
   * a cylinder per stretch of its wood, heard landing as wood `size` m thick.
   */
  private spawn(part: DeadTreePart, scale: number, centre: THREE.Vector3, turn: THREE.Quaternion, velocity: THREE.Vector3, spin: THREE.Vector3, size: number): void {
    const c = part.centre.clone().multiplyScalar(scale);
    const geometry = part.geometry.clone().scale(scale, scale, scale).translate(-c.x, -c.y, -c.z);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.position.copy(centre);
    mesh.quaternion.copy(turn);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    const colliders = part.segments.map((g) => {
      _a.copy(g.from).multiplyScalar(scale);
      _b.copy(g.to).multiplyScalar(scale);
      const length = Math.max(0.02, _a.distanceTo(_b));
      // A cylinder stands along y: turned onto the stretch.
      _turn.setFromUnitVectors(UP, _v.subVectors(_b, _a).normalize());
      _a.add(_b).multiplyScalar(0.5).sub(c);
      return RAPIER.ColliderDesc.cylinder(length / 2, g.radius * scale)
        .setTranslation(_a.x, _a.y, _a.z)
        .setRotation(_turn)
        .setDensity(SNAP.density)
        .setFriction(0.9)
        .setRestitution(SNAP.bounce);
    });
    const body = this.debris.spawn(mesh, colliders, velocity, spin);
    body.setLinearDamping(SNAP.damping[0]);
    body.setAngularDamping(SNAP.damping[1]);
    // To the cars it's a tree, not a rock or a car part (see surfaceOf).
    body.userData = { surface: 'tree' };
    // It reports its strikes (see listen) from a force a little under its whole weight's worth of a hit.
    const threshold = (body.mass() * SOUND.land) / PHYSICS_STEP;
    const piece: LoosePiece = { size, heard: this.steps, body: body.handle, before: velocity.clone() };
    for (let i = 0; i < body.numColliders(); i++) {
      const collider = body.collider(i);
      collider.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
      collider.setContactForceEventThreshold(threshold);
      this.loose.set(collider.handle, piece);
    }
    this.pieces.add(piece);
  }
}

/** Whether dead tree `t` has lost limb `k` (see Tree.lost). */
function lostLimb(t: Tree, k: number): boolean {
  return ((t.lost ?? 0) & (1 << k)) !== 0;
}

/** Parts of a dead tree held together as one piece, with `ends` drawn on (raw, splintered breaks): their geometry and stretches together, their middle by volume. */
function joined(parts: DeadTreePart[], ends: THREE.BufferGeometry[] = []): DeadTreePart {
  if (parts.length === 1 && ends.length === 0) return parts[0];
  const geometry = mergeGeometries([...parts.map((p) => p.geometry), ...ends]);
  if (!geometry) throw new Error('Dead tree piece merge failed: part attributes differ');
  return { geometry, segments: parts.flatMap((p) => p.segments), centre: middle(parts), volume: parts.reduce((sum, p) => sum + p.volume, 0) };
}

/** The middle of parts of a dead tree together, by their volumes. */
function middle(parts: DeadTreePart[]): THREE.Vector3 {
  const volume = parts.reduce((sum, p) => sum + p.volume, 0);
  const centre = new THREE.Vector3();
  for (const p of parts) centre.addScaledVector(p.centre, p.volume / volume);
  return centre;
}
