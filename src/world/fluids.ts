import * as THREE from 'three';
import { GRAVITY } from '../constants';
import { STAINS_ORDER } from '../render/groundOrder';
import { replaceOnce } from '../render/shaderPatch';
import { emptySample } from './environment';
import { meshFace } from './terrain';
import type { TerrainField } from './terrainField';

/**
 * Fluid stains on the ground: soft-edged splashes, each its own shape, drawn by a shader on flat
 * quads. How one looks follows what it lies on (see Fluids.drip) and how long it has lain:
 * - it splats out to its size (`spread`, 1/s), droplets round it, thrown on ahead at speed;
 * - it's wet and shiny at first and soaks in or dries, matt, over `wet` s on each ground (snow, sand,
 *   rock or a road, and grass);
 * - wet oil shimmers in rainbow colours, `sheen` as bright as the light on it (more on
 *   grass, whose own colour drowns it): rings of them where
 *   its film thins toward the edge, broken into swirls, sliding as the eye moves and stronger seen low;
 * - on snow, coolant melts in: `melt` wider, spreading over `meltTime` s, its edge soft;
 * - sand drinks it, leaving a dark, matt patch (`soaked` colours, once it's in);
 * - on rock, dripping slowly, it runs downhill, `run` times as long as wide on a 45° slope;
 * - after `lifetime` s it's gone, wearing thin in patches over the last `fadeTime` of that.
 * Feel values.
 */
const FLUIDS = {
  capacity: 4000,
  lifetime: 90,
  fadeTime: 25,
  spread: 6,
  wet: { snow: 25, sand: 3, rock: 70, soil: 9 },
  sheen: { soil: 0.28, other: 0.13 },
  melt: 1.45,
  meltTime: 5,
  run: 3,
  /** Height above the ground (m), plus polygon offset in the material, so stains don't z-fight it. */
  lift: 0.015,
  /**
   * Tracks lie on the ground as geometry of their own, over the stains (snow ruts' floors and berms:
   * see SNOW_TRACKS). A stain shows over anything standing no more than this nearer the eye (m), on
   * snow and elsewhere, so it drapes over them.
   */
  over: { snow: 0.16, other: 0.05 },
  /** How opaque it is at its middle: overlapping stains blend instead of cutting through each other. */
  opacity: 0.88,
};

/** The quad reaches this many times the stain's radius, for the droplets round it. */
const REACH = 1.7;


/** Feel values for drops falling from a leaking car. */
const DROPS = {
  capacity: 96,
  /**
   * A drop swells under the car for `hang` s before it lets go when the car stands still, shorter
   * the faster it goes (÷ (1 + speed in m/s)). Drawn `radius` × the size of the stain it makes
   * (exaggerated, to be seen), growing from `start` of that, and up to `stretch` times as long as
   * wide just as it lets go.
   */
  hang: 0.9,
  radius: 0.09,
  start: 0.3,
  stretch: 1.5,
  /** A drop still falling after this long (s) is dropped. */
  maxAge: 4,
};

export type FluidKind = 'oil' | 'coolant';

const COLOR: Record<FluidKind, THREE.Color> = {
  oil: new THREE.Color('#14100d'),
  coolant: new THREE.Color('#2fc46a'),
};
/** Soaked into sand (see FLUIDS). */
const SOAKED: Record<FluidKind, THREE.Color> = {
  oil: new THREE.Color('#4a2f1c'),
  coolant: new THREE.Color('#4d4f22'),
};

/** A stain that's been placed; puddles keep a handle to grow it. */
export interface FluidStain {
  size: number;
  readonly position: THREE.Vector3;
}

/** A stain still changing size as told (a puddle): eased toward its `size` at `rate` (1/s). */
interface Growing extends FluidStain {
  drawn: number;
  readonly rate: number;
  readonly quaternion: THREE.Quaternion;
  readonly slot: number;
  /** Which stain it is, of all placed: its slot may have gone to a newer one since. */
  readonly nth: number;
}

/** A drop forming under a car, then falling (see DROPS). */
interface Drop {
  /** What it hangs from, and where on it (local): followed until it lets go. */
  anchor: THREE.Object3D;
  local: THREE.Vector3;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  kind: FluidKind;
  /** The stain it makes (m across), or none (falling into a puddle). */
  size: number;
  stain: boolean;
  hang: number;
  age: number;
  color: THREE.Color;
}

const _m = new THREE.Matrix4();
const _was = new THREE.Vector3();
const _flat = new THREE.Vector3();
const _s = new THREE.Vector3();
const _colour = new THREE.Color();
const _middle = new THREE.Vector3();
const _faceNormal = new THREE.Vector3();
const _env = emptySample();
const _n = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

/**
 * Coolant wets grass and rock darker, and they show through (at `opacity` of its usual).
 * Grass drinks it: patchy (up to `patchy` of it missing) with a soft edge (`soft`, share of
 * its radius). Rock can't: an even, crisp film, the stone darkened more than coloured.
 */
const DAMP = { colour: new THREE.Color('#0d5a38'), opacity: 0.78, patchy: 0.5, soft: 0.25 };
const FILM = { colour: new THREE.Color('#1c4238'), opacity: 0.6 };

/**
 * Oil on grass soaks in too, but heavier than coolant: brown-black, `opacity` of its usual
 * in the middle and `edge` of that at its soft rim (`soft`, share of its radius), a little `patchy`.
 */
const GRIME = { colour: new THREE.Color('#21180d'), opacity: 0.88, edge: 0.45, soft: 0.22, patchy: 0.3 };

/**
 * Coolant just landed on sand, which drinks it at once: dark and wet with a soft edge (`soft`, share
 * of its radius), the sand showing through (at `opacity` of its usual), turning to SOAKED as it dries.
 */
const SEEP = { colour: new THREE.Color('#24552b'), opacity: 0.8, soft: 0.3 };

/**
 * Where a tyre rolls over a stain in sand it churns it in: `left` of it still shows there, dragged
 * out `smear` times as long along the track, its sides soft over `edge` m.
 */
const PRESSED = { left: 0.35, smear: 1.5, edge: 0.04 };

/** How far (m) a drawn face's middle can lie from a spot on it: less than its 2 m cells' side. */
const FACE = 2;

const f = (n: number) => n.toFixed(4);

/** Puts the stains' look (see FLUIDS) into a standard material's shader. */
function stainShader(shader: THREE.WebGLProgramParametersWithUniforms, time: { value: number }): void {
  const F = FLUIDS;
  const patch = (source: string, find: string, replace: string) => replaceOnce(source, find, replace, 'Fluid stain');
  shader.uniforms.stainTime = time;
  shader.uniforms.soakedOil = { value: SOAKED.oil };
  shader.uniforms.soakedCoolant = { value: SOAKED.coolant };
  shader.uniforms.dampCoolant = { value: DAMP.colour };
  shader.uniforms.filmCoolant = { value: FILM.colour };
  shader.uniforms.seepCoolant = { value: SEEP.colour };
  shader.uniforms.grimeOil = { value: GRIME.colour };
  shader.vertexShader = patch(
    patch(
      shader.vertexShader,
      '#include <common>',
      `#include <common>
attribute vec4 stain; // its own random number, coolant (1) or oil (0), when it fell (s), length over width
attribute vec3 soil; // how much of what it lies on is snow, sand and rock
attribute vec4 pressed; // the strip a tyre pressed across it (see Fluids.press)
uniform float stainTime;
varying vec2 vSpot;
varying vec4 vStain;
varying vec3 vSoil;
varying vec4 vPressed; // how far across and along the strip (m), and its sides
varying vec2 vAlong; // a metre along the strip, in vSpot's measure`,
    ),
    '#include <project_vertex>',
    `#include <project_vertex>
vSpot = position.xz * ${f(REACH)};
vStain = vec4(stain.xy, stainTime - stain.z, stain.w);
vSoil = soil;
vec2 off = (mat3(instanceMatrix) * position).xz;
vec2 along = vec2(-pressed.y, pressed.x);
vPressed = vec4(dot(off, pressed.xy), dot(off, along), pressed.zw);
vec2 sideways = instanceMatrix[0].xz;
vec2 lengthways = instanceMatrix[2].xz;
vAlong = vec2(dot(along, sideways), dot(along, lengthways)) * ${f(REACH)} / vec2(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz));
if (vStain.z > ${f(F.lifetime)}) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
else {
  // Over the tracks: as deep as a point that much nearer the eye.
  float over = mix(${f(F.over.other)}, ${f(F.over.snow)}, soil.x) / max(length(mvPosition.xyz), 0.01);
  vec4 nearer = projectionMatrix * vec4(mvPosition.xyz * (1.0 - min(over, 0.5)), 1.0);
  gl_Position.z = nearer.z / nearer.w * gl_Position.w;
}`,
  );
  let s = patch(
    shader.fragmentShader,
    '#include <common>',
    `#include <common>
uniform vec3 soakedOil;
uniform vec3 soakedCoolant;
uniform vec3 dampCoolant;
uniform vec3 filmCoolant;
uniform vec3 seepCoolant;
uniform vec3 grimeOil;
varying vec2 vSpot;
varying vec4 vStain;
varying vec3 vSoil;
varying vec4 vPressed;
varying vec2 vAlong;
float stainHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float stainNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  return mix(mix(stainHash(i), stainHash(i + vec2(1.0, 0.0)), u.x), mix(stainHash(i + vec2(0.0, 1.0)), stainHash(i + 1.0), u.x), u.y);
}
// How far inside the splash's edge p is (its radii; negative outside): a ragged blob narrowing
// ahead, with droplets round it, more of them ahead the longer it's drawn out.
float stainShape(vec2 p, float grown) {
  float seed = vStain.x * 91.7;
  vec2 round = vec2(p.x, p.y * vStain.w);
  vec2 b = vec2(p.x * (1.0 + 0.3 * p.y), p.y) / grown;
  float inside = 0.88 - length(b) + 0.55 * (stainNoise(round * 1.6 + seed) - 0.5) + 0.25 * (stainNoise(round * 4.3 - seed) - 0.5);
  float ahead = clamp((vStain.w - 1.0) * 0.7, 0.0, 1.0);
  for (int i = 0; i < 6; i++) {
    float k = float(i) + seed;
    float turn = 6.2832 * stainHash(vec2(k, 1.3)) * mix(1.0, 0.22, ahead) - 0.69 * ahead;
    vec2 at = vec2(sin(turn), cos(turn)) * mix(0.95, 1.5, stainHash(vec2(k, 5.1))) * grown;
    float size = mix(0.04, 0.17, stainHash(vec2(k, 8.7)));
    inside = max(inside, size - length((p - at) * vec2(1.0, vStain.w)));
  }
  return inside;
}`,
  );
  s = patch(
    s,
    '#include <color_fragment>',
    `#include <color_fragment>
// Where a tyre pressed it into the sand: dragged out along the track, and faint.
float under = vPressed.w > vPressed.z
  ? smoothstep(-${f(PRESSED.edge)}, ${f(PRESSED.edge)}, vPressed.x - vPressed.z) * smoothstep(-${f(PRESSED.edge)}, ${f(PRESSED.edge)}, vPressed.w - vPressed.x)
  : 0.0;
vec2 spot = vSpot - vAlong * vPressed.y * under * ${f(1 - 1 / PRESSED.smear)};
float stainAge = vStain.z;
float coolant = vStain.y;
float bareSoil = max(0.0, 1.0 - vSoil.x - vSoil.y - vSoil.z);
float melting = vSoil.x * coolant;
float damp = bareSoil * coolant;
float film = vSoil.z * coolant;
float grime = bareSoil * (1.0 - coolant);
float seep = vSoil.y * coolant;
float grown = 0.3 + 0.7 * (1.0 - exp(-${f(F.spread)} * stainAge));
grown *= mix(1.0, mix(${f(1 / F.melt)}, 1.0, 1.0 - exp(-stainAge / ${f(F.meltTime)})), melting);
float inside = stainShape(spot, grown);
float dryTime = dot(vSoil, vec3(${f(F.wet.snow)}, ${f(F.wet.sand)}, ${f(F.wet.rock)})) + bareSoil * ${f(F.wet.soil)};
float wet = exp(-pow(stainAge / dryTime, 1.5));
// Its edge: crisp while wet, blurred where it soaks in, and wide in melting snow.
float blur = max(0.06 + 0.22 * vSoil.y * (1.0 - wet) * (1.0 - coolant) + ${f(SEEP.soft)} * seep + 0.45 * melting + ${f(DAMP.soft)} * damp + ${f(GRIME.soft)} * grime, fwidth(inside));
float cover = smoothstep(0.0, blur, inside);
// Wearing thin in patches.
float worn = smoothstep(${f(F.lifetime - F.fadeTime)}, ${f(F.lifetime)}, stainAge);
cover *= 1.0 - smoothstep(0.0, 0.35, worn * 1.35 - stainNoise(vec2(spot.x, spot.y * vStain.w) * 5.0 + vStain.x * 37.0));
if (cover < 0.01) discard;
diffuseColor.rgb = mix(diffuseColor.rgb, seepCoolant, 0.9 * seep);
diffuseColor.a *= mix(1.0, ${f(SEEP.opacity)}, seep) * mix(1.0, ${f(PRESSED.left)}, under);
float soaked = vSoil.y * (1.0 - wet);
diffuseColor.rgb = mix(diffuseColor.rgb, mix(soakedOil, soakedCoolant, coolant), 0.85 * soaked);
diffuseColor.rgb = mix(diffuseColor.rgb, dampCoolant, 0.9 * damp);
diffuseColor.rgb = mix(diffuseColor.rgb, filmCoolant, 0.9 * film);
float drunk = smoothstep(0.2, 0.8, stainNoise(vec2(spot.x, spot.y * vStain.w) * 4.0 + vStain.x * 71.0));
diffuseColor.a *= mix(1.0, ${f(DAMP.opacity)} * (1.0 - ${f(DAMP.patchy)} * drunk), damp) * mix(1.0, ${f(FILM.opacity)}, film);
// Coolant is clear: thin at the edge it lets the ground through, deeper in it's stronger.
float thick = mix(smoothstep(0.0, 0.6, inside), 1.0, film);
diffuseColor.a *= cover * mix(1.0, mix(0.55, 0.95, thick), coolant) * mix(1.0, 0.75, soaked);
diffuseColor.rgb *= mix(1.0, mix(1.15, 0.75, thick), melting);
diffuseColor.rgb = mix(diffuseColor.rgb, grimeOil, 0.9 * grime);
diffuseColor.a *= mix(1.0, ${f(GRIME.opacity)} * mix(${f(GRIME.edge)}, 1.0, thick) * (1.0 - ${f(GRIME.patchy)} * drunk), grime);`,
  );
  s = patch(s, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.92, 0.25 + 0.2 * damp + 0.3 * film + 0.5 * seep + 0.2 * grime, wet);');
  s = patch(
    s,
    '#include <opaque_fragment>',
    `{
  // Oil's thin film: each thickness mirrors one colour strongest, a longer way through it seen from low.
  vec2 swirl = vec2(spot.x, spot.y * vStain.w) * 1.3 + vStain.x * 53.0;
  swirl += 0.9 * vec2(stainNoise(swirl * 1.7), stainNoise(swirl * 1.7 + 19.0));
  float swirls = stainNoise(swirl * 1.6);
  float facing = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
  float layer = 2.2 * inside + 1.3 * swirls + 0.9 * facing;
  vec3 rainbow = 0.5 + 0.5 * cos(6.2832 * (layer + vec3(0.0, 0.33, 0.67)));
  // A film at the edge, in patches farther in; the middle is too thick for it.
  float oily = smoothstep(0.0, 0.12, inside) * (1.0 - smoothstep(0.25, 0.75, inside + 0.5 * (swirls - 0.5)));
  oily *= mix(0.25, 1.0, smoothstep(0.3, 0.65, stainNoise(swirl * 0.8 + 7.0)));
  // As bright as the light falling on it (what the stain sends back, over its own colour).
  vec3 lum = vec3(0.2126, 0.7152, 0.0722);
  float lit = dot(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, lum) / max(dot(diffuseColor.rgb, lum), 0.001);
  outgoingLight += (1.0 - coolant) * wet * oily * min(lit, 1.5) * mix(1.0, 0.45, facing) * rainbow * mix(${f(F.sheen.other)}, ${f(F.sheen.soil)}, bareSoil);
}
#include <opaque_fragment>`,
  );
  shader.fragmentShader = s;
}

/**
 * Oil and coolant on the ground (see FLUIDS): stains lying flat on it (one instanced draw, worked
 * out in the shader from when each fell), and the drops falling to make them.
 */
export class Fluids {
  private readonly mesh: THREE.InstancedMesh;
  private readonly stainOf: THREE.InstancedBufferAttribute;
  private readonly soilOf: THREE.InstancedBufferAttribute;
  /** The strip pressed across each (see press): its sideways direction (x, z) and its two sides along that (m). */
  private readonly pressedOf: THREE.InstancedBufferAttribute;
  /** How many stains have been placed in all: the next goes in the oldest's slot once they're full. */
  private placed = 0;
  private growing: Growing[] = [];
  /** Until when any of them shows (s, on `time`). */
  private until = 0;
  private readonly time = { value: 0 };
  private readonly dropMesh: THREE.InstancedMesh;
  private readonly drops: Drop[] = [];

  /**
   * @param ground the drawn ground's height at (x, z) (see Terrain.surfaceHeight): the stains lie on
   *   its triangles, not on the smooth ground they're cut from (between their corners a dune's
   *   drawn face stands off that, and a stain laid on the smooth one sinks under it)
   * @param field what the ground is made of
   */
  constructor(
    scene: THREE.Scene,
    private readonly ground: (x: number, z: number) => number,
    private readonly field: TerrainField,
  ) {
    const F = FLUIDS;
    const geometry = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    this.stainOf = new THREE.InstancedBufferAttribute(new Float32Array(F.capacity * 4), 4);
    this.soilOf = new THREE.InstancedBufferAttribute(new Float32Array(F.capacity * 3), 3);
    geometry.setAttribute('stain', this.stainOf);
    geometry.setAttribute('soil', this.soilOf);
    this.pressedOf = new THREE.InstancedBufferAttribute(new Float32Array(F.capacity * 4), 4);
    geometry.setAttribute('pressed', this.pressedOf);
    const material = new THREE.MeshStandardMaterial({
      metalness: 0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      // Stains lie at the same height over the ground: depth-tested against everything else, but not
      // against each other (they don't write depth), or overlapping ones z-fight in flickering stripes.
      transparent: true,
      opacity: F.opacity,
      depthWrite: false,
    });
    material.onBeforeCompile = (shader, renderer) => {
      // The haze's shared uniforms come through the prototype's hook (see installFogFade).
      THREE.Material.prototype.onBeforeCompile.call(material, shader, renderer);
      stainShader(shader, this.time);
    };
    this.mesh = new THREE.InstancedMesh(geometry, material, F.capacity);
    this.mesh.setColorAt(0, COLOR.oil); // allocates instanceColor
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = STAINS_ORDER;
    scene.add(this.mesh);

    // A low-poly bead, glossy so it catches the light.
    const bead = new THREE.IcosahedronGeometry(1, 0);
    this.dropMesh = new THREE.InstancedMesh(bead, new THREE.MeshStandardMaterial({ roughness: 0.15, metalness: 0.1 }), DROPS.capacity);
    this.dropMesh.setColorAt(0, COLOR.oil); // allocates instanceColor
    this.dropMesh.count = 0;
    this.dropMesh.frustumCulled = false;
    scene.add(this.dropMesh);
  }

  /**
   * A drop forming at `local` on `anchor` (a car's model root, going at `speed` m/s), swelling
   * before it lets go and falls, carried along with the anchor's motion, and leaves a stain `size`
   * m across where it lands (unless `stain` is false: falling into a puddle).
   */
  hangDrop(anchor: THREE.Object3D, local: THREE.Vector3, kind: FluidKind, size: number, speed: number, stain = true): void {
    const hang = DROPS.hang / (1 + speed);
    if (this.drops.length >= DROPS.capacity) return;
    const position = anchor.localToWorld(local.clone());
    const color = COLOR[kind].clone().multiplyScalar(0.85 + Math.random() * 0.3);
    this.drops.push({ anchor, local: local.clone(), position, velocity: new THREE.Vector3(), kind, size, stain, hang, age: 0, color });
  }

  /**
   * Drops a stain on the ground under world (x, z), `size` metres across, stretched along the
   * horizontal `direction` by `stretch` (a splash at speed). Returns it so a puddle can grow (at
   * `rate`, 1/s, toward its `size`; without one it's just splashed out, and stays as it is).
   */
  drip(x: number, z: number, kind: FluidKind, size: number, direction?: THREE.Vector3, stretch = 1, rate?: number): FluidStain {
    const F = FLUIDS;
    // What it lies on, as the drawn face there shows it: a steep one shows bare rock through its cover.
    const { biome, environment } = this.field;
    meshFace(this.field, x, z, _middle, _faceNormal);
    const mix = biome.mix(_middle.x, _middle.z, _faceNormal, environment.at(_middle.x, _middle.z, _env));
    let bare = biome.rockFace(_faceNormal, _env, mix.snow, mix.sand);
    // By a road (within a face of it) or on a bridge's deck it goes by the very spot: the road is a
    // strip drawn over the faces. Asphalt and gravel take it as rock does.
    const spot = { x, y: this.ground(x, z), z };
    if (this.field.roads.touches(x, z, FACE) || !Number.isNaN(this.field.deckUnder(spot))) {
      Object.assign(mix, this.field.mixUnder(spot));
      bare = 0;
    }
    const snow = mix.snow * (1 - bare);
    const sand = mix.sand * (1 - bare);
    const hard = mix.stone + mix.gravel;
    const rock = hard + (1 - hard) * bare;
    const normal = this.normalAt(x, z, size / 2, _n);
    const position = new THREE.Vector3(x, this.ground(x, z), z).addScaledVector(normal, F.lift);
    // Lie flat on the slope, the long axis along the direction of travel, or else downhill on rock,
    // or else any way round.
    let yaw = Math.random() * Math.PI * 2;
    const steep = Math.hypot(normal.x, normal.z);
    if (direction && stretch > 1.15) yaw = Math.atan2(direction.x, direction.z);
    else if (rock > 0.5 && rate === undefined && steep > 0.05) {
      yaw = Math.atan2(normal.x, normal.z);
      stretch = 1 + (F.run - 1) * Math.min(1, steep / Math.SQRT1_2);
    }
    const quaternion = new THREE.Quaternion().setFromUnitVectors(_up, normal).multiply(_q.setFromAxisAngle(_up, yaw));
    const full = kind === 'coolant' ? size * (1 + (F.melt - 1) * snow) : size;
    const slot = this.placed % F.capacity;
    const stain: Growing = { size: full, drawn: full, rate: rate ?? 0, position, quaternion, slot, nth: this.placed++ };
    this.lay(stain, stretch);
    this.mesh.setColorAt(slot, _colour.copy(COLOR[kind]).multiplyScalar(0.85 + Math.random() * 0.3));
    this.stainOf.setXYZW(slot, Math.random(), kind === 'coolant' ? 1 : 0, this.time.value, stretch);
    this.soilOf.setXYZ(slot, snow, sand, rock);
    this.pressedOf.setXYZW(slot, 0, 0, 0, 0);
    this.pressedOf.needsUpdate = this.mesh.instanceColor!.needsUpdate = this.stainOf.needsUpdate = this.soilOf.needsUpdate = true;
    this.mesh.count = Math.min(this.placed, F.capacity);
    this.until = this.time.value + F.lifetime;
    if (rate !== undefined) this.growing.push(stain);
    return stain;
  }

  /**
   * A track `width` m wide pressed into the sand from `from` to `to`: the stains already lying there
   * are churned in along it (see PRESSED). Each keeps one strip: a second one the same way widens
   * it, one across it takes the whole stain.
   */
  press(from: THREE.Vector3, to: THREE.Vector3, width: number): void {
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    if (length === 0 || this.time.value >= this.until) return;
    const nx = (to.z - from.z) / length;
    const nz = -(to.x - from.x) / length;
    const half = width / 2;
    const at = this.mesh.instanceMatrix.array;
    const gone = this.time.value - FLUIDS.lifetime;
    const P = this.pressedOf;
    for (let i = 0; i < this.mesh.count; i++) {
      if (this.stainOf.getZ(i) < gone || this.soilOf.getY(i) < 0.5) continue;
      const m = i * 16;
      const dx = at[m + 12] - from.x;
      const dz = at[m + 14] - from.z;
      const radius = Math.hypot(at[m + 8], at[m + 9], at[m + 10]) / REACH;
      const along = -dx * nz + dz * nx;
      const across = dx * nx + dz * nz;
      if (along < -radius || along > length + radius || Math.abs(across) > half + radius) continue;
      const low = -across - half;
      const high = -across + half;
      const same = P.getX(i) * nx + P.getY(i) * nz;
      if (P.getW(i) <= P.getZ(i)) P.setXYZW(i, nx, nz, low, high);
      else if (same > 0.85) P.setXYZW(i, P.getX(i), P.getY(i), Math.min(P.getZ(i), low), Math.max(P.getW(i), high));
      else if (same < -0.85) P.setXYZW(i, P.getX(i), P.getY(i), Math.min(P.getZ(i), -high), Math.max(P.getW(i), -low));
      else P.setXYZW(i, P.getX(i), P.getY(i), -10, 10);
      P.needsUpdate = true;
    }
  }

  /** Puts a stain where it lies, as big as it's drawn now. */
  private lay(stain: Growing, stretch = 1): void {
    const r = (stain.drawn / 2) * REACH;
    this.mesh.setMatrixAt(stain.slot, _m.compose(stain.position, stain.quaternion, _s.set(r, 1, r * stretch)));
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** The drawn ground's normal round (x, z), from its height `reach` m to each side (across the stain). */
  private normalAt(x: number, z: number, reach: number, out: THREE.Vector3): THREE.Vector3 {
    const e = Math.max(reach, 0.05);
    const dx = this.ground(x + e, z) - this.ground(x - e, z);
    const dz = this.ground(x, z + e) - this.ground(x, z - e);
    return out.set(-dx, 2 * e, -dz).normalize();
  }

  update(dt: number): void {
    this.updateDrops(dt);
    this.time.value += dt;
    this.mesh.visible = this.time.value < this.until;
    // Puddles, till they've stopped growing, or their slot has gone to a newer stain.
    const keep = this.time.value - FLUIDS.lifetime;
    this.growing = this.growing.filter((g) => this.placed - g.nth <= FLUIDS.capacity && this.stainOf.getZ(g.slot) > keep);
    for (const g of this.growing) {
      if (Math.abs(g.size - g.drawn) < 0.001) continue;
      g.drawn += (g.size - g.drawn) * (1 - Math.exp(-g.rate * dt));
      this.lay(g);
    }
  }

  private updateDrops(dt: number): void {
    const D = DROPS;
    let n = 0;
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i];
      d.age += dt;
      if (d.age >= D.maxAge) continue;
      const r = D.radius * d.size;
      if (d.age < d.hang) {
        // Hanging: it follows the car, which it'll leave with.
        _was.copy(d.position);
        d.anchor.localToWorld(d.position.copy(d.local));
        if (dt > 0) d.velocity.subVectors(d.position, _was).divideScalar(dt);
        const grown = d.age / d.hang;
        const radius = r * (D.start + (1 - D.start) * grown);
        const length = 1 + (D.stretch - 1) * grown * grown;
        // It hangs under the drip point, not round it.
        _was.set(d.position.x, d.position.y - radius * length, d.position.z);
        this.dropMesh.setMatrixAt(n, _m.compose(_was, _q.identity(), _s.set(radius, radius * length, radius)));
      } else {
        d.velocity.y -= GRAVITY * dt;
        d.position.addScaledVector(d.velocity, dt);
        const ground = this.ground(d.position.x, d.position.z);
        if (d.position.y - r * D.stretch <= ground) {
          if (d.stain) {
            const flat = _flat.set(d.velocity.x, 0, d.velocity.z);
            this.drip(d.position.x, d.position.z, d.kind, d.size, flat, 1 + Math.min(flat.length(), 30) * 0.08);
          }
          continue;
        }
        _was.set(d.position.x, d.position.y - r * D.stretch, d.position.z);
        this.dropMesh.setMatrixAt(n, _m.compose(_was, _q.identity(), _s.set(r, r * D.stretch, r)));
      }
      this.dropMesh.setColorAt(n, d.color);
      this.drops[n++] = d;
    }
    this.drops.length = n;
    this.dropMesh.count = n;
    this.dropMesh.instanceMatrix.needsUpdate = true;
    this.dropMesh.instanceColor!.needsUpdate = true;
  }
}
