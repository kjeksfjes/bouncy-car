import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BOTTLES, fillBottle, type Bottle } from './bottleFluid';
import { HOOD_LATCH, sideHalfWidth } from './blueprint';
import type { CarConfig } from './carConfig';
import { HINGE_PLATE, standing } from './hoodHinges';
import { LEVERS, pullAlong, rockAbout, runningBelt, turnAbout } from './engineMotion';

/**
 * The engine bay: a small-block V8 after the user's reference (an AI-generated low-poly render,
 * 09.11.2026), made to fit the coupe's bay. Heights above the drawing's ground line, front at −Z.
 *
 * Fitted around what's already there: the hood's underside is ≈0.97 over the engine and ≈0.90
 * over the radiator, the hood scoop's collar closes on the air cleaner, the underbody's oil pan
 * tops out at ≈0.39 under the block and its bellhousing starts at z −1.09, the exhaust pipes start
 * where the headers' collectors end, and the front wheel arches (centred at z −1.5) keep
 * everything inside |x| ≈ 0.45 beside the block. The radiator spans the bay just behind the grille,
 * inside the crumple zone, so it's subdivided across (the crush bends a part only at its vertices).
 * Painted inner fender aprons with strut towers box the bay in over the wheel housings, so the bay
 * reads as filled, not as a tub.
 *
 * Every part reaches the one that carries it: with the hood off, a part hanging in the air shows.
 */

export interface EngineMaterials {
  engineBlock: THREE.Material;
  valveCover: THREE.Material;
  aluminium: THREE.Material;
  header: THREE.Material;
  /** Radiator frame, tanks and fins; bare cast iron: the brakes' master cylinder. */
  radiator: THREE.Material;
  /** Brass: the brakes' valve block. */
  brass: THREE.Material;
  /** Bare cast and plated metal. */
  alloy: THREE.Material;
  /** White plastic: the bottles' necks. */
  plate: THREE.Material;
  steel: THREE.Material;
  dark: THREE.Material;
  /** The air cleaner's paper filter. */
  filterPaper: THREE.Material;
  /** The bay's painted sheet metal: aprons, strut towers, radiator support. */
  bay: THREE.Material;
}

type Part = [THREE.BufferGeometry, THREE.Material];

/** Folds in the air filter's paper, all the way round: far fewer than a real one's, so they show. */
const FILTER_PLEATS = 40;

/**
 * The block: its middle along Z, its length, the crankshaft's height, and each bank's tilt from
 * upright: 45°, for the 90° V of an American V8. With the fan it's ≈0.76 m long and ≈0.57 m
 * across the valve covers, about a real one's size.
 */
const BLOCK = { z: -1.45, length: 0.56, crank: 0.475, tilt: Math.PI / 4 };
const FRONT = BLOCK.z - BLOCK.length / 2;
const REAR = BLOCK.z + BLOCK.length / 2;
/**
 * A bank from the crankshaft outward along its cylinders: the top of the block (`deck`), of the
 * head and of the valve cover. `half` is half the head's width; the cover sits `inset` toward the V.
 */
const BANK = { deck: 0.205, head: 0.29, cover: 0.35, half: 0.08, inset: 0.012 };
/** From one cylinder to the next along the bank, and how far behind its exhaust port a spark plug sits. */
const CYLINDER = { pitch: 0.115, plug: 0.05 };
/**
 * The belt drive's plane (z), with a second groove ahead of it for the power steering, and its
 * pulleys: where, and the radius the belt runs at.
 */
const DRIVE = {
  z: -1.835,
  second: -1.857,
  crank: { x: 0, h: BLOCK.crank, r: 0.07 },
  pump: { x: 0, h: 0.61, r: 0.052 },
  alternator: { x: 0.255, h: 0.635, r: 0.03 },
  steering: { x: -0.235, h: 0.555, r: 0.043 },
};
/**
 * The radiator: its middle plane (z), just ahead of the fan, and its size: between the frame
 * rails, well under the hood (≈0.92 here).
 */
const RADIATOR_Z = -2.03;
const RADIATOR = { width: 0.8, depth: 0.1, top: 0.8, bottom: 0.38, tank: 0.05 };
/** The fan on the water pump's shaft: its reach, and the shroud round it, all within the radiator's height. */
const FAN = { z: RADIATOR_Z + RADIATOR.depth / 2 + 0.07, blades: 5, reach: 0.16, shroud: 0.176 };
/** The firewall's face toward the engine (z −0.77), a hair inside it so what's mounted there meets it. */
const FIREWALL_Z = -0.768;
/**
 * The inner fender aprons, painted sheet metal boxing the bay in at the sides, from behind the
 * battery (`from`) to the firewall: a deck over the wheel housings at `top`, from the fender in
 * to `edge` (just inside the housings' inner walls, |x| 0.62), sloping from there down to the
 * frame rail (`rail`: its middle, half width, and top; it runs on forward to `front`, beside the
 * radiator). The deck's underside clears the housings' crest (≈0.71–0.73, seen from the wheel) and
 * its top covers their 3 cm thick top (≈0.75 on the bay side), so neither pokes through the other.
 * A spring tower rises over each front wheel (`tower`: centre x, at the arch's z; radius; top), a
 * drum with a rounded shoulder standing half over the deck.
 */
const APRON = {
  top: 0.765,
  edge: 0.61,
  thickness: 0.02,
  rail: { x: 0.45, half: 0.04, top: 0.5, front: -2.14 },
  from: -1.9,
  tower: { x: 0.66, z: -1.505, radius: 0.14, top: 0.85 },
};
/** The two wires between the voltage regulator and the alternator: ignition and field. Only their colours are used (see byColour). */
const WIRES = ['#2b4c96', '#2f7a40'].map((color) => new THREE.MeshStandardMaterial({ color }));
/** The battery's positive cable and terminal (their colour only, as WIRES): a dull red, so it doesn't draw the eye. */
const POSITIVE = new THREE.MeshStandardMaterial({ color: '#8c2420' });
/** The heater fan's ground wire (its colour only, as WIRES). */
const GROUND_WIRE = new THREE.MeshStandardMaterial({ color: '#7a4f2c' });
/** Segments round a spring tower: its foot's arc starts and ends on the drum's edges. */
const TOWER_SEGMENTS = 16;

/** Some geometries come without an index; merging needs all parts alike. */
function indexed(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  geo.setIndex(Array.from({ length: geo.getAttribute('position').count }, (_, i) => i));
  return geo;
}

/** An outline in x and height (heights as they are), `depth` thick along Z about its middle. */
function slab(outline: THREE.Vector2[], depth: number, hole?: THREE.Vector2[]): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline);
  if (hole) shape.holes.push(new THREE.Path(hole));
  return indexed(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2));
}

/** A box whose top is drawn in by `inset` on all four sides, from `shoulder` (0–1) of its height up. */
function chamfered(w: number, h: number, l: number, inset: number, shoulder: number): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, l, 1, 2, 1);
  const at = geo.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    const y = at.getY(i);
    if (Math.abs(y) < 1e-6) at.setY(i, (shoulder - 0.5) * h);
    else if (y > 0) at.setXYZ(i, Math.sign(at.getX(i)) * (w / 2 - inset), y, Math.sign(at.getZ(i)) * (l / 2 - inset));
  }
  return geo;
}

/** The outline of a flat bar with rounded ends along `path` (its middle, t 0–1), from `t0` to `t1`. */
function barOutline(path: (t: number) => THREE.Vector2, t0: number, t1: number, half: number): THREE.Vector2[] {
  const steps = 6;
  const at = Array.from({ length: steps + 1 }, (_, i) => path(t0 + ((t1 - t0) * i) / steps));
  const heading = at.map((_, i) => at[Math.min(i + 1, steps)].clone().sub(at[Math.max(i - 1, 0)]).angle());
  const off = (i: number, turn: number) => new THREE.Vector2(half, 0).rotateAround(new THREE.Vector2(), heading[i] + turn).add(at[i]);
  const cap = (i: number, from: number) => [1, 2, 3].map((k) => off(i, from + (k * Math.PI) / 4));
  const right = at.map((_, i) => off(i, -Math.PI / 2));
  const left = at.map((_, i) => off(i, Math.PI / 2)).reverse();
  return [...right, ...cap(steps, -Math.PI / 2), ...left, ...cap(0, Math.PI / 2)];
}

interface Pulley { x: number; h: number; r: number }

/** The loop a belt `out` m outside its pulleys' radii follows round them (given counterclockwise). */
function beltLoop(pulleys: Pulley[], out: number): THREE.Vector2[] {
  const n = pulleys.length;
  // The outward direction at which the straight run from each pulley to the next leaves it.
  const leave = pulleys.map((p, i) => {
    const q = pulleys[(i + 1) % n];
    const along = Math.atan2(q.h - p.h, q.x - p.x);
    return along - Math.acos((p.r - q.r) / Math.hypot(q.x - p.x, q.h - p.h));
  });
  return pulleys.flatMap((p, i) => {
    const from = leave[(i + n - 1) % n];
    const turn = THREE.MathUtils.euclideanModulo(leave[i] - from, 2 * Math.PI);
    const steps = Math.max(1, Math.ceil(turn / 0.45));
    return Array.from({ length: steps + 1 }, (_, k) => {
      const a = from + (turn * k) / steps;
      return new THREE.Vector2(p.x + Math.cos(a) * (p.r + out), p.h + Math.sin(a) * (p.r + out));
    });
  });
}

/** One geometry per material: each part drawn on its own would cost a draw call. */
function byMaterial(parts: Part[]): Part[] {
  const groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
  for (const [geo, m] of parts) groups.set(m, [...(groups.get(m) ?? []), geo]);
  return [...groups].map(([m, geos]) => {
    const merged = mergeGeometries(geos);
    if (!merged) throw new Error('Engine parts failed to merge');
    geos.forEach((g) => g.dispose());
    return [merged, m];
  });
}

/** The turning or bending parts as one geometry, each part's own colour in its vertices: they share a material (see EngineMotion). */
function byColour(parts: Part[]): THREE.BufferGeometry {
  for (const [geo, m] of parts) {
    const { r, g, b } = (m as THREE.MeshStandardMaterial).color;
    const count = geo.getAttribute('position').count;
    geo.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => [r, g, b]).flat(), 3));
  }
  const merged = mergeGeometries(parts.map(([geo]) => geo));
  if (!merged) throw new Error('Moving engine parts failed to merge');
  parts.forEach(([geo]) => geo.dispose());
  return merged;
}

/**
 * The engine itself (`engine`: a rigid lump the crush moves as a whole, see CarPiece.rigid), what
 * turns on it (`moving`, and `blur`, a disc over the fan's blades: see EngineMotion), what joins it
 * to the car and bends as it rocks about the crankshaft at `crank` (`hoses`: hoses, cables, its mounts,
 * the exhaust's joint, and the throttle's linkage, which follows the pedal), what's around it (`front`: radiator, battery, aprons and what's on the
 * firewall, crumpling with the nose) and the two bottles with fluid in them (`bottles`, see BottleFluid).
 */
export function engineParts(
  cfg: CarConfig,
  mat: EngineMaterials,
): { engine: Part[]; front: Part[]; moving: THREE.BufferGeometry; blur: THREE.BufferGeometry; hoses: THREE.BufferGeometry; bottles: THREE.BufferGeometry; crank: THREE.Vector2 } {
  const gy = cfg.blueprint.groundY;
  const engine: Part[] = [];
  const front: Part[] = [];
  const moving: Part[] = [];
  const hoses: Part[] = [];
  const bottles: THREE.BufferGeometry[] = [];
  let parts = engine;
  const v = (x: number, h: number, z: number) => new THREE.Vector3(x, h + gy, z);
  /** A primitive placed at (x, h, z), turned about Z (a bank's lean), then X. */
  const put = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, h: number, z: number, rotZ = 0, rotX = 0) => {
    parts.push([geo.rotateZ(rotZ).rotateX(rotX).translate(x, h + gy, z), m]);
  };
  const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
  /** A see-through plastic bottle with rounded edges, its middle at (x, h, z). */
  const bottle = (name: Bottle, round: number, x: number, h: number, z: number) => {
    const { half } = BOTTLES[name];
    const geo = indexed(new RoundedBoxGeometry(2 * half.x, 2 * half.y, 2 * half.z, 2, round));
    bottles.push(fillBottle(geo, name).translate(x, h + gy, z));
  };
  /** A disc or drum facing forward (its axis along Z). */
  const drum = (radius: number, depth: number, segments: number, m: THREE.Material, x: number, h: number, z: number) =>
    put(new THREE.CylinderGeometry(radius, radius, depth, segments), m, x, h, z, 0, Math.PI / 2);
  /** A bent pipe or hose through car-local points (x, h, z), a ring every `step` m: finer to follow tight bends. */
  type Point = [number, number, number];
  const tube = (points: Point[], radius: number, m: THREE.Material, step = 0.04) => {
    const curve = new THREE.CatmullRomCurve3(points.map(([x, h, z]) => v(x, h, z)), false, 'centripetal');
    parts.push([new THREE.TubeGeometry(curve, Math.max(6, Math.ceil(curve.getLength() / step)), radius, 6), m]);
  };
  /** A straight rod between two points (x, h, z), closed at its ends. */
  const rod = (from: Point, to: Point, radius: number, segments: number, m: THREE.Material) => {
    const [a, b] = [v(...from), v(...to)];
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    const middle = a.clone().lerp(b, 0.5);
    parts.push([new THREE.CylinderGeometry(radius, radius, a.distanceTo(b), segments).applyQuaternion(turn).translate(middle.x, middle.y, middle.z), m]);
  };
  /**
   * A hose's end pushed over a fitting: a straight piece along it, from `on` (on the fitting) to `off`
   * (past its tip). The hose itself starts just inside `off` and bends only from there: bending over
   * the fitting, its wall would cut into it. With a `clamp`, a steel band holds it.
   */
  const cuff = (on: Point, off: Point, radius: number, clamp = false) => {
    rod(on, off, radius, 10, mat.dark);
    if (!clamp) return;
    const along = v(...off).sub(v(...on));
    const at = (d: number): Point => { const q = v(...on).addScaledVector(along, d / along.length()); return [q.x, q.y - gy, q.z]; };
    rod(at(0.005), at(0.013), radius + 0.0025, 10, mat.steel);
  };
  /** What `build` adds joins the engine to the car: it follows the engine's rocking by `share` (0..1) at each vertex. */
  const bending = (share: (geo: THREE.BufferGeometry, vertex: number) => number, build: () => void) => {
    const fixed = parts;
    parts = [];
    build();
    for (const [geo] of parts) rockAbout(geo, 0, BLOCK.crank + gy, (i) => share(geo, i));
    hoses.push(...parts);
    parts = fixed;
  };
  /** A tube's share of the rocking, the engine at its `end` (its first point 0, its last 1): a short way in at either end it's still held. */
  const from = (end: 0 | 1) => (geo: THREE.BufferGeometry, i: number) => {
    const u = geo.getAttribute('uv').getX(i);
    return THREE.MathUtils.smoothstep(end ? u : 1 - u, 0.1, 0.9);
  };
  /** What `build` adds sits on the engine itself. */
  const onEngine = (build: () => void) => {
    const fixed = parts;
    parts = engine;
    build();
    parts = fixed;
  };
  /**
   * What `build` adds sits on the engine and goes along with the throttle's levers (see pullAlong):
   * `share` (0..1, by how far back it is, z) of the way the point at `arm` goes, or without them it
   * turns as a lever itself, on a shaft across the car at (`h`, `z`).
   */
  const pulled = (shaft: { h: number; z: number }, build: () => void, arm?: readonly [number, number], share: (z: number) => number = () => 1) => {
    const first = hoses.length;
    bending(() => 1, build);
    for (const [geo] of hoses.slice(first)) {
      const at = geo.getAttribute('position');
      pullAlong(geo, (i) => arm ?? [at.getY(i) - gy - shaft.h, at.getZ(i) - shaft.z], (i) => THREE.MathUtils.clamp(share(at.getZ(i)), 0, 1));
    }
  };
  /** A flat bar between two points across the car, `w` wide and `d` deep along Z. */
  const strip = (x0: number, h0: number, x1: number, h1: number, z: number, w: number, d: number, m: THREE.Material) =>
    put(box(Math.hypot(x1 - x0, h1 - h0), w, d), m, (x0 + x1) / 2, (h0 + h1) / 2, z, Math.atan2(h1 - h0, x1 - x0));
  const outline = (points: [number, number][]) => points.map(([x, h]) => new THREE.Vector2(x, h));
  /** An outline symmetrical about the car's middle, from its right half, bottom to top. */
  const mirrored = (right: [number, number][]) => outline([...right, ...right.map(([x, h]): [number, number] => [-x, h]).reverse()]);
  /** A point on a bank: `a` out from the crankshaft along its cylinders, `b` across, away from the V. */
  const onBank = (side: number, a: number, b: number, z: number): Point => [
    side * (a * Math.sin(BLOCK.tilt) + b * Math.cos(BLOCK.tilt)),
    BLOCK.crank + a * Math.cos(BLOCK.tilt) - b * Math.sin(BLOCK.tilt),
    z,
  ];
  /** A primitive on a bank, its up along the cylinders. */
  const putOnBank = (geo: THREE.BufferGeometry, m: THREE.Material, side: number, a: number, b: number, z: number) =>
    put(geo, m, ...onBank(side, a, b, z), -side * BLOCK.tilt);
  /** The cylinders' exhaust ports along the engine, front to back. */
  const ports = [0, 1, 2, 3].map((i) => BLOCK.z + (i - 1.5) * CYLINDER.pitch);

  // Block: the crankcase on the oil pan, and the two cylinder banks leaning out in a V.
  put(slab(mirrored([[0.13, 0.385], [0.165, 0.44], [0.165, 0.56], [0.09, 0.68]]), BLOCK.length), mat.engineBlock, 0, 0, BLOCK.z);
  const { deck, head, cover, half, inset } = BANK;
  const exhaust = cfg.blueprint.exhaust.route[0];
  for (const side of [-1, 1]) {
    putOnBank(box(2 * half, deck - 0.05, BLOCK.length - 0.02), mat.engineBlock, side, (deck + 0.05) / 2, 0, BLOCK.z);
    // The head, a little shorter and wider toward the V, and the valve cover on it: a lip all
    // round, a pressed cover with chamfered edges, and a breather cap.
    putOnBank(box(2 * half + 0.01, head - deck, BLOCK.length - 0.04), mat.engineBlock, side, (deck + head) / 2, -0.005, BLOCK.z);
    putOnBank(box(0.14, 0.008, BLOCK.length - 0.05), mat.valveCover, side, head + 0.004, -inset, BLOCK.z);
    putOnBank(chamfered(0.125, cover - head, BLOCK.length - 0.065, 0.02, 0.55), mat.valveCover, side, (head + cover) / 2, -inset, BLOCK.z);
    putOnBank(new THREE.CylinderGeometry(0.022, 0.022, 0.03, 8), mat.dark, side, cover + 0.013, -0.028, BLOCK.z + 0.13);

    // The cover's bolts, each through a tab on its lip, in line with the ports (clear of the plug wires).
    for (const z of ports) {
      for (const across of [-0.074, 0.074]) {
        putOnBank(box(0.022, 0.009, 0.02), mat.valveCover, side, head + 0.0045, -inset + across, z);
        putOnBank(new THREE.CylinderGeometry(0.006, 0.006, 0.007, 6), mat.steel, side, head + 0.012, -inset + across, z);
      }
    }

    // Headers: a flange bolted along the head's outer face, and a pipe from each of the bank's
    // four ports curling down the side into a collector running back to where the exhaust starts.
    putOnBank(box(0.012, 0.044, BLOCK.length - 0.06), mat.header, side, 0.232, half + 0.004, BLOCK.z);
    const collector = { x: 0.36, h: 0.475 };
    for (const z of ports) {
      const bolt = z - 0.03;
      rod(onBank(side, 0.232, half + 0.008, bolt), onBank(side, 0.232, half + 0.016, bolt), 0.007, 6, mat.steel);
      tube([
        onBank(side, 0.232, half, z), [side * 0.262, 0.58, z], [side * 0.325, 0.568, z + 0.002],
        [side * 0.357, 0.53, z + 0.01], [side * collector.x, collector.h, z + 0.025],
      ], 0.019, mat.header);
    }
    // Its end stays with the exhaust, and bends over the last 8 cm.
    bending((geo, i) => THREE.MathUtils.smoothstep(exhaust[2] - geo.getAttribute('position').getZ(i), 0.005, 0.08), () => tube([
      [side * collector.x, collector.h, ports[0] - 0.005], [side * collector.x, collector.h, BLOCK.z],
      [side * collector.x, collector.h, ports[3] + 0.02], [side * exhaust[0], exhaust[1], exhaust[2]],
    ], 0.03, mat.header));
    drum(0.03, 0.006, 6, mat.header, side * collector.x, collector.h, ports[0] - 0.006);

    // Engine mounts: an arm from the block, under the collector, to a rubber block on the frame rail,
    // which gives. Low enough that the collector clears it as the engine leans.
    const mount = { in: 0.135, out: 0.4, h: 0.405 };
    bending((geo, i) => THREE.MathUtils.clamp((mount.out - Math.abs(geo.getAttribute('position').getX(i))) / (mount.out - mount.in), 0, 1), () => {
      strip(side * mount.in, mount.h, side * mount.out, mount.h, BLOCK.z - 0.09, 0.03, 0.05, mat.steel);
      put(box(0.05, 0.045, 0.07), mat.dark, side * 0.39, mount.h, BLOCK.z - 0.09);
    });
  }

  // Intake manifold filling the V, with a runner from the plenum to each cylinder, and the
  // four-barrel carburettor on it: base plate, body, a fuel bowl at either end, and the air horn
  // the air cleaner sits on. The cleaner's top stays under the hood (≈0.97 here).
  put(slab(mirrored([[0.085, 0.67], [0.14, 0.742], [0.1, 0.752]]), 0.44), mat.aluminium, 0, 0, BLOCK.z);
  const { z: cleanerZ, pan, lid, under, rim, top, sides } = cfg.blueprint.airCleaner;
  put(chamfered(0.14, 0.05, 0.22, 0.012, 0.5), mat.aluminium, 0, 0.765, cleanerZ);
  for (const side of [-1, 1]) {
    for (const z of ports) {
      const from = cleanerZ + THREE.MathUtils.clamp(z - cleanerZ, -0.08, 0.08);
      tube([[side * 0.05, 0.768, from], [side * 0.1, 0.77, (from + z) / 2], onBank(side, 0.262, -half + 0.005, z)], 0.018, mat.aluminium);
    }
  }
  put(box(0.12, 0.014, 0.15), mat.steel, 0, 0.796, cleanerZ);
  put(box(0.1, 0.044, 0.1), mat.alloy, 0, 0.823, cleanerZ);
  for (const end of [-1, 1]) put(box(0.095, 0.034, 0.036), mat.alloy, 0, 0.82, cleanerZ + end * 0.066);
  put(new THREE.CylinderGeometry(0.062, 0.055, 0.028, 12), mat.alloy, 0, under - 0.012, cleanerZ);
  // An open one, as under a hood scoop: a wide steel pan that the scoop's collar closes on (see
  // SCOOP_SEAL), the pleated paper filter standing in it, and a lid on top.
  const lathe = (profile: [number, number][], m: THREE.Material, around = sides) =>
    put(new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), around), m, 0, 0, cleanerZ);
  const sheet = 0.004;
  lathe([[0.05, under], [pan - 0.012, under], [pan, under + 0.01], [pan, rim], [pan - sheet, rim], [pan - sheet, under + 0.012], [pan - 0.014, under + sheet], [0.05, under + sheet]], mat.steel);
  const lidEdge = top - 0.016;
  const filter = lid - 0.012;
  const pleats = new THREE.CylinderGeometry(filter, filter, lidEdge - under, FILTER_PLEATS * 2, 1, true);
  const at = pleats.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    // Every other line of corners folded in.
    if (Math.round((Math.atan2(at.getX(i), at.getZ(i)) / Math.PI) * FILTER_PLEATS) % 2 === 0) continue;
    const r = (filter - 0.007) / filter;
    at.setXYZ(i, at.getX(i) * r, at.getY(i), at.getZ(i) * r);
  }
  put(pleats, mat.filterPaper, 0, (lidEdge + under) / 2, cleanerZ);
  // The lid is pressed: a rolled edge, a raised ring inside it and another round the middle, where a
  // wing nut on the carburettor's stud holds it down.
  const field = top - 0.005;
  lathe([
    [0.02, lidEdge], [lid, lidEdge], [lid + 0.001, lidEdge + 0.004], [lid - 0.004, lidEdge + 0.0075], [lid - 0.014, lidEdge + 0.008], [lid - 0.02, top - 0.001],
    [lid - 0.027, top - 0.001], [lid - 0.032, field], [0.058, field], [0.053, top], [0.02, top],
  ], mat.aluminium, 2 * sides);
  put(new THREE.CylinderGeometry(0.024, 0.024, 0.004, 12), mat.steel, 0, top + 0.002, cleanerZ);
  put(new THREE.CylinderGeometry(0.004, 0.004, 0.018, 6), mat.steel, 0, top + 0.009, cleanerZ);
  put(new THREE.CylinderGeometry(0.006, 0.01, 0.01, 8), mat.alloy, 0, top + 0.009, cleanerZ);
  for (const side of [-1, 1]) put(box(0.02, 0.011, 0.0035), mat.alloy, side * 0.015, top + 0.0135, cleanerZ, side * 0.45);
  // Water outlet at the front of the intake, with the neck the upper hose slips onto.
  const outlet = { h: 0.778, z: BLOCK.z - 0.196 };
  put(box(0.06, 0.055, 0.045), mat.aluminium, 0, outlet.h - 0.004, outlet.z);
  drum(0.021, 0.05, 8, mat.aluminium, 0, outlet.h, outlet.z - 0.045);

  // Distributor at the back of the V: its body standing on the block, the cap (just under the air
  // cleaner's pan) with a tower per cylinder, and a plug wire from each tower into a loom on top of
  // the valve cover along its outer edge (the four side by side, held by two clips), which each
  // wire leaves at its cylinder to drop over the edge to the boot on its spark plug, in the head's
  // outer face between the header ports. In view, but tidy.
  const dist = { cap: 0.825, z: REAR - 0.028 };
  put(new THREE.CylinderGeometry(0.027, 0.032, 0.12, 8), mat.engineBlock, 0, dist.cap - 0.1, dist.z);
  put(new THREE.CylinderGeometry(0.05, 0.046, 0.05, 10), mat.dark, 0, dist.cap - 0.025, dist.z);
  for (const side of [-1, 1]) {
    // The loom's middle across the cover's top, and the wires' height over it.
    const loom = 0.012;
    const over = cover + 0.007;
    for (const z of [ports[3] - 0.03, ports[1] - 0.03]) putOnBank(box(0.056, 0.016, 0.022), mat.dark, side, over, loom, z);
    ports.forEach((port, i) => {
      const plug = port + CYLINDER.plug;
      // Four towers on the cap's half toward this bank, fanned front to back.
      const spread = (i - 1.5) * 0.4;
      const tower = { x: side * 0.036 * Math.cos(spread), z: dist.z + 0.036 * Math.sin(spread) };
      put(new THREE.CylinderGeometry(0.008, 0.008, 0.018, 6), mat.dark, tower.x, dist.cap + 0.008, tower.z);
      // The boot, sticking out of the head along its outward direction.
      const boot = 0.268;
      put(new THREE.CylinderGeometry(0.012, 0.012, 0.05, 6), mat.dark, ...onBank(side, boot, half + 0.02, plug), side * (Math.PI / 2 - BLOCK.tilt));
      // Its lane in the loom: the four side by side, the rearmost cylinder's outermost, so none cross.
      const lane = loom + (i - 1.5) * 0.012;
      const enter = REAR - 0.088 + i * 0.012;
      const points: Point[] = [
        [tower.x, dist.cap + 0.014, tower.z],
        [side * 0.105, dist.cap + 0.006, (tower.z + enter) / 2],
        onBank(side, over + 0.008, -0.05, enter),
      ];
      if (i < 3) points.push(onBank(side, over, lane, enter - 0.02), onBank(side, over, lane, plug + 0.03));
      points.push(onBank(side, cover - 0.004, half - 0.022, plug), onBank(side, head, half + 0.03, plug), onBank(side, boot, half + 0.043, plug));
      tube(points, 0.006, mat.dark);
    });
  }

  // The tower in the cap's middle, for the wire from the ignition coil.
  put(new THREE.CylinderGeometry(0.009, 0.009, 0.022, 6), mat.dark, 0, dist.cap + 0.01, dist.z);

  // Low on the block's left side: the oil filter hanging from its boss at the back, and the dipstick's
  // tube rising between two header pipes to the ring of its handle, beside the valve cover.
  const filterAt = { x: -0.207, z: REAR - 0.08 };
  put(box(0.1, 0.03, 0.06), mat.engineBlock, filterAt.x + 0.02, 0.455, filterAt.z);
  put(new THREE.CylinderGeometry(0.04, 0.037, 0.095, 12), mat.valveCover, filterAt.x, 0.395, filterAt.z);
  const stick = ports[2] - 0.0325;
  tube([[-0.155, 0.48, stick], [-0.235, 0.515, stick], [-0.292, 0.59, stick], [-0.31, 0.68, stick], [-0.31, 0.745, stick]], 0.006, mat.steel);
  put(new THREE.TorusGeometry(0.013, 0.003, 5, 10), mat.steel, -0.31, 0.759, stick);

  // Fuel: the pump on the block's right side, fed by a hose from the pipe in the frame rail, and the
  // line up in front of the alternator's bracket, in behind its strap (clear of the belt), and through a
  // filter to the carburettor's front bowl.
  const fuel = { x: 0.193, h: 0.5, z: FRONT + 0.07 };
  put(new THREE.CylinderGeometry(0.033, 0.036, 0.065, 12), mat.alloy, fuel.x, fuel.h, fuel.z, -Math.PI / 2);
  bending(from(0), () => tube([[0.2, fuel.h - 0.025, fuel.z], [0.255, 0.428, fuel.z], [0.35, 0.42, fuel.z], [0.42, 0.43, fuel.z]], 0.008, mat.dark));
  const [filterFrom, filterTo]: Point[] = [[0.1, 0.803, -1.685], [0.068, 0.818, -1.635]];
  tube([
    [fuel.x, 0.515, fuel.z - 0.028], [0.189, 0.522, fuel.z - 0.055], [0.168, 0.542, -1.742], [0.163, 0.57, -1.758], [0.163, 0.64, -1.758],
    [0.163, 0.675, -1.742], [0.163, 0.725, -1.74], [0.145, 0.77, -1.732], filterFrom, filterTo, [0.035, 0.822, cleanerZ - 0.095], [0.03, 0.822, cleanerZ - 0.08],
  ], 0.0055, mat.steel);
  rod(filterFrom, filterTo, 0.013, 10, mat.aluminium);

  // Front: the timing cover, the water pump on it with an arm to either bank and the lower hose's
  // inlet.
  put(slab(mirrored([[0.1, 0.4], [0.115, 0.475], [0.09, 0.6]]), 0.02), mat.alloy, 0, 0, FRONT - 0.01);
  const { crank, pump, alternator, steering } = DRIVE;
  const pumpFront = FRONT - 0.075;
  for (const side of [-1, 1]) for (const [x, h] of [[0.09, 0.415], [0.103, 0.475], [0.093, 0.535]]) drum(0.0065, 0.008, 6, mat.steel, side * x, h, FRONT - 0.023);
  drum(0.05, FRONT - pumpFront, 10, mat.aluminium, pump.x, pump.h, (FRONT + pumpFront) / 2);
  for (const side of [-1, 1]) strip(0, pump.h, side * 0.12, pump.h + 0.015, FRONT - 0.018, 0.055, 0.04, mat.aluminium);
  const inlet: Point = [0.095, 0.565, FRONT - 0.05];
  tube([[0.02, pump.h - 0.01, inlet[2]], [0.06, 0.585, inlet[2]], inlet], 0.024, mat.aluminium);

  // Belt drive: a pulley is a drum between two rims, its face a steel plate with three holes in it,
  // a belt a flat band round its pulleys. The main one drives the water pump and the alternator,
  // the second groove the power steering.
  const pulley = (p: Pulley, z: number) => {
    drum(p.r, 0.02, 16, mat.steel, p.x, p.h, z);
    for (const dz of [-0.0105, 0.0105]) drum(p.r + 0.005, 0.003, 16, mat.dark, p.x, p.h, z + dz);
    drum(p.r - 0.003, 0.002, 16, mat.steel, p.x, p.h, z - 0.013);
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * Math.PI) / 3;
      drum(p.r * 0.2, 0.002, 8, mat.dark, p.x + Math.cos(a) * p.r * 0.66, p.h + Math.sin(a) * p.r * 0.66, z - 0.0145);
    }
  };
  /** What `build` adds turns with the shaft at `p`, as fast as the belt from the crankshaft drives it. */
  const turning = (p: Pulley, build: () => void) => {
    const fixed = parts;
    parts = [];
    build();
    for (const [geo] of parts) turnAbout(geo, p.x, p.h + gy, crank.r / p.r);
    moving.push(...parts);
    parts = fixed;
  };
  const belt = (pulleys: Pulley[], z: number) =>
    moving.push([indexed(runningBelt(beltLoop(pulleys, 0.005), beltLoop(pulleys, -0.001), 0.016, crank.r)).translate(0, gy, z), mat.dark]);
  belt([crank, alternator, pump], DRIVE.z);
  belt([steering, crank], DRIVE.second);
  /** The shaft a pulley turns on. */
  const shaft = (p: Pulley, radius: number, from: number, to: number) => drum(radius, to - from, 8, mat.steel, p.x, p.h, (from + to) / 2);
  // On the crankshaft: the damper, both grooves' pulleys and the bolt in its end.
  turning(crank, () => {
    drum(0.062, 0.046, 14, mat.dark, crank.x, crank.h, FRONT - 0.047);
    pulley(crank, DRIVE.z);
    pulley(crank, DRIVE.second);
    shaft(crank, 0.03, DRIVE.second - 0.018, FRONT);
    drum(0.013, 0.01, 6, mat.alloy, crank.x, crank.h, DRIVE.second - 0.022);
  });
  // On the water pump's: its pulley and, ahead of the belts, the cooling fan: a bare-metal hub, broad
  // grey blades (dark ones vanished against the dark bay) pitched to draw the air back through the
  // radiator, and the bolts that hold them.
  turning(pump, () => {
    pulley(pump, DRIVE.z);
    shaft(pump, 0.02, FAN.z, pumpFront + 0.01);
    drum(0.042, 0.035, 10, mat.aluminium, pump.x, pump.h, FAN.z);
    for (let i = 0; i < FAN.blades; i++) {
      const length = FAN.reach - 0.03;
      const blade = box(0.062, length, 0.006).rotateY(-0.4).translate(0, 0.03 + length / 2, 0);
      put(blade, mat.radiator, pump.x, pump.h, FAN.z, (i * 2 * Math.PI) / FAN.blades);
    }
    for (let i = 0; i < 4; i++) {
      const a = ((i + 0.5) * Math.PI) / 2;
      drum(0.006, 0.008, 6, mat.steel, pump.x + Math.cos(a) * 0.026, pump.h + Math.sin(a) * 0.026, FAN.z - 0.021);
    }
  });

  // Alternator on the right and power steering pump on the left, each on a bracket bolted to its
  // bank's front face.
  const face = FRONT + 0.012;
  const altZ = DRIVE.z + 0.06;
  drum(0.06, 0.065, 12, mat.aluminium, alternator.x, alternator.h, altZ + 0.0075);
  for (const dz of [-0.014, 0.012]) drum(0.063, 0.008, 12, mat.steel, alternator.x, alternator.h, altZ + dz);
  // On its shaft: the pulley with its nut and, behind it, its own cooling fan: a plate with straight
  // fins on its back.
  const nut = (p: Pulley, z: number) => drum(0.01, 0.008, 6, mat.alloy, p.x, p.h, z - 0.018);
  turning(alternator, () => {
    pulley(alternator, DRIVE.z);
    nut(alternator, DRIVE.z);
    shaft(alternator, 0.012, DRIVE.z, altZ);
    drum(0.042, 0.002, 16, mat.steel, alternator.x, alternator.h, DRIVE.z + 0.0145);
    for (let i = 0; i < 10; i++) {
      put(box(0.003, 0.028, 0.012).translate(0, 0.04, 0), mat.steel, alternator.x, alternator.h, DRIVE.z + 0.0205, (i * 2 * Math.PI) / 10);
    }
  });
  strip(0.13, 0.6, alternator.x + 0.02, alternator.h, face - 0.018, 0.05, 0.028, mat.steel);
  // The strap that keeps the alternator's belt tight: bolted to the head through a spacer beside the
  // water pump, with a slot along it where the bolt through the alternator's ear is set.
  const strap = { from: new THREE.Vector2(0.125, 0.69), to: new THREE.Vector2(0.262, 0.714), rise: 0.007, half: 0.012, thick: 0.005, bolt: 0.62 };
  const strapAt = (t: number) => strap.from.clone().lerp(strap.to, t).add(new THREE.Vector2(0, 4 * strap.rise * t * (1 - t)));
  const ear = { at: strapAt(strap.bolt), z: altZ + 0.02, thick: 0.012 };
  const strapZ = ear.z - (ear.thick + strap.thick) / 2;
  put(slab(barOutline(strapAt, 0, 1, strap.half), strap.thick, barOutline(strapAt, 0.3, 0.93, 0.0045)), mat.alloy, 0, 0, strapZ);
  const casing = new THREE.Vector2(alternator.x, alternator.h);
  put(slab(barOutline((t) => casing.clone().lerp(ear.at, t), 0.5, 1, 0.013), ear.thick), mat.aluminium, 0, 0, ear.z);
  drum(0.01, FRONT + 0.03 - strapZ, 8, mat.steel, strap.from.x, strap.from.y, (FRONT + 0.03 + strapZ) / 2);
  for (const at of [strap.from, ear.at]) {
    drum(0.0105, 0.002, 10, mat.steel, at.x, at.y, strapZ - strap.thick / 2 - 0.001);
    drum(0.008, 0.007, 6, mat.steel, at.x, at.y, strapZ - strap.thick / 2 - 0.0055);
  }
  const pumpZ = DRIVE.z + 0.055;
  drum(0.048, 0.08, 12, mat.engineBlock, steering.x, steering.h, pumpZ);
  turning(steering, () => {
    pulley(steering, DRIVE.second);
    nut(steering, DRIVE.second);
    shaft(steering, 0.012, DRIVE.second, pumpZ);
  });
  strip(-0.12, 0.555, steering.x - 0.01, steering.h, face - 0.018, 0.06, 0.028, mat.steel);
  put(new THREE.CylinderGeometry(0.034, 0.034, 0.05, 10), mat.engineBlock, steering.x, steering.h + 0.065, pumpZ);
  put(new THREE.CylinderGeometry(0.02, 0.02, 0.014, 8), mat.dark, steering.x, steering.h + 0.095, pumpZ);

  // Behind the block: the bellhousing, dropping from the crankshaft's height onto the gearbox in
  // the floor's tunnel, and the starter low on the right with its solenoid on top.
  const bell = new THREE.CylinderGeometry(0.115, 0.16, 0.2, 12).rotateX(Math.PI / 2);
  const bellAt = bell.getAttribute('position');
  for (let i = 0; i < bellAt.count; i++) bellAt.setY(i, bellAt.getY(i) - (bellAt.getZ(i) + 0.1) * 0.45);
  put(bell, mat.alloy, 0, BLOCK.crank - 0.005, REAR + 0.1);
  const starter = { x: 0.205, h: 0.425, z: REAR - 0.09 };
  drum(0.04, 0.17, 10, mat.dark, starter.x, starter.h, starter.z);
  put(box(0.13, 0.085, 0.025), mat.alloy, starter.x - 0.03, starter.h, REAR + 0.005);
  drum(0.022, 0.09, 8, mat.steel, starter.x + 0.025, starter.h + 0.055, starter.z + 0.03);

  parts = front;
  // Radiator just ahead of the fan: a chunky dark-grey frame (top and bottom tanks, side posts)
  // round a dark core with fins across it, and the filler cap on the top tank. Subdivided across
  // to bend with the nose; narrow enough for the battery and coolant tank beside it.
  const R = RADIATOR;
  const rz = RADIATOR_Z;
  const across = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d, 10, 1, 1);
  const coreH = R.top - R.bottom - 2 * R.tank;
  const coreMid = (R.top + R.bottom) / 2;
  put(across(R.width - 0.06, coreH, R.depth - 0.03), mat.dark, 0, coreMid, rz);
  put(across(R.width, R.tank, R.depth), mat.radiator, 0, R.top - R.tank / 2, rz);
  put(across(R.width, R.tank, R.depth), mat.radiator, 0, R.bottom + R.tank / 2, rz);
  for (const side of [-1, 1]) put(new THREE.BoxGeometry(0.035, R.top - R.bottom, R.depth), mat.radiator, side * (R.width / 2 - 0.0175), coreMid, rz);
  const fins = 8;
  for (let i = 1; i < fins; i++) {
    for (const face of [-1, 1]) put(across(R.width - 0.07, 0.01, 0.006), mat.radiator, 0, R.bottom + R.tank + (coreH * i) / fins, rz + face * (R.depth / 2 - 0.012));
  }
  // Filler neck on the top tank, its cap, and the overflow nipple sticking out of the neck's side.
  const neckTop = R.top + 0.03;
  put(new THREE.CylinderGeometry(0.024, 0.024, 0.03, 8), mat.radiator, 0, R.top + 0.015, rz);
  put(new THREE.CylinderGeometry(0.035, 0.04, 0.018, 8), mat.aluminium, 0, neckTop + 0.009, rz);
  const nipple = { x: -0.024, h: R.top + 0.014 };
  put(new THREE.CylinderGeometry(0.0045, 0.0045, 0.03, 6), mat.steel, nipple.x - 0.012, nipple.h, rz, Math.PI / 2);
  // The shroud on its back that makes the fan pull through the whole core: a plate with a hole,
  // subdivided across to bend with the radiator, and a ring round the blades.
  const back = rz + R.depth / 2;
  const edge = R.width / 2 - 0.01;
  const acrossPlate = Array.from({ length: 11 }, (_, i) => -edge + (2 * edge * i) / 10);
  const plate = outline([...acrossPlate.map((x): [number, number] => [x, R.bottom + 0.01]), ...acrossPlate.map((x): [number, number] => [x, R.top - 0.004]).reverse()]);
  const round = Array.from({ length: 20 }, (_, i) => (i * 2 * Math.PI) / 20);
  const hole = round.map((a) => new THREE.Vector2(pump.x + Math.cos(a) * FAN.shroud, pump.h + Math.sin(a) * FAN.shroud));
  put(slab(plate, 0.006, hole), mat.dark, 0, 0, back + 0.002);
  const ring = [[0, 0], [0.006, 0], [0.006, 0.06], [0, 0.06], [0, 0]].map(([r, y]) => new THREE.Vector2(FAN.shroud + r, y));
  put(new THREE.LatheGeometry(ring, 20), mat.dark, pump.x, pump.h, back, 0, Math.PI / 2);
  // What holds it in the car: a foot at either side on the frame rail, and two clamps from the support's top bar.
  for (const side of [-1, 1]) {
    put(box(0.06, 0.03, 0.06), mat.steel, side * (R.width / 2 + 0.005), 0.47, rz);
    put(box(0.05, 0.022, 0.085), mat.steel, side * 0.28, R.top + 0.008, rz - 0.085);
  }
  // Hoses: the upper one from a neck on the top tank to the water outlet's neck on the intake, over
  // the shroud and behind the fan; the lower one from a neck on the bottom tank round the fan's right
  // side to the water pump's inlet. A clamp round each end.
  const upper = { x: -0.22, h: R.top - 0.03 };
  drum(0.021, 0.05, 8, mat.radiator, upper.x, upper.h, back + 0.02);
  cuff([upper.x, upper.h, back + 0.022], [upper.x, upper.h, back + 0.057], 0.027, true);
  onEngine(() => cuff([0, outlet.h, outlet.z - 0.04], [0, outlet.h, outlet.z - 0.082], 0.027, true));
  bending(from(1), () => tube([
    [upper.x, upper.h, back + 0.05], [upper.x, upper.h, back + 0.075], [-0.19, 0.782, back + 0.13],
    [-0.055, 0.791, outlet.z - 0.125], [-0.004, outlet.h + 0.001, outlet.z - 0.098], [0, outlet.h, outlet.z - 0.075],
  ], 0.024, mat.dark));
  const lower = { x: 0.24, h: R.bottom + 0.03 };
  drum(0.022, 0.05, 8, mat.radiator, lower.x, lower.h, back + 0.02);
  cuff([lower.x, lower.h, back + 0.022], [lower.x, lower.h, back + 0.057], 0.029, true);
  onEngine(() => cuff([inlet[0] - 0.012, inlet[1] + 0.007, inlet[2]], [inlet[0] + 0.02, inlet[1] - 0.0117, inlet[2]], 0.029, true));
  bending(from(1), () => tube([
    [lower.x, lower.h, back + 0.05], [lower.x + 0.003, lower.h, back + 0.075], [0.235, 0.435, -1.86], [0.175, 0.515, inlet[2] - 0.005],
    [inlet[0] + 0.012, inlet[1] - 0.007, inlet[2]],
  ], 0.026, mat.dark));

  // On the firewall: what shows of the heater (right), whose box is on the other side, under the
  // dash; the two pipes the heater hoses run onto, both coming from fittings at the back of the
  // intake; and the
  // brake booster (left, the driver's side), a broad shallow drum with its seam, the master cylinder
  // coming forward out of it and the twin-chamber fluid reservoir on top.
  const wall = FIREWALL_Z;
  // The heater's pipes come through a rubber seal, a plate screwed on between them; three nuts hold its box.
  const pipes = { x: 0.3, h: 0.75 };
  put(box(0.19, 0.062, 0.006), mat.dark, pipes.x, pipes.h, wall - 0.002);
  put(chamfered(0.176, 0.005, 0.048, 0.003, 0.4), mat.steel, pipes.x, pipes.h, wall - 0.0065, 0, -Math.PI / 2);
  drum(0.0065, 0.006, 6, mat.alloy, pipes.x, pipes.h, wall - 0.012);
  for (const [x, h] of [[0.19, 0.87], [0.33, 0.9], [0.42, 0.68]]) {
    drum(0.013, 0.003, 10, mat.steel, x, h, wall - 0.0015);
    drum(0.0085, 0.008, 6, mat.alloy, x, h, wall - 0.006);
    drum(0.004, 0.02, 6, mat.steel, x, h, wall - 0.01);
  }
  // Its fan's motor sticks out through the firewall beside them: a black can on a round flange with four
  // bolts, a little rubber hose under it that brings it cooling air, a wire through a grommet, and
  // its ground wire to the plate's screw.
  const fan = { x: 0.475, h: 0.865, r: 0.05, face: wall - 0.082 };
  drum(0.079, 0.004, 20, mat.dark, fan.x, fan.h, wall - 0.001);
  drum(0.074, 0.005, 20, mat.steel, fan.x, fan.h, wall - 0.005);
  for (let i = 0; i < 4; i++) {
    const a = ((i + 0.5) * Math.PI) / 2;
    drum(0.0065, 0.006, 6, mat.alloy, fan.x + Math.cos(a) * 0.063, fan.h + Math.sin(a) * 0.063, wall - 0.0105);
  }
  const can = wall - 0.006 - (fan.face + 0.012);
  drum(fan.r, can, 18, mat.engineBlock, fan.x, fan.h, fan.face + 0.012 + can / 2);
  drum(fan.r + 0.0015, 0.005, 18, mat.engineBlock, fan.x, fan.h, wall - 0.03);
  put(new THREE.CylinderGeometry(fan.r, fan.r - 0.012, 0.012, 18), mat.engineBlock, fan.x, fan.h, fan.face + 0.006, 0, Math.PI / 2);
  drum(0.014, 0.008, 10, mat.engineBlock, fan.x, fan.h, fan.face - 0.003);
  const air = wall - 0.05;
  rod([fan.x, fan.h - 0.045, air], [fan.x, fan.h - 0.062, air], 0.0075, 8, mat.engineBlock);
  tube([[fan.x, fan.h - 0.053, air], [fan.x, fan.h - 0.074, air], [fan.x, fan.h - 0.092, air + 0.012], [fan.x, fan.h - 0.099, wall - 0.018], [fan.x, fan.h - 0.099, wall - 0.002]], 0.0095, mat.dark, 0.01);
  drum(0.014, 0.008, 10, mat.dark, fan.x, fan.h - 0.099, wall - 0.003);
  const feed = { x: 0.585, h: 0.905 };
  drum(0.009, 0.01, 8, mat.dark, feed.x, feed.h, wall - 0.004);
  tube([[fan.x + 0.034, fan.h + 0.012, fan.face + 0.004], [fan.x + 0.05, fan.h + 0.024, fan.face - 0.002], [fan.x + 0.074, fan.h + 0.036, fan.face + 0.018], [feed.x - 0.012, feed.h + 0.004, wall - 0.03], [feed.x, feed.h, wall - 0.004]], 0.0028, mat.dark, 0.01);
  bending(() => 0, () => tube([
    [fan.x - 0.034, fan.h - 0.012, fan.face + 0.004], [fan.x - 0.052, fan.h - 0.026, fan.face], [fan.x - 0.078, fan.h - 0.052, wall - 0.05], [pipes.x + 0.07, pipes.h + 0.044, wall - 0.018], [pipes.x + 0.025, pipes.h + 0.022, wall - 0.014], [pipes.x + 0.004, pipes.h + 0.004, wall - 0.0125],
  ], 0.0024, GROUND_WIRE, 0.01));
  for (const [x, z, end] of [[0.07, REAR - 0.075, 0.24], [0.112, REAR - 0.1, 0.36]]) {
    drum(0.012, 0.088, 8, mat.steel, end, pipes.h, wall - 0.046);
    cuff([end, 0.75, wall - 0.066], [end, 0.75, wall - 0.102], 0.017, true);
    onEngine(() => {
      rod([x, 0.735, z], [x + 0.004, 0.772, z + 0.03], 0.012, 8, mat.steel);
      cuff([x + 0.0015, 0.75, z + 0.012], [x + 0.005, 0.781, z + 0.037], 0.017, true);
    });
    bending(from(0), () => tube([
      [x + 0.0045, 0.7775, z + 0.034], [x + 0.008, 0.79, z + 0.046], [x + 0.03, 0.797, z + 0.085],
      [end - 0.025, 0.783, wall - 0.19], [end, 0.752, wall - 0.12], [end, 0.75, wall - 0.095],
    ], 0.015, mat.dark));
  }
  // The ignition coil between them, upright in a clamp on the firewall, with the thick wire to the
  // distributor cap's middle and the thin one that switches it to the distributor's side.
  const coil = { x: -0.07, h: 0.8, z: wall - 0.034 };
  put(new THREE.CylinderGeometry(0.024, 0.024, 0.1, 12), mat.steel, coil.x, coil.h, coil.z);
  put(new THREE.CylinderGeometry(0.0265, 0.0265, 0.022, 12), mat.alloy, coil.x, coil.h, coil.z);
  put(box(0.075, 0.022, 0.012), mat.alloy, coil.x, coil.h, wall - 0.006);
  put(new THREE.CylinderGeometry(0.01, 0.022, 0.026, 10), mat.dark, coil.x, coil.h + 0.063, coil.z);
  bending(from(1), () => tube([[coil.x, coil.h + 0.07, coil.z], [coil.x, coil.h + 0.095, coil.z - 0.02], [-0.05, 0.885, -0.95], [-0.012, 0.872, dist.z + 0.06], [0, dist.cap + 0.03, dist.z + 0.008], [0, dist.cap + 0.015, dist.z]], 0.007, mat.dark));
  bending(from(1), () => tube([[coil.x + 0.016, coil.h + 0.056, coil.z], [coil.x + 0.03, coil.h + 0.05, coil.z - 0.03], [-0.03, 0.8, -1.0], [-0.028, 0.77, dist.z + 0.05], [-0.015, 0.765, dist.z + 0.02]], 0.0035, mat.dark));
  const booster = { x: -0.4, h: 0.72 };
  drum(0.14, 0.12, 14, mat.engineBlock, booster.x, booster.h, wall - 0.06);
  drum(0.145, 0.012, 14, mat.steel, booster.x, booster.h, wall - 0.06);
  // The master cylinder bolted to the booster's face by its flange, after a 1970 one: cast iron, the
  // cylinder and the box for the fluid on it in one piece. The box is two chambers (front and rear
  // brakes) with a waist between; over both a pressed steel lid, held down by a wire that snaps over it
  // from an ear on either side.
  put(chamfered(0.1, 0.1, 0.014, 0.004, 0.5), mat.radiator, booster.x, booster.h, wall - 0.127);
  for (const side of [-1, 1]) rod([booster.x + side * 0.036, booster.h - 0.036, wall - 0.134], [booster.x + side * 0.036, booster.h - 0.036, wall - 0.146], 0.009, 6, mat.steel);
  drum(0.032, 0.2, 12, mat.radiator, booster.x, booster.h, wall - 0.23);
  drum(0.038, 0.016, 12, mat.radiator, booster.x, booster.h, wall - 0.322);
  drum(0.016, 0.014, 6, mat.steel, booster.x, booster.h, wall - 0.336);
  const fluid = { z: wall - 0.262, foot: booster.h + 0.012, top: booster.h + 0.072, half: 0.065 };
  const fluidMid = (fluid.foot + fluid.top) / 2;
  for (const dz of [-0.034, 0.034]) put(box(0.08, fluid.top - fluid.foot, 0.062), mat.radiator, booster.x, fluidMid, fluid.z + dz);
  put(box(0.066, fluid.top - fluid.foot, 0.02), mat.radiator, booster.x, fluidMid, fluid.z);
  put(box(0.09, 0.006, 2 * fluid.half + 0.01), mat.aluminium, booster.x, fluid.top + 0.003, fluid.z);
  for (const dz of [-0.034, 0.034]) put(chamfered(0.066, 0.006, 0.05, 0.006, 0.2), mat.aluminium, booster.x, fluid.top + 0.009, fluid.z + dz);
  const hook = fluid.top - 0.03;
  for (const side of [-1, 1]) rod([booster.x + side * 0.03, hook, fluid.z], [booster.x + side * 0.05, hook, fluid.z], 0.007, 6, mat.radiator);
  const wire: Point[] = [[-0.047, hook], [-0.05, fluid.top - 0.004], [-0.046, fluid.top + 0.009], [0, fluid.top + 0.0085], [0.046, fluid.top + 0.009], [0.05, fluid.top - 0.004], [0.047, hook]].map(([x, h]) => [booster.x + x, h, fluid.z]);
  for (let i = 1; i < wire.length; i++) rod(wire[i - 1], wire[i], 0.0022, 5, mat.steel);
  // The brakes' valve block on the left apron's deck: a brass barrel along the car with a square middle,
  // in a bracket bolted to the deck. The two lines from the master cylinder come in on its engine
  // side; three go out, from its ends (left front wheel, rear axle) and its middle (right front
  // wheel), each held by a nut: side by side down the apron's slope under a clip, over the frame rail
  // and round under it. On top the switch for the brake warning light, its wire to the loom.
  const valve = { x: -0.75, h: APRON.top + 0.028, z: wall - 0.17, half: 0.036 };
  drum(0.0125, 2 * valve.half, 10, mat.brass, valve.x, valve.h, valve.z);
  put(box(0.027, 0.03, 0.026), mat.brass, valve.x, valve.h, valve.z);
  put(box(0.004, 0.044, 0.05), mat.steel, valve.x - 0.0145, APRON.top + 0.022, valve.z);
  put(box(0.036, 0.004, 0.05), mat.steel, valve.x - 0.03, APRON.top + 0.002, valve.z);
  put(new THREE.CylinderGeometry(0.008, 0.008, 0.007, 6), mat.steel, valve.x - 0.034, APRON.top + 0.007, valve.z);
  const LINE = 0.0045;
  const NUT = 0.0078;
  for (const side of [-1, 1]) {
    const [z, start] = [valve.z + side * 0.024, wall - 0.2 + side * 0.03];
    rod([booster.x - 0.028, booster.h, start], [booster.x - 0.046, booster.h, start], 0.0085, 6, mat.steel);
    rod([valve.x + 0.008, valve.h, z], [valve.x + 0.028, valve.h, z], NUT, 6, mat.steel);
    tube([[booster.x - 0.04, booster.h, start], [-0.52, 0.76, start + 0.01], [-0.62, APRON.top + 0.04, z], [valve.x + 0.05, valve.h + 0.002, z], [valve.x + 0.024, valve.h, z]], LINE, mat.steel);
  }
  // A spot on the slope's face, `t` of the way down it, where a line lies on it: the slope runs from
  // the deck's edge to the rail's outer top corner (see the aprons below).
  const deckEdge = new THREE.Vector2(-APRON.edge, APRON.top - APRON.thickness / 2);
  const railEdge = new THREE.Vector2(-APRON.rail.x - APRON.rail.half, APRON.rail.top);
  const slopeOut = railEdge.clone().sub(deckEdge).rotateAround(new THREE.Vector2(), Math.PI / 2).setLength(APRON.thickness / 2 + LINE + 0.0005);
  const onSlope = (t: number, z: number): Point => {
    const p = deckEdge.clone().lerp(railEdge, t).add(slopeOut);
    return [p.x, p.y, z];
  };
  // Round the edge between them: the slope's sheet stands 3 mm over the deck there.
  const brow: Point[] = [[-0.625, APRON.top + 0.0098], [-0.6125, APRON.top + 0.0098], [-0.6015, APRON.top + 0.0083]].map(([x, h]) => [x, h, 0]);
  const rail = { inner: -APRON.rail.x + APRON.rail.half + LINE + 0.003, top: APRON.rail.top + LINE + 0.003, under: APRON.rail.top - 0.1 - LINE - 0.003 };
  const spread = 0.02;
  for (const k of [-1, 0, 1]) {
    const z = valve.z + k * spread;
    const end = valve.z + k * valve.half;
    if (k === 0) rod([valve.x + 0.01, valve.h, z], [valve.x + 0.03, valve.h, z], NUT, 6, mat.steel);
    else rod([valve.x, valve.h, end - k * 0.004], [valve.x, valve.h, end + k * 0.012], NUT, 6, mat.steel);
    const out: Point[] = k === 0
      ? [[valve.x + 0.026, valve.h, z], [valve.x + 0.045, valve.h - 0.005, z]]
      : [[valve.x, valve.h, end + k * 0.008], [valve.x + 0.003, valve.h - 0.002, end + k * 0.022], [valve.x + 0.02, valve.h - 0.009, end + k * 0.03], [valve.x + 0.05, valve.h - 0.016, end + k * 0.022]];
    tube([
      ...out, [-0.655, APRON.top + 0.009, z], ...brow.map(([x, h]): Point => [x, h, z]), onSlope(0.04, z), onSlope(0.14, z), onSlope(0.5, z), onSlope(0.88, z),
      [-APRON.rail.x - 0.02, rail.top + 0.002, z], [rail.inner - 0.012, rail.top + 0.001, z], [rail.inner, rail.top - 0.012, z], [rail.inner, rail.under + 0.012, z], [rail.inner - 0.012, rail.under, z], [-APRON.rail.x + 0.01, rail.under, z], [-APRON.rail.x, APRON.rail.top - 0.098, z],
    ], LINE, mat.steel, 0.012);
  }
  const [clipX, clipH] = onSlope(0.5, valve.z);
  put(box(0.02, 2 * LINE + 0.003, 2 * spread + 0.03), mat.alloy, clipX, clipH, valve.z, slopeOut.angle() - Math.PI / 2);
  const plug = valve.h + 0.015;
  put(new THREE.CylinderGeometry(0.007, 0.009, 0.014, 8), mat.dark, valve.x, plug + 0.006, valve.z);
  // The vacuum hose from a fitting at the back of the intake to the booster.
  const vacuum = REAR - 0.075;
  onEngine(() => {
    rod([-0.08, 0.735, vacuum], [-0.086, 0.772, vacuum + 0.03], 0.009, 8, mat.steel);
    cuff([-0.0824, 0.75, vacuum + 0.012], [-0.0875, 0.781, vacuum + 0.037], 0.014);
  });
  drum(0.009, 0.03, 8, mat.steel, -0.36, 0.8, wall - 0.13);
  cuff([-0.36, 0.8, wall - 0.128], [-0.36, 0.8, wall - 0.157], 0.014);
  bending(from(0), () => tube([
    [-0.087, 0.7775, vacuum + 0.034], [-0.091, 0.789, vacuum + 0.045], [-0.12, 0.802, REAR + 0.04], [-0.26, 0.83, -0.985],
    [-0.335, 0.815, wall - 0.198], [-0.359, 0.802, wall - 0.17], [-0.36, 0.8, wall - 0.15],
  ], 0.012, mat.dark));

  // The throttle's linkage. The pedal's cable comes through the firewall to a bracket on the back of the
  // left head and pulls a lever on it backward, in view behind the air cleaner. A rod passes that on to
  // the lever on the carburettor's shaft, under the cleaner's pan (above the plug wires on the way), and
  // a spring pulls it all back. Both levers hold the rod equally far out, so it slides without turning.
  const lever = { x: -0.1805, h: 0.832, z: REAR + 0.005, top: 0.048, rod: 0.03, foot: -0.025 };
  const valveLever = { x: -0.094, h: 0.796, z: cleanerZ };
  const bracket = { x: -0.172, back: REAR + 0.068, cable: 0.88, spring: 0.807 };
  /** How far up and back from its shaft a hole `out` along a lever sits, with the pedal up. */
  const armTo = (out: number): [number, number] => [out * Math.cos(LEVERS.shut), out * Math.sin(LEVERS.shut)];
  /** The rod, cable and spring hang on the levers' outer side, this far from their middle. */
  const outside = 0.006;
  onEngine(() => {
    // One thick plate bent at a right angle: a foot bolted flat to the head, and the side that carries
    // the lever, joined all the way up the foot and tapering below toward the cable. Above the foot its
    // front edge clears the rod with the pedal all the way down.
    const bend = REAR - 0.012;
    put(box(0.034, 0.155, 0.008), mat.steel, bracket.x - 0.014, 0.7125, bend - 0.004);
    const side = outline([[bend - 0.008, 0.635], [bend + 0.012, 0.635], [bracket.back + 0.0015, 0.785], [bracket.back + 0.0015, 0.89], [bend + 0.006, 0.89], [bend + 0.006, 0.802], [bend, 0.79], [bend - 0.008, 0.79]]);
    put(slab(side, 0.006).rotateY(-Math.PI / 2), mat.steel, bracket.x, 0, 0);
    for (const h of [0.655, 0.7]) drum(0.009, 0.008, 6, mat.alloy, bracket.x - 0.018, h, bend + 0.003);
    for (const h of [bracket.cable, bracket.spring]) put(box(0.026, 0.018, 0.003), mat.steel, bracket.x - 0.011, h, bracket.back);
    rod([lever.x - outside, bracket.cable, bracket.back - 0.008], [lever.x - outside, bracket.cable, bracket.back + 0.014], 0.0062, 8, mat.steel);
    rod([bracket.x, lever.h, lever.z], [lever.x - 0.004, lever.h, lever.z], 0.0055, 8, mat.alloy);
    rod([-0.055, valveLever.h, valveLever.z], [valveLever.x - 0.004, valveLever.h, valveLever.z], 0.004, 8, mat.steel);
  });
  // The levers are plated yellow, so they stand out from the steel round them.
  for (const [at, foot, tip, holes] of [[lever, lever.foot, lever.top, [lever.foot, lever.rod, lever.top]], [valveLever, -0.004, lever.rod, [lever.rod]]] as const) {
    pulled(at, () => {
      const plate = box(0.003, tip - foot + 0.013, 0.013).translate(0, (tip + foot) / 2, 0).rotateX(LEVERS.shut);
      put(plate, mat.brass, at.x, at.h, at.z);
      for (const out of holes) {
        const [up, back] = armTo(out);
        rod([at.x + 0.003, at.h + up, at.z + back], [at.x - outside - 0.0035, at.h + up, at.z + back], 0.0028, 6, mat.steel);
      }
    });
  }
  const rodArm = armTo(lever.rod);
  pulled(lever, () => rod(
    [lever.x - outside, lever.h + rodArm[0], lever.z + rodArm[1]],
    [valveLever.x - outside, valveLever.h + rodArm[0], valveLever.z + rodArm[1]], 0.0028, 6, mat.alloy,
  ), rodArm);
  // The cable's bare wire, from the lever into the sheath held by the bracket.
  const cableArm = armTo(lever.top);
  const cableFrom = lever.z + cableArm[1];
  pulled(lever, () => rod([lever.x - outside, lever.h + cableArm[0], cableFrom], [lever.x - outside, bracket.cable, bracket.back], 0.0016, 5, mat.steel),
    cableArm, (z) => (bracket.back - z) / (bracket.back - cableFrom));
  const through = { x: -0.205, h: 0.882 };
  bending(from(0), () => tube([
    [lever.x - outside, bracket.cable, bracket.back + 0.008], [lever.x - outside, bracket.cable + 0.004, bracket.back + 0.04], [-0.195, 0.9, -0.95],
    [through.x, through.h + 0.006, wall - 0.05], [through.x, through.h, wall - 0.004],
  ], 0.0042, mat.dark, 0.025));
  drum(0.012, 0.01, 10, mat.dark, through.x, through.h, wall - 0.004);
  // The spring, wound close with the pedal up, a straight end hooked in at either side.
  const springArm = armTo(lever.foot);
  const [hooked, held] = [v(lever.x - outside, lever.h + springArm[0], lever.z + springArm[1]), v(lever.x - outside, bracket.spring, bracket.back)];
  const coils = 9;
  const winding = [hooked];
  for (let i = 0; i <= coils * 8; i++) {
    const a = (i / 8) * 2 * Math.PI;
    winding.push(hooked.clone().lerp(held, 0.12 + (0.76 * i) / (coils * 8)).add(new THREE.Vector3(Math.cos(a), Math.sin(a), 0).multiplyScalar(0.005)));
  }
  winding.push(held);
  pulled(lever, () => {
    parts.push([new THREE.TubeGeometry(new THREE.CatmullRomCurve3(winding, false, 'centripetal'), coils * 9, 0.0011, 4), mat.alloy]);
  }, springArm, (z) => (held.z - z) / (held.z - hooked.z));

  // Washer fluid reservoir lying on the right apron in front of the spring tower: a low, wide tank
  // with rounded edges, long along the car, a round cap with its neck near the front end, and two
  // straps across it holding it down. Its little electric pump stands on the deck against its back
  // end (the hose from there: see the loom).
  const [washerWidth, washerHeight, washerLength] = BOTTLES.washer.half.toArray().map((half) => 2 * half);
  const washer = { x: 0.8, base: APRON.top, z: -1.785, width: washerWidth, height: washerHeight, length: washerLength };
  bottle('washer', 0.025, washer.x, washer.base + washer.height / 2, washer.z);
  const squirt = { x: 0.845, z: washer.z + washer.length / 2 + 0.013, top: APRON.top + 0.058 };
  put(new THREE.CylinderGeometry(0.016, 0.016, 0.05, 10), mat.dark, squirt.x, APRON.top + 0.025, squirt.z);
  put(new THREE.CylinderGeometry(0.011, 0.016, 0.008, 10), mat.dark, squirt.x, squirt.top - 0.004, squirt.z);
  const capAt = { x: washer.x - 0.02, z: washer.z - washer.length / 2 + 0.06 };
  put(new THREE.CylinderGeometry(0.022, 0.026, 0.02, 10), mat.plate, capAt.x, washer.base + washer.height + 0.008, capAt.z);
  put(new THREE.CylinderGeometry(0.03, 0.03, 0.018, 10), mat.dark, capAt.x, washer.base + washer.height + 0.026, capAt.z);
  for (const dz of [0.02, 0.1]) put(new THREE.BoxGeometry(washer.width + 0.008, washer.height + 0.008, 0.02), mat.dark, washer.x, washer.base + washer.height / 2, washer.z + dz);

  // Trays on the frame rails beside the radiator for the battery (right) and the coolant bottle
  // (left), each with a strap up to its apron's front edge.
  const bx = R.width / 2 + 0.16;
  const trayTop = APRON.rail.top + 0.012;
  for (const side of [-1, 1]) {
    put(box(0.24, 0.012, 0.19), mat.steel, side * bx, trayTop - 0.006, rz + 0.02);
    put(box(0.04, APRON.top - 0.01 - (trayTop - 0.012), 0.012), mat.steel, side * (APRON.edge + 0.04), (APRON.top - 0.01 + trayTop - 0.012) / 2, APRON.from - 0.012);
    put(box(0.04, 0.012, 0.05), mat.steel, side * (APRON.edge + 0.04), trayTop - 0.006, APRON.from - 0.03);
  }
  // Battery: its case under a lid with a rim, the terminals (the positive one red, nearest the rail its
  // cable runs along), the six cells' caps, and the bar that holds it down, on a long bolt from the
  // tray at either end.
  const battery = { h: 0.2, z: rz + 0.02 };
  const batteryTop = trayTop + battery.h;
  put(box(0.212, battery.h, 0.162), mat.dark, bx, trayTop + battery.h / 2, battery.z);
  put(box(0.22, 0.022, 0.17), mat.engineBlock, bx, batteryTop - 0.018, battery.z);
  const poles = { positive: bx - 0.07, negative: bx + 0.07, z: rz - 0.03 };
  for (const x of [poles.positive, poles.negative]) put(new THREE.CylinderGeometry(0.009, 0.011, 0.02, 8), mat.alloy, x, batteryTop + 0.01, poles.z);
  bending(() => 0, () => put(box(0.032, 0.014, 0.036), POSITIVE, poles.positive, batteryTop + 0.011, poles.z));
  put(box(0.032, 0.014, 0.036), mat.dark, poles.negative, batteryTop + 0.011, poles.z);
  for (let i = 0; i < 6; i++) put(new THREE.CylinderGeometry(0.0105, 0.0115, 0.01, 8), mat.plate, bx + (i - 2.5) * 0.032, batteryTop + 0.005, rz + 0.075);
  const bar = { h: batteryTop + 0.004, z: rz + 0.034, half: 0.113 };
  put(box(2 * bar.half + 0.012, 0.008, 0.02), mat.alloy, bx, bar.h, bar.z);
  for (const side of [-1, 1]) {
    rod([bx + side * bar.half, trayTop - 0.004, bar.z], [bx + side * bar.half, bar.h + 0.018, bar.z], 0.0032, 6, mat.steel);
    put(new THREE.CylinderGeometry(0.0075, 0.0075, 0.006, 6), mat.steel, bx + side * bar.half, bar.h + 0.007, bar.z);
  }
  // Coolant reservoir on the other side, a bottle with rounded edges, its cap, and the spout the
  // overflow hose slips onto beside it.
  bottle('coolant', 0.02, -bx, trayTop + BOTTLES.coolant.half.y, rz + 0.02);
  put(new THREE.CylinderGeometry(0.025, 0.025, 0.025, 8), mat.dark, -bx, 0.716, rz + 0.04);
  const spout = { x: -bx + 0.025, z: rz - 0.012 };
  put(new THREE.CylinderGeometry(0.0045, 0.0045, 0.03, 6), mat.plate, spout.x, 0.712, spout.z);
  // Its overflow hose from the nipple on the radiator's filler neck, along the top tank, down onto
  // the bottle's spout.
  // It keeps clear of the top tank (and its end post) until past the radiator's end, then drops.
  const tankEnd = R.width / 2;
  cuff([nipple.x - 0.013, nipple.h, rz], [nipple.x - 0.037, nipple.h, rz], 0.0075);
  cuff([spout.x, 0.712, spout.z], [spout.x, 0.736, spout.z], 0.0075);
  tube([
    [nipple.x - 0.032, nipple.h, rz], [nipple.x - 0.047, nipple.h, rz - 0.002], [nipple.x - 0.075, R.top + 0.01, rz - 0.018], [-0.2, R.top + 0.009, rz - 0.025], [-(tankEnd - 0.03), R.top + 0.009, rz - 0.025],
    [-(tankEnd + 0.025), R.top + 0.004, rz - 0.025], [-(tankEnd + 0.07), 0.78, rz - 0.02], [spout.x, 0.752, spout.z], [spout.x, 0.73, spout.z],
  ], 0.006, mat.dark);
  // Battery cables: the positive (red) down beside the battery onto the frame rail and back along it
  // under three clips, then over the exhaust behind the last header pipe and down to the starter's
  // solenoid; the negative over the battery's back edge to the block's front corner.
  const CABLE = 0.0075;
  const laid = APRON.rail.top + CABLE + 0.001;
  const lastClip: Point = [0.44, laid, -1.34];
  bending(() => 0, () => tube([
    [poles.positive, batteryTop + 0.012, poles.z], [poles.positive - 0.022, batteryTop + 0.016, poles.z], [0.436, batteryTop - 0.006, poles.z], [0.429, batteryTop - 0.05, poles.z + 0.002],
    [0.428, 0.56, rz], [0.43, laid + 0.012, rz + 0.045], [0.436, laid, rz + 0.1], [0.44, laid, -1.75], [0.44, laid, -1.5], lastClip,
  ], CABLE, POSITIVE, 0.025));
  bending(from(1), () => tube([
    lastClip, [0.437, laid + 0.006, -1.28], [0.42, 0.54, -1.215], [0.385, 0.556, -1.175], [0.31, 0.54, -1.16], [0.245, 0.51, -1.175], [starter.x + 0.025, starter.h + 0.055, starter.z + 0.07],
  ], CABLE, POSITIVE, 0.025));
  for (const z of [-1.83, -1.58, lastClip[2]]) put(box(0.03, 2 * CABLE + 0.004, 0.016), mat.steel, 0.44, laid, z);
  bending(from(1), () => tube([
    [poles.negative, batteryTop + 0.012, poles.z], [poles.negative + 0.006, batteryTop + 0.026, poles.z + 0.03], [bx + 0.055, batteryTop + 0.036, rz + 0.07], [bx - 0.03, batteryTop + 0.022, rz + 0.135], [0.43, 0.67, -1.85], [0.36, 0.58, -1.785], [0.27, 0.505, -1.745], [0.15, 0.475, FRONT + 0.01],
  ], CABLE, mat.dark, 0.025));

  // Steering box on the left frame rail, and the two hoses to it from the power steering pump.
  put(chamfered(0.1, 0.11, 0.13, 0.015, 0.6), mat.engineBlock, -0.37, 0.475, -1.79);
  for (const [dz, dh] of [[0.02, 0], [-0.015, -0.02]]) {
    const z = pumpZ + dz;
    bending(from(0), () => tube([[steering.x - 0.04, steering.h + 0.012 + dh, z], [-0.315, steering.h + 0.04 + dh, z], [-0.355, steering.h + 0.02 + dh, z], [-0.365, 0.522, z]], 0.011, mat.dark));
  }

  // Radiator support: the painted frame the radiator hangs in, a top bar across the bay just
  // ahead of it and a post either side. Subdivided across to bend with the nose.
  const supportZ = HOOD_LATCH.z;
  const barH = R.top + 0.035;
  const barHalf = sideHalfWidth(cfg.blueprint, supportZ, barH) - 0.05;
  put(across(2 * barHalf, 0.05, 0.07), mat.bay, 0, barH, supportZ);
  for (const side of [-1, 1]) put(box(0.05, barH - 0.38, 0.06), mat.bay, side * APRON.rail.x, (barH + 0.38) / 2, supportZ);
  // The hood's latch on the bar's middle: a plate, two cheeks the hood's striker drops between, the
  // hook across them that catches it, and the lever that lets it go.
  const barTop = barH + 0.025;
  put(box(0.12, 0.006, 0.055), mat.steel, 0, barTop + 0.002, supportZ);
  for (const side of [-1, 1]) {
    put(box(0.005, 0.032, 0.04), mat.steel, side * 0.013, barTop + 0.02, supportZ);
    put(new THREE.CylinderGeometry(0.007, 0.007, 0.006, 6), mat.alloy, side * 0.045, barTop + 0.007, supportZ);
  }
  put(box(0.034, 0.007, 0.007), mat.alloy, 0, HOOD_LATCH.catch, supportZ);
  put(box(0.05, 0.006, 0.012), mat.alloy, 0.036, barTop + 0.022, supportZ - 0.012);
  // The horn, on a bracket under the bar's left end, facing forward.
  const horn = { x: -0.62, h: 0.76, z: supportZ - 0.07 };
  drum(0.045, 0.035, 10, mat.dark, horn.x, horn.h, horn.z);
  put(box(0.03, 0.05, 0.08), mat.steel, horn.x, 0.8, supportZ - 0.035);

  // Inner fender aprons with their strut towers (see APRON), long parts subdivided along their
  // length to crumple with the nose; a loom along the left one, a row of fender bolts along each
  // outer edge, and the voltage regulator on the right one by the firewall.
  const A = APRON;
  const apronTo = wall - 0.01;
  const apronLength = apronTo - A.from;
  const apronZ = (A.from + apronTo) / 2;
  const along = Math.ceil(apronLength / 0.1);
  let outer = Infinity;
  /** The deck's outer edge at `z`: along the fender's inside (0.03 thick) with a hair to spare, at its top and underside alike (over the arch the fender tucks in toward its lip). */
  const deckOuter = (z: number) => Math.min(...[A.top, A.top - A.thickness].map((h) => sideHalfWidth(cfg.blueprint, z, h))) - 0.034;
  // What lies along it keeps straight, inside its narrowest.
  for (let z = A.from; z <= apronTo; z += 0.05) outer = Math.min(outer, deckOuter(z) - 0.011);
  const deckWidth = outer - A.edge;
  // The slope from the deck's inner edge down to the rail's outer top corner.
  const slopeFrom = new THREE.Vector2(A.edge, A.top - A.thickness / 2);
  const slopeTo = new THREE.Vector2(A.rail.x + A.rail.half, A.rail.top);
  const slope = slopeFrom.clone().sub(slopeTo);
  const slopeMid = slopeFrom.clone().add(slopeTo).multiplyScalar(0.5);
  for (const side of [-1, 1]) {
    const deck = new THREE.BoxGeometry(deckWidth, A.thickness, apronLength, 3, 1, along).translate(side * (A.edge + deckWidth / 2), 0, apronZ);
    const corners = deck.getAttribute('position');
    for (let i = 0; i < corners.count; i++) {
      const z = corners.getZ(i);
      corners.setX(i, side * THREE.MathUtils.mapLinear(Math.abs(corners.getX(i)), A.edge, outer, A.edge, deckOuter(z)));
    }
    put(deck, mat.bay, 0, A.top - A.thickness / 2, 0);
    // The corner between the firewall, which stops short of the fender (see INNER_WALL_SCALE in the
    // blueprint), and the fender: a plate from in front of the one to inside the other's thickness.
    const heights = [0.735, 0.8, 0.86, 0.91, 0.95, 0.98, 1.005];
    put(slab(outline([[0.9, heights[0]], ...heights.map((h): [number, number] => [sideHalfWidth(cfg.blueprint, wall, h) - 0.018, h]), [0.9, heights[heights.length - 1]]].map(([x, h]): [number, number] => [side * x, h])), 0.01), mat.bay, 0, 0, wall - 0.004);
    put(new THREE.BoxGeometry(slope.length() + A.thickness, A.thickness, apronLength, 2, 1, along), mat.bay, side * slopeMid.x, slopeMid.y, apronZ, side * Math.atan2(slope.y, slope.x));
    const railLength = apronTo - A.rail.front;
    put(new THREE.BoxGeometry(2 * A.rail.half, 0.1, railLength, 1, 1, Math.ceil(railLength / 0.1)), mat.bay, side * A.rail.x, A.rail.top - 0.05, (A.rail.front + apronTo) / 2);
    // The tower: a drum standing on the deck, with a rounded shoulder into its flat top, the
    // shock's top mount in the middle and three bolts. Below the deck it goes on down into the
    // slope (its foot hidden in it, at the rail's top) only on the engine's side of the housing's
    // inner wall: the rest would stand in the wheel housing, over the tyre.
    const T = A.tower;
    const tx = side * T.x;
    const deckUnder = A.top - A.thickness;
    const rise = T.top - deckUnder;
    const profile = [
      [T.radius, 0], [T.radius, rise - 0.05], [T.radius - 0.012, rise - 0.02], [T.radius - 0.03, rise - 0.004], [T.radius - 0.045, rise], [0, rise],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    put(new THREE.LatheGeometry(profile, TOWER_SEGMENTS), mat.bay, tx, deckUnder, T.z);
    // The foot's arc keeps within the inner wall: lathe angle φ puts a point at x = r·sin φ from
    // the centre, so the engine's side is sin φ ≤ (edge − x) / r, rounded in to whole segments of
    // the drum above so their edges meet. Its ends lie in the wall's thickness.
    const step = (2 * Math.PI) / TOWER_SEGMENTS;
    const half = Math.floor((Math.PI / 2 - Math.asin((T.x - A.edge) / T.radius)) / step) * step;
    const footCentre = side > 0 ? (3 * Math.PI) / 2 : Math.PI / 2;
    const foot = [new THREE.Vector2(T.radius, 0), new THREE.Vector2(T.radius, deckUnder - A.rail.top)];
    put(new THREE.LatheGeometry(foot, Math.round((2 * half) / step), footCentre - half, 2 * half), mat.bay, tx, A.rail.top, T.z);
    put(new THREE.CylinderGeometry(0.045, 0.045, 0.012, 10), mat.dark, tx, T.top + 0.006, T.z);
    put(new THREE.CylinderGeometry(0.016, 0.016, 0.03, 6), mat.steel, tx, T.top + 0.015, T.z);
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * Math.PI) / 3 + 0.5;
      put(new THREE.CylinderGeometry(0.011, 0.011, 0.01, 6), mat.steel, tx + Math.cos(a) * 0.07, T.top + 0.005, T.z + Math.sin(a) * 0.07);
    }
    // The hood hinge's plate (see hoodHinges), on an upstand along the deck's outer edge: at either end
    // it's bent out to it and along it, and bolted there.
    const upstand = deckOuter(-1) - 0.008;
    put(box(0.006, 0.15, 0.2), mat.bay, side * upstand, A.top + 0.065, -1.005);
    const P = HINGE_PLATE;
    put(indexed(standing(P.outline, P.sheet, 0)), mat.steel, side * P.x, 0, 0);
    const tab = upstand - 0.003 - P.sheet / 2;
    for (const [z, h, height, away] of [[-1.066, 0.8325, 0.059, -1], [-0.944, 0.855, 0.1, 1]]) {
      put(box(tab - P.x, height, P.sheet), mat.steel, (side * (tab + P.x)) / 2, h, z);
      put(box(P.sheet, height, 0.026), mat.steel, side * tab, h, z + away * 0.012);
      for (const up of height > 0.08 ? [-0.03, 0.03] : [0]) {
        put(new THREE.CylinderGeometry(0.008, 0.008, 0.007, 6).rotateZ(Math.PI / 2), mat.steel, side * (tab - 0.004), h + up, z + away * 0.014);
      }
    }
    for (let z = A.from + 0.08; z < apronTo - 0.05; z += 0.14) {
      put(new THREE.CylinderGeometry(0.011, 0.011, 0.008, 6), mat.steel, side * (deckOuter(z) - 0.024), A.top + 0.004, z);
    }
  }
  // The loom runs along the left deck's outer edge, outside the tower, from a grommet in the
  // firewall to the horn.
  // Between the tower's outside (x 0.80) and the fender bolts (outer − 0.02).
  const loomX = -(outer - 0.065);
  drum(0.02, 0.02, 8, mat.dark, -0.62, 0.8, wall - 0.008);
  tube([[-0.62, 0.8, wall - 0.005], [-0.68, 0.8, wall - 0.05], [loomX, A.top + 0.02, wall - 0.12], [loomX, A.top + 0.013, -1.3], [loomX, A.top + 0.013, -1.7], [loomX, A.top + 0.015, A.from + 0.02], [-0.74, 0.765, rz - 0.06], [horn.x - 0.02, horn.h, horn.z + 0.05], [horn.x, horn.h, horn.z + 0.012]], 0.011, mat.dark);
  for (const z of [-1.1, -1.75]) put(new THREE.BoxGeometry(0.025, 0.025, 0.03), mat.dark, loomX, A.top + 0.012, z);
  // The brake warning switch's wire (see the valve block) joins it at its clip.
  tube([[valve.x, plug + 0.01, valve.z], [valve.x, plug + 0.022, valve.z], [valve.x - 0.03, plug + 0.02, valve.z - 0.015], [loomX + 0.06, A.top + 0.012, valve.z - 0.08], [loomX + 0.03, A.top + 0.01, -1.08], [loomX + 0.006, A.top + 0.012, -1.1]], 0.0028, mat.dark, 0.015);
  // On the right deck the washer hose runs as the loom does: from the pump back past the tower and
  // through a grommet in the firewall, to the nozzles in front of the windshield; two clips hold it.
  const nozzle = squirt.z + 0.012;
  rod([squirt.x, APRON.top + 0.04, squirt.z], [squirt.x, APRON.top + 0.04, nozzle + 0.012], 0.0045, 6, mat.dark);
  drum(0.013, 0.02, 8, mat.dark, 0.62, 0.8, wall - 0.008);
  tube([[squirt.x, APRON.top + 0.04, nozzle + 0.004], [squirt.x + 0.004, APRON.top + 0.036, nozzle + 0.03], [-loomX, A.top + 0.009, nozzle + 0.09], [-loomX, A.top + 0.009, -1.3], [-loomX, A.top + 0.009, -1.0], [-loomX - 0.02, A.top + 0.014, wall - 0.12], [0.68, 0.8, wall - 0.045], [0.62, 0.8, wall - 0.005]], 0.006, mat.dark);
  for (const z of [-1.05, -1.4]) put(box(0.02, 0.018, 0.014), mat.steel, -loomX, A.top + 0.009, z);
  // The voltage regulator, after a 1970 electronic one: a flat metal box with cooling ribs, on a plate
  // bolted down by its two ears (it's grounded through them), and a plug with two wires on its front.
  const reg = { x: 0.72, z: wall - 0.12, w: 0.074, h: 0.022, l: 0.056 };
  const regTop = A.top + 0.003 + reg.h;
  put(box(0.114, 0.003, 0.034), mat.alloy, reg.x, A.top + 0.0015, reg.z);
  put(chamfered(reg.w, reg.h, reg.l, 0.003, 0.8), mat.alloy, reg.x, regTop - reg.h / 2, reg.z);
  for (let i = 0; i < 6; i++) put(box(0.0035, 0.008, reg.l - 0.012), mat.alloy, reg.x + (i - 2.5) * 0.0115, regTop + 0.003, reg.z);
  for (const side of [-1, 1]) put(new THREE.CylinderGeometry(0.0075, 0.0075, 0.007, 6), mat.steel, reg.x + side * 0.047, A.top + 0.006, reg.z);
  const plugZ = reg.z - reg.l / 2 - 0.008;
  put(box(0.026, 0.014, 0.02), mat.dark, reg.x, A.top + 0.013, plugZ);
  // The wires, taped together a little way out, run beside the washer hose, round the front of the tower
  // (close between it and the washer tank) and off the deck's edge over to the alternator.
  const lane = -loomX - 0.024;
  const roundTower = (degrees: number): Point => {
    const a = (degrees * Math.PI) / 180;
    const r = A.tower.radius + 0.0075;
    return [A.tower.x + r * Math.cos(a), A.top + 0.008, A.tower.z - r * Math.sin(a)];
  };
  const taped: Point = [reg.x + 0.045, A.top + 0.009, plugZ - 0.04];
  WIRES.forEach((wire, i) => {
    const dx = (i - 0.5) * 0.012;
    bending(() => 0, () => tube([[reg.x + dx, A.top + 0.013, plugZ - 0.006], [reg.x + dx, A.top + 0.012, plugZ - 0.022], [reg.x + dx * 0.5 + 0.018, A.top + 0.01, plugZ - 0.037], [taped[0] + 0.006, taped[1], taped[2]]], 0.0024, wire, 0.008));
  });
  const off: Point = [A.edge - 0.012, A.top + 0.013, A.tower.z - 0.146];
  tube([taped, [lane - 0.04, A.top + 0.008, plugZ - 0.055], [lane, A.top + 0.008, plugZ - 0.11], [lane, A.top + 0.008, -1.2], [lane, A.top + 0.008, -1.45], [lane - 0.02, A.top + 0.008, -1.53], roundTower(32), roundTower(50), roundTower(70), roundTower(90), roundTower(105), off], 0.0055, mat.dark, 0.02);
  put(box(0.018, 0.016, 0.014), mat.steel, lane, A.top + 0.008, -1.25);
  // On the alternator's side: two flat terminals for them, and the stud its thick charging wire goes
  // from to the battery.
  const onCase = (degrees: number, r: number, z: number): Point => {
    const a = (degrees * Math.PI) / 180;
    return [alternator.x + Math.cos(a) * r, alternator.h + Math.sin(a) * r, z];
  };
  const parted: Point = [alternator.x + 0.105, alternator.h + 0.085, altZ + 0.022];
  bending(from(1), () => tube([off, [A.edge - 0.05, A.top + 0.012, off[2] - 0.012], [0.46, 0.758, altZ + 0.06], parted], 0.0055, mat.dark, 0.02));
  WIRES.forEach((wire, i) => {
    const angle = 48 - i * 20;
    onEngine(() => rod(onCase(angle, 0.056, altZ + 0.0005), onCase(angle, 0.07, altZ + 0.0005), 0.004, 6, mat.alloy));
    bending(() => 1, () => tube([[parted[0] + 0.004, parted[1] + 0.003, parted[2] + 0.001], [parted[0] - 0.012, parted[1] - 0.012 - i * 0.004, altZ + 0.014], onCase(angle, 0.084, altZ + 0.002), onCase(angle, 0.066, altZ + 0.0005)], 0.0024, wire, 0.008));
  });
  onEngine(() => {
    rod(onCase(-8, 0.056, altZ + 0.0005), onCase(-8, 0.076, altZ + 0.0005), 0.004, 6, mat.steel);
    rod(onCase(-8, 0.066, altZ + 0.0005), onCase(-8, 0.071, altZ + 0.0005), 0.0085, 6, mat.steel);
  });
  bending(from(0), () => tube([
    onCase(-8, 0.072, altZ + 0.0005), onCase(-2, 0.095, altZ - 0.004), [0.4, 0.685, altZ - 0.035], [0.5, 0.755, -1.915], [0.5, 0.75, -1.985], [poles.positive + 0.004, batteryTop + 0.03, poles.z + 0.02], [poles.positive + 0.003, batteryTop + 0.016, poles.z + 0.006],
  ], 0.0045, mat.dark, 0.02));
  // Over the blades, facing both ways; it stands still, being the same all round.
  const blur = new THREE.RingGeometry(0.045, FAN.reach, 24);
  turnAbout(blur, 0, 0, 0);
  blur.setAttribute('color', new THREE.BufferAttribute(new Float32Array(blur.getAttribute('position').count * 3).fill(1), 3));
  const filled = mergeGeometries(bottles);
  if (!filled) throw new Error('Bottles failed to merge');
  return {
    engine: byMaterial(engine),
    front: byMaterial(front),
    moving: byColour(moving),
    blur: blur.translate(pump.x, pump.h + gy, FAN.z),
    hoses: byColour(hoses),
    bottles: filled,
    crank: new THREE.Vector2(crank.x, crank.h + gy),
  };
}
