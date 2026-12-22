/** What makes one pulse train sound different from another, inside the worklet (see engineWorklet.ts). */
export interface PulseTune {
  /** Which of the two exhaust pipes each cylinder fires into, in firing order: as many as it has cylinders. */
  bank: number[];
  /** The round trip down each pipe and back (s): the pipe rings at odd multiples of 1 / (2 × this). */
  pipes: [number, number];
  /** How loud each cylinder bank is heard: the further apart, the more uneven the beat, and the rougher the growl. */
  banks: [number, number];
  /** How much of a pulse the pipe's open end sends back (inverted), and how much of its highs survive (0..1). */
  reflect: number;
  damp: number;
  /** How fast a pulse kicks up (s): slower is rounder, faster is a harder bang. */
  kick: number;
  /** How much full throttle adds to the valve's crack. */
  crackLoad: number;
  /** The idle's surges: how deep they go, and how often a cylinder fires weak in the lull between them (0..1). */
  lope: number;
  weakChance: number;
  /** Each cylinder's strength, and its timing (share of a firing interval), in firing order. */
  strength: number[];
  offset: number[];
}

/** An engine sound: its pulses, and the exhaust they go through (see CarVoice). All set by ear. */
export interface EngineTune {
  /** How fast it turns against the car's revs (1: as fast): its pitch. */
  revs: number;
  pulses: PulseTune;
  /** The chest resonance's boost (dB): the low rumble. */
  chest: number;
  /** The growl's centre (Hz), its gain off throttle (dB) and how much full throttle adds. */
  growlAt: number;
  growlShut: number;
  growlOpen: number;
  /** The rasp above it, the same way. */
  raspAt: number;
  raspShut: number;
  raspOpen: number;
  /** Into the saturation, and how much full throttle adds: more is grittier. */
  drive: number;
  driveLoad: number;
  /** Pushes the saturation off centre, so it squashes one side of the wave harder: a coarser snarl. */
  bias: number;
  /** The muffler's cutoff (Hz) at idle, and how far revs (at the shift point) and full throttle open it. */
  muffler: number;
  mufflerRevs: number;
  mufflerLoad: number;
  /** Its level off and on full throttle, evening out what the saturation adds: all about as loud at full throttle. */
  levelShut: number;
  levelOpen: number;
}

const STOCK_PULSES: PulseTune = {
  // A cross-plane V8's firing order, 1-8-4-3-6-5-7-2 (odd cylinders on the left bank).
  bank: [0, 1, 1, 0, 1, 0, 0, 1],
  // About 2.7 m of hot exhaust (sound goes about 450 m/s in it).
  pipes: [0.0118, 0.0134],
  banks: [1, 0.85],
  reflect: 0.3,
  damp: 0.2,
  kick: 0.0003,
  crackLoad: 0.3,
  lope: 0.5,
  weakChance: 0.2,
  strength: [1.0, 0.9, 0.96, 0.86, 1.04, 0.92, 0.97, 0.88],
  offset: [0, 0.02, -0.015, 0.02, -0.02, 0.01, -0.01, 0.015],
};

/** A dark, muffled V8: the rasp only comes through under full throttle. */
const STOCK: EngineTune = {
  revs: 1,
  pulses: STOCK_PULSES,
  chest: 8,
  growlAt: 400,
  growlShut: 0,
  growlOpen: 0,
  raspAt: 950,
  raspShut: -8,
  raspOpen: 10,
  drive: 0.7,
  driveLoad: 0,
  bias: 0,
  muffler: 260,
  mufflerRevs: 1300,
  mufflerLoad: 1400,
  levelShut: 1,
  levelOpen: 1,
};

/** The engine sounds: the player's car has `bigCam`, the AI cars the others (see AI_TUNES). */
export const ENGINE_TUNES = {
  stock: STOCK,
  /** Still dark, but the banks are uneven and full throttle tears. */
  growl: {
    ...STOCK,
      pulses: { ...STOCK_PULSES, banks: [1, 0.45], reflect: 0.42 },
    growlAt: 380,
    growlShut: 1,
    growlOpen: 7,
    drive: 0.9,
    driveLoad: 1.3,
    muffler: 340,
    mufflerLoad: 1900,
    levelShut: 0.72,
    levelOpen: 0.34,
  },
  /** Hardly a muffler: hard, bright bangs. */
  openPipes: {
    ...STOCK,
      pulses: { ...STOCK_PULSES, banks: [1, 0.6], reflect: 0.5, damp: 0.4, kick: 0.00015, crackLoad: 0.6 },
    chest: 6,
    growlAt: 600,
    growlShut: 2,
    growlOpen: 5,
    raspAt: 1500,
    raspShut: -4,
    raspOpen: 11,
    drive: 0.9,
    driveLoad: 0.9,
    muffler: 520,
    mufflerRevs: 2000,
    mufflerLoad: 2900,
    levelShut: 0.7,
    levelOpen: 0.38,
  },
  /** A wild cam: a choppy idle, uneven cylinders, and the hardest snarl. */
  bigCam: {
    ...STOCK,
      pulses: {
      ...STOCK_PULSES,
      banks: [1, 0.4],
      reflect: 0.45,
      kick: 0.0002,
      lope: 0.85,
      weakChance: 0.4,
      strength: [1.1, 0.75, 1.0, 0.7, 1.15, 0.85, 0.95, 0.72],
      offset: [0, 0.05, -0.04, 0.05, -0.05, 0.03, -0.03, 0.04],
    },
    growlAt: 480,
    growlShut: 2,
    growlOpen: 7,
    raspOpen: 13,
    drive: 1.1,
    driveLoad: 1.6,
    bias: 0.1,
    muffler: 420,
    mufflerRevs: 1600,
    mufflerLoad: 2300,
    levelShut: 0.67,
    levelOpen: 0.34,
  },
  /**
   * A straight six: evenly spaced firings (1-5-3-6-2-4, the front and rear three each into a pipe),
   * so a clear, rising howl where a V8 burbles. Geared shorter, so it revs higher.
   */
  six: {
    ...STOCK,
      revs: 1.2,
    pulses: {
      ...STOCK_PULSES,
      bank: [0, 1, 0, 1, 0, 1],
      pipes: [0.0082, 0.0088],
      banks: [1, 0.7],
      reflect: 0.5,
      damp: 0.35,
      kick: 0.0002,
      crackLoad: 0.45,
      lope: 0.15,
      weakChance: 0,
      strength: [1.0, 0.94, 0.98, 0.95, 1.02, 0.93],
      offset: [0, 0.01, -0.01, 0.01, -0.01, 0.005],
    },
    chest: 4,
    growlAt: 520,
    growlShut: 1,
    growlOpen: 6,
    raspAt: 1300,
    raspShut: -5,
    raspOpen: 13,
    drive: 0.8,
    driveLoad: 1,
    muffler: 420,
    mufflerRevs: 1900,
    mufflerLoad: 2300,
    levelShut: 0.8,
    levelOpen: 0.4,
  },
} satisfies Record<string, EngineTune>;

export type EngineTuneName = keyof typeof ENGINE_TUNES;

/** The AI cars' engine sounds, and how likely a careful and a bold driver (DriverStyle.bold 0 and 1) are to have each, against each other. Feel values. */
const AI_TUNES: { name: EngineTuneName; careful: number; bold: number }[] = [
  { name: 'stock', careful: 5, bold: 1 },
  { name: 'growl', careful: 2, bold: 2 },
  { name: 'openPipes', careful: 1, bold: 3 },
  { name: 'six', careful: 1, bold: 3 },
];

/** An AI car's engine sound for a driver this `bold` (0..1): one that the fewest of the cars about (`taken`) have. */
export function pickAiTune(bold: number, taken: readonly EngineTuneName[]): EngineTuneName {
  const having = (name: EngineTuneName) => taken.filter((t) => t === name).length;
  const fewest = Math.min(...AI_TUNES.map((t) => having(t.name)));
  const free = AI_TUNES.filter((t) => having(t.name) === fewest).map((t) => ({ name: t.name, weight: t.careful + (t.bold - t.careful) * bold }));
  let at = Math.random() * free.reduce((sum, t) => sum + t.weight, 0);
  return (free.find((t) => (at -= t.weight) < 0) ?? free[free.length - 1]).name;
}

/**
 * How far one car's engine strays from its tune, either way, as a share: its pitch, its pipes'
 * length, the evenness of its banks and cylinders, and where its growl, rasp and muffler sit. Feel values.
 */
const VARY = { revs: 0.07, pipes: 0.12, banks: 0.12, strength: 0.08, tone: 0.1 };

/** `tune` as one particular car has it: a little different every time (see VARY). */
export function varied(tune: EngineTune): EngineTune {
  const by = (share: number) => 1 + (Math.random() * 2 - 1) * share;
  const { pulses } = tune;
  const length = by(VARY.pipes);
  return {
    ...tune,
    revs: tune.revs * by(VARY.revs),
    pulses: {
      ...pulses,
      pipes: [pulses.pipes[0] * length, pulses.pipes[1] * length],
      banks: [pulses.banks[0], pulses.banks[1] * by(VARY.banks)],
      strength: pulses.strength.map((s) => s * by(VARY.strength)),
    },
    growlAt: tune.growlAt * by(VARY.tone),
    raspAt: tune.raspAt * by(VARY.tone),
    muffler: tune.muffler * by(VARY.tone),
  };
}
