import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';

/** Small seeded PRNG (mulberry32), returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic hash of two integers (plus seed) to [0, 1). */
export function hash2(x: number, z: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(seed | 0, 1103515245);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function makeNoise(seed: number): NoiseFunction2D {
  return createNoise2D(mulberry32(seed));
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** ∫₀^d smoothstep(a, b, x) dx, in closed form. */
export function rampIntegral(d: number, a: number, b: number): number {
  if (d <= a) return 0;
  const w = b - a;
  if (d >= b) return w / 2 + (d - b);
  const t = (d - a) / w;
  return w * (t * t * t - (t * t * t * t) / 2);
}
