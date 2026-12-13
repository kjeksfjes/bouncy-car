import * as THREE from 'three';
import type { TerrainField } from '../world/terrainField';
import { smokeWind } from './smoke';
import { Sparks } from './sparks';

/**
 * Stray sparks on a sandstorm's wind, as if the air itself were charged, or blown from lightning
 * somewhere out of sight (see StormSparks). Feel values.
 *
 * - Only inside the storm: from when its haze is past `inside[0]`, coming as often as they get
 *   once past `inside[1]` (as its lightning does, see StormLightning).
 * - A group comes by on average every `every` s deep inside (less often nearer the edge), at
 *   random like raindrops: sometimes two close together, sometimes a long lull, never sooner than
 *   `gap` s after the last. Never more than `most` sparks at once.
 * - A group is `group` sparks (min..max, a single one the likeliest, the most the rarest), loosely
 *   bunched: each up to `spread` m (min..max, picked per group) from the group's middle, half that
 *   up and down.
 * - The group's middle is meant to pass `up` m over the ground (min..max, any height, though low
 *   ones come oftener: about half pass under `half` m), up to `aside` m to either side and `ahead`
 *   m in front of the camera (min..max), further by `climb` m per m up, so the high ones are still
 *   in view up there; the sparks appear upwind of that, as far as the wind carries them in `lead`
 *   s (min..max), fading in over `fadeIn` s, and each glows `life` s (min..max).
 * - Ridden on the wind as the bolt's sparks are (`drag`, `swirl`, `flutter`, `flutterRate`, `rise`:
 *   see SparkAir), cooling through `heat`, flickering by `flicker`, `scale` × as wide as a scrape's
 *   sparks, seen through the haze as if `seeThrough` × as far.
 */
const STRAY = {
  inside: [0.6, 0.9] as const,
  every: 5,
  gap: 1.5,
  group: [1, 5] as const,
  spread: [0.5, 4] as const,
  most: 8,
  ahead: [6, 35] as const,
  aside: 14,
  up: [0.8, 25] as const,
  half: 7,
  climb: 1,
  lead: [1.5, 3] as const,
  fadeIn: 0.6,
  life: [4, 7] as const,
  drag: [1.2, 2.5] as const,
  swirl: 2,
  flutter: 2.5,
  flutterRate: [0.25, 0.7] as const,
  rise: [0.3, -0.3] as const,
  heat: [0.1, 0.65] as const,
  flicker: 0.35,
  scale: 3,
  seeThrough: 0.35,
};

/** A random number in [lo, hi). */
function between([lo, hi]: readonly [number, number]): number {
  return lo + Math.random() * (hi - lo);
}

/** Seconds until the next group: at least `gap`, then at random, `every` on average (see STRAY). */
function nextWait(): number {
  return STRAY.gap - Math.log(1 - Math.random()) * (STRAY.every - STRAY.gap);
}

/** How many in a group: `group` min..max, fewer the likelier (see STRAY). */
function groupSize(): number {
  const [lo, hi] = STRAY.group;
  const r = Math.random();
  return lo + Math.floor(r * r * (hi - lo + 1));
}

/**
 * How high a group passes (m over the ground): anywhere in `up`, half of them under `half` (see
 * STRAY): r^k of the way up, where 0.5^k is `half`'s share of the way.
 */
function height(): number {
  const [lo, hi] = STRAY.up;
  const k = Math.log((STRAY.half - lo) / (hi - lo)) / Math.log(0.5);
  return lo + (hi - lo) * Math.random() ** k;
}

const _ahead = new THREE.Vector3();
const _middle = new THREE.Vector3();
const _at = new THREE.Vector3();
const _v = new THREE.Vector3();

/** A few sparks now and then on a sandstorm's wind, drifting through the view (see STRAY). */
export class StormSparks {
  private readonly sparks: Sparks;
  /** Seconds until the next ones come (deep inside the storm). */
  private wait = nextWait();

  constructor(
    scene: THREE.Scene,
    private readonly field: TerrainField,
  ) {
    const S = STRAY;
    this.sparks = new Sparks(scene, field, 16, {
      scale: S.scale,
      seeThrough: S.seeThrough,
      heat: S.heat,
      flicker: S.flicker,
      fadeIn: S.fadeIn,
      air: { wind: smokeWind, drag: S.drag, swirl: S.swirl, rise: S.rise, flutter: S.flutter, flutterRate: S.flutterRate },
    });
  }

  /**
   * @param haze how thick a sandstorm's dust is around the camera (0 none, see Sandstorm.haze)
   * @param halfHeight half the drawing-buffer height in pixels
   */
  update(dt: number, camera: THREE.Camera, haze: number, halfHeight: number): void {
    const S = STRAY;
    const inside = THREE.MathUtils.smoothstep(haze, S.inside[0], S.inside[1]);
    if (inside > 0) {
      this.wait -= dt * inside;
      if (this.wait <= 0) {
        this.wait = nextWait();
        this.emitGroup(camera, Math.min(groupSize(), S.most - this.sparks.alive));
      }
    }
    this.sparks.update(dt, halfHeight);
  }

  /** `count` sparks bunched loosely round a spot upwind of one ahead of `camera`, so the wind brings them through there. */
  private emitGroup(camera: THREE.Camera, count: number): void {
    if (count <= 0) return;
    const S = STRAY;
    camera.getWorldDirection(_ahead).setY(0);
    if (_ahead.lengthSq() < 1e-6) _ahead.set(0, 0, -1);
    _ahead.normalize();
    const aside = (Math.random() * 2 - 1) * S.aside;
    const up = height();
    _middle.copy(camera.position).addScaledVector(_ahead, between(S.ahead) + S.climb * up);
    _middle.x += -_ahead.z * aside;
    _middle.z += _ahead.x * aside;
    _middle.addScaledVector(smokeWind, -between(S.lead));
    const ground = this.field.quickHeight(_middle.x, _middle.z);
    _middle.y = ground + up;
    const spread = between(S.spread);
    for (let i = 0; i < count; i++) {
      _at.set(Math.random() * 2 - 1, (Math.random() * 2 - 1) * 0.5, Math.random() * 2 - 1).multiplyScalar(spread).add(_middle);
      _at.y = Math.max(_at.y, ground + S.up[0]);
      // Already going with the wind, so it doesn't start from a standstill.
      _v.copy(smokeWind);
      this.sparks.emit({ position: _at, velocity: _v, life: between(S.life) });
    }
  }
}
