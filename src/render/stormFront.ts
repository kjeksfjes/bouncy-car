import * as THREE from 'three';

/**
 * The ground at a sandstorm's foot (see StormWall): a wall standing in the ground meets it in a hard
 * line, so the ground darkens into it, as the dense dust at a storm front's foot creeps out over
 * the land before it. In the terrain's own shaders: ground within `depth` m in front of the front
 * takes on the colour of the wall's foot, fully at the front (unevenly, in drifts `drift` m
 * across), so at the seam the two are one colour. Feel values.
 */
const FRONT = { depth: 90, drift: 35 };

/**
 * Shared uniforms (StormWall sets them): the front's circle (its middle, xz, and radius, m; the
 * ground inside it is behind the wall), how much of it shows (0..1) and the wall's foot colour
 * (linear: blended before the tone mapping, which the wall goes through too, so they match).
 */
export const stormFront = {
  centre: { value: new THREE.Vector2() },
  radius: { value: 1 },
  strength: { value: 0 },
  color: { value: new THREE.Color() },
};

const f = (n: number) => n.toFixed(4);

/** Adds the storm front's foot to a ground shader (in its onBeforeCompile, after the material's own changes). */
export function addStormFront(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.uniforms.frontCentre = stormFront.centre;
  shader.uniforms.frontRadius = stormFront.radius;
  shader.uniforms.frontStrength = stormFront.strength;
  shader.uniforms.frontColor = stormFront.color;
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vFrontAt;').replace(
    '#include <begin_vertex>',
    `#include <begin_vertex>
#ifdef USE_INSTANCING
vFrontAt = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xz;
#else
vFrontAt = (modelMatrix * vec4(transformed, 1.0)).xz;
#endif`,
  );
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform vec2 frontCentre;\nuniform float frontRadius;\nuniform float frontStrength;\nuniform vec3 frontColor;\nvarying vec2 vFrontAt;')
    .replace(
      '#include <tonemapping_fragment>',
      `if (frontStrength > 0.001) {
  // How far in front of the front (m); drifts of dust reaching further here and there.
  float ahead = distance(vFrontAt, frontCentre) - frontRadius;
  vec2 dp = vFrontAt / ${f(FRONT.drift)};
  float drift = 0.5 + 0.5 * sin(dp.x * 1.7 + sin(dp.y * 1.3) * 1.5) * sin(dp.y * 1.9 - dp.x * 0.7);
  float foot = 1.0 - smoothstep(0.0, ${f(FRONT.depth)} * (0.6 + 0.6 * drift), ahead);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, frontColor, foot * foot * frontStrength);
}
#include <tonemapping_fragment>`,
    );
}
