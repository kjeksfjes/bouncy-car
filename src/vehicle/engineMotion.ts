import * as THREE from 'three';
import { CAR_MARK, FAN_BLUR_ORDER } from '../render/groundOrder';

/**
 * How the engine moves. What turns on it (the crankshaft's pulleys, the fan, the alternator, the
 * power steering pump and the belts between them) is one piece of the car (`engine-moving`), turned
 * in the vertex shader about each part's own shaft, so the crush, dents and dust treat it as they do
 * the rest. The engine with all that on it rocks on its mounts, about the crankshaft, and what joins
 * it to the car (`engine-hoses`: hoses, cables, mounts) bends along in the same shader, as does the
 * throttle's linkage on it, which follows the pedal.
 */

/**
 * The turning as it's drawn. At its real speed the fan passes several blades per frame, which looks
 * like it stands still or turns backwards, so the crankshaft's speed is squeezed: true when it barely
 * turns, and never past `most` turns per second (the fan, geared up 1.35, then stays under half a
 * blade per frame at 60 fps). A faint disc over the blades shows the rest of the speed: none at
 * `blur.from` rpm, `blur.most` opaque from `blur.to`. Under `stopped` rpm it stands still. By eye.
 */
const TURNING = {
  most: 4,
  stopped: 40,
  blur: { from: 300, to: 4500, most: 0.4 },
  /** The angle starts over after this many turns, to keep its precision in the shader. */
  wrap: 1000,
};
/** The maker's print on a belt: how many along it, how much of the way each one covers, and its colour: worn, just lighter than the rubber (#1c1d20). By eye. */
const PRINT = { count: 3, share: 0.35, colour: '#3a3b3e' };

/**
 * The engine leaning on its rubber mounts (radians, + as the crankshaft turns): against the
 * crankshaft by up to `most`, flat out in first gear, less in the higher ones (see Drivetrain.twist).
 * With the hood shut it's `shut` of that: the hood's collar closes on the air cleaner, which mustn't
 * swing out through it. It swings there on a spring of `hertz`, `damping` of the way to not swinging
 * past. Idling it shakes by `idle.shake`, less from `idle.from` rpm and not at all from `idle.to`,
 * once for every two turns of the crankshaft, as a cylinder firing a little weaker shakes it. By eye.
 */
const ROCK = {
  most: 0.031,
  shut: 0.5,
  hertz: 4.5,
  damping: 0.3,
  idle: { shake: 0.004, from: 1000, to: 2200 },
};

/**
 * The throttle's levers: how far they lean along the car (radians from upright, + backward) with the
 * pedal up and all the way down, and how quickly they follow it (1/s). By eye.
 */
export const LEVERS = { shut: -0.56, open: 0.56, rate: 14 };

/** Makes `geo` turn about the shaft at (x, y), `ratio` times as fast as the crankshaft. */
export function turnAbout(geo: THREE.BufferGeometry, x: number, y: number, ratio: number): void {
  setTurn(geo, x, y, ratio, () => 0);
}

/** Makes `geo` bend along as the engine rocks about the crankshaft at (x, y): `share` (0..1) of the way, by vertex. */
export function rockAbout(geo: THREE.BufferGeometry, x: number, y: number, share: (vertex: number) => number): void {
  setTurn(geo, x, y, 0, share);
}

/**
 * Makes `geo` (already turning or rocking, see above) follow the throttle's levers too: each vertex
 * goes `share` (0..1) of the way a point on a lever goes that sits at `arm` (up, back) from its shaft
 * with the pedal up.
 */
export function pullAlong(geo: THREE.BufferGeometry, arm: (vertex: number) => readonly [number, number], share: (vertex: number) => number): void {
  const pull = geo.getAttribute('aPull');
  for (let i = 0; i < pull.count; i++) pull.setXYZ(i, ...arm(i), share(i));
}

function setTurn(geo: THREE.BufferGeometry, x: number, y: number, ratio: number, share: (vertex: number) => number): void {
  const at = geo.getAttribute('position');
  const turn = new Float32Array(at.count * 4);
  for (let i = 0; i < at.count; i++) turn.set([at.getX(i) - x, at.getY(i) - y, ratio, share(i)], i * 4);
  geo.setAttribute('aTurn', new THREE.BufferAttribute(turn, 4));
  geo.setAttribute('aBelt', new THREE.BufferAttribute(new Float32Array(at.count * 2), 2));
  geo.setAttribute('aPull', new THREE.BufferAttribute(new Float32Array(at.count * 3), 3));
}

/**
 * A belt `width` wide about z 0 between two loops of matching points (`outer` and `inner`, counter-
 * clockwise seen from +Z), its print running along it as the crankshaft's pulley (`radius`) drives it.
 */
export function runningBelt(outer: THREE.Vector2[], inner: THREE.Vector2[], width: number, radius: number): THREE.BufferGeometry {
  const n = outer.length;
  const far = [0];
  for (let i = 0; i < n; i++) far.push(far[i] + outer[i].distanceTo(outer[(i + 1) % n]));
  const spacing = far[n] / PRINT.count;
  const positions: number[] = [];
  const belt: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const corner = (loop: THREE.Vector2[], end: 0 | 1, z: number) => ({ p: loop[end ? j : i], z, along: far[i + end] / spacing });
    const quad = (...[a, b, c, d]: ReturnType<typeof corner>[]) => {
      for (const { p, z, along } of [a, b, c, a, c, d]) {
        positions.push(p.x, p.y, z);
        belt.push(along, radius / spacing);
      }
    };
    const [front, back] = [-width / 2, width / 2];
    quad(corner(outer, 0, front), corner(outer, 1, front), corner(outer, 1, back), corner(outer, 0, back));
    quad(corner(inner, 0, back), corner(inner, 1, back), corner(inner, 1, front), corner(inner, 0, front));
    quad(corner(outer, 0, front), corner(inner, 0, front), corner(inner, 1, front), corner(outer, 1, front));
    quad(corner(outer, 1, back), corner(inner, 1, back), corner(inner, 0, back), corner(outer, 0, back));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  // Unused, but merging needs all parts alike.
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  geo.computeVertexNormals();
  geo.setAttribute('aTurn', new THREE.BufferAttribute(new Float32Array((positions.length / 3) * 4), 4));
  geo.setAttribute('aBelt', new THREE.Float32BufferAttribute(belt, 2));
  geo.setAttribute('aPull', new THREE.BufferAttribute(new Float32Array(positions.length), 3));
  return geo;
}

/**
 * The fan's disc of blur, twice: over the car's own parts it's drawn before the car's lid, which would
 * hide it (see carModel's lid), and elsewhere, over the ground, with the other see-through things.
 */
export function fanBlur(disc: THREE.BufferGeometry): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] {
  const look = { color: '#5c5f63', flatShading: true, depthWrite: false, side: THREE.DoubleSide, stencilWrite: true, stencilRef: CAR_MARK };
  // See-through by its blending alone, it's drawn among the solid things.
  const overCar = new THREE.Mesh(disc, new THREE.MeshStandardMaterial({ ...look, blending: THREE.CustomBlending, stencilFunc: THREE.EqualStencilFunc }));
  overCar.renderOrder = FAN_BLUR_ORDER;
  const overGround = new THREE.Mesh(disc, new THREE.MeshStandardMaterial({ ...look, transparent: true, stencilFunc: THREE.NotEqualStencilFunc }));
  return [overCar, overGround];
}

/**
 * One car's engine moving. Takes over its two materials: the turning parts' and hoses' own (`solid`)
 * and the fan's disc of blur (see fanBlur). `engine` are the meshes that rock as a whole, about the crankshaft at
 * `axis` (car-local).
 */
export class EngineMotion {
  private readonly turned = { value: 0 };
  /** How far it leans, and how fast that changes (radians, /s). */
  private lean = 0;
  private swing = 0;
  private readonly rocked = { value: 0 };
  /** How far the throttle's levers have turned from the pedal up (radians). */
  private readonly pulled = { value: 0 };
  /** Where its idle shake has come to. */
  private shake = 0;
  private readonly engine: { mesh: THREE.Mesh; rest: THREE.Vector3 }[];

  constructor(
    readonly solid: THREE.MeshStandardMaterial,
    readonly blur: THREE.MeshStandardMaterial[],
    engine: THREE.Mesh[],
    private readonly axis: THREE.Vector2,
  ) {
    this.engine = engine.map((mesh) => ({ mesh, rest: mesh.position.clone() }));
    const before = solid.onBeforeCompile;
    const key = solid.customProgramCacheKey.bind(solid);
    const print = new THREE.Color(PRINT.colour);
    const f = (x: number) => x.toFixed(4);
    solid.customProgramCacheKey = () => `${key()}-engineTurn`;
    solid.onBeforeCompile = (shader, renderer) => {
      before.call(solid, shader, renderer);
      shader.uniforms.engineTurn = this.turned;
      shader.uniforms.engineRock = this.rocked;
      shader.uniforms.enginePull = this.pulled;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aTurn;\nattribute vec2 aBelt;\nattribute vec3 aPull;\nuniform float enginePull;\nuniform float engineTurn;\nuniform float engineRock;\nvarying vec2 vBelt;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vec2 pulledBy = aPull.z * ( mat2( cos( enginePull ), sin( enginePull ), - sin( enginePull ), cos( enginePull ) ) * aPull.xy - aPull.xy );
transformed.yz += pulledBy;
vec2 turnFrom = aTurn.xy + vec2( 0.0, pulledBy.x );
float turnAngle = engineTurn * aTurn.z + engineRock * aTurn.w;
transformed.xy += mat2( cos( turnAngle ), sin( turnAngle ), - sin( turnAngle ), cos( turnAngle ) ) * turnFrom - turnFrom;
vBelt = vec2( aBelt.x - engineTurn * aBelt.y, aBelt.y );`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vBelt;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
if ( vBelt.y > 0.0 && fract( vBelt.x ) < ${f(PRINT.share)} ) diffuseColor.rgb = vec3( ${f(print.r)}, ${f(print.g)}, ${f(print.b)} );`,
        );
    };
  }

  /**
   * One frame (`dt` s of game time) at `rpm`, twisting on its mounts by `twist` (see Drivetrain.twist),
   * the throttle's pedal down by `pedal` (0..1), under a shut hood or not. Seen from the front it turns clockwise, as V8s do.
   */
  update(dt: number, rpm: number, twist: number, pedal: number, hoodShut: boolean): void {
    const T = TURNING;
    const real = rpm < T.stopped ? 0 : rpm / 60;
    const drawn = (T.most * real) / (T.most + real);
    this.turned.value = (this.turned.value + drawn * dt * 2 * Math.PI) % (T.wrap * 2 * Math.PI);
    const opacity = T.blur.most * THREE.MathUtils.clamp((rpm - T.blur.from) / (T.blur.to - T.blur.from), 0, 1);
    for (const blur of this.blur) {
      blur.opacity = opacity;
      blur.visible = opacity > 0;
    }
    this.pulled.value += (pedal * (LEVERS.open - LEVERS.shut) - this.pulled.value) * (1 - Math.exp(-LEVERS.rate * dt));
    this.rock(dt, rpm, twist, hoodShut);
  }

  private rock(dt: number, rpm: number, twist: number, hoodShut: boolean): void {
    const R = ROCK;
    const target = -twist * R.most * (hoodShut ? R.shut : 1);
    const w = R.hertz * 2 * Math.PI;
    // In steps short enough for the spring, whatever the frame rate.
    const steps = Math.ceil(dt / 0.01);
    for (let i = 0; i < steps; i++) {
      this.swing += (w * w * (target - this.lean) - 2 * R.damping * w * this.swing) * (dt / steps);
      this.lean += this.swing * (dt / steps);
    }
    this.shake += (rpm / 60) * Math.PI * dt;
    const { smoothstep } = THREE.MathUtils;
    const rough = R.idle.shake * smoothstep(rpm, 0, 300) * (1 - smoothstep(rpm, R.idle.from, R.idle.to));
    // Never quite the same twice: a slower beat runs through it.
    const angle = this.lean + rough * Math.sin(this.shake) * (0.7 + 0.3 * Math.sin(this.shake * 0.23));
    this.rocked.value = angle;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    for (const { mesh, rest } of this.engine) {
      const [x, y] = [rest.x - this.axis.x, rest.y - this.axis.y];
      mesh.position.set(this.axis.x + c * x - s * y, this.axis.y + s * x + c * y, rest.z);
      mesh.rotation.z = angle;
    }
  }

  dispose(): void {
    this.solid.dispose();
    for (const blur of this.blur) blur.dispose();
  }
}
