import * as THREE from 'three';
import { GRAVITY } from '../constants';

/** The car's acceleration is smoothed over this long (s), or each physics step's jolt would show on its own. */
const SMOOTHING = 0.05;

const _acc = new THREE.Vector3();
const _inverse = new THREE.Quaternion();

/**
 * What loose things in the car feel: gravity, less the car's own acceleration (worked out from its
 * velocity), in the car's frame (m/s²). Hanging things and fluids go by it.
 */
export class FeltPull {
  readonly pull = new THREE.Vector3(0, -GRAVITY, 0);
  /** The car's acceleration, smoothed (world, m/s²), and its velocity last frame. */
  private readonly accel = new THREE.Vector3();
  private readonly lastVelocity = new THREE.Vector3();
  private primed = false;

  /** The car has been put somewhere new, at rest. */
  reset(): void {
    this.accel.set(0, 0, 0);
    this.primed = false;
  }

  /** One frame of `dt` s, the car moving at `velocity` (world) and turned by `quaternion`. */
  update(dt: number, velocity: THREE.Vector3, quaternion: THREE.Quaternion): void {
    if (dt <= 0) return;
    if (!this.primed) {
      this.lastVelocity.copy(velocity);
      this.primed = true;
    }
    _acc.subVectors(velocity, this.lastVelocity).divideScalar(dt);
    this.lastVelocity.copy(velocity);
    this.accel.lerp(_acc, 1 - Math.exp(-dt / SMOOTHING));
    this.pull.set(0, -GRAVITY, 0).sub(this.accel).applyQuaternion(_inverse.copy(quaternion).invert());
  }
}
