import * as THREE from 'three';
import type { Visibility } from './render/visibility';
import { AiDriver, type DriverStyle } from './vehicle/aiDriver';
import type { Car } from './vehicle/car';
import type { Terrain } from './world/terrain';
import type { TerrainField } from './world/terrainField';
import type { Obstacles } from './world/details';
import { newPaint } from './vehicle/carPaint';
import { loadPaintNames, type PaintNames } from './vehicle/paintNames';

/**
 * AI traffic that comes and goes around the player. Cars only ever appear or
 * disappear where the camera can't see, so they seem to have been there all along.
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
  /** Per-car cruise speed range (m/s), so some overtake the player and some fall behind. */
  cruiseMin: 20,
  cruiseMax: 31,
  /** Underground by more than this (m) = fell through unloaded ground. */
  underground: 3,
  /**
   * Dev: lined up across the slope beside the player (see lineUp), `gridGap` m apart, a spot moved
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
}

type CarFactory = (position: THREE.Vector3, yaw: number, paint: string) => Car;

const _spot = new THREE.Vector3();
const _n = new THREE.Vector3();

export class Traffic {
  private readonly active: AiCar[] = [];
  private timer = TRAFFIC.firstSpawnDelay;
  /** Lined up and waiting for the player to set off (see lineUp, go). */
  private waiting = false;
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

  /**
   * Dev: replaces the traffic with a full line of cars across the slope beside (x, z), facing
   * downhill and standing still (see TRAFFIC.gridGap); they hold there until `go`, then race (see
   * AiDriver.racing). With a `skill` (0..1) they all drive at it, at its cruising speed; without
   * one, each at a cruising speed of its own, as traffic does.
   */
  lineUp(x: number, z: number, skill: number | null = null): void {
    const T = TRAFFIC;
    for (const { car } of this.active) car.dispose();
    this.active.length = 0;
    for (let i = 0; i < T.maxCars; i++) {
      // Left, right, further left, further right.
      const side = i % 2 === 0 ? -1 : 1;
      let across = x + side * T.gridGap * (Math.floor(i / 2) + 1);
      const taken = () => this.obstacles.blocking(across, z, T.gridClearance) || this.active.some((a) => Math.abs(a.car.position.x - across) < T.gridGap * 0.9);
      // Out past the trees, but not for ever in a dense wood: there it stands among them.
      for (let tries = 0; tries < 8 && taken(); tries++) across += side * T.gridGap;
      _spot.set(across, this.field.height(across, z) + 1, z);
      this.spawn(_spot.clone(), 0, 0, { racing: true, skill });
    }
    this.waiting = true;
    this.timer = T.spawnGapMin;
  }

  /** The lined-up cars set off. */
  go(): void {
    this.waiting = false;
  }

  /** Removes a car right away (e.g. its physics blew up). */
  remove(car: Car): void {
    const i = this.active.findIndex((a) => a.car === car);
    if (i < 0) return;
    car.dispose();
    this.active.splice(i, 1);
  }

  update(dt: number, player: THREE.Vector3, view: Visibility): void {
    const T = TRAFFIC;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const { car } = this.active[i];
      const pos = car.position;
      // A car whose physics blew up (non-finite position) goes immediately, before any
      // terrain lookup, which can't handle such positions.
      const distance = player.distanceTo(pos);
      const blewUp = !Number.isFinite(distance);
      if (blewUp) console.warn('AI car physics blew up; removing it', { position: { ...pos } });
      const underground = !blewUp && pos.y < this.field.height(pos.x, pos.z) - T.underground;
      const far = distance > (car.engineAlive ? T.despawnDistance : T.wreckDespawnDistance);
      if (blewUp || underground || (far && !view.canSee(pos, T.carViewRadius))) {
        car.dispose();
        this.active.splice(i, 1);
      }
    }

    this.nameCars();
    this.timer -= dt;
    if (this.timer > 0 || this.active.length >= T.maxCars) return;
    const spot = this.findHiddenSpot(player, view);
    if (!spot) {
      this.timer = T.retryDelay;
      return;
    }
    this.spawn(spot);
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
   * Places a car facing `yaw` (by default roughly downhill), rolling that way at `rolling` × its
   * cruise speed (by default already going, as if mid-run).
   */
  private spawn(at: THREE.Vector3, yaw = (Math.random() - 0.5) * 0.4, rolling = 0.8, { racing = false, skill = null as number | null } = {}): void {
    const T = TRAFFIC;
    const cruise = T.cruiseMin + Math.random() * (T.cruiseMax - T.cruiseMin);
    const style: DriverStyle = skill === null ? { cruiseSpeed: cruise, racing } : { skill, racing };
    const paint = newPaint(this.playerPaint, this.active.map((a) => a.paint));
    const car = this.createCar(at, yaw, paint);
    const speed = cruise * rolling;
    car.body.setLinvel({ x: -Math.sin(yaw) * speed, y: 0, z: -Math.cos(yaw) * speed }, true);
    this.active.push({ car, driver: new AiDriver(this.field, this.obstacles, style), paint, name: null });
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
