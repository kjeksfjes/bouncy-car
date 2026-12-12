import * as THREE from 'three';
import { replaceOnce } from '../render/shaderPatch';
import type { Car } from '../vehicle/car';
import { isYoung, treeKey, type Tree, type TreeLayout } from './trees';

/**
 * How a living tree sways when a car knocks it (bc-030): it bends away from the knock, its top
 * moving most and its foot not at all, and swings back upright, a damped spring. A grown tree
 * still stops the car against its trunk: this is only how it takes the knock. A young one (see
 * isYoung), or a grown one given way, is bent over by the car pushing through it instead, held
 * there as long as it's pushed (see bend and BendingTrees), and let go, it swings back up from
 * there. Per species, at scale 1:
 * - `hz`: swings a second; a tree `scale` times as big swings 1/scale as fast (a trunk's sway goes
 *   as its thickness over its height squared), so a big old tree swings slow and heavy, a young
 *   one quick;
 * - `kick`: how fast it starts to lean (rad/s) per m/s the car closes on it at, over
 *   scale^`heft`, so the older a tree, the less it gives (swinging slower too, it leans as
 *   scale^(1 − heft)): a big old one only a little, but still to be seen (a knock shakes its
 *   crown more than its mass alone would swing it);
 * - `max`: at most this much lean from a knock (rad: the angle its top ends at);
 * - `damping`: of critical.
 * Spruce sways most (springy), pine and broadleaf less (stiffer trunks); a tree bent over (see
 * bend) `bentDamping` × as damped, till it's settled (its crown catches the air: it settles with
 * a swish rather than ringing). It bends over at its foot (its roots give most there), its lean
 * curving along its height on top, by `bentCurve` of its lean, most half way over and none lying
 * flat. Wherever a car's underside comes down over it, its green squeezes together under it, into
 * the `squeeze` m below the underside: all of it while it lies under the car (see bend), else only
 * what's up to `reach` m above the underside (fading out from half that), the rest being up in or
 * over the car's body: pulled down, it would hang below the car (shrubs run over squeeze so too,
 * all of them: see squeezeUnderCars). For at most `cars` cars at once, those nearest the camera.
 * At most `max` trees sway at once (the shader's list; a new knock takes the slot of the one that
 * has settled most). Feel values.
 */
const SWAY = {
  species: {
    spruce: { hz: 0.7, kick: 0.045, max: 0.3, damping: 0.12 },
    pine: { hz: 0.6, kick: 0.03, max: 0.2, damping: 0.1 },
    broadleaf: { hz: 0.8, kick: 0.03, max: 0.2, damping: 0.15 },
  },
  heft: 1.5,
  bentDamping: 2.5,
  bentCurve: 0.5,
  squeeze: 0.2,
  reach: 0.6,
  /**
   * A shrub a car drives into is pushed over the way the car goes (see squeezeUnderCars): from
   * when the car's leading face reaches its near side (`reach` m from its foot at scale 1) till the
   * face is as far past it, leaning over to `lie` (rad from upright), its parts keeping their height
   * above its foot as a length; it lies so while under the car, rising back up over `rise` m once
   * the car's trailing face has passed it. Not at all if the car's underside clears its top
   * (`top` m at scale 1). Feel values.
   */
  push: { lie: 1.3, reach: 0.7, rise: 1.5, top: 1 },
  /** A car goes the way it moves faster than this (m/s) along its length; slower, the way it last went. */
  pushFrom: 0.3,
  cars: 4,
  max: 12,
};

type Swaying = keyof typeof SWAY.species;

/**
 * The swaying trees, for the shader: each one's root (world m, its instance's origin; w 1 while it
 * sways, unused slots 0); its curve (rad toward x and z: the angle its top turns through along its
 * height), its model's height (m at scale 1) and how far above a car's underside its parts are
 * squeezed (m; 0: none, a grown tree); and how far over it's tipped at its foot (rad toward x and z). And the cars'
 * undersides: each one's middle (world m; w its half length, 0 for an unused slot), and its
 * forward (level, unit: x and z), its rise per m forward and its half width; and the way it goes
 * along its length (1 forward, −1 backing).
 * Set every frame by TreeSway; every material given the sway (see swayTrees) reads them.
 */
const uniforms = {
  swayRoots: { value: Array.from({ length: SWAY.max }, () => new THREE.Vector4()) },
  swayBends: { value: Array.from({ length: SWAY.max }, () => new THREE.Vector4()) },
  swayTips: { value: Array.from({ length: SWAY.max }, () => new THREE.Vector2()) },
  swayCars: { value: Array.from({ length: SWAY.cars }, () => new THREE.Vector4()) },
  swayCarAxes: { value: Array.from({ length: SWAY.cars }, () => new THREE.Vector4()) },
  swayCarWays: { value: Array.from({ length: SWAY.cars }, () => 1) },
};

/**
 * Bends the swaying trees drawn with `material` (see TreeSway): the instance whose root is in the
 * list bends round an arc, evenly along its height, every part of it keeping its length, then tips
 * over at its foot; and where a car's underside is over one bent over, its parts above the underside
 * squeeze together into the last of the space under it (see SWAY.squeeze), the higher the more.
 */
export function swayTrees(material: THREE.Material): void {
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.swayRoots = uniforms.swayRoots;
    shader.uniforms.swayBends = uniforms.swayBends;
    shader.uniforms.swayTips = uniforms.swayTips;
    shader.uniforms.swayCars = uniforms.swayCars;
    shader.uniforms.swayCarAxes = uniforms.swayCarAxes;
    shader.uniforms.swayCarWays = uniforms.swayCarWays;
    shader.vertexShader = replaceOnce(
      replaceOnce(
        shader.vertexShader,
        'void main() {',
        `uniform vec4 swayRoots[${SWAY.max}];\nuniform vec4 swayBends[${SWAY.max}];\nuniform vec2 swayTips[${SWAY.max}];\n${CAR_UNIFORMS}\nvoid main() {`,
        'Tree sway',
      ),
      '#include <begin_vertex>',
      /* glsl */ `#include <begin_vertex>
#ifdef USE_INSTANCING
	vec3 swayRoot = (modelMatrix * instanceMatrix[3]).xyz;
	for (int i = 0; i < ${SWAY.max}; i++) {
		if (swayRoots[i].w > 0.0 && distance(swayRoot, swayRoots[i].xyz) < 0.01) {
			// The instance turns about y and scales evenly: its bends turned into the model's frame
			// (angles, so unscaled).
			mat3 swayTurn = mat3(instanceMatrix);
			float swayScale = length(swayTurn[0]);
			vec2 swayWay = (transpose(swayTurn) * vec3(swayBends[i].x, 0.0, swayBends[i].y)).xz / swayScale;
			float swayAngle = length(swayWay);
			if (swayAngle > 1e-4 && transformed.y > 0.0) {
				// Round an arc: a point at height y on the axis goes to where the arc has turned
				// through its share of the angle, and its offset along the bend turns with it.
				vec2 swayDir = swayWay / swayAngle;
				float swayRadius = swayBends[i].z / swayAngle;
				float swayPhi = swayAngle * transformed.y / swayBends[i].z;
				float swayAlong = dot(transformed.xz, swayDir);
				vec2 swayAcross = transformed.xz - swayDir * swayAlong;
				float swayCos = cos(swayPhi);
				float swaySin = sin(swayPhi);
				transformed.xz = swayAcross + swayDir * (swayRadius * (1.0 - swayCos) + swayAlong * swayCos);
				transformed.y = swayRadius * swaySin - swayAlong * swaySin;
			}
			vec2 swayTip = (transpose(swayTurn) * vec3(swayTips[i].x, 0.0, swayTips[i].y)).xz / swayScale;
			float swayTipAngle = length(swayTip);
			if (swayTipAngle > 1e-4) {
				// Tipped over about its foot, as a whole.
				vec2 swayDir = swayTip / swayTipAngle;
				float swayAlong = dot(transformed.xz, swayDir);
				float swayCos = cos(swayTipAngle);
				float swaySin = sin(swayTipAngle);
				transformed.xz += swayDir * (swayAlong * (swayCos - 1.0) + transformed.y * swaySin);
				transformed.y = transformed.y * swayCos - swayAlong * swaySin;
			}
			float swayReach = swayBends[i].w;
			if (swayReach > 0.0) {
${squeezeGlsl('swayReach')}
			}
		}
	}
#endif`,
      'Tree sway',
    );
  };
}

/** The cars' undersides' uniforms, declared (see uniforms). */
const CAR_UNIFORMS = `uniform vec4 swayCars[${SWAY.cars}];\nuniform vec4 swayCarAxes[${SWAY.cars}];\nuniform float swayCarWays[${SWAY.cars}];`;

/**
 * GLSL pushing an instance's vertex (`transformed`, in its model's frame) over the way a car goes,
 * driving into it or over it (see SWAY.push): the part at height h above its foot moves h·sin(lean)
 * ahead and comes down to h·cos(lean). The instance stands on its foot, its origin.
 */
function pushOverGlsl(): string {
  const P = SWAY.push;
  const f = (x: number) => x.toFixed(2);
  return /* glsl */ `
	{
		mat4 pushInstance = modelMatrix * instanceMatrix;
		vec3 pushFoot = pushInstance[3].xyz;
		float pushNear = ${f(P.reach)} * length(pushInstance[0].xyz);
		float pushTop = ${f(P.top)} * length(pushInstance[1].xyz);
		float pushLean = 0.0;
		vec2 pushWay = vec2(0.0);
		for (int c = 0; c < ${SWAY.cars}; c++) {
			vec4 pushCar = swayCars[c];
			vec4 pushAxes = swayCarAxes[c];
			if (pushCar.w <= 0.0) continue;
			vec2 pushRel = pushFoot.xz - pushCar.xz;
			float pushAlong = dot(pushRel, pushAxes.xy);
			// Its foot ahead of the car's middle the way the car goes (m), and off its centre line.
			float pushAhead = pushAlong * swayCarWays[c];
			float pushAcross = abs(dot(pushRel, vec2(-pushAxes.y, pushAxes.x)));
			float pushClear = pushCar.y + pushAlong * pushAxes.z - pushFoot.y;
			float lean = ${f(P.lie)}
				* smoothstep(0.0, 2.0 * pushNear, pushCar.w + pushNear - pushAhead)
				* (1.0 - smoothstep(0.0, ${f(P.rise)}, -pushCar.w - pushAhead))
				* (1.0 - smoothstep(pushAxes.w, pushAxes.w + pushNear, pushAcross))
				* (1.0 - smoothstep(0.6 * pushTop, pushTop, pushClear));
			if (lean > pushLean) {
				pushLean = lean;
				pushWay = pushAxes.xy * swayCarWays[c];
			}
		}
		if (pushLean > 0.0) {
			vec3 pushWorld = (pushInstance * vec4(transformed, 1.0)).xyz;
			float pushHeight = pushWorld.y - pushFoot.y;
			if (pushHeight > 0.0) {
				pushWorld.xz += pushWay * pushHeight * sin(pushLean);
				pushWorld.y = pushFoot.y + pushHeight * cos(pushLean);
				transformed = (inverse(pushInstance) * vec4(pushWorld, 1.0)).xyz;
			}
		}
	}`;
}

/**
 * GLSL squeezing an instance's vertex (`transformed`, in its model's frame) together under the
 * cars' undersides over it (see SWAY.squeeze): its parts up to `reach` (a GLSL float, m) above an
 * underside, fading out from half that.
 */
function squeezeGlsl(reach: string): string {
  const S = SWAY.squeeze.toFixed(2);
  return /* glsl */ `
	{
		vec3 squeezeWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
		bool squeezed = false;
		for (int c = 0; c < ${SWAY.cars}; c++) {
			vec4 squeezeCar = swayCars[c];
			vec4 squeezeAxes = swayCarAxes[c];
			if (squeezeCar.w <= 0.0) continue;
			vec2 squeezeRel = squeezeWorld.xz - squeezeCar.xz;
			float squeezeAlong = dot(squeezeRel, squeezeAxes.xy);
			float squeezeAcross = dot(squeezeRel, vec2(-squeezeAxes.y, squeezeAxes.x));
			// Fading in from just inside its edges, where the car's body hides the change.
			float squeezeInside = (1.0 - smoothstep(squeezeCar.w - 0.25, squeezeCar.w, abs(squeezeAlong))) * (1.0 - smoothstep(squeezeAxes.w - 0.25, squeezeAxes.w, abs(squeezeAcross)));
			float squeezeFrom = squeezeCar.y + squeezeAlong * squeezeAxes.z - ${S};
			squeezeInside *= 1.0 - smoothstep(0.5 * ${reach}, ${reach}, squeezeWorld.y - squeezeFrom - ${S});
			if (squeezeInside > 0.0 && squeezeWorld.y > squeezeFrom) {
				float squeezeFlat = squeezeFrom + ${S} * tanh((squeezeWorld.y - squeezeFrom) / ${S});
				squeezeWorld.y = mix(squeezeWorld.y, squeezeFlat, squeezeInside);
				squeezed = true;
			}
		}
		if (squeezed) transformed = (inverse(modelMatrix * instanceMatrix) * vec4(squeezeWorld, 1.0)).xyz;
	}`;
}

/**
 * Pushes the instances drawn with `material` over the way a car driving into them goes (see
 * SWAY.push), and squeezes them together under the cars' undersides over them, all of each (see
 * SWAY.squeeze): shrubs run over. The cars are TreeSway's.
 */
export function squeezeUnderCars(material: THREE.Material): void {
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.swayCars = uniforms.swayCars;
    shader.uniforms.swayCarAxes = uniforms.swayCarAxes;
    shader.uniforms.swayCarWays = uniforms.swayCarWays;
    shader.vertexShader = replaceOnce(
      replaceOnce(shader.vertexShader, 'void main() {', `${CAR_UNIFORMS}\nvoid main() {`, 'Squeeze under cars'),
      '#include <begin_vertex>',
      `#include <begin_vertex>\n#ifdef USE_INSTANCING${pushOverGlsl()}${squeezeGlsl(LYING_REACH.toFixed(1))}\n#endif`,
      'Squeeze under cars',
    );
  };
}

/** A depth material for shadows of what's squeezed under the cars (see squeezeUnderCars). */
export function squeezingDepthMaterial(): THREE.MeshDepthMaterial {
  const material = new THREE.MeshDepthMaterial();
  squeezeUnderCars(material);
  return material;
}

/** A depth material for the trees' shadows, swaying as they do (see swayTrees). */
export function swayingDepthMaterial(): THREE.MeshDepthMaterial {
  const material = new THREE.MeshDepthMaterial();
  swayTrees(material);
  return material;
}

interface Sway {
  tree: Tree;
  species: Swaying;
  /** Bent over by a car (see bend) and not yet settled: tipping at its foot, else swaying along its height. */
  bent: boolean;
  /** Its model's height at scale 1 (m). */
  height: number;
  lean: THREE.Vector2;
  rate: THREE.Vector2;
  /** The most it may lean swinging free: SWAY's max, or how far it was bent when let go. */
  limit: number;
  /** Bent over to this this frame (see bend), or null. */
  held: THREE.Vector2 | null;
  /** Lying under a car, this frame (see bend). */
  lying: boolean;
}

const _dir = new THREE.Vector2();
const _middle = new THREE.Vector3();
const _forward = new THREE.Vector3();
/** How far above a car's underside a tree lying under it is squeezed (m): all of it. */
const LYING_REACH = 100;

/** Living trees swaying from the cars' knocks and bending under them (see SWAY). Visual only. */
export class TreeSway {
  private readonly swaying = new Map<string, Sway>();
  /** Trees each car touched last frame (by treeKey), to tell a knock from leaning on it. */
  private readonly touched = new Map<Car, Set<string>>();
  /** Each car's velocity last frame: by the time it touches, a knock has already slowed it. */
  private readonly velocities = new Map<Car, THREE.Vector3>();
  /** The way each car last went along its length, faster than SWAY.pushFrom (1 forward, −1 backing). */
  private readonly ways = new Map<Car, number>();

  /** @param modelHeight the height of `tree`'s model at scale 1 (m) */
  constructor(
    private readonly trees: TreeLayout,
    private readonly modelHeight: (tree: Tree) => number,
  ) {}

  /** A car bends `tree` over to `lean` (rad toward x and z: how far over it's tipped at its foot), `lying` under it or not, this frame (see BendingTrees); let go, it swings back up. */
  bend(tree: Tree, lean: THREE.Vector2, lying: boolean): void {
    const sway = this.entry(tree, treeKey(tree));
    if (!sway) return;
    if (!sway.bent) {
      // Swaying along its height till now: from here, tipping at its foot.
      sway.bent = true;
      sway.lean.set(0, 0);
      sway.rate.set(0, 0);
    }
    if (!sway.held || lean.lengthSq() > sway.held.lengthSq()) sway.held = (sway.held ?? new THREE.Vector2()).copy(lean);
    sway.lying ||= lying;
  }

  /**
   * @param dt game time (s): they hang still when paused
   * @param cars every car: a grown tree one starts touching is knocked by how fast it was closing on it
   * @param focus the camera's position: the cars nearest it squeeze what they run over (see SWAY.cars)
   */
  update(dt: number, cars: readonly Car[], focus: THREE.Vector3): void {
    for (const car of cars) {
      const before = this.touched.get(car);
      const now = new Set<string>();
      const velocity = this.velocities.get(car) ?? car.velocity.clone();
      this.trees.touching(car.position, car.model.root.quaternion, (tree) => {
        const key = treeKey(tree);
        if (now.has(key)) return;
        now.add(key);
        if (!before?.has(key) && !isYoung(tree)) this.knock(tree, key, car.position, velocity);
      });
      if (now.size > 0) this.touched.set(car, now);
      else this.touched.delete(car);
      this.velocities.set(car, velocity.copy(car.velocity));
    }
    for (const car of this.touched.keys()) if (!cars.includes(car)) this.touched.delete(car);
    for (const car of this.velocities.keys()) if (!cars.includes(car)) this.velocities.delete(car);
    for (const car of this.ways.keys()) if (!cars.includes(car)) this.ways.delete(car);
    if (dt > 0) this.spring(dt);
    this.publish(cars, focus);
  }

  /** The sway entry for `tree`, made if need be (taking the stillest's slot if the list is full); null for one that doesn't sway. */
  private entry(tree: Tree, key: string): Sway | null {
    const known = this.swaying.get(key);
    if (known) return known;
    if (tree.oak || !(tree.species in SWAY.species)) return null;
    if (this.swaying.size >= SWAY.max) this.dropStillest();
    // All held or pressed: it waits its turn (the shader's list is full).
    if (this.swaying.size >= SWAY.max) return null;
    const species = tree.species as Swaying;
    const sway: Sway = {
      tree,
      species,
      bent: false,
      height: this.modelHeight(tree),
      lean: new THREE.Vector2(),
      rate: new THREE.Vector2(),
      limit: SWAY.species[species].max,
      held: null,
      lying: false,
    };
    this.swaying.set(key, sway);
    return sway;
  }

  /** A car at `from`, going at `velocity`, starts touching `tree`: its crown whips away by how fast the car closed on it. */
  private knock(tree: Tree, key: string, from: THREE.Vector3, velocity: THREE.Vector3): void {
    _dir.set(tree.x - from.x, tree.z - from.z);
    if (_dir.lengthSq() < 1e-6) return;
    _dir.normalize();
    const closing = velocity.x * _dir.x + velocity.z * _dir.y;
    if (closing <= 0) return;
    const sway = this.entry(tree, key);
    if (!sway) return;
    const kick = (SWAY.species[sway.species].kick * closing) / tree.scale ** SWAY.heft;
    // Knocked again while swaying toward the knock already, it swings no faster than the knock gives it.
    const along = sway.rate.dot(_dir);
    if (along < kick) sway.rate.addScaledVector(_dir, kick - Math.max(0, along));
  }

  /** Frees a slot: the free-swinging tree whose sway has died down most. */
  private dropStillest(): void {
    let stillest: string | null = null;
    let least = Infinity;
    for (const [key, sway] of this.swaying) {
      if (sway.held) continue;
      // Its swing's size: lean, and how far its rate would carry it.
      const size = Math.hypot(sway.lean.length(), sway.rate.length() / this.omega(sway));
      if (size < least) {
        least = size;
        stillest = key;
      }
    }
    if (stillest) this.swaying.delete(stillest);
  }

  /** Its swing's angular frequency (rad/s, see SWAY.hz). */
  private omega(sway: Sway): number {
    return (2 * Math.PI * SWAY.species[sway.species].hz) / sway.tree.scale;
  }

  /** Swings the trees back upright, and lets the pressed ones back up. */
  private spring(dt: number): void {
    for (const [key, sway] of this.swaying) {
      const S = SWAY.species[sway.species];
      const w = this.omega(sway);
      const damping = S.damping * (sway.bent ? SWAY.bentDamping : 1);
      if (sway.held) {
        // Held over by the car: let go, it starts back from there, still moving as it was pushed
        // (no faster than it would swing free).
        sway.rate.subVectors(sway.held, sway.lean).divideScalar(dt);
        if (sway.rate.length() > w * sway.held.length()) sway.rate.setLength(w * sway.held.length());
        sway.lean.copy(sway.held);
        sway.limit = Math.max(S.max, sway.held.length());
        sway.held = null;
      } else {
        // A damped spring, stepped semi-implicitly.
        sway.rate.addScaledVector(sway.lean, -w * w * dt).multiplyScalar(Math.max(0, 1 - 2 * damping * w * dt));
        sway.lean.addScaledVector(sway.rate, dt);
        if (sway.lean.length() > sway.limit) sway.lean.setLength(sway.limit);
      }
      if (sway.lean.lengthSq() < 1e-8 && sway.rate.lengthSq() < 1e-8) this.swaying.delete(key);
    }
  }

  /** Hands the swaying trees to the shader (see uniforms), and the undersides of the cars nearest `focus`. */
  private publish(cars: readonly Car[], focus: THREE.Vector3): void {
    const roots = uniforms.swayRoots.value;
    const bends = uniforms.swayBends.value;
    const tips = uniforms.swayTips.value;
    let i = 0;
    for (const sway of this.swaying.values()) {
      const { tree, bent, lean, height, lying } = sway;
      // Lying under a car this frame only (see bend).
      sway.lying = false;
      roots[i].set(tree.x, tree.y, tree.z, 1);
      if (bent) {
        // Tipped over at its foot, curving most half way over (see SWAY.bentCurve).
        const over = lean.length();
        const curve = SWAY.bentCurve * Math.max(0, 1 - over / (Math.PI / 2));
        tips[i].copy(lean);
        bends[i].set(lean.x * curve, lean.y * curve, height, lying ? LYING_REACH : SWAY.reach);
      } else {
        tips[i].set(0, 0);
        bends[i].set(lean.x, lean.y, height, 0);
      }
      i++;
    }
    for (; i < SWAY.max; i++) roots[i].w = 0;

    const undersides = uniforms.swayCars.value;
    const axes = uniforms.swayCarAxes.value;
    const ways = uniforms.swayCarWays.value;
    let c = 0;
    const nearest = cars.length <= SWAY.cars ? cars : [...cars].sort((a, b) => a.position.distanceToSquared(focus) - b.position.distanceToSquared(focus));
    for (const car of nearest) {
      if (c >= SWAY.cars) break;
      const { center, half } = car.lowerHull;
      const q = car.model.root.quaternion;
      _middle.set(center.x, center.y - half.y, center.z).applyQuaternion(q).add(car.position);
      _forward.set(0, 0, -1).applyQuaternion(q);
      const level = Math.hypot(_forward.x, _forward.z);
      if (level < 1e-3) continue;
      undersides[c].set(_middle.x, _middle.y, _middle.z, half.z);
      axes[c].set(_forward.x / level, _forward.z / level, _forward.y / level, half.x);
      const v = car.velocity;
      const speed = (v.x * _forward.x + v.z * _forward.z) / level;
      if (Math.abs(speed) > SWAY.pushFrom) this.ways.set(car, Math.sign(speed));
      ways[c] = this.ways.get(car) ?? 1;
      c++;
    }
    for (; c < SWAY.cars; c++) undersides[c].w = 0;
  }

}
