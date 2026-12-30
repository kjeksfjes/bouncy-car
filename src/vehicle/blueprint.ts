import * as THREE from 'three';
import { cutGap } from './panelGaps';
import { solidify, weldKey } from './solidify';

/** Piecewise-linear profile: [z, value] pairs sorted by z (front = −Z). */
export type Curve = readonly (readonly [number, number])[];

/**
 * A car body described like an orthographic drawing: profile curves along
 * the car's length, plus the cut lines that split it into parts. Heights are
 * metres above the drawing's ground line; `groundY` maps them to car-local Y.
 */
export interface CarBlueprint {
  groundY: number;
  /** Nose and tail Z. */
  front: number;
  rear: number;
  /** Nominal spacing between loft stations (m). */
  station: number;
  /** Plan-view half width of the body (at its widest, the hips). */
  halfWidth: Curve;
  /**
   * Cross-section of the lower body's side, from the lower lip up to the deck edge, as
   * [height, width] pairs: height as a fraction from the rocker (0) to the deck (1), width as a
   * fraction of `halfWidth`. Over a wheel arch the side is cut off at the arch (see sideSection).
   */
  side: Curve;
  /** Upper edge of the lower body: hood, beltline, trunk. */
  deck: Curve;
  /** Lower edge of the body outside the wheel arches. */
  rocker: Curve;
  /** Extra height at the centre line of hood, trunk and roof. */
  crown: number;
  /** Half width of the floor, i.e. where the inner wheel-well walls stand. */
  wellHalf: number;
  /** Wheel arches: centre Z, centre height and radius. */
  arches: readonly { z: number; h: number; radius: number }[];
  /** Cut lines (Z ranges) of detachable panels. */
  hood: readonly [number, number];
  trunk: readonly [number, number];
  /** The height the trunk lid folds down to over the tail panel. */
  trunkLip: number;
  door: readonly [number, number];
  greenhouse: {
    /** Roof height; its first and last Z are where the greenhouse meets the deck. */
    roof: Curve;
    sillHalf: number;
    roofHalf: number;
    windshieldTo: number;
    rearGlassFrom: number;
    doorGlass: readonly [number, number];
    quarterGlass: readonly [number, number];
  };
  /**
   * Door mirrors, a bullet shape: their glass's centre Z, and the housing's width (out from the
   * car), height and length (front to back), at its back, where the glass is.
   */
  mirror: { z: number; size: readonly [number, number, number] };
  /**
   * Openings cut into the nose and tail panels, each with a dark recess behind it: the front
   * surround (holding the headlights and grille), the slot and signal lights under it, the taillights and the rear plate.
   */
  openings: {
    /** Headlights inside the surround: x of each per side, centre height, lens radius. */
    head: { x: readonly number[]; h: number; radius: number };
    /** The recessed surround across the nose, centred: height, size, corner radius. */
    surround: { h: number; width: number; height: number; radius: number };
    /** One rounded-rectangle taillight hole per side: centre x and height, size, corner radius. */
    tail: { x: number; h: number; width: number; height: number; radius: number };
    /** The air slot under the front bumper, centred, behind the plate: height, size, corner radius. */
    slot: { h: number; width: number; height: number; radius: number };
    /** One round signal light per side under the front bumper: centre x and height, lens radius, and its recess's own depth. */
    signal: { x: number; h: number; radius: number; depth: number };
    /** The rear license plate, centred between the taillights, in a recess `margin` m larger all round. */
    plate: Plate & { margin: number };
    /** The hole in the surround's back wall into the engine bay, behind the grille: height and size. */
    grille: { h: number; width: number; height: number };
    /** Depth of the recess behind each lamp opening (m). */
    depth: number;
  };
  /**
   * A scoop on the hood, centred, feeding the air cleaner: Z range, half width at its foot (`top` ×
   * that at its top in front, so its sides slope), and its height over the hood at its front, where
   * it's open, running out level with the hood at its back. The mouth keeps to the scoop's own shape,
   * `edge` m inside its top and sides, and the hood runs straight in along its bottom. Behind it a duct
   * runs back to a `hole` through the hood: a cut-out (its Z range and half width) with a plate under
   * it that has the round hole itself, of `radius`, over the air cleaner. A seal under the hood closes
   * it round the air cleaner.
   */
  hoodScoop: {
    z: readonly [number, number];
    halfWidth: number;
    top: number;
    height: number;
    edge: number;
    hole: { z: readonly [number, number]; halfWidth: number; radius: number };
  };
  /**
   * The round air cleaner on top of the engine, centred: its middle along Z, the radius of its pan and
   * of the lid over the filter in it, and the heights of the pan's underside and rim and of the lid's
   * top. The air comes down round the lid and in through the filter's side. `sides`: how many the pan
   * has, and the collar that closes on its rim (even, so they're the same left and right).
   */
  airCleaner: { z: number; pan: number; lid: number; under: number; rim: number; top: number; sides: number };
  /** Shapes of the nose (a forward-leaning shark nose, a V in plan) and the tail (see EndShape). */
  nose: EndShape;
  tail: EndShape;
  /** Chrome bumpers at each end (see Bumper). */
  bumpers: { front: Bumper; rear: Bumper };
  /** The front license plate, centred, on a bracket from the panel under the bumper: its face `proud` m in front of it. */
  frontPlate: Plate & { proud: number };
  /** The trunk's lock on the tail panel: x, height and radius, in a round dish pressed into the paint. */
  trunkLock: { x: number; h: number; radius: number; dish: { radius: number; depth: number } };
  /** Twin exhaust under the floor, mirrored to both sides. Heights as for the body. */
  exhaust: {
    /** Pipe centre line on the right side, [x, height, z], from the manifold to the tip. */
    route: readonly (readonly [number, number, number])[];
    pipeRadius: number;
    /** One muffler per pipe: Z range, centre x and height, and its oval cross-section. */
    muffler: { z: readonly [number, number]; x: number; h: number; width: number; height: number };
    /** Chrome tip slid over the pipe's end: radius at the mouth, length. */
    tip: { radius: number; length: number };
  };
}

/**
 * Points near one end of the car are moved in toward the middle by `profile` (along the centre
 * line, by height: [height, metres]) plus `vee` growing linearly to `cornerX` across the width
 * (a V in plan), fading out over `blend` metres from the end.
 */
export interface EndShape {
  profile: Curve;
  vee: number;
  cornerX: number;
  blend: number;
}

/** A license plate: its middle's height, its size and corner radius. */
export interface Plate {
  h: number;
  width: number;
  height: number;
  radius: number;
}

/**
 * A bumper: a chrome section swept along a path in plan, straight across the end of the car,
 * round a 90° arc at each corner and back along the sides (before the end shapes bend it).
 */
export interface Bumper {
  /** Centre height, and how far beyond the end of the body its centre line sits. */
  h: number;
  gap: number;
  /** Section size: height, and depth (front to back). */
  height: number;
  depth: number;
  /** Half length of the straight part, radius of the corner arcs, length of the returns along the sides. */
  halfStraight: number;
  wrapRadius: number;
  wrapReturn: number;
  /** Where the lower edge rises over the license plate: half width and rise. */
  notch?: { halfWidth: number; rise: number };
  /** Vertical guards on the face, mirrored to both sides: x, bottom and top heights. */
  guards: { x: number; bottom: number; top: number };
}

export function sample(curve: Curve, z: number): number {
  if (z <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [z1, v1] = curve[i];
    if (z <= z1) {
      const [z0, v0] = curve[i - 1];
      return v0 + ((v1 - v0) * (z - z0)) / (z1 - z0);
    }
  }
  return curve[curve.length - 1][1];
}

/** Top of the wheel arches at `z` (−Infinity away from them). */
function archHeight(bp: CarBlueprint, z: number): number {
  let h = -Infinity;
  for (const a of bp.arches) {
    const dz = z - a.z;
    if (Math.abs(dz) < a.radius) h = Math.max(h, a.h + Math.sqrt(a.radius * a.radius - dz * dz));
  }
  return h;
}

/**
 * How high (car-local Y) the undamaged body's top is at `x`, `z`: hood, windshield, roof, rear
 * glass and trunk, sloping down from the roof's edge to the windows' foot; null beside the car, in
 * front of it or behind it. The hood scoop and mirrors don't count.
 */
export function bodyTop(bp: CarBlueprint, x: number, z: number): number | null {
  const out = Math.abs(x);
  if (z < bp.front || z > bp.rear || out > sample(bp.halfWidth, z)) return null;
  const deck = sample(bp.deck, z);
  const { roof, roofHalf, sillHalf } = bp.greenhouse;
  const cabin = z > roof[0][0] && z < roof[roof.length - 1][0] ? Math.max(0, sample(roof, z) - deck) : 0;
  const inward = THREE.MathUtils.clamp((sillHalf - out) / (sillHalf - roofHalf), 0, 1);
  return deck + cabin * inward + bp.crown + bp.groundY;
}

/** How high (car-local Y) the undamaged body's underside is at `x`, `z`: its floor, or the top of a wheel arch over the wheel. */
export function bodyFloor(bp: CarBlueprint, x: number, z: number): number {
  const floor = sample(bp.rocker, z);
  return (Math.abs(x) > bp.wellHalf ? Math.max(floor, archHeight(bp, z)) : floor) + bp.groundY;
}

/**
 * The lower body's side at `z` (right half), from the lower lip to the deck edge, as [x, height]
 * (heights above the drawing's ground line). Over an arch the side is cut off at the arch: it
 * keeps its shape above it, and the points below it gather on the arch's edge, as wide as the
 * side is there. So the arch is a clean cut through the full-width side, not tucked in round it.
 */
export function sideSection(bp: CarBlueprint, z: number): [number, number][] {
  const hw = sample(bp.halfWidth, z);
  const deck = sample(bp.deck, z);
  const rocker = sample(bp.rocker, z);
  const arch = Math.max(rocker, archHeight(bp, z));
  const from = (arch - rocker) / (deck - rocker);
  const lip = hw * sample(bp.side, from);
  return bp.side.map(([f, w]) => (f > from ? [hw * w, rocker + (deck - rocker) * f] : [lip, arch]));
}

/**
 * How far (m, along Z) the end shapes move a rest point: toward +Z at the nose, −Z at the tail.
 * A pure function of position, so everything built at an end (panels, recesses, grille, bumpers,
 * lights) moves together. Heights above the drawing's ground line.
 */
export function endShift(bp: CarBlueprint, x: number, h: number, z: number): number {
  const at = (shape: EndShape, fromEnd: number) => {
    const t = Math.max(0, fromEnd / shape.blend);
    if (t >= 1) return 0;
    // (1 − t)²: steepest at the end, where its slope (2 / blend × shift) must stay well under 1
    // or the panels fold through each other.
    return (sample(shape.profile, h) + shape.vee * Math.min(1, Math.abs(x) / shape.cornerX)) * (1 - t) ** 2;
  };
  return at(bp.nose, z - bp.front) - at(bp.tail, bp.rear - z);
}

/**
 * Half width of the body's side at `z` and height `h` (above the drawing's ground line), as
 * sideSection builds it (below an arch's edge, the side's width at the edge).
 */
export function sideHalfWidth(bp: CarBlueprint, z: number, h: number): number {
  const rocker = sample(bp.rocker, z);
  const deck = sample(bp.deck, z);
  const from = (Math.max(rocker, archHeight(bp, z)) - rocker) / (deck - rocker);
  return sample(bp.halfWidth, z) * sample(bp.side, Math.max(from, (h - rocker) / (deck - rocker)));
}

/** `recess` is drawn like `dark` but thin-walled: lamp recesses sit right behind the panel edges. */
/**
 * The inside of painted panels (never worn, see paintWear): `lining` in the engine bay and trunk,
 * painted like the outside but in their shade; `trim` round the cabin (doors, roof, the shell
 * between firewall and bulkhead), where real cars cover the metal. `gap` is the edges
 * rolled over into the gaps round the panels that open (see cutGap): thin, seen from both sides.
 * `throat` is the inside of the hood scoop, painted, darker the further in.
 */
export type PanelMaterial = 'paint' | 'lining' | 'trim' | 'dark' | 'glass' | 'recess' | 'surround' | 'chrome' | 'gap' | 'throat';
/** Body triangles (flat position arrays, car-local) grouped by part, then material. */
export type Panels = Map<string, Map<PanelMaterial, number[]>>;

/** Wall thickness per surface type (m): sheet metal reads as a visible edge, glass is thin. */
const THICKNESS: Record<PanelMaterial, number> = { paint: 0.03, lining: 0.03, trim: 0.03, dark: 0.03, glass: 0.01, recess: 0.005, surround: 0.005, chrome: 0.01, gap: 0, throat: 0 };
/** The roof's rounded edge: this share of its half width (see buildPanels' greenhouse). */
const ROOF_EDGE = 0.2;
/** Width (m, across the car) of the pillars beside the windshield and rear glass, and how far (m) they ease into the roof's edge. */
const PILLAR = 0.065;
const PILLAR_BLEND = 0.3;
/** Where the body is narrower than the window line, the sill line keeps this far (m) inside the deck edge. */
const SILL_INSIDE = 0.02;
/** The same beside the trunk lid, whose sides run along the sill line: the strip of body left outside it. */
const TRUNK_INSIDE = 0.06;
/** The parts that open, with a gap round them (see cutGap), and those of the body they meet. */
const OPENING_PARTS = ['hood', 'trunk', 'door-left', 'door-right'];
const FIXED_PARTS = ['shell', 'roof'];
/** Firewall and rear bulkhead are scaled down by this much to sit inside the skin. */
const INNER_WALL_SCALE = 0.93;
/**
 * The floor's ends stop this far (m) short of the nose and tail panels' outer faces (less where the
 * end shapes set them back: see endShift), inside the panels' thickness: carried on to the faces,
 * its thickness would lie in the nose's own plane and flicker through it, over the plate too.
 */
const FLOOR_SHORT = 0.042;

const within = (z: number, range: readonly [number, number]) => z >= range[0] && z <= range[1];
const sideName = (side: number) => (side > 0 ? 'right' : 'left');

const _ab = new THREE.Vector3();
const _ac = new THREE.Vector3();
const _n = new THREE.Vector3();
const _c = new THREE.Vector3();

/**
 * Lofts the body from the blueprint: a lower body (floor, wheel wells,
 * sides, deck), bulkheads around an open cabin, and a greenhouse (glass,
 * pillars, roof), sampled at stations along Z. Every quad is assigned to a
 * part by where it sits, so panels split exactly along the blueprint's cut
 * lines. Finally every surface is solidified to a real wall thickness.
 */
export function buildPanels(bp: CarBlueprint): Panels {
  const loft: Panels = new Map();
  const panels: Panels = new Map();
  const target = (into: Panels, part: string, mat: PanelMaterial) => {
    let mats = into.get(part);
    if (!mats) into.set(part, (mats = new Map()));
    if (!mats) panels.set(part, (mats = new Map()));
    let arr = mats.get(mat);
    if (!arr) mats.set(mat, (arr = []));
    return arr;
  };
  // Emits a triangle wound so its normal points away from `ref` (a point inside the body).
  const tri = (part: string, mat: PanelMaterial, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, ref: THREE.Vector3) => {
    _n.crossVectors(_ab.subVectors(b, a), _ac.subVectors(c, a));
    if (_n.lengthSq() < 1e-10) return;
    _c.copy(a).add(b).add(c).divideScalar(3).sub(ref);
    const [p, q] = _n.dot(_c) >= 0 ? [b, c] : [c, b];
    const out = target(loft, part, mat);
    for (const v of [a, p, q]) out.push(v.x, v.y, v.z + endShift(bp, v.x, v.y - gy, v.z));
  };
  // Corners round the end panels' openings, whose paint is thickened straight back into the body
  // (see capWithOpenings).
  const straight = new Map<string, THREE.Vector3>();
  const pinStraight = (p: THREE.Vector3, inward: number) =>
    straight.set(weldKey(p.x, p.y, p.z + endShift(bp, p.x, p.y - gy, p.z)), new THREE.Vector3(0, 0, inward));
  const quad = (part: string, mat: PanelMaterial, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, ref: THREE.Vector3) => {
    tri(part, mat, a, b, c, ref);
    tri(part, mat, a, c, d, ref);
  };

  const gy = bp.groundY;
  const gh = bp.greenhouse;
  const ghFrom = gh.roof[0][0];
  const ghTo = gh.roof[gh.roof.length - 1][0];
  const v = (x: number, h: number, z: number) => new THREE.Vector3(x, h + gy, z);

  // Stations: every cut line exactly, plus a regular grid in between.
  const marks = [
    bp.front, bp.rear, ...bp.hood, ...bp.hoodScoop.z, ...bp.hoodScoop.hole.z, ...bp.trunk, ...bp.door, ghFrom, ghTo, gh.windshieldTo, gh.rearGlassFrom,
    ...gh.doorGlass, ...gh.quarterGlass, ...bp.arches.flatMap((a) => [a.z - a.radius, a.z, a.z + a.radius]),
  ];
  const stations = [...new Set(marks)];
  for (let z = bp.front; z < bp.rear; z += bp.station) {
    if (marks.every((m) => Math.abs(m - z) > bp.station * 0.3)) stations.push(z);
  }
  stations.sort((a, b) => a - b);

  // Lower body cross-section (right half, x ≥ 0), from floor centre round to deck centre.
  // The floor and the deck between the sills are split into several strips: crumple zones
  // push the middle in further than the sides, and one wide strip would shear into slivers.
  // Two of the deck's lines run along the hood scoop's foot and the sides of its hole.
  const DECK_STRIPS = 4;
  // Point indices: the side runs from the lower lip (LIP) to the deck edge (DECK_EDGE).
  const LIP = 5;
  const DECK_EDGE = LIP + bp.side.length - 1;
  /**
   * The deck between the sills at `z`: the sill line's x and height, and the crown's height at the
   * centre line; straight between them (see deckAt).
   */
  const deckSpan = (z: number) => {
    const deck = sample(bp.deck, z);
    const side = sideSection(bp, z);
    const [edgeX] = side[side.length - 1];
    // Toward the tips the body narrows inside the window line: there the sill line keeps inside
    // the deck edge, or the deck would run out past it and fold back.
    const sillX = Math.min(gh.sillHalf, edgeX - (z >= bp.trunk[0] ? TRUNK_INSIDE : SILL_INSIDE));
    return { side, sillX, sill: deck + bp.crown * (1 - sillX / edgeX), centre: deck + bp.crown };
  };
  /** The deck's height at `z`, `x` out from the centre line (as lower builds it). */
  const deckAt = (z: number, x: number) => {
    const { sillX, sill, centre } = deckSpan(z);
    return x >= sillX ? sill : sill + (centre - sill) * (1 - x / sillX);
  };
  const lower = (z: number): [number, number][] => {
    const rocker = sample(bp.rocker, z);
    const { side, sillX, sill, centre } = deckSpan(z);
    const inner: [number, number][] = [];
    const foot = bp.hoodScoop.halfWidth;
    for (const x of [(sillX + foot) / 2, foot, bp.hoodScoop.hole.halfWidth]) inner.push([x, sill + (centre - sill) * (1 - x / sillX)]);
    return [
      [0, rocker], // 0 floor centre
      [bp.wellHalf / 2, rocker], // 1 floor middle
      [bp.wellHalf, rocker], // 2 floor edge
      [bp.wellHalf, side[0][1]], // 3 top of inner wheel-well wall
      // 4 end of the ledge under the lip, the paint's thickness short of it: there it meets the
      // paint's inside; carried on to the lip, its end would lie in the paint's outer face (where
      // the side stands upright to an arch's edge) and show through it.
      [Math.max(bp.wellHalf, side[0][0] - THICKNESS.paint), side[0][1]],
      ...side, // LIP .. DECK_EDGE: lower lip, side, shoulder, deck edge
      [sillX, sill], // window sill line
      ...inner, // deck between the sills
      [0, centre], // deck centre
    ];
  };
  /** Part and material for lower-body segment `seg` (between points seg and seg + 1), or null where the cabin is open. */
  const lowerPart = (zm: number, seg: number, side: number): [string, PanelMaterial] | null => {
    if (seg === LIP - 1) return null; // the paint's own edge closes it (see point 4)
    if (seg < LIP) return ['shell', 'dark']; // floor, wheel wells and the ledge under the lip
    // The door is the side all the way up to its window: the shoulder, the rounded top edge and the
    // ledge in to the sill line, so a door gone leaves the opening clear up to the glass.
    if (seg <= DECK_EDGE && within(zm, bp.door)) return [`door-${sideName(side)}`, 'paint'];
    if (seg < DECK_EDGE - 1) return ['shell', 'paint'];
    // The innermost strip is left out where the scoop's duct goes down through the hood.
    if (seg === DECK_EDGE + DECK_STRIPS && within(zm, bp.hoodScoop.hole.z)) return null;
    if (seg >= DECK_EDGE && within(zm, bp.hood)) return ['hood', 'paint'];
    if (seg > DECK_EDGE && within(zm, bp.trunk)) return ['trunk', 'paint'];
    // Between the sills the cabin opens up into the greenhouse; only a beltline ledge remains.
    if (seg > DECK_EDGE && zm > ghFrom && zm < ghTo) return null;
    return ['shell', 'paint'];
  };

  for (let i = 0; i < stations.length - 1; i++) {
    const z0 = stations[i];
    const z1 = stations[i + 1];
    const zm = (z0 + z1) / 2;
    const s0 = lower(z0);
    const s1 = lower(z1);
    // Reference point inside the body, pulled toward the middle along Z so faces that
    // point mostly forward/backward (nose, tail drop) still orient unambiguously.
    const refZ = THREE.MathUtils.clamp(zm, bp.front + 0.8, bp.rear - 0.8);
    const ref = v(0, (sample(bp.rocker, zm) + sample(bp.deck, zm)) / 2, refZ);
    // The floor and wheel wells face outward, toward the road and the wheels: down and out, seen from
    // a point well above the body. From mid-height instead, a housing's top (at the arch's height:
    // above mid-height over the wheel, below it toward the arch's ends) flipped facing along its
    // length, and the walls solidify grew on either side of the flip didn't meet: cracks.
    const wellRef = v(0, sample(bp.deck, zm) + 1, refZ);
    for (let j = 0; j < s0.length - 1; j++) {
      for (const side of [1, -1]) {
        const slot = lowerPart(zm, j, side);
        if (!slot) continue;
        const from = j < LIP && z0 === bp.front ? z0 + FLOOR_SHORT : z0;
        const to = j < LIP && z1 === bp.rear ? z1 - FLOOR_SHORT : z1;
        quad(
          slot[0], slot[1],
          v(side * s0[j][0], s0[j][1], from), v(side * s1[j][0], s1[j][1], to),
          v(side * s1[j + 1][0], s1[j + 1][1], to), v(side * s0[j + 1][0], s0[j + 1][1], from),
          j < LIP ? wellRef : ref,
        );
      }
    }
  }

  // Nose and tail caps (paint), firewall and rear-seat bulkhead (painted lining toward the engine
  // bay and trunk, trim toward the cabin), closing them off from each other. The caps have the
  // light openings cut out.
  const walls = [
    { z: bp.front, inward: 1, mat: 'paint' },
    { z: bp.rear, inward: -1, mat: 'paint' },
    { z: ghFrom, inward: 1, mat: 'lining' },
    { z: ghTo, inward: -1, mat: 'lining' },
  ] as const;
  for (const { z, inward, mat } of walls) {
    let s = lower(z);
    const mid = (sample(bp.rocker, z) + sample(bp.deck, z)) / 2;
    // Interior walls shrink toward their centre so their edges stay inside the skin
    // (an edge lying in the outer surface flickers against the paint).
    const k = mat === 'lining' ? INNER_WALL_SCALE : 1;
    const at = (x: number, h: number) => v(x * k, mid + (h - mid) * k, z);
    if (z === bp.rear) {
      // The trunk lid folds down over the top of the tail panel, which stops at the lid's lower edge.
      const top = s.slice(DECK_EDGE + 1);
      const lip = top.map(([x]): [number, number] => [x, bp.trunkLip]);
      for (let i = 0; i < top.length - 1; i++) {
        for (const side of [1, -1]) {
          quad(
            'trunk', 'paint',
            v(side * top[i][0], top[i][1], z), v(side * lip[i][0], lip[i][1], z),
            v(side * lip[i + 1][0], lip[i + 1][1], z), v(side * top[i + 1][0], top[i + 1][1], z),
            v(0, mid, z + inward * 0.2),
          );
        }
      }
      s = [...s.slice(0, DECK_EDGE + 2), ...lip];
    }
    const ring = [...s.map(([x, h]) => at(x, h)), ...s.slice(1, -1).reverse().map(([x, h]) => at(-x, h))];
    const center = v(0, mid, z);
    const ref = v(0, mid, z + inward * 0.2);
    if (mat === 'paint') {
      capWithOpenings(ring, panelOpenings(bp, z === bp.front ? 'front' : 'rear'), z, inward, bp.openings.depth, ref, tri, (p) => pinStraight(p, inward));
      continue;
    }
    for (let k = 0; k < ring.length; k++) tri('shell', mat, center, ring[k], ring[(k + 1) % ring.length], ref);
  }

  // Greenhouse cross-section (right half): sill → window top → roof edge → roof centre.
  // The inward lean (tumblehome) scales with the greenhouse's height, so where the roof
  // slopes down to the deck the panels stay planar instead of twisting (which flat
  // shading shows as saw teeth). Where it's low (the foot of the windshield and the rear
  // glass), its crown eases into the deck's, so it stands right on the deck there; its height
  // above the deck stays as the roof line has it.
  // Over the roof its rounded edge takes the outer ROOF_EDGE of its half width; beside the
  // windshield and rear glass the pillars are PILLAR wide, easing between over PILLAR_BLEND m.
  const maxRise = Math.max(...gh.roof.map(([z, h]) => h - sample(bp.deck, z)));
  const pillarShare = (z: number) => {
    const S = THREE.MathUtils.smoothstep;
    return Math.max(1 - S(z, gh.windshieldTo, gh.windshieldTo + PILLAR_BLEND), S(z, gh.rearGlassFrom - PILLAR_BLEND, gh.rearGlassFrom));
  };
  const upper = (z: number): [number, number][] => {
    const deck = sample(bp.deck, z);
    const rise = Math.max(deck, sample(gh.roof, z)) - deck;
    const high = rise / maxRise;
    const roofHalf = gh.sillHalf + (gh.roofHalf - gh.sillHalf) * high;
    const base = deckAt(z, gh.sillHalf);
    const roof = base + rise;
    const edgeX = roofHalf - THREE.MathUtils.lerp(roofHalf * ROOF_EDGE, PILLAR, pillarShare(z));
    const t = 0.85;
    return [
      [gh.sillHalf, base],
      [gh.sillHalf + (roofHalf - gh.sillHalf) * t, base + rise * t],
      [roofHalf, roof],
      // Its height above the deck, on a crown easing from the deck's own (low) to the roof's.
      [edgeX, rise + THREE.MathUtils.lerp(deckAt(z, edgeX), base + bp.crown * 0.6, high)],
      [0, rise + THREE.MathUtils.lerp(deckAt(z, 0), base + bp.crown, high)],
    ];
  };
  const upperPart = (zm: number, seg: number, side: number): [string, PanelMaterial] => {
    const zone = zm < gh.windshieldTo ? 'windshield' : zm > gh.rearGlassFrom ? 'rear' : 'roof';
    if (seg === 0) {
      if (within(zm, gh.doorGlass)) return [`door-glass-${sideName(side)}`, 'glass'];
      if (within(zm, gh.quarterGlass)) return [`quarter-glass-${sideName(side)}`, 'glass'];
      return ['roof', 'paint'];
    }
    if (seg === 1) return ['roof', 'paint'];
    if (seg === 2) return ['roof', 'paint'];
    if (zone === 'windshield') return ['windshield', 'glass'];
    return zone === 'rear' ? ['rear-glass', 'glass'] : ['roof', 'paint'];
  };

  const ghStations = stations.filter((z) => z >= ghFrom && z <= ghTo);
  for (let i = 0; i < ghStations.length - 1; i++) {
    const z0 = ghStations[i];
    const z1 = ghStations[i + 1];
    const zm = (z0 + z1) / 2;
    const s0 = upper(z0);
    const s1 = upper(z1);
    // Below the deck and at the cabin's middle: the sloped windshield and rear glass face
    // mostly forward/backward, so a reference at the face's own Z would be ambiguous.
    const ref = v(0, sample(bp.deck, zm) - 0.3, (ghFrom + ghTo) / 2);
    for (let j = 0; j < s0.length - 1; j++) {
      for (const side of [1, -1]) {
        const [part, mat] = upperPart(zm, j, side);
        quad(
          part, mat,
          v(side * s0[j][0], s0[j][1], z0), v(side * s1[j][0], s1[j][1], z1),
          v(side * s1[j + 1][0], s1[j + 1][1], z1), v(side * s0[j + 1][0], s0[j + 1][1], z0),
          ref,
        );
      }
    }
  }

  // The gaps round the panels that open; their rolled edges stay as they're laid (see addGapAttributes).
  const fixed = FIXED_PARTS.flatMap((part) => [...loft.get(part)!.values()]);
  for (const part of OPENING_PARTS) {
    const rolled = cutGap(loft.get(part)!.get('paint')!, fixed);
    target(panels, 'shell', 'gap').push(...rolled.body);
    target(panels, part, 'gap').push(...rolled.panel);
  }

  /** Whether the hood's triangle at `t` is the floor of the scoop's duct, in front of the hole. */
  const inScoop = (triangles: number[], t: number) => {
    const middle = (axis: number) => (triangles[t + axis] + triangles[t + 3 + axis] + triangles[t + 6 + axis]) / 3;
    return Math.abs(middle(0)) < bp.hoodScoop.halfWidth && within(middle(2), [bp.hoodScoop.z[0], bp.hoodScoop.hole.z[0]]);
  };
  for (const [part, byMaterial] of loft) {
    for (const [mat, triangles] of byMaterial) {
      const { outer, inner } = solidify(triangles, THICKNESS[mat], part === 'shell' && mat === 'paint' ? straight : undefined);
      if (part === 'hood') {
        for (let t = 0; t < outer.length; t += 9) target(panels, part, inScoop(outer, t) ? 'throat' : mat).push(...outer.slice(t, t + 9));
      } else target(panels, part, mat).push(...outer);
      // A bulkhead's lining faces the bay or trunk; its other side faces the cabin.
      if (mat !== 'paint') {
        target(panels, part, mat === 'lining' ? 'trim' : mat).push(...inner);
        continue;
      }
      // The inside of a painted panel: trim where it faces the cabin, painted lining elsewhere.
      const cabinPart = part === 'roof' || part.startsWith('door-');
      for (let t = 0; t < inner.length; t += 9) {
        const zm = (inner[t + 2] + inner[t + 5] + inner[t + 8]) / 3;
        const inCabin = cabinPart || (part === 'shell' && zm > ghFrom && zm < ghTo);
        target(panels, part, inCabin ? 'trim' : 'lining').push(...inner.slice(t, t + 9));
      }
    }
  }

  // Body-coloured mirrors are their own parts (they ride on the doors and can be knocked off);
  // the scoop rides on the hood.
  for (const side of [1, -1]) {
    const deck = sample(bp.deck, bp.mirror.z);
    const name = `mirror-${sideName(side)}`;
    for (const [mat, triangles] of mirrorSolids(bp.mirror, side, gh.sillHalf, deck + gy)) target(panels, name, mat).push(...triangles);
  }
  // The rear-view mirror rides on the roof, hung under it at the windshield's top.
  for (const [mat, triangles] of rearViewSolids(bp)) target(panels, 'roof', mat).push(...triangles);
  // The scoop rides on the hood, its duct going down where the hood is left out (see lowerPart).
  // The hood is straight from station to station: the scoop stands on it as it's drawn.
  const hoodAt = (x: number, z: number) => {
    const i = Math.max(1, stations.findIndex((s) => s >= z));
    const [from, to] = [stations[i - 1], stations[i]];
    return THREE.MathUtils.lerp(deckAt(from, Math.abs(x)), deckAt(to, Math.abs(x)), (z - from) / (to - from)) + gy;
  };
  for (const [mat, triangles] of scoopSolids(bp, hoodAt, stations)) target(panels, 'hood', mat).push(...triangles);
  target(panels, 'hood', 'dark').push(...strikerSolid(bp, (x, z) => hoodAt(x, z) - THICKNESS.paint));

  return panels;
}

/**
 * Where the hood latches (z, on the radiator support's bar) and the height (over the ground line) of
 * the latch's hook, which the striker under the hood hangs round (see engineParts for the latch).
 */
export const HOOD_LATCH = { z: -2.14, catch: 0.885 };

/** The latch's striker under the hood's front: a plate against its underside (`under`, car-local) and a loop down round the latch's hook. */
function strikerSolid(bp: CarBlueprint, under: (x: number, z: number) => number): number[] {
  const { z } = HOOD_LATCH;
  const hook = HOOD_LATCH.catch + bp.groundY;
  const top = under(0, z) + 0.004;
  /** A box between two corners (y from, to; z from, to), `half` wide to either side. */
  const box = (half: number, y0: number, y1: number, z0: number, z1: number) => [
    ...new THREE.BoxGeometry(2 * half, y1 - y0, z1 - z0).toNonIndexed().translate(0, (y0 + y1) / 2, (z0 + z1) / 2).getAttribute('position').array,
  ];
  return [
    ...box(0.04, top - 0.012, top, z - 0.03, z + 0.03),
    ...box(0.004, hook - 0.012, top, z - 0.018, z - 0.01),
    ...box(0.004, hook - 0.012, top, z + 0.01, z + 0.018),
    ...box(0.004, hook - 0.014, hook - 0.006, z - 0.018, z + 0.018),
  ];
}

/**
 * The edge of the scoop's mouth, from its front in: [m outside the mouth, m behind the front]. Rolled
 * over like the sheet metal it is. By eye.
 */
const SCOOP_LIP = [[0.007, 0], [0.003, 0.0015], [0.0008, 0.004], [0, 0.008]] as const;
/** Where the duct's walls have corners on their way to the hole, as shares of it; between them they reach down into the hood. */
const SCOOP_DUCT = [0.1, 0.5, 0.9];
/** The duct at the hole (m): how far its top is under the scoop's, and its walls inside the hole's. */
const SCOOP_BACK = { edge: 0.005, inset: 0.004 };
/** The plate with the round hole (see scoopSolids): how far (m) under the hood's underside it is, and how far its hole's rim is turned down. */
const SCOOP_PLATE = { below: 0.003, rim: 0.008 };
/** How the duct's floor bends down over the hole's front edge: [m back from it, share of the way down through the hood]. By eye. */
const SCOOP_BEND = [[0.01, 0.06], [0.019, 0.24], [0.026, 0.54], [0.03, 1]] as const;
/** How far (m) the scoop goes on down into the hood under its foot (less than the paint's thickness). */
const SCOOP_SUNK = 0.015;
/**
 * The round rubber collar under the hood, closing the hole against the air cleaner's pan, so the air
 * from the scoop goes to the filter and the engine bay's hot air stays out (m): how far past the hole's
 * corners it reaches against the hood, how far it's sunk into the hood's underside there, how far above
 * the pan's rim it has narrowed to it (`clear` outside it, just not touching), how far it goes down
 * over the rim, and its thickness.
 */
const SCOOP_SEAL = { cover: 0.012, sunk: 0.002, above: 0.006, clear: 0.0015, overlap: 0.012, thickness: 0.008 };

/**
 * The hood scoop (see CarBlueprint.hoodScoop), standing on the hood and following its crown: sides
 * sloping in, running out into the hood at the back, open at the front, with the duct inside it and the
 * seal under it. `hoodAt` is the hood's height (car-local Y) at x, z, and `bends` where along Z it
 * has its corners.
 */
function scoopSolids(bp: CarBlueprint, hoodAt: (x: number, z: number) => number, bends: readonly number[]): Map<PanelMaterial, number[]> {
  const s = bp.hoodScoop;
  const [front, back] = s.z;
  const holeHalf = s.hole.halfWidth;
  /** How high the scoop stands over the hood at z, and how much further in its sides are per metre up. */
  const rise = (z: number) => s.height * ((back - z) / (back - front));
  const lean = (s.halfWidth * (1 - s.top)) / s.height;

  const paint: number[] = [];
  const duct: number[] = [];
  const seal: number[] = [];
  /** Adds a triangle, unless it's flat (where the scoop runs out into the hood). */
  const put = (into: number[], a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    if (new THREE.Triangle(a, b, c).getArea() < 1e-9) return;
    for (const p of [a, b, c]) into.push(p.x, p.y, p.z);
  };

  // Rings round the scoop at one z, along the hood from -X and back along the top.
  const across = [-1, -0.5, 0, 0.5, 1];
  /** The scoop's section at z, or one inside it: `edge` from its top and sides and `sill` over the hood, its sides moved in the `share` of the way to `half` from the middle. */
  const ring = (z: number, edge = 0, sill = 0, narrow = { half: 0, share: 0 }) => {
    const sideAt = (up: number) => THREE.MathUtils.lerp(s.halfWidth - lean * up - edge * Math.hypot(1, lean), narrow.half, narrow.share);
    const on = (x: number, up: number) => new THREE.Vector3(x, hoodAt(x, z) + up, z);
    const top = rise(z) - edge;
    return [
      ...across.map((f) => on(f * sideAt(sill), sill)),
      ...across.map((f) => on(-f * sideAt(top), top)),
    ];
  };
  /** A ring's edges along the hood, by their first corner. */
  const FLOOR = [0, 1, 2, 3];
  /** Joins two rings, but for the edges `open` (by their first corner), split alike left and right. */
  const join = (into: number[], a: THREE.Vector3[], b: THREE.Vector3[], open: readonly number[] = []) => {
    a.forEach((_, j) => {
      if (open.includes(j)) return;
      const k = (j + 1) % a.length;
      if (a[j].x + a[k].x > 0) {
        put(into, a[j], b[j], a[k]);
        put(into, b[j], b[k], a[k]);
      } else {
        put(into, a[j], b[j], b[k]);
        put(into, a[j], b[k], a[k]);
      }
    });
  };

  // The outside, with corners at every bend of the hood, so its foot lies on the hood all the way.
  const outside = bends.filter((z) => z >= front && z <= back).map((z) => ring(z));
  outside.reduce((a, b) => (join(paint, b, a, FLOOR), b));
  // Its foot goes on down into the hood's thickness, so a dent opens no gap under it.
  const foot = [...outside.map((r) => r[4]), ...outside[outside.length - 1].slice(0, 4).reverse(), ...outside.map((r) => r[0]).reverse().slice(1)];
  const sunk = foot.map((p) => p.clone().setY(p.y - SCOOP_SUNK));
  for (let i = 0; i < foot.length - 1; i++) {
    put(paint, foot[i], foot[i + 1], sunk[i]);
    put(paint, foot[i + 1], sunk[i + 1], sunk[i]);
  }
  // The mouth's edge, rolled in round its top and sides; along the bottom the hood runs straight in.
  const lip = SCOOP_LIP.map(([out, z]) => ring(front + z, s.edge - out));
  [outside[0], ...lip].reduce((a, b) => (join(paint, a, b, FLOOR), b));

  // The duct: its walls narrow to the hole's width on their way there, then run on over it. Its floor
  // is the hood itself (see buildPanels), and its walls go a little way down into that, for dents.
  const [holeFrom, holeTo] = s.hole.z;
  const inside = holeHalf - SCOOP_BACK.inset;
  const start = front + SCOOP_LIP[SCOOP_LIP.length - 1][1];
  const at = (share: number) => {
    const mix = (a: number, b: number) => THREE.MathUtils.lerp(a, b, share);
    return ring(mix(start, holeFrom), mix(s.edge, SCOOP_BACK.edge), -SCOOP_SUNK, { half: inside, share });
  };
  const over = [0, 1 / 3, 2 / 3, 1].map((share) =>
    ring(THREE.MathUtils.lerp(holeFrom, holeTo - SCOOP_BACK.inset, share), SCOOP_BACK.edge, 0, { half: inside, share: 1 }),
  );
  [lip[lip.length - 1], ...SCOOP_DUCT.map(at), ...over].reduce((a, b) => (join(duct, a, b, FLOOR), b));
  const end = over[over.length - 1];
  end.forEach((p, j) => put(duct, centreOf(end), end[(j + 1) % end.length], p));

  // Down through the hole: the floor bends over its front edge, and the sides and back go straight
  // down, from the front on the right round to the front on the left.
  const down = (points: THREE.Vector3[], by: number, on = 0) => points.map((p) => new THREE.Vector3(p.x, p.y - by, p.z + on));
  const edge = over[0].slice(0, FLOOR.length + 1);
  [edge, ...SCOOP_BEND.map(([on, share]) => down(edge, share * THICKNESS.paint, on))].reduce((a, b) => (join(duct, a, b, [FLOOR.length]), b));
  const rim = [...over.map((r) => r[4]), ...end.slice(0, 4).reverse(), ...over.map((r) => r[0]).reverse().slice(1)];
  join(duct, rim, down(rim, THICKNESS.paint), [rim.length - 1]);

  // The collar, from the hood's underside round the hole in to the air cleaner's pan and down over its rim.
  const cleaner = bp.airCleaner;
  const rimTop = cleaner.rim + bp.groundY;
  const loop = (radius: number, height: (x: number, z: number) => number) =>
    Array.from({ length: cleaner.sides }, (_, i) => {
      const angle = -Math.PI + (i / cleaner.sides) * 2 * Math.PI;
      const [x, z] = [Math.cos(angle) * radius, cleaner.z + Math.sin(angle) * radius];
      return new THREE.Vector3(x, height(x, z), z);
    });
  // Out to the hole's furthest corner, at the middle of the collar's sides, where they're closest in.
  const corner = Math.max(...s.hole.z.map((z) => Math.hypot(holeHalf, z - cleaner.z)));
  const widest = (corner + SCOOP_SEAL.cover) / Math.cos(Math.PI / cleaner.sides);
  const collar = (out: number) => [
    loop(widest + out, (x, z) => hoodAt(x, z) - THICKNESS.paint + SCOOP_SEAL.sunk),
    loop(cleaner.pan + SCOOP_SEAL.clear + out, () => rimTop + SCOOP_SEAL.above),
    loop(cleaner.pan + SCOOP_SEAL.clear + out, () => rimTop - SCOOP_SEAL.overlap),
  ];
  const lining = collar(0);
  lining.reduce((a, b) => (join(seal, a, b), b));
  [lining[2], ...collar(SCOOP_SEAL.thickness).reverse()].reduce((a, b) => (join(seal, a, b), b));

  // The plate across the collar's top, under the hood's cut-out: painted, with a round hole in it whose
  // rim is turned down. Black on top, where it's the bottom of the duct.
  const under = (drop: number) => (x: number, z: number) => hoodAt(x, z) - THICKNESS.paint - drop;
  const plate = [
    loop(widest, under(SCOOP_PLATE.below)),
    loop(s.hole.radius, under(SCOOP_PLATE.below)),
    loop(s.hole.radius, under(SCOOP_PLATE.below + SCOOP_PLATE.rim)),
  ];
  plate.reduce((a, b) => (join(duct, a, b), b));
  const underside: number[] = [];
  [...plate].reverse().reduce((a, b) => (join(underside, a, b), b));
  return new Map([['paint', paint], ['throat', duct], ['dark', seal], ['lining', underside]]);
}

/** The centre of a ring of points. */
const centreOf = (ring: readonly THREE.Vector3[]) => ring.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(ring.length);

/**
 * A closed solid through convex rings of equal size (in order along it), capped at both ends,
 * as triangles pushed onto `into`, each wound to face away from the solid's middle.
 */
function closedLoft(into: number[], rings: readonly (readonly THREE.Vector3[])[]): void {
  const inside = rings.reduce((sum, r) => sum.add(centreOf(r)), new THREE.Vector3()).divideScalar(rings.length);
  const put = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    _n.crossVectors(_ab.subVectors(b, a), _ac.subVectors(c, a));
    const [p, q] = _n.dot(_c.copy(a).add(b).add(c).divideScalar(3).sub(inside)) >= 0 ? [b, c] : [c, b];
    for (const v of [a, p, q]) into.push(v.x, v.y, v.z);
  };
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < rings[i].length; j++) {
      const k = (j + 1) % rings[i].length;
      put(rings[i][j], rings[i + 1][j], rings[i + 1][k]);
      put(rings[i][j], rings[i + 1][k], rings[i][k]);
    }
  }
  for (const ring of [rings[0], rings[rings.length - 1]]) {
    const c = centreOf(ring);
    for (let j = 0; j < ring.length; j++) put(c, ring[j], ring[(j + 1) % ring.length]);
  }
}

/**
 * The rear-view mirror, hung from the roof at the top of the windshield on the centre line: a
 * dark housing, a rounded rectangle `size` wide, tall and deep, its back (with a chrome glass
 * `glass` × its size, standing `proud` out of it) facing back; a short stalk up from it to a pad
 * under the roof, `drop` m above the housing's top. By eye, after 70s cars.
 */
const REAR_VIEW = { behind: 0.03, size: [0.24, 0.065, 0.03] as const, radius: 0.02, glass: 0.9, proud: 0.002, drop: 0.045, stalk: 0.006 };

/**
 * Where the rear-view mirror hangs (car-local): under the roof (its underside's height,
 * `roofUnder`) at the windshield's top, and its housing's centre (`zc`, `yc`).
 */
function rearViewPlace(bp: CarBlueprint) {
  const z = bp.greenhouse.windshieldTo;
  const roofUnder = sample(bp.greenhouse.roof, z) + bp.crown - THICKNESS.paint + bp.groundY;
  return { roofUnder, zc: z + REAR_VIEW.behind, yc: roofUnder - REAR_VIEW.drop - REAR_VIEW.size[1] / 2 };
}

/**
 * Where something hung from the rear-view mirror's stalk hangs from (car-local): just above the
 * housing, in front of it (on the windshield's side), so it hangs clear of it; how far below that the
 * housing's underside is; and the housing itself as a box, to find its corners in the roof's mesh.
 */
export function rearViewHang(bp: CarBlueprint): { at: THREE.Vector3; clear: number; housing: THREE.Box3 } {
  const { zc, yc } = rearViewPlace(bp);
  const [w, h, d] = REAR_VIEW.size;
  const above = 0.006;
  // A millimetre roomier than the housing, so rounding doesn't leave out its own corners.
  const housing = new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(0, yc, zc), new THREE.Vector3(w, h, d)).expandByScalar(0.001);
  return { at: new THREE.Vector3(0, yc + h / 2 + above, zc - d / 2 - 0.006), clear: h + above, housing };
}

/** The rear-view mirror (see REAR_VIEW) as closed solids by material, car-local. */
function rearViewSolids(bp: CarBlueprint): [PanelMaterial, number[]][] {
  const R = REAR_VIEW;
  const [w, h, d] = R.size;
  const dark: number[] = [];
  const chrome: number[] = [];
  const { roofUnder, zc, yc } = rearViewPlace(bp);
  const section = (scale: number, at: number) => roundedRect(0, yc, w * scale, h * scale, R.radius * scale).map((p) => new THREE.Vector3(p.x, p.y, at));
  // Housing: narrower toward the windshield, full at the back.
  closedLoft(dark, [section(0.85, zc - d / 2), section(1, zc - d / 6), section(1, zc + d / 2)]);
  closedLoft(chrome, [section(R.glass, zc + d / 2 - 0.003), section(R.glass, zc + d / 2 + R.proud)]);
  // The stalk, from the housing's top to the roof, and a pad there.
  const square = (y: number, half: number, deep: number) =>
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, k]) => new THREE.Vector3(half * i, y, zc + deep * k));
  closedLoft(dark, [square(yc + h / 2 - 0.005, R.stalk, R.stalk), square(roofUnder + 0.005, R.stalk, R.stalk)]);
  closedLoft(dark, [square(roofUnder - 0.008, 0.02, 0.015), square(roofUnder + 0.005, 0.02, 0.015)]);
  return [['dark', dark], ['chrome', chrome]];
}

/**
 * A bullet mirror's housing at its back (as a share of `mirror.size`), from its nose forward of
 * that to the glass: rounded, swelling quickly to full size. By eye, after 70s racing mirrors.
 */
const MIRROR_SWELL = [0.3, 0.72, 0.92, 1, 1];
/** Its glass: this share of the housing's back, standing out of it (m). */
const MIRROR_GLASS = { share: 0.84, proud: 0.003 };
/** Its stalk: from a foot on the door's top (half width, height, half length), `rise` m up to the housing; the stalk's half width. */
const MIRROR_STALK = { rise: 0.04, half: 0.012, foot: [0.035, 0.012, 0.045] as const };
/** Corners round the mirror housing's oval section. */
const MIRROR_SIDES = 10;

/**
 * A door mirror (right side `side` 1, left −1) as closed solids by material, car-local: a foot on
 * the door's top at `deck` (its height, car-local) just outside the window line `sillHalf`, a
 * slim stalk leaning out and up from it, and a rounded housing on it, its nose forward and its
 * chrome glass facing back.
 */
function mirrorSolids(mirror: CarBlueprint['mirror'], side: number, sillHalf: number, deck: number): [PanelMaterial, number[]][] {
  const [width, height, length] = mirror.size;
  const S = MIRROR_STALK;
  const paint: number[] = [];
  const chrome: number[] = [];
  const loft = closedLoft;
  const oval = (x: number, y: number, z: number, rx: number, ry: number) =>
    Array.from({ length: MIRROR_SIDES }, (_, k) => {
      const a = (k / MIRROR_SIDES) * Math.PI * 2;
      return new THREE.Vector3(side * (x + rx * Math.cos(a)), y + ry * Math.sin(a), z);
    });
  const rect = (x: number, y: number, z: number, hx: number, hz: number) =>
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, k]) => new THREE.Vector3(side * (x + hx * i), y, z + hz * k));

  // The housing: its back (where the glass is) at the mirror's Z plus half its length.
  const hx = sillHalf + S.foot[0] + width / 2;
  const hy = deck + S.foot[1] + S.rise + height / 2;
  const back = mirror.z + length / 2;
  const n = MIRROR_SWELL.length;
  loft(paint, MIRROR_SWELL.map((s, i) => oval(hx, hy, back - length * (1 - i / (n - 1)), (width / 2) * s, (height / 2) * s)));
  // The glass, a thin chrome oval just proud of the housing's back.
  const g = MIRROR_GLASS.share;
  loft(chrome, [oval(hx, hy, back - 0.004, (width / 2) * g, (height / 2) * g), oval(hx, hy, back + MIRROR_GLASS.proud, (width / 2) * g, (height / 2) * g)]);
  // The foot on the door's top, and the stalk from it, leaning out to under the housing's inner half.
  const fx = sillHalf + S.foot[0];
  loft(paint, [rect(fx, deck - 0.01, mirror.z, S.foot[0], S.foot[2]), rect(fx, deck + S.foot[1], mirror.z, S.foot[0] * 0.8, S.foot[2] * 0.8)]);
  loft(paint, [
    rect(fx + S.foot[0] * 0.3, deck + S.foot[1] - 0.005, mirror.z + 0.01, S.half, S.half * 1.6),
    rect(hx - width * 0.15, hy - height * 0.3, mirror.z + 0.02, S.half * 0.8, S.half * 1.3),
  ]);
  return [['paint', paint], ['chrome', chrome]];
}

/** Applies the end shapes (see endShift) to a car-local geometry, in place. */
export function bendEnds(bp: CarBlueprint, geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    pos.setZ(i, pos.getZ(i) + endShift(bp, pos.getX(i), pos.getY(i) - bp.groundY, pos.getZ(i)));
  }
  pos.needsUpdate = true;
  return geometry;
}

type Tri = (part: string, mat: PanelMaterial, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, ref: THREE.Vector3) => void;

/** Recess walls sit this far (m) inside the opening, so they don't share a plane with the panel's rim. */
const RECESS_INSET = 0.003;
/**
 * The recess starts this far (m) behind the panel's outer surface: solidify closes its open
 * front edge with a dark ring as wide as its wall thickness, which would z-fight with the paint
 * if it lay in the panel's plane. Behind it, the ring is hidden inside the panel's thickness.
 * Its walls are thin (`recess` thickness) and grow outward, so an opening near the panel's
 * edge doesn't poke out through the corner.
 */
const RECESS_START = 0.006;

/** A dish's flat floor, as a share of its radius (see Opening.dish). */
const DISH_FLOOR = 0.6;

interface Opening {
  /** (x, y) outline in car-local coordinates. */
  outline: THREE.Vector2[];
  /** A hole in the recess's back wall (x, y; the surround's opens into the engine bay). */
  hole?: THREE.Vector2[];
  /** What the recess is lined with: `surround` for the nose's (dust settles in it), else `recess` (a hole once its lamp or plate is gone). */
  lining?: 'recess' | 'surround';
  /** The recess's depth (m), where it isn't the openings' shared one. */
  depth?: number;
  /** Not cut out but pressed in: a shallow dish of the panel's own paint, this deep (m). */
  dish?: number;
}

const rect = (cx: number, cy: number, width: number, height: number) => [
  new THREE.Vector2(cx - width / 2, cy - height / 2),
  new THREE.Vector2(cx + width / 2, cy - height / 2),
  new THREE.Vector2(cx + width / 2, cy + height / 2),
  new THREE.Vector2(cx - width / 2, cy + height / 2),
];

/** A rounded rectangle, counter-clockwise, with `segments` edges per corner. */
const roundedRect = (cx: number, cy: number, width: number, height: number, radius: number, segments = 3) => {
  const points: THREE.Vector2[] = [];
  const corners = [
    [width / 2 - radius, -height / 2 + radius, -Math.PI / 2],
    [width / 2 - radius, height / 2 - radius, 0],
    [-width / 2 + radius, height / 2 - radius, Math.PI / 2],
    [-width / 2 + radius, -height / 2 + radius, Math.PI],
  ];
  for (const [x, y, from] of corners) {
    for (let i = 0; i <= segments; i++) {
      const a = from + (i / segments) * (Math.PI / 2);
      points.push(new THREE.Vector2(cx + x + Math.cos(a) * radius, cy + y + Math.sin(a) * radius));
    }
  }
  return points;
};

/** How far (m) a signal light's opening reaches outside its lens: its chrome ring covers the gap. */
const SIGNAL_GAP = 0.007;

/** A circle, counter-clockwise. */
const circle = (cx: number, cy: number, radius: number, segments = 12) =>
  Array.from({ length: segments }, (_, i) => {
    const a = (i / segments) * Math.PI * 2;
    return new THREE.Vector2(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
  });

/** Openings in an end panel. */
function panelOpenings(bp: CarBlueprint, end: 'front' | 'rear'): Opening[] {
  const L = bp.openings;
  const gy = bp.groundY;
  const openings: Opening[] = [];
  if (end === 'front') {
    const { h, width, height, radius } = L.surround;
    const g = L.grille;
    const s = L.slot;
    openings.push({ outline: roundedRect(0, s.h + gy, s.width, s.height, s.radius) });
    for (const side of [-1, 1]) openings.push({ outline: circle(side * L.signal.x, L.signal.h + gy, L.signal.radius + SIGNAL_GAP), depth: L.signal.depth });
    openings.push({ outline: roundedRect(0, h + gy, width, height, radius), hole: rect(0, g.h + gy, g.width, g.height), lining: 'surround' });
  } else {
    const { plate } = L;
    const m = plate.margin;
    openings.push({ outline: roundedRect(0, plate.h + gy, plate.width + 2 * m, plate.height + 2 * m, plate.radius + m) });
    const { trunkLock: lock } = bp;
    openings.push({ outline: circle(lock.x, lock.h + gy, lock.dish.radius, 16), dish: lock.dish.depth });
    const { x, h, width, height, radius } = L.tail;
    for (const side of [-1, 1]) openings.push({ outline: roundedRect(side * x, h + gy, width, height, radius) });
  }
  return openings;
}

/**
 * Longest edge (m) along an end panel's openings and their recesses (END_PANEL_EDGE), and inside
 * the panel and the recess back walls (END_PANEL_INNER). The crumple zones bend the body only at
 * its vertices: a longer edge stays a straight bar across a crushed nose, and triangulating a
 * panel that's a thin frame round wide openings joins points far across it. Under the crush
 * columns' spacing (≈0.22 m). The panel's outer edge keeps the body skin's own points (every
 * 0.2–0.3 m), so the seam with the skin stays closed.
 */
const END_PANEL_EDGE = 0.1;
const END_PANEL_INNER = 0.15;

/**
 * Triangulates a polygon with holes into triangles no wider than `max` inside, so it bends with a
 * crush (see END_PANEL_INNER). Returns the points (the rings' own, then added ones) and the
 * triangles as index triples. Steps:
 * 1. Triangulate the rings without the points lying in a row between their neighbours: on its own,
 *    three's triangulator lays zero-area triangles along such rows and fans long slivers off them.
 * 2. Put those points back, each splitting the ring edge it lies on (one triangle uses it).
 * 3. Delaunay flips: an inside edge whose two opposite corners see it at over 180° together is
 *    swapped for the other diagonal of their (convex) quad. This turns slivers into fat triangles.
 * 4. Split every inside edge longer than `max` at its middle, in both triangles, longest first,
 *    flipping again after each pass, until none is left. An edge whose middle would land within
 *    OUTLINE_GAP of a ring is left: it runs along a sliver of panel too thin to bend anyway.
 * Ring edges are never split or flipped, so the panel keeps its outline's points exactly.
 */
function triangulateFine(contour: THREE.Vector2[], holes: THREE.Vector2[][], max: number): { points: THREE.Vector2[]; tris: number[][] } {
  const OUTLINE_GAP = 0.002;
  const cross = (a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2) => (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
  const key = (a: number, b: number) => (a < b ? a * 1_000_000 + b : b * 1_000_000 + a);
  const rings = [contour, ...holes];

  // 1. Corners only: a point in a row with its neighbours and between them is left out for now
  // (a point where the ring doubles back on itself stays).
  const between = (a: THREE.Vector2, p: THREE.Vector2, b: THREE.Vector2) =>
    Math.abs(cross(a, p, b)) <= 1e-9 && p.clone().sub(a).dot(b.clone().sub(p)) > 0;
  const simple = rings.map((ring) => ring.filter((p, i) => !between(ring[(i - 1 + ring.length) % ring.length], p, ring[(i + 1) % ring.length])));
  // triangulateShape reorders the rings in place: list the points after it.
  const tris = THREE.ShapeUtils.triangulateShape(simple[0], simple.slice(1)).map((t) => [...t]);
  const points = simple.flat();
  const indexOf = new Map(points.map((p, i) => [p, i]));
  const edgeIn = (t: number[], e: number) => t.findIndex((v, i) => key(v, t[(i + 1) % 3]) === e);
  /** Splits edge e (index pair) at point m in triangle t: (p, q, r) → (p, m, r) and (m, q, r). */
  const splitIn = (t: number, e: number, m: number): number => {
    const tri = tris[t];
    const k = edgeIn(tri, e);
    const [p, q, r] = [tri[k], tri[(k + 1) % 3], tri[(k + 2) % 3]];
    tris[t] = [p, m, r];
    return tris.push([m, q, r]) - 1;
  };

  // 2. The left-out points back, walking each ring from a corner.
  const outline = new Set<number>();
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    const kept = new Set(simple[r]);
    const start = ring.findIndex((p) => kept.has(p));
    let prev = indexOf.get(ring[start])!;
    for (let s = 1; s <= ring.length; s++) {
      const p = ring[(start + s) % ring.length];
      if (kept.has(p)) {
        outline.add(key(prev, indexOf.get(p)!));
        prev = indexOf.get(p)!;
        continue;
      }
      let n = s;
      while (!kept.has(ring[(start + n) % ring.length])) n++;
      const e = key(prev, indexOf.get(ring[(start + n) % ring.length])!);
      const t = tris.findIndex((tri) => edgeIn(tri, e) >= 0);
      if (t < 0) throw new Error('End panel: a ring edge is missing from its triangulation');
      const m = points.push(p) - 1;
      indexOf.set(p, m);
      splitIn(t, e, m);
      outline.add(key(prev, m));
      prev = m;
    }
  }

  const owners = () => {
    const map = new Map<number, number[]>();
    tris.forEach((t, i) => {
      for (let k = 0; k < 3; k++) {
        const e = key(t[k], t[(k + 1) % 3]);
        const list = map.get(e);
        if (list) list.push(i);
        else map.set(e, [i]);
      }
    });
    return map;
  };
  const angle = (o: number, p: number, q: number) => {
    const u = points[p].clone().sub(points[o]);
    const w = points[q].clone().sub(points[o]);
    return Math.acos(THREE.MathUtils.clamp(u.dot(w) / (u.length() * w.length()), -1, 1));
  };
  // 3. Flips, until a round makes none.
  const flip = () => {
    for (let round = 0; ; round++) {
      if (round > 200) throw new Error('End panel: edge flips did not settle');
      let flips = 0;
      const done = new Set<number>();
      for (const [e, users] of owners()) {
        if (users.length !== 2 || outline.has(e) || users.some((t) => done.has(t))) continue;
        const a = Math.floor(e / 1_000_000);
        const b = e % 1_000_000;
        const [t1, t2] = users;
        const c = tris[t1].find((v) => v !== a && v !== b)!;
        const d = tris[t2].find((v) => v !== a && v !== b)!;
        if (angle(c, a, b) + angle(d, a, b) <= Math.PI + 1e-9) continue;
        // Only a convex quad: a and b on either side of c–d.
        if (Math.sign(cross(points[c], points[d], points[a])) === Math.sign(cross(points[c], points[d], points[b]))) continue;
        tris[t1] = [c, d, a];
        tris[t2] = [d, c, b];
        done.add(t1).add(t2);
        flips++;
      }
      if (flips === 0) return;
    }
  };
  flip();

  // 4. Split long inside edges.
  const segments = rings.flatMap((ring) => ring.map((p, i) => new THREE.Line3(new THREE.Vector3(p.x, p.y), new THREE.Vector3(ring[(i + 1) % ring.length].x, ring[(i + 1) % ring.length].y))));
  const _m = new THREE.Vector3();
  const _c = new THREE.Vector3();
  const nearOutline = (m: THREE.Vector2) => segments.some((s) => s.closestPointToPoint(_m.set(m.x, m.y, 0), true, _c).distanceTo(_m) < OUTLINE_GAP);
  for (let pass = 0; ; pass++) {
    // A panel needs under 10 passes; more means the splitting doesn't converge.
    if (pass > 40) throw new Error(`End panel refinement didn't converge (${tris.length} triangles)`);
    const users = owners();
    const long: { e: number; length: number }[] = [];
    for (const e of users.keys()) {
      if (outline.has(e)) continue;
      const length = points[Math.floor(e / 1_000_000)].distanceTo(points[e % 1_000_000]);
      if (length > max) long.push({ e, length });
    }
    long.sort((a, b) => b.length - a.length);
    const touched = new Set<number>();
    let splits = 0;
    for (const { e } of long) {
      const ts = users.get(e)!;
      if (ts.some((t) => touched.has(t))) continue;
      const mid = points[Math.floor(e / 1_000_000)].clone().lerp(points[e % 1_000_000], 0.5);
      if (nearOutline(mid)) continue;
      const m = points.push(mid) - 1;
      for (const t of ts) touched.add(t).add(splitIn(t, e, m));
      splits++;
    }
    if (splits === 0) break;
    flip();
  }
  // Zero-area triangles (where a ring doubles back on itself) draw nothing.
  return { points, tris: tris.filter(([a, b, c]) => Math.abs(cross(points[a], points[b], points[c])) > 1e-12) };
}

/**
 * The closed polygon with extra points along any edge longer than `max`, so none is. A point
 * repeated where the outline closes (or anywhere in a row) is dropped.
 */
function densify(polygon: readonly THREE.Vector2[], max: number): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const length = a.distanceTo(b);
    if (length < 1e-6) continue;
    const steps = Math.ceil(length / max);
    for (let k = 0; k < steps; k++) out.push(a.clone().lerp(b, k / steps));
  }
  return out;
}

/**
 * An end panel (nose or tail cap) as a polygon with openings, plus a dark recess behind each
 * opening: walls facing the opening's axis and a back wall (with its hole, if any) facing out.
 * Openings are densified and the insides split fine (END_PANEL_EDGE), so they bend with a crush.
 * Each opening's corners go to `pinStraight`: the panel is thickened straight back there, so its
 * edge doesn't lean into the opening where the end shapes slope the panel (it would stick out past
 * the recess walls, RECESS_INSET inside it, and flicker against them).
 */
function capWithOpenings(
  ring: THREE.Vector3[],
  openings: Opening[],
  z: number,
  inward: number,
  sharedDepth: number,
  ref: THREE.Vector3,
  tri: Tri,
  pinStraight: (p: THREE.Vector3) => void,
): void {
  // The cross-section repeats points where a segment has no length (no arch at the tips).
  const contour: THREE.Vector2[] = [];
  for (const p of ring) {
    const q = new THREE.Vector2(p.x, p.y);
    if (!contour.length || contour[contour.length - 1].distanceTo(q) > 1e-6) contour.push(q);
  }
  if (contour[0].distanceTo(contour[contour.length - 1]) <= 1e-6) contour.pop();
  const outline0 = openings.map((o) => o.outline);
  for (const outline of outline0) {
    for (const p of outline) {
      if (!insidePolygon(p, contour)) {
        throw new Error(`Panel opening at (${p.x.toFixed(3)}, ${p.y.toFixed(3)}) sticks out of the end panel at z=${z}`);
      }
    }
  }
  const outlines = outline0.map((o) => densify(o, END_PANEL_EDGE));
  const panel = triangulateFine(contour, outlines, END_PANEL_INNER);
  const points = panel.points.map((p) => new THREE.Vector3(p.x, p.y, z));
  for (const [a, b, c] of panel.tris) tri('shell', 'paint', points[a], points[b], points[c], ref);
  for (const [n, outline] of outlines.entries()) if (!openings[n].dish) for (const p of outline) pinStraight(new THREE.Vector3(p.x, p.y, z));

  for (const [n, { outline: sparse, hole: sparseHole, lining = 'recess', depth = sharedDepth, dish }] of openings.entries()) {
    // The centre from the outline as drawn: the added points would pull it toward long edges.
    const centre = sparse.reduce((sum, p) => sum.add(p), new THREE.Vector2()).divideScalar(sparse.length);
    const opening = outlines[n];
    if (dish) {
      // Sloping in from the panel's own edge to a flat floor, all one skin with it.
      const floor = opening.map((p) => p.clone().sub(centre).multiplyScalar(DISH_FLOOR).add(centre));
      const inside = new THREE.Vector3(centre.x, centre.y, z + inward * 0.2);
      const on = (p: THREE.Vector2, deep: number) => new THREE.Vector3(p.x, p.y, z + inward * deep);
      for (let i = 0; i < opening.length; i++) {
        const j = (i + 1) % opening.length;
        tri('shell', 'paint', on(opening[i], 0), on(opening[j], 0), on(floor[j], dish), inside);
        tri('shell', 'paint', on(opening[i], 0), on(floor[j], dish), on(floor[i], dish), inside);
        tri('shell', 'paint', on(centre, dish), on(floor[i], dish), on(floor[j], dish), inside);
      }
      continue;
    }
    const hole = sparseHole && densify(sparseHole, END_PANEL_EDGE);
    // Inset across and up alike (a long slot's walls too), then a front ring (at the panel) and a back ring (at depth).
    const inset = (d: number) => Math.sign(d) * Math.max(0, Math.abs(d) - RECESS_INSET);
    const rim = opening.map((p) => new THREE.Vector2(centre.x + inset(p.x - centre.x), centre.y + inset(p.y - centre.y)));
    const front = rim.map((p) => new THREE.Vector3(p.x, p.y, z + inward * RECESS_START));
    const back = rim.map((p) => new THREE.Vector3(p.x, p.y, z + inward * depth));
    const axis = new THREE.Vector3(centre.x, centre.y, z + (inward * depth) / 2);
    for (let i = 0; i < rim.length; i++) {
      const j = (i + 1) % rim.length;
      // A reference outside the wall makes its face point at the axis (seen from the hole).
      const mid = front[i].clone().add(front[j]).multiplyScalar(0.5);
      const out = new THREE.Vector3(mid.x - centre.x, mid.y - centre.y, 0).setLength(0.2).add(mid).setZ(axis.z);
      tri('shell', lining, front[i], front[j], back[j], out);
      tri('shell', lining, front[i], back[j], back[i], out);
    }
    const behind = new THREE.Vector3(centre.x, centre.y, z + inward * (depth + 0.2));
    const wall = triangulateFine(rim, hole ? [hole] : [], END_PANEL_INNER);
    const backPoints = wall.points.map((p) => new THREE.Vector3(p.x, p.y, z + inward * depth));
    for (const [a, b, c] of wall.tris) tri('shell', lining, backPoints[a], backPoints[b], backPoints[c], behind);
  }
}

/** Even-odd point-in-polygon test. */
function insidePolygon(p: THREE.Vector2, polygon: readonly THREE.Vector2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export interface HullBox {
  center: THREE.Vector3;
  half: THREE.Vector3;
}

/** Collision boxes derived from the blueprint: the lower body and the cabin. */
export function hullBoxes(bp: CarBlueprint): { lower: HullBox; cabin: HullBox } {
  const zs: number[] = [];
  for (let z = bp.front; z <= bp.rear; z += 0.05) zs.push(z);
  const maxHalf = Math.max(...zs.map((z) => sample(bp.halfWidth, z)));
  const minRocker = Math.min(...zs.map((z) => sample(bp.rocker, z)));
  const maxDeck = Math.max(...zs.map((z) => sample(bp.deck, z)));
  const gh = bp.greenhouse;
  const maxRoof = Math.max(...gh.roof.map(([, h]) => h));
  // Cabin box spans the tall middle of the greenhouse; the sloped glass ends are left out.
  const cabinFrom = gh.windshieldTo - 0.15;
  const cabinTo = gh.rearGlassFrom + 0.1;
  const cabinBase = sample(bp.deck, (cabinFrom + cabinTo) / 2);
  // Bumpers overhang the body by ~0.1 m at each end.
  const overhang = 0.1;
  return {
    lower: {
      center: new THREE.Vector3(0, (minRocker + maxDeck) / 2 + bp.groundY, (bp.front + bp.rear) / 2),
      half: new THREE.Vector3(maxHalf, (maxDeck - minRocker) / 2, (bp.rear - bp.front) / 2 + overhang),
    },
    cabin: {
      center: new THREE.Vector3(0, (cabinBase + maxRoof) / 2 + bp.groundY, (cabinFrom + cabinTo) / 2),
      half: new THREE.Vector3((gh.sillHalf + gh.roofHalf) / 2, (maxRoof - cabinBase) / 2, (cabinTo - cabinFrom) / 2),
    },
  };
}
