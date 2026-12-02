import * as THREE from 'three';
import { SNOW_WIND } from '../world/biome';

/**
 * Sastrugi: on wind-scoured snow the wind carves the surface into sharp fins and grooves running
 * with it, each fin steepest at its upwind end (a prow the wind undercuts) and tapering off
 * downwind. Unlike sand ripples (crests across the wind), they lie along it. Drawn by the terrain's
 * shader as tilts of the light (the ground itself stays as it is), on faces with a `sastrugi`
 * attribute (see TerrainField.sastrugi), along the snowy mountain's wind (SNOW_WIND).
 *
 * Fins stand `spacing` m apart across the wind, wandering by `bend` fins over `bendScale` m and
 * `sweep` over `sweepScale` m; each row is broken into fins about `length` m long, a share
 * `present` of them there and each `[low, 1]` × `height` m tall. A fin rises at its upwind end over
 * `prow` of its length and tapers away over the rest. Seen up to `near` m (full .. gone) and faded
 * where a fin gets thinner than a pixel or so (`fade`: fwidth of the across phase). Styled to read
 * from a car, not at true size (real ones run from centimetres to a metre or so). Feel values.
 */
const SASTRUGI = {
  spacing: 1.6,
  bend: 0.35,
  bendScale: 6,
  sweep: 1.5,
  sweepScale: 24,
  length: 4.5,
  present: 0.65,
  low: 0.45,
  height: 0.16,
  prow: 0.1,
  near: [30, 70] as const,
  fade: [0.15, 0.35] as const,
};

const f = (n: number) => n.toFixed(4);

/** Adds sastrugi to the terrain's shader (in its onBeforeCompile; its faces carry a `sastrugi` attribute). */
export function addSastrugi(shader: THREE.WebGLProgramParametersWithUniforms): void {
  const S = SASTRUGI;
  shader.uniforms.sastrugiWind = { value: SNOW_WIND.clone() };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float sastrugi;\nvarying float vSastrugi;\nvarying vec3 vSastrugiWorld;')
    .replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvSastrugi = sastrugi;\nvSastrugiWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
uniform vec2 sastrugiWind;
varying float vSastrugi;
varying vec3 vSastrugiWorld;
float sastrugiHash(vec2 p) {
  return fract(sin(dot(p, vec2(269.5, 183.3))) * 43758.5453);
}
// Smooth value noise, -1..1.
float sastrugiNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  float a = sastrugiHash(i);
  float b = sastrugiHash(i + vec2(1.0, 0.0));
  float c = sastrugiHash(i + vec2(0.0, 1.0));
  float d = sastrugiHash(i + vec2(1.0, 1.0));
  return 2.0 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y) - 1.0;
}
// Across the wind, in fins (wandering with noise).
float sastrugiAcross(vec2 p) {
  float c = dot(p, vec2(-sastrugiWind.y, sastrugiWind.x));
  return c / ${f(S.spacing)}
    + ${f(S.bend)} * sastrugiNoise(p / ${f(S.bendScale)})
    + ${f(S.sweep)} * sastrugiNoise(p / ${f(S.sweepScale)} + 41.0);
}
// The fins' height (m) at p. Each fin is 0 at its row's edges and at its own ends, so fins
// switched on or off at random still meet without a seam.
float sastrugiHeight(vec2 p) {
  float across = sastrugiAcross(p);
  float row = floor(across);
  float t = fract(across);
  // A sharp crest down the fin's middle.
  float fin = pow(1.0 - abs(2.0 * t - 1.0), 1.6);
  float along = dot(p, sastrugiWind) / ${f(S.length)} + 3.0 * sastrugiHash(vec2(row, 7.0));
  float piece = floor(along);
  float e = fract(along);
  // Steep at the upwind end (the prow), tapering off downwind.
  float shape = smoothstep(0.0, ${f(S.prow)}, e) * pow(1.0 - e, 1.3);
  float h = sastrugiHash(vec2(row, piece));
  float present = step(h, ${f(S.present)});
  float tall = mix(${f(S.low)}, 1.0, sastrugiHash(vec2(piece, row) + 13.0));
  return ${f(S.height)} * fin * shape * present * tall;
}`,
    )
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
if (vSastrugi > 0.001) {
  vec2 p = vSastrugiWorld.xz;
  float w = fwidth(sastrugiAcross(p));
  float fade = 1.0 - smoothstep(${f(S.fade[0])}, ${f(S.fade[1])}, w);
  float near = 1.0 - smoothstep(${f(S.near[0])}, ${f(S.near[1])}, distance(vSastrugiWorld, cameraPosition));
  float k = fade * near * vSastrugi;
  if (k > 0.001) {
    // The height's gradient over the ground, by small steps, tilting the surface: n ∝ (-dh/dx, 1, -dh/dz).
    const float e = 0.04;
    float h = sastrugiHeight(p);
    vec2 dh = vec2(sastrugiHeight(p + vec2(e, 0.0)) - h, sastrugiHeight(p + vec2(0.0, e)) - h) / e * k;
    normal = normalize(normal - (viewMatrix * vec4(dh.x, 0.0, dh.y, 0.0)).xyz);
  }
}`,
    );
}
