import type { Pad } from './gamepad';
import type { Input } from './input';
import { DEFAULT_SETTINGS, type Settings } from './settings';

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
  { key: 'abs', label: 'ABS', values: [true, false], name: onOff },
  { key: 'shake', label: 'Camera shake', values: ['full', 'reduced', 'off'], name: (s) => ({ full: 'Full', reduced: 'Reduced', off: 'Off' })[s] },
  { key: 'lensDirt', label: 'Snow and dirt on the lens', values: [true, false], name: onOff },
  { key: 'crashCam', label: 'Crash camera', values: [true, false], name: onOff },
  { key: 'speedUnit', label: 'Speed', values: ['kmh', 'mph'], name: (u) => (u === 'kmh' ? 'km/h' : 'mph') },
  { key: 'volume', label: 'Volume', values: Array.from({ length: 11 }, (_, i) => i / 10), name: (v) => `${Math.round(v * 100)} %`, bar: true },
];

type Tab = 'pause' | 'controls' | 'settings';
const TABS: readonly Tab[] = ['pause', 'controls', 'settings'];
/** How far the toggle's thumb slides out and in going round (% of its width): past the toggle's padding. */
const ROUND_SLIDE = 110;
/** How far an arrow key scrolls the controls (px): about two rows. */
const SCROLL_STEP = 60;
/** The controller row's place among the settings, for choosing it: after the last setting. */
const CONTROLLER = OPTIONS.length;
/** The reset button's place among the settings, for choosing it: after the controller row. */
const RESET = OPTIONS.length + 1;
/** The face buttons in the guide's try-out, in Pad.face's order. */
const FACE = ['✕', '○', '□', '△'];

/**
 * The controller setup guide (see PauseMenu): its steps, the last two live. Pairing is the Mac's
 * own: PS and Create on a DualSense, PS and Share on a DualShock 4 (the same button, left of the
 * touchpad, renamed).
 */
const GUIDE = `
  <header><span class="step back" aria-label="Back">‹</span>Set up a controller</header>
  <ol>
    <li><b>1</b><span>Hold <kbd>PS</kbd> and the small button left of the touchpad (<em>Create</em>, or <em>Share</em> on a PS4 controller) until the light flashes</span></li>
    <li><b>2</b><span>In the Mac’s Bluetooth settings, choose <em>Connect</em> beside it</span></li>
    <li class="found"><b>3</b><span>Press any button on it</span><small></small></li>
    <li class="try"><b>4</b><span>Try it</span>
      <div class="meters">
        <span>Steer<i class="meter steer"><i></i></i></span>
        <span>R2<i class="meter"><i></i></i></span>
        <span>L2<i class="meter"><i></i></i></span>
        <span class="face">${FACE.map((f) => `<b>${f}</b>`).join('')}</span>
      </div>
    </li>
  </ol>
  <p class="done">All set: press <kbd>Options</kbd> to drive</p>
  <p class="keys"><kbd>←</kbd> or <kbd>○</kbd> back<span class="gap"></span>Works best in Chrome</p>`;
/** A circling arrow, for the reset button. */
const RESET_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.3-5.6"/><path d="M4 4v4.5h4.5"/></svg>';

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
 * the one before), and so do the left and right arrows at the tabs; on Settings, down goes from
 * the tabs into the settings (up round to the reset button), up and down choose one (past either
 * end back to the tabs), left and right step it, Enter steps it on. Below them the reset button
 * puts them all back as they start (see DEFAULT_SETTINGS), by a click or Enter; while they are,
 * it stands faded. Above it the controller's row says whether one is connected, and opens its
 * setup guide (see GUIDE) in place of the settings, by a click, Enter or right; left goes back.
 * On Controls, up and down scroll. Each change goes to `changed`.
 */
export class PauseMenu {
  private tab: Tab = 'pause';
  /** The chosen setting (its index in OPTIONS, or RESET), or -1 for none: the arrow keys are at the tabs. */
  private chosen = 0;
  /** Whether the keys chose it (not the mouse): only then does the toggle step back. */
  private chosenByKeys = false;
  private readonly tabs = new Map<Tab, HTMLElement>();
  /** The toggle's thumb under the open tab, and its double, for going round (see openBeside). */
  private readonly thumb = document.createElement('i');
  private readonly leaving = document.createElement('i');
  private readonly pages = new Map<Tab, HTMLElement>();
  private readonly rows: Row[] = [];
  private readonly reset = document.createElement('button');
  /** The controller row's value: connected or not. */
  private readonly controllerValue = document.createElement('span');
  private readonly controllerRow = document.createElement('li');
  /** The controller setup guide, in place of the settings while open. */
  private readonly guide = document.createElement('div');
  private guideOpen = false;

  constructor(
    root: HTMLElement,
    private settings: Settings,
    private readonly changed: (settings: Settings) => void,
  ) {
    this.thumb.className = 'thumb';
    this.leaving.className = 'thumb leaving';
    for (const thumb of [this.thumb, this.leaving]) thumb.setAttribute('aria-hidden', 'true');
    root.querySelector('.tabs')!.prepend(this.thumb, this.leaving);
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
    // The controller: whether one is connected, and its setup guide.
    const choice = document.createElement('span');
    choice.className = 'choice';
    this.controllerValue.className = 'value';
    const into = arrow('›', 'Set up');
    choice.append(this.controllerValue, into);
    for (const el of [this.controllerValue, into]) el.addEventListener('click', () => this.openGuide(true));
    this.controllerRow.addEventListener('pointerenter', () => this.choose(CONTROLLER));
    this.controllerRow.append('Controller', choice);
    list.append(this.controllerRow);
    this.guide.className = 'guide';
    this.guide.innerHTML = GUIDE;
    this.guide.querySelector('.back')!.addEventListener('click', () => this.openGuide(false));
    list.parentElement!.append(this.guide);
    // Out of the browser's own Tab order and focus: the panel's keys work it (see keys).
    this.reset.type = 'button';
    this.reset.className = 'reset';
    this.reset.tabIndex = -1;
    this.reset.innerHTML = `${RESET_ICON}Reset to defaults`;
    this.reset.addEventListener('pointerdown', (e) => e.preventDefault());
    this.reset.addEventListener('click', () => this.resetAll());
    this.reset.addEventListener('pointerenter', () => this.choose(RESET));
    list.after(this.reset);
    this.render();
  }

  /** The keys pressed this frame, while the card shows (see the class). */
  keys(input: Input): void {
    const back = input.consume('shift:Tab');
    if (back) input.consume('Tab');
    const next = !back && input.consume('Tab');
    if (back || next) this.openBeside(next ? 1 : -1);
    const up = input.consume('ArrowUp');
    const down = input.consume('ArrowDown');
    const left = input.consume('ArrowLeft');
    const right = input.consume('ArrowRight');
    const enter = input.consume('Enter');
    this.showController(input.controller);
    // In the guide: left, the controller's Circle (or its back arrow) goes back to the settings. Not
    // Enter: the controller's Cross presses it, and it's the button you'd press for "any button".
    if (this.guideOpen) {
      if (input.consume('pad:Circle') || left) this.openGuide(false);
      return;
    }
    // At the tabs (on Settings, above its first setting): left and right open the tab beside,
    // round from the last to the first.
    if (this.tab !== 'settings' || this.chosen < 0) {
      if (left || right) this.openBeside(right ? 1 : -1);
      // The controls scroll by up and down, if the screen is too low for them all.
      if (this.tab === 'controls' && (up || down)) this.pages.get('controls')!.scrollBy({ top: down ? SCROLL_STEP : -SCROLL_STEP, behavior: 'smooth' });
      // Into the settings: down to the first, up round to the last.
      if (this.tab === 'settings' && (up || down)) this.choose(down ? 0 : RESET, true);
      return;
    }
    // Among the settings: up from the first, or down from the reset button, goes back to the tabs.
    if (up) this.choose(this.chosen - 1, true);
    if (down) this.choose(this.chosen === RESET ? -1 : this.chosen + 1, true);
    if (this.chosen === RESET) {
      if (enter) this.resetAll();
    } else if (this.chosen === CONTROLLER) {
      if (enter || right) this.openGuide(true);
    } else if (left || right || enter) this.step(this.chosen, left ? -1 : 1);
  }

  /** The open tab. */
  get showing(): Tab {
    return this.tab;
  }

  open(tab: Tab): void {
    // Settings opens with none of them chosen: the arrows start at the tabs.
    if (tab === 'settings' && tab !== this.tab) this.chosen = -1;
    if (tab !== 'settings') this.guideOpen = false;
    this.tab = tab;
    this.render();
  }

  /**
   * Opens the tab `by` (1 or -1) from the open one, round from the last to the first: going round,
   * rather than sliding back across the others, the toggle's thumb slides on out past its end
   * while it comes in at the other, as on a carousel.
   */
  private openBeside(by: 1 | -1): void {
    const from = TABS.indexOf(this.tab);
    const at = from + by;
    const round = at < 0 || at >= TABS.length;
    const toggle = this.thumb.parentElement!;
    if (round) {
      toggle.style.setProperty('--from', String(from));
      toggle.classList.add('jump');
    }
    this.open(TABS[(at + TABS.length) % TABS.length]);
    if (!round) return;
    // The thumb takes its new place now, without its slide (then slides again), and comes in from
    // past the end; the one leaving goes out past the other. A little over a thumb's width clears
    // the toggle's padding.
    void getComputedStyle(this.thumb).left;
    toggle.classList.remove('jump');
    const out = `translateX(${by * ROUND_SLIDE}%)`;
    const timing = { duration: 220, easing: 'ease' };
    this.thumb.animate([{ transform: `translateX(${-by * ROUND_SLIDE}%)` }, { transform: 'none' }], timing);
    this.leaving.animate([{ transform: 'none', visibility: 'visible' }, { transform: out, visibility: 'visible' }], timing);
  }

  /** Opens the controller setup guide in place of the settings, or goes back from it. */
  private openGuide(open: boolean): void {
    this.guideOpen = open;
    if (open) this.chosen = CONTROLLER;
    this.render();
  }

  /**
   * The controller as it is now (each frame while the card shows): connected or not on its row, and
   * in the guide which steps are done and the try-out's meters and buttons.
   */
  private showController(pad: Readonly<Pad>): void {
    const on = pad.name !== null;
    setText(this.controllerValue, on ? 'Connected' : 'Set up');
    this.guide.classList.toggle('connected', on);
    if (!this.guideOpen) return;
    setText(this.guide.querySelector<HTMLElement>('.found small')!, on ? pad.name! : 'Waiting…');
    const [steer, r2, l2] = this.guide.querySelectorAll<HTMLElement>('.meter > i');
    // Steering fills from the middle, toward the side it turns to (+ is left).
    steer.style.left = `${50 - Math.max(0, pad.steer) * 50}%`;
    steer.style.width = `${Math.abs(pad.steer) * 50}%`;
    r2.style.width = `${pad.throttle * 100}%`;
    l2.style.width = `${pad.brake * 100}%`;
    this.guide.querySelectorAll('.face b').forEach((b, i) => b.classList.toggle('on', pad.face[i]));
  }

  private choose(i: number, byKeys = false): void {
    this.chosen = i;
    this.chosenByKeys = byKeys;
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

  /** Puts every setting back as it starts, the button's arrow going round once. */
  private resetAll(): void {
    if (this.atDefaults()) return;
    this.settings = { ...DEFAULT_SETTINGS };
    this.reset.querySelector('svg')!.animate([{ transform: 'none' }, { transform: 'rotate(-360deg)' }], { duration: 450, easing: 'ease-in-out' });
    this.render();
    this.changed(this.settings);
  }

  private atDefaults(): boolean {
    return OPTIONS.every((option) => this.settings[option.key] === DEFAULT_SETTINGS[option.key]);
  }

  /** Where setting `option`'s value is among its values. */
  private index(option: AnyOption): number {
    return (option.values as readonly unknown[]).indexOf(this.settings[option.key]);
  }

  private render(): void {
    // The toggle's thumb slides under the open tab (see #paused .tabs).
    const toggle = this.tabs.get(this.tab)!.parentElement!;
    toggle.style.setProperty('--at', String(TABS.indexOf(this.tab)));
    // A setting chosen by the keys: they're among the settings, and the toggle steps back a little.
    toggle.classList.toggle('away', this.tab === 'settings' && this.chosen >= 0 && this.chosenByKeys);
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
    this.controllerRow.classList.toggle('chosen', this.chosen === CONTROLLER);
    this.guide.parentElement!.classList.toggle('guiding', this.guideOpen);
    this.reset.classList.toggle('chosen', this.chosen === RESET);
    this.reset.classList.toggle('spent', this.atDefaults());
    this.reset.setAttribute('aria-disabled', String(this.atDefaults()));
  }
}

/** Sets `el`'s text, only if it has changed (the guide updates every frame). */
function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

/** A step arrow: `mark`, named `label` for screen readers. */
function arrow(mark: string, label: string): HTMLElement {
  const el = document.createElement('span');
  el.className = 'step';
  el.textContent = mark;
  el.setAttribute('aria-label', label);
  return el;
}
