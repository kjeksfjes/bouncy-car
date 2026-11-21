/**
 * Thunder, built from the lightning channel itself: every few metres of the channel sends out a
 * short pressure pulse (an N-wave: a jump up, a fall through to as far below, and back), and each
 * reaches the listener after its own distance at the speed of sound. So a strike close by opens
 * with its nearest stretch as a sharp crack, the stretches at about the same distance tear on
 * after it, and the far, high parts of the channel roll in later as rumble; a far one is all
 * rumble. Where the channel runs across the line to the listener its stretches are all about as
 * far, and their pulses pile up into the claps inside a rumble. (After the tortuous-channel model
 * of thunder: Few 1969, Ribner & Roy 1982.)
 *
 * Feel values, after that physics:
 * - `speed`: of sound (m/s).
 * - `segment`: how long a stretch of channel is (m), and how much it turns from one to the next
 *   (`kink`, 0 straight .. 1 any way).
 * - `pulse`: an N-wave's length (s) where it starts, lengthening by `stretch` s per m it travels
 *   (the air takes the highs on the way, and the shock spreads out): a close crack is a click
 *   with a sharp edge, a far rumble deep. Never past `longest` s, or a far one sinks below what
 *   small speakers can play.
 * - `ref`, `falloff`: loudness along the channel by (`ref` / distance) ^ `falloff` (spreading,
 *   a little eased), so a close strike's crack stands well out of its own rumble.
 * - `carry`: a far strike as a whole is lifted by (its nearest distance / `carry.from`) ^
 *   `carry.by`: low rumble carries further than spreading alone gives it, and distant thunder is
 *   heard plainly in a storm.
 * - `pile`: how strongly a stretch running across the line to the listener stands out (its
 *   pulses all arrive at once).
 * - `bed`: a rolling low noise under the pulses, following how much is arriving (`follow` s), low
 *   passed by distance (`bedHz` near .. far), at `level`: the air going on rumbling between claps.
 * - `jitter`: each pulse's length varies by this much either way (no two alike).
 * - `amp`: a pulse's height at `ref` m.
 * - `tail`: s of dying rumble after the last pulse arrives.
 * - `drive`: saturation, for weight small speakers can play.
 */
export const THUNDER = {
  speed: 343,
  segment: 2.5,
  kink: 0.85,
  pulse: 0.00035,
  stretch: 0.000007,
  longest: 0.006,
  ref: 40,
  falloff: 0.9,
  carry: { from: 100, by: 0.45 },
  pile: 1.6,
  bed: { follow: 0.25, bedHz: [700, 140] as const, level: 0.5 },
  jitter: 0.4,
  amp: 0.4,
  tail: 1.2,
  drive: 1.6,
};

/**
 * The thunder's echo off the sky's haze and the land round about (see thunderEcho): a diffuse
 * tail `seconds` long, dying away to a third every `decay` s and darkening as it goes (from
 * `bright` Hz to `dark`), in stereo, so a roll spreads all round instead of coming from one point;
 * `near` .. `far` of it with the strike's distance (`farFrom` m: fully far).
 */
export const THUNDER_ECHO = { seconds: 3, decay: 0.8, bright: 1800, dark: 160, near: 0.35, far: 0.9, farFrom: 2000 };

/** The echo's impulse response (see THUNDER_ECHO), for a ConvolverNode: decaying, darkening noise, each side its own. */
export function thunderEcho(ctx: BaseAudioContext): AudioBuffer {
  const E = THUNDER_ECHO;
  const rate = ctx.sampleRate;
  const length = Math.ceil(E.seconds * rate);
  const buffer = ctx.createBuffer(2, length, rate);
  for (let c = 0; c < 2; c++) {
    const data = new Float32Array(length);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      const hz = E.dark + (E.bright - E.dark) * Math.exp(-t / (E.decay * 0.6));
      lp += (1 - Math.exp((-2 * Math.PI * hz) / rate)) * (Math.random() * 2 - 1 - lp);
      // Eased in over the first 30 ms: the echo comes after the sound itself.
      data[i] = lp * Math.exp(-t / E.decay) * Math.min(1, t / 0.03);
    }
    buffer.copyToChannel(data, c);
  }
  return buffer;
}

/** How much of a strike `near` m off goes to its echo (see THUNDER_ECHO). */
export function echoShare(near: number): number {
  const E = THUNDER_ECHO;
  return E.near + (E.far - E.near) * Math.min(1, near / E.farFrom);
}

/**
 * A strike's thunder: the channel's nearest and furthest points from the listener (m), how strong
 * it is (0..1: a big stroke or a small one), and when its later strokes came (s after the first;
 * each sends its pulses again from the lower channel, `strokeReach` m of it).
 */
export interface Strike {
  near: number;
  far: number;
  strength: number;
  strokes?: readonly number[];
  strokeReach?: number;
}

/**
 * Renders a strike's thunder into a buffer, from the moment its first sound arrives (the caller
 * delays it by `near` / THUNDER.speed): its pulses one by one, the rolling bed under them,
 * saturated. Takes a millisecond or two.
 */
export function thunderBuffer(ctx: BaseAudioContext, s: Strike): AudioBuffer {
  const T = THUNDER;
  const rate = ctx.sampleRate;
  const span = Math.max(0, s.far - s.near);
  const seconds = span / T.speed + T.longest + T.tail + (s.strokes?.at(-1) ?? 0);
  const data = new Float32Array(Math.ceil(seconds * rate));
  const lift = Math.max(1, s.near / T.carry.from) ** T.carry.by;
  const loud = (r: number) => lift * (T.ref / Math.max(r, T.ref * 0.5)) ** T.falloff;
  const pulse = (r: number, at: number, amp: number) => {
    const len = Math.max(2, Math.round(Math.min(T.longest, T.pulse + T.stretch * r) * (1 + T.jitter * (Math.random() * 2 - 1)) * rate));
    const start = Math.round(at * rate);
    for (let k = 0; k < len && start + k < data.length; k++) {
      const x = k / len;
      // An N-wave, its corners a little rounded.
      data[start + k] += amp * (1 - 2 * x) * Math.sin(Math.PI * x) ** 0.25;
    }
  };
  // The channel as a walk away from the listener: each stretch turned a little from the last,
  // drifting from near to far. How much nearer or further a stretch takes it sets its pile-up.
  const count = Math.max(8, Math.min(4000, Math.ceil(span / (T.segment * 0.45))));
  const drift = span / count;
  let r = s.near;
  let heading = Math.random() * Math.PI * 2;
  const low: { r: number; amp: number }[] = [];
  for (let i = 0; i < count; i++) {
    heading += (Math.random() * 2 - 1) * Math.PI * T.kink;
    const step = drift + T.segment * Math.cos(heading) * 0.8;
    // Across the line to the listener (step near 0), its pulses arrive together: louder.
    const across = 1 / (0.2 + T.pile * Math.abs(step) / T.segment);
    const amp = s.strength * loud(r) * across * (0.5 + Math.random());
    pulse(r, (r - s.near) / T.speed, amp * T.amp);
    if (s.strokes && r - s.near < (s.strokeReach ?? 0)) low.push({ r, amp });
    r = Math.max(s.near, r + step);
  }
  // The later strokes, down the same lower channel.
  for (const [i, after] of (s.strokes ?? []).entries()) {
    const k = 0.4 + 0.5 * Math.random() * (i === 0 ? 1 : 0.8);
    for (const p of low) pulse(p.r, after + (p.r - s.near) / T.speed, p.amp * T.amp * k);
  }
  // The rolling bed: low-passed noise, as loud as what's arriving (followed slowly), duller the further.
  const B = T.bed;
  const mid = (s.near + s.far) / 2;
  const hz = B.bedHz[0] + (B.bedHz[1] - B.bedHz[0]) * Math.min(1, mid / 1500);
  const smooth = 1 - Math.exp((-2 * Math.PI * hz) / rate);
  const follow = Math.exp(-1 / (B.follow * rate));
  let env = 0;
  let lp = 0;
  let lp2 = 0;
  for (let i = 0; i < data.length; i++) {
    env = Math.max(Math.abs(data[i]), env * follow);
    lp += smooth * (Math.random() * 2 - 1 - lp);
    lp2 += smooth * (lp - lp2);
    data[i] += lp2 * env * B.level * 3;
  }
  // Saturated, for weight on small speakers; quiet ends of the buffer faded so it never clicks.
  const fade = Math.round(0.4 * rate);
  for (let i = 0; i < data.length; i++) {
    let v = Math.tanh(data[i] * T.drive) / T.drive;
    if (i > data.length - fade) v *= (data.length - i) / fade;
    data[i] = v;
  }
  const buffer = ctx.createBuffer(1, data.length, rate);
  buffer.copyToChannel(data, 0);
  return buffer;
}
