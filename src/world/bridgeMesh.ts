import * as THREE from 'three';
import { hash2 } from './noise';
import { DECK_ENDS, DECK_HALF, type Road } from './road';
import { ROAD, type Bridge } from './roadLine';

/**
 * How the bridges are built: old stone viaducts. A row of round arches carries the road from slope
 * to slope, on piers that widen toward the ground, with abutments run into the hillside at either
 * end. Wedge-shaped stones ring the arches, a stone band on corbels runs under the road, and low
 * walls with coping stones line it, fallen down here and there. In m, `down` from the road. The
 * proportions are those of real ones (an arch about as wide as the bridge is high, half as high as
 * it's wide where there's room, piers an eighth to a fifth of the arch); the rest are feel values.
 */
const BUILD = {
  /** The outer faces: this far from the middle at the top, and `batter` more per m down. */
  half: DECK_HALF + 0.5,
  batter: 0.025,
  /** Stone over an arch's top, its ring included. */
  crown: 1.05,
  /** An arch's width: `perDepth` × the deepest ground, within `arch`; its height at most half that, at least `flattest` ×. */
  arch: [8, 15] as const,
  perDepth: 1.05,
  flattest: 0.3,
  /** Pier thickness: `pier[0]`, and `pier[1]` more per m of depth. */
  pier: [1.3, 0.055] as const,
  /** Arches only where the ground lies this much (m) under the lowest their tops could be. */
  headroom: 1.3,
  /** Stones on the faces: rows this high, about this long. */
  row: 0.55,
  stone: 1.15,
  /** The ring round an arch: how deep, how far it stands out, about how long a stone is. */
  ring: 0.6,
  ringOut: 0.09,
  ringStone: 0.8,
  /** The low walls: how high, how thick, a stone's length; the coping on them: how high, how far it stands out. */
  wall: 0.85,
  wallThick: 0.5,
  wallStone: 1.25,
  coping: 0.2,
  copingOut: 0.07,
  /** The walls have fallen where noise at `fallScale` m passes 1 − `fallen`. */
  fallen: 0.24,
  fallScale: 7,
  /** The band under the road, and the corbels carrying it: how far apart. */
  band: [0.12, 0.42] as const,
  bandOut: 0.16,
  corbelEvery: 1.35,
  /** It goes this far (m) into the ground, and its ends this far on past where the road leaves it. */
  footing: 1.2,
  ends: 6.5,
};

const COLOURS = {
  stones: ['#b3a995', '#a89d88', '#bdb4a1', '#a1967f', '#aea28d'].map((c) => new THREE.Color(c)),
  ring: ['#cbc1ad', '#bfb49e'].map((c) => new THREE.Color(c)),
  coping: ['#cfc6b3', '#c3b9a5'].map((c) => new THREE.Color(c)),
  under: new THREE.Color('#978c7a'),
  moss: new THREE.Color('#7f8a56'),
  stain: new THREE.Color('#857b6a'),
  deck: new THREE.Color('#706b62'),
};

/** Triangles being put together: corners (xyz) and their colours (rgb), three corners each. */
export interface Triangles {
  positions: number[];
  colours: number[];
}

/** What a bridge is made of. */
export interface BridgeParts {
  /** Its stonework that things can hit. */
  stone: Triangles;
  /** Its ornament, too small to hit. */
  trim: Triangles;
  /** The deck's surface, as an indexed mesh: ground to drive on. */
  deck: { vertices: Float32Array; indices: Uint32Array };
  /** Where it stands in the way of a car on the ground beneath: spots (x, z), each `radius` m round. */
  solid: { x: number; z: number; radius: number }[];
}

/** The room (m) a car needs to drive under. */
const CAR_ROOM = 2.6;

type Point = readonly [along: number, down: number];

/**
 * Builds a road's bridge. Worked out along the road: `along` in m from the bridge's first point,
 * `down` from the road's height there, `out` to the side (+ to the right of the way it runs), so
 * the arches follow the road's slope and bends.
 * @param ground the ground's height, the hollow under the bridge with it
 */
export function buildBridge(road: Road, bridge: Bridge, ground: (x: number, z: number) => number, seed: number): BridgeParts {
  const B = BUILD;
  const L = road.line;
  const step = ROAD.spacing;
  const length = (bridge.to - bridge.from) * step;
  const own = seed + 480 + bridge.from * 7 + road.index * 131;
  const stone: Triangles = { positions: [], colours: [] };
  const trim: Triangles = { positions: [], colours: [] };

  const at = new THREE.Vector3();
  /** The world point at (along, down, out). */
  const place = (along: number, down: number, out: number, to = new THREE.Vector3()): THREE.Vector3 => {
    const u = THREE.MathUtils.clamp(bridge.from + along / step, 0, L.count - 1.001);
    const i = Math.floor(u);
    const t = u - i;
    const mix = (a: Float64Array) => a[i] + (a[i + 1] - a[i]) * t;
    const [dx, dz] = [mix(L.dx), mix(L.dz)];
    const k = out / Math.hypot(dx, dz);
    return to.set(mix(L.x) - dz * k, mix(L.y) - down, mix(L.z) + dx * k);
  };
  /** How far down the ground lies at (along, out). */
  const groundDown = (along: number, out: number): number => {
    place(along, 0, out, at);
    return at.y - ground(at.x, at.z);
  };

  const colour = new THREE.Color();
  const triangle = (to: Triangles, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, tint: THREE.Color) => {
    to.positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (let k = 0; k < 3; k++) to.colours.push(tint.r, tint.g, tint.b);
  };
  /** A flat piece, its corners in order round it, facing away from `inside`. */
  const face = (to: Triangles, corners: THREE.Vector3[], tint: THREE.Color, inside: THREE.Vector3) => {
    _e1.subVectors(corners[1], corners[0]);
    _e2.subVectors(corners[2], corners[0]);
    if (_e1.cross(_e2).dot(_e2.subVectors(corners[0], inside)) < 0) corners.reverse();
    for (let k = 1; k < corners.length - 1; k++) triangle(to, corners[0], corners[k], corners[k + 1], tint);
  };
  /** A box over along a0..a1, down d0..d1, out o0..o1 (its ends' faces only where asked). */
  const box = (to: Triangles, [a0, a1]: Point, [d0, d1]: Point, [o0, o1]: Point, tint: THREE.Color, ends = true) => {
    const p = (a: number, d: number, o: number) => place(a, d, o);
    const inside = p((a0 + a1) / 2, (d0 + d1) / 2, (o0 + o1) / 2);
    face(to, [p(a0, d1, o1), p(a1, d1, o1), p(a1, d0, o1), p(a0, d0, o1)], tint, inside);
    face(to, [p(a0, d1, o0), p(a1, d1, o0), p(a1, d0, o0), p(a0, d0, o0)], tint, inside);
    face(to, [p(a0, d0, o0), p(a1, d0, o0), p(a1, d0, o1), p(a0, d0, o1)], tint, inside);
    face(to, [p(a0, d1, o0), p(a0, d1, o1), p(a1, d1, o1), p(a1, d1, o0)], tint, inside);
    if (!ends) return;
    face(to, [p(a0, d0, o0), p(a0, d0, o1), p(a0, d1, o1), p(a0, d1, o0)], tint, inside);
    face(to, [p(a1, d0, o0), p(a1, d1, o0), p(a1, d1, o1), p(a1, d0, o1)], tint, inside);
  };
  const pick = (list: readonly THREE.Color[], a: number, b: number, salt: number) => {
    const c = list[Math.floor(hash2(a, b, own + salt) * list.length)];
    return colour.copy(c).multiplyScalar(0.95 + 0.1 * hash2(a, b, own + salt + 1));
  };
  /** A face stone's colour: mossy toward the ground (`up` m over it), dark where rain runs off the road. */
  const stoneColour = (row: number, column: number, down: number, up: number, salt: number) => {
    pick(COLOURS.stones, row, column, salt);
    const r = hash2(row, column, own + salt + 2);
    if (r < 0.75 * (1 - THREE.MathUtils.smoothstep(up, 0.2, 3))) colour.lerp(COLOURS.moss, 0.3 + 0.4 * r);
    else if (down < 2.2 && r > 0.75) colour.lerp(COLOURS.stain, 0.5);
    return colour;
  };
  const halfAt = (down: number) => B.half + B.batter * down;

  // --- Where the arches go: over the ground deep enough for them, as many alike as fit.
  const sides = [-B.half, 0, B.half] as const;
  const shallowest = (along: number) => Math.min(...sides.map((o) => groundDown(along, o)));
  let first = Infinity;
  let last = -Infinity;
  let deepest = 0;
  for (let a = 1; a <= length - 1; a += 1) {
    const down = shallowest(a);
    if (down > B.crown + B.headroom) {
      first = Math.min(first, a);
      last = a;
    }
    deepest = Math.max(deepest, groundDown(a, 0));
  }
  const pier = B.pier[0] + B.pier[1] * deepest;
  const target = THREE.MathUtils.clamp(B.perDepth * deepest, B.arch[0], B.arch[1]);
  const room = Math.max(0, last - first);
  const count = room < B.arch[0] / 2 ? 0 : Math.max(1, Math.round((room + pier) / (target + pier)));
  const span = count > 0 ? (room - (count - 1) * pier) / count : 0;
  const rise = Math.min(span / 2, Math.max(span * B.flattest, deepest - B.crown - B.headroom));
  /** How far down the arches spring from their piers. */
  const spring = B.crown + rise;
  const arches = Array.from({ length: count }, (_, i) => first + i * (span + pier));

  // --- The arches' curve, as points from side to side.
  const segments = Math.max(8, 2 * Math.round(span / 1.6));
  const curve = (from: number, more = 0): Point[] =>
    Array.from({ length: segments + 1 }, (_, i) => {
      const angle = (Math.PI * i) / segments;
      return [from + span / 2 - (span / 2 + more) * Math.cos(angle), spring - (rise + more) * Math.sin(angle)] as const;
    });

  // --- The outer faces down to the arches (or into the ground at either end), stone by stone.
  const start = -B.ends;
  const end = length + B.ends;
  /** The faces' lower edge, as points along; between two of them it runs straight. */
  const edge: Point[] = [];
  const solidTo = (from: number, to: number) => {
    const n = Math.max(1, Math.ceil((to - from) / 1.1));
    for (let i = 0; i <= n; i++) edge.push([from + ((to - from) * i) / n, NaN]);
  };
  if (count === 0) solidTo(start, end);
  else {
    solidTo(start, arches[0]);
    arches.forEach((from, i) => {
      edge.push(...curve(from));
      if (i === count - 1) solidTo(from + span, end);
    });
  }
  for (const side of [-1, 1] as const) {
    for (let e = 0; e < edge.length - 1; e++) {
      const [a0, a1] = [edge[e][0], edge[e + 1][0]];
      if (a1 - a0 < 1e-6) continue;
      const foot = (a: number) => Math.max(0.6, groundDown(a, side * B.half) + B.footing);
      const [g0, g1] = [foot(a0), foot(a1)];
      const b0 = Number.isNaN(edge[e][1]) ? g0 : edge[e][1];
      const b1 = Number.isNaN(edge[e + 1][1]) ? g1 : edge[e + 1][1];
      for (let row = 0; row * B.row < Math.max(b0, b1); row++) {
        const [d0, d1] = [row * B.row, (row + 1) * B.row];
        const shape = below([[a0, d0], [a1, d0], [a1, d1], [a0, d1]], [a0, b0], [a1, b1]);
        if (shape.length < 3) continue;
        const mid = (a0 + a1) / 2;
        const column = Math.floor(mid / B.stone + 0.5 * (row % 2) + 0.4 * hash2(row, 7, own));
        const corners = shape.map(([a, d]) => place(a, d, side * halfAt(d)));
        face(stone, corners, stoneColour(row, column, d0, (g0 + g1) / 2 - B.footing - d1, side * 11), place(mid, d0, 0));
      }
    }
  }

  // --- Under the arches, and the rings of wedge stones round their edges.
  arches.forEach((from, i) => {
    const inner = curve(from);
    const outs = [-1, -0.33, 0.33, 1];
    for (let k = 0; k < segments; k++) {
      const [p, q] = [inner[k], inner[k + 1]];
      for (let o = 0; o < outs.length - 1; o++) {
        const edgeOut = (d: number, u: number) => u * (halfAt(d) + (Math.abs(u) === 1 ? B.ringOut : 0));
        colour.copy(COLOURS.under).multiplyScalar(0.92 + 0.16 * hash2(k, o + i * 5, own + 31));
        face(stone, [place(p[0], p[1], edgeOut(p[1], outs[o])), place(p[0], p[1], edgeOut(p[1], outs[o + 1])), place(q[0], q[1], edgeOut(q[1], outs[o + 1])), place(q[0], q[1], edgeOut(q[1], outs[o]))], colour, place(from + span / 2 + 3 * (p[0] - from - span / 2), spring - 3 * (spring - p[1]) - 1, 0));
      }
    }
    // An odd number, so there's one at the top: the keystone, larger than the rest.
    const wedges = 2 * Math.floor(((Math.PI * (span / 2 + rise)) / 2 / B.ringStone) / 2) + 1;
    const spot = (n: number, more: number): Point => {
      const angle = (Math.PI * n) / wedges;
      return [from + span / 2 - (span / 2 + more) * Math.cos(angle), spring - (rise + more) * Math.sin(angle)];
    };
    for (let n = 0; n < wedges; n++) {
      const key = n === (wedges - 1) / 2;
      const deep = key ? B.ring + 0.25 : B.ring * (n % 2 ? 1 : 0.88);
      const stand = B.ringOut + (key ? 0.08 : 0);
      const [p, q, r, s] = [spot(n, 0), spot(n + 1, 0), spot(n + 1, deep), spot(n, deep)];
      pick(COLOURS.ring, n, i, 41);
      for (const side of [-1, 1] as const) {
        const front = ([a, d]: Point) => place(a, d, side * (halfAt(d) + stand));
        const back = ([a, d]: Point) => place(a, d, side * (halfAt(d) - 0.02));
        const middle = (k: 0 | 1) => (p[k] + q[k] + r[k] + s[k]) / 4;
        const inside = place(middle(0), middle(1), side * (halfAt(middle(1)) - 0.01));
        face(trim, [front(p), front(q), front(r), front(s)], colour, inside);
        for (const [a, b] of [[r, s], [s, p], [q, r], ...(key ? [[p, q]] : [])]) face(trim, [front(a), back(a), back(b), front(b)], colour, inside);
      }
    }
  });

  // --- The piers from where the arches spring, and the abutments' faces toward the hollow.
  const solid: BridgeParts['solid'] = [];
  const pierFace = (along: number, toward: -1 | 1, top: number, foot: number, taper: number, salt: number) => {
    const rows = Math.ceil((foot - top) / B.row);
    for (let row = 0; row < rows; row++) {
      const d0 = top + row * B.row;
      const d1 = Math.min(foot, d0 + B.row);
      const n = 7;
      for (let c = 0; c < n; c++) {
        const [u0, u1] = [(2 * c) / n - 1, (2 * (c + 1)) / n - 1];
        const p = (d: number, u: number) => place(along + toward * taper * (d - top), d, u * halfAt(d));
        const corners = [p(d1, u0), p(d1, u1), p(d0, u1), p(d0, u0)];
        const up = groundDown(along, ((u0 + u1) / 2) * B.half) - d1;
        face(stone, corners, stoneColour(row + 50, c + (row % 2) * 13, d0, up, salt), place(along - toward, d0, 0));
      }
    }
  };
  for (let i = 0; i <= count && count > 0; i++) {
    // Between two arches a pier; at either end the abutment's face.
    const left = i === 0 ? null : arches[i - 1] + span;
    const right = i === count ? null : arches[i];
    const middle = left === null ? right! : right === null ? left : (left + right) / 2;
    const foot = Math.max(...[-1, 0, 1].map((u) => groundDown(middle, u * B.half))) + B.footing;
    if (foot <= spring) continue;
    const taper = B.batter * 1.4;
    if (left !== null) pierFace(left, -1, spring, foot, taper, 60 + i);
    if (right !== null) pierFace(right, 1, spring, foot, taper, 80 + i);
    if (left === null || right === null) continue;
    for (const side of [-1, 1] as const) {
      const rows = Math.ceil((foot - spring) / B.row);
      for (let row = 0; row < rows; row++) {
        const d0 = spring + row * B.row;
        const d1 = Math.min(foot, d0 + B.row);
        for (let c = 0; c < 2; c++) {
          const seam = row % 2 ? 0.62 : 0.38;
          const share = (u: number) => (u === 0 ? 0 : u === 1 ? seam : 1);
          const p = (d: number, u: number) => {
            const wide = taper * (d - spring);
            return place(left - wide + (right - left + 2 * wide) * share(u), d, side * halfAt(d));
          };
          const corners = [p(d0, c), p(d0, c + 1), p(d1, c + 1), p(d1, c)];
          face(stone, corners, stoneColour(row + 90, c + i * 5, d0, foot - B.footing - d1, side * 17), place(middle, d0, 0));
        }
      }
    }
    // A band where the arches spring, and a broader foot at the ground.
    const out = halfAt(spring) + 0.13;
    pick(COLOURS.ring, i, 3, 95);
    if (foot - B.footing > spring + 0.6) box(trim, [left - 0.13, right + 0.13], [spring - 0.02, spring + 0.3], [-out, out], colour);
    // Not where the ground slopes much across it: the foot would stand bare on the low side.
    const top = Math.min(...[-1, 0, 1].map((u) => groundDown(middle, u * B.half))) - 0.5;
    if (top > spring + 1 && foot - B.footing - top < 1.6) {
      const wide = taper * (top - spring) + 0.28;
      pick(COLOURS.stones, i, 9, 97);
      colour.lerp(COLOURS.moss, 0.35);
      box(stone, [left - wide, right + wide], [top, foot], [-halfAt(top) - 0.28, halfAt(top) + 0.28], colour);
    }
  }

  // --- The band under the road's edge, on its corbels.
  const pieces = Math.round((end - start) / 2.4);
  for (let i = 0; i < pieces; i++) {
    const [a0, a1] = [start + ((end - start) * i) / pieces, start + ((end - start) * (i + 1)) / pieces];
    for (const side of [-1, 1]) {
      const [o0, o1] = [side * (B.half - 0.1), side * (B.half + B.bandOut)];
      box(trim, [a0, a1], B.band, [Math.min(o0, o1), Math.max(o0, o1)], pick(COLOURS.coping, i, side, 101), i === 0 || i === pieces - 1);
    }
  }
  for (let a = B.corbelEvery / 2; a < length; a += B.corbelEvery) {
    for (const side of [-1, 1]) {
      const [o0, o1] = [side * (B.half - 0.1), side * (B.half + B.bandOut - 0.03)];
      box(trim, [a - 0.17, a + 0.17], [B.band[1], B.band[1] + 0.3], [Math.min(o0, o1), Math.max(o0, o1)], pick(COLOURS.stones, Math.round(a * 10), side, 103));
    }
  }

  // --- The low walls, stone by stone, fallen here and there; a post at each corner of the bridge.
  const post = 0.95;
  const [w0, w1] = [start + post, end - post];
  const n = Math.round((w1 - w0) / B.wallStone);
  for (const side of [-1, 1] as const) {
    const [o0, o1] = side > 0 ? [DECK_HALF, B.half] : [-B.half, -DECK_HALF];
    /** How much of the wall stands (0..1) at its i'th stone. */
    const standing = (i: number) => {
      const x = ((i + 0.5) * B.wallStone) / B.fallScale;
      const k = Math.floor(x);
      const wave = THREE.MathUtils.lerp(hash2(k, side, own + 107), hash2(k + 1, side, own + 107), THREE.MathUtils.smoothstep(x - k, 0, 1));
      return THREE.MathUtils.smoothstep(1 - B.fallen + 0.04 * (hash2(i, side, own + 108) - 0.5) - wave, -0.05, 0.05);
    };
    for (let i = 0; i < n; i++) {
      const [a0, a1] = [w0 + ((w1 - w0) * i) / n, w0 + ((w1 - w0) * (i + 1)) / n];
      const whole = standing(i);
      // Broken ones stand unevenly, down to the first course or nothing.
      const high = whole > 0.95 ? B.wall : B.wall * (0.12 + 0.75 * whole * hash2(i, side, own + 109));
      box(stone, [a0, a1], [-high, B.band[0]], [o0, o1], stoneColour(i + 200, side, 3, 9, 111));
      if (whole > 0.95) {
        const lift = 0.02 * hash2(i, side, own + 113);
        box(stone, [a0 + 0.02, a1 - 0.02], [-B.wall - B.coping - lift, -B.wall], [o0 - B.copingOut, o1 + B.copingOut], pick(COLOURS.coping, i, side, 115));
      } else if (hash2(i, side, own + 117) < 0.7) {
        // What fell lies below.
        const a = a0 + 2 * hash2(i, side, own + 118) - 1;
        const out = side * (B.half + 0.9 + 3 * hash2(i, side, own + 119));
        const size = 0.25 + 0.2 * hash2(i, side, own + 120);
        const down = groundDown(a, out);
        if (down > 1) rubble(stone, place(a, down + 0.1, out), size, pick(COLOURS.stones, i, side, 121), hash2(i, side, own + 122) * 3);
      }
    }
    for (const a of [start + post / 2, end - post / 2]) {
      const o = side * (DECK_HALF + 0.42);
      const r = post / 2;
      const tall = 1.45;
      box(stone, [a - r, a + r], [-tall, 1.6], [o - r, o + r], pick(COLOURS.stones, Math.round(a), side, 125));
      box(stone, [a - r - 0.1, a + r + 0.1], [-tall - 0.18, -tall], [o - r - 0.1, o + r + 0.1], pick(COLOURS.coping, Math.round(a), side, 127));
      const tip = place(a, -tall - 0.55, o);
      const cap = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => place(a + u * r, -tall - 0.18, o + v * r));
      for (let k = 0; k < 4; k++) face(trim, [cap[k], cap[(k + 1) % 4], tip], colour, place(a, -tall - 0.2, o));
    }
  }

  // --- The deck: level across, the road's own ups and downs along it, going on over the ground at its ends.
  const across = [-DECK_HALF - 0.1, -2, 0, 2, DECK_HALF + 0.1];
  const rows = bridge.to - bridge.from + 1 + 2 * DECK_ENDS;
  const vertices = new Float32Array(rows * across.length * 3);
  const indices: number[] = [];
  const surface = new THREE.Vector3();
  for (let i = 0; i < rows; i++) {
    across.forEach((o, c) => {
      place((i - DECK_ENDS) * step, 0, o, surface);
      const lift = i === 0 || i === rows - 1 ? -0.08 : 0;
      surface.y = road.level(surface.x, surface.z) + lift;
      surface.toArray(vertices, (i * across.length + c) * 3);
      if (i === 0 || c === 0) return;
      const d = i * across.length + c;
      const [a, b] = [d - across.length - 1, d - across.length];
      indices.push(a, b, d - 1, b, d, d - 1);
    });
  }
  const corner = (k: number) => new THREE.Vector3().fromArray(vertices, k * 3);
  for (let k = 0; k < indices.length; k += 3) triangle(trim, corner(indices[k]), corner(indices[k + 1]), corner(indices[k + 2]), COLOURS.deck);

  // --- What's in a car's way on the ground beneath: all of it but the arches with room under them.
  for (let a = start; a <= end; a += 1.5) {
    const arch = arches.find((from) => a > from + 1 && a < from + span - 1);
    if (arch !== undefined) {
      const t = (a - arch - span / 2) / (span / 2);
      if (groundDown(a, 0) - (spring - rise * Math.sqrt(1 - t * t)) > CAR_ROOM) continue;
    }
    for (const o of [-3, 0, 3]) {
      place(a, 0, o, at);
      solid.push({ x: at.x, z: at.z, radius: 1.7 });
    }
  }
  return { stone, trim, deck: { vertices, indices: new Uint32Array(indices) }, solid };
}

/** The part of `shape` that lies above (less far down than) the line from p to q. */
function below(shape: Point[], p: Point, q: Point): Point[] {
  const over = ([a, d]: Point) => p[1] + ((q[1] - p[1]) * (a - p[0])) / (q[0] - p[0]) - d;
  const out: Point[] = [];
  shape.forEach((from, i) => {
    const to = shape[(i + 1) % shape.length];
    const [a, b] = [over(from), over(to)];
    if (a >= 0) out.push(from);
    if (a > 0 !== b > 0 && a !== 0 && b !== 0) {
      const t = a / (a - b);
      out.push([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]);
    }
  });
  return out;
}

const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _stone = new THREE.BoxGeometry(2, 1.4, 1.6).toNonIndexed().getAttribute('position');
const _turn = new THREE.Euler();
const _v = new THREE.Vector3();

/** A fallen stone lying at `at`, `size` m to its sides, turned by `turn`. */
function rubble(to: Triangles, at: THREE.Vector3, size: number, tint: THREE.Color, turn: number): void {
  _turn.set(0.35 * Math.sin(turn * 5), turn, 0.35 * Math.cos(turn * 3));
  for (let k = 0; k < _stone.count; k++) {
    _v.fromBufferAttribute(_stone, k).multiplyScalar(size).applyEuler(_turn).add(at);
    to.positions.push(_v.x, _v.y + size * 0.5, _v.z);
    to.colours.push(tint.r, tint.g, tint.b);
  }
}
