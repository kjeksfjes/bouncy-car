import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PHYSICS_STEP } from '../constants';
import type { Car } from '../vehicle/car';
import type { PropScatter } from './props';
import { isYoung, TREE_CELL, treeKey, YOUNG, type Species, type Tree, type TreeLayout } from './trees';
import type { TreeSway } from './treeSway';

/**
 * Living trees bending over under the cars (bc-030.1), by degrees from the youngest to the oldest;
 * nothing breaks them.
 *
 * A young tree (see isYoung) has no trunk to hit (see PropScatter.populate). A grown one up to
 * scale `give.at` (by species: only smaller spruces give) stands till a car closes on it at its giving speed or faster: `give.speed` m/s at
 * `at`, as ((scale − YOUNG.upTo) / (at − upTo))^`give.power`, so from nothing just past the young
 * ones, harder and harder, to a very hard hit for the biggest that give; a bigger one never gives.
 * Then it gives way as a dead tree snaps (see
 * DeadTreeBreaks): the physics step stopped the car at its trunk, and giving way takes `give.hold`
 * × its giving speed off the car (felt as that share of the hit: a dent by degrees), the rest
 * given back; its trunk is gone till it's back up and no car is within `give.clear` m of it.
 *
 * A car's lower body coming through one of its sides over a bending tree's trunk tips the tree
 * over at its foot, the way that side goes: just as far as keeps its trunk under that side's lower
 * edge, till it lies along the ground, its crown `lift` rad up off it. Let go, it swings back up
 * (see TreeSway.bend). The car then runs over its green, squeezing it (see SWAY.squeeze).
 *
 * It holds the car back, the older the harder: up to `force` N at scale `forceAt`, as
 * (scale / forceAt)^`growth`, so a sapling hardly at all and a tree of `forceAt` about as hard as
 * the engine pushes (16 kN: engine.force in carConfig), stopping a slow car. It pushes back the more it's bent, hardest `peak` of the way over; lying under the
 * car it only drags, at `flatShare` of that, and no more than stops the car. On top, as much again
 * as the car closes on it at up to `closing` m/s: a fast hit has to bend it all at once. Feel values.
 */
const BEND = {
  give: { speed: 35, at: { spruce: 0.8, pine: 0.9, broadleaf: 0.9 } as Record<Species, number>, power: 2, hold: 0.5, clear: 0.3 },
  lift: 0.12,
  force: 20_000,
  forceAt: 0.8,
  growth: 6,
  peak: 0.75,
  flatShare: 0.15,
  closing: 8,
};

/** A tree a car is bending over. */
interface Bent {
  tree: Tree;
  /** The way it tips over (level, unit): the way the side of the car it came through goes, kept till it's let go. */
  dir: THREE.Vector2;
  /** How far over it lies along the ground that way (rad). */
  lie: number;
  /** How far over it's tipped (rad), this physics step. */
  lean: number;
  /** Lying under a car (more than BEND.peak of the way over), this physics step. */
  lying: boolean;
}

/** A grown tree giving way to a car this step, once the cars have read their contacts (see contact). */
interface Giving {
  tree: Tree;
  hitter: RAPIER.RigidBody;
  /** The impulse its trunk gave the hitter (N·s), and what of it giving way took. */
  impulse: number;
  held: number;
  /** From the hitter at the tree (level, unit). */
  dir: THREE.Vector3;
}

/** A car's lower body, level (see pose): its forward (unit), its underside's middle and rise per m forward, and its half length ahead, behind and across its middle (m). */
interface Hull {
  fx: number;
  fz: number;
  belly: THREE.Vector3;
  rise: number;
  front: number;
  rear: number;
  side: number;
}

/** How far each side of a car's lower body has come past a trunk (m; see past). */
interface Past {
  front: number;
  rear: number;
  side: number;
  /** How far to the right of the car's middle the trunk is (m). */
  right: number;
}

const _q = new THREE.Quaternion();
const _forward = new THREE.Vector3();
const _lean = new THREE.Vector2();
const _f = new THREE.Vector3();
const _hull: Hull = { fx: 0, fz: 0, belly: new THREE.Vector3(), rise: 0, front: 0, rear: 0, side: 0 };
const _past: Past = { front: 0, rear: 0, side: 0, right: 0 };

/** Living trees bending over under the cars, holding them back, and grown ones giving way (see BEND). */
export class BendingTrees {
  private readonly bent = new Map<string, Bent>();
  /** Grown trees given way, their trunks gone, by treeKey. */
  private readonly given = new Map<string, Tree>();
  private readonly giving = new Map<string, Giving>();
  /** The cars' velocities before this step, by body handle. */
  private readonly before = new Map<number, RAPIER.Vector>();

  /**
   * @param modelHeight the height of `tree`'s model at scale 1 (m)
   * @param ground the ground's height at (x, z) (m)
   */
  constructor(
    private readonly world: RAPIER.World,
    private readonly trees: TreeLayout,
    private readonly props: PropScatter,
    private readonly sway: TreeSway,
    private readonly modelHeight: (tree: Tree) => number,
    private readonly ground: (x: number, z: number) => number,
  ) {}

  /** Before a physics step of `dt` s: each car tips over the bending trees its lower body comes over, and they hold it back; grown ones given way and left alone stand again. */
  beforeStep(cars: readonly Car[], dt: number): void {
    this.before.clear();
    for (const car of cars) this.before.set(car.body.handle, car.body.linvel());
    for (const b of this.bent.values()) {
      b.lean = 0;
      b.lying = false;
    }
    for (const car of cars) this.push(car, dt);
    for (const [key, b] of this.bent) if (b.lean === 0) this.bent.delete(key);
    for (const [key, t] of this.given) {
      const trunk = this.props.grown.get(key);
      // Its chunk gone: so is what it gave.
      if (!trunk) {
        this.given.delete(key);
        continue;
      }
      if (this.bent.has(key) || cars.some((car) => this.near(car, t))) {
        // Its chunk rebuilt meanwhile: a new trunk, to keep out of the way too.
        if (trunk.isEnabled()) trunk.setEnabled(false);
        continue;
      }
      trunk.setEnabled(true);
      this.given.delete(key);
    }
  }

  /**
   * A contact force event this step (see DeadTreeBreaks.contact): a car hitting a grown tree at its
   * giving speed or faster gives it way. Returns the force the car feels of it.
   */
  contact(event: RAPIER.TempContactForceEvent, force: number): number {
    const h1 = event.collider1();
    const h2 = event.collider2();
    const grown = this.props.grownTrees;
    const own = grown.has(h1) ? h1 : grown.has(h2) ? h2 : undefined;
    if (own === undefined) return force;
    const t = grown.get(own)!;
    const hitter = this.world.getCollider(own === h1 ? h2 : h1)?.parent();
    const before = hitter && this.before.get(hitter.handle);
    if (!hitter || !before) return force;

    const at = hitter.translation();
    _f.set(t.x - at.x, 0, t.z - at.z);
    if (_f.lengthSq() < 1e-9) return force;
    const dir = _f.normalize();
    const closing = before.x * dir.x + before.z * dir.z;
    const gives = givingSpeed(t);
    if (closing < gives) return force;
    const m = hitter.mass();
    const impulse = Math.min(force * PHYSICS_STEP, m * closing * 1.2);
    if (impulse <= 0) return force;
    const key = treeKey(t);
    const prev = this.giving.get(key);
    if (prev && prev.impulse >= impulse) return force * (prev.held / prev.impulse);
    const held = Math.min(impulse, m * BEND.give.hold * gives);
    this.giving.set(key, { tree: t, hitter, impulse, held, dir: dir.clone() });
    return force * (held / impulse);
  }

  /** After a physics step, once the cars have read their contacts: the grown trees hit hard enough give way, handing back what of the hit giving way didn't take. */
  afterStep(): void {
    for (const [key, g] of this.giving) {
      g.hitter.applyImpulse(_f.copy(g.dir).multiplyScalar(g.impulse - g.held), true);
      this.props.grown.get(key)?.setEnabled(false);
      this.given.set(key, g.tree);
    }
    this.giving.clear();
  }

  /** Each frame: hands the trees bent over to the sway, to draw (call before TreeSway.update). */
  update(): void {
    for (const b of this.bent.values()) this.sway.bend(b.tree, _lean.copy(b.dir).multiplyScalar(b.lean), b.lying);
  }

  /** `car` tips over the bending trees its lower body comes over, and they hold it back. */
  private push(car: Car, dt: number): void {
    const H = this.pose(car);
    if (!H) return;
    const body = car.body;
    const p = body.translation();
    const v = body.linvel();
    const reach = Math.max(H.front, H.rear) + H.side + 0.5;
    for (let cz = Math.floor((p.z - reach) / TREE_CELL); cz <= Math.floor((p.z + reach) / TREE_CELL); cz++) {
      for (let cx = Math.floor((p.x - reach) / TREE_CELL); cx <= Math.floor((p.x + reach) / TREE_CELL); cx++) {
        const t = this.trees.inCell(cx, cz);
        if (!t) continue;
        const key = treeKey(t);
        if (!isYoung(t) && !this.given.has(key)) continue;
        const P = this.past(H, p, t, 0);
        if (P.front <= 0 || P.rear <= 0 || P.side <= 0) continue;
        // The underside's height over its foot; over its top (a jump), it's not touched.
        const under = H.belly.y + ((t.x - H.belly.x) * H.fx + (t.z - H.belly.z) * H.fz) * H.rise - t.y;
        if (under > this.modelHeight(t) * t.scale) continue;

        let b = this.bent.get(key);
        if (!b) {
          // It came in through the side that's come least far past it, and tips over the way that side goes.
          const least = Math.min(P.front, P.rear, P.side);
          const dir =
            least === P.front
              ? new THREE.Vector2(H.fx, H.fz)
              : least === P.rear
                ? new THREE.Vector2(-H.fx, -H.fz)
                : new THREE.Vector2(-H.fz, H.fx).multiplyScalar(Math.sign(P.right) || 1);
          b = { tree: t, dir, lie: this.lieOf(t, dir), lean: 0, lying: false };
          this.bent.set(key, b);
        }
        // Tipped just far enough that its trunk passes under that side's lower edge.
        const ahead = b.dir.x * H.fx + b.dir.y * H.fz;
        const past = ahead > 0.7 ? P.front : ahead < -0.7 ? P.rear : P.side;
        const lean = Math.min(b.lie, Math.atan2(past, Math.max(0.05, under)));
        b.lean = Math.max(b.lean, lean);

        // Holding the car back (see BEND), level, the way it tips.
        const u = lean / b.lie;
        const closing = v.x * b.dir.x + v.z * b.dir.y;
        const lying = u > BEND.peak;
        b.lying ||= lying;
        if (lying && closing <= 0) continue;
        const share = lying ? THREE.MathUtils.lerp(1, BEND.flatShare, (u - BEND.peak) / (1 - BEND.peak)) : u / BEND.peak;
        const force = BEND.force * (t.scale / BEND.forceAt) ** BEND.growth * share * (1 + THREE.MathUtils.clamp(closing / BEND.closing, 0, 1));
        let impulse = force * dt;
        if (lying) impulse = Math.min(impulse, body.mass() * closing);
        body.applyImpulse({ x: -b.dir.x * impulse, y: 0, z: -b.dir.y * impulse }, true);
      }
    }
  }

  /** Whether `car`'s lower body is within BEND.give.clear m of `t`'s trunk. */
  private near(car: Car, t: Tree): boolean {
    const H = this.pose(car);
    if (!H) return Math.hypot(car.position.x - t.x, car.position.z - t.z) < 3;
    const P = this.past(H, car.body.translation(), t, BEND.give.clear);
    return P.front > 0 && P.rear > 0 && P.side > 0;
  }

  /** `car`'s lower body, level (see Hull), or null on its side or end. Shared: read it before asking again. */
  private pose(car: Car): Hull | null {
    const r = car.body.rotation();
    const { center, half } = car.lowerHull;
    _q.set(r.x, r.y, r.z, r.w);
    _forward.set(0, 0, -1).applyQuaternion(_q);
    const level = Math.hypot(_forward.x, _forward.z);
    if (level < 0.5) return null;
    const H = _hull;
    H.fx = _forward.x / level;
    H.fz = _forward.z / level;
    H.belly.set(center.x, center.y - half.y, center.z).applyQuaternion(_q).add(car.body.translation());
    H.rise = _forward.y / level;
    H.front = half.z - center.z;
    H.rear = half.z + center.z;
    H.side = half.x;
    return H;
  }

  /** How far each side of the lower body `H` of a car at `p` has come past `t`'s trunk, made `margin` m thicker (see Past). Shared. */
  private past(H: Hull, p: RAPIER.Vector, t: Tree, margin: number): Past {
    const ahead = (t.x - p.x) * H.fx + (t.z - p.z) * H.fz;
    const P = _past;
    P.right = -(t.x - p.x) * H.fz + (t.z - p.z) * H.fx;
    P.front = H.front + t.radius + margin - ahead;
    P.rear = H.rear + t.radius + margin + ahead;
    P.side = H.side + t.radius + margin - Math.abs(P.right);
    return P;
  }

  /** How far over `t` lies along the ground tipped `dir` (rad): a quarter turn, more down a slope, less up one, its crown up off it (see BEND.lift). */
  private lieOf(t: Tree, dir: THREE.Vector2): number {
    const run = 2;
    const drop = t.y - this.ground(t.x + dir.x * run, t.z + dir.y * run);
    return Math.PI / 2 + Math.atan2(drop, run) - BEND.lift;
  }
}

/** How fast a car must close on grown tree `t` for it to give way (m/s; see BEND.give): Infinity, never. */
function givingSpeed(t: Tree): number {
  const G = BEND.give;
  const at = G.at[t.species as Species];
  if (t.scale > at) return Infinity;
  return G.speed * (Math.max(0, t.scale - YOUNG.upTo) / (at - YOUNG.upTo)) ** G.power;
}
