import * as THREE from 'three';
import type { Car, CarEvents, ContactSurface, Grind } from '../vehicle/car';
import { SnowCover } from '../vehicle/snowCover';
import type { GroundMix } from '../world/biome';
import type { BedGround } from '../world/imprints';
import { SOD_AREA, type Clods } from '../world/clods';
import { emptySample } from '../world/environment';
import type { TerrainField } from '../world/terrainField';
import { GroundScars, SAND_TRACKS } from './groundScars';
import { IceGlints } from './iceGlints';
import type { OrbitCamera } from './orbitCamera';
import { Particles } from './particles';
import { Sparks } from './sparks';
import { activeDesertLook } from './desertLook';
import { SUN_DIR } from './stage';

/** Feel values for all the feedback effects. */
const JUICE = {
  /**
   * Other cars throw particles and leave tracks only this close to the camera (m); the player's car
   * always does, however far the camera is (the map, photo or helicopter view).
   */
  effectRange: 120,
  /**
   * A boulder under snow (where the ground round it is snow): a hit throws `buriedRockSnow` puffs
   * of its snow (more the harder) with the sparks, and a scrape `buriedRockScrape` per spark.
   */
  buriedRockSnow: 10,
  buriedRockScrape: 0.6,
  /**
   * Thrown-up snow ("føyke"): powder clouds `snowCloud` × the other grounds' powder in size,
   * growing `snowGrow` m/s as they drift, hanging `snowHang` × as long; light enough to float
   * (`snowAir`: the share of gravity it feels and its drag, 1/s); ice crystals glittering in it,
   * `iceCrystals` with each puff on average.
   */
  snowCloud: 2.2,
  snowGrow: 1.6,
  snowHang: 3.2,
  snowAir: { gravity: 0.015, drag: 1.4 },
  /**
   * A snow puff fades while it overlaps a car's body (see clearOfCars): counting `puffCore` of its
   * radius as solid (its soft edge is nearly clear), it shows fully once `puffClear` m clear.
   */
  puffCore: 0.6,
  puffClear: 0.5,
  iceCrystals: 3,
  /**
   * Sand: heavy, thrown and falling back, not floating like dust. Tyres in sand throw `sand.rate` ×
   * the usual spray, as a rooster tail: back at `back` (min..max) of the car's speed (so behind it,
   * as the tread flings it) and `up` m/s up, rising 1–2 m and falling back within about a second
   * (`life` s), `spread` m/s to the sides; the undriven wheels throw `undriven` as much. A sliding
   * tyre throws a wall of sand the way it slides, `wall` (min..max) × the car's sideways speed, as
   * it ploughs it. Each particle is heavy sand (`size` m, `alpha`), or now and then a grain (clods,
   * `grains` of them) or fine dust that hangs a little (`dust`). A landing splashes it out round
   * each tyre, `splash` m/s outward and up per m/s of landing.
   */
  sand: {
    rate: 14,
    back: [0.6, 1] as const,
    up: [2.5, 5.5] as const,
    spread: 1.2,
    undriven: 0.4,
    wall: [0.5, 1.1] as const,
    wallFrom: 2,
    size: [0.4, 0.75] as const,
    life: [0.8, 1.3] as const,
    alpha: 0.9,
    grains: 0.2,
    dust: 0.15,
    splash: { count: 10, perSpeed: 2.5, max: 45, out: [0.25, 0.6] as const, up: [0.3, 0.7] as const },
    /**
     * Thrown sand takes the ground's colour where it's thrown up (particles aren't lit, so that's
     * brightened to about how the sunlit ground looks, paled toward white and warmed toward a richer
     * ochre (`ochre`), as much as the desert's look says: see DESERT_LOOKS' `plume`). Grains are
     * `grainShade` of it, the hanging dust `dustShade` (a paler dust, thin and hanging over the
     * sand, reads as white smoke).
     */
    ochre: new THREE.Color('#d6a868'),
    grainShade: 0.85,
    dustShade: 0.95,
    /**
     * And it's lit as the ground under it is: brighter on a slope facing the sun, darker and cooler
     * on one turned from it or in a dune's shadow, against plain level ground. The ground's light is
     * an `ambient` share from the sky, tinted `sky` (bluish: shade reads grey-olive on sand, not
     * brown), plus the sun's share × how square it faces the sun; worked out per colour channel.
     * The extra warmth (`warm`) only goes with the sunlight.
     */
    ambient: 0.45,
    sky: new THREE.Color('#9fb6dc'),
    /**
     * In a shadow another dune casts, it gets only the `ambient` share, as the ground does: found by
     * stepping from the spot toward the sun (`shadowStep` m first, each step `shadowGrowth` × the
     * last, out to `shadowReach` m: past the tallest dune's shadow) and seeing whether the ground
     * rises above the line. Not the car's own shadow.
     */
    shadowStep: 1.5,
    shadowGrowth: 1.15,
    shadowReach: 150,
  },
  /**
   * Tyre spray, particles per second per tyre: per m/s of sideways slip past `sprayFromSlip` (under
   * it a standing tyre's creep, from the solver or the slope's pull, would puff now and then).
   */
  sprayPerSlip: 9,
  sprayFromSlip: 0.3,
  sprayPerSpeed: 0.7,
  sprayFromSpeed: 6,
  /** Screen shake (trauma 0..1) per m/s of impact severity / landing speed. */
  shakePerSeverity: 0.06,
  maxImpactShake: 0.7,
  shakePerLanding: 0.05,
  landingShakeFrom: 4,
  maxLandingShake: 0.5,
  /** Camera dip per m/s of landing speed. */
  kickPerLanding: 0.09,
  /** Crashes of other cars this close still rattle the camera a little (m). */
  nearbyShakeRange: 40,
  /**
   * Sparks from the body grinding along rock or another car: per second per m/s of slide over
   * `sparkFrom`, per grinding contact. Torn off between the car and what it grinds on, they leave
   * with `sparkCarry` (min..max) of the slide, so they trail out behind the car; spread
   * `sparkSpread` m/s across it and up to `sparkLift` m/s off the surface.
   */
  sparksPerSlide: 30,
  sparkFrom: 2,
  sparkCarry: [0.3, 0.9],
  sparkSpread: 2,
  sparkLift: 2,
  /** Sparks on a hard hit: a base count plus more per m/s of severity, flung in a wide fan. */
  hitSparks: 15,
  hitSparksPerSeverity: 6,
  /**
   * Tracks in sand (see SAND_TRACKS), `sandTrack` m wide. The rear tyres run in the front ones'
   * tracks unless the car drifts sideways: they start pressing their own past `trackDrift[1]` m/s
   * and stop once it has stayed under `trackDrift[0]` for `trackHold` s, so a drift hovering
   * round the limit doesn't chop their track into short pieces.
   */
  sandTrack: 0.45,
  /** How deep the tracks press into firm sand, as a share of loose sand's (see Car.sandSoft): a faint print. */
  trackFirm: 0.35,
  /**
   * And by the weight on the tyre (TyreState.load: 1 standing), kept within `trackLoad`: deep where
   * it lands or the car compresses, shallow over crests and as it unloads before taking off. The
   * load is followed at once as it grows and over `trackRelease` s as it falls (a landing's spike
   * presses in fully).
   */
  trackLoad: [0.15, 1.6] as const,
  trackRelease: 0.08,
  trackDrift: [0.75, 1.5] as const,
  trackHold: 0.3,
  /**
   * Torn turf (see GroundScars). Only a tyre in a real slide tears the grass: its sideways slip,
   * held over `tearHold` s (bumps and body roll only spike it), past `tearSlip[0]` m/s, and its
   * slip angle past `tearAngle[0]`°, now and then; past both upper ends all the time. A wheel
   * locked by the handbrake skids along instead: it tears from `lockedTear[0]` m/s (held the same
   * way), all the time from `lockedTear[1]`. It leaves a rut `tyreScar` m wide.
   */
  tearSlip: [3.5, 7.5],
  tearAngle: [12, 25],
  lockedTear: [4, 8],
  tearHold: 0.3,
  tyreScar: 0.25,
  /** Ground tears only where at least this share of it shows grass or dirt (see TerrainField.softShare). */
  tearableFrom: 0.6,
  /**
   * A hit on grass harder than `gougeFrom` (m/s of severity) presses the body into it where it
   * touches: a small gouge at each touching point, `gouge` m across plus `gougePerSeverity` per
   * m/s of severity (up to `maxGouge`), stretched along the car's way by up to `gougeStretch` at
   * `stretchSpeed` m/s.
   */
  gougeFrom: 4.5,
  gouge: 0.1,
  gougePerSeverity: 0.015,
  maxGouge: 0.3,
  gougeStretch: 0.8,
  stretchSpeed: 15,
  /** A body in contact reports a hit every physics step: a car's next gouge waits this long (s), unless it's moved on by its width. */
  gougeGap: 0.25,
  /**
   * Landings that hit the ground faster than `landingGougeFrom` m/s (into it, square to its slope:
   * running down a steep slope is fast downward too) gouge under each tyre, `landingGouge` +
   * `landingGougePerSpeed` × that speed across.
   */
  landingGougeFrom: 7.5,
  landingGouge: 0.1,
  landingGougePerSpeed: 0.01,
  /** Sods torn out of a tyre's rut and thrown: per new piece of it, × how hard it slides. (Every gouge throws out its own.) */
  sodPerRut: 0.35,
};

const COLOR = {
  snow: new THREE.Color('#f4f8fc'),
  snowShade: new THREE.Color('#dce6f1'),
  /** Torn turf: grass bits and the dark soil under them, and the faint dust they raise. */
  turf: new THREE.Color('#5f8a3c'),
  soil: new THREE.Color('#5e4330'),
  grassDust: new THREE.Color('#b9b48f'),
  dirtDust: new THREE.Color('#9a7a5a'),
  stoneChip: new THREE.Color('#7f7b74'),

  rockDust: new THREE.Color('#9a9ca3'),
};

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const _across = new THREE.Vector3();
const _out = new THREE.Vector3();
const _slide = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const WHITE = new THREE.Color(1, 1, 1);
const _light = new THREE.Color();
/** The thrown sand's colours, from the ground it's thrown from (see Juice.sandTint). */
const _sandTint = new THREE.Color();
const _sandGrain = new THREE.Color();
const _sandDust = new THREE.Color();
const _side = new THREE.Vector3();
/** Each tyre's sand emitter key (its fractions carry over apart from its usual spray's). */
const sandKeys = new WeakMap<object, object>();
const _sandKey = (tyre: object): object => {
  let key = sandKeys.get(tyre);
  if (!key) sandKeys.set(tyre, (key = {}));
  return key;
};

/** A random number in [lo, hi). */
function between([lo, hi]: readonly [number, number]): number {
  return lo + Math.random() * (hi - lo);
}
const _mix: GroundMix = { snow: 0, grass: 0, dirt: 0, sand: 0, stone: 0 };
const _env = emptySample();
const _grassNormal = new THREE.Vector3();
const _grassEnv = emptySample();
type Ground = keyof GroundMix;

/**
 * "Juice": feedback that makes driving and crashing feel physical. Spray from
 * tyres and puffs on landings and impacts that match the ground (snow powder,
 * torn turf, dirt, stone dust), sparks from metal on rock or metal, screen
 * shake and a landing dip. (What a hit tree drops is the Litter's.)
 */
export class Juice implements CarEvents {
  /** Light stuff that hangs in the air: dust. */
  private readonly snow: Particles;
  /** Snow powder, lighter still: it floats and drifts. */
  private readonly powder: Particles;
  /** Ice crystals glittering in the thrown-up snow. */
  private readonly ice: IceGlints;
  /** Snow building up on the cars' paint. */
  private readonly carSnow = new SnowCover();
  /** Each car's body box in its own space (see bodyBox). */
  private readonly bodyBoxes = new WeakMap<Car, THREE.Box3>();
  /** Heavy bits that fall straight back: turf, soil clods, stone chips. */
  private readonly clods: Particles;
  /** Thrown sand: heavy, dense, falling back within a second. */
  private readonly sand: Particles;
  private readonly sparks: Sparks;
  /** Fractional particles carried between frames, per emitter. */
  private readonly carry = new WeakMap<object, number>();
  /** Emitter keys for a car's grinding contacts, by index (shared between cars: they only carry fractions). */
  private readonly grindKeys = Array.from({ length: 8 }, () => ({}));
  private readonly scars: GroundScars;
  /** Tracks pressed into sand, kept apart from the torn turf (they last longer: see SAND_TRACKS). */
  private readonly tracks: GroundScars;
  /** Each car's last gouge: where, how wide, and when (see `time`). */
  private readonly lastGouge = new WeakMap<Car, { at: THREE.Vector3; radius: number; time: number }>();
  /** Each tyre's slip (m/s), slip angle (°) and locked skid (m/s), held over JUICE.tearHold. */
  private readonly heldSlip = new WeakMap<object, { slip: number; angle: number; skid: number }>();
  /** How long (s) each rear tyre's drift has stayed calm (see JUICE.trackDrift); Infinity before it ever drifted. */
  private readonly trackCalm = new WeakMap<object, number>();
  /** Each tyre's load as its track presses it (see JUICE.trackLoad). */
  private readonly trackLoad = new WeakMap<object, number>();
  /** Seconds of game time so far. */
  private time = 0;

  constructor(
    scene: THREE.Scene,
    private readonly field: TerrainField,
    private readonly orbit: OrbitCamera,
    private readonly camera: THREE.Camera,
    private readonly isPlayer: (car: Car) => boolean,
    /** The drawn ground's height at (x, z) (see Terrain.surfaceHeight), for laying scars on it. */
    surfaceHeight: (x: number, z: number) => number,
    /** Lasting clods and sods, for the turf the car tears up. */
    private readonly groundBits: Clods,
  ) {
    this.scars = new GroundScars(scene, surfaceHeight, (x, z, out) =>
      field.biome.colour(x, z, field.normal(x, z, _grassNormal), field.environment.at(x, z, _grassEnv), out),
    );
    this.tracks = new GroundScars(
      scene,
      surfaceHeight,
      (x, z, out) => field.biome.colour(x, z, field.normal(x, z, _grassNormal), field.environment.at(x, z, _grassEnv), out),
      SAND_TRACKS,
    );
    this.snow = new Particles(scene, field, { capacity: 2500, blending: THREE.NormalBlending, gravity: 0.25, drag: 2.5 });
    this.powder = new Particles(scene, field, { capacity: 4500, blending: THREE.NormalBlending, ...JUICE.snowAir });
    this.clods = new Particles(scene, field, { capacity: 1500, blending: THREE.NormalBlending, gravity: 1, drag: 0.6 });
    this.sand = new Particles(scene, field, { capacity: 3000, blending: THREE.NormalBlending, gravity: 1, drag: 0.8 });
    this.sparks = new Sparks(scene, field, 1500);
    this.ice = new IceGlints(scene, (x, z) => field.quickHeight(x, z));
  }

  /** How hard it snows now (0..1): falling snow settles on the cars (see SNOW_FALL). */
  snowfall = 0;

  update(dt: number, cars: readonly Car[], halfHeight: number): void {
    this.time += dt;
    for (const car of cars) {
      if (!this.inRange(car)) continue;
      this.tyreSpray(dt, car);
      this.carSnow.update(dt, car, car.model.pieces, car.model.root, car.velocity, car.tyreGround.snow, this.field.biome.warmth(car.position.z), this.snowfall);
      this.scrape(dt, car);
      this.tear(dt, car);
    }
    this.scars.update();
    this.tracks.update();
    this.snow.update(dt, halfHeight);
    this.powder.update(dt, halfHeight, this.clearOfCars(cars));
    this.ice.update(dt);
    this.clods.update(dt, halfHeight);
    this.sand.update(dt, halfHeight);
    this.sparks.update(dt, halfHeight);
  }

  /**
   * How clear of the cars near the camera a puff at (x, y, z), `radius` m round, is (see
   * Particles.update): it fades while it overlaps a car's body (its box, see bodyBox) and shows once
   * it has drifted `JUICE.puffClear` m past touching, so no flat sprite cuts through the paint.
   */
  private clearOfCars(cars: readonly Car[]): (x: number, y: number, z: number, radius: number) => number {
    const near = cars.filter((c) => this.inRange(c));
    const toLocal = near.map((c) => new THREE.Matrix4().copy(c.model.root.matrixWorld).invert());
    const boxes = near.map((c) => this.bodyBox(c));
    return (x, y, z, radius) => {
      let clear = 1;
      for (let k = 0; k < near.length; k++) {
        _p.set(x, y, z).applyMatrix4(toLocal[k]);
        const gap = boxDistance(_p, boxes[k]) - radius * JUICE.puffCore;
        clear = Math.min(clear, THREE.MathUtils.smoothstep(gap, 0, JUICE.puffClear));
      }
      return clear;
    };
  }

  /** The car's body as a box in its own space (measured once from its model). */
  private bodyBox(car: Car): THREE.Box3 {
    let box = this.bodyBoxes.get(car);
    if (!box) {
      box = new THREE.Box3();
      const root = car.model.root;
      root.updateMatrixWorld(true);
      const toLocal = new THREE.Matrix4().copy(root.matrixWorld).invert();
      const part = new THREE.Box3();
      root.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || !o.visible) return;
        o.geometry.computeBoundingBox();
        part.copy(o.geometry.boundingBox!).applyMatrix4(_m.multiplyMatrices(toLocal, o.matrixWorld));
        box!.union(part);
      });
      this.bodyBoxes.set(car, box);
    }
    return box;
  }

  // --- CarEvents

  impact(car: Car, at: THREE.Vector3, severity: number, surface: ContactSurface): void {
    // A hit into snow packs it on round the hit.
    if (surface === 'ground' && !this.isHard(at) && this.groundAt(at).snow > 0.5) this.carSnow.hit(car, car.model.pieces, car.model.root, at, severity);
    if (this.inRange(car)) {
      const k = Math.min(1, severity / 12);
      if (surface === 'metal' || surface === 'rock' || (surface === 'ground' && this.isHard(at))) {
        this.burstSparks(at, car.velocity, JUICE.hitSparks + Math.round(JUICE.hitSparksPerSeverity * severity));
        // A boulder under snow throws its snow too, so a buried rock reads as one.
        if (surface === 'rock' && this.groundAt(at).snow > 0.5) this.burstSnow(at, car.velocity, JUICE.buriedRockSnow + Math.round(20 * k), 1.5 + 3 * k);
        else if (surface !== 'metal') this.burstDust(at, car.velocity, 6, 1.5, COLOR.rockDust);
      } else if (surface !== 'tree') {
        this.burstGround(at, car.velocity, 8 + Math.round(40 * k), 2 + 4 * k);
        if (surface === 'ground' && severity > JUICE.gougeFrom && grassy(this.groundAt(at))) this.gouges(car, at, severity);
      }
    }

    const J = JUICE;
    if (this.isPlayer(car)) {
      this.orbit.addTrauma(Math.min(J.maxImpactShake, severity * J.shakePerSeverity));
    } else {
      const d = at.distanceTo(this.camera.position);
      if (d < J.nearbyShakeRange) this.orbit.addTrauma((1 - d / J.nearbyShakeRange) * severity * J.shakePerSeverity * 0.5);
    }
  }

  /** A boulder tearing out of its bed: soil clods and a brown cloud (stone chips and grey dust from rock, sand from sand), more for a bigger one. */
  uproot(at: THREE.Vector3, velocity: THREE.Vector3, radius: number, ground: BedGround): void {
    const kind: Ground = ground === 'rock' ? 'stone' : ground === 'sand' ? 'sand' : 'dirt';
    const count = Math.round(6 + 10 * radius);
    for (let i = 0; i < count; i++) {
      _v.copy(velocity).multiplyScalar(0.5);
      _v.x += (Math.random() - 0.5) * 3;
      _v.y += 1 + Math.random() * 2.5;
      _v.z += (Math.random() - 0.5) * 3;
      _p.set(at.x + (Math.random() - 0.5) * radius, at.y + 0.1, at.z + (Math.random() - 0.5) * radius);
      this.emitGround(kind, _p, _v, 0.3 + 0.2 * radius);
    }
  }

  glass(): void {}

  clank(): void {}

  land(car: Car, _at: THREE.Vector3, strength: number): void {
    if (this.inRange(car)) {
      for (const tyre of car.tyres) {
        if (!tyre.attached || !tyre.grounded || this.isRock(tyre.contact)) continue;
        if (this.groundAt(tyre.contact).sand > 0.5) this.splashSand(tyre.contact, car.velocity, strength);
        else this.burstGround(tyre.contact, car.velocity, Math.min(25, 6 + Math.round(strength * 1.5)), 1 + strength * 0.25);
      }
      const J = JUICE;
      const p = car.position;
      const into = Math.max(0, -car.velocity.dot(this.field.normal(p.x, p.z, _n)));
      if (into > J.landingGougeFrom && grassy(car.tyreGround)) {
        for (const tyre of car.tyres) {
          if (tyre.attached && tyre.grounded) this.hole(tyre.contact, car.velocity, J.landingGouge + J.landingGougePerSpeed * into, 1.3);
        }
      }
    }
    if (!this.isPlayer(car)) return;
    const J = JUICE;
    if (strength > J.landingShakeFrom) this.orbit.addTrauma(Math.min(J.maxLandingShake, (strength - J.landingShakeFrom) * J.shakePerLanding));
    this.orbit.kick(strength * J.kickPerLanding);
  }

  // --- Continuous emitters

  private tyreSpray(dt: number, car: Car): void {
    const speed = Math.abs(car.forwardSpeed);
    const boost = car.lastInput.handbrake || car.lastInput.parkingBrake ? 1.5 : 1;
    for (const tyre of car.tyres) {
      if (!tyre.attached || !tyre.grounded) continue;
      const rate = (Math.max(0, tyre.slip - JUICE.sprayFromSlip) * JUICE.sprayPerSlip + Math.max(0, speed - JUICE.sprayFromSpeed) * JUICE.sprayPerSpeed) * boost;
      const n = this.take(tyre, rate * dt);
      if (n === 0 || this.isRock(tyre.contact)) continue;
      const ground = this.groundAt(tyre.contact);
      if (ground.snow > 0) this.carSnow.spray(car, car.model.root, tyre.contact, n * ground.snow);
      if (ground.sand > 0.5) {
        this.sandSpray(car, tyre, n);
        continue;
      }
      _p.copy(tyre.contact).setY(tyre.contact.y + 0.1);
      for (let i = 0; i < n; i++) {
        _v.copy(car.velocity).multiplyScalar(0.35);
        _v.x += (Math.random() - 0.5) * 3;
        _v.y += 1 + Math.random() * (1 + tyre.slip * 0.3);
        _v.z += (Math.random() - 0.5) * 3;
        this.emitGround(pickGround(), _p, _v, 0.25);
      }
    }
  }

  /**
   * The body grinding along rock or another car throws sparks from each contact (see grind); a
   * body dragging through snow, grass or dirt throws a plume of it.
   */
  private scrape(dt: number, car: Car): void {
    const grinds = car.grinds;
    for (let i = 0; i < grinds.length; i++) {
      if (grinds[i].surface !== 'tree') this.grind(dt, grinds[i], this.grindKeys[i]);
    }
    const speed = car.velocity.length();
    if (!car.scraping || speed < 3) return;
    const at = car.scrapePoint;
    if (car.scrapeSurface !== 'ground' || this.isHard(at)) return;
    const n = this.take(car, speed * 2 * dt);
    if (n > 0) this.burstGround(at, car.velocity, n, 1.5);
  }

  /**
   * Tyres sliding hard on grass, or skidding locked by the handbrake, tear it up behind them,
   * patchily at first and all the way at full slide.
   */
  private tear(dt: number, car: Car): void {
    const J = JUICE;
    const onGrass = grassy(car.tyreGround);
    const hold = Math.min(1, dt / J.tearHold);
    // How fast the car drifts sideways (m/s).
    _fwd.set(0, 0, -1).applyQuaternion(car.model.root.quaternion);
    const drift = Math.sqrt(Math.max(0, car.velocity.lengthSq() - car.velocity.dot(_fwd) ** 2));
    for (const tyre of car.tyres) {
      let held = this.heldSlip.get(tyre);
      if (!held) this.heldSlip.set(tyre, (held = { slip: 0, angle: 0, skid: 0 }));
      const rolling = tyre.attached && tyre.grounded;
      const angle = rolling ? THREE.MathUtils.radToDeg(Math.atan2(tyre.slip, Math.abs(car.forwardSpeed))) : 0;
      held.slip += ((rolling ? tyre.slip : 0) - held.slip) * hold;
      held.angle += (angle - held.angle) * hold;
      held.skid += ((rolling && tyre.locked ? Math.hypot(car.forwardSpeed, tyre.slip) : 0) - held.skid) * hold;
      if (onGrass && rolling) {
        const sliding = Math.min(
          THREE.MathUtils.smoothstep(held.slip, J.tearSlip[0], J.tearSlip[1]),
          THREE.MathUtils.smoothstep(held.angle, J.tearAngle[0], J.tearAngle[1]),
        );
        const torn = Math.max(sliding, THREE.MathUtils.smoothstep(held.skid, J.lockedTear[0], J.lockedTear[1]));
        // A patchy tear: streaks start and break off at random, holding longer the harder it slides;
        // never onto rock or snow under this very tyre.
        const tearing = torn > 0 && this.tearable(tyre.contact) && (torn >= 1 || (this.scars.streaking(tyre) ? Math.random() > (1 - torn) * 4 * dt : Math.random() < torn * 6 * dt));
        if (this.scars.streak(tyre, tyre.contact, car.velocity, J.tyreScar, tearing) && Math.random() < J.sodPerRut * torn) {
          this.groundBits.sods(tyre.contact, car.velocity, 1, 0.16 + 0.1 * Math.random());
        }
      } else this.scars.streak(tyre, tyre.contact, car.velocity, J.tyreScar, false);
      // A rolling tyre presses a track into sand; the rear ones only off the front ones' (see trackDrift).
      let own = tyre.front;
      if (!own) {
        let since = this.trackCalm.get(tyre) ?? Infinity;
        if (drift > J.trackDrift[1]) since = 0;
        else if (drift < J.trackDrift[0] || since > 0) since += dt;
        this.trackCalm.set(tyre, since);
        own = since < J.trackHold;
      }
      const inSand = rolling && own && !this.isRock(tyre.contact) && this.groundAt(tyre.contact).sand > 0.5;
      const was = this.trackLoad.get(tyre) ?? 1;
      const load = rolling ? (tyre.load >= was ? tyre.load : was + (tyre.load - was) * Math.min(1, dt / J.trackRelease)) : 0;
      this.trackLoad.set(tyre, load);
      const pressed = THREE.MathUtils.clamp(load, J.trackLoad[0], J.trackLoad[1]);
      this.tracks.streak(tyre, tyre.contact, car.velocity, J.sandTrack, inSand, (J.trackFirm + (1 - J.trackFirm) * car.sandSoft) * pressed);
    }
  }

  /**
   * A hit on grass presses the body into it: a small gouge where each corner or edge touched
   * (see Car.hitPoints), stretched along the car's way, throwing out turf.
   */
  private gouges(car: Car, at: THREE.Vector3, severity: number): void {
    const J = JUICE;
    const radius = Math.min(J.maxGouge, J.gouge + J.gougePerSeverity * severity);
    const last = this.lastGouge.get(car);
    if (last && this.time - last.time < J.gougeGap && last.at.distanceTo(at) < last.radius) return;
    this.lastGouge.set(car, { at: at.clone(), radius, time: this.time });
    const velocity = car.velocity;
    const speed = Math.hypot(velocity.x, velocity.z);
    const stretch = 1 + J.gougeStretch * Math.min(1, speed / J.stretchSpeed);
    const points = car.hitPoints;
    const marked: THREE.Vector3[] = [];
    for (const point of points.length > 0 ? points : [at]) {
      // Points closer than a gouge's width make one gouge.
      if (marked.some((m) => m.distanceTo(point) < radius * 1.5)) continue;
      marked.push(point);
      this.hole(point, velocity, radius * (0.8 + 0.4 * Math.random()), stretch * (0.8 + 0.4 * Math.random()));
    }
    this.groundBits.burst(at, velocity, radius, 'grass');
  }

  /** Whether the ground at `at` is grass or dirt the car can tear up: not snow, stone or rock face. */
  private tearable(at: THREE.Vector3): boolean {
    return this.field.softShare(at.x, at.z) > JUICE.tearableFrom;
  }

  /** A gouge, and the sod torn out of it thrown on: about as big as the hole it leaves. Only in grass or dirt. */
  private hole(at: THREE.Vector3, velocity: THREE.Vector3, radius: number, stretch: number): void {
    if (!this.tearable(at)) return;
    this.scars.gouge(at, velocity, radius, stretch);
    this.groundBits.sods(at, velocity, 1, Math.sqrt((Math.PI * radius * radius * stretch) / SOD_AREA), false);
  }

  /** Sparks streaming off one grinding contact, along the slide, with fractions carried per `key`. */
  private grind(dt: number, grind: Grind, key: object): void {
    const J = JUICE;
    const speed = grind.slide.length();
    if (speed < J.sparkFrom) return;
    const n = this.take(key, (speed - J.sparkFrom) * J.sparksPerSlide * dt);
    if (n === 0) return;
    // The surface they fly off, facing out of it: on the ground its own (a box edge landing on it
    // reports a slanted contact normal, which would send the sparks steeply up); on anything else
    // the contact's (which points out of the car, into it).
    if (grind.surface === 'ground') this.field.normal(grind.at.x, grind.at.z, _out);
    else _out.copy(grind.normal).negate();
    // Along it: the slide laid onto the surface.
    _slide.copy(grind.slide).addScaledVector(_out, -grind.slide.dot(_out));
    _across.crossVectors(_out, _slide).normalize();
    for (let i = 0; i < n; i++) {
      _v.copy(_slide).multiplyScalar(J.sparkCarry[0] + (J.sparkCarry[1] - J.sparkCarry[0]) * Math.random());
      _v.addScaledVector(_across, (Math.random() - 0.5) * 2 * J.sparkSpread);
      _v.addScaledVector(_out, Math.random() * J.sparkLift);
      // Spread along the last step's slide, so a stream doesn't come out of one point, and start
      // just off the surface.
      _p.copy(grind.at).addScaledVector(_slide, -Math.random() * 0.02).addScaledVector(_out, 0.03);
      this.sparks.emit({ position: _p, velocity: _v, life: 0.25 + Math.random() * 0.45 });
    }
    // Scraping a boulder under snow scrapes its snow off as well.
    if (grind.surface === 'rock' && this.groundAt(grind.at).snow > 0.5) this.burstSnow(grind.at, grind.slide, Math.ceil(n * J.buriedRockScrape), 1);
  }

  /** A puff of snow (powder and glitter, see emitGround) thrown from `at`. */
  private burstSnow(at: THREE.Vector3, carry: THREE.Vector3, count: number, spread: number): void {
    for (let i = 0; i < count; i++) {
      _v.copy(carry).multiplyScalar(0.3);
      _v.x += (Math.random() - 0.5) * 2 * spread;
      _v.y += Math.random() * spread;
      _v.z += (Math.random() - 0.5) * 2 * spread;
      this.emitGround('snow', at, _v, 0.3);
    }
  }

  // --- Bursts

  /** A puff of whatever the ground at `at` is made of (see emitGround). */
  /**
   * A tyre in sand throws `n` × JUICE.sand.rate particles (fewer from an undriven wheel): a rooster
   * tail back and up, and while the car slides, a wall of sand the way it slides.
   */
  private sandSpray(car: Car, tyre: Car['tyres'][number], n: number): void {
    const S = JUICE.sand;
    const count = this.take(_sandKey(tyre), n * S.rate * (tyre.driven ? 1 : S.undriven));
    if (count === 0) return;
    _fwd.set(0, 0, -1).applyQuaternion(car.model.root.quaternion);
    _fwd.y = 0;
    _fwd.normalize();
    // The car's sideways drift, the way a slide ploughs the sand.
    _side.copy(car.velocity).addScaledVector(_fwd, -car.velocity.dot(_fwd));
    _side.y = 0;
    const drift = _side.length();
    if (drift > 0) _side.divideScalar(drift);
    const speed = Math.abs(car.forwardSpeed);
    _p.copy(tyre.contact).setY(tyre.contact.y + 0.15);
    this.sandTint(tyre.contact);
    for (let i = 0; i < count; i++) {
      _v.copy(car.velocity).addScaledVector(_fwd, -speed * between(S.back) * Math.sign(car.forwardSpeed || 1));
      if (drift > S.wallFrom && Math.random() < 0.5) _v.addScaledVector(_side, drift * between(S.wall));
      _v.x += (Math.random() - 0.5) * 2 * S.spread;
      _v.z += (Math.random() - 0.5) * 2 * S.spread;
      _v.y += between(S.up);
      this.emitSand(_p, _v, 1);
    }
  }

  /** A landing in sand: a splash thrown out round the tyre, more and further the harder it landed. */
  private splashSand(at: THREE.Vector3, carry: THREE.Vector3, strength: number): void {
    const S = JUICE.sand.splash;
    const count = Math.min(S.max, S.count + Math.round(S.perSpeed * strength));
    this.sandTint(at);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const out = strength * between(S.out);
      _v.copy(carry).multiplyScalar(0.3);
      _v.x += Math.cos(a) * out;
      _v.z += Math.sin(a) * out;
      _v.y += 1 + strength * between(S.up);
      this.emitSand(at, _v, 1.2);
    }
  }

  /** Sets the thrown sand's colours (see JUICE.sand.light) from the ground at `at`. */
  private sandTint(at: THREE.Vector3): void {
    const S = JUICE.sand;
    const f = this.field;
    // The normal over a mesh cell, as the ground's faces are lit.
    f.normal(at.x, at.z, _n, 1);
    f.biome.colour(at.x, at.z, _n, f.environment.at(at.x, at.z, _env), _sandTint);
    // How much sun falls here against plain level ground (0 in shadow), and the light per channel.
    const sun = this.sunHidden(at) ? 0 : Math.max(0, _n.dot(SUN_DIR)) / SUN_DIR.y;
    const direct = 1 - S.ambient;
    const sky = S.sky;
    _light.setRGB(
      (S.ambient * sky.r + direct * sun) / (S.ambient * sky.r + direct),
      (S.ambient * sky.g + direct * sun) / (S.ambient * sky.g + direct),
      (S.ambient * sky.b + direct * sun) / (S.ambient * sky.b + direct),
    );
    // How it's brightened, paled and warmed follows the desert's look (see DESERT_LOOKS' plume).
    const P = activeDesertLook().plume;
    _sandTint.multiplyScalar(P.light).lerp(WHITE, P.pale).lerp(S.ochre, P.warm * Math.min(1, sun)).multiply(_light);
    _sandGrain.copy(_sandTint).multiplyScalar(S.grainShade);
    _sandDust.copy(_sandTint).multiplyScalar(S.dustShade);
  }

  /** Whether the ground hides the sun from `at` (see JUICE.sand.shadowStep). */
  private sunHidden(at: THREE.Vector3): boolean {
    const S = JUICE.sand;
    for (let d = S.shadowStep; d < S.shadowReach; d *= S.shadowGrowth) {
      if (this.field.quickHeight(at.x + SUN_DIR.x * d, at.z + SUN_DIR.z * d) > at.y + SUN_DIR.y * d) return true;
    }
    return false;
  }

  /**
   * One particle of thrown sand: mostly heavy sand, now and then a grain or a little fine dust, in
   * the colours sandTint last set.
   */
  private emitSand(at: THREE.Vector3, velocity: THREE.Vector3, scale: number): void {
    const S = JUICE.sand;
    const r = Math.random();
    if (r < S.grains) {
      this.clods.emit({ position: at, velocity, size: 0.05 + Math.random() * 0.05, grow: 0, life: 0.7 + Math.random() * 0.5, color: _sandGrain, alpha: 1 });
    } else if (r < S.grains + S.dust) {
      this.snow.emit({ position: at, velocity, size: 0.5 * scale * (1 + Math.random()), grow: 0.8, life: 1.4 + Math.random() * 0.8, color: _sandDust, alpha: 0.35 });
    } else {
      this.sand.emit({ position: at, velocity, size: between(S.size) * scale, grow: 0.5, life: between(S.life), color: Math.random() < 0.5 ? _sandGrain : _sandTint, alpha: S.alpha });
    }
  }

  private burstGround(at: THREE.Vector3, carry: THREE.Vector3, count: number, spread: number): void {
    this.groundAt(at);
    for (let i = 0; i < count; i++) {
      _v.copy(carry).multiplyScalar(0.3);
      _v.x += (Math.random() - 0.5) * 2 * spread;
      _v.y += Math.random() * spread;
      _v.z += (Math.random() - 0.5) * 2 * spread;
      this.emitGround(pickGround(), at, _v, 0.3);
    }
  }

  private burstDust(at: THREE.Vector3, carry: THREE.Vector3, count: number, spread: number, color: THREE.Color): void {
    for (let i = 0; i < count; i++) {
      _v.copy(carry).multiplyScalar(0.3);
      _v.x += (Math.random() - 0.5) * 2 * spread;
      _v.y += Math.random() * spread;
      _v.z += (Math.random() - 0.5) * 2 * spread;
      this.snow.emit({ position: at, velocity: _v, size: 0.3 + Math.random() * 0.3, grow: 1.1, life: 0.8 + Math.random() * 0.8, color, alpha: 0.75 });
    }
  }

  /**
   * One particle of thrown-up ground, `size` the base for powder: snow is light powder that
   * hangs; grass tears into turf and soil bits that fall back, with a faint dust; dirt raises a
   * brown cloud and clods; stone gives grey dust and chips.
   */
  private emitGround(ground: Ground, at: THREE.Vector3, velocity: THREE.Vector3, size: number): void {
    const r = Math.random();
    const powder = (color: THREE.Color, scale: number, alpha: number, life: number) =>
      this.snow.emit({ position: at, velocity, size: size * scale * (1 + Math.random() * 0.8), grow: 1, life: life * (0.8 + Math.random() * 0.6), color, alpha });
    const clod = (color: THREE.Color) =>
      this.clods.emit({ position: at, velocity, size: 0.07 + Math.random() * 0.07, grow: 0, life: 0.7 + Math.random() * 0.5, color, alpha: 1 });
    if (ground === 'snow') {
      const J = JUICE;
      this.powder.emit({
        position: at,
        velocity,
        size: size * J.snowCloud * (1 + Math.random() * 0.8),
        grow: J.snowGrow,
        life: J.snowHang * (0.8 + Math.random() * 0.6),
        color: r < 0.5 ? COLOR.snow : COLOR.snowShade,
        alpha: 0.7,
      });
      this.ice.emit(at, velocity, Math.floor(JUICE.iceCrystals + Math.random()));
    }
    else if (ground === 'grass') r < 0.7 ? clod(r < 0.45 ? COLOR.turf : COLOR.soil) : powder(COLOR.grassDust, 1, 0.3, 0.9);
    else if (ground === 'dirt') r < 0.4 ? clod(COLOR.soil) : powder(COLOR.dirtDust, 1.4, 0.5, 1.6);
    else if (ground === 'sand') {
      this.sandTint(at);
      this.emitSand(at, velocity, size / 0.25);
    }
    else r < 0.5 ? clod(COLOR.stoneChip) : powder(COLOR.rockDust, 0.9, 0.5, 0.9);
  }

  /** A hard hit's fan of sparks, carried on with the car and flung wide. */
  private burstSparks(at: THREE.Vector3, carry: THREE.Vector3, count: number): void {
    for (let i = 0; i < count; i++) {
      _v.copy(carry).multiplyScalar(0.4 + 0.4 * Math.random());
      _v.x += (Math.random() - 0.5) * 10;
      _v.y += 1 + Math.random() * 5;
      _v.z += (Math.random() - 0.5) * 10;
      this.sparks.emit({ position: at, velocity: _v, life: 0.25 + Math.random() * 0.5 });
    }
  }

  // --- Helpers

  /** Whole particles to emit now for `amount` (fractions carry over per emitter). */
  private take(emitter: object, amount: number): number {
    const total = (this.carry.get(emitter) ?? 0) + amount;
    const n = Math.floor(total);
    this.carry.set(emitter, total - n);
    return n;
  }

  private isRock(at: THREE.Vector3): boolean {
    return this.field.isRockFace(at.x, at.z);
  }

  /** Hard ground that metal sparks against (see TerrainField.isHard). */
  private isHard(at: THREE.Vector3): boolean {
    return this.field.isHard(at.x, at.z);
  }

  /** What the ground at `at` is made of; also leaves it in the shared mix that pickGround reads. */
  private groundAt(at: THREE.Vector3): GroundMix {
    return this.field.biome.mix(at.x, at.z, this.field.normal(at.x, at.z, _n), this.field.environment.at(at.x, at.z, _env), _mix);
  }

  private near(at: THREE.Vector3): boolean {
    return at.distanceTo(this.camera.position) < JUICE.effectRange;
  }

  /** Whether `car` makes its effects (see JUICE.effectRange). */
  private inRange(car: Car): boolean {
    return this.isPlayer(car) || this.near(car.position);
  }
}

/** How far `p` is outside `box` (m; negative inside). */
function boxDistance(p: THREE.Vector3, box: THREE.Box3): number {
  const dx = Math.max(box.min.x - p.x, p.x - box.max.x);
  const dy = Math.max(box.min.y - p.y, p.y - box.max.y);
  const dz = Math.max(box.min.z - p.z, p.z - box.max.z);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0), Math.max(dz, 0));
  return outside + Math.min(Math.max(dx, dy, dz), 0);
}

/** Mostly grass or dirt, not hard ground (stone counts 1 there on top of its cover): ground that tears. */
function grassy(g: GroundMix): boolean {
  const total = g.snow + g.grass + g.dirt + g.sand + g.stone;
  return total > 0 && g.stone < 0.5 && (g.grass + g.dirt) / total > 0.5;
}

/** A random ground material, weighted by the shared mix (set by Juice.groundAt). */
function pickGround(): Ground {
  let r = Math.random();
  for (const g of ['snow', 'grass', 'dirt', 'sand', 'stone'] as const) {
    r -= _mix[g];
    if (r < 0) return g;
  }
  return 'grass';
}
