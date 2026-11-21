import { GROUND } from '../world/biome';

/**
 * Two desert looks to compare over a while (dev: K switches between them; the choice is kept in the
 * browser). `reference` is after a reference picture: warm, saturated sand, a stronger and warmer
 * sun, less and warmer light filling the shade (warm shadows), distant dunes leaning pink-lavender.
 * `previous` is the look before it. What the light's values do: see Stage's DESERT; `plume` is the
 * thrown sand's colour from the ground's (see JUICE.sand: brightened `light`, paled `pale` toward
 * white, warmed `warm` of the way toward JUICE.sand.ochre), and `shade` the light it gets in full
 * shade, per colour channel as plain multipliers (r, g, b; 1: full sunlight): a touch warm in the
 * golden look, cooler in the previous one; there it also loses `shadeGrey` of its colour toward
 * grey (lit by the sky, not the sun, it's duller), less as more sun reaches it.
 */
export const DESERT_LOOKS = {
  reference: {
    sunLight: 1.3,
    sunWarmth: 0.5,
    ambient: 0.85,
    ambientWarmth: 0.45,
    hazePink: 0.35,
    bounce: '#c98a52',
    sandPale: '#eba55c',
    sandRed: '#dd8644',
    plume: { light: 1.15, pale: 0.04, warm: 0.2, shade: [0.45, 0.36, 0.33] as const, shadeGrey: 0.2 },
  },
  previous: {
    sunLight: 1.15,
    sunWarmth: 0,
    ambient: 1.1,
    ambientWarmth: 0,
    hazePink: 0,
    bounce: '#a88b66',
    sandPale: '#e2b06e',
    sandRed: '#cf8a4c',
    plume: { light: 1.2, pale: 0.08, warm: 0.4, shade: [0.38, 0.4, 0.45] as const, shadeGrey: 0.2 },
  },
};

export type DesertLookName = keyof typeof DESERT_LOOKS;
export type DesertLook = (typeof DESERT_LOOKS)[DesertLookName];

const STORE = 'bouncy.desertLook';

/** The look chosen last time (the reference look if none, or if the browser keeps nothing). */
export function storedDesertLook(): DesertLookName {
  try {
    return localStorage.getItem(STORE) === 'previous' ? 'previous' : 'reference';
  } catch {
    return 'reference';
  }
}

export function storeDesertLook(name: DesertLookName): void {
  try {
    localStorage.setItem(STORE, name);
  } catch {
    // Not kept: it applies until the page reloads.
  }
}

let active: DesertLook = DESERT_LOOKS.reference;

/** The look in use (see applySandColours). */
export function activeDesertLook(): DesertLook {
  return active;
}

/** The name of the look in use. */
export function activeDesertLookName(): DesertLookName {
  return (Object.keys(DESERT_LOOKS) as DesertLookName[]).find((name) => DESERT_LOOKS[name] === active)!;
}

/**
 * Sets the sand's colours (GROUND) for a look: terrain built from now on uses them, and the
 * thrown sand its `plume` settings.
 */
export function applySandColours(look: DesertLook): void {
  active = look;
  GROUND.sandPale.set(look.sandPale);
  GROUND.sandRed.set(look.sandRed);
}
