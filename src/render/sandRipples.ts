import * as THREE from 'three';
import { lightGroundByBeams } from './headlightGround';
import { DESERT_WIND } from '../world/biome';
import { addSandStreamers } from './sandStreamers';
import { addSastrugi } from './sastrugi';
import { addSnowGlitter } from './snowGlitter';
import { addStormFront } from './stormFront';
import { MOUNTAIN_SLOPE } from '../world/terrainField';

/**
 * Wind ripples on sand, drawn by the terrain's shader as tiny ridges for the light (the ground
 * itself stays as it is): crests across the wind, each with a long gentle side facing the wind and
 * a short steep side in its lee, so the sun lights one side and leaves the other in shade, shifting
 * with the light and the view as real ripples do.
 *
 * Styled as games draw them rather than at their real size (≈10 cm apart, too fine to read from
 * a car): soft, rounded waves a metre or so apart, low in contrast, their crests broken into short
 * stretches a few metres long, each row's offset from the next. The wind sets them (after field
 * work: Charru et al. 2013, Ewing et al. 2017, Yizhaq et al. 2004), so the crests run across it,
 * bending gently over many metres (noise on the phase, kept small next to the wind's, so a crest
 * never turns far from across the wind), with now and then two merging into one.
 *
 * They form where the wind carries sand along the surface: on ground facing the wind and on flats,
 * right up to a dune's crest; past it, in the lee, the sand lies sheltered or slides, smooth. So:
 * none on faces turned away from the wind (measured against the mountain's own slope, which the wind
 * partly blows down), cut off sharply at the crest, over most of the sand facing the wind with
 * smooth stretches here and there, fading on steep faces (from the face's own slope, over a wide range so
 * it doesn't step from face to face), and seen only near by: further off they're a faint texture
 * at most. Each face's `ripple` attribute says how much of it is sand (see Biome.ripples).
 */
const RIPPLES = {
  /** Distance between ripple crests (m). */
  wavelength: 1.4,
  /** Crest height over the trough (m). */
  height: 0.13,
  /** Where the crest lies in a ripple (0..1 along the wind): the windward side takes this much, the lee the rest. */
  crest: 0.62,
  /** How much the crest and trough are rounded off (share of a ripple either side): a lot, for soft waves. */
  round: 0.22,
  /**
   * Crests break into stretches about `segment` m long (noise along the crest), staggered from row
   * to row (the noise changes every `stagger` ripples along the wind); a crest shows where the
   * noise passes the first, fully by the second.
   */
  segment: 4.5,
  stagger: 1.2,
  broken: [-0.35, 0.25] as const,
  /**
   * How far the crests are pushed along the wind (in ripples) and over what distance (m): a little
   * unevenness, gentle bends, and a slow drift over the whole field. Each tilts a crest by at most
   * about atan(2 × amount × wavelength / scale) from across the wind: ≈12°, ≈12° and ≈5°.
   */
  bend: 0.3,
  bendScale: 7,
  sweep: 1.5,
  sweepScale: 20,
  drift: 3,
  driftScale: 90,
  /**
   * Ripple fields: noise at `fieldScale` m, rippled where it passes the first (full by the second):
   * most of the sand facing the wind, with smooth stretches here and there. Within a field, strength
   * varies down to `patchy` of full, in patches `patchScale` m across.
   */
  fieldScale: 45,
  field: [-0.5, -0.25] as const,
  patchy: 0.7,
  patchScale: 7,
  /**
   * Shelter: how far a face turns away from the wind (its normal's horizontal part, less the plain
   * mountain slope's, along the wind), full ripples up to the first, none past the second. A narrow
   * step, so the ripples run right up to a crest and stop dead at it, at the edge between the last
   * face turned to the wind and the first turned from it, as on a real dune.
   */
  lee: [0.03, 0.05] as const,
  /** Seen up to the first distance (m), gone by the second. */
  near: [50, 110] as const,
  /** Full on ground flatter than the first (normal.y, ≈22°), gone on faces steeper than the second (≈40°). */
  slope: [0.92, 0.76] as const,
  /** Faded out as a ripple shrinks on screen (fwidth of its phase, per pixel): fully gone at the second. */
  fade: [0.18, 0.4] as const,
  /**
   * Gone on loose sand: full up to the first softness (see TerrainField.sandSoftness), none past the
   * second, so loose sand reads smooth (as on real dunes: wind-packed sand is rippled, loose isn't).
   */
  loose: [0.2, 0.7] as const,
};

/**
 * How thick a sandstorm's dust is (0..1, Stage.setDust sets it): the ground's own colour drains by
 * up to `GROUND_DULL` of its saturation, as under a layer of blowing dust, so the orange sand
 * doesn't glow red in the storm's dim light. Feel value. The ground and the tracks in it share it
 * (see dullGround), so they stay one colour.
 */
export const groundDust = { value: 0 };
const GROUND_DULL = 0.55;

/** Puts the storm's dulling (see groundDust) into a ground material's shader, after its colour is read. */
export function dullGround(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.uniforms.groundDust = groundDust;
  const once = (text: string, from: string, to: string) => {
    if (!text.includes(from)) throw new Error(`Ground dust: ${from} not found in the shader`);
    return text.replace(from, to);
  };
  shader.fragmentShader = once(
    once(shader.fragmentShader, '#include <common>', '#include <common>\nuniform float groundDust;'),
    '#include <color_fragment>',
    `#include <color_fragment>
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))), ${GROUND_DULL.toFixed(4)} * groundDust);`,
  );
}

/** How much of the ripples sand this soft keeps (1 firm .. 0 loose; see RIPPLES.loose). */
export function rippleFirmness(softness: number): number {
  const [a, b] = RIPPLES.loose;
  const t = Math.min(1, Math.max(0, (softness - a) / (b - a)));
  return 1 - t * t * (3 - 2 * t);
}

/**
 * Adds wind ripples to the terrain's material (faces carry a `ripple` attribute, 0 where there are
 * none). Chains to the global onBeforeCompile (the fog haze's uniforms, see fogFade).
 */
export function addSandRipples(material: THREE.MeshStandardMaterial): void {
  const R = RIPPLES;
  const f = (n: number) => n.toFixed(4);
  material.customProgramCacheKey = () => 'sandRipples';
  material.onBeforeCompile = (shader, renderer) => {
    // The shared hook first: it carries the fog haze's uniforms (see fogFade).
    THREE.Material.prototype.onBeforeCompile.call(material, shader, renderer);
    shader.uniforms.rippleWind = { value: DESERT_WIND.clone() };
    // The plain mountain slope's normal, horizontal part (it tilts downhill, −Z).
    shader.uniforms.rippleBase = { value: new THREE.Vector2(0, -MOUNTAIN_SLOPE / Math.hypot(1, MOUNTAIN_SLOPE)) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float ripple;\nvarying float vRipple;\nvarying vec3 vRippleWorld;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvRipple = ripple;\nvRippleWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec2 rippleWind;
uniform vec2 rippleBase;
varying float vRipple;
varying vec3 vRippleWorld;
float rippleHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
// Smooth value noise, -1..1.
float rippleNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  float a = rippleHash(i);
  float b = rippleHash(i + vec2(1.0, 0.0));
  float c = rippleHash(i + vec2(0.0, 1.0));
  float d = rippleHash(i + vec2(1.0, 1.0));
  return 2.0 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y) - 1.0;
}
// Where in the ripple pattern a point is (in ripples, along the wind, bent by noise).
float ripplePhase(vec2 p) {
  return dot(p, rippleWind) / ${f(R.wavelength)}
    + ${f(R.bend)} * rippleNoise(p / ${f(R.bendScale)})
    + ${f(R.sweep)} * rippleNoise(p / ${f(R.sweepScale)} + 17.0)
    + ${f(R.drift)} * rippleNoise(p / ${f(R.driftScale)} - 53.0);
}
// The ripple's slope (height per ripple) at t (0..1): rising gently to the crest, dropping steeply
// past it, rounded off at the crest and the trough.
float rippleSlope(float t) {
  float rise = 1.0 / ${f(R.crest)};
  float drop = -1.0 / ${f(1 - R.crest)};
  // How much of the steep lee it's on: from past the crest to the trough, which wraps round to t = 0.
  float lee = smoothstep(${f(R.crest - R.round)}, ${f(R.crest + R.round)}, t) * (1.0 - smoothstep(${f(1 - R.round)}, ${f(1 + R.round)}, t))
    + 1.0 - smoothstep(${f(-R.round)}, ${f(R.round)}, t);
  return mix(rise, drop, lee);
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
if (vRipple > 0.001) {
  vec2 p = vRippleWorld.xz;
  float phase = ripplePhase(p);
  float w = fwidth(phase);
  float fade = 1.0 - smoothstep(${f(R.fade[0])}, ${f(R.fade[1])}, w);
  vec3 up = normalize(cross(dFdx(vRippleWorld), dFdy(vRippleWorld)));
  float steep = smoothstep(${f(R.slope[1])}, ${f(R.slope[0])}, abs(up.y));
  float field = smoothstep(${f(R.field[0])}, ${f(R.field[1])}, rippleNoise(p / ${f(R.fieldScale)} + 71.0));
  float patchy = mix(${f(R.patchy)}, 1.0, 0.5 + 0.5 * rippleNoise(p / ${f(R.patchScale)} - 31.0));
  float shelter = 1.0 - smoothstep(${f(R.lee[0])}, ${f(R.lee[1])}, dot(up.xz - rippleBase, rippleWind));
  float near = 1.0 - smoothstep(${f(R.near[0])}, ${f(R.near[1])}, distance(vRippleWorld, cameraPosition));
  // Crests broken into staggered stretches: noise along the crest, changing from row to row.
  vec2 q = vec2(dot(p, rippleWind), dot(p, vec2(-rippleWind.y, rippleWind.x)));
  float stretch = smoothstep(${f(R.broken[0])}, ${f(R.broken[1])}, rippleNoise(vec2(q.x / ${f(R.wavelength * R.stagger)}, q.y / ${f(R.segment)}) + 5.3));
  float k = fade * steep * field * patchy * shelter * near * stretch * vRipple;
  if (k > 0.001) {
    // The phase's gradient over the ground (ripples per m), by small steps.
    const float e = 0.03;
    vec2 grad = vec2(ripplePhase(p + vec2(e, 0.0)) - phase, ripplePhase(p + vec2(0.0, e)) - phase) / e;
    // The ripple's height gradient (m per m), tilting the surface: n ∝ (-dh/dx, 1, -dh/dz).
    vec2 dh = ${f(R.height)} * rippleSlope(fract(phase)) * grad * k;
    normal = normalize(normal - (viewMatrix * vec4(dh.x, 0.0, dh.y, 0.0)).xyz);
  }
}`,
      );
    // Sand skimming along in a sandstorm's wind (see sandStreamers).
    addSandStreamers(shader);
    // Wind-carved fins on scoured snow (see sastrugi).
    addSastrugi(shader);
    // The sun glittering in lying snow (see snowGlitter).
    addSnowGlitter(shader);
    // A sandstorm's front darkens the ground at its foot (see stormFront).
    addStormFront(shader);
    // A sandstorm's dust dulls the ground's colour (see groundDust).
    dullGround(shader);
    // The player's headlights land on it in a storm (see headlightGround).
    lightGroundByBeams(shader);
  };
}
