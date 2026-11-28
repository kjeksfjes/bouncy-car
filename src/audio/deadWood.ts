import { between, lerp, Render, scaled, sizePitch, vary } from './cactus';

/**
 * A dead tree knocked and snapping (see DeadTreeBreaks). Its wood is dry, light and cracked through,
 * so it's hollow: struck, it gives a short dull knock that rings a little (a few woody modes, no
 * wet thump); snapping, the fibres give way at once in a sharp, dry crack, and the trunk's weight
 * goes with a short thud (by ear: crackles after the crack, splinters or the break tearing on,
 * sounded wrong).
 *
 * Rendered as the cacti's sounds are (see Render in cactus.ts). Feel values: change freely. Each
 * layer: its centre (Hz, gliding to `to` if set), Q (low: a dull thump; high: a pitched ring),
 * attack and decay (s, to −60 dB) and level (of the sound's peak).
 * - `knock`: `body` (the trunk's knock), `modes` (the hollow wood ringing) and `click` (the hit).
 * - `snap`: `crack` (the instant it gives, with `crackBody` under it), `modes` (the wood ringing
 *   with it) and `weight`.
 * - `land`: a fallen piece striking the ground: `body` (its weight), `modes` (the hollow wood) and
 *   `rattle` (its limbs knocking, that many, light .. full, over `spread` s). In sand, which gives:
 *   its ring × `sand`, and nothing above `sandLow` Hz.
 * - `level`: each sound's peak from a light to a full hit.
 */
export const DEAD_WOOD_SOUND = {
  knock: {
    body: { f: 240, to: 200, q: 2, attack: 0.002, decay: 0.07, level: 1 },
    modes: [
      { f: 520, q: 12, attack: 0.0005, decay: 0.09, level: 0.6 },
      { f: 870, q: 14, attack: 0.0005, decay: 0.07, level: 0.45 },
      { f: 1450, q: 16, attack: 0.0005, decay: 0.045, level: 0.3 },
    ],
    click: { f: 2600, q: 0.8, attack: 0.0004, decay: 0.012, level: 0.5 },
  },
  snap: {
    crack: { f: 1900, q: 1, attack: 0.0003, decay: 0.03, level: 1 },
    crackBody: { f: 700, q: 1.2, attack: 0.0005, decay: 0.07, level: 0.8 },
    modes: [
      { f: 480, q: 10, attack: 0.0005, decay: 0.12, level: 0.55 },
      { f: 810, q: 12, attack: 0.0005, decay: 0.09, level: 0.45 },
      { f: 1350, q: 14, attack: 0.0005, decay: 0.06, level: 0.35 },
    ],
    weight: { f: 180, to: 140, q: 1, attack: 0.003, decay: 0.14, level: 0.6 },
  },
  land: {
    body: { f: 150, to: 120, q: 1.2, attack: 0.002, decay: 0.12, level: 1 },
    modes: [
      { f: 330, q: 8, attack: 0.0005, decay: 0.1, level: 0.5 },
      { f: 560, q: 10, attack: 0.0005, decay: 0.08, level: 0.4 },
      { f: 910, q: 12, attack: 0.0005, decay: 0.05, level: 0.25 },
    ],
    rattle: { band: [700, 1600], q: 8, decay: [0.02, 0.04], level: 0.35, count: [1, 5], spread: 0.12 },
    sand: 0.35,
    sandLow: 500,
  },
  level: { knock: [0.25, 0.85], snap: [0.6, 1], land: [0.15, 0.75] } as Record<string, readonly [number, number]>,
};

/** A dead tree knocked, `k` 0..1 how hard, its trunk `size` m in radius: a thicker one a little deeper. `pitch` below 1 is slow motion. */
export function deadWoodKnock(ctx: BaseAudioContext, out: AudioNode, k: number, size: number, pitch = 1): void {
  const K = DEAD_WOOD_SOUND.knock;
  const s = sizePitch(size);
  const r = new Render(ctx, 0.3);
  r.band(0, scaled(K.body, s));
  for (const m of K.modes) r.band(0, m, s * vary());
  r.band(0, K.click);
  r.play(out, lerp(DEAD_WOOD_SOUND.level.knock, k), pitch);
}

/** A dead tree snapping, `k` 0..1 how hard (just enough .. twice that), its trunk `size` m in radius. */
export function deadWoodSnap(ctx: BaseAudioContext, out: AudioNode, k: number, size: number, pitch = 1): void {
  const S = DEAD_WOOD_SOUND.snap;
  const s = sizePitch(size);
  const r = new Render(ctx, 0.5);
  r.band(0, S.crack);
  r.band(0, scaled(S.crackBody, s));
  for (const m of S.modes) r.band(0, m, s * vary());
  r.band(0, scaled(S.weight, s));
  r.play(out, lerp(DEAD_WOOD_SOUND.level.snap, k), pitch);
}

/** What a dead tree's fallen piece lands on: soft sand, or firmer ground. */
export type DeadWoodLanding = 'sand' | 'ground';

/** A fallen piece of dead tree landing on `on`, `k` 0..1 how hard, its trunk `size` m in radius. */
export function deadWoodLand(ctx: BaseAudioContext, out: AudioNode, k: number, size: number, on: DeadWoodLanding, pitch = 1): void {
  const L = DEAD_WOOD_SOUND.land;
  const s = sizePitch(size);
  const soft = on === 'sand';
  const r = new Render(ctx, 0.4);
  r.band(0, { ...scaled(L.body, s), low: soft ? L.sandLow : undefined });
  for (const m of L.modes) r.band(0, { ...m, level: m.level * (soft ? L.sand : 1), low: soft ? L.sandLow : undefined }, s * vary());
  const rattles = Math.round(lerp(L.rattle.count, k));
  for (let i = 0; i < rattles; i++) {
    r.band(0.01 + Math.random() * L.rattle.spread, { f: between(L.rattle.band), q: L.rattle.q, attack: 0.0004, decay: between(L.rattle.decay), level: L.rattle.level * (soft ? L.sand : 1) * (0.5 + Math.random() * 0.5) });
  }
  r.play(out, lerp(DEAD_WOOD_SOUND.level.land, k), pitch);
}
