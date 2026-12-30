import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { GRAVITY } from '../constants';
import type { Debris } from '../world/debris';
import type { TerrainField } from '../world/terrainField';
import type { Crush } from './crush';
import type { BodyOutline } from './outline';
import { breakLens } from './smashedLens';

/** Light fixture feel values (part of the car's damage config). */
export interface LightTuning {
  /** Hits further than this (m) from a fixture don't touch it. */
  lightReach: number;
  /** Accumulated damage (hit points) at which the lens smashes, the fixture drops out to dangle, and the wire snaps. */
  lightLensHp: number;
  lightMountHp: number;
  lightWireHp: number;
  /** A fixture pushed this far (m) by crush and dents together is squeezed out of its socket. */
  lightDropAtCrush: number;
  /**
   * Chance a fixture that comes out of its socket snaps off at once instead of dangling: when it
   * only just comes out, rising to `lightSnapChanceHard` for one knocked out hard (pushed in three
   * times `lightDropAtCrush`, or a single hit dealing its whole `lightMountHp`). The crash that
   * knocks it out can't snap the wire later (see WIRE_GRACE), so this is where a crash tears it off.
   */
  lightSnapChance: number;
  lightSnapChanceHard: number;
  /** Wire length (m) and air drag on a dangling fixture (1/s). */
  wireLength: number;
  wireDrag: number;
  /** Pull on the wire (as the acceleration it gives the lamp, m/s²; hanging still ≈ g) that snaps it. */
  wireTearAccel: number;
}

export type LightKind = 'head' | 'tail' | 'marker';

/** A light as built by the car model: a rigid group on the car root, with a dark socket behind it. */
export interface LightFixtureDef {
  name: string;
  kind: LightKind;
  /** Child of the car root, at the mount point; its children are posed in car-local orientation. */
  group: THREE.Group;
  /** The glowing part; goes dark when smashed. */
  lens: THREE.Mesh;
  /**
   * Dark patch left behind where the body has no real opening (side markers; headlights, whose
   * surround has a back wall); child of the car root, hidden by the fixture while it's there, and
   * laid on the body's surface once it's out (see snapSocket). Tail- and signal lights sit in real openings instead.
   */
  socket?: THREE.Mesh;
  /** Car-local direction the light faces. */
  normal: THREE.Vector3;
  /**
   * Sits on the panel's outside rather than in an opening (side markers): rides the panel's
   * surface under it, not only the crush at its ends, so a crumpled panel doesn't poke through it.
   */
  onSurface?: boolean;
  /**
   * The lamp's inside behind its lens (a housing with its bulb), in the fixture's group: hidden
   * while the lens is whole, seen through the hole knocked in it once it's smashed (see breakLens).
   */
  inside?: THREE.Object3D;
  /**
   * Where its wire comes out of it (group-local: car-local orientation, from the mount point);
   * without one, WIRE.behind m behind its lens.
   */
  tie?: THREE.Vector3;
  /** The bulbs' own material in `inside` (this lamp's alone): lit while they survive (see CarLights.lightBulbs). */
  bulbs?: THREE.MeshStandardMaterial;
  /** This lamp's own smashed lens (instead of its kind's shared one): its glass left lit by surviving bulbs. */
  smashed?: THREE.MeshStandardMaterial;
}

interface Fixture extends LightFixtureDef {
  state: 'intact' | 'smashed' | 'dangling' | 'gone';
  damage: number;
  /** Whether its bulbs survived the lens being smashed (see BULB_SURVIVES): they still light up. */
  bulbAlive: boolean;
  /** Car-local rest positions of the fixture and its socket. */
  mountRest: THREE.Vector3;
  /**
   * Car-local rest positions of the fixture's two ends along its long axis (x for head- and
   * taillights, z for side markers), and where they are now. A wide fixture follows the body
   * at both ends, so it tilts with a crumpled panel and pops out when either end is pushed in.
   */
  endsRest: [THREE.Vector3, THREE.Vector3];
  endsNow: [THREE.Vector3, THREE.Vector3];
  /** The ends in the lamp's own space (from its origin, unturned): kept out of the body while dangling. */
  endsOwn: [THREE.Vector3, THREE.Vector3];
  socketRest: THREE.Vector3;
  /** Dent displacement picked up by the mount (car-local), on top of the crush. */
  dent: THREE.Vector3;
  /** Car-local socket position now (crushed and dented): where the wire is tied. */
  socketNow: THREE.Vector3;
  /**
   * Dangling state (see CarLights.update): the lamp's position (world), its velocity relative to
   * its socket, the socket's position and velocity at the last update (world), and the wire.
   */
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  socketPrev: THREE.Vector3;
  socketVel: THREE.Vector3;
  wire: HangingWire | null;
  /** Re-hang at rest on the next update (after a teleport). */
  snap: boolean;
  /** The socket's previous position isn't known yet (first update after dropping out or re-hanging). */
  fresh: boolean;
  /** Its velocity isn't known either (after a teleport): the next update only measures it. */
  unmeasured: boolean;
  /** Seconds spent dangling. */
  hangTime: number;
  /** Damage taken since it started dangling; the wire has its own budget (lightWireHp). */
  wireDamage: number;
  /** Smoothed pull on the wire (m/s²). */
  tension: number;
  /** World direction from the socket to the lamp at the last update (unit), for turning it with the swing. */
  wireDir: THREE.Vector3;
  /** Collision box for when it is ripped off (group-local). */
  half: THREE.Vector3;
  /** Size of the sphere kept outside the body while dangling (m). */
  radius: number;
  /**
   * For a lamp on the panel's surface (see onSurface): its ends' and middle's rest positions less
   * the surface under each as built (null where no surface was found), to ride that surface.
   */
  surfaceOffset?: (THREE.Vector3 | null)[];
  /** The socket patch's shape as built (socket-local positions), bent onto the panel from it (see bendSocket). */
  socketShape?: Float32Array;
  /** The shell's triangles near the empty socket (their first index), found when it's first laid (see bendSocket). */
  nearTris?: number[];
}

/**
 * The chance a lamp squeezed or knocked out of its socket comes out whole, its lens unbroken: it
 * hangs on its wire still lit (its bulb still wired) until the wire tears.
 */
const WHOLE_POP = 0.25;
/**
 * Dev (see CarLights.devStep): the chance a lamp still whole smashes on the first press, and on
 * later ones; and the share of the lamps still in place each press from the second on pops out.
 */
const DEV_SMASH = [0.4, 0.65] as const;
const DEV_POP = 0.5;
/** The chance a lamp's bulbs survive its lens being smashed (they go out once it drops out of its socket). */
const BULB_SURVIVES = 0.5;
/**
 * A bare bulb's light: warm white (the colour was the lens's), `dim` strong as a tail or parking
 * light and `bright` braking (far apart: a white bulb washes out to white either way past about 1).
 */
const BULB_LIGHT = { colour: new THREE.Color('#ffd9a8'), off: 0, dim: 0.35, bright: 3, glass: 0.45 };

/** Shards per smashed lens and their tint by kind. */
const SHARD_COUNT = 10;
const SHARD_TINT: Record<LightKind, THREE.Color> = {
  head: new THREE.Color('#9fc4d6'),
  tail: new THREE.Color('#b3121c'),
  marker: new THREE.Color('#b4571c'),
};
/** Longest frame step the pendulum takes (s): a stalled frame shouldn't fling a light off. */
const MAX_DT = 1 / 30;
/** Seconds after dropping out before a yank can snap the wire: the pop out of the socket isn't a yank. */
const WIRE_GRACE = 0.25;
/**
 * A dangling lamp turns with its wire only once it hangs this far out (× wire length): fully from
 * SLACK_TO, not at all inside SLACK_FROM.
 */
const SLACK_FROM = 0.25;
const SLACK_TO = 0.5;
const IDENTITY = new THREE.Quaternion();
/** Time constant (s) the wire's pull is smoothed over, so one uneven frame isn't a yank. */
const TENSION_SMOOTHING = 0.05;

/** How far outside the socket's rest spot a surface ray starts (m): more than the deepest dent or crush wrinkle. */
const SOCKET_RAY_START = 0.4;
/** An empty socket sits this far (m) proud of the surface it's snapped to. */
const SOCKET_LIFT = 0.004;
/**
 * The shell's triangles within this (m) of a socket as built are the ones its empty patch is laid
 * and bent onto. Found once per body layout (all cars of a model share it), at load (see
 * CarLights.warmSockets): going through the whole shell in a crash stalls it.
 */
const SOCKET_NEAR = 0.35;
/** Per body layout (the shell's corner count) and fixture (by name): the shell's triangles near its socket. */
const nearBySocket = new Map<string, number[]>();
const _ray = new THREE.Ray();
const _toSocket = new THREE.Matrix4();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _hit = new THREE.Vector3();

/**
 * A dangling lamp's wire: a small loom of insulated wires, `radius` m thick, `sides` round, drawn
 * in `segments`; tied `behind` m behind a lamp's lens unless it says where (LightFixtureDef.tie).
 */
const WIRE = { radius: 0.004, sides: 6, segments: 10, behind: 0.03, colour: '#141416' };
const wireMaterial = new THREE.MeshStandardMaterial({ color: WIRE.colour, roughness: 0.55 });
const _q0 = new THREE.Vector3();
const _q1 = new THREE.Vector3();
const _q2 = new THREE.Vector3();
const _qt = new THREE.Vector3();
const _qn = new THREE.Vector3();
const _qb = new THREE.Vector3();
const _qp = new THREE.Vector3();
const _tie = new THREE.Vector3();

/**
 * A wire hanging between two points: a thin tube along a curve that sags under its own weight
 * when there's slack (its length longer than the gap) and draws straight when pulled taut.
 */
class HangingWire {
  readonly mesh: THREE.Mesh;
  private readonly position: THREE.BufferAttribute;

  constructor() {
    const W = WIRE;
    const geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array((W.segments + 1) * W.sides * 3), 3);
    geometry.setAttribute('position', this.position);
    const index: number[] = [];
    for (let i = 0; i < W.segments; i++) {
      for (let j = 0; j < W.sides; j++) {
        const a = i * W.sides + j;
        const b = i * W.sides + ((j + 1) % W.sides);
        // Wound to face out.
        index.push(a, b, a + W.sides, b, b + W.sides, a + W.sides);
      }
    }
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(geometry, wireMaterial);
    this.mesh.frustumCulled = false;
  }

  /**
   * Hangs it from `from` to `to` (world), `length` m long: a parabola's sag for its slack (a
   * quadratic curve whose middle hangs that far below the straight line).
   */
  set(from: THREE.Vector3, to: THREE.Vector3, length: number): void {
    const W = WIRE;
    const gap = from.distanceTo(to);
    // A shallow parabola over `gap` is `gap + 8 sag² / (3 gap)` long.
    const sag = gap < length ? Math.min(length / 2, Math.sqrt((3 * Math.max(gap, 1e-3) * (length - gap)) / 8)) : 0;
    // The control point hangs twice as far below the middle as the curve's middle does.
    _q1.addVectors(from, to).multiplyScalar(0.5).y -= 2 * sag;
    for (let i = 0; i <= W.segments; i++) {
      const t = i / W.segments;
      const u = 1 - t;
      // The point and its tangent along the quadratic curve.
      _qp.copy(from).multiplyScalar(u * u).addScaledVector(_q1, 2 * u * t).addScaledVector(to, t * t);
      _q0.subVectors(_q1, from).multiplyScalar(u);
      _q2.subVectors(to, _q1).multiplyScalar(t);
      _qt.addVectors(_q0, _q2);
      if (_qt.lengthSq() < 1e-12) _qt.subVectors(to, from);
      if (_qt.lengthSq() < 1e-12) _qt.set(0, -1, 0);
      _qt.normalize();
      // A ring round it, square to its way.
      _qn.set(1, 0, 0);
      if (Math.abs(_qt.x) > 0.9) _qn.set(0, 0, 1);
      _qn.cross(_qt).normalize();
      _qb.crossVectors(_qt, _qn);
      for (let j = 0; j < W.sides; j++) {
        const a = (j / W.sides) * Math.PI * 2;
        const c = Math.cos(a) * W.radius;
        const s = Math.sin(a) * W.radius;
        this.position.setXYZ(i * W.sides + j, _qp.x + _qn.x * c + _qb.x * s, _qp.y + _qn.y * c + _qb.y * s, _qp.z + _qn.z * c + _qb.z * s);
      }
    }
    this.position.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }

  dispose(): void {
    this.mesh.geometry.dispose();
  }
}

/** A stand-in wire, for compiling the wire's shader at load (see crashWarmUpObjects). */
export function lightWireWarmUp(): THREE.Mesh {
  const wire = new HangingWire();
  wire.set(new THREE.Vector3(), new THREE.Vector3(0, -0.1, 0), 0.12);
  return wire.mesh;
}
const _w = new THREE.Vector3();
const _turn = new THREE.Quaternion();
const _w2 = new THREE.Vector3();
const _local = new THREE.Vector3();
const _n = new THREE.Vector3();
const _seg = new THREE.Line3();
const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _box = new THREE.Box3();
const _turnLocal = new THREE.Quaternion();
const _end = new THREE.Vector3();
const _endWas = new THREE.Vector3();

/**
 * Head-, tail- and marker lights as rigid fixtures that ride on the (crushed, dented)
 * body without deforming. Damage first smashes the lens (it goes dark and sheds
 * shards), then drops the fixture out of its socket to dangle on its wire, then snaps
 * the wire and leaves it to Debris. The dangling is a visual-only pendulum.
 */
export class CarLights {
  private readonly fixtures: Fixture[];

  constructor(
    defs: readonly LightFixtureDef[],
    private readonly root: THREE.Object3D,
    private readonly scene: THREE.Scene,
    private readonly debris: Debris,
    private readonly tuning: LightTuning,
    private readonly smashedLens: Record<LightKind, THREE.Material>,
    private readonly outline: BodyOutline,
    private readonly field: TerrainField,
    /** The body panel the sockets sit in; empty sockets are snapped onto its surface. */
    private readonly shell: THREE.Mesh,
  ) {
    this.fixtures = defs.map((def) => {
      // The root still sits at the origin here, so the box is in car-local space.
      _box.setFromObject(def.group, true);
      const half = _box.getSize(new THREE.Vector3()).multiplyScalar(0.5).max(new THREE.Vector3(0.02, 0.02, 0.02));
      const centre = _box.getCenter(new THREE.Vector3());
      const along = half.x >= half.z ? new THREE.Vector3(half.x, 0, 0) : new THREE.Vector3(0, 0, half.z);
      const endsRest: [THREE.Vector3, THREE.Vector3] = [centre.clone().sub(along), centre.clone().add(along)];
      return {
        ...def,
        state: 'intact',
        damage: 0,
        bulbAlive: false,
        mountRest: def.group.position.clone(),
        endsRest,
        endsNow: [endsRest[0].clone(), endsRest[1].clone()],
        endsOwn: endsRest.map((e) => e.clone().sub(def.group.position).applyQuaternion(def.group.quaternion.clone().invert())) as [THREE.Vector3, THREE.Vector3],
        // Without a socket patch the wire is tied at the mount: the centre of the body's opening.
        socketRest: (def.socket ?? def.group).position.clone(),
        dent: new THREE.Vector3(),
        socketNow: (def.socket ?? def.group).position.clone(),
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        socketPrev: new THREE.Vector3(),
        socketVel: new THREE.Vector3(),
        wire: null,
        snap: false,
        fresh: false,
        unmeasured: false,
        hangTime: 0,
        wireDamage: 0,
        tension: 0,
        wireDir: new THREE.Vector3(0, -1, 0),
        half,
        // Vertical half size: the lamp hangs face-down, so this is roughly its footprint.
        radius: half.y,
        socketShape: def.socket && Float32Array.from(def.socket.geometry.getAttribute('position').array),
      };
    });
    for (const f of this.fixtures) {
      if (!f.onSurface) continue;
      const centre = new THREE.Vector3().addVectors(f.endsRest[0], f.endsRest[1]).multiplyScalar(0.5);
      f.surfaceOffset = [f.endsRest[0], f.endsRest[1], centre].map((at) => (this.surfaceUnder(f, at, _w) ? at.clone().sub(_w) : null));
    }
  }

  /** The shell's surface straight under `at` (car-local) along `f`'s normal, into `point`; false if there's none near. */
  private surfaceUnder(f: Fixture, at: THREE.Vector3, point: THREE.Vector3): boolean {
    _ray.origin.copy(at).addScaledVector(f.normal, SOCKET_RAY_START);
    _ray.direction.copy(f.normal).negate();
    return this.castNear(f, point);
  }

  /** Mounted fixtures pick up a body dent like the panels around them (same falloff and cap as applyDent). */
  dent(point: THREE.Vector3, dir: THREE.Vector3, depth: number, radius: number, maxDent: number): void {
    for (const f of this.fixtures) {
      if (!this.mounted(f)) continue;
      const d = f.mountRest.distanceTo(point);
      if (d >= radius) continue;
      f.dent.addScaledVector(dir, depth * (1 - d / radius) ** 2);
      if (f.dent.length() > maxDent) f.dent.setLength(maxDent);
    }
  }

  /**
   * Moves mounted fixtures and sockets with the crush and dents, and drops any that the
   * crumple zone pushed too far. `velocityAt` gives the car's velocity at a world point.
   */
  follow(crush: Crush, velocityAt: (world: THREE.Vector3) => THREE.Vector3): void {
    for (const f of this.fixtures) {
      f.socketNow.copy(crush.displace(_v.copy(f.socketRest))).add(f.dent);
      f.socket?.position.copy(f.socketNow);
      // Behind the lamp while it's there: it only shows once the lamp is out (it wouldn't tilt with a bent lamp).
      if (f.socket) f.socket.visible = !this.mounted(f);
      if (!this.mounted(f)) {
        this.snapSocket(f);
        continue;
      }
      // Both ends ride on the body; the fixture sits between them, tilted along the line through them.
      let pushed = 0;
      const offset = f.surfaceOffset;
      for (let k = 0; k < 2; k++) {
        f.endsNow[k].copy(crush.displace(_v.copy(f.endsRest[k]))).add(f.dent);
        // On the panel's surface: as far out from the surface under it as it was built.
        const o = offset?.[k];
        if (o && this.surfaceUnder(f, f.endsNow[k], _w)) f.endsNow[k].copy(_w).add(o);
        pushed = Math.max(pushed, f.endsNow[k].distanceTo(f.endsRest[k]));
      }
      _v.addVectors(f.endsNow[0], f.endsNow[1]).multiplyScalar(0.5);
      _d.addVectors(f.endsRest[0], f.endsRest[1]).multiplyScalar(0.5);
      f.group.position.copy(f.mountRest).add(_d.subVectors(_v, _d));
      // A panel bulging out between its ends lifts it clear of the bulge.
      const middle = offset?.[2];
      if (middle && this.surfaceUnder(f, _v, _w)) {
        const lift = _w.add(middle).sub(_v).dot(f.normal);
        if (lift > 0) f.group.position.addScaledVector(f.normal, lift);
      }
      _v.subVectors(f.endsRest[1], f.endsRest[0]).normalize();
      _d.subVectors(f.endsNow[1], f.endsNow[0]).normalize();
      f.group.quaternion.setFromUnitVectors(_v, _d);
      // Pushed far at either end, a light would sink into (or stick out of) the crumpled panel
      // around it: it pops out of its socket instead.
      const D = this.tuning.lightDropAtCrush;
      if (pushed > D) this.dropOut(f, velocityAt, THREE.MathUtils.clamp((pushed - D) / (2 * D), 0, 1));
    }
  }

  /**
   * Lights the bulbs of `kind`'s lamps that survived a smash (in a lamp still in its socket) as
   * strongly as `bulb` (see BULB_LIGHT); and the glass left round the hole with them, as the lamp's
   * lens would shine now (`intensity` in `colour`) × BULB_LIGHT.glass (part of it is gone); the
   * rest stay dark.
   */
  lightBulbs(kind: LightKind, bulb: 'off' | 'dim' | 'bright', intensity: number, colour: THREE.Color): void {
    for (const f of this.fixtures) {
      if (!f.bulbs || f.kind !== kind) continue;
      const lit = f.state === 'smashed' && f.bulbAlive;
      f.bulbs.emissive.copy(BULB_LIGHT.colour);
      f.bulbs.emissiveIntensity = lit ? BULB_LIGHT[bulb] : 0;
      if (f.smashed) {
        f.smashed.emissive.copy(colour);
        f.smashed.emissiveIntensity = lit ? intensity * BULB_LIGHT.glass : 0;
      }
    }
  }

  /** Whether `lens` is a smashed one whose bulbs still work (in its socket): its brake glow still shows. */
  litBroken(lens: THREE.Object3D): boolean {
    const f = this.fixtures.find((x) => x.lens === lens);
    return !!f && f.state === 'smashed' && f.bulbAlive;
  }

  /**
   * Unlit copies of whole lenses' materials (their lamp's light gone with the wire), by material:
   * at most one per kind of lens, kept (torn-off lamps lie about as debris wearing them).
   */
  private readonly unlitCopies = new Map<THREE.Material, THREE.Material>();

  private unlit(material: THREE.Material): THREE.Material {
    let copy = this.unlitCopies.get(material);
    if (!copy) {
      const dark = (material as THREE.MeshStandardMaterial).clone();
      dark.emissiveIntensity = 0;
      this.unlitCopies.set(material, (copy = dark));
    }
    return copy;
  }

  /** Whether the lamp whose lens is `lens` still sits in its socket (its glow belongs there). */
  inSocket(lens: THREE.Object3D): boolean {
    const f = this.fixtures.find((x) => x.lens === lens);
    return !f || this.mounted(f);
  }

  /** Dev: how many times devStep has run on this car. */
  private devPresses = 0;

  /**
   * Dev, a press at a time, as blows would: each lamp still whole in its socket smashes by chance
   * (DEV_SMASH: the first press's, then later presses' higher; the first press at least one
   * headlight and one taillight); from the second press on, some of
   * the lamps still in place (DEV_POP of them, at least one) pop out of their sockets to hang on
   * their wires (or snap off), a whole one coming out whole only by chance (WHOLE_POP). Returns
   * what it did, or null with nothing left in a socket.
   */
  devStep(velocityAt: (world: THREE.Vector3) => THREE.Vector3): { smashed: number; popped: number } | null {
    const mounted = this.fixtures.filter((f) => this.mounted(f));
    if (mounted.length === 0) return null;
    const chance = DEV_SMASH[Math.min(this.devPresses, DEV_SMASH.length - 1)];
    let smashed = 0;
    for (const f of mounted) {
      if (f.state === 'intact' && Math.random() < chance) {
        this.smash(f, velocityAt);
        smashed++;
      }
    }
    // The first press smashes at least one headlight and one taillight, so there's one of each to see.
    if (this.devPresses === 0) {
      for (const kind of ['head', 'tail'] as const) {
        const ofKind = mounted.filter((f) => f.kind === kind && !f.name.startsWith('marker'));
        if (ofKind.length === 0 || ofKind.some((f) => f.state === 'smashed')) continue;
        this.smash(ofKind[Math.floor(Math.random() * ofKind.length)], velocityAt);
        smashed++;
      }
    }
    let popped = 0;
    if (this.devPresses > 0) {
      const out = mounted.filter(() => Math.random() < DEV_POP);
      if (out.length === 0) out.push(mounted[Math.floor(Math.random() * mounted.length)]);
      for (const f of out) this.dropOut(f, velocityAt, 0);
      popped = out.length;
    }
    this.devPresses++;
    return { smashed, popped };
  }

  /** Damages fixtures near a car-local hit point. */
  hit(local: THREE.Vector3, damage: number, velocityAt: (world: THREE.Vector3) => THREE.Vector3): void {
    const T = this.tuning;
    for (const f of this.fixtures) {
      if (f.state === 'gone') continue;
      // Wide fixtures (taillight halves) count hits along their whole length.
      const d = f.state === 'dangling' ? f.socketNow.distanceTo(local) : _seg.set(f.endsNow[0], f.endsNow[1]).closestPointToPoint(local, true, _v).distanceTo(local);
      if (d >= T.lightReach) continue;
      const dealt = damage * (1 - d / T.lightReach);
      if (f.state === 'dangling') {
        f.wireDamage += dealt;
        if (f.wireDamage >= T.lightWireHp) this.rip(f, f.socketVel.clone().add(f.vel));
        continue;
      }
      f.damage += dealt;
      if (f.state === 'intact' && f.damage >= T.lightLensHp) this.smash(f, velocityAt);
      if (this.mounted(f) && f.damage >= T.lightMountHp) this.dropOut(f, velocityAt, Math.min(1, dealt / T.lightMountHp));
    }
  }

  /**
   * Swings dangling fixtures; call every frame after the car root is placed.
   *
   * The swing is worked out relative to the socket, not in the world: what moves the lamp is how
   * the socket's velocity changes (the car braking, turning, bouncing), never how fast it goes.
   * In the world a fast car's socket moves tens of centimetres a frame, and the frames' uneven
   * lengths alone put the lamp centimetres off its wire each frame: it shook at speed.
   */
  update(frameDt: number): void {
    const T = this.tuning;
    const dt = Math.min(frameDt, MAX_DT);
    if (dt <= 0) return;
    this.root.updateMatrixWorld();
    for (const f of this.fixtures) {
      if (f.state !== 'dangling') continue;
      const socket = this.root.localToWorld(_w.copy(f.socketNow));
      if (f.snap) {
        // After a teleport: hang straight down, at rest, and measure the socket's velocity anew.
        f.pos.copy(socket).y -= T.wireLength;
        f.vel.set(0, 0, 0);
        f.fresh = true;
        f.unmeasured = true;
        f.snap = false;
      }
      // The drop happens mid-physics, where the root sits at the physics pose; from here on it's
      // the interpolated pose, so the socket's velocity is measured between updates only. The
      // lamp moves on with the socket at first, as it would over the frame.
      if (f.fresh) {
        f.pos.addScaledVector(f.socketVel, dt);
        f.socketPrev.copy(socket);
        f.fresh = false;
        f.group.position.copy(f.pos);
        f.wire!.set(socket, this.tieOf(f), T.wireLength);
        continue;
      }
      // The socket's change of velocity, taken off the lamp's velocity relative to it: the jolt
      // the wire's other end gives (over the real frame time: the socket moved over all of it).
      _v.subVectors(socket, f.socketPrev).divideScalar(frameDt);
      if (f.unmeasured) f.unmeasured = false;
      else f.vel.sub(_w2.subVectors(_v, f.socketVel));
      f.socketVel.copy(_v);
      f.hangTime += dt;
      // Air drag on the lamp's velocity through the air (the socket's plus its own): it trails
      // back in the wind, steadily, and its swing dies down.
      f.vel.addScaledVector(_v.add(f.vel), -Math.min(1, T.wireDrag * dt));
      f.vel.y -= GRAVITY * dt;
      _d.subVectors(f.pos, f.socketPrev).addScaledVector(f.vel, dt);
      // The wire only pulls, it doesn't push. How far it has to pull the lamp back this step is
      // its pull, as an acceleration: ≈ g hanging still, far more when the car yanks it. Its
      // velocity outward along the wire goes with it.
      const len = _d.length();
      let pull = 0;
      if (len > T.wireLength) {
        pull = (len - T.wireLength) / (dt * dt);
        _d.multiplyScalar(T.wireLength / len);
        const out = f.vel.dot(_d) / T.wireLength;
        if (out > 0) f.vel.addScaledVector(_d, -out / T.wireLength);
      }
      f.pos.addVectors(socket, _d);
      f.tension += (pull - f.tension) * (1 - Math.exp(-dt / TENSION_SMOOTHING));
      // Pushed out of the body (or the snow), it rests against it like a contact: a position fix,
      // and its velocity heading into the surface (relative to the body there, which its velocity
      // is) is dropped. Otherwise the car ran into it again every frame, pushing it out near the
      // box's edges through a different face each time, and the lamp jumped about its socket.
      _v.copy(f.pos);
      this.keepOutside(f);
      _d.subVectors(f.pos, _v);
      if (_d.lengthSq() > 1e-12) {
        _d.normalize();
        const into = f.vel.dot(_d);
        if (into < 0) f.vel.addScaledVector(_d, -into);
      }
      f.socketPrev.copy(socket);
      if (f.hangTime > WIRE_GRACE && f.tension > T.wireTearAccel) {
        this.rip(f, f.socketVel.clone().add(f.vel));
        continue;
      }

      // Turn with the swing: by how the wire's direction changed since the last update. Setting
      // the shortest turn from the lens axis to the wire afresh each frame instead is unstable
      // when the wire points nearly opposite the lens (a headlight trailing back behind its
      // socket as the car drives on): its roll flips about and the lamp spins wildly.
      // Close to its socket the wire is slack and its direction means little (a centimetre swings
      // it round): the turn fades out there, from half the wire's length in.
      _d.subVectors(f.pos, socket);
      const reach = _d.length();
      if (reach > 1e-4) {
        _d.divideScalar(reach);
        const follow = THREE.MathUtils.smoothstep(reach, SLACK_FROM * T.wireLength, SLACK_TO * T.wireLength);
        f.group.quaternion.premultiply(_turn.setFromUnitVectors(f.wireDir, _d).slerp(IDENTITY, 1 - follow));
        f.wireDir.copy(_d);
      }
      f.group.position.copy(f.pos);
      f.wire!.set(socket, this.tieOf(f), T.wireLength);
    }
  }

  /** After the car is teleported: dangling fixtures re-hang at rest instead of being yanked off. */
  teleport(): void {
    for (const f of this.fixtures) if (f.state === 'dangling') f.snap = true;
  }

  /** Removes fixtures that hang outside the car root (the rest go with the root). */
  dispose(): void {
    for (const f of this.fixtures) {
      if (f.state !== 'dangling') continue;
      this.scene.remove(f.group);
      f.group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      this.removeWire(f);
    }
  }

  private mounted(f: Fixture): boolean {
    return f.state === 'intact' || f.state === 'smashed';
  }

  private smash(f: Fixture, velocityAt: (world: THREE.Vector3) => THREE.Vector3): void {
    f.state = 'smashed';
    f.lens.material = f.smashed ?? this.smashedLens[f.kind];
    breakLens(f.lens, f.normal, f.kind === 'head', !!f.inside);
    if (f.inside) f.inside.visible = true;
    f.bulbAlive = Math.random() < BULB_SURVIVES;
    this.root.updateMatrixWorld();
    const pos = f.lens.geometry.getAttribute('position');
    const points: THREE.Vector3[] = [];
    for (let i = 0; i < SHARD_COUNT; i++) {
      points.push(new THREE.Vector3().fromBufferAttribute(pos, Math.floor(Math.random() * pos.count)).applyMatrix4(f.lens.matrixWorld));
    }
    const at = f.group.getWorldPosition(new THREE.Vector3());
    const outward = f.normal.clone().transformDirection(this.root.matrixWorld).setY(0.4).normalize();
    this.debris.shatter(points, velocityAt(at), outward, SHARD_TINT[f.kind]);
  }

  /**
   * @param violence how hard it was knocked out, 0 (only just) .. 1 (see lightSnapChanceHard)
   */
  private dropOut(f: Fixture, velocityAt: (world: THREE.Vector3) => THREE.Vector3, violence: number): void {
    // Whole, it comes out whole only by chance (see WHOLE_POP).
    if (f.state === 'intact' && Math.random() >= WHOLE_POP) this.smash(f, velocityAt);
    f.state = 'dangling';
    this.snapSocket(f);
    this.root.updateMatrixWorld();
    this.scene.attach(f.group);
    // Starts just outside the body, leaving with the car's velocity there plus a small pop.
    const out = f.normal.clone().transformDirection(this.root.matrixWorld);
    const socket = this.root.localToWorld(new THREE.Vector3().copy(f.socketNow));
    f.pos.copy(socket).addScaledVector(out, f.radius + 0.01);
    this.keepOutside(f);
    const v = velocityAt(f.pos).addScaledVector(out, 1.5);
    const T = this.tuning;
    if (Math.random() < T.lightSnapChance + (T.lightSnapChanceHard - T.lightSnapChance) * violence) {
      // Not every light hangs on: some snap clean off.
      f.group.position.copy(f.pos);
      this.rip(f, v);
      return;
    }
    // Its velocity relative to the socket: the pop, and the car's turning between them.
    f.socketVel.copy(velocityAt(socket));
    f.vel.subVectors(v, f.socketVel);
    f.socketPrev.copy(socket);
    // Hangs lens-out along the wire to start with; from here on it turns with the swing.
    f.wireDir.subVectors(f.pos, socket).normalize();
    f.group.quaternion.setFromUnitVectors(f.normal, f.wireDir);
    f.fresh = true;
    f.hangTime = 0;
    f.wireDamage = 0;
    f.tension = 0;
    f.group.position.copy(f.pos);
    f.wire = new HangingWire();
    f.wire.set(f.socketPrev, this.tieOf(f), T.wireLength);
    this.scene.add(f.wire.mesh);
  }

  /** Where dangling `f`'s wire comes out of it now (world; see LightFixtureDef.tie). */
  private tieOf(f: Fixture): THREE.Vector3 {
    if (f.tie) _tie.copy(f.tie);
    else _tie.copy(f.normal).multiplyScalar(-WIRE.behind);
    return _tie.applyQuaternion(f.group.quaternion).add(f.group.position);
  }

  /**
   * Lays an empty socket patch flat on the body surface it belongs to. Following its rest
   * point through crush and dents isn't enough once it's visible: the panel around it is
   * coarser (long side strips, crumple wrinkles), so the patch would sink behind it or float.
   */
  private snapSocket(f: Fixture): void {
    if (!f.socket) return;
    _ray.origin.copy(f.socketNow).addScaledVector(f.normal, SOCKET_RAY_START);
    _ray.direction.copy(f.normal).negate();
    const normal = _n;
    if (!this.castNear(f, _w, normal)) return;
    if (normal.dot(f.normal) < 0) normal.negate();
    f.socketNow.copy(_w).addScaledVector(normal, SOCKET_LIFT);
    f.socket.position.copy(f.socketNow);
    f.socket.quaternion.setFromUnitVectors(f.normal, normal);
    this.bendSocket(f, normal);
  }

  /**
   * Bends an empty socket patch onto the panel under it, so it follows a curved or dented panel
   * instead of lying flat across it: each of its points is laid SOCKET_LIFT over the panel straight
   * under it (along `out`, car-local). A point with no panel under it (past a crumpled edge) is
   * pulled in to the nearest one that has, so the patch ends at the edge instead of hanging in the
   * air. Only the shell's triangles near the socket are tried (found once), so it's a few dozen
   * rays against a few dozen triangles.
   */
  private bendSocket(f: Fixture, out: THREE.Vector3): void {
    const socket = f.socket!;
    const shape = f.socketShape!;
    socket.updateMatrix();
    _toSocket.copy(socket.matrix).invert();
    const attr = socket.geometry.getAttribute('position') as THREE.BufferAttribute;
    const missed: number[] = [];
    for (let i = 0; i < attr.count; i++) {
      // The point as built, where the patch lies now, car-local; a ray down onto the panel.
      _v.fromArray(shape, i * 3).applyMatrix4(socket.matrix);
      _ray.origin.copy(_v).addScaledVector(out, SOCKET_RAY_START);
      _ray.direction.copy(out).negate();
      if (this.castNear(f, _w)) _v.copy(_w).addScaledVector(out, SOCKET_LIFT);
      else missed.push(i);
      _v.applyMatrix4(_toSocket);
      attr.setXYZ(i, _v.x, _v.y, _v.z);
    }
    if (missed.length > 0 && missed.length < attr.count) {
      for (const i of missed) {
        // The nearest point (as built) that found the panel.
        let best = -1;
        let bestD = Infinity;
        _v.fromArray(shape, i * 3);
        for (let j = 0; j < attr.count; j++) {
          if (missed.includes(j)) continue;
          const d = _v.distanceToSquared(_w.fromArray(shape, j * 3));
          if (d < bestD) {
            bestD = d;
            best = j;
          }
        }
        attr.setXYZ(i, attr.getX(best), attr.getY(best), attr.getZ(best));
      }
    }
    attr.needsUpdate = true;
    socket.geometry.computeBoundingSphere();
  }

  /**
   * Where `_ray` (car-local) first meets the shell within SOCKET_RAY_START × 2, trying only the
   * triangles near `f`'s socket (see nearTrisOf): into `point`, and the face's normal into `normal`.
   * False if it meets none.
   */
  private castNear(f: Fixture, point: THREE.Vector3, normal?: THREE.Vector3): boolean {
    const pos = this.shell.geometry.getAttribute('position') as THREE.BufferAttribute;
    const index = this.shell.geometry.getIndex();
    const offset = this.shell.position;
    let best = SOCKET_RAY_START * 2;
    let found = false;
    for (const t of this.nearTrisOf(f)) {
      _a.fromBufferAttribute(pos, index ? index.getX(t) : t).add(offset);
      _b.fromBufferAttribute(pos, index ? index.getX(t + 1) : t + 1).add(offset);
      _c.fromBufferAttribute(pos, index ? index.getX(t + 2) : t + 2).add(offset);
      if (!_ray.intersectTriangle(_a, _b, _c, false, _hit)) continue;
      const d = _hit.distanceTo(_ray.origin);
      if (d > best) continue;
      best = d;
      found = true;
      point.copy(_hit);
      if (normal) THREE.Triangle.getNormal(_a, _b, _c, normal);
    }
    return found;
  }

  /** The shell's triangles near `f`'s socket as built (see SOCKET_NEAR), by their first corner's place in the index. */
  private nearTrisOf(f: Fixture): number[] {
    if (f.nearTris) return f.nearTris;
    const pos = this.shell.geometry.getAttribute('position') as THREE.BufferAttribute;
    const index = this.shell.geometry.getIndex();
    const corners = index ? index.count : pos.count;
    const key = `${corners}:${f.name}`;
    let tris = nearBySocket.get(key);
    if (!tris) {
      tris = [];
      const offset = this.shell.position;
      // By each triangle's box, not its corners: the side panels are long strips.
      for (let t = 0; t + 2 < corners; t += 3) {
        _box.makeEmpty();
        for (let k = 0; k < 3; k++) _box.expandByPoint(_v.fromBufferAttribute(pos, index ? index.getX(t + k) : t + k).add(offset));
        if (_box.distanceToPoint(f.socketRest) < SOCKET_NEAR) tris.push(t);
      }
      nearBySocket.set(key, tris);
    }
    return (f.nearTris = tris);
  }

  /** Finds the triangles near each socket (see nearTrisOf) now, if no car of this model has: at load, not in a crash. */
  warmSockets(): void {
    for (const f of this.fixtures) if (f.socket) this.nearTrisOf(f);
  }

  /** Keeps a dangling fixture out of its own car's body and above the snow (it has no collider). */
  private keepOutside(f: Fixture): void {
    const local = this.root.worldToLocal(_local.copy(f.pos));
    const reach = this.tuning.wireLength;
    this.outline.pushOut(local, f.radius, f.socketNow, reach);
    // A long lamp (a taillight bar) tilted on its wire would poke its ends in: each end pushed out
    // takes the lamp with it. As it hangs turned at the last update, which is close enough.
    _turnLocal.copy(this.root.quaternion).invert().multiply(f.group.quaternion);
    for (const end of f.endsOwn) {
      _end.copy(end).applyQuaternion(_turnLocal).add(local);
      _endWas.copy(_end);
      this.outline.pushOut(_end, f.radius, f.socketNow, reach + end.length());
      local.add(_end.sub(_endWas));
    }
    this.root.localToWorld(f.pos.copy(local));
    const ground = this.field.heightUnder(f.pos) + f.radius;
    if (f.pos.y < ground) f.pos.y = ground;
  }

  private rip(f: Fixture, velocity: THREE.Vector3): void {
    f.state = 'gone';
    // Its wire torn, a whole lens goes dark.
    if (f.lens.material !== this.smashedLens[f.kind] && f.lens.material !== f.smashed) f.lens.material = this.unlit(f.lens.material as THREE.Material);
    this.removeWire(f);
    const spin = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(10);
    const collider = RAPIER.ColliderDesc.cuboid(f.half.x, f.half.y, f.half.z).setDensity(300).setFriction(0.8);
    this.debris.spawn(f.group, [collider], velocity, spin, 'offACar');
  }

  private removeWire(f: Fixture): void {
    if (!f.wire) return;
    // Its material is shared.
    this.scene.remove(f.wire.mesh);
    f.wire.dispose();
    f.wire = null;
  }
}
