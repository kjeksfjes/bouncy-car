import * as THREE from 'three';
import type { CarModel } from './carModel';

/**
 * Headlight beams in a sandstorm's dust: a soft, see-through cone from each headlamp, aimed ahead
 * and tipped `tilt` rad down, `length` m long, `start` m wide at the lamp (its lens) and `radius` m
 * at its far end, lit by the dust it passes through: brightest looking across its middle, fading
 * along it and in over its first `fadeIn` of its length (no bright point at the lamp). It fades
 * out from `ground[1]` m down to `ground[0]` m above the ground under it (see fitBeamGround), before
 * it runs into the sand, which would cut it off in a hard line. Seen
 * from in front, looking into the lamps, it fades out between `endOn` (cos of the angle off its
 * axis), as does what's within `near` m of the camera (and, into the haze, what's from `far[0]` to
 * `far[1]` m off): from there it would fill the view as a flat
 * wash, where a real one shows mostly as the lamps' glare. From behind, looking along it through
 * the most lit dust, it shows at least `behindLight` as bright as from the side, rising between
 * `behind` (cos of the angle off its axis, looking forward): there its sides are seen edge-on and
 * the look across its middle alone would all but lose it; fading out toward its outline (where
 * its surface turns edge-on, the cos of the angle to the view under `rim`), so its edges stay soft. They
 * show as far as `strength` (Game sets it from the dust in the air: there's none to catch them
 * otherwise), `brightness` at full. A material each (for its own ground), one shader. Feel values.
 */
const BEAM = { length: 11, start: 0.1, radius: 1.5, fadeIn: 0.15, ground: [0.05, 0.6], behind: [0.2, 0.9], behindLight: 0.8, rim: 0.4, tilt: 0.05, brightness: 0.09, colour: '#ffe3bd', endOn: [0.6, 0.92], near: [1, 4], far: [12, 55] };

export const headBeamStrength = { value: 0 };

/** A beam's width at the lamp and at its end, and its length (m): for what else it lights (see Snowfall.lightBeams). */
export const HEAD_BEAM_SHAPE = new THREE.Vector3(BEAM.start, BEAM.radius, BEAM.length);
/** The way a beam points, lamp-local (the car's): ahead, tipped down by BEAM.tilt. */
export const HEAD_BEAM_DIR = new THREE.Vector3(0, -Math.sin(BEAM.tilt), -Math.cos(BEAM.tilt));

const geometry = new THREE.CylinderGeometry(BEAM.start, BEAM.radius, BEAM.length, 32, 1, true)
  // Its narrow end at the lamp, opening along −Z (the car's forward), tipped down a little.
  .translate(0, -BEAM.length / 2, 0)
  .rotateX(Math.PI / 2)
  .rotateX(-BEAM.tilt);

const beamColour = { value: new THREE.Color(BEAM.colour) };

/** A beam's material: the shared look, and its own ground (a plane, world: normal and offset; far below until fitted). */
const beamMaterial = () =>
  new THREE.ShaderMaterial({
  uniforms: { strength: headBeamStrength, colour: beamColour, ground: { value: new THREE.Vector4(0, 1, 0, 1e4) } },
  vertexShader: /* glsl */ `
    uniform vec4 ground;
    varying float vAlong;
    varying vec3 vNormal;
    varying vec3 vView;
    varying vec3 vAxis;
    varying float vAbove;
    void main() {
      vAbove = dot(ground.xyz, (modelMatrix * vec4(position, 1.0)).xyz) + ground.w;
      // Its axis in view space (the cone opens along −Z, tipped down: see geometry).
      vAxis = normalize((modelViewMatrix * vec4(0.0, -sin(${BEAM.tilt.toFixed(3)}), -cos(${BEAM.tilt.toFixed(3)}), 0.0)).xyz);
      vAlong = length(position) / ${BEAM.length.toFixed(2)};
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vView = -mv.xyz;
      vNormal = normalMatrix * normal;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: /* glsl */ `
    uniform float strength;
    uniform vec3 colour;
    varying float vAlong;
    varying vec3 vNormal;
    varying vec3 vView;
    varying vec3 vAxis;
    varying float vAbove;
    void main() {
      vec3 view = normalize(vView);
      float endOn = 1.0 - smoothstep(${BEAM.endOn[0].toFixed(3)}, ${BEAM.endOn[1].toFixed(3)}, dot(view, normalize(vAxis)));
      float behind = smoothstep(${BEAM.behind[0].toFixed(2)}, ${BEAM.behind[1].toFixed(2)}, -dot(view, normalize(vAxis)));
      float near = smoothstep(${BEAM.near[0].toFixed(2)}, ${BEAM.near[1].toFixed(2)}, length(vView)) * (1.0 - smoothstep(${BEAM.far[0].toFixed(1)}, ${BEAM.far[1].toFixed(1)}, length(vView)));
      // Looking across the cone's middle, the eye passes through the most lit dust; at its edges, little.
      float facing = abs(dot(normalize(vNormal), view));
      float across = max(pow(facing, 3.0), ${BEAM.behindLight.toFixed(2)} * behind * smoothstep(0.0, ${BEAM.rim.toFixed(2)}, facing));
      float along = pow(1.0 - clamp(vAlong, 0.0, 1.0), 1.6) * smoothstep(0.0, ${BEAM.fadeIn.toFixed(3)}, vAlong);
      gl_FragColor = vec4(colour * strength * ${BEAM.brightness.toFixed(3)} * across * along * endOn * near * smoothstep(${BEAM.ground[0].toFixed(2)}, ${BEAM.ground[1].toFixed(2)}, vAbove), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
});

/**
 * Where the ground lies under `beam` (one from addHeadBeams), for it to fade out above (see BEAM's
 * ground): a plane through the ground's height at three points under it, `FIT.near` m on along
 * it and `FIT.far` m on, `FIT.side` m either side, so it follows a rise or a dip ahead. Call each
 * frame it shows, after the car has moved.
 */
const FIT = { near: 3, far: 8, side: 1.2 };
const _from = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _side = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _n = new THREE.Vector3();
export function fitBeamGround(beam: THREE.Mesh, height: (x: number, z: number) => number): void {
  beam.getWorldPosition(_from);
  _dir.copy(HEAD_BEAM_DIR).applyQuaternion(beam.getWorldQuaternion(_q));
  _side.set(-_dir.z, 0, _dir.x).normalize();
  const at = (out: THREE.Vector3, along: number, across: number) => {
    out.copy(_from).addScaledVector(_dir, along).addScaledVector(_side, across);
    out.y = height(out.x, out.z);
    return out;
  };
  at(_a, FIT.near, 0);
  at(_b, FIT.far, FIT.side);
  at(_c, FIT.far, -FIT.side);
  _n.subVectors(_b, _a).cross(_c.sub(_a)).normalize();
  if (_n.y < 0) _n.negate();
  const ground = (beam.material as THREE.ShaderMaterial).uniforms.ground.value as THREE.Vector4;
  ground.set(_n.x, _n.y, _n.z, -_n.dot(_a));
}

/**
 * The glare of a headlamp seen from in front, through the dust: a soft disc of light round it,
 * turned to the camera, growing from `size[0]` to `size[1]` m across and brightening to
 * `brightness` (over 1: its middle burns white) the more squarely the lamp faces the camera (the
 * cos of the angle off its axis, to the power `focus`), as the beam (headBeamStrength). Drawn
 * `toward` m nearer the camera than the lamp, so the car's own nose doesn't cut it, and over
 * everything (the ground in front would cut its lower half off in a hard line): it shows through a
 * dune that hides the lamp too, though from in front of a car that rarely does. Into the haze it
 * fades out from `far[0]` to `far[1]` m off. Feel values.
 */
const GLARE = { size: [0.3, 1.6], brightness: 0.9, focus: 4, toward: 0.4, far: [15, 70], colour: '#fff0d8' };

const glareGeometry = new THREE.PlaneGeometry(1, 1);
const glareColour = { value: new THREE.Color(GLARE.colour) };

/**
 * A car's glares' material: the shared look, and how much of its lamps the camera sees (`seen`,
 * 0..1, set by Game: drawn over everything, a glare would otherwise shine through a car or dune
 * between).
 */
const glareMaterial = (seen: { value: number }) =>
  new THREE.ShaderMaterial({
  uniforms: { strength: headBeamStrength, colour: glareColour, seen },
  vertexShader: /* glsl */ `
    varying vec2 vAt;
    varying float vFacing;
    void main() {
      vec4 centre = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
      vec3 toCamera = normalize(-centre.xyz);
      vec3 axis = normalize((modelViewMatrix * vec4(0.0, 0.0, -1.0, 0.0)).xyz);
      vFacing = pow(max(dot(axis, toCamera), 0.0), ${GLARE.focus.toFixed(1)}) * (1.0 - smoothstep(${GLARE.far[0].toFixed(1)}, ${GLARE.far[1].toFixed(1)}, length(centre.xyz)));
      float size = mix(${GLARE.size[0].toFixed(2)}, ${GLARE.size[1].toFixed(2)}, vFacing);
      vAt = position.xy * 2.0;
      centre.xyz += toCamera * ${GLARE.toward.toFixed(2)};
      centre.xy += position.xy * size;
      gl_Position = projectionMatrix * centre;
    }`,
  fragmentShader: /* glsl */ `
    uniform float strength;
    uniform float seen;
    uniform vec3 colour;
    varying vec2 vAt;
    varying float vFacing;
    void main() {
      float r = length(vAt);
      // A bright core in a wide, soft falloff.
      float glow = exp(-r * r * 14.0) + 0.3 * exp(-r * r * 4.0);
      glow *= 1.0 - smoothstep(0.85, 1.0, r);
      gl_FragColor = vec4(colour * strength * seen * vFacing * ${GLARE.brightness.toFixed(2)} * glow, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  depthTest: false,
});

/**
 * The beams draw late: after the ground (see GROUND_ORDER in render/groundOrder), whose see-through sand tracks would
 * otherwise paint over the light in dark patches where they lie under it, and after the smoke,
 * dust and lightning fire (renderOrder up to 11.8), which, behind a beam (it doesn't hide what's
 * behind it), would otherwise blot it out however far off they are. Puffs in front of a beam now
 * get its light added too, as if lit by it. Before the grit nearest the camera (12).
 */
const LIGHT_ORDER = 11.9;

/**
 * The glares draw last of all (after the falling grit, renderOrder 10–12, and the dust and smoke
 * puffs, ≈ 11–11.8): those are hidden behind the car, so drawn over a glare they'd dim it only round
 * the car, cutting the car's outline into it. A glare is light scattered in the eye and the near dust:
 * nothing in the air dims it.
 */
const GLARE_ORDER = 50;

/**
 * Gives each of the car's headlamps a glare (see GLARE), and each side's lamps one beam between
 * them (see BEAM: a beam per lamp, side by side, shows double), on their glows: so they show only
 * while their lamp shines (switched on, whole and in its socket, see Car.syncVisual). A side's beam
 * rides on its first lamp, and goes out with it. Returns the beams, and how much of its lamps the
 * camera sees for the glares (see glareMaterial), with the material to dispose of with the car.
 */
export function addHeadBeams(model: CarModel): { beams: THREE.Mesh[]; glareSeen: { value: number }; glareMaterial: THREE.Material } {
  const beams: THREE.Mesh[] = [];
  const glareSeen = { value: 1 };
  const glares = glareMaterial(glareSeen);
  const sides = new Map<number, THREE.Object3D[]>();
  for (const { glow, brake } of model.lampGlows) {
    if (brake) continue;
    const glare = new THREE.Mesh(glareGeometry, glares);
    glare.raycast = () => {};
    // Turned to the camera in its shader: its own bounds say nothing of where it's drawn.
    glare.frustumCulled = false;
    glare.renderOrder = GLARE_ORDER;
    glow.add(glare);
    const side = Math.sign(glow.position.x);
    sides.set(side, [...(sides.get(side) ?? []), glow]);
  }
  for (const glows of sides.values()) {
    const middle = new THREE.Vector3();
    for (const glow of glows) middle.add(glow.position);
    middle.divideScalar(glows.length);
    const beam = new THREE.Mesh(geometry, beamMaterial());
    beam.raycast = () => {};
    beam.renderOrder = LIGHT_ORDER;
    beam.position.copy(middle).sub(glows[0].position);
    glows[0].add(beam);
    beams.push(beam);
  }
  return { beams, glareSeen, glareMaterial: glares };
}
