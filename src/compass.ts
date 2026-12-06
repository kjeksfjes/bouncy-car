import * as THREE from 'three';
import type { Racer } from './positionBoard';

/**
 * The compass strip, top middle: `span` degrees each side of where the camera looks, over `width`
 * px; a tick every `tick` degrees, a longer one every `majorTick`. Car markers that would overlap
 * sit side by side `stackPitch` px apart (a marker's 5 px and a gap); one pushed aside moves to
 * its place with time constant `passTime` s (about three of them to settle).
 */
const COMPASS = {
  width: 440,
  span: 90,
  tick: 15,
  majorTick: 45,
  stackPitch: 8,
  passTime: 0.06,
};
const PX_PER_DEG = COMPASS.width / 2 / COMPASS.span;

/**
 * The compass points by bearing: downhill is south, so west is on the right looking downhill. The
 * four main points every 90°, the ones between on the 45° ticks.
 */
const POINTS: Record<number, string> = { 0: 'S', 45: 'SW', 90: 'W', 135: 'NW', [-180]: 'N', [-135]: 'NE', [-90]: 'E', [-45]: 'SE' };

const _forward = new THREE.Vector3();

/**
 * A strip of bearings along the top: the compass points, with downhill (−Z) as south, and where
 * each AI car on the position board is from the camera, as a bar of its paint. Markers never
 * overlap: those that would sit side by side, and cars off the strip stack up at its nearer end.
 *
 * Bearings go clockwise seen from above, from downhill: 0 is −Z, 90 is +X (to the right when
 * looking downhill).
 */
export class Compass {
  readonly el = document.createElement('div');
  private readonly track = document.createElement('div');
  private readonly markers = new Map<string, Marker>();

  constructor(hud: HTMLElement) {
    this.el.id = 'compass';
    this.el.style.width = `${COMPASS.width}px`;
    this.el.setAttribute('aria-hidden', 'true');
    this.track.className = 'track';
    // Enough of the circle that any heading (−180..180) has its ±span covered: −270..270, so each
    // point shows wherever it falls in view (N at both ±180, some twice).
    for (let b = -270; b <= 270; b += COMPASS.tick) {
      const point = POINTS[wrap(b)];
      const tick = document.createElement('i');
      const main = b % 90 === 0;
      tick.className = main ? 'tick main' : b % COMPASS.majorTick === 0 ? 'tick major' : 'tick';
      tick.style.left = `${b * PX_PER_DEG}px`;
      this.track.append(tick);
      if (point) {
        const label = document.createElement('span');
        label.className = main ? 'label main' : 'label';
        label.textContent = point;
        label.style.left = `${b * PX_PER_DEG}px`;
        this.track.append(label);
      }
    }
    const centre = document.createElement('div');
    centre.className = 'centre';
    const scale = document.createElement('div');
    scale.className = 'scale';
    scale.append(this.track);
    this.el.append(scale, centre);
    hud.append(this.el);
  }

  /**
   * Lays the strip out for where `camera` looks, with the AI cars in `racers` (the player's is left
   * out); `dt` (s, real time) eases cars that are pushed aside.
   */
  update(dt: number, camera: THREE.Camera, racers: readonly Racer[]): void {
    const heading = cameraHeading(camera);
    this.track.style.transform = `translateX(${-heading * PX_PER_DEG}px)`;

    // Each car where its bearing off the camera's falls on the scale, or at its nearer end if off it.
    const end = COMPASS.width / 2;
    const placed: Placed[] = [];
    const seen = new Set<string>();
    for (const r of racers) {
      if (r.player) continue;
      seen.add(r.name);
      let marker = this.markers.get(r.name);
      if (!marker) {
        const el = document.createElement('i');
        el.className = 'car';
        this.el.append(el);
        marker = { el, shift: null };
        this.markers.set(r.name, marker);
      }
      marker.el.style.background = r.paint;
      const bearing = (Math.atan2(r.x - camera.position.x, camera.position.z + r.down) * 180) / Math.PI;
      const off = wrap(bearing - heading);
      placed.push({ marker, off, at: Math.max(-end, Math.min(end, off * PX_PER_DEG)) });
    }

    // Side by side where they'd overlap, in bearing order (so off the scale, the furthest round sits
    // at the end). Only the push aside eases, so a marker keeps up with the camera turning but slides
    // past another quickly.
    placed.sort((a, b) => a.off - b.off);
    const laid = spread(
      placed.map((p) => p.at),
      COMPASS.stackPitch,
      -end,
      end,
    );
    const ease = 1 - Math.exp(-dt / COMPASS.passTime);
    placed.forEach((p, i) => {
      const shift = laid[i] - p.at;
      p.marker.shift = p.marker.shift === null ? shift : p.marker.shift + (shift - p.marker.shift) * ease;
      p.marker.el.style.transform = `translateX(${p.at + p.marker.shift}px)`;
    });

    for (const [name, marker] of this.markers) {
      if (seen.has(name)) continue;
      marker.el.remove();
      this.markers.delete(name);
    }
  }
}

/** A car marker: its element, and how far it's pushed aside from its bearing now (px; null before its first layout). */
interface Marker {
  el: HTMLElement;
  shift: number | null;
}

/** A car marker to lay out: its bearing off where the camera looks (degrees), and where that is on the scale (px). */
interface Placed {
  marker: Marker;
  off: number;
  at: number;
}

/**
 * Spreads points (sorted, px) so no two are nearer than `pitch`, each as near where it wants to be
 * as can be, all within `lo`..`hi`: points that would crowd form a run `pitch` apart, centred on
 * where its points want to be (pushed in from an end if it would pass it), and runs that then
 * crowd merge.
 */
export function spread(wanted: readonly number[], pitch: number, lo: number, hi: number): number[] {
  const runs: { count: number; sum: number; start: number }[] = [];
  const place = (run: { count: number; sum: number; start: number }) => {
    const length = (run.count - 1) * pitch;
    run.start = Math.max(lo, Math.min(hi - length, run.sum / run.count - length / 2));
  };
  for (const at of wanted) {
    const run = { count: 1, sum: at, start: at };
    place(run);
    runs.push(run);
    // Merge with the run before while they crowd.
    while (runs.length > 1) {
      const last = runs[runs.length - 1];
      const before = runs[runs.length - 2];
      if (before.start + before.count * pitch <= last.start) break;
      before.count += last.count;
      before.sum += last.sum;
      place(before);
      runs.pop();
    }
  }
  return runs.flatMap((run) => Array.from({ length: run.count }, (_, k) => run.start + k * pitch));
}

/**
 * Which way the camera looks, as a bearing (see Compass). Looking straight down (the heli and map
 * cameras can), the way the top of the screen points.
 */
function cameraHeading(camera: THREE.Camera): number {
  const way = camera.getWorldDirection(_forward).setY(0);
  if (way.lengthSq() < 1e-4) way.set(0, 1, 0).applyQuaternion(camera.quaternion).setY(0);
  return (Math.atan2(way.x, -way.z) * 180) / Math.PI;
}

/** An angle in degrees, brought into −180..180. */
function wrap(deg: number): number {
  return ((((deg + 180) % 360) + 360) % 360) - 180;
}
