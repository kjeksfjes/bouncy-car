import * as THREE from 'three';
import { SUN_DIR } from './stage';

/** What spray leaves on the lens: snow or dirt. */
export type LensSpot = 'snow' | 'dirt';

/**
 * What spray leaves on the camera's lens, as a camera focused far away sees it: discs of light
 * (bokeh). They add light, never take it, screened over the picture (lighter, never past white):
 * they glow with the light that reaches them, from the picture round them (`light` × how bright it
 * is there, `ambient` always) and from the sun when it's behind them (`sun` rad from its way: full
 * within the first, none past the second, × how clear it shines, × `sunGlow`; its light splits
 * into a rainbow at their rim, × `rainbow`), so where they overlap they're brighter. The discs of
 * one hit are about the same size, as bokeh from one distance is (± `sizeSpread`). None is
 * clean: each its own brightness and edge, smudged and specked inside, its rim brighter on one
 * side and slightly uneven, its light a little split at the rim; toward the picture's edges (past
 * `catsEye.from`, in screen heights from its middle) they're cut mildly into cat's eyes, as a
 * lens's barrel cuts them. Some (`blurry` of them) are much blurrier, their edge soft over up to
 * `blur` of their radius; some (`splitShare` of them) have their colours split, red outward and
 * blue inward by `split` of their radius, more toward the picture's edges. Each kind its own
 * (sizes as a share of the screen's height, radius from..to; times in s, from..to):
 * - dirt (soil or turf): round discs, their edge `edge` of their radius soft, flat inside and a
 *   little brighter at the rim, warm (`colour`, in the screen's colours); up to `cluster` from one
 *   hit, scattered over `spread` (share of the screen's height); fading over the last `fade` s;
 * - snow: one soft white blob (by chance, `blob`: its edge soft over `blobEdge`), and up to
 *   `cluster` round discs as dirt's, white, with a bright rim; the blob melts away over `melt` s. Some discs
 *   (`watery` of them) melt to water after `wetAfter` s, over `wetting` s: their white fill fades,
 *   they take the colour of what's behind them, their rim stays bright; they last `wetLife` s more.
 * Only spray that really reaches the lens leaves anything (see Particles.lens: through a plane
 * `reach` m in front of it, in view), by chance (`stick`). The air blows spots outward from the
 * middle of the screen once the camera moves faster than `windFrom` m/s: `wind` screens/s per
 * (m/s past it)², × each kind's `blow`. At most `most` at once: a full lens takes no more, so
 * none vanish before their time. A camera that jumps further than `cut` m in a frame is another
 * camera: a clean lens. The picture is seen in a small copy (`copyHeight` px high). Feel values.
 */
export const LENS = {
  reach: 1,
  most: 60,
  cut: 6,
  copyHeight: 120,
  sun: [0.2, 1.2],
  rainbow: { snow: 1, dirt: 0.6 },
  windFrom: 8,
  wind: 0.0004,
  sizeSpread: 0.3,
  blurry: 0.4,
  blur: 0.55,
  splitShare: 0.5,
  split: 0.06,
  catsEye: { from: 0.6, shift: 0.4 },
  dirt: {
    size: [0.07, 0.11],
    stick: 0.06,
    cluster: 3,
    spread: 0.18,
    edge: 0.06,
    colour: new THREE.Color(1, 0.68, 0.4),
    ambient: 0.06,
    light: 0.22,
    sunGlow: 0.8,
    life: [8, 16],
    fade: 3,
    blow: 0.3,
  },
  snow: {
    size: [0.05, 0.08],
    stick: 0.12,
    cluster: 3,
    spread: 0.15,
    blob: 0.25,
    blobSize: [0.06, 0.1],
    blobEdge: 0.8,
    ambient: 0.07,
    light: 0.26,
    sunGlow: 1,
    melt: [3, 6],
    life: [4, 8],
    watery: 0.5,
    wetAfter: [2, 5],
    wetting: 1.5,
    wetLife: [2, 4],
    fade: 2,
    blow: 0.2,
  },
};

/** How the shader draws a spot. */
const DIRT = 0;
const SNOW = 1;
const BLOB = 2;

interface Spot {
  kind: typeof DIRT | typeof SNOW | typeof BLOB;
  x: number;
  y: number;
  /** Radius, as a share of the screen's height (its whole height 2, as y runs). */
  r: number;
  age: number;
  life: number;
  /** Snow: when it starts melting to water (s), or never (Infinity). */
  wetAt: number;
  seed: number;
}

/** How far past a spot's radius its quad reaches (in radii). */
const MARGIN = 1.05;

const VERTEX = /* glsl */ `
  attribute vec2 center;
  attribute float radius;
  attribute float kind;
  attribute float strength;
  attribute float seed;
  attribute float sun;
  attribute float wet;
  uniform float aspect;
  varying vec2 vP;
  varying vec2 vCenter;
  varying float vRadius;
  varying float vKind;
  varying float vStrength;
  varying float vSeed;
  varying float vSun;
  varying float vWet;
  void main() {
    vP = position.xy * ${MARGIN.toFixed(2)};
    vCenter = center;
    vRadius = radius;
    vKind = kind;
    vStrength = strength;
    vSeed = seed;
    vSun = sun;
    vWet = wet;
    gl_Position = vec4(center + vP * radius * vec2(1.0 / aspect, 1.0), 0.0, 1.0);
  }`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D picture;
  uniform float aspect;
  uniform vec3 dirtColour;
  uniform vec4 dirtLight;
  uniform vec4 snowLight;
  uniform vec2 rainbow;
  uniform float blobEdge;
  varying vec2 vP;
  varying vec2 vCenter;
  varying float vRadius;
  varying float vKind;
  varying float vStrength;
  varying float vSeed;
  varying float vSun;
  varying float vWet;

  vec3 at(vec2 ndc) {
    return texture2D(picture, clamp(ndc * 0.5 + 0.5, vec2(0.002), vec2(0.998))).rgb;
  }

  // How brightly it glows: always a little, with the picture round it, and the sun behind it.
  // The picture round its middle.
  vec3 around() {
    vec2 s = vec2(vRadius / aspect, vRadius) * 0.7;
    return (at(vCenter) * 2.0 + at(vCenter + vec2(s.x, 0.0)) + at(vCenter - vec2(s.x, 0.0))
      + at(vCenter + vec2(0.0, s.y)) + at(vCenter - vec2(0.0, s.y))) / 6.0;
  }

  float glow(vec4 k) {
    float light = dot(around(), vec3(0.3, 0.59, 0.11));
    return k.x + k.y * light + k.z * vSun;
  }

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  // Smooth noise (0..1), its own for each spot.
  float noise(vec2 p) {
    p += vSeed * 91.7;
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }

  // The lens's barrel cuts discs toward the edges of the picture into a cat's eye: the disc as
  // seen through a second circle shifted toward the middle of the picture.
  float catsEye(vec2 p, float soft) {
    // Only out toward the picture's edges, and mildly.
    vec2 toEdge = vec2(vCenter.x * aspect, vCenter.y);
    float far = smoothstep(${LENS.catsEye.from.toFixed(2)}, 1.6, length(toEdge));
    float cut = length(p - toEdge * ${LENS.catsEye.shift.toFixed(2)} * far) / 1.3;
    return 1.0 - smoothstep(1.0 - soft, 1.0, cut);
  }

  // Dirt's face: a round disc, smudged inside, its rim brighter on one side, its edge uneven.
  float dirtFace(vec2 p, float edge, float side, float smudge, float specks, float wobble) {
    float d = length(p) + wobble;
    float disc = (1.0 - smoothstep(1.0 - edge, 1.0, d)) * catsEye(p, edge);
    float rim = smoothstep(0.72, 0.97, d) * side;
    return disc * (0.6 + 0.5 * smudge - 0.12 * specks + 0.45 * rim * (1.0 - edge));
  }

  // Snow's face: a round disc, its rim bright.
  float snowFace(vec2 p, float edge, float side, float smudge, float specks, float wobble, out float rim, out float d) {
    d = length(p) + wobble;
    float disc = (1.0 - smoothstep(1.0 - edge, 1.0, d)) * catsEye(p, edge);
    rim = smoothstep(0.7, 0.94, d) * side * (1.0 - edge);
    // Melted to water, it's clear: its fill all but gone, its rim brighter.
    float fill = (0.6 + 0.45 * smudge - 0.11 * specks) * (1.0 - 0.75 * vWet);
    return disc * (fill + 0.5 * rim * (1.0 + 0.4 * vWet));
  }

  // With the sun behind it, its rim splits into a rainbow (d: how far out, 1 at its edge), × strength.
  vec3 sunColours(float d, float strength) {
    float band = smoothstep(0.62, 0.88, d) * (1.0 - smoothstep(0.98, 1.06, d));
    vec3 spectrum = 0.5 + 0.5 * cos(6.2832 * (clamp((d - 0.66) / 0.36, 0.0, 1.0) + vec3(0.0, 0.33, 0.67)));
    return mix(vec3(1.0), spectrum * 2.0, strength * vSun * band);
  }

  void main() {
    vec3 c;
    // Each its own: how bright (0.6..1.2), the light on its rim from one side.
    float own = 0.6 + 0.6 * hash(vec2(vSeed, 3.1));
    float side = 0.75 + 0.5 * dot(normalize(vP + 1e-4), vec2(cos(vSeed * 40.0), sin(vSeed * 40.0)));
    // Some much blurrier than the rest.
    float blur = hash(vec2(vSeed, 5.7)) < ${LENS.blurry.toFixed(2)} ? ${LENS.blur.toFixed(2)} * (0.6 + 0.4 * hash(vec2(vSeed, 6.1))) : 0.0;
    // Some with their colours split a little, red outward and blue inward, more toward the edges.
    vec2 outward = normalize(vec2(vCenter.x * aspect, vCenter.y) + 1e-4);
    float split = hash(vec2(vSeed, 9.2)) < ${LENS.splitShare.toFixed(2)} ? ${LENS.split.toFixed(3)} * (0.5 + length(vCenter)) : 0.0;
    vec2 shift = outward * split;
    // Dirt in it: smudges and specks over its face, its edge a little uneven.
    float smudge = noise(vP * 2.2) * 0.6 + noise(vP * 5.5 + 7.0) * 0.4;
    float specks = smoothstep(0.78, 0.9, noise(vP * 11.0 + 3.0));
    float wobble = (noise(vec2(atan(vP.y, vP.x) * 1.6, 0.0)) - 0.5) * 0.06;
    if (vKind < 0.5) {
      float edge = max(blur, ${LENS.dirt.edge.toFixed(3)} * (0.6 + 1.6 * hash(vec2(vSeed, 8.3))));
      vec3 face = vec3(
        dirtFace(vP - shift, edge, side, smudge, specks, wobble),
        dirtFace(vP, edge, side, smudge, specks, wobble),
        dirtFace(vP + shift, edge, side, smudge, specks, wobble));
      c = dirtColour * sunColours(length(vP) + wobble, rainbow.y) * glow(dirtLight) * face * own;
    } else if (vKind < 1.5) {
      float edge = max(blur, ${LENS.dirt.edge.toFixed(3)} * (0.6 + 1.6 * hash(vec2(vSeed, 8.3))));
      float rim;
      float d;
      float g = snowFace(vP, edge, side, smudge, specks, wobble, rim, d);
      float rimShifted;
      float dShifted;
      vec3 face = vec3(snowFace(vP - shift, edge, side, smudge, specks, wobble, rimShifted, dShifted), g, snowFace(vP + shift, edge, side, smudge, specks, wobble, rimShifted, dShifted));
      vec3 tint = sunColours(d, rainbow.x);
      // Water takes the colour of what's behind it.
      vec3 seen = around();
      tint *= mix(vec3(1.0), seen / max(0.05, dot(seen, vec3(0.3, 0.59, 0.11))), vWet * 0.8);
      c = tint * glow(snowLight) * face * own;
    } else {
      // Snow: a soft white blob, lumpy, brightest in its middle.
      float d = length(vP) + (smudge - 0.5) * 0.35;
      float disc = 1.0 - smoothstep(1.0 - blobEdge, 1.0, d);
      c = vec3(1.0, 0.99, 0.97) * glow(snowLight) * 1.4 * disc * (0.7 + 0.5 * smudge) * own;
    }
    gl_FragColor = vec4(min(c * vStrength, vec3(1.0)), 1.0);
  }`;

/** Shrinks the picture into the small copy the spots see, averaging 4 × 4 samples per pixel. */
const SHRINK_FRAGMENT = /* glsl */ `
  uniform sampler2D source;
  uniform vec2 step;
  varying vec2 vUv;
  void main() {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      for (int j = 0; j < 4; j++) {
        sum += texture2D(source, vUv + (vec2(float(i), float(j)) - 1.5) * step).rgb;
      }
    }
    gl_FragColor = vec4(sum / 16.0, 1.0);
  }`;

const _at = new THREE.Vector3();
const _ray = new THREE.Vector3();
const _size = new THREE.Vector2();
const lerpIn = (range: readonly number[]) => THREE.MathUtils.lerp(range[0], range[1], Math.random());

/**
 * Spots of snow and dirt on the camera's lens (see LENS), added over the finished picture: the
 * picture is copied first and shrunk, for the spots to glow with the light round them.
 */
export class LensDirt {
  /** Drawn (not in photo mode or the map view): hidden, it keeps what's on it for later. */
  visible = true;
  private readonly spots: Spot[] = [];
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private readonly attributes: Record<'center' | 'radius' | 'kind' | 'strength' | 'seed' | 'sun' | 'wet', THREE.InstancedBufferAttribute>;
  /** The picture as drawn, and shrunk (see LENS.copyHeight). */
  private frame: THREE.FramebufferTexture | null = null;
  private small: THREE.WebGLRenderTarget | null = null;
  private readonly shrinkScene = new THREE.Scene();
  private readonly shrink: THREE.ShaderMaterial;
  private readonly lastEye = new THREE.Vector3();
  private readonly moving = new THREE.Vector3();
  private seen = false;

  constructor(private readonly view: THREE.PerspectiveCamera) {
    const quad = new THREE.PlaneGeometry(2, 2);
    this.geometry.index = quad.index;
    this.geometry.setAttribute('position', quad.getAttribute('position'));
    const n = LENS.most;
    const attribute = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage);
    this.attributes = { center: attribute(2), radius: attribute(1), kind: attribute(1), strength: attribute(1), seed: attribute(1), sun: attribute(1), wet: attribute(1) };
    for (const [name, a] of Object.entries(this.attributes)) this.geometry.setAttribute(name, a);
    this.geometry.instanceCount = 0;
    const D = LENS.dirt;
    const S = LENS.snow;
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        picture: { value: null },
        aspect: { value: 1 },
        dirtColour: { value: D.colour },
        dirtLight: { value: new THREE.Vector4(D.ambient, D.light, D.sunGlow, 0) },
        snowLight: { value: new THREE.Vector4(S.ambient, S.light, S.sunGlow, 0) },
        rainbow: { value: new THREE.Vector2(LENS.rainbow.snow, LENS.rainbow.dirt) },
        blobEdge: { value: S.blobEdge },
      },
      // Light screened over the picture: lighter, overlapping spots more so, never past white.
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneMinusDstColorFactor,
      blendDst: THREE.OneFactor,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.geometry, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);

    this.shrink = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: SHRINK_FRAGMENT,
      uniforms: { source: { value: null }, step: { value: new THREE.Vector2() } },
      depthTest: false,
      depthWrite: false,
    });
    const shrinkQuad = new THREE.Mesh(quad, this.shrink);
    shrinkQuad.frustumCulled = false;
    this.shrinkScene.add(shrinkQuad);
  }

  /** Spray of `kind` flew into the lens through `at` (world, on the plane `LENS.reach` in front of it): it leaves spots, by chance (see LENS). */
  hit(kind: LensSpot, at: THREE.Vector3): void {
    if (!this.visible || Math.random() >= LENS[kind].stick) return;
    this.view.updateMatrixWorld();
    _at.copy(at).project(this.view);
    if (Math.abs(_at.x) > 1 || Math.abs(_at.y) > 1 || _at.z > 1) return;
    this.splat(kind, _at.x, _at.y);
  }

  /** Dev: a few hits of each across the lens at once. */
  splash(): void {
    for (let i = 0; i < 6; i++) this.splat(i % 2 === 0 ? 'dirt' : 'snow', Math.random() * 1.6 - 0.8, Math.random() * 1.6 - 0.8);
  }

  /** A clean lens. */
  clear(): void {
    this.spots.length = 0;
  }

  /** Each frame (game time): spots fade and blow off; a camera that jumped (another one) starts clean. */
  update(dt: number): void {
    const eye = this.view.position;
    if (this.seen && eye.distanceTo(this.lastEye) > LENS.cut) {
      this.clear();
      this.seen = false;
    }
    if (this.seen && dt > 0) this.moving.copy(eye).sub(this.lastEye).divideScalar(dt);
    else this.moving.set(0, 0, 0);
    this.lastEye.copy(eye);
    this.seen = true;
    const blowing = LENS.wind * Math.max(0, this.moving.length() - LENS.windFrom) ** 2;
    let i = 0;
    while (i < this.spots.length) {
      const s = this.spots[i];
      s.age += dt;
      const blow = blowing * (s.kind === DIRT ? LENS.dirt.blow : LENS.snow.blow) * dt;
      if (blow > 0) {
        const out = Math.hypot(s.x, s.y) || 1;
        s.x += (s.x / out) * blow;
        s.y += (s.y / out) * blow;
      }
      const off = Math.abs(s.x) > 1 + s.r || Math.abs(s.y) > 1 + s.r;
      if (off || s.age >= s.life) {
        this.spots.splice(i, 1);
        continue;
      }
      i++;
    }
  }

  /** Over the picture just drawn (see Stage.render), `sunShining` how clear the sun is (0..1). */
  draw(renderer: THREE.WebGLRenderer, sunShining: number): void {
    if (!this.visible || this.spots.length === 0) return;
    const size = renderer.getDrawingBufferSize(_size);
    this.copyPicture(renderer, size);
    const u = this.material.uniforms;
    u.picture.value = this.small?.texture ?? null;
    u.aspect.value = size.x / size.y;
    const A = this.attributes;
    const [full, none] = LENS.sun.map(Math.cos);
    this.view.updateMatrixWorld();
    this.spots.forEach((s, i) => {
      A.center.setXY(i, s.x, s.y);
      A.radius.setX(i, s.r);
      A.kind.setX(i, s.kind);
      // A blob melts away over its life; the others fade at the end of theirs.
      const fade = s.kind === DIRT ? LENS.dirt.fade : LENS.snow.fade;
      A.strength.setX(i, s.kind === BLOB ? 1 - s.age / s.life : Math.min(1, (s.life - s.age) / fade));
      A.seed.setX(i, s.seed);
      // The sun behind it, on (or near) its ray through the lens.
      _ray.set(s.x, s.y, 0.5).unproject(this.view).sub(this.view.position).normalize();
      A.sun.setX(i, sunShining * THREE.MathUtils.smoothstep(_ray.dot(SUN_DIR), none, full));
      A.wet.setX(i, THREE.MathUtils.clamp((s.age - s.wetAt) / LENS.snow.wetting, 0, 1));
    });
    for (const a of Object.values(A)) a.needsUpdate = true;
    this.geometry.instanceCount = this.spots.length;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.scene, this.camera);
    renderer.autoClear = autoClear;
  }

  /** One hit's spots round (x, y): dirt a few round discs; snow by chance a blob, and a few white discs. */
  private splat(kind: LensSpot, x: number, y: number): void {
    const K = LENS[kind];
    const aspect = this.view.aspect;
    if (kind === 'snow' && Math.random() < LENS.snow.blob) this.add(BLOB, x, y, lerpIn(LENS.snow.blobSize), lerpIn(LENS.snow.melt));
    const r = lerpIn(K.size);
    const n = 1 + Math.floor(Math.random() * K.cluster);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = i === 0 ? 0 : K.spread * Math.sqrt(Math.random());
      const own = r * (1 + (Math.random() * 2 - 1) * LENS.sizeSpread);
      const at = this.add(kind === 'dirt' ? DIRT : SNOW, x + (Math.cos(a) * d) / aspect, y + Math.sin(a) * d, own, lerpIn(K.life));
      // Some snow melts to water, and stays a while longer.
      if (at && kind === 'snow' && Math.random() < LENS.snow.watery) {
        at.wetAt = lerpIn(LENS.snow.wetAfter);
        at.life = Math.max(at.life, at.wetAt + LENS.snow.wetting) + lerpIn(LENS.snow.wetLife);
      }
    }
  }

  /** The picture just drawn, copied and shrunk for the spots (see LENS.copyHeight). */
  private copyPicture(renderer: THREE.WebGLRenderer, size: THREE.Vector2): void {
    if (!this.frame || !this.small || this.frame.image.width !== size.x || this.frame.image.height !== size.y) {
      this.frame?.dispose();
      this.frame = new THREE.FramebufferTexture(size.x, size.y);
      this.frame.minFilter = THREE.LinearFilter;
      this.frame.magFilter = THREE.LinearFilter;
      const height = LENS.copyHeight;
      this.small?.dispose();
      this.small = new THREE.WebGLRenderTarget(Math.round((height * size.x) / size.y), height, { depthBuffer: false });
    }
    renderer.copyFramebufferToTexture(this.frame);
    this.shrink.uniforms.source.value = this.frame;
    // A small pixel covers many of the picture's: its 4 × 4 samples spread across them.
    this.shrink.uniforms.step.value.set(1 / (this.small.width * 4), 1 / (this.small.height * 4));
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(this.small);
    renderer.render(this.shrinkScene, this.camera);
    renderer.setRenderTarget(before);
  }

  /** A new spot, or none (null) on a full lens. */
  private add(kind: Spot['kind'], x: number, y: number, r: number, life: number): Spot | null {
    if (this.spots.length >= LENS.most) return null;
    const spot = { kind, x, y, r, age: 0, life, wetAt: Infinity, seed: Math.random() };
    this.spots.push(spot);
    return spot;
  }
}
