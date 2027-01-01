import * as THREE from 'three';
import { SWEPT_GLSL } from './wipers';

/**
 * How the windshield and rear glass catch the light. Their panes are built nearly flat, of two halves;
 * they're lit as one sheet bulging a little, so the sun shows as one patch sliding over it. The glass
 * has a film of dirt that hardly shows but round that patch, where it spreads the sun's light: blotches,
 * dried drops and, on the windshield, what the wipers keep cleaner (see wipers). Feel values.
 */
const LOOK = {
  /** How far the pane's edges are lit as turned from its middle (rad): at its sides, and at its top and bottom. */
  bulge: { across: 0.2, along: 0.09 },
  /** Roughness of clean glass, and what the thickest film adds. */
  clean: 0.09,
  film: 0.4,
  /** Where the sun is reflected the glass hides what's behind it, by this much per unit of light. */
  glare: 0.35,
};

/**
 * Turns the normals of a pane's two faces as if it bulged (see LOOK.bulge); its rim keeps its own. Also
 * notes how far along the pane each corner is (`aAlong`, m from its middle; up it, on the windshield),
 * for the film. The geometry is centred on the pane, x across the car.
 */
export function bulge(geometry: THREE.BufferGeometry): void {
  const at = geometry.getAttribute('position') as THREE.BufferAttribute;
  const normal = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const n = new THREE.Vector3();
  // The way the pane faces: its faces' mean, the ones on the inside turned round.
  const facing = new THREE.Vector3();
  for (let i = 0; i < normal.count; i++) {
    n.fromBufferAttribute(normal, i);
    if (Math.abs(n.x) < 0.5) facing.addScaledVector(n, n.y < 0 ? -1 : 1);
  }
  facing.setX(0).normalize();
  const along = new THREE.Vector3(1, 0, 0).cross(facing);
  const p = new THREE.Vector3();
  const reach = { across: 0, along: 0 };
  const far = new Float32Array(at.count);
  for (let i = 0; i < at.count; i++) {
    p.fromBufferAttribute(at, i);
    reach.across = Math.max(reach.across, Math.abs(p.x));
    far[i] = p.dot(along);
    reach.along = Math.max(reach.along, Math.abs(far[i]));
  }
  geometry.setAttribute('aAlong', new THREE.BufferAttribute(far, 1));
  for (let i = 0; i < at.count; i++) {
    const side = n.fromBufferAttribute(normal, i).dot(facing);
    if (Math.abs(side) < 0.8) continue;
    n.copy(facing).addScaledVector(along, (Math.tan(LOOK.bulge.along) * far[i]) / reach.along);
    n.x = (Math.tan(LOOK.bulge.across) * at.getX(i)) / reach.across;
    n.normalize().multiplyScalar(Math.sign(side));
    normal.setXYZ(i, n.x, n.y, n.z);
  }
}

/**
 * Gives a pane's material the film (see LOOK), drawn under the dust and snow: call it after withSnow,
 * whose noise and rest shape it reads. `wiped`: what the wipers have done (see newWiped), on a windshield.
 */
export function withFilm(material: THREE.MeshStandardMaterial, wiped: THREE.Vector4[] | null): void {
  const key = material.customProgramCacheKey();
  const compile = material.onBeforeCompile;
  material.flatShading = false;
  material.roughness = LOOK.clean;
  material.customProgramCacheKey = () => `${key}-film${wiped ? '-wiped' : ''}`;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader.replace('void main() {', 'attribute float aAlong;\nvarying float vAlong;\nvoid main() {\nvAlong = aAlong;');
    if (wiped) shader.uniforms.uWiper = { value: wiped };
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `${FILM_DECL}\n${wiped ? WIPED_DECL : ''}\nvoid main() {`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\nroughnessFactor += ${LOOK.film.toFixed(3)} * paneFilm( vec2( vWearRest.x, vAlong ), ${wiped !== null} );`)
      .replace('#include <opaque_fragment>', `diffuseColor.a = mix( diffuseColor.a, 1.0, min( 1.0, ${LOOK.glare.toFixed(3)} * dot( reflectedLight.directSpecular, vec3( 0.333 ) ) ) );\n#include <opaque_fragment>`);
  };
}

/**
 * The film (0..1) at `p` on the pane at rest (m from its middle): across the car, and along the glass
 * (see bulge). Fine marks fade out where they'd be smaller than a pixel.
 */
const FILM_DECL = /* glsl */ `
varying float vAlong;
${SWEPT_GLSL}
// What the wipers do here, once paneFilm has worked it out.
vec4 paneSwept0;
vec4 paneSwept1;
float paneFilm( vec2 p, bool wiped ) {
  float pixel = max( length( dFdx( p ) ), length( dFdy( p ) ) );
  float blotch = 0.5 + 0.35 * wearNoise( vec3( p * 3.0, 1.7 ) ) + 0.2 * wearNoise( vec3( p * 9.0, 5.1 ) );
  // Rain has run down it.
  float runs = wearNoise( vec3( p.x * 28.0 + 0.6 * wearNoise( vec3( p * 4.0, 3.3 ) ), p.y * 1.6, 9.2 ) );
  float film = 0.42 * blotch + 0.12 * runs * ( 1.0 - smoothstep( 0.008, 0.02, pixel ) );
  if ( wiped ) {
    vec4 left = paneSwept0 = wiperSwept( p, 0 );
    vec4 right = paneSwept1 = wiperSwept( p, 1 );
    // Fine streaks along the sweep, where the blade misses.
    float along = left.x > right.x ? left.y : right.y + 3.0;
    float streak = wearNoise( vec3( along * 90.0, 0.7 * p ) ) * ( 1.0 - smoothstep( 0.003, 0.008, pixel ) );
    float swept = max( left.x, right.x );
    film = mix( film + 0.12, 0.1 + 0.12 * blotch + 0.045 * streak, swept );
    film += 0.22 * max( left.z * ( 1.0 - right.x ), right.z * ( 1.0 - left.x ) );
  }
  // Dried drops: an uneven ring here and there, one to a cell.
  vec2 cell = p * 26.0;
  vec3 id = vec3( floor( cell ), 4.0 );
  vec2 middle = 0.3 + 0.4 * vec2( wearHash( id ), wearHash( id + 7.0 ) );
  float size = 0.05 + 0.13 * wearHash( id + 13.0 ) + 0.05 * wearNoise( vec3( cell * 2.2, 8.0 ) );
  float drop = exp( - pow( ( length( fract( cell ) - middle ) - size ) / 0.06, 2.0 ) ) * max( 0.0, wearHash( id + 19.0 ) - 0.7 ) / 0.3;
  film += 0.12 * drop * ( 1.0 - smoothstep( 0.002, 0.006, pixel ) );
  return clamp( film, 0.0, 1.0 );
}
`;

/** The snow the wipers leave on a windshield, for the snow's shading (see SNOW_COLOR), which comes after the film's. */
const WIPED_DECL = /* glsl */ `
uniform vec4 uWiper[ 4 ];
#define SNOW_LEFT( snow ) min( 1.0, wiperLeaves( wiperLeaves( snow, paneSwept0, uWiper[ 0 ], uWiper[ 1 ] ), paneSwept1, uWiper[ 2 ], uWiper[ 3 ] ) )
`;
