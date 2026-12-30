import * as THREE from 'three';
import { sample, type CarBlueprint } from './blueprint';

/** Outside any wheel housing: nothing of the tyre is left out. */
const NO_WELL = new THREE.Vector4(0, 0, 1e6, -1);

/**
 * Leaves out what of a tyre comes through its wheel housing. On a hard bump the springs let the
 * wheel up as much as 13 cm past the housing's top, and a front wheel steered hard reaches past its
 * inner wall: from above, with the hood or trunk open, the tyre would stand up through the sheet
 * metal. From below and from the side nothing is missing: the housing hides what's beyond it.
 *
 * For a tyre whose geometry sits centred in the wheel's `spin` group, and its own materials.
 */
export class TyreWell {
  /** Where the tyre's vertices are on the car. */
  private readonly onCar = { value: new THREE.Matrix4() };
  /** The housing: its arch's height and z (car-local), its radius, and how far out its inner wall stands. */
  private readonly well: { value: THREE.Vector4 };
  /** The height it starts at, over the floor's edge (car-local): below it all of the tyre shows. */
  private readonly floor: { value: number };
  /** The tyre's shadow, without the same parts. */
  readonly shadow = new THREE.MeshDepthMaterial();

  constructor(bp: CarBlueprint, z: number, tyre: THREE.Material) {
    const arch = bp.arches.find((a) => Math.abs(z - a.z) < a.radius);
    if (!arch) throw new Error(`No wheel arch over the wheel at z ${z}`);
    this.well = { value: new THREE.Vector4(arch.h + bp.groundY, arch.z, arch.radius, bp.wellHalf) };
    this.floor = { value: sample(bp.rocker, arch.z) + bp.groundY };
    this.cut(tyre);
    this.cut(this.shadow);
  }

  /** Follows the wheel as it's placed on the car: its `pivot`, and `spin` in it. */
  follow(pivot: THREE.Object3D, spin: THREE.Object3D): void {
    pivot.updateMatrix();
    spin.updateMatrix();
    this.onCar.value.multiplyMatrices(pivot.matrix, spin.matrix);
  }

  /** The wheel has come off: all of the tyre shows. */
  leave(): void {
    this.well.value = NO_WELL;
  }

  private cut(material: THREE.Material): void {
    const before = material.onBeforeCompile;
    const key = material.customProgramCacheKey.bind(material);
    material.customProgramCacheKey = () => `${key()}-tyreWell`;
    material.onBeforeCompile = (shader, renderer) => {
      before.call(material, shader, renderer);
      shader.uniforms.tyreOnCar = this.onCar;
      shader.uniforms.tyreWell = this.well;
      shader.uniforms.tyreWellFloor = this.floor;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform mat4 tyreOnCar;\nvarying vec3 vOnCar;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOnCar = ( tyreOnCar * vec4( position, 1.0 ) ).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec4 tyreWell;\nuniform float tyreWellFloor;\nvarying vec3 vOnCar;')
        .replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
if ( vOnCar.y > tyreWellFloor && ( distance( vOnCar.yz, tyreWell.xy ) > tyreWell.z || abs( vOnCar.x ) < tyreWell.w ) ) discard;`,
        );
    };
  }
}
