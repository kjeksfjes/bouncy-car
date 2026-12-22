import * as THREE from 'three';
import { GRAVITY } from '../constants';
import { SUN_COLOR, SUN_DIR } from './stage';

/**
 * Ice crystals in thrown-up snow: tiny flat plates, each a mirror. One shows only when it tilts so
 * that it throws the sun into the eye, a brief flash as it tumbles, and is invisible between
 * (they're what makes snow glitter). Two kinds:
 * - `big`: a few to a puff, drawn far bigger than real crystals so a flash reads from the chase
 *   camera; white, or for `fire` of them a pale rainbow hue (`hues`, `saturation`). They flash
 *   whatever the weather;
 * - `fine`: a dust of much smaller ones filling the puffs, only with the sun on them, iridescent:
 *   the colour of each runs through the rainbow as it tilts (`sweep` times round over a flash), as
 *   ice splits the sun's light, `pale` of the way to white.
 * Each kind: `count` a puff, `size` m across, `life` s (all from..to; the last `fade` of it fading):
 * the spread-out lives are what thins the glitter out slowly once the powder has settled.
 *
 * Thrown up with the powder, up to half of `scatter` m/s off its way so they fill the puffs as those
 * grow, they lose the throw to `drag` (1/s) and then settle out of the cloud, sinking at about
 * `gravity` × g / `drag` and fluttering side to side (`flutter`: m/s, and rad/s round its circle).
 * They tumble at `spin` (rad/s), slowing by `spinDecay` (1/s) to `settleSpin`, so a flash lasts long
 * enough to be seen travelling down. They land on the ground and lie still (one facing the sun
 * keeps glinting). A flash is `sharp` narrow (the power on how well the mirror lines up with the
 * sun: higher is briefer and rarer), at its strongest (`peak` opaque) from `full` of a perfect
 * line-up. A flash only ever lightens what's behind it (screen blending: each colour goes
 * part of the way that's left to full), so on white snow it's a paler tint, never a darker dot.
 *
 * Nearer the camera than `spot` m they get no bigger on screen, so a flash stays a spot; the last
 * bit (`near`, m) they fade out, as they do far off (`far`, m). Feel values.
 */
const ICE = {
  capacity: 30000,
  scatter: 6,
  drag: 1.4,
  flutter: { speed: 0.25, turn: [2, 4] as const },
  spin: [4, 12] as const,
  spinDecay: 0.8,
  settleSpin: [0.6, 1.8] as const,
  fade: 0.3,
  full: 0.5,
  spot: 5,
  near: [0.3, 0.8] as const,
  far: [60, 120] as const,
  big: { count: 3, size: [0.04, 0.07] as const, life: [3, 9] as const, gravity: 0.05, sharp: 30, peak: 1, fire: 0.4, hues: [0, 0.62] as const, saturation: 0.6 },
  fine: { count: 10, size: [0.018, 0.034] as const, life: [4, 14] as const, gravity: 0.03, sharp: 11, peak: 1, sweep: 2, pale: 0.1 },
};

/** Over the powder they fly in (Particles' usual turn, 1), which would hide them; before the falling snow (10). */
const ICE_ORDER = 1.5;

/** The numbers kept for each crystal, in order, by attribute (see VERTEX). */
const LAYOUT = [
  ['position', 3],
  ['velocity', 3],
  ['times', 3],
  ['facing', 3],
  ['axis', 3],
  ['tumble', 2],
  ['flutter', 2],
  ['look', 2],
  ['colour', 3],
] as const;
const STRIDE = LAYOUT.reduce((sum, [, size]) => sum + size, 0);

/** The whole flight worked out from how each was thrown and how long ago: nothing is moved on the CPU. */
const VERTEX = /* glsl */ `
  attribute vec3 velocity;
  attribute vec3 times; // thrown at, how long it lives, how long till it lands (s)
  attribute vec3 facing; // the way its face points at first
  attribute vec3 axis; // what it tumbles round
  attribute vec2 tumble; // rad/s at first, and once settled
  attribute vec2 flutter; // rad/s round its circle, and where on it at first
  attribute vec2 look; // its size (m); its hue (0..1) if fine, else -1
  attribute vec3 colour;
  uniform float time;
  uniform float halfHeight;
  uniform float sunshine;
  uniform vec3 sunDir;
  varying vec3 vColour;
  varying float vFlash;
  void main() {
    float age = time - times.x;
    float fine = step(0.0, look.y);
    vFlash = 0.0;
    vColour = colour;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 1.0;
    if (age < 0.0 || age >= times.y || fine * (1.0 - sunshine) >= 1.0) return;

    // Landed, it lies as it fell.
    float t = min(age, times.z);
    float thrown = (1.0 - exp(-${ICE.drag.toFixed(2)} * t)) / ${ICE.drag.toFixed(2)};
    float sink = mix(${((GRAVITY * ICE.big.gravity) / ICE.drag).toFixed(4)}, ${((GRAVITY * ICE.fine.gravity) / ICE.drag).toFixed(4)}, fine);
    vec3 at = position + velocity * thrown;
    at.y -= sink * (t - thrown);
    float a = flutter.y + t * flutter.x;
    at.xz += ${ICE.flutter.speed.toFixed(3)} / flutter.x * vec2(sin(a) - sin(flutter.y), cos(flutter.y) - cos(a));

    float turned = tumble.y * t + (tumble.x - tumble.y) * (1.0 - exp(-${ICE.spinDecay.toFixed(2)} * t)) / ${ICE.spinDecay.toFixed(2)};
    vec3 n = facing * cos(turned) + cross(axis, facing) * sin(turned) + axis * dot(axis, facing) * (1.0 - cos(turned));
    vec3 toEye = cameraPosition - at;
    float far = length(toEye);
    toEye /= far;
    // Either face mirrors (reflect doesn't mind which way n points).
    float lined = max(dot(reflect(-toEye, n), sunDir), 0.0);
    float flash = min(1.0, pow(lined, mix(${ICE.big.sharp.toFixed(1)}, ${ICE.fine.sharp.toFixed(1)}, fine)) / ${ICE.full.toFixed(2)});
    flash *= mix(${ICE.big.peak.toFixed(2)}, ${ICE.fine.peak.toFixed(2)} * sunshine, fine);
    flash *= min(1.0, (times.y - age) / (times.y * ${ICE.fade.toFixed(2)}));
    flash *= smoothstep(${ICE.near[0].toFixed(2)}, ${ICE.near[1].toFixed(2)}, far) * (1.0 - smoothstep(${ICE.far[0].toFixed(1)}, ${ICE.far[1].toFixed(1)}, far));

    vec4 view = viewMatrix * vec4(at, 1.0);
    // Smaller than a pixel and a half it would flicker as it moves: fainter instead.
    float px = look.x * projectionMatrix[1][1] * halfHeight / max(-view.z, ${ICE.spot.toFixed(1)});
    flash *= min(1.0, px / 1.5);
    if (flash < 0.01) return;
    if (fine > 0.5) {
      float hue = look.y + ${ICE.fine.sweep.toFixed(1)} * acos(min(lined, 1.0));
      vec3 rainbow = 0.5 + 0.5 * cos(6.2832 * (hue + vec3(0.0, 0.67, 0.33)));
      vColour = mix(rainbow, vec3(1.0), ${ICE.fine.pale.toFixed(2)});
    }
    vFlash = flash;
    gl_PointSize = max(px, 1.5);
    gl_Position = projectionMatrix * view;
  }
`;

const FRAGMENT = /* glsl */ `
  varying vec3 vColour;
  varying float vFlash;
  void main() {
    float a = vFlash * (1.0 - smoothstep(0.1, 0.5, length(gl_PointCoord - 0.5)));
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColour, a);
    #include <colorspace_fragment>
    gl_FragColor.rgb *= a;
  }
`;

const between = (range: readonly [number, number]) => range[0] + Math.random() * (range[1] - range[0]);
const _v = new THREE.Vector3();
const _facing = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _c = new THREE.Color();

/** Glittering ice crystals in the snow cars throw up (see ICE). One draw call. */
export class IceGlints {
  private readonly data = new THREE.InterleavedBuffer(new Float32Array(ICE.capacity * STRIDE), STRIDE);
  private readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** The slot the next crystal goes in (the oldest's, once full), and how many new ones since the last update. */
  private next = 0;
  private fresh = 0;
  /** When the last of them is gone (s, on `time`). */
  private until = 0;
  private time = 0;

  /** @param groundAt the ground's height at (x, z), for landing on */
  constructor(
    scene: THREE.Scene,
    private readonly groundAt: (x: number, z: number) => number,
  ) {
    this.data.setUsage(THREE.DynamicDrawUsage);
    const geometry = new THREE.BufferGeometry();
    let offset = 0;
    for (const [name, size] of LAYOUT) {
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.data, size, offset));
      offset += size;
    }
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { time: { value: 0 }, halfHeight: { value: 400 }, sunshine: { value: 0 }, sunDir: { value: SUN_DIR } },
      transparent: true,
      depthWrite: false,
      // Screen blending (see ICE); the picture's own opacity stays as it is.
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneMinusDstColorFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
      toneMapped: false,
    });
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = ICE_ORDER;
    this.points.visible = false;
    scene.add(this.points);
  }

  /** A puff's crystals, big and fine, from `at`, flying with `velocity` give or take (see ICE.scatter). */
  emit(at: THREE.Vector3, velocity: THREE.Vector3): void {
    for (let i = 0; i < ICE.big.count; i++) this.throw(at, velocity, false);
    for (let i = 0; i < ICE.fine.count; i++) this.throw(at, velocity, true);
  }

  private throw(at: THREE.Vector3, velocity: THREE.Vector3, fine: boolean): void {
    const kind = fine ? ICE.fine : ICE.big;
    _v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(ICE.scatter).add(velocity);
    // Down where its throw takes it, at a steady sink from there (it slows within the first second or so).
    const sink = (GRAVITY * kind.gravity) / ICE.drag;
    const ground = this.groundAt(at.x + _v.x / ICE.drag, at.z + _v.z / ICE.drag) + 0.02;
    const lands = Math.max(0, (at.y + (_v.y + sink) / ICE.drag - ground) / sink);
    const life = between(kind.life);
    _facing.randomDirection();
    _axis.randomDirection();
    if (fine || Math.random() >= ICE.big.fire) _c.copy(SUN_COLOR);
    else _c.setHSL(between(ICE.big.hues), ICE.big.saturation, 0.6);
    const turn = between(ICE.flutter.turn) * (Math.random() < 0.5 ? -1 : 1);
    // In LAYOUT's order.
    (this.data.array as Float32Array).set(
      [
        at.x, at.y, at.z,
        _v.x, _v.y, _v.z,
        this.time, life, lands,
        _facing.x, _facing.y, _facing.z,
        _axis.x, _axis.y, _axis.z,
        between(ICE.spin), between(ICE.settleSpin),
        turn, Math.random() * Math.PI * 2,
        between(kind.size), fine ? Math.random() : -1,
        _c.r, _c.g, _c.b,
      ],
      this.next * STRIDE,
    );
    this.next = (this.next + 1) % ICE.capacity;
    this.fresh = Math.min(this.fresh + 1, ICE.capacity);
    this.until = Math.max(this.until, this.time + life);
  }

  /**
   * @param halfHeight half the drawing-buffer height in pixels (for their size)
   * @param sunshine how clear the sun shines on them (0..1), for the fine ones
   */
  update(dt: number, halfHeight: number, sunshine: number): void {
    this.time += dt;
    const u = this.points.material.uniforms;
    u.time.value = this.time;
    u.halfHeight.value = halfHeight;
    u.sunshine.value = sunshine;
    this.points.visible = this.time < this.until;
    if (this.fresh === 0) return;
    // Only the new ones go up: the slots before `next`, round the end of the buffer if need be.
    const from = this.next - this.fresh;
    if (from >= 0) this.data.addUpdateRange(from * STRIDE, this.fresh * STRIDE);
    else {
      this.data.addUpdateRange(0, this.next * STRIDE);
      this.data.addUpdateRange((from + ICE.capacity) * STRIDE, -from * STRIDE);
    }
    this.data.needsUpdate = true;
    this.fresh = 0;
  }
}
