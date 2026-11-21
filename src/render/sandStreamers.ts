import * as THREE from 'three';
import { BILLOWS_GLSL } from './stormBillows';

/**
 * Sand streamers: in a strong wind, sand skims along the ground in thin, wispy streaks, paler than
 * the sand at rest, racing downwind (see Sandstorm: they freshen with its wind, faint in the breeze
 * ahead of the wall, full from its gust front on). Drawn by the terrain's shader as a pale veil over
 * the ground (lit and shaded with it), on sand only (the faces' `sand` attribute, see
 * Biome.ripples), in the storm's wind's direction.
 *
 * A streak is where a noise stretched along the wind runs high, soft-edged (no outline): long
 * (`length` m) and narrow (`width` m), so many times longer than wide; a finer, faster set
 * (`fine`) among them. They bend only gently across the wind (by up to `wander` m over
 * `wanderScale` m), come and go in soft gusty patches `gustScale` m across (longer along the
 * wind), and move at `carry` of the wind along their way. A streak shows where its noise passes
 * `show` (light .. full strength: more of them as it blows harder), fully a little above. They
 * veil the ground toward `veil` × its colour, up to `strength`, and fade out past `near` m
 * (full .. gone) and where they get thinner than a pixel or so. Feel values.
 */
const STREAMERS = {
  length: 7,
  width: 0.45,
  fine: { length: 3, width: 0.18, speed: 1.4, share: 0.7 },
  wander: 0.8,
  wanderScale: 25,
  gustScale: 30,
  show: [0.72, 0.55] as const,
  carry: 0.5,
  veil: 1.3,
  strength: 0.6,
  near: [35, 70] as const,
  /** Their strength from the storm's wind share (Sandstorm.level): none up to the first, full by the second. */
  from: [0.04, 0.75] as const,
};

/** Shared uniforms (see updateSandStreamers): strength (0..1), the wind's way (xz, unit) and how far they've slid (m). */
const uniforms = {
  streamAmount: { value: 0 },
  streamDir: { value: new THREE.Vector2(0, 1) },
  streamShift: { value: 0 },
};

/**
 * Sets the streamers for this frame.
 * @param level the storm's wind share (Sandstorm.level)
 * @param way the way its wind blows (horizontal): fixed through a storm, as the pattern turns about
 *   the world's origin, far from the car
 * @param wind the wind now (m/s), whose part along `way` carries them
 */
export function updateSandStreamers(dt: number, level: number, way: THREE.Vector3, wind: THREE.Vector3): void {
  const S = STREAMERS;
  uniforms.streamAmount.value = THREE.MathUtils.smoothstep(level, S.from[0], S.from[1]);
  uniforms.streamDir.value.set(way.x, way.z).normalize();
  const along = wind.x * uniforms.streamDir.value.x + wind.z * uniforms.streamDir.value.y;
  uniforms.streamShift.value += Math.max(0, along) * S.carry * dt;
}

const f = (n: number) => n.toFixed(4);

/** Adds the streamers to the terrain's shader (in its onBeforeCompile; its faces carry a `sand` attribute). */
export function addSandStreamers(shader: THREE.WebGLProgramParametersWithUniforms): void {
  const S = STREAMERS;
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float sand;\nvarying float vSand;\nvarying vec3 vStreamAt;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSand = sand;\nvStreamAt = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
${BILLOWS_GLSL}
uniform float streamAmount;
uniform vec2 streamDir;
uniform float streamShift;
varying float vSand;
varying vec3 vStreamAt;
// A soft streak where n (0..1) passes \`from\`, fully a little above.
float streamStreak(float n, float from) {
  return smoothstep(from, from + 0.18, n);
}`,
    )
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
if (streamAmount > 0.001 && vSand > 0.001) {
  float near = 1.0 - smoothstep(${f(S.near[0])}, ${f(S.near[1])}, distance(vStreamAt, cameraPosition));
  if (near > 0.0) {
    vec2 p = vStreamAt.xz;
    float along = dot(p, streamDir);
    float across = dot(p, vec2(-streamDir.y, streamDir.x));
    float slid = along - streamShift;
    // Bending gently across the wind.
    float c = across + ${f(S.wander)} * (2.0 * stormNoise(vec2(slid / ${f(S.wanderScale)}, across / ${f(S.wanderScale)})) - 1.0);
    float from = mix(${f(S.show[0])}, ${f(S.show[1])}, streamAmount);
    float coarse = streamStreak(stormNoise(vec2(slid / ${f(S.length)}, c / ${f(S.width)})), from);
    float fineSlid = along - streamShift * ${f(S.fine.speed)};
    float fine = streamStreak(stormNoise(vec2(fineSlid / ${f(S.fine.length)}, c / ${f(S.fine.width)}) + 7.1), from);
    // Gone where they get thinner than a pixel or so.
    fine *= 1.0 - smoothstep(0.3, 0.7, fwidth(c / ${f(S.fine.width)}));
    coarse *= 1.0 - smoothstep(0.3, 0.7, fwidth(c / ${f(S.width)}));
    // In soft gusty patches racing downwind; more of them the harder it blows.
    float gust = stormNoise(vec2((along - streamShift * 0.8) / ${f(S.gustScale * 2)}, across / ${f(S.gustScale)}) + 3.3);
    float patches = smoothstep(0.65 - 0.5 * streamAmount, 1.0 - 0.3 * streamAmount, gust);
    float k = min(1.0, coarse + ${f(S.fine.share)} * fine) * patches * near * vSand * sqrt(streamAmount) * ${f(S.strength)};
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * ${f(S.veil)}, k);
  }
}`,
    );
}
