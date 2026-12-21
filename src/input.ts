import { Pad } from './gamepad';
import type { CarInput } from './vehicle/car';

const BLOCKED = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab']);
/** A word counts as typed (see typed) only when all of it comes within this long (ms), first letter to last. */
const TYPING_WINDOW = 700;

/** Keyboard state with edge-triggered actions, and a game controller's (see Pad), polled each frame. */
export class Input {
  private readonly held = new Set<string>();
  private readonly pad = new Pad();
  private readonly pressed = new Set<string>();
  /** The last few characters typed, and when (ms, event time). */
  private typing: { key: string; at: number }[] = [];
  /**
   * Which physical keys type which characters unshifted (see consumeShifted): from the browser's
   * layout map where it has one (Chrome, Edge), and from each key as it's pressed.
   */
  private readonly charKeys = new Map<string, Set<string>>();

  constructor() {
    const keyboard = (navigator as Navigator & { keyboard?: { getLayoutMap(): Promise<Map<string, string>> } }).keyboard;
    keyboard
      ?.getLayoutMap()
      .then((layout) => layout.forEach((key, code) => this.learn(key, code)))
      // Not allowed in some frames: the keys are learned as they're pressed instead.
      .catch(() => {});
    window.addEventListener('keydown', (e) => {
      // Typing into a form field (the dev Go to form) isn't playing.
      if (e.target instanceof HTMLInputElement) return;
      if (BLOCKED.has(e.code)) e.preventDefault();
      if (!e.repeat) {
        this.pressed.add(e.code);
        // Also by the character typed, for keys that sit in different places on different
        // layouts (the apostrophe isn't on the same physical key on US and Norwegian keyboards).
        this.pressed.add(`char:${e.key}`);
        // With Shift held at the press itself, so a quick Shift+key isn't lost if Shift is let go
        // before the frame reads it.
        if (e.shiftKey) this.pressed.add(`shift:${e.code}`);
        else if (e.key.length === 1) this.learn(e.key, e.code);
        if (e.key.length === 1) this.typing = [...this.typing, { key: e.key.toLowerCase(), at: e.timeStamp }].slice(-16);
      }
      this.held.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('blur', () => this.held.clear());
  }

  private any(...codes: string[]): boolean {
    return codes.some((c) => this.held.has(c));
  }

  /** The game controller's state as of this frame (see Pad). */
  get controller(): Readonly<Pad> {
    return this.pad;
  }

  /** Reads the game controller, at the start of each frame: its buttons press their keys (see Pad). */
  poll(): void {
    this.pad.poll((code) => this.pressed.add(code));
  }

  /**
   * The car's controls from the keys and the controller, whichever pushes harder. The brake brakes
   * while the car rolls forward and backs it up once it's stopped, all in one press (see Car);
   * Space (or Cross) locks the rear wheels while held.
   */
  car(): CarInput {
    const pad = this.pad;
    const keySteer = (this.any('KeyA', 'ArrowLeft') ? 1 : 0) - (this.any('KeyD', 'ArrowRight') ? 1 : 0);
    return {
      throttle: Math.max(this.any('KeyW', 'ArrowUp') ? 1 : 0, pad.throttle),
      brake: Math.max(this.any('KeyS', 'ArrowDown') ? 1 : 0, pad.brake),
      steer: keySteer !== 0 ? keySteer : pad.steer,
      handbrake: this.any('Space') || pad.handbrake,
      level: pad.level,
    };
  }

  /** Keeps the controller's current Circle press from sounding the horn (it left the pause). */
  quietHorn(): void {
    this.pad.quietHorn();
  }

  /** The horn: sounding while H (or Circle) is held. */
  get horn(): boolean {
    return this.any('KeyH') || this.pad.horn;
  }

  get shift(): boolean {
    return this.any('ShiftLeft', 'ShiftRight');
  }

  /** Whether `word` was just typed, all of it within TYPING_WINDOW; true once per typing. */
  typed(word: string): boolean {
    const last = this.typing.slice(-word.length);
    if (last.length < word.length || last.map((c) => c.key).join('') !== word) return false;
    if (last[last.length - 1].at - last[0].at > TYPING_WINDOW) return false;
    this.typing = [];
    return true;
  }

  /**
   * Whether the last keys typed are the start of `word` (two letters or more, but not all of it), so
   * the key just pressed may be part of typing it rather than meant on its own.
   */
  startsTyping(word: string): boolean {
    for (let n = Math.min(word.length - 1, this.typing.length); n >= 2; n--) {
      const last = this.typing.slice(-n);
      if (last.map((c) => c.key).join('') === word.slice(0, n) && last[n - 1].at - last[0].at <= TYPING_WINDOW) return true;
    }
    return false;
  }

  /**
   * True once per press of Shift with the key that types `char` (which types something else with
   * Shift, and sits in different places on different layouts). Until the browser's layout map has
   * come, or that key has been pressed without Shift, it isn't known and this is false.
   */
  consumeShifted(char: string): boolean {
    for (const code of this.charKeys.get(char) ?? []) if (this.consume(`shift:${code}`)) return true;
    return false;
  }

  private learn(char: string, code: string): void {
    let codes = this.charKeys.get(char);
    if (!codes) this.charKeys.set(char, (codes = new Set()));
    codes.add(code);
  }

  /** True once per key press: a key code (`KeyT`), a typed character as `char:'`, or `shift:KeyB` for Shift+B. */
  consume(code: string): boolean {
    return this.pressed.delete(code);
  }

  endFrame(): void {
    this.pressed.clear();
  }
}
