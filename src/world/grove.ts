import { TREE_CELL, type Species, type TreeLayout } from './trees';

/**
 * A grove for trying the trees out (dev: ?grove): just down the mountain from the start, a row of
 * each species across the slope, `ahead` m apart from the first, each from the youngest size to
 * the oldest (`sizes`, left to right), a cell (TREE_CELL) apart; and no other tree within `margin`
 * cells of them: young ones (see isYoung), ones giving way harder and harder (see BendingTrees),
 * and ones that never do.
 */
const GROVE = {
  ahead: [20, 40, 60],
  species: ['spruce', 'pine', 'broadleaf'] as Species[],
  sizes: [0.45, 0.55, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 1, 1.45],
  margin: 3,
};

/** Plants the grove (see GROVE) for a start at (x, z), going down the mountain toward −z. */
export function plantGrove(trees: TreeLayout, x: number, z: number): void {
  const n = GROVE.sizes.length;
  const firstCellX = Math.floor(x / TREE_CELL) - Math.floor(n / 2);
  const rowCells = GROVE.ahead.map((a) => Math.floor((z - a) / TREE_CELL));
  const nearCell = Math.max(...rowCells) + GROVE.margin;
  const farCell = Math.min(...rowCells) - GROVE.margin;
  // Cleared first, then planted.
  for (let cz = farCell; cz <= nearCell; cz++) {
    for (let cx = firstCellX - GROVE.margin; cx < firstCellX + n + GROVE.margin; cx++) trees.plant((cx + 0.5) * TREE_CELL, (cz + 0.5) * TREE_CELL, null);
  }
  rowCells.forEach((cz, row) => {
    GROVE.sizes.forEach((scale, k) => trees.plant((firstCellX + k + 0.5) * TREE_CELL, (cz + 0.5) * TREE_CELL, GROVE.species[row], scale));
  });
}
