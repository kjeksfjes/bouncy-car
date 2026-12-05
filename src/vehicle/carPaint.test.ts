import { colornames } from 'color-name-list';
import { describe, expect, it } from 'vitest';
import { PAINT, isDark, newPaint, paintDistance } from './carPaint';
import { PaintNames } from './paintNames';

const PLAYER = '#d39b2a';

describe('newPaint', () => {
  it('keeps a full road of AI cars clear of each other and of the player, with one dark one at most', () => {
    for (let road = 0; road < 200; road++) {
      const paints: string[] = [];
      for (let i = 0; i < 4; i++) paints.push(newPaint(PLAYER, paints));
      expect(paints.filter(isDark).length).toBeLessThanOrEqual(1);
      for (const [i, a] of paints.entries()) {
        expect(a).toMatch(/^#[0-9a-f]{6}$/);
        expect(paintDistance(a, PLAYER)).toBeGreaterThanOrEqual(PAINT.fromPlayer);
        for (const b of paints.slice(i + 1)) expect(paintDistance(a, b)).toBeGreaterThanOrEqual(PAINT.distinct);
      }
    }
  });
});

describe('PaintNames', () => {
  const names = new PaintNames(colornames);

  it('names a colour that has a name of its own by one of exactly that colour', () => {
    for (const named of [colornames[1234], colornames[20000]]) {
      const name = names.nameOf(named.hex);
      expect(colornames.find((c) => c.name === name)!.hex).toBe(named.hex);
    }
  });

  it('never repeats a name already taken', () => {
    const taken = new Set<string>();
    for (let i = 0; i < 4; i++) taken.add(names.nameOf('#1f3a6b', taken));
    expect(taken.size).toBe(4);
  });
});
