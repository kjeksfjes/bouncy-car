import * as THREE from 'three';
import type { StandingTree } from './props';

/** Anything drawn as an instance that can sway: a standing tree, a marker pole. */
export type SwayInstance = Pick<StandingTree, 'mesh' | 'index' | 'matrix'>;

/**
 * How a standing tree gives to a knock (see Sways): it leans away (`kick` × the speed the knock
 * would give its trunk, over half its height, in rad/s; at most `max` rad) and springs back
 * upright, `hz` times a second, damped by `damping` (of critical).
 */
export interface SwaySpring {
  kick: number;
  max: number;
  hz: number;
  damping: number;
}

/** A tree leaning from a knock and springing back: its lean toward x and z (rad) and how fast it changes. */
interface Swaying {
  standing: SwayInstance;
  lean: THREE.Vector2;
  rate: THREE.Vector2;
}

const _axis = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _yaw = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();

/** Standing trees and poles (drawn as instances: see SwayInstance) leaning from knocks and springing back upright (see SwaySpring). */
export class Sways {
  private readonly swaying = new Map<number, Swaying>();

  /** @param stillStanding the tree standing by trunk collider `key` now, if its chunk is still loaded and it hasn't broken */
  constructor(
    private readonly spring: SwaySpring,
    private readonly stillStanding: (key: number) => SwayInstance | undefined,
  ) {}

  /** A knock on `standing` (its trunk collider `key`, `height` m tall) toward `dir`, closing on it at `speed` m/s: it gives. */
  give(key: number, standing: SwayInstance, dir: THREE.Vector3, speed: number, height: number): void {
    const kick = (this.spring.kick * speed) / (height / 2);
    let sw = this.swaying.get(key);
    if (!sw) this.swaying.set(key, (sw = { standing, lean: new THREE.Vector2(), rate: new THREE.Vector2() }));
    // Pressed on, it leans no faster than the push gives it (a car leaning on it doesn't wind it up).
    const along = sw.rate.x * dir.x + sw.rate.y * dir.z;
    if (along < kick) sw.rate.add(new THREE.Vector2(dir.x, dir.z).multiplyScalar(kick - Math.max(0, along)));
  }

  /** Leans the knocked trees and springs them back. */
  update(dt: number): void {
    const S = this.spring;
    const w = 2 * Math.PI * S.hz;
    for (const [key, sw] of this.swaying) {
      // Its chunk went (or it broke): forget it.
      if (this.stillStanding(key) !== sw.standing) {
        this.swaying.delete(key);
        continue;
      }
      // A damped spring, stepped semi-implicitly.
      sw.rate.addScaledVector(sw.lean, -w * w * dt).multiplyScalar(Math.max(0, 1 - 2 * S.damping * w * dt));
      sw.lean.addScaledVector(sw.rate, dt);
      if (sw.lean.length() > S.max) sw.lean.setLength(S.max);
      const settled = sw.lean.lengthSq() < 1e-6 && sw.rate.lengthSq() < 1e-6;
      if (settled) sw.lean.set(0, 0);
      pose(sw.standing, sw.lean);
      if (settled) this.swaying.delete(key);
    }
  }
}

/** Draws `standing` leaning by `lean` (rad toward x and z), pivoting at its foot. */
function pose(standing: SwayInstance, lean: THREE.Vector2): void {
  standing.matrix.decompose(_p, _yaw, _s);
  const angle = lean.length();
  if (angle > 1e-6) {
    // Its top toward the lean: about the level axis across it.
    _axis.set(lean.y, 0, -lean.x).normalize();
    _q.setFromAxisAngle(_axis, angle).multiply(_yaw);
  } else _q.copy(_yaw);
  standing.mesh.setMatrixAt(standing.index, _m.compose(_p, _q, _s));
  standing.mesh.instanceMatrix.needsUpdate = true;
}
