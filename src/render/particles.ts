import * as THREE from 'three';
import { GRAVITY } from '../constants';
import type { TerrainField } from '../world/terrainField';
import { softDotTexture } from './smoke';

export interface ParticleOptions {
  capacity: number;
  blending: THREE.Blending;
  /** Fraction of world gravity the particles feel. */
  gravity: number;
  /** Air drag (1/s): high for powder snow, low for sparks. */
  drag: number;
  /** The air they drift with (m/s): drag pulls them toward it rather than to a stop. */
  wind?: THREE.Vector3;
  /**
   * Share of their life they stay fully opaque before fading out, eased in and out so they thin
   * away gently to nothing (without it they fade all along).
   */
  hold?: number;
  /**
   * Billows: each puff lit `shade` lighter at its top and as much darker at its bottom (they're
   * unlit otherwise: a lit top and shaded underside makes a round puff), and `firm` (0..1) of the
   * way to a solid body with only a soft rim (else soft from the middle out: overlapping, they
   * melt into an even haze). A fading puff loses its body as it thins (under half opaque), so it
   * dissolves rather than fading as a blob.
   */
  shade?: number;
  firm?: number;
  /**
   * Drawn as camera-facing quads instead of points: a GPU draws a point only up to a fixed size in
   * pixels, so big puffs near the camera (a dust plume swelling to metres across) stop growing on
   * screen. Quads cost a little more per particle.
   */
  quads?: boolean;
  /** When they're drawn among the see-through things, if not PARTICLES_ORDER's turn. */
  renderOrder?: number;
}

export interface Emission {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  /** World-space size at birth and growth per second. */
  size: number;
  grow: number;
  life: number;
  color: THREE.Color;
  alpha: number;
}

/** When particles are drawn among the see-through things (see the constructor). */
const PARTICLES_ORDER = 1;

const VERTEX = /* glsl */ `
  attribute float size;
  attribute float alpha;
  attribute vec3 tint;
  uniform float halfHeight;
  varying float vAlpha;
  varying vec3 vTint;
  #include <fog_pars_vertex>
  void main() {
    vAlpha = alpha;
    vTint = tint;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    // World-space size → pixels for this perspective camera.
    gl_PointSize = size * projectionMatrix[1][1] * halfHeight / -mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

/** For `quads`: one camera-facing square per particle, `size` m across round its centre. */
const QUAD_VERTEX = /* glsl */ `
  attribute vec3 center;
  attribute float size;
  attribute float alpha;
  attribute vec3 tint;
  varying float vAlpha;
  varying vec3 vTint;
  varying vec2 vCoord;
  #include <fog_pars_vertex>
  void main() {
    vAlpha = alpha;
    vTint = tint;
    // As gl_PointCoord: 0..1 across, y from the top down.
    vCoord = vec2(position.x + 0.5, 0.5 - position.y);
    vec4 mvPosition = modelViewMatrix * vec4(center, 1.0);
    mvPosition.xy += position.xy * size;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const FRAGMENT = /* glsl */ `
  #ifdef QUADS
  varying vec2 vCoord;
  #define COORD vCoord
  #else
  #define COORD gl_PointCoord
  #endif
  uniform sampler2D map;
  uniform float shade;
  uniform float firm;
  varying float vAlpha;
  varying vec3 vTint;
  #include <fog_pars_fragment>
  void main() {
    float a = texture2D(map, COORD).a;
    a = mix(a, smoothstep(0.0, 0.5, a), firm * smoothstep(0.0, 0.5, vAlpha)) * vAlpha;
    if (a < 0.01) discard;
    // COORD.y runs from the sprite's top (0) to its bottom (1).
    gl_FragColor = vec4(vTint * (1.0 + shade * (1.0 - 2.0 * COORD.y)), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

/**
 * Cheap world-space point particles (one draw call): CPU-simulated with
 * gravity and drag, settling on the analytic terrain, fading out over life.
 */
export class Particles {
  private count = 0;
  private readonly position: Float32Array;
  private readonly velocity: Float32Array;
  private readonly size: Float32Array;
  private readonly grow: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly alpha: Float32Array;
  private readonly baseAlpha: Float32Array;
  private readonly tint: Float32Array;
  private readonly geometry: THREE.BufferGeometry | THREE.InstancedBufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  /** The attribute the particles' positions go in: `position` for points, `center` for quads. */
  private readonly positionName: string;

  constructor(
    scene: THREE.Scene,
    private readonly field: TerrainField,
    private readonly opts: ParticleOptions,
  ) {
    const n = opts.capacity;
    this.position = new Float32Array(n * 3);
    this.velocity = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.grow = new Float32Array(n);
    this.age = new Float32Array(n);
    this.life = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.baseAlpha = new Float32Array(n);
    this.tint = new Float32Array(n * 3);
    const quads = !!opts.quads;
    const dynamic = (array: Float32Array, size: number) =>
      (quads ? new THREE.InstancedBufferAttribute(array, size) : new THREE.BufferAttribute(array, size)).setUsage(THREE.DynamicDrawUsage);
    if (quads) {
      const geometry = new THREE.InstancedBufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
      geometry.setIndex([0, 1, 2, 0, 2, 3]);
      geometry.instanceCount = 0;
      this.geometry = geometry;
      this.positionName = 'center';
    } else {
      this.geometry = new THREE.BufferGeometry();
      this.geometry.setDrawRange(0, 0);
      this.positionName = 'position';
    }
    this.geometry.setAttribute(this.positionName, dynamic(this.position, 3));
    this.geometry.setAttribute('size', dynamic(this.size, 1));
    this.geometry.setAttribute('alpha', dynamic(this.alpha, 1));
    this.geometry.setAttribute('tint', dynamic(this.tint, 3));

    this.material = new THREE.ShaderMaterial({
      defines: quads ? { QUADS: '' } : {},
      vertexShader: quads ? QUAD_VERTEX : VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { map: { value: null }, halfHeight: { value: 400 }, shade: { value: opts.shade ?? 0 }, firm: { value: opts.firm ?? 0 } },
      ]),
      fog: true,
      transparent: true,
      depthWrite: false,
      blending: opts.blending,
    });
    this.material.uniforms.map.value = softDotTexture();
    const object = quads ? new THREE.Mesh(this.geometry, this.material) : new THREE.Points(this.geometry, this.material);
    object.frustumCulled = false;
    // After the other see-through things, the cars' glass above all: they're sorted by their
    // object's origin, which for one cloud of particles lies at the world's middle, so they would
    // count as furthest and go first, and glass in the cloud would be drawn over it. Glass keeps
    // its depth, so particles behind it stay hidden. Before the falling snow (renderOrder 10).
    object.renderOrder = opts.renderOrder ?? PARTICLES_ORDER;
    scene.add(object);
  }

  emit(e: Emission): void {
    // When full, overwrite a random live particle rather than dropping the new one.
    const i = this.count < this.opts.capacity ? this.count++ : Math.floor(Math.random() * this.opts.capacity);
    e.position.toArray(this.position, i * 3);
    e.velocity.toArray(this.velocity, i * 3);
    e.color.toArray(this.tint, i * 3);
    this.size[i] = e.size;
    this.grow[i] = e.grow;
    this.age[i] = 0;
    this.life[i] = e.life;
    this.baseAlpha[i] = e.alpha;
  }

  /**
   * @param halfHeight half the drawing-buffer height in pixels (for point sizing)
   * @param clear how clear of solid things a particle at (x, y, z), `radius` m round, is: 0 (into
   *   one) .. 1 (clear); it shows that much. A flat sprite cutting through a solid shows a hard edge.
   */
  update(dt: number, halfHeight: number, clear?: (x: number, y: number, z: number, radius: number) => number): void {
    this.material.uniforms.halfHeight.value = halfHeight;
    const g = GRAVITY * this.opts.gravity * dt;
    const keep = Math.max(0, 1 - this.opts.drag * dt);
    const wind = this.opts.wind;
    const hold = this.opts.hold;
    let i = 0;
    while (i < this.count) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        this.moveLast(i);
        continue;
      }
      const o = i * 3;
      this.velocity[o + 1] -= g;
      for (let k = 0; k < 3; k++) {
        const air = wind ? wind.getComponent(k) : 0;
        this.velocity[o + k] = air + (this.velocity[o + k] - air) * keep;
        this.position[o + k] += this.velocity[o + k] * dt;
      }
      // Settle on the snow instead of falling through it.
      const ground = this.field.quickHeight(this.position[o], this.position[o + 2]) + 0.05;
      if (this.position[o + 1] < ground) {
        this.position[o + 1] = ground;
        this.velocity[o] *= 0.3;
        this.velocity[o + 1] = 0;
        this.velocity[o + 2] *= 0.3;
      }
      this.size[i] += this.grow[i] * dt;
      const t = this.age[i] / this.life[i];
      const fade = hold === undefined ? 1 - t : 1 - THREE.MathUtils.smoothstep(t, hold, 1);
      this.alpha[i] = this.baseAlpha[i] * fade * Math.min(1, t * 10 + 0.3);
      if (clear) this.alpha[i] *= clear(this.position[o], this.position[o + 1], this.position[o + 2], this.size[i] / 2);
      i++;
    }
    if (this.geometry instanceof THREE.InstancedBufferGeometry) this.geometry.instanceCount = this.count;
    else this.geometry.setDrawRange(0, this.count);
    for (const name of [this.positionName, 'size', 'alpha', 'tint']) this.geometry.getAttribute(name).needsUpdate = true;
  }

  /** Removes particle i by moving the last live particle into its slot. */
  private moveLast(i: number): void {
    const last = --this.count;
    if (i === last) return;
    for (let k = 0; k < 3; k++) {
      this.position[i * 3 + k] = this.position[last * 3 + k];
      this.velocity[i * 3 + k] = this.velocity[last * 3 + k];
      this.tint[i * 3 + k] = this.tint[last * 3 + k];
    }
    this.size[i] = this.size[last];
    this.grow[i] = this.grow[last];
    this.age[i] = this.age[last];
    this.life[i] = this.life[last];
    this.alpha[i] = this.alpha[last];
    this.baseAlpha[i] = this.baseAlpha[last];
  }
}
