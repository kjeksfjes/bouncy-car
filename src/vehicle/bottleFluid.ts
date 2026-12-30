import * as THREE from 'three';
import { GRAVITY } from '../constants';

/**
 * The fluid in the engine bay's two see-through plastic bottles. There's none inside: the plastic is
 * tinted where fluid would show through it, below a surface that tilts and ripples as the car moves.
 *
 * Each bottle's `half` size (m), how `full` it is (0..1, by eye: a coolant bottle is about half full,
 * a washer tank anything) and its fluid's colour. The coolant's is that of its puddles (see fluids).
 */
export const BOTTLES = {
  coolant: { half: new THREE.Vector3(0.05, 0.0965, 0.055), full: 0.5, colour: '#2fa862' },
  washer: { half: new THREE.Vector3(0.09, 0.0425, 0.125), full: 0.62, colour: '#2f7fc4' },
};
export type Bottle = keyof typeof BOTTLES;
const ORDER: Bottle[] = ['coolant', 'washer'];

/**
 * How it looks and moves, by eye. The milky `plastic` is tinted `tint` of the way to the fluid's
 * colour where it lies against the wall, its edge `edge` m soft; seen through the empty part (from
 * above) less, by how far behind the plastic it lies: a third of it at `murk` m. Its swing dies out
 * by `damping` (share of the way to not swinging past), and what it feels is smoothed over `calm` s:
 * real fluid swings on for longer, but on rough ground that's a blur. It feels no more than `hardest`
 * m/s², or a crash would throw it about faster than a frame can follow. A jolt up or down makes it stand up in
 * the middle and sink again: by `jolt` m per m/s², up to `highest` m.
 */
const LOOK = { plastic: '#e6e1cc', tint: 0.72, edge: 0.0025, murk: 0.05 };
const SWING = { damping: 0.25, calm: 0.12, hardest: 40, jolt: 0.0006, highest: 0.008 };

/** Marks `geo` (centred on the bottle's middle, before it's put in place) as `bottle`'s, for the shader. */
export function fillBottle(geo: THREE.BufferGeometry, bottle: Bottle): THREE.BufferGeometry {
  const at = geo.getAttribute('position');
  const fluid = new Float32Array(at.count * 4);
  for (let i = 0; i < at.count; i++) fluid.set([at.getX(i), at.getY(i), at.getZ(i), ORDER.indexOf(bottle)], i * 4);
  geo.setAttribute('aFluid', new THREE.BufferAttribute(fluid, 4));
  return geo;
}

/**
 * How stiffly (1/m: times the pull, the swing's angular speed squared) fluid `depth` deep swings
 * along a box `length` long, `halves` half waves on its surface: ω² = g k tanh(k depth), k = halves π / length.
 */
function stiffness(length: number, depth: number, halves: number): number {
  const k = (halves * Math.PI) / length;
  return k * Math.tanh(k * depth);
}

/** One bottle's surface: which way is up from it (car-local, not quite unit), how far it stands up in the middle (m), and how fast both change. */
class Surface {
  readonly up = new THREE.Vector3(0, 1, 0);
  private readonly turning = new THREE.Vector3();
  middle = 0;
  private rising = 0;
  private lastPull = 0;
  private readonly stiff: THREE.Vector3;
  private readonly stiffMiddle: number;

  constructor(readonly bottle: (typeof BOTTLES)[Bottle]) {
    const { half, full } = bottle;
    const depth = 2 * half.y * full;
    const [x, z] = [stiffness(2 * half.x, depth, 1), stiffness(2 * half.z, depth, 1)];
    // Up and down (rolling over), as the longer way.
    this.stiff = new THREE.Vector3(x, Math.min(x, z), z);
    this.stiffMiddle = stiffness(2 * half.z, depth, 2);
  }

  reset(): void {
    this.up.set(0, 1, 0);
    this.turning.set(0, 0, 0);
    this.middle = this.rising = this.lastPull = 0;
  }

  /** One frame, the fluid pulled by `pull` (car-local, m/s²). Weightless, it keeps going as it was. */
  update(dt: number, pull: THREE.Vector3): void {
    const S = SWING;
    const strength = pull.length();
    const g = Math.min(strength, S.hardest);
    const jolt = this.lastPull > 0 ? strength - this.lastPull : 0;
    this.lastPull = strength;
    this.rising += THREE.MathUtils.clamp(jolt, -S.hardest, S.hardest) * S.jolt * Math.sqrt(this.stiffMiddle * Math.max(g, 1));
    // In steps short enough for the stiffest swing, whatever the frame rate.
    const steps = Math.ceil(dt / 0.004);
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      for (const axis of ['x', 'y', 'z'] as const) {
        const w2 = this.stiff[axis] * g;
        const target = strength > 0 ? -pull[axis] / strength : 0;
        this.turning[axis] += (w2 * (target - this.up[axis]) - 2 * S.damping * Math.sqrt(w2) * this.turning[axis]) * h;
        this.up[axis] += this.turning[axis] * h;
      }
      const m2 = this.stiffMiddle * g;
      this.rising -= (m2 * this.middle + 2 * S.damping * Math.sqrt(m2) * this.rising) * h;
      this.middle = THREE.MathUtils.clamp(this.middle + this.rising * h, -S.highest, S.highest);
    }
  }

  /** Writes the plane for the shader: up (unit), and how far along it from the bottle's middle the surface lies (m). */
  plane(out: THREE.Vector4): void {
    const { half, full } = this.bottle;
    const long = this.up.length();
    // Turning right over it passes through nothing: it keeps the plane it had.
    if (long < 0.05) return;
    const [x, y, z] = [this.up.x / long, this.up.y / long, this.up.z / long];
    // The same share full whichever way it lies: exact upright and on its sides, near enough between.
    const reach = Math.abs(x) * half.x + Math.abs(y) * half.y + Math.abs(z) * half.z;
    out.set(x, y, z, (2 * full - 1) * reach);
  }
}

/** The fluid moving in one car's bottles. Takes over their material (`plastic`, this car's own). */
export class BottleFluid {
  private readonly surfaces = ORDER.map((b) => new Surface(BOTTLES[b]));
  private readonly planes = { value: ORDER.map(() => new THREE.Vector4(0, 1, 0, 0)) };
  private readonly middles = { value: ORDER.map(() => 0) };
  /** The pull, smoothed (see SWING.calm). */
  private readonly pull = new THREE.Vector3(0, -GRAVITY, 0);

  constructor(readonly plastic: THREE.MeshStandardMaterial) {
    plastic.color.set(LOOK.plastic);
    this.write();
    const before = plastic.onBeforeCompile;
    const key = plastic.customProgramCacheKey.bind(plastic);
    const f = (x: number) => x.toFixed(5);
    plastic.customProgramCacheKey = () => `${key()}-bottleFluid`;
    plastic.onBeforeCompile = (shader, renderer) => {
      before.call(plastic, shader, renderer);
      shader.uniforms.fluidPlane = this.planes;
      shader.uniforms.fluidMiddle = this.middles;
      shader.uniforms.fluidHalf = { value: ORDER.map((b) => BOTTLES[b].half) };
      shader.uniforms.fluidColour = { value: ORDER.map((b) => new THREE.Color(BOTTLES[b].colour)) };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aFluid;\nvarying vec4 vFluid;\nvarying vec3 vFluidRay;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFluid = aFluid;\nvFluidRay = position - ( inverse( modelMatrix ) * vec4( cameraPosition, 1.0 ) ).xyz;');
      const n = ORDER.length;
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform vec4 fluidPlane[ ${n} ];
uniform float fluidMiddle[ ${n} ];
uniform vec3 fluidHalf[ ${n} ];
uniform vec3 fluidColour[ ${n} ];
varying vec4 vFluid;
varying vec3 vFluidRay;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  int bottle = int( vFluid.w + 0.5 );
  vec4 plane = fluidPlane[ bottle ];
  vec3 reach = fluidHalf[ bottle ];
  // How far this spot of the wall is over the surface (m), which stands up in the middle after a jolt.
  float over = dot( vFluid.xyz, plane.xyz ) - plane.w - fluidMiddle[ bottle ] * cos( PI * vFluid.z / reach.z );
  float wet = 1.0 - smoothstep( 0.0, ${f(LOOK.edge)}, over );
  // Over it, looking on through the empty part: down onto the surface, unless the far wall comes first.
  vec3 ray = normalize( vFluidRay );
  float down = - dot( ray, plane.xyz );
  if ( wet < 1.0 && down > 0.02 ) {
    float far = max( over, 0.0 ) / down;
    vec3 at = abs( vFluid.xyz + ray * far ) / reach;
    float hits = 1.0 - smoothstep( 0.9, 1.05, max( at.x, max( at.y, at.z ) ) );
    wet = max( wet, hits * exp( - far / ${f(LOOK.murk)} ) );
  }
  diffuseColor.rgb = mix( diffuseColor.rgb, fluidColour[ bottle ], ${f(LOOK.tint)} * wet );
}`,
        );
    };
  }

  /** The car has been put somewhere new: the fluid lies still. */
  reset(): void {
    this.pull.set(0, -GRAVITY, 0);
    for (const s of this.surfaces) s.reset();
    this.write();
  }

  /** One frame of `dt` s, the fluid pulled by `pull` (see FeltPull). */
  update(dt: number, pull: THREE.Vector3): void {
    if (dt <= 0) return;
    this.pull.lerp(pull, 1 - Math.exp(-dt / SWING.calm));
    for (const s of this.surfaces) s.update(Math.min(dt, 1 / 15), this.pull);
    this.write();
  }

  dispose(): void {
    this.plastic.dispose();
  }

  private write(): void {
    this.surfaces.forEach((s, i) => {
      s.plane(this.planes.value[i]);
      this.middles.value[i] = s.middle;
    });
  }
}
