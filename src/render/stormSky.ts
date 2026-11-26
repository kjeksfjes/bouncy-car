import * as THREE from 'three';
import { stormFront } from './stormFront';

/**
 * The sky darkening toward a sandstorm as it comes in (the storm cloud it comes out of, over and
 * behind its wall): taking on the dust's `hue` (twice as fast, so a blue sky doesn't go
 * grey-violet on the way), and toward `colour` (linear), up to `amount` of the way low over the
 * wall, easing off to `overhead` of that up past the cloud's top (`height` m up, as high as it
 * shows from as far off as the wall), and fading out to the sides from `side[0]` (the cosine of the
 * angle from the storm's way) to `side[1]`; as the wall comes within `near[1]` m (fully by
 * `near[0]`), spreading over the camera (out to `nearSide`), the cloud overhead. The sun behind it
 * hides as far as it darkens there (its light down by up to `sunLight`, see Stage.follow). Both
 * the sky dome and the haze's far edge (which fades into the sky's colour) darken alike, so far
 * land meets the sky in one colour. A lightning flash lights it (see Stage.setWarmth). Feel values.
 */
export const STORM_SKY = {
  hue: new THREE.Color('#b47e4a'),
  colour: new THREE.Color('#362216'),
  amount: 0.85,
  overhead: 0.35,
  height: 3000,
  side: [-0.5, 0.8] as const,
  near: [300, 2000] as const,
  nearSide: [-1.2, 0.2] as const,
  sunLight: 0.85,
};

const luminance = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

/** Shared uniforms: the colour it darkens toward (Stage lights it with a flash), and the dust's hue at a luminance of 1. */
export const stormSky = {
  colour: { value: STORM_SKY.colour.clone() },
  hue: { value: STORM_SKY.hue.clone().multiplyScalar(1 / luminance(STORM_SKY.hue)) },
};

const f = (n: number) => n.toFixed(4);

/**
 * GLSL: `float stormSkyDark( vec3 d, vec2 centre, float radius, float amount )`, how far the sky
 * looking along `d` (world, unit) darkens with the storm front's circle `centre` (xz) and `radius`
 * m showing `amount` (0 .. 1); and `vec3 stormSkyTint( vec3 col, float dark )`, the sky's colour
 * `col` (linear) darkened that far.
 */
export const STORM_SKY_GLSL = /* glsl */ `
  uniform vec3 stormSkyColour;
  uniform vec3 stormSkyHue;
  float stormSkyDark( vec3 d, vec2 centre, float radius, float amount ) {
    if ( amount < 0.001 ) return 0.0;
    vec2 rel = cameraPosition.xz - centre;
    float far = max( length( rel ) - radius, 1.0 );
    // In 3D, to the horizon the storm's way: its way along the ground is no way at all straight up.
    float side = dot( d.xz, - normalize( rel ) );
    float near = 1.0 - smoothstep( ${f(STORM_SKY.near[0])}, ${f(STORM_SKY.near[1])}, far );
    vec2 sides = mix( vec2( ${f(STORM_SKY.side[0])}, ${f(STORM_SKY.side[1])} ), vec2( ${f(STORM_SKY.nearSide[0])}, ${f(STORM_SKY.nearSide[1])} ), near );
    float up = atan( max( d.y, 0.0 ), length( d.xz ) ) / atan( ${f(STORM_SKY.height)}, far );
    return amount * ${f(STORM_SKY.amount)}
      * smoothstep( sides.x, sides.y, side )
      * mix( 1.0, ${f(STORM_SKY.overhead)}, smoothstep( 0.3, 1.5, up ) );
  }
  vec3 stormSkyTint( vec3 col, float dark ) {
    col = mix( col, dot( col, vec3( 0.2126, 0.7152, 0.0722 ) ) * stormSkyHue, min( 1.0, dark * 2.0 ) );
    return mix( col, stormSkyColour, dark );
  }
`;

/** Adds the shared uniforms STORM_SKY_GLSL reads to a material's uniforms. */
export function stormSkyUniforms(): Record<string, THREE.IUniform> {
  return { stormSkyColour: stormSky.colour, stormSkyHue: stormSky.hue };
}

/**
 * How far the sky looking along `dir` (world, unit) from `eye` darkens, as STORM_SKY_GLSL works it
 * out (for what the sky shader can't darken itself: the sun's light, flare and glare). Keep the
 * two in step.
 */
export function stormSkyDarkAt(dir: THREE.Vector3, eye: THREE.Vector3): number {
  const amount = stormFront.strength.value;
  if (amount < 0.001) return 0;
  const S = STORM_SKY;
  const smooth = THREE.MathUtils.smoothstep;
  const c = stormFront.centre.value;
  const relX = eye.x - c.x;
  const relZ = eye.z - c.y;
  const rel = Math.max(Math.hypot(relX, relZ), 1e-3);
  const far = Math.max(rel - stormFront.radius.value, 1);
  const side = -(dir.x * relX + dir.z * relZ) / rel;
  const near = 1 - smooth(far, S.near[0], S.near[1]);
  const lo = THREE.MathUtils.lerp(S.side[0], S.nearSide[0], near);
  const hi = THREE.MathUtils.lerp(S.side[1], S.nearSide[1], near);
  const up = Math.atan2(Math.max(dir.y, 0), Math.hypot(dir.x, dir.z)) / Math.atan2(S.height, far);
  return amount * S.amount * smooth(side, lo, hi) * THREE.MathUtils.lerp(1, S.overhead, smooth(up, 0.3, 1.5));
}
