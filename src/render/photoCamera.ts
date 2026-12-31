import * as THREE from 'three';
import type { PointerOrbit } from './pointerOrbit';

/**
 * Feel values for photo mode. Feel-tuned by hand: change freely.
 */
const PHOTO = {
  /**
   * Orbiting (drag): radians per pixel dragged. (A right-drag looks round by `lookSpeed` times the
   * angle a pixel covers instead, so slower the more it's zoomed in: see PhotoCamera.update.)
   */
  orbitTurn: 0.0035,
  lookSpeed: 3,
  /** Looking round on Shift+arrow keys (rad/s). */
  turnSpeed: 1.2,
  /** How far the view tilts up and down (rad): just short of straight up and down. */
  pitchMax: 1.5,
  /**
   * The arrow keys' pan (left/right) and move (up/down: forward/back along the view), scaled by
   * the camera's distance from the car (at least `panNear` m), so they reach further the further
   * out the camera is: metres per second per metre of that distance. (A Shift+drag pans by what it
   * grabbed instead: see PhotoCamera.update.)
   */
  panPerSecond: 0.8,
  panNear: 4,
  /**
   * A drag pans as if what it grabbed were no nearer than `grabNearest` (m), so one close to the
   * lens still pans, and no further than the car (but at least `grabFarthest` m): something far
   * beyond it (distant terrain, the sky) pans as though it were by the car, rather than flinging
   * the camera tens of metres a drag. At 30 m and the normal 60° view, a drag across a 1000 px
   * high canvas pans ≈35 m.
   */
  grabNearest: 0.05,
  grabFarthest: 4,
  /**
   * How long the camera takes to settle after the mouse, keys or wheel move it (s): it covers
   * about two thirds of each move in this time and eases out the rest. 0 follows instantly.
   */
  ease: 0.09,
  /** A move with less than this left to make (m, rad) is done: easing alone never quite ends. */
  done: 1e-4,
  /**
   * Scrolling moves towards (or away from) the point under the mouse, by a share of the way there
   * per scroll unit (a wheel notch is ≈100, which goes ≈14 % of the way). The distance it takes a
   * share of is held between `dollyNearest` and `dollyFarthest` (m), so it still moves right up
   * close, and a point far off (distant terrain, the sky) doesn't fling it: at most ≈8 m a notch.
   */
  dollyPerScroll: 0.0015,
  dollyNearest: 0.5,
  dollyFarthest: 60,
  /** How close the last point scrolled at must still lie to the mouse to be kept (−1..1 screen units: ≈5 px). */
  dollyStillUnder: 0.01,
  /**
   * Looking or following (see PhotoLock), scrolling beside the car goes for the whole car until the
   * mouse moves or rests from scrolling this long (s): on the way in the car grows under the mouse,
   * and a part of it would otherwise take over halfway.
   */
  dollyAnew: 0.5,
  /** Lens zoom: how fast the field of view changes per Shift scroll unit. */
  zoomPerScroll: 0.0015,
  /** Field-of-view limits (degrees, vertical). */
  fovMin: 8,
  fovMax: 100,
  /**
   * Unless it may go under the ground (see FEATURES.groundSection), the camera stays at least this
   * far above it (m), measured at the camera and `groundReach` m around it: the near plane reaches
   * a little below and ahead of the camera, and would cut into the ground (leaving a see-through
   * hole) closer than that, on a slope rising ahead or with a wide lens.
   */
  groundClearance: 0.3,
  groundReach: 0.3,
  /**
   * An orbit that meets the ground slides along it while that takes at most this much tilt per
   * radian swung (1: ground rising up to ≈45° across the swing); steeper, it stops.
   */
  slideSteepest: 1,
  /**
   * Looking at the car (see PhotoLock): while it moves faster than `centreFrom` m/s, the camera
   * brings it in toward the middle of the frame, about two thirds of the way in `centreTime` s.
   */
  centreFrom: 0.5,
  centreTime: 1.2,
  /** Let go of a car it was fixed to (see PhotoLock), the camera levels out: about two thirds of the way in this time (s). */
  levelTime: 0.25,
};

const UP = new THREE.Vector3(0, 1, 0);
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _offset = new THREE.Vector3();
const _hit = new THREE.Vector3();
const _point = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _turned = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _ray = new THREE.Raycaster();

/** A camera move still to be made: what update eases through. */
interface Move {
  /** Looking round (rad). */
  yaw: number;
  pitch: number;
  /** Orbiting round `orbitAt` (rad; see PhotoCamera.orbit). */
  across: number;
  over: number;
  /** Panning along the camera's right and up (m), moving towards `dollyAt` (m), and along the view (m). */
  right: number;
  up: number;
  forward: number;
  ahead: number;
  /** Zoom: the log of the factor the field of view changes by. */
  zoom: number;
}

const still = (): Move => ({ yaw: 0, pitch: 0, across: 0, over: 0, right: 0, up: 0, forward: 0, ahead: 0, zoom: 0 });

/**
 * What the camera keeps to (keys 1 to 4 in photo mode):
 * - `free`: stays where it's left.
 * - `look`: stands where it is and turns to keep the car where it is in the frame, bringing it in
 *   to the middle as it moves.
 * - `follow`: moves with the car, keeping its distance and direction to it (and so the frame).
 * - `fixed`: sits on the car as if bolted to it, turning, tipping and rolling with it.
 * A drag orbits the point under the mouse, and scrolling moves toward it. To look or follow, that's a
 * point on the car: the part under the mouse, which the camera keeps to from then on, or with the
 * mouse beside the car its middle, the whole car again (as does choosing the mode anew). Whatever the
 * mouse and keys change is kept to from then on.
 */
export type PhotoLock = 'free' | 'look' | 'follow' | 'fixed';

/** The car being photographed, with all its parts in it. */
type Subject = THREE.Object3D;

/**
 * Photo mode's free camera, paused or playing: it takes over from wherever the camera is, orbits
 * the point under the mouse (drag), looks round from where it stands (right-drag or Option+drag,
 * or Shift+arrow keys), pans (Shift+drag, keeping the grabbed point under the mouse, or the left
 * and right arrow keys), moves towards and away from the point under the mouse (scroll) or along
 * the view (the up and down arrow keys), and zooms the lens (Shift+scroll). Orbiting and panning
 * move the scene with the mouse, as if dragged; looking round turns the view the way the mouse
 * goes. Every move eases in over a moment (PHOTO.ease)
 * rather than jumping with each mouse event. The field of view is put back on leaving.
 */
export class PhotoCamera {
  /**
   * Which way the camera looks: turned about the vertical, then tilted (rad). Fixed to the car these
   * are in the car's own frame, with whatever roll it had against the car then.
   */
  private yaw = 0;
  private pitch = 0;
  private roll = 0;
  private fov = 60;
  /** The field of view before photo mode, put back on leaving. */
  private normalFov = 60;
  /** How far in front of the lens the current pan grabbed (m), and the canvas's height (px). */
  private grabDepth = 1;
  private grabHeight = 1;
  /** The point the current drag orbits. */
  private readonly orbitAt = new THREE.Vector3();
  /**
   * The point the scroll moves towards, and which way it lay when last scrolled. It's kept while
   * it's still under the mouse (moving straight at it leaves it there), so a steady scroll looks
   * for it only once.
   */
  private readonly dollyAt = new THREE.Vector3(Infinity, Infinity, Infinity);
  private readonly dollyDir = new THREE.Vector3();
  /** Moves made with the mouse and keys that the camera hasn't caught up with yet. */
  private pending = still();
  /**
   * Whether turning is held off: while it's set, the drags that look round or orbit pan instead,
   * Shift+arrow keys do nothing, and what's still easing in of a turn stops. Set while the camera is under the ground,
   * where the view is drawn from behind the cut and turning swings it about (see GroundSection).
   */
  noTurning = false;
  private readonly step = still();
  /** What the camera keeps to (see PhotoLock). */
  lock: PhotoLock = 'free';
  /** Looking or following: the point on the car it keeps to (car-local; its middle for the whole car), and where that is now. */
  private readonly part = new THREE.Vector3();
  private readonly partAt = new THREE.Vector3();
  /** Scrolling beside the car: where the mouse was, and how long since (s; see PHOTO.dollyAnew). */
  private readonly besideAt = new THREE.Vector2(Infinity, Infinity);
  private sinceScroll = Infinity;
  /** Locked: where that point lies in the view (as a look's yaw and pitch, rad), and the camera's offset from it (m; fixed to the car, from its middle and in its own frame). */
  private aimYaw = 0;
  private aimPitch = 0;
  private readonly offset = new THREE.Vector3();
  /** Where the car was last frame, for how fast it moves, and how it was turned. */
  private readonly lastSubject = new THREE.Vector3();
  private readonly lastTurn = new THREE.Quaternion();
  /** The frame the camera turns in: the car's while fixed to it, else the world's. */
  private readonly frame = new THREE.Quaternion();

  /**
   * @param surfaceAt what's under a screen point, and where (written into `out`), or null for open sky (see Stage.surfaceAt)
   */
  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly pointer: PointerOrbit,
    private readonly surfaceAt: (ndc: THREE.Vector2, out: THREE.Vector3) => THREE.Object3D | null,
    /** The ground's height at (x, z) to keep the camera above, or null to let it go under. */
    private readonly groundAt: ((x: number, z: number) => number) | null,
  ) {}

  /** Takes over from the camera where it stands, looking where it looks. */
  begin(): void {
    this.camera.getWorldDirection(_forward);
    this.yaw = Math.atan2(-_forward.x, -_forward.z);
    this.pitch = THREE.MathUtils.clamp(Math.asin(_forward.y), -PHOTO.pitchMax, PHOTO.pitchMax);
    this.normalFov = this.fov = this.camera.fov;
    this.grabHeight = this.pointer.height;
    this.pending = still();
    this.dollyAt.set(Infinity, Infinity, Infinity);
    this.lock = 'free';
    this.frame.identity();
    this.roll = 0;
  }

  /** Keeps the camera to the whole car from here on as `lock` says, starting from the shot as it is. */
  setLock(lock: PhotoLock, subject: Subject): void {
    this.lock = lock;
    this.part.set(0, 0, 0);
    this.besideAt.set(Infinity, Infinity);
    if (lock === 'fixed') this.frame.copy(subject.quaternion);
    else this.frame.identity();
    // The same view, told in the new frame.
    _turned.copy(this.frame).invert().multiply(this.camera.quaternion);
    _euler.setFromQuaternion(_turned, 'YXZ');
    [this.pitch, this.yaw, this.roll] = [_euler.x, _euler.y, _euler.z];
    this.lastSubject.copy(subject.position);
    this.lastTurn.copy(subject.quaternion);
    this.keep(subject.position);
  }

  /** Puts the field of view back. */
  end(): void {
    this.camera.fov = this.normalFov;
    this.camera.updateProjectionMatrix();
  }

  /**
   * @param dt real time (s)
   * @param turn left/right from the keys (−1..1, left is +1: pans left)
   * @param tilt up/down from the keys (−1..1, up is +1: moves forward)
   * @param shift Shift held: the keys look round instead (left looks left, up looks up)
   * @param car what's being photographed: the keys' pan and move speed up with
   *   distance from it, and a grab of open sky takes its distance
   */
  update(dt: number, turn: number, tilt: number, shift: boolean, car: Subject): void {
    const P = PHOTO;
    const cam = this.camera;
    const input = this.pointer.take(dt);
    // Keep to the car where it has gone since: carried along with it, or turned to it.
    const locked = this.lock === 'look' || this.lock === 'follow';
    const fixed = this.lock === 'fixed';
    if (fixed) this.ride(car);
    else if (this.roll !== 0) {
      this.roll *= Math.exp(-dt / P.levelTime);
      if (Math.abs(this.roll) < 1e-4) this.roll = 0;
    }
    // What it keeps to: the car, or a part of it carried along as the car turns.
    const subject = this.partAt.copy(this.part).applyQuaternion(car.quaternion).add(car.position);
    // Lifted clear of the ground first, so the turn to the car makes up for it.
    if (this.lock === 'follow') {
      cam.position.copy(subject).add(this.offset);
      this.keepAboveGround();
    }
    if (this.lock === 'look' && dt > 0 && car.position.distanceTo(this.lastSubject) / dt > P.centreFrom) {
      const share = 1 - Math.exp(-dt / P.centreTime);
      this.aimYaw -= this.aimYaw * share;
      this.aimPitch -= this.aimPitch * share;
    }
    this.lastSubject.copy(car.position);
    this.lastTurn.copy(car.quaternion);
    if (locked) this.aim(subject);
    // New grabs, of the scene as it stood when the mouse went down: how deep a pan grabbed, and the
    // point an orbit turns round (open sky: as far off as the car, along the mouse's ray).
    if (input.grab || input.dragGrab) cam.getWorldDirection(_forward);
    const subjectDistance = cam.position.distanceTo(car.position);
    // The car has moved since it was last drawn: what the mouse points at goes by where it is now.
    if (input.grab || input.dragGrab || input.scrollAt) car.updateMatrixWorld(true);
    // Under the ground, where turning is held off, every drag pans (see noTurning).
    const panGrab = input.grab ?? (this.noTurning ? input.dragGrab : null);
    if (panGrab) {
      const hit = this.surfaceAt(panGrab.ndc, _hit);
      const depth = hit ? _hit.sub(cam.position).dot(_forward) : subjectDistance;
      this.grabDepth = THREE.MathUtils.clamp(depth, P.grabNearest, Math.max(P.grabFarthest, subjectDistance));
      this.grabHeight = panGrab.height;
    }
    // Locked, every orbit turns round the car or the part it grabbed, wherever that has got to.
    if (locked) {
      const looks = input.lookX !== 0 || input.lookY !== 0;
      if (input.dragGrab && !looks && !this.noTurning && !this.pick(input.dragGrab.ndc, car)) this.pointer.unmark();
      this.orbitAt.copy(subject);
    } else if (input.dragGrab) {
      if (!this.surfaceAt(input.dragGrab.ndc, this.orbitAt)) {
        _ray.setFromCamera(input.dragGrab.ndc, cam);
        _ray.ray.at(subjectDistance, this.orbitAt);
      }
    }

    // Look round: a right-drag turns the view the way the mouse goes (see PHOTO.lookSpeed);
    // Shift+keys look the way they point.
    const m = this.pending;
    const lookTurn = (P.lookSpeed * THREE.MathUtils.degToRad(this.fov)) / this.pointer.height;
    const keyTurn = shift ? P.turnSpeed * dt : 0;
    m.yaw += -input.lookX * lookTurn + turn * keyTurn;
    m.pitch += -input.lookY * lookTurn + tilt * keyTurn;

    // Orbit: the camera swings round the grabbed point as one piece (it stays where it is on
    // screen), the scene turning with the mouse.
    m.across -= input.dx * P.orbitTurn;
    m.over -= input.dy * P.orbitTurn;
    if (this.noTurning) m.yaw = m.pitch = m.across = m.over = 0;

    // Pan: a drag keeps what it grabbed under the mouse (it moves one pixel's width at that depth
    // per pixel), but a right-drag moves the camera the way the mouse goes, as its look does; the
    // arrow keys slide it left and right, and move it forward and back.
    const pan = (this.grabDepth * 2 * Math.tan(THREE.MathUtils.degToRad(this.fov) / 2)) / this.grabHeight;
    const panKeys = shift ? 0 : Math.max(P.panNear, subjectDistance) * P.panPerSecond * dt;
    const panX = input.panX + (this.noTurning ? input.dx - input.lookX : 0);
    const panY = input.panY + (this.noTurning ? input.dy - input.lookY : 0);
    m.right -= panX * pan + turn * panKeys;
    m.up += panY * pan;
    m.ahead += tilt * panKeys;

    // Towards or away from the point under the mouse, taking a share of the way there that's left
    // once what's pending is made; and the lens zoom (Shift+scroll up narrows the view).
    this.sinceScroll += dt;
    if (input.scrollAt) {
      // Locked to a part of the car, that's where it has got to; to the whole car, there's no point to keep.
      if (locked) this.dollyAt.copy(subject);
      const point = !locked || this.part.lengthSq() > 0;
      _hit.copy(this.dollyAt).project(cam);
      const under = point && _hit.z < 1 && Math.hypot(_hit.x - input.scrollAt.x, _hit.y - input.scrollAt.y) < P.dollyStillUnder;
      // Locked, scrolling moves toward the part under the mouse, or beside the car toward its middle.
      if (locked) {
        const beside = this.sinceScroll < P.dollyAnew && input.scrollAt.distanceTo(this.besideAt) < P.dollyStillUnder;
        if (!beside && !under) {
          if (this.pick(input.scrollAt, car)) this.besideAt.set(Infinity, Infinity);
          else this.besideAt.copy(input.scrollAt);
        }
        this.dollyAt.copy(subject);
      } else if (!under) {
        if (!this.surfaceAt(input.scrollAt, this.dollyAt)) {
          _ray.setFromCamera(input.scrollAt, cam);
          _ray.ray.at(subjectDistance, this.dollyAt);
        }
      }
      _offset.subVectors(this.dollyAt, cam.position);
      const way = THREE.MathUtils.clamp(_offset.length() - m.forward, P.dollyNearest, P.dollyFarthest);
      m.forward += way * (1 - Math.exp(input.scroll * P.dollyPerScroll));
      this.dollyDir.copy(_offset).normalize();
      this.sinceScroll = 0;
    }
    m.zoom += input.shiftScroll * P.zoomPerScroll;

    // Make this frame's share of what's pending.
    const share = P.ease > 0 ? 1 - Math.exp(-dt / P.ease) : 1;
    const d = this.step;
    for (const key of Object.keys(m) as (keyof Move)[]) {
      d[key] = Math.abs(m[key]) < P.done ? m[key] : m[key] * share;
      m[key] -= d[key];
    }
    this.yaw += d.yaw;
    this.pitch = THREE.MathUtils.clamp(this.pitch + d.pitch, -P.pitchMax, P.pitchMax);
    if (d.across !== 0 || d.over !== 0) this.orbit(d.across, d.over);
    this.place();
    _right.setFromMatrixColumn(cam.matrixWorld, 0);
    _up.setFromMatrixColumn(cam.matrixWorld, 1);
    cam.getWorldDirection(_forward);
    cam.position.addScaledVector(_right, d.right).addScaledVector(_up, d.up).addScaledVector(this.dollyDir, d.forward).addScaledVector(_forward, d.ahead);
    this.fov = THREE.MathUtils.clamp(this.fov * Math.exp(d.zoom), P.fovMin, P.fovMax);
    this.keepAboveGround();
    this.place();
    // Moved by hand: that's the shot to keep from now on. (Not otherwise, so the frame doesn't
    // creep with what aim leaves over, and the ground lifting the camera clear doesn't stick.)
    if ((locked || fixed) && Object.values(d).some((v) => v !== 0)) this.keep(subject);
  }

  /**
   * Looking or following: keeps to the part of the car under `ndc` from here on, or to the whole car
   * where that's beside it (false), without changing the shot.
   */
  private pick(ndc: THREE.Vector2, car: Subject): boolean {
    let on = this.surfaceAt(ndc, _hit);
    while (on && on !== car) on = on.parent;
    if (on) this.part.copy(_hit).sub(car.position).applyQuaternion(_turned.copy(car.quaternion).invert());
    else this.part.set(0, 0, 0);
    this.partAt.copy(this.part).applyQuaternion(car.quaternion).add(car.position);
    this.keep(this.partAt);
    return on !== null;
  }

  /** Locked: takes the shot as it now is as the one to keep (where `subject` lies in it, and the offset). */
  private keep(subject: THREE.Vector3): void {
    this.place();
    this.offset.subVectors(this.camera.position, subject).applyQuaternion(_turned.copy(this.frame).invert());
    [this.aimYaw, this.aimPitch] = this.lookOf(subject);
  }

  /** Fixed to the car: goes where it has gone and turns as it has turned, with the points the mouse holds on to. */
  private ride(car: Subject): void {
    const cam = this.camera;
    // How it has turned since the last frame.
    _turned.copy(this.lastTurn).invert().premultiply(car.quaternion);
    this.orbitAt.sub(this.lastSubject).applyQuaternion(_turned).add(car.position);
    // (Nothing scrolled at yet: it's nowhere.)
    if (Number.isFinite(this.dollyAt.x)) this.dollyAt.sub(this.lastSubject).applyQuaternion(_turned).add(car.position);
    this.dollyDir.applyQuaternion(_turned);
    this.frame.copy(car.quaternion);
    cam.position.copy(this.offset).applyQuaternion(this.frame).add(car.position);
    this.keepAboveGround();
    this.place();
  }

  /**
   * Turns the camera so `subject` lies where it's kept in the view (aimYaw, aimPitch). Turning
   * about the vertical isn't quite turning about the view's own up when it's tilted, so it closes
   * in over a few steps.
   */
  private aim(subject: THREE.Vector3): void {
    for (let i = 0; i < 4; i++) {
      this.place();
      const [yaw, pitch] = this.lookOf(subject);
      this.yaw += yaw - this.aimYaw;
      this.pitch = THREE.MathUtils.clamp(this.pitch + pitch - this.aimPitch, -PHOTO.pitchMax, PHOTO.pitchMax);
    }
    this.place();
  }

  /**
   * Where `point` lies in the view, as the yaw and pitch (rad) of the camera's own look at it, held
   * level: what's left of a roll (see PHOTO.levelTime) spins the view about its middle, no more.
   */
  private lookOf(point: THREE.Vector3): [number, number] {
    _turned.setFromEuler(_euler.set(this.pitch, this.yaw, 0, 'YXZ')).invert();
    const v = _point.subVectors(point, this.camera.position).applyQuaternion(_turned).normalize();
    return [Math.atan2(-v.x, -v.z), Math.asin(THREE.MathUtils.clamp(v.y, -1, 1))];
  }

  /** Lifts the camera clear of the ground, unless it may go under (see groundAt). */
  private keepAboveGround(): void {
    const { x, y, z } = this.camera.position;
    this.camera.position.y = Math.max(y, this.lowest(x, z));
  }

  /** The lowest the camera may be at (x, z): its clearance over the ground (−∞ if it may go under). */
  private lowest(x: number, z: number): number {
    if (!this.groundAt) return -Infinity;
    const r = PHOTO.groundReach;
    const ground = Math.max(this.groundAt(x, z), this.groundAt(x + r, z), this.groundAt(x - r, z), this.groundAt(x, z + r), this.groundAt(x, z - r));
    return ground + PHOTO.groundClearance;
  }

  /**
   * Swings the camera round `orbitAt` as one piece: `across` (rad) about the vertical, `over` (rad)
   * about its own right-hand axis (positive tilts it up), held to the tilt limits. It never swings
   * into the ground (lifting it out afterwards would move the point off its place on screen): a
   * swing that would is tilted up just enough to stay clear, so the camera slides along the
   * ground, unless that takes more than `slideSteepest` of tilt per radian swung (the ground
   * rises too steeply across the swing), where it doesn't happen.
   */
  private orbit(across: number, over: number): void {
    const P = PHOTO;
    const cam = this.camera;
    const tilt = this.heldTilt(over);
    // How far clear of the ground the camera is now: a swing may not leave it less clear than
    // this, where that's below its clearance (so one that's already low can still swing up).
    const clear = Math.min(0, cam.position.y - this.lowest(cam.position.x, cam.position.z));
    const fits = (lean: number) => this.swung(across, lean).y - this.lowest(_point.x, _point.z) >= clear;
    let lean = tilt;
    if (!fits(lean)) {
      // Slide: tilt the swing toward lifting the camera, by as little as keeps it clear.
      const most = P.slideSteepest * (Math.abs(across) + Math.abs(tilt));
      const up = this.swung(across, this.heldTilt(tilt + most)).y;
      const down = this.swung(across, this.heldTilt(tilt - most)).y;
      const lift = up >= down ? 1 : -1;
      const furthest = this.heldTilt(tilt + lift * most);
      if (!fits(furthest)) return;
      let near = tilt;
      let far = furthest;
      for (let i = 0; i < 10; i++) {
        const mid = (near + far) / 2;
        if (fits(mid)) far = mid;
        else near = mid;
      }
      lean = far;
    }
    cam.position.copy(this.swung(across, lean));
    this.pitch += lean;
    this.yaw += across;
  }

  /** `over` (rad) held so the tilt stays within its limits: what's left of it. */
  private heldTilt(over: number): number {
    return THREE.MathUtils.clamp(this.pitch + over, -PHOTO.pitchMax, PHOTO.pitchMax) - this.pitch;
  }

  /** Where swinging round `orbitAt` by `turn` and `lean` (rad) takes the camera (in _point). */
  private swung(turn: number, lean: number): THREE.Vector3 {
    _offset.subVectors(this.camera.position, this.orbitAt);
    _right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).applyQuaternion(this.frame);
    _axis.copy(UP).applyQuaternion(this.frame);
    _offset.applyAxisAngle(_right, lean).applyAxisAngle(_axis, turn);
    return _point.addVectors(this.orbitAt, _offset);
  }

  private place(): void {
    this.camera.rotation.set(this.pitch, this.yaw, this.roll, 'YXZ');
    this.camera.quaternion.premultiply(this.frame);
    if (this.camera.fov !== this.fov) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
  }
}
