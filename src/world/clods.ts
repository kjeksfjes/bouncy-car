import * as THREE from 'three';
import { GROUND } from './biome';
import type { BedGround } from './imprints';
import { mulberry32 } from './noise';

/** Clods of earth (chips of stone, from rock) thrown out when a boulder tears loose. Feel values. */
const CLODS = {
  /** Clods of each kind kept lying about; past this, the oldest is picked up and thrown again. */
  capacity: 2000,
  /** Per boulder: `count` plus `countPerRadius` × its radius (m). */
  count: 10,
  countPerRadius: 18,
  /** Size (m across): `minSize` plus up to `extra` (+ `extraPerRadius` × radius), small ones far more common. */
  minSize: 0.06,
  extra: 0.12,
  extraPerRadius: 0.06,
  /** Thrown out from the bed's edge (m/s): carried along with the boulder, outward, and up. */
  carry: 0.4,
  outward: [1.2, 3.5] as const,
  up: [1.5, 4] as const,
  /** How far a resting clod sinks into the ground (× its size). */
  sink: 0.3,
  /** Share of clods that are torn turf (grass on top) where the boulder lay in grass. */
  turf: 0.6,
};

/**
 * Sods: flat slabs of turf, grass on top and soil under it, torn out of the ground by the car.
 * Thrown along with `carry` of the car's velocity, `spread` m/s to the sides and `up` m/s up,
 * tumbling at up to `spin` rad/s; `flipped` of them land grass down.
 */
const SODS = {
  carry: 0.4,
  spread: 1.5,
  up: [1.5, 3.5] as const,
  spin: 7,
  flipped: 0.35,
  /** Half the slab's thickness, × its size (see sodGeometry). */
  half: 0.11,
};

const GRAVITY = 9.81;
const SOIL = new THREE.Color('#5e4330');
const SOIL_DARK = new THREE.Color('#4a3424');
/** Grass faces are white in the geometry: each turf clod or sod's grass takes the colour of the ground it was torn from (see Clods.throw). */
const GRASS_FACE = new THREE.Color(1, 1, 1);
/** Stone chips: a little darker than the bare rock they come out of (fresh faces, not weathered). */
const CHIP = GROUND.stone.clone().multiplyScalar(0.8);
const CHIP_DARK = GROUND.stoneDark.clone().multiplyScalar(0.75);

type Kind = 'soil' | 'turf' | 'chip' | 'sod';

interface Flying {
  index: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  size: number;
  spin: THREE.Vector3;
  rotation: THREE.Quaternion;
  kind: Kind;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _yaw = new THREE.Quaternion();
const _flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
const _colour = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Clods of earth a boulder throws out as it tears loose (chips of stone from rock): they fly (no
 * physics bodies, only gravity) and stay where they land for good. One instanced draw per kind.
 */
export class Clods {
  private readonly meshes: Record<Kind, THREE.InstancedMesh>;
  /** Turf clods' and sods' grass, drawn apart from the soil under it so it can take the ground's colour (one each, moving with it). */
  private readonly tops: Partial<Record<Kind, THREE.InstancedMesh>>;
  private readonly flying: Flying[] = [];
  /** Next slot to fill in each mesh (a ring: the oldest goes first). */
  private readonly next: Record<Kind, number> = { soil: 0, turf: 0, chip: 0, sod: 0 };

  /**
   * @param ground the drawn ground's height at (x, z), hollows included
   * @param colour the ground's colour at (x, z), into `out`: the grass a turf clod or sod is torn from
   */
  constructor(
    scene: THREE.Scene,
    private readonly ground: (x: number, z: number) => number,
    private readonly colour: (x: number, z: number, out: THREE.Color) => THREE.Color,
  ) {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 });
    const turf = splitGrass(clodGeometry('turf'));
    const sod = splitGrass(sodGeometry());
    this.meshes = {
      soil: makeMesh(splitGrass(clodGeometry('soil')).soil, material),
      turf: makeMesh(turf.soil, material),
      chip: makeMesh(splitGrass(clodGeometry('chip')).soil, material),
      sod: makeMesh(sod.soil, material),
    };
    // The grass takes each one's own colour (its instance colour).
    this.tops = { turf: makeMesh(turf.grass, material, true), sod: makeMesh(sod.grass, material, true) };
    scene.add(...Object.values(this.meshes), ...Object.values(this.tops));
  }

  /**
   * Throws out clods from round a boulder's bed at `at` (the bed's middle on the ground),
   * `radius` m, the boulder moving off at `velocity`: turf among them if it lay in grass, stone
   * chips instead if it lay in rock. Sand holds no clods: it only puffs (see Juice.uproot).
   */
  burst(at: THREE.Vector3, velocity: THREE.Vector3, radius: number, ground: BedGround): void {
    if (ground === 'sand') return;
    const C = CLODS;
    const count = Math.round(C.count + C.countPerRadius * radius);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const out = radius * (0.6 + 0.4 * Math.random());
      const position = new THREE.Vector3(at.x + Math.cos(a) * out, at.y + 0.1, at.z + Math.sin(a) * out);
      const speed = C.outward[0] + Math.random() * (C.outward[1] - C.outward[0]);
      const v = new THREE.Vector3(Math.cos(a) * speed, C.up[0] + Math.random() * (C.up[1] - C.up[0]), Math.sin(a) * speed).addScaledVector(velocity, C.carry);
      const r = Math.random();
      const size = C.minSize + r * r * (C.extra + C.extraPerRadius * radius);
      const kind: Kind = ground === 'rock' ? 'chip' : ground === 'grass' && Math.random() < C.turf ? 'turf' : 'soil';
      this.throw(kind, position, v, size, 4 + Math.random() * 10);
    }
  }

  /**
   * Tears `count` sods out of the ground at `at`, each about `size` m across (exactly, unless
   * `vary`), thrown on with the car's `velocity`.
   */
  sods(at: THREE.Vector3, velocity: THREE.Vector3, count: number, size: number, vary = true): void {
    const S = SODS;
    for (let i = 0; i < count; i++) {
      const position = new THREE.Vector3(at.x + (Math.random() - 0.5) * size, at.y + 0.1, at.z + (Math.random() - 0.5) * size);
      const v = new THREE.Vector3((Math.random() - 0.5) * 2 * S.spread, S.up[0] + Math.random() * (S.up[1] - S.up[0]), (Math.random() - 0.5) * 2 * S.spread);
      v.addScaledVector(velocity, S.carry);
      this.throw('sod', position, v, vary ? size * (0.7 + 0.6 * Math.random()) : size, 2 + Math.random() * (S.spin - 2));
    }
  }

  private throw(kind: Kind, position: THREE.Vector3, velocity: THREE.Vector3, size: number, spinRate: number): void {
    const index = this.next[kind];
    this.next[kind] = (index + 1) % CLODS.capacity;
    const mesh = this.meshes[kind];
    const top = this.tops[kind];
    mesh.count = Math.max(mesh.count, index + 1);
    if (top) top.count = mesh.count;
    // A slot taken over from a clod still in flight: that one just stops being drawn.
    const taken = this.flying.findIndex((f) => f.kind === kind && f.index === index);
    if (taken >= 0) this.flying.splice(taken, 1);
    const spin = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(spinRate);
    const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 6.3, Math.random() * 6.3, Math.random() * 6.3));
    this.pose(kind, index, _m.compose(position, rotation, _s.setScalar(size)));
    // Grass as it grew where it was torn out.
    if (top) {
      top.setColorAt(index, this.colour(position.x, position.z, _colour));
      top.instanceColor!.needsUpdate = true;
    }
    this.flying.push({ index, position, velocity, size, spin, rotation, kind });
  }

  update(dt: number): void {
    if (this.flying.length === 0) return;
    let n = 0;
    for (const f of this.flying) {
      f.velocity.y -= GRAVITY * dt;
      f.position.addScaledVector(f.velocity, dt);
      const ground = this.ground(f.position.x, f.position.z);
      const rest = f.size * (f.kind === 'sod' ? SODS.half : 0.5 - CLODS.sink);
      const landed = f.velocity.y < 0 && f.position.y <= ground + rest;
      if (landed) {
        f.position.y = ground + rest;
      } else {
        const angle = f.spin.length() * dt;
        f.rotation.premultiply(_q.setFromAxisAngle(_axis.copy(f.spin).normalize(), angle));
      }
      // Turf comes to rest grass up, turned any way round.
      if (landed && f.kind === 'turf') f.rotation.setFromAxisAngle(_axis.set(0, 1, 0), Math.random() * Math.PI * 2);
      // A sod falls flat on the slope, grass up or (less often) grass down.
      if (landed && f.kind === 'sod') {
        const e = f.size * 0.5;
        const { x, z } = f.position;
        _normal.set(this.ground(x - e, z) - this.ground(x + e, z), 2 * e, this.ground(x, z - e) - this.ground(x, z + e)).normalize();
        f.rotation.setFromUnitVectors(UP, _normal).multiply(_yaw.setFromAxisAngle(UP, Math.random() * Math.PI * 2));
        if (Math.random() < SODS.flipped) f.rotation.multiply(_flip);
      }
      this.pose(f.kind, f.index, _m.compose(f.position, f.rotation, _s.setScalar(f.size)));
      if (!landed) this.flying[n++] = f;
    }
    this.flying.length = n;
  }

  /** Places clod `index` of `kind` (its soil, and its grass if it has any) by `matrix`. */
  private pose(kind: Kind, index: number, matrix: THREE.Matrix4): void {
    for (const mesh of [this.meshes[kind], this.tops[kind]]) {
      if (!mesh) continue;
      mesh.setMatrixAt(index, matrix);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

/** A clod's faces parted into its soil (or stone) and its grass (marked by its `grass` attribute), each without the mark. */
function splitGrass(g: THREE.BufferGeometry): { soil: THREE.BufferGeometry; grass: THREE.BufferGeometry } {
  const grass = g.getAttribute('grass');
  const part = (keep: boolean) => {
    const out: Record<'position' | 'normal' | 'color', number[]> = { position: [], normal: [], color: [] };
    for (let v = 0; v < grass.count; v++) {
      if (grass.getX(v) > 0.5 !== keep) continue;
      for (const name of ['position', 'normal', 'color'] as const) {
        const a = g.getAttribute(name);
        out[name].push(a.getX(v), a.getY(v), a.getZ(v));
      }
    }
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color'] as const) geometry.setAttribute(name, new THREE.Float32BufferAttribute(out[name], 3));
    return geometry;
  };
  const parts = { soil: part(false), grass: part(true) };
  g.dispose();
  return parts;
}

/** @param tinted each one takes its own colour (see Clods.throw) */
function makeMesh(geometry: THREE.BufferGeometry, material: THREE.Material, tinted = false): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, CLODS.capacity);
  mesh.count = 0;
  // Made up front: added once the mesh has been drawn, it came out black.
  if (tinted) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CLODS.capacity * 3).fill(1), 3);
  // Clods lie scattered all along the descent: one bounding sphere can't cover them usefully.
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return mesh;
}

/** A sod's top, × its size squared: the slab is 1 long and 0.75 wide (its jittered edges average out). */
export const SOD_AREA = 0.75;

/** A slab of turf 1 long, 0.75 wide and 0.22 thick: grass on top, soil on its torn sides and under it, its edges uneven. */
function sodGeometry(): THREE.BufferGeometry {
  const random = mulberry32(731);
  const indexed = new THREE.BoxGeometry(1, 0.22, 0.75, 2, 1, 2);
  const pos = indexed.getAttribute('position') as THREE.BufferAttribute;
  // Jitter by position, so the corners shared between faces move together and the slab stays closed.
  const moved = new Map<string, [number, number]>();
  for (let v = 0; v < pos.count; v++) {
    const key = `${pos.getX(v).toFixed(3)},${pos.getY(v).toFixed(3)},${pos.getZ(v).toFixed(3)}`;
    let k = moved.get(key);
    if (k === undefined) moved.set(key, (k = [0.75 + random() * 0.45, 0.8 + random() * 0.4]));
    pos.setXYZ(v, pos.getX(v) * k[0], pos.getY(v) * k[1], pos.getZ(v) * k[0]);
  }
  const g = indexed.toNonIndexed();
  indexed.dispose();
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  const n = g.getAttribute('normal');
  const colours = new Float32Array(n.count * 3);
  const grass = new Float32Array(n.count);
  const c = new THREE.Color();
  for (let f = 0; f < n.count; f += 3) {
    const up = (n.getY(f) + n.getY(f + 1) + n.getY(f + 2)) / 3;
    c.copy(up > 0.5 ? GRASS_FACE : random() < 0.5 ? SOIL : SOIL_DARK);
    for (let k = 0; k < 3; k++) {
      c.toArray(colours, (f + k) * 3);
      grass[f + k] = up > 0.5 ? 1 : 0;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  g.setAttribute('grass', new THREE.BufferAttribute(grass, 1));
  return g;
}

/** A lumpy clod about 1 across: soil all over, a sod with grass on top, or an angular chip of stone. */
function clodGeometry(kind: Kind): THREE.BufferGeometry {
  const turf = kind === 'turf';
  const chip = kind === 'chip';
  const random = mulberry32(turf ? 517 : chip ? 389 : 263);
  const g = new THREE.IcosahedronGeometry(0.5, 0);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  // Jitter by position, so the corners shared between faces move together and the clod stays closed.
  const moved = new Map<string, number>();
  for (let v = 0; v < pos.count; v++) {
    const key = `${pos.getX(v).toFixed(3)},${pos.getY(v).toFixed(3)},${pos.getZ(v).toFixed(3)}`;
    let k = moved.get(key);
    // Chips jitter more (sharp, uneven faces) and stay flatter, like split-off flakes.
    if (k === undefined) moved.set(key, (k = chip ? 0.6 + random() * 0.8 : 0.75 + random() * 0.5));
    pos.setXYZ(v, pos.getX(v) * k, pos.getY(v) * k * (turf ? 0.6 : chip ? 0.55 : 0.8), pos.getZ(v) * k);
  }
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  const n = g.getAttribute('normal');
  const colours = new Float32Array(n.count * 3);
  const grass = new Float32Array(n.count);
  const c = new THREE.Color();
  for (let f = 0; f < n.count; f += 3) {
    const up = (n.getY(f) + n.getY(f + 1) + n.getY(f + 2)) / 3;
    const green = turf && up > 0.3;
    if (chip) c.copy(random() < 0.5 ? CHIP : CHIP_DARK);
    else c.copy(green ? GRASS_FACE : random() < 0.5 ? SOIL : SOIL_DARK);
    for (let k = 0; k < 3; k++) {
      c.toArray(colours, (f + k) * 3);
      grass[f + k] = green ? 1 : 0;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  g.setAttribute('grass', new THREE.BufferAttribute(grass, 1));
  return g;
}
