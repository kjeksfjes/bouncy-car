import * as THREE from 'three';
import { LightningBolt } from './lightningBolt';
import type { NearGlow } from './stormLightning';

/**
 * Lightning striking the ground close by inside a sandstorm (see StormLightning's `near`): a bolt
 * coming down out of the dust `top` m over the ground (min..max), running off sideways by only
 * `wander` of that (min..max: it's seen from close, under the cloud) and jagged finer (split
 * `depth` times), drawn wider than the wall's far bolts (`core`, `glow` px) and fading into the
 * storm's haze with distance (to a third by `seeFar` m), so its top is lost in the brown and its
 * nearer, lower part shows; its foot on the strike, a little under the ground (`sink` m), so the
 * ground's own rise and fall never leaves it hanging. Its forks all die out in the air: seen this
 * close, a second channel to the ground reads as a second bolt striking beside it. Feel values.
 */
const NEAR = { top: [220, 380] as const, wander: [0.04, 0.14] as const, depth: 8, core: 2.5, glow: 24, seeFar: 45, sink: 3 };

/** A random number in [lo, hi). */
function between([lo, hi]: readonly [number, number]): number {
  return lo + Math.random() * (hi - lo);
}

const _ahead = new THREE.Vector3();
const _right = new THREE.Vector3();

/** Makes and lights the bolt for each strike close by (see NEAR). */
export class NearStrike {
  private readonly bolt: LightningBolt;
  private strikeFor = 0;
  /** How high (m over the ground) the latest bolt came down from. */
  top = 0;
  /** The latest bolt's main channel in the world, top to ground. */
  channel: THREE.Vector3[] = [];
  /** Dev: where a strike this frame comes down instead (its height is ignored); cleared each update. */
  aim: THREE.Vector3 | null = null;

  /** @param heightAt the ground's height at (x, z) */
  constructor(
    scene: THREE.Scene,
    private readonly heightAt: (x: number, z: number) => number,
  ) {
    this.bolt = new LightningBolt(scene);
    this.bolt.setWidth(NEAR.core, NEAR.glow);
    this.bolt.setHaze(NEAR.seeFar);
  }

  /**
   * Lights the bolt for the strike now (a new one makes a new bolt, `near.distance` m off the way
   * `camera` looks, turned `near.bearing` to its right; or at `aim`). Gives back where a new one meets the
   * ground, else null.
   */
  update(near: NearGlow, camera: THREE.Camera): THREE.Vector3 | null {
    let hit: THREE.Vector3 | null = null;
    if (near.strike !== this.strikeFor) {
      this.strikeFor = near.strike;
      camera.getWorldDirection(_ahead);
      _ahead.setY(0).normalize();
      _right.set(-_ahead.z, 0, _ahead.x);
      const way = _ahead.clone().multiplyScalar(Math.cos(near.bearing)).addScaledVector(_right, Math.sin(near.bearing));
      const at = this.aim ? this.aim.clone() : camera.position.clone().addScaledVector(way, near.distance);
      at.y = this.heightAt(at.x, at.z);
      // On a plane facing the camera through the strike: across it (to the right) and up.
      const place = (across: number, up: number, out: THREE.Vector3) => out.set(at.x + _right.x * across, at.y + up, at.z + _right.z * across);
      this.top = between(NEAR.top);
      const { end, main } = this.bolt.build(0, this.top, -NEAR.sink, place, { wander: NEAR.wander, toGround: true, depth: NEAR.depth, secondGround: 0 });
      this.channel = main.map(([across, up]) => place(across, up, new THREE.Vector3()));
      hit = place(end[0], 0, new THREE.Vector3());
      hit.y = this.heightAt(hit.x, hit.z);
    }
    this.aim = null;
    this.bolt.setLight(near.amount, near.first);
    return hit;
  }
}
