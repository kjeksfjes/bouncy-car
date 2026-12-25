import { ENGINE_LAYERS, engineLab, resetEngineLab, type EngineLayer } from './audio/engineLab';

const LAYER_NAMES: Record<EngineLayer, string> = {
  body: 'Body (weight)',
  bark: 'Bark (growl and roar)',
  knock: 'Knock (failing engine)',
};

/** Dev: the panel for hearing the player's engine at chosen revs, load and throttle, layer by layer (see engineLab). */
export class EngineLabPanel {
  private root: HTMLElement | null = null;

  toggle(): void {
    if (this.root) this.close();
    else this.open();
  }

  /** Closes it and gives the engine back to the car. */
  close(): void {
    this.root?.remove();
    this.root = null;
    resetEngineLab();
  }

  private open(): void {
    const root = (this.root = document.createElement('div'));
    root.style.cssText =
      'position:fixed;right:16px;top:50%;transform:translateY(-50%);z-index:20;width:270px;padding:14px 16px;border-radius:var(--radius);background:rgb(255 255 255 / 0.9);color:var(--ink);font:500 13px Barlow,sans-serif;display:grid;gap:8px';
    const now = document.createElement('div');
    now.style.cssText = 'font-variant-numeric:tabular-nums;font-weight:600';
    root.append(now);
    this.slider('Revs', 700, 6000, 10, 'rpm');
    this.slider('Load', 0, 1, 0.01, 'load');
    this.slider('Throttle', 0, 1, 0.01, 'throttle');
    this.check('Neutral (rev freely)', false, (on) => (engineLab.neutral = on));
    for (const layer of ENGINE_LAYERS) this.check(LAYER_NAMES[layer], true, (on) => (engineLab.layers[layer] = on));
    // Driving keys go to the car, not to the control clicked last.
    root.addEventListener('change', () => (document.activeElement as HTMLElement | null)?.blur());
    document.body.append(root);
    const show = () => {
      if (this.root !== root) return;
      const engine = engineLab.now;
      now.textContent = engine
        ? `Gear ${engine.gear + 1} · ${Math.round(engine.rpm)} rpm · load ${engine.load.toFixed(2)} · braking ${engine.overrun.toFixed(2)}`
        : 'Only works on the standard engine';
      requestAnimationFrame(show);
    };
    show();
  }

  /** A slider that holds its value while ticked, and otherwise leaves it to the car. */
  private slider(name: string, min: number, max: number, step: number, key: 'rpm' | 'load' | 'throttle'): void {
    const range = document.createElement('input');
    Object.assign(range, { type: 'range', min: `${min}`, max: `${max}`, step: `${step}`, value: `${min}` });
    range.style.width = '100%';
    const box = this.check(`Hold ${name.toLowerCase()}`, false, (on) => (engineLab[key] = on ? range.valueAsNumber : null));
    range.addEventListener('input', () => {
      box.checked = true;
      engineLab[key] = range.valueAsNumber;
    });
    this.root!.append(range);
  }

  private check(name: string, checked: boolean, set: (on: boolean) => void): HTMLInputElement {
    const label = document.createElement('label');
    label.style.cssText = 'display:flex;gap:8px;align-items:center';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = checked;
    box.addEventListener('change', () => set(box.checked));
    label.append(box, name);
    this.root!.append(label);
    return box;
  }
}
