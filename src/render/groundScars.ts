import * as THREE from 'three';
import { addSnowGlitter } from './snowGlitter';
import { lightGroundByBeams } from './headlightGround';
import { dullGround } from './sandRipples';
import { IMPRINT } from '../world/imprints';
import { GROUND_ORDER, SAND_TRACKS_ORDER } from './groundOrder';
import { replaceOnce } from './shaderPatch';

/**
 * Torn-up turf where the car gouged or slid through grass. The terrain can't be dug into cheaply,
 * so a scar is cut the other way round: its soil floor lies on the ground, and the turf round it is
 * pushed up into a lip (coloured like the grass there) with a dark soil wall facing in, so the
 * floor sits below the grass beside it. Feel values.
 */
export const SCARS = {
  /** Triangles kept; past this the oldest scars go first (a ring). */
  capacity: 30000,
  /** How far above the ground (m) the floor lies, on top of a little polygon offset. */
  lift: 0.015,
  /**
   * Ruts that cross or overlap (a rear tyre's over a front one's) would flicker through each other
   * at the same height: each new one lies `layerStep` m over the last, cycling through `layers`.
   */
  layers: 5,
  layerStep: 0.004,
  /** A streak's segments (m): short enough to follow the ground's 2 m faces closely. */
  segment: 0.3,
  /** A streak that jumps further than this (m) between calls starts again instead of bridging the gap. */
  gap: 2,
  /** How ragged a scar's edge is (share of its width or radius, ±). */
  ragged: 0.3,
  /**
   * A gouge's outline: on top of the ragged edge, up to `lopsided` one-sided bulge (an egg or a
   * kidney), `oval` two-sided and `lobed` three-sided waviness, each picked at random per gouge.
   */
  lopsided: 0.35,
  oval: 0.3,
  lobed: 0.25,
  gougeRagged: 0.15,
  /**
   * The turf lip: how high it stands over the floor (m) for a tyre's rut and a gouge (plus
   * `gougeDepthPerRadius` per m of radius), how far the wall leans back from the floor's edge, and
   * how far out the lip slopes down to the ground (× the scar's half-width or radius, at least `minLip` m).
   */
  rutDepth: 0.05,
  gougeDepth: 0.06,
  gougeDepthPerRadius: 0.05,
  wall: 0.03,
  lip: 0.4,
  minLip: 0.08,
  /**
   * A rut wanders along its length (gentle waves, in m of rut, random per rut): its width by up to
   * `widthWander` (±, share), each lip's height by up to `depthWander` (sinking almost flat where
   * the turf tore right off), each point by `rutRagged` (±, share). It narrows in over `taper` m
   * where it starts and ends in a point that far on.
   */
  widthWander: 0.35,
  depthWander: 0.6,
  rutRagged: 0.15,
  taper: 0.6,
  /** A rut's floor shades smoothly between the soils (0 light .. 1 dark) round `floorShade`, ± `floorWander`. */
  floorShade: 0.35,
  floorWander: 0.25,
  /** Turf lips are this much darker than the grass (upturned, its soil showing through): from `turfShade[0]` to `[1]`. */
  turfShade: [0.78, 0.92],
};

/** How far (m) from its middle a gouge (see GroundScars.gouge) can reach, at its most lopsided. */
export function gougeReach(radius: number, stretch: number): number {
  const S = SCARS;
  const lip = Math.max(S.minLip, radius * S.lip * 0.5);
  return stretch * (radius * (1 + S.lopsided + S.oval + S.lobed + S.gougeRagged) + S.wall + lip);
}

/**
 * How a set of scars is laid: SCARS' torn turf, or tracks pressed into sand (SAND_TRACKS). The
 * ruts' settings, as in SCARS; `sand` lays them as soft bands instead (see SAND_TRACKS).
 */
export interface ScarLook {
  capacity: number;
  segment: number;
  rutDepth: number;
  widthWander: number;
  depthWander: number;
  rutRagged: number;
  taper: number;
  sand?: { slope: number; shade: number; wander: number; fade: number; endFade: number; storm: number };
  /** Lays them as snow ruts instead (see SNOW_TRACKS). */
  snow?: SnowLook;
}

/** How snow ruts look (see SNOW_TRACKS). */
export interface SnowLook {
  wall: number;
  berm: readonly [number, number];
  bermLight: number;
  floorShade: number;
  blue: THREE.Color;
  wet: THREE.Color;
  wetShare: number;
  pitch: number;
  skew: number;
  groove: number;
  treadDark: number;
}

/**
 * One stretch of a rut in snow (see GroundScars.streak), from what the snow is like there:
 * - `depth`: how deep the tyre went in (m): the snow it pushes aside stands up beside it in berms,
 *   and the packed floor lies darker and bluer in their shade;
 * - `tread`: how clearly the tyre's tread is printed in the floor (0..1): sharp in packed snow,
 *   blurred in powder, faint in slush;
 * - `ragged`: how broken its edges are (± share): a little crumbly in powder, chunky in crust;
 * - `wet`: how much of it is slush (a dark, wet rut).
 */
export interface SnowRut {
  depth: number;
  tread: number;
  ragged: number;
  wet: number;
}

/** Torn turf (see SCARS). */
export const TURF: ScarLook = SCARS;

/**
 * Tracks in sand: a tyre presses one in, and they stay (a ring of their own, big enough for minutes
 * of driving: each 0.6 m of track is 8 triangles, so ≈4 km of track). A clean low-poly V-shaped groove, as the light
 * sees it: the ground can't be dug into, so the track lies flat on it, but each half is lit as if it
 * sloped `slope`° down to a line along the middle. The sun lights one half and leaves the other in
 * shade, a light band beside a dark one, meeting in a sharp line. Coloured from the ground (`shade`
 * of its colour, ± `wander`: pressed sand is a little darker). Crisp, except at its outer edges:
 * over `fade` m outside each, its light and colour blend back into the sand's. How deep it's pressed
 * varies along it (see GroundScars.streak's depth). It keeps the tyre's full width to its ends,
 * fading in over `taper` m where the tyre came down and out over `endFade` m past where it lifted
 * off. In a sandstorm's flat light (the sun hidden), `storm` of the halves' lean is lost at its
 * thickest: still a V, softer. Feel values.
 */
export const SAND_TRACKS: ScarLook = {
  capacity: 60_000,
  segment: 0.6,
  rutDepth: 0,
  widthWander: 0.02,
  depthWander: 0,
  rutRagged: 0,
  taper: 0.4,
  sand: { slope: 28, shade: 0.94, wander: 0, fade: 0.12, endFade: 0.8, storm: 0.6 },
};

/**
 * Ruts in snow, unlike the sand's flat V: real geometry, the turf's way round (the ground can't be
 * dug, so the floor lies on it and the snow pushed aside stands up beside it). The tyre's floor
 * (as wide as the tyre) packed down, darker by up to `floorShade` and bluer (toward `blue`) the
 * deeper it went in, as snow in shade is; steep inner walls `wall` m wide; berms of the snow pushed
 * aside, as high as `berm[0]` of how deep it went in and `berm[1]` × that wide again, a little
 * brighter on top (`bermLight`, loose fresh snow), their outer foot back in the snow's own colour.
 * Slush turns the floor toward `wet` (by `wetShare` at full slush). The floor carries the tread's
 * print: chevron blocks every `pitch` m along, slanting by `skew` (pitch per tread half-width),
 * grooves `groove` of the pitch, `treadDark` darker at a full-strength print. Opaque, layered as
 * the turf's so crossing ruts don't flicker. Feel values.
 */
export const SNOW_TRACKS: ScarLook = {
  capacity: 60_000,
  segment: 0.5,
  rutDepth: 0,
  widthWander: 0.04,
  depthWander: 0.3,
  rutRagged: 0.12,
  taper: 0.3,
  snow: {
    wall: 0.04,
    berm: [0.35, 0.6] as const,
    bermLight: 1.04,
    floorShade: 0.78,
    blue: new THREE.Color(0.84, 0.9, 1),
    wet: new THREE.Color('#7d8288'),
    wetShare: 0.75,
    pitch: 0.09,
    skew: 0.35,
    groove: 0.45,
    treadDark: 0.16,
  },
};

/** One cross-section of a rut: the lips' feet and tops and the floor's edges, left to right. */
interface Station {
  at: THREE.Vector3;
  dir: THREE.Vector3;
  points: THREE.Vector3[];
  turf: THREE.Color;
  /** A snow rut's colour at each point, and its tread print's strength here (see SnowRut). */
  colours?: THREE.Color[];
  tread?: number;
  /** How deep a sand track is pressed here (see streak), and how opaque it is (fading in at its start). */
  depth: number;
  alpha: number;
}

/** A rut under way: its last cross-section, how long it is so far (m), and its own waves' phases. */
interface Rut {
  last: Station;
  run: number;
  phases: number[];
  /** How far (m) this rut lies over the ground besides the usual lift (see SCARS.layers). */
  raise: number;
}

const _dir = new THREE.Vector3();
const _side = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _n = new THREE.Vector3();
const _colour = new THREE.Color();
const _turf = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const _leanLeft = new THREE.Vector3();
const _leanRight = new THREE.Vector3();
const _leanLeftTo = new THREE.Vector3();
const _leanRightTo = new THREE.Vector3();
const _pressedTo = new THREE.Color();
const _leant = new THREE.Vector3();
const _pressed = new THREE.Color();
const _heap = new THREE.Color();
const _ground = new THREE.Color();
const _blued = new THREE.Color();

/**
 * Sand thrown by a sliding tyre, settled where it landed (see GroundScars.splat): its own ring, as
 * the tracks' (smooth shading, see-through edges). Only `capacity` matters for it.
 */
export const SAND_SPLATS: ScarLook = { ...SAND_TRACKS, capacity: 150_000 };

/**
 * Marks the car's body leaves in sand (see JUICE.bodyMarks): a broad, shallow smear where it slides
 * along, and dents where it lands. Their own ring (≈1 km of smear), so they don't push out the
 * tyres' tracks. Lit as a shallower trough than a tyre's V (`slope`°), a touch darker, softer at
 * its edges. Feel values.
 */
export const BODY_MARKS: ScarLook = {
  ...SAND_TRACKS,
  capacity: 20_000,
  segment: 0.4,
  taper: 0.3,
  sand: { slope: 14, shade: 0.93, wander: 0.02, fade: 0.25, endFade: 0.4, storm: 0.6 },
};

/**
 * Rubber a tyre leaves on rock, skidding, spinning or sliding hard (see JUICE.rubber): flat dark
 * marks, the ground's colour darkened by `shade` at full strength (the streak's depth: fainter the
 * lighter the slide), without the sand tracks' lean (`slope` 0), fading out over `fade` m at their
 * edges and `endFade` m at their ends. Their own ring (≈1 km of marks). Feel values.
 */
export const RUBBER_MARKS: ScarLook = {
  ...SAND_TRACKS,
  capacity: 20_000,
  segment: 0.4,
  taper: 0.3,
  sand: { slope: 0, shade: 0.45, wander: 0.04, fade: 0.05, endFade: 0.5, storm: 0 },
};

/** How a splat is shaped (see GroundScars.splat). */
export interface SplatShape {
  /** Outline points round it; each `ragged` (±, share) further in or out, smoothed with its neighbours. */
  spokes: number;
  ragged: number;
  /** Its sides lean this steep (°) for the light: a low heap, lit on the sun's side. */
  slope: number;
  /** Its colour, against the ground's: a little lighter, loose sand. */
  shade: number;
  /** Its middle's opacity, out to `core` of the way to its edge; from there it fades out. */
  opacity: number;
  core: number;
  /**
   * A comet: it reaches `head` × half its length back from where it landed and `tail` (min..max) ×
   * half its length on the way it was flying, the tail narrowing by `narrow` and its opacity
   * dropping by `fade` toward its tip, so it thins out ahead instead of stopping.
   */
  head: number;
  tail: readonly [number, number];
  narrow: number;
  fade: number;
  /** Tinted by this too (snow in a hollow's shade turns blue), if given. */
  tint?: THREE.Color;
}

/**
 * Scars in the ground where the car tore up the turf: a heavy hit leaves a gouge (a hollow of
 * its own shape, stretched along the way the car was going); a slide leaves a rut behind each
 * tyre. All of it is one mesh, its triangles written into a ring so the oldest scars
 * make way for new ones.
 */
export class GroundScars {
  private readonly geometry = new THREE.BufferGeometry();
  private readonly positions: THREE.BufferAttribute;
  private readonly colours: THREE.BufferAttribute;
  private readonly normals: THREE.BufferAttribute;
  /** Snow ruts' tread print, per vertex: how far along the rut (m), where across its floor (−1..1), how strong. */
  private readonly treads: THREE.BufferAttribute | null = null;
  /** Next triangle to write, and how many have been written in all. */
  private next = 0;
  private written = 0;
  /** Triangles written since the last flush (from `dirtyFrom`, wrapping), to upload. */
  private dirtyFrom = 0;
  private dirty = 0;
  /**
   * For sand tracks and splats: how much of their halves' lean is lost (0: leaning as SAND_TRACKS'
   * slope .. 1: lit as the ground around them), as a sandstorm hides the sun (see flatten).
   */
  private readonly flat = { value: 0 };
  private readonly ruts = new WeakMap<object, Rut>();
  /** Called for each piece of sand track laid: from where to where, and how wide (m). */
  onPressed: ((from: THREE.Vector3, to: THREE.Vector3, width: number) => void) | null = null;
  /** Ruts started so far, for each new one's layer (see SCARS.layers). */
  private started = 0;

  /**
   * @param ground the drawn ground's height at (x, z) (see Terrain.surfaceHeight)
   * @param grassColour the ground's colour at (x, z), for the turf lips (or the sand's colours)
   * @param look torn turf, or tracks in sand
   */
  constructor(
    scene: THREE.Scene,
    private readonly ground: (x: number, z: number) => number,
    private readonly grassColour: (x: number, z: number, out: THREE.Color) => THREE.Color,
    private readonly look: ScarLook = TURF,
  ) {
    const vertices = look.capacity * 3;
    const attribute = (size = 3) => new THREE.BufferAttribute(new Float32Array(vertices * size), size).setUsage(THREE.DynamicDrawUsage);
    this.positions = attribute();
    // With alpha: a sand track's fades and ends fade out to nothing (see SAND_TRACKS).
    this.colours = attribute(4);
    this.normals = attribute();
    this.geometry.setAttribute('position', this.positions);
    this.geometry.setAttribute('color', this.colours);
    this.geometry.setAttribute('normal', this.normals);
    if (look.snow) {
      this.treads = attribute();
      this.geometry.setAttribute('tread', this.treads);
    }
    this.geometry.setDrawRange(0, 0);
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      // The triangles' own normals, not flat shading: a sand track's halves lean theirs (see SAND_TRACKS).
      flatShading: !look.sand,
      // A sand track's fades and ends fade out (its colours carry an opacity). Sand tracks don't
      // hide each other by depth either: they lie flat on the ground, and the newer, written later,
      // is drawn over the older where they cross (height steps between them flicker with distance).
      transparent: !!look.sand,
      depthWrite: !look.sand,
      // Sand tracks face up, seen from above: one pass (see-through double-sided draws twice).
      forceSinglePass: !!look.sand,
      roughness: 1,
      // A rut's open ends show the lips from inside.
      side: THREE.DoubleSide,
      // Over the ground's own faces, never flickering through them.
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    if (look.sand) {
      material.onBeforeCompile = (shader, renderer) => {
        // The haze's shared uniforms come through the prototype's hook (see installFogFade).
        THREE.Material.prototype.onBeforeCompile.call(material, shader, renderer);
        shader.uniforms.scarFlat = this.flat;
        shader.fragmentShader = replaceOnce(
          replaceOnce(shader.fragmentShader, '#include <common>', '#include <common>\nuniform float scarFlat;', 'Sand track'),
          '#include <normal_fragment_begin>',
          // Leaning less: toward the face's own normal (the ground's slope under it, from the
          // screen-space derivatives as flat shading takes it; view space, as `normal` is).
          '#include <normal_fragment_begin>\nnormal = normalize( mix( normal, normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) ), scarFlat ) );',
          'Sand track',
        );
        // Dulled in a sandstorm and lit by the headlights as the ground round it is (see groundDust, headlightGround).
        dullGround(shader);
        lightGroundByBeams(shader);
      };
    }
    if (look.snow) {
      const W = look.snow;
      material.flatShading = false;
      material.onBeforeCompile = (shader, renderer) => {
        THREE.Material.prototype.onBeforeCompile.call(material, shader, renderer);
        shader.vertexShader = replaceOnce(
          replaceOnce(shader.vertexShader, '#include <common>', '#include <common>\nattribute vec3 tread;\nvarying vec3 vTread;', 'Snow rut'),
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvTread = tread;',
          'Snow rut',
        );
        shader.fragmentShader = replaceOnce(
          replaceOnce(shader.fragmentShader, '#include <common>', '#include <common>\nvarying vec3 vTread;', 'Snow rut'),
          '#include <color_fragment>',
          // Chevron blocks across the floor (a centre rib and the edges left whole), darker in their grooves.
          `#include <color_fragment>
          float across = abs( vTread.y );
          float block = fract( vTread.x / ${W.pitch.toFixed(4)} + across * ${W.skew.toFixed(4)} );
          float groove = step( ${(1 - W.groove).toFixed(4)}, block ) * step( 0.15, across ) * step( across, 0.9 );
          diffuseColor.rgb *= 1.0 - ${W.treadDark.toFixed(4)} * clamp( vTread.z, 0.0, 1.0 ) * groove;`,
          'Snow rut',
        );
        addSnowGlitter(shader);
      };
    }
    const mesh = new THREE.Mesh(this.geometry, material);
    // Scars lie all along the descent: one bounding sphere can't cover them usefully.
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    // With the ground, after a car's cabin lid (see GROUND_ORDER); tracks in sand under the stains.
    mesh.renderOrder = look.sand ? SAND_TRACKS_ORDER : GROUND_ORDER;
    scene.add(mesh);
  }

  /**
   * How thick a sandstorm's gloom is now (0..1): the sun hidden and the light coming from all round,
   * sand tracks' and splats' halves lose `storm` of their lean (see SAND_TRACKS), a softer V.
   */
  flatten(amount: number): void {
    this.flat.value = amount * (this.look.sand?.storm ?? 0);
  }

  /**
   * A gouge at `at`: a ragged hollow `radius` m across, stretched `stretch` times along `along`
   * (horizontal; the way the car was going).
   */
  gouge(at: THREE.Vector3, along: THREE.Vector3, radius: number, stretch: number): void {
    const S = SCARS;
    _dir.set(along.x, 0, along.z);
    if (_dir.lengthSq() < 1e-6) _dir.set(Math.cos(Math.random() * 6.3), 0, Math.sin(Math.random() * 6.3));
    _dir.normalize();
    _side.crossVectors(UP, _dir);
    const depth = S.gougeDepth + S.gougeDepthPerRadius * radius;
    const lip = Math.max(S.minLip, radius * S.lip * 0.5);
    const turf = this.grassColour(at.x, at.z, _turf).clone();
    // Rings round the middle: the floor (two, so its triangles stay small enough to follow the
    // ground), the lip's top and where the lip meets the ground. The outline is a random mix of
    // one-, two- and three-sided waviness, ragged per spoke, so no two gouges share a shape.
    const sectors = 14;
    const spin = Math.random() * Math.PI * 2;
    const wave = [S.lopsided, S.oval, S.lobed].map((most, i) => ({ k: i + 1, size: most * Math.random(), phase: Math.random() * Math.PI * 2 }));
    const rings: THREE.Vector3[][] = [[], [], [], []];
    for (let k = 0; k < sectors; k++) {
      const angle = spin + (k / sectors) * Math.PI * 2;
      const cos = Math.cos(angle) * stretch;
      const sin = Math.sin(angle);
      let shape = 1 + (Math.random() - 0.5) * 2 * S.gougeRagged;
      for (const w of wave) shape += w.size * Math.cos(w.k * angle + w.phase);
      const r = radius * Math.max(0.35, shape);
      const point = (out: number, up: number) =>
        this.onGround(new THREE.Vector3().copy(at).addScaledVector(_dir, cos * out).addScaledVector(_side, sin * out), up);
      rings[0].push(point(r * 0.5, 0));
      rings[1].push(point(r, 0));
      rings[2].push(point(r + S.wall + lip * 0.3, depth));
      rings[3].push(point(r + S.wall + lip, -S.lift));
    }
    const middle = this.onGround(at.clone(), 0);
    for (let k = 0; k < sectors; k++) {
      const n = (k + 1) % sectors;
      this.triangle(middle, rings[0][k], rings[0][n], this.soil(0.8));
      this.quad(rings[0][k], rings[1][k], rings[1][n], rings[0][n], this.soil(0.6));
      this.quad(rings[1][k], rings[2][k], rings[2][n], rings[1][n], this.soil(1));
      this.quad(rings[2][k], rings[3][k], rings[3][n], rings[2][n], this.turf(turf));
    }
  }

  /**
   * Carries the rut `key` (a tyre) on to `at`, `width` m wide, while `tearing`; when not, the rut
   * ends there and the next one starts afresh.
   * @param depth for sand tracks: how deep it's pressed here (1: as SAND_TRACKS; less a fainter,
   *   more a deeper groove: its slope and darkening scaled), blended along the track
   * @param snow for snow ruts: what the snow makes of it here (see SnowRut)
   * @returns whether a new piece of rut was laid
   */
  streak(key: object, at: THREE.Vector3, along: THREE.Vector3, width: number, tearing: boolean, depth = 1, snow?: SnowRut): boolean {
    const S = SCARS;
    const L = this.look;
    let rut = this.ruts.get(key);
    if (!tearing) {
      if (rut) this.endRut(key, rut);
      return false;
    }
    const step = rut ? rut.last.at.distanceTo(at) : 0;
    if (rut && step < L.segment) return false;
    _dir.set(along.x, 0, along.z);
    if (_dir.lengthSq() < 1e-6) return false;
    _dir.normalize();
    // A jump (the tyre left the ground, the car went out of range), or the tyre turning back on its
    // own track (the car stopped and reversed): end it there and start afresh. Carried on, its next
    // piece would fold back over the last one, its sides swapped, a twisted bow.
    const back = rut !== undefined && (at.x - rut.last.at.x) * rut.last.dir.x + (at.z - rut.last.at.z) * rut.last.dir.z < 0;
    if (rut && (step > S.gap || back)) {
      this.endRut(key, rut);
      rut = undefined;
    }
    const run = rut ? rut.run + step : 0;
    // Torn ruts step up over each other (see SCARS.layers); sand tracks go by drawing order instead.
    const raise = rut ? rut.raise : L.sand ? 0 : ((this.started++ % S.layers) + 1) * S.layerStep;
    const phases = rut?.phases ?? Array.from({ length: 7 }, () => Math.random() * Math.PI * 2);
    const wave = (k: number, f: number) => Math.sin(run * f + phases[k]);
    const taper = Math.min(1, run / L.taper);
    if (L.snow) return this.snowStation(key, rut, at, width, run, phases, raise, taper, snow ?? { depth: 0, tread: 0, ragged: 0, wet: 0 });
    // Torn ruts narrow in at their start; a sand track keeps the tyre's width and fades in instead.
    const half = (width / 2) * (1 + L.widthWander * (0.7 * wave(0, 1.7) + 0.3 * wave(1, 4.3))) * (L.sand ? 1 : taper);
    const lipHeight = (k: number) => L.rutDepth * Math.max(0.1, 1 + L.depthWander * (0.6 * wave(k, 1.3) + 0.4 * wave(k + 1, 3.1))) * taper;
    const lip = Math.max(S.minLip, half * S.lip) * taper;
    const ragged = () => 1 + (Math.random() - 0.5) * 2 * L.rutRagged;
    // Left lip's foot, its top, the floor's edges, the right lip's top and foot (in sand: the
    // left fade's outer edge, the track's left edge, its middle line, its right edge and the right
    // fade's outer edge, all on the ground: see SAND_TRACKS).
    const T = L.sand;
    const offsets: [number, number][] = T ? [
      [half + T.fade, 0],
      [half, 0],
      [0, 0],
      [-half, 0],
      [-half - T.fade, 0],
    ] : [
      [(half + S.wall * taper + lip) * ragged(), -S.lift],
      [(half + S.wall * taper + lip * 0.3) * ragged(), lipHeight(2)],
      [half * ragged(), 0],
      [-half * ragged(), 0],
      [-(half + S.wall * taper + lip * 0.3) * ragged(), lipHeight(4)],
      [-(half + S.wall * taper + lip) * ragged(), -S.lift],
    ];
    _side.crossVectors(UP, _dir);
    const station: Station = {
      at: at.clone(),
      dir: _dir.clone(),
      points: offsets.map(([out, up]) => this.onGround(at.clone().addScaledVector(_side, out), up + raise)),
      turf: this.grassColour(at.x, at.z, new THREE.Color()),
      depth,
      alpha: L.sand ? taper : 1,
    };
    this.ruts.set(key, { last: station, run, phases, raise });
    if (!rut) return false;
    const [a, b, c, d, e, f] = rut.last.points;
    const [A, B, C, D, E, F] = station.points;
    const turf = rut.last.turf;
    if (T) {
      this.onPressed?.(rut.last.at, at, width);
      // Each half lit as if it sloped down to the middle line (its normal leaning that way); the
      // fades outside blend the light and colour back to the sand's. Its depth blends from the
      // last cross-section to this one.
      const wander = (Math.random() - 0.5) * 2 * T.wander;
      const pressed = this.pressedShade(turf, rut.last.depth, wander, _pressed);
      const pressedTo = this.pressedShade(turf, depth, wander, _pressedTo);
      const left = _leanLeft.copy(_side).multiplyScalar(-this.trackLean(rut.last.depth));
      const right = _leanRight.copy(_side).multiplyScalar(this.trackLean(rut.last.depth));
      const leftTo = _leanLeftTo.copy(_side).multiplyScalar(-this.trackLean(depth));
      const rightTo = _leanRightTo.copy(_side).multiplyScalar(this.trackLean(depth));
      // The fades go clear at their outer edge: over another track they let it show through.
      const o = rut.last.alpha;
      const O = station.alpha;
      this.blendQuad([a, b, B, A], [turf, pressed, pressedTo, turf], [null, left, leftTo, null], [0, o, O, 0]);
      this.blendQuad([b, c, C, B], [pressed, pressed, pressedTo, pressedTo], [left, left, leftTo, leftTo], [o, o, O, O]);
      this.blendQuad([c, d, D, C], [pressed, pressed, pressedTo, pressedTo], [right, right, rightTo, rightTo], [o, o, O, O]);
      this.blendQuad([d, e, E, D], [pressed, turf, turf, pressedTo], [right, null, null, rightTo], [o, 0, 0, O]);
      return true;
    }
    this.quad(a, b, B, A, this.turf(turf));
    this.quad(b, c, C, B, this.soilShade(0.8 + 0.1 * wave(6, 2.3)));
    this.quad(c, d, D, C, this.soilShade(S.floorShade + S.floorWander * wave(6, 0.9) + 0.05 * Math.random()));
    this.quad(d, e, E, D, this.soilShade(0.8 - 0.1 * wave(6, 2.3)));
    this.quad(e, f, F, E, this.turf(turf));
    return true;
  }

  /**
   * Lays a snow rut's next stretch (see SNOW_TRACKS): from the cross-section before to this one at
   * `at`, its berms as high as `snow.depth` asks, the floor packed and printed.
   */
  private snowStation(key: object, rut: Rut | undefined, at: THREE.Vector3, width: number, run: number, phases: number[], raise: number, taper: number, snow: SnowRut): boolean {
    const L = this.look;
    const W = L.snow!;
    const wave = (k: number, f: number) => Math.sin(run * f + phases[k]);
    const half = (width / 2) * (1 + L.widthWander * wave(0, 1.7)) * (0.6 + 0.4 * taper);
    const ragged = () => 1 + (Math.random() - 0.5) * 2 * (L.rutRagged + snow.ragged);
    const height = (k: number) => snow.depth * W.berm[0] * Math.max(0.2, 1 + L.depthWander * wave(k, 1.3)) * taper;
    const reach = Math.max(0.05, snow.depth * W.berm[1]);
    // The berm's outer foot, its top, the floor's edge; then the other side.
    const offsets: [number, number][] = [
      [(half + W.wall + reach) * ragged(), -SCARS.lift],
      [(half + W.wall) * ragged(), height(2)],
      [half, 0],
      [-half, 0],
      [-(half + W.wall) * ragged(), height(4)],
      [-(half + W.wall + reach) * ragged(), -SCARS.lift],
    ];
    _side.crossVectors(UP, _dir);
    const ground = this.grassColour(at.x, at.z, new THREE.Color());
    // The floor: packed, in the berms' shade (darker and bluer the deeper), wet in slush.
    const deep = Math.min(1, snow.depth / 0.3);
    const floor = ground.clone().multiplyScalar(1 - (1 - W.floorShade) * deep).lerp(_blued.copy(ground).multiply(W.blue), deep);
    floor.lerp(W.wet, W.wetShare * snow.wet);
    const top = ground.clone().multiplyScalar(W.bermLight);
    const station: Station = {
      at: at.clone(),
      dir: _dir.clone(),
      points: offsets.map(([out, up]) => this.onGround(at.clone().addScaledVector(_side, out), up + raise)),
      turf: ground,
      colours: [ground, top, floor, floor, top, ground],
      tread: snow.tread * taper,
      depth: snow.depth,
      alpha: 1,
    };
    this.ruts.set(key, { last: station, run, phases, raise });
    if (!rut) return false;
    const last = rut.last;
    const lastRun = run - last.at.distanceTo(at);
    // Across: the floor's edges at ±1, the walls and berms outside it (no print there).
    const across = [1.6, 1.3, 1, -1, -1.3, -1.6];
    for (let k = 0; k < 5; k++) {
      const p = [last.points[k], last.points[k + 1], station.points[k + 1], station.points[k]];
      const c = [last.colours![k], last.colours![k + 1], station.colours![k + 1], station.colours![k]];
      const t = [
        [lastRun, across[k], last.tread!],
        [lastRun, across[k + 1], last.tread!],
        [run, across[k + 1], station.tread!],
        [run, across[k], station.tread!],
      ];
      this.snowTriangle([p[0], p[1], p[2]], [c[0], c[1], c[2]], [t[0], t[1], t[2]]);
      this.snowTriangle([p[0], p[2], p[3]], [c[0], c[2], c[3]], [t[0], t[2], t[3]]);
    }
    return true;
  }

  /** A snow rut's triangle: its corners' colours and tread print (see snowStation), its own normal, facing up. */
  private snowTriangle(corners: THREE.Vector3[], colours: THREE.Color[], treads: number[][]): void {
    const t = this.next;
    this.blendTriangle(corners, colours, [null, null, null], [1, 1, 1]);
    for (let k = 0; k < 3; k++) this.treads!.setXYZ(t * 3 + k, treads[k][0], treads[k][1], treads[k][2]);
  }

  /** How far a sand track's halves lean (rise over run) at this depth (see SAND_TRACKS' slope). */
  private trackLean(depth: number): number {
    return Math.tan((this.look.sand!.slope * depth * Math.PI) / 180);
  }

  /** A sand track's colour at this depth: the ground's, darkened by `shade` (± `wander`) at full depth. */
  private pressedShade(turf: THREE.Color, depth: number, wander: number, out: THREE.Color): THREE.Color {
    return out.copy(turf).multiplyScalar(1 - (1 - this.look.sand!.shade - wander) * depth);
  }

  /**
   * Sand landed at `at`: an uneven low heap `length` m along `along` (the way it was flying: it
   * skids and smears out that way, a comet thinning out ahead: see SplatShape) and `width` m
   * across, its outline ragged, so no two alike and none round. Coloured from the ground there; the
   * middle opaque, fading out to its edge.
   */
  splat(at: THREE.Vector3, along: THREE.Vector3, length: number, width: number, shape: SplatShape): void {
    _dir.set(along.x, 0, along.z);
    if (_dir.lengthSq() < 1e-6) _dir.set(Math.cos(Math.random() * 6.3), 0, Math.sin(Math.random() * 6.3));
    _dir.normalize();
    _side.crossVectors(UP, _dir);
    const n = shape.spokes;
    const raw = Array.from({ length: n }, () => 1 + (Math.random() - 0.5) * 2 * shape.ragged);
    const reach = raw.map((r, k) => (raw[(k + n - 1) % n] + 2 * r + raw[(k + 1) % n]) / 4);
    // A comet: a short head behind where it landed, a long tail where it skidded on to.
    const tail = shape.tail[0] + Math.random() * (shape.tail[1] - shape.tail[0]);
    const lean = Math.tan((shape.slope * Math.PI) / 180);
    const ground = this.grassColour(at.x, at.z, _ground);
    const heap = _heap.copy(ground).multiplyScalar(shape.shade);
    if (shape.tint) heap.multiply(shape.tint);
    const middle = this.onGround(at.clone(), 0);
    const inner: THREE.Vector3[] = [];
    const outer: THREE.Vector3[] = [];
    const leans: THREE.Vector3[] = [];
    const fades: number[] = [];
    const spin = Math.random() * 2 * Math.PI;
    for (let k = 0; k < n; k++) {
      const angle = spin + ((k + (Math.random() - 0.5) * 0.5) / n) * 2 * Math.PI;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const ahead = Math.max(0, c);
      const fore = ((c * length) / 2) * (c > 0 ? tail : shape.head) * reach[k];
      const across = ((s * width) / 2) * reach[k] * (1 - shape.narrow * ahead);
      const point = (share: number) =>
        this.onGround(at.clone().addScaledVector(_dir, fore * share).addScaledVector(_side, across * share), 0);
      inner.push(point(shape.core));
      outer.push(point(1));
      fades.push(1 - shape.fade * ahead);
      // Leaning out from the middle: the heap's side.
      leans.push(new THREE.Vector3().addScaledVector(_dir, fore).addScaledVector(_side, across).setY(0).normalize().multiplyScalar(lean));
    }
    const o = shape.opacity;
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      this.blendTriangle([middle, inner[k], inner[j]], [heap, heap, heap], [null, leans[k], leans[j]], [o, o * fades[k], o * fades[j]]);
      this.blendQuad([inner[k], outer[k], outer[j], inner[j]], [heap, ground, ground, heap], [leans[k], leans[k], leans[j], leans[j]], [o * fades[k], 0, 0, o * fades[j]]);
    }
  }

  /** Whether the rut `key` is under way. */
  streaking(key: object): boolean {
    return this.ruts.has(key);
  }

  /** Ends a rut where the tyre lifted out of it: a torn rut in a point a taper's length on, a sand track fading out. */
  private endRut(key: object, rut: Rut): void {
    this.ruts.delete(key);
    const { at, dir, points, turf, depth, alpha } = rut.last;
    // A rut that never got past its start has nothing to close.
    if (rut.run === 0) return;
    const L = this.look;
    const [a, b, c, d, e, f] = points;
    if (L.snow) {
      // Rounded off a short way on, where the tyre lifted out: everything closes in on the floor's middle.
      const tip = this.onGround(at.clone().addScaledVector(dir, L.taper * 0.5), 0);
      const colours = rut.last.colours!;
      const ring = [a, b, c, d, e, f];
      for (let k = 0; k < 5; k++) {
        this.blendTriangle([ring[k], ring[k + 1], tip], [colours[k], colours[k + 1], colours[2]], [null, null, null], [1, 1, 1]);
      }
      return;
    }
    if (L.sand) {
      // Carried on `endFade` m at its full width, fading out to nothing.
      const [A, B, C, D, E] = points.map((p) => this.onGround(p.clone().addScaledVector(dir, L.sand!.endFade), 0));
      const pressed = this.pressedShade(turf, depth, 0, _pressed);
      const lean = this.trackLean(depth);
      _side.crossVectors(UP, dir);
      const left = _leanLeft.copy(_side).multiplyScalar(-lean);
      const right = _leanRight.copy(_side).multiplyScalar(lean);
      const o = alpha;
      this.blendQuad([a, b, B, A], [turf, pressed, pressed, turf], [null, left, left, null], [0, o, 0, 0]);
      this.blendQuad([b, c, C, B], [pressed, pressed, pressed, pressed], [left, left, left, left], [o, o, 0, 0]);
      this.blendQuad([c, d, D, C], [pressed, pressed, pressed, pressed], [right, right, right, right], [o, o, 0, 0]);
      this.blendQuad([d, e, E, D], [pressed, turf, turf, pressed], [right, null, null, right], [o, 0, 0, 0]);
      return;
    }
    const tip = this.onGround(at.clone().addScaledVector(dir, L.taper * 0.5), -SCARS.lift);
    this.triangle(a, b, tip, this.turf(turf));
    this.triangle(b, c, tip, this.soilShade(0.8));
    this.triangle(c, d, tip, this.soilShade(SCARS.floorShade));
    this.triangle(d, e, tip, this.soilShade(0.8));
    this.triangle(e, f, tip, this.turf(turf));
  }

  /** Uploads what was written since the last call. Call once a frame. */
  update(): void {
    if (this.dirty === 0) return;
    const first = this.dirtyFrom;
    const count = Math.min(this.dirty, this.look.capacity);
    const end = first + count;
    for (const attribute of [this.positions, this.colours, this.normals, ...(this.treads ? [this.treads] : [])]) {
      attribute.clearUpdateRanges();
      // Floats per triangle: 3 vertices × the attribute's size.
      const per = 3 * attribute.itemSize;
      if (end <= this.look.capacity) attribute.addUpdateRange(first * per, count * per);
      else {
        attribute.addUpdateRange(first * per, (this.look.capacity - first) * per);
        attribute.addUpdateRange(0, (end - this.look.capacity) * per);
      }
      attribute.needsUpdate = true;
    }
    this.geometry.setDrawRange(0, Math.min(this.written, this.look.capacity) * 3);
    this.dirty = 0;
  }

  /** Puts `p` on the ground, `up` m above the floor's height. */
  private onGround(p: THREE.Vector3, up: number): THREE.Vector3 {
    p.y = this.ground(p.x, p.z) + SCARS.lift + up;
    return p;
  }

  /** A soil colour, `dark` (0..1) how likely it's the darker, damper soil from deeper down. */
  private soil(dark: number): THREE.Color {
    return _colour.copy(IMPRINT.soil).lerp(IMPRINT.soilDark, Math.random() < dark ? 0.5 + 0.5 * Math.random() : 0.3 * Math.random());
  }

  /** A soil colour `t` of the way from the light soil to the dark. */
  private soilShade(t: number): THREE.Color {
    return _colour.copy(IMPRINT.soil).lerp(IMPRINT.soilDark, THREE.MathUtils.clamp(t, 0, 1));
  }

  /** Upturned turf: the grass colour a little darker, varying so the lip's faces don't read as one flat sheet. */
  private turf(grass: THREE.Color): THREE.Color {
    const [dark, light] = SCARS.turfShade;
    return _colour.copy(grass).multiplyScalar(dark + Math.random() * (light - dark));
  }

  private quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, colour: THREE.Color): void {
    this.triangle(a, b, c, colour);
    this.triangle(a, c, d, colour);
  }

  /** A quad with a colour and a lean (or none: plain) per corner, blended across it (see blendTriangle). */
  private blendQuad(p: THREE.Vector3[], colours: THREE.Color[], leans: (THREE.Vector3 | null)[], alphas: number[]): void {
    this.blendTriangle([p[0], p[1], p[2]], [colours[0], colours[1], colours[2]], [leans[0], leans[1], leans[2]], [alphas[0], alphas[1], alphas[2]]);
    this.blendTriangle([p[0], p[2], p[3]], [colours[0], colours[2], colours[3]], [leans[0], leans[2], leans[3]], [alphas[0], alphas[2], alphas[3]]);
  }

  /**
   * Writes one triangle into the ring with a colour, an opacity and a normal per corner (its own,
   * facing up, plus that corner's lean if any), blended across it: for the sand tracks' fades
   * (smooth shading).
   */
  private blendTriangle(corners: THREE.Vector3[], colours: THREE.Color[], leans: (THREE.Vector3 | null)[], alphas: number[]): void {
    _n.crossVectors(_a.subVectors(corners[1], corners[0]), _b.subVectors(corners[2], corners[0]));
    if (_n.y < 0) _n.negate();
    _n.normalize();
    const t = this.next;
    for (let k = 0; k < 3; k++) {
      const v = t * 3 + k;
      _leant.copy(_n);
      if (leans[k]) _leant.add(leans[k]!).normalize();
      // No tread print unless the caller writes one (see snowTriangle).
      this.treads?.setXYZ(v, 0, 2, 0);
      this.positions.setXYZ(v, corners[k].x, corners[k].y, corners[k].z);
      this.colours.setXYZW(v, colours[k].r, colours[k].g, colours[k].b, alphas[k]);
      this.normals.setXYZ(v, _leant.x, _leant.y, _leant.z);
    }
    if (this.dirty === 0) this.dirtyFrom = t;
    this.dirty++;
    this.next = (t + 1) % this.look.capacity;
    this.written++;
  }

  /** Writes one triangle into the ring, its normal facing up. */
  private triangle(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, colour: THREE.Color): void {
    _n.crossVectors(_a.subVectors(b, a), _b.subVectors(c, a));
    if (_n.y < 0) _n.negate();
    _n.normalize();
    const t = this.next;
    const corners = [a, b, c];
    for (let k = 0; k < 3; k++) {
      const v = t * 3 + k;
      this.treads?.setXYZ(v, 0, 2, 0);
      this.positions.setXYZ(v, corners[k].x, corners[k].y, corners[k].z);
      this.colours.setXYZW(v, colour.r, colour.g, colour.b, 1);
      this.normals.setXYZ(v, _n.x, _n.y, _n.z);
    }
    if (this.dirty === 0) this.dirtyFrom = t;
    this.dirty++;
    this.next = (t + 1) % this.look.capacity;
    this.written++;
  }
}
