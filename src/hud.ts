import type * as THREE from 'three';
import { DEV_FROM_URL } from './constants';
import type { SpeedUnit } from './settings';
import { Speedometer } from './speedometer';
import type { Car } from './vehicle/car';

/**
 * The ink on the scene (the dial, the compass) is white, and dark on the snow's white: it turns
 * dark as the biome's warmth (see Biome.warmth: 0 in the snow) falls under `toDark`, white again
 * as it rises past `toLight` (apart, so it doesn't flicker at the edge). Feel values.
 */
const SNOW_INK = { toDark: 0.3, toLight: 0.4 };

/** How long photo mode shows the slow-motion badge after a change (ms). */
const SLOW_FLASH_MS = 1500;
/**
 * Where ?'s hiding each card is remembered, for the next time the game is played (this browser
 * only): the dev card (so it shows on entering dev mode until hidden there) and photo mode's.
 */
const HIDDEN_KEY = { dev: 'bouncy-car:dev-controls-hidden', photo: 'bouncy-car:photo-controls-hidden' };
/** How far the car goes (m, as the crow flies from where it was first seen) before the start's hint goes. */
const HINT_GONE_AFTER = 150;
/**
 * How long photo mode's hint shows (ms) on getting into photo mode with its card hidden (not on
 * hiding it: its keys were just in front of you).
 */
const PHOTO_HINT_MS = 5000;
/** The hints: at the start, and photo mode's. */
const HINTS = {
  start: '<span><kbd>Esc</kbd>pause and controls</span>',
  photo: '<span><kbd>Esc</kbd>leave photo mode</span><span><kbd>Enter</kbd>play and pause</span><span><kbd>?</kbd>controls</span>',
};
type Card = keyof typeof HIDDEN_KEY;

/**
 * Whether the keyboard is a Mac's: the legend's keys go by their Mac symbols there, by name
 * elsewhere. Dev only: ?keys=pc or ?keys=mac shows the other one.
 */
const KEYS = import.meta.env.DEV ? new URLSearchParams(location.search).get('keys') : null;
const MAC = KEYS ? KEYS === 'mac' : /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const SHIFT = MAC ? '⇧' : 'Shift';

/** Minimal DOM overlay: the speedometer (speed, integrity, warning lights), the new-car prompt, and the controls cards. */
export class Hud {
  private readonly dial = new Speedometer(document.getElementById('dial') as unknown as SVGSVGElement);
  private readonly prompt = document.getElementById('prompt')!;
  private readonly autopilot = document.getElementById('autopilot')!;
  private readonly paused = document.getElementById('paused')!;
  private readonly slow = document.getElementById('slow')!;
  private readonly toastBox = document.getElementById('toast')!;
  private readonly inspect = document.getElementById('inspect')!;
  private readonly where = document.getElementById('where')!;
  private readonly splits = document.getElementById('splits')!;
  private readonly legend = document.getElementById('legend')!;
  private readonly devLegend = document.getElementById('dev-legend')!;
  private readonly hint = document.getElementById('hint')!;
  private hintShows: keyof typeof HINTS | null = null;
  /** Whether photo mode's hint is still up (see PHOTO_HINT_MS). */
  private photoHintUp = false;
  private photoHintTimer: number | undefined;
  /** Where the car was first seen, for the hint (see HINT_GONE_AFTER); null once it's gone. */
  private hintFrom: THREE.Vector3 | null | undefined;
  private readonly goto = document.getElementById('goto') as HTMLFormElement;
  private readonly root = document.getElementById('hud')!;
  private darkInk = false;
  private padShown = false;
  private devMode = DEV_FROM_URL;
  private photo = false;
  /** Whether the pause card shows (see setPaused). */
  private pausedNow = false;
  /** ? hides the card in front of you until pressed again, each on its own (see toggleLegend). */
  private readonly hidden: Record<Card, boolean> = {
    dev: readHidden(HIDDEN_KEY.dev),
    photo: readHidden(HIDDEN_KEY.photo),
  };
  private toastTimer: number | undefined;
  private slowFlashTimer: number | undefined;

  constructor() {
    for (const key of document.querySelectorAll('kbd[data-key="shift"]')) key.textContent = SHIFT;
    this.showLegend();
  }

  /** Shows a short message mid-screen for a couple of seconds. */
  toast(text: string): void {
    this.toastBox.textContent = text;
    this.toastBox.classList.add('visible');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastBox.classList.remove('visible'), 2200);
  }

  /** In photo mode, where the UI is hidden, shows the slow-motion badge for a moment (on toggling it on or changing speed). */
  flashSlowMotion(): void {
    this.slow.classList.add('flash');
    clearTimeout(this.slowFlashTimer);
    this.slowFlashTimer = window.setTimeout(() => this.slow.classList.remove('flash'), SLOW_FLASH_MS);
  }

  /** Shows the slow-motion speed (e.g. '¼×'), or hides the badge with null. */
  setSlowMotion(label: string | null): void {
    this.slow.classList.toggle('visible', label !== null);
    if (label !== null && this.slow.textContent !== `SLOW ${label}`) this.slow.textContent = `SLOW ${label}`;
  }

  /** Shows the inspection view's legend, or hides it with null. */
  setInspect(legend: { title: string; entries: { colour: string; label: string }[] } | null): void {
    this.inspect.classList.toggle('visible', legend !== null);
    if (!legend) return;
    this.inspect.replaceChildren();
    const title = document.createElement('strong');
    title.textContent = `Inspect: ${legend.title} (I next, ${MAC ? '⇧I' : 'Shift+I'} back)`;
    this.inspect.append(title);
    for (const { colour, label } of legend.entries) {
      const row = document.createElement('div');
      row.className = 'row';
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.style.background = colour;
      row.append(swatch, label);
      this.inspect.append(row);
    }
  }

  /** Dev mode on or off: its shortcuts' legend, and where the car is. */
  setDevMode(on: boolean): void {
    this.devMode = on;
    if (!on) this.where.hidden = this.splits.hidden = true;
    this.showLegend();
  }

  /**
   * Dev: asks where to go, starting from `start` m downhill and `x` m across (where the car is), and
   * hands the answer to `go`. Enter goes; Esc, J again or clicking away cancels.
   */
  askWhere(start: number, x: number, go: (start: number, x: number) => void): void {
    const form = this.goto;
    const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
    field('start').value = String(start);
    field('x').value = String(x);
    form.hidden = false;
    field('start').select();
    const close = () => {
      form.hidden = true;
      form.onsubmit = form.onkeydown = form.onfocusout = null;
      (document.activeElement as HTMLElement | null)?.blur();
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      const s = Number(field('start').value);
      const across = Number(field('x').value);
      close();
      if (Number.isFinite(s) && Number.isFinite(across)) go(s, across);
    };
    form.onfocusout = (e: FocusEvent) => {
      if (!form.contains(e.relatedTarget as Node | null)) close();
    };
    form.onkeydown = (e) => {
      // A form with two fields and no button doesn't submit on Enter by itself.
      if (e.key === 'Enter') {
        e.preventDefault();
        form.requestSubmit();
      } else if (e.key === 'Escape' || e.code === 'KeyJ') {
        e.preventDefault();
        close();
      }
    };
  }

  /** Dev: where the car is (see Game.describeWhere), and the split timer's line (see SplitTimer; empty hides it). */
  setWhere(text: string, splits: string): void {
    this.where.hidden = false;
    if (this.where.textContent !== text) this.where.textContent = text;
    this.splits.hidden = !splits;
    if (this.splits.textContent !== splits) this.splits.textContent = splits;
  }

  /** Turns the ink on the scene dark on the snow, white again out of it, by the biome's `warmth` (see SNOW_INK). */
  followGround(warmth: number): void {
    const dark = this.darkInk ? warmth < SNOW_INK.toLight : warmth < SNOW_INK.toDark;
    if (dark === this.darkInk) return;
    this.darkInk = dark;
    this.root.classList.toggle('dark-ink', dark);
  }

  /** The crash cam's shot (see Game.crashed): letterboxed, the rest of the HUD out of the way. */
  setCrashCam(on: boolean): void {
    this.root.classList.toggle('crash-cam', on);
  }

  /** With a game controller connected, how to do things shows its buttons in place of the keys (see #hud.pad). */
  setController(connected: boolean): void {
    if (connected === this.padShown) return;
    this.padShown = connected;
    this.root.classList.toggle('pad', connected);
  }

  /** Shows speeds in `unit` (see Settings.speedUnit). */
  setSpeedUnit(unit: SpeedUnit): void {
    this.dial.setUnit(unit);
  }

  setPaused(paused: boolean): void {
    this.paused.classList.toggle('visible', paused);
    this.root.classList.toggle('paused', paused);
    this.pausedNow = paused;
    if (paused) this.hintFrom = null;
    this.showLegend();
  }

  /** Lights up the photo camera's mode on its card (see PhotoLock). */
  /** Lights up the dev card's rows for the settings that are on now (rows by `data-dev`). */
  setDevActive(on: Record<string, boolean>): void {
    for (const row of this.devLegend.querySelectorAll<HTMLElement>('[data-dev]')) row.classList.toggle('active', !!on[row.dataset.dev!]);
  }

  setPhotoLock(lock: string): void {
    for (const row of this.legend.querySelectorAll<HTMLElement>('[data-lock]')) row.classList.toggle('active', row.dataset.lock === lock);
  }

  /** Photo mode hides all the UI but its controls (and an error report). */
  setPhotoMode(on: boolean): void {
    document.getElementById('hud')!.classList.toggle('photo', on);
    this.photo = on;
    if (on) this.flashPhotoHint();
    this.showLegend();
  }

  /** Puts photo mode's hint up for a moment (it shows only with the card hidden). */
  private flashPhotoHint(): void {
    this.photoHintUp = true;
    clearTimeout(this.photoHintTimer);
    this.photoHintTimer = window.setTimeout(() => {
      this.photoHintUp = false;
      this.showLegend();
    }, PHOTO_HINT_MS);
  }

  /**
   * ?: hides or shows the card in front of you, and remembers it: photo mode's in photo mode, else
   * the dev card (see Game for ? outside both).
   */
  toggleLegend(): void {
    const card: Card = this.photo ? 'photo' : 'dev';
    this.hidden[card] = !this.hidden[card];
    try {
      localStorage.setItem(HIDDEN_KEY[card], this.hidden[card] ? '1' : '0');
    } catch {
      // Storage can be off (private windows, blocked site data): it's only forgotten on reload.
    }
    this.showLegend();
  }

  /**
   * One card at a time in the bottom left corner: at the start a hint of where the controls are
   * (until the car has gone a little way, or the game is paused); in photo mode its own controls,
   * with how to get out and play on (or, with it hidden, its keys as a hint for a moment); in dev
   * mode the dev shortcuts (but not in photo mode). Each card stays hidden once ? hid it.
   */
  private showLegend(): void {
    // In photo mode with its card hidden, the hint tells its keys instead, for a moment.
    const photoHint = this.photo && this.hidden.photo && this.photoHintUp;
    const start = !this.devMode && !this.photo && !this.pausedNow && this.hintFrom !== null;
    // The words stay as they were while it fades out.
    const shows = photoHint ? 'photo' : start ? 'start' : null;
    if (shows && shows !== this.hintShows) this.hint.innerHTML = HINTS[shows];
    if (shows) this.hintShows = shows;
    this.hint.classList.toggle('visible', shows !== null);
    this.legend.classList.toggle('visible', this.photo && !this.hidden.photo);
    this.devLegend.classList.toggle('visible', this.devMode && !this.hidden.dev);
  }

  /** @param dragging the handbrake is set with the player on the throttle (see Pedals): its light blinks */
  update(car: Car, autopilot: boolean, dragging: boolean): void {
    if (this.hintFrom === undefined) this.hintFrom = car.position.clone();
    else if (this.hintFrom && car.position.distanceTo(this.hintFrom) > HINT_GONE_AFTER) {
      this.hintFrom = null;
      this.showLegend();
    }
    this.autopilot.classList.toggle('visible', autopilot);
    const pct = Math.round(car.integrity * 100);
    this.dial.update({
      kmh: Math.abs(car.forwardSpeed) * 3.6,
      topKmh: car.cfg.engine.maxSpeed * 3.6,
      integrity: car.integrity,
      level: pct > 60 ? 'ok' : pct > 25 ? 'warn' : 'bad',
      handbrake: car.lastInput.handbrake,
      dragging,
      engineDead: !car.engineAlive,
      wheelsLost: car.wheelsLost,
    });
    this.prompt.classList.toggle('visible', !car.engineAlive);
  }
}

/** Whether the controls cards were hidden last time, under `key` (see HIDDEN_KEY). */
function readHidden(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}
