import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PHYSICS_STEP } from '../constants';
import type { Visibility } from '../render/visibility';
import { EVERYTHING, isCar, OFF_A_CAR } from './collisionGroups';
import { Fluids } from './fluids';
import { Shards } from './shards';
import type { TerrainField } from './terrainField';

/**
 * Cleanup policy: never pop a piece out of existence in view. Hidden pieces
 * are removed outright; visible ones sink into the snow first. A lasting piece (see
 * DebrisItem.lasting) is left be till it's far away.
 */
const CLEANUP = {
  /** Live pieces above this count make the oldest one sink. */
  maxPieces: 40,
  /** A hidden piece is removed once it has rested this long (s)... */
  hiddenRestTime: 8,
  /** ...or once it's this far from the player (m). */
  hiddenMaxDistance: 350,
  /** A piece resting in plain view sinks after this long (s). */
  visibleRestTime: 90,
  /** Below linear (m/s) and angular (rad/s) speed, a piece counts as resting. */
  restLinear: 0.3,
  restAngular: 0.5,
  /** Further below the terrain than this (m) = fell through unloaded ground. */
  underground: 3,
  sinkDepth: 1.5,
  sinkTime: 2,
  /** Bounding radius used for the in-view test (m); larger than any part. */
  viewRadius: 2,
};

/**
 * A part just come off a car passes through the cars for at least this long (s; see OFF_A_CAR),
 * and then until it's clear of them all: a part that comes off going as fast as the car, a door
 * torn off into the cabin, can stay inside it for a long while. Feel value.
 */
const OFF_A_CAR_TIME = 0.3;

interface DebrisItem {
  body: RAPIER.RigidBody | null;
  object: THREE.Object3D;
  /**
   * The body's pose at the last two physics steps; the object is drawn between them. Copying
   * the body's pose straight onto it would step visibly whenever physics runs slower than the
   * frame rate (slow motion).
   */
  prevPos: THREE.Vector3;
  prevQuat: THREE.Quaternion;
  currPos: THREE.Vector3;
  currQuat: THREE.Quaternion;
  restTime: number;
  /** Seconds into the sink animation; null while still a physics body. */
  sinking: number | null;
  /** Seconds left that it passes through the cars for sure, just come off one; then until it's clear of them (see OFF_A_CAR_TIME). */
  offACar: number;
  /** Still passing through the cars (see offACar). */
  passing: boolean;
  /**
   * Part of the world, not a scrap (a boulder knocked loose, a varde's stones): it stays where it
   * ends up, in view or not, however many pieces there are, till it's far from the player (or fell
   * through the ground).
   */
  lasting: boolean;
}

const _p = new THREE.Vector3();

/** Loose car parts tumbling around as simple rigid bodies. */
export class Debris {
  private items: DebrisItem[] = [];
  private readonly shards: Shards;
  /** Oil and coolant stains left on the ground by leaking cars. */
  readonly fluids: Fluids;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: RAPIER.World,
    readonly field: TerrainField,
    /** The drawn ground's height at (x, z) (see Terrain.surfaceHeight), for laying stains on it. */
    surfaceHeight: (x: number, z: number) => number,
  ) {
    this.shards = new Shards(scene, field);
    this.fluids = new Fluids(scene, surfaceHeight, field);
  }

  /** Compiles the glass shards' shaders in the next render (see Shards.warmUp). */
  warmUp(): void {
    this.shards.warmUp();
  }

  /** Glass shards bursting from `points` (world space), carried along with `velocity`, thrown out along `outward`. */
  shatter(points: readonly THREE.Vector3[], velocity: THREE.Vector3, outward: THREE.Vector3, tint?: THREE.Color): void {
    this.shards.burst(points, velocity, outward, tint);
  }

  /**
   * `object` must already be a direct child of the scene, placed in world space. Returns the new body.
   * @param kind 'offACar': it's just come off a car, so it passes through the cars for a moment (see
   *   OFF_A_CAR_TIME); 'lasting': part of the world, not a scrap, so it stays where it ends up (see
   *   DebrisItem.lasting)
   */
  spawn(object: THREE.Object3D, colliders: RAPIER.ColliderDesc[], linvel: THREE.Vector3, angvel: THREE.Vector3, kind?: 'offACar' | 'lasting'): RAPIER.RigidBody {
    const p = object.position;
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(p.x, p.y, p.z)
        .setRotation(object.quaternion)
        .setLinvel(linvel.x, linvel.y, linvel.z)
        .setAngvel(angvel)
        .setCcdEnabled(true),
    );
    for (const desc of colliders) this.world.createCollider(desc, body);
    this.track(object, body, kind === 'offACar', kind === 'lasting');
    return body;
  }

  /** Takes over an existing body (e.g. a panel torn off its hinge); `object` must be in world space. `offACar` as for spawn. */
  adopt(object: THREE.Object3D, body: RAPIER.RigidBody, offACar = false): void {
    this.track(object, body, offACar);
  }

  /** Takes piece `body` out at once, its body and what's drawn of it (e.g. broken into new pieces). */
  remove(body: RAPIER.RigidBody): void {
    const item = this.items.find((i) => i.body?.handle === body.handle);
    if (!item) return;
    this.items.splice(this.items.indexOf(item), 1);
    this.world.removeRigidBody(body);
    this.removeObject(item);
  }

  private track(object: THREE.Object3D, body: RAPIER.RigidBody, offACar: boolean, lasting = false): void {
    const t = body.translation();
    const r = body.rotation();
    const pos = new THREE.Vector3(t.x, t.y, t.z);
    const quat = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    if (offACar) setGroups(body, OFF_A_CAR);
    this.items.push({ body, object, restTime: 0, sinking: null, prevPos: pos.clone(), prevQuat: quat.clone(), currPos: pos, currQuat: quat, offACar: offACar ? OFF_A_CAR_TIME : 0, passing: offACar, lasting });
    this.enforceCap();
  }

  /** Records every body's pose after a physics step (see DebrisItem). */
  afterStep(): void {
    for (const item of this.items) {
      if (!item.body) continue;
      if (item.passing) {
        item.offACar -= PHYSICS_STEP;
        if (item.offACar <= 0 && !this.inACar(item.body)) {
          setGroups(item.body, EVERYTHING);
          item.passing = false;
        }
      }
      const t = item.body.translation();
      const r = item.body.rotation();
      item.prevPos.copy(item.currPos);
      item.prevQuat.copy(item.currQuat);
      item.currPos.set(t.x, t.y, t.z);
      item.currQuat.set(r.x, r.y, r.z, r.w);
    }
  }

  /** Whether any of `body`'s colliders overlaps a car's body (see isCar). */
  private inACar(body: RAPIER.RigidBody): boolean {
    let inside = false;
    for (let i = 0; i < body.numColliders() && !inside; i++) {
      const c = body.collider(i);
      this.world.intersectionsWithShape(c.translation(), c.rotation(), c.shape, () => {
        inside = true;
        return false;
      }, undefined, undefined, undefined, body, (other) => isCar(other.collisionGroups()));
    }
    return inside;
  }

  private enforceCap(): void {
    const live = this.items.filter((i) => i.sinking === null && !i.lasting);
    if (live.length > CLEANUP.maxPieces) this.startSinking(live[0]);
  }

  /**
   * @param player cleanup distances are measured from here
   * @param alpha how far the frame is between the last two physics steps (0..1)
   */
  update(dt: number, player: THREE.Vector3, view: Visibility, alpha: number): void {
    this.shards.update(dt);
    this.fluids.update(dt);
    const C = CLEANUP;

    this.items = this.items.filter((item) => {
      if (item.sinking !== null) {
        item.sinking += dt;
        item.object.position.y -= (C.sinkDepth / C.sinkTime) * dt;
        if (item.sinking < C.sinkTime) return true;
        this.removeObject(item);
        return false;
      }

      const body = item.body!;
      const t = body.translation();
      item.object.position.lerpVectors(item.prevPos, item.currPos, alpha);
      item.object.quaternion.slerpQuaternions(item.prevQuat, item.currQuat, alpha);

      const v = body.linvel();
      const w = body.angvel();
      const resting = Math.hypot(v.x, v.y, v.z) < C.restLinear && Math.hypot(w.x, w.y, w.z) < C.restAngular;
      item.restTime = resting ? item.restTime + dt : 0;

      _p.set(t.x, t.y, t.z);
      // `!(d <= max)` is also true for NaN/Infinity: a body that blew up is far by definition,
      // and must go before the terrain lookup below, which can't handle such positions.
      const distance = player.distanceTo(_p);
      if (!Number.isFinite(distance)) console.warn('Debris body blew up; removing it', { position: { ...t }, velocity: { ...v } });
      const far = !(distance <= C.hiddenMaxDistance);
      const underground = !far && t.y < this.field.height(t.x, t.z) - C.underground;
      const visible = !far && !underground && view.canSee(_p, C.viewRadius);

      if (!visible && (far || underground || (!item.lasting && item.restTime > C.hiddenRestTime))) {
        this.world.removeRigidBody(body);
        this.removeObject(item);
        return false;
      }
      if (visible && !item.lasting && item.restTime > C.visibleRestTime) this.startSinking(item);
      return true;
    });
  }

  /** Freezes a piece and lets it slide down into the snow before it's removed. */
  private startSinking(item: DebrisItem): void {
    if (item.body) this.world.removeRigidBody(item.body);
    item.body = null;
    item.sinking = 0;
  }

  private removeObject(item: DebrisItem): void {
    this.scene.remove(item.object);
    // Geometry belongs to the detached piece; materials are shared and stay alive.
    item.object.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }
}

function setGroups(body: RAPIER.RigidBody, groups: number): void {
  for (let i = 0; i < body.numColliders(); i++) body.collider(i).setCollisionGroups(groups);
}
