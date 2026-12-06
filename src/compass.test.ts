import { describe, expect, it } from 'vitest';
import { spread } from './compass';

describe('spread', () => {
  it('leaves points far enough apart where they are', () => {
    expect(spread([-50, 0, 40], 8, -100, 100)).toEqual([-50, 0, 40]);
  });

  it('sets crowding points side by side, centred on where they want to be', () => {
    expect(spread([10, 12], 8, -100, 100)).toEqual([7, 15]);
  });

  it('merges runs that crowd once spread', () => {
    expect(spread([0, 0, 9], 8, -100, 100)).toEqual([-5, 3, 11]);
  });

  it('stacks points at an end inward from it', () => {
    expect(spread([-100, -100, -100], 8, -100, 100)).toEqual([-100, -92, -84]);
    expect(spread([100, 100], 8, -100, 100)).toEqual([92, 100]);
  });
});
