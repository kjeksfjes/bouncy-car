import * as THREE from 'three';

/**
 * What turns on the engine: the crankshaft's pulleys, the fan, the alternator, the power steering
 * pump and the belts between them. It's one piece of the car (`engine-moving`), turned in the vertex
 * shader about each part's own shaft, so the crush, dents and dust treat it as they do the rest.
 */

/**
 * The turning as it's drawn. At its real speed the fan passes several blades per frame, which looks
 * like it stands still or turns backwards, so the crankshaft's speed is squeezed: true when it barely
 * turns, and never past `most` turns per second (the fan, geared up 1.35, then stays under half a
 * blade per frame at 60 fps). A faint disc over the blades shows the rest of the speed: none at
 * `blur.from` rpm, `blur.most` opaque from `blur.to`. Under `stopped` rpm it stands still. By eye.
 */
const TURNING = {
  most: 4,
  stopped: 40,
  blur: { from: 300, to: 4500, most: 0.4 },
  /** The angle starts over after this many turns, to keep its precision in the shader. */
  wrap: 1000,
};
/** The maker's print on a belt: how many along it, how much of the way each one covers, its colour, and how strong it is. By eye. */
const PRINT = { count: 3, share: 0.35, colour: '#b9b7ab', strength: 0.45 };

/** Makes `geo` turn about the shaft at (x, y), `ratio` times as fast as the crankshaft. */
export function turnAbout(geo: THREE.BufferGeometry, x: number, y: number, ratio: number): void {
  const at = geo.getAttribute('position');
  const turn = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) turn.set([at.getX(i) - x, at.getY(i) - y, ratio], i * 3);
  geo.setAttribute('aTurn', new THREE.BufferAttribute(turn, 3));
  geo.setAttribute('aBelt', new THREE.BufferAttribute(new Float32Array(at.count * 2), 2));
}

/**
 * A belt `width` wide about z 0 between two loops of matching points (`outer` and `inner`, counter-
 * clockwise seen from +Z), its print running along it as the crankshaft's pulley (`radius`) drives it.
 */
export function runningBelt(outer: THREE.Vector2[], inner: THREE.Vector2[], width: number, radius: number): THREE.BufferGeometry {
  const n = outer.length;
  const far = [0];
  for (let i = 0; i < n; i++) far.push(far[i] + outer[i].distanceTo(outer[(i + 1) % n]));
  const spacing = far[n] / PRINT.count;
  const positions: number[] = [];
  const belt: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const corner = (loop: THREE.Vector2[], end: 0 | 1, z: number) => ({ p: loop[end ? j : i], z, along: far[i + end] / spacing });
    const quad = (...[a, b, c, d]: ReturnType<typeof corner>[]) => {
      for (const { p, z, along } of [a, b, c, a, c, d]) {
        positions.push(p.x, p.y, z);
        belt.push(along, radius / spacing);
      }
    };
    const [front, back] = [-width / 2, width / 2];
    quad(corner(outer, 0, front), corner(outer, 1, front), corner(outer, 1, back), corner(outer, 0, back));
    quad(corner(inner, 0, back), corner(inner, 1, back), corner(inner, 1, front), corner(inner, 0, front));
    quad(corner(outer, 0, front), corner(inner, 0, front), corner(inner, 1, front), corner(outer, 1, front));
    quad(corner(outer, 1, back), corner(inner, 1, back), corner(inner, 0, back), corner(outer, 0, back));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  // Unused, but merging needs all parts alike.
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  geo.computeVertexNormals();
  geo.setAttribute('aTurn', new THREE.BufferAttribute(new Float32Array(positions.length), 3));
  geo.setAttribute('aBelt', new THREE.Float32BufferAttribute(belt, 2));
  return geo;
}

/** One car's engine turning. Takes over its two materials: the turning parts' own (`solid`) and the fan's disc of blur. */
export class EngineMotion {
  private readonly turned = { value: 0 };

  constructor(
    readonly solid: THREE.MeshStandardMaterial,
    readonly blur: THREE.MeshStandardMaterial,
  ) {
    const before = solid.onBeforeCompile;
    const key = solid.customProgramCacheKey.bind(solid);
    const print = new THREE.Color(PRINT.colour);
    const f = (x: number) => x.toFixed(4);
    solid.customProgramCacheKey = () => `${key()}-engineTurn`;
    solid.onBeforeCompile = (shader, renderer) => {
      before.call(solid, shader, renderer);
      shader.uniforms.engineTurn = this.turned;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aTurn;\nattribute vec2 aBelt;\nuniform float engineTurn;\nvarying vec2 vBelt;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
float turnAngle = engineTurn * aTurn.z;
transformed.xy += mat2( cos( turnAngle ), sin( turnAngle ), - sin( turnAngle ), cos( turnAngle ) ) * aTurn.xy - aTurn.xy;
vBelt = vec2( aBelt.x - engineTurn * aBelt.y, aBelt.y );`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vBelt;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
if ( vBelt.y > 0.0 && fract( vBelt.x ) < ${f(PRINT.share)} ) diffuseColor.rgb = mix( diffuseColor.rgb, vec3( ${f(print.r)}, ${f(print.g)}, ${f(print.b)} ), ${f(PRINT.strength)} );`,
        );
    };
  }

  /** One frame (`dt` s of game time) at `rpm`. Seen from the front it turns clockwise, as V8s do. */
  update(dt: number, rpm: number): void {
    const T = TURNING;
    const real = rpm < T.stopped ? 0 : rpm / 60;
    const drawn = (T.most * real) / (T.most + real);
    this.turned.value = (this.turned.value + drawn * dt * 2 * Math.PI) % (T.wrap * 2 * Math.PI);
    this.blur.opacity = T.blur.most * THREE.MathUtils.clamp((rpm - T.blur.from) / (T.blur.to - T.blur.from), 0, 1);
    this.blur.visible = this.blur.opacity > 0;
  }

  dispose(): void {
    this.solid.dispose();
    this.blur.dispose();
  }
}
