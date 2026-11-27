import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PHYSICS_STEP } from '../constants';
import type { CactusLanding } from '../audio/cactus';
import { armHalves, breaksClear, CACTUS_PLANS, cactusPieces, lowestArm, type CactusPiece, type PiecePart, type TrunkBreak } from './cactus';
import type { Debris } from './debris';
import type { StandingCactus } from './props';
import type { Terrain } from './terrain';
import type { Tree, TreeLayout } from './trees';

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
 * the height above the stump would. Rooted, it holds until it snaps: breaking it takes `hold` ×
 * its breaking speed off the hitter as something fixed would (see CactusBreaks). A lighter hit makes it give: it leans
 * away (`sway.kick` × the speed the hit would give its trunk, over half its height, in rad/s; at
 * most `sway.max` rad) and springs back upright, `sway.hz` times a second, damped by `sway.damping`
 * (of critical). Feel values.
 *
 * A stump breaks the same way, lower down (no lower than `ground` m, its collider kept a stub,
 * and `stub` m under its break at least), its broken stretch coming off whole. A piece breaks again (see CactusBreaks.rebreak)
 * under a car closing on it as hard as would break it standing (a loose arm by its own
 * thickness), or landing `again.land` × as hard (thrown very hard: a fall alone never does it): a
 * stretch of trunk snaps in two where it was hit (no nearer its ends than `gap` / 2, so the torn
 * edges keep apart: see breaksClear), the arm hit comes off and the others as above, and those
 * whose root is within `again.root` m of the snap besides; an arm on its own snaps at its elbow;
 * its halves stay whole. The part hit takes `again.kick` × more of what the hit gave the whole
 * piece, the rest that much less.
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
  hold: 0.35,
  sway: { kick: 0.5, max: 0.12, hz: 0.9, damping: 0.2 },
  stub: 0.3,
  ground: 0.1,
  again: { land: 1.5, root: 0.2, kick: 0.6 },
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

/**
 * A piece of a broken cactus, loose: its cactus's shape and scale, what it is and where its
 * middle is in the cactus's own frame (scale 1), its body and colliders (by handle, in the order
 * of its shapes: see CactusPiece), how hard a hit closing on it must be to break it (m/s), and its
 * velocity before this step (see beforeStep). Heard as it lands (see SOUND): its trunk's radius
 * (m) and the physics step it was last heard on.
 */
interface LoosePiece {
  shape: number;
  scale: number;
  part: PiecePart;
  centre: THREE.Vector3;
  body: number;
  colliders: number[];
  tough: number;
  before: THREE.Vector3;
  size: number;
  heard: number;
}

/** A cactus or a stump that broke this step, to set in pieces once the cars have read their contacts. */
interface Breaking {
  tree: Tree;
  hitter: RAPIER.RigidBody;
  /** The impulse the fixed cactus gave the hitter (N·s), what of it snapping took (see BREAK.hold), and its way from hitter to cactus (level). */
  impulse: number;
  held: number;
  dir: THREE.Vector3;
  /**
   * Where its trunk breaks (lowest first: the stump's), up to where it ends (a stump: its break
   * before; null for a whole one), which arms come off, and the mass of its trunk above the
   * break (kg), all it breaks into.
   */
  breaks: TrunkBreak[];
  upper: TrunkBreak | null;
  armsOff: boolean[];
  mass: number;
  /** How hard it was hit: × the breaking speed. */
  hard: number;
}

/** A loose piece that breaks again this step (see rebreak): where it was hit (world), on which collider, which way and how hard (× its breaking speed). */
interface Again {
  piece: LoosePiece;
  struck: number;
  at: THREE.Vector3;
  dir: THREE.Vector3;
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
/** How hard a hit closing on a cactus's trunk (or arm) `radius` m thick must be to break it (m/s; see BREAK). */
const toughness = (radius: number) => BREAK.breakSpeed * Math.max(1, Math.sqrt(radius / BREAK.typical));
/** The chance each arm comes off under a hit `hard` × the breaking speed (see BREAK.arms). */
const armChance = (hard: number) => THREE.MathUtils.clamp((hard - BREAK.arms[0]) / (BREAK.arms[1] - BREAK.arms[0]), 0, 1);

/**
 * The desert's cacti giving and breaking when cars hit them (see BREAK). As with boulders (see
 * Boulders), a cactus only learns it was hit after the physics step has treated it as fixed. It
 * held until it snapped, so the hitter (mass m) keeps the impulse H that took (see BREAK.hold), as
 * from something fixed; the rest of the impulse J is shared as in a collision with a free piece of
 * mass M: the hitter gets (J − H) × m / (m + M) back and feels the impact scaled by
 * (H + (J − H) × M / (m + M)) / J. Its pieces are free already: one breaking again just takes the
 * hit as it came.
 */
export class CactusBreaks {
  private readonly pending = new Map<number, Breaking>();
  /** Loose pieces breaking again this step, by body handle. */
  private readonly again = new Map<number, Again>();
  /** The cars' velocities before this step, by body handle (see beforeStep). */
  private readonly before = new Map<number, RAPIER.Vector>();
  private readonly swaying = new Map<number, Swaying>();
  /** Each standing cactus's (or stump's) last knock heard (physics step), by trunk collider handle. */
  private readonly knocked = new Map<number, number>();
  /** The broken cacti's pieces, by collider handle, and each once. */
  private readonly loose = new Map<number, LoosePiece>();
  private readonly pieces = new Set<LoosePiece>();
  private steps = 0;
  /**
   * The pieces are drawn with their own plain material (the trees' thins near the car: see
   * cutSightLine). They cast their shadows from their faces toward the sun: from the faces away
   * from it (three's default), a piece lying on the sand casts from its underside, level with the
   * ground it touches, and the ground right beside it shows lit.
   */
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85, shadowSide: THREE.FrontSide });

  /** @param onBreak called with where a cactus (or a piece) broke, the hit piece's velocity and the trunk's radius */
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
   * Reads a contact-force event: a cactus or stump hit hard enough breaks (queued, see afterStep),
   * a lighter hit makes a cactus give; a piece hit or landing hard enough breaks again. Returns
   * the force the hitter should take as its impact (`force` unless a cactus or stump breaks: then
   * what snapping it took and its share of the rest, see CactusBreaks).
   */
  contact(event: RAPIER.TempContactForceEvent, force: number): number {
    const h1 = event.collider1();
    const h2 = event.collider2();
    const { cacti, stumps } = this.terrain.props;
    const fixed = (h: number) => cacti.has(h) || stumps.has(h);
    const own = fixed(h1) ? h1 : fixed(h2) ? h2 : undefined;
    if (own === undefined) {
      this.loosePiece(event, h1, h2);
      return force;
    }
    // A whole cactus's trunk or one of its arms, whichever was hit; or a stump.
    const cactus = cacti.get(own);
    const t = cactus?.tree ?? stumps.get(own)!;
    const key = cactus?.collider.handle ?? own;
    const struck = this.world.getCollider(own);
    const other = this.world.getCollider(own === h1 ? h2 : h1);
    const hitter = other?.parent();
    if (!other || !hitter || !hitter.isDynamic()) return force;
    const arm = cactus ? cactus.arms.findIndex((stretches) => stretches.some((c) => c.handle === own)) : -1;
    const plan = CACTUS_PLANS[t.shape];
    // A stump's trunk ends at its break.
    const upper = t.cut ?? null;
    const top = upper?.y ?? plan.height;

    // The push's way, level, from the hitter at the cactus.
    const total = event.totalForce();
    const at = hitter.translation();
    _f.set(total.x, 0, total.z);
    _v.set(t.x - at.x, 0, t.z - at.z);
    if (_f.lengthSq() < 1e-9) _f.copy(_v);
    if (_f.dot(_v) < 0) _f.negate();
    if (_f.lengthSq() < 1e-9) return force;
    const dir = _f.normalize();

    // Where it was hit: the contacts' height up the trunk (at scale 1); an arm hit breaks the trunk
    // below its arms. A force with no solver contacts left (rare: the pair parted within the step):
    // the hitter's middle.
    const s = t.scale;
    const hitY = ((this.contactAt(struck, other)?.y ?? at.y) - t.y) / s;
    const cut = upper
      ? THREE.MathUtils.clamp(hitY, BREAK.ground, upper.y - BREAK.stub)
      : THREE.MathUtils.clamp(hitY, BREAK.low, Math.min(lowestArm(t.shape) - 0.25, plan.height - 2 * BREAK.gap));

    // How hard: how fast the hitter was closing on it before the step (the contact force a fixed
    // collider reports runs far above what the hitter's momentum could give: no measure of the hit).
    const before = this.before.get(hitter.handle) ?? hitter.linvel();
    const closing = Math.max(0, before.x * dir.x + before.z * dir.z);
    const tough = toughness(plan.radius * s);
    const hard = closing / tough;
    // A stump too short to break where its torn edges keep apart only takes the knock.
    const breaks = closing < tough ? null : upper ? this.stumpBreak(t, upper, cut, hard, dir) : this.breaks(t, cut, hard, dir);
    if (!breaks) {
      if (cactus) this.give(cactus, dir, closing);
      this.knock(key, t, closing, tough, hitY * s + t.y);
      return force;
    }
    const m = hitter.mass();
    // What the hit carries into it: no more than stopping the hitter, a little bounce besides.
    const impulse = Math.min(force * PHYSICS_STEP, m * closing * 1.2);
    const area = Math.PI * (plan.radius * s) ** 2;
    const prev = this.pending.get(key);
    if (prev && prev.impulse >= impulse) return force * this.felt(prev, m);
    // The arm hit comes off.
    const off = armChance(hard);
    const armsOff = upper ? [] : plan.arms.map((_, k) => k === arm || Math.random() < off);
    // The hit meets the whole stem above the break before it falls apart (its arms left out).
    const mass = BREAK.density * area * (top - breaks[0].y) * s;
    const held = Math.min(impulse, m * BREAK.hold * tough);
    const b: Breaking = { tree: t, hitter, impulse, held, dir: dir.clone(), breaks, upper, armsOff, mass, hard };
    this.pending.set(key, b);
    return force * this.felt(b, m);
  }

  /** How much of breaking `b`'s hit its hitter (mass `m`) feels (see CactusBreaks): what snapping it took, and its share of the rest. */
  private felt(b: Breaking, m: number): number {
    return (b.held + ((b.impulse - b.held) * b.mass) / (m + b.mass)) / b.impulse;
  }

  /** The middle of where colliders `a` and `b` touch (world), or null if they no longer do. */
  private contactAt(a: RAPIER.Collider | null, b: RAPIER.Collider): THREE.Vector3 | null {
    if (!a) return null;
    const sum = new THREE.Vector3();
    let n = 0;
    this.world.contactPair(a, b, (manifold) => {
      for (let k = 0; k < manifold.numSolverContacts(); k++) {
        const point = manifold.solverContactPoint(k);
        if (!point) continue;
        sum.add(_p.set(point.x, point.y, point.z));
        n++;
      }
    });
    return n > 0 ? sum.divideScalar(n) : null;
  }

  /**
   * Where cactus `t`'s trunk breaks, hit `cut` m up (at scale 1) toward `dir` (world, level) by
   * `hard` × the breaking speed (see BREAK): lowest first.
   */
  private breaks(t: { shape: number; yaw: number }, cut: number, hard: number, dir: THREE.Vector3): TrunkBreak[] {
    const B = BREAK;
    const height = CACTUS_PLANS[t.shape].height;
    const breaks: TrunkBreak[] = [{ y: round(cut), slope: this.slope(t.yaw, dir, hard) }];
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

  /** How a break slopes up away from a hit toward `dir` (world) by `hard` × the breaking speed (see BREAK.slant), across a trunk turned by `yaw`. */
  private slope(yaw: number, dir: THREE.Vector3, hard: number): [number, number] {
    // The hit's way in the cactus's own frame (it's turned by its yaw about y), level.
    const c = Math.cos(yaw);
    const sn = Math.sin(yaw);
    const localX = dir.x * c - dir.z * sn;
    const localZ = dir.x * sn + dir.z * c;
    const level = Math.hypot(localX, localZ);
    if (level < 1e-6) return [0, 0];
    const slant = Math.tan(THREE.MathUtils.lerp(BREAK.slant[0], BREAK.slant[1], THREE.MathUtils.clamp(hard - 1, 0, 1))) / level;
    return [round(localX * slant), round(localZ * slant)];
  }

  /**
   * Where stump `t` (broken before at `upper`) breaks, hit `cut` m up toward `dir` by `hard` ×
   * the breaking speed: there if its torn edges keep apart from the old break's (see
   * breaksClear), else level, else level as low as it goes; null if none does.
   */
  private stumpBreak(t: Tree, upper: TrunkBreak, cut: number, hard: number, dir: THREE.Vector3): TrunkBreak[] | null {
    const slope = this.slope(t.yaw, dir, hard);
    for (const b of [{ y: round(cut), slope }, { y: round(cut), slope: [0, 0] as const }, { y: BREAK.ground, slope: [0, 0] as const }]) {
      if (breaksClear(t.shape, b, upper)) return [b];
    }
    return null;
  }

  /** Notes how fast `bodies` (the cars) and the loose pieces move before a step, to tell how hard they hit. */
  beforeStep(bodies: readonly RAPIER.RigidBody[]): void {
    this.before.clear();
    for (const body of bodies) this.before.set(body.handle, body.linvel());
    for (const p of this.pieces) {
      const body = this.world.getRigidBody(p.body);
      // Cleared away (see Debris).
      if (!body) {
        this.forget(p);
        continue;
      }
      const v = body.linvel();
      p.before.set(v.x, v.y, v.z);
    }
    this.steps++;
  }

  private forget(p: LoosePiece): void {
    this.pieces.delete(p);
    for (const h of p.colliders) this.loose.delete(h);
  }

  /**
   * A knock on a standing cactus or a stump `t` (its trunk collider `key`) closing at `closing`
   * m/s (it breaks at `tough`: a stump too short to break is knocked no louder), `y` m up the
   * world: heard unless it was just heard.
   */
  private knock(key: number, t: Tree, closing: number, tough: number, y: number): void {
    if (closing < SOUND.knock) return;
    const last = this.knocked.get(key);
    if (last !== undefined && (this.steps - last) * PHYSICS_STEP < SOUND.knockGap) return;
    this.knocked.set(key, this.steps);
    if (this.knocked.size > 64) for (const [h, step] of this.knocked) if ((this.steps - step) * PHYSICS_STEP > SOUND.knockGap) this.knocked.delete(h);
    const k = Math.min(1, (closing - SOUND.knock) / (tough - SOUND.knock));
    this.sounds.cactusKnock(new THREE.Vector3(t.x, y, t.z), k, CACTUS_PLANS[t.shape].radius * t.scale);
  }

  /**
   * A contact with a loose piece (if either collider is one): a car hitting it, or it landing,
   * hard enough breaks it again (see BREAK, queued for afterStep); a landing is heard (see listen).
   */
  private loosePiece(event: RAPIER.TempContactForceEvent, h1: number, h2: number): void {
    const a = this.loose.get(h1);
    const b = this.loose.get(h2);
    if (!a && !b) return;
    this.listen(h1, h2);
    // Two pieces knocking together don't break.
    if (a && b) return;
    const piece = (a ?? b)!;
    const own = a ? h1 : h2;
    const other = this.world.getCollider(a ? h2 : h1);
    const hitter = other?.parent();
    const body = this.world.getRigidBody(piece.body);
    if (!other || !hitter || !body) return;
    const at = this.contactAt(this.world.getCollider(own), other);
    const centre = body.translation();
    const car = this.before.get(hitter.handle);
    if (car) {
      // How fast the car closed on it before the step, along the push: from the car at the piece.
      const total = event.totalForce();
      const from = hitter.translation();
      const dir = new THREE.Vector3(total.x, total.y, total.z);
      _v.set(centre.x - from.x, centre.y - from.y, centre.z - from.z);
      if (dir.lengthSq() < 1e-9) dir.copy(_v);
      if (dir.dot(_v) < 0) dir.negate();
      if (dir.lengthSq() < 1e-9) return;
      dir.normalize();
      const closing = (car.x - piece.before.x) * dir.x + (car.y - piece.before.y) * dir.y + (car.z - piece.before.z) * dir.z;
      if (closing >= piece.tough) this.queue(piece, own, at ?? new THREE.Vector3(centre.x, centre.y, centre.z), dir, closing / piece.tough);
      return;
    }
    if (hitter.isDynamic()) return;
    // Landing: how much it was stopped this step.
    const v = body.linvel();
    const dir = new THREE.Vector3(v.x, v.y, v.z).sub(piece.before);
    const stopped = dir.length();
    const tough = piece.tough * BREAK.again.land;
    if (stopped >= tough) this.queue(piece, own, at ?? new THREE.Vector3(centre.x, centre.y, centre.z), dir.normalize(), stopped / tough);
  }

  /** Breaks `piece` again after this step (see rebreak), keeping the hardest hit if it's hit more than once. */
  private queue(piece: LoosePiece, struck: number, at: THREE.Vector3, dir: THREE.Vector3, hard: number): void {
    const prev = this.again.get(piece.body);
    if (!prev || prev.hard < hard) this.again.set(piece.body, { piece, struck, at, dir, hard });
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
    const onCactus = (a && b) || this.terrain.props.cacti.has(otherHandle) || this.terrain.props.stumps.has(otherHandle);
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

  /** Sets this step's broken cacti and pieces in pieces. Call after the cars' afterStep (they read the fixed colliders' contacts). */
  afterStep(): void {
    for (const b of this.pending.values()) this.shatter(b);
    // Only now, with all of them out: rebuilding a chunk takes the colliders of the cacti still standing in it.
    for (const b of this.pending.values()) this.terrain.rebuildAt(b.tree.x, b.tree.z);
    this.pending.clear();
    for (const a of this.again.values()) this.rebreak(a);
    this.again.clear();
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

  /** Breaks a cactus or a stump: it falls for good to a (lower) stump (see TreeLayout.fell) and its pieces topple away from the hit. */
  private shatter(b: Breaking): void {
    const t = b.tree;
    const s = t.scale;
    const plan = CACTUS_PLANS[t.shape];
    this.trees.fell(t, b.breaks[0]);
    const m = b.hitter.mass();
    // What snapping it took stays with the hitter; the rest is shared as with a free piece.
    const free = b.impulse - b.held;
    const hit = _v.copy(b.dir).multiplyScalar(free / (m + b.mass)).clone();
    // The hitter bounced off as if from something fixed: give back what a free piece wouldn't have taken.
    b.hitter.applyImpulse(_f.copy(b.dir).multiplyScalar((free * m) / (m + b.mass)), true);

    const yaw = new THREE.Quaternion().setFromAxisAngle(UP, t.yaw);
    const foot = new THREE.Vector3(t.x, t.y, t.z);
    const cut = b.breaks[0].y;
    const pivot = foot.clone().add(new THREE.Vector3(0, cut * s, 0));
    const above = ((b.upper?.y ?? plan.height) - cut) * s;
    // Toppling away from the hit, about the level axis across it.
    const spin = new THREE.Vector3().crossVectors(UP, b.dir).multiplyScalar((BREAK.topple * hit.length()) / Math.max(0.5, above / 2));
    // A stump has no arms left.
    const pieces = cactusPieces(t.shape, b.breaks, b.armsOff, b.upper, b.upper ? [] : undefined);
    pieces.forEach((piece, i) => {
      const centre = piece.centre.clone().multiplyScalar(s).applyQuaternion(yaw).add(foot);
      // The hit piece takes the hit; the rest go with it, turning about the stump's top as one.
      const velocity = (i === 0 ? hit.clone() : hit.clone().multiplyScalar(0.4)).add(new THREE.Vector3().crossVectors(spin, centre.clone().sub(pivot)));
      this.spawn(piece, t.shape, s, centre, yaw, velocity, spin, plan.radius * s);
    });
    this.onBreak(pivot, hit, plan.radius * s);
    this.sounds.cactusBreak(pivot, Math.min(1, b.hard - 1), plan.radius * s);
  }

  /** Breaks loose piece `a.piece` again where it was hit (see BREAK): its parts go on as it was going, the one hit taking the hit. */
  private rebreak(a: Again): void {
    const p = a.piece;
    const body = this.world.getRigidBody(p.body);
    if (!body) return;
    const r = body.rotation();
    const turn = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    const back = turn.clone().invert();
    const t = body.translation();
    const middle = new THREE.Vector3(t.x, t.y, t.z);
    // The hit in the cactus's own frame, at scale 1.
    const hit = a.at.clone().sub(middle).applyQuaternion(back).divideScalar(p.scale).add(p.centre);
    const pieces = this.split(p, hit, a.dir.clone().applyQuaternion(back), a.hard, a.struck);
    if (!pieces) return;

    const v = body.linvel();
    const w = body.angvel();
    const linvel = new THREE.Vector3(v.x, v.y, v.z);
    const angvel = new THREE.Vector3(w.x, w.y, w.z);
    // What the hit gave the whole piece this step.
    const gave = linvel.clone().sub(p.before);
    this.forget(p);
    this.debris.remove(body);
    let struck = 0;
    pieces.forEach((piece, i) => {
      if (piece.centre.distanceTo(hit) < pieces[struck].centre.distanceTo(hit)) struck = i;
    });
    pieces.forEach((piece, i) => {
      const offset = piece.centre.clone().sub(p.centre).multiplyScalar(p.scale).applyQuaternion(turn);
      const velocity = linvel
        .clone()
        .add(new THREE.Vector3().crossVectors(angvel, offset))
        .addScaledVector(gave, i === struck ? BREAK.again.kick : -BREAK.again.kick);
      this.spawn(piece, p.shape, p.scale, middle.clone().add(offset), turn, velocity, angvel, p.size);
    });
    this.onBreak(a.at, gave, p.size);
    this.sounds.cactusBreak(a.at, Math.min(1, a.hard - 1), p.size);
  }

  /**
   * The pieces loose piece `p` breaks into, hit at `hit` (its cactus's own frame, scale 1) toward
   * `dir` (the same frame) by `hard` × its breaking speed, on collider `struck`; null if it holds.
   */
  private split(p: LoosePiece, hit: THREE.Vector3, dir: THREE.Vector3, hard: number, struck: number): CactusPiece[] | null {
    const part = p.part;
    if (part.kind === 'half') return null;
    if (part.kind === 'arm') return armHalves(p.shape, part.arm);
    const plan = CACTUS_PLANS[p.shape];
    // Its trunk's collider comes first, then its arms' (see CactusPiece).
    const index = p.colliders.indexOf(struck);
    const arm = index >= 1 ? part.arms[index - 1] : -1;
    const breaks: TrunkBreak[] = [part.lower];
    const snap = arm < 0 ? this.snap(p.shape, part.lower, part.upper, hit.y, dir, hard) : null;
    if (snap) breaks.push(snap);
    const off = armChance(hard);
    const armsOff = plan.arms.map(
      (a, k) => part.arms.includes(k) && (k === arm || (snap !== null && Math.abs(a.at - snap.y) < a.radius + BREAK.again.root) || Math.random() < off),
    );
    if (!snap && !armsOff.some(Boolean)) return null;
    return cactusPieces(p.shape, breaks, armsOff, part.upper, part.arms);
  }

  /**
   * Where a stretch of cactus shape `i`'s trunk from `lower` to `upper` (null: its top) snaps, hit
   * `y` m up toward `dir` (its own frame) by `hard` × its breaking speed: there, sloping up away
   * from the hit (see BREAK.slant), or level, or level halfway, whichever first keeps its torn
   * edges apart from the ends' (see breaksClear); null if none does (it's too short).
   */
  private snap(i: number, lower: TrunkBreak, upper: TrunkBreak | null, y: number, dir: THREE.Vector3, hard: number): TrunkBreak | null {
    const top = upper?.y ?? CACTUS_PLANS[i].height;
    const margin = BREAK.gap / 2;
    if (top - lower.y < 2 * margin) return null;
    const at = round(THREE.MathUtils.clamp(y, lower.y + margin, top - margin));
    const slope = this.slope(0, dir, hard);
    const middle = round((lower.y + top) / 2);
    for (const b of [{ y: at, slope }, { y: at, slope: [0, 0] as const }, { y: middle, slope: [0, 0] as const }]) {
      if (breaksClear(i, lower, b) && breaksClear(i, b, upper)) return b;
    }
    return null;
  }

  /**
   * Sets `piece` of cactus shape `shape` (scaled by `scale`, its trunk `size` m in radius) loose
   * with its middle at `centre`, turned by `turn` from its cactus's own frame.
   */
  private spawn(
    piece: CactusPiece,
    shape: number,
    scale: number,
    centre: THREE.Vector3,
    turn: THREE.Quaternion,
    velocity: THREE.Vector3,
    spin: THREE.Vector3,
    size: number,
  ): void {
    const c = piece.centre.clone().multiplyScalar(scale);
    const geometry = piece.geometry.clone().scale(scale, scale, scale).translate(-c.x, -c.y, -c.z);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.position.copy(centre);
    mesh.quaternion.copy(turn);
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
    const plan = CACTUS_PLANS[shape];
    const part = piece.part;
    const loose: LoosePiece = {
      shape,
      scale,
      part,
      centre: piece.centre,
      body: body.handle,
      colliders: [],
      // An arm's halves stay whole.
      tough: part.kind === 'half' ? Infinity : toughness((part.kind === 'arm' ? plan.arms[part.arm].radius : plan.radius) * scale),
      before: velocity.clone(),
      size,
      heard: this.steps,
    };
    // It reports its strikes (see loosePiece) from a force a little under its whole weight's worth of a hit.
    const threshold = (body.mass() * SOUND.land) / PHYSICS_STEP;
    for (let i = 0; i < body.numColliders(); i++) {
      const collider = body.collider(i);
      collider.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
      collider.setContactForceEventThreshold(threshold);
      loose.colliders.push(collider.handle);
      this.loose.set(collider.handle, loose);
    }
    this.pieces.add(loose);
  }
}
