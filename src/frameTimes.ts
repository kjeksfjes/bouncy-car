/**
 * What counts as a hitch: a frame shown for over `times` the usual (the median of the last `recent`),
 * and at least `least` ms, so a single frame missed on a fast screen doesn't. The last `keep` are
 * kept. Judged by feel, not measured.
 */
export const HITCH = { times: 1.7, least: 20, recent: 60, keep: 60 };

/** What the game is like in a frame, for telling what came with a hitch. */
export interface FrameState {
  paused: boolean;
  /** Game time (s). */
  t: number;
  x: number;
  z: number;
  speed: number;
  /** Physics steps taken in the frame: several after a long one, to catch up. */
  steps: number;
  /** Counts whose growth is noted: shaders compiled, textures and so on. */
  counts: Record<string, number>;
}

/** One frame: how long it was shown (ms), how long the game worked on it, on what, and what was new in it. */
interface Frame {
  ms: number;
  work: number;
  parts: Record<string, number>;
  news: string[];
}

interface Hitch extends Frame, Omit<FrameState, 'paused' | 'counts'> {
  /** The time (ms) the game's own code had no part in: the screen's pace, the graphics card, the browser. */
  unexplained: number;
  /** How long a frame usually was then (ms). */
  usual: number;
  /** The two frames before: the graphics card may only fall behind a frame or two after the work given it. */
  before: Frame[];
}

/**
 * Dev: where each frame's time goes, to tell what a hitch came from (saved with Shift+S, see
 * Game.saveAiLog). Every moment of a frame counts toward one part only: the one last named with
 * `part`, or the innermost `time` running. Off, it does nothing.
 */
export class FrameTimes {
  on = false;
  readonly hitches: Hitch[] = [];
  /** Each part's usual time (ms) in frames that weren't hitches: a running mean. */
  private readonly usualParts: Record<string, number> = {};
  private readonly recent: number[] = [];
  private frames: Frame[] = [];
  private frame: Frame | null = null;
  private state: FrameState | null = null;
  private counts: Record<string, number> = {};
  private shownAt = 0;
  private current: string | null = null;
  private since = 0;

  /** A frame begins, shown at `now` (ms); which tells how long the last one was. */
  begin(now: number): void {
    if (this.frame && this.state) this.close(this.frame, this.state, now - this.shownAt);
    this.frame = this.on ? { ms: 0, work: 0, parts: {}, news: [] } : null;
    this.state = null;
    this.shownAt = now;
    this.current = this.on ? 'other' : null;
    this.since = performance.now();
  }

  /** The game is done with the frame. */
  end(state: FrameState): void {
    if (!this.frame) return;
    this.charge();
    this.current = null;
    this.state = state;
    for (const [name, count] of Object.entries(state.counts)) {
      const more = count - (this.counts[name] ?? count);
      if (more > 0) this.frame.news.push(`${more} new ${name}`);
    }
    this.counts = state.counts;
  }

  /** From here on the frame's time goes to `name`. */
  part(name: string): void {
    if (this.current === null) return;
    this.charge();
    this.current = name;
  }

  /** Does `work`, its time going to `name` rather than to the part it's in. */
  time<T>(name: string, work: () => T): T {
    const outer = this.current;
    if (outer === null) return work();
    this.part(name);
    try {
      return work();
    } finally {
      this.part(outer);
    }
  }

  /** Notes something that happened this frame. */
  note(what: string): void {
    if (this.current !== null) this.frame!.news.push(what);
  }

  /** Forgets the frame under way: the game was out of sight, so its length says nothing. */
  skip(): void {
    this.frame = null;
    this.current = null;
  }

  /** What to save: the hitches, and how it usually goes, to compare with. */
  report(): object {
    return { usualFrame: this.usual(), usualParts: rounded(this.usualParts), hitches: this.hitches };
  }

  private charge(): void {
    const now = performance.now();
    const { parts } = this.frame!;
    parts[this.current!] = (parts[this.current!] ?? 0) + now - this.since;
    this.frame!.work += now - this.since;
    this.since = now;
  }

  private usual(): number {
    return round([...this.recent].sort((a, b) => a - b)[this.recent.length >> 1] ?? 0);
  }

  private close(frame: Frame, state: FrameState, ms: number): void {
    if (state.paused) return;
    frame.ms = round(ms);
    // Without enough frames before it (the start), there's no usual to go by.
    const usual = ms >= HITCH.least && this.recent.length === HITCH.recent ? this.usual() : Infinity;
    if (ms > usual * HITCH.times) {
      const { t, x, z, speed, steps } = state;
      const parts = rounded(frame.parts);
      this.hitches.push({ t: round(t), x: round(x), z: round(z), speed: round(speed), steps, ...frame, work: round(frame.work), parts, unexplained: round(Math.max(0, ms - frame.work)), usual, before: this.frames });
      if (this.hitches.length > HITCH.keep) this.hitches.shift();
    } else {
      for (const name of new Set([...Object.keys(this.usualParts), ...Object.keys(frame.parts)])) {
        const was = this.usualParts[name] ?? 0;
        this.usualParts[name] = was + ((frame.parts[name] ?? 0) - was) / HITCH.recent;
      }
    }
    this.recent.push(ms);
    if (this.recent.length > HITCH.recent) this.recent.shift();
    this.frames = [...this.frames, { ...frame, work: round(frame.work), parts: rounded(frame.parts) }].slice(-2);
  }
}

/** The game's one stopwatch. The terrain worker has its own, never on. */
export const frameTimes = new FrameTimes();

function round(v: number): number {
  return Math.round(v * 10) / 10;
}

/** The parts worth telling, longest first. */
function rounded(parts: Record<string, number>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(parts)
      .map(([name, ms]) => [name, round(ms)] as const)
      .filter(([, ms]) => ms > 0)
      .sort((a, b) => b[1] - a[1]),
  );
}
