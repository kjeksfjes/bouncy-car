/** What makes one V8 pulse train sound different from another, inside the worklet (see engineWorklet.ts). */
export interface PulseTune {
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
  label: string;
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
  label: 'STOCK',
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

/** The engine sounds to choose between (dev: 5 switches). */
export const ENGINE_TUNES = {
  stock: STOCK,
  /** Still dark, but the banks are uneven and full throttle tears. */
  growl: {
    ...STOCK,
    label: 'GROWL',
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
    label: 'OPEN PIPES',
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
    label: 'BIG CAM',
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
} satisfies Record<string, EngineTune>;

export type EngineTuneName = keyof typeof ENGINE_TUNES;
export const ENGINE_TUNE_NAMES = Object.keys(ENGINE_TUNES) as EngineTuneName[];
