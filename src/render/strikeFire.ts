import * as THREE from 'three';
import type { TerrainField } from '../world/terrainField';
import { Particles } from './particles';
import { Scorch } from './scorch';
import { smokeWind, softDotTexture } from './smoke';
import { Sparks } from './sparks';

/**
 * A lightning strike close by sets the ground alight in scattered patches for a while (see
 * StrikeFire): low, ragged flames hugging the sand, as burning scrub does, not a bonfire. Feel
 * values, sized to read through a sandstorm's haze from close by out to 100 m or so.
 *
 * - `patches` patches (min..max): one on the strike, the rest strewn up to `spread` m from it (more
 *   of them nearer). Each a strip `length` m long (min..max), `breadth` m across (min..max), at a
 *   random heading, lighting up within `delay` s and burning `life` s (min..max): flared up at
 *   first (`flare` × as strong, dying down over `flareFor` s), then steady, then dying down over
 *   the last `dieDown` of its life.
 * - The ground chars in one area round them all (as far out as the furthest patch, and up to
 *   `charOval` × as long one way), spreading out from the strike, fully charred `charBy` s after
 *   it; it stays charred (see Scorch).
 * - Flames: many small licks of flame (see LICK_FRAGMENT), `rate` a second per metre of patch at
 *   full strength, born on the patch (`lift` m up, min..max), rising `rise` m/s (min..max) and
 *   swaying `sway` m/s, `width` m wide (min..max) and `stretch` × as tall, living `life` s
 *   (min..max), each `alpha` strong, bent over downwind by `lean` × the wind (m/s) of its height,
 *   at most `leanMax`. Seen through haze as if `seeThrough` × as far (they glow).
 *   Over each patch a `glow` on the smoke and dust: `rate` dim puffs a second, `size` × its length
 *   across, at `alpha`.
 * - Black smoke: `rate` puffs a second per patch at full strength, and on for `after` s once its
 *   flames are out (smouldering, thinning); the storm's wind takes it (see smokeWind). Buoyant
 *   (`gravity`, a share of world gravity, negative: up).
 * - Sparks: a burst of `burst` at the strike, flung `speed` m/s (min..max), living `life` s
 *   (min..max); then `embers` a second per patch at full strength, `emberSpeed` m/s up. `scale` ×
 *   as wide as a scrape's sparks, seen through haze as the flames are.
 * - Drifting embers, light enough for the storm's wind to carry off downwind (see SparkAir), so
 *   one may come flying past: `burst` from the strike, then `rate` a second per patch at full
 *   strength, thrown up at `speed` m/s (min..max), glowing `life` s (min..max). The air takes them
 *   to its speed at `drag` (1/s, min..max) and swirls them by up to `swirl` m/s; they flutter by
 *   up to `flutter` m/s, `flutterRate` times a second (min..max); they rise on their own
 *   heat at `rise[0]` m/s, settling at `rise[1]` by their end (see SparkAir). They cool through `heat` (see
 *   SparkLook), flickering by `flicker`, `scale` × as wide as a scrape's sparks.
 * - A barrage of sparks round the bolt's lower part as it strikes: `count` of them, from its
 *   channel `above` to `below` m over the ground, thrown out and up (never down) at
 *   `speed` m/s (min..max), then blown off on the wind as the drifting embers are (`drag`, `swirl`,
 *   `flutter`, `flutterRate`, `rise`), glowing `life` s (min..max). Bigger and hotter than the rest (`scale`, `heat`, a little
 *   `flicker`) and seen further through the haze (`seeThrough`), so each one shows close by; they
 *   fade out between `fadeOut` m off (see SparkLook), so from afar only the dust's flash shows and
 *   they come out of it as they blow nearer. A strike aimed at the car (see meetPoint, and Game's
 *   FAR_STRIKE) is upwind of it, so its sparks reach it within `aim.within` s (min..max); they glow
 *   until `aim.linger` s (min..max) after.
 */
const FIRE = {
  patches: [6, 11] as const,
  spread: 6,
  length: [0.6, 2.5] as const,
  breadth: [0.3, 0.8] as const,
  delay: 0.4,
  life: [4, 12] as const,
  flare: 1.4,
  flareFor: 0.8,
  dieDown: 0.5,
  charBy: 5,
  charOval: [1, 1.3] as const,
  flames: {
    rate: 80,
    lift: [-0.05, 0.05] as const,
    rise: [0.6, 1.4] as const,
    sway: 0.25,
    width: [0.25, 0.5] as const,
    stretch: 1.1,
    lean: 0.06,
    leanMax: 1.2,
    life: [0.25, 0.55] as const,
    alpha: 0.5,
    seeThrough: 0.45,
    glow: { rate: 4, size: 2, life: 0.5, alpha: 0.06 },
  },
  smoke: {
    rate: 2.5,
    after: 3,
    size: [1.2, 2.2] as const,
    grow: [0.8, 1.4] as const,
    life: [6, 9] as const,
    up: [0.8, 1.8] as const,
    alpha: 0.6,
    shade: [0.04, 0.08] as const,
    gravity: -0.05,
  },
  sparks: {
    burst: 140,
    speed: [6, 16] as const,
    life: [0.6, 1.4] as const,
    embers: 1.5,
    emberSpeed: [1.5, 4] as const,
    scale: 2.5,
  },
  drift: {
    burst: 40,
    rate: 2,
    speed: [2, 6] as const,
    life: [8, 16] as const,
    drag: [0.8, 2] as const,
    swirl: 1.5,
    flutter: 1.2,
    flutterRate: [0.2, 0.6] as const,
    rise: [1.2, -0.3] as const,
    heat: [0.4, 0.85] as const,
    flicker: 0.6,
    scale: 1.6,
  },
  bolt: {
    count: 150,
    above: 2,
    below: 18,
    speed: [3, 10] as const,
    life: [5, 8] as const,
    drag: [1.2, 2.5] as const,
    swirl: 2,
    flutter: 2.5,
    flutterRate: [0.25, 0.7] as const,
    rise: [0.6, -0.3] as const,
    heat: [0, 0.6] as const,
    flicker: 0.25,
    scale: 3.5,
    seeThrough: 0.35,
    fadeOut: [60, 120] as const,
    aim: { within: [3, 14] as const, linger: [2, 4] as const },
  },
};

/** A random number in [lo, hi). */
function between([lo, hi]: readonly [number, number]): number {
  return lo + Math.random() * (hi - lo);
}

/**
 * A lick of flame: upright, its foot at `foot`, turned about the vertical to face the camera,
 * `size` m wide and tall; `lick`: its own noise offset, how far through its life (0..1) and its
 * strength (0..1).
 */
const LICK_VERTEX = /* glsl */ `
  attribute vec3 foot;
  attribute vec2 size;
  attribute vec3 lick;
  uniform float seeThrough;
  uniform vec3 lean;
  varying vec2 vUv;
  varying vec3 vLick;
  #include <fog_pars_vertex>
  void main() {
    vUv = position.xy + vec2(0.5);
    vLick = lick;
    vec3 toCamera = cameraPosition - foot;
    vec3 right = normalize(vec3(toCamera.z, 0.0, -toCamera.x) + vec3(1e-5, 0.0, 0.0));
    vec3 world = foot + right * position.x * size.x + vec3(0.0, vUv.y * size.y, 0.0);
    // Bent over downwind, more toward its tip.
    world += lean * vUv.y * vUv.y * size.y;
    vec4 mvPosition = modelViewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
    #ifdef USE_FOG
    vFogDepth *= seeThrough;
    vFogPosition *= seeThrough;
    #endif
  }`;

/**
 * A lick (`vUv` 0..1, y up): broad at its foot (fading into the ground) and drawn to a point above, its outline
 * frayed by noise rising through it and bent more toward its tip; hotter in its middle. Young it's
 * yellow, cooling through orange to a dull red as it rises and fades. Faint on its own (added
 * light, kept under full brightness so piled-up licks don't blow out to white). Haze dims it
 * toward nothing rather than adding the haze's colour.
 */
const LICK_FRAGMENT = /* glsl */ `
  uniform float time;
  uniform float alpha;
  varying vec2 vUv;
  varying vec3 vLick;
  #include <fog_pars_fragment>
  float hash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
  }
  void main() {
    float seed = vLick.x;
    float age = vLick.y;
    float y = vUv.y;
    // Bent side to side, more toward the tip.
    float x = (vUv.x - 0.5) * 2.0 + (noise(vec2(y * 2.5 - time * 3.0, seed)) - 0.5) * 1.4 * y;
    // Broad at the foot, which fades into the ground, to a point above.
    float halfWidth = pow(1.0 - y, 1.2);
    float body = (1.0 - smoothstep(halfWidth * 0.2, halfWidth, abs(x))) * smoothstep(0.0, 0.2, y);
    // Frayed by noise rising through it, the more toward the tip.
    float n = 0.65 * noise(vec2(vUv.x * 4.0 + seed, y * 3.0 - time * 4.0)) + 0.35 * noise(vec2(vUv.x * 11.0 - seed, y * 9.0 - time * 8.0));
    body *= smoothstep(0.2 + 0.4 * y, 0.5 + 0.3 * y, n + 0.2);
    if (body < 0.01) discard;
    float core = 1.0 - smoothstep(0.0, halfWidth * 0.7, abs(x));
    // Linear colours: the screen's encoding lifts them a lot (linear 0.45 green shows as 0.7).
    vec3 colour = mix(vec3(1.0, 0.36, 0.03), vec3(0.85, 0.13, 0.01), smoothstep(0.1, 0.55, age));
    colour = mix(colour, vec3(0.3, 0.02, 0.0), smoothstep(0.5, 1.0, age));
    colour = mix(colour, vec3(1.0, 0.55, 0.12), core * (1.0 - age) * 0.3);
    float fade = smoothstep(0.0, 0.12, age) * (1.0 - smoothstep(0.45, 1.0, age));
    gl_FragColor = vec4(colour, body * fade * alpha * vLick.z);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    vec3 hot = gl_FragColor.rgb;
    #include <fog_fragment>
    #ifdef USE_FOG
    gl_FragColor.rgb = hot * (1.0 - fogFactor);
    #endif
  }`;

/** The licks of flame of every fire burning, one instanced draw call (see LICK_FRAGMENT). */
class Licks {
  private count = 0;
  private readonly position: Float32Array;
  private readonly velocity: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly width: Float32Array;
  private readonly height: Float32Array;
  private readonly seed: Float32Array;
  private readonly strength: Float32Array;
  private readonly foot: Float32Array;
  private readonly size: Float32Array;
  private readonly lick: Float32Array;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly attributes: THREE.InstancedBufferAttribute[];
  private readonly material: THREE.ShaderMaterial;

  constructor(
    scene: THREE.Scene,
    private readonly capacity: number,
  ) {
    const n = capacity;
    this.position = new Float32Array(n * 3);
    this.velocity = new Float32Array(n * 3);
    this.age = new Float32Array(n);
    this.life = new Float32Array(n);
    this.width = new Float32Array(n);
    this.height = new Float32Array(n);
    this.seed = new Float32Array(n);
    this.strength = new Float32Array(n);
    this.foot = new Float32Array(n * 3);
    this.size = new Float32Array(n * 2);
    this.lick = new Float32Array(n * 3);
    this.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const instanced = (array: Float32Array, size: number) => new THREE.InstancedBufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage);
    this.attributes = [instanced(this.foot, 3), instanced(this.size, 2), instanced(this.lick, 3)];
    ['foot', 'size', 'lick'].forEach((name, i) => this.geometry.setAttribute(name, this.attributes[i]));
    this.geometry.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({
      vertexShader: LICK_VERTEX,
      fragmentShader: LICK_FRAGMENT,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { time: { value: 0 }, alpha: { value: FIRE.flames.alpha }, seeThrough: { value: FIRE.flames.seeThrough }, lean: { value: new THREE.Vector3() } },
      ]),
      fog: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(this.geometry, this.material);
    mesh.frustumCulled = false;
    // With the other glowing things, after the smoke and dust (11–11.7), so they show through them.
    mesh.renderOrder = 11.8;
    scene.add(mesh);
  }

  /** A lick with its foot at `at`, rising at `velocity`, `width` × `height` m, at `strength` (0..1). */
  emit(at: THREE.Vector3, velocity: THREE.Vector3, width: number, height: number, life: number, strength: number): void {
    const i = this.count < this.capacity ? this.count++ : Math.floor(Math.random() * this.capacity);
    at.toArray(this.position, i * 3);
    velocity.toArray(this.velocity, i * 3);
    this.age[i] = 0;
    this.life[i] = life;
    this.width[i] = width;
    this.height[i] = height;
    this.seed[i] = Math.random() * 100;
    this.strength[i] = strength;
  }

  /** @param time the flames' clock (s) */
  update(dt: number, time: number): void {
    this.material.uniforms.time.value = time;
    (this.material.uniforms.lean.value as THREE.Vector3).copy(smokeWind).multiplyScalar(FIRE.flames.lean).clampLength(0, FIRE.flames.leanMax);
    let i = 0;
    while (i < this.count) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        this.moveLast(i);
        continue;
      }
      const o = i * 3;
      for (let k = 0; k < 3; k++) {
        this.position[o + k] += this.velocity[o + k] * dt;
        this.foot[o + k] = this.position[o + k];
      }
      const t = this.age[i] / this.life[i];
      // Drawn out a little as it rises: narrower and taller.
      this.size[i * 2] = this.width[i] * (1 - 0.4 * t);
      this.size[i * 2 + 1] = this.height[i] * (0.7 + 0.5 * t);
      this.lick[o] = this.seed[i];
      this.lick[o + 1] = t;
      this.lick[o + 2] = this.strength[i];
      i++;
    }
    this.geometry.instanceCount = this.count;
    for (const attribute of this.attributes) attribute.needsUpdate = true;
  }

  private moveLast(i: number): void {
    const last = --this.count;
    if (i === last) return;
    for (let k = 0; k < 3; k++) {
      this.position[i * 3 + k] = this.position[last * 3 + k];
      this.velocity[i * 3 + k] = this.velocity[last * 3 + k];
    }
    this.age[i] = this.age[last];
    this.life[i] = this.life[last];
    this.width[i] = this.width[last];
    this.height[i] = this.height[last];
    this.seed[i] = this.seed[last];
    this.strength[i] = this.strength[last];
  }
}

const GLOW_COLOUR = new THREE.Color(1, 0.3, 0.03);

const GLOW_VERTEX = /* glsl */ `
  attribute vec3 center;
  attribute float size;
  attribute float alpha;
  uniform float seeThrough;
  varying float vAlpha;
  varying vec2 vCoord;
  #include <fog_pars_vertex>
  void main() {
    vAlpha = alpha;
    vCoord = vec2(position.x + 0.5, 0.5 - position.y);
    vec4 mvPosition = modelViewMatrix * vec4(center, 1.0);
    mvPosition.xy += position.xy * size;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
    #ifdef USE_FOG
    vFogDepth *= seeThrough;
    vFogPosition *= seeThrough;
    #endif
  }`;

const GLOW_FRAGMENT = /* glsl */ `
  uniform sampler2D map;
  uniform vec3 colour;
  varying float vAlpha;
  varying vec2 vCoord;
  #include <fog_pars_fragment>
  void main() {
    float a = texture2D(map, vCoord).a * vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(colour, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    vec3 hot = gl_FragColor.rgb;
    #include <fog_fragment>
    #ifdef USE_FOG
    gl_FragColor.rgb = hot * (1.0 - fogFactor);
    #endif
  }`;

/** The fire's glow on the smoke and dust round it: big, dim, soft puffs of added light. */
class Glow {
  private count = 0;
  private readonly position: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly strength: Float32Array;
  private readonly center: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly attributes: THREE.InstancedBufferAttribute[];

  constructor(
    scene: THREE.Scene,
    private readonly capacity: number,
  ) {
    const n = capacity;
    this.position = new Float32Array(n * 3);
    this.age = new Float32Array(n);
    this.life = new Float32Array(n);
    this.strength = new Float32Array(n);
    this.center = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const instanced = (array: Float32Array, size: number) => new THREE.InstancedBufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage);
    this.attributes = [instanced(this.center, 3), instanced(this.size, 1), instanced(this.alpha, 1)];
    ['center', 'size', 'alpha'].forEach((name, i) => this.geometry.setAttribute(name, this.attributes[i]));
    this.geometry.instanceCount = 0;
    const material = new THREE.ShaderMaterial({
      vertexShader: GLOW_VERTEX,
      fragmentShader: GLOW_FRAGMENT,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { map: { value: null }, colour: { value: GLOW_COLOUR }, seeThrough: { value: FIRE.flames.seeThrough } },
      ]),
      fog: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    material.uniforms.map.value = softDotTexture();
    const mesh = new THREE.Mesh(this.geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 11.8;
    scene.add(mesh);
  }

  /** A puff of glow at `at`, `size` m, at `strength` (0..1). */
  emit(at: THREE.Vector3, size: number, strength: number): void {
    const i = this.count < this.capacity ? this.count++ : Math.floor(Math.random() * this.capacity);
    at.toArray(this.position, i * 3);
    this.age[i] = 0;
    this.life[i] = FIRE.flames.glow.life;
    this.size[i] = size;
    this.strength[i] = strength;
  }

  update(dt: number): void {
    const G = FIRE.flames.glow;
    let i = 0;
    while (i < this.count) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        const last = --this.count;
        if (i !== last) {
          for (let k = 0; k < 3; k++) this.position[i * 3 + k] = this.position[last * 3 + k];
          this.age[i] = this.age[last];
          this.life[i] = this.life[last];
          this.size[i] = this.size[last];
          this.strength[i] = this.strength[last];
        }
        continue;
      }
      for (let k = 0; k < 3; k++) this.center[i * 3 + k] = this.position[i * 3 + k];
      this.alpha[i] = G.alpha * Math.sin((Math.PI * this.age[i]) / this.life[i]) * this.strength[i];
      i++;
    }
    this.geometry.instanceCount = this.count;
    for (const attribute of this.attributes) attribute.needsUpdate = true;
  }
}

/** A strip of ground burning: from `at` along `heading` (unit, flat), `length` × `breadth` m. */
interface Patch {
  at: THREE.Vector3;
  heading: THREE.Vector3;
  length: number;
  breadth: number;
  /** Seconds since the strike before it catches, and how long it burns. */
  delay: number;
  life: number;
  /** Carried-over fractions of a particle still to emit, per kind. */
  licks: number;
  glow: number;
  smoke: number;
  embers: number;
  drift: number;
}

interface Fire {
  age: number;
  patches: Patch[];
  /** The charred ground round it all (see Scorch). */
  scorch: number;
}

const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const _wind = new THREE.Vector3();
const _smokeTint = new THREE.Color();

/** Fires lightning lights where it strikes the ground close by: flames, black smoke and sparks (see FIRE). */
export class StrikeFire {
  private readonly fires: Fire[] = [];
  private readonly licks: Licks;
  private readonly glow: Glow;
  private readonly smoke: Particles;
  private readonly sparks: Sparks;
  /** Embers the wind carries off (see FIRE.drift). */
  private readonly drift: Sparks;
  /** The barrage round the bolt (see FIRE.bolt). */
  private readonly barrage: Sparks;
  private readonly scorch: Scorch;
  /** The flames' clock (s). */
  private time = 0;

  /** @param ground the drawn ground's height at (x, z) (see Terrain.surfaceHeight), for the charred marks */
  constructor(
    scene: THREE.Scene,
    private readonly field: TerrainField,
    ground: (x: number, z: number) => number,
  ) {
    this.scorch = new Scorch(scene, ground);
    this.licks = new Licks(scene, 3000);
    this.glow = new Glow(scene, 200);
    const S = FIRE.smoke;
    this.smoke = new Particles(scene, field, {
      capacity: 600,
      blending: THREE.NormalBlending,
      gravity: S.gravity,
      drag: 0.6,
      wind: smokeWind,
      hold: 0.25,
      swell: 0.15,
      dissolve: true,
      sort: true,
      shade: 0.12,
      firm: 0.3,
      quads: true,
      glide: 0.5,
      renderOrder: 11.6,
    });
    this.sparks = new Sparks(scene, field, 600, { scale: FIRE.sparks.scale, seeThrough: FIRE.flames.seeThrough });
    const D = FIRE.drift;
    this.drift = new Sparks(scene, field, 500, {
      scale: D.scale,
      seeThrough: FIRE.flames.seeThrough,
      heat: D.heat,
      flicker: D.flicker,
      air: { wind: smokeWind, drag: D.drag, swirl: D.swirl, rise: D.rise, flutter: D.flutter, flutterRate: D.flutterRate },
    });
    const B = FIRE.bolt;
    this.barrage = new Sparks(scene, field, 400, {
      scale: B.scale,
      seeThrough: B.seeThrough,
      fadeOut: B.fadeOut,
      heat: B.heat,
      flicker: B.flicker,
      air: { wind: smokeWind, drag: B.drag, swirl: B.swirl, rise: B.rise, flutter: B.flutter, flutterRate: B.flutterRate },
    });
  }

  /**
   * Lightning struck the ground at `at`, down `channel` (its main channel in the world, top to
   * ground): a barrage of sparks round its lower part, and patches of ground catch fire round
   * there, with a burst of sparks. `meetIn`: aimed at the car (see meetPoint), the s until its
   * barrage gets there, which then glows until a little after (`aim.linger`).
   */
  start(at: THREE.Vector3, channel: readonly THREE.Vector3[], meetIn?: number): void {
    this.throwBarrage(at, channel, meetIn);
    const S = FIRE.sparks;
    const patches: Patch[] = [];
    const count = Math.floor(between([FIRE.patches[0], FIRE.patches[1] + 1]));
    for (let i = 0; i < count; i++) {
      // The first on the strike, the rest strewn round it, more of them nearer.
      const out = i === 0 ? 0 : FIRE.spread * Math.random();
      const a = Math.random() * Math.PI * 2;
      const middle = new THREE.Vector3(at.x + Math.cos(a) * out, 0, at.z + Math.sin(a) * out);
      const turn = Math.random() * Math.PI;
      const heading = new THREE.Vector3(Math.cos(turn), 0, Math.sin(turn));
      const length = between(FIRE.length);
      const start = middle.addScaledVector(heading, -length / 2);
      const breadth = between(FIRE.breadth);
      patches.push({
        at: start,
        heading,
        length,
        breadth,
        delay: i === 0 ? 0 : FIRE.delay * Math.random(),
        life: between(FIRE.life),
        licks: 0,
        glow: 0,
        smoke: 0,
        embers: 0,
        drift: 0,
      });
    }
    // One charred area over it all: as far out as the furthest patch reaches, a little oval.
    let reach = 0;
    for (const p of patches) {
      _p.copy(p.at).addScaledVector(p.heading, p.length);
      reach = Math.max(reach, Math.hypot(p.at.x - at.x, p.at.z - at.z) + p.breadth / 2, Math.hypot(_p.x - at.x, _p.z - at.z) + p.breadth / 2);
    }
    const turn = Math.random() * Math.PI;
    const heading = new THREE.Vector3(Math.cos(turn), 0, Math.sin(turn));
    const along = reach * between(FIRE.charOval);
    const scorch = this.scorch.lay(_p.copy(at).addScaledVector(heading, -along), heading, 2 * along, 2 * reach);
    this.fires.push({ age: 0, patches, scorch });
    for (let i = 0; i < S.burst; i++) {
      // Every way out and up, more of them low.
      const a = Math.random() * Math.PI * 2;
      const up = Math.random() * Math.random();
      const flat = Math.sqrt(1 - up * up);
      _v.set(Math.cos(a) * flat, up + 0.15, Math.sin(a) * flat).normalize().multiplyScalar(between(S.speed));
      _p.copy(at).setY(at.y + 0.3);
      this.sparks.emit({ position: _p, velocity: _v, life: between(S.life) });
    }
    for (let i = 0; i < FIRE.drift.burst; i++) {
      _p.copy(at).setY(at.y + 0.3);
      this.emitDrift(_p);
    }
  }

  /**
   * Where lightning should strike (into `out`) for the wind to bring its barrage to a car now
   * at `at`, going `velocity` (m/s): `distance` m off, unless the car and the wind would take
   * longer than `aim.within` s to close that (min..max), then nearer. Where the car will be by
   * then, back upwind by as far as the wind (`meanWind`: its average over the next `seconds`)
   * carries them meanwhile, less the moment they take to catch its speed. Gives back how long until
   * they meet, for `start`.
   */
  meetPoint(
    at: THREE.Vector3,
    velocity: THREE.Vector3,
    distance: number,
    meanWind: (seconds: number, out: THREE.Vector3) => THREE.Vector3,
    out: THREE.Vector3,
  ): number {
    const B = FIRE.bolt;
    const A = B.aim;
    // The car and the sparks close on each other at its speed less the wind's (flat).
    const closing = Math.hypot(velocity.x - smokeWind.x, velocity.z - smokeWind.z);
    const t = THREE.MathUtils.clamp(distance / Math.max(closing, 1), A.within[0], A.within[1]);
    const lag = 2 / (B.drag[0] + B.drag[1]);
    meanWind(t, _wind);
    out.copy(at).addScaledVector(velocity, t).addScaledVector(_wind, -(t - lag)).setY(at.y);
    return t;
  }

  /** The barrage of sparks round the bolt's lower part (see FIRE.bolt; `meetIn`: see start). */
  private throwBarrage(at: THREE.Vector3, channel: readonly THREE.Vector3[], meetIn?: number): void {
    const B = FIRE.bolt;
    const life = (): number => (meetIn === undefined ? between(B.life) : meetIn + between(B.aim.linger));
    const low = channel.filter((p) => p.y - at.y >= B.above && p.y - at.y <= B.below);
    if (low.length === 0) return;
    for (let i = 0; i < B.count; i++) {
      _p.copy(low[Math.floor(Math.random() * low.length)]);
      const a = Math.random() * Math.PI * 2;
      const up = Math.random();
      const flat = Math.sqrt(1 - up * up);
      _v.set(Math.cos(a) * flat, up, Math.sin(a) * flat).multiplyScalar(between(B.speed));
      this.barrage.emit({ position: _p, velocity: _v, life: life() });
    }
  }

  /** A drifting ember from `at`, thrown up and a little out (see FIRE.drift). */
  private emitDrift(at: THREE.Vector3): void {
    const D = FIRE.drift;
    const a = Math.random() * Math.PI * 2;
    const speed = between(D.speed);
    _v.set(Math.cos(a) * speed * 0.4, speed, Math.sin(a) * speed * 0.4);
    this.drift.emit({ position: at, velocity: _v, life: between(D.life) });
  }

  /**
   * @param cameraAt where the camera is, for drawing the smoke far to near
   * @param halfHeight half the drawing-buffer height in pixels
   */
  update(dt: number, cameraAt: THREE.Vector3, halfHeight: number): void {
    this.time += dt;
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const fire = this.fires[i];
      fire.age += dt;
      let alive = false;
      for (const patch of fire.patches) {
        const age = fire.age - patch.delay;
        if (age < 0 || age > patch.life + FIRE.smoke.after) {
          alive ||= age < 0;
          continue;
        }
        alive = true;
        this.burn(patch, age, dt);
      }
      this.scorch.char(fire.scorch, THREE.MathUtils.smoothstep(fire.age, 0, FIRE.charBy));
      if (!alive) this.fires.splice(i, 1);
    }
    this.licks.update(dt, this.time);
    this.glow.update(dt);
    this.smoke.update(dt, halfHeight, undefined, cameraAt);
    this.sparks.update(dt, halfHeight);
    this.drift.update(dt, halfHeight);
    this.barrage.update(dt, halfHeight);
  }

  /** Emits this frame's flames, glow, smoke and embers for `patch`, `age` s after it caught. */
  private burn(patch: Patch, age: number, dt: number): void {
    const F = FIRE.flames;
    const S = FIRE.smoke;
    const t = age / patch.life;
    const burning = age < patch.life;
    const flare = 1 + (FIRE.flare - 1) * Math.max(0, 1 - age / FIRE.flareFor);
    const strength = burning ? 1 - THREE.MathUtils.smoothstep(t, 1 - FIRE.dieDown, 1) : 0;
    // Smoke thins out after the flames, smouldering.
    const smouldering = burning ? Math.max(strength, 0.4) : 0.4 * (1 - (age - patch.life) / S.after);

    // Dying down, the flames get lower and smaller rather than few.
    patch.licks += F.rate * patch.length * Math.sqrt(strength) * flare * dt;
    while (patch.licks >= 1) {
      patch.licks--;
      this.spot(patch, _p);
      _p.y += between(F.lift);
      const s = (0.3 + 0.7 * strength) * flare;
      _v.set((Math.random() - 0.5) * 2 * F.sway, between(F.rise) * s, (Math.random() - 0.5) * 2 * F.sway).addScaledVector(smokeWind, 0.08);
      const width = between(F.width) * s;
      this.licks.emit(_p, _v, width, width * F.stretch, between(F.life), 1);
    }
    patch.glow += F.glow.rate * strength * dt;
    while (patch.glow >= 1) {
      patch.glow--;
      _p.copy(patch.at).addScaledVector(patch.heading, patch.length / 2);
      _p.y = this.field.quickHeight(_p.x, _p.z) + 0.4;
      this.glow.emit(_p, F.glow.size * patch.length, strength);
    }
    patch.smoke += S.rate * smouldering * dt;
    while (patch.smoke >= 1) {
      patch.smoke--;
      this.spot(patch, _p);
      _p.y += 1;
      _v.set((Math.random() - 0.5) * 0.8, between(S.up), (Math.random() - 0.5) * 0.8);
      const shade = between(S.shade);
      this.smoke.emit({ position: _p, velocity: _v, size: between(S.size), grow: between(S.grow), life: between(S.life), color: _smokeTint.setRGB(shade, shade * 0.92, shade * 0.85), alpha: S.alpha });
    }
    patch.embers += FIRE.sparks.embers * strength * dt;
    while (patch.embers >= 1) {
      patch.embers--;
      this.spot(patch, _p);
      _v.set((Math.random() - 0.5) * 2, between(FIRE.sparks.emberSpeed), (Math.random() - 0.5) * 2).addScaledVector(smokeWind, 0.3);
      this.sparks.emit({ position: _p, velocity: _v, life: between(FIRE.sparks.life) });
    }
    patch.drift += FIRE.drift.rate * strength * dt;
    while (patch.drift >= 1) {
      patch.drift--;
      this.spot(patch, _p);
      _p.y += 0.3;
      this.emitDrift(_p);
    }
  }

  /** A random spot on `patch`, on the ground: thinner toward its ends, so it frays out. */
  private spot(patch: Patch, out: THREE.Vector3): THREE.Vector3 {
    const along = (Math.random() + Math.random()) / 2;
    const across = (Math.random() - 0.5) * patch.breadth * Math.sin(Math.PI * along) * 2;
    out.copy(patch.at).addScaledVector(patch.heading, along * patch.length);
    out.x += -patch.heading.z * across;
    out.z += patch.heading.x * across;
    out.y = this.field.quickHeight(out.x, out.z);
    return out;
  }
}
