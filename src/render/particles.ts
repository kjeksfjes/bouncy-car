import * as THREE from 'three';
import { GRAVITY } from '../constants';
import type { TerrainField } from '../world/terrainField';
import { softDotTexture } from './smoke';
import { puffSquare, smokeBody } from './smokeBody';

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
   * Floating dust: meeting the ground, it slides on over it (keeping its sideways speed, so a wind
   * up a slope carries it up the slope) instead of stopping there, its middle kept `glide` m above
   * it, so the ground doesn't cut a puff through the middle in a hard line (only its soft rim).
   * Without it, a particle comes to rest on the ground.
   */
  glide?: number;
  /**
   * Heavy bits (thrown sand): once come to rest on the ground they're part of it, so they fade out
   * over this many s (else they'd sit there as discs, half sunk into it, for the rest of their life).
   */
  landFade?: number;
  /**
   * Share of their life they stay fully opaque before fading out, eased in and out so they thin
   * away gently to nothing (without it they fade all along).
   */
  hold?: number;
  /**
   * Billows: each puff lit `shade` lighter at its top and as much darker at its bottom (they're
   * unlit otherwise: a lit top and shaded underside makes a round puff), and `firm` (0..1) of the
   * way to a solid body with only a soft rim (else soft from the middle out: overlapping, they
   * melt into an even haze). With `dissolve`, a fading puff loses its body, its light and shade
   * and its rounded middle as it thins (under half opaque): it turns into an even haze rather than
   * fading as a puff.
   */
  shade?: number;
  firm?: number;
  dissolve?: boolean;
  /**
   * Drawn as camera-facing quads instead of points: a GPU draws a point only up to a fixed size in
   * pixels, so big puffs near the camera (a dust plume swelling to metres across) stop growing on
   * screen. Quads cost a little more per particle.
   */
  quads?: boolean;
  /**
   * Older ones spread faster: growth × (1 + `swell` × age in s), so a puff keeps its size near where
   * it started and later widens out into a thin haze.
   */
  swell?: number;
  /**
   * Drawn far to near from the eye given to update, by how far their near side is (their middle's
   * distance less their radius), so nearer ones cover farther ones (else in the order they came).
   * By the near side, not the middle: a big puff of haze wrapped round a small dense one is drawn
   * after it and veils it, as the haze in front of it would, where by their middles the small one
   * would count as nearer and show over the haze. Costs a sort per frame.
   */
  sort?: boolean;
  /**
   * Smoke, dust or powder: drawn melted together with all the other smoke, lit as one body (see
   * SmokeBody). `shade`, `dissolve`, `sort` and `renderOrder` then only count while that's off.
   */
  body?: boolean;
  /** Faded out nearer the camera than the second distance (m), gone by the first (they'd show as big specks on the lens). */
  nearFade?: readonly [number, number];
  /** Solid bits: one that gets into something solid (`clear` in update gives 0) is gone, rather than hidden until it's out again. */
  stopped?: boolean;
  /** When they're drawn among the see-through things, if not PARTICLES_ORDER's turn. */
  renderOrder?: number;
  /**
   * Sand's texture rather than a smooth blob: grain-sized light and dark over each particle, grains
   * about `size` m across (staying that size as it grows), `shade` lighter or darker, and a grainy
   * fringe where it thins; `depth` (0..1) of it in all (settable later, see grainDepth). Only up
   * close: full nearer the camera than `near[0]` m, gone by `near[1]` (and where the grains come
   * out under a pixel, else they'd shimmer).
   */
  grainy?: { size: number; depth: number; shade: number; near: readonly [number, number] };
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
  /** What it is, for whoever watches the particles (see LensWatch): a number of their own; 0 if not given. */
  tag?: number;
}

/**
 * Watching for particles flying into the camera's lens (see Particles.lens): each one that passes
 * through the plane `depth` m in front of `eye` (looking along `forward`, a unit vector) toward it
 * goes to `hit`, with where it crossed, its tag (see Emission.tag) and its colour. Where it was is
 * measured from where the camera was (`lastEye`, `lastForward`): a camera driving into hanging
 * powder meets it as surely as powder flying into the camera.
 */
export interface LensWatch {
  eye: THREE.Vector3;
  forward: THREE.Vector3;
  lastEye: THREE.Vector3;
  lastForward: THREE.Vector3;
  depth: number;
  hit: (x: number, y: number, z: number, tag: number, r: number, g: number, b: number) => void;
}

/** How far (m) a particle moves sideways before the ground under it is looked up again (see Particles.ground). */
const GROUND_RECHECK = 0.1;

/** When particles are drawn among the see-through things (see the constructor). */
const PARTICLES_ORDER = 1;

const VERTEX = /* glsl */ `
  attribute float size;
  attribute float alpha;
  attribute vec3 tint;
  uniform float halfHeight;
  uniform vec2 nearFade;
  varying float vAlpha;
  varying vec3 vTint;
  #ifdef GRAINY
  attribute float seed;
  uniform vec3 grainy;
  varying float vCells;
  varying float vSeed;
  varying float vDepth;
  #endif
  #include <fog_pars_vertex>
  void main() {
    vAlpha = alpha;
    vTint = tint;
    #ifdef GRAINY
    vCells = size / grainy.x;
    vSeed = seed;
    #endif
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    #ifdef GRAINY
    vDepth = -mvPosition.z;
    #endif
    // Near the camera, faded out (see nearFade; none set: 0, 0).
    if ( nearFade.y > 0.0 ) vAlpha *= smoothstep( nearFade.x, nearFade.y, -mvPosition.z );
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
  #ifdef GRAINY
  attribute float seed;
  uniform vec3 grainy;
  varying float vCells;
  varying float vSeed;
  varying float vDepth;
  #endif
  #include <fog_pars_vertex>
  void main() {
    vAlpha = alpha;
    vTint = tint;
    #ifdef GRAINY
    vCells = size / grainy.x;
    vSeed = seed;
    #endif
    // As gl_PointCoord: 0..1 across, y from the top down.
    vCoord = vec2(position.x + 0.5, 0.5 - position.y);
    vec4 mvPosition = modelViewMatrix * vec4(center, 1.0);
    #ifdef GRAINY
    vDepth = -mvPosition.z;
    #endif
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
  uniform float dissolve;
  varying float vAlpha;
  varying vec3 vTint;
  #ifdef GRAINY
  uniform vec3 grainy;
  uniform vec2 grainNear;
  varying float vCells;
  varying float vSeed;
  varying float vDepth;
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  // Smooth random 0..1 over a grid (one value per grain, blended between them).
  float grainNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + 1.0), f.x), f.y);
  }
  #endif
  #include <fog_pars_fragment>
  void main() {
    float a = texture2D(map, COORD).a;
    // How much of a puff it still is: thinning, it turns to haze.
    float puff = mix(1.0, smoothstep(0.0, 0.5, vAlpha), dissolve);
    // Haze: no rounded middle, a broad even spread with a long soft edge.
    float haze = smoothstep(0.0, 0.7, a);
    a = mix(haze, mix(a, smoothstep(0.0, 0.5, a), firm), puff) * vAlpha;
    vec3 tint = vTint;
    #ifdef GRAINY
    // Sand's texture over the sprite, shifted per particle: grain-sized light and dark, a finer
    // turned layer over it so no rows show.
    vec2 gp = COORD * vCells + vSeed * vec2(71.3, 37.9);
    float n = 0.6 * grainNoise(gp) + 0.4 * grainNoise(mat2(0.8, -0.6, 0.6, 0.8) * gp * 2.3 + 13.7);
    n = clamp((n - 0.5) * 2.2, -1.0, 1.0);
    // Grains under a pixel would shimmer: smooth there.
    float px = 1.0 / max(fwidth(gp.x), 1e-4);
    float g = grainy.y * smoothstep(0.7, 1.5, px) * (1.0 - smoothstep(grainNear.x, grainNear.y, vDepth));
    tint *= 1.0 + grainy.z * g * n;
    // A grainy fringe rather than a smooth blur: where it thins, it thins in grains.
    a = clamp(a * (1.0 + 0.6 * g * n * (1.0 - smoothstep(0.3, 0.8, a / max(vAlpha, 1e-3)))), 0.0, 1.0);
    #endif
    if (a < 0.01) discard;
    // COORD.y runs from the sprite's top (0) to its bottom (1).
    gl_FragColor = vec4(tint * (1.0 + shade * puff * (1.0 - 2.0 * COORD.y)), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

/**
 * Cheap world-space point particles (one draw call): CPU-simulated with
 * gravity and drag, settling on the analytic terrain, fading out over life.
 */
export class Particles {
  /** Watching for particles flying into the camera's lens this update, or not (null). */
  lens: LensWatch | null = null;
  private count = 0;
  private readonly position: Float32Array;
  private readonly velocity: Float32Array;
  private readonly size: Float32Array;
  private readonly grow: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  /**
   * The ground's height under each particle and where it was looked up (x, z): looked up again
   * only once the particle has moved GROUND_RECHECK m from there (most of a particle's life is
   * spent resting or drifting slowly).
   */
  private readonly ground: Float32Array;
  private readonly groundAt: Float32Array;
  /** How long (s) each has rested on the ground, or −1 while it hasn't (see landFade). */
  private readonly rested: Float32Array;
  private readonly alpha: Float32Array;
  private readonly baseAlpha: Float32Array;
  private readonly tint: Float32Array;
  /** Each particle's tag (see Emission.tag). */
  private readonly tag: Uint8Array;
  /** With `grainy`: each particle's own random shift of its grains. */
  private readonly seed?: Float32Array;
  private readonly geometry: THREE.BufferGeometry | THREE.InstancedBufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  /** The attribute the particles' positions go in: `position` for points, `center` for quads. */
  private readonly positionName: string;
  /** With `sort`: what's drawn, in drawing order (copied from the particles each frame), and the order. */
  private readonly drawn?: { position: Float32Array; size: Float32Array; alpha: Float32Array; tint: Float32Array; far: Float32Array; order: number[] };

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
    this.ground = new Float32Array(n);
    this.groundAt = new Float32Array(n * 2);
    this.rested = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.baseAlpha = new Float32Array(n);
    this.tint = new Float32Array(n * 3);
    this.tag = new Uint8Array(n);
    if (opts.grainy) {
      if (opts.sort) throw new Error('grainy particles are not sorted');
      this.seed = new Float32Array(n);
    }
    const quads = !!opts.quads || !!opts.body;
    const dynamic = (array: Float32Array, size: number) =>
      (quads ? new THREE.InstancedBufferAttribute(array, size) : new THREE.BufferAttribute(array, size)).setUsage(THREE.DynamicDrawUsage);
    if (quads) {
      this.geometry = puffSquare();
      this.positionName = 'center';
    } else {
      this.geometry = new THREE.BufferGeometry();
      this.geometry.setDrawRange(0, 0);
      this.positionName = 'position';
    }
    if (opts.sort) {
      this.drawn = {
        position: new Float32Array(n * 3),
        size: new Float32Array(n),
        alpha: new Float32Array(n),
        tint: new Float32Array(n * 3),
        far: new Float32Array(n),
        order: [],
      };
    }
    const shown = this.drawn ?? { position: this.position, size: this.size, alpha: this.alpha, tint: this.tint };
    this.geometry.setAttribute(this.positionName, dynamic(shown.position, 3));
    this.geometry.setAttribute('size', dynamic(shown.size, 1));
    this.geometry.setAttribute('alpha', dynamic(shown.alpha, 1));
    this.geometry.setAttribute('tint', dynamic(shown.tint, 3));
    if (this.seed) this.geometry.setAttribute('seed', dynamic(this.seed, 1));

    this.material = new THREE.ShaderMaterial({
      defines: { ...(quads ? { QUADS: '' } : {}), ...(opts.grainy ? { GRAINY: '' } : {}) },
      vertexShader: quads ? QUAD_VERTEX : VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { map: { value: null }, halfHeight: { value: 400 }, shade: { value: opts.shade ?? 0 }, firm: { value: opts.firm ?? 0 }, dissolve: { value: opts.dissolve ? 1 : 0 },
          nearFade: { value: new THREE.Vector2(...(opts.nearFade ?? [0, 0])) },
          grainy: { value: new THREE.Vector3(opts.grainy?.size ?? 1, opts.grainy?.depth ?? 0, opts.grainy?.shade ?? 0) },
          grainNear: { value: new THREE.Vector2(...(opts.grainy?.near ?? [0, 0])) },
        },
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
    if (opts.body) smokeBody.add(this.geometry as THREE.InstancedBufferGeometry, opts.firm ?? 0, object);
  }

  emit(e: Emission): void {
    // When full, overwrite a live one rather than dropping the new one: the faintest of a few.
    let i = this.count;
    if (i < this.opts.capacity) this.count++;
    else {
      i = Math.floor(Math.random() * this.count);
      for (let k = 0; k < 11; k++) {
        const other = Math.floor(Math.random() * this.count);
        if (this.alpha[other] < this.alpha[i]) i = other;
      }
    }
    this.alpha[i] = e.alpha;
    e.position.toArray(this.position, i * 3);
    e.velocity.toArray(this.velocity, i * 3);
    e.color.toArray(this.tint, i * 3);
    this.size[i] = e.size;
    this.grow[i] = e.grow;
    this.age[i] = 0;
    this.life[i] = e.life;
    this.baseAlpha[i] = e.alpha;
    this.tag[i] = e.tag ?? 0;
    this.rested[i] = -1;
    if (this.seed) this.seed[i] = Math.random();
    this.lookUpGround(i);
  }

  private lookUpGround(i: number): void {
    const x = this.position[i * 3];
    const z = this.position[i * 3 + 2];
    this.ground[i] = this.field.quickHeight(x, z) + 0.05;
    this.groundAt[i * 2] = x;
    this.groundAt[i * 2 + 1] = z;
  }

  /** With `grainy`: how much (0..1) of sand's texture the particles show. */
  set grainDepth(depth: number) {
    this.material.uniforms.grainy.value.y = depth;
  }

  /**
   * How many screens' worth of them `camera` sees: each one's square on screen (`size` across,
   * clipped to the screen) as a share of the screen, summed. What they cost to draw grows with it,
   * as every pixel of every one is blended in, seen through or not. As of the camera's last render.
   */
  screensCovered(camera: THREE.PerspectiveCamera): number {
    const m = camera.matrixWorldInverse.elements;
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    let screens = 0;
    for (let i = 0; i < this.count; i++) {
      const x = this.position[i * 3];
      const y = this.position[i * 3 + 1];
      const z = this.position[i * 3 + 2];
      // In the camera's view: across, up, and how far ahead.
      const depth = -(m[2] * x + m[6] * y + m[10] * z + m[14]);
      if (depth <= 0.05) continue;
      const across = m[0] * x + m[4] * y + m[8] * z + m[12];
      const up = m[1] * x + m[5] * y + m[9] * z + m[13];
      const halfUp = tan * depth;
      const halfAcross = halfUp * camera.aspect;
      const r = this.size[i] / 2;
      const w = Math.min(across + r, halfAcross) - Math.max(across - r, -halfAcross);
      const h = Math.min(up + r, halfUp) - Math.max(up - r, -halfUp);
      if (w > 0 && h > 0) screens += (w * h) / (4 * halfAcross * halfUp);
    }
    return screens;
  }

  /**
   * @param halfHeight half the drawing-buffer height in pixels (for point sizing)
   * @param clear how clear of solid things a particle at (x, y, z), `radius` m round, is: 0 (into
   *   one) .. 1 (clear); it shows that much. A flat sprite cutting through a solid shows a hard edge.
   * @param eye where they're seen from, for `sort`
   */
  update(dt: number, halfHeight: number, clear?: (x: number, y: number, z: number, radius: number) => number, eye?: THREE.Vector3): void {
    this.material.uniforms.halfHeight.value = halfHeight;
    const g = GRAVITY * this.opts.gravity * dt;
    const keep = Math.max(0, 1 - this.opts.drag * dt);
    const wind = this.opts.wind;
    const hold = this.opts.hold;
    const swell = this.opts.swell ?? 0;
    const airX = wind ? wind.x : 0;
    const airY = wind ? wind.y : 0;
    const airZ = wind ? wind.z : 0;
    const recheck = GROUND_RECHECK * GROUND_RECHECK;
    const glide = this.opts.glide;
    const landFade = this.opts.landFade;
    const rested = this.rested;
    const ground = this.ground;
    const groundAt = this.groundAt;
    const lens = this.lens;
    let i = 0;
    while (i < this.count) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i] || (landFade !== undefined && rested[i] >= landFade)) {
        this.moveLast(i);
        continue;
      }
      const o = i * 3;
      const v = this.velocity;
      const pos = this.position;
      const x0 = pos[o];
      const y0 = pos[o + 1];
      const z0 = pos[o + 2];
      v[o] = airX + (v[o] - airX) * keep;
      v[o + 1] = airY + (v[o + 1] - g - airY) * keep;
      v[o + 2] = airZ + (v[o + 2] - airZ) * keep;
      pos[o] += v[o] * dt;
      pos[o + 1] += v[o + 1] * dt;
      pos[o + 2] += v[o + 2] * dt;
      // Settle on the ground instead of falling through it.
      const dx = pos[o] - groundAt[i * 2];
      const dz = pos[o + 2] - groundAt[i * 2 + 1];
      if (dx * dx + dz * dz > recheck) this.lookUpGround(i);
      const floor = glide === undefined ? ground[i] : ground[i] + glide;
      if (pos[o + 1] < floor) {
        pos[o + 1] = floor;
        if (glide !== undefined) {
          if (v[o + 1] < 0) v[o + 1] = 0;
        } else {
          v[o] *= 0.3;
          v[o + 1] = 0;
          v[o + 2] *= 0.3;
          if (rested[i] < 0) rested[i] = 0;
        }
      }
      if (lens) {
        const f = lens.forward;
        const e0 = lens.lastEye;
        const f0 = lens.lastForward;
        const before = (x0 - e0.x) * f0.x + (y0 - e0.y) * f0.y + (z0 - e0.z) * f0.z;
        const after = (pos[o] - lens.eye.x) * f.x + (pos[o + 1] - lens.eye.y) * f.y + (pos[o + 2] - lens.eye.z) * f.z;
        if (before > lens.depth && after <= lens.depth) {
          const t = (before - lens.depth) / (before - after);
          const tint = this.tint;
          lens.hit(x0 + (pos[o] - x0) * t, y0 + (pos[o + 1] - y0) * t, z0 + (pos[o + 2] - z0) * t, this.tag[i], tint[o], tint[o + 1], tint[o + 2]);
        }
      }
      this.size[i] += this.grow[i] * dt * (1 + swell * this.age[i]);
      const t = this.age[i] / this.life[i];
      const fade = hold === undefined ? 1 - t : 1 - THREE.MathUtils.smoothstep(t, hold, 1);
      this.alpha[i] = this.baseAlpha[i] * fade * Math.min(1, t * 10 + 0.3);
      if (landFade !== undefined && rested[i] >= 0) {
        rested[i] += dt;
        this.alpha[i] *= Math.max(0, 1 - rested[i] / landFade);
      }
      if (clear) {
        const shows = clear(this.position[o], this.position[o + 1], this.position[o + 2], this.size[i] / 2);
        if (shows <= 0 && this.opts.stopped) {
          this.moveLast(i);
          continue;
        }
        this.alpha[i] *= shows;
      }
      i++;
    }
    if (this.drawn && eye) this.drawFarToNear(eye);
    if (this.geometry instanceof THREE.InstancedBufferGeometry) this.geometry.instanceCount = this.count;
    else this.geometry.setDrawRange(0, this.count);
    // Only the live part of the buffers goes up (none with none live: nothing's drawn).
    if (this.count === 0) return;
    for (const name of [this.positionName, 'size', 'alpha', 'tint', ...(this.seed ? ['seed'] : [])]) {
      const attribute = this.geometry.getAttribute(name) as THREE.BufferAttribute;
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, this.count * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }

  /** Copies the particles into the drawn buffers, the farthest near side from `eye` first (see `sort`). */
  private drawFarToNear(eye: THREE.Vector3): void {
    const d = this.drawn!;
    const order = d.order;
    order.length = this.count;
    for (let i = 0; i < this.count; i++) {
      order[i] = i;
      const o = i * 3;
      d.far[i] = Math.hypot(this.position[o] - eye.x, this.position[o + 1] - eye.y, this.position[o + 2] - eye.z) - this.size[i] / 2;
    }
    // The body sorts all its clouds' puffs together itself.
    if (!this.opts.body || !smokeBody.on) order.sort((a, b) => d.far[b] - d.far[a]);
    for (let k = 0; k < this.count; k++) {
      const i = order[k];
      for (let c = 0; c < 3; c++) {
        d.position[k * 3 + c] = this.position[i * 3 + c];
        d.tint[k * 3 + c] = this.tint[i * 3 + c];
      }
      d.size[k] = this.size[i];
      d.alpha[k] = this.alpha[i];
    }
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
    this.tag[i] = this.tag[last];
    this.rested[i] = this.rested[last];
    this.ground[i] = this.ground[last];
    this.groundAt[i * 2] = this.groundAt[last * 2];
    this.groundAt[i * 2 + 1] = this.groundAt[last * 2 + 1];
    if (this.seed) this.seed[i] = this.seed[last];
  }
}
