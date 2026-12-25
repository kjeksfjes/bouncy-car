import * as THREE from 'three';
import { fogSun } from './fogFade';

/**
 * Smoke, dust and powder drawn as one body rather than a heap of round puffs. It's split by distance
 * into layers (see BODY.layers), each drawn on its own, far to near, so smoke by the camera and dust
 * far off keep their own place, colour and haze. Three steps a frame for each layer with smoke in it:
 * 1. Gather: every puff goes into a small picture, where they melt together: its colour laid over
 *    the ones behind it (all clouds' puffs sorted together, far to near), so thin smoke only veils
 *    what's behind it; its thickness and distance added up. Billows run through them all: noise
 *    fixed in the air, the same for every puff that drifts through a place, which frays their edges
 *    and lights their lumps from the sun's side. Each puff reads it on its own flat square, never at
 *    the picture's mixed distance: that jumps where near and far smoke overlap, and would drag the
 *    billows out into stripes.
 * 2. Light: that picture is lit once, as a whole, from how the thickness falls off toward the sun.
 * 3. Show: it's laid into the scene in slices spread over the smoke's depth at each pixel, each
 *    hidden by whatever stands in front of it, so a car in the smoke is part veiled, and the ground
 *    doesn't cut it off in a line. The depth test does it: no copy of the scene's depth. A layer
 *    knows only a middle and a spread per pixel, so two clouds in the same layer with something
 *    solid between them are still hidden by it only roughly.
 *
 * The cost follows the smoke's size on screen, not how many puffs overlap at full resolution; with
 * no smoke in view nothing is drawn. Feel values.
 */
const BODY = {
  /** The gathered picture's size, as a share of the screen's pixels each way (smoke is soft: it doesn't show). */
  scale: 0.4,
  /**
   * The layers, near to far: where each ends (m from the camera) and its slices at most (thick
   * smoke; far off, fewer do). The first ends at the player's car, wherever the camera is (see
   * `focus`; no nearer than its `to`), so dust this side of it and smoke beyond it don't mix; the
   * others end at least `apart` × further off than the one before. Round a border, over `overlap` ×
   * either way, a puff is part in both, so none jumps from one to the next (`apart` has to be more
   * than `overlap` squared, or two borders would run into each other).
   * Thin smoke takes fewer slices, one for each `perSlice` it covers, as a very faint slice would be
   * lost in the screen's 256 steps a colour, tinting it.
   */
  layers: [
    { to: 3, slices: 6 },
    { to: 20, slices: 6 },
    { to: 60, slices: 5 },
    { to: 200, slices: 4 },
    { to: Infinity, slices: 3 },
  ],
  apart: 1.6,
  overlap: 1.1,
  perSlice: 0.1,
  /**
   * Puffs fade out nearer the camera than the second distance (m), gone by the first, rather than
   * popping as it passes through them: big ones from further off, `nearBig` of their size.
   */
  near: [0.2, 1.4] as const,
  nearBig: 0.35,
  /** A puff's depth, as a share of its size (the spread of the slices through a single one). */
  deep: 0.22,
  /** Metres the noise takes to repeat, for small smoke (an engine's) and big (a dust plume), and the mean puff size (m) from one to the other. */
  billows: [3.2, 20] as const,
  billowsBy: [1.5, 7] as const,
  /** How dense a puff has to be (0..1, its middle 1) to stay whole where the billows part most: nearer its rim it breaks up, which makes the smoke's outline lumpy. */
  fray: 0.75,
  /** How much the body's own shape and the billows count in the light, and how dark and light each gets it (× its colour). */
  shape: 1.5,
  relief: 2.2,
  light: [0.65, 1.2] as const,
  lumps: [0.7, 1.25] as const,
  /** Light the lit side adds whatever the smoke's colour, so black smoke shows its shape too. */
  sheen: 0.07,
  /** How fast the billows rise through the air (m/s). */
  rise: 0.5,
  /** With the other smoke (after the storm's crest sand, 11.4; before the lightning's flames, 11.8). */
  renderOrder: 11.5,
};

/**
 * Distances go into the half-float picture in this many metres, counted from `middle` (see
 * SmokeBody.collect): it holds small numbers finely and big ones coarsely, and overflows on the
 * squares of plain metres.
 */
const FAR_UNIT = 100;

const GATHER_VERTEX = /* glsl */ `
  in vec3 center;
  in float size;
  in float alpha;
  in vec3 tint;
  in float firm;
  in float share;
  out float vFirm;
  out float vShare;
  out vec2 vAt;
  out float vAlpha;
  out vec3 vTint;
  out float vFar;
  out float vSize;
  out vec3 vAir;
  uniform vec3 drift;
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(center, 1.0);
    vAt = position.xy * 2.0;
    vFar = -mvPosition.z;
    vSize = size;
    vTint = tint;
    vFirm = firm;
    vShare = share;
    vAlpha = alpha * smoothstep(${BODY.near[0].toFixed(2)}, max(${BODY.near[1].toFixed(2)}, size * ${BODY.nearBig.toFixed(2)}), vFar);
    mvPosition.xy += position.xy * size;
    // Where in the drifting air: across the puff's square, which faces the camera.
    vAir = center - drift + (position.xy * size) * mat3x2(viewMatrix);
    gl_Position = projectionMatrix * mvPosition;
    // Nothing to add: drop it before it covers any pixels.
    if (vAlpha < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }`;

const GATHER_FRAGMENT = /* glsl */ `
  precision highp sampler3D;
  uniform sampler3D noise;
  uniform vec3 sun;
  uniform float strength;
  uniform float middle;
  in float vFirm;
  in float vShare;
  in vec2 vAt;
  in float vAlpha;
  in vec3 vTint;
  in float vFar;
  in float vSize;
  in vec3 vAir;
  layout(location = 0) out vec4 outColour;
  layout(location = 1) out vec4 outDepth;
  layout(location = 2) out vec4 outSize;
  void main() {
    float r2 = dot(vAt, vAt);
    if (r2 >= 1.0) discard;
    float a = (1.0 - r2) * (1.0 - r2);
    // Firmer while it's dense; thinning, it falls off all the way from its middle, so no round edge shows.
    a = mix(a, smoothstep(0.0, 0.6, a), vFirm * smoothstep(0.1, 0.6, vAlpha));
    // The billows here (x), and how they rise along each way in the world (the rest).
    float big = smoothstep(${BODY.billowsBy[0].toFixed(1)}, ${BODY.billowsBy[1].toFixed(1)}, vSize);
    vec4 b = mix(texture(noise, vAir / ${BODY.billows[0].toFixed(1)}), texture(noise, vAir / ${BODY.billows[1].toFixed(1)}), big);
    a *= smoothstep(0.0, 1.0, a / mix(0.05, ${BODY.fray.toFixed(2)}, b.x)) * vAlpha;
    float x = -${BODY.relief.toFixed(2)} * strength * dot(b.yzw * 2.0 - 1.0, normalize(sun + vec3(0.0, 0.5, 0.0)));
    float facing = 0.5 + 0.5 * x / sqrt(1.0 + x * x);
    float dark = 1.0 - smoothstep(0.02, 0.25, dot(vTint, vec3(0.2126, 0.7152, 0.0722)));
    vec3 colour = vTint * mix(${BODY.lumps[0].toFixed(2)}, ${BODY.lumps[1].toFixed(2)}, facing) + ${BODY.sheen.toFixed(3)} * facing * facing * strength * dark;
    // This layer's share of it: the layers' shares, one over the other, cover as much as the whole.
    a = 1.0 - pow(1.0 - min(a, 0.98), vShare);
    // Each picture blends by its own alpha: the colour over what's there, and with 0 the rest adds up.
    outColour = vec4(colour * a, a);
    // Thicknesses add up where see-throughness multiplies.
    float thick = -log(1.0 - a);
    float far = (vFar - middle) / ${FAR_UNIT.toFixed(1)};
    float deep = vSize * ${BODY.deep.toFixed(3)} / ${FAR_UNIT.toFixed(1)};
    outDepth = vec4(thick, thick * far, thick * (far * far + deep * deep), 0.0);
    outSize = vec4(thick * vSize, 0.0, 0.0, 0.0);
  }`;

/** A flat rectangle over the part of the screen with smoke in it. */
const SCREEN_VERTEX = /* glsl */ `
  uniform vec4 bounds;
  out vec2 vScreen;
  void main() {
    vec2 at = mix(bounds.xy, bounds.zw, position.xy + 0.5);
    vScreen = at;
    gl_Position = vec4(at, 0.0, 1.0);
  }`;

const LIGHT_FRAGMENT = /* glsl */ `
  uniform sampler2D colours;
  uniform sampler2D depths;
  uniform sampler2D sizes;
  uniform vec2 lens;
  uniform mat4 cameraWorld;
  uniform vec3 sun;
  uniform float strength;
  uniform float middle;
  in vec2 vScreen;
  layout(location = 0) out vec4 outLit;
  layout(location = 1) out vec4 outShape;
  // The haze and the screen's tones are worked out here, once, as the slices blend straight onto the
  // screen. Off screen, three sets neither up: its tone curve and output colours are named here.
  #include <tonemapping_pars_fragment>
  #define TONE_MAPPING
  vec3 toneMapping(vec3 c) { return ACESFilmicToneMapping(c); }
  #define linearToOutputTexel(c) sRGBTransferOETF(c)
  #include <fog_pars_fragment>
  // Where the smoke is, not this rectangle; and three gives an off-screen picture the fog's colour in linear.
  vec3 smokeAt;
  vec3 fogShown;
  vec3 fogLinear() { return fogColor; }
  #define vFogPosition smokeAt
  #define fogColor fogShown
  float solid(vec2 uv) { return 1.0 - exp(-0.7 * texture(depths, uv).x); }
  void main() {
    vec2 uv = vScreen * 0.5 + 0.5;
    vec4 d = texture(depths, uv);
    if (d.x < 0.004) discard;
    vec4 c = texture(colours, uv);
    float far = max(d.y / d.x * ${FAR_UNIT.toFixed(1)} + middle, 0.3);
    float size = texture(sizes, uv).x / d.x;
    smokeAt = vec3(vScreen / lens, -1.0) * far;
    // Lit from the sun's side, and always some from above (with the sun behind the camera there's no side).
    vec3 lamp = normalize(sun + vec3(0.0, 0.5, 0.0));
    vec2 side = (transpose(mat3(cameraWorld)) * lamp).xy * lens * 0.5 * min(size / max(far, 1.0), 0.5);
    float here = solid(uv);
    // Thinner toward the sun: facing it. Thicker: in the rest's shade.
    float shape = here - 0.5 * (solid(uv + side * 0.25) + solid(uv + side * 0.7));
    float x = strength * ${BODY.shape.toFixed(2)} * shape;
    float light = mix(${BODY.light[0].toFixed(2)}, ${BODY.light[1].toFixed(2)}, 0.5 + 0.5 * x / sqrt(1.0 + x * x));
    float a = 1.0 - exp(-d.x);
    vec3 colour = c.rgb / max(c.a, 1e-5) * light;
    fogShown = sRGBTransferOETF(vec4(fogLinear(), 1.0)).rgb;
    outLit = vec4(sRGBTransferOETF(vec4(toneMapping(colour), 1.0)).rgb, a);
    #define gl_FragColor outLit
    #include <fog_fragment>
    // Times its cover, so the empty pixels round it don't darken its edge when it's scaled up.
    outLit.rgb *= a;
    // Where the slices go (m): the smoke's middle and spread, and how deep a puff of it is.
    float mean = d.y / d.x;
    float varied = max(d.z / d.x - mean * mean, 0.0) * ${(FAR_UNIT ** 2).toFixed(1)};
    float deep = size * ${BODY.deep.toFixed(3)};
    // No slice goes further back than the far smoke is: a veil by the camera, too thin to see, widens
    // the spread, and would push a far puff's back slices into the ground behind it. With the near
    // smoke right at the camera, the far smoke lies 'back' off, a puff's own depth either way.
    float back = far + max(varied - deep * deep, 0.0) / far;
    outShape = vec4(far, sqrt(varied), back, deep) * a;
  }`;

const SHOW_VERTEX = /* glsl */ `
  uniform vec4 bounds;
  varying vec2 vScreen;
  varying float vSlice;
  void main() {
    vScreen = mix(bounds.xy, bounds.zw, position.xy + 0.5);
    vSlice = float(gl_InstanceID);
    gl_Position = vec4(vScreen, 0.0, 1.0);
  }`;

const SHOW_FRAGMENT = /* glsl */ `
  uniform sampler2D lit;
  uniform sampler2D shape;
  uniform vec2 toDepth;
  uniform float most;
  varying vec2 vScreen;
  varying float vSlice;
  void main() {
    vec2 uv = vScreen * 0.5 + 0.5;
    vec4 c = texture2D(lit, uv);
    if (c.a < 0.004) discard;
    float slices = clamp(ceil(c.a / ${BODY.perSlice.toFixed(3)}), 1.0, most);
    if (vSlice > slices - 0.5) discard;
    // The middle, spread, back and a puff's depth (see LIGHT_FRAGMENT).
    vec4 s = texture2D(shape, uv) / c.a;
    // Spread evenly over the smoke's depth (3.46: an even spread's width in standard deviations),
    // shifted from pixel to pixel so no steps show where the slices meet the ground.
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float at = 3.46 * ((vSlice + jitter) / slices - 0.5);
    float z = max(min(s.x + s.y * at, s.z + s.w * at), 0.15);
    gl_FragDepth = clamp(0.5 + 0.5 * (toDepth.y / z - toDepth.x), 0.0, 1.0);
    // All slices together cover as much as the whole.
    gl_FragColor = vec4(c.rgb / c.a, 1.0 - pow(1.0 - min(c.a, 0.998), 1.0 / slices));
  }`;

/**
 * Rounded billows in a cube that repeats: how far the closest of scattered points is, at three sizes
 * (red, 0..1), and how that rises along x, y and z over a tenth or so of the cube (green, blue,
 * alpha: 0.5 level), for lighting them.
 */
function billowTexture(): THREE.Data3DTexture {
  const N = 32;
  const sum = new Float32Array(N ** 3);
  for (const [cells, weight] of [[3, 0.55], [6, 0.3], [12, 0.15]]) {
    const points = Float32Array.from({ length: cells ** 3 * 3 }, () => Math.random());
    for (let i = 0; i < N ** 3; i++) {
      const x = ((i % N) / N) * cells;
      const y = ((Math.floor(i / N) % N) / N) * cells;
      const z = (Math.floor(i / (N * N)) / N) * cells;
      let near = 1;
      for (let k = 0; k < 27; k++) {
        const cx = Math.floor(x) + (k % 3) - 1;
        const cy = Math.floor(y) + (Math.floor(k / 3) % 3) - 1;
        const cz = Math.floor(z) + Math.floor(k / 9) - 1;
        const p = (((cx + cells) % cells) + ((cy + cells) % cells) * cells + ((cz + cells) % cells) * cells * cells) * 3;
        near = Math.min(near, (cx + points[p] - x) ** 2 + (cy + points[p + 1] - y) ** 2 + (cz + points[p + 2] - z) ** 2);
      }
      sum[i] += weight * Math.sqrt(near);
    }
  }
  // Stretched to use the whole range, but for the few highest and lowest.
  const sorted = Float32Array.from(sum).sort();
  const low = sorted[Math.floor(0.03 * sum.length)];
  const high = sorted[Math.floor(0.97 * sum.length)];
  const at = (x: number, y: number, z: number) => THREE.MathUtils.clamp((sum[(x % N) + (y % N) * N + (z % N) * N * N] - low) / (high - low), 0, 1);
  const step = 3;
  const bytes = new Uint8Array(4 * N ** 3);
  for (let i = 0; i < N ** 3; i++) {
    const x = i % N;
    const y = Math.floor(i / N) % N;
    const z = Math.floor(i / (N * N));
    const here = at(x, y, z);
    bytes.set([here, ...[at(x + step, y, z), at(x, y + step, z), at(x, y, z + step)].map((v) => 0.5 + 0.5 * (v - here))].map((v) => Math.round(255 * v)), i * 4);
  }
  const texture = new THREE.Data3DTexture(bytes, N, N, N);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** One rectangle per puff, its attributes `center`, `size`, `alpha` and `tint` (linear), `instanceCount` of them live. */
export type PuffGeometry = THREE.InstancedBufferGeometry;

/** An empty PuffGeometry's corners: a square 1 across. */
export function puffSquare(): PuffGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.instanceCount = 0;
  return geometry;
}

/** Numbers per puff in a layer's buffer: centre (3), size, alpha, tint (3), firm, share. */
const STRIDE = 10;

/** What every layer's materials share. */
interface Shared {
  gathered: THREE.WebGLRenderTarget;
  noise: { value: THREE.Texture };
  drift: { value: THREE.Vector3 };
  strength: { value: number };
  lens: { value: THREE.Vector2 };
  toDepth: { value: THREE.Vector2 };
  cameraWorld: { value: THREE.Matrix4 };
  exposure: { value: number };
}

/** The smoke between two distances from the camera, drawn on its own (see BODY.layers). */
class SmokeLayer {
  /** What shows it in the scene. */
  readonly mesh: THREE.Mesh;
  /** The part of the screen its puffs cover (−1..1 each way). */
  readonly bounds = new THREE.Vector4();
  /** About how far off its nearer smoke is (m; see FAR_UNIT). */
  private readonly middle = { value: 8 };
  /** Its puffs in view, as found, and how far off the near side of each is (m); then sorted by that into `sorted`, which is drawn. */
  private found = new Float32Array(0);
  private nearSide = new Float32Array(0);
  private readonly order: number[] = [];
  private sorted = new THREE.InstancedInterleavedBuffer(new Float32Array(0), STRIDE);
  private count = 0;
  private weights = 0;
  private fars = 0;
  private readonly puffs = new THREE.Scene();
  private readonly gather: THREE.Mesh<PuffGeometry, THREE.ShaderMaterial>;
  private readonly lighting = new THREE.Scene();
  /** Its colour and cover, and where its slices go, both × its cover. */
  private readonly lit = new THREE.WebGLRenderTarget(1, 1, { count: 2, type: THREE.HalfFloatType, depthBuffer: false });

  constructor(private readonly shared: Shared, slices: number, renderOrder: number) {
    const [colours, depths, sizes] = shared.gathered.textures;
    const bounds = { value: this.bounds };
    this.gather = new THREE.Mesh(
      puffSquare(),
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: GATHER_VERTEX,
        fragmentShader: GATHER_FRAGMENT,
        uniforms: { middle: this.middle, noise: shared.noise, drift: shared.drift, sun: fogSun.dir, strength: shared.strength },
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      }),
    );
    this.gather.frustumCulled = false;
    this.puffs.add(this.gather);
    this.makeRoom(256);

    const square = puffSquare();
    square.instanceCount = 1;
    const light = new THREE.Mesh(
      square,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: SCREEN_VERTEX,
        fragmentShader: LIGHT_FRAGMENT,
        uniforms: {
          ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
          bounds,
          middle: this.middle,
          lens: shared.lens,
          colours: { value: colours },
          depths: { value: depths },
          sizes: { value: sizes },
          toneMappingExposure: shared.exposure,
          cameraWorld: shared.cameraWorld,
          sun: fogSun.dir,
          strength: shared.strength,
        },
        fog: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.NoBlending,
      }),
    );
    light.frustumCulled = false;
    this.lighting.add(light);

    const stack = puffSquare();
    stack.instanceCount = slices;
    this.mesh = new THREE.Mesh(
      stack,
      new THREE.ShaderMaterial({
        vertexShader: SHOW_VERTEX,
        fragmentShader: SHOW_FRAGMENT,
        uniforms: { bounds, lit: { value: this.lit.textures[0] }, shape: { value: this.lit.textures[1] }, toDepth: shared.toDepth, most: { value: slices } },
        transparent: true,
        depthWrite: false,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
    this.mesh.visible = false;
  }

  /** Empties it, for this frame's puffs. */
  clear(): void {
    this.count = this.weights = this.fars = 0;
    this.bounds.set(1, 1, -1, -1);
  }

  /** Starts a puff `far` m off, `radius` m round, `share` (0..1) of it in this layer: gives back where in `taken` its other numbers go. */
  take(far: number, radius: number, firm: number, share: number, left: number, low: number, right: number, high: number): number {
    if (this.count === this.nearSide.length) this.makeRoom(this.count * 2);
    const o = this.count * STRIDE;
    this.found[o + 3] = radius * 2;
    this.found[o + 8] = firm;
    this.found[o + 9] = share;
    this.nearSide[this.count++] = far - radius;
    // Nearer ones count for more in the middle.
    this.weights += 1 / (far * far);
    this.fars += 1 / far;
    const b = this.bounds;
    b.set(Math.min(b.x, left), Math.min(b.y, low), Math.max(b.z, right), Math.max(b.w, high));
    return o;
  }

  /** The puffs taken so far (see STRIDE). */
  get taken(): Float32Array {
    return this.found;
  }

  /** Readies the puffs taken for drawing; false with none. */
  ready(): boolean {
    this.sort();
    if (this.count === 0) return false;
    this.middle.value = this.fars / this.weights;
    const b = this.bounds;
    b.set(Math.max(b.x, -1), Math.max(b.y, -1), Math.min(b.z, 1), Math.min(b.w, 1));
    return b.z > b.x && b.w > b.y;
  }

  /** Gathers and lights its puffs, by way of the shared picture. */
  draw(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, fog: THREE.Scene['fog']): void {
    const { width, height } = this.shared.gathered;
    if (this.lit.width !== width || this.lit.height !== height) this.lit.setSize(width, height);
    this.lighting.fog = fog;
    renderer.setRenderTarget(this.shared.gathered);
    renderer.render(this.puffs, camera);
    renderer.setRenderTarget(this.lit);
    renderer.render(this.lighting, camera);
  }

  /** Makes the buffers hold `count` puffs, keeping those found so far. */
  private makeRoom(count: number): void {
    const found = new Float32Array(count * STRIDE);
    found.set(this.found);
    this.found = found;
    const nearSide = new Float32Array(count);
    nearSide.set(this.nearSide);
    this.nearSide = nearSide;
    // A buffer on the graphics card can't grow: a new geometry gets a new one.
    this.gather.geometry.dispose();
    const geometry = (this.gather.geometry = puffSquare());
    this.sorted = new THREE.InstancedInterleavedBuffer(new Float32Array(count * STRIDE), STRIDE).setUsage(THREE.DynamicDrawUsage);
    for (const [name, size, at] of [['center', 3, 0], ['size', 1, 3], ['alpha', 1, 4], ['tint', 3, 5], ['firm', 1, 8], ['share', 1, 9]] as const) {
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.sorted, size, at));
    }
  }

  /** Puts the puffs in the buffer that's drawn, far to near, by their near side: a big puff of haze round a small dense one veils it. */
  private sort(): void {
    const { order, nearSide, found, count } = this;
    this.gather.geometry.instanceCount = count;
    if (count === 0) return;
    order.length = count;
    for (let i = 0; i < count; i++) order[i] = i;
    order.sort((a, b) => nearSide[b] - nearSide[a]);
    const out = this.sorted.array;
    for (let k = 0; k < count; k++) {
      const from = order[k] * STRIDE;
      for (let c = 0; c < STRIDE; c++) out[k * STRIDE + c] = found[from + c];
    }
    this.sorted.clearUpdateRanges();
    this.sorted.addUpdateRange(0, count * STRIDE);
    this.sorted.needsUpdate = true;
  }
}

export class SmokeBody {
  /** The billows' drift with the air (m). */
  private readonly drift = new THREE.Vector3();
  private shown = true;
  /** Each cloud's puffs, how firm they are, and what draws them one by one instead (see `on`), if anything stands by for that. */
  private readonly clouds = new Map<PuffGeometry, { firm: number; single: THREE.Object3D | null }>();
  private readonly bufferSize = new THREE.Vector2();
  private readonly shared: Shared = {
    gathered: new THREE.WebGLRenderTarget(1, 1, { count: 3, type: THREE.HalfFloatType, depthBuffer: false }),
    noise: { value: billowTexture() },
    drift: { value: this.drift },
    strength: { value: 1 },
    lens: { value: new THREE.Vector2() },
    toDepth: { value: new THREE.Vector2() },
    cameraWorld: { value: new THREE.Matrix4() },
    exposure: { value: 1 },
  };
  /** Where the player's car is (Game sets it): the first layer ends there. */
  readonly focus = new THREE.Vector3();
  /** Where each layer ends this frame (m; see BODY.layers). */
  private readonly ends = BODY.layers.map(({ to }) => to);
  /** Near to far; the far ones are drawn first. */
  private readonly layers = BODY.layers.map(({ slices }, k) => new SmokeLayer(this.shared, slices, BODY.renderOrder - k * 0.01));
  /** What shows it in the scene (Stage adds it there). */
  readonly mesh = new THREE.Object3D();

  constructor() {
    this.mesh.add(...this.layers.map((layer) => layer.mesh));
  }

  /** How strongly it's lit from one side (0..1): less under thick cloud or dust. */
  set strength(strength: number) {
    this.shared.strength.value = strength;
  }

  /** Whether smoke is drawn as one body, or (dev, to compare) puff by puff. */
  get on(): boolean {
    return this.shown;
  }

  set on(on: boolean) {
    this.shown = on;
    for (const { single } of this.clouds.values()) if (single) single.visible = !on;
  }

  /**
   * Makes a cloud's puffs part of the body; gives back what takes them out again.
   * @param single what draws them one by one, hidden while the body is `on`
   */
  add(geometry: PuffGeometry, firm: number, single: THREE.Object3D | null): () => void {
    this.clouds.set(geometry, { firm, single });
    if (single) single.visible = !this.shown;
    return () => void this.clouds.delete(geometry);
  }

  /** @param wind the air's movement (m/s), which carries the billows along */
  update(dt: number, wind: THREE.Vector3): void {
    this.drift.addScaledVector(wind, dt);
    this.drift.y += BODY.rise * dt;
  }

  /** Gathers and lights the smoke `camera` sees, ready for the scene (with its `fog`) to be drawn. Call just before that. */
  prepare(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, fog: THREE.Scene['fog']): void {
    camera.updateMatrixWorld();
    for (const layer of this.layers) layer.clear();
    if (this.shown) this.collect(camera);
    let any = false;
    for (const layer of this.layers) any = (layer.mesh.visible = layer.ready()) || any;
    if (any) this.draw(renderer, camera, fog);
  }

  /** Draws it once with nothing in it, so its shaders are compiled before the first smoke. */
  warmUp(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, fog: THREE.Scene['fog']): void {
    for (const layer of this.layers) {
      layer.clear();
      layer.ready();
      layer.bounds.set(-1, -1, 1, 1);
      layer.mesh.visible = true;
    }
    this.draw(renderer, camera, fog);
  }

  /** Draws the layers with smoke in them. */
  private draw(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, fog: THREE.Scene['fog']): void {
    const S = this.shared;
    const P = camera.projectionMatrix.elements;
    S.lens.value.set(P[0], P[5]);
    S.toDepth.value.set(P[10], P[14]);
    S.cameraWorld.value.copy(camera.matrixWorld);
    S.exposure.value = renderer.toneMappingExposure;
    const { x, y } = renderer.getDrawingBufferSize(this.bufferSize).multiplyScalar(BODY.scale).ceil();
    if (S.gathered.width !== x || S.gathered.height !== y) S.gathered.setSize(x, y);
    const target = renderer.getRenderTarget();
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(_clear);
    renderer.setClearColor(0x000000, 0);
    for (const layer of this.layers) if (layer.mesh.visible) layer.draw(renderer, camera, fog);
    renderer.setRenderTarget(target);
    renderer.setClearColor(_clear, alpha);
  }

  /** Finds the puffs in view and hands them to their layers. */
  private collect(camera: THREE.PerspectiveCamera): void {
    const m = camera.matrixWorldInverse.elements;
    const P = camera.projectionMatrix.elements;
    const ends = this.ends;
    const { x: cx, y: cy, z: cz } = this.focus;
    ends[0] = Math.max(-(m[2] * cx + m[6] * cy + m[10] * cz + m[14]), BODY.layers[0].to);
    for (let k = 1; k < ends.length; k++) ends[k] = Math.max(BODY.layers[k].to, ends[k - 1] * BODY.apart);
    for (const [geometry, { firm }] of this.clouds) {
      if (geometry.instanceCount === 0) continue;
      const at = geometry.getAttribute('center').array;
      const size = geometry.getAttribute('size').array;
      const alpha = geometry.getAttribute('alpha').array;
      const tint = geometry.getAttribute('tint').array;
      for (let i = 0; i < geometry.instanceCount; i++) {
        if (alpha[i] < 0.004) continue;
        const x = at[i * 3];
        const y = at[i * 3 + 1];
        const z = at[i * 3 + 2];
        const far = -(m[2] * x + m[6] * y + m[10] * z + m[14]);
        if (far <= BODY.near[0]) continue;
        const across = m[0] * x + m[4] * y + m[8] * z + m[12];
        const up = m[1] * x + m[5] * y + m[9] * z + m[13];
        const r = size[i] / 2;
        const sx = P[0] / far;
        const sy = P[5] / far;
        const left = (across - r) * sx;
        const right = (across + r) * sx;
        const low = (up - r) * sy;
        const high = (up + r) * sy;
        if (right < -1 || left > 1 || high < -1 || low > 1) continue;
        // How much of it lies past each border: the rest, of what came past the one before, is the layer's.
        let past = 1;
        for (let k = 0; k < this.layers.length && past > 0; k++) {
          const to = ends[k];
          const beyond = to === Infinity ? 0 : THREE.MathUtils.smoothstep(far, to / BODY.overlap, to * BODY.overlap);
          const share = past - beyond;
          past = beyond;
          if (share <= 0) continue;
          const layer = this.layers[k];
          const o = layer.take(far, r, firm, share, left, low, right, high);
          const f = layer.taken;
          f[o] = x;
          f[o + 1] = y;
          f[o + 2] = z;
          f[o + 4] = alpha[i];
          f[o + 5] = tint[i * 3];
          f[o + 6] = tint[i * 3 + 1];
          f[o + 7] = tint[i * 3 + 2];
        }
      }
    }
  }
}

const _clear = new THREE.Color();

/** The one all smoke is part of. */
export const smokeBody = new SmokeBody();
