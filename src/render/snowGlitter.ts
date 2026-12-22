import * as THREE from 'three';

/**
 * Glitter on lying snow: crystals in the surface that happen to lie so that they mirror the sun
 * into the eye. Drawn by the ground's own shader (nothing extra to draw): the snow is split into
 * square cells, each with one crystal in it, tilted its own way, and a cell shows a point of light
 * where its crystal lines up with the sun. So the points stay put on the snow, and different ones
 * light up as the eye moves. Two layers:
 * - `fine`: a dense dust of pinpricks, most of them faint;
 * - `glints`: few and far between, brighter, in the pale rainbow colours ice splits the light into.
 * Each: cells about `apart` px across whatever the distance (never under 2^`finest` m), points
 * `radius` px wide (both at 1440 px picture height), showing from `line[0]` (cosine of how far off
 * the line-up the crystal is), fully at `line[1]`; `strength` how solid the strongest is (past 1 its spot
 * widens), the others falling off by `uneven` (a power: higher, fewer strong ones); `fire` how far
 * from white its hue is. They're painted over the snow at `bright` light, not added to it: snow is
 * nearly white already, and a hue added to white stays white. Never darker than the snow, though.
 *
 * Crystals lie mostly flat, tilted by about `tilt` (a slope), so the glitter gathers toward the sun
 * and thins out away from it. It lies in patches `patch` m across, `bare` of it left between them.
 * Each crystal rocks a little (`rock`, rad, at `rockSpeed` rad/s), so it winks: standing still the
 * snow goes on shimmering, as it does to an eye that's never quite still.
 *
 * Only with the sun on the snow (none in shadow or under cloud), near by (`near` m: full .. gone),
 * and with the camera moving slowly (`calm` m/s: full .. gone, eased over `ease` s): at speed the
 * points would only flicker. Feel values.
 */
const GLITTER = {
  fine: { apart: 5, finest: -8, radius: 0.75, line: [0.972, 0.994], strength: 1.3, uneven: 1.8, fire: 0.3 },
  glints: { apart: 20, finest: -6, radius: 1.6, line: [0.975, 0.995], strength: 2.5, uneven: 1.4, fire: 0.75 },
  bright: 3.2,
  tilt: 0.7,
  patch: 0.7,
  bare: 0.25,
  rock: 0.09,
  rockSpeed: [0.6, 2.2] as const,
  near: [7, 26] as const,
  calm: [3, 14] as const,
  ease: 0.5,
  /** Snow is the only ground this light in all of red, green and blue (linear; see GROUND): none below the first, full from the second. */
  snow: [0.45, 0.65] as const,
};

/** The pattern repeats every this many metres (a power of two, so whole cells of every size fit): keeps the numbers small, so exact. */
const REPEAT = 64;

const uniforms = {
  glitterStrength: { value: 0 },
  glitterEye: { value: new THREE.Vector2() },
  glitterSun: { value: new THREE.Vector3(0, 1, 0) },
  glitterTime: { value: 0 },
  glitterPx: { value: 1 },
};
const _last = new THREE.Vector3();
let calm = 0;

/**
 * Once a frame, after the camera moves.
 * @param sunshine how clear the sun shines (0..1)
 * @param height the drawing buffer's height (px)
 */
export function updateSnowGlitter(dt: number, eye: THREE.Vector3, sunDir: THREE.Vector3, sunshine: number, height: number): void {
  if (dt > 0) {
    const still = 1 - THREE.MathUtils.smoothstep(_last.distanceTo(eye) / dt, GLITTER.calm[0], GLITTER.calm[1]);
    calm += (still - calm) * (1 - Math.exp(-dt / GLITTER.ease));
  }
  _last.copy(eye);
  uniforms.glitterStrength.value = calm * sunshine * sunshine;
  uniforms.glitterEye.value.set(THREE.MathUtils.euclideanModulo(eye.x, REPEAT), THREE.MathUtils.euclideanModulo(eye.z, REPEAT));
  uniforms.glitterSun.value.copy(sunDir);
  uniforms.glitterTime.value += dt;
  uniforms.glitterPx.value = Math.max(0.7, height / 1440);
}

const f = (n: number) => n.toFixed(4);

/** One layer of it (see GLITTER.fine and .glints), as GLSL. */
function layer(L: typeof GLITTER.fine, seed: number): string {
  return `glitterLayer(p, sqrt(area) * glitterPx * ${f(L.apart)}, ${f(L.finest)}, ${f(L.radius)} * glitterPx, vec2(${f(L.line[0])}, ${f(L.line[1])}), ${f(L.uneven)}, ${f(L.fire)}, ${f(seed)}, toPx, halfway) * ${f(L.strength)}`;
}

/** Adds the glitter to a snowy ground's shader (a lit standard one; in its onBeforeCompile). */
export function addSnowGlitter(shader: THREE.WebGLProgramParametersWithUniforms): void {
  const G = GLITTER;
  Object.assign(shader.uniforms, uniforms);
  const once = (text: string, from: string, to: string) => {
    if (!text.includes(from)) throw new Error(`Snow glitter: ${from} not found in the shader`);
    return text.replace(from, to);
  };
  shader.fragmentShader = once(
    once(
      shader.fragmentShader,
      '#include <common>',
      `#include <common>
uniform float glitterStrength;
uniform vec2 glitterEye; // the camera's xz, within the repeat
uniform vec3 glitterSun;
uniform float glitterTime;
uniform float glitterPx;
vec3 glitterHash(vec2 p) {
  vec3 q = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yzz) * q.zyx);
}
// Smooth noise 0..1, repeating with the pattern (cells a whole share of it).
float glitterPatch(vec2 p, float cells) {
  p *= cells / ${f(REPEAT)};
  vec2 i = floor(p);
  vec2 u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  return mix(
    mix(glitterHash(mod(i, cells)).x, glitterHash(mod(i + vec2(1.0, 0.0), cells)).x, u.x),
    mix(glitterHash(mod(i + vec2(0.0, 1.0), cells)).x, glitterHash(mod(i + 1.0, cells)).x, u.x), u.y);
}
// The crystal in the cell (size m across) at p: its colour, times how solid it is, and that. toPx turns metres on the ground into pixels.
vec4 glitterCell(vec2 p, float size, float radius, vec2 line, float uneven, float fire, float seed, mat2 toPx, vec3 halfway) {
  vec2 cell = floor(p / size);
  vec2 id = mod(cell, ${f(REPEAT)} / size) + seed;
  vec3 r = glitterHash(id);
  vec2 off = toPx * (p - (cell + 0.2 + 0.6 * r.xy) * size) / radius;
  float spot = exp(-dot(off, off));
  if (spot < 0.02) return vec4(0.0);
  vec3 s = glitterHash(id + 57.0);
  float slope = ${f(G.tilt)} * sqrt(-log(1.0 - 0.999 * s.x));
  float round = 6.2832 * s.y;
  float turn = glitterTime * mix(${f(G.rockSpeed[0])}, ${f(G.rockSpeed[1])}, s.z) + 6.2832 * r.z;
  vec3 n = normalize(vec3(slope * cos(round), 1.0, slope * sin(round)));
  n = normalize(n + ${f(G.rock)} * vec3(sin(turn), 0.0, cos(turn * 1.3)));
  float flash = smoothstep(line.x, line.y, dot(n, halfway));
  vec3 rainbow = 0.5 + 0.5 * cos(6.2832 * (r.z + vec3(0.0, 0.67, 0.33)));
  return spot * flash * pow(fract(r.x * 91.7 + s.z), uneven) * vec4(mix(vec3(1.0), rainbow, fire), 1.0);
}
// Two sizes of cell, the powers of two nearest to size, fading from one to the next with distance.
vec4 glitterLayer(vec2 p, float size, float finest, float radius, vec2 line, float uneven, float fire, float seed, mat2 toPx, vec3 halfway) {
  float level = max(log2(size), finest);
  float cell = exp2(floor(level));
  float next = fract(level);
  return (1.0 - next) * glitterCell(p, cell, radius, line, uneven, fire, seed, toPx, halfway)
    + next * glitterCell(p, cell * 2.0, radius, line, uneven, fire, seed + 19.0, toPx, halfway);
}`,
    ),
    '#include <opaque_fragment>',
    `{
  float glitterFar = length(vViewPosition);
  float k = glitterStrength * (1.0 - smoothstep(${f(G.near[0])}, ${f(G.near[1])}, glitterFar));
  // Taken here, not inside the branch: derivatives need every pixel to take part.
  vec3 glitterAt = transpose(mat3(viewMatrix)) * -vViewPosition;
  mat2 perPx = mat2(dFdx(glitterAt.xz), dFdy(glitterAt.xz));
  float area = abs(determinant(perPx));
  if (k > 0.01 && area > 1e-12) {
    k *= smoothstep(${f(G.snow[0])}, ${f(G.snow[1])}, min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b)));
    // The sun on it: gone in shadow and on faces turned away.
    k *= smoothstep(0.05, 0.25, reflectedLight.directDiffuse.g / max(diffuseColor.g, 0.01));
    if (k > 0.01) {
      vec3 halfway = normalize(glitterSun - glitterAt / glitterFar);
      mat2 toPx = inverse(perPx);
      vec2 p = glitterEye + glitterAt.xz;
      k *= mix(${f(G.bare)}, 1.0, smoothstep(0.3, 0.75, glitterPatch(p, ${f(Math.round(REPEAT / G.patch))})));
      vec4 glitter = k * (${layer(G.fine, 3)} + ${layer(G.glints, 131)});
      if (glitter.a > 0.001) outgoingLight = mix(outgoingLight, max(outgoingLight, glitter.rgb / glitter.a * ${f(G.bright)}), min(glitter.a, 1.0));
    }
  }
}
#include <opaque_fragment>`,
  );
}
