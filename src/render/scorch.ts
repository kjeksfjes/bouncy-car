import * as THREE from 'three';

/**
 * Ground charred where fire burned (see Scorch). Feel values.
 *
 * - Each mark is an oval round the ground that burned, reaching `margin` m past it each way, laid as a
 *   `grid` × `grid` mesh on the drawn ground (`lift` m over it, and a polygon offset).
 * - Black ash and soot (`colour`, linear) shading out to sand browned by the heat (`rim`) round
 *   its edge, at most `alpha` opaque, mottled and speckled by `mottle` (share) and its edge
 *   ragged by `ragged` (share of its size). It spreads out from the middle as it chars.
 * - At most `capacity` marks (one a strike); past that the oldest go first (a ring).
 */
const SCORCH = {
  margin: 1,
  grid: 24,
  lift: 0.02,
  colour: new THREE.Color(0.018, 0.015, 0.012),
  rim: new THREE.Color(0.09, 0.04, 0.015),
  alpha: 0.95,
  mottle: 0.4,
  ragged: 0.45,
  capacity: 12,
};

const VERTEX = /* glsl */ `
  attribute vec2 spot;
  attribute vec2 mark;
  varying vec2 vSpot;
  varying vec2 vMark;
  #include <fog_pars_vertex>
  void main() {
    vSpot = spot;
    vMark = mark;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

/**
 * A mark (`vSpot`: where in its oval, −1..1 each way; `vMark`: its own noise offset, and how far
 * it has charred 0..1): black, ragged at its edge, mottled within, spreading out as it chars.
 */
const FRAGMENT = /* glsl */ `
  uniform vec3 colour;
  uniform vec3 rim;
  uniform float alpha;
  uniform float mottle;
  uniform float ragged;
  varying vec2 vSpot;
  varying vec2 vMark;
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
    float seed = vMark.x;
    float charred = vMark.y;
    if (charred <= 0.0) discard;
    vec2 p = vSpot + seed;
    float edge = 0.6 * noise(p * 2.5) + 0.4 * noise(p * 6.0);
    float reach = 0.3 + 0.7 * charred;
    float d = length(vSpot) / reach + (edge - 0.5) * ragged;
    float a = 1.0 - smoothstep(0.55, 1.0, d);
    // Never out to the mesh's own edge, which would show as a straight line.
    a *= 1.0 - smoothstep(0.85, 1.0, max(abs(vSpot.x), abs(vSpot.y)));
    // Patchy within, speckled finer.
    float speckle = 0.6 * noise(p * 9.0 + 3.1) + 0.4 * noise(p * 31.0 - 7.7);
    a *= 1.0 - mottle + mottle * speckle;
    a *= alpha * smoothstep(0.0, 0.3, charred);
    if (a < 0.005) discard;
    vec3 tint = mix(colour, rim, smoothstep(0.35, 0.85, d));
    gl_FragColor = vec4(tint, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

const _corner = new THREE.Vector3();

/** Charred marks on the ground under fires (see SCORCH): one mesh, one draw call. */
export class Scorch {
  private readonly geometry = new THREE.BufferGeometry();
  private readonly positions: THREE.BufferAttribute;
  private readonly spots: THREE.BufferAttribute;
  private readonly marks: THREE.BufferAttribute;
  private next = 0;
  /** Vertices per mark. */
  private readonly per: number;

  /** @param ground the drawn ground's height at (x, z) (see Terrain.surfaceHeight) */
  constructor(
    scene: THREE.Scene,
    private readonly ground: (x: number, z: number) => number,
  ) {
    const S = SCORCH;
    const side = S.grid + 1;
    this.per = side * side;
    const vertices = S.capacity * this.per;
    this.positions = new THREE.BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.spots = new THREE.BufferAttribute(new Float32Array(vertices * 2), 2).setUsage(THREE.DynamicDrawUsage);
    this.marks = new THREE.BufferAttribute(new Float32Array(vertices * 2), 2).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.positions);
    this.geometry.setAttribute('spot', this.spots);
    this.geometry.setAttribute('mark', this.marks);
    const index: number[] = [];
    for (let m = 0; m < S.capacity; m++) {
      const base = m * this.per;
      for (let j = 0; j < S.grid; j++) {
        for (let i = 0; i < S.grid; i++) {
          const a = base + j * side + i;
          index.push(a, a + side, a + 1, a + 1, a + side, a + side + 1);
        }
      }
    }
    this.geometry.setIndex(index);
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { colour: { value: S.colour }, rim: { value: S.rim }, alpha: { value: S.alpha }, mottle: { value: S.mottle }, ragged: { value: S.ragged } },
      ]),
      fog: true,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(this.geometry, material);
    mesh.frustumCulled = false;
    scene.add(mesh);
  }

  /**
   * Lays a mark, not yet charred, round a patch from `at` along `heading` (unit, flat), `length`
   * × `breadth` m. Gives back its number, for `char`.
   */
  lay(at: THREE.Vector3, heading: THREE.Vector3, length: number, breadth: number): number {
    const S = SCORCH;
    const m = this.next;
    this.next = (this.next + 1) % S.capacity;
    const side = S.grid + 1;
    const halfLength = length / 2 + S.margin;
    const halfBreadth = breadth / 2 + S.margin;
    const middleX = at.x + heading.x * (length / 2);
    const middleZ = at.z + heading.z * (length / 2);
    const seed = Math.random() * 50;
    for (let j = 0; j < side; j++) {
      for (let i = 0; i < side; i++) {
        const u = (i / S.grid) * 2 - 1;
        const v = (j / S.grid) * 2 - 1;
        const x = middleX + heading.x * u * halfLength - heading.z * v * halfBreadth;
        const z = middleZ + heading.z * u * halfLength + heading.x * v * halfBreadth;
        const k = m * this.per + j * side + i;
        _corner.set(x, this.ground(x, z) + S.lift, z).toArray(this.positions.array as Float32Array, k * 3);
        this.spots.setXY(k, u, v);
        this.marks.setXY(k, seed, 0);
      }
    }
    this.flush(m, this.positions);
    this.flush(m, this.spots);
    this.flush(m, this.marks);
    return m;
  }

  /** Mark `m` has charred `amount` (0..1) of the way. */
  char(m: number, amount: number): void {
    for (let k = m * this.per; k < (m + 1) * this.per; k++) this.marks.setY(k, amount);
    this.flush(m, this.marks);
  }

  /** Uploads mark `m`'s part of `attribute`. */
  private flush(m: number, attribute: THREE.BufferAttribute): void {
    attribute.addUpdateRange(m * this.per * attribute.itemSize, this.per * attribute.itemSize);
    attribute.needsUpdate = true;
  }
}
