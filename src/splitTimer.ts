/**
 * Dev: the split timer. A split every `every` m downhill from the start line; the last `shown`
 * of them are on screen.
 */
const SPLITS = {
  every: 500,
  shown: 4,
};

/**
 * Dev: times a run down the mountain, to compare the player's pace with the AI's on the same
 * ground. Set at a start line (the car placed there), it starts on the first throttle (as the lined
 * up cars do, see Traffic.go) and runs on game time, so slow motion doesn't count against it.
 * A new car on the way costs time but doesn't stop it.
 */
export class SplitTimer {
  /** Where the start line is (m downhill), or null before one is set. */
  private from: number | null = null;
  /** Game time since the start (s), or null while waiting for the throttle. */
  private time: number | null = null;
  private down = 0;
  private readonly splits: number[] = [];

  /** A new start line `from` m downhill: the clock waits for the throttle again. */
  setStart(from: number): void {
    this.from = from;
    this.time = null;
    this.down = 0;
    this.splits.length = 0;
  }

  /** Moves the clock on by `gt` s of game time, with the car `down` m downhill and its throttle. */
  update(gt: number, down: number, throttle: number): void {
    if (this.from === null) return;
    if (this.time === null) {
      if (throttle <= 0) return;
      this.time = 0;
    }
    const was = this.down;
    this.time += gt;
    this.down = down - this.from;
    // Each split line crossed this frame, at the time it was crossed (between the frame's ends).
    for (let line = (this.splits.length + 1) * SPLITS.every; this.down >= line; line += SPLITS.every) {
      const share = this.down > was ? (line - was) / (this.down - was) : 1;
      this.splits.push(this.time - gt * (1 - Math.min(1, Math.max(0, share))));
    }
  }

  /** What to show: the time and distance so far, and the latest splits. Empty before a start. */
  get text(): string {
    if (this.from === null) return '';
    if (this.time === null) return 'Split timer: waiting for the throttle';
    const now = `${clock(this.time)} · ${Math.round(this.down)} m`;
    const first = Math.max(0, this.splits.length - SPLITS.shown);
    const splits = this.splits.slice(first).map((t, i) => `${(first + i + 1) * SPLITS.every} m ${clock(t)}`);
    return [now, ...splits].join(' · ');
  }
}

/** Seconds as m:ss.s. */
function clock(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}
