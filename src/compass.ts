import * as THREE from 'three';
import { raceOrder, type Racer } from './positionBoard';

/**
 * The compass strip, top middle: `span` degrees each side of where the camera looks, over `width`
 * px; a tick every `tick` degrees, a longer one every `majorTick`.
 */
const COMPASS = {
  width: 440,
  span: 90,
  tick: 15,
  majorTick: 45,
};
const PX_PER_DEG = COMPASS.width / 2 / COMPASS.span;

const _forward = new THREE.Vector3();

/**
 * A strip of bearings along the top: which way is downhill (DOWN; downhill runs along −Z), and
 * where each AI car on the position board is from the camera, as its paint with its place on the
 * board. A car off the strip waits at the nearer end, dimmed; so does DOWN, as an arrow pointing
 * the way to turn.
 *
 * Bearings go clockwise seen from above, from downhill: 0 is −Z, 90 is +X (to the right when
 * looking downhill).
 */
export class Compass {
  readonly el = document.createElement('div');
  private readonly track = document.createElement('div');
  private readonly downEdge = document.createElement('div');
  private readonly markers = new Map<string, { el: HTMLElement; place: HTMLElement }>();

  constructor(hud: HTMLElement) {
    this.el.id = 'compass';
    this.el.style.width = `${COMPASS.width}px`;
    this.el.setAttribute('aria-hidden', 'true');
    this.track.className = 'track';
    // Enough of the circle that any heading (−180..180) has its ±span covered: −270..270, so DOWN
    // is at 0 and UP at both ±180.
    for (let b = -270; b <= 270; b += COMPASS.tick) {
      const way = b === 0 ? 'down' : Math.abs(b) === 180 ? 'up' : null;
      const tick = document.createElement('i');
      tick.className = way ? `tick ${way}` : b % COMPASS.majorTick === 0 ? 'tick major' : 'tick';
      tick.style.left = `${b * PX_PER_DEG}px`;
      this.track.append(tick);
      if (way) {
        const label = document.createElement('span');
        label.className = `label ${way}`;
        label.textContent = way;
        label.style.left = `${b * PX_PER_DEG}px`;
        this.track.append(label);
      }
    }
    this.downEdge.className = 'down-edge';
    this.downEdge.textContent = 'down';
    const centre = document.createElement('div');
    centre.className = 'centre';
    const scale = document.createElement('div');
    scale.className = 'scale';
    scale.append(this.track);
    this.el.append(scale, this.downEdge, centre);
    hud.append(this.el);
  }

  /** Lays the strip out for where `camera` looks, with the AI cars in `racers` (the player's is left out). */
  update(camera: THREE.Camera, racers: readonly Racer[]): void {
    const heading = cameraHeading(camera);
    this.track.style.transform = `translateX(${-heading * PX_PER_DEG}px)`;

    // Downhill off the strip: DOWN waits at the nearer end, pointing the way to turn.
    const toDown = wrap(-heading);
    this.downEdge.hidden = Math.abs(toDown) <= COMPASS.span;
    this.downEdge.dataset.side = toDown < 0 ? 'left' : 'right';

    const seen = new Set<string>();
    raceOrder(racers).forEach((r, i) => {
      if (r.player) return;
      seen.add(r.name);
      let marker = this.markers.get(r.name);
      if (!marker) {
        const el = document.createElement('div');
        el.className = 'car';
        const place = document.createElement('b');
        el.append(document.createElement('i'), place);
        this.el.append(el);
        marker = { el, place };
        this.markers.set(r.name, marker);
      }
      const bearing = (Math.atan2(r.x - camera.position.x, camera.position.z + r.down) * 180) / Math.PI;
      const off = wrap(bearing - heading);
      const clamped = Math.max(-COMPASS.span, Math.min(COMPASS.span, off));
      marker.el.style.transform = `translateX(${clamped * PX_PER_DEG}px)`;
      marker.el.classList.toggle('edge', clamped !== off);
      (marker.el.firstChild as HTMLElement).style.background = r.paint;
      const place = String(i + 1);
      if (marker.place.textContent !== place) marker.place.textContent = place;
    });
    for (const [name, marker] of this.markers) {
      if (seen.has(name)) continue;
      marker.el.remove();
      this.markers.delete(name);
    }
  }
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
