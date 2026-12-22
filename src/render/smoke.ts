import * as THREE from 'three';
import { puffSquare, smokeBody } from './smokeBody';

/**
 * Engine steam and smoke: rising, growing, fading puffs, drawn melted together with all other smoke
 * (see SmokeBody). Feel values.
 * - Each lives `life` s, `opacity` opaque at most, and starts with `carried` of the car's speed.
 * - On the move they come closer together than asked for, one per `spacing` m of air passed, or
 *   they'd be a string of balls; each is thinner then (by the square root of how many more).
 * - `capacity` puffs a car: the most a second is that many over their life.
 */
const SMOKE = { life: 2.2, opacity: 0.55, carried: 0.6, spacing: 0.3, capacity: 240 };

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

/** A small pool of rising, growing, fading puffs: engine steam and smoke. */
export class Smoke {
  private readonly puffs: Puff[] = [];
  private next = 0;
  private carry = 0;
  /** The live puffs, for the body all smoke is drawn as (see SmokeBody). */
  private readonly geometry = puffSquare();
  private readonly leaveBody: () => void;

  constructor() {
    for (const [name, size] of [['center', 3], ['size', 1], ['alpha', 1], ['tint', 3]] as const) {
      this.geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(SMOKE.capacity * size), size).setUsage(THREE.DynamicDrawUsage));
    }
    this.leaveBody = smokeBody.add(this.geometry, 0, null);
    for (let i = 0; i < SMOKE.capacity; i++) {
      this.puffs.push({ position: new THREE.Vector3(), velocity: new THREE.Vector3(), color: new THREE.Color(), age: SMOKE.life, size: 1, drawn: 0, opacity: 0 });
    }
  }

  /**
   * Emits smoke at `at` (world space), which moves at `velocity`: `rate` puffs per second standing
   * still, more of them, thinner, on the move (see SMOKE).
   */
  emit(dt: number, rate: number, at: THREE.Vector3, velocity: THREE.Vector3, color: THREE.ColorRepresentation, size: number): void {
    const S = SMOKE;
    const often = THREE.MathUtils.clamp(velocity.distanceTo(smokeWind) / S.spacing, rate, S.capacity / S.life);
    this.carry += often * dt;
    while (this.carry >= 1) {
      this.carry -= 1;
      const p = this.puffs[this.next];
      this.next = (this.next + 1) % S.capacity;
      // Let go of this long ago, back along the way: several in a frame don't come out in a clump.
      p.age = this.carry / often;
      p.size = size * (0.7 + Math.random() * 0.6);
      p.opacity = S.opacity * Math.sqrt(rate / often);
      p.velocity.set((Math.random() - 0.5) * 0.6, 1.2 + Math.random() * 0.6, (Math.random() - 0.5) * 0.6).addScaledVector(velocity, S.carried);
      p.position.copy(at).addScaledVector(velocity, -p.age).addScaledVector(p.velocity, p.age);
      p.color.set(color);
    }
  }

  update(dt: number): void {
    const { center, size, alpha, tint } = this.geometry.attributes;
    let live = 0;
    for (const p of this.puffs) {
      if (p.age >= SMOKE.life) continue;
      p.age += dt;
      if (p.age >= SMOKE.life) continue;
      const t = p.age / SMOKE.life;
      // The air slows the puff toward its own drift.
      p.velocity.sub(smokeWind).multiplyScalar(1 - 1.5 * dt).add(smokeWind);
      p.position.addScaledVector(p.velocity, dt);
      p.drawn = p.size * (0.4 + t * 1.6);
      p.position.toArray(center.array, live * 3);
      p.color.toArray(tint.array, live * 3);
      size.array[live] = p.drawn;
      alpha.array[live] = p.opacity * (1 - t) * Math.min(1, t * 8);
      live++;
    }
    this.geometry.instanceCount = live;
    if (live > 0) for (const a of [center, size, alpha, tint]) a.needsUpdate = true;
  }

  /** How far `eye` is from the nearest puff's edge (m, 0 inside one), or null with none showing. */
  nearest(eye: THREE.Vector3): number | null {
    let best: number | null = null;
    for (const p of this.puffs) {
      if (p.age >= SMOKE.life) continue;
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
