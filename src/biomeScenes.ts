/**
 * A small flat picture of each biome, for the pause card's list of starts (see PauseMenu), in the
 * order of BIOMES. Drawn on 36 × 20, in the colours of the ground there.
 */
const SCENES: readonly string[] = [
  // Snowy mountain: two peaks, their far sides in shade.
  '<path fill="#a9c3dd" d="M0 0h36v20H0z"/><path fill="#f6f9fc" d="M0 17 11 5l5 6 7-8 13 14v3H0z"/><path fill="#cddae8" d="m11 5 5 6-3 9H9l3-7zM23 3l13 14v3H25l1-8z"/>',
  // Snowy forest: firs on a white slope.
  '<path fill="#bccfe1" d="M0 0h36v20H0z"/><path fill="#f1f5fa" d="m0 12 36 4v4H0z"/><path fill="#4d6f63" d="m7 3 4 12H3zM18 5l4 12h-8zM29 4l4 13h-8z"/><path fill="#365348" d="m7 3 4 12H7zM18 5l4 12h-4zM29 4l4 13h-4z"/>',
  // Thaw: the last snow lying in patches on green ground.
  '<path fill="#b9d0e3" d="M0 0h36v20H0z"/><path fill="#7d9a5a" d="m0 9 14-2 22 5v8H0z"/><path fill="#f1f5fa" d="m2 10 9-2 5 2-6 2zM17 14l8-2 8 2-7 2zM4 17l7-2 4 2-5 2z"/><path fill="#646872" d="m24 10 3-3 4 2 1 3z"/>',
  // Grassland: green hills and a round tree.
  '<path fill="#a5cbe9" d="M0 0h36v20H0z"/><path fill="#83ad5a" d="M0 13 13 8l23 6v6H0z"/><path fill="#5a8e3e" d="m0 18 20-5 16 3v4H0z"/><path fill="#6b4f38" d="M26 10h1.6v5H26z"/><path fill="#47752f" d="m22 8 2-4 4-1 4 4-2 4h-6z"/>',
  // Steppe: dry straw hills and a dead tree.
  '<path fill="#b4d1e8" d="M0 0h36v20H0z"/><path fill="#c9b775" d="m0 12 16-3 20 4v7H0z"/><path fill="#a49a63" d="m0 17 14-2 22 3v2H0z"/><path fill="none" stroke="#6d5a47" stroke-width="1.3" d="M10 16V5M10 10 6 6M10 8l4-4"/>',
  // Desert: dunes, their lee sides in shade, and a cactus.
  '<path fill="#b8d4ec" d="M0 0h36v20H0z"/><path fill="#e0ad6c" d="M0 14 12 7l10 7 6-3 8 4v5H0z"/><path fill="#c48b4d" d="m12 7 10 7-9 6H9zM28 11l8 4v5h-9z"/><path fill="none" stroke="#567a48" stroke-width="2" d="M29 17V5M25.5 7v3.5H29M32.5 6v3H29"/>',
];

/** The picture of the biome at `index` in BIOMES. */
export function biomeScene(index: number): string {
  return `<svg class="scene" viewBox="0 0 36 20" aria-hidden="true">${SCENES[index]}</svg>`;
}
