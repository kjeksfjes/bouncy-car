/**
 * The ground's height on a grid `cell` m across, each point worked out the first time it's asked
 * for and kept, read between them bilinearly: within a millimetre of the exact height on average
 * and about 3 cm at worst (on sharp ridges), several times quicker. For effects that look the
 * ground up for every particle every frame (sand, grains, snow powder, ice glints, sparks, glass
 * shards), where the exact height cost milliseconds a frame.
 *
 * Kept in a flat table of 2^`bits` slots, each point in the slot its grid position hashes to; a
 * point landing on a taken slot replaces what was there (so the points round where things are now
 * stay, and old ones go one by one, never all at once). Not a Map: its lookups, with keys this big,
 * cost more than the rest of a particle's step.
 */
const HEIGHT_CACHE = { cell: 0.25, bits: 19 };

const SLOTS = 1 << HEIGHT_CACHE.bits;
const MASK = SLOTS - 1;
/** Marks an empty slot (no grid index gets this far out). */
const EMPTY = 0x7fffffff;

/** A cached, slightly approximate ground height (see HEIGHT_CACHE). */
export class HeightCache {
  private readonly keyX = new Int32Array(SLOTS).fill(EMPTY);
  private readonly keyZ = new Int32Array(SLOTS);
  private readonly heights = new Float64Array(SLOTS);

  /** @param height the exact ground height at (x, z) */
  constructor(private readonly height: (x: number, z: number) => number) {}

  at(x: number, z: number): number {
    const cell = HEIGHT_CACHE.cell;
    const gx = x / cell;
    const gz = z / cell;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const near = this.point(ix, iz) * (1 - fx) + this.point(ix + 1, iz) * fx;
    const far = this.point(ix, iz + 1) * (1 - fx) + this.point(ix + 1, iz + 1) * fx;
    return near * (1 - fz) + far * fz;
  }

  private point(ix: number, iz: number): number {
    const slot = (Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663)) & MASK;
    if (this.keyX[slot] === ix && this.keyZ[slot] === iz) return this.heights[slot];
    const h = this.height(ix * HEIGHT_CACHE.cell, iz * HEIGHT_CACHE.cell);
    this.keyX[slot] = ix;
    this.keyZ[slot] = iz;
    this.heights[slot] = h;
    return h;
  }
}
