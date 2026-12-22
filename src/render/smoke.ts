import * as THREE from 'three';
import { puffSquare, smokeBody } from './smokeBody';

/**
 * Engine steam and smoke: rising, growing, fading puffs, drawn melted together with all other smoke
 * (see SmokeBody). Feel values.
 * - Each lives `life` s, `opacity` opaque at most, and starts with `carried` of the car's speed.
 * - On the move they come closer together than asked for, one per `spacing` m of air passed, or
 *   they'd be a string of balls; each is thinner then (by the square root of how many more).
 * - `capacity` puffs a car: the most a second is that many over their life.
 * - `drag`: how fast (1/s) the air takes a puff along with it.
 */
const SMOKE = { life: 2.2, opacity: 0.55, carried: 0.6, spacing: 0.3, capacity: 240, drag: 1.5 };

/**
 * Standing still, the smoke is a column instead: hot, so it goes on rising, narrow where it leaves
 * the car and wider and thinner the higher it gets. In full with the air passing slower than
 * `speed[0]` m/s, not at all faster than `speed[1]`, where the car's own wind tears it into a trail.
 * Feel values.
 * - Each puff lives `life` s and rises at `rise` m/s; at least `least` a second, or they'd show one by one
 *   (thinner then, as in a trail).
 * - `size`: how wide it is at first and at last, as a share of what's asked for.
 * - `breeze` (m/s) leans the column, more the higher up, as the wind picks up over the ground.
 * - `sway` m/s: how fast it's swept from side to side, about `swayRate` rad/s; smoke let go at the
 *   same time goes the same way, so the whole column snakes.
 * - `uneven`: how much thinner (0..1) it comes out at times, so it rises in wafts.
 */
const COLUMN = {
  speed: [2, 9], life: 5, rise: 1.7, least: 36, size: [0.42, 2.5],
  breeze: new THREE.Vector3(0.75, 0, 0.35), sway: 0.3, swayRate: 1.5, uneven: 0.55,
} as const;

/**
 * The air the puffs drift with (m/s), shared by every car's smoke: a sandstorm's wind as it blows
 * (set each frame, see Game), still otherwise. The air's drag pulls each puff toward it.
 */
export const smokeWind = new THREE.Vector3();

interface Puff {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  color: THREE.Color;
  age: number;
  /** How long it lives (s), and how much of it is a still car's column (0..1, see COLUMN). */
  life: number;
  still: number;
  /** When it was let go (s, on its smoke's clock). */
  born: number;
  /** Its size (m) halfway through swelling, and as it's drawn now. */
  size: number;
  drawn: number;
  opacity: number;
}

let softDot: THREE.Texture | null = null;

/** Shared round, soft-edged sprite texture. */
export function softDotTexture(): THREE.Texture {
  if (softDot) return softDot;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.5)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  softDot = new THREE.CanvasTexture(canvas);
  return softDot;
}

const _air = new THREE.Vector3();

/** How thin (0..1) a column's smoke comes out at `time` s: in uneven wafts (see COLUMN.uneven). */
function wafting(time: number): number {
  return 0.5 + 0.3 * Math.sin(time * 2.7) + 0.2 * Math.sin(time * 6.1 + 2);
}

/** A small pool of rising, growing, fading puffs: engine steam and smoke. */
export class Smoke {
  private readonly puffs: Puff[] = [];
  private next = 0;
  private carry = 0;
  private clock = 0;
  /** The live puffs, for the body all smoke is drawn as (see SmokeBody). */
  private readonly geometry = puffSquare();
  private readonly leaveBody: () => void;

  constructor() {
    for (const [name, size] of [['center', 3], ['size', 1], ['alpha', 1], ['tint', 3]] as const) {
      this.geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(SMOKE.capacity * size), size).setUsage(THREE.DynamicDrawUsage));
    }
    this.leaveBody = smokeBody.add(this.geometry, 0, null);
    for (let i = 0; i < SMOKE.capacity; i++) {
      this.puffs.push({ position: new THREE.Vector3(), velocity: new THREE.Vector3(), color: new THREE.Color(), age: SMOKE.life, life: SMOKE.life, still: 0, born: 0, size: 1, drawn: 0, opacity: 0 });
    }
  }

  /**
   * Emits smoke at `at` (world space), which moves at `velocity`: `rate` puffs per second standing
   * still, more of them, thinner, on the move (see SMOKE).
   */
  emit(dt: number, rate: number, at: THREE.Vector3, velocity: THREE.Vector3, color: THREE.ColorRepresentation, size: number): void {
    const S = SMOKE;
    const passing = velocity.distanceTo(smokeWind);
    const still = 1 - THREE.MathUtils.smoothstep(passing, COLUMN.speed[0], COLUMN.speed[1]);
    const life = THREE.MathUtils.lerp(S.life, COLUMN.life, still);
    const often = Math.min(Math.max(passing / S.spacing, rate, COLUMN.least * still), S.capacity / life);
    this.carry += often * dt;
    while (this.carry >= 1) {
      this.carry -= 1;
      const p = this.puffs[this.next];
      this.next = (this.next + 1) % S.capacity;
      // Let go of this long ago, back along the way: several in a frame don't come out in a clump.
      p.age = this.carry / often;
      p.life = life;
      p.still = still;
      p.born = this.clock - p.age;
      p.size = size * (0.7 + Math.random() * 0.6);
      p.opacity = S.opacity * Math.sqrt(rate / often) * (1 - still * COLUMN.uneven * wafting(p.born));
      p.velocity.set((Math.random() - 0.5) * 0.6, 1.2 + Math.random() * 0.6, (Math.random() - 0.5) * 0.6).addScaledVector(velocity, S.carried);
      p.position.copy(at).addScaledVector(velocity, -p.age).addScaledVector(p.velocity, p.age);
      p.color.set(color);
    }
  }

  update(dt: number): void {
    const { center, size, alpha, tint } = this.geometry.attributes;
    let live = 0;
    this.clock += dt;
    const C = COLUMN;
    for (const p of this.puffs) {
      if (p.age >= p.life) continue;
      p.age += dt;
      if (p.age >= p.life) continue;
      const t = p.age / p.life;
      // The way the air takes it: the wind, and for a column its own rise, the breeze and the sway.
      const high = p.still * Math.min(1, p.age / 1.5);
      const sweep = high * C.sway;
      _air.copy(smokeWind).addScaledVector(C.breeze, high);
      _air.x += sweep * (Math.sin(p.born * C.swayRate) + 0.6 * Math.sin(p.born * C.swayRate * 2.3 + 1));
      _air.z += sweep * (Math.cos(p.born * C.swayRate * 0.8) + 0.6 * Math.sin(p.born * C.swayRate * 1.9 + 4));
      _air.y += p.still * C.rise;
      p.velocity.lerp(_air, Math.min(1, SMOKE.drag * dt));
      p.position.addScaledVector(p.velocity, dt);
      p.drawn = p.size * THREE.MathUtils.lerp(0.4 + t * 1.6, C.size[0] + (C.size[1] - C.size[0]) * t, p.still);
      p.position.toArray(center.array, live * 3);
      p.color.toArray(tint.array, live * 3);
      size.array[live] = p.drawn;
      alpha.array[live] = p.opacity * (1 - t) ** (1 + 0.6 * p.still) * Math.min(1, p.age * 3.6);
      live++;
    }
    this.geometry.instanceCount = live;
    if (live > 0) for (const a of [center, size, alpha, tint]) a.needsUpdate = true;
  }

  /** How far `eye` is from the nearest puff's edge (m, 0 inside one), or null with none showing. */
  nearest(eye: THREE.Vector3): number | null {
    let best: number | null = null;
    for (const p of this.puffs) {
      if (p.age >= p.life) continue;
      const d = Math.max(0, p.position.distanceTo(eye) - p.drawn / 2);
      if (best === null || d < best) best = d;
    }
    return best;
  }

  dispose(): void {
    this.leaveBody();
    this.geometry.dispose();
  }
}
