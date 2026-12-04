import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

/**
 * Dev: every physics collider within `near` m of a point drawn as wireframe, through anything in
 * front, in Rapier's own colours (see World.debugRender). The terrain's meshes are left out: they
 * hold thousands of triangles and line up with the ground anyway. Rapier draws the latest physics
 * step, while the scene is drawn between the last two: the view is shifted back by the followed
 * car's lag, so its boxes sit on it while it moves (anything moving differently is off by its own).
 */
const VIEW = { near: 25 };

export class ColliderView {
  private readonly lines: THREE.LineSegments;
  private shown = false;

  constructor(private readonly scene: THREE.Scene) {
    this.lines = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true }),
    );
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 999;
  }

  /** Shows or hides the view; returns whether it's shown now. */
  toggle(): boolean {
    this.shown = !this.shown;
    if (this.shown) this.scene.add(this.lines);
    else this.scene.remove(this.lines);
    return this.shown;
  }

  /**
   * Redraws the colliders near `around`, if shown, shifted by `lag` (how far the followed car is
   * drawn behind its physics body).
   */
  update(world: RAPIER.World, around: THREE.Vector3, lag: THREE.Vector3): void {
    if (!this.shown) return;
    this.lines.position.copy(lag);
    const near = VIEW.near * VIEW.near;
    const buffers = world.debugRender(undefined, (collider) => {
      if (collider.shapeType() === RAPIER.ShapeType.TriMesh) return false;
      const t = collider.translation();
      return (t.x - around.x) ** 2 + (t.y - around.y) ** 2 + (t.z - around.z) ** 2 < near;
    });
    const geometry = this.lines.geometry;
    geometry.setAttribute('position', new THREE.BufferAttribute(buffers.vertices, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(buffers.colors, 4));
  }
}
