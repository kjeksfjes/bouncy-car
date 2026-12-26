import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { FrameTimes, HITCH, type FrameState } from './frameTimes';

beforeEach(() => void vi.useFakeTimers({ toFake: ['performance'] }));
afterEach(() => void vi.useRealTimers());

const state: FrameState = { paused: false, t: 0, x: 0, z: 0, speed: 0, steps: 1, counts: {} };
const spend = (ms: number) => vi.advanceTimersByTime(ms);

/** Plays usual 16 ms frames, then one of `ms` in which `work` is done. */
function play(times: FrameTimes, ms: number, work: () => void, last = state): void {
  let now = 0;
  for (let i = 0; i < HITCH.recent; i++, now += 16) {
    times.begin(now);
    times.end(state);
  }
  times.begin(now);
  work();
  times.end(last);
  times.begin(now + ms);
}

test('a hitch tells what its time went to, each moment counted once', () => {
  const times = new FrameTimes();
  times.on = true;
  play(times, 50, () => {
    times.part('ground');
    spend(4);
    times.time('bridge', () => {
      spend(20);
      times.note('bridge, 100 m');
      times.time('colliders', () => spend(7));
    });
    spend(1);
  });
  expect(times.hitches).toHaveLength(1);
  expect(times.hitches[0]).toMatchObject({ ms: 50, usual: 16, work: 32, unexplained: 18, parts: { bridge: 20, colliders: 7, ground: 5 }, news: ['bridge, 100 m'] });
});

test('usual frames, paused ones and ones out of sight are no hitches', () => {
  const times = new FrameTimes();
  times.on = true;
  play(times, 17, () => {});
  play(times, 500, () => {}, { ...state, paused: true });
  play(times, 500, () => times.skip());
  expect(times.hitches).toHaveLength(0);
});
