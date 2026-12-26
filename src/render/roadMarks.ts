import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { Roads } from '../world/road';

/**
 * Dev map view: the roads marked with a line (`width` px, on a dark one `edgeWidth` px wide), as on
 * the 2D map, over everything, out to `reach` m from the car (about as far as there is ground, see
 * FarTerrain). A piece takes `every` points of a road's line; they're laid again each `again` m the
 * car goes. Close up, where the asphalt itself shows, the line fades: none under `fade[0]` m up,
 * full from `fade[1]`. Up to `budget` ms a frame go to roads not worked out yet.
 */
const MARKS = { colour: '#ffffff', width: 3, edge: '#23262b', edgeWidth: 6, reach: 1100, every: 4, again: 60, fade: [120, 260] as const, budget: 4 };

/** The roads' lines in the map view (see MARKS). */
export class RoadMarks {
  private readonly geometry = new LineSegmentsGeometry();
  private readonly materials = [
    [MARKS.edge, MARKS.edgeWidth],
    [MARKS.colour, MARKS.width],
  ].map(([color, linewidth]) => new LineMaterial({ color: color as string, linewidth: linewidth as number, transparent: true, depthTest: false, depthWrite: false, fog: false }));
  private readonly group = new THREE.Group();
  /** Where the car was when the lines were laid. */
  private readonly laidAt = new THREE.Vector2(NaN, NaN);

  constructor(
    scene: THREE.Scene,
    private readonly roads: Roads,
  ) {
    this.materials.forEach((material, i) => {
      const lines = new LineSegments2(this.geometry, material);
      lines.renderOrder = 1000 + i;
      lines.frustumCulled = false;
      this.group.add(lines);
    });
    this.group.visible = false;
    scene.add(this.group);
  }

  hide(): void {
    this.group.visible = false;
  }

  /** Shows the roads round the car, seen from `height` m up. */
  update(car: THREE.Vector3, height: number): void {
    const M = MARKS;
    // Written so the first time, with nowhere to have moved from (NaN), counts as moved.
    if (!(this.laidAt.distanceTo(_at.set(car.x, car.z)) < M.again) && !this.lay(car)) return;
    const opacity = THREE.MathUtils.smoothstep(height, M.fade[0], M.fade[1]);
    for (const m of this.materials) m.opacity = opacity;
    this.group.visible = opacity > 0 && this.geometry.instanceCount > 0;
  }

  /** Lays the lines round the car; false while a road is still being worked out. */
  private lay(car: THREE.Vector3): boolean {
    const M = MARKS;
    const points: number[] = [];
    for (const index of this.roads.reaching(car.x - M.reach, car.x + M.reach, car.z - M.reach, car.z + M.reach)) {
      const road = this.roads.work(index, M.budget);
      if (!road) return false;
      const L = road.line;
      for (let i = 0; i + M.every < L.count; i += M.every) {
        if (Math.hypot(L.x[i] - car.x, L.z[i] - car.z) > M.reach) continue;
        const j = i + M.every;
        points.push(L.x[i], L.y[i], L.z[i], L.x[j], L.y[j], L.z[j]);
      }
    }
    this.laidAt.set(car.x, car.z);
    this.geometry.instanceCount = 0;
    if (points.length > 0) {
      this.geometry.dispose();
      this.geometry.setPositions(points);
      this.geometry.instanceCount = points.length / 6;
    }
    return true;
  }
}

const _at = new THREE.Vector2();
