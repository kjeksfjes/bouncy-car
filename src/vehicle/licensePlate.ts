import * as THREE from 'three';

/**
 * A license plate, laid out as an American one of 1977: raised rim and number, the slogan between
 * the two bolts at the top, the year's sticker in the corner. In shares of the plate's height, from
 * its middle: the `rim` along its edge (its width, and how far it stands out), the bolts (`x`, `y`,
 * radius, how far they stand out), and what's printed on it (a thin `line` just inside the rim, its
 * `inset` from the edge; `slogan`, `number`, `sticker`: middle and size; the number is squeezed to at
 * most `width`, and moved down a little to leave room for the slogan). The sheet is `sheet` m thick.
 * Placed by eye; a real one is 12 × 6 inches, its bolt holes 7 inches apart.
 */
const PLATE = {
  sheet: 0.003,
  rim: { width: 0.035, proud: 0.014 },
  line: { inset: 0.055, width: 0.016, radius: 0.05 },
  bolt: { x: 0.585, y: 0.35, radius: 0.04, proud: 0.03 },
  slogan: { text: 'HIGH COUNTRY', y: 0.35, size: 0.13, spacing: 0.02 },
  number: { y: -0.08, size: 0.74, width: 1.72 },
  sticker: { text: '77', x: 0.78, y: 0.335, width: 0.26, height: 0.16, size: 0.15 },
  font: "600 100px 'Barlow Semi Condensed'",
  ground: '#e6e1cc',
  ink: '#1d2f5e',
  stickerGround: '#c8452c',
  stickerInk: '#f6f1e2',
  /** The picture's height (px); it's twice as wide. */
  pixels: 256,
};

/** What the player's car has on its plates. */
export const OWN_PLATE = 'BOUNCY';

/** Letters an ordinary number is made of: no vowels, so it never spells anything, nor those that look like digits. */
const LETTERS = 'BCDFGHJKLMNPRSTVWXYZ';

/** An ordinary number, as KRT 482. */
export function randomPlate(): string {
  const pick = (from: string) => from[Math.floor(Math.random() * from.length)];
  return `${pick(LETTERS)}${pick(LETTERS)}${pick(LETTERS)} ${100 + Math.floor(Math.random() * 900)}`;
}

/** A picture of a plate with `number` on it (see PLATE); without its lettering until the font has loaded. */
export function plateTexture(number: string): THREE.CanvasTexture {
  const P = PLATE;
  const canvas = document.createElement('canvas');
  canvas.width = P.pixels * 2;
  canvas.height = P.pixels;
  const context = canvas.getContext('2d')!;
  context.fillStyle = P.ground;
  context.fillRect(0, 0, canvas.width, canvas.height);
  // From here on in shares of the plate's height, from its middle, y up.
  const at = (x: number, y: number) => [(x + 1) * P.pixels, (0.5 - y) * P.pixels] as const;
  context.strokeStyle = P.ink;
  context.lineWidth = P.line.width * P.pixels;
  context.beginPath();
  context.roundRect(...at(-1 + P.line.inset, 0.5 - P.line.inset), (2 - 2 * P.line.inset) * P.pixels, (1 - 2 * P.line.inset) * P.pixels, P.line.radius * P.pixels);
  context.stroke();
  const S = P.sticker;
  context.fillStyle = P.stickerGround;
  context.fillRect(...at(S.x - S.width / 2, S.y + S.height / 2), S.width * P.pixels, S.height * P.pixels);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  // Mostly seen at a slant, from behind and above.
  texture.anisotropy = 8;

  /** Writes `text` centred on (x, y), its capitals (0.7 of the font's size) in the middle of the line, squeezed to `width`. */
  const write = (text: string, x: number, y: number, size: number, ink: string, spacing = 0, width = Infinity) => {
    const scale = (size * P.pixels) / 100;
    context.save();
    context.translate(...at(x, y));
    context.font = P.font;
    context.letterSpacing = `${(spacing / size) * 100}px`;
    const wide = context.measureText(text).width * scale;
    context.scale(scale * Math.min(1, (width * P.pixels) / wide), scale);
    context.textAlign = 'center';
    context.textBaseline = 'alphabetic';
    context.fillStyle = ink;
    context.fillText(text, 0, 35);
    context.restore();
  };
  document.fonts.load(P.font).then(() => {
    write(P.slogan.text, 0, P.slogan.y, P.slogan.size, P.ink, P.slogan.spacing);
    write(number, 0, P.number.y, P.number.size, P.ink, 0, P.number.width);
    write(S.text, S.x, S.y, S.size, P.stickerInk);
    texture.needsUpdate = true;
  });
  return texture;
}

/** A rounded rectangle round the origin, `inset` m inside a `width` × `height` one with corners of `radius`. */
function outline(width: number, height: number, radius: number, inset = 0): THREE.Shape {
  const x = width / 2 - inset;
  const y = height / 2 - inset;
  const r = Math.max(radius - inset, 0.001);
  const shape = new THREE.Shape();
  shape.absarc(x - r, y - r, r, 0, Math.PI / 2);
  shape.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI);
  shape.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5);
  shape.absarc(x - r, -y + r, r, Math.PI * 1.5, Math.PI * 2);
  shape.closePath();
  return shape;
}

/**
 * A plate's solids, facing +Z round the origin (its front at z = 0): what the picture lies on (the
 * sheet with its rim) and the bolts. Indexed, as three's own boxes are, so they merge with them.
 */
export function plateSolids(width: number, height: number, radius: number): { sheet: THREE.BufferGeometry[]; bolts: THREE.BufferGeometry[] } {
  const P = PLATE;
  const extrude = (shape: THREE.Shape, depth: number, from: number) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 4 }).translate(0, 0, from);
    const pos = g.getAttribute('position');
    // The picture lies flat over the whole of it.
    const uv = g.getAttribute('uv');
    for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / width + 0.5, pos.getY(i) / height + 0.5);
    g.setIndex(Array.from({ length: pos.count }, (_, i) => i));
    return g;
  };
  const rim = outline(width, height, radius);
  rim.holes.push(outline(width, height, radius, P.rim.width * height));
  const bolts = [-1, 1].map((side) => {
    const r = P.bolt.radius * height;
    const proud = P.bolt.proud * height;
    return new THREE.CylinderGeometry(r * 0.8, r, proud, 8).rotateX(Math.PI / 2).translate(side * P.bolt.x * height, P.bolt.y * height, proud / 2);
  });
  return { sheet: [extrude(outline(width, height, radius), P.sheet, -P.sheet), extrude(rim, P.rim.proud * height, 0)], bolts };
}
