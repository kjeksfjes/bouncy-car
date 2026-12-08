import * as THREE from 'three';

/**
 * A smashed lens (see CarLights.smash), drawn on the lens itself: a hole knocked through it where
 * it was hit, its rim jagged in straight-edged corners (as glass breaks: `corners` of them round
 * the hole, each `rim` × the hole's size out, min..max), showing the lamp's inside (see INSIDE:
 * no dust on it, that's behind the glass); the glass left round it as glossy as `glassRough`
 * (per kind), its broken edge catching the light, cracks running out from the hole (`cracks` of them, reaching `reach` × the
 * hole's size, min..max) and a ring crack round it at `ring` × its rim. Each lens its own: where it
 * was hit (within `impact` of its middle, × its half sizes) and how big the hole is (`hole` × the
 * root of its half sizes' product, min..max, per kind: a headlight keeps more of its glass),
 * stored on its own copy of its geometry, so one shared material per kind draws them all (and
 * keeps its dust: see withFixtureDust). Feel values.
 */
const BREAK = {
  corners: 6,
  rim: [0.35, 1.5] as const,
  glassRough: { head: 0.2, dark: 0.45 },
  cracks: 6,
  reach: [1.5, 4] as const,
  ring: 1.7,
  impact: 0.5,
  hole: { head: [0.45, 0.8] as const, dark: [0.6, 1.1] as const },
  /** Line width of the cracks and the bright broken edge (m; at least a pixel). */
  line: 0.0015,
  /** How much brighter the broken edge and cracks are than the glass (per kind). */
  glint: { head: 0.6, dark: 0.6 },
};

/**
 * What shows through the hole: the lamp's reflector bowl (`head` a headlight's; `dark` the tail-
 * and marker lights', behind their coloured glass): a silver mirror (`colour`, as metal as
 * `metal`, blurred by `rough`), curved round the hole as a bowl, its face turned in by up to `bowl`
 * (rad-ish) at the rim, so its lower half faces up and shows the sky as a real one does, rather
 * than all of it mirroring the ground in front; in a thin shadow just inside the broken edge (down
 * to `lip[2]` of its colour, from `lip[0]` to `lip[1]` of the way out to the rim), where the glass
 * and rim shade it. A tail- or marker light's inside is no mirror but a matte, light grey plastic
 * box (`dark`, flat).
 */
const INSIDE = {
  head: { colour: new THREE.Color('#e6eaee'), metal: 0.9, rough: 0.18, bowl: 1.4, lip: [0.82, 0.97, 0.3] as const },
  dark: { colour: new THREE.Color('#aaa7a1'), metal: 0.05, rough: 0.75, bowl: 0, lip: [0.78, 0.97, 0.35] as const },
};

const f = (n: number) => n.toFixed(4);
const UP = new THREE.Vector3(0, 1, 0);
const _p = new THREE.Vector3();
const between = ([lo, hi]: readonly [number, number]) => lo + Math.random() * (hi - lo);

/**
 * Breaks `lens` (a fixture's lens, its geometry posed in the fixture's car-local orientation by its
 * own matrix), facing `normal` (car-local), a headlight's with `head`: gives it its own copy of
 * its geometry, carrying where the break is across its face (see BREAK). With `seeThrough` the hole
 * is cut out of it rather than drawn (there's a real inside behind it: see LightFixtureDef.inside),
 * marked by the hole's size stored negative.
 */
export function breakLens(lens: THREE.Mesh, normal: THREE.Vector3, head: boolean, seeThrough = false): void {
  const B = BREAK;
  const geometry = lens.geometry.clone();
  lens.geometry = geometry;
  lens.updateMatrix();
  // Across the lens's face: u level, v up it.
  const n = normal.clone().normalize();
  const u = new THREE.Vector3().crossVectors(UP, n);
  if (u.lengthSq() < 1e-6) u.set(1, 0, 0);
  u.normalize();
  const v = new THREE.Vector3().crossVectors(n, u).normalize();
  const pos = geometry.getAttribute('position');
  const us = new Float32Array(pos.count);
  const vs = new Float32Array(pos.count);
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    _p.fromBufferAttribute(pos, i).applyMatrix4(lens.matrix);
    us[i] = _p.dot(u);
    vs[i] = _p.dot(v);
    u0 = Math.min(u0, us[i]);
    u1 = Math.max(u1, us[i]);
    v0 = Math.min(v0, vs[i]);
    v1 = Math.max(v1, vs[i]);
  }
  const halfU = (u1 - u0) / 2;
  const halfV = (v1 - v0) / 2;
  const hitU = (u0 + u1) / 2 + (Math.random() * 2 - 1) * B.impact * halfU;
  const hitV = (v0 + v1) / 2 + (Math.random() * 2 - 1) * B.impact * halfV;
  const hole = Math.sqrt(halfU * halfV) * between(B.hole[head ? 'head' : 'dark']);
  const seed = Math.random() * 100;
  const broken = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) broken.set([us[i] - hitU, vs[i] - hitV, seeThrough ? -hole : hole, seed], i * 4);
  geometry.setAttribute('aBreak', new THREE.BufferAttribute(broken, 4));
}

/**
 * Small stand-ins drawn with each smashed-lens material (`materials`), for compiling their shaders
 * at load (see Stage.warmUp): a lens is only smashed in a crash, and compiling then stalls it.
 * They take their shadows from `lens`, a lens of the car (a shader differs with them).
 */
export function smashedLensWarmUp(materials: THREE.Material[], lens: THREE.Object3D): THREE.Mesh[] {
  const geometry = new THREE.PlaneGeometry(0.01, 0.01);
  geometry.setAttribute('aBreak', new THREE.BufferAttribute(new Float32Array(geometry.getAttribute('position').count * 4), 4));
  return materials.map((material) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = lens.castShadow;
    mesh.receiveShadow = lens.receiveShadow;
    return mesh;
  });
}

/**
 * Makes a smashed lens's material draw its break (see BREAK, breakLens), on top of what its shader
 * already does (its dust); `head` for a headlight's (its reflector shows through).
 */
export function withBreak(material: THREE.MeshStandardMaterial, head: boolean): void {
  const B = BREAK;
  const kind = head ? 'head' : 'dark';
  const inside = INSIDE[kind];
  const glint = B.glint[kind];
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey.bind(material);
  material.customProgramCacheKey = () => `${key()}-broken-${head ? 'head' : 'dark'}`;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 aBreak;\nvarying vec4 vBreak;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvBreak = aBreak;`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec4 vBreak;
float brokenHash( float n ) { return fract( sin( n ) * 43758.5453 ); }
// At a spot on the lens (its offset from the hit, m; the hole's size; a seed): 1 in the hole, 0 in
// the glass left; how much a crack or the broken edge catches the light there; how far out to the
// rim it is (0 at the hit, 1 at the rim).
vec3 brokenAt( vec4 b ) {
  b.z = abs( b.z );
  vec2 d = b.xy;
  float r = length( d );
  float a = atan( d.y, d.x );
  float seed = b.w;
  float aa = max( fwidth( r ), 1e-4 );
  // The rim: straight-edged corners round the hole, each its own way out.
  float sector = a / 6.28318 * ${f(B.corners)} + brokenHash( seed ) * ${f(B.corners)};
  float k = floor( sector );
  float r0 = b.z * mix( ${f(B.rim[0])}, ${f(B.rim[1])}, brokenHash( seed * 7.13 + mod( k, ${f(B.corners)} ) ) );
  float r1 = b.z * mix( ${f(B.rim[0])}, ${f(B.rim[1])}, brokenHash( seed * 7.13 + mod( k + 1.0, ${f(B.corners)} ) ) );
  float rim = mix( r0, r1, fract( sector ) );
  float hole = 1.0 - smoothstep( rim - aa, rim + aa, r );
  float line = ${f(B.line)} + aa;
  float edge = ( 1.0 - hole ) * ( 1.0 - smoothstep( rim + aa, rim + aa + line, r ) );
  // Cracks out from the hole, fading out further off, and a ring crack round it.
  float crack = 0.0;
  for ( int i = 0; i < ${B.cracks}; i++ ) {
    float c = brokenHash( seed * 3.7 + float( i ) * 1.93 ) * 6.28318;
    float reach = b.z * mix( ${f(B.reach[0])}, ${f(B.reach[1])}, brokenHash( seed + float( i ) * 5.1 ) );
    float runs = step( 0.0, cos( a - c ) ) * ( 1.0 - smoothstep( 0.6 * reach, reach, r ) );
    crack = max( crack, runs * ( 1.0 - smoothstep( 0.0, line, abs( sin( a - c ) ) * r ) ) );
  }
  crack = max( crack, 0.7 * ( 1.0 - smoothstep( 0.0, line, abs( r - rim * ${f(B.ring)} ) ) ) );
  return vec3( hole, max( edge, crack ) * ( 1.0 - hole ), r / rim );
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec3 broken = brokenAt( vBreak );
// Cut out where there's a real inside behind it (see breakLens).
if ( vBreak.z < 0.0 && broken.x > 0.5 ) discard;
diffuseColor.a = mix( diffuseColor.a, 1.0, broken.x );`,
      )
      // The glass's gloss before the dust's own (it follows the roughness chunk), so dust dulls it.
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = ${f(B.glassRough[kind])};`,
      )
      // After the dust: the broken edge and cracks bright, and the hole the lamp's inside, clean.
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * ${f(1 + glint * 2)} + ${f(glint * 0.2)}, broken.y );
float brokenLip = mix( 1.0, ${f(inside.lip[2])}, smoothstep( ${f(inside.lip[0])}, ${f(inside.lip[1])}, broken.z ) );
vec3 brokenInside = vec3( ${f(inside.colour.r)}, ${f(inside.colour.g)}, ${f(inside.colour.b)} ) * brokenLip;
float brokenRough = ${f(inside.rough)};
diffuseColor.rgb = mix( diffuseColor.rgb, brokenInside, broken.x );
roughnessFactor = mix( roughnessFactor, brokenRough, broken.x );
metalnessFactor = mix( metalnessFactor, ${f(inside.metal)}, broken.x );`,
      );
    // The bowl's face, turned in toward the hole's middle (in the lens's own frame across it, from
    // how the break's offsets change across the screen).
    if (inside.bowl > 0) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if ( broken.x > 0.001 ) {
  vec3 q0 = dFdx( - vViewPosition );
  vec3 q1 = dFdy( - vViewPosition );
  vec2 st0 = dFdx( vBreak.xy );
  vec2 st1 = dFdy( vBreak.xy );
  float det = st0.x * st1.y - st1.x * st0.y;
  if ( abs( det ) > 1e-12 ) {
    vec3 across = normalize( ( q0 * st1.y - q1 * st0.y ) / det );
    vec3 up = normalize( ( q1 * st0.x - q0 * st1.x ) / det );
    vec2 inward = - vBreak.xy / max( vBreak.z * ${f(BREAK.rim[1])}, 1e-4 );
    normal = normalize( mix( normal, normalize( normal + ( across * inward.x + up * inward.y ) * ${f(inside.bowl)} ), broken.x ) );
  }
}`);
  };
}
