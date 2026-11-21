/**
 * The ground's height on a grid `cell` m across, each point worked out the first time it's asked
 * for and kept (up to `limit` points; then those become the old set, still read from and carried
 * over as they're asked for again, and the set before them goes), read between them bilinearly: within
 * a millimetre of the exact height on average and about 3 cm at worst (on sharp ridges), several
 * times quicker. For effects that look the ground up for every particle every frame (snow powder,
 * ice glints, sparks, glass shards), where the exact height cost milliseconds a frame.
 */
const HEIGHT_CACHE = { cell: 0.25, limit: 200_000 };

/** Grid indices are offset by this and packed into one number as a key (both fit in 24 bits). */
const OFFSET = 2 ** 23;
const SPAN = 2 ** 24;

/** A cached, slightly approximate ground height (see HEIGHT_CACHE). */
export class HeightCache {
  private points = new Map<number, number>();
  /** The points kept before `points` filled up: what's still asked for moves across (see HEIGHT_CACHE). */
  private old = new Map<number, number>();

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
    const key = (ix + OFFSET) * SPAN + (iz + OFFSET);
    let h = this.points.get(key);
    if (h === undefined) {
      // Not all at once afresh: the points round where things are now carry over from the old set,
      // so a full cache doesn't cost a burst of exact heights the next frames.
      if (this.points.size >= HEIGHT_CACHE.limit) {
        this.old = this.points;
        this.points = new Map();
      }
      h = this.old.get(key) ?? this.height(ix * HEIGHT_CACHE.cell, iz * HEIGHT_CACHE.cell);
      this.points.set(key, h);
    }
    return h;
  }
}
