/**
 * A race (Shift+R, see Traffic.lineUp): from the start line where the cars lined up, `distance` m
 * down the mountain to the finish (downhill runs along −Z). Untuned: about 2–2.5 min at the AI
 * cars' pace (bc-099).
 */
export const RACE = {
  distance: 3000,
  /**
   * Off the line the cars are bunched, passing and nudging each other, and would honk at it all:
   * they honk only when blocked (see Audio.calm) from the line-up until `calm` s after the start,
   * or sooner once the field has spread out, no two cars (the player's too) within `calmSpread` m.
   * Feel values.
   */
  calm: 15,
  calmSpread: 40,
  /** The skill range drawn for the field's drivers who aren't top tier (see drawField). */
  skillMin: 0.3,
  skillMax: 1,
};

/** Who drives one of the race's cars: how well (0..1), and the sloppy or the careful kind (see AiDriver's DriverStyle). */
export interface RaceDriver {
  skill: number;
  sloppy: boolean;
}

/**
 * A new race's field, drawn afresh each race, in a random order along the line: a top-tier
 * driver, a sloppy one, a careful one, and one of either kind; all but the top tier at a skill
 * drawn between RACE.skillMin and skillMax. So each race some cars are fast but crash-prone and
 * some tidy but slower.
 */
export function drawField(): RaceDriver[] {
  const skill = () => RACE.skillMin + Math.random() * (RACE.skillMax - RACE.skillMin);
  const field: RaceDriver[] = [
    { skill: 1, sloppy: false },
    { skill: skill(), sloppy: true },
    { skill: skill(), sloppy: false },
    { skill: skill(), sloppy: Math.random() < 0.5 },
  ];
  for (let i = field.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [field[i], field[j]] = [field[j], field[i]];
  }
  return field;
}

/** A car in the race, by its name (the names are unique), and how far down the mountain it is (m). */
export interface Runner {
  name: string;
  down: number;
}

/**
 * A race's clock and who has finished, in what time. The clock starts when the lined-up cars set
 * off (see start) and runs on game time, so slow motion doesn't count; a car's finish time is
 * worked out between the frames either side of the line.
 */
export class Race {
  /** Game time since the start (s), or null before it. */
  private time: number | null = null;
  /** Finish times (s) by name, in the order they came in. */
  private readonly times = new Map<string, number>();
  /** How far down each car was last frame. */
  private readonly last = new Map<string, number>();

  /** @param from the start line (m down the mountain) */
  constructor(readonly from: number) {}

  /** Where the finish line is (m down the mountain). */
  get finish(): number {
    return this.from + RACE.distance;
  }

  get started(): boolean {
    return this.time !== null;
  }

  /** Game time since the start (s), or null before it. */
  get clock(): number | null {
    return this.time;
  }

  /** The cars set off. */
  start(): void {
    this.time ??= 0;
  }

  /** `name`'s finish time (s), or null while it's still racing. */
  finishTime(name: string): number | null {
    return this.times.get(name) ?? null;
  }

  /** Moves the clock on by `gt` s of game time, and times the cars that crossed the line since. */
  update(gt: number, runners: readonly Runner[]): void {
    if (this.time === null) return;
    const was = this.time;
    this.time += gt;
    for (const { name, down } of runners) {
      const before = this.last.get(name) ?? down;
      this.last.set(name, down);
      if (this.times.has(name) || down < this.finish) continue;
      // When it crossed, between last frame and this one.
      const share = down > before ? (this.finish - before) / (down - before) : 1;
      this.times.set(name, was + Math.min(1, Math.max(0, share)) * gt);
    }
  }
}

/** Seconds as m:ss.s. */
export function clock(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}
