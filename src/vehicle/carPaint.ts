import {
  converter,
  differenceCiede2000,
  formatHex,
  inGamut,
  modeLab65,
  modeLrgb,
  modeOklab,
  modeOklch,
  modeRgb,
  modeXyz65,
  useMode,
  type Lab65,
} from 'culori/fn';

// Only the colour spaces used here (culori/fn registers none by itself, so the rest stay out of the bundle).
useMode(modeRgb);
useMode(modeLrgb);
useMode(modeOklab);
useMode(modeOklch);
useMode(modeXyz65);
useMode(modeLab65);

/** An OKLCH range: lightness 0..1, chroma, hue in degrees (may run past 360 to wrap round red). */
interface Family {
  weight: number;
  l: readonly [number, number];
  c: readonly [number, number];
  h: readonly [number, number];
}

/**
 * Procedural paint for the AI cars: a colour family drawn by `weight` (relative), then a colour in
 * OKLCH inside its ranges (lightness `l`, chroma `c`, hue `h`). Feel values.
 *
 * - Neutrals are a quarter of the weight (greys, whites and blacks: some with a faint warm or
 *   cool tint), fewer than on real roads, as white cars vanish in the snow and grey ones in a
 *   sandstorm. Whites stop short of snow-white (`l` at most 0.93).
 * - Chroma leans towards the moderate (`chromaLean`: a draw u in 0..1 is taken to that power, so
 *   above 1 the lower end of `c` is likelier) without ruling out vivid paint.
 * - Brown and beige are warm hues at low chroma, from dark to light.
 * - A colour sRGB can't show is drawn again rather than clipped, so the families keep their shape.
 * - A car's paint is at least `distinct` apart (CIEDE2000) from every other AI car's on the road,
 *   and `fromPlayer` apart from the player's. The player's mustard sits between yellow and orange,
 *   so raising `fromPlayer` takes those out fast (at 25 yellow is gone and orange nearly so, at 15
 *   about a third of yellows and three quarters of oranges remain).
 * - At most one dark car on the road (OKLCH lightness under `dark`: near-black, navy, deep green,
 *   plum…). In the game dark paint sits in shade and under dust, and its hue is mostly lost, so
 *   two dark cars look alike even when CIEDE2000 calls them apart (near-black and a deep green at
 *   18.5 did). About a sixth of paints are this dark.
 * - Up to `attempts` draws; failing that (practically never, with five cars about), the draw
 *   furthest from the rest.
 */
export const PAINT = {
  families: {
    grey: { weight: 10, l: [0.45, 0.8], c: [0, 0.02], h: [0, 360] },
    white: { weight: 7, l: [0.86, 0.93], c: [0, 0.025], h: [0, 360] },
    black: { weight: 8, l: [0.18, 0.3], c: [0, 0.025], h: [0, 360] },
    blue: { weight: 15, l: [0.28, 0.72], c: [0.05, 0.19], h: [230, 272] },
    red: { weight: 13, l: [0.35, 0.65], c: [0.08, 0.22], h: [12, 35] },
    green: { weight: 12, l: [0.3, 0.75], c: [0.05, 0.18], h: [118, 165] },
    orange: { weight: 7, l: [0.55, 0.75], c: [0.08, 0.18], h: [40, 65] },
    yellow: { weight: 7, l: [0.62, 0.88], c: [0.06, 0.17], h: [75, 105] },
    teal: { weight: 7, l: [0.4, 0.78], c: [0.05, 0.14], h: [172, 222] },
    brown: { weight: 6, l: [0.3, 0.8], c: [0.03, 0.1], h: [45, 85] },
    purple: { weight: 4, l: [0.3, 0.65], c: [0.06, 0.18], h: [285, 322] },
    pink: { weight: 4, l: [0.62, 0.85], c: [0.06, 0.16], h: [330, 368] },
  } satisfies Record<string, Family>,
  chromaLean: 1.4,
  distinct: 15,
  fromPlayer: 15,
  dark: 0.4,
  attempts: 200,
};

export type PaintFamily = keyof typeof PAINT.families;

const toLab = converter('lab65');
const toOklch = converter('oklch');
const inRgb = inGamut('rgb');
const deltaE = differenceCiede2000();

function between([lo, hi]: readonly [number, number], u = Math.random()): number {
  return lo + u * (hi - lo);
}

/** A family drawn by weight (see PAINT.families). */
export function pickFamily(random = Math.random): PaintFamily {
  const entries = Object.entries(PAINT.families) as [PaintFamily, Family][];
  let r = random() * entries.reduce((sum, [, f]) => sum + f.weight, 0);
  for (const [name, f] of entries) if ((r -= f.weight) < 0) return name;
  return entries[entries.length - 1][0];
}

/** A colour in `family` that sRGB can show, as hex (see PAINT). */
export function paintIn(family: PaintFamily, random = Math.random): string {
  const f: Family = PAINT.families[family];
  for (;;) {
    const colour = {
      mode: 'oklch' as const,
      l: between(f.l, random()),
      c: between(f.c, random() ** PAINT.chromaLean),
      h: between(f.h, random()) % 360,
    };
    if (inRgb(colour)) return formatHex(colour);
  }
}

/** Whether a paint is dark enough to lose its hue in the game (see PAINT.dark). */
export function isDark(paint: string): boolean {
  return toOklch(paint)!.l < PAINT.dark;
}

/** How far apart two colours look (CIEDE2000: about 1 is just noticeable, 15 plainly different). */
export function paintDistance(a: string, b: string): number {
  return deltaE(a, b);
}

/**
 * A new AI car's paint (hex): clear of the player's (`player`) and of the other AI cars' on the
 * road (`others`), see PAINT.
 */
export function newPaint(player: string, others: readonly string[], random = Math.random): string {
  const P = PAINT;
  let best = '';
  let bestMargin = -Infinity;
  const darkTaken = [player, ...others].some(isDark);
  for (let i = 0; i < P.attempts; i++) {
    const paint = paintIn(pickFamily(random), random);
    // How far it clears the thresholds by, at its closest (negative: too close to something).
    let margin = paintDistance(paint, player) - P.fromPlayer;
    for (const other of others) margin = Math.min(margin, paintDistance(paint, other) - P.distinct);
    // A second dark car is the worst miss of all, even for the fallback.
    if (darkTaken && isDark(paint)) margin -= 1000;
    if (margin >= 0) return paint;
    if (margin > bestMargin) [best, bestMargin] = [paint, margin];
  }
  if (import.meta.env?.DEV) console.warn('No AI car paint clear of the others; taking the furthest', { best, short: -bestMargin });
  return best;
}

/** A colour's Lab (D65), for comparing against many. */
export function labOf(hex: string): Lab65 {
  return toLab(hex)!;
}

export { deltaE as ciede2000 };
