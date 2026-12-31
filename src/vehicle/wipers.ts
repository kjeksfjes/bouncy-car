import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * The windshield's two wipers, after shop photos of the 1970–74 Challenger and Barracuda's: an arm of a
 * folded cover and a flat bar, and a 16-inch blade; the driver's has a second bar that turns the blade
 * as it goes, so it ends up along the pillar. (On the real car they rest hidden under the hood's
 * rear edge; this hood ends at the glass, so they rest on its foot.) They stand still, at the bottom of
 * their sweep. The marks they leave on the glass (see paneShine) come from the same numbers.
 *
 * On the glass, points are [x, up along it from its middle] (m) and angles go from the car's right
 * toward up. The lengths are the photos', against the blade's 16 inches; where they stand and how far they turn is by eye.
 */
export interface Wiper {
  /** Where it turns, just below the glass's foot. */
  pivot: readonly [x: number, up: number];
  /** From there to the blade's middle. */
  arm: number;
  blade: number;
  /** Which way the arm points at rest and at the end of its sweep. */
  sweep: readonly [rest: number, end: number];
  /** How far the blade has turned back against the arm at the end (evenly on the way there). */
  turn: number;
}

export const WIPERS: readonly Wiper[] = [
  { pivot: [-0.5, -0.319], arm: 0.39, blade: 0.406, sweep: [0.09, 2.04], turn: 0.62 },
  { pivot: [0.14, -0.319], arm: 0.39, blade: 0.406, sweep: [0.09, 1.85], turn: 0 },
];

type Point = readonly [x: number, up: number, off: number];

/** Finds points on the undamaged windshield (`glass`: its triangles, car-local): `off` it at [x, up] (see Wiper), and the way it faces. */
function onGlass(glass: readonly number[]): { at: (p: Point) => THREE.Vector3; out: THREE.Vector3 } {
  const box = new THREE.Box3().setFromArray(glass as number[]);
  const middle = box.getCenter(new THREE.Vector3()).setX(0);
  const triangles: THREE.Triangle[] = [];
  const out = new THREE.Vector3();
  for (let i = 0; i < glass.length; i += 9) {
    const t = new THREE.Triangle(...[0, 3, 6].map((k) => new THREE.Vector3().fromArray(glass, i + k)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]);
    const n = t.getNormal(new THREE.Vector3());
    // Its outer face: turned up and forward.
    if (n.y < 0.3 || n.z > -0.3) continue;
    triangles.push(t);
    out.addScaledVector(n, t.getArea());
  }
  out.setX(0).normalize();
  // Up along it: square to the way it faces, across the car.
  const along = new THREE.Vector3(0, -out.z, out.y);
  const plane = new THREE.Plane();
  const near = new THREE.Vector3();
  const p = new THREE.Vector3();
  /** How far out the glass is there; past its edges, as if its nearest triangle went on. */
  const height = (x: number, up: number): number => {
    p.copy(middle).addScaledVector(along, up).setX(x);
    let best = Infinity;
    let off = 0;
    for (const t of triangles) {
      const h = -t.getPlane(plane).distanceToPoint(p) / plane.normal.dot(out);
      near.copy(p).addScaledVector(out, h);
      const away = t.closestPointToPoint(near, new THREE.Vector3()).distanceTo(near);
      if (away < best) [best, off] = [away, h];
    }
    return off;
  };
  return {
    out,
    at: ([x, up, off]) => middle.clone().addScaledVector(along, up).addScaledVector(out, height(x, up) + off).setX(x),
  };
}

/** One wiper at rest: its `metal` and its rubber (car-local). */
export function wiperParts(glass: readonly number[], wiper: Wiper): { metal: THREE.BufferGeometry; rubber: THREE.BufferGeometry } {
  const { at, out } = onGlass(glass);
  const { pivot, arm, blade, sweep: [rest], turn } = wiper;
  const [c, s] = [Math.cos(rest), Math.sin(rest)];
  /** `along` the arm from its pivot, `beside` it (up the glass), `off` the glass. */
  const on = (along: number, beside: number, off: number) => at([pivot[0] + along * c - beside * s, pivot[1] + along * s + beside * c, off]);
  const metal: THREE.BufferGeometry[] = [];
  const rubber: THREE.BufferGeometry[] = [];
  /** A bar through points [along, beside, off, width, height], its sides upright off the glass. */
  const bar = (into: THREE.BufferGeometry[], points: readonly (readonly [number, number, number, number, number])[]) => {
    const middles = points.map(([a, b, o]) => on(a, b, o));
    const rings = points.map(([, , , width, height], i) => {
      const way = middles[Math.min(i + 1, points.length - 1)].clone().sub(middles[Math.max(i - 1, 0)]).normalize();
      const side = new THREE.Vector3().crossVectors(out, way).normalize().multiplyScalar(width / 2);
      const up = out.clone().multiplyScalar(height / 2);
      return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => middles[i].clone().addScaledVector(side, u).addScaledVector(up, v));
    });
    const flat: number[] = [];
    const quad = (p: THREE.Vector3, q: THREE.Vector3, r: THREE.Vector3, t: THREE.Vector3) => {
      for (const v of [p, q, r, p, r, t]) flat.push(v.x, v.y, v.z);
    };
    for (let i = 0; i + 1 < rings.length; i++) {
      for (let k = 0; k < 4; k++) quad(rings[i][k], rings[i][(k + 1) % 4], rings[i + 1][(k + 1) % 4], rings[i + 1][k]);
    }
    const [first, last] = [rings[0], rings[rings.length - 1]];
    quad(first[3], first[2], first[1], first[0]);
    quad(last[0], last[1], last[2], last[3]);
    into.push(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(flat, 3)));
  };
  /** A round post standing off the glass. */
  const post = (along: number, beside: number, from: number, to: number, radius: number) => {
    const foot = on(along, beside, from);
    metal.push(plain(new THREE.CylinderGeometry(radius * 0.85, radius, to - from, 10)
      .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), out))
      .translate(foot.x, foot.y, foot.z).translate(out.x * (to - from) / 2, out.y * (to - from) / 2, out.z * (to - from) / 2)));
  };

  // The arm: a domed head on its spindle, the folded cover narrowing outward, the flat bar, and the pin the blade hangs on.
  post(0, 0, -0.03, 0.026, 0.009);
  bar(metal, [[-0.012, 0, 0.022, 0.012, 0.008], [0, 0, 0.026, 0.021, 0.014], [0.03, 0, 0.03, 0.021, 0.014], [0.045, 0, 0.031, 0.02, 0.013]]);
  bar(metal, [[0.04, 0, 0.033, 0.023, 0.013], [0.19, 0, 0.035, 0.013, 0.009]]);
  bar(metal, [[0.18, 0, 0.034, 0.008, 0.004], [0.35, 0, 0.034, 0.008, 0.004], [arm - 0.012, 0, 0.029, 0.008, 0.004], [arm, 0, 0.028, 0.01, 0.006]]);
  // The second bar, from its own spindle beside the first to a bracket at the blade.
  if (turn > 0) {
    post(-0.045, 0.004, -0.03, 0.026, 0.007);
    bar(metal, [[-0.05, 0.004, 0.028, 0.01, 0.005], [-0.02, 0.018, 0.029, 0.007, 0.004], [0.05, 0.02, 0.029, 0.007, 0.004], [arm - 0.03, 0.02, 0.029, 0.007, 0.004]]);
    bar(metal, [[arm - 0.034, 0.024, 0.031, 0.012, 0.004], [arm + 0.002, -0.002, 0.031, 0.012, 0.004]]);
  }
  // The blade: a bowed bar over it, a claw under each end holding the rubber, and the rubber on the glass.
  const half = blade / 2;
  const steps = (from: number, to: number, n: number) => Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n);
  bar(metal, steps(-half * 0.96, half * 0.96, 6).map((a) => [arm + a, 0, 0.023 - 0.009 * (a / half) ** 2, 0.008 - 0.003 * Math.abs(a / half), 0.004] as const));
  for (const end of [-1, 1]) {
    bar(metal, steps(0.4, 0.78, 3).map((a) => [arm + end * half * a, 0, 0.0125 + 0.004 * (1 - ((a - 0.6) / 0.2) ** 2), 0.006, 0.003] as const));
  }
  bar(rubber, steps(-half, half, 8).map((a) => [arm + a, 0, 0.0045, 0.0055, 0.009] as const));
  return { metal: merged(metal), rubber: merged(rubber) };
}

/** Without an index or anything but positions, as the parts merged with it. */
function plain(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  return new THREE.BufferGeometry().setAttribute('position', flat.getAttribute('position'));
}

function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const geometry = mergeGeometries(parts);
  if (!geometry) throw new Error('Wiper parts failed to merge');
  return geometry;
}

const f = (n: number) => n.toFixed(4);

/**
 * GLSL: `wiperSwept(p, i)`, what wiper `i` does at `p` on the glass: whether its blade passes there
 * (0..1), where along the blade (m from its middle), and how near the edge of what it wipes, where it
 * leaves its dirt (0..1).
 */
export const SWEPT_GLSL = /* glsl */ `
// How far p is ahead of the blade with the arm turned to a.
float wiperAhead( vec2 q, float a, vec4 sweep, float arm, out float along ) {
  float b = a - sweep.z * ( a - sweep.x ) / ( sweep.y - sweep.x );
  vec2 d = q - arm * vec2( cos( a ), sin( a ) );
  vec2 way = vec2( cos( b ), sin( b ) );
  along = dot( d, way );
  return way.x * d.y - way.y * d.x;
}
vec3 wiperSwept( vec2 p, int i ) {
  vec2 q = p - ( i == 0 ? ${WIPERS.map((w) => `vec2( ${f(w.pivot[0])}, ${f(w.pivot[1])} )`).join(' : ')} );
  // Rest, end, the blade's turn; its half length.
  vec4 sweep = i == 0 ? ${WIPERS.map((w) => `vec4( ${f(w.sweep[0])}, ${f(w.sweep[1])}, ${f(w.turn)}, ${f(w.blade / 2)} )`).join(' : ')};
  float arm = i == 0 ? ${WIPERS.map((w) => f(w.arm)).join(' : ')};
  float along;
  float first = wiperAhead( q, sweep.x, sweep, arm, along );
  float last = wiperAhead( q, sweep.y, sweep, arm, along );
  float atEnd = abs( along ) < sweep.w ? exp( - pow( last / 0.006, 2.0 ) ) : 0.0;
  // Where in its sweep the blade is over p.
  float lo = sweep.x;
  float hi = sweep.y;
  for ( int k = 0; k < 9; k ++ ) {
    float mid = 0.5 * ( lo + hi );
    if ( wiperAhead( q, mid, sweep, arm, along ) > 0.0 ) lo = mid; else hi = mid;
  }
  float over = sweep.w - abs( along );
  float between = smoothstep( -0.004, 0.004, first ) * smoothstep( -0.004, 0.004, - last );
  return vec3( between * smoothstep( -0.004, 0.004, over ), along, max( atEnd, between * exp( - pow( over / 0.007, 2.0 ) ) * step( 0.0, along ) ) );
}
`;
