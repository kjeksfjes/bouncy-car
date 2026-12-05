import * as THREE from 'three';
import type { AiCar } from '../traffic';
import type { TerrainField } from '../world/terrainField';
import { sightLift } from './sightLine';

/**
 * The AI cars' names, floating `above` m over each (from its middle) while it's near the
 * player's car: fully shown within `near[0]` m, gone past `near[1]` m, and hidden while a rise
 * of the ground stands between it and the camera (trees and rocks don't hide it). They fade in
 * and out at `fade` (1/s). Feel values.
 */
const LABELS = {
  above: 1.9,
  near: [25, 35] as const,
  fade: 6,
  /** The ground between the camera and the name, sampled every `step` m (at most `samples` times). */
  sight: { margin: 0, step: 2, maxSamples: 20, skipNear: 2 },
};

const _at = new THREE.Vector3();

interface Label {
  element: HTMLElement;
  opacity: number;
}

/** Name tags over the AI cars (see LABELS), drawn in the HUD. */
export class CarLabels {
  private readonly box = document.createElement('div');
  private readonly labels = new Map<AiCar, Label>();

  constructor(
    hud: HTMLElement,
    private readonly field: TerrainField,
  ) {
    this.box.id = 'car-labels';
    hud.append(this.box);
  }

  /**
   * @param player where the player's car is
   * @param width the view's size in CSS pixels
   */
  update(dt: number, cars: readonly AiCar[], player: THREE.Vector3, camera: THREE.Camera, width: number, height: number): void {
    const L = LABELS;
    for (const [car, label] of this.labels) {
      if (!cars.includes(car)) {
        label.element.remove();
        this.labels.delete(car);
      }
    }
    for (const car of cars) {
      if (!car.name) continue;
      let label = this.labels.get(car);
      if (!label) {
        const element = document.createElement('div');
        element.className = 'car-label';
        const swatch = document.createElement('span');
        swatch.style.background = car.paint;
        element.append(swatch, car.name);
        this.box.append(element);
        this.labels.set(car, (label = { element, opacity: 0 }));
      }
      _at.copy(car.car.position).y += L.above;
      const near = 1 - THREE.MathUtils.smoothstep(_at.distanceTo(player), L.near[0], L.near[1]);
      const seen = near > 0 && sightLift(this.field, camera.position, _at, L.sight) === 0;
      _at.project(camera);
      const onScreen = _at.z < 1 && Math.abs(_at.x) < 1.2 && Math.abs(_at.y) < 1.2;
      const goal = seen && onScreen ? near : 0;
      label.opacity += (goal - label.opacity) * (1 - Math.exp(-L.fade * dt));
      const shown = label.opacity > 0.01 && onScreen;
      label.element.style.opacity = shown ? label.opacity.toFixed(3) : '0';
      if (shown) {
        const x = ((_at.x + 1) / 2) * width;
        const y = ((1 - _at.y) / 2) * height;
        label.element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
      }
    }
  }
}
