import * as THREE from 'three';
import { fogSun } from './fogFade';

/**
 * Smoke, dust and powder drawn as one body rather than a heap of round puffs. Three steps a frame:
 * 1. Gather: every puff adds its thickness, colour and distance to a small picture, where they melt
 *    together. Billows run through them all: noise fixed in the air, the same for every puff that
 *    drifts through a place, which frays their edges and lights their lumps from the sun's side.
 *    Each puff reads it on its own flat square, never at the picture's mixed distance: that jumps
 *    where near and far smoke overlap, and would drag the billows out into stripes.
 * 2. Light: that picture is lit once, as a whole, from how the thickness falls off toward the sun.
 * 3. Show: it's laid into the scene in `slices` slices spread over the smoke's depth at each pixel,
 *    each hidden by whatever stands in front of it, so a car in the smoke is part veiled, and the
 *    ground doesn't cut it off in a line. The depth test does it: no copy of the scene's depth.
 *
 * The cost follows the smoke's size on screen, not how many puffs overlap at full resolution; with
 * no smoke in view nothing is drawn. Feel values.
 */
const BODY = {
  /** The gathered picture's size, as a share of the screen's pixels each way (smoke is soft: it doesn't show). */
  scale: 0.4,
  /** At most (thick smoke): thin smoke takes fewer, one for each `perSlice` it covers, as a very faint slice would be lost in the screen's 256 steps a colour, tinting it. */
  slices: 8,
  perSlice: 0.1,
  /** Puffs fade out nearer the camera than the second distance (m), gone by the first, rather than popping as it passes through them. */
  near: [0.2, 1.4] as const,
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
 * SmokeBody.findBounds): it holds small numbers finely and big ones coarsely, and overflows on the
 * squares of plain metres.
 */
const FAR_UNIT = 100;

const GATHER_VERTEX = /* glsl */ `
  in vec3 center;
  in float size;
  in float alpha;
  in vec3 tint;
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
    vAlpha = alpha * smoothstep(${BODY.near[0].toFixed(2)}, ${BODY.near[1].toFixed(2)}, vFar);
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
  uniform float firm;
  uniform float middle;
  in vec2 vAt;
  in float vAlpha;
  in vec3 vTint;
  in float vFar;
  in float vSize;
  in vec3 vAir;
  layout(location = 0) out vec4 outColour;
  layout(location = 1) out vec4 outDepth;
  void main() {
    float r2 = dot(vAt, vAt);
    if (r2 >= 1.0) discard;
    float a = (1.0 - r2) * (1.0 - r2);
    // Firmer while it's dense; thinning, it falls off all the way from its middle, so no round edge shows.
    a = mix(a, smoothstep(0.0, 0.6, a), firm * smoothstep(0.1, 0.6, vAlpha));
    // The billows here (x), and how they rise along each way in the world (the rest).
    float big = smoothstep(${BODY.billowsBy[0].toFixed(1)}, ${BODY.billowsBy[1].toFixed(1)}, vSize);
    vec4 b = mix(texture(noise, vAir / ${BODY.billows[0].toFixed(1)}), texture(noise, vAir / ${BODY.billows[1].toFixed(1)}), big);
    a *= smoothstep(0.0, 1.0, a / mix(0.05, ${BODY.fray.toFixed(2)}, b.x)) * vAlpha;
    float x = -${BODY.relief.toFixed(2)} * strength * dot(b.yzw * 2.0 - 1.0, normalize(sun + vec3(0.0, 0.5, 0.0)));
    float facing = 0.5 + 0.5 * x / sqrt(1.0 + x * x);
    float dark = 1.0 - smoothstep(0.02, 0.25, dot(vTint, vec3(0.2126, 0.7152, 0.0722)));
    vec3 colour = vTint * mix(${BODY.lumps[0].toFixed(2)}, ${BODY.lumps[1].toFixed(2)}, facing) + ${BODY.sheen.toFixed(3)} * facing * facing * strength * dark;
    // Thicknesses add up where see-throughness multiplies.
    float thick = -log(1.0 - min(a, 0.98));
    // Nearer smoke counts for more in the colour, as it covers what's behind it.
    float front = 10.0 / (vFar + 2.0);
    float w = thick * front * front;
    outColour = vec4(colour * w, w);
    float far = (vFar - middle) / ${FAR_UNIT.toFixed(1)};
    float deep = vSize * ${BODY.deep.toFixed(3)} / ${FAR_UNIT.toFixed(1)};
    outDepth = vec4(thick, thick * far, thick * (far * far + deep * deep), thick * vSize);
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
  uniform vec2 lens;
  uniform mat4 cameraWorld;
  uniform vec3 sun;
  uniform float strength;
  uniform float middle;
  in vec2 vScreen;
  layout(location = 0) out vec4 outLit;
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
    float size = d.w / d.x;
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
  uniform sampler2D depths;
  uniform vec2 toDepth;
  uniform float middle;
  varying vec2 vScreen;
  varying float vSlice;
  void main() {
    vec2 uv = vScreen * 0.5 + 0.5;
    vec4 c = texture2D(lit, uv);
    if (c.a < 0.004) discard;
    float slices = clamp(ceil(c.a / ${BODY.perSlice.toFixed(3)}), 1.0, ${BODY.slices.toFixed(1)});
    if (vSlice > slices - 0.5) discard;
    vec4 d = texture2D(depths, uv);
    float far = d.y / max(d.x, 1e-5);
    float spread = sqrt(max(d.z / max(d.x, 1e-5) - far * far, 0.0));
    // Spread evenly over the smoke's depth (3.46: an even spread's width in standard deviations),
    // shifted from pixel to pixel so no steps show where the slices meet the ground.
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float slice = (vSlice + jitter) / slices - 0.5;
    float z = max((far + 3.46 * spread * slice) * ${FAR_UNIT.toFixed(1)} + middle, 0.15);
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

export class SmokeBody {
  /** The billows' drift with the air (m). */
  private readonly drift = new THREE.Vector3();
  private readonly sided = { value: 1 };
  private readonly noise = { value: billowTexture() };
  private shown = true;
  private readonly puffs = new THREE.Scene();
  /** Each cloud's puffs, and what draws them one by one instead (see `on`), if anything stands by for that. */
  private readonly clouds = new Map<THREE.Mesh<PuffGeometry, THREE.ShaderMaterial>, THREE.Object3D | null>();
  private readonly lighting = new THREE.Scene();
  private readonly bounds = new THREE.Vector4();
  /** About how far off the nearer smoke is (m; see FAR_UNIT). */
  private readonly middle = { value: 8 };
  private readonly lens = new THREE.Vector2();
  private readonly toDepth = new THREE.Vector2();
  private readonly cameraWorld = new THREE.Matrix4();
  private readonly bufferSize = new THREE.Vector2();
  private readonly gathered = new THREE.WebGLRenderTarget(1, 1, { count: 2, type: THREE.HalfFloatType, depthBuffer: false });
  private readonly lit = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly lightMaterial: THREE.ShaderMaterial;
  /** What shows it in the scene (Stage adds it there). */
  readonly mesh: THREE.Mesh;

  constructor() {
    const shared = { bounds: { value: this.bounds }, middle: this.middle, lens: { value: this.lens }, depths: { value: this.gathered.textures[1] } };
    this.lightMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: SCREEN_VERTEX,
      fragmentShader: LIGHT_FRAGMENT,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        ...shared,
        toneMappingExposure: { value: 1 },
        colours: { value: this.gathered.textures[0] },
        cameraWorld: { value: this.cameraWorld },
        sun: fogSun.dir,
        strength: this.sided,
      },
      fog: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    const square = puffSquare();
    square.instanceCount = 1;
    const light = new THREE.Mesh(square, this.lightMaterial);
    light.frustumCulled = false;
    this.lighting.add(light);

    const slices = puffSquare();
    slices.instanceCount = BODY.slices;
    this.mesh = new THREE.Mesh(
      slices,
      new THREE.ShaderMaterial({
        vertexShader: SHOW_VERTEX,
        fragmentShader: SHOW_FRAGMENT,
        uniforms: { ...shared, lit: { value: this.lit.texture }, toDepth: { value: this.toDepth } },
        transparent: true,
        depthWrite: false,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = BODY.renderOrder;
    this.mesh.visible = false;
  }

  /** How strongly it's lit from one side (0..1): less under thick cloud or dust. */
  set strength(strength: number) {
    this.sided.value = strength;
  }

  /** Whether smoke is drawn as one body, or (dev, to compare) puff by puff. */
  get on(): boolean {
    return this.shown;
  }

  set on(on: boolean) {
    this.shown = on;
    for (const single of this.clouds.values()) if (single) single.visible = !on;
  }

  /**
   * Makes a cloud's puffs part of the body; gives back what takes them out again.
   * @param single what draws them one by one, hidden while the body is `on`
   */
  add(geometry: PuffGeometry, firm: number, single: THREE.Object3D | null): () => void {
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: GATHER_VERTEX,
      fragmentShader: GATHER_FRAGMENT,
      uniforms: { firm: { value: firm }, middle: this.middle, noise: this.noise, drift: { value: this.drift }, sun: fogSun.dir, strength: this.sided },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    this.puffs.add(mesh);
    this.clouds.set(mesh, single);
    if (single) single.visible = !this.shown;
    return () => {
      this.puffs.remove(mesh);
      this.clouds.delete(mesh);
      material.dispose();
    };
  }

  /** @param wind the air's movement (m/s), which carries the billows along */
  update(dt: number, wind: THREE.Vector3): void {
    this.drift.addScaledVector(wind, dt);
    this.drift.y += BODY.rise * dt;
  }

  /** Gathers and lights the smoke `camera` sees, ready for the scene (with its `fog`) to be drawn. Call just before that. */
  prepare(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, fog: THREE.Scene['fog']): void {
    this.lighting.fog = fog;
    camera.updateMatrixWorld();
    this.mesh.visible = this.shown && this.findBounds(camera);
    if (this.mesh.visible) this.draw(renderer, camera);
  }

  /** Draws it once with nothing in it, so its shaders are compiled before the first smoke. */
  warmUp(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, fog: THREE.Scene['fog']): void {
    this.lighting.fog = fog;
    this.bounds.set(-1, -1, 1, 1);
    this.draw(renderer, camera);
  }

  private draw(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): void {
    const P = camera.projectionMatrix.elements;
    this.lens.set(P[0], P[5]);
    this.toDepth.set(P[10], P[14]);
    this.cameraWorld.copy(camera.matrixWorld);
    this.lightMaterial.uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
    renderer.getDrawingBufferSize(this.bufferSize).multiplyScalar(BODY.scale).ceil();
    if (this.gathered.width !== this.bufferSize.x || this.gathered.height !== this.bufferSize.y) {
      this.gathered.setSize(this.bufferSize.x, this.bufferSize.y);
      this.lit.setSize(this.bufferSize.x, this.bufferSize.y);
    }
    const target = renderer.getRenderTarget();
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(_clear);
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.gathered);
    renderer.render(this.puffs, camera);
    renderer.setRenderTarget(this.lit);
    renderer.render(this.lighting, camera);
    renderer.setRenderTarget(target);
    renderer.setClearColor(_clear, alpha);
  }

  /** The part of the screen the puffs cover, into `bounds` (−1..1 each way), and their `middle`; false with none in view. */
  private findBounds(camera: THREE.PerspectiveCamera): boolean {
    const m = camera.matrixWorldInverse.elements;
    const P = camera.projectionMatrix.elements;
    let left = 1;
    let low = 1;
    let right = -1;
    let high = -1;
    let weights = 0;
    let fars = 0;
    for (const { geometry } of this.clouds.keys()) {
      if (geometry.instanceCount === 0) continue;
      const at = geometry.getAttribute('center').array;
      const size = geometry.getAttribute('size').array;
      const alpha = geometry.getAttribute('alpha').array;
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
        const l = (across - r) * sx;
        const rt = (across + r) * sx;
        const b = (up - r) * sy;
        const t = (up + r) * sy;
        if (rt < -1 || l > 1 || t < -1 || b > 1) continue;
        // Nearer ones count for more.
        weights += 1 / (far * far);
        fars += 1 / far;
        if (l < left) left = l;
        if (rt > right) right = rt;
        if (b < low) low = b;
        if (t > high) high = t;
      }
    }
    if (weights > 0) this.middle.value = fars / weights;
    this.bounds.set(Math.max(left, -1), Math.max(low, -1), Math.min(right, 1), Math.min(high, 1));
    return right > left && high > low;
  }
}

const _clear = new THREE.Color();

/** The one all smoke is part of. */
export const smokeBody = new SmokeBody();
