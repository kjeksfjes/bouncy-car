import type { SnowKind } from '../world/biome';
import type { CarBlueprint } from './blueprint';
import type { CrushTuning } from './crush';
import type { LightTuning } from './lights';
import type { WearTuning } from './paintWear';

/**
 * Data-driven car definition. All values are gameplay tuning, not real-world
 * specs: the goal is a floaty, forgiving, Driver-style ride.
 * Units: metres, kilograms, newtons, seconds, radians. Car-local frame:
 * +X right, +Y up, −Z forward.
 */
export interface CarConfig {
  name: string;
  mass: number;
  /** Centre of mass in car-local space. Lower = more stable, less roll-over. */
  centerOfMass: [number, number, number];
  /** Principal angular inertia about X (pitch), Y (yaw), Z (roll). */
  inertia: [number, number, number];

  /** Body shape and part layout; colliders are derived from it. */
  blueprint: CarBlueprint;
  look: { paint: string };

  wheels: {
    radius: number;
    width: number;
    /** Half-track: wheel centre distance from the car's centre line. */
    halfTrack: number;
    frontZ: number;
    rearZ: number;
    /** Height of the suspension top mount. */
    mountY: number;
    drive: 'rear' | 'front' | 'all';
    /**
     * With all-wheel drive, the rear wheels' share of the engine's push, the rest going to the
     * front: over half, the rear breaks loose first on throttle (see tire.spinInertia).
     */
    rearShare: number;
    /**
     * Starting out, the rear's share is `rearShare` instead, and the engine pushes `push` × as
     * hard (a low gear), both blending over to the usual by `until` m/s: a launch spins the rear
     * wheels, as a rear-wheel-drive car's.
     */
    launch: { rearShare: number; push: number; until: number };
  };

  suspension: {
    restLength: number;
    stiffness: number;
    dampCompression: number;
    dampRebound: number;
    /** Fraction of rest length where the bump stop starts. */
    bumpStopAt: number;
    bumpStopStiffness: number;
  };

  tire: {
    /** Fraction of lateral slip velocity removed per step (before the friction limit). */
    gripFront: number;
    gripRear: number;
    /** Friction coefficient: max tyre force = mu × load. */
    mu: number;
    /**
     * A tyre locked by the handbrake slides with this share of mu: rubber's sliding friction lies a
     * little under its peak grip. Its friction works against the whole slip, along and across alike.
     */
    lockedSlide: number;
    /**
     * How hard a driven wheel is to spin up (kg·m²: the wheel and the drivetrain behind it, as felt
     * at the wheel). Push the tyre can't put down spins the wheel up past the ground, the lighter
     * the faster; spinning, the tyre slides (`lockedSlide` of its grip, along its slip), so it has
     * little grip left sideways: the car's end steps out. It grips again once the wheel has slowed
     * back to the ground's speed.
     */
    spinInertia: number;
    rollingResistance: number;
    /** 0 = tyre forces act at the CoM height (no roll), 1 = at the contact patch (full roll). */
    rollInfluence: number;
    /**
     * Grip on each ground, as a multiple of the grip and mu above (snow is 1); blended by what's
     * under the tyres (see Car.tyreGround).
     */
    surfaceGrip: { snow: number; grass: number; gravel: number; sand: number; stone: number };
    /**
     * Driving in sand (see Car.sandSoft: 0 firm, wind-packed .. 1 loose), on top of the sand's
     * `surfaceGrip` (its grip when firm):
     * - grip × `softGrip` in loose sand, the front tyres × `frontPlough` less again (they plough:
     *   the car runs wide);
     * - rolling resistance, as a share of the load, from `rolling[0]` on firm to `rolling[1]` on loose
     *   sand (the tyres sink and push sand ahead), on top of `rollingResistance`;
     * - a sliding tyre ploughs sand up against its side: a pull against the slide of `plough` × its
     *   load, growing from `ploughFrom[0]` to `ploughFrom[1]` m/s of slip, so a slide brakes itself;
     * - the springs rebound `rebound` × as damped in sand (it soaks up a landing: less bounce);
     * - the car is drawn sunk into it (m, along its up; the physics stays put): `sink[0]` on firm
     *   to `sink[1]` on loose sand, times the share of wheels on the ground; at speed it rides up,
     *   by `float` of that at `floatSpeed` m/s (it planes on top), and it settles in or rises out
     *   at `ease` (1/s).
     */
    sand: {
      softGrip: number;
      frontPlough: number;
      rolling: readonly [number, number];
      plough: number;
      ploughFrom: readonly [number, number];
      rebound: number;
      sink: readonly [number, number];
      float: number;
      floatSpeed: number;
      ease: number;
    };
    /**
     * Driving in snow (see TerrainField.snowPack: its depth and softness under the wheels):
     * - the car is drawn sunk into it (m, along its up; the physics stays put): the tyres pack the
     *   snow under them down to `pack` of its depth, sinking that far at most `sink` m, times its
     *   softness (deep powder all the way, ice not at all), times the share of wheels on the
     *   ground and the ground's snow; at speed it rides up by `float` of that at `floatSpeed` m/s,
     *   settling in or rising out at `ease` (1/s);
     * - rolling resistance, as a share of the load, grows by `rolling` per m it's sunk in (the
     *   tyres push the snow ahead), on top of `rollingResistance`;
     * - grip on snow (its `surfaceGrip`) × `grip` by the kind of snow under the tyres (see
     *   SnowPack), each kind weighed by its share: ice slippery, packed snow as it was;
     * - in deep snow (how deep the car sinks, as a share of `sink`): the front tyres plough
     *   (`frontPlough` less grip: the car runs wide), a sliding tyre ploughs snow up against its
     *   side as in sand (`plough`, see tire.sand), and the snow soaks up bumps: the springs take
     *   them `compression` × as damped (less of a bump's kick reaches the body) and come back
     *   up `rebound` × as damped (less bounce);
     * - any snow soaks up some of it already, by the ground's snow share: `ground.compression` and
     *   `ground.rebound`, the deep snow's on top.
     */
    snow: {
      pack: number;
      sink: number;
      float: number;
      floatSpeed: number;
      ease: number;
      rolling: number;
      grip: Record<SnowKind, number>;
      frontPlough: number;
      plough: number;
      compression: number;
      rebound: number;
      ground: { compression: number; rebound: number };
    };
  };

  engine: {
    force: number;
    maxSpeed: number;
    reverseForce: number;
    reverseMaxSpeed: number;
    brakeForce: number;
  };

  steering: {
    maxAngle: number;
    /** Steering angle left at `fullSpeed`. */
    minAngle: number;
    fullSpeed: number;
    rate: number;
  };

  air: {
    /**
     * 'auto': levelling is always on and S lifts the nose.
     * 'hold': free physics in the air; holding S engages the levelling.
     */
    leveling: 'auto' | 'hold';
    /** Nose-up torque from S (only in 'auto' mode). */
    pitchTorque: number;
    rollTorque: number;
    angularDamping: number;
    /** Auto-levelling in the air: spring (1/s²) and damping (1/s) toward the flight path. */
    levelPitch: number;
    levelPitchDamping: number;
    levelRoll: number;
    levelRollDamping: number;
  };
  aeroDrag: number;

  /** Crumple zones: see CrushTuning; light fixtures: see LightTuning; paint chips and scratches: see WearTuning. */
  damage: CrushTuning & LightTuning & WearTuning & {
    /** Impact Δv (m/s, per physics step) the car shrugs off without a scratch. */
    toughness: number;
    /** The same for hits from above on the cabin (landing on the roof), which is much weaker. */
    roofToughness: number;
    /** Dent depth per m/s of Δv over toughness. */
    dentPerDv: number;
    maxDent: number;
    dentRadius: number;
    /** Hit points removed from a nearby part per m/s of Δv over toughness. */
    partDamagePerDv: number;
    partHp: number;
    /** Trim (grille, mirrors) knocked clean off: hit points. */
    trimHp: number;
    wheelHp: number;
    /** Wheel damage (hits near the wheel, bottoming out) that pops its hubcap off. */
    hubcapHp: number;
    /** Wheel damage from slamming into the bump stop faster than this (m/s). */
    bottomOutSpeed: number;
    /** Wheel hit points removed per m/s of bump-stop speed over `bottomOutSpeed`. */
    bottomOutDamagePerDv: number;
    /**
     * Landing level, the four wheels share the blow: bottoming out costs only `share` of it with the
     * car tilted up to `from` rad off the ground under the wheel, rising to all of it at `to` rad.
     * Feel values.
     */
    levelLanding: { share: number; from: number; to: number };
    /** Integrity lost per m/s of Δv over toughness. */
    integrityPerDv: number;
    /** Below this integrity the engine dies. */
    engineDeathAt: number;
    /**
     * Landings (the ground hitting the underside from below) cost only `landingShare` of the
     * integrity a crash that hard would, and never take integrity below `landingFloor`: they can
     * finish off an engine that crashes have already brought close to dying, but not kill a sound one.
     * The body's landing knocks the wheels by the same share (they also take bottoming out).
     */
    landingShare: number;
    landingFloor: number;
    /**
     * Sand gives way: a hit on sand ground stops the car over a longer way with a lower peak, so it
     * costs `firm` (firm sand) to `loose` (loose sand, see TerrainField.sandSoftness) of the
     * integrity, dents and crush the same hit on hard ground would, by the ground's sand share;
     * its dents spread up to `spread` wider (at loose, × 1 + spread). Rock, sandstone, trees and
     * cars stay as hard.
     */
    sandGive: { firm: number; loose: number; spread: number };
    /**
     * Snow gives way too, more than sand where it's deep and soft: a hit on snow costs from 1 (on
     * ice or a thin scoured skin) down to `soft` of the harm, by its softness and how deep it is (all
     * of its cushion from `depth` m), by the ground's snow share; its dents spread up to `spread`
     * wider. Rock, trees and cars stay as hard.
     */
    snowGive: { soft: number; depth: number; spread: number };
    /** Glass panes: hit points, and the fraction of them left when a pane cracks. */
    glassHp: number;
    crackAt: number;
    /**
     * How far hits reach the glass grows with severity: reach × (1 + growth × severity),
     * severity capped at `glassReachCap`. Lets hard frontal crashes (bumper ≈1.8 m from the
     * windshield) crack or shatter it through the body, while light knocks don't.
     */
    glassReachGrowth: number;
    glassReachCap: number;
    /** Roof crush (m) at which the windows, which can't bend with it, all shatter. */
    roofGlassBreak: number;
    /** Below this integrity the engine steams. */
    steamBelow: number;
    /**
     * Leaks, each from its own damage and with its own tank: coolant from the radiator (hits
     * near the nose, front crush), oil from the sump (hits from below, bottoming out, a wreck).
     * Hit points as for parts; a leak runs at full rate once its damage reaches them.
     */
    radiatorHp: number;
    sumpHp: number;
    /** Share (0..1) of a leak's damage the car shrugs off before it starts leaking at all. */
    leakTolerance: number;
    /** Share of a hit from below (and of a bottomed-out wheel's damage) that reaches the sump. */
    sumpHitShare: number;
    sumpBottomOutShare: number;
    /** Front crush (m) at which the radiator leaks at full rate. */
    coolantCrushFull: number;
    /** Below this integrity the engine weeps oil anyway, more the lower it goes. */
    oilWreckBelow: number;
    /** Tank sizes (litres) and how much a drop of average size (0.15 m) takes. */
    coolantCapacity: number;
    oilCapacity: number;
    dropVolume: number;
    /** Metres driven between drops, from a slow weep to a full leak. */
    leakSpacingMax: number;
    leakSpacingMin: number;
    /** Dripping while standing still, as if driving this fast (m/s). */
    leakIdle: number;
    /**
     * Under this speed (m/s), and with the car upright enough (its up axis at least `dropsUpright`
     * up), drops are seen forming under it and falling (see Fluids.hangDrop); otherwise they land
     * as stains at once.
     */
    dropsSeenBelow: number;
    dropsUpright: number;
    /** A dead, stopped car's oil puddle grows to this size (m) at this rate (m/s), draining this much oil (l/s), a drop falling into it every `puddleDrip` s. */
    puddleMax: number;
    puddleDrip: number;
    puddleGrowth: number;
    puddleDrain: number;
    /** Hinged panels: see PanelTuning. */
    tearHp: number;
    tearSwingSpeed: number;
    panelAeroDrag: number;
  };
}

/**
 * 70s two-door coupe, traced from the user's orthographic reference drawing
 * (side/top/front views, ≈287 px per metre in the side view). Heights are
 * metres above the drawing's ground line.
 */
const COUPE_BLUEPRINT: CarBlueprint = {
  groundY: -0.75,
  front: -2.46,
  rear: 2.44,
  station: 0.1,
  // 2.05 m wide at the hips, as the top, front and rear views agree.
  halfWidth: [[-2.46, 0.9], [-2.36, 0.98], [-2.1, 1.02], [-1.6, 1.025], [2.1, 1.025], [2.36, 1.0], [2.44, 0.94]],
  // From the front and rear views: tucked in at the bottom (flush with the tyres' outer faces),
  // widest at the hips around headlight/taillight height, in again to the shoulder crease
  // (side view: ≈0.89 of the way up) and a rounded top edge.
  side: [[0, 0.91], [0.15, 0.94], [0.35, 0.98], [0.62, 1], [0.78, 0.99], [0.89, 0.97], [0.97, 0.955], [1, 0.92]],
  deck: [
    [-2.46, 0.845], [-2.4, 0.875], [-2.33, 0.91], [-1.6, 0.98], [-0.77, 1.04], [0, 1.03], [0.9, 1.04],
    [1.53, 1.07], [2.0, 1.05], [2.32, 1.03], [2.44, 0.985],
  ],
  // The valances come down below the bumpers (front and rear views): to
  // 0.31 at the nose and 0.36 at the tail, just above the exhaust tips.
  rocker: [[-2.46, 0.31], [-2.25, 0.32], [-2.0, 0.33], [2.0, 0.33], [2.3, 0.345], [2.44, 0.36]],
  crown: 0.03,
  wellHalf: 0.62,
  arches: [
    { z: -1.505, h: 0.31, radius: 0.42 },
    { z: 1.335, h: 0.31, radius: 0.42 },
  ],
  hood: [-2.33, -0.8],
  // Right to the back edge, and ≈7 cm down over the tail panel, after a Plymouth Barracuda's.
  trunk: [1.56, 2.44],
  trunkLip: 0.92,
  door: [-0.76, 0.64],
  greenhouse: {
    roof: [[-0.77, 1.04], [-0.3, 1.39], [-0.18, 1.44], [0.7, 1.44], [0.9, 1.4], [1.2, 1.25], [1.53, 1.07]],
    // Top view: window line at ±0.875 (outside), roof at ±0.73.
    sillHalf: 0.86,
    roofHalf: 0.72,
    windshieldTo: -0.27,
    rearGlassFrom: 0.92,
    doorGlass: [-0.7, 0.46],
    quarterGlass: [0.52, 0.86],
  },
  mirror: { z: -0.62, size: [0.12, 0.075, 0.11] },
  // Front view: the quad headlights and the barred grille sit together in one recessed surround
  // under the hood's beak; the grille's bars only span the middle, between the inner headlights.
  // The surround's corners sit ≈2 cm inside the nose panel's outline (checked at build).
  openings: {
    head: { x: [0.57, 0.765], h: 0.7, radius: 0.066 },
    surround: { h: 0.7, width: 1.72, height: 0.2, radius: 0.05 },
    // Rear view: two separate rounded taillights in the outer thirds of the tail panel, with the
    // plate and the trunk's lock between them; heights placed by their share of
    // the tail panel, since that view is drawn out of proportion vertically.
    tail: { x: 0.628, h: 0.795, width: 0.565, height: 0.13, radius: 0.035 },
    // Between the guards, after a Dodge Challenger's; the plate's bracket is bolted on above and below it.
    slot: { h: 0.38, width: 0.8, height: 0.055, radius: 0.02 },
    // Outside the guards, under the headlights, after a Dodge Challenger's.
    // The nose's shape moves the panel back there more than what's behind it, which leaves ≈5.5 cm
    // of the recess's depth: just enough for the lamp's housing and socket.
    signal: { x: 0.66, h: 0.38, radius: 0.04, depth: 0.14 },
    // Between the taillights, after a Plymouth Barracuda's; an American plate, 12 × 6 inches.
    plate: { h: 0.775, width: 0.3, height: 0.15, radius: 0.015, margin: 0.012 },
    grille: { h: 0.7, width: 0.94, height: 0.15 },
    depth: 0.06,
  },
  // Sized by eye against a period muscle car: on the hood's middle, open forward.
  hoodScoop: { z: [-1.85, -1.15], halfWidth: 0.32, top: 0.75, height: 0.075, edge: 0.012, hole: { z: [-1.64, -1.3], halfWidth: 0.19, radius: 0.165 } },
  airCleaner: { z: -1.47, pan: 0.235, lid: 0.17, under: 0.868, rim: 0.9, top: 0.932, sides: 24 },
  // Side view: the hood's leading edge is the tip (≈0.87 high, deck plus crown); under it the
  // face sweeps back ≈5.5 cm to the grille and headlights, and the valance under the bumper
  // recedes to ≈12 cm at its bottom edge. Top view: the corners sit ≈10 cm behind the centre.
  // Steepest fade (2 / blend × the largest set-back, ≈0.22 at the bottom corners) ≈0.73 < 1.
  nose: {
    profile: [[0.43, 0.12], [0.5, 0.075], [0.56, 0.055], [0.7, 0.055], [0.78, 0.045], [0.83, 0.02], [0.845, 0]],
    vee: 0.1,
    cornerX: 0.8,
    blend: 0.6,
  },
  // Side view: the tail panel leans in at the top (its top corner ≈9.5 cm ahead of the tail at
  // the bumper) and the valance under the bumper recedes a little. Straight across in plan.
  // Steepest fade ≈2 / 0.5 × 0.095 ≈ 0.38.
  tail: {
    profile: [[0.36, 0.08], [0.45, 0.04], [0.55, 0.01], [0.62, 0], [0.7, 0.015], [0.77, 0.036], [0.9, 0.07], [0.985, 0.095]],
    vee: 0,
    cornerX: 1,
    blend: 0.5,
  },
  // Its bottom level with the panel's, its top up in the bumper's notch, after a Dodge Challenger's.
  frontPlate: { h: 0.385, width: 0.3, height: 0.15, radius: 0.015, proud: 0.035 },
  // Midway between the plate and the right taillight, after a Plymouth Barracuda's.
  trunkLock: { x: 0.254, h: 0.795, radius: 0.015, dish: { radius: 0.034, depth: 0.012 } },
  // Front and rear views: bumpers wrap round the corners and back along the sides, each with two
  // vertical guards reaching ≈10 cm below it; the front one rises over the plate. Heights from
  // those views (the side view draws both ≈10 cm higher). The returns end just outside the sides.
  // A bumper follows the end shape only at its centre height, so its gap clears the panel at its
  // top edge (the nose panel leans ≈2 cm further out there).
  bumpers: {
    front: {
      h: 0.5, gap: 0.075, height: 0.12, depth: 0.1, halfStraight: 0.9, wrapRadius: 0.12, wrapReturn: 0.12,
      guards: { x: 0.445, bottom: 0.36, top: 0.58 },
      notch: { halfWidth: 0.17, rise: 0.055 },
    },
    rear: {
      h: 0.56, gap: 0.065, height: 0.12, depth: 0.1, halfStraight: 0.9, wrapRadius: 0.12, wrapReturn: 0.12,
      guards: { x: 0.59, bottom: 0.42, top: 0.64 },
    },
  },
  // Traced from the underside and rear views (ref/1970s-muscle-car/back-underside.png, ≈234 px/m measured
  // between the axles). The underside drawing's rear overhang is shorter than the side view's,
  // so the run past the rear axle is stretched to reach the tail. Out of the manifold, down
  // through the floor beside the gearbox, in toward the driveshaft to a muffler ahead of the rear
  // axle, then out again past the fuel tank, kicking up over the axle tube (≈0.29 at rest). The
  // rear view puts the tips at ±0.42 m, about 0.25 m below the bumper's centre.
  exhaust: {
    route: [
      [0.36, 0.47, -1.21], [0.37, 0.42, -1.16], [0.38, 0.27, -1.0], [0.38, 0.265, -0.8], [0.22, 0.265, -0.52],
      [0.22, 0.265, 0.95], [0.27, 0.265, 1.05], [0.42, 0.27, 1.2], [0.42, 0.31, 1.335], [0.42, 0.29, 1.55], [0.42, 0.29, 2.38],
    ],
    pipeRadius: 0.028,
    // The muffler's top sits just under the floor (rocker 0.33).
    muffler: { z: [0.38, 0.92], x: 0.22, h: 0.255, width: 0.21, height: 0.12 },
    tip: { radius: 0.05, length: 0.16 },
  },
};

export const COUPE_70S: CarConfig = {
  name: '70s Coupe',
  mass: 1800,
  centerOfMass: [0, -0.45, -0.1],
  inertia: [3200, 3600, 850],

  blueprint: COUPE_BLUEPRINT,
  look: { paint: '#d39b2a' },

  wheels: {
    radius: 0.34,
    width: 0.24,
    // Tyres sit inside the arches, like the drawing.
    halfTrack: 0.8,
    frontZ: -1.505,
    rearZ: 1.335,
    // Puts the resting wheel centre (mount − rest length + static sag ≈ 0.15) at y ≈ −0.5,
    // slightly below the arch centre for a lifted, bouncy stance.
    mountY: -0.227,
    // AWD is an arcade liberty: rear-only traction (≈ rear load × mu) can't climb out of dips.
    drive: 'all',
    // By feel: enough rear bias that throttle in a turn swings the rear out, the front still pulling.
    rearShare: 0.65,
    // By feel: rear-wheel drive pulling away, its rear wheels spinning hard, all-wheel drive by
    // about 45 km/h.
    launch: { rearShare: 1, push: 1.6, until: 12 },
  },

  suspension: {
    restLength: 0.42,
    stiffness: 30000,
    dampCompression: 3600,
    dampRebound: 4800,
    bumpStopAt: 0.85,
    bumpStopStiffness: 120000,
  },

  tire: {
    gripFront: 0.55,
    gripRear: 0.5,
    mu: 1.2,
    // By feel: holds the car on the slopes (rear load × 1.2 × 0.85 ≈ 7.6 kN against ≈5.4 kN of slope
    // pull at 18°), while the rear still swings out when it locks at speed.
    lockedSlide: 0.85,
    // By feel: a wheel and its share of a drivetrain in a low gear.
    spinInertia: 2,
    rollingResistance: 0.015,
    rollInfluence: 0.45,
    // By feel: snow stays the arcade baseline (real packed snow would be far slipperier), and the
    // bare grounds bite harder, as their real friction does (roughly grass < gravel < dry rock); sand
    // gives way under the tyres, wind-packed sand a little, loose sand most of all (see `sand`).
    surfaceGrip: { snow: 1, grass: 1.2, gravel: 1.27, sand: 0.95, stone: 1.35 },
    // By feel, after how cars drive in sand (soft sand's rolling resistance is several times a road's).
    sand: {
      softGrip: 0.75, frontPlough: 0.2, rolling: [0.03, 0.13], plough: 0.35, ploughFrom: [1.5, 5], rebound: 1.8,
      sink: [0.05, 0.2], float: 0.25, floatSpeed: 15, ease: 6,
    },
    // By feel: deep powder takes the car in about to its belly (≈45 cm), as deep snow does; ice
    // grips least (real ice is far slipperier still; snow stays the arcade baseline, see surfaceGrip).
    snow: {
      pack: 0.6, sink: 0.45, float: 0.3, floatSpeed: 18, ease: 5, rolling: 0.2,
      grip: { powder: 0.9, loaded: 0.95, crust: 0.95, scoured: 1, ice: 0.6, slush: 0.9 },
      frontPlough: 0.2, plough: 0.3, compression: 0.55, rebound: 1.8,
      ground: { compression: 0.8, rebound: 1.7 },
    },
  },

  engine: {
    force: 16000,
    maxSpeed: 55,
    // Must beat gravity on the steepest slope trees stand on (normal y 0.82 in TreeLayout, ≈ 35°:
    // mass × g × sin 35° ≈ 9 kN) to back out of them, with some to spare.
    reverseForce: 14000,
    reverseMaxSpeed: 14,
    // Above what snow can take (mu 1.2 × 1800 kg × g ≈ 21 kN), so braking on snow is limited by
    // grip, and bites harder on the grippier bare grounds.
    brakeForce: 22000,
  },

  steering: { maxAngle: 0.55, minAngle: 0.13, fullSpeed: 40, rate: 2.6 },

  air: {
    leveling: 'hold',
    pitchTorque: 5000,
    rollTorque: 1400,
    angularDamping: 0.3,
    levelPitch: 6,
    levelPitchDamping: 3,
    levelRoll: 4,
    levelRollDamping: 2.5,
  },
  aeroDrag: 1.4,

  damage: {
    toughness: 4.5,
    // A 12 m/s drop onto the roof peaks at ≈5 m/s Δv per step, spread over several steps.
    roofToughness: 1.5,
    dentPerDv: 0.035,
    maxDent: 0.24,
    dentRadius: 0.8,
    partDamagePerDv: 14,
    partHp: 100,
    trimHp: 50,
    wheelHp: 100,
    hubcapHp: 30,
    bottomOutSpeed: 12,
    bottomOutDamagePerDv: 6,
    levelLanding: { share: 0.6, from: 0.09, to: 0.35 },
    integrityPerDv: 0.025,
    engineDeathAt: 0.12,
    landingShare: 0.35,
    // The HUD's integrity bar turns red below 25 %.
    landingFloor: 0.25,
    sandGive: { firm: 0.95, loose: 0.7, spread: 0.5 },
    snowGive: { soft: 0.5, depth: 0.6, spread: 0.6 },
    glassHp: 45,
    crackAt: 0.6,
    // Tuned against probed bumper hits: severity ≈12.6 shatters the windshield, ≈9 cracks it, ≈6 leaves it.
    glassReachGrowth: 0.08,
    glassReachCap: 15,
    // A head-on hit 3 m/s over toughness chips its spot fully and starts flaking it; ≈6 m/s over
    // flakes it right through. A glancing hit keeps a third of the chips (drawn out as gouges).
    chipPerDv: 0.35,
    chipReach: 0.9,
    glancingChips: 0.35,
    flakePerDv: 0.18,
    flakeReach: 0.6,
    // Rock grinds the paint: fully scratched after ≈0.3 m of sliding on the same spot. What rests
    // against it: panels within 6 cm of the outermost, up to 0.5 m past the hull's contacts.
    scratchPerMetre: 3,
    scratchReach: 0.5,
    scratchDepth: 0.06,
    scratchFrom: 0.8,
    slideScratches: { tree: 0.15, metal: 0.25 },
    // Round a hit: a 5 m/s hit over toughness scratches its spot about halfway.
    scratchPerDv: 0.1,
    scratchHitReach: 0.3,
    // Snow is too soft to chip paint off, but grit in it still scratches.
    softHitChips: { snow: 0, grass: 0.5 },
    softHitScratches: { snow: 0.3, grass: 0.5 },
    steamBelow: 0.5,
    // Tougher than a real car: one big landing (floor hit ≈70 + bottom-outs ≈55) doesn't leak,
    // two at most weep, three or four leave a proper oil trail.
    radiatorHp: 100,
    sumpHp: 200,
    leakTolerance: 0.5,
    sumpHitShare: 0.4,
    sumpBottomOutShare: 0.125,
    coolantCrushFull: 0.25,
    oilWreckBelow: 0.35,
    // A full leak loses ≈7 drop volumes per metre (2.9 drops/m at ≈2.5× average size): the sump
    // runs dry in ≈350 m of driving, the radiator in ≈600 m; a slow weep lasts kilometres.
    coolantCapacity: 9,
    oilCapacity: 5,
    dropVolume: 0.002,
    leakSpacingMax: 3,
    leakSpacingMin: 0.35,
    leakIdle: 0.4,
    dropsSeenBelow: 5,
    dropsUpright: 0.6,
    puddleMax: 1.3,
    puddleDrip: 0.7,
    puddleGrowth: 0.04,
    puddleDrain: 0.08,
    tearHp: 70,
    tearSwingSpeed: 16,
    panelAeroDrag: 0.3,
    // A hard hit (severity ≈12) pushes a wall-wide front in ≈0.36 m; a tree ≈0.54 m in a notch.
    crushPerDv: 0.03,
    crushMaxFront: 0.65,
    // The rear zone (tail to rear-seat wall) is only ≈0.9 m long.
    crushMaxRear: 0.45,
    // No sharper than the crush columns (≈0.24 m apart) and the body's strips across the deck.
    crushSpreadTree: 0.3,
    crushSpreadWide: 0.9,
    crushTreeFactor: 1.5,
    // A tree notch draws each front corner in toward it: ≈0.1 m at 0.47 m deep, ≈0.25 m at full depth.
    crushWrap: 1.5,
    crushFold: 0.45,
    // A corner pushed back 0.15 m shortens the fender ahead of the arch ≈7 cm: it bows out ≈10 cm.
    crushBuckle: 0.8,
    // The hood is ≈1.5 m wide: over a tree notch it tents as a ridge across most of it.
    crushFoldSpread: 0.6,
    crushWrinkle: 0.06,
    crushWrinkleSize: 0.2,
    // The cabin stands ≈0.4 m above the beltline; the roof can come most of the way down.
    roofCrushMax: 0.25,
    roofLean: 0.6,
    roofBuckle: 0.15,
    roofGlassBreak: 0.06,
    // Damage is severity × partDamagePerDv, fading with distance: a severity-6 hit right on
    // a light smashes it, ≈10 drops it out, and a dangling one snaps off on the next big hit.
    lightReach: 0.6,
    lightLensHp: 25,
    lightMountHp: 100,
    // Counted from when the light starts dangling (it has its own budget).
    lightWireHp: 120,
    lightDropAtCrush: 0.15,
    lightSnapChance: 0.4,
    lightSnapChanceHard: 0.85,
    wireLength: 0.25,
    // Linear air drag on a dangling light: ≈3 m/s² at 15 m/s, well under gravity, so it hangs and swings.
    wireDrag: 0.25,
    // Measured while driving (20 s of autopilot down a bumpy slope): median 6, 95th pct 78, 99th
    // 176, ordinary bumps and small landings up to ≈400, hard jump landings ≈800. A wire should
    // last over bumps and snap on a hard landing.
    wireTearAccel: 600,
  },
};
