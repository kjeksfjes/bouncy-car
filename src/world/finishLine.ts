import * as THREE from 'three';

/**
 * A race's finish line (see Race): a black and white checked band laid on the ground across the
 * slope, `halfWidth` m either side of where the race started, `depth` m deep down the slope in
 * squares `square` m on a side. It follows the ground (sampled every `step` m, `lift` m over it so
 * it doesn't sink into the terrain's triangles) and stops nothing. Feel values.
 */
const FINISH = {
  halfWidth: 400,
  depth: 3,
  square: 1.5,
  step: 1,
  lift: 0.12,
};

/** A finish line across the slope at `down` m down the mountain, centred on `x` (see FINISH). */
export class FinishLine {
  private readonly mesh: THREE.Mesh;

  /** @param height the ground's height at (x, z), as drawn */
  constructor(
    private readonly scene: THREE.Scene,
    x: number,
    down: number,
    height: (x: number, z: number) => number,
  ) {
    const F = FINISH;
    const columns = Math.round((2 * F.halfWidth) / F.step);
    const rows = Math.round(F.depth / F.step);
    const positions: number[] = [];
    const uvs: number[] = [];
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= columns; i++) {
        const px = x - F.halfWidth + i * F.step;
        const pz = -down + F.depth / 2 - j * F.step;
        positions.push(px, height(px, pz) + F.lift, pz);
        // A texture repeat is two squares each way.
        uvs.push((i * F.step) / (2 * F.square), (j * F.step) / (2 * F.square));
      }
    }
    const index: number[] = [];
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < columns; i++) {
        const a = j * (columns + 1) + i;
        const b = a + columns + 1;
        // Counter-clockwise seen from above, so it faces up.
        index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    const material = new THREE.MeshLambertMaterial({ map: checks(), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.receiveShadow = true;
    scene.add(this.mesh);
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    const material = this.mesh.material as THREE.MeshLambertMaterial;
    material.map?.dispose();
    material.dispose();
  }
}

/** Two by two black and white squares, repeating. */
function checks(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#f4f4f0';
  g.fillRect(0, 0, 2, 2);
  g.fillStyle = '#1b1d21';
  g.fillRect(0, 0, 1, 1);
  g.fillRect(1, 1, 1, 1);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
