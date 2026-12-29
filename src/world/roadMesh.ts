import * as THREE from 'three';
import { GROUND_ORDER } from '../render/groundOrder';
import { addSandRipples } from '../render/sandRipples';
import { planeHeight } from './chunkData';
import type { EnvGrid } from './environment';
import { hash2, makeNoise } from './noise';
import type { ChunkProps } from './props';
import { DECK_ENDS, DECK_HALF, type Road } from './road';
import { ROAD, type RoadLine } from './roadLine';
import type { TerrainField } from './terrainField';

/**
 * How the roads look: old, sun-bleached asphalt with ragged edges on a gravel verge, darker where
 * it's been patched, its yellow centre line worn. In the desert it's packed sand instead (see TRACK).
 * A strip laid on the drawn ground, `lift` m over it. Feel values.
 */
const LOOK = {
  lift: 0.04,
  /** The asphalt's edge and the gravel's wander (see ROAD.edge) over noise at `ragged` m. */
  ragged: 5,
  /** The centre line: half its width (m), painted `dash[0]` points of the line out of every `dash[1]` (see ROAD.spacing); this share of the dashes is worn away. */
  line: 0.08,
  dash: [2, 6] as const,
  worn: 0.3,
  /** Repairs: `patch` points long and half the road wide, one stretch in so many by `patchChance`. */
  patch: 5,
  patchChance: 0.12,
  /** Shades drift between the two asphalt tones over `tone` m; each face ± `jitter`. */
  tone: 30,
  jitter: 0.05,
};
/** The gravel along the asphalt's edges. */
export const GRAVEL = new THREE.Color('#9a8c74');
const COLOURS = {
  asphalt: new THREE.Color('#79746a'),
  asphaltDark: new THREE.Color('#66625b'),
  patch: new THREE.Color('#514e4a'),
  gravel: GRAVEL,
  line: new THREE.Color('#c9a545'),
};

/** The asphalt's colour from afar, where the strip isn't drawn. */
const ASPHALT_FAR = COLOURS.asphalt.clone().lerp(COLOURS.gravel, 0.25);

/**
 * The desert road: the sand's own colour there gone over toward `packed` by `share`: most in the two
 * wheel tracks either side of its middle (`ruts`: from .. to m out), where it's darkest, less between
 * and outside them, hardly at all on the loose sand pushed up along its edges. Feel values.
 */
const TRACK = {
  packed: new THREE.Color('#a87b52'),
  ruts: [1, 3] as const,
  share: { rut: 0.75, between: 0.5, side: 0.45, edge: 0.15 },
};

/** A road's colour from afar at (x, z), where its strip isn't drawn (see farTileData). */
export function roadFar(field: TerrainField, x: number, z: number, out: THREE.Color): THREE.Color {
  return field.roads.madeOf(x, z) === 'asphalt' ? out.copy(ASPHALT_FAR) : field.biome.sandColour(x, z, out).lerp(TRACK.packed, (TRACK.share.rut + TRACK.share.between) / 2);
}

/** How far the desert road's sand has gone over toward TRACK.packed, `off` m from its middle. */
function packedShare(off: number): number {
  const T = TRACK;
  return off > ROAD.half ? T.share.edge : off > T.ruts[1] ? T.share.side : off > T.ruts[0] ? T.share.rut : T.share.between;
}

/**
 * The colour of a road's strip at (x, z), into `out`, for what's laid on it (tyre marks): its
 * asphalt's middle tone, without the patches and the line, its gravel or its packed sand. Null off
 * the strip.
 */
export function roadColour(field: TerrainField, x: number, z: number, out: THREE.Color): THREE.Color | null {
  const off = field.roads.distance(x, z);
  if (off > ROAD.gravel) return null;
  if (field.roads.madeOf(x, z) === 'sand') return field.biome.sandColour(x, z, out).lerp(TRACK.packed, packedShare(off));
  return off > ROAD.half ? out.copy(COLOURS.gravel) : out.copy(COLOURS.asphalt).lerp(COLOURS.asphaltDark, 0.5);
}

/** The strip's points across the road (m from its middle), −: the ragged edges move the outer two either side. */
const ACROSS = [-ROAD.gravel, -ROAD.half, -3, -2, -1, -LOOK.line, LOOK.line, 1, 2, 3, ROAD.half, ROAD.gravel];

/** The points of the roads' lines are counted this far apart from one road to the next, and from one part of it to the next, for their looks, so no two are patched and worn alike: a whole number of dashes. */
const APART = { road: 60_000, part: 12_000 };

const _colour = new THREE.Color();

/** The strip over a chunk, as it's laid: loose triangles, each corner's position, colour and whether it's sand. */
interface Strip {
  positions: number[];
  colours: number[];
  sand: number[];
}

/** Draws the roads' asphalt and packed sand over the loaded chunks' ground (the ground itself is shaped to them: see Road.shape). */
export class RoadStrips {
  private readonly material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.95,
    // Over the ground it lies on, also far off, where `lift` is too little to tell them apart.
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  private readonly noise;

  /** @param drawn the drawn ground's height at (x, z) (see meshHeight), for the few points just outside a chunk */
  constructor(
    private readonly field: TerrainField,
    private readonly drawn: (x: number, z: number) => number,
  ) {
    this.noise = makeNoise(field.seed + 451);
    // The desert's weather goes over it as over the ground: a storm's dust, dark front and blowing sand.
    addSandRipples(this.material);
  }

  /** How far (m) the strip lies over the ground at (x, z); 0 off the roads. */
  lift(x: number, z: number): number {
    return this.field.roads.distance(x, z) < ROAD.gravel - ROAD.edge ? LOOK.lift : 0;
  }

  /** The strip over the chunk from (x0, z0), `size` m square, whose drawn ground is `env`'s heights, its cells split by `splits`. */
  populate(x0: number, z0: number, size: number, env: EnvGrid, splits: Uint8Array): ChunkProps {
    const cells = env.n - 1;
    const ground = (x: number, z: number): number => {
      const i = Math.floor((x - x0) / env.step);
      const j = Math.floor((z - z0) / env.step);
      if (i < 0 || j < 0 || i >= cells || j >= cells) return this.drawn(x, z);
      const o = j * env.n + i;
      const h = env.heights;
      return planeHeight(splits[j * cells + i] === 1, h[o], h[o + env.n], h[o + 1], h[o + env.n + 1], (x - x0) / env.step - i, (z - z0) / env.step - j);
    };
    const strip: Strip = { positions: [], colours: [], sand: [] };
    for (const id of this.field.roads.reaching(x0, x0 + size, z0, z0 + size)) this.lay(this.field.roads.work(id, Infinity)!, x0, z0, size, ground, strip);
    if (strip.positions.length === 0) return { objects: [], dispose: () => {} };
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(strip.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(strip.colours, 3));
    geometry.setAttribute('sand', new THREE.Float32BufferAttribute(strip.sand, 1));
    // Packed too hard for the wind to ripple, and never under snow.
    geometry.setAttribute('ripple', new THREE.BufferAttribute(new Float32Array(strip.sand.length), 1));
    geometry.setAttribute('sastrugi', new THREE.BufferAttribute(new Float32Array(strip.sand.length), 1));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.receiveShadow = true;
    mesh.renderOrder = GROUND_ORDER;
    return { objects: [mesh], dispose: () => geometry.dispose() };
  }

  /** Lays the pieces of `road` that lie in the chunk from (x0, z0), `size` m square, on its drawn `ground`. */
  private lay(road: Road, x0: number, z0: number, size: number, ground: (x: number, z: number) => number, strip: Strip): void {
    const L = road.line;
    const own = road.index * APART.road + road.part * APART.part;
    const deck = (x: number, z: number) => road.level(x, z);
    // A piece from each point of the line to the next, in the chunk its middle lies in.
    for (let k = L.from; k < L.to; k++) {
      const mx = (L.x[k] + L.x[k + 1]) / 2;
      const mz = (L.z[k] + L.z[k + 1]) / 2;
      if (mx < x0 || mx >= x0 + size || mz < z0 || mz >= z0 + size) continue;
      const bridge = L.bridges.some((b) => k >= b.from - DECK_ENDS && k < b.to + DECK_ENDS);
      // Where the deck begins and ends, the strip still lies on the ground, so its pieces meet there.
      const onDeck = (p: number) => L.bridges.some((b) => p > b.from - DECK_ENDS && p < b.to + DECK_ENDS);
      const near = this.row(L, k, onDeck(k) ? deck : ground, onDeck(k));
      const far = this.row(L, k + 1, onDeck(k + 1) ? deck : ground, onDeck(k + 1));
      for (let a = 0; a < ACROSS.length - 1; a++) {
        // No gravel beside the asphalt on a bridge.
        if (bridge && (a === 0 || a === ACROSS.length - 2)) continue;
        const [p, q, r, s] = [near[a], near[a + 1], far[a], far[a + 1]];
        // Counter-clockwise seen from above (across runs to the right of the way the line goes).
        this.face(k + own, a, 0, [p, q, r], strip);
        this.face(k + own, a, 1, [q, s, r], strip);
      }
    }
  }

  /** The strip's points across the line's point k. */
  private row(L: RoadLine, k: number, ground: (x: number, z: number) => number, bridge: boolean): THREE.Vector3[] {
    return ACROSS.map((across, a) => {
      let out = across;
      if (a < 2 || a >= ACROSS.length - 2) out += ROAD.edge * this.noise(L.x[k] / LOOK.ragged + a * 9.7, L.z[k] / LOOK.ragged);
      if (bridge) out = Math.min(DECK_HALF, Math.max(-DECK_HALF, out));
      const x = L.x[k] - L.dz[k] * out;
      const z = L.z[k] + L.dx[k] * out;
      return new THREE.Vector3(x, ground(x, z) + LOOK.lift, z);
    });
  }

  private face(k: number, a: number, half: number, corners: THREE.Vector3[], strip: Strip): void {
    for (const c of corners) strip.positions.push(c.x, c.y, c.z);
    const x = (corners[0].x + corners[1].x + corners[2].x) / 3;
    const z = (corners[0].z + corners[1].z + corners[2].z) / 3;
    const sand = this.field.roads.madeOf(x, z) === 'sand';
    (sand ? this.shadeSand(x, z, a, _colour) : this.shade(k, a, _colour)).multiplyScalar(1 + LOOK.jitter * (2 * hash2(k * 2 + half, a, this.field.seed + 452) - 1));
    for (let i = 0; i < 3; i++) {
      strip.colours.push(_colour.r, _colour.g, _colour.b);
      strip.sand.push(sand ? 1 : 0);
    }
  }

  /** The desert road's colour at (x, z), in the a'th piece across (see TRACK). */
  private shadeSand(x: number, z: number, a: number, out: THREE.Color): THREE.Color {
    return this.field.biome.sandColour(x, z, out).lerp(TRACK.packed, packedShare(Math.abs(ACROSS[a] + ACROSS[a + 1]) / 2));
  }

  /** The asphalt's colour between points k and k + 1 of the line, a'th across. */
  private shade(k: number, a: number, out: THREE.Color): THREE.Color {
    const seed = this.field.seed;
    if (a === 0 || a === ACROSS.length - 2) return out.copy(COLOURS.gravel);
    const [on, every] = LOOK.dash;
    if (ACROSS[a] === -LOOK.line && k % every < on && hash2(Math.floor(k / every), 1, seed + 453) >= LOOK.worn) return out.copy(COLOURS.line);
    const side = a < ACROSS.length / 2 - 1 ? 0 : 1;
    if (hash2(Math.floor(k / LOOK.patch), side, seed + 454) < LOOK.patchChance) return out.copy(COLOURS.patch);
    const tone = 0.5 + 0.5 * this.noise((k * ROAD.spacing) / LOOK.tone, 40 + a * 0.3);
    return out.copy(COLOURS.asphalt).lerp(COLOURS.asphaltDark, tone);
  }
}
