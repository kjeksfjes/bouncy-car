import * as THREE from 'three';
import { NOISE_GLSL } from '../vehicle/shaderNoise';
import { DESERT_WIND } from '../world/biome';
import type { TerrainField } from '../world/terrainField';
import { Particles } from './particles';
import { SUN_DIR } from './stage';

/**
 * Dust devils: small whirlwinds of dust over the hot desert on calm, clear days (a storm's wind
 * breaks them up, so none while a sandstorm's gloom is about: see DustDevils.update). Now and
 * then (`every` s apart on average, `first` s till the first has risen in view, so one shows soon
 * in the desert, before the sandstorm; at most `max` at once) one rises `distance` m (min..max) off
 * (well ahead: driving, the camera soon passes what rises beside it; past the far end the haze
 * hides it), always on the downhill side, where the run goes: `inView` of them within `ahead` rad
 * of the way the camera looks, the rest (and all while it looks uphill) anywhere within `downhill`
 * rad of straight down the slope (the first always in view, unless it looks uphill), on the desert's sand; it drifts with the desert
 * wind at `speed` m/s (min..max), wandering by `wander` rad, and lives `life` s (min..max),
 * coming and going over `fade` s (in, out). Gone past `gone` m from the camera, or once it's
 * more than `behind` m uphill of the camera (passed on the way down: it would only hold back new
 * ones; by the slope, not the way the camera looks, so a spin or a look round keeps it).
 *
 * Each its own size: `size` (min..max, most of them small: by the square of a uniform draw) ×
 * the sizes below, which are a size 1's, each ± `vary` on top so no two are alike. A column of
 * dust `height` m tall, `foot` m across at its foot over a skirt `skirt` × as wide that settles
 * into it over its lowest `skirtShare` of its height (at least `skirtHigh` m), going on `sink` m down into the ground (so the ground hides its foot as it
 * hides anything, whatever its slope), densest low down (`footDense` × more), flaring to `top` m
 * across, thinning out over its upper part (from `thin` of its height); leaning
 * downwind `lean` m per m up and snaking more the higher (`snake`: m, at the top). Its dust is
 * carried round (`spin` rad/s, min..max) and up (`rise` m/s), in streaks winding up it, thickest
 * through its middle (as a column seen through is), `opacity` at most; coloured as the cars'
 * dust plume is (the sand's dust at its foot, in the sun: see Juice.dustAt, looked up every
 * `recolour` s and eased toward over `ease` s, so it never jumps), `lit` × that on the sun's side
 * and `shade` × on the other. It fades out as the camera enters it, from
 * `near[1]` × its radius there (at that height) from its middle to `near[0]` ×: seen from inside, a
 * strip has no inside. Feel values.
 */
const DEVILS = {
  every: 70,
  first: 40,
  max: 2,
  distance: [350, 850] as const,
  ahead: 0.45,
  inView: 0.75,
  downhill: 1.4,
  speed: [2, 5] as const,
  wander: 0.6,
  life: [70, 160] as const,
  fade: [4, 15] as const,
  gone: 1100,
  behind: 200,
  size: [0.25, 1.5] as const,
  vary: 0.15,
  height: 100,
  foot: 8,
  skirt: 2.5,
  skirtHigh: 4,
  skirtShare: 0.15,
  sink: 10,
  footDense: 0.7,
  /**
   * The dust it churns up round its foot: `rate` puffs a second, thrown out from `ring` m round its
   * middle (× its foot's width) whirling round at `whirl` m/s (min..max, its way round) and out at
   * `out`, rising `up` m/s; `size` m across (min..max), growing `grow` m/s, living `life` s at
   * `alpha` (× how far it has come or gone), slowed by the air (`drag`, 1/s). Coloured between its
   * shade and lit colours.
   */
  puffs: {
    rate: 30,
    ring: 1,
    whirl: [4, 8] as const,
    out: [0.5, 2] as const,
    up: [0.3, 1.5] as const,
    size: [4, 9] as const,
    grow: [2, 4] as const,
    life: [3, 6] as const,
    alpha: 0.6,
    drag: 0.8,
  },
  /**
   * Grit whirled round its lower part and flung out: `rate` specks a second (× its size), from
   * `from` × its foot's width out (min..max) and up to `high` m up (× its size), whirling round at
   * `whirl` m/s and out at `out`, rising `up` m/s (min..max each), falling back at `gravity` of
   * gravity through air slowing them by `drag`; `size` m across (min..max), `colour`, living `life` s.
   */
  grit: {
    rate: 14,
    from: [0.8, 2.5] as const,
    high: 40,
    whirl: [8, 14] as const,
    out: [2, 5] as const,
    up: [1, 5] as const,
    gravity: 0.25,
    drag: 0.4,
    size: [0.12, 0.3] as const,
    colour: new THREE.Color('#6e5038'),
    alpha: 0.85,
    life: [2, 4] as const,
  },
  top: 28,
  /** How the column flares toward its top: its width added by k^`flare` (k up it, 0..1), so it stays a narrow neck low down. */
  flare: 1.6,
  thin: 0.45,
  lean: 0.15,
  snake: 10,
  /** How far its dust winds round per m up (rad), and how strong the spiral bands that wind with it are. */
  twist: 0.04,
  bands: 0,
  /** How far its rim is eaten into by its dust (so its edge is torn, not a soft blur). */
  torn: 0.15,
  /** Its dust's colour, the sand's dust deepened and warmed by this (it's thick, not a thin haze). */
  warm: new THREE.Color(0.97, 0.84, 0.66),
  spin: [1.2, 2.5] as const,
  rise: [3, 6] as const,
  opacity: 0.92,
  lit: 1.05,
  shade: 0.62,
  recolour: 1,
  ease: 3,
  near: [0.6, 1.2] as const,
};

/** Segments up a column (its strip bends along them). */
const SEGMENTS = 32;

const f = (n: number) => n.toFixed(4);

const VERTEX = /* glsl */ `
  uniform vec3 base;
  uniform float height;
  uniform vec3 widths;
  uniform vec2 lean;
  uniform float time;
  uniform float seed;
  uniform vec3 sunDir;
  varying vec2 vAcross;
  varying float vUp;
  varying float vSunSide;
  varying float vEye;
  varying float vRadius;
  #include <fog_pars_vertex>
  uniform float sink;
  uniform float snake;
  void main() {
    // From 'sink' m down in the ground to its top: h m above the ground, k of its height up.
    float h = position.y * ( height + sink ) - sink;
    float k = max( h, 0.0 ) / height;
    // Snaking, more the higher up, and leaning downwind.
    vec2 bend = vec2( sin( h * 0.06 + time * 0.7 + seed ), cos( h * 0.05 - time * 0.55 + seed * 1.7 ) ) * snake * pow( k, 1.2 );
    vec3 middle = base + vec3( lean.x * max( h, 0.0 ) + bend.x, h, lean.y * max( h, 0.0 ) + bend.y );
    // Facing the camera about its upright axis.
    vec3 toEye = cameraPosition - middle;
    vec3 side = normalize( vec3( -toEye.z, 0.0, toEye.x ) + vec3( 1e-5, 0.0, 0.0 ) );
    // A skirt at the foot settling into the column, flaring out above.
    float settle = max( ${f(DEVILS.skirtHigh)}, ${f(DEVILS.skirtShare)} * height );
    float width = mix( widths.x, widths.y, smoothstep( 0.0, settle, max( h, 0.0 ) ) ) + ( widths.z - widths.y ) * pow( k, ${f(DEVILS.flare)} );
    vec3 at = middle + side * position.x * 0.5 * width;
    vAcross = vec2( position.x, k );
    vUp = h;
    vSunSide = dot( side, normalize( vec3( sunDir.x, 0.0, sunDir.z ) + vec3( 1e-5, 0.0, 0.0 ) ) );
    vEye = length( toEye.xz );
    vRadius = 0.5 * width;
    vec4 mvPosition = viewMatrix * vec4( at, 1.0 );
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const FRAGMENT = /* glsl */ `
  uniform float time;
  uniform float seed;
  uniform float spin;
  uniform float rise;
  uniform float fade;
  uniform float height;
  uniform vec3 lit;
  uniform vec3 shade;
  varying vec2 vAcross;
  varying float vUp;
  varying float vSunSide;
  varying float vEye;
  varying float vRadius;
  ${NOISE_GLSL}
  #include <fog_pars_fragment>
  // The dust on the column's round at angle 'a' (rad), 'h' m up: streaks winding up it, carried
  // round and up as it turns.
  float devilDust( float a, float h, float bands ) {
    float turn = a + time * spin + h * ${f(DEVILS.twist)};
    float up = h * 0.07 - time * rise * 0.07;
    float n = 0.6 * wearNoise( vec3( cos( turn ) * 1.6, up, sin( turn ) * 1.6 ) + seed ) + 0.4 * wearNoise( vec3( cos( turn ) * 4.0, up * 2.5, sin( turn ) * 4.0 ) + seed + 11.0 );
    // Bands of thicker dust spiralling up it, wavering with the dust.
    return n + bands * sin( turn * 2.0 + n * 1.5 );
  }
  void main() {
    float x = clamp( vAcross.x, -0.999, 0.999 );
    // How much of the column the line of sight passes through, and its near and far sides there.
    float through = pow( 1.0 - x * x, 0.25 );
    float a = asin( x );
    // The near side's spiral bands only: the far side's wind the other way on screen and would cross them.
    float dust = 0.55 + 0.3 * devilDust( a, vUp, ${f(DEVILS.bands)} ) + 0.2 * devilDust( 3.14159 - a, vUp, 0.0 );
    float k = vAcross.y;
    float foot = 1.0 - smoothstep( 0.0, 0.25, k );
    // Its rim eaten into by its dust: torn, not a soft blur.
    float rim = abs( x ) + ${f(DEVILS.torn)} * wearNoise( vec3( x * 2.5, vUp * 0.12 - time * rise * 0.1, seed + 23.0 ) );
    float torn = 1.0 - smoothstep( 0.72, 0.98, rim );
    float alpha = clamp( dust * ( 1.0 + ${f(DEVILS.footDense)} * foot ), 0.0, 1.0 ) * through * ( 1.0 - smoothstep( ${f(DEVILS.thin)}, 1.0, k ) ) * torn;
    alpha *= ${f(DEVILS.opacity)} * fade * smoothstep( ${f(DEVILS.near[0])} * vRadius, ${f(DEVILS.near[1])} * vRadius, vEye );
    // Gone just under the ground, so where a slope leaves some of its sunk foot showing, it doesn't.
    alpha *= smoothstep( -5.0, 0.5, vUp );
    if ( alpha < 0.004 ) discard;
    vec3 colour = mix( shade, lit, clamp( 0.5 + 0.5 * x * vSunSide + 0.15 * ( dust - 0.55 ), 0.0, 1.0 ) );
    gl_FragColor = vec4( colour, alpha );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

const between = ([lo, hi]: readonly [number, number]) => lo + Math.random() * (hi - lo);

interface Devil {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  at: THREE.Vector3;
  speed: number;
  heading: number;
  age: number;
  life: number;
  /** Foot puffs owed (fractions carry over), and s till its colour is looked up again. */
  carry: number;
  /** Grit specks owed (see DEVILS.grit). */
  grit: number;
  recolour: number;
  /** The colour it eases toward (see DustDevils.tint). */
  colour: THREE.Color;
  /** How big it is (see DEVILS.size). */
  size: number;
}

const _toward = new THREE.Vector3();
const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const _tint = new THREE.Color();

/** The dust devils round the camera (see DEVILS). */
export class DustDevils {
  private readonly devils: Devil[] = [];
  /** Whether one has risen in view yet (see DEVILS.first). */
  private seenOne = false;
  private readonly geometry: THREE.BufferGeometry;
  /** The dust they churn up round their feet (see DEVILS.puffs), and the grit they fling (DEVILS.grit). */
  private readonly puffs: Particles;
  private readonly specks: Particles;
  private readonly still = new THREE.Vector3();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly field: TerrainField,
    /** The sand's dust at `at` (on the ground), lit as the ground there is, into `out` (see Juice.dustAt). */
    private readonly dustAt: (at: THREE.Vector3, out: THREE.Color) => THREE.Color,
  ) {
    // A strip: x −1..1 across, y 0..1 up, in SEGMENTS rows (bent in the vertex shader).
    const positions: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= SEGMENTS; i++) {
      // Closer together toward the foot, where the skirt curves in.
      const k = (i / SEGMENTS) ** 1.6;
      positions.push(-1, k, 0, 1, k, 0);
      if (i < SEGMENTS) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
    }
    this.specks = new Particles(scene, field, {
      capacity: 500,
      blending: THREE.NormalBlending,
      gravity: DEVILS.grit.gravity,
      drag: DEVILS.grit.drag,
      wind: this.still,
      landFade: 0.5,
      hold: 0.7,
    });
    this.puffs = new Particles(scene, field, {
      capacity: 1000,
      blending: THREE.NormalBlending,
      gravity: 0,
      drag: DEVILS.puffs.drag,
      hold: 0.25,
      swell: 0.3,
      dissolve: true,
      quads: true,
      wind: this.still,
      glide: 1.5,
    });
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    this.geometry.setIndex(index);
  }

  /** Dev: a dust devil now, `distance` m ahead of the camera (or none where there's no sand). */
  spawnAhead(camera: THREE.Camera, distance = 450): boolean {
    camera.getWorldDirection(_toward);
    _toward.y = 0;
    if (_toward.lengthSq() < 1e-6) _toward.set(0, 0, -1);
    _toward.normalize();
    return this.spawn(camera.position.x + _toward.x * distance, camera.position.z + _toward.z * distance);
  }

  /**
   * @param allowed how far the weather allows them here (0..1: the desert's sand, clear skies, no
   *   sandstorm about): they come that much as often, and go when it falls
   */
  update(dt: number, camera: THREE.Camera, allowed: number, halfHeight: number): void {
    const D = DEVILS;
    const every = this.seenOne ? D.every : D.first;
    if (allowed > 0 && this.devils.length < D.max && Math.random() < (allowed * dt) / every) {
      camera.getWorldDirection(_toward);
      // Down the slope is −z; a way off it is uphill when it heads +z.
      let way = Math.atan2(_toward.z, _toward.x) + (Math.random() * 2 - 1) * D.ahead;
      const inView = Math.sin(way) <= 0 && (!this.seenOne || Math.random() < D.inView);
      if (!inView) way = -Math.PI / 2 + (Math.random() * 2 - 1) * D.downhill;
      const r = between(D.distance);
      if (this.spawn(camera.position.x + Math.cos(way) * r, camera.position.z + Math.sin(way) * r) && inView) this.seenOne = true;
    }
    for (let i = this.devils.length - 1; i >= 0; i--) {
      const d = this.devils[i];
      d.age += dt;
      // Dying early when the weather turns.
      if (allowed <= 0.01) d.life = Math.min(d.life, d.age + D.fade[1]);
      d.heading += (Math.random() * 2 - 1) * D.wander * dt;
      const way = Math.atan2(DESERT_WIND.y, DESERT_WIND.x) + d.heading;
      d.at.x += Math.cos(way) * d.speed * dt;
      d.at.z += Math.sin(way) * d.speed * dt;
      d.at.y = this.field.quickHeight(d.at.x, d.at.z);
      const dx = d.at.x - camera.position.x;
      const dz = d.at.z - camera.position.z;
      const off = Math.hypot(dx, dz);
      // Downhill is −z.
      const passed = dz > D.behind;
      if (d.age >= d.life || off > D.gone || passed) {
        this.scene.remove(d.mesh);
        d.mesh.material.dispose();
        this.devils.splice(i, 1);
        continue;
      }
      const u = d.mesh.material.uniforms;
      u.base.value.copy(d.at);
      u.time.value += dt;
      u.fade.value = THREE.MathUtils.smoothstep(d.age, 0, D.fade[0]) * (1 - THREE.MathUtils.smoothstep(d.age, d.life - D.fade[1], d.life));
      d.recolour -= dt;
      if (d.recolour <= 0) this.recolour(d);
      this.tint(d, dt);
      this.churn(dt, d);
      this.fling(dt, d);
    }
    this.puffs.update(dt, halfHeight);
    this.specks.update(dt, halfHeight);
  }

  /** Colours a devil as the sand's dust at its foot (see DEVILS.recolour). */
  private recolour(d: Devil): void {
    d.recolour = DEVILS.recolour;
    this.dustAt(d.at, d.colour);
  }

  /** Eases a devil's colours toward its looked-up colour (see DEVILS.ease); straight there with `now`. */
  private tint(d: Devil, dt: number, now = false): void {
    const u = d.mesh.material.uniforms;
    const k = now ? 1 : 1 - Math.exp(-dt / DEVILS.ease);
    u.lit.value.lerp(_tint.copy(d.colour).multiply(DEVILS.warm).multiplyScalar(DEVILS.lit), k);
    u.shade.value.lerp(_tint.copy(d.colour).multiply(DEVILS.warm).multiplyScalar(DEVILS.shade), k);
  }

  /** Dust whirled up round a devil's foot (see DEVILS.puffs). */
  private churn(dt: number, d: Devil): void {
    const P = DEVILS.puffs;
    const u = d.mesh.material.uniforms;
    d.carry += P.rate * d.size * dt;
    const way = Math.sign(u.spin.value);
    for (; d.carry >= 1; d.carry--) {
      const a = Math.random() * 2 * Math.PI;
      const r = P.ring * u.widths.value.y * (0.5 + Math.random());
      const c = Math.cos(a);
      const s = Math.sin(a);
      _p.set(d.at.x + c * r, d.at.y + 0.5, d.at.z + s * r);
      const whirl = between(P.whirl) * way;
      const out = between(P.out);
      _v.set(-s * whirl + c * out, between(P.up), c * whirl + s * out);
      _tint.copy(u.shade.value).lerp(u.lit.value, Math.random());
      this.puffs.emit({ position: _p, velocity: _v, size: between(P.size) * d.size, grow: between(P.grow) * d.size, life: between(P.life), color: _tint, alpha: P.alpha * u.fade.value });
    }
  }

  /** Grit whirled round a devil's lower part and flung out (see DEVILS.grit). */
  private fling(dt: number, d: Devil): void {
    const G = DEVILS.grit;
    const u = d.mesh.material.uniforms;
    d.grit += G.rate * d.size * dt;
    const way = Math.sign(u.spin.value);
    for (; d.grit >= 1; d.grit--) {
      const a = Math.random() * 2 * Math.PI;
      const r = between(G.from) * u.widths.value.y;
      const c = Math.cos(a);
      const s = Math.sin(a);
      _p.set(d.at.x + c * r, d.at.y + Math.random() * G.high * d.size, d.at.z + s * r);
      const whirl = between(G.whirl) * way;
      const out = between(G.out);
      _v.set(-s * whirl + c * out, between(G.up), c * whirl + s * out);
      this.specks.emit({ position: _p, velocity: _v, size: between(G.size), grow: 0, life: between(G.life), color: G.colour, alpha: G.alpha * u.fade.value });
    }
  }

  private spawn(x: number, z: number): boolean {
    const D = DEVILS;
    if (this.field.biome.dryness(z) < 0.9) return false;
    const size = D.size[0] + (D.size[1] - D.size[0]) * Math.random() ** 2;
    const vary = () => size * (1 + (Math.random() * 2 - 1) * D.vary);
    const foot = D.foot * vary();
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          base: { value: new THREE.Vector3() },
          sink: { value: D.sink },
          height: { value: D.height * vary() },
          widths: { value: new THREE.Vector3(foot * D.skirt, foot, D.top * vary()) },
          snake: { value: D.snake * size },
          lean: { value: new THREE.Vector2(DESERT_WIND.x, DESERT_WIND.y).multiplyScalar(D.lean) },
          time: { value: 0 },
          seed: { value: Math.random() * 100 },
          spin: { value: between(D.spin) * (Math.random() < 0.5 ? -1 : 1) },
          rise: { value: between(D.rise) },
          fade: { value: 0 },
          sunDir: { value: SUN_DIR },
          lit: { value: new THREE.Color() },
          shade: { value: new THREE.Color() },
        },
      ]),
      fog: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(this.geometry, material);
    mesh.frustumCulled = false;
    // With the other see-through things far off, before the cars' dust (see Particles).
    mesh.renderOrder = 0.6;
    this.scene.add(mesh);
    const at = new THREE.Vector3(x, this.field.quickHeight(x, z), z);
    material.uniforms.base.value.copy(at);
    this.devils.push({ mesh, at, speed: between(D.speed), heading: 0, age: 0, life: between(D.life), carry: 0, grit: 0, recolour: 0, colour: new THREE.Color(), size });
    const devil = this.devils[this.devils.length - 1];
    this.recolour(devil);
    this.tint(devil, 0, true);
    return true;
  }
}
