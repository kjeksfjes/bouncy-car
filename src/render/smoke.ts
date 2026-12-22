import * as THREE from 'three';
import { puffSquare, smokeBody } from './smokeBody';

const POOL_SIZE = 40;
const LIFETIME = 2.2;
/**
 * Puffs draw after the falling snow (Snowfall's renderOrder 10), so the flakes behind them don't
 * show on top; the flakes nearer than the nearest puff are drawn again after them (see
 * Snowfall.smokeAt).
 */
const AFTER_SNOW = 11;

/**
 * The air the puffs drift with (m/s), shared by every car's smoke: a sandstorm's wind as it blows
 * (set each frame, see Game), still otherwise. The air's drag pulls each puff toward it.
 */
export const smokeWind = new THREE.Vector3();

interface Puff {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  velocity: THREE.Vector3;
  age: number;
  size: number;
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

  constructor(private readonly scene: THREE.Scene) {
    for (const [name, size] of [['center', 3], ['size', 1], ['alpha', 1], ['tint', 3]] as const) {
      this.geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(POOL_SIZE * size), size).setUsage(THREE.DynamicDrawUsage));
    }
    this.leaveBody = smokeBody.add(this.geometry, 0, null);
    for (let i = 0; i < POOL_SIZE; i++) {
      const material = new THREE.SpriteMaterial({ map: softDotTexture(), transparent: true, depthWrite: false, opacity: 0 });
      const sprite = new THREE.Sprite(material);
      sprite.renderOrder = AFTER_SNOW;
      sprite.visible = false;
      scene.add(sprite);
      this.puffs.push({ sprite, material, velocity: new THREE.Vector3(), age: LIFETIME, size: 1 });
    }
  }

  /**
   * Emits `rate` puffs per second at `at` (world space).
   * @param drift velocity the puffs start with (e.g. a share of the car's)
   */
  emit(dt: number, rate: number, at: THREE.Vector3, drift: THREE.Vector3, color: THREE.ColorRepresentation, size: number): void {
    this.carry += rate * dt;
    while (this.carry >= 1) {
      this.carry -= 1;
      const p = this.puffs[this.next];
      this.next = (this.next + 1) % POOL_SIZE;
      p.age = 0;
      p.size = size * (0.8 + Math.random() * 0.4);
      p.sprite.position.copy(at);
      p.velocity.copy(drift).add(new THREE.Vector3((Math.random() - 0.5) * 0.6, 1.2 + Math.random() * 0.6, (Math.random() - 0.5) * 0.6));
      p.material.color.set(color);
    }
  }

  update(dt: number): void {
    const { center, size, alpha, tint } = this.geometry.attributes;
    let live = 0;
    for (const p of this.puffs) {
      if (p.age >= LIFETIME) continue;
      p.age += dt;
      const t = p.age / LIFETIME;
      // The air slows the puff toward its own drift.
      p.velocity.sub(smokeWind).multiplyScalar(1 - 1.5 * dt).add(smokeWind);
      p.sprite.position.addScaledVector(p.velocity, dt);
      p.sprite.scale.setScalar(p.size * (0.4 + t * 1.6));
      p.material.opacity = 0.55 * (1 - t) * Math.min(1, t * 8);
      p.sprite.visible = p.age < LIFETIME && !smokeBody.on;
      if (p.age >= LIFETIME) continue;
      p.sprite.position.toArray(center.array, live * 3);
      p.material.color.toArray(tint.array, live * 3);
      size.array[live] = p.sprite.scale.x;
      alpha.array[live] = p.material.opacity;
      live++;
    }
    this.geometry.instanceCount = live;
    if (live > 0) for (const a of [center, size, alpha, tint]) a.needsUpdate = true;
  }

  /** How far `eye` is from the nearest puff's edge (m, 0 inside one), or null with none showing. */
  nearest(eye: THREE.Vector3): number | null {
    let best: number | null = null;
    for (const p of this.puffs) {
      if (p.age >= LIFETIME) continue;
      const d = Math.max(0, p.sprite.position.distanceTo(eye) - p.sprite.scale.x / 2);
      if (best === null || d < best) best = d;
    }
    return best;
  }

  dispose(): void {
    this.leaveBody();
    this.geometry.dispose();
    for (const p of this.puffs) {
      this.scene.remove(p.sprite);
      p.material.dispose();
    }
  }
}
