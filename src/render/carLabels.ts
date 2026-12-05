import * as THREE from 'three';
import type { AiCar } from '../traffic';
import type { TerrainField } from '../world/terrainField';
import { sightLift } from './sightLine';

/**
 * The AI cars' name plates, floating `above` m over each (from its middle) while it's near the
 * player's car: fully shown within `near[0]` m, gone past `near[1]` m, and hidden while a rise
 * of the ground stands between it and the camera. They fade in and out at `fade` (1/s). Feel
 * values.
 *
 * A plate is drawn in the scene, at the car, so whatever stands nearer the camera covers it (the
 * player's car passing in front, another car, a tree), and always the same size on screen. Its
 * look, in CSS pixels, matches the position board's rows (see index.html, #positions): `height`
 * tall, padded `pad` [left, right], a bar of the car's paint (`bar` [width, height]) `gap` before
 * the name, in `font`, `ink` on `background`.
 */
const LABELS = {
  above: 1.9,
  near: [25, 35] as const,
  fade: 6,
  /** The ground between the camera and the plate, sampled every `step` m (at most `maxSamples` times). */
  sight: { margin: 0, step: 2, maxSamples: 20, skipNear: 2 },
  height: 23,
  pad: [8, 11] as const,
  bar: [5, 16] as const,
  gap: 7,
  font: "400 16px 'Barlow Semi Condensed'",
  ink: '#1d2733',
  background: 'rgb(255 255 255 / 0.45)',
  /** Drawn after the scene's other see-through things (dust, smoke), so they don't wash it out. */
  renderOrder: 10,
};

const _at = new THREE.Vector3();
const _screen = new THREE.Vector3();

interface Label {
  sprite: THREE.Sprite;
  /** Its size in CSS pixels. */
  width: number;
  opacity: number;
}

/** Name plates over the AI cars (see LABELS). */
export class CarLabels {
  private readonly group = new THREE.Group();
  private readonly labels = new Map<AiCar, Label>();
  /** Whether the plates' font has loaded: they're measured and drawn in it, so none until then. */
  private fontIn = false;

  constructor(
    scene: THREE.Scene,
    private readonly field: TerrainField,
    /** Device pixels per CSS pixel the scene is drawn at (the plates are drawn as sharp). */
    private readonly pixelRatio: () => number,
  ) {
    scene.add(this.group);
    document.fonts.load(LABELS.font).then(() => (this.fontIn = true));
  }

  /**
   * @param player where the player's car is
   * @param height the view's height in CSS pixels
   * @param shown whether plates show at all (not in photo mode or the map view)
   */
  update(dt: number, cars: readonly AiCar[], player: THREE.Vector3, camera: THREE.PerspectiveCamera, height: number, shown: boolean): void {
    const L = LABELS;
    for (const [car, label] of this.labels) {
      if (!cars.includes(car)) {
        this.group.remove(label.sprite);
        label.sprite.material.map?.dispose();
        label.sprite.material.dispose();
        this.labels.delete(car);
      }
    }
    this.group.visible = shown;
    if (!shown || !this.fontIn) return;
    // World size at distance 1 per CSS pixel (see the sprite shader without size attenuation).
    const perPixel = 2 / (height * camera.projectionMatrix.elements[5]);
    for (const car of cars) {
      if (!car.name) continue;
      let label = this.labels.get(car);
      if (!label) this.labels.set(car, (label = this.plate(car.name, car.paint)));
      _at.copy(car.car.position).y += L.above;
      const near = 1 - THREE.MathUtils.smoothstep(_at.distanceTo(player), L.near[0], L.near[1]);
      const seen = near > 0 && sightLift(this.field, camera.position, _at, L.sight) === 0;
      _screen.copy(_at).project(camera);
      const onScreen = _screen.z < 1 && Math.abs(_screen.x) < 1.2 && Math.abs(_screen.y) < 1.2;
      const goal = seen && onScreen ? near : 0;
      label.opacity += (goal - label.opacity) * (1 - Math.exp(-L.fade * dt));
      const { sprite } = label;
      sprite.visible = label.opacity > 0.01;
      sprite.material.opacity = label.opacity;
      sprite.position.copy(_at);
      sprite.scale.set(label.width * perPixel, L.height * perPixel, 1);
    }
  }

  /** A plate for `name`, with a bar of `paint` (see LABELS). */
  private plate(name: string, paint: string): Label {
    const L = LABELS;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    context.font = L.font;
    const width = Math.ceil(L.pad[0] + L.bar[0] + L.gap + context.measureText(name).width + L.pad[1]);
    const ratio = this.pixelRatio();
    canvas.width = Math.ceil(width * ratio);
    canvas.height = Math.ceil(L.height * ratio);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.fillStyle = L.background;
    context.fillRect(0, 0, width, L.height);
    context.fillStyle = paint;
    context.fillRect(L.pad[0], (L.height - L.bar[1]) / 2, L.bar[0], L.bar[1]);
    context.font = L.font;
    context.fillStyle = L.ink;
    context.textBaseline = 'middle';
    context.fillText(name, L.pad[0] + L.bar[0] + L.gap, L.height / 2 + 1);
    const material = new THREE.SpriteMaterial({ map: texture, sizeAttenuation: false, transparent: true, depthWrite: false, toneMapped: false, fog: false, opacity: 0 });
    const sprite = new THREE.Sprite(material);
    // Anchored at its bottom middle, over the car.
    sprite.center.set(0.5, 0);
    sprite.renderOrder = L.renderOrder;
    sprite.visible = false;
    this.group.add(sprite);
    return { sprite, width, opacity: 0 };
  }
}
