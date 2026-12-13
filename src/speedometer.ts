import type { SpeedUnit } from './settings';
/**
 * The dial's make, in SVG units (the dial is drawn 1:1 in CSS pixels, as wide as the position
 * board's column). Angles are degrees clockwise from straight up. Look values.
 */
const DIAL = {
  size: [200, 186] as const,
  centre: [100, 98] as const,
  /** The speed arc: its ends (deg), radius and width; full at its unit's `max` (see SCALES). */
  sweep: [-135, 135] as const,
  radius: 78,
  width: 6,
  /** Ticks `length` long inward from the track, the major ones (see SCALES) longer, with a number. */
  length: { minor: 4, major: 8 },
  numbers: 59,
  /** The needle, from radius `[0]` out to `[1]` (over the numbers). */
  needle: [36, 86] as const,
  /** The scale past the engine's top speed (downhill only), as a thin red arc outside the track. */
  overTop: { radius: 84.5, width: 2 },
  /** The car's integrity, round the left of the dial: its ends (deg, bottom first), radius and width. */
  integrity: { sweep: [-135, -40] as const, radius: 94, width: 5 },
  /** The car under the integrity arc's foot: its middle and size (the drawing is 26 × 13). */
  car: { at: [30, 177] as const, size: [26, 13] as const },
  /**
   * The warning lights (handbrake, engine dead, wheels lost) lit in a row across the dial's open
   * bottom, below the end numbers between the track's ends: at `y`, `height` tall, `gap` apart; the
   * wheel light's count `count` wide after it.
   */
  lamps: { y: 164, height: 17, gap: 7, count: 14 },
};

/**
 * The scale in each unit (see SpeedUnit): `perKmh` of the unit to a km/h, full at `max`, ticks
 * every `minor`, longer with a number every `major`.
 */
const SCALES: Record<SpeedUnit, { perKmh: number; max: number; minor: number; major: number; label: string }> = {
  kmh: { perKmh: 1, max: 240, minor: 20, major: 40, label: 'km/h' },
  mph: { perKmh: 1 / 1.609344, max: 160, minor: 10, major: 20, label: 'mph' },
};

const SVG = 'http://www.w3.org/2000/svg';

/** Warning lights: each drawing's view box (x, y, width, height) and strokes. */
const LAMPS = {
  handbrake: {
    viewBox: [3.5, 4.5, 17, 15],
    label: 'Handbrake on',
    draw: '<circle cx="12" cy="12" r="6.5"/><path d="M4.5 6.5a9.5 9.5 0 0 0 0 11M19.5 6.5a9.5 9.5 0 0 1 0 11M10.5 15.5v-7h2a2 2 0 0 1 0 4h-2"/>',
  },
  engine: {
    viewBox: [1.5, 2.5, 22, 13],
    label: 'Engine dead',
    // The engine light (after ISO 7000's engine symbol): a block with its lower front cut off, an oil
    // cap on a stem on top, an intake stub with a flange to the left, a fan to the right.
    draw: '<path d="M7 6h8.5l1.5 1.5h2v4h-2l-2 2.5H9l-2-2.5z"/><path d="M9.5 3.5h5M12 3.5V6M7 9.5H4M3.5 7.5v4M19 9.5h2M21.5 6.5v6"/>',
  },
  wheel: {
    viewBox: [3.5, 3.5, 17, 17],
    label: 'Wheels lost',
    draw: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.5"/>',
  },
} as const;
type LampName = keyof typeof LAMPS;

/** Integrity bands, as the HUD colours them. */
export type IntegrityLevel = 'ok' | 'warn' | 'bad';

/** What the dial shows. */
export interface DialReading {
  /** Speed, km/h (not negative). */
  kmh: number;
  /** The engine's top speed, km/h: the scale past it is marked. */
  topKmh: number;
  /** 0..1. */
  integrity: number;
  level: IntegrityLevel;
  handbrake: boolean;
  engineDead: boolean;
  wheelsLost: number;
}

/**
 * A speedometer after a racing game's (a needle over a scale, and the speed in digits), with the
 * car's integrity as an arc round its left and warning lights in its open bottom.
 */
export class Speedometer {
  private readonly needle: SVGGElement;
  private readonly digits: SVGTextElement;
  private readonly integrityFill: SVGPathElement;
  private readonly overTop: SVGPathElement;
  private readonly lamps: Record<LampName, SVGSVGElement>;
  /** How many wheels are lost, by the wheel light (shown from two). */
  private readonly wheelCount: SVGTextElement;
  /** The scale's ticks and numbers, drawn again in another unit (see setUnit). */
  private readonly scale: SVGGElement;
  private readonly unit: SVGTextElement;
  private shown: (typeof SCALES)[SpeedUnit] = SCALES.kmh;
  private shownTop = -1;
  private shownSpeed = -1;
  private shownLamps = '';

  constructor(private readonly svg: SVGSVGElement) {
    const D = DIAL;
    svg.setAttribute('viewBox', `0 0 ${D.size[0]} ${D.size[1]}`);
    svg.setAttribute('width', String(D.size[0]));
    svg.setAttribute('height', String(D.size[1]));
    const [from, to] = D.sweep;

    this.add('path', { class: 'track', d: arc(D.radius, from, to), 'stroke-width': D.width });
    this.overTop = this.add('path', { class: 'over-top', 'stroke-width': D.overTop.width });
    this.scale = this.add('g', {});
    const [x1, y1] = polar(0, D.needle[0]);
    const [x2, y2] = polar(0, D.needle[1]);
    // A light casing under the needle, so it shows on dark ground too.
    this.needle = this.add('g', { class: 'needle' });
    for (const part of ['casing', 'hand']) {
      const line = document.createElementNS(SVG, 'line');
      for (const [k, v] of Object.entries({ class: part, x1, y1, x2, y2 })) line.setAttribute(k, String(v));
      this.needle.append(line);
    }

    this.digits = this.add('text', { class: 'digits', x: D.centre[0], y: D.centre[1] + 4 });
    this.unit = this.add('text', { class: 'unit', x: D.centre[0], y: D.centre[1] + 21 });
    this.setUnit('kmh');

    const I = D.integrity;
    this.add('path', { class: 'track', d: arc(I.radius, I.sweep[0], I.sweep[1]), 'stroke-width': I.width });
    this.integrityFill = this.add('path', { class: 'integrity-fill', d: arc(I.radius, I.sweep[0], I.sweep[1]), 'stroke-width': I.width, pathLength: 1 });
    const C = D.car;
    const car = this.add('svg', { class: 'car', viewBox: '0 0 26 13', x: C.at[0] - C.size[0] / 2, y: C.at[1] - C.size[1] / 2, width: C.size[0], height: C.size[1] });
    // A coupe from the side: its body with the wheel arches and windows cut out, and its wheels.
    car.innerHTML =
      '<mask id="dial-car-cut"><rect width="26" height="13" fill="#fff"/><circle cx="6.5" cy="10" r="3.2"/><circle cx="19.5" cy="10" r="3.2"/>' +
      '<path d="M9.3 3.6h3v2.3H7.5zM13.6 3.6h2l2.2 2.3h-4.2z"/></mask>' +
      '<path mask="url(#dial-car-cut)" d="M1 10V7l3.5-1L8 2.5h8L20 6l4.5 1v3z"/><circle cx="6.5" cy="10" r="2.3"/><circle cx="19.5" cy="10" r="2.3"/>';

    const lamp = (name: LampName) => {
      const L = LAMPS[name];
      const el = this.add('svg', { class: 'lamp', viewBox: L.viewBox.join(' '), y: D.lamps.y - D.lamps.height / 2, width: lampWidth(name), height: D.lamps.height, role: 'img', 'aria-label': L.label });
      el.innerHTML = L.draw;
      return el;
    };
    this.lamps = { handbrake: lamp('handbrake'), engine: lamp('engine'), wheel: lamp('wheel') };
    this.wheelCount = this.add('text', { class: 'lamp-count', y: D.lamps.y });
  }

  /** Draws the scale in `unit`: its ticks, numbers and name. */
  setUnit(unit: SpeedUnit): void {
    const D = DIAL;
    const S = (this.shown = SCALES[unit]);
    this.scale.replaceChildren();
    const inner = D.radius - D.width / 2;
    for (let v = 0; v <= S.max; v += S.minor) {
      const a = angleOf(v, S.max);
      const major = v % S.major === 0;
      const [x1, y1] = polar(a, inner);
      const [x2, y2] = polar(a, inner - (major ? D.length.major : D.length.minor));
      this.addTo(this.scale, 'line', { class: major ? 'tick major' : 'tick', x1, y1, x2, y2 });
      if (!major) continue;
      const [x, y] = polar(a, D.numbers);
      this.addTo(this.scale, 'text', { class: 'number', x, y }).textContent = String(v);
    }
    this.unit.textContent = S.label;
    this.shownTop = -1;
    this.shownSpeed = -1;
  }

  update(r: DialReading): void {
    const D = DIAL;
    const S = this.shown;
    if (r.topKmh !== this.shownTop) {
      this.shownTop = r.topKmh;
      const from = angleOf(Math.min(r.topKmh * S.perKmh, S.max), S.max);
      this.overTop.setAttribute('d', from < D.sweep[1] ? arc(D.overTop.radius, from, D.sweep[1]) : '');
    }
    const speed = r.kmh * S.perKmh;
    const shown = Math.round(speed);
    if (shown !== this.shownSpeed) {
      this.shownSpeed = shown;
      this.digits.textContent = String(shown);
    }
    this.needle.setAttribute('transform', `rotate(${angleOf(Math.min(speed, S.max), S.max)} ${D.centre[0]} ${D.centre[1]})`);
    this.integrityFill.style.strokeDasharray = `${Math.max(0, Math.min(r.integrity, 1))} 2`;
    this.integrityFill.dataset.level = r.level;
    this.placeLamps({ handbrake: r.handbrake, engine: r.engineDead, wheel: r.wheelsLost > 0 }, r.wheelsLost);
  }

  /** Lights the lamps that are on, side by side across the middle (the wheel light with its count from two). */
  private placeLamps(on: Record<LampName, boolean>, wheels: number): void {
    const key = `${on.handbrake}${on.engine}${wheels}`;
    if (key === this.shownLamps) return;
    this.shownLamps = key;
    const D = DIAL;
    const count = wheels > 1 ? `×${wheels}` : '';
    this.wheelCount.textContent = count;
    const countWidth = count ? D.lamps.count : 0;
    const lit = (Object.keys(LAMPS) as LampName[]).filter((name) => on[name]);
    const width = lit.reduce((sum, name) => sum + lampWidth(name) + (name === 'wheel' ? countWidth : 0), 0) + D.lamps.gap * Math.max(0, lit.length - 1);
    let x = D.centre[0] - width / 2;
    for (const name of Object.keys(LAMPS) as LampName[]) {
      const el = this.lamps[name];
      el.classList.toggle('on', on[name]);
      if (!on[name]) continue;
      el.setAttribute('x', String(x));
      x += lampWidth(name);
      if (name === 'wheel') {
        this.wheelCount.setAttribute('x', String(x + 2));
        x += countWidth;
      }
      x += D.lamps.gap;
    }
  }

  private add<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
    return this.addTo(this.svg, tag, attrs);
  }

  private addTo<K extends keyof SVGElementTagNameMap>(parent: SVGElement, tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
    const el = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    parent.append(el);
    return el;
  }
}

/** How wide a warning light is drawn at the lamps' height. */
function lampWidth(name: LampName): number {
  const [, , w, h] = LAMPS[name].viewBox;
  return (DIAL.lamps.height * w) / h;
}

/** The dial angle (deg) of a speed, on a scale full at `max` (in the same unit). */
function angleOf(speed: number, max: number): number {
  const [from, to] = DIAL.sweep;
  return from + ((to - from) * speed) / max;
}

/** The point `r` out from the dial's middle at angle `a` (deg clockwise from up). */
function polar(a: number, r: number): [number, number] {
  const rad = (a * Math.PI) / 180;
  return [+(DIAL.centre[0] + r * Math.sin(rad)).toFixed(2), +(DIAL.centre[1] - r * Math.cos(rad)).toFixed(2)];
}

/** An arc path of radius `r` clockwise from angle `a0` to `a1` (deg). */
function arc(r: number, a0: number, a1: number): string {
  const [x0, y0] = polar(a0, r);
  const [x1, y1] = polar(a1, r);
  return `M ${x0} ${y0} A ${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1} ${y1}`;
}
