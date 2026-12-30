import { IDLE_RPM, SHIFT_RPM } from './engineRevs';

/**
 * How the player's engine turns, for its sound: revs, gear and load worked out from what the car
 * does. It only listens to the physics, which has no gearbox of its own. Feel values.
 */
const D = {
  idle: IDLE_RPM + 100,
  /** Top speed (m/s) of each gear, and of reverse: closer together than GEAR_TOPS, so a shift is a step and not a plunge. */
  gears: [13, 21, 32, 47, 70],
  reverse: 14,
  /**
   * The clutch slips at a standstill: full throttle holds the revs up by `launch` rpm, which the
   * road takes over bit by bit, all of it at `grip` × the revs it started from.
   */
  launch: 1900,
  grip: 1.6,
  /** Shifts up at SHIFT_RPM on full throttle, from `shiftUp` on hardly any; off the throttle it holds its gear up to `hold`. */
  shiftUp: 3200,
  hold: 6000,
  /** Shifts down once the lower gear would turn slower than this: off the throttle, and on full. */
  shiftDown: [2300, 3900] as const,
  /**
   * A shift: the revs glide from one gear's to the next's over `time` s, the throttle easing to
   * `ease` of what it was on the way; and the least time from one shift to the next (s).
   */
  shift: { time: 0.32, ease: 0.35, apart: 0.7 },
  /** Wheelspin raises the revs by at most this share of the shift point's, coming and going at `spinRate` (1/s). */
  spin: 0.25,
  spinRate: 6,
  /**
   * Off the ground the wheels keep turning in gear, so the revs stay near what they were: they climb
   * by up to `up` rpm at full throttle and sink by up to `down` of themselves with it shut, at `rate` (1/s).
   */
  air: { up: 500, down: 0.15, rate: 1.6, load: 0.7 },
  /** How quickly the revs follow the road (1/s), and in neutral, up and down. */
  geared: 11,
  freeUp: 4.5,
  freeDown: 1.7,
  freeLoad: 0.45,
  /** A dying engine winds down (1/s). */
  dying: 1.5,
  /** How hard engine braking twists the engine on its mounts, against pulling flat out. */
  held: 0.35,
  /** Out of gear only its revs changing twist it: this fast (rpm/s) as much as pulling flat out. Full throttle from idle starts at about 21000. */
  kick: 30000,
  /** How quickly the load comes and goes with the throttle (1/s). */
  loadUp: 10,
  loadDown: 9,
};

/** What the car does, as the drivetrain needs it. */
export interface DriveInput {
  /** Speed along its nose (m/s, − backing), and how much faster its driven wheels turn than that (m/s). */
  speed: number;
  spin: number;
  /** 0..1, whichever way it drives. */
  throttle: number;
  /** Its wheels are on the ground. */
  grounded: boolean;
  /** Out of gear: the throttle revs the engine freely (dev: see engineLab). */
  neutral: boolean;
  /** The pedal down drives it backwards. */
  reverse: boolean;
  alive: boolean;
}

export class Drivetrain {
  rpm = D.idle;
  /** How hard the engine works: 0 on a shut throttle .. 1 pulling flat out. */
  load = 0;
  /** How hard the car drives the engine, its throttle shut (engine braking), 0..1. */
  overrun = 0;
  gear = 0;
  /** The gear it's shifting from, how far the shift has come (1: done), and the time since it began (s). */
  private from = 0;
  private shifted = 1;
  private since = Infinity;
  private spin = 0;
  private reverse = false;
  /** Out of gear, how fast its revs change (rpm/s); null in gear. */
  private revving: number | null = null;
  /** How far the revs have drifted from the road's, off the ground (rpm). */
  private drift = 0;

  /**
   * How hard the engine twists on its mounts, against the crankshaft: 1 flat out in first gear, less
   * in the higher ones, which turn the propeller shaft with less force; below 0 as the car drives the
   * engine, or in reverse. Out of gear it kicks as the revs climb, the other way as they fall, and
   * settles as they steady.
   */
  get twist(): number {
    if (this.revving !== null) return this.revving / D.kick;
    return (this.load - D.held * this.overrun) * (this.reverse ? -D.gears[0] / D.reverse : D.gears[0] / D.gears[this.gear]);
  }

  update(dt: number, d: DriveInput): void {
    const ease = (rate: number) => 1 - Math.exp(-rate * dt);
    const speed = Math.abs(d.speed);
    const backing = d.speed < -0.5;
    // Into reverse with the pedal, before the car has begun to roll back; off the pedals, by how it
    // rolls, once the engine has stopped pulling: a car held on a steep hill goes on and off them.
    if (d.throttle >= 0.05) this.reverse = d.reverse;
    else if (this.load < 0.05) this.reverse = backing;
    this.since += dt;
    this.shifted = Math.min(1, this.shifted + dt / D.shift.time);
    if (backing) this.gear = this.from = 0;
    else if (d.grounded && !d.neutral && this.since > D.shift.apart) this.changeGear(speed, d.throttle);

    // Rpm per m/s, gliding from gear to gear.
    const ratio = (gear: number) => SHIFT_RPM / (backing ? D.reverse : D.gears[gear]);
    const t = this.shifted;
    const glide = t * t * (3 - 2 * t);
    const perSpeed = ratio(this.from) + (ratio(this.gear) - ratio(this.from)) * glide;
    this.spin += ((d.grounded ? Math.max(0, d.spin) : 0) - this.spin) * ease(D.spinRate);
    const road = speed * perSpeed + Math.min(D.spin * SHIFT_RPM, this.spin * perSpeed);
    const drift = d.grounded ? 0 : d.throttle > 0.05 ? D.air.up * d.throttle : -D.air.down * road;
    this.drift += (drift - this.drift) * ease(d.grounded ? D.geared : D.air.rate);

    const clutch = D.idle + D.launch * d.throttle;
    const turned = Math.max(0, road + this.drift);
    let target = Math.min(D.hold, turned + clutch * Math.max(0, 1 - turned / (clutch * D.grip)));
    let rate = D.geared;
    if (d.neutral) {
      target = D.idle + (SHIFT_RPM - D.idle) * d.throttle;
      rate = target > this.rpm ? D.freeUp : D.freeDown;
    }
    if (!d.alive) [target, rate] = [0, D.dying];
    this.revving = d.neutral ? (target - this.rpm) * rate : null;
    this.rpm += (target - this.rpm) * ease(rate);

    const dip = 1 - (1 - D.shift.ease) * Math.sin(Math.PI * t);
    const open = d.alive ? d.throttle * dip * (d.neutral ? D.freeLoad : d.grounded ? 1 : D.air.load) : 0;
    this.load += (open - this.load) * ease(open > this.load ? D.loadUp : D.loadDown);
    const driven = d.alive && d.grounded && !d.neutral && d.throttle < 0.05 ? Math.min(1, Math.max(0, (this.rpm - 1500) / 3000)) : 0;
    this.overrun += (driven - this.overrun) * ease(6);
  }

  /** By the car's own speed, not its wheels': spinning them doesn't change gear. */
  private changeGear(speed: number, throttle: number): void {
    const revsIn = (gear: number) => (speed / D.gears[gear]) * SHIFT_RPM;
    const up = throttle < 0.05 ? D.hold : D.shiftUp + (SHIFT_RPM - D.shiftUp) * Math.sqrt(throttle);
    const downAt = D.shiftDown[0] + (D.shiftDown[1] - D.shiftDown[0]) * throttle;
    if (this.gear < D.gears.length - 1 && revsIn(this.gear) >= up * 0.99) this.shift(1);
    else if (this.gear > 0 && revsIn(this.gear - 1) < downAt) this.shift(-1);
  }

  private shift(by: 1 | -1): void {
    this.from = this.gear;
    this.gear += by;
    this.shifted = 0;
    this.since = 0;
  }
}
