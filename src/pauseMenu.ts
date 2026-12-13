import type { Input } from './input';
import type { Settings } from './settings';

/** A setting on the Settings tab: its values in order, how each is shown, and whether stepping past the last comes round to the first. */
interface Option<K extends keyof Settings> {
  key: K;
  label: string;
  values: readonly Settings[K][];
  name: (value: Settings[K]) => string;
  /** Shown as a bar of its steps (the volume), and stops at its ends. */
  bar?: boolean;
}
type AnyOption = { [K in keyof Settings]: Option<K> }[keyof Settings];

const onOff = (on: boolean) => (on ? 'On' : 'Off');

const OPTIONS: readonly AnyOption[] = [
  { key: 'tractionControl', label: 'Traction control', values: [false, true], name: onOff },
  { key: 'shake', label: 'Camera shake', values: ['full', 'reduced', 'off'], name: (s) => ({ full: 'Full', reduced: 'Reduced', off: 'Off' })[s] },
  { key: 'lensDirt', label: 'Snow and dirt on the lens', values: [true, false], name: onOff },
  { key: 'speedUnit', label: 'Speed', values: ['kmh', 'mph'], name: (u) => (u === 'kmh' ? 'km/h' : 'mph') },
  { key: 'volume', label: 'Volume', values: Array.from({ length: 11 }, (_, i) => i / 10), name: (v) => `${Math.round(v * 100)} %`, bar: true },
];

type Tab = 'pause' | 'controls' | 'settings';
const TABS: readonly Tab[] = ['pause', 'controls', 'settings'];
/** How far an arrow key scrolls the controls (px): about two rows. */
const SCROLL_STEP = 60;

/** A setting's row: its value, its arrows, and its bar's steps (the volume). */
interface Row {
  li: HTMLLIElement;
  value: HTMLElement;
  prev: HTMLElement;
  next: HTMLElement;
  steps: HTMLElement[];
}

/**
 * The pause panel's tabs (what you can do while paused, all the controls, the settings) and its
 * Settings tab (see #paused in index.html). By mouse: a tab opens on a click; a setting steps on
 * its arrows or a click on its value (the volume to the step clicked on its bar), and the one under
 * the mouse is the chosen one. By keys while it shows (see keys): Tab opens the next tab (Shift+Tab
 * the one before), the up and down arrows choose a setting, the left and right arrows step it,
 * Enter steps it on (on the Controls tab, up and down scroll). Each change goes to `changed`.
 */
export class PauseMenu {
  private tab: Tab = 'pause';
  /** The chosen setting (its index in OPTIONS). */
  private chosen = 0;
  private readonly tabs = new Map<Tab, HTMLElement>();
  private readonly pages = new Map<Tab, HTMLElement>();
  private readonly rows: Row[] = [];

  constructor(
    root: HTMLElement,
    private settings: Settings,
    private readonly changed: (settings: Settings) => void,
  ) {
    for (const tab of TABS) {
      const label = root.querySelector<HTMLElement>(`[data-tab="${tab}"]`)!;
      label.addEventListener('click', () => this.open(tab));
      this.tabs.set(tab, label);
      this.pages.set(tab, root.querySelector<HTMLElement>(`[data-page="${tab}"]`)!);
    }
    const list = root.querySelector<HTMLElement>('.settings')!;
    OPTIONS.forEach((option, i) => {
      const li = document.createElement('li');
      const choice = document.createElement('span');
      choice.className = 'choice';
      const prev = arrow('‹', 'Less');
      const next = arrow('›', 'More');
      const value = document.createElement('span');
      value.className = 'value';
      const steps: HTMLElement[] = [];
      if (option.bar) {
        // A step per value above the first: the first is none of them lit.
        value.className = 'bar';
        for (let s = 1; s < option.values.length; s++) {
          const step = document.createElement('b');
          step.addEventListener('click', () => this.set(i, s));
          steps.push(step);
        }
        value.append(...steps);
      } else {
        value.addEventListener('click', () => this.step(i, 1));
      }
      prev.addEventListener('click', () => this.step(i, -1));
      next.addEventListener('click', () => this.step(i, 1));
      li.addEventListener('pointerenter', () => this.choose(i));
      choice.append(prev, value, next);
      li.append(option.label, choice);
      list.append(li);
      this.rows.push({ li, value, prev, next, steps });
    });
    this.render();
  }

  /** The keys pressed this frame, while the card shows (see the class). */
  keys(input: Input): void {
    if (input.consume('shift:Tab')) {
      input.consume('Tab');
      this.open(TABS[(TABS.indexOf(this.tab) + TABS.length - 1) % TABS.length]);
    } else if (input.consume('Tab')) {
      this.open(TABS[(TABS.indexOf(this.tab) + 1) % TABS.length]);
    }
    const up = input.consume('ArrowUp');
    const down = input.consume('ArrowDown');
    const left = input.consume('ArrowLeft');
    const right = input.consume('ArrowRight');
    const enter = input.consume('Enter');
    // The controls scroll by the arrows, if the screen is too low for them all.
    if (this.tab === 'controls' && (up || down)) this.pages.get('controls')!.scrollBy({ top: down ? SCROLL_STEP : -SCROLL_STEP, behavior: 'smooth' });
    if (this.tab !== 'settings') return;
    if (up || down) this.choose((this.chosen + (down ? 1 : -1) + OPTIONS.length) % OPTIONS.length);
    if (left || right || enter) this.step(this.chosen, left ? -1 : 1);
  }

  /** The open tab. */
  get showing(): Tab {
    return this.tab;
  }

  open(tab: Tab): void {
    this.tab = tab;
    this.render();
  }

  private choose(i: number): void {
    this.chosen = i;
    this.render();
  }

  /** Steps setting `i` by `by` values: round from the last to the first, but a bar stops at its ends. */
  private step(i: number, by: number): void {
    const option = OPTIONS[i];
    const n = option.values.length;
    const at = this.index(option) + by;
    this.set(i, option.bar ? Math.min(n - 1, Math.max(0, at)) : (at + n) % n);
  }

  private set(i: number, index: number): void {
    const option = OPTIONS[i];
    this.chosen = i;
    this.settings = { ...this.settings, [option.key]: option.values[index] };
    this.render();
    this.changed(this.settings);
  }

  /** Where setting `option`'s value is among its values. */
  private index(option: AnyOption): number {
    return (option.values as readonly unknown[]).indexOf(this.settings[option.key]);
  }

  private render(): void {
    // The toggle's thumb slides under the open tab (see #paused .tabs).
    this.tabs.get(this.tab)!.parentElement!.style.setProperty('--at', String(TABS.indexOf(this.tab)));
    for (const tab of TABS) {
      const open = tab === this.tab;
      this.tabs.get(tab)!.classList.toggle('open', open);
      this.tabs.get(tab)!.setAttribute('aria-selected', String(open));
      this.pages.get(tab)!.classList.toggle('open', open);
    }
    OPTIONS.forEach((option, i) => {
      const row = this.rows[i];
      const at = this.index(option);
      row.li.classList.toggle('chosen', i === this.chosen);
      const name = (option.name as (value: unknown) => string)(this.settings[option.key]);
      if (option.bar) {
        row.steps.forEach((step, s) => step.classList.toggle('on', s < at));
        row.value.title = name;
        row.prev.classList.toggle('spent', at === 0);
        row.next.classList.toggle('spent', at === option.values.length - 1);
      } else {
        row.value.textContent = name;
      }
    });
  }
}

/** A step arrow: `mark`, named `label` for screen readers. */
function arrow(mark: string, label: string): HTMLElement {
  const el = document.createElement('span');
  el.className = 'step';
  el.textContent = mark;
  el.setAttribute('aria-label', label);
  return el;
}
