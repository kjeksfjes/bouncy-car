import * as THREE from 'three';
import { cloudShadowUniforms } from './cloudShadow';
import { BILLOWS_GLSL } from './stormBillows';
import { MOUNTAIN_SLOPE } from '../world/slope';
import { STORM_SKY_GLSL, stormSkyUniforms } from './stormSky';

/**
 * How far the haze drains colour as it lifts it (0..1, Stage.setWarmth sets it): none in the snow,
 * where lifting toward the pale haze is all it takes, `DESATURATE` in the grassland.
 */
export const fogFade = { value: 0 };
/** Direction toward the sun (world space) and its colour, for the haze's glow on the sun's side. */
export const fogSun = { dir: { value: new THREE.Vector3(0, 1, 0) }, color: { value: new THREE.Color(1, 1, 1) } };
/**
 * How thick the haze is (Stage sets it, thicker as it snows): the distance it builds over (m, see
 * HAZE.scale) and how far toward full it gets (see HAZE.reach).
 */
export const fogThick = { scale: { value: 0 }, reach: { value: 0 } };
/**
 * The sky's colours (linear: top, horizon, below it, and its curve; kept in step with the sky by
 * Stage): the fog's last stretch blends into the sky's own colour in each direction (see SKY_GLSL),
 * so far hills melt into the sky behind them instead of standing out as a band of plain horizon
 * colour. `tilt`: how far the sky's horizon follows the mountain (0 level .. 1).
 */
export const fogSky = {
  top: { value: new THREE.Color(1, 1, 1) },
  horizon: { value: new THREE.Color(1, 1, 1) },
  below: { value: new THREE.Color(1, 1, 1) },
  curve: { value: 1 },
  tilt: { value: 0 },
};

/**
 * The sky's gradient. Its horizon lies along the mountainside (`tilt` 1), where the land ends: far
 * under eye level looking downhill, so the sky goes on down to the land rather than leaving an empty
 * band of haze over it. The horizon's colour eases out over the first `soft` (sine of the angle up
 * from it: [level, tilted]). Feel values.
 */
const SKY = { soft: [0.06, 0.34] as const };
/** GLSL: `vec3 skyGradient( vec3 d, … )`, the sky's colour (linear) looking along `d` (world, unit). Shared by the sky and the haze, so they match. */
export const SKY_GLSL = /* glsl */ `
  vec3 skyGradient( vec3 d, vec3 top, vec3 horizon, vec3 below, float curve, float tilt ) {
    float slope = tilt * ${MOUNTAIN_SLOPE.toFixed(4)};
    float h = ( d.y - slope * d.z ) / sqrt( 1.0 + slope * slope );
    float up = max( h, 0.0 );
    // A curve under 1 rises steeply right above the horizon, which reads as a hard line; the smoothstep eases it out.
    vec3 col = mix( horizon, top, pow( up, curve ) * smoothstep( 0.0, mix( ${SKY.soft[0].toFixed(3)}, ${SKY.soft[1].toFixed(3)}, tilt ), up ) );
    return mix( col, below, smoothstep( 0.0, -0.2, h ) );
  }
`;
/**
 * A sandstorm's wall out there (StormWall sets it: see its WALL for the meaning of each): the haze
 * in front of it takes on the colour the wall shows behind each spot (where the view's line, seen
 * from above, meets the wall's circle, `centre` and `radius`, facing it, under its `top`; its very
 * billows there, see BILLOWS) instead of the sky's, `amount` of the way (0 with none), so far land fades into the storm rather than
 * standing pale against it; where the wall thins out edge-on, back toward the sky's haze.
 */
export const fogStorm = {
  centre: { value: new THREE.Vector2() },
  radius: { value: 1 },
  top: { value: 0 },
  low: { value: new THREE.Color() },
  high: { value: new THREE.Color() },
  edgeOn: { value: new THREE.Vector2() },
  hazeFar: { value: new THREE.Vector2() },
  hazeMax: { value: 0 },
  amount: { value: 0 },
  /** Its billows' clock (s), where the camera is along it (m) and its turn (cos, sin of its heading): see StormWall. */
  time: { value: 0 },
  along: { value: 0 },
  turn: { value: new THREE.Vector2(1, 0) },
};

/**
 * Aerial perspective: distance lifts colours toward the pale haze gently, clear near the camera and
 * still showing the land's colours far off, then the last stretch blends fully into the sky to hide
 * the streamed terrain's edge. Feel values (after playtests: a haze that builds early, or hangs
 * thicker over valleys, made nearby ground look foggy and distant hills flat silhouettes).
 */
const HAZE = {
  /**
   * The haze builds with distance past the fog's near end (Stage) as reach × (1 − e^−(d/scale)^power):
   * slow near the car, then levelling off, in metres (not a share of the fog range), so it reads the
   * same however far the view reaches. About 0.1 at 100 m, 0.27 at 200 m, 0.5 at 400 m, 0.68 at 800 m.
   */
  scale: 300,
  power: 1.3,
  /** How hazy the far distance gets before the edge zone: short of full, so distant hills keep their colours. */
  reach: 0.7,
  /** Share of the fog range (from the far end) where it blends fully into the haze, hiding the streamed terrain's edge. */
  edge: 0.2,
  /** How much of the colour's saturation the haze drains at full strength, × fogFade. */
  desaturate: 0.35,
};

/**
 * The haze's glow toward the sun: sun colour × amount × (cos of the angle to the sun)^power. The
 * sky adds the same glow (Stage), so terrain melting into the sky meets it without an edge.
 */
export const SUN_GLOW = { amount: 0.28, power: 7 };

/**
 * Installs the haze into every shader that uses three's fog chunks (built-in materials and our own
 * shader materials alike), sharing the `fogFade` and `fogSun` uniforms. Call once, before anything
 * is rendered (Stage does, first thing in its constructor).
 *
 * This patches three.js internals; keep these in mind:
 * - It rewrites `THREE.ShaderChunk.fog_pars_vertex`, `fog_vertex`, `fog_pars_fragment` and
 *   `fog_fragment` by string replacement, written against three r187. If an upgrade changes the
 *   replaced lines, it throws at startup (by design: no silent fallback to the plain fog). Re-read
 *   the four chunks in node_modules/three/src/renderers/shaders/ShaderChunk/ and adapt.
 * - The haze uses the view-space position (`mvPosition`, which three's fog_vertex already relies
 *   on) and three's `viewMatrix` in the fragment shader, for distance and sun direction.
 * - The uniforms reach materials through a global `THREE.Material.prototype.onBeforeCompile`. A
 *   material that sets its own `onBeforeCompile` replaces it, and then its shader never gets them:
 *   such a material must call this one first (FarTerrain's does).
 * - Only linear `THREE.Fog` is supported: its near and far set where the haze starts and where
 *   everything is haze. `FogExp2` would leave fogNear/fogFar undeclared and fail to compile.
 */
export function installFogFade(): void {
  const H = HAZE;
  fogThick.scale.value = H.scale;
  fogThick.reach.value = H.reach;
  const replace = (chunk: keyof typeof THREE.ShaderChunk, from: string, to: string) => {
    const before = THREE.ShaderChunk[chunk];
    if (!before.includes(from)) throw new Error(`Fog haze: three.js ${chunk} changed, patch did not apply`);
    (THREE.ShaderChunk as Record<string, string>)[chunk] = before.replace(from, to);
  };
  replace('fog_pars_vertex', 'varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogPosition;');
  replace('fog_vertex', 'vFogDepth = - mvPosition.z;', 'vFogDepth = - mvPosition.z;\n\tvFogPosition = mvPosition.xyz;');
  replace(
    'fog_pars_fragment',
    'uniform vec3 fogColor;',
    'uniform vec3 fogColor;\n\tuniform float fogScale;\n\tuniform float fogReach;\n\tuniform float fogFade;\n\tuniform vec3 fogSunDir;\n\tuniform vec3 fogSunColor;\n\tuniform vec3 fogSkyTop;\n\tuniform vec3 fogSkyHorizon;\n\tuniform vec3 fogSkyBelow;\n\tuniform float fogSkyCurve;\n\tuniform float fogSkyTilt;\n\tuniform vec2 fogStormCentre;\n\tuniform float fogStormRadius;\n\tuniform float fogStormTop;\n\tuniform vec3 fogStormLow;\n\tuniform vec3 fogStormHigh;\n\tuniform vec2 fogStormEdgeOn;\n\tuniform vec2 fogStormHazeFar;\n\tuniform float fogStormHazeMax;\n\tuniform float fogStormAmount;\n\tuniform float fogStormTime;\n\tuniform float fogStormAlong;\n\tuniform vec2 fogStormTurn;\n\tvarying vec3 vFogPosition;\n' + BILLOWS_GLSL + STORM_SKY_GLSL + SKY_GLSL,
  );
  replace(
    'fog_fragment',
    'float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );',
    /* glsl */ `float fogDistance = length( vFogPosition );
		float fogEdgeStart = fogFar * ${(1 - H.edge).toFixed(3)};
		float fogBuilt = max( fogDistance - fogNear, 0.0 ) / fogScale;
		float fogFactor = fogReach * ( 1.0 - exp( - pow( fogBuilt, ${H.power.toFixed(2)} ) ) );
		float fogEdge = smoothstep( fogEdgeStart, fogFar, fogDistance );
		fogFactor = max( fogFactor, fogEdge );`,
  );
  replace(
    'fog_fragment',
    'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
    /* glsl */ `vec3 fogWorldDir = normalize( vFogPosition * mat3( viewMatrix ) );
	float fogSun = max( dot( fogWorldDir, fogSunDir ), 0.0 );
	vec3 fogHaze = fogColor;
	// Toward the fog's end, the sky's own colour in this direction (as Stage's sky shader mixes it),
	// toward a sandstorm darkened as the sky is (see stormSky). Worked out in linear, as the sky's
	// is; the haze is in output space.
	if ( fogEdge > 0.0 ) {
		vec3 fogSkyColor = skyGradient( fogWorldDir, fogSkyTop, fogSkyHorizon, fogSkyBelow, fogSkyCurve, fogSkyTilt );
		float fogSkyDark = stormSkyDark( fogWorldDir, fogStormCentre, fogStormRadius, fogStormAmount );
		if ( fogSkyDark > 0.0 ) fogSkyColor = stormSkyTint( fogSkyColor, fogSkyDark );
		fogHaze = mix( fogHaze, sRGBTransferOETF( vec4( fogSkyColor, 1.0 ) ).rgb, fogEdge );
	}
	fogHaze += fogSunColor * pow( fogSun, ${SUN_GLOW.power.toFixed(1)} ) * ${SUN_GLOW.amount.toFixed(3)};
	// In front of a sandstorm's wall, the colour it shows behind (see fogStorm; as StormWall's shader
	// colours it). Where the view's line meets its circle from outside, seen from above (relative to
	// the circle's middle: its radius is km, so squares would lose the metres). Not where there's no
	// haze to colour (close by: the car, its dust, the ground round it), which saves the billows.
	if ( fogStormAmount > 0.001 && fogFactor > 0.002 ) {
		float fogFlatLength = max( length( fogWorldDir.xz ), 1e-4 );
		vec2 fogFlat = fogWorldDir.xz / fogFlatLength;
		vec2 fogFromCentre = cameraPosition.xz - fogStormCentre;
		float fogOut = length( fogFromCentre );
		float fogB = dot( fogFromCentre, fogFlat );
		float fogDisc = fogB * fogB - ( fogOut - fogStormRadius ) * ( fogOut + fogStormRadius );
		float fogWallAt = - fogB - sqrt( max( fogDisc, 0.0 ) );
		if ( fogDisc > 0.0 && fogWallAt > 0.0 ) {
			vec2 fogOnWall = fogFromCentre + fogFlat * fogWallAt;
			float fogFacing = dot( fogOnWall / fogStormRadius, - fogFlat );
			float fogWallUp = fogWorldDir.y * fogWallAt / fogFlatLength;
			float fogBehind = fogStormAmount * smoothstep( fogStormEdgeOn.x, fogStormEdgeOn.y, fogFacing ) * stormFlank( fogFlat, - fogFromCentre, fogStormRadius ) * ( 1.0 - smoothstep( fogStormTop - 200.0, fogStormTop, fogWallUp ) );
			// Its billows there: metres along it as its mesh measures them (turned back by its heading).
			vec2 fogLocal = vec2( fogOnWall.x * fogStormTurn.x - fogOnWall.y * fogStormTurn.y, fogOnWall.x * fogStormTurn.y + fogOnWall.y * fogStormTurn.x );
			float fogBillows = stormBillows( vec2( atan( fogLocal.x, - fogLocal.y ) * fogStormRadius + fogStormAlong, fogWallUp ), fogStormTime, stormBlur( fogFacing ) );
			vec3 fogWall = mix( fogStormLow, fogStormHigh, clamp( 0.25 + 0.6 * clamp( fogWallUp / fogStormTop, 0.0, 1.0 ) + 0.5 * ( fogBillows - 0.5 ), 0.0, 1.0 ) );
			#ifdef TONE_MAPPING
			fogWall = toneMapping( fogWall );
			#endif
			fogWall = linearToOutputTexel( vec4( fogWall, 1.0 ) ).rgb;
			fogWall = mix( fogWall, fogColor, fogStormHazeMax * smoothstep( fogStormHazeFar.x, fogStormHazeFar.y, fogWallAt ) );
			fogHaze = mix( fogHaze, fogWall, fogBehind );
		}
	}
	float fogLuma = dot( gl_FragColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
	vec3 fogDrained = mix( gl_FragColor.rgb, vec3( fogLuma ), fogFactor * fogFade * ${H.desaturate.toFixed(3)} );
	gl_FragColor.rgb = mix( fogDrained, fogHaze, fogFactor );`,
  );
  // Every material compiled from here on gets the shared uniforms (their fog chunks now read them).
  THREE.Material.prototype.onBeforeCompile = (shader) => {
    shader.uniforms.fogFade = fogFade;
    shader.uniforms.fogScale = fogThick.scale;
    shader.uniforms.fogReach = fogThick.reach;
    shader.uniforms.fogSunDir = fogSun.dir;
    shader.uniforms.fogSunColor = fogSun.color;
    shader.uniforms.fogSkyTop = fogSky.top;
    shader.uniforms.fogSkyHorizon = fogSky.horizon;
    shader.uniforms.fogSkyBelow = fogSky.below;
    shader.uniforms.fogSkyTilt = fogSky.tilt;
    shader.uniforms.fogSkyCurve = fogSky.curve;
    shader.uniforms.fogStormCentre = fogStorm.centre;
    shader.uniforms.fogStormRadius = fogStorm.radius;
    shader.uniforms.fogStormTop = fogStorm.top;
    shader.uniforms.fogStormLow = fogStorm.low;
    shader.uniforms.fogStormHigh = fogStorm.high;
    shader.uniforms.fogStormEdgeOn = fogStorm.edgeOn;
    shader.uniforms.fogStormHazeFar = fogStorm.hazeFar;
    shader.uniforms.fogStormHazeMax = fogStorm.hazeMax;
    shader.uniforms.fogStormAmount = fogStorm.amount;
    shader.uniforms.fogStormTime = fogStorm.time;
    shader.uniforms.fogStormAlong = fogStorm.along;
    shader.uniforms.fogStormTurn = fogStorm.turn;
    Object.assign(shader.uniforms, stormSkyUniforms(), cloudShadowUniforms());
  };
}
