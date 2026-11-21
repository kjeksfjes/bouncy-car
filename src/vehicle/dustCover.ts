import * as THREE from 'three';
import type { CarPiece } from './carModel';
import { NOISE_GLSL } from './shaderNoise';
import { each } from './snowCover';

/**
 * Dust from driving in sand settling on a car (0..1 per vertex: 1 is a full film), a fine matte
 * film over the paint rather than a layer on top: it dulls the colour and takes the shine and the
 * reflections away, and the windows go hazy. It stays (after the desert too); only a hard hit
 * shakes some off. Feel values, per particle or puff unless said.
 *
 * Laid on, where dust reaches (as snow does, see SnowCover's exposure):
 * - round each tyre throwing sand: `sprayTyre` per particle within `tyreReach` m (falling off),
 *   more on faces turned toward it: wheel arches, sills, the bumper behind;
 * - the lower body all round: `sprayLow` per particle of all four tyres' (none higher than
 *   `lowTop` m above their contacts);
 * - the plume of fine dust a car raises on firm sand (see Juice's sand plume): `plume` per puff
 *   all over, × (`plumeAll` + the rest on faces turned back): heaviest at the back.
 * It builds ever more slowly toward a `ceiling`, `top` on the upper body rising to `low` on the
 * lower (see `lowTop`). A hit shakes off `hit` per m/s of severity within `hitReach` m (falling
 * off), leaving the spot cleaner. Applied every `every` s.
 */
export const DUST_COVER = {
  sprayTyre: 0.00015,
  tyreReach: 1.8,
  sprayLow: 0.00004,
  lowTop: 1.3,
  plume: 0.0004,
  plumeAll: 0.35,
  ceiling: { top: 0.45, low: 1 },
  coatBack: 0.35,
  hit: 0.06,
  hitReach: 1.2,
  every: 0.1,
};

/**
 * How dust looks on the car (the shader). A veil over the paint, not a coat of paint: at full dust
 * the paint loses `fade` of its colour toward its own grey and is lightened `film` of the way
 * toward the dust's colour (`color`: pale, chalky), so any paint keeps its hue, just paler and
 * flatter. A little uneven (± `mottle` in patches `mottleScale` per metre); as matte as
 * `roughness`, taking `metalLoss` of the metal's shine. Glass goes hazy: `glassFilm` of the way to
 * `glassColor` (a little deeper than the paint's dust: on dark glass it reads as a haze) and as
 * opaque as `haze`, uneven as the paint's.
 */
const LOOK = {
  color: new THREE.Color('#e6d9c3'),
  film: 0.3,
  fade: 0.35,
  mottle: 0.4,
  mottleScale: 3.5,
  roughness: 0.95,
  metalLoss: 0.9,
  glassColor: new THREE.Color('#d9c9b0'),
  /** Lamps: their lenses veiled `lampFilm` of the way to the dust's colour and their light dimmed by `lampDim`, at full dust. */
  lampFilm: 0.5,
  lampDim: 0.45,
  /**
   * Wheels: the tyres veiled `tyreFilm` of the way to the dust's colour (black rubber goes a dusty
   * grey), the steel and hubcaps `rimFilm` lightened, `rimFade` of their colour and `rimShine` of
   * their shine gone; patchy, ± `wheelMottle` in soft patches `wheelMottleScale` per metre (on the
   * part itself, so they turn with it). A tyre is dustiest toward its tread, where the sand is
   * thrown and cakes: × `tyreBand[0]` near the rim rising to × `tyreBand[1]` at the outer edge.
   */
  tyreFilm: 0.3,
  rimFilm: 0.25,
  rimFade: 0.3,
  rimShine: 0.6,
  wheelMottle: 0.3,
  wheelMottleScale: 3,
  tyreBand: [0.4, 1.35] as const,
  /** Glass shows its dust `glassBoost` × as strongly as the paint does at the same level (a film on clear glass shows at once). */
  glassBoost: 1.8,
  /** Glass is less uneven than the paint (± `glassMottle`): more reads as stains. */
  glassMottle: 0.2,
  glassFilm: 0.7,
  haze: 0.85,
};

/**
 * Lamps take the dust of the body at their end: the mean over its vertices within `lampEnd` of the
 * car's length from that end (the lamps aren't panels with dust of their own).
 */
const LAMPS = { lampEnd: 0.15, wheelReach: 0.75 };

/**
 * A car's lamps and wheels, for the dust on them: the lamp materials at its front and back (this
 * car's own) and their glows; each wheel's materials (its own) and where it is (car-local), whose
 * dust is the mean over the body's vertices within `wheelReach` m of it: its arch.
 */
export interface DustyLamps {
  front: THREE.Material[];
  back: THREE.Material[];
  glows: { glow: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; front: boolean }[];
  wheels: { at: THREE.Vector3; materials: THREE.Material[] }[];
}

const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();

/** One car's dust: what's waiting to be laid on at the next step (see DUST_COVER.every). */
interface CarState {
  wait: number;
  /** Sand thrown by each tyre since the last step: where (car-local) and how much. */
  spray: { at: THREE.Vector3; amount: number }[];
  /** Plume puffs raised since the last step. */
  plume: number;
}

/** Dust on the cars (see DUST_COVER): gathers what each car throws and lays it on its pieces' vertices. */
export class DustCover {
  private readonly states = new WeakMap<object, CarState>();

  private state(car: object): CarState {
    let s = this.states.get(car);
    if (!s) this.states.set(car, (s = { wait: 0, spray: [], plume: 0 }));
    return s;
  }

  /** A tyre at `contact` (world) threw `particles` of sand, the car's root being `root`. */
  spray(car: object, root: THREE.Object3D, contact: THREE.Vector3, particles: number): void {
    const s = this.state(car);
    const at = root.worldToLocal(contact.clone());
    const near = s.spray.find((e) => e.at.distanceToSquared(at) < 0.25);
    if (near) near.amount += particles;
    else s.spray.push({ at, amount: particles });
  }

  /** The car raised `puffs` of its dust plume. */
  plume(car: object, puffs: number): void {
    this.state(car).plume += puffs;
  }

  /** A hit at `at` (world), `severity` m/s over the car's toughness: shakes dust off round it. Returns how much came off (summed over vertices). */
  hit(pieces: CarPiece[], root: THREE.Object3D, at: THREE.Vector3, severity: number, lamps?: DustyLamps): number {
    const C = DUST_COVER;
    const local = root.worldToLocal(at.clone());
    let off = 0;
    each(
      pieces,
      (dust, i, p) => {
        const d = p.distanceTo(local);
        if (d >= C.hitReach) return;
        const was = dust.getX(i);
        if (was <= 0) return;
        const now = Math.max(0, was - C.hit * severity * (1 - d / C.hitReach) ** 2);
        off += was - now;
        dust.setX(i, now);
      },
      'aDust',
      true,
    );
    if (off > 0 && lamps) dustLamps(pieces, lamps);
    return off;
  }

  /**
   * Dev: covers the car in dust as driving long in sand would (up to its ceiling: heaviest low, see
   * DUST_COVER, and toward the back, where the plume trails, `coatBack` lighter at the front), or
   * wipes it all off.
   */
  coat(pieces: CarPiece[], full: boolean, lamps?: DustyLamps): void {
    const C = DUST_COVER;
    let bottom = Infinity;
    let front = Infinity;
    let back = -Infinity;
    each(
      pieces,
      (_dust, _i, p) => {
        bottom = Math.min(bottom, p.y);
        // The car looks along −z: its back is the highest z.
        front = Math.min(front, p.z);
        back = Math.max(back, p.z);
      },
      'aDust',
      true,
    );
    each(
      pieces,
      (dust, i, p, _n, open) => {
        const lowness = THREE.MathUtils.clamp(1 - (p.y - bottom) / C.lowTop, 0, 1);
        const rear = back > front ? (p.z - front) / (back - front) : 1;
        const ceiling = C.ceiling.top + (C.ceiling.low - C.ceiling.top) * lowness;
        dust.setX(i, full ? open * ceiling * (1 - C.coatBack * (1 - rear)) : 0);
      },
      'aDust',
      true,
    );
    if (lamps) dustLamps(pieces, lamps);
  }

  /** Lays on the dust gathered since the last step (see DUST_COVER). */
  update(dt: number, car: object, pieces: CarPiece[], root: THREE.Object3D, velocity: THREE.Vector3, lamps?: DustyLamps): void {
    const C = DUST_COVER;
    const s = this.state(car);
    if ((s.wait += dt) < C.every) return;
    s.wait = 0;
    const spray = s.spray;
    const plume = s.plume;
    s.spray = [];
    s.plume = 0;
    if (spray.length === 0 && plume === 0) return;
    // The way the car goes, in its own frame: the plume trails behind it.
    _q.copy(root.quaternion).invert();
    const way = velocity.clone().applyQuaternion(_q);
    if (way.lengthSq() > 1e-6) way.normalize();
    const groundY = spray.length > 0 ? Math.min(...spray.map((e) => e.at.y)) : -Infinity;
    const sprayed = spray.reduce((sum, e) => sum + e.amount, 0);
    each(
      pieces,
      (dust, i, p, n, open) => {
        let add = 0;
        for (const e of spray) {
          const d = p.distanceTo(e.at);
          if (d >= C.tyreReach) continue;
          const facing = n.dot(_d.subVectors(e.at, p).normalize());
          add += C.sprayTyre * e.amount * (1 - d / C.tyreReach) * (0.3 + 0.7 * Math.max(0, facing));
        }
        const lowness = spray.length > 0 ? THREE.MathUtils.clamp(1 - (p.y - groundY) / C.lowTop, 0, 1) : 0;
        add += C.sprayLow * sprayed * lowness;
        add += C.plume * plume * (C.plumeAll + (1 - C.plumeAll) * Math.max(0, -n.dot(way)));
        const was = dust.getX(i);
        const ceiling = C.ceiling.top + (C.ceiling.low - C.ceiling.top) * lowness;
        add *= open * Math.max(0, 1 - was / ceiling);
        if (add > 0) dust.setX(i, Math.min(1, was + add));
      },
      'aDust',
      true,
    );
    if (lamps) dustLamps(pieces, lamps);
  }
}

/** Sets the lamps' dust from the body's at each end (see LAMPS), and dims their glows to match. */
function dustLamps(pieces: CarPiece[], lamps: DustyLamps): void {
  let front = Infinity;
  let back = -Infinity;
  each(
    pieces,
    (_dust, _i, p) => {
      front = Math.min(front, p.z);
      back = Math.max(back, p.z);
    },
    'aDust',
    true,
  );
  const reach = (back - front) * LAMPS.lampEnd;
  const sum = { front: 0, back: 0 };
  const count = { front: 0, back: 0 };
  const wheelSum = lamps.wheels.map(() => 0);
  const wheelCount = lamps.wheels.map(() => 0);
  const near = LAMPS.wheelReach ** 2;
  each(
    pieces,
    (dust, i, p) => {
      const d = dust.getX(i);
      for (let w = 0; w < lamps.wheels.length; w++) {
        if (p.distanceToSquared(lamps.wheels[w].at) > near) continue;
        wheelSum[w] += d;
        wheelCount[w]++;
      }
      // The car looks along −z: its front is the lowest z.
      const end = p.z < front + reach ? 'front' : p.z > back - reach ? 'back' : null;
      if (!end) return;
      sum[end] += d;
      count[end]++;
    },
    'aDust',
    true,
  );
  lamps.wheels.forEach(({ materials }, w) => {
    for (const m of materials) lampUniform(m).value = wheelCount[w] ? wheelSum[w] / wheelCount[w] : 0;
  });
  const level = { front: count.front ? sum.front / count.front : 0, back: count.back ? sum.back / count.back : 0 };
  for (const m of lamps.front) lampUniform(m).value = level.front;
  for (const m of lamps.back) lampUniform(m).value = level.back;
  for (const { glow, front: atFront } of lamps.glows) {
    const base = (glow.material.userData.baseOpacity ??= glow.material.opacity) as number;
    glow.material.opacity = base * (1 - L.lampDim * (atFront ? level.front : level.back));
  }
}

/** A lamp material's dust uniform (see withLampDust). */
function lampUniform(material: THREE.Material): { value: number } {
  return ((material.userData.lampDust as { value: number } | undefined) ??= { value: 0 });
}

/**
 * Makes a lamp's lens show the dust on it (its uniform set per car, see dustLamps): veiled toward
 * the dust's colour and its light dimmed. For this car's own lamp materials (the uniform is per material).
 */
export function withLampDust(material: THREE.MeshStandardMaterial): void {
  withPartDust(material, 'lamp', L.lampFilm, 0, 0, L.lampDim, 0, 0);
}

/**
 * Makes a wheel's part show the dust on it (its uniform set per wheel, see dustLamps): the tyre
 * veiled toward the dust's colour, the steel and hubcap as the paint is (paler, flatter, without
 * their shine). For this wheel's own materials (the uniform is per material).
 */
export function withWheelDust(material: THREE.MeshStandardMaterial, tyre: boolean, radius = 0): void {
  if (tyre) withPartDust(material, 'tyre', L.tyreFilm, 0, 0, 0, L.wheelMottle, radius);
  else withPartDust(material, 'rim', L.rimFilm, L.rimFade, L.rimShine, 0, L.wheelMottle, 0);
}

/**
 * A part with one dust level for all of it (a uniform, see lampUniform): lightened `film` of the
 * way to the dust's colour, after losing `fade` of its colour toward its own grey; matte, with
 * `metalLoss` of its shine gone and its own light dimmed by `dim`, at full dust; patchy by
 * ± `mottle` (see LOOK.wheelMottleScale) over the part's own shape; a tyre (`ring`: its radius,
 * m, its axis along x) banded by LOOK.tyreBand from its middle out.
 */
function withPartDust(
  material: THREE.MeshStandardMaterial,
  key: string,
  film: number,
  fade: number,
  metalLoss: number,
  dim: number,
  mottle: number,
  ring: number,
): void {
  const dust = lampUniform(material);
  material.customProgramCacheKey = () => `partDust-${key}`;
  material.onBeforeCompile = (shader, renderer) => {
    THREE.Material.prototype.onBeforeCompile.call(material, shader, renderer);
    shader.uniforms.lampDust = dust;
    shader.uniforms.lampDustColor = { value: LOOK.color };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vPartLocal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvPartLocal = position;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float lampDust;\nuniform vec3 lampDustColor;\nvarying vec3 vPartLocal;\n${NOISE_GLSL}`)
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
float partBand = ${ring > 0 ? `mix( ${f(L.tyreBand[0])}, ${f(L.tyreBand[1])}, smoothstep( 0.55, 0.97, length( vPartLocal.yz ) / ${f(ring)} ) )` : '1.0'};
float partDust = clamp( lampDust * partBand * ( 1.0 + ${f(mottle)} * wearNoise( vPartLocal * ${f(L.wheelMottleScale)} + 5.0 ) ), 0.0, 1.0 );
diffuseColor.rgb = mix( diffuseColor.rgb, vec3( dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) ), ${f(fade)} * partDust );
diffuseColor.rgb = mix( diffuseColor.rgb, lampDustColor, ${f(film)} * partDust );
roughnessFactor = mix( roughnessFactor, ${f(L.roughness)}, partDust );`,
      )
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\nmetalnessFactor = mix( metalnessFactor, 0.0, ${f(metalLoss)} * partDust );`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance *= 1.0 - ${f(dim)} * partDust;`);
  };
}

const f = (x: number) => x.toFixed(4);
const L = LOOK;

/** Shader additions (see paintWithWear, withSnow): what the vertex shader declares and passes on. */
export const DUST_VERTEX_DECL = /* glsl */ `
attribute float aDust;
varying float vDust;`;
export const DUST_VERTEX = /* glsl */ `
vDust = aDust;`;

/** Fragment declarations; needs the shared noise (NOISE_GLSL) and vWearRest before it. */
export const DUST_FRAGMENT_DECL = /* glsl */ `
uniform vec3 dustFilmColor;
varying float vDust;
// How dusty it looks here (0..1), for 'amount' of it, uneven by ± 'mottle'.
float dustFilmAt( vec3 p, float amount, float mottle ) {
  if ( amount < 0.002 ) return 0.0;
  float uneven = 1.0 + mottle * ( 0.65 * wearNoise( p * ${f(L.mottleScale)} + 51.0 ) + 0.35 * wearNoise( p * ${f(L.mottleScale * 4)} + 77.0 ) );
  return clamp( smoothstep( 0.0, 1.0, amount ) * uneven, 0.0, 1.0 );
}`;

/** After the colour (in roughnessmap_fragment, before the snow's): the dust's veil, matte finish and milky glass. */
export const DUST_COLOR = /* glsl */ `
// See-through (glass) or not.
float dustGlass = step( diffuseColor.a, 0.99 );
float dustFilm = dustFilmAt( vWearRest, vDust, mix( ${f(L.mottle)}, ${f(L.glassMottle)}, dustGlass ) );
dustFilm = mix( dustFilm, min( 1.0, dustFilm * ${f(L.glassBoost)} ), dustGlass );
if ( dustFilm > 0.0 ) {
  float dustGrey = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  vec3 veiled = mix( diffuseColor.rgb, vec3( dustGrey ), ${f(L.fade)} * dustFilm );
  veiled = mix( veiled, dustFilmColor, ${f(L.film)} * dustFilm );
  vec3 milky = mix( diffuseColor.rgb, vec3( ${f(L.glassColor.r)}, ${f(L.glassColor.g)}, ${f(L.glassColor.b)} ), ${f(L.glassFilm)} * dustFilm );
  diffuseColor.rgb = mix( veiled, milky, dustGlass );
  // Glass hazes over: more opaque (paint stays as it is).
  diffuseColor.a = mix( diffuseColor.a, max( diffuseColor.a, ${f(L.haze)} ), dustFilm * dustGlass );
  roughnessFactor = mix( roughnessFactor, ${f(L.roughness)}, dustFilm );
}`;

/** After metalnessmap_fragment (before the snow's): dust takes the metal's shine. */
export const DUST_METAL = /* glsl */ `
metalnessFactor = mix( metalnessFactor, 0.0, ${f(L.metalLoss)} * dustFilm );`;

/** The look's colour, for the shader's uniform. */
export const DUST_LOOK_COLOR = LOOK.color;

/** The dust's colour, for the puff a hit shakes off. */
export const DUST_PUFF_COLOR = LOOK.color;
