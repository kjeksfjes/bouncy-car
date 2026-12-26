import * as THREE from 'three';
import type { TerrainField } from '../world/terrainField';
import { sightLift } from './sightLine';

/** The crash camera's shot (see CrashCamera). Feel values. */
const SHOT = {
  /** How far out to the side of the crash it stands (m), and how far ahead along the car's way (m). */
  side: 8,
  ahead: 4,
  /** Its height above the snow (m): low, looking up at the wreck a little. */
  height: 1.2,
  /**
   * The car tumbling on more than `recut` m (across the ground) from where the shot stands round: a
   * cut to a new one, by where the car is, as far again ahead as it goes in `lead` s (game time) at
   * the speed it's going, so it tumbles on toward the camera.
   */
  recut: 30,
  lead: 0.6,
  /** How fast it circles the crash (rad/s, real time): enough that the shot isn't a still. */
  drift: 0.12,
  /** How quickly its aim catches up with the car (1/s): it pans after it, a beat behind. */
  aim: 6,
  /**
   * The field of view at its own distance from the crash (deg): it narrows as the car flies off,
   * so the car stays about the same size, between `minFov` and `maxFov`.
   */
  fov: 42,
  minFov: 18,
  maxFov: 55,
};

/** The sight line to the car, kept clear of the snow (see sightLift): crests and banks lift the camera. */
const SIGHT = { margin: 0.5, step: 1.5, maxSamples: 16, skipNear: 2 };

const _aim = new THREE.Vector3();
const _way = new THREE.Vector3();

/**
 * The crash camera (see Game's crash cam): at a big crash it cuts to a shot from beside where it
 * happened, low and a little ahead, on one side or the other at random, and watches the car tumble
 * there, circling slowly round the crash and panning after the car a beat behind; a car tumbling
 * far on gets a new shot, further along (see SHOT.recut).
 */
export class CrashCamera {
  /** Where the crash happened, which it stands by and circles. */
  private readonly centre = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  /** Its place round the centre: the angle (rad, about the vertical) and distance (m). */
  private angle = 0;
  private distance = 0;
  /** The field of view before the shot, given back when it ends. */
  private fovBefore = 0;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly field: TerrainField,
  ) {}

  /** Cuts to the shot of a crash at `at`, the car going along `velocity` (its nose `forward` if it's near still). */
  begin(at: THREE.Vector3, velocity: THREE.Vector3, forward: THREE.Vector3): void {
    this.fovBefore = this.camera.fov;
    this.place(at, velocity, forward, 0);
  }

  /**
   * Stands the shot round `at`: out to the side and a little ahead (and `lead` s of the car's speed
   * further), on one side or the other at random, so the car comes toward the camera as it tumbles on.
   */
  private place(at: THREE.Vector3, velocity: THREE.Vector3, forward: THREE.Vector3, lead: number): void {
    _way.copy(velocity).setY(0);
    const ahead = SHOT.ahead + _way.length() * lead;
    if (_way.lengthSq() < 1) _way.copy(forward).setY(0);
    _way.normalize();
    const side = Math.random() < 0.5 ? 1 : -1;
    const x = _way.x * ahead - _way.z * SHOT.side * side;
    const z = _way.z * ahead + _way.x * SHOT.side * side;
    this.centre.copy(at);
    this.angle = Math.atan2(x, z);
    this.distance = Math.hypot(x, z);
    this.look.copy(at);
  }

  /** Gives the field of view back as it was before the shot. */
  end(): void {
    this.camera.fov = this.fovBefore;
    this.camera.updateProjectionMatrix();
  }

  /** `dt` real time (s), `car` the car's place and `velocity` its. */
  update(dt: number, car: THREE.Vector3, velocity: THREE.Vector3): void {
    if (Math.hypot(car.x - this.centre.x, car.z - this.centre.z) > SHOT.recut) this.place(car, velocity, velocity, SHOT.lead);
    this.angle += SHOT.drift * dt;
    const pos = this.camera.position;
    pos.set(this.centre.x + Math.sin(this.angle) * this.distance, 0, this.centre.z + Math.cos(this.angle) * this.distance);
    pos.y = this.field.heightUnder(pos.setY(car.y)) + SHOT.height;
    _aim.copy(car);
    pos.y += sightLift(this.field, pos, _aim, SIGHT);
    this.look.lerp(_aim, 1 - Math.exp(-SHOT.aim * dt));
    this.camera.lookAt(this.look);
    const far = Math.max(1, pos.distanceTo(car));
    this.camera.fov = THREE.MathUtils.clamp((SHOT.fov * this.distance) / far, SHOT.minFov, SHOT.maxFov);
    this.camera.updateProjectionMatrix();
  }
}
