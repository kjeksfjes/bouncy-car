import * as THREE from 'three';
import { GROUND_ORDER } from '../render/groundOrder';
import { planeHeight } from './chunkData';
import type { EnvGrid } from './environment';
import { hash2, makeNoise } from './noise';
import type { ChunkProps } from './props';
import { DECK_ENDS, DECK_HALF } from './road';
import { ROAD, type RoadLine } from './roadLine';
import type { TerrainField } from './terrainField';

/**
 * How the roads look: old, sun-bleached asphalt with ragged edges on a gravel verge, darker where
 * it's been patched, its yellow centre line worn. A strip laid on the drawn ground, `lift` m over
 * it. Feel values.
 */
const LOOK = {
  lift: 0.04,
  /** How far (m) the asphalt's edge and the gravel's wander from ROAD.half and from `gravel` m out, over noise at `ragged` m. */
  gravel: 5,
  edge: 0.45,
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
const COLOURS = {
  asphalt: new THREE.Color('#79746a'),
  asphaltDark: new THREE.Color('#66625b'),
  patch: new THREE.Color('#514e4a'),
  gravel: new THREE.Color('#9a8c74'),
  line: new THREE.Color('#c9a545'),
};

/** A road's colour from afar, where its strip isn't drawn (see farTileData). */
export const ROAD_FAR = COLOURS.asphalt.clone().lerp(COLOURS.gravel, 0.25);

/** The strip's points across the road (m from its middle), −: the ragged edges move the outer two either side. */
const ACROSS = [-LOOK.gravel, -ROAD.half, -3, -2, -1, -LOOK.line, LOOK.line, 1, 2, 3, ROAD.half, LOOK.gravel];

/** The points of the roads' lines are counted this far apart from one road to the next for their looks, so no two are patched and worn alike: more than a road has, and a whole number of dashes. */
const APART = 60_000;

const _colour = new THREE.Color();

/** Draws the roads' asphalt over the loaded chunks' ground (the ground itself is shaped to them: see Road.shape). */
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
  }

  /** The strip over the chunk from (x0, z0), `size` m square, whose drawn ground is `env`'s heights, its cells split by `splits`. */
  populate(x0: number, z0: number, size: number, env: EnvGrid, splits: Uint8Array): ChunkProps {
    // The roads lie more than a chunk apart, so at most one reaches into it.
    const [index] = this.field.roads.reaching(x0, x0 + size, z0, z0 + size);
    const road = index === undefined ? null : this.field.roads.work(index, Infinity);
    if (!road) return { objects: [], dispose: () => {} };
    const L = road.line;
    const own = index * APART;
    const cells = env.n - 1;
    const ground = (x: number, z: number): number => {
      const i = Math.floor((x - x0) / env.step);
      const j = Math.floor((z - z0) / env.step);
      if (i < 0 || j < 0 || i >= cells || j >= cells) return this.drawn(x, z);
      const o = j * env.n + i;
      const h = env.heights;
      return planeHeight(splits[j * cells + i] === 1, h[o], h[o + env.n], h[o + 1], h[o + env.n + 1], (x - x0) / env.step - i, (z - z0) / env.step - j);
    };
    const deck = (x: number, z: number) => road.level(x, z);
    const positions: number[] = [];
    const colours: number[] = [];
    // A piece from each point of the line to the next, in the chunk its middle lies in.
    for (let k = 0; k < L.count - 1; k++) {
      const mx = (L.x[k] + L.x[k + 1]) / 2;
      const mz = (L.z[k] + L.z[k + 1]) / 2;
      if (mx < x0 || mx >= x0 + size || mz < z0 || mz >= z0 + size) continue;
      const bridge = L.bridges.some((b) => k >= b.from - DECK_ENDS && k < b.to + DECK_ENDS);
      // Where the deck begins and ends, the strip still lies on the ground, so its pieces meet there.
      const onDeck = (p: number) => L.bridges.some((b) => p > b.from - DECK_ENDS && p < b.to + DECK_ENDS);
      const near = this.row(L, k, own, onDeck(k) ? deck : ground, onDeck(k));
      const far = this.row(L, k + 1, own, onDeck(k + 1) ? deck : ground, onDeck(k + 1));
      for (let a = 0; a < ACROSS.length - 1; a++) {
        // No gravel beside the asphalt on a bridge.
        if (bridge && (a === 0 || a === ACROSS.length - 2)) continue;
        const [p, q, r, s] = [near[a], near[a + 1], far[a], far[a + 1]];
        // Counter-clockwise seen from above (across runs to the right of the way the line goes).
        this.face(k + own, a, 0, [p, q, r], positions, colours);
        this.face(k + own, a, 1, [q, s, r], positions, colours);
      }
    }
    if (positions.length === 0) return { objects: [], dispose: () => {} };
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.receiveShadow = true;
    mesh.renderOrder = GROUND_ORDER;
    return { objects: [mesh], dispose: () => geometry.dispose() };
  }

  /** The strip's points across the line's point k (its look's: k + own). */
  private row(L: RoadLine, k: number, own: number, ground: (x: number, z: number) => number, bridge: boolean): THREE.Vector3[] {
    return ACROSS.map((across, a) => {
      let out = across;
      if (a < 2 || a >= ACROSS.length - 2) out += LOOK.edge * this.noise(((k + own) * ROAD.spacing) / LOOK.ragged, a * 9.7);
      if (bridge) out = Math.min(DECK_HALF, Math.max(-DECK_HALF, out));
      const x = L.x[k] - L.dz[k] * out;
      const z = L.z[k] + L.dx[k] * out;
      return new THREE.Vector3(x, ground(x, z) + LOOK.lift, z);
    });
  }

  private face(k: number, a: number, half: number, corners: THREE.Vector3[], positions: number[], colours: number[]): void {
    for (const c of corners) positions.push(c.x, c.y, c.z);
    this.shade(k, a, _colour).multiplyScalar(1 + LOOK.jitter * (2 * hash2(k * 2 + half, a, this.field.seed + 452) - 1));
    for (let i = 0; i < 3; i++) colours.push(_colour.r, _colour.g, _colour.b);
  }

  /** The colour of the piece between points k and k + 1 of the line, a'th across. */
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
