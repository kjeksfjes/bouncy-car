import * as THREE from 'three';

/**
 * Where the player's headlights land on the sand: a long soft patch of light ahead of each beam,
 * worked out in the ground's own shader (see lightGroundByBeams), so it lies on the dunes as they
 * are and brightens the sand's own colour: only where the light reaches it, in a cone round the
 * beam (wider than the beam seen in the dust: a lamp spills light round its brightest part), so a
 * car in the air lights nothing under it. Along the beam (m from the lamp) it rises from `rise[0]`
 * to `rise[1]` and fades out from `end[0]` to `end[1]`; off its axis, a soft spread `width[0]` m
 * at the lamp to `width[1]` m at `end[1]` (the lamps sit ≈ 0.7 m up, so level ground starts
 * inside it a little way ahead). Ground turned toward the lamp (a
 * dune's face ahead) takes more of it, up to `facing` × as much as level ground does, as a grazing
 * light should, but only `facingShare` of that difference: the ground's faces are flat, each a
 * little differently tilted, and a grazing light's full difference shows every one of them. `brightness` at full strength; `through` of it shows through the storm's haze, which
 * would otherwise swallow it a few metres off (the beams in the dust themselves aren't hazed
 * either). Feel values.
 */
const PATCH = { rise: [1.5, 4], end: [6, 13], width: [0.6, 2.4], facing: 2, facingShare: 0.3, brightness: 1.6, through: 1 };

/** The beams' state for the ground: up to two, world (from, unit dir); `strength` 0 for none. */
export const headlightGround = {
  from: { value: [new THREE.Vector3(), new THREE.Vector3()] },
  dir: { value: [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1)] },
  strength: { value: 0 },
  colour: { value: new THREE.Color('#ffe3bd') },
};

/** Sets the beams lighting the ground (see headlightGround): with one, the second repeats it. */
export function lightGround(beams: readonly { from: THREE.Vector3; dir: THREE.Vector3 }[], strength: number): void {
  const G = headlightGround;
  G.strength.value = beams.length > 0 ? strength : 0;
  for (let i = 0; i < 2; i++) {
    const beam = beams[Math.min(i, beams.length - 1)];
    if (!beam) continue;
    G.from.value[i].copy(beam.from);
    G.dir.value[i].copy(beam.dir);
  }
}

/** Puts the headlights' patches (see PATCH) into a ground material's shader (a lit standard one). */
export function lightGroundByBeams(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.uniforms.beamGroundFrom = headlightGround.from;
  shader.uniforms.beamGroundDir = headlightGround.dir;
  shader.uniforms.beamGroundStrength = headlightGround.strength;
  shader.uniforms.beamGroundColour = headlightGround.colour;
  const f = (n: number) => n.toFixed(3);
  const once = (text: string, from: string, to: string) => {
    if (!text.includes(from)) throw new Error(`Headlight ground: ${from} not found in the shader`);
    return text.replace(from, to);
  };
  let s = once(
    shader.fragmentShader,
    '#include <common>',
    `#include <common>
uniform vec3 beamGroundFrom[2];
uniform vec3 beamGroundDir[2];
uniform float beamGroundStrength;
uniform vec3 beamGroundColour;
// How much of one beam's patch lies at p (world), the ground's normal there n (view space).
float beamGroundPatch(vec3 p, vec3 n, vec3 from, vec3 dir) {
  vec3 d = p - from;
  float t = dot(d, dir);
  float s = length(d - t * dir);
  float w = mix(${f(PATCH.width[0])}, ${f(PATCH.width[1])}, clamp(t / ${f(PATCH.end[1])}, 0.0, 1.0));
  float k = smoothstep(${f(PATCH.rise[0])}, ${f(PATCH.rise[1])}, t) * (1.0 - smoothstep(${f(PATCH.end[0])}, ${f(PATCH.end[1])}, t)) * exp(-s * s / (w * w));
  if (k < 0.001) return 0.0;
  // Grazing on level ground; more on ground that faces the lamp.
  vec3 toLamp = normalize((viewMatrix * vec4(from - p, 0.0)).xyz);
  float lambert = max(dot(n, toLamp), 0.0);
  float level = max(normalize(from - p).y, 0.05);
  return k * mix(1.0, min(lambert / level, ${f(PATCH.facing)}), ${f(PATCH.facingShare)});
}`,
  );
  s = once(
    s,
    '#include <opaque_fragment>',
    `vec3 beamGroundLight = vec3(0.0);
if (beamGroundStrength > 0.001) {
  vec3 beamWorld = cameraPosition + transpose(mat3(viewMatrix)) * (-vViewPosition);
  float beamLit = max(beamGroundPatch(beamWorld, normal, beamGroundFrom[0], beamGroundDir[0]), beamGroundPatch(beamWorld, normal, beamGroundFrom[1], beamGroundDir[1]));
  beamGroundLight = diffuseColor.rgb * beamGroundColour * beamLit * beamGroundStrength * ${f(PATCH.brightness)};
  outgoingLight += beamGroundLight;
}
#include <opaque_fragment>`,
  );
  // What the haze took of it, partly given back (in display terms: a simple curve, after the tone mapping).
  s = once(
    s,
    '#include <fog_fragment>',
    `#include <fog_fragment>
#ifdef USE_FOG
gl_FragColor.rgb += (1.0 - exp(-beamGroundLight)) * fogFactor * ${f(PATCH.through)};
#endif`,
  );
  shader.fragmentShader = s;
}
