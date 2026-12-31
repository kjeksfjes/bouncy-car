import * as THREE from 'three';
import { SHIFT_RPM, gearRpm } from './engineRevs';

/**
 * Afterfire: lifting off the throttle from high revs leaves unburnt fuel that goes off in the hot
 * exhaust, popping out of both tips at once with a short flame from each. The revs follow road speed
 * through the gears (see gearRpm; free-revving in the air), as the engine's sound does, or out of
 * gear the engine's own. Lifting (the
 * throttle under `lift`, after holding it open at least `held` s) from at least `minRpm` sets off a
 * burst `burst` of the time (min..max by how hot the exhaust is: fitful with it cool, nearly sure
 * after a long hard run): `pops` pops (min..max, the more the hotter), the first
 * `delay` s after the lift, then each a gap later (min..max s, growing by `slowing` × each time) as
 * it dies down, or now and then (`double` of the time) hard on the last one (`quick` s). They weaken
 * through the burst (`strength` from max down to min), each `wobble` stronger or weaker at random;
 * once in a while (`big` of bursts) one of them is a big bang, at full strength with a flame `bigFlame`
 * × as long. A pop comes out of both tips, or (`single` of the time) only one. A burst stops if the
 * revs drop under `keepRpm` or the throttle opens again. A burst shows flames at all `flaming` of
 * the time (min..max by heat, as `burst`); in one that does, the first `sure` pops always
 * flame and later ones `chance` of the time (a big bang always does): `length` m long (min..max, × strength) and `width` m across, gone in
 * `life` s (min..max); it shoots out to full length within `grow` of its life and stretches by
 * `stretch` as it burns out. Feel values, by eye and ear after real cars.
 *
 * The exhaust's heat (0..1) builds while the throttle is open past `heat.load` with the revs over
 * `minRpm`, full after `heat.up` s flat out (slower on part throttle), and cools over `heat.down` s
 * otherwise. What a lift sets off goes by the heat, `heat.revs` of it by the revs at the lift
 * (`minRpm` none, the shift point all): unburnt fuel only goes off in a hot pipe, and more of it
 * comes the higher the revs were.
 */
const AFTERFIRE = {
  lift: 0.05,
  held: 0.4,
  minRpm: 3800,
  keepRpm: 2500,
  heat: { load: 0.5, up: 3, down: 6, revs: 0.3 },
  burst: [0.4, 0.95] as const,
  pops: [1, 7] as const,
  delay: 0.08,
  gap: [0.04, 0.16] as const,
  slowing: 0.25,
  double: 0.2,
  quick: [0.02, 0.035] as const,
  strength: [0.4, 1] as const,
  wobble: 0.25,
  big: 0.15,
  bigFlame: 1.5,
  single: 0.3,
  flaming: [0.1, 0.8] as const,
  sure: 1,
  chance: 0.4,
  length: [0.25, 0.55] as const,
  width: 0.14,
  life: [0.05, 0.11] as const,
  grow: 0.25,
  stretch: 0.3,
};

const between = (range: readonly [number, number], k = Math.random()) => range[0] + (range[1] - range[0]) * k;

let jetLook: THREE.Texture | null = null;
let glowLook: THREE.Texture | null = null;

/** A flame jet, seen from the side: its base at the bottom (white-hot), tapering up to a dark red tip; see-through round it. */
function jetTexture(): THREE.Texture {
  if (jetLook) return jetLook;
  const w = 64;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d')!;
  g.globalCompositeOperation = 'lighter';
  const BLOBS = 40;
  for (let i = 0; i < BLOBS; i++) {
    const f = i / (BLOBS - 1);
    const y = h - 14 - f * (h - 30);
    const r = (w / 2) * (0.75 - 0.55 * f);
    // White-yellow at the mouth, orange along it, dark red at the tip.
    const [cr, cg, cb] = f < 0.25 ? [255, 235, 180] : f < 0.6 ? [255, 140, 40] : [200, 50, 15];
    const a = 0.22 * (1 - f * 0.7);
    const blob = g.createRadialGradient(w / 2, y, 0, w / 2, y, r);
    blob.addColorStop(0, `rgb(${cr} ${cg} ${cb} / ${a})`);
    blob.addColorStop(1, `rgb(${cr} ${cg} ${cb} / 0)`);
    g.fillStyle = blob;
    g.fillRect(0, 0, w, h);
  }
  jetLook = new THREE.CanvasTexture(canvas);
  jetLook.colorSpace = THREE.SRGBColorSpace;
  return jetLook;
}

/** The flame seen end on, out of the mouth: a round glow, white-hot in the middle. */
function glowTexture(): THREE.Texture {
  if (glowLook) return glowLook;
  const n = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const g = canvas.getContext('2d')!;
  const glow = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  glow.addColorStop(0, 'rgb(255 240 200 / 1)');
  glow.addColorStop(0.35, 'rgb(255 150 50 / 0.7)');
  glow.addColorStop(1, 'rgb(220 60 10 / 0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, n, n);
  glowLook = new THREE.CanvasTexture(canvas);
  glowLook.colorSpace = THREE.SRGBColorSpace;
  return glowLook;
}

/** One tip's flame: a group at its mouth pointing out of it, crossed jets along it and a glow across it. */
interface Flame {
  group: THREE.Group;
  materials: THREE.MeshBasicMaterial[];
  age: number;
  life: number;
  length: number;
}

/** Decides a car's afterfire pops (see AFTERFIRE) and shows their flames out of its exhaust tips. */
export class Afterfire {
  private rpm = 0;
  /** How hot the exhaust is (0..1, see AFTERFIRE.heat). */
  private heat = 0;
  /** How long the throttle has been held open (s; 0 while it's lifted). */
  private open = 0;
  /** The burst under way: pops left of how many, and the time to the next (s); none left when idle. */
  private left = 0;
  private count = 0;
  private next = 0;
  /** Which pop of the burst is its big bang (−1 for none), and whether the burst shows flames. */
  private bang = -1;
  private flaming = false;
  private readonly flames: Flame[];

  /**
   * @param root the car's root (the flames ride on it)
   * @param mouths the exhaust tips' mouths, left then right (car-local)
   * @param onPop called with each pop: its side (−1 left, 1 right) and strength (0..1), for its sound
   */
  constructor(
    root: THREE.Object3D,
    mouths: readonly { at: THREE.Vector3; dir: THREE.Vector3 }[],
    private readonly onPop: (side: number, strength: number) => void,
  ) {
    this.flames = mouths.map(({ at, dir }) => {
      const group = new THREE.Group();
      group.position.copy(at);
      group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      group.visible = false;
      const additive = (map: THREE.Texture) =>
        new THREE.MeshBasicMaterial({ map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const jet = additive(jetTexture());
      const glow = additive(glowTexture());
      // Two jets crossed along the flame (from the side and from above), base at the mouth.
      for (const turn of [0, Math.PI / 2]) group.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0).rotateY(turn), jet));
      // And the glow across the mouth, for seeing it end on, from behind.
      group.add(new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6).rotateX(-Math.PI / 2), glow));
      root.add(group);
      return { group, materials: [jet, glow], age: 0, life: 0, length: 0 };
    });
  }

  /**
   * One frame (`dt` s of game time): follows the revs from the car's `speed` (m/s) and `throttle`
   * (0..1), or out of gear the engine's own (`free` rpm, else null), and pops if it's just been
   * lifted from high revs; `airborne` revs freely, and a dead engine pops no more.
   */
  update(dt: number, speed: number, throttle: number, airborne: boolean, alive: boolean, free: number | null): void {
    const A = AFTERFIRE;
    const target = !alive ? 0 : airborne && throttle > 0 ? SHIFT_RPM : gearRpm(speed, throttle);
    this.rpm = free ?? this.rpm + (target - this.rpm) * Math.min(1, dt * (target > this.rpm ? 6 : 3));
    // Hard driving heats the exhaust; anything else lets it cool.
    if (alive && throttle > A.heat.load && this.rpm > A.minRpm) this.heat = Math.min(1, this.heat + (dt * throttle) / A.heat.up);
    else this.heat = Math.max(0, this.heat - dt / A.heat.down);
    if (throttle > A.lift) {
      this.open += dt;
      this.left = 0;
    } else {
      // Just lifted after holding it open, from high revs: a burst.
      const revs = THREE.MathUtils.clamp((this.rpm - A.minRpm) / (SHIFT_RPM - A.minRpm), 0, 1);
      const hot = this.heat * (1 - A.heat.revs + A.heat.revs * revs);
      if (this.open >= A.held && this.rpm >= A.minRpm && alive && Math.random() < between(A.burst, hot)) {
        this.count = this.left = Math.round(between(A.pops, Math.min(1, hot * 0.6 + Math.random() * 0.4)));
        this.next = A.delay * (0.6 + Math.random() * 0.8);
        this.bang = Math.random() < A.big ? Math.floor(Math.random() * this.count) : -1;
        this.flaming = Math.random() < between(A.flaming, hot);
      }
      this.open = 0;
    }
    if (this.left > 0) {
      if (!alive || this.rpm < A.keepRpm) this.left = 0;
      else if ((this.next -= dt) <= 0) {
        const n = this.count - this.left;
        const fading = A.strength[1] - (A.strength[1] - A.strength[0]) * (n / Math.max(1, this.count - 1));
        const strength = n === this.bang ? 1 : Math.min(1, fading * (1 + A.wobble * (Math.random() * 2 - 1)));
        this.pop(n, strength, n === this.bang ? A.bigFlame : 1);
        this.left--;
        this.next = Math.random() < A.double ? between(A.quick) : between(A.gap) * (1 + A.slowing * n);
      }
    }
    for (const f of this.flames) this.burn(f, dt);
  }

  /** Pop `n` of the burst (0 first), `strength` 0..1: out of both tips or one, a flame `flame` × as long from each if it flames. */
  private pop(n: number, strength: number, flame: number): void {
    const A = AFTERFIRE;
    const flames = flame > 1 || (this.flaming && (n < A.sure || Math.random() < A.chance));
    const only = Math.random() < A.single ? Math.floor(Math.random() * this.flames.length) : -1;
    this.flames.forEach((f, k) => {
      if (only >= 0 && k !== only) return;
      this.onPop(k === 0 ? -1 : 1, strength);
      if (!flames) return;
      f.age = 0;
      f.life = between(A.life) * (flame > 1 ? 1.4 : 1);
      f.length = between(A.length) * strength * flame;
      f.group.visible = true;
    });
  }

  /** A flame shooting out to its length, flickering and stretching as it burns out, then gone. */
  private burn(f: Flame, dt: number): void {
    if (!f.group.visible) return;
    const A = AFTERFIRE;
    f.age += dt;
    const p = f.age / f.life;
    if (p >= 1) {
      f.group.visible = false;
      return;
    }
    const out = Math.min(1, p / A.grow);
    const flicker = 0.85 + Math.random() * 0.3;
    const width = A.width * (0.6 + 0.4 * out) * flicker;
    f.group.scale.set(width, f.length * out * (1 + A.stretch * p) * flicker, width);
    for (const m of f.materials) m.opacity = (1 - p) ** 1.2;
  }

  /** Puts any flame out (a teleport or reset). */
  reset(): void {
    this.heat = 0;
    this.open = 0;
    this.left = 0;
    for (const f of this.flames) f.group.visible = false;
  }

  /** Its materials (its geometry goes with the car's root). */
  dispose(): void {
    for (const f of this.flames) for (const m of f.materials) m.dispose();
  }
}
