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
export function raceOrder(racers: readonly Racer[]): Racer[] {
  return [...racers].sort((a, b) => b.down - a.down);
}

/**
 * The race order, top right: every car about now (the AI cars come and go), the furthest down
 * the mountain first, the player's row picked out.
 */
export class PositionBoard {
  private readonly box = document.createElement('div');
  private readonly list = document.createElement('ol');
  /** What's shown now, so the rows are only rebuilt when the order or the cars change. */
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
    this.list.replaceChildren(
      ...racers.map((r, i) => {
        const row = document.createElement('li');
        if (r.player) row.className = 'player';
        const place = document.createElement('b');
        place.textContent = String(i + 1);
        const bar = document.createElement('i');
        bar.style.background = r.paint;
        row.append(place, bar, r.name);
        return row;
      }),
    );
  }
}
