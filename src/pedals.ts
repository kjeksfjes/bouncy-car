import type { CarInput } from './vehicle/car';

/** When the brake and the handbrake stay on (speeds in km/h). By feel. */
export const PEDALS = {
  /** A brake press during which the car has gone forward this fast only stops it: backing up takes a new press. */
  stopOnlyFrom: 50,
  /** The handbrake held for `hold` s, no faster than `setBelow` and off the throttle, stays on. */
  setBelow: 20,
  hold: 0.5,
};

/**
 * The player's brake and handbrake, between the keys and the car: what a press does depends on how
 * fast the car has gone during it, and the handbrake can be set, to stay on until it's pressed again.
 */
export class Pedals {
  /** The fastest the car has gone forward during this brake press (km/h). */
  private fastest = 0;
  /** The handbrake is set: on without being held. */
  private set = false;
  /** Its button was held last time, how long it has counted toward setting it (s), and whether this press let it off (it does nothing more). */
  private held = false;
  private heldFor = 0;
  private spent = false;
  private dragged = false;

  /** The handbrake is set and the player is on the throttle: probably forgotten. */
  get dragging(): boolean {
    return this.dragged;
  }

  /**
   * What the car is told, from the player's controls as pressed.
   * @param dt real time (s): slow motion doesn't make a press longer
   * @param forward the car's speed the way it faces (m/s, − backing)
   * @param speed its speed whichever way it's going (m/s): sliding sideways isn't standing still
   */
  apply(dt: number, input: CarInput, forward: number, speed: number): CarInput {
    if (input.brake > 0) this.fastest = Math.max(this.fastest, forward * 3.6);
    if (input.handbrake) {
      if (!this.held && this.set) {
        this.set = false;
        this.spent = true;
      }
      const counts = !this.spent && input.throttle === 0 && speed * 3.6 <= PEDALS.setBelow;
      this.heldFor = counts ? this.heldFor + dt : 0;
      if (this.heldFor >= PEDALS.hold) this.set = true;
    }
    this.follow(input);
    this.dragged = this.set && input.throttle > 0;
    return {
      ...input,
      handbrake: this.set || (input.handbrake && !this.spent),
      parked: this.set,
      holdStill: input.brake > 0 && this.fastest >= PEDALS.stopOnlyFrom,
    };
  }

  /** Follows what's held without driving (paused), so a button pressed there isn't a new press after. */
  follow(input: CarInput): void {
    if (input.brake === 0) this.fastest = 0;
    this.held = input.handbrake;
    if (!input.handbrake) {
      this.heldFor = 0;
      this.spent = false;
    }
  }

  /** Lets the handbrake off: the car is put somewhere new, or someone else drives. */
  release(): void {
    this.set = this.dragged = false;
    this.heldFor = 0;
  }
}
