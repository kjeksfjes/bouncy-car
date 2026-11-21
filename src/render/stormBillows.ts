/**
 * The billows churning up a sandstorm's wall (see StormWall), shared by the wall's own shader and
 * the haze in front of it (see fogFade's fogStorm), so land hazed into the storm takes on the very
 * pattern behind it. The biggest billows are `size` m across; they churn at `churn` /s and climb
 * the wall at `climb` m/s. Feel values.
 */
export const BILLOWS = { size: 140, churn: 0.04, climb: 3 };

const f = (n: number) => n.toFixed(4);

/**
 * GLSL: `stormFbm(p)`, a few octaves of value noise (hashed without sin, which is slow on GPUs;
 * `stormFbm3` the first three, for slow, smooth warping), and `stormBillows(w, time)`, the billows at
 * `w` (m along the wall, m up from the camera's height) and `time` (s). Prefixed: the haze puts it
 * in every material's shader, alongside their own noise functions; guarded, as the wall's shader
 * gets it both from the haze and on its own.
 */
export const BILLOWS_GLSL = /* glsl */ `
  #ifndef STORM_BILLOWS
  #define STORM_BILLOWS
  float stormHash( vec2 p ) {
    vec3 q = fract( vec3( p.xyx ) * 0.1031 );
    q += dot( q, q.yzx + 33.33 );
    return fract( ( q.x + q.y ) * q.z );
  }
  float stormNoise( vec2 p ) {
    vec2 i = floor( p );
    vec2 u = fract( p );
    u = u * u * ( 3.0 - 2.0 * u );
    return mix( mix( stormHash( i ), stormHash( i + vec2( 1.0, 0.0 ) ), u.x ), mix( stormHash( i + vec2( 0.0, 1.0 ) ), stormHash( i + 1.0 ), u.x ), u.y );
  }
  float stormFbm( vec2 p ) {
    float sum = 0.0;
    float amp = 0.5;
    for ( int i = 0; i < 5; i++ ) {
      sum += amp * stormNoise( p );
      p = mat2( 1.6, 1.2, -1.2, 1.6 ) * p + 3.7;
      amp *= 0.5;
    }
    return sum;
  }
  float stormFbm3( vec2 p ) {
    float sum = 0.0;
    float amp = 0.5;
    for ( int i = 0; i < 3; i++ ) {
      sum += amp * stormNoise( p );
      p = mat2( 1.6, 1.2, -1.2, 1.6 ) * p + 3.7;
      amp *= 0.5;
    }
    // Scaled to the five octaves' range, so the warp reaches as far.
    return sum * 1.1071;
  }
  // Warped by slower noise, so they churn.
  float stormBillows( vec2 w, float time ) {
    vec2 p = w / ${f(BILLOWS.size)};
    float t = time * ${f(BILLOWS.churn)};
    vec2 warp = vec2( stormFbm3( p * 0.5 + t ), stormFbm3( p * 0.5 - t + 5.2 ) );
    return stormFbm( p + 1.5 * warp - vec2( 0.0, time * ${f(BILLOWS.climb / BILLOWS.size)} ) );
  }
  #endif
`;
