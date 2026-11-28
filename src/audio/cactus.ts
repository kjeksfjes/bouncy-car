/**
 * Cacti struck, broken and landing (see CactusBreaks). A big cactus is a stem of wet flesh under a
 * waxy skin, stiffened by woody ribs inside and covered in spines: struck, the flesh soaks the hit
 * up (a heavy thump, no ring) and the skin slaps, the ribs give a short dull knock and the spines
 * scratch whatever hit them. Breaking, the skin and ribs snap, the ribs crack on one by one as the
 * fibres tear apart, and the flesh squelches as it parts. A piece landing is a heavy, wet thud (on
 * sand, with the sand's hiss).
 *
 * Each sound is rendered sample by sample into one buffer (a few dozen noise bands: cheaper than a
 * node graph each), every layer noise through a resonance (see addBand), scaled to its own peak.
 *
 * Feel values: change freely. Each layer: its centre (Hz, gliding to `to` if set), Q (low: a dull
 * thump; high: a pitched ring), attack and decay (s, to −60 dB) and level (of the sound's peak).
 * Everything under `lowCut` Hz is cut: small speakers can't play it, and it only booms.
 * - `knock`: `body` (the stem's weight), `slap` (the skin), `rib` (a woody knock) and `spines` (a
 *   few scratches in `band` Hz over `spread` s, `count` light .. full).
 * - `snap`: `crack` (the instant the skin and ribs give), `ribs` (that many more rib cracks over
 *   `spread` s), `tear` (fibres parting: `rate` a second at first, halving every `halfLife` s;
 *   longer for a harder break), `squelch` (the wet flesh) and `weight`. By ear: the tear and the squelch only a
 *   dash under the rest (any more, and it splashes).
 * - `land`: on firm ground or a cactus, `thud`, `slap` and `grains` (spines, on a cactus). On sand
 *   (`sand`), which gives way under it: a muffled thud (`low` and `body`, nothing above their `low`
 *   Hz: like a heavy bag dropped in sand), a firmer one over it (`firm`), and the sand packing
 *   under it (`crunch`, a dense grit: `rate` grains a second at first, halving every `halfLife` s).
 *   By ear: the thuds kept under the sand's sounds. Over them, a rock's landing
 *   in sand (`rock`: as SAND_HIT in audio.ts, a short soft thud, the sand thrown up hissing and
 *   `count` grain ticks, light .. full, within `spread` s).
 * - `level`: each sound's peak from a light to a full hit.
 */
export const CACTUS_SOUND = {
  knock: {
    body: { f: 190, to: 140, q: 0.9, attack: 0.008, decay: 0.12, level: 1 },
    slap: { f: 700, q: 1.4, attack: 0.003, decay: 0.06, level: 0.75 },
    rib: { f: 420, q: 8, attack: 0.001, decay: 0.05, level: 0.4 },
    spines: { band: [3000, 7000], q: 3, decay: [0.01, 0.025], level: 0.3, count: [2, 7], spread: 0.06 },
  },
  snap: {
    crack: { f: 1500, q: 0.9, attack: 0.0005, decay: 0.03, level: 1 },
    ribs: { band: [350, 900], q: 10, decay: 0.06, level: 0.6, count: [1, 4], spread: [0.04, 0.12] },
    tear: { band: [700, 3500], q: 3, decay: [0.008, 0.03], level: 0.07, rate: 140, halfLife: [0.06, 0.13] },
    squelch: { f: 900, to: 550, q: 1.8, attack: 0.01, decay: 0.12, level: 0.04 },
    weight: { f: 160, to: 115, q: 0.9, attack: 0.006, decay: 0.25, level: 0.9 },
  },
  land: {
    thud: { f: 210, to: 170, q: 0.9, attack: 0.006, decay: 0.12, level: 1 },
    slap: { f: 600, q: 1.5, attack: 0.002, decay: 0.06, level: 0.65 },
    grains: { band: [3000, 6500], q: 2, decay: [0.008, 0.025], level: 0.25, count: [1, 6], spread: 0.06 },
    sand: {
      low: { f: 130, q: 0.7, attack: 0.01, decay: 0.11, level: 0.5, low: 320 },
      body: { f: 260, q: 0.7, attack: 0.006, decay: 0.07, level: 0.25, low: 320 },
      firm: { f: 180, q: 0.8, attack: 0.005, decay: 0.08, level: 0.25 },
      crunch: { band: [700, 3000], q: 1.5, decay: [0.004, 0.012], level: 0.22, rate: 500, halfLife: 0.035 },
      rock: {
        thud: { f: 260, q: 0.7, attack: 0.005, decay: 0.03, level: 0.35, low: 260 },
        hiss: { f: 3200, q: 0.9, attack: 0.005, decay: 0.07, level: 0.45 },
        grains: { band: [3500, 6500], q: 2, decay: [0.009, 0.009], level: 0.25, count: [2, 7], spread: 0.06 },
      },
    },
  },
  level: { knock: [0.25, 0.9], snap: [0.6, 1], land: [0.15, 0.7] } as Record<string, readonly [number, number]>,
  lowCut: 100,
};

export interface Band {
  f: number;
  to?: number;
  q: number;
  attack: number;
  decay: number;
  level: number;
  /** Low-passed here (Hz), if set. */
  low?: number;
}

/** What a piece of cactus landed on: sand, firm ground, or another cactus or piece. */
export type CactusLanding = 'sand' | 'ground' | 'cactus';

/**
 * A cactus knocked (it leans and springs back), `k` 0..1 how hard, its trunk `size` m in radius:
 * a thicker one is a little deeper. `pitch` below 1 is slow motion: lower and longer.
 */
export function cactusKnock(ctx: BaseAudioContext, out: AudioNode, k: number, size: number, pitch = 1): void {
  const K = CACTUS_SOUND.knock;
  const s = sizePitch(size);
  const r = new Render(ctx, 0.35);
  r.band(0, scaled(K.body, s));
  r.band(0, K.slap);
  r.band(0.002, K.rib, vary());
  r.grains(0.004, K.spines, lerp(K.spines.count, k), K.spines.spread);
  r.play(out, lerp(CACTUS_SOUND.level.knock, k), pitch);
}

/** A cactus breaking, `k` 0..1 how hard (just enough .. twice that), its trunk `size` m in radius. */
export function cactusBreak(ctx: BaseAudioContext, out: AudioNode, k: number, size: number, pitch = 1): void {
  const S = CACTUS_SOUND.snap;
  const s = sizePitch(size);
  const r = new Render(ctx, 0.7);
  r.band(0, S.crack);
  const ribs = Math.round(lerp(S.ribs.count, k));
  const spread = lerp(S.ribs.spread, k);
  for (let i = 0; i < ribs; i++) r.band(0.01 + Math.random() * spread, { f: between(S.ribs.band), q: S.ribs.q, attack: 0.0005, decay: S.ribs.decay, level: S.ribs.level * (0.5 + Math.random() * 0.5) });
  r.stream(0.004, S.tear, lerp(S.tear.halfLife, k));
  r.band(0.008, scaled(S.squelch, vary()));
  r.band(0, scaled(S.weight, s));
  r.play(out, lerp(CACTUS_SOUND.level.snap, k), pitch);
}

/** A piece of cactus landing on `on`, `k` 0..1 how hard, `size` m in radius. */
export function cactusLand(ctx: BaseAudioContext, out: AudioNode, k: number, size: number, on: CactusLanding, pitch = 1): void {
  const L = CACTUS_SOUND.land;
  const s = sizePitch(size);
  const r = new Render(ctx, 0.3);
  if (on === 'sand') {
    const S = L.sand;
    r.band(0, scaled(S.low, s));
    r.band(0, scaled(S.body, s));
    r.band(0, scaled(S.firm, s));
    r.stream(0.002, S.crunch, S.crunch.halfLife);
    const R = S.rock;
    r.band(0, scaled(R.thud, s));
    r.band(0, scaled({ ...R.hiss, level: R.hiss.level * (0.5 + 0.5 * k), decay: R.hiss.decay * (0.7 + 0.6 * k) }, vary()));
    r.grains(0, R.grains, lerp(R.grains.count, k), R.grains.spread);
  } else {
    r.band(0, scaled(L.thud, s));
    r.band(0.001, { ...L.slap, level: L.slap.level * (on === 'cactus' ? 1.6 : 1.2) });
    if (on === 'cactus') r.grains(0.003, L.grains, lerp(L.grains.count, k), L.grains.spread);
  }
  r.play(out, lerp(CACTUS_SOUND.level.land, k), pitch);
}

/** Two one-pole low-passes at `cutoff` Hz over `data`, in place. */
function lowPass(data: Float32Array, cutoff: number, rate: number): void {
  const a = 1 - Math.exp((-2 * Math.PI * cutoff) / rate);
  for (let pass = 0; pass < 2; pass++) {
    let y = 0;
    for (let i = 0; i < data.length; i++) data[i] = y += (data[i] - y) * a;
  }
}

/** A thicker trunk sounds a little deeper: by size against a typical 0.45 m, kept within 0.75..1.3. */
export function sizePitch(size: number): number {
  return Math.min(1.3, Math.max(0.75, Math.sqrt(0.45 / Math.max(0.1, size)))) * vary();
}

/** Each hit lands a little differently. */
export function vary(): number {
  return 0.9 + Math.random() * 0.2;
}

export function scaled(b: Band, by: number): Band {
  return { ...b, f: b.f * by, to: b.to === undefined ? undefined : b.to * by };
}

export function lerp([lo, hi]: readonly [number, number] | readonly number[], k: number): number {
  return lo + (hi - lo) * Math.min(1, Math.max(0, k));
}

export function between([lo, hi]: readonly number[]): number {
  return lo * (hi / lo) ** Math.random();
}

/** One sound rendered into a buffer, layer by layer (also the dead trees': see deadWood.ts). */
export class Render {
  private readonly rate: number;
  private readonly data: Float32Array<ArrayBuffer>;

  constructor(
    private readonly ctx: BaseAudioContext,
    seconds: number,
  ) {
    this.rate = ctx.sampleRate;
    this.data = new Float32Array(Math.ceil(seconds * this.rate));
  }

  /**
   * Noise through a resonance at `b.f` Hz (gliding to `b.to` over its decay), Q `b.q`, rising over
   * `b.attack` s and dying away in `b.decay` s (to 1/e), from `at` s, its peak `b.level`; its
   * centre scaled by `by`.
   */
  band(at: number, b: Band, by = 1): void {
    const rate = this.rate;
    const from = Math.floor(at * rate);
    const n = Math.min(this.data.length - from, Math.ceil((b.attack + b.decay * 1.2 + (2.2 * b.q) / (Math.PI * b.f)) * rate));
    if (n <= 0) return;
    const layer = new Float32Array(n);
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      const env = t < b.attack ? t / b.attack : Math.exp((-6.9 * (t - b.attack)) / b.decay);
      const f = by * (b.to === undefined ? b.f : b.f * (b.to / b.f) ** Math.min(1, t / (b.attack + b.decay)));
      // A two-pole band-pass (zeros at 0 Hz and the top): its pole radius sets the band's width (f / Q).
      const w = (2 * Math.PI * Math.min(f, rate * 0.45)) / rate;
      const radius = Math.exp((-Math.PI * f) / (b.q * rate));
      const x = (Math.random() * 2 - 1) * env;
      const y = x - x2 + 2 * radius * Math.cos(w) * y1 - radius * radius * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      layer[i] = y;
    }
    if (b.low !== undefined) lowPass(layer, b.low, rate);
    let peak = 0;
    for (const v of layer) peak = Math.max(peak, Math.abs(v));
    const scale = b.level / Math.max(peak, 1e-9);
    for (let i = 0; i < n; i++) this.data[from + i] += layer[i] * scale;
  }

  /** `count` short scratches or grains in `g.band` Hz, scattered over `spread` s from `at`. */
  grains(at: number, g: { band: number[]; q: number; decay: number[]; level: number }, count: number, spread: number): void {
    for (let i = 0; i < Math.round(count); i++) {
      this.band(at + Math.random() * spread, { f: between(g.band), q: g.q, attack: 0.0005, decay: between(g.decay), level: g.level * (0.4 + Math.random() * 0.6) });
    }
  }

  /** Grains from `at`, `s.rate` a second at first, thinning and quietening as their energy halves every `halfLife` s (after Cook's PhISEM). */
  stream(at: number, s: { band: number[]; q: number; decay: number[]; level: number; rate: number }, halfLife: number): void {
    let t = at;
    for (;;) {
      const energy = 0.5 ** ((t - at) / halfLife);
      if (energy < 0.05) break;
      t += -Math.log(1 - Math.random()) / (s.rate * Math.max(0.15, energy));
      this.band(t, { f: between(s.band), q: s.q, attack: 0.0005, decay: between(s.decay), level: s.level * energy * (0.4 + Math.random() * 0.6) });
    }
  }

  /** Plays it into `out`, its peak scaled to `level`. */
  play(out: AudioNode, level: number, pitch: number): void {
    // Two one-pole high-passes at lowCut.
    const a = Math.exp((-2 * Math.PI * CACTUS_SOUND.lowCut) / this.rate);
    for (let pass = 0; pass < 2; pass++) {
      let x1 = 0;
      let y1 = 0;
      for (let i = 0; i < this.data.length; i++) {
        const x = this.data[i];
        y1 = a * (y1 + x - x1);
        x1 = x;
        this.data[i] = y1;
      }
    }
    let peak = 0;
    for (const v of this.data) peak = Math.max(peak, Math.abs(v));
    const scale = level / Math.max(peak, 1e-9);
    for (let i = 0; i < this.data.length; i++) this.data[i] *= scale;
    const buffer = new AudioBuffer({ length: this.data.length, sampleRate: this.rate });
    buffer.copyToChannel(this.data, 0);
    const src = new AudioBufferSourceNode(this.ctx, { buffer, playbackRate: pitch });
    src.connect(out);
    src.start();
  }
}
