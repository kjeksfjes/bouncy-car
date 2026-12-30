import * as THREE from 'three';
import type { Visibility } from './render/visibility';
import { AiDriver, type DriverStyle } from './vehicle/aiDriver';
import type { Car } from './vehicle/car';
import type { Terrain } from './world/terrain';
import type { TerrainField } from './world/terrainField';
import type { Obstacles } from './world/details';
import { newPaint } from './vehicle/carPaint';
import { randomPlate } from './vehicle/licensePlate';
import { ENGINE_TUNES, pickAiTune, varied, type EngineTune, type EngineTuneName } from './audio/engineTunes';
import { loadPaintNames, type PaintNames } from './vehicle/paintNames';
import { clearPose, newCarPose } from './vehicle/clearPose';
import type { RaceDriver } from './race';

/**
 * AI traffic that comes and goes around the player. Cars only ever appear or
 * disappear where the camera can't see, so they seem to have been there all along.
 * In a race (see lineUp) the cars lined up are the field to the end: none come or go, however
 * far off they are (the terrain is kept loaded round each, see Game.streamCenters), and a wreck
 * gets a new car where it lies (see renew).
 */
const TRAFFIC = {
  maxCars: 4,
  firstSpawnDelay: 5,
  /** Random pause between spawns (s); long gaps mean stretches with no traffic. */
  spawnGapMin: 6,
  spawnGapMax: 20,
  /** Retry delay when no hidden, valid spot was found (s). */
  retryDelay: 0.5,
  spawnDistanceMin: 60,
  spawnDistanceMax: 160,
  spotAttempts: 12,
  /** Keep spawns this far from tree trunks and other cars (m). */
  treeClearance: 4,
  carSpacing: 12,
  /** Minimum ground normal Y at a spawn spot (≈ max 32° slope). */
  minGroundUp: 0.85,
  /** A car is treated as a sphere this big for the "can the camera see it" test (m). */
  carViewRadius: 4,
  /** Hidden cars further away than this are removed (m). */
  despawnDistance: 220,
  /** Hidden wrecks (dead engine) are removed sooner. */
  wreckDespawnDistance: 60,
  /** A car spawned rolling is going this fast (m/s, at random between these), as if mid-run. */
  rollingSpeed: [20, 31] as const,
  /**
   * In free ride each car's driver is drawn at random: how bold and how precise, each between
   * `bold` and `precise` [min, max] (see DriverStyle), so some crash and some don't, some are fast
   * and some slow. A car spawned behind the player (as most are: ahead is mostly in view) only
   * ever comes into sight by catching up, so its boldness is drawn from `behindBold`: the faster
   * drivers. Measured against a top-tier autopilot on snow, drivers less bold than about 0.7 fell
   * further behind until they were removed, unseen. Feel values.
   */
  bold: [0, 1] as const,
  precise: [0, 1] as const,
  behindBold: [0.7, 1] as const,
  /** Underground by more than this (m) = fell through unloaded ground. */
  underground: 3,
  /**
   * Lined up across the slope beside the player (see lineUp), `gridGap` m apart, a spot moved
   * on outward while a trunk or boulder stands within `gridClearance` m of it.
   */
  gridGap: 6,
  gridClearance: 2.5,
};

export interface AiCar {
  car: Car;
  driver: AiDriver;
  /** Its paint (hex), made for it (see newPaint), and the colour's name, once the names have loaded (see PaintNames). */
  paint: string;
  name: string | null;
  /** Which engine sound it has, and its own take on it, kept when it gets a new car (see varied). */
  engine: { name: EngineTuneName; tune: EngineTune };
  /** What its license plates say, kept when it gets a new car. */
  plate: string;
}

type CarFactory = (position: THREE.Vector3, yaw: number, paint: string, engine: EngineTune, plate: string) => Car;

const _spot = new THREE.Vector3();
const _n = new THREE.Vector3();

export class Traffic {
  private readonly active: AiCar[] = [];
  private timer = TRAFFIC.firstSpawnDelay;
  /** Lined up and waiting for the player to set off (see lineUp, go). */
  private waiting = false;
  /** Racing: the lined-up cars are the field to the end (see lineUp, endRace). */
  private race = false;
  /** Wrecks whose drivers asked for a new car, given one at the next update (see renew). */
  private readonly wrecks = new Set<Car>();
  private names: PaintNames | null = null;

  /** @param playerPaint the player's car's paint, which theirs keep well clear of (see PAINT.fromPlayer) */
  constructor(
    private readonly field: TerrainField,
    private readonly obstacles: Obstacles,
    private readonly terrain: Terrain,
    private readonly createCar: CarFactory,
    private readonly playerPaint: string,
  ) {
    loadPaintNames().then((names) => (this.names = names));
  }

  get cars(): readonly AiCar[] {
    return this.active;
  }

  /** Whether the cars are lined up, holding still (the player's too) until the player sets off (see lineUp). */
  get holding(): boolean {
    return this.waiting;
  }

  /** Whether a race is on (see lineUp). */
  get racing(): boolean {
    return this.race;
  }

  /**
   * A race: replaces the traffic with a full line of cars across the slope beside (x, z), facing
   * downhill and standing still (see TRAFFIC.gridGap); they hold there until `go`, then race (see
   * AiDriver.racing), and they're the field until `endRace`. One car for each of `drivers`, in
   * that order along the line.
   */
  lineUp(x: number, z: number, drivers: readonly RaceDriver[]): void {
    const T = TRAFFIC;
    for (const { car } of this.active) car.dispose();
    this.active.length = 0;
    this.wrecks.clear();
    this.race = true;
    for (const [i, { bold, precise }] of drivers.entries()) {
      // Left, right, further left, further right.
      const side = i % 2 === 0 ? -1 : 1;
      let across = x + side * T.gridGap * (Math.floor(i / 2) + 1);
      const taken = () => this.obstacles.blocking(across, z, T.gridClearance) || this.active.some((a) => Math.abs(a.car.position.x - across) < T.gridGap * 0.9);
      // Out past the trees, but not for ever in a dense wood: there it stands among them.
      for (let tries = 0; tries < 8 && taken(); tries++) across += side * T.gridGap;
      _spot.set(across, this.field.height(across, z) + 1, z);
      this.spawn(_spot.clone(), 0, 0, { racing: true, bold, precise });
    }
    this.waiting = true;
    this.timer = T.spawnGapMin;
  }

  /** The lined-up cars set off. */
  go(): void {
    this.waiting = false;
  }

  /** The race is over: the cars drive on as traffic, which comes and goes again. */
  endRace(): void {
    this.race = false;
    this.waiting = false;
    this.wrecks.clear();
  }

  /** A new run: the cars gone, any race over, and new traffic to come as at the start. */
  clear(): void {
    this.endRace();
    for (const { car } of this.active) car.dispose();
    this.active.length = 0;
    this.timer = TRAFFIC.firstSpawnDelay;
  }

  /** In a race: `car`, a wreck, gets a new one at the next update, where it lies (see TRAFFIC). Out of one, wrecks stay where they lie. */
  renew(car: Car): void {
    if (this.race) this.wrecks.add(car);
  }

  /** Removes a car right away (e.g. its physics blew up). */
  remove(car: Car): void {
    const i = this.active.findIndex((a) => a.car === car);
    if (i < 0) return;
    car.dispose();
    this.active.splice(i, 1);
  }

  /** The ground's height, for where a reset puts a car (see clearPose). */
  private readonly ground = (x: number, z: number): number => this.field.height(x, z);

  update(dt: number, player: THREE.Vector3, view: Visibility): void {
    const T = TRAFFIC;
    for (const a of this.active) {
      if (!this.wrecks.has(a.car)) continue;
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(a.car.model.root.quaternion);
      const to = newCarPose(this.field, this.obstacles, a.car.position, Math.atan2(-fwd.x, -fwd.z));
      a.car.dispose();
      a.car = this.createCar(new THREE.Vector3(to.x, to.y + 2, to.z), to.yaw, a.paint, a.engine.tune, a.plate);
    }
    this.wrecks.clear();

    for (let i = this.active.length - 1; i >= 0; i--) {
      const { car } = this.active[i];
      const pos = car.position;
      // A car whose physics blew up (non-finite position) goes immediately, before any
      // terrain lookup, which can't handle such positions.
      const distance = player.distanceTo(pos);
      const blewUp = !Number.isFinite(distance);
      if (blewUp) console.warn('AI car physics blew up; removing it', { position: { ...pos } });
      const underground = !blewUp && pos.y < this.field.height(pos.x, pos.z) - T.underground;
      // Racing, it's put back on the ground instead: it stays in the race.
      if (underground && this.race) {
        car.resetUpright(this.field, clearPose(this.obstacles, this.ground, pos.x, pos.z, 0) ?? undefined);
        continue;
      }
      const far = !this.race && distance > (car.engineAlive ? T.despawnDistance : T.wreckDespawnDistance);
      if (blewUp || underground || (far && !view.canSee(pos, T.carViewRadius))) {
        car.dispose();
        this.active.splice(i, 1);
      }
    }

    this.nameCars();
    if (this.race) return;
    this.timer -= dt;
    if (this.timer > 0 || this.active.length >= T.maxCars) return;
    const spot = this.findHiddenSpot(player, view);
    if (!spot) {
      this.timer = T.retryDelay;
      return;
    }
    // Behind: uphill of the player (downhill runs along −Z).
    this.spawn(spot, undefined, undefined, drawDriver(spot.z > player.z));
    this.timer = T.spawnGapMin + Math.random() * (T.spawnGapMax - T.spawnGapMin);
  }

  private findHiddenSpot(player: THREE.Vector3, view: Visibility): THREE.Vector3 | null {
    const T = TRAFFIC;
    for (let i = 0; i < T.spotAttempts; i++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = T.spawnDistanceMin + Math.random() * (T.spawnDistanceMax - T.spawnDistanceMin);
      const x = player.x + Math.sin(angle) * dist;
      const z = player.z + Math.cos(angle) * dist;
      _spot.set(x, this.field.height(x, z) + 1, z);
      if (!this.terrain.isLoadedAt(x, z)) continue;
      if (view.canSee(_spot, T.carViewRadius)) continue;
      if (this.field.normal(x, z, _n).y < T.minGroundUp) continue;
      if (this.obstacles.blocking(x, z, T.treeClearance)) continue;
      if (player.distanceTo(_spot) < T.carSpacing) continue;
      if (this.active.some((a) => a.car.position.distanceTo(_spot) < T.carSpacing)) continue;
      return _spot.clone();
    }
    return null;
  }

  /**
   * Places a car facing `yaw` (by default roughly downhill), rolling that way at `rolling` × a
   * TRAFFIC.rollingSpeed (by default already going, as if mid-run), driven as `style` says.
   */
  private spawn(at: THREE.Vector3, yaw = (Math.random() - 0.5) * 0.4, rolling = 0.8, style: DriverStyle): void {
    const T = TRAFFIC;
    const paint = newPaint(this.playerPaint, this.active.map((a) => a.paint));
    const engineName = pickAiTune(style.bold, this.active.map((a) => a.engine.name));
    const engine = { name: engineName, tune: varied(ENGINE_TUNES[engineName]) };
    const plate = randomPlate();
    const car = this.createCar(at, yaw, paint, engine.tune, plate);
    const speed = THREE.MathUtils.randFloat(...T.rollingSpeed) * rolling;
    car.body.setLinvel({ x: -Math.sin(yaw) * speed, y: 0, z: -Math.cos(yaw) * speed }, true);
    this.active.push({ car, driver: new AiDriver(this.field, this.obstacles, style), paint, name: null, engine, plate });
    this.nameCars();
  }

  /** Names the cars that have none yet, each after its paint and none the same as another's on the road (once the names have loaded). */
  private nameCars(): void {
    if (!this.names) return;
    for (const a of this.active) {
      if (a.name) continue;
      a.name = this.names.nameOf(a.paint, new Set(this.active.map((o) => o.name).filter((n) => n !== null)));
    }
  }
}

/** A free-ride driver, drawn at random: a bolder one for a car spawned `behind` the player (see TRAFFIC.bold). */
function drawDriver(behind: boolean): DriverStyle {
  const T = TRAFFIC;
  const [boldMin, boldMax] = behind ? T.behindBold : T.bold;
  return { bold: THREE.MathUtils.randFloat(boldMin, boldMax), precise: THREE.MathUtils.randFloat(...T.precise) };
}
