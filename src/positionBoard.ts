import { clock, type Race } from './race';

/** A car on the position board: its name, its paint (hex), and whether it's the player's. */
export interface Racer {
  name: string;
  paint: string;
  player: boolean;
  /** How far down the mountain it is (m; the higher the further: downhill runs along −Z). */
  down: number;
  /** Where it is across the slope (m, world x). */
  x: number;
  /** Dev: who drives it (see levelName), or null. */
  level?: string | null;
}

/**
 * The race order (a sorted copy): in a race, those that have finished first, by their times;
 * then the furthest down the mountain first.
 */
function raceOrder(racers: readonly Racer[], race: Race | null): Racer[] {
  const time = (r: Racer) => race?.finishTime(r.name) ?? Infinity;
  return [...racers].sort((a, b) => time(a) - time(b) || b.down - a.down);
}

/** A distance to go: metres under a kilometre, else kilometres to one decimal. */
function toGo(m: number): string {
  return m < 1000 ? `${Math.ceil(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
}

/**
 * How the board's rows move when the order changes: a row slides from where it was to its new
 * place over `slide` ms, and a new row fades in over `fadeIn` ms.
 */
const BOARD_MOTION = {
  slide: 250,
  fadeIn: 200,
};

/** A row on the board, its place number, its driver's level (dev), and its note (a finish time, or how far it has to go). */
interface Row {
  li: HTMLLIElement;
  place: HTMLElement;
  level: HTMLElement;
  note: HTMLElement;
}

/** An AI driver's level for the board (dev): top tier, or how bold and precise it is. */
export function levelName({ bold, precise }: { bold: number; precise: number }): string {
  return bold >= 1 && precise >= 1 ? 'top tier' : `bold ${bold.toFixed(2)} · precise ${precise.toFixed(2)}`;
}

/**
 * The race order, top right: every car about now (the AI cars come and go), the furthest down
 * the mountain first, the player's row picked out. Rows slide to their new places as cars pass.
 * In a race (see Race) the player's row says how far it has to go and each car that has finished
 * shows its time; once the player has finished it's the results: the times, and how far the rest
 * have to go. Shown only in a race, or in dev mode (see update's `shown`).
 */
export class PositionBoard {
  private readonly box = document.createElement('div');
  private readonly list = document.createElement('ol');
  /** The rows by car name (the names are unique). */
  private readonly rows = new Map<string, Row>();
  /** What's shown now, so the rows are only touched when the order or the cars change. */
  private shown = '';

  constructor(hud: HTMLElement) {
    this.box.id = 'positions';
    this.box.append(this.list);
    hud.append(this.box);
  }

  /** @param shown whether the board shows at all: when not, it's emptied, so it fills afresh when shown again. */
  update(unordered: readonly Racer[], race: Race | null, shown: boolean): void {
    this.box.hidden = !shown;
    if (!shown) {
      if (this.rows.size > 0) {
        this.rows.clear();
        this.list.replaceChildren();
        this.shown = '';
      }
      return;
    }
    const racers = raceOrder(unordered, race);
    const player = racers.find((r) => r.player);
    const done = !!race && !!player && race.finishTime(player.name) !== null;
    this.box.classList.toggle('results', done);
    this.box.classList.toggle('levels', racers.some((r) => r.level));
    this.order(racers);
    for (const r of racers) {
      const row = this.rows.get(r.name)!;
      const time = race?.finishTime(r.name) ?? null;
      const toGoShown = race && (done || r.player);
      setText(row.note, time !== null ? clock(time) : toGoShown ? toGo(Math.max(0, race.finish - r.down)) : '');
      setText(row.level, r.level ?? '');
    }
  }

  /** Puts the rows in `racers`' order, sliding them there, if it has changed. */
  private order(racers: readonly Racer[]): void {
    const key = racers.map((r) => `${r.name}|${r.paint}|${r.player}`).join('\n');
    if (key === this.shown) return;
    this.shown = key;

    // Where each row is on screen now (mid-slide included), to slide it on from there.
    const was = new Map<string, number>();
    for (const [name, row] of this.rows) was.set(name, row.li.getBoundingClientRect().top);

    const order = racers.map((r, i) => {
      let row = this.rows.get(r.name);
      if (!row) {
        const li = document.createElement('li');
        const place = document.createElement('b');
        const name = document.createElement('span');
        name.textContent = r.name;
        const level = document.createElement('em');
        const note = document.createElement('small');
        li.append(place, document.createElement('i'), name, level, note);
        row = { li, place, level, note };
        this.rows.set(r.name, row);
      }
      row.li.classList.toggle('player', r.player);
      (row.place.nextSibling as HTMLElement).style.background = r.paint;
      row.place.textContent = String(i + 1);
      return row.li;
    });
    const here = new Set(racers.map((r) => r.name));
    for (const name of this.rows.keys()) if (!here.has(name)) this.rows.delete(name);
    this.list.replaceChildren(...order);

    for (const [name, row] of this.rows) {
      const from = was.get(name);
      for (const running of row.li.getAnimations()) running.cancel();
      if (from === undefined) {
        row.li.animate([{ opacity: 0 }, { opacity: 1 }], { duration: BOARD_MOTION.fadeIn, easing: 'ease-out' });
        continue;
      }
      const by = from - row.li.getBoundingClientRect().top;
      // The row moving up (the car that passes) slides over the one it passes.
      row.li.style.zIndex = by > 0 ? '1' : '';
      if (Math.abs(by) < 0.5) continue;
      row.li.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: BOARD_MOTION.slide, easing: 'ease-out' });
    }
  }
}

/** Sets `el`'s text, only if it has changed (the board updates every frame). */
function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}
