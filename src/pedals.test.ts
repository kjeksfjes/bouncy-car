import { describe, expect, it } from 'vitest';
import { PEDALS, Pedals } from './pedals';
import type { CarInput } from './vehicle/car';

const DT = 1 / 60;
const FAST = (PEDALS.stopOnlyFrom + 5) / 3.6;
const SLOW = (PEDALS.setBelow - 5) / 3.6;
const press = (p: Partial<CarInput>): CarInput => ({ throttle: 0, brake: 0, steer: 0, handbrake: false, ...p });

/** Holds `input` for `seconds` at `forward` m/s (`speed` over all), and gives what the car was last told. */
function hold(pedals: Pedals, input: Partial<CarInput>, seconds: number, forward: number, speed = Math.abs(forward)): CarInput {
  let out = press({});
  for (let t = 0; t < seconds; t += DT) out = pedals.apply(DT, press(input), forward, speed);
  return out;
}

describe('the brake', () => {
  it('holds the car still after stopping it from speed, until a new press', () => {
    const p = new Pedals();
    hold(p, { brake: 1 }, 0.5, FAST);
    expect(hold(p, { brake: 1 }, 2, 0).holdStill).toBe(true);
    hold(p, {}, 0.1, 0);
    expect(hold(p, { brake: 1 }, 0.1, 0).holdStill).toBe(false);
  });

  it('runs into reverse from a lower speed, unless the car speeds up during the press', () => {
    const p = new Pedals();
    expect(hold(p, { brake: 1 }, 0.5, SLOW).holdStill).toBe(false);
    hold(p, { brake: 1 }, 0.5, FAST);
    expect(hold(p, { brake: 1 }, 0.5, -SLOW).holdStill).toBe(true);
  });
});

describe('the handbrake', () => {
  const HOLD = PEDALS.hold + 0.1;

  it('stays on once held at low speed, and comes off at the next press for all of it', () => {
    const p = new Pedals();
    hold(p, { handbrake: true }, HOLD, SLOW);
    expect(hold(p, {}, 1, 0).handbrake).toBe(true);
    expect(hold(p, { handbrake: true }, HOLD * 2, 0).handbrake).toBe(false);
    expect(hold(p, {}, 0.1, 0).handbrake).toBe(false);
  });

  it('is only on while held in a short press, at speed, sliding sideways or on the throttle', () => {
    const cases: [Partial<CarInput>, number, number, number][] = [
      [{ handbrake: true }, PEDALS.hold / 2, SLOW, SLOW],
      [{ handbrake: true }, HOLD, FAST, FAST],
      [{ handbrake: true }, HOLD, 0, FAST],
      [{ handbrake: true, throttle: 1 }, HOLD, SLOW, SLOW],
    ];
    for (const [input, seconds, forward, speed] of cases) {
      const p = new Pedals();
      expect(hold(p, input, seconds, forward, speed).handbrake).toBe(true);
      expect(hold(p, {}, 0.1, forward, speed).handbrake).toBe(false);
    }
  });

  it('stays set through a press begun in the pause', () => {
    const p = new Pedals();
    hold(p, { handbrake: true }, HOLD, 0);
    hold(p, {}, 0.1, 0);
    p.follow(press({ handbrake: true }));
    hold(p, { handbrake: true }, 0.1, 0);
    expect(hold(p, {}, 0.1, 0).handbrake).toBe(true);
  });
});
