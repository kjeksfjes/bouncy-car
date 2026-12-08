import * as THREE from 'three';
import { turnOnto, type AiDebug } from '../vehicle/aiDriver';
import type { PathPoint } from '../vehicle/woodsPath';

/**
 * Looks of the autopilot's debug view (Shift+P), drawn as flat strips on the ground.
 * - The headings it tries each frame: a strip each, along the turn onto it (AiDebug.fanCurve), as
 *   far as it runs clear (`clear`, `limit` where
 *   crests that way would slow it, or `blocked` where a tree stops it), `fanWidth` m wide; the one it
 *   steers for in `chosen`, `chosenLength` m out (no further than it looks), ending in an arrow head
 *   `chosenHead` m long and as wide, built on the stem's end corners: one shape, no seam or overlap.
 * - The long-range route: `route`, `routeLength` m out.
 * - The woods planner: the squares it looked at (open ones as faint `free` dots, `freeSize` m
 *   across; ones a trunk blocks as `wall` squares, `wallSize` m), the path (`path`, `pathWidth` m
 *   wide) and where it ends (a `goalSize` m square).
 * - The cairn it's going for: a `cairn` ring; cars pulling it toward them: `pull` rings (pushing
 *   it off: `push`), `ring` m round, thicker the harder they pull.
 * - What ahead holds its speed down (AiDebug.limit): a `limit` bar across its way there,
 *   `limitLength` m long and `limitWidth` m wide.
 * - By the car, a ticker (the HUD's #ai-reason) of what mainly sets the way it's going
 *   (AiDebug.reason): the newest line nearest the car, `labelGap` px off a box `carBox` m round it
 *   (half width, half height, half length), over it on screen, or under it in the map view (which
 *   looks straight down). Each new reason pops in in the newest's place; the older ones slide a
 *   `tickerStep` px slot further off (the one it replaced fading in from nothing as it goes), fainter
 *   the older (`tickerFade`, one per line shown). How fast is the stylesheet's transition on
 *   #ai-reason's lines. A reason has to hold for `tickerHold` s to get a line, so a flicker doesn't
 *   flood it.
 * - Where the car has been: a `trail` strip `trailWidth` m wide, a point each `trailSpacing` m
 *   while the view is on, the last `trailLength` m of it; a jump of more than `trailBreak` m (a
 *   reset, a new car) breaks it rather than drawing across. It stays (hidden) while the view is off.
 * Everything sits `lift` m over the ground and is sampled every `step` m along a strip.
 */
const LOOK = {
  fanWidth: 0.15,
  clear: new THREE.Color(0xffe14d),
  blocked: new THREE.Color(0xff4b2b),
  chosen: new THREE.Color(0xffffff),
  chosenWidth: 0.45,
  chosenLength: 12,
  chosenHead: 1.8,
  route: new THREE.Color(0x1f6fff),
  routeLength: 60,
  routeWidth: 0.8,
  free: { colour: 0xffffff, size: 0.35, opacity: 0.35 },
  wall: { colour: 0xff2d2d, size: 0.9, opacity: 0.8 },
  path: new THREE.Color(0x1f6fff),
  pathWidth: 0.7,
  goalSize: 2.4,
  cairn: new THREE.Color(0xd946ef),
  pull: new THREE.Color(0x1f6fff),
  push: new THREE.Color(0xff4b2b),
  ring: 3.2,
  limit: new THREE.Color(0xff8a00),
  limitLength: 3.6,
  limitWidth: 0.6,
  labelGap: 10,
  tickerStep: 26,
  tickerFade: [1, 0.75, 0.55, 0.4, 0.25],
  tickerHold: 0.25,
  carBox: [1, 0.8, 2.4],
  lift: 0.25,
  step: 2,
  opacity: 0.85,
  maxSquares: 9000,
  trail: 0x22d3ee,
  trailWidth: 0.6,
  trailSpacing: 1.5,
  trailLength: 1500,
  trailBreak: 20,
};

/** The trail's most segments, and the floats a segment (two triangles) takes. */
const TRAIL_SEGMENTS = Math.ceil(LOOK.trailLength / LOOK.trailSpacing);
const SEGMENT_FLOATS = 18;

/** Strips and squares over the ground showing what the autopilot weighs (see AiDebug). */
export class AiDebugView {
  private readonly strips = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: LOOK.opacity, depthWrite: false, side: THREE.DoubleSide }),
  );
  /** The planner's squares: open, and blocked by a trunk. */
  private readonly free: THREE.InstancedMesh;
  private readonly wall: THREE.InstancedMesh;
  private plans = -1;
  /** The ticker (see LOOK), its lines newest first, and the reason waiting to hold long enough for one. */
  private readonly tag = document.getElementById('ai-reason')!;
  private readonly lines: HTMLElement[] = [];
  private waiting = '';
  private waitingSince = 0;
  /** Which side of the car the ticker was on (lines run off upward over it, downward under it). */
  private under = false;
  private readonly corner = new THREE.Vector3();
  private readonly positions: number[] = [];
  private readonly colours: number[] = [];
  /** The last strip's end corners, on its left and its right (see arrowHead). */
  private stripEnd: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
  ];
  /** Where the car has been (see LOOK.trail): its segments, and the last point (null after a break). */
  private readonly trail: THREE.Mesh;
  private readonly trailFloats = new Float32Array(TRAIL_SEGMENTS * SEGMENT_FLOATS);
  private trailCount = 0;
  private trailLast: THREE.Vector3 | null = null;

  constructor(
    scene: THREE.Scene,
    private readonly heightAt: (x: number, z: number) => number,
  ) {
    this.strips.frustumCulled = false;
    this.strips.renderOrder = 11;
    const squares = ({ colour, size, opacity }: { colour: number; size: number; opacity: number }) => {
      const mesh = new THREE.InstancedMesh(
        new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity, depthWrite: false }),
        LOOK.maxSquares,
      );
      mesh.frustumCulled = false;
      mesh.renderOrder = 10;
      mesh.count = 0;
      return mesh;
    };
    this.free = squares(LOOK.free);
    this.wall = squares(LOOK.wall);
    const trail = new THREE.BufferGeometry();
    trail.setAttribute('position', new THREE.BufferAttribute(this.trailFloats, 3).setUsage(THREE.DynamicDrawUsage));
    trail.setDrawRange(0, 0);
    this.trail = new THREE.Mesh(
      trail,
      new THREE.MeshBasicMaterial({ color: LOOK.trail, transparent: true, opacity: LOOK.opacity, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.trail.frustumCulled = false;
    this.trail.renderOrder = 9;
    this.strips.visible = this.free.visible = this.wall.visible = this.trail.visible = false;
    scene.add(this.trail, this.free, this.wall, this.strips);
  }

  /**
   * Draws `debug` round the car (`car`, its model's root), with the woods path it follows (if any),
   * seen through `camera`; the ticker under the car when `fromAbove` (the map view). Null hides it
   * all and empties the ticker.
   */
  update(debug: AiDebug | null, path: readonly PathPoint[] | null, car: THREE.Object3D, camera: THREE.Camera, fromAbove: boolean): void {
    this.strips.visible = this.free.visible = this.wall.visible = this.trail.visible = debug !== null;
    this.tag.classList.toggle('visible', debug !== null);
    if (debug) this.extendTrail(car.position.x, car.position.z);
    if (!debug) {
      if (this.lines.length) this.tag.replaceChildren();
      this.lines.length = 0;
      return;
    }
    const at = car.position;
    const L = LOOK;
    this.positions.length = 0;
    this.colours.length = 0;
    const ray = (yaw: number, length: number, width: number, colour: THREE.Color) => {
      const points: PathPoint[] = [];
      for (let d = 0; ; d += L.step) {
        const along = Math.min(d, length);
        points.push({ x: at.x - Math.sin(yaw) * along, z: at.z - Math.cos(yaw) * along });
        if (along >= length) break;
      }
      this.strip(points, width, colour);
    };

    if (path) {
      this.strip(path, L.pathWidth, L.path);
      const end = path[path.length - 1];
      const r = L.goalSize / 2;
      this.strip([{ x: end.x - r, z: end.z }, { x: end.x + r, z: end.z }], L.goalSize, L.path);
    } else {
      ray(debug.route, L.routeLength, L.routeWidth, L.route);
      for (const { yaw, clear, bumpy } of debug.fan) {
        const points: PathPoint[] = [{ x: at.x, z: at.z }];
        turnOnto(at.x, at.z, debug.fanFrom, yaw, debug.fanCurve, L.step, Math.min(clear, debug.look), (x, z) => void points.push({ x, z }));
        this.strip(points, L.fanWidth, clear < debug.look ? L.blocked : bumpy ? L.limit : L.clear);
      }
    }
    const reach = Math.min(debug.look, L.chosenLength);
    ray(debug.chosen, reach - L.chosenHead, L.chosenWidth, L.chosen);
    this.arrowHead(debug.chosen, L.chosen);
    if (debug.cairn) this.ring(debug.cairn.x, debug.cairn.z, L.ring, 0.5, L.cairn);
    for (const c of debug.company) this.ring(c.x, c.z, L.ring, 0.1 + 0.4 * Math.abs(c.pull), c.pull > 0 ? L.pull : L.push);
    if (debug.limit) {
      const { x, z } = debug.limit;
      const half = L.limitLength / 2;
      const across = { x: Math.cos(debug.chosen) * half, z: -Math.sin(debug.chosen) * half };
      this.strip([{ x: x - across.x, z: z - across.z }, { x: x + across.x, z: z + across.z }], L.limitWidth, L.limit);
    }
    this.tick(debug.reason, fromAbove);
    this.placeTag(car, camera, fromAbove);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colours, 3));
    this.strips.geometry.dispose();
    this.strips.geometry = geometry;

    // The planner's squares only change with a new plan, and only show in the woods.
    if (!path) this.free.count = this.wall.count = 0;
    else if (debug.plans !== this.plans) {
      this.plans = debug.plans;
      const m = new THREE.Matrix4();
      this.free.count = this.wall.count = 0;
      for (const s of debug.squares) {
        const mesh = s.blocked ? this.wall : this.free;
        if (mesh.count >= L.maxSquares) continue;
        m.makeTranslation(s.x, this.heightAt(s.x, s.z) + L.lift * 0.6, s.z);
        mesh.setMatrixAt(mesh.count++, m);
      }
      this.free.instanceMatrix.needsUpdate = this.wall.instanceMatrix.needsUpdate = true;
    }
  }

  /** Adds the car's spot (x, z) to the trail once it's LOOK.trailSpacing m on from the last (see LOOK.trail). */
  private extendTrail(x: number, z: number): void {
    const L = LOOK;
    const last = this.trailLast;
    const gap = last ? Math.hypot(x - last.x, z - last.z) : Infinity;
    if (last && gap < L.trailSpacing) return;
    const y = this.heightAt(x, z) + L.lift;
    if (!last || gap > L.trailBreak) {
      this.trailLast = new THREE.Vector3(x, y, z);
      return;
    }
    // Full: the oldest tenth goes.
    const f = this.trailFloats;
    if (this.trailCount === TRAIL_SEGMENTS) {
      const drop = Math.ceil(TRAIL_SEGMENTS / 10);
      f.copyWithin(0, drop * SEGMENT_FLOATS);
      this.trailCount -= drop;
    }
    const nx = (-(z - last.z) / gap) * L.trailWidth * 0.5;
    const nz = ((x - last.x) / gap) * L.trailWidth * 0.5;
    const quad = [
      last.x - nx, last.y, last.z - nz,
      last.x + nx, last.y, last.z + nz,
      x + nx, y, z + nz,
      last.x - nx, last.y, last.z - nz,
      x + nx, y, z + nz,
      x - nx, y, z - nz,
    ];
    f.set(quad, this.trailCount * SEGMENT_FLOATS);
    this.trailCount++;
    const geometry = this.trail.geometry;
    geometry.setDrawRange(0, this.trailCount * 6);
    geometry.getAttribute('position').needsUpdate = true;
    last.set(x, y, z);
  }

  /** Adds a ring `radius` m round (x, z), its band `width` m wide. */
  private ring(x: number, z: number, radius: number, width: number, colour: THREE.Color): void {
    const points: PathPoint[] = [];
    for (let k = 0; k <= 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      points.push({ x: x + Math.cos(a) * radius, z: z + Math.sin(a) * radius });
    }
    this.strip(points, width, colour);
  }

  /**
   * Puts the ticker by the car on screen: the newest line just over it, or just under it when
   * `under` (kept on screen; hidden when the car is behind the camera).
   */
  private placeTag(car: THREE.Object3D, camera: THREE.Camera, under: boolean): void {
    const tag = this.tag;
    const L = LOOK;
    const [hx, hy, hz] = L.carBox;
    // The camera has moved since the last render, which is what updates its matrices.
    car.updateMatrixWorld();
    camera.updateMatrixWorld();
    let x = 0;
    let top = Infinity;
    let bottom = -Infinity;
    let seen = 0;
    for (let k = 0; k < 8; k++) {
      this.corner.set(k & 1 ? hx : -hx, k & 2 ? hy : -hy, k & 4 ? hz : -hz).applyMatrix4(car.matrixWorld).project(camera);
      if (this.corner.z > 1) continue;
      seen++;
      x += this.corner.x;
      top = Math.min(top, -this.corner.y);
      bottom = Math.max(bottom, -this.corner.y);
    }
    tag.style.visibility = seen === 8 ? '' : 'hidden';
    if (seen < 8) return;
    const box = tag.parentElement!.getBoundingClientRect();
    const left = ((x / 8 + 1) / 2) * box.width;
    const y = under
      ? Math.min(((bottom + 1) / 2) * box.height + L.labelGap, box.height - L.tickerStep - L.labelGap)
      : Math.max(((top + 1) / 2) * box.height - L.labelGap, L.tickerStep + L.labelGap);
    tag.style.transform = `translate(${left.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  /**
   * Feeds `reason` to the ticker: once it has held for LOOK.tickerHold s (at once into an empty
   * one), it gets a new line nearest the car and the older ones move a slot off, the oldest going.
   */
  private tick(reason: string, under: boolean): void {
    const L = LOOK;
    const now = performance.now() / 1000;
    if (reason !== this.waiting) {
      this.waiting = reason;
      this.waitingSince = now;
    }
    const lines = this.lines;
    const fresh = reason !== lines[0]?.textContent && (lines.length === 0 || now - this.waitingSince >= L.tickerHold);
    if (fresh) {
      // The one it replaces vanishes at once, to fade back in as it slides off with the others.
      const replaced = lines[0];
      if (replaced) {
        replaced.style.transition = 'none';
        replaced.style.opacity = '0';
        void replaced.offsetWidth;
        replaced.style.transition = '';
      }
      // The new one just pops in.
      const line = document.createElement('div');
      line.textContent = reason;
      line.style.transition = 'none';
      this.tag.append(line);
      lines.unshift(line);
      if (lines.length > L.tickerFade.length) lines.pop()!.remove();
    }
    if (fresh || under !== this.under) {
      lines.forEach((line, k) => {
        if (k > 0) line.style.transition = '';
        line.style.transform = this.slot(k, under);
        line.style.opacity = String(L.tickerFade[k]);
      });
    }
    this.under = under;
  }

  /** Where the ticker's `k`th line sits (0 the newest): centred, running off away from the car. */
  private slot(k: number, under: boolean): string {
    const off = k * LOOK.tickerStep;
    return under ? `translate(-50%, ${off}px)` : `translate(-50%, calc(-100% - ${off}px))`;
  }

  /**
   * An arrow head (LOOK.chosenHead) pointing along `yaw`, on the end of the strip drawn last (its
   * stem): built on that strip's end corners, so the two are one shape.
   */
  private arrowHead(yaw: number, colour: THREE.Color): void {
    const head = LOOK.chosenHead;
    const [left, right] = this.stripEnd;
    const x = (left[0] + right[0]) / 2;
    const z = (left[2] + right[2]) / 2;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const at = (cx: number, cz: number) => [cx, this.heightAt(cx, cz) + LOOK.lift, cz];
    const tip = at(x + fx * head, z + fz * head);
    // `left` is the stem's corner on this side.
    const outerLeft = at(x + fz * head * 0.5, z - fx * head * 0.5);
    const outerRight = at(x - fz * head * 0.5, z + fx * head * 0.5);
    // Wound as strip's quads are: a transparent two-sided mesh draws its back faces first, then its
    // front faces, so the other way round it would lie under every strip.
    for (const v of [tip, outerLeft, left, tip, left, right, tip, right, outerRight]) {
      this.positions.push(v[0], v[1], v[2]);
      this.colours.push(colour.r, colour.g, colour.b);
    }
  }

  /** Adds a flat strip `width` m wide along `points`, draped over the ground; its end corners go in stripEnd. */
  private strip(points: readonly PathPoint[], width: number, colour: THREE.Color): void {
    const L = LOOK;
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i];
      const b = points[i + 1];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      if (len < 1e-4) continue;
      const nx = (-(b.z - a.z) / len) * width * 0.5;
      const nz = ((b.x - a.x) / len) * width * 0.5;
      const ya = this.heightAt(a.x, a.z) + L.lift;
      const yb = this.heightAt(b.x, b.z) + L.lift;
      const quad = [
        [a.x - nx, ya, a.z - nz],
        [a.x + nx, ya, a.z + nz],
        [b.x + nx, yb, b.z + nz],
        [a.x - nx, ya, a.z - nz],
        [b.x + nx, yb, b.z + nz],
        [b.x - nx, yb, b.z - nz],
      ];
      for (const v of quad) {
        this.positions.push(v[0], v[1], v[2]);
        this.colours.push(colour.r, colour.g, colour.b);
      }
      this.stripEnd = [quad[5], quad[4]];
    }
  }
}
