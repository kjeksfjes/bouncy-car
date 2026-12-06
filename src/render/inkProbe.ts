import type * as THREE from 'three';

/**
 * How the HUD's ink follows the scene behind it, as a light/dark mode: a few times a second, the
 * rendered frame is read at a grid of points behind each piece of HUD that stands on the scene
 * (no card or box of its own), and it turns white (class `light-ink`, see index.html) when white
 * would stand out more there than the dark ink, and back when the dark would.
 *
 * Which stands out more is by contrast ratio (WCAG 2: (L1 + 0.05) / (L2 + 0.05)): against the HUD's
 * dark ink #1d2733 (luminance ≈0.019) and white, the two are even on a backdrop of luminance ≈0.22.
 * It turns white below `toLight` and dark again above `toDark`, so it doesn't flicker on a backdrop
 * near the middle. `every` s between reads; each target is read at `grid` [across, down] points.
 */
const PROBE = {
  every: 0.25,
  grid: [5, 3] as const,
  toLight: 0.17,
  toDark: 0.28,
};

/** A piece of HUD whose ink follows its backdrop. */
export interface InkTarget {
  /** Gets the class `light-ink` while the backdrop is dark. */
  el: Element;
  /** Where to read behind it (CSS px, viewport), if not its own box; null to skip this read. */
  area?: () => DOMRect | null;
}

/**
 * Reads the backdrop behind each target from the frame just drawn (call `afterRender` right after
 * each render), without stalling: the pixels go to a buffer on the GPU, and are fetched on a later
 * frame once it signals they're there (WebGL 2 pixel-pack buffer and fence).
 */
export class InkProbe {
  private readonly gl: WebGL2RenderingContext;
  private readonly buffer: WebGLBuffer;
  private readonly bytes: Uint8Array;
  private pending: { sync: WebGLSync; counts: number[] } | null = null;
  private last = -Infinity;
  private readonly light: boolean[];
  /** The backdrop's luminance behind each target at the last read (for tuning `PROBE`). */
  private readonly luminance: number[];

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly targets: readonly InkTarget[],
  ) {
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.buffer = this.gl.createBuffer()!;
    this.bytes = new Uint8Array(targets.length * PROBE.grid[0] * PROBE.grid[1] * 4);
    this.light = targets.map(() => false);
    this.luminance = targets.map(() => NaN);
  }

  afterRender(): void {
    const gl = this.gl;
    if (this.pending) {
      if (gl.getSyncParameter(this.pending.sync, gl.SYNC_STATUS) !== gl.SIGNALED) return;
      gl.deleteSync(this.pending.sync);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.bytes);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      this.apply(this.pending.counts);
      this.pending = null;
    }
    const now = performance.now() / 1000;
    if (now - this.last < PROBE.every) return;
    this.last = now;
    this.read();
  }

  /** Queues reads of the points behind each target from the frame on screen (the default framebuffer). */
  private read(): void {
    const gl = this.gl;
    const canvas = this.renderer.domElement.getBoundingClientRect();
    const sx = gl.drawingBufferWidth / canvas.width;
    const sy = gl.drawingBufferHeight / canvas.height;
    const [nx, ny] = PROBE.grid;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, this.bytes.byteLength, gl.STREAM_READ);
    const counts: number[] = [];
    let offset = 0;
    for (const target of this.targets) {
      const area = target.area ? target.area() : target.el.getBoundingClientRect();
      let count = 0;
      if (area && area.width >= 1 && area.height >= 1) {
        for (let j = 0; j < ny; j++) {
          for (let i = 0; i < nx; i++) {
            const x = Math.floor((area.left + ((i + 0.5) / nx) * area.width - canvas.left) * sx);
            const y = Math.floor(gl.drawingBufferHeight - 1 - (area.top + ((j + 0.5) / ny) * area.height - canvas.top) * sy);
            if (x < 0 || y < 0 || x >= gl.drawingBufferWidth || y >= gl.drawingBufferHeight) continue;
            gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, offset + count * 4);
            count++;
          }
        }
      }
      counts.push(count);
      offset += nx * ny * 4;
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.pending = { sync: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!, counts };
    gl.flush();
  }

  /** Sets each target's ink from the mean luminance of the points read behind it. */
  private apply(counts: readonly number[]): void {
    const stride = PROBE.grid[0] * PROBE.grid[1] * 4;
    this.targets.forEach((target, t) => {
      const count = counts[t];
      if (count === 0) return;
      let sum = 0;
      for (let k = 0; k < count; k++) {
        const o = t * stride + k * 4;
        sum += 0.2126 * linear(this.bytes[o]) + 0.7152 * linear(this.bytes[o + 1]) + 0.0722 * linear(this.bytes[o + 2]);
      }
      const luminance = sum / count;
      this.luminance[t] = luminance;
      const light = this.light[t] ? luminance < PROBE.toDark : luminance < PROBE.toLight;
      if (light === this.light[t]) return;
      this.light[t] = light;
      target.el.classList.toggle('light-ink', light);
    });
  }
}

/** An sRGB channel (0..255) as linear light (0..1). */
function linear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}
