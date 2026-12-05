import type { Lab65 } from 'culori/fn';
import { ciede2000, labOf } from './carPaint';

/**
 * How many of the names nearest by plain Lab distance get the full CIEDE2000 comparison. Plain
 * distance is far cheaper over the whole list (≈32 000 names) and ranks the near ones almost the
 * same; the closest by CIEDE2000 is practically always among these.
 */
const SHORTLIST = 48;

/**
 * Names for paint colours: the whole of the color-name-list dataset (≈32 000 names, as written
 * there: odd, playful and plain alike), the nearest to a colour by CIEDE2000.
 */
export class PaintNames {
  private readonly names: string[];
  /** Each name's colour in Lab (D65): L, a, b in turn. */
  private readonly lab: Float32Array;

  constructor(entries: readonly { name: string; hex: string }[]) {
    this.names = entries.map((e) => e.name);
    this.lab = new Float32Array(entries.length * 3);
    entries.forEach((e, i) => {
      const { l, a, b } = labOf(e.hex);
      this.lab.set([l, a, b], i * 3);
    });
  }

  /** The name nearest to `hex` that isn't in `taken`. */
  nameOf(hex: string, taken: ReadonlySet<string> = new Set()): string {
    const target = labOf(hex);
    // The nearest few by plain Lab distance (squared), kept sorted.
    const near: { i: number; d: number }[] = [];
    const lab = this.lab;
    for (let i = 0; i < this.names.length; i++) {
      const dl = lab[i * 3] - target.l;
      const da = lab[i * 3 + 1] - target.a;
      const db = lab[i * 3 + 2] - target.b;
      const d = dl * dl + da * da + db * db;
      if (near.length === SHORTLIST && d >= near[SHORTLIST - 1].d) continue;
      if (taken.has(this.names[i])) continue;
      let at = near.length;
      while (at > 0 && near[at - 1].d > d) at--;
      near.splice(at, 0, { i, d });
      if (near.length > SHORTLIST) near.pop();
    }
    let best = near[0].i;
    let bestD = Infinity;
    for (const { i } of near) {
      const named: Lab65 = { mode: 'lab65', l: lab[i * 3], a: lab[i * 3 + 1], b: lab[i * 3 + 2] };
      const d = ciede2000(target, named);
      if (d < bestD) [best, bestD] = [i, d];
    }
    return this.names[best];
  }
}

let loading: Promise<PaintNames> | null = null;

/** The names, loaded once and in the background (the list is large: it comes as its own chunk). */
export function loadPaintNames(): Promise<PaintNames> {
  loading ??= import('color-name-list').then(({ colornames }) => new PaintNames(colornames));
  return loading;
}
