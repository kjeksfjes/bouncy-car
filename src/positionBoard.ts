/** A car on the position board: its name, its paint (hex), and whether it's the player's. */
export interface Racer {
  name: string;
  paint: string;
  player: boolean;
  /** How far down the mountain it is (m; the higher the further: downhill runs along −Z). */
  down: number;
  /** Where it is across the slope (m, world x). */
  x: number;
}

/** The race order: the furthest down the mountain first (a sorted copy). */
function raceOrder(racers: readonly Racer[]): Racer[] {
  return [...racers].sort((a, b) => b.down - a.down);
}

/**
 * How the board's rows move when the order changes: a row slides from where it was to its new
 * place over `slide` ms, and a new row fades in over `fadeIn` ms.
 */
const BOARD_MOTION = {
  slide: 250,
  fadeIn: 200,
};

/** A row on the board, and its place number. */
interface Row {
  li: HTMLLIElement;
  place: HTMLElement;
}

/**
 * The race order, top right: every car about now (the AI cars come and go), the furthest down
 * the mountain first, the player's row picked out. Rows slide to their new places as cars pass.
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
    const title = document.createElement('h2');
    title.textContent = 'Position';
    this.box.append(title, this.list);
    hud.append(this.box);
  }

  update(unordered: readonly Racer[]): void {
    const racers = raceOrder(unordered);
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
        li.append(place, document.createElement('i'), r.name);
        row = { li, place };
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
