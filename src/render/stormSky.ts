import * as THREE from 'three';

/**
 * The sky darkening toward a sandstorm as it comes in (the storm cloud it comes out of, over and
 * behind its wall): taking on the dust's `hue` (twice as fast, so a blue sky doesn't go
 * grey-violet on the way), and toward `colour` (linear), up to `amount` of the way low over the
 * wall, easing off to `overhead` of that up past the cloud's top (`height` m up, as high as it
 * shows from as far off as the wall), and fading out to the sides from `side[0]` (the cosine of the
 * angle from the storm's way) to `side[1]`. Both the sky dome and the haze's far edge (which fades
 * into the sky's colour) darken alike, so far land meets the sky in one colour. A lightning flash
 * lights it (see Stage.setWarmth). Feel values.
 */
export const STORM_SKY = {
  hue: new THREE.Color('#b08458'),
  colour: new THREE.Color('#3d2c20'),
  amount: 0.8,
  overhead: 0.35,
  height: 3000,
  side: [-0.5, 0.8] as const,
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
    float up = atan( max( d.y, 0.0 ), length( d.xz ) ) / atan( ${f(STORM_SKY.height)}, far );
    return amount * ${f(STORM_SKY.amount)}
      * smoothstep( ${f(STORM_SKY.side[0])}, ${f(STORM_SKY.side[1])}, side )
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
