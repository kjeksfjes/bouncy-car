/**
 * The billows churning up a sandstorm's wall (see StormWall), shared by the wall's own shader and
 * the haze in front of it (see fogFade's fogStorm), so land hazed into the storm takes on the very
 * pattern behind it. The biggest billows are `size` m across; they churn at `churn` /s and climb
 * the wall at `climb` m/s.
 *
 * The wall is drawn as a surface, but it's dust the eye sees `seeInto` m into: seen at a slant,
 * the line of sight crosses that much dust over a long way along it (see stormBlur), so what it
 * sees there is the billows averaged over that stretch. Their finer octaves, then their bigger
 * ones, smooth out to their mean as the stretch outgrows them (from `blurFrom` of a billow's size
 * till gone at `blurTo`), so its flanks, seen nearly edge-on, are a smooth wall of dust rather
 * than billows squeezed into streaks on a flat face. Feel values.
 */
export const BILLOWS = { size: 140, churn: 0.04, climb: 3, seeInto: 40, blurFrom: 0.4, blurTo: 1.2 };

/**
 * The wall's flanks (see stormFlank): seen from outside its great circle, it curves away out of
 * sight where the eye's line grazes it. Short of that it thins out, over the last `flankFade` rad
 * (of the angle from the circle's middle, as the camera sees it) before `flankEdge` rad short of
 * the grazing line, so it fades out across the view instead of ending in an edge. Feel values.
 */
export const FLANK = { flankFade: 0.4, flankEdge: 0.03 };

const f = (n: number) => n.toFixed(4);

/**
 * GLSL: `stormFbm(p, blur)`, a few octaves of value noise (hashed without sin, which is slow on GPUs;
 * `stormFbm3` the first three, for slow, smooth warping), and `stormBillows(w, time, blur)`, the billows at
 * `w` (m along the wall, m up from the camera's height) and `time` (s), averaged over `blur` m
 * along it (`stormBlur(facing)`: see BILLOWS.seeInto). Prefixed: the haze puts it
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
  // Averaged over \`blur\` (in p's units) along the wall: see BILLOWS.seeInto (0: sharp).
  float stormFbm( vec2 p, float blur ) {
    float sum = 0.0;
    float amp = 0.5;
    for ( int i = 0; i < 5; i++ ) {
      // Averaged over \`blur\`: smoothed toward its mean as that outgrows it (not worked out once gone).
      float keep = 1.0 - smoothstep( ${f(BILLOWS.blurFrom)}, ${f(BILLOWS.blurTo)}, blur );
      sum += amp * ( keep > 0.0 ? mix( 0.5, stormNoise( p ), keep ) : 0.5 );
      p = mat2( 1.6, 1.2, -1.2, 1.6 ) * p + 3.7;
      blur *= 2.0;
      amp *= 0.5;
    }
    return sum;
  }
  float stormFbm3( vec2 p, float blur ) {
    float sum = 0.0;
    float amp = 0.5;
    for ( int i = 0; i < 3; i++ ) {
      // Averaged over \`blur\`: smoothed toward its mean as that outgrows it (not worked out once gone).
      float keep = 1.0 - smoothstep( ${f(BILLOWS.blurFrom)}, ${f(BILLOWS.blurTo)}, blur );
      sum += amp * ( keep > 0.0 ? mix( 0.5, stormNoise( p ), keep ) : 0.5 );
      p = mat2( 1.6, 1.2, -1.2, 1.6 ) * p + 3.7;
      blur *= 2.0;
      amp *= 0.5;
    }
    // Scaled to the five octaves' range, so the warp reaches as far.
    return sum * 1.1071;
  }
  // How much of the wall shows where the eye looks \`toPoint\` (horizontal), with its great circle's
  // middle \`toCentre\` from it and \`radius\` m round: its flanks fade out before it curves out of
  // sight (see FLANK).
  float stormFlank( vec2 toPoint, vec2 toCentre, float radius ) {
    float d = length( toCentre );
    float grazing = asin( min( radius / d, 1.0 ) );
    float angle = acos( clamp( dot( normalize( toPoint ), toCentre / d ), -1.0, 1.0 ) );
    return 1.0 - smoothstep( grazing - ${f(FLANK.flankEdge + FLANK.flankFade)}, grazing - ${f(FLANK.flankEdge)}, angle );
  }
  // How far along the wall (m) the eye's line through its dust runs, \`facing\` its face (the
  // cosine): see BILLOWS.seeInto.
  float stormBlur( float facing ) {
    float c = clamp( facing, 0.02, 1.0 );
    return ${f(BILLOWS.seeInto)} * sqrt( 1.0 - c * c ) / c;
  }
  // Warped by slower noise, so they churn; averaged over \`blur\` m along the wall (see stormBlur).
  float stormBillows( vec2 w, float time, float blur ) {
    vec2 p = w / ${f(BILLOWS.size)};
    float b = blur / ${f(BILLOWS.size)};
    float t = time * ${f(BILLOWS.churn)};
    vec2 warp = vec2( stormFbm3( p * 0.5 + t, b * 0.5 ), stormFbm3( p * 0.5 - t + 5.2, b * 0.5 ) );
    return stormFbm( p + 1.5 * warp - vec2( 0.0, time * ${f(BILLOWS.climb / BILLOWS.size)} ), b );
  }
  #endif
`;
