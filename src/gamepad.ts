/**
 * A game controller (a PlayStation DualSense or DualShock, or any pad the browser lays out in the
 * standard way): read each frame (see Pad.poll). The left stick steers (and held back levels out in
 * the air), R2 and L2 are the throttle and the brake, both by how far they're pressed, the right
 * stick turns the camera round the car (see Game); the buttons press the keys they stand for (see
 * PRESSES), so the menus and the game's own keys work as they do from the keyboard.
 */

/**
 * How far the sticks and the triggers move before they count (0..1 of their travel): a stick at
 * rest never sits quite in its middle, nor a trigger quite at its top. The rest of the travel is
 * stretched to the whole range, so there's no jump at the edge. The left stick held back (to level
 * out in the air) counts only past `level`, so a stick swept round while steering doesn't. Feel values.
 */
const DEAD = { stick: 0.12, trigger: 0.04, level: 0.4 };

/** The standard layout's buttons by place (W3C Gamepad, "standard gamepad"), named as on a PlayStation controller. */
const BUTTON = {
  cross: 0,
  circle: 1,
  square: 2,
  triangle: 3,
  l1: 4,
  r1: 5,
  l2: 6,
  r2: 7,
  options: 9,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
  touchpad: 17,
} as const;

/**
 * The key each button presses (once, as it goes down): Cross is Enter in the menus (and the
 * handbrake held, see Pad), Square the headlights, Triangle a reset, Options the pause, the
 * touchpad the camera; L1 and R1 page the pause card's tabs, the D-pad moves in it. The D-pad's
 * down is also a new car (N): N does nothing while paused, and the arrows nothing while driving.
 * Circle (the horn held, see Pad) presses a code of its own, `pad:Circle`, that only the pause card
 * reads: back, out of the pause (see Game), so a horn while driving never pauses.
 */
const PRESSES: readonly [number, string][] = [
  [BUTTON.cross, 'Enter'],
  [BUTTON.circle, 'pad:Circle'],
  [BUTTON.square, 'KeyL'],
  [BUTTON.triangle, 'KeyR'],
  [BUTTON.options, 'Escape'],
  [BUTTON.touchpad, 'KeyC'],
  [BUTTON.l1, 'shift:Tab'],
  [BUTTON.r1, 'Tab'],
  [BUTTON.up, 'ArrowUp'],
  [BUTTON.down, 'ArrowDown'],
  [BUTTON.down, 'KeyN'],
  [BUTTON.left, 'ArrowLeft'],
  [BUTTON.right, 'ArrowRight'],
];

/** `v` past its dead zone `dead`, stretched back to the full range (sign kept). */
function pastDead(v: number, dead: number): number {
  const a = Math.abs(v);
  return a <= dead ? 0 : (Math.sign(v) * (a - dead)) / (1 - dead);
}

/** The controller's state, as of the last poll: all at rest with none connected. */
export class Pad {
  /** The controller's name as the browser gives it (without the ids Chrome adds), or null with none connected. */
  name: string | null = null;
  /** +1 = left, −1 = right (as CarInput's). */
  steer = 0;
  throttle = 0;
  brake = 0;
  /** The left stick held back (0..1): levels out in the air (see CarInput.level). */
  level = 0;
  /** The right stick: + right and + down (−1..1 each). */
  lookX = 0;
  lookY = 0;
  /** Cross held. */
  handbrake = false;
  /** Circle held (unless it's still the press that left the pause, see quietHorn). */
  horn = false;
  /** Circle's press is spent (it left the pause): no horn until it's let go. */
  private hornSpent = false;
  /** The face buttons held, for the setup guide's try-out (see PauseMenu): Cross, Circle, Square, Triangle. */
  face: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  /** Which buttons were down at the last poll, to press their keys only as they go down. */
  private was: boolean[] = [];

  /** Keeps Circle's current press from sounding the horn, until it's let go. */
  quietHorn(): void {
    this.hornSpent = true;
    this.horn = false;
  }

  /** Reads the first standard-layout controller, and hands `press` the key of each button just pressed. */
  poll(press: (code: string) => void): void {
    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard');
    if (!pad) {
      this.name = null;
      this.steer = this.throttle = this.brake = this.level = this.lookX = this.lookY = 0;
      this.handbrake = this.horn = false;
      this.face = [false, false, false, false];
      this.was = [];
      return;
    }
    // Chrome adds the vendor and product ids in brackets: "DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c …)".
    this.name = pad.id.replace(/\s*\(.*$/, '') || 'Controller';
    const down = (i: number) => pad.buttons[i]?.pressed ?? false;
    for (const [i, code] of PRESSES) if (down(i) && !this.was[i]) press(code);
    this.was = pad.buttons.map((b) => b.pressed);
    // The stick's x is +1 to the right, the car's steer +1 to the left.
    this.steer = -pastDead(pad.axes[0] ?? 0, DEAD.stick);
    this.throttle = pastDead(pad.buttons[BUTTON.r2]?.value ?? 0, DEAD.trigger);
    this.brake = pastDead(pad.buttons[BUTTON.l2]?.value ?? 0, DEAD.trigger);
    // The stick's y is +1 toward you (held back).
    this.level = Math.max(0, pastDead(pad.axes[1] ?? 0, DEAD.level));
    // The right stick's dead zone is round, so swept round its rim it reads as pushed all the way
    // in every direction (each axis on its own would read the diagonals short).
    const lx = pad.axes[2] ?? 0;
    const ly = pad.axes[3] ?? 0;
    const out = Math.hypot(lx, ly);
    const k = out > DEAD.stick ? Math.min(1, (out - DEAD.stick) / (1 - DEAD.stick)) / out : 0;
    this.lookX = lx * k;
    this.lookY = ly * k;
    this.handbrake = down(BUTTON.cross);
    if (!down(BUTTON.circle)) this.hornSpent = false;
    this.horn = down(BUTTON.circle) && !this.hornSpent;
    this.face = [down(BUTTON.cross), down(BUTTON.circle), down(BUTTON.square), down(BUTTON.triangle)];
  }
}
