/// <reference lib="webworker" />
/**
 * The terrain worker: works out terrain chunks' data (see chunkData) off the main thread, so
 * streaming the ground in doesn't cost the frame it lands in (a desert chunk is ≈13 ms of exact
 * dune heights, softness and colours). It keeps its own terrain field, built from the same recipe
 * as the main thread's and changed as it is (see ToWorker), and answers each chunk in turn.
 */
import { applySandColours, DESERT_LOOKS } from '../render/desertLook';
import { chunkBuffers, chunkData, type FromWorker, type ToWorker } from './chunkData';
import { TerrainField } from './terrainField';

let field: TerrainField | null = null;

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === 'init') {
    applySandColours(DESERT_LOOKS[m.look]);
    field = new TerrainField(m.seed, m.preset, m.descentStyle);
    return;
  }
  if (!field) throw new Error(`Terrain worker: '${m.type}' before 'init'`);
  if (m.type === 'shift') {
    // As Game.startNextBiome does to the main thread's field.
    field.biome.shift(m.from, m.amount, m.ramp);
    field.landmarks.invalidate();
  } else if (m.type === 'look') {
    applySandColours(DESERT_LOOKS[m.look]);
  } else {
    const data = chunkData(field, m.cx, m.cz);
    const reply: FromWorker = { type: 'chunk', version: m.version, data };
    self.postMessage(reply, chunkBuffers(data));
  }
};
