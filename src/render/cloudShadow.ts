import * as THREE from 'three';

/**
 * The clouds' shadows on everything the sun lights. Clouds draws them each frame into a map seen
 * from above: how much of the sun (0 .. 1) they hide from each spot of the level plane at `level`.
 * A place over or under that plane looks itself up where its line to the sun crosses it.
 */
export const cloudShadow = {
  map: { value: null as THREE.Texture | null },
  /** The middle of the map (world x, z) and how far it reaches from side to side (m). */
  centre: { value: new THREE.Vector2() },
  size: { value: 1 },
  /** The plane's height (world y), and how far a line to the sun moves (x, z) for each metre it rises. */
  level: { value: 0 },
  lean: { value: new THREE.Vector2() },
  /** How much of the sun's light a cloud takes: 0 none .. 1 all of it (Stage sets it), and how much the clouds show. */
  dark: { value: 0 },
  shown: { value: 0 },
};

/** The uniforms the shadows read, for a material's shader (see installCloudShadow). */
export const cloudShadowUniforms = () => ({
  cloudShadowMap: cloudShadow.map,
  cloudShadowCentre: cloudShadow.centre,
  cloudShadowSize: cloudShadow.size,
  cloudShadowLevel: cloudShadow.level,
  cloudShadowLean: cloudShadow.lean,
  cloudShadowDark: cloudShadow.dark,
  cloudShadowShown: cloudShadow.shown,
});

/**
 * Puts the shadows into every lit material with haze: the sun is the only directional light, so
 * they dim those. Call once, before anything is rendered, after installFogFade: it gives the
 * uniforms to the materials, and its chunks hold the place in view (`vFogPosition`).
 *
 * Patches three.js internals (written against r187): a changed line throws at startup.
 */
export function installCloudShadow(): void {
  const chunks = THREE.ShaderChunk as Record<string, string>;
  const patch = (chunk: string, from: string, to: string) => {
    if (!chunks[chunk].includes(from)) throw new Error(`Cloud shadows: three.js ${chunk} changed, patch did not apply`);
    chunks[chunk] = chunks[chunk].replace(from, to);
  };
  patch(
    'fog_pars_fragment',
    'uniform vec3 fogColor;',
    /* glsl */ `uniform vec3 fogColor;
	uniform sampler2D cloudShadowMap;
	uniform vec2 cloudShadowCentre;
	uniform float cloudShadowSize;
	uniform float cloudShadowLevel;
	uniform vec2 cloudShadowLean;
	uniform float cloudShadowDark;
	uniform float cloudShadowShown;
	// How much of the sun the clouds leave at a place in view.
	float cloudLight( vec3 inView ) {
		if ( cloudShadowShown <= 0.0 ) return 1.0;
		vec3 at = cameraPosition + inView * mat3( viewMatrix );
		vec2 on = at.xz + cloudShadowLean * ( cloudShadowLevel - at.y );
		return 1.0 - cloudShadowDark * cloudShadowShown * texture2D( cloudShadowMap, ( on - cloudShadowCentre ) / cloudShadowSize + 0.5 ).r;
	}`,
  );
  patch(
    'lights_fragment_begin',
    'getDirectionalLightInfo( directionalLight, directLight );',
    /* glsl */ `getDirectionalLightInfo( directionalLight, directLight );
		#ifdef USE_FOG
		directLight.color *= cloudLight( vFogPosition );
		#endif`,
  );
}
