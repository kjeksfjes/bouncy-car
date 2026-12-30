import * as THREE from 'three';
import { weldKey } from './solidify';

/**
 * The gap round a panel that opens (hood, trunk lid, doors), `width` m from the body's flat metal to
 * the panel's. As pressed metal is, both edges are rolled over down into it: `body` and `panel` are
 * their sections, in points [share of the way across from the body, m under the surface], each from
 * its own flat metal in. Both end just past the other's inner edge (the metal is 3 cm thick, see
 * solidify), crossing on the way, so the gap is closed from outside and from inside the car.
 * `shade`: how much of the light reaches each point, from all of it at the surface to next to none
 * down between them. `back`: the shade of its underside.
 *
 * From far off, as a pixel comes to cover about as much as the dark middle (`blend`: from and to how
 * many m of it), each side is drawn as one: lit as its rolled edge, `lean` of the way over from the
 * surface's direction toward the gap, so one side can catch the light the other is turned from. How
 * dark it is depends on how it's looked into: `far.straight` of the light seen straight on, down
 * into the dark, toward `far.along` seen from the side, where the other edge's lit metal hides it.
 * `far.closing`: how far to the side that takes (the tangent of the angle where it's e⁻¹ of the way).
 * Feel values: a real gap is ≈5 mm between edges rolled ≈2 mm.
 */
const GAP = {
  width: 0.009,
  body: [[0, 0], [0.15, 0.0008], [0.3, 0.003], [0.42, 0.0075], [1.1, 0.0305]],
  panel: [[1, 0], [0.85, 0.0008], [0.7, 0.003], [0.58, 0.0075], [-0.1, 0.0305]],
  shade: [1, 0.6, 0.15, 0.03, 0.03],
  lean: 0.8,
  far: { straight: 0.4, along: 0.95, closing: 0.5 },
  back: 0.05,
  blend: [0.0007, 0.0022],
} as const;

/** A corner of an opening panel: where it is, which way its surface faces, and into the panel from each gap edge it's on. */
interface Corner {
  at: THREE.Vector3;
  normal: THREE.Vector3;
  into: THREE.Vector3[];
  /** How far it's pulled in from the body. */
  pull: THREE.Vector3;
}

const corner = (triangles: readonly number[], i: number) => new THREE.Vector3(triangles[i], triangles[i + 1], triangles[i + 2]);
const keyAt = (triangles: readonly number[], i: number) => weldKey(triangles[i], triangles[i + 1], triangles[i + 2]);
const edgeKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Calls `each` with the start index of both corners of every triangle edge, and the triangle's. */
function forEdges(triangles: readonly number[], each: (a: number, b: number, t: number) => void): void {
  for (let t = 0; t < triangles.length; t += 9) for (let k = 0; k < 3; k++) each(t + k * 3, t + ((k + 1) % 3) * 3, t);
}

/**
 * Opens a gap (see GAP) between an opening panel and the body round it: pulls the panel's edges in,
 * in place, wherever it shares them with the body (an edge that meets nothing, or glass, stays).
 * Both are outward-wound triangle surfaces as flat position arrays, sharing corners along the
 * cut. Returns the edges rolled down into the gap, the body's and the panel's, in the same format
 * (drawn by withGapShade).
 */
export function cutGap(panel: number[], body: readonly (readonly number[])[]): { body: number[]; panel: number[] } {
  const bodyEdges = new Set<string>();
  for (const triangles of body) forEdges(triangles, (a, b) => bodyEdges.add(edgeKey(keyAt(triangles, a), keyAt(triangles, b))));

  const corners = new Map<string, Corner>();
  const edges = new Map<string, { a: string; b: string; into: THREE.Vector3; count: number }>();
  const ab = new THREE.Vector3();
  forEdges(panel, (i, j, t) => {
    const at = corner(panel, i);
    const face = corner(panel, t + 3).sub(corner(panel, t)).cross(corner(panel, t + 6).sub(corner(panel, t)));
    const a = keyAt(panel, i);
    const b = keyAt(panel, j);
    let c = corners.get(a);
    if (!c) corners.set(a, (c = { at, normal: new THREE.Vector3(), into: [], pull: new THREE.Vector3() }));
    // Area-weighted, as solidify's.
    c.normal.add(face);
    const key = edgeKey(a, b);
    const known = edges.get(key);
    if (known) known.count++;
    else edges.set(key, { a, b, into: face.clone().normalize().cross(ab.subVectors(corner(panel, j), at)).normalize(), count: 1 });
  });
  const cut = [...edges].filter(([key, e]) => e.count === 1 && bodyEdges.has(key)).map(([, e]) => e);
  for (const { a, b, into } of cut) for (const k of [a, b]) corners.get(k)!.into.push(into);
  for (const c of corners.values()) {
    c.normal.normalize();
    if (c.into.length === 0) continue;
    // Clear of both edges at a corner between two; along a straight run they point the same way.
    const [p, q = p] = c.into;
    c.pull.addVectors(p, q).multiplyScalar(GAP.width / (1 + Math.max(p.dot(q), -0.5)));
  }

  const rolled = { body: [] as number[], panel: [] as number[] };
  const across = (c: Corner, [share, down]: readonly [number, number]) => c.at.clone().addScaledVector(c.pull, share).addScaledVector(c.normal, -down);
  for (const { a, b } of cut) {
    for (const side of ['body', 'panel'] as const) {
      // The panel lies on the left of a → b seen from outside: the body's edge runs in toward it, the
      // panel's away from it, so they're taken in opposite directions to both wind outward.
      const [p, q] = side === 'body' ? [corners.get(a)!, corners.get(b)!] : [corners.get(b)!, corners.get(a)!];
      const section = GAP[side];
      for (let k = 0; k < section.length - 1; k++) {
        const [p0, q0, p1, q1] = [across(p, section[k]), across(q, section[k]), across(p, section[k + 1]), across(q, section[k + 1])];
        for (const v of [p0, q0, q1, p0, q1, p1]) rolled[side].push(v.x, v.y, v.z);
      }
    }
  }

  for (let i = 0; i < panel.length; i += 3) {
    const { pull } = corners.get(keyAt(panel, i))!;
    panel[i] += pull.x;
    panel[i + 1] += pull.y;
    panel[i + 2] += pull.z;
  }
  return rolled;
}

/**
 * What cutGap's rolled edges are drawn by (see withGapShade), as geometry attributes: `aGap`, the
 * direction the car's surface faces across the gap and the light reaching the corner (see GAP.shade),
 * and `aGapInto`, the direction along the surface from this side's metal into the gap. `rolled` false
 * is for the other surfaces merged into the same mesh: all zeros.
 */
export function addGapAttributes(geometry: THREE.BufferGeometry, positions: readonly number[], rolled: boolean): void {
  const count = positions.length / 3;
  const gap = new THREE.BufferAttribute(new Float32Array(count * 4), 4);
  const intoGap = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  geometry.setAttribute('aGap', gap);
  geometry.setAttribute('aGapInto', intoGap);
  if (!rolled) return;
  // The corners' points in the section, as cutGap lays each stretch's triangles.
  const pattern = GAP.shade.slice(1).flatMap((_, k) => [k, k, k + 1, k, k + 1, k + 1]);
  const at = (i: number) => new THREE.Vector3().fromArray(positions, i * 3);
  for (let start = 0; start < count; start += pattern.length) {
    // Points 0 to 2 on one side of the stretch: the second step goes as far across as the first, but
    // further down, so what differs between them is straight down.
    const [p0, p1, p2] = [at(start), at(start + 5), at(start + 11)];
    const along = at(start + 1).sub(p0);
    const into = p2.clone().sub(p0);
    const out = p1.multiplyScalar(2).sub(p0).sub(p2).normalize();
    into.addScaledVector(out, -into.dot(out)).addScaledVector(along, -into.dot(along) / along.lengthSq()).normalize();
    pattern.forEach((point, i) => {
      gap.setXYZW(start + i, out.x, out.y, out.z, GAP.shade[point]);
      intoGap.setXYZ(start + i, into.x, into.y, into.z);
    });
  }
}

/**
 * Shades a material by its geometry's addGapAttributes: all the light off it, so what lies on it and
 * what it mirrors too. Close up by the shape itself, from far off as GAP says; the back of it, seen
 * from inside the car, is dark.
 */
export function withGapShade(material: THREE.MeshStandardMaterial): void {
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey.bind(material);
  const f = (x: number) => x.toFixed(4);
  material.customProgramCacheKey = () => `${key()}-gap`;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    const varyings = 'varying float vGapShade;\nvarying vec3 vGapFacing;\nvarying vec3 vGapInto;';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 aGap;\nattribute vec3 aGapInto;\n${varyings}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGapShade = aGap.w;\nvGapFacing = normalMatrix * aGap.xyz;\nvGapInto = normalMatrix * aGapInto;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${varyings}`)
      .replace(
        '#include <normal_fragment_maps>',
        `// Metres a pixel covers here: its angle, the same all over the screen, times the distance.
float gapPixel = vViewPosition.z * abs( dFdy( vViewPosition.y / vViewPosition.z ) );
float gapFar = smoothstep( ${f(GAP.blend[0])}, ${f(GAP.blend[1])}, gapPixel );
vec3 gapFacing = normalize( vGapFacing );
vec3 gapInto = normalize( vGapInto );
normal = normalize( mix( normal, normalize( gapFacing + ${f(GAP.lean)} * gapInto ), gapFar ) );
// How far to the side it's looked into: the tangent of the angle across it.
float gapSide = abs( dot( vViewPosition, gapInto ) ) / max( dot( vViewPosition, gapFacing ), 1e-4 );
float gapLight = mix( ${f(GAP.far.straight)}, ${f(GAP.far.along)}, exp( - ${f(GAP.far.closing)} / max( gapSide, 1e-3 ) ) );
#include <normal_fragment_maps>`,
      )
      .replace(
        '#include <opaque_fragment>',
        `outgoingLight *= gl_FrontFacing ? mix( vGapShade, gapLight, gapFar ) : ${f(GAP.back)};
#include <opaque_fragment>`,
      );
  };
}
