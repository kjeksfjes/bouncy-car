import * as THREE from 'three';
import { fogStorm } from './fogFade';
import { BILLOWS, BILLOWS_GLSL } from './stormBillows';
import { stormFront } from './stormFront';

/**
 * The front of a sandstorm (see Sandstorm): a towering wall of churning dust across the storm's
 * way, stretching off out of sight to both sides. Nearly straight (part of a great circle `bow` m
 * in radius, barely bowed), reaching `reach` m along it either way, its nearest point toward the
 * camera at the distance the storm gives it. Its flanks run off toward the horizon, lower as they
 * go (perspective does that), and into the distance haze: toward the scene's haze colour, up to
 * `hazeMax` of the way, from `hazeFar[0]` m from the camera to `hazeFar[1]`. Wherever it's seen
 * edge-on (far along its flanks, or close by) it thins out (fully seen facing the eye more than
 * `edgeOn[1]`, the cosine; gone by `edgeOn[0]`), so it never ends at an edge. (The camera sees out
 * to Stage's far plane, past its flanks' far end.) Its shader: billows rolling up its face (see
 * BILLOWS), a ragged, soft top `top` m over the camera
 * (± `ragged`), darker and browner low down (`low`), paler up where the light catches it (`high`),
 * solid below its top: nothing behind it shows through. Its foot sits `below` m under the camera, deeper than the ground can
 * fall away (downhill from high up, the land at its distance lies far below), so the ground in
 * front hides it and there's never a gap under it. Out of
 * the scene's haze (it would turn the wall toward the sky's own colour above the horizon, a faint
 * grey): the air ahead of a storm front is clear, and the storm clears the haze as it comes (see
 * DUST.clearAhead), so the dunes before it keep their colours against its solid brown. It fades
 * out as it reaches the camera, where the storm's own haze takes over. Feel values.
 */
const WALL = {
  bow: 20000,
  reach: 12000,
  hazeFar: [600, 5000] as const,
  hazeMax: 0.85,
  edgeOn: [0.03, 0.25] as const,
  top: 480,
  ragged: 160,
  below: 3000,
  low: new THREE.Color('#5e4130'),
  high: new THREE.Color('#c99c6c'),
  opacity: 1,
  /** Faded out nearer the camera than this (m): the haze does the rest. */
  near: 60,
  /**
   * Its foot blends into the ground over the `foot` m above it (the ground's height sampled at
   * `samples` points along the front each frame, closer together near its middle, where it's near
   * the camera: by the square of the share of `reach`): toward the very colour the ground at the front
   * takes (see stormFront), in the scene's haze as the ground there is, so at the seam they're
   * one; above it the wall keeps its own colours, out of the haze.
   */
  foot: 60,
  samples: 64,
  /**
   * The foot meets the ground only near the camera (m: full to the first, none past the second),
   * where the seam shows; further off the haze it takes turns pale (toward the sky, near its far
   * end), and over a high dune the foot would rise as a pale column.
   */
  footReach: [300, 550] as const,
};

/** The ground under the foot is sampled this far (m) past where the foot stops meeting it (see WALL.footReach). */
const FOOT_MARGIN = 300;

const WALL_BOW = WALL.bow.toFixed(1);
/** How much of the circle it takes (rad). */
const ARC = (2 * WALL.reach) / WALL.bow;

const VERTEX = /* glsl */ `
  varying vec2 vWall;
  varying vec2 vWorld;
  #include <fog_pars_vertex>
  void main() {
    // Metres along the front (from its middle, nearest the camera) and up from the camera's height.
    vWall = vec2( atan( position.x, -position.z ) * ${WALL_BOW}, position.y );
    vec4 world = modelMatrix * vec4( position, 1.0 );
    vWorld = world.xz;
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const f = (n: number) => n.toFixed(4);

const FRAGMENT = /* glsl */ `
  uniform float time;
  uniform float opacity;
  uniform float along;
  uniform vec3 low;
  uniform vec3 high;
  varying vec2 vWall;
  varying vec2 vWorld;
  uniform vec2 centre;
  uniform float ground[${WALL.samples}];
  uniform vec3 footColor;
  #include <fog_pars_fragment>
  // The ground's height under the front at x m along it (from its middle), relative to the camera
  // (sampled by the square of the share of its reach: see StormWall.update).
  float groundAt( float x ) {
    float u = sign( x ) * sqrt( min( abs( x ) / ${f(WALL.reach)}, 1.0 ) );
    float t = ( u * 0.5 + 0.5 ) * ${f(WALL.samples - 1)};
    int i = int( floor( t ) );
    int j = min( i + 1, ${WALL.samples - 1} );
    return mix( ground[i], ground[j], fract( t ) );
  }
  ${BILLOWS_GLSL}
  void main() {
    // Along the wall in the world (the arc turns with the camera), so the billows stay put on it.
    vec2 w = vec2( vWall.x + along, vWall.y );
    float billows = stormBillows( w, time );
    // The ragged top, and the face thinning toward it.
    float height = vWall.y;
    // Worked out only where it can show: further down the face is solid whatever the top does.
    float top = ${f(WALL.top)};
    if ( height > ${f(WALL.top - WALL.ragged - 200)} ) top += ${f(WALL.ragged)} * ( stormFbm( vec2( w.x / 500.0, time * ${f(BILLOWS.churn * 0.5)} ) ) - 0.5 ) * 2.0;
    float a = ( 1.0 - smoothstep( top - 140.0 * billows - 40.0, top, height ) ) * opacity;
    // Seen edge-on (its normal is out from the circle's middle), it thins out: never an edge. Its
    // back (far along a flank, where the circle turns away and doubles back behind its front) isn't
    // drawn at all: it isn't in the depth buffer, so it would show over the front.
    float dist = distance( vWorld, cameraPosition.xz );
    float facing = dot( normalize( vWorld - centre ), ( cameraPosition.xz - vWorld ) / max( dist, 1.0 ) );
    a *= smoothstep( ${f(WALL.edgeOn[0])}, ${f(WALL.edgeOn[1])}, facing );
    if ( a < 0.003 ) discard;
    // Darker and browner low down and in the billows' folds, paler up where the light catches it.
    float up = clamp( height / ${f(WALL.top)}, 0.0, 1.0 );
    vec3 colour = mix( low, high, clamp( 0.25 + 0.6 * up + 0.5 * ( billows - 0.5 ), 0.0, 1.0 ) );
    // Its foot: the ground's colour at the front, in the haze as the ground there is; only where
    // there's land drawn to meet it (out where there's none, it would rise into the haze's pale).
    float foot = ( 1.0 - smoothstep( 0.0, ${f(WALL.foot)}, height - groundAt( vWall.x ) ) ) * ( 1.0 - smoothstep( ${f(WALL.footReach[0])}, ${f(WALL.footReach[1])}, dist ) );
    colour = mix( colour, footColor, foot );
    gl_FragColor = vec4( colour, a );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // Far along its flanks, into the distance haze (as the scene's fog mixes, in output colour).
    #ifdef USE_FOG
    gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, ${f(WALL.hazeMax)} * smoothstep( ${f(WALL.hazeFar[0])}, ${f(WALL.hazeFar[1])}, dist ) );
    #endif
    // Only where there's a foot: the haze's own work (the storm's billows among it) is dear.
    if ( foot > 0.001 ) {
      vec3 clear = gl_FragColor.rgb;
      #include <fog_fragment>
      gl_FragColor.rgb = mix( clear, gl_FragColor.rgb, foot );
    }
  }
`;

/** A sandstorm's wall of dust (see WALL), placed each frame. */
export class StormWall {
  private readonly mesh: THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>;
  private time = 0;
  /** The ground's height along the front's foot (see WALL.foot), relative to the camera. */
  private readonly ground = new Array<number>(WALL.samples).fill(-WALL.below);

  /** @param heightAt the ground's height at (x, z) */
  constructor(
    scene: THREE.Scene,
    private readonly heightAt: (x: number, z: number) => number,
  ) {
    const W = WALL;
    // Part of a great circle round the origin, its middle toward −z (the camera's side), from
    // `below` under the camera's height to its highest billows (`top` + `ragged`) over it.
    const high = W.top + W.ragged;
    const geometry = new THREE.CylinderGeometry(W.bow, W.bow, high + W.below, 256, 1, true, Math.PI - ARC / 2, ARC);
    geometry.translate(0, (high + W.below) / 2 - W.below, 0);
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          time: { value: 0 },
          opacity: { value: 0 },
          along: { value: 0 },
          low: { value: W.low },
          high: { value: W.high },
          centre: { value: new THREE.Vector2() },
        },
      ]),
      fog: true,
      // Its outside only: the camera is always outside its circle (its middle is further off than
      // its radius), and a see-through double-sided material would be drawn twice.
      side: THREE.FrontSide,
      transparent: true,
      depthWrite: false,
    });
    // Shared, not copied (merge clones values): the ground along the foot, filled each frame, and
    // the ground's colour at the front (see stormFront).
    material.uniforms.ground = { value: this.ground };
    material.uniforms.footColor = stormFront.color;
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    // The ground at its foot blends into this (see stormFront): the wall's foot colour, as its
    // shader mixes it low down.
    stormFront.color.value.copy(W.low).lerp(W.high, 0.25);
    // The haze in front of it takes on its colours (see fogStorm).
    fogStorm.radius.value = W.bow;
    fogStorm.top.value = W.top;
    fogStorm.low.value.copy(W.low);
    fogStorm.high.value.copy(W.high);
    fogStorm.edgeOn.value.set(W.edgeOn[0], W.edgeOn[1]);
    fogStorm.hazeFar.value.set(W.hazeFar[0], W.hazeFar[1]);
    fogStorm.hazeMax.value = W.hazeMax;
    // With the other see-through things, before the cars' dust and the falling snow or grit.
    this.mesh.renderOrder = 0.5;
    scene.add(this.mesh);
  }

  /**
   * @param dt game time (s)
   * @param eye the camera's position
   * @param from the way the storm comes from (horizontal, unit): the wall stands that way from the camera
   * @param distance how far off the wall is (m), or null with none
   * @param fade how much of it shows (0..1: forming on the horizon, clearing as it goes)
   */
  update(dt: number, eye: THREE.Vector3, from: THREE.Vector3, distance: number | null, fade: number): void {
    this.time += dt;
    const W = WALL;
    const show = distance === null ? 0 : fade * THREE.MathUtils.smoothstep(distance, W.near * 0.3, W.near);
    this.mesh.visible = show > 0.002;
    stormFront.strength.value = this.mesh.visible ? show : 0;
    fogStorm.amount.value = this.mesh.visible ? show : 0;
    if (!this.mesh.visible || distance === null) return;
    const u = this.mesh.material.uniforms;
    u.time.value = this.time;
    fogStorm.time.value = this.time;
    u.opacity.value = W.opacity * show;
    // The circle's middle beyond the front, so its nearest point is `distance` from the camera.
    this.mesh.position.copy(eye).addScaledVector(from, distance + W.bow);
    stormFront.centre.value.set(this.mesh.position.x, this.mesh.position.z);
    stormFront.radius.value = W.bow;
    u.centre.value.copy(stormFront.centre.value);
    fogStorm.centre.value.copy(stormFront.centre.value);
    // The ground along its foot: points round the circle, its middle toward the camera (−from),
    // the angle growing toward the camera's right along it (from.z, −from.x); closer together
    // near the middle (by the square of the share of its reach), where it's near the camera.
    // Only where the foot meets the ground at all (within footReach, and a margin so the samples
    // round its edge are real): the exact height is dear, and further off it's left deep down.
    const c = this.mesh.position;
    const reach = W.footReach[1] + FOOT_MARGIN;
    for (let i = 0; i < W.samples; i++) {
      const share = (i / (W.samples - 1)) * 2 - 1;
      const angle = (Math.sign(share) * share * share * W.reach) / W.bow;
      const s = Math.sin(angle) * W.bow;
      const k = Math.cos(angle) * W.bow;
      const x = c.x + s * from.z - k * from.x;
      const z = c.z - s * from.x - k * from.z;
      const near = Math.hypot(x - eye.x, z - eye.z) < reach;
      this.ground[i] = near ? this.heightAt(x, z) - eye.y : -W.below;
    }
    const heading = Math.atan2(from.x, from.z);
    this.mesh.rotation.set(0, heading, 0);
    fogStorm.turn.value.set(Math.cos(heading), Math.sin(heading));
    // Where the camera is along the wall (m), so the billows stay put as the arc follows it.
    u.along.value = eye.x * from.z - eye.z * from.x;
    fogStorm.along.value = u.along.value;
  }
}
