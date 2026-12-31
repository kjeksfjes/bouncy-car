import { describe, expect, it } from 'vitest';
import { hoodCarried, hingePose, LINKAGE, type Point } from './hoodLinkage';

const apart = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** The hood's angles from shut to as far as its hinge goes (see hingesFor). */
const angles = Array.from({ length: 26 }, (_, i) => i * 0.05);

describe('hood linkage', () => {
  it('opens as far as the hood does with every part keeping its length', () => {
    for (const angle of angles) {
      const pose = hingePose(angle);
      expect(pose.open).toBeCloseTo(angle);
      expect(apart(pose.knee, pose.front)).toBeCloseTo(LINKAGE.link);
      expect(apart(pose.front, pose.back)).toBeCloseTo(LINKAGE.strap);
      expect(apart(pose.pin, pose.back)).toBeCloseTo(LINKAGE.short);
    }
  });

  it('never carries the hood’s rear edge back or down into the cowl', () => {
    for (const angle of angles) {
      const [back, up] = hoodCarried(angle, [-0.8, 1.037]);
      expect(back).toBeLessThan(0.001);
      expect(up).toBeGreaterThan(-0.001);
    }
  });
});
