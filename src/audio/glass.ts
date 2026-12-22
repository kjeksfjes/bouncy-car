/**
 * Car glass breaking: a pane bursting, or only cracking.
 *
 * A burst is a hard bang with sharp, dry splits running through the pane, then its pieces landing
 * one by one. Each piece is a tick that rings at a few widely spaced, unrelated pitches: a dense
 * rush of clicks sounds like a splash, and single-pitched ones like drops of water. Real toughened
 * glass falls in small cubes that hardly ring; the ringing is what says "glass" in a crash.
 *
 * Feel values, picked by ear:
 * - `bang`: noise between `from` and `to` Hz dying away in `decay` s, over the pane's duller `thud`.
 * - `splits`: `count` short snaps within `spread` s, most of them early, each somewhere in `from`
 *   and `to` Hz, dying away in `decay` s.
 * - `loose`: pieces knocked out with the bang, within `within` s; `falling`: those landing after it,
 *   from `delay` s on over `over` s, bunched toward the start (`bunch`, 1: evenly spread). `at` is a
 *   piece's lowest pitch (Hz), `q` how long it rings, `amp` how loud it is against the bang.
 * - `crack`: a crack without a burst: a small pop (see CRACK_POP) and `clicks` damped clicks within
 *   `spread` s, each at a pitch in `band` Hz with a Q in `q`.
 * - `level`: the burst's peak, and a crack's.
 * - `seconds`: a burst's length; `variants`: how many bursts and cracks are rendered ahead (see
 *   prepareGlass) and picked from at random.
 */
export const GLASS = {
  bang: { from: 700, to: 9000, decay: 0.004, amp: 1.3 },
  thud: { from: 120, to: 900, decay: 0.03, amp: 1.1 },
  splits: { count: 16, spread: 0.16, from: [500, 1500], to: [3000, 7500], decay: [0.002, 0.007], amp: [0.35, 0.9] },
  loose: { count: 7, within: 0.04, at: [1400, 3200], q: [88, 200], amp: [0.1, 0.18] },
  falling: { count: 19, delay: 0.08, over: 0.9, bunch: 1.6, at: [1800, 4400], q: [110, 250], amp: [0.05, 0.17] },
  crack: { clicks: 7, spread: 0.035, band: [2000, 7500], q: [4, 12], amp: 0.5 },
  level: { shatter: 1.1, crack: 0.55 },
  seconds: 1.3,
  variants: 6,
};

/** A crack's pop: white noise dying away in `decay` s, and a duller body (low-passed at `bodyHz`) dying away in `bodyDecay` s. */
const CRACK_POP = { level: 0.6, decay: 0.0018, bodyHz: 550, bodyDecay: 0.035, body: 0.9 };

/** The rendered bursts and cracks (see prepareGlass), and the one played last of each. */
const rendered = { shatter: [] as AudioBuffer[], crack: [] as AudioBuffer[] };
const lastPlayed = { shatter: -1, crack: -1 };

/**
 * Renders GLASS.variants bursts and cracks ahead, one every few frames: each takes about ten
 * milliseconds, too long for the frame of a crash.
 */
export function prepareGlass(ctx: BaseAudioContext): void {
  for (let i = 0; i < GLASS.variants * 2; i++) {
    setTimeout(() => {
      const kind = i % 2 ? 'crack' : 'shatter';
      if (rendered[kind].length < GLASS.variants) rendered[kind].push(renderGlass(ctx.sampleRate, kind === 'shatter'));
    }, 100 * (i + 1));
  }
}

/**
 * Plays a pane breaking into `out`: bursting (`shattered`) or only cracking, one of the rendered
 * ones at random (not the last one again), or a new one if none is ready yet. `pitch` below 1 is
 * slow motion: lower and longer.
 */
export function glassBreak(ctx: BaseAudioContext, out: AudioNode, shattered: boolean, pitch = 1): void {
  const kind = shattered ? 'shatter' : 'crack';
  const ready = rendered[kind];
  let buffer: AudioBuffer;
  if (ready.length < 2) {
    buffer = renderGlass(ctx.sampleRate, shattered);
    if (ready.length < GLASS.variants) ready.push(buffer);
  } else {
    let pick = Math.floor(Math.random() * ready.length);
    if (pick === lastPlayed[kind]) pick = (pick + 1) % ready.length;
    lastPlayed[kind] = pick;
    buffer = ready[pick];
  }
  const src = new AudioBufferSourceNode(ctx, { buffer, playbackRate: pitch });
  src.connect(out);
  src.start();
}

/**
 * A pane breaking, at sample rate `rate`: bursting or only cracking. Rendered sample by sample into
 * a buffer (each piece would be a handful of nodes).
 */
function renderGlass(rate: number, shattered: boolean): AudioBuffer {
  const G = GLASS;
  const data = new Float32Array(Math.ceil((shattered ? G.seconds : 0.25) * rate));
  if (shattered) {
    addBurst(data, rate);
  } else {
    addCrackPop(data, rate);
    const C = G.crack;
    for (let i = 0; i < C.clicks; i++) addClick(data, rate, Math.random() * C.spread, C.band, C.q, C.amp * (0.4 + Math.random() * 0.6));
  }
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  const scale = (shattered ? G.level.shatter : G.level.crack) / Math.max(peak, 1e-6);
  for (let i = 0; i < data.length; i++) data[i] *= scale;

  const buffer = new AudioBuffer({ length: data.length, sampleRate: rate });
  buffer.copyToChannel(data, 0);
  return buffer;
}

const between = ([min, max]: readonly number[]): number => min + Math.random() * (max - min);
/** Between two pitches (Hz), evenly in octaves. */
const pitchIn = ([min, max]: readonly number[]): number => min * (max / min) ** Math.random();

/** A pane bursting (see GLASS): the bang, the splits, and its pieces. */
function addBurst(data: Float32Array, rate: number): void {
  const { bang, thud, splits, loose, falling } = GLASS;
  for (const b of [bang, thud]) addSnap(data, rate, 0, b.amp, b.from, b.to, b.decay);
  for (let i = 0; i < splits.count; i++) {
    const late = Math.random() ** 1.6;
    addSnap(data, rate, splits.spread * late, between(splits.amp) * (1 - 0.6 * late), pitchIn(splits.from), pitchIn(splits.to), between(splits.decay));
  }
  for (let i = 0; i < loose.count; i++) addPiece(data, rate, Math.random() * loose.within, between(loose.amp), pitchIn(loose.at), between(loose.q));
  for (let i = 0; i < falling.count; i++) {
    const late = Math.random() ** falling.bunch;
    const at = falling.delay + falling.over * late;
    const amp = between(falling.amp) * (1.15 - 0.85 * late);
    addPiece(data, rate, at, amp, pitchIn(falling.at), between(falling.q));
    // Its dull knock on what it lands on.
    addSnap(data, rate, at, amp * 0.5, 700, 4000, 0.003);
  }
}

/** A snap at `at` s: noise between about `from` and `to` Hz (one-pole filters), starting at once and dying away in `decay` s. */
function addSnap(data: Float32Array, rate: number, at: number, amp: number, from: number, to: number, decay: number): void {
  const start = Math.floor(at * rate);
  const n = Math.min(data.length - start, Math.ceil(decay * 7 * rate));
  const high = 1 - Math.exp((-2 * Math.PI * to) / rate);
  const low = 1 - Math.exp((-2 * Math.PI * from) / rate);
  let a = 0;
  let b = 0;
  let under = 0;
  for (let i = 0; i < n; i++) {
    a += (Math.random() * 2 - 1 - a) * high;
    b += (a - b) * high;
    under += (b - under) * low;
    // ×3: about what the filters take off.
    data[start + i] += amp * 3 * (b - under) * Math.exp(-i / rate / decay);
  }
}

/**
 * A piece of glass struck at `at` s: a hard tick, ringing at `pitch` Hz and two higher, unrelated
 * pitches, all with the same `q`, so the higher ones die away first, as in one solid material.
 */
function addPiece(data: Float32Array, rate: number, at: number, amp: number, pitch: number, q: number): void {
  const start = Math.floor(at * rate);
  for (const [ratio, level] of [[1, 1], [between([2.1, 2.5]), 0.6], [between([3.6, 4.4]), 0.35]]) {
    const f = pitch * ratio;
    if (f > 15000) continue;
    const tau = q / (Math.PI * f);
    const n = Math.min(data.length - start, Math.ceil(tau * 6 * rate));
    const phase = Math.random() * Math.PI * 2;
    for (let i = 0; i < n; i++) data[start + i] += amp * level * Math.exp(-i / rate / tau) * Math.sin((2 * Math.PI * f * i) / rate + phase);
  }
  addSnap(data, rate, at, amp * 0.8, 2500, 9000, 0.0007);
}

/** A crack's pop (see CRACK_POP): a near-instant crack of white noise, and the pane's duller give under it. */
function addCrackPop(data: Float32Array, rate: number): void {
  const P = CRACK_POP;
  const n = Math.min(data.length, Math.ceil(P.bodyDecay * 6 * rate));
  // One-pole low-pass for the body.
  const k = 1 - Math.exp((-2 * Math.PI * P.bodyHz) / rate);
  let low = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const white = Math.random() * 2 - 1;
    low += (Math.random() * 2 - 1 - low) * k;
    data[i] += P.level * (white * Math.exp(-t / P.decay) + P.body * 4 * low * Math.exp(-t / P.bodyDecay));
  }
}

/** One of a crack's clicks: a damped ring at a random pitch in `band`, struck by a sample or two of noise. */
function addClick(data: Float32Array, rate: number, at: number, band: number[], q: number[], amp: number): void {
  const f = band[0] * (band[1] / band[0]) ** Math.random();
  const tau = (q[0] + Math.random() * (q[1] - q[0])) / (Math.PI * f);
  const from = Math.floor(at * rate);
  const n = Math.min(data.length - from, Math.ceil(tau * 6 * rate));
  const w = (2 * Math.PI * f) / rate;
  const phase = Math.random() * Math.PI * 2;
  for (let i = 0; i < n; i++) {
    const strike = i < 3 ? (Math.random() * 2 - 1) * 0.8 : 0;
    data[from + i] += amp * (Math.exp(-i / (tau * rate)) * Math.sin(w * i + phase) + strike);
  }
}
