import RAPIER from '@dimforge/rapier3d-compat';
// The HUD's typeface, served with the game (Latin only).
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow/latin-700.css';
import '@fontsource/barlow-semi-condensed/latin-400.css';
import '@fontsource/barlow-semi-condensed/latin-500.css';
// The panels' headings.
import '@fontsource/barlow-semi-condensed/latin-600.css';
// The pause card's heading.
import '@fontsource/barlow-semi-condensed/latin-800.css';
// The car names come from a list with accented letters too.
import '@fontsource/barlow-semi-condensed/latin-ext-400.css';
import '@fontsource/barlow-semi-condensed/latin-ext-500.css';
import { DEV_FROM_URL } from './constants';
import { Game } from './game';

declare global {
  interface Window {
    /** Dev-only handle for debugging and smoke tests. */
    __bouncy?: Game;
  }
}

const DEFAULT_SEED = 1977;

async function main(): Promise<void> {
  await RAPIER.init();
  const params = new URLSearchParams(location.search);
  const seedParam = params.get('seed');
  const seed = seedParam === null ? DEFAULT_SEED : Number(seedParam);
  // Dev builds, or ?dev: ?start=4000 spawns 4 km downhill, to get to the lower biomes quickly.
  const spawnParams = import.meta.env.DEV || DEV_FROM_URL;
  const start = spawnParams ? Number(params.get('start') ?? 0) : 0;
  // Dev only: ?terrain=varied switches to the varied set pieces (hills, valleys, kickers).
  const terrain = import.meta.env.DEV && params.get('terrain') === 'varied' ? 'varied' : 'classic';
  // The same: ?x=-120 spawns that far across the slope (dev mode shows start= and x= in the HUD).
  const startX = spawnParams ? Number(params.get('x') ?? 0) : 0;
  const game = new Game(document.getElementById('app')!, seed, start, terrain, startX);
  if (import.meta.env.DEV) window.__bouncy = game;
  document.getElementById('loading')!.remove();
  game.start();
}

main();
