import RAPIER from '@dimforge/rapier3d-compat';
import { CAR_BODY } from '../world/collisionGroups';
import type { EngineTune } from '../audio/engineTunes';
import type { HoodMove } from '../audio/hood';
import { hullRoles, terrainMeshes } from '../world/hullHooks';
import * as THREE from 'three';
import { GRAVITY, PHYSICS_STEP } from '../constants';
import type { Debris } from '../world/debris';
import { SNOW_KINDS, type GroundMix } from '../world/biome';
import type { FluidKind, FluidStain } from '../world/fluids';
import type { TerrainField } from '../world/terrainField';
import type { CarConfig } from './carConfig';
import { OWN_PLATE } from './licensePlate';
import { BULGING, buildCarModel, GLASS_OPACITY, GLASS_TINT, type CarModel, type CarPiece, type WheelVisual } from './carModel';
import { hullBoxes, rearViewHang } from './blueprint';
import { Crush, type CrushEnd } from './crush';
import { CarLights, lightWireWarmUp } from './lights';
import { BodyOutline } from './outline';
import { applyDent, inwardDirection } from './damage';
import { grindPaint, wearPaint } from './paintWear';
import { Drivetrain } from './drivetrain';
import { withFilm } from './paneShine';
import { newWiped } from './wipers';
import { warmCover, withSnow } from './snowCover';
import { HingedPanels, createPanelBody } from './panels';
import { bodyTop, sample } from './blueprint';
import { Smoke } from '../render/smoke';
import { FeltPull } from './feltPull';
import { buildFreshener, FreshenerSwing } from './freshener';
import { Afterfire } from './afterfire';
import { addHeadBeams, HEAD_BEAM_DIR } from './headBeams';
import { crackTexture } from '../render/crackTexture';
import type { StepSample, Touch } from './aiTrace';

/** The headlamps' own glow while on (see the headlight material in carModel); off, none. */
const HEADLIGHT_ON = 0.7;
/** How strongly the front signal lights shine with the headlights on, as parking lights (feel value). */
const SIGNAL_ON = 0.6;

/**
 * The taillights, always lit: dim red (`off`, as the shared taillight material, see carModel) with
 * a faint glow round them (`glow` of the brake glow's opacity), and bright while braking (`on`,
 * the full glow). Feel values.
 */
const BRAKE_LIGHT = {
  off: { colour: new THREE.Color('#7a0a10'), intensity: 0.5, glow: 0.3 },
  // Strong, but not so strong that tone mapping washes the red out toward orange.
  on: { colour: new THREE.Color('#ff140a'), intensity: 1, glow: 1 },
};

/**
 * Below this speed (m/s) the car counts as standing: with the handbrake on it's out of gear (see
 * Car.neutral), and a set one locks the front wheels too. Slow enough that the car doesn't stop
 * with a jerk. By feel.
 */
const PARKED_BELOW = 1;

export interface CarInput {
  throttle: number;
  brake: number;
  /** +1 = left, −1 = right. */
  steer: number;
  /** Locks the rear wheels (held to slide the tail round, or set: see Pedals). */
  handbrake: boolean;
  /** The handbrake is set, not just held: all but stopped (see PARKED_BELOW), it locks all four wheels, so the car stays put on a slope. */
  parked?: boolean;
  /** In the air: levels out (0..1) as the brake does there, but without braking on the ground (the controller's left stick held back). */
  level?: number;
  /** Brake only, never back up: it stops the car and holds it (braking from speed, see Pedals; a lined-up car waiting, see HOLD_STILL in game). */
  holdStill?: boolean;
  /**
   * In the air: turn the car's up toward this (world, any length) instead of levelling it to its
   * flight path (see addAirAim), whatever its speed or however far over it is. The AI sets it to
   * the ground's normal where it'll come down.
   */
  airUp?: Readonly<{ x: number; y: number; z: number }>;
}

/** What a body contact touched: snow/rock ground, a tree trunk, a boulder, or another moving body. */
export type ContactSurface = 'ground' | 'tree' | 'rock' | 'metal';

/** Read-only view of a tyre, for effects. */
export interface TyreState {
  readonly attached: boolean;
  readonly grounded: boolean;
  /** World-space contact patch (valid while grounded). */
  readonly contact: THREE.Vector3;
  /** Sideways slip speed (m/s). */
  readonly slip: number;
  /**
   * How much faster its tread runs than the ground under it (m/s, + forward): a driven wheel
   * spinning, the engine pushing harder than the tyre can grip; 0 rolling (see tire.spinInertia).
   */
  readonly spin: number;
  /** Rolling speed along the tyre (m/s, unsigned). */
  readonly roll: number;
  /** What this tyre carries, as a share of a quarter of the car's weight: 1 standing still on four wheels. */
  readonly load: number;
  /** Locked by the handbrake (or the brake, see Car.abs) while on the ground: skidding along instead of rolling. */
  readonly locked: boolean;
  /** Turned by the engine (the rear wheels on a rear-wheel-drive car). */
  readonly driven: boolean;
  /** A front wheel (the ones that steer). */
  readonly front: boolean;
}

interface Wheel extends TyreState {
  /** Suspension top mount, car-local. */
  anchor: THREE.Vector3;
  front: boolean;
  driven: boolean;
  attached: boolean;
  hp: number;
  /** Damage taken so far, for popping the hubcap. */
  knocks: number;
  grounded: boolean;
  locked: boolean;
  /** Locked by the brake: asked for more than its grip, it slides till it can roll again (see Car.abs). */
  brakeLocked: boolean;
  compression: number;
  /** Current spring length, also drives the visual wheel position. */
  suspLen: number;
  /** The spring length a step ago, for drawing between steps (see syncVisual). */
  prevSuspLen: number;
  spinSpeed: number;
  contact: THREE.Vector3;
  slip: number;
  spin: number;
  roll: number;
  load: number;
  visual: WheelVisual;
}

/** Things a car reports as they happen (e.g. for sound). Positions are world space. */
/** The material of a cracked `pane` (its piece's name), over its crack pattern; `wiped`: what the car's wipers have done (see newWiped). */
function crackedGlass(map: THREE.Texture, wiped: THREE.Vector4[], pane?: string): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.1, metalness: 0.3, flatShading: true });
  withSnow(material);
  if (pane && BULGING.has(pane)) withFilm(material, pane === 'windshield' ? wiped : null);
  return material;
}

/**
 * Stand-ins for what only appears on a car in a crash (a cracked pane, a light's wire), for
 * compiling their shaders at load instead of mid-crash (see Stage.warmUp).
 */
export function crashWarmUpObjects(): THREE.Object3D[] {
  const plane = new THREE.PlaneGeometry(0.01, 0.01);
  const panes = [undefined, 'windshield', 'rear-glass'].map((pane) => new THREE.Mesh(plane, crackedGlass(new THREE.Texture(), newWiped(), pane)));
  return [...panes, lightWireWarmUp()];
}

export interface CarEvents {
  impact(car: Car, at: THREE.Vector3, severity: number, surface: ContactSurface): void;
  glass(car: Car, at: THREE.Vector3, shattered: boolean): void;
  /** A panel breaking loose or tearing off, or a wheel coming off; size 0..1. */
  clank(car: Car, at: THREE.Vector3, size: number): void;
  /** Touching down after a jump; strength = downward speed (m/s). */
  land(car: Car, at: THREE.Vector3, strength: number): void;
  /** Its body knocking against `other`'s, at `dv` m/s (from BUMP_DV: far gentler than what dents, see impact). */
  bump?(car: Car, other: Car, dv: number): void;
  /** Its hood opened or shut by hand (see toggleHood). */
  hood?(car: Car, move: HoodMove): void;
  /** An afterfire pop out of its exhaust tip on `side` (−1 left, 1 right), `strength` 0..1 (see Afterfire). */
  afterfire?(car: Car, side: number, strength: number): void;
}

/** The gentlest knock between two cars that counts as a bump (m/s of Δv in one step). Feel value. */
const BUMP_DV = 1;

/**
 * The body grinding along something hard this step (for sparks). World space: the contact point,
 * the normal out of the car, and how fast the car slides along the surface there (m/s).
 */
export interface Grind {
  at: THREE.Vector3;
  normal: THREE.Vector3;
  slide: THREE.Vector3;
  surface: ContactSurface;
}

/**
 * Where one of the body's boxes touched the ground in the last physics step: its touching points
 * (world space, the first `count`; none while it's off the ground). `key` stays the same for the
 * box, so a mark it drags along the ground can be carried on from step to step.
 */
export interface GroundTouch {
  readonly key: object;
  readonly points: readonly THREE.Vector3[];
  count: number;
}

/** At most this many grinds are kept per step (one per touching collider pair). */
const MAX_GRINDS = 6;

interface PendingImpact {
  own: RAPIER.Collider;
  other: RAPIER.Collider;
  dv: number;
}

const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const _roofNormal = new THREE.Vector3();
const _roofSlide = new THREE.Vector3();
const onTerrain = (collider: RAPIER.Collider) => terrainMeshes.has(collider.handle);
/**
 * The dev blast (Car.blast): an impulse worth `kick` m/s of the car's mass (± `vary`), up and slanting
 * `slant` away from the blast, at a point `side` m out to the car's left or right and `low` m under
 * its centre of mass, up to `along` m fore or aft (at random). Off centre, it both throws and rolls the car.
 */
const BLAST = { kick: 6, slant: 0.15, side: 0.5, low: 0.3, along: 0.8, vary: 0.15 };

const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _up = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _com = new THREE.Vector3();
const _lin = new THREE.Vector3();
const _ang = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _down = new THREE.Vector3();
const _contact = new THREE.Vector3();
const _n = new THREE.Vector3();
const _wf = new THREE.Vector3();
const _rg = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _arm = new THREE.Vector3();
const _imp = new THREE.Vector3();
const _pt = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _tyreMid = new THREE.Vector3();
const _sinkDir = new THREE.Vector3();
const _carVelocity = new THREE.Vector3();
/**
 * Brakes without ABS, as a 1970s car's (see Car.abs): `front` of the braking on the front wheels
 * (discs in front, drums behind, ≈ 65 %, so the fronts lock first and the car runs straight on
 * rather than spinning), and a locked wheel rolls again below `unlockBelow` m/s (stopped, it holds
 * still either way). A wheel locks when the brake asks more than its grip, and rolls again once
 * the brake asks less than its sliding friction (tire.lockedSlide of that grip): with more weight
 * back on it, the ground spins it up against the brake. Estimates, for trying by feel.
 */
const PERIOD_BRAKES = { front: 0.65, unlockBelow: 0.5 };
const _contactLocal = new THREE.Vector3();
const _give = { give: 1, spread: 1 };
/** A hit's middle, car-local (see groundGive). */
const _hitAt = new THREE.Vector3();
const _contactNormal = new THREE.Vector3();
const _qInv = new THREE.Quaternion();
const _bodyUp = new THREE.Vector3();
const _hitWear = { chips: 1, scratches: 1 };
/** A touching pair's points, for grinding: a box resting flat touches at its four corners, a few more on rough ground. */
const MAX_GRIND_CONTACTS = 8;
/** Touching points kept per hit (see Car.hitPoints). */
const MAX_HIT_POINTS = 8;
/** A ground hit counts as a landing when it comes from within ~45° of straight below the car (cos 45°). */
const LANDING_UPRIGHT = 0.7;
const _grindContacts = Array.from({ length: MAX_GRIND_CONTACTS }, () => new THREE.Vector3());
const _grindNormal = new THREE.Vector3();
const _aim = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _grindCentre = new THREE.Vector3();
/** World-space move of the car by its crush (see advanceIntoCrush). */
const _shift = new THREE.Vector3();

/**
 * Sliding on its roof or side, the car rides on a short cushion between its boxes' corners (on its
 * roof the top ones, the cabin's and the deck's; on its side the lower body's, and points halfway
 * between them, as it's long) and the terrain, as it rides on its suspension the right way up: the body's hard boxes
 * alone would be knocked up by every edge between the ground's faces, and hop from one to the next.
 * Each corner's spring starts `reach` m off the ground; four of them carry the car `sag` m into
 * that, damped by `damping` (1 = no bounce). A corner closing faster than `maxClosing` m/s is
 * damped no harder than at that, so a real landing still goes through to the hard body and dents it.
 * `friction` as the boxes have against the ground (the mean of 0.2 and the terrain's 0.6). In play
 * from `tilt` (−1..1, how far its up points down: none .. full) or `side` (0..1, how far its left or
 * right does, so not on its nose or tail) and `speed` (m/s: none .. full), so it lies on the ground
 * itself once it stops. `onSide`: the reach and sag there; each edge carries its share of the weight,
 * or the heavy floor's would sink deeper and tip the car back onto its wheels. Feel values.
 */
const ROOF_RIDE = { reach: 0.16, sag: 0.09, damping: 0.8, maxClosing: 2.5, friction: 0.4, tilt: [0.2, 0.6], side: [0.85, 0.97], speed: [0.5, 3], onSide: { reach: 0.13, sag: 0.06 } } as const;
/** Its rays start this far above a corner (m), inside the car, so a corner pressed into the ground still finds it. */
const ROOF_RIDE_RAY = 0.5;

/** How far the belly must be drawn down in sand or snow to plough it (m, see Car.ploughBelly). Feel value. */
const BELLY_IN = 0.03;
const _corner = new THREE.Vector3();

/** Contacts closer than this (m) count as touching. */
const CONTACT_TOUCH_DIST = 0.02;

const _inv = new THREE.Matrix4();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

/**
 * Steps (0.25 s) a panel that broke onto its hinge keeps taking the crash's crush: a crash pushes
 * the body in over several steps, and the panel goes in with it. After that, an open panel
 * no longer crumples with the body.
 */
const CRUSH_AFTER_HINGE = 15;
/** How far (rad) the hood is propped open: high enough to look in, short of its hinge's limit. */
const HOOD_PROPPED = 1.1;

export class Car {
  /**
   * Traction control, this car's: a driven wheel gets no more push than its grip has room for
   * beside what it holds sideways, so it never spins (as a car's traction control cuts the power to
   * a spinning wheel). Off, push past the grip spins the wheel up (see tire.spinInertia), and what
   * a spinning wheel does to its surroundings (spray, squeal, torn turf, rubber on rock) follows
   * TyreState.spin. Either way the same car: the same split of the push and the same launch (see
   * wheels.rearShare, wheels.launch). On as it starts, as the AI drives; the player's car follows
   * the player's setting (see Settings) while the player drives it.
   */
  tractionControl = true;
  /**
   * ABS, this car's: on, the brake never locks a wheel (it brakes as hard as the grip allows, and
   * the car still steers). Off, a wheel the brake asks more of than its grip locks and slides as
   * the handbrake's do (see PERIOD_BRAKES). On as it starts, as the AI drives; the player's car
   * follows the player's setting (see Settings) while the player drives it.
   */
  abs = true;

  readonly body: RAPIER.RigidBody;
  readonly model: CarModel;
  private readonly colliders = new Map<number, RAPIER.Collider>();
  /** Each collider's offset from the body origin (car-local); colliders are unrotated. */
  private readonly colliderOffsets = new Map<number, THREE.Vector3>();
  /**
   * The body boxes' offsets before the sink into sand or snow (see fitHullToCrush), and
   * the sink they're at now (m): they sink with the drawn car (see placeHull).
   */
  private readonly hullOffsets = new Map<number, THREE.Vector3>();
  private hullSink = 0;
  private readonly wheels: Wheel[] = [];
  private readonly pending = new Map<number, PendingImpact>();
  /**
   * The hardest hit (Δv, m/s) from each collider we're still touching, by its handle (see
   * afterStep). A hard hit leaves the bodies overlapping, and while Rapier pushes them apart it
   * reports that push as a force as big as a crash, step after step; so while they keep touching,
   * only a harder hit counts, and only by how much harder. The ground is left out: landings and
   * roof hits are tuned to each step counting.
   */
  private readonly hardest = new Map<number, number>();
  /** Handles of the colliders touching ours this step (see afterStep). */
  private readonly touching = new Set<number>();
  private readonly panels: HingedPanels;
  private readonly smoke: Smoke;
  /** How high its body is at a spot (see bodyTop). */
  private readonly bodyTop: (x: number, z: number) => number | null;
  /** Car-local point on top of the engine, where steam and smoke come out. */
  private readonly engineVent: THREE.Vector3;
  /** Car-local drip points under the radiator (coolant) and the engine (oil). */
  private readonly radiatorDrip: THREE.Vector3;
  private readonly sumpDrip: THREE.Vector3;
  /** Radiator and sump damage (hit points, see radiatorHp/sumpHp), and what's left in each (litres). */
  private radiatorDamage = 0;
  private sumpDamage = 0;
  private coolantLeft: number;
  private oilLeft: number;
  /** Distance (m) driven since each stream's last drop. */
  private readonly leakDistance = { coolant: 0, oil: 0 };
  /**
   * Where each leak drips from, car-local: picked once, somewhere within 15 cm of the radiator or
   * sump, the first time it drips, so a leak keeps dripping from the same spot.
   */
  private readonly leakSpot: { coolant?: THREE.Vector3; oil?: THREE.Vector3 } = {};
  /** Dev: leaks opened by hand, running at full rate whatever the damage (see toggleLeak). */
  private readonly opened = { coolant: false, oil: false };
  /** The oil puddle growing under a dead, stopped car, and the time (s) to the next drop into it. */
  private puddle: FluidStain | null = null;
  private puddleDrip = 0;
  /** Wheel rays skip this car's own hanging panels. */
  private readonly rayFilter = (c: RAPIER.Collider) => !this.panels.owns(c);
  /** Front and rear crumple zones. */
  private readonly crush: Crush;
  /** Panels that broke onto their hinge in this crash, with the steps left until it's over (see Crush.deform). */
  private readonly justLoose = new Map<CarPiece, number>();
  private readonly lights: CarLights;
  /** Pops and flames out of the exhaust on lifting off from high revs. */
  private readonly afterfire: Afterfire;
  /** What loose things in the car feel: the freshener, the fluid in the bay's bottles. */
  private readonly felt = new FeltPull();
  /** The air freshener on the rear-view mirror, if it has one (see hangFreshener). */
  private freshener: FreshenerSwing | null = null;
  /** Where the freshener hangs from: its group, its place on an undamaged car, and the mirror housing's corners (vertices of the roof). */
  private freshenerHook: { pivot: THREE.Object3D; rest: THREE.Vector3; roof: CarPiece; corners: number[] } | null = null;
  /** Its headlights' beams in the dust, one a side (see addHeadBeams). */
  readonly headBeams: THREE.Mesh[];
  /** How much of its headlamps the camera sees, 0..1, for their glare (see Game.seeGlares). */
  readonly glareSeen: { value: number };
  private readonly glareMaterial: THREE.Material;
  /** The box round the car as drawn, car-local (see blocks). */
  private readonly drawnCenter: THREE.Vector3;
  private readonly drawnHalf: THREE.Vector3;
  /** The lower-body box and its uncrushed shape: its ends follow the crumple zones in. */
  private readonly lowerCollider: RAPIER.Collider;
  readonly lowerHull: { center: THREE.Vector3; half: THREE.Vector3 };
  /**
   * The lower box a second time, for the terrain alone: where the suspension carries the body,
   * while lowerCollider sinks with the drawn car into sand and snow and meets everything else
   * (rocks, trees, debris, cars). The ground the car is drawn sunk into is still there to the
   * physics, and a box pushed into it would beach the car (see hullHooks.ts).
   */
  private readonly groundCollider: RAPIER.Collider;
  /** The cabin box and its uncrushed shape: its top comes down with the roof. */
  private readonly cabinCollider: RAPIER.Collider;
  private readonly cabinHull: { center: THREE.Vector3; half: THREE.Vector3 };
  /** Envelope used to aim dents inward. */
  private readonly hullCenter: THREE.Vector3;
  private readonly hullHalf: THREE.Vector3;

  steer = 0;
  /** The steering angle a step ago, for drawing between steps (see syncVisual). */
  private prevSteer = 0;
  /** How far the car is drawn sunk into sand (m, see tire.sand.sink), now and a step ago. */
  private sink = 0;
  private prevSink = 0;
  integrity = 1;
  airTime = 0;
  groundedWheels = 0;
  forwardSpeed = 0;
  /** Controls applied in the last physics step. */
  lastInput: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  /** How its engine turns: what's heard and seen of it. */
  readonly drivetrain = new Drivetrain();
  /** Dev: its engine held at chosen revs or throttle (see engineLab), or null to follow the car. */
  engineHeld: { rpm: number | null; throttle: number | null; neutral: boolean } | null = null;
  /**
   * Standing with the handbrake on, it's out of gear: the throttle revs the engine freely and doesn't
   * push the car.
   */
  private neutral = false;
  /** Braking on the ground this step (the pedal against the way it rolls, or holding it still): the brake lights are on. */
  braking = false;
  /** Headlights on (L switches them); a new car starts with them on. */
  headlightsOn = true;
  /** Average slip of the grounded tyres, sideways, spinning and skidding locked (m/s). */
  slip = 0;
  /** What the tyres carry together, in car weights: 1 standing still, more in compressions, less over crests. */
  tyreLoad = 0;
  events?: CarEvents;
  /** Whether the body itself (not the wheels) touched anything in the last step. */
  private bodyTouching = false;

  private readonly prevPos = new THREE.Vector3();
  private readonly currPos = new THREE.Vector3();
  /** How far between the last two physics steps the car was last drawn (see syncVisual). */
  private drawnAlpha = 1;
  private readonly prevQuat = new THREE.Quaternion();
  private readonly currQuat = new THREE.Quaternion();

  constructor(
    readonly cfg: CarConfig,
    private readonly world: RAPIER.World,
    private readonly scene: THREE.Scene,
    private readonly debris: Debris,
    spawn: THREE.Vector3,
    yaw: number,
    /** How its engine sounds (see ENGINE_TUNES). */
    readonly engineTune: EngineTune,
    paint = cfg.look.paint,
    /** What its license plates say (see licensePlate). */
    plate = OWN_PLATE,
  ) {
    const [cx, cy, cz] = cfg.centerOfMass;
    const [ix, iy, iz] = cfg.inertia;
    const rot = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(spawn.x, spawn.y, spawn.z)
        .setRotation(rot)
        .setAdditionalMassProperties(cfg.mass, { x: cx, y: cy, z: cz }, { x: ix, y: iy, z: iz }, { x: 0, y: 0, z: 0, w: 1 })
        .setCanSleep(false)
        .setCcdEnabled(true),
    );
    // So a car in a contact can tell it's another car's body (see CarEvents.bump).
    this.body.userData = { car: this };

    this.panels = new HingedPanels(world, scene, debris, this.body, cfg.damage);
    this.panels.onHand = (_hood, move) => this.events?.hood?.(this, move);
    this.panels.onTear = (piece) => this.events?.clank(this, piece.mesh.position.clone(), 1);
    this.smoke = new Smoke();
    this.bodyTop = (x, z) => bodyTop(bp, x, z);
    const bp = cfg.blueprint;
    const ventZ = (bp.hood[0] + bp.hood[1]) / 2;
    this.engineVent = new THREE.Vector3(0, sample(bp.deck, ventZ) + bp.groundY + 0.05, ventZ);
    // Radiator just behind the grille, engine sump mid-bay, both at floor level.
    const floor = sample(bp.rocker, ventZ) + bp.groundY;
    this.radiatorDrip = new THREE.Vector3(0, floor, bp.front + 0.3);
    this.sumpDrip = new THREE.Vector3(0, floor, ventZ);
    this.coolantLeft = cfg.damage.coolantCapacity;
    this.oilLeft = cfg.damage.oilCapacity;

    // Report contacts whose force corresponds to at least a bump's Δv in one step.
    const forceThreshold = (cfg.mass * BUMP_DV) / PHYSICS_STEP;
    const hull = hullBoxes(cfg.blueprint);
    const boxes = [hull.lower, hull.cabin, hull.lower].map(({ center: c, half: h }) =>
      RAPIER.ColliderDesc.cuboid(h.x, h.y, h.z).setTranslation(c.x, c.y, c.z),
    );
    for (const desc of boxes) {
      const t = desc.translation;
      desc
        .setDensity(0)
        // Low friction so a high-centred body slides off bumps instead of sticking.
        .setFriction(0.2)
        .setRestitution(0.1)
        .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(forceThreshold)
        // Parts just come off it pass through it (see OFF_A_CAR).
        .setCollisionGroups(CAR_BODY);
      const collider = world.createCollider(desc, this.body);
      this.colliders.set(collider.handle, collider);
      this.colliderOffsets.set(collider.handle, new THREE.Vector3(t.x, t.y, t.z));
      this.hullOffsets.set(collider.handle, new THREE.Vector3(t.x, t.y, t.z));
    }
    [this.lowerCollider, this.cabinCollider, this.groundCollider] = [...this.colliders.values()];
    for (const [collider, role] of [[this.lowerCollider, 'sunk'], [this.groundCollider, 'ground']] as const) {
      collider.setActiveHooks(RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS);
      hullRoles.set(collider.handle, role);
    }
    this.roofRide = [this.cabinCollider, this.groundCollider].map((collider) => ({
      collider, points: Array.from({ length: 8 }, () => new THREE.Vector3()), count: 0, normal: new THREE.Vector3(),
    }));
    // The ground box never sinks.
    this.hullOffsets.delete(this.groundCollider.handle);
    for (const handle of this.colliders.keys()) {
      const touch = { key: {}, points: Array.from({ length: MAX_GRIND_CONTACTS }, () => new THREE.Vector3()), count: 0 };
      this.groundTouchOf.set(handle, touch);
      this.groundTouchList.push(touch);
    }
    this.groundTouchList.push(this.bellyTouch);
    this.lowerHull = { center: hull.lower.center.clone(), half: hull.lower.half.clone() };
    this.cabinHull = { center: hull.cabin.center.clone(), half: hull.cabin.half.clone() };
    // Envelope of both boxes, used to aim dents inward.
    const envelope = new THREE.Box3();
    for (const { center, half } of [hull.lower, hull.cabin]) {
      envelope.union(new THREE.Box3(center.clone().sub(half), center.clone().add(half)));
    }
    this.hullCenter = envelope.getCenter(new THREE.Vector3());
    this.hullHalf = envelope.getSize(new THREE.Vector3()).multiplyScalar(0.5);

    this.model = buildCarModel(cfg, paint, plate);
    // The body as drawn (the hull's boxes sit lower and narrower than its roof and mirrors), built at the origin.
    this.model.root.updateMatrixWorld(true);
    const drawn = new THREE.Box3().setFromObject(this.model.root);
    this.drawnCenter = drawn.getCenter(new THREE.Vector3());
    this.drawnHalf = drawn.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    const lamps = addHeadBeams(this.model);
    this.headBeams = lamps.beams;
    this.glareSeen = lamps.glareSeen;
    this.glareMaterial = lamps.glareMaterial;
    this.afterfire = new Afterfire(this.model.root, this.model.exhaustMouths, (side, strength) => this.events?.afterfire?.(this, side, strength));
    scene.add(this.model.root);
    this.crush = new Crush(cfg.blueprint, cfg.damage);
    this.crush.prepare(this.model.pieces);
    this.lights = new CarLights(
      this.model.lights, this.model.root, scene, debris, cfg.damage, this.model.smashedLens,
      new BodyOutline(cfg.blueprint, this.crush, this.model.pieces), debris.field,
      this.model.pieces.find((p) => p.name === 'shell')!.mesh,
    );

    const W = cfg.wheels;
    let i = 0;
    for (const z of [W.frontZ, W.rearZ]) {
      for (const side of [-1, 1]) {
        const front = z === W.frontZ;
        this.wheels.push({
          anchor: new THREE.Vector3(side * W.halfTrack, W.mountY, z),
          front,
          driven: W.drive === 'all' || (W.drive === 'front') === front,
          attached: true,
          hp: cfg.damage.wheelHp,
          knocks: 0,
          grounded: false,
          compression: 0,
          suspLen: cfg.suspension.restLength,
          prevSuspLen: cfg.suspension.restLength,
          spinSpeed: 0,
          contact: new THREE.Vector3(),
          slip: 0,
          spin: 0,
          roll: 0,
          load: 0,
          locked: false,
          brakeLocked: false,
          visual: this.model.wheels[i++],
        });
      }
    }

    this.captureTransform();
    this.prevPos.copy(this.currPos);
    this.prevQuat.copy(this.currQuat);
    // Place the model now, so a car created mid-frame never renders at the origin.
    this.syncVisual(1, 0);
  }

  get engineAlive(): boolean {
    return this.integrity > this.cfg.damage.engineDeathAt;
  }

  get wheelsLost(): number {
    return this.wheels.filter((w) => !w.attached).length;
  }

  /** Applies suspension, tyre, engine and air-control impulses. Call before world.step(). */
  step(dt: number, input: CarInput): void {
    this.assertLive();
    this.prevSteer = this.steer;
    this.prevSink = this.sink;
    for (const w of this.wheels) w.prevSuspLen = w.suspLen;
    const cfg = this.cfg;
    const t = this.body.translation();
    const r = this.body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    _p.set(t.x, t.y, t.z);
    _up.set(0, 1, 0).applyQuaternion(_q);
    _fwd.set(0, 0, -1).applyQuaternion(_q);
    _right.set(1, 0, 0).applyQuaternion(_q);
    const lin = this.body.linvel();
    const ang = this.body.angvel();
    const com = this.body.worldCom();
    _lin.set(lin.x, lin.y, lin.z);
    _ang.set(ang.x, ang.y, ang.z);
    _com.set(com.x, com.y, com.z);

    const forwardSpeed = _lin.dot(_fwd);
    this.forwardSpeed = forwardSpeed;
    this.lastInput = input;

    // Steering: less lock at speed, rate-limited for a weighty feel.
    const S = cfg.steering;
    const lock = THREE.MathUtils.lerp(S.maxAngle, S.minAngle, Math.min(1, Math.abs(forwardSpeed) / S.fullSpeed));
    const target = input.steer * lock;
    this.steer += THREE.MathUtils.clamp(target - this.steer, -S.rate * dt, S.rate * dt);

    this.neutral = input.handbrake && _lin.length() < PARKED_BELOW;
    // Throttle/brake intent. Pressing against the direction of travel brakes first.
    const E = cfg.engine;
    // How hard it brakes, 0..1: the pedal pressed against the way it's going.
    let braking = 0;
    let ahead = 0;
    let back = 0;
    if (input.throttle > 0) {
      if (forwardSpeed < -1) braking = input.throttle;
      else if (this.engineAlive && !this.neutral) ahead = input.throttle;
    }
    if (input.brake > 0) {
      if (forwardSpeed > 1 || input.holdStill) braking = input.brake;
      else if (this.engineAlive && !this.neutral) back = input.brake;
    }
    // The engine's push (N, + forward) at a wheel whose tread runs at `v` (m/s, + forward): the
    // faster, the less, so a spinning wheel runs out of push as it speeds up.
    const driveAt = (v: number) =>
      ahead * E.force * Math.max(0, 1 - v / E.maxSpeed) - back * E.reverseForce * Math.max(0, 1 + v / E.reverseMaxSpeed);
    // Each driven wheel's share of the push: the axles' shares (see wheels.rearShare, and
    // wheels.launch starting out), split between their wheels still on; an axle with none left
    // passes its share to the other.
    const W = cfg.wheels;
    const drivenFront = this.wheels.filter((w) => w.attached && w.driven && w.front).length;
    const drivenRear = this.wheels.filter((w) => w.attached && w.driven && !w.front).length;
    const underway = THREE.MathUtils.smoothstep(Math.abs(forwardSpeed), 0, W.launch.until);
    const rearShare = drivenFront === 0 ? 1 : drivenRear === 0 ? 0 : THREE.MathUtils.lerp(W.launch.rearShare, W.rearShare, underway);
    const launchPush = THREE.MathUtils.lerp(W.launch.push, 1, underway);
    const shareOf = (w: Wheel) => (!w.driven ? 0 : w.front ? (1 - rearShare) / drivenFront : rearShare / drivenRear);

    const Su = cfg.suspension;
    const Ti = cfg.tire;
    // From the ground sampled last step (see sampleTyreGround), a step behind: it changes slowly.
    const surfaceGrip = this.surfaceGrip();
    // Sand under the tyres, and how loose it is (see tire.sand).
    const Sd = Ti.sand;
    const sand = this.tyreGround.sand;
    const loose = sand * this.sandSoft;
    // Deep snow holds the tyres back as they push it ahead, ploughs and soaks up bumps (see tire.snow).
    const Sn = Ti.snow;
    const snowRolling = Sn.rolling * this.tyreGround.snow * this.snowSinkDepth;
    const deepSnow = (this.tyreGround.snow * this.snowSinkDepth) / Sn.sink;
    const radius = cfg.wheels.radius;
    const mEff = cfg.mass / 4;
    _down.copy(_up).negate();
    let grounded = 0;
    // The belly's height over the ground (m), summed over the wheels on it (see ploughBelly).
    const belly = this.lowerHull.center.y - this.lowerHull.half.y;
    let clearance = 0;
    let slipSum = 0;
    let loadSum = 0;

    const parked = !!input.parked && this.neutral;
    for (const wheel of this.wheels) {
      if (!wheel.attached) continue;
      _origin.copy(wheel.anchor).applyQuaternion(_q).add(_p);
      const hit = this.world.castRayAndGetNormal(
        new RAPIER.Ray(_origin, _down),
        Su.restLength + radius,
        true,
        undefined,
        undefined,
        undefined,
        this.body,
        this.panels.count > 0 ? this.rayFilter : undefined,
      );

      if (!hit) {
        wheel.grounded = false;
        wheel.locked = false;
        wheel.spin = 0;
        wheel.compression = 0;
        // Let the wheel droop back to full extension smoothly.
        wheel.suspLen += (Su.restLength - wheel.suspLen) * Math.min(1, dt * 12);
        wheel.spinSpeed *= 0.99;
        continue;
      }

      // --- Suspension: spring + asymmetric damper + bump stop, along the car's up axis.
      const suspLen = Math.max(0, hit.timeOfImpact - radius);
      const compression = Su.restLength - suspLen;
      const compVel = (compression - wheel.compression) / dt;
      const bumpStart = Su.restLength * Su.bumpStopAt;
      if (wheel.grounded && compression > bumpStart && compVel > cfg.damage.bottomOutSpeed) {
        // Landing level costs the wheels less (see levelLanding).
        const L = cfg.damage.levelLanding;
        const tilt = Math.acos(THREE.MathUtils.clamp(_up.x * hit.normal.x + _up.y * hit.normal.y + _up.z * hit.normal.z, -1, 1));
        const share = THREE.MathUtils.lerp(L.share, 1, THREE.MathUtils.smoothstep(tilt, L.from, L.to));
        const bottomOut = (compVel - cfg.damage.bottomOutSpeed) * cfg.damage.bottomOutDamagePerDv * share;
        // Slamming down to the bump stops knocks the sump too.
        this.sumpDamage += bottomOut * cfg.damage.sumpBottomOutShare;
        this.damageWheel(wheel, bottomOut);
        // Torn off by the landing: it isn't one of the grounded wheels any more.
        if (!wheel.attached) continue;
      }
      grounded++;
      wheel.grounded = true;
      wheel.compression = compression;
      wheel.suspLen = suspLen;
      clearance += hit.timeOfImpact - (wheel.anchor.y - belly);

      // Sand soaks up a landing: the spring comes back up more damped (less bounce). Snow soaks
      // up bumps too, deep snow most: less of their kick reaches the body.
      const snow = this.tyreGround.snow;
      const rebound = Su.dampRebound * (1 + (Sd.rebound - 1) * sand) * (1 + (Sn.ground.rebound - 1) * snow) * (1 + (Sn.rebound - 1) * deepSnow);
      const compressing = Su.dampCompression * (1 + (Sn.ground.compression - 1) * snow) * (1 + (Sn.compression - 1) * deepSnow);
      let spring = Su.stiffness * compression + (compVel > 0 ? compressing : rebound) * compVel;
      if (compression > bumpStart) spring += Su.bumpStopStiffness * (compression - bumpStart);
      const load = Math.max(0, spring);
      loadSum += load;
      this.body.applyImpulseAtPoint(_imp.copy(_up).multiplyScalar(load * dt), _origin, true);

      // --- Tyre: velocity-cancelling lateral grip + drive/brake, limited by a friction circle.
      _contact.copy(_origin).addScaledVector(_down, hit.timeOfImpact);
      _n.set(hit.normal.x, hit.normal.y, hit.normal.z);
      _wf.copy(_fwd);
      if (wheel.front) _wf.applyAxisAngle(_up, this.steer);
      _wf.addScaledVector(_n, -_wf.dot(_n)).normalize();
      _rg.crossVectors(_wf, _n).normalize();

      _arm.subVectors(_contact, _com);
      _vel.crossVectors(_ang, _arm).add(_lin);
      const vLong = _vel.dot(_wf);
      const vLat = _vel.dot(_rg);
      const stopLong = (Math.abs(vLong) * mEff) / dt; // force that would stop rolling this step

      let maxF = Ti.mu * surfaceGrip * load;
      // What the brake asks of this wheel (N): with brakes that can lock, more of the front's.
      const B = PERIOD_BRAKES;
      const lockable = !this.abs;
      const brakeAsk = braking * E.brakeForce * (lockable ? (wheel.front ? B.front : 1 - B.front) / 2 : 1 / 4);
      if (!lockable || braking === 0 || Math.abs(vLong) < B.unlockBelow) wheel.brakeLocked = false;
      else if (brakeAsk > maxF) wheel.brakeLocked = true;
      else if (brakeAsk < maxF * Ti.lockedSlide) wheel.brakeLocked = false;
      const handbrake = (input.handbrake && !wheel.front) || parked || wheel.brakeLocked;
      let fLat: number;
      let fLong: number;
      if (handbrake) {
        // Locked: no rolling direction, so it slides, its friction against the whole slip (and,
        // once stopped, holds still up to that friction). The engine can't turn it.
        fLat = (-vLat * mEff) / dt;
        fLong = (-vLong * mEff) / dt;
        if (this.neutral) {
          // Standing, it also bears its share of the slope's pull, or the car would creep downhill
          // (0.5: no more than on a 60° slope, so a wall doesn't divide by nothing).
          const pull = load / Math.max(0.5, _n.y);
          fLat += pull * _rg.y;
          fLong += pull * _wf.y;
        }
        maxF *= Ti.lockedSlide;
        wheel.spin = 0;
      } else {
        // Front tyres plough in loose sand and deep snow: the car runs wide.
        const grip = (wheel.front ? Ti.gripFront * (1 - Sd.frontPlough * loose - Sn.frontPlough * deepSnow) : Ti.gripRear) * surfaceGrip;
        fLat = (-vLat * mEff * grip) / dt;
        // The brakes hold a spinning wheel to the ground's speed.
        if (braking > 0) wheel.spin = 0;
        const push = shareOf(wheel) * launchPush * driveAt(vLong + wheel.spin);
        // Push it can't put down spins the wheel up (or, spinning, on), the tyre's pull back on it slowing it.
        const spinUp = (radius * radius * dt) / Ti.spinInertia;
        if (this.tractionControl) {
          // Traction control: as much push as its grip has room for beside what it holds sideways, the rest cut.
          const room = Math.sqrt(Math.max(0, maxF * maxF - fLat * fLat));
          fLong = THREE.MathUtils.clamp(push, -room, room);
          wheel.spin = 0;
        } else if (wheel.spin === 0) {
          // Rolling: it puts down as much push as its grip has room for beside what it holds sideways.
          const room = Math.sqrt(Math.max(0, maxF * maxF - fLat * fLat));
          fLong = THREE.MathUtils.clamp(push, -room, room);
          wheel.spin = (push - fLong) * spinUp;
        } else {
          // Spinning: the tyre slides, its friction against its slip, the tread running past the
          // ground and sideways alike, so the faster it spins, the less it holds sideways.
          const slide = maxF * Ti.lockedSlide;
          const slipping = Math.hypot(vLat, wheel.spin);
          fLong = (slide * wheel.spin) / slipping;
          fLat = Math.sign(fLat) * Math.min(Math.abs(fLat), (slide * Math.abs(vLat)) / slipping);
          // Slowed back to the ground's speed, it rolls again.
          const spin = wheel.spin + (push - fLong) * spinUp;
          wheel.spin = spin * wheel.spin > 0 ? spin : 0;
        }
        if (braking > 0) fLong -= Math.sign(vLong) * Math.min(brakeAsk, stopLong);
        // Rolling resistance, much more in sand: the tyres sink and push it ahead.
        const rolling = Ti.rollingResistance + sand * (Sd.rolling[0] + (Sd.rolling[1] - Sd.rolling[0]) * this.sandSoft) + snowRolling;
        fLong -= Math.sign(vLong) * Math.min(rolling * load, stopLong);
      }

      const total = Math.hypot(fLat, fLong);
      if (total > maxF) {
        const k = maxF / total;
        fLat *= k;
        fLong *= k;
      }
      // A tyre sliding in sand or deep snow ploughs it up against its side: a pull against the slide
      // on top of its friction, so the slide brakes itself (never past stopping the slide this step).
      if (sand > 0 || deepSnow > 0) {
        const plough = (Sd.plough * sand + Sn.plough * deepSnow) * load * THREE.MathUtils.smoothstep(Math.abs(vLat), Sd.ploughFrom[0], Sd.ploughFrom[1]);
        const stopLat = (Math.abs(vLat) * mEff) / dt;
        fLat = -Math.sign(vLat) * Math.min(stopLat, Math.abs(fLat) + plough);
      }

      // Raise the force point toward the CoM to tame body roll (rollInfluence).
      _tmp.subVectors(_com, _contact);
      _pt.copy(_contact).addScaledVector(_up, _tmp.dot(_up) * (1 - Ti.rollInfluence));
      _imp.copy(_rg).multiplyScalar(fLat * dt).addScaledVector(_wf, fLong * dt);
      this.body.applyImpulseAtPoint(_imp, _pt, true);

      wheel.spinSpeed = handbrake ? 0 : (vLong + wheel.spin) / radius;
      // A locked wheel skids along the ground at the whole of its speed.
      slipSum += Math.hypot(vLat, handbrake ? vLong : wheel.spin);
      wheel.contact.copy(_contact);
      wheel.slip = Math.abs(vLat);
      wheel.roll = Math.abs(vLong);
      wheel.load = load / ((cfg.mass * GRAVITY) / 4);
      wheel.locked = handbrake;
    }

    // Brake lights only for braking on the ground: in the air the same key levels the car.
    this.braking = braking > 0 && grounded > 0;

    // --- Air control (also works when stuck on the roof: a handy self-righting tool).
    this.groundedWheels = grounded;
    this.body.setAngularDamping(grounded === 0 ? cfg.air.angularDamping : 0);
    if (grounded === 0) {
      // Lying on the roof or side isn't air: only count truly airborne time.
      this.airTime = this.bodyTouching ? 0 : this.airTime + dt;
      // Throttle is usually held through jumps, so W does nothing here.
      // S (or the stick held back) either lifts the nose ('auto') or engages the levelling ('hold').
      const A = cfg.air;
      const level = Math.max(input.brake, input.level ?? 0);
      const holdLevel = level > 0;
      _imp.set(0, 0, 0);
      if (A.leveling === 'auto') _imp.addScaledVector(_right, level * A.pitchTorque * dt);
      _imp.addScaledVector(_fwd, -input.steer * A.rollTorque * dt);
      if (!this.bodyTouching) {
        if (input.airUp) this.addAirAim(_imp, input.airUp, dt);
        else if (A.leveling === 'auto' || holdLevel) this.addAirLeveling(_imp, dt);
      }
      this.body.applyTorqueImpulse(_imp, true);
    } else {
      if (this.airTime > 0.25) this.events?.land(this, _p.clone(), Math.max(0, -_lin.y));
      this.airTime = 0;
    }
    this.slip = grounded > 0 ? slipSum / grounded : 0;
    this.tyreLoad = loadSum / (cfg.mass * GRAVITY);
    if (grounded > 0) this.sampleTyreGround();
    this.settleIntoSand(grounded, dt);
    this.bellyIn = grounded > 0 ? this.sink - clearance / grounded : 0;
    this.placeHull();

    this.rideOnRoof(dt);

    // --- Aerodynamic drag ∝ v².
    _imp.copy(_lin).multiplyScalar(-_lin.length() * cfg.aeroDrag * dt);
    this.body.applyImpulse(_imp, true);
    this.panels.step(dt);
  }

  /** Cushions the car's corners off the terrain while it slides on its roof or side (see ROOF_RIDE). */
  private rideOnRoof(dt: number): void {
    const R = ROOF_RIDE;
    for (const ride of this.roofRide) ride.count = 0;
    const rightUp = 2 * (_q.x * _q.y + _q.w * _q.z);
    const onRoof = THREE.MathUtils.smoothstep(-_up.y, R.tilt[0], R.tilt[1]);
    const onItsSide = THREE.MathUtils.smoothstep(Math.abs(rightUp), R.side[0], R.side[1]);
    const share = Math.max(onRoof, onItsSide) * THREE.MathUtils.smoothstep(_lin.length(), R.speed[0], R.speed[1]);
    if (share <= 0) return;
    const side = onItsSide > onRoof;
    const { reach, sag } = side ? R.onSide : R;
    const comY = this.body.localCom().y;
    for (const ride of this.roofRide) {
      const half = (ride.collider.shape as RAPIER.Cuboid).halfExtents;
      const offset = this.colliderOffsets.get(ride.collider.handle)!;
      ride.normal.set(0, 0, 0);
      // On its side only the lower body carries it, each edge by its share of the weight.
      if (side && ride.collider === this.cabinCollider) continue;
      const low = THREE.MathUtils.clamp((offset.y + half.y - comY) / (2 * half.y), 0, 1);
      for (let i = 0; i < 12 && ride.count < ride.points.length; i++) {
        // Four edges along the car, each at its ends and halfway; on its roof only the top corners.
        if (!side && (!(i & 2) || i >> 2 === 1)) continue;
        _corner.set(i & 1 ? half.x : -half.x, i & 2 ? half.y : -half.y, ((i >> 2) - 1) * half.z).add(offset).applyQuaternion(_q).add(_p);
        const carried = side ? (this.cfg.mass * (i & 2 ? 1 - low : low)) / 3 : this.cfg.mass / 4;
        const stiffness = (carried * GRAVITY) / sag;
        const damping = 2 * R.damping * carried * Math.sqrt(GRAVITY / sag);
        _origin.copy(_corner);
        _origin.y += ROOF_RIDE_RAY;
        const hit = this.world.castRayAndGetNormal(
          new RAPIER.Ray(_origin, DOWN), ROOF_RIDE_RAY + reach * 2, true, undefined, undefined, undefined, this.body, onTerrain,
        );
        if (!hit) continue;
        const n = _roofNormal.set(hit.normal.x, hit.normal.y, hit.normal.z);
        const gap = hit.timeOfImpact - ROOF_RIDE_RAY;
        const pressed = Math.min(reach, reach - gap * n.y);
        if (pressed <= 0) continue;
        // The corner's own velocity: along the normal, and what's left along the ground.
        _roofSlide.copy(_corner).sub(_com);
        _roofSlide.crossVectors(_ang, _roofSlide).add(_lin);
        const closing = -_roofSlide.dot(n);
        _roofSlide.addScaledVector(n, closing);
        const push = Math.max(0, stiffness * pressed + damping * Math.min(closing, R.maxClosing)) * share * dt;
        const sliding = _roofSlide.length();
        _imp.copy(n).multiplyScalar(push);
        // Never past stopping the slide.
        if (sliding > 1e-3) _imp.addScaledVector(_roofSlide, -Math.min(R.friction * push, (carried * sliding) / 2) / sliding);
        this.body.applyImpulseAtPoint(_imp, _corner, true);
        ride.normal.sub(n);
        // Where it presses: on the ground under the corner.
        ride.points[ride.count++].copy(_corner).setY(_corner.y - gap);
      }
    }
  }

  /** The boxes with corners in ROOF_RIDE, and which of those pressed on the ground this step (world space; the summed normal points out of the car). */
  private readonly roofRide: { collider: RAPIER.Collider; points: THREE.Vector3[]; count: number; normal: THREE.Vector3 }[];

  /**
   * The cushion under a car on its roof or side (see ROOF_RIDE) counts as the body touching the ground,
   * where no contact of the same box already does: it scrapes, scratches and leaves marks.
   * @returns how fast it slides there (m/s), or null if it isn't pressing
   */
  private touchByRoofRide(ride: Car['roofRide'][number]): number | null {
    const touch = this.groundTouchOf.get(ride.collider.handle)!;
    if (ride.count === 0 || touch.count > 0) return null;
    this.bodyTouching = true;
    _qInv.copy(this.currQuat).invert();
    for (let i = 0; i < ride.count; i++) {
      touch.points[i].copy(ride.points[i]);
      _grindContacts[i].copy(ride.points[i]).sub(this.currPos).applyQuaternion(_qInv);
    }
    touch.count = ride.count;
    _grindNormal.copy(ride.normal).normalize().applyQuaternion(_qInv);
    return this.scratchPaint(_grindContacts, ride.count, _grindNormal);
  }

  /**
   * Eases the drawn sink into sand or snow toward what the ground under the wheels gives (see
   * tire.sand.sink and tire.snow), at the ease of whichever there's more of.
   */
  private settleIntoSand(grounded: number, dt: number): void {
    const S = this.cfg.tire.sand;
    const W = this.cfg.tire.snow;
    const g = this.tyreGround;
    let target = 0;
    if (grounded > 0) {
      const speed = Math.abs(this.forwardSpeed);
      const onWheels = grounded / this.wheels.length;
      if (g.sand > 0) {
        const depth = S.sink[0] + (S.sink[1] - S.sink[0]) * this.sandSoft;
        target += onWheels * g.sand * depth * (1 - S.float * Math.min(1, speed / S.floatSpeed));
      }
      if (g.snow > 0) target += onWheels * g.snow * this.snowSinkDepth * (1 - W.float * Math.min(1, speed / W.floatSpeed));
    }
    const ease = g.snow > g.sand ? W.ease : S.ease;
    this.sink += (target - this.sink) * (1 - Math.exp(-ease * dt));
  }

  /**
   * Adds a torque impulse that turns the nose toward the flight path and the
   * wings level, so a plain jump lands on its wheels. Skipped when flying
   * backwards or mostly upside down, where the target would be ambiguous.
   * Expects the step's scratch vectors (_lin, _ang, _up, _fwd, _right) to be current.
   */
  private addAirLeveling(torqueImpulse: THREE.Vector3, dt: number): void {
    const A = this.cfg.air;
    const [pitchInertia, , rollInertia] = this.cfg.inertia;
    const along = _lin.dot(_fwd);
    if (along < 3 || _up.y < 0.3) return;
    const pitchError = Math.atan2(_lin.dot(_up), along); // + = flight path above the nose
    const pitchAcc = A.levelPitch * pitchError - A.levelPitchDamping * _ang.dot(_right);
    const rollError = _right.y; // + = right side high
    const rollAcc = A.levelRoll * rollError - A.levelRollDamping * _ang.dot(_fwd);
    torqueImpulse.addScaledVector(_right, pitchAcc * pitchInertia * dt);
    torqueImpulse.addScaledVector(_fwd, rollAcc * rollInertia * dt);
  }

  /**
   * Adds the torque impulse that turns the car's up toward `up` (see CarInput.airUp): the same
   * spring and damping as the levelling (air.levelPitch and the rest), on the turn that takes the
   * up there, split into pitch and roll.
   */
  private addAirAim(torqueImpulse: THREE.Vector3, up: Readonly<{ x: number; y: number; z: number }>, dt: number): void {
    const A = this.cfg.air;
    const [pitchInertia, , rollInertia] = this.cfg.inertia;
    _aim.set(up.x, up.y, up.z).normalize();
    // The turn taking the car's up to the aim: about this axis (world), by its length (rad).
    _axis.crossVectors(_up, _aim);
    const sin = _axis.length();
    const angle = Math.atan2(sin, _up.dot(_aim));
    // Right over (no axis to speak of): roll it back.
    if (sin < 1e-4) _axis.copy(_fwd).multiplyScalar(angle);
    else _axis.multiplyScalar(angle / sin);
    const pitchAcc = A.levelPitch * _axis.dot(_right) - A.levelPitchDamping * _ang.dot(_right);
    const rollAcc = A.levelRoll * _axis.dot(_fwd) - A.levelRollDamping * _ang.dot(_fwd);
    torqueImpulse.addScaledVector(_right, pitchAcc * pitchInertia * dt);
    torqueImpulse.addScaledVector(_fwd, rollAcc * rollInertia * dt);
  }

  /** Records a contact-force event if one of the colliders is ours. */
  handleContactForce(h1: number, h2: number, totalForce: number): void {
    const own = this.colliders.get(h1) ?? this.colliders.get(h2);
    if (!own) return;
    const otherHandle = own.handle === h1 ? h2 : h1;
    const other = this.world.getCollider(otherHandle);
    const dv = (totalForce * PHYSICS_STEP) / this.cfg.mass;
    const prev = this.pending.get(otherHandle);
    if (!prev || prev.dv < dv) this.pending.set(otherHandle, { own, other, dv });
  }

  /** Resolves impacts from this step and snapshots the transform. Call after world.step(). */
  afterStep(): void {
    this.assertLive();
    for (const [piece, steps] of this.justLoose) {
      if (steps <= 1 || piece.state !== 'hinged') this.justLoose.delete(piece);
      else this.justLoose.set(piece, steps - 1);
    }
    this.captureTransform();
    this.panels.afterStep();
    // A door window goes when its door is torn off.
    for (const piece of this.model.pieces) {
      const follows = piece.glass?.follows;
      if (follows && piece.state !== 'gone' && this.piece(follows).state === 'gone') this.shatter(piece);
    }
    this.bodyTouching = false;
    this.grindCount = 0;
    this.scrapeSpeed = 0;
    let scrapeFound = false;
    for (const touch of this.groundTouchList) touch.count = 0;
    this.touching.clear();
    this.ploughBelly();
    for (const own of this.colliders.values()) {
      this.world.contactPairsWith(own, (other) => {
        // All of the pair's touching points: the body grinds wherever it rests against `other`.
        let count = 0;
        _grindNormal.set(0, 0, 0);
        this.forEachContact(own, other, (local, normal) => {
          if (count === MAX_GRIND_CONTACTS) return;
          _grindContacts[count++].copy(local);
          _grindNormal.add(normal);
        });
        if (count === 0) return;
        this.bodyTouching = true;
        this.touching.add(other.handle);
        if (surfaceOf(other) === 'ground') {
          const touch = this.groundTouchOf.get(own.handle)!;
          for (let c = 0; c < count && touch.count < MAX_GRIND_CONTACTS; c++) {
            touch.points[touch.count++].copy(_grindContacts[c]).applyQuaternion(this.currQuat).add(this.currPos);
          }
        }
        _grindNormal.normalize();
        const speed = this.scratchPaint(_grindContacts, count, _grindNormal, other);
        // The scrape heard and seen is the fastest-sliding pair.
        if (scrapeFound && speed <= this.scrapeSpeed) return;
        scrapeFound = true;
        this.scrapeSpeed = speed;
        this.scrapePoint.copy(this.localToWorld(_grindCentre));
        this.scrapeSurface = surfaceOf(other);
      });
    }
    for (const ride of this.roofRide) {
      const speed = this.touchByRoofRide(ride);
      if (speed === null || (scrapeFound && speed <= this.scrapeSpeed)) continue;
      scrapeFound = true;
      this.scrapeSpeed = speed;
      this.scrapePoint.copy(this.localToWorld(_grindCentre));
      this.scrapeSurface = 'ground';
    }
    if (scrapeFound && this.scrapeSurface === 'ground') {
      const at = this.scrapePoint;
      const field = this.debris.field;
      Object.assign(this.scrapeGround, field.mixUnder(at));
      this.scrapeSoftness = field.sandSoftness(at.x, at.z);
      // Near-vertical rock counts as stone whatever its cover.
      if (field.hardUnder(at)) this.scrapeGround.stone = 1;
    }
    const d = this.cfg.damage;
    for (const impact of this.pending.values()) {
      const hit = (impact.other.parent()?.userData as { car?: Car } | undefined)?.car;
      if (hit) this.events?.bump?.(this, hit, impact.dv);
      if (impact.dv < Math.min(d.toughness, d.roofToughness)) continue;
      // Still pressed against what it hit (see hardest): only what goes past the hardest hit so far counts.
      const ground = surfaceOf(impact.other) === 'ground';
      const before = ground ? 0 : (this.hardest.get(impact.other.handle) ?? 0);
      if (!ground) this.hardest.set(impact.other.handle, Math.max(before, impact.dv));
      if (impact.dv <= before) continue;
      const sum = new THREE.Vector3();
      const normal = new THREE.Vector3();
      let count = 0;
      this.forEachContact(impact.own, impact.other, (local, n) => {
        sum.add(local);
        normal.add(n);
        if (count < MAX_HIT_POINTS) this.hitPointPool[count].copy(local);
        count++;
      });
      if (count > 0) normal.normalize();
      this.hitPointCount = Math.min(count, MAX_HIT_POINTS);
      for (let i = 0; i < this.hitPointCount; i++) this.hitPointPool[i].applyQuaternion(this.currQuat).add(this.currPos);
      // A landing: the ground hits the underside (the contact normal points down out of the car).
      // A pair that bounced apart within the step has no contacts left; then an upright car counts as landing.
      const upright = _bodyUp.set(0, 1, 0).applyQuaternion(this.currQuat).y > LANDING_UPRIGHT;
      const landing = surfaceOf(impact.other) === 'ground' && (count > 0 ? normal.y < -LANDING_UPRIGHT : upright);
      // Sand and snow give way (see groundGive): judged at the hit, or under the car when it bounced off.
      const give = this.groundGive(surfaceOf(impact.other), count > 0 ? _hitAt.copy(sum).divideScalar(count) : _hitAt.set(0, 0, 0)).give;
      this.loseIntegrity(Math.max(0, impact.dv - Math.max(d.toughness, before)) * d.integrityPerDv * give, landing);

      // The pair can separate within the step (bounce); then there's no point to dent.
      if (count === 0) continue;
      // The roof is the body's weak spot: a landing on it is spread over several steps, each
      // under the chassis's toughness, so hits from above on the cabin use a lower threshold.
      const threshold = Math.max(before, impact.own === this.cabinCollider && normal.y > 0.5 ? d.roofToughness : d.toughness);
      if (impact.dv < threshold) continue;
      this.applyImpact(sum.divideScalar(count), normal, impact.dv - threshold, impact.dv, surfaceOf(impact.other), landing);
    }
    // Apart (no touching points, and Rapier no longer pushing them apart): the next hit counts in full.
    for (const handle of this.hardest.keys()) if (!this.touching.has(handle) && !this.pending.has(handle)) this.hardest.delete(handle);
    this.pending.clear();
  }

  /**
   * How much of a hit's harm reaches the car, and how much wider its dents spread (see sandGive and
   * snowGive): all of it on hard ground, less on sand (by its sand share, more so loose) and on snow
   * (by its snow share, more so deep and soft). Shared result, overwritten on the next call.
   * @param local the hit, car-local
   */
  private groundGive(surface: ContactSurface, local: THREE.Vector3): Readonly<{ give: number; spread: number }> {
    _give.give = 1;
    _give.spread = 1;
    if (surface !== 'ground') return _give;
    const at = this.localToWorld(local);
    const field = this.debris.field;
    if (field.hardUnder(at)) return _give;
    const mix = field.mixUnder(at);
    const d = this.cfg.damage;
    // What each ground takes off the harm, and what that spreads the dents by.
    let off = 0;
    let spread = 0;
    if (mix.sand > 0) {
      const G = d.sandGive;
      const sandOff = mix.sand * (1 - THREE.MathUtils.lerp(G.firm, G.loose, field.sandSoftness(at.x, at.z)));
      off += sandOff;
      spread += (G.spread * sandOff) / (1 - G.loose);
    }
    const pack = mix.snow > 0 ? field.snowPack(at.x, at.z) : null;
    if (pack) {
      const G = d.snowGive;
      const cushion = pack.softness * Math.min(1, pack.depth / G.depth);
      const snowOff = mix.snow * cushion * (1 - G.soft);
      off += snowOff;
      spread += (G.spread * snowOff) / (1 - G.soft);
    }
    _give.give = 1 - off;
    _give.spread = 1 + spread;
    return _give;
  }

  /** Takes `loss` off the integrity; a landing's share of it, and only down to the landing floor (see CarConfig landingShare). */
  private loseIntegrity(loss: number, landing: boolean): void {
    const d = this.cfg.damage;
    if (landing) {
      loss *= d.landingShare;
      if (this.integrity > d.landingFloor) loss = Math.min(loss, this.integrity - d.landingFloor);
    }
    this.integrity = Math.max(0, this.integrity - loss);
  }

  /**
   * Calls `fn` with each touching contact point between one of our colliders
   * and `other`, in car-local space, plus the contact normal pointing out of our
   * collider (car-local too: colliders are unrotated). Reads the narrow-phase
   * contacts: solver contacts are already cleared by the time world.step() returns.
   */
  private forEachContact(
    own: RAPIER.Collider,
    other: RAPIER.Collider,
    fn: (local: THREE.Vector3, normal: THREE.Vector3) => void,
  ): void {
    const offset = this.colliderOffsets.get(own.handle)!;
    this.world.contactPair(own, other, (m, flipped) => {
      const n = flipped ? m.localNormal2() : m.localNormal1();
      _contactNormal.set(n.x, n.y, n.z);
      for (let k = 0; k < m.numContacts(); k++) {
        // Positive distances are predictive contacts that aren't touching yet.
        if (m.contactDist(k) > CONTACT_TOUCH_DIST) continue;
        const p = flipped ? m.localContactPoint2(k) : m.localContactPoint1(k);
        if (p) fn(_contactLocal.set(p.x, p.y, p.z).add(offset), _contactNormal);
      }
    });
  }

  /**
   * Scratches the paint where the body slides along something hard (rock, a tree, a boulder,
   * another car; snow and grass don't): wherever it rests against it, by how far it slid this
   * step, along the slide. Leaves the contacts' middle in `_grindCentre`.
   * @param contacts the touching points (the first `count`), car-local
   * @param normal contact normal pointing out of the car (car-local)
   * @param other what it slides along; the terrain if not given
   * @returns how fast the body slides there (m/s), scratched or not
   */
  private scratchPaint(contacts: readonly THREE.Vector3[], count: number, normal: THREE.Vector3, other?: RAPIER.Collider): number {
    const d = this.cfg.damage;
    const local = _grindCentre.set(0, 0, 0);
    for (let c = 0; c < count; c++) local.add(contacts[c]);
    local.divideScalar(count);
    const slide = this.slideAt(local, normal, other);
    const speed = slide.length();
    if (speed < d.scratchFrom) return speed;
    const surface = other ? surfaceOf(other) : 'ground';
    if (surface === 'ground') {
      const at = this.localToWorld(local);
      if (!this.debris.field.hardUnder(at)) return speed;
    }
    if (this.grindCount < MAX_GRINDS) {
      const grind = this.grindPool[this.grindCount++];
      grind.at.copy(local).applyQuaternion(this.currQuat).add(this.currPos);
      grind.normal.copy(normal).applyQuaternion(this.currQuat);
      grind.slide.copy(slide).applyQuaternion(this.currQuat);
      grind.surface = surface;
    }
    const share = surface === 'tree' ? d.slideScratches.tree : surface === 'metal' ? d.slideScratches.metal : 1;
    const scratch = speed * PHYSICS_STEP * d.scratchPerMetre * share;
    // Rock (boulders, rock faces, stony ground) leaves its dust in the scratches.
    const dust = surface === 'rock' || surface === 'ground' ? scratch : 0;
    grindPaint(this.model.pieces, contacts, count, normal, d.scratchReach, d.scratchDepth, scratch, slide.divideScalar(speed), dust);
    return speed;
  }

  /**
   * How much a hit chips and scratches the paint, as a share of a hit on something hard: full on
   * rock, trees, boulders, cars and hard ground; less on snow and grass (see softHitChips and
   * softHitScratches). Shared result, overwritten on the next call.
   * @param local the hit, car-local
   */
  private hitWear(local: THREE.Vector3, surface: ContactSurface): Readonly<{ chips: number; scratches: number }> {
    _hitWear.chips = _hitWear.scratches = 1;
    if (surface !== 'ground') return _hitWear;
    const at = this.localToWorld(local);
    const field = this.debris.field;
    if (field.hardUnder(at)) return _hitWear;
    const d = this.cfg.damage;
    const mix = field.mixUnder(at);
    const by = (soft: { snow: number; grass: number }) => mix.snow * soft.snow + (mix.grass + mix.gravel + mix.sand) * soft.grass + mix.stone;
    _hitWear.chips = by(d.softHitChips);
    _hitWear.scratches = by(d.softHitScratches);
    return _hitWear;
  }

  /**
   * How a car-local contact point moves along the surface it touches (car-local, m/s): the body's
   * velocity there, less that of what it touches if that moves, less the part along the normal.
   */
  private slideAt(local: THREE.Vector3, normal: THREE.Vector3, other?: RAPIER.Collider): THREE.Vector3 {
    const slide = this.pointVelocity(this.localToWorld(local));
    const body = other?.parent();
    if (body?.isDynamic()) {
      const v = body.linvel();
      slide.x -= v.x;
      slide.y -= v.y;
      slide.z -= v.z;
    }
    slide.applyQuaternion(_qInv.copy(this.currQuat).invert());
    return slide.addScaledVector(normal, -slide.dot(normal));
  }

  /**
   * @param normal contact normal pointing out of the car (car-local)
   * @param severity Δv over the toughness threshold; `dv` is the whole Δv
   * @param landing the ground hit the underside (see CarConfig landingShare)
   */
  private applyImpact(local: THREE.Vector3, normal: THREE.Vector3, severity: number, dv: number, surface: ContactSurface, landing: boolean): void {
    const d = this.cfg.damage;
    this.events?.impact(this, this.localToWorld(local), severity, surface);
    // On sand and snow the hit is softer and spread wider (see groundGive): it sounds as hard, but harms less.
    const { give, spread } = this.groundGive(surface, local);
    severity *= give;

    // Hits squarely on the nose or tail crumple that end; the rest of the force dents locally.
    // Squared, because box edges report diagonal normals: a nose-edge scrape on landing
    // (normal ≈ −Y, a little forward) should barely crush, a head-on hit fully.
    const end = this.crush.zoneAt(local.z);
    const along = end === 'front' ? -normal.z : end === 'rear' ? normal.z : 0;
    let square = Math.max(0, along) ** 2;
    if (end && square > 0) {
      const before = this.crush.depth(end);
      this.crush.hit(end, local.x, severity * square, surface === 'tree');
      this.crush.deform(end, this.model.pieces, this.model.root, this.justLoose);
      this.fitHullToCrush();
      this.advanceIntoCrush(end, this.crush.depth(end) - before);
    }
    // Hits from above on the cabin (landing on the roof) push the roof down, and a hit on its
    // corner leans it over. The normal points out of the car, so "from above" is normal.y > 0.
    if (this.crush.inRoof(local) && normal.y > 0) {
      const down = normal.y ** 2;
      this.crush.hitRoof(local.x, severity * down, -normal.x);
      this.crush.deform('roof', this.model.pieces, this.model.root, this.justLoose);
      this.fitHullToCrush();
      if (this.crush.roofDepth() > d.roofGlassBreak) {
        for (const piece of this.model.pieces) if (piece.glass && piece.state !== 'gone') this.shatter(piece);
      }
      square = Math.max(square, down);
    }

    // Radiator (hits near the nose) and sump (hits from below on the engine bay) start leaking.
    const leakReach = d.dentRadius * 1.3;
    const toRadiator = local.distanceTo(this.radiatorDrip);
    if (toRadiator < leakReach) this.radiatorDamage += severity * d.partDamagePerDv * (1 - toRadiator / leakReach);
    if (normal.y < -0.5 && local.z < this.sumpDrip.z + leakReach && local.z > this.radiatorDrip.z - leakReach) {
      this.sumpDamage += severity * d.partDamagePerDv * -normal.y * d.sumpHitShare;
    }

    const dir = inwardDirection(local, this.hullCenter, this.hullHalf);
    const radius = d.dentRadius * (1 + Math.min(severity, 10) * 0.05) * spread;
    // Paint: a head-on hit flakes it off in big pieces; a glancing one (still sliding fast after
    // the hit, against the Δv it took) mostly scratches, with a few chips drawn out into gouges.
    const wear = this.hitWear(local, surface);
    const slide = this.slideAt(local, normal);
    const headOn = dv * dv / (dv * dv + slide.lengthSq());
    const chips = severity * wear.chips;
    wearPaint(this.model.pieces, local, normal, radius * d.chipReach, chips * d.chipPerDv * (d.glancingChips + (1 - d.glancingChips) * headOn), 0, 0);
    wearPaint(this.model.pieces, local, normal, radius * d.flakeReach, 0, 0, chips * d.flakePerDv * headOn * headOn);
    // Scratches close round the hit, along the way the car was going there (or the car's length,
    // for a hit straight on).
    if (slide.lengthSq() < 1) slide.set(0, 0, 1).addScaledVector(normal, -normal.z);
    if (slide.lengthSq() > 1e-6) {
      wearPaint(this.model.pieces, local, normal, d.scratchHitReach, 0, severity * wear.scratches * d.scratchPerDv, 0, slide.normalize());
    }
    const dent = Math.min(d.maxDent, severity * d.dentPerDv) * (1 - square);
    if (dent > 0) {
      applyDent(this.model.pieces, local, dir, dent, radius, d.maxDent);
      this.lights.dent(local, dir, dent, radius, d.maxDent);
    }
    this.moveFreshenerHook();
    this.model.hoodHinges.settle();
    this.model.wipers.settle();
    // Lights leave from where the car really is (like breaking panels).
    this.snapRootToPhysics();
    const velocityAt = (world: THREE.Vector3) => this.pointVelocity(world);
    this.lights.follow(this.crush, velocityAt);
    this.lights.hit(local, severity * d.partDamagePerDv, velocityAt);

    const reach = d.dentRadius * 1.3;
    for (const piece of this.model.pieces) {
      if (!piece.detachable || piece.state === 'gone') continue;
      let dist: number;
      if (piece.rides) {
        // A mirror goes along with a door that's torn off; on a closed or hanging door it takes
        // hits where it is now (a hanging door swings it away from its build-time bounds).
        if (this.piece(piece.rides).state === 'gone') continue;
        const at = this.model.root.worldToLocal(piece.mesh.getWorldPosition(_tmp));
        dist = Math.max(0, at.distanceTo(local) - piece.bounds.getSize(_pt).length() / 2);
      } else {
        dist = piece.bounds.distanceToPoint(local);
      }
      if (dist >= reach) continue;
      // Hanging panels keep taking damage; HingedPanels tears them off past their limit.
      piece.hp -= severity * d.partDamagePerDv * (1 - dist / reach);
      if (piece.state === 'closed' && piece.hp <= 0) this.breakLoose(piece, local);
    }
    // Glass is more fragile and feels hits from further away; hard hits carry through the body.
    const glassReach = d.dentRadius * 1.6 * (1 + d.glassReachGrowth * Math.min(severity, d.glassReachCap));
    for (const piece of this.model.pieces) {
      if (!piece.glass || piece.state === 'gone') continue;
      const dist = piece.bounds.distanceToPoint(local);
      if (dist >= glassReach) continue;
      piece.hp -= severity * d.partDamagePerDv * (1 - dist / glassReach);
      if (piece.hp <= 0) this.shatter(piece);
      else if (!piece.glass.cracked && piece.hp < d.glassHp * d.crackAt) this.crack(piece, local);
    }
    // A landing already knocks the wheels as they bottom out (see bottomOutSpeed), so the body
    // hitting the ground beside them only adds a share of a crash's knock.
    const wheelShare = landing ? d.landingShare : 1;
    for (const wheel of this.wheels) {
      if (!wheel.attached) continue;
      _tmp.copy(wheel.anchor).setY(wheel.anchor.y - wheel.suspLen);
      const dist = _tmp.distanceTo(local);
      if (dist < 1) this.damageWheel(wheel, severity * d.partDamagePerDv * (1 - dist) * wheelShare);
    }
  }

  /**
   * Pulls the lower body box's ends in with the crumple zones and the cabin box's top down with
   * the roof, so a crushed car doesn't collide like an intact one.
   */
  private fitHullToCrush(): void {
    const { center, half } = this.lowerHull;
    const front = center.z - half.z + this.crush.depth('front');
    const rear = center.z + half.z - this.crush.depth('rear');
    const offset = new THREE.Vector3(center.x, center.y, (front + rear) / 2);
    for (const collider of [this.lowerCollider, this.groundCollider]) collider.setHalfExtents({ x: half.x, y: half.y, z: (rear - front) / 2 });
    this.hullOffsets.set(this.lowerCollider.handle, offset);
    this.groundCollider.setTranslationWrtParent(this.colliderOffsets.get(this.groundCollider.handle)!.copy(offset));

    // The cabin box's bottom stays put; its top comes down with the roof.
    const cabin = this.cabinHull;
    const drop = Math.min(this.crush.roofDepth(), cabin.half.y * 1.5);
    const cabinOffset = new THREE.Vector3(cabin.center.x, cabin.center.y - drop / 2, cabin.center.z);
    this.cabinCollider.setHalfExtents({ x: cabin.half.x, y: cabin.half.y - drop / 2, z: cabin.half.z });
    this.hullOffsets.set(this.cabinCollider.handle, cabinOffset);
    this.placeHull(true);
  }

  /**
   * Sinks the lower and cabin boxes with the drawn car (see sink), so what lies on the car or hits
   * it meets the body where it's drawn (the ground box stays: see groundCollider). Only when the
   * sink has moved by more than a millimetre, unless `always` (the boxes' own offsets just changed).
   */
  private placeHull(always = false): void {
    if (!always && Math.abs(this.sink - this.hullSink) < 0.001) return;
    this.hullSink = this.sink;
    for (const [handle, base] of this.hullOffsets) {
      const offset = this.colliderOffsets.get(handle)!.copy(base);
      offset.y -= this.sink;
      this.colliders.get(handle)!.setTranslationWrtParent(offset);
    }
  }

  /**
   * Moves the car on by how far an end was just pushed in, along its own axis toward that end,
   * so the crushed end stays where it hit. The body box is rigid, so the contact stops it dead
   * where the uncrushed end touched; shrinking the box by the crush alone would leave the
   * crumpled nose or tail standing that far short of what it hit. In a real crash the cabin
   * travels on over the crumple zone, so the whole car (hanging panels and dangling lights
   * with it) is carried forward by the crush, which puts the shrunk box's end face back exactly
   * on the contact.
   */
  private advanceIntoCrush(end: CrushEnd, by: number): void {
    if (by <= 0) return;
    _shift.set(0, 0, end === 'front' ? -by : by).applyQuaternion(this.currQuat);
    const t = this.body.translation();
    this.body.setTranslation({ x: t.x + _shift.x, y: t.y + _shift.y, z: t.z + _shift.z }, true);
    // A slide, not a cut: only the latest snapshot moves, so the drawn car travels the crush over
    // the step instead of jumping (in slow motion a step spans several frames). Hanging panels
    // slide with it; dangling lights follow the drawn car every frame, as they do any move.
    this.currPos.add(_shift);
    this.panels.shift(_shift);
  }

  private damageWheel(wheel: Wheel, amount: number): void {
    wheel.hp -= amount;
    wheel.knocks += amount;
    if (wheel.knocks >= this.cfg.damage.hubcapHp) this.popHubcap(wheel);
    if (wheel.hp > 0) return;
    wheel.attached = false;
    wheel.grounded = false;
    const W = this.cfg.wheels;
    const collider = RAPIER.ColliderDesc.cylinder(W.width / 2, W.radius)
      .setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2))
      .setDensity(300)
      .setFriction(0.9);
    wheel.visual.well.leave();
    this.release(wheel.visual.pivot, [collider]);
    this.events?.clank(this, wheel.visual.pivot.position.clone(), 1);
  }

  /** Knocks a wheel's hubcap off; it leaves spinning with the wheel, so it rolls away on its rim. */
  private popHubcap(wheel: Wheel): void {
    const hubcap = wheel.visual.hubcap;
    if (hubcap.parent !== wheel.visual.spin) return;
    this.snapRootToPhysics();
    this.scene.attach(hubcap);
    const vel = this.pointVelocity(hubcap.position);
    // Flung out along the axle and up, clear of the wheel arch, so it's seen leaving.
    const axle = new THREE.Vector3(Math.sign(wheel.anchor.x), 0, 0).applyQuaternion(this.currQuat);
    vel.addScaledVector(axle, 3.5).add(_tmp.set(0, 1.5, 0));
    // The wheel rolls about its own axis; the visual spins as rotation.x −= spinSpeed·dt.
    const spin = new THREE.Vector3(1, 0, 0).applyQuaternion(this.currQuat).multiplyScalar(-wheel.spinSpeed);
    const r = this.cfg.wheels.radius * 0.62;
    const collider = RAPIER.ColliderDesc.cylinder(0.015, r)
      .setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2))
      .setDensity(400)
      .setFriction(0.6);
    this.debris.spawn(hubcap, [collider], vel, spin, 'offACar');
    this.events?.clank(this, hubcap.position.clone(), 0.25);
  }

  /** Swaps a pane's material for a crack pattern centred on the car-local hit point. */
  private crack(piece: CarPiece, local: THREE.Vector3): void {
    const pane = piece.glass!;
    // Geometry is centred on the piece's rest bounds, so this gives the hit in pane space.
    const p = local.clone().sub(piece.bounds.getCenter(_tmp));
    const uv = new THREE.Vector2(
      THREE.MathUtils.clamp((p.dot(pane.u) - pane.min.x) / pane.size.x, 0.05, 0.95),
      THREE.MathUtils.clamp((p.dot(pane.v) - pane.min.y) / pane.size.y, 0.05, 0.95),
    );
    pane.cracked = crackedGlass(crackTexture(uv, GLASS_TINT, GLASS_OPACITY), this.model.wipers.wiped, piece.name);
    piece.mesh.material = pane.cracked;
    this.events?.glass(this, piece.mesh.getWorldPosition(new THREE.Vector3()), false);
  }

  /** Removes a pane and bursts it into shards sampled across its surface. */
  private shatter(piece: CarPiece): void {
    piece.state = 'gone';
    const mesh = piece.mesh;
    mesh.updateWorldMatrix(true, false);
    const pos = mesh.geometry.getAttribute('position');
    const size = piece.bounds.getSize(_tmp);
    const area = Math.max(size.x * size.y, size.y * size.z, size.x * size.z);
    const count = THREE.MathUtils.clamp(Math.round(area * 60), 16, 80);
    const points: THREE.Vector3[] = [];
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const t = Math.floor(Math.random() * (pos.count / 3)) * 3;
      a.fromBufferAttribute(pos, t);
      b.fromBufferAttribute(pos, t + 1);
      c.fromBufferAttribute(pos, t + 2);
      let r1 = Math.random();
      let r2 = Math.random();
      if (r1 + r2 > 1) [r1, r2] = [1 - r1, 1 - r2];
      points.push(a.clone().addScaledVector(b.sub(a), r1).addScaledVector(c.sub(a), r2).applyMatrix4(mesh.matrixWorld));
    }
    // Thrown away from the body: from the car's centre out through the pane, tipped upward.
    const at = mesh.getWorldPosition(new THREE.Vector3());
    const outward = at.clone().sub(this.position).setY(0).normalize();
    outward.y = 0.6;
    this.debris.shatter(points, this.velocity, outward.normalize());
    this.events?.glass(this, at, true);
    mesh.removeFromParent();
    mesh.geometry.dispose();
    this.disposeCrack(piece);
  }

  private disposeCrack(piece: CarPiece): void {
    const cracked = piece.glass?.cracked as THREE.MeshStandardMaterial | null | undefined;
    if (!cracked) return;
    cracked.map?.dispose();
    cracked.dispose();
    piece.glass!.cracked = null;
  }

  private piece(name: string): CarPiece {
    const piece = this.model.pieces.find((p) => p.name === name);
    if (!piece) throw new Error(`No car piece named "${name}"`);
    return piece;
  }

  /** A panel past its hp: hangs on its hinge if it has one, otherwise falls off entirely. */
  private breakLoose(piece: CarPiece, impact: THREE.Vector3): void {
    this.snapRootToPhysics();
    const boxes = looseBoxes(piece);
    if (piece.hinge) {
      this.panels.hinge(piece, piece.hinge, impact, (p) => this.pointVelocity(p), boxes);
      this.justLoose.set(piece, CRUSH_AFTER_HINGE);
      this.events?.clank(this, piece.mesh.position.clone(), 0.5);
      return;
    }
    piece.state = 'gone';
    this.scene.attach(piece.mesh);
    this.debris.adopt(piece.mesh, createPanelBody(this.world, piece.mesh, piece.mass, this.pointVelocity(piece.mesh.position), boxes), true);
    if (piece.mass < 10) this.events?.clank(this, piece.mesh.position.clone(), 0.2);
  }

  /** Moves a part from the car into the world as a tumbling debris body. */
  private release(object: THREE.Object3D, colliders: RAPIER.ColliderDesc[]): void {
    this.snapRootToPhysics();
    this.scene.attach(object);
    const vel = this.pointVelocity(object.position);
    // A little outward kick so parts visibly fly off.
    _arm.subVectors(object.position, this.currPos).setY(0).normalize().multiplyScalar(1.5 + Math.random() * 1.5);
    vel.add(_arm).add(_tmp.set(0, 1.5 + Math.random() * 2, 0));
    const spin = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(8);
    this.debris.spawn(object, colliders, vel, spin, 'offACar');
  }

  /** Velocity of the car body at a world-space point. */
  private pointVelocity(world: THREE.Vector3): THREE.Vector3 {
    const lin = this.body.linvel();
    const ang = this.body.angvel();
    const com = this.body.worldCom();
    _arm.set(world.x - com.x, world.y - com.y, world.z - com.z);
    return new THREE.Vector3(ang.x, ang.y, ang.z).cross(_arm).add(_tmp.set(lin.x, lin.y, lin.z));
  }

  /** Puts the visual root at the physics pose, so parts leave the car from where they really are. */
  private snapRootToPhysics(): void {
    this.model.root.position.copy(this.currPos);
    this.model.root.quaternion.copy(this.currQuat);
    this.model.root.updateMatrixWorld(true);
  }

  /** Which side the next dev blast goes off under: −1 left, 1 right (they take turns). */
  private blastSide = -1;

  /** Dev: the lights' damage a press at a time (see CarLights.devStep): smashed by chance, then popped out. */
  smashLights(): { smashed: number; popped: number } | null {
    this.snapRootToPhysics();
    return this.lights.devStep((world) => this.pointVelocity(world));
  }

  /**
   * Dev key F: a sudden blast under the car, as if from a small invisible charge (see BLAST), under
   * its left and right sides by turns. It pushes at one point, so it's thrown up and rolled over by
   * the blast itself, and spins a little differently every time; physics does the rest.
   */
  blast(): void {
    const B = BLAST;
    const side = this.blastSide;
    this.blastSide = -side;
    const q = this.currQuat;
    const com = this.body.worldCom();
    _right.set(1, 0, 0).applyQuaternion(q);
    _up.set(0, 1, 0).applyQuaternion(q);
    _fwd.set(0, 0, -1).applyQuaternion(q);
    // Under a sill, somewhere along the car.
    _pt.set(com.x, com.y, com.z)
      .addScaledVector(_right, side * B.side)
      .addScaledVector(_up, -B.low)
      .addScaledVector(_fwd, (Math.random() * 2 - 1) * B.along);
    // Straight up, slanting off toward the other side (level, however the car lies).
    _tmp.copy(_right).multiplyScalar(-side).setY(0);
    if (_tmp.lengthSq() > 1e-4) _tmp.normalize();
    _imp.set(0, 1, 0).addScaledVector(_tmp, B.slant).normalize();
    const strength = this.body.mass() * B.kick * (1 + (Math.random() * 2 - 1) * B.vary);
    this.body.applyImpulseAtPoint(_imp.multiplyScalar(strength), _pt, true);
  }

  /**
   * Puts the car back on its wheels, keeping its damage: where it is and as it's facing, or at
   * `to` with heading `to.yaw` (0 = downhill): on the ground there, or on the bridge at height `to.y`.
   */
  resetUpright(field: TerrainField, to?: { x: number; y?: number; z: number; yaw: number }): void {
    const t = to ? { x: to.x, y: to.y ?? -Infinity, z: to.z } : this.body.translation();
    _fwd.set(0, 0, -1).applyQuaternion(this.currQuat).setY(0);
    const yaw = to ? to.yaw : _fwd.lengthSq() > 1e-4 ? Math.atan2(-_fwd.x, -_fwd.z) : 0;
    _q.setFromAxisAngle(UP, yaw);
    // Clear the highest ground under the footprint, so steep slopes don't trap the body.
    let ground = field.heightUnder(t);
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      _tmp.set(x * this.hullHalf.x, 0, z * this.hullHalf.z).applyQuaternion(_q);
      ground = Math.max(ground, field.heightUnder({ x: t.x + _tmp.x, y: t.y, z: t.z + _tmp.z }));
    }
    this.place(_p.set(t.x, ground + 1.5, t.z), _q);
  }

  /**
   * Works out now what the first crash of a car of this model would otherwise stop to: where dust
   * and snow reach its body (see warmCover) and the body round each lamp's socket (see
   * CarLights.warmSockets). Once per model; call at load.
   */
  warmCrash(): void {
    warmCover(this.model.pieces);
    this.lights.warmSockets();
  }

  /**
   * Dev key Shift+F: lifts the car, keeping its damage, until its nose is `height` m above the
   * ground, tipped `pitch` (rad) nose down, and lets it fall from rest (see NOSE_DROP).
   */
  dropOnNose(field: TerrainField, height: number, pitch: number): void {
    const t = this.body.translation();
    _fwd.set(0, 0, -1).applyQuaternion(this.currQuat).setY(0);
    const yaw = _fwd.lengthSq() > 1e-4 ? Math.atan2(-_fwd.x, -_fwd.z) : 0;
    _q.setFromAxisAngle(UP, yaw).multiply(_qInv.setFromAxisAngle(_tmp.set(1, 0, 0), -pitch));
    // The nose is about the hull's half length below the middle.
    const middle = field.height(t.x, t.z) + height + this.hullHalf.z * Math.sin(pitch);
    this.place(_p.set(t.x, middle, t.z), _q);
  }

  /**
   * Dev key 6: kicks the car straight up at `speed` m/s more, its spin untouched, so it flies up
   * as it goes and lands hard ahead; again in the air, higher still (see LAUNCH_UP).
   */
  launchUp(speed: number): void {
    this.body.applyImpulse({ x: 0, y: this.body.mass() * speed, z: 0 }, true);
  }

  /** Puts the body at `position` facing `quaternion`, at rest, carrying hanging panels and lights along. */
  private place(position: THREE.Vector3, quaternion: THREE.Quaternion): void {
    const before = new THREE.Matrix4().compose(this.currPos, this.currQuat, _tmp.set(1, 1, 1));
    this.body.setTranslation(position, true);
    this.body.setRotation(quaternion, true);
    this.panels.teleport(before, new THREE.Matrix4().compose(position, quaternion, _tmp.set(1, 1, 1)));
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    for (const w of this.wheels) {
      w.compression = 0;
      w.grounded = false;
    }
    this.sink = this.prevSink = 0;
    this.placeHull();
    this.captureTransform();
    this.prevPos.copy(this.currPos);
    this.prevQuat.copy(this.currQuat);
    this.lights.teleport();
    this.felt.reset();
    this.freshener?.reset();
    this.model.bottleFluid.reset();
    this.afterfire.reset();
  }

  /** Hangs an air freshener from the rear-view mirror (the player's car has one), swinging as the car goes. */
  hangFreshener(): void {
    if (this.freshener) return;
    const hang = rearViewHang(this.cfg.blueprint);
    const { pivot, length } = buildFreshener(hang.at, hang.clear);
    this.model.root.add(pivot);
    this.freshener = new FreshenerSwing(pivot, length);
    const roof = this.piece('roof');
    const corners: number[] = [];
    for (let i = 0; i < roof.original.length / 3; i++) {
      if (hang.housing.containsPoint(_tmp.fromArray(roof.original, i * 3).add(roof.origin))) corners.push(i);
    }
    this.freshenerHook = { pivot, rest: hang.at, roof, corners };
    this.moveFreshenerHook();
  }

  /** Puts the freshener's hanging point where the mirror now is: moved as far as its housing's corners are, by crush and dents. */
  private moveFreshenerHook(): void {
    if (!this.freshenerHook) return;
    const { pivot, rest, roof, corners } = this.freshenerHook;
    const now = roof.mesh.geometry.getAttribute('position').array;
    pivot.position.set(0, 0, 0);
    for (const i of corners) pivot.position.add(_tmp.fromArray(now, i * 3)).sub(_tmp.fromArray(roof.original, i * 3));
    pivot.position.divideScalar(corners.length).add(rest);
  }

  /**
   * Where the headlights shine from (world: between the lamps that shine, moved `lift` m up and
   * `back` m back) and a point `ahead` m on along the car's forward from the lamps, `drop` m lower,
   * that they aim at; false (and both unset) when none shines. After syncVisual, which sets which do.
   */
  headlightAim(from: THREE.Vector3, to: THREE.Vector3, ahead: number, drop: number, lift: number, back: number): boolean {
    let lit = 0;
    from.set(0, 0, 0);
    for (const { glow, brake } of this.model.lampGlows) {
      if (brake || !glow.visible) continue;
      from.add(glow.position);
      lit++;
    }
    if (lit === 0) return false;
    from.divideScalar(lit);
    const root = this.model.root;
    to.set(from.x, from.y - drop, from.z - ahead).applyQuaternion(root.quaternion).add(root.position);
    from.y += lift;
    from.z += back;
    from.applyQuaternion(root.quaternion).add(root.position);
    return true;
  }

  /** Where its shining headlamps are, on average (world), into `out`; false with none shining. */
  headlampsAt(out: THREE.Vector3): boolean {
    let lit = 0;
    out.set(0, 0, 0);
    for (const { glow, brake } of this.model.lampGlows) {
      if (brake || !glow.visible) continue;
      out.add(glow.position);
      lit++;
    }
    if (lit === 0) return false;
    out.divideScalar(lit).applyMatrix4(this.model.root.matrixWorld);
    return true;
  }

  /** Whether the line from `from` to `to` (world) passes through its body (the box round it as drawn). */
  blocks(from: THREE.Vector3, to: THREE.Vector3): boolean {
    _inv.copy(this.model.root.matrixWorld).invert();
    _a.copy(from).applyMatrix4(_inv).sub(this.drawnCenter);
    _b.copy(to).applyMatrix4(_inv).sub(this.drawnCenter).sub(_a);
    // The segment a + t·b, t in 0..1, against the box ±drawnHalf, axis by axis (slabs).
    let t0 = 0;
    let t1 = 1;
    for (const k of ['x', 'y', 'z'] as const) {
      const h = this.drawnHalf[k];
      if (Math.abs(_b[k]) < 1e-9) {
        if (Math.abs(_a[k]) > h) return false;
        continue;
      }
      let near = (-h - _a[k]) / _b[k];
      let far = (h - _a[k]) / _b[k];
      if (near > far) [near, far] = [far, near];
      t0 = Math.max(t0, near);
      t1 = Math.min(t1, far);
      if (t0 > t1) return false;
    }
    return true;
  }

  /**
   * The headlight beams that shine (see addHeadBeams), as `out`'s first entries (world: where each
   * starts and the way it points); returns how many. After syncVisual, which sets which shine.
   */
  shiningBeams(out: { from: THREE.Vector3; dir: THREE.Vector3 }[]): number {
    let n = 0;
    for (const beam of this.headBeams) {
      if (!beam.parent?.visible || n >= out.length) continue;
      beam.getWorldPosition(out[n].from);
      out[n].dir.copy(HEAD_BEAM_DIR).applyQuaternion(this.model.root.quaternion);
      n++;
    }
    return n;
  }

  /** Interpolates the visual between the last two physics states. */
  syncVisual(alpha: number, frameDt: number): void {
    this.drawnAlpha = alpha;
    const tail = this.braking ? BRAKE_LIGHT.on : BRAKE_LIGHT.off;
    this.model.brakeLight.emissive.copy(tail.colour);
    this.model.brakeLight.emissiveIntensity = tail.intensity;
    this.lights.lightBulbs('tail', this.braking ? 'bright' : 'dim', tail.intensity, tail.colour);
    this.model.headLight.emissiveIntensity = this.headlightsOn ? HEADLIGHT_ON : 0;
    const signal = this.model.signalLight;
    signal.emissiveIntensity = this.headlightsOn ? SIGNAL_ON : 0;
    this.lights.lightBulbs('marker', this.headlightsOn ? 'dim' : 'off', signal.emissiveIntensity, signal.emissive);
    for (const { glow, lens, lamp, brake, opacity } of this.model.lampGlows) {
      // A smashed taillight still glows while its bulbs work.
      const shining = (lens.material === lamp && this.lights.inSocket(lens)) || (brake && this.lights.litBroken(lens));
      glow.visible = shining && (brake || this.headlightsOn);
      if (brake) glow.material.opacity = opacity * tail.glow;
    }
    const root = this.model.root;
    root.position.lerpVectors(this.prevPos, this.currPos, alpha);
    root.quaternion.slerpQuaternions(this.prevQuat, this.currQuat, alpha);
    // Sunk into sand, along the car's up (drawn only: the physics rides on top).
    // Hanging panels are drawn sunk with it, or an open bonnet floats above the bay.
    const sink = THREE.MathUtils.lerp(this.prevSink, this.sink, alpha);
    _sinkDir.set(0, 1, 0).applyQuaternion(root.quaternion).multiplyScalar(-sink);
    root.position.add(_sinkDir);
    // Springs and steering are drawn between steps too, as the body is: in slow motion a step
    // lasts several frames, and drawing the latest step's would jerk from one to the next.
    const steer = THREE.MathUtils.lerp(this.prevSteer, this.steer, alpha);
    for (const w of this.wheels) {
      if (!w.attached) continue;
      w.visual.pivot.position.y = w.anchor.y - THREE.MathUtils.lerp(w.prevSuspLen, w.suspLen, alpha);
      w.visual.pivot.rotation.y = w.front ? steer : 0;
      w.visual.spin.rotation.x -= w.spinSpeed * frameDt;
      w.visual.well.follow(w.visual.pivot, w.visual.spin);
    }
    // A lost wheel's last spring length stands in for its hub, so the axle and arms stay put.
    this.model.linkage.update(this.wheels.map((w) => w.anchor.y - THREE.MathUtils.lerp(w.prevSuspLen, w.suspLen, alpha)));
    this.panels.sync(alpha, root, frameDt);
    const hood = this.piece('hood');
    this.model.hoodHinges.update(frameDt, hood.state, this.panels.drawnAngle(hood));
    const v = this.body.linvel();
    this.felt.update(frameDt, _carVelocity.set(v.x, v.y, v.z), root.quaternion);
    this.freshener?.update(frameDt, this.felt.pull);
    this.model.bottleFluid.update(frameDt, this.felt.pull);
    this.turnEngine(frameDt);
    this.afterfire.update(frameDt, Math.abs(this.forwardSpeed), this.lastInput.throttle, this.groundedWheels === 0, this.engineAlive, this.freeRpm);
    this.leak(frameDt);
    this.lights.update(frameDt);
    this.emitEngineSmoke(frameDt);
  }

  /** The engine's revs while it's out of gear (see neutral), else null. */
  get freeRpm(): number | null {
    return this.neutral ? this.drivetrain.rpm : null;
  }

  /** The pedal that revs the engine (0..1): the brake drives the car backwards, unless it only holds it or it's out of gear. */
  get drivingPedal(): number {
    const { throttle, brake, holdStill } = this.lastInput;
    return Math.max(throttle, this.forwardSpeed < 1 && !holdStill && !this.neutral ? brake : 0);
  }

  private turnEngine(dt: number): void {
    let spin = 0;
    for (const tyre of this.tyres) if (tyre.attached && tyre.grounded && tyre.driven) spin = Math.max(spin, tyre.spin);
    const held = this.engineHeld;
    const throttle = held?.throttle ?? this.drivingPedal;
    this.drivetrain.update(dt, {
      speed: this.forwardSpeed,
      spin,
      throttle,
      grounded: this.groundedWheels > 0,
      neutral: held?.neutral || this.neutral,
      reverse: this.drivingPedal > this.lastInput.throttle || (held?.throttle != null && this.forwardSpeed < -0.5),
      alive: this.engineAlive,
    });
    this.model.engineMotion.update(dt, held?.rpm ?? this.drivetrain.rpm, this.drivetrain.twist, throttle, this.piece('hood').state === 'closed');
  }

  /** How far `eye` is from the edge of this car's nearest smoke puff (m), or null with none (see Smoke.nearest). */
  smokeFrom(eye: THREE.Vector3): number | null {
    return this.smoke.nearest(eye);
  }

  /** Thins its engine smoke for this frame (see Smoke.thin). */
  thinSmoke(share: (x: number, y: number, z: number, radius: number) => number): void {
    this.smoke.thin(share);
  }

  /** Steam once the car is badly hurt, thick dark smoke once the engine has died. */
  private emitEngineSmoke(dt: number): void {
    const d = this.cfg.damage;
    if (this.integrity < d.steamBelow) {
      const at = this.model.root.localToWorld(_pt.copy(this.engineVent));
      const velocity = this.velocity;
      if (this.engineAlive) {
        const rate = 6 + ((d.steamBelow - this.integrity) / d.steamBelow) * 18;
        this.smoke.emit(dt, rate, at, velocity, '#eef1f5', 0.7);
      } else {
        this.smoke.emit(dt, 16, at, velocity, '#3b3b3e', 1.1);
      }
    }
    const { position, quaternion } = this.model.root;
    this.smoke.update(dt, { position, quaternion, top: this.bodyTop });
  }

  /** Dev: opens a leak at full rate, its tank filled up, or closes it again (the car's own damage may still leak); returns whether it's open. */
  toggleLeak(kind: FluidKind): boolean {
    this.opened[kind] = !this.opened[kind];
    if (this.opened[kind]) {
      if (kind === 'coolant') this.coolantLeft = this.cfg.damage.coolantCapacity;
      else this.oilLeft = this.cfg.damage.oilCapacity;
    }
    return this.opened[kind];
  }

  /** Whether its hood is shut, hanging open on its hinge, or gone. */
  get hood(): CarPiece['state'] {
    return this.piece('hood').state;
  }

  /** Opens the hood and props it up, or shuts it again (also halfway); does nothing if there's none. */
  toggleHood(): void {
    const hood = this.piece('hood');
    if (hood.state === 'gone') return;
    if (hood.state === 'hinged' && !this.panels.closing(hood)) {
      this.panels.close(hood, this.model.root);
      return;
    }
    if (hood.state === 'closed') {
      this.unlatchHood(hood);
      this.events?.hood?.(this, 'unlatched');
    }
    this.panels.open(hood, HOOD_PROPPED);
  }

  /** Dev: takes the hood off and throws it to the car's right, clear of the engine. */
  detachHood(): void {
    const hood = this.piece('hood');
    if (hood.state === 'gone') return;
    if (hood.state === 'closed') this.unlatchHood(hood);
    this.panels.takeOff(hood, new THREE.Vector3(4, 4, 0).applyQuaternion(this.currQuat));
  }

  private unlatchHood(hood: CarPiece): void {
    this.snapRootToPhysics();
    this.panels.hinge(hood, hood.hinge!, hood.origin, (p) => this.pointVelocity(p), looseBoxes(hood));
  }

  /**
   * Coolant (green, from the radiator) and oil (dark, from the sump) leak independently, each
   * from its own damage, as trails of drops spaced by distance until its tank runs dry. A dead
   * car that has stopped bleeds its remaining oil into a spreading puddle.
   */
  private leak(dt: number): void {
    if (dt <= 0) return;
    const d = this.cfg.damage;
    // Each measure runs 0..1; the first leakTolerance of it is shrugged off.
    const leaking = (x: number) => THREE.MathUtils.clamp((x - d.leakTolerance) / (1 - d.leakTolerance), 0, 1);
    const coolant = this.opened.coolant ? 1 : leaking(Math.max(this.radiatorDamage / d.radiatorHp, this.crush.depth('front') / d.coolantCrushFull));
    const oil = this.opened.oil ? 1 : Math.max(leaking(this.sumpDamage / d.sumpHp), (d.oilWreckBelow - this.integrity) / d.oilWreckBelow);
    if (coolant <= 0 && oil <= 0) return;
    const velocity = this.velocity.setY(0);
    const speed = velocity.length();
    if (coolant > 0 && this.coolantLeft > 0) this.coolantLeft -= this.drip('coolant', coolant, this.radiatorDrip, dt, speed, velocity);
    if (oil > 0 && this.oilLeft > 0) this.oilLeft -= this.drip('oil', oil, this.sumpDrip, dt, speed, velocity);

    // Dead and standing still: the sump empties into a spreading puddle.
    if (!this.engineAlive && speed < 0.4 && this.groundedWheels > 0 && this.oilLeft > 0) {
      const at = this.model.root.localToWorld(_pt.copy(this.sumpDrip));
      // A new puddle once the car has shifted off the old one (compared on the ground plane).
      if (!this.puddle || Math.hypot(this.puddle.position.x - at.x, this.puddle.position.z - at.z) > 0.8) {
        this.puddle = this.debris.fluids.drip(at.x, at.z, 'oil', 0.3, undefined, 1, 0.5);
      }
      this.puddle.size = Math.min(d.puddleMax, this.puddle.size + d.puddleGrowth * dt);
      this.oilLeft -= d.puddleDrain * dt;
      this.puddleDrip -= dt;
      if (this.puddleDrip <= 0 && this.upright() >= d.dropsUpright) {
        this.puddleDrip = d.puddleDrip * (0.6 + Math.random() * 0.8);
        this.debris.fluids.hangDrop(this.model.root, this.crush.displace(_tmp.copy(this.sumpDrip)), 'oil', 0.15 + Math.random() * 0.1, 0, false);
      }
    } else {
      this.puddle = null;
    }
  }

  /** How far the car's up axis points up: 1 upright, 0 on its side, −1 on its roof. */
  private upright(): number {
    return _up.copy(UP).applyQuaternion(this.model.root.quaternion).y;
  }

  /** One leak's drops for this frame, at `rate` (0..1) from car-local `source`; returns litres lost. */
  private drip(kind: 'coolant' | 'oil', rate: number, source: THREE.Vector3, dt: number, speed: number, velocity: THREE.Vector3): number {
    const d = this.cfg.damage;
    const field = this.debris.field;
    let lost = 0;
    this.leakDistance[kind] += (speed + d.leakIdle) * dt;
    const spacing = THREE.MathUtils.lerp(d.leakSpacingMax, d.leakSpacingMin, rate);
    const spot = (this.leakSpot[kind] ??= source.clone().add(_pt.set((Math.random() - 0.5) * 0.3, 0, (Math.random() - 0.5) * 0.3)));
    while (this.leakDistance[kind] >= spacing) {
      this.leakDistance[kind] -= spacing;
      const size = (0.08 + Math.random() * 0.14) * (0.6 + rate);
      lost += d.dropVolume * (size / 0.15) ** 2;
      // Where the radiator or sump is now, after any crush.
      const from = this.crush.displace(_tmp.copy(spot));
      // Slow and upright, it's seen forming under the car and falling, landing where it falls.
      if (speed < d.dropsSeenBelow && this.upright() >= d.dropsUpright) {
        this.debris.fluids.hangDrop(this.model.root, from, kind, size, speed);
        continue;
      }
      const at = this.model.root.localToWorld(from);
      // Only on the ground: drops shaken off mid-air would land somewhere unpredictable.
      if (at.y - field.heightUnder(at) > 1) continue;
      this.debris.fluids.drip(at.x, at.z, kind, size, velocity, 1 + Math.min(speed, 30) * 0.08);
    }
    return lost;
  }

  /**
   * Up on the wheels of one side: the side still on the ground (1 right, −1 left), or 0 when both
   * sides are on it, or neither (or one side has lost all its wheels, so it can't be up on the other).
   */
  get onOneSide(): -1 | 0 | 1 {
    let left = false;
    let right = false;
    let leftWheels = false;
    let rightWheels = false;
    for (const w of this.wheels) {
      if (!w.attached) continue;
      const isRight = w.anchor.x > 0;
      if (isRight) rightWheels = true;
      else leftWheels = true;
      if (!w.grounded) continue;
      if (isRight) right = true;
      else left = true;
    }
    if (!leftWheels || !rightWheels || left === right) return 0;
    return right ? 1 : -1;
  }

  /** True while the body itself drags along something (for scrape sounds and sparks). */
  get scraping(): boolean {
    return this.bodyTouching;
  }

  /** What the ground under the grounded tyres is made of (stone 1 on near-vertical rock), for their sound. */
  readonly tyreGround: GroundMix = { snow: 1, grass: 0, gravel: 0, sand: 0, stone: 0 };

  /** How well the tyres grip on the ground under them, as a multiple of the car's grip on snow (see tire.surfaceGrip). */
  get grip(): number {
    return this.surfaceGrip();
  }

  /** How well the tyres grip on the ground under them, as a multiple of the car's grip (see tire.surfaceGrip). */
  private surfaceGrip(): number {
    const g = this.tyreGround;
    const s = this.cfg.tire.surfaceGrip;
    // Hard ground sets stone to 1 on top of its cover, so the mix can add up to more than 1.
    const total = g.snow + g.grass + g.gravel + g.sand + g.stone;
    if (total <= 0) return s.snow;
    // Loose sand grips less than wind-packed (see tire.sand).
    const sand = s.sand * (1 + (this.cfg.tire.sand.softGrip - 1) * this.sandSoft);
    return (g.snow * s.snow * this.snowGrip + g.grass * s.grass + g.gravel * s.gravel + g.sand * sand + g.stone * s.stone) / total;
  }

  private sampleTyreGround(): void {
    _tyreMid.set(0, 0, 0);
    let n = 0;
    for (const w of this.wheels) {
      if (!w.attached || !w.grounded) continue;
      _tyreMid.add(w.contact);
      n++;
    }
    _tyreMid.divideScalar(n);
    const field = this.debris.field;
    Object.assign(this.tyreGround, field.mixUnder(_tyreMid));
    if (field.hardUnder(_tyreMid)) this.tyreGround.stone = 1;
    this.sandSoft = this.tyreGround.sand > 0 ? field.sandSoftness(_tyreMid.x, _tyreMid.z) : 0;
    const pack = this.tyreGround.snow > 0 ? field.snowPack(_tyreMid.x, _tyreMid.z) : null;
    const W = this.cfg.tire.snow;
    this.snowSinkDepth = pack ? Math.min(W.sink, pack.depth * W.pack) * pack.softness : 0;
    this.snowGrip = 1;
    if (pack) {
      this.snowGrip = 0;
      for (const kind of SNOW_KINDS) this.snowGrip += pack[kind] * W.grip[kind];
    }
  }

  /** How loose the sand under the tyres is (0 firm, wind-packed .. 1 loose; see tire.sand), sampled with tyreGround. */
  sandSoft = 0;
  /** How deep the tyres sink into the snow under them (m, see tire.snow), sampled with tyreGround; 0 off snow. */
  private snowSinkDepth = 0;
  /** How the kind of snow under the tyres changes their grip on it (see tire.snow.grip), sampled with tyreGround. */
  private snowGrip = 1;

  /** World-space point and surface of the body's fastest-sliding contact, while scraping. */
  readonly scrapePoint = new THREE.Vector3();
  scrapeSurface: ContactSurface = 'ground';
  /** How fast that contact slides (m/s), relative to what it touches. */
  scrapeSpeed = 0;
  /** What the ground is made of there, when scraping the ground (stone 1 on near-vertical rock). */
  readonly scrapeGround: GroundMix = { snow: 0, grass: 0, gravel: 0, sand: 0, stone: 0 };
  /** How loose the sand is there, 0 firm .. 1 loose (see TerrainField.sandSoftness). */
  scrapeSoftness = 0;

  private readonly grindPool: Grind[] = Array.from({ length: MAX_GRINDS }, () => ({
    at: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    slide: new THREE.Vector3(),
    surface: 'ground' as ContactSurface,
  }));
  private grindCount = 0;

  private readonly hitPointPool = Array.from({ length: MAX_HIT_POINTS }, () => new THREE.Vector3());
  private hitPointCount = 0;

  /**
   * Where the body touches what it hit (world space), for the hit being reported to `events.impact`
   * right now (its `at` is their middle). Shared objects, overwritten by the next hit.
   */
  get hitPoints(): readonly THREE.Vector3[] {
    return this.hitPointPool.slice(0, this.hitPointCount);
  }

  /**
   * Where the body slid along something hard in the last physics step (rock faces, stony ground,
   * boulders, trees, other cars; not snow, grass or gravel), faster than the paint's scratchFrom.
   * Shared objects, overwritten every step.
   */
  get grinds(): readonly Grind[] {
    return this.grindPool.slice(0, this.grindCount);
  }

  /** Where each of the body's boxes touched the ground in the last physics step (see GroundTouch); shared, overwritten every step. */
  get groundTouches(): readonly GroundTouch[] {
    return this.groundTouchList;
  }

  /**
   * The belly drawn down in the sand or snow the car has sunk into counts as touching the ground
   * (there's no contact to the physics: see groundCollider), so it ploughs its way like any part
   * of the body dragging: the underside's four corners, while it's more than BELLY_IN m in.
   */
  private ploughBelly(): void {
    if (this.groundedWheels === 0 || this.bellyIn < BELLY_IN) return;
    const { center, half } = this.lowerHull;
    const touch = this.bellyTouch;
    for (let i = 0; i < 4; i++) {
      _corner.set(i % 2 ? half.x : -half.x, center.y - half.y - this.sink, center.z + (i < 2 ? half.z : -half.z));
      touch.points[i].copy(_corner).applyQuaternion(this.currQuat).add(this.currPos);
    }
    touch.count = 4;
  }

  /** How far the belly is drawn down in the sand or snow (m; negative: clear of it; 0 in the air), and its touch (see ploughBelly). */
  private bellyIn = 0;
  private readonly bellyTouch = { key: {}, points: Array.from({ length: 4 }, () => new THREE.Vector3()), count: 0 };

  private readonly groundTouchOf = new Map<number, GroundTouch & { points: THREE.Vector3[] }>();
  private readonly groundTouchList: (GroundTouch & { points: THREE.Vector3[] })[] = [];

  get tyres(): readonly TyreState[] {
    return this.wheels;
  }

  private localToWorld(local: THREE.Vector3): THREE.Vector3 {
    return local.clone().applyQuaternion(this.currQuat).add(this.currPos);
  }

  /** How far (m) the drawn car trails its physics body, between steps (see syncVisual), into `out`. */
  drawnLag(out: THREE.Vector3): THREE.Vector3 {
    return out.subVectors(this.prevPos, this.currPos).multiplyScalar(1 - this.drawnAlpha);
  }

  get position(): THREE.Vector3 {
    return this.model.root.position;
  }

  /**
   * Dev (see AiTrace.afterStep): the body as the last physics step left it: where it is, its level
   * velocity, how fast it turns, and what it touches, with which box and how deep.
   */
  stepSample(): StepSample {
    this.assertLive();
    const p = this.body.translation();
    const v = this.body.linvel();
    _fwd.set(0, 0, -1).applyQuaternion(this.currQuat);
    const touching: Touch[] = [];
    for (const own of this.colliders.values()) {
      const part = own === this.cabinCollider ? 'cabin' : own === this.groundCollider ? 'ground' : 'lower';
      this.world.contactPairsWith(own, (other) => {
        let deepest = Infinity;
        this.world.contactPair(own, other, (m) => {
          for (let k = 0; k < m.numContacts(); k++) deepest = Math.min(deepest, m.contactDist(k));
        });
        if (deepest <= CONTACT_TOUCH_DIST) touching.push({ surface: surfaceOf(other), part, depth: Math.max(0, -deepest) });
      });
    }
    return { x: p.x, z: p.z, vx: v.x, vz: v.z, fwd: v.x * _fwd.x + v.z * _fwd.z, yawRate: this.body.angvel().y, touching };
  }

  get velocity(): THREE.Vector3 {
    this.assertLive();
    const v = this.body.linvel();
    return new THREE.Vector3(v.x, v.y, v.z);
  }

  /**
   * Touching a removed body is a Rapier panic that poisons the whole physics world,
   * so a disposed car refuses physics access with a plain error instead.
   */
  private assertLive(): void {
    if (this.disposed) throw new Error('A removed car was used (its physics body is gone)');
  }

  private disposed = false;

  dispose(): void {
    this.disposed = true;
    this.panels.dispose();
    this.lights.dispose();
    this.smoke.dispose();
    this.afterfire.dispose();
    for (const piece of this.model.pieces) this.disposeCrack(piece);
    for (const handle of this.colliders.keys()) hullRoles.delete(handle);
    this.world.removeRigidBody(this.body);
    this.scene.remove(this.model.root);
    // Detached parts now belong to Debris; only dispose what is still on the car.
    this.model.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.model.brakeLight.dispose();
    this.model.headLight.dispose();
    for (const beam of this.headBeams) (beam.material as THREE.Material).dispose();
    this.glareMaterial.dispose();
    this.model.engineMotion.dispose();
    this.model.bottleFluid.dispose();
    for (const material of [...this.model.dustyFixtures.front, ...this.model.dustyFixtures.back, ...this.model.dustyUnder]) material.dispose();
    for (const material of new Set(this.model.lampGlows.map(({ glow }) => glow.material))) material.dispose();
    for (const material of this.model.lampInsides) material.dispose();
    this.model.number.map!.dispose();
    this.model.number.dispose();
    // Each wheel's own materials (see WheelVisual.dusty).
    for (const wheel of this.model.wheels) for (const material of [...wheel.dusty, wheel.well.shadow]) material.dispose();
  }

  private captureTransform(): void {
    this.prevPos.copy(this.currPos);
    this.prevQuat.copy(this.currQuat);
    const t = this.body.translation();
    const r = this.body.rotation();
    this.currPos.set(t.x, t.y, t.z);
    this.currQuat.set(r.x, r.y, r.z, r.w);
  }
}

/** A loose panel's collision boxes are strips about this wide (m) across its longer side, at most `max` of them. */
const LOOSE_STRIP = { width: 0.25, max: 8 };

/**
 * Collision boxes (piece-local) for a panel leaving the car: strips across its longer side (by
 * where each vertex sat before any crush, so a strip keeps the same part of the panel however it
 * is bent), each boxed round its vertices as they are now. They follow a bent panel's shape: a
 * bumper bent round a tree gets boxes along the U, not one box that either leaves the bent-back
 * ends out (they sink into the ground once it lies there) or fills the notch where the tree is
 * (shoved out, it would yank the car on the hinge).
 */
function looseBoxes(piece: CarPiece): THREE.Box3[] {
  const rest = piece.original;
  const now = piece.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  // The build-time bounds, piece-local like the rest positions.
  const bounds = piece.bounds.clone().translate(new THREE.Vector3().copy(piece.origin).negate());
  const size = bounds.getSize(new THREE.Vector3());
  // Along x (0) or z (2), whichever the panel is longer in.
  const axis = size.x >= size.z ? 0 : 2;
  const length = Math.max(axis === 0 ? size.x : size.z, 1e-3);
  const start = axis === 0 ? bounds.min.x : bounds.min.z;
  const count = THREE.MathUtils.clamp(Math.ceil(length / LOOSE_STRIP.width), 1, LOOSE_STRIP.max);
  const boxes = Array.from({ length: count }, () => new THREE.Box3());
  const vertex = new THREE.Vector3();
  for (let i = 0; i < now.count; i++) {
    const strip = THREE.MathUtils.clamp(Math.floor(((rest[i * 3 + axis] - start) / length) * count), 0, count - 1);
    boxes[strip].expandByPoint(vertex.fromBufferAttribute(now, i));
  }
  return boxes.filter((box) => !box.isEmpty());
}

/** Classifies what a contact touched: convex hulls are boulders, other moving bodies cars or debris, cylinders tree trunks. */
function surfaceOf(other: RAPIER.Collider): ContactSurface {
  // A body can say what it is (a broken cactus's pieces: see CactusBreaks).
  const own = (other.parent()?.userData as { surface?: ContactSurface } | undefined)?.surface;
  if (own) return own;
  const shape = other.shapeType();
  // Boulders, bedded or knocked loose, are the only convex hulls.
  if (shape === RAPIER.ShapeType.ConvexPolyhedron) return 'rock';
  if (other.parent()?.isDynamic()) return 'metal';
  return shape === RAPIER.ShapeType.Cylinder ? 'tree' : 'ground';
}
