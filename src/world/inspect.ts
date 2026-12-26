import * as THREE from 'three';
import { SNOW_KIND_NAMES, SNOW_PACK, type SnowKind } from './biome';
import { DUNES } from './dunes';
import type { EnvSample } from './environment';
import { KICKER_HEIGHT, type TerrainField } from './terrainField';

/**
 * Dev inspection view: the terrain coloured by what shapes it instead of by its ground cover.
 * - landforms: valley lines, floors, flanks and ridge tops, with 5 m contour lines;
 * - layers: what is laid over the landform (moguls, kicker ridges, drops, launch humps; in the
 *   desert the big and medium dunes and the long descents);
 * - steepness: the slope of each face, in bands;
 * - moisture, curvature, exposure: the ground's environment (see Environment), as colour scales;
 * - sand: how soft the sand is (firm, wind-packed .. loose, what grip and rolling resistance follow),
 *   hued by why it's loose (see Biome.sandLooseness);
 * - snow: how the snow lies (see Biome.snowPack): hued by its kinds, paler where it's shallow.
 */
export type InspectMode = 'landforms' | 'layers' | 'steepness' | 'moisture' | 'curvature' | 'exposure' | 'sand' | 'snow';

/** In the order I steps through them (Shift+I steps back, so from off it goes straight to the last). */
export const INSPECT_MODES: readonly InspectMode[] = ['landforms', 'layers', 'steepness', 'moisture', 'exposure', 'curvature', 'sand', 'snow'];

interface LegendEntry {
  colour: string;
  label: string;
}

const C = {
  valleyLine: '#1f4fa8',
  valleyFloor: '#6c9be0',
  lowerFlank: '#6fc1b0',
  upperFlank: '#d2d36c',
  ridgeTop: '#e0893a',
  gully: '#3d6f6a',
  ledge: '#a58fd6',
  openSlope: '#d6d0bf',
  base: '#cfcfc8',
  moguls: '#8f8f88',
  kicker: '#e8c547',
  dropFace: '#8a4fd0',
  hump: '#d8443a',
  setValley: '#3fb6c9',
  setHill: '#a8743f',
  bigDune: '#d9893a',
  mediumDune: '#4fae8f',
  descentFace: '#3050b0',
  duneCalm: '#c4cbe6',
  plain: '#7fc4b4',
  steep0: '#9fd4a0',
  steep15: '#d9e27a',
  steep25: '#f0c04a',
  steep30: '#ec8a3a',
  steep35: '#d8443a',
  dry: '#c9a66b',
  middling: '#d8d8cc',
  wet: '#2f6fb3',
  convex: '#d8643a',
  flat: '#d8d8cc',
  concave: '#3a74c9',
  sunny: '#f0b43c',
  shaded: '#4a5a9a',
  noSand: '#8f8f88',
  firm: '#ece6d4',
  looseLee: '#3a74c9',
  looseCrest: '#e0893a',
  looseSteep: '#c8388a',
  loosePatch: '#4fa65a',
  noSnow: '#8f8f88',
  snowShallow: '#eeeeea',
};

/** The snow view's hue per kind (see Biome.snowPack). */
const SNOW_HUES: Record<SnowKind, string> = {
  powder: '#3a74c9',
  loaded: '#2fa89a',
  crust: '#e0a23a',
  scoured: '#8a6fb0',
  ice: '#5fd0e8',
  slush: '#8a6a4a',
};
/** The snow view shows a kind at full strength from this depth (m); shallower is paler. */
const SNOW_FULL_DEPTH = 1;

/** Legends for the HUD, per mode. */
export const INSPECT_LEGENDS: Record<InspectMode, { title: string; entries: LegendEntry[] }> = {
  landforms: {
    title: 'Landforms',
    entries: [
      { colour: C.valleyLine, label: 'valley line' },
      { colour: C.valleyFloor, label: 'valley floor' },
      { colour: C.lowerFlank, label: 'flank, low' },
      { colour: C.upperFlank, label: 'flank, high' },
      { colour: C.ridgeTop, label: 'ridge top' },
      { colour: C.ledge, label: 'ledge' },
      { colour: C.gully, label: 'gully (darker = deeper)' },
      { colour: C.openSlope, label: 'open slope (no valley)' },
      { colour: '#555', label: 'contour every 5 m' },
    ],
  },
  layers: {
    title: 'Layers',
    entries: [
      { colour: C.base, label: 'mogul top' },
      { colour: C.moguls, label: 'mogul hollow' },
      { colour: C.kicker, label: 'kicker ridge' },
      { colour: C.dropFace, label: 'drop' },
      { colour: C.hump, label: 'launch hump / ramp' },
      { colour: C.setValley, label: 'set-piece valley (varied)' },
      { colour: C.setHill, label: 'set-piece hill (varied)' },
      { colour: C.bigDune, label: 'big dune (stronger = taller)' },
      { colour: C.mediumDune, label: 'medium dune (stronger = taller)' },
      { colour: C.descentFace, label: 'descent (stronger = steeper)' },
      { colour: C.duneCalm, label: 'dunes smoothed away (descent)' },
      { colour: C.plain, label: 'plain' },
    ],
  },
  steepness: {
    title: 'Steepness',
    entries: [
      { colour: C.steep0, label: 'under 15°' },
      { colour: C.steep15, label: '15–25°' },
      { colour: C.steep25, label: '25–30°' },
      { colour: C.steep30, label: '30–35°' },
      { colour: C.steep35, label: 'over 35°' },
    ],
  },
  moisture: {
    title: 'Moisture',
    entries: [
      { colour: C.dry, label: 'dry (ridges, convex edges)' },
      { colour: C.middling, label: 'middling' },
      { colour: C.wet, label: 'wet (floors, gullies, hollows)' },
    ],
  },
  curvature: {
    title: 'Curvature',
    entries: [
      { colour: C.convex, label: 'convex (crests, edges, ribs)' },
      { colour: C.flat, label: 'even' },
      { colour: C.concave, label: 'concave (hollows, grooves)' },
    ],
  },
  exposure: {
    title: 'Sun exposure',
    entries: [
      { colour: C.sunny, label: 'turned toward the sun' },
      { colour: C.middling, label: 'like the plain slope' },
      { colour: C.shaded, label: 'turned away' },
    ],
  },
  sand: {
    title: 'Sand',
    entries: [
      { colour: C.firm, label: 'firm (wind-packed)' },
      { colour: C.looseLee, label: 'loose: lee side' },
      { colour: C.looseCrest, label: 'loose: crest' },
      { colour: C.looseSteep, label: 'loose: steep face' },
      { colour: C.loosePatch, label: 'loose: patch' },
      { colour: C.noSand, label: 'no sand' },
    ],
  },
  snow: {
    title: 'Snow',
    entries: [
      ...(Object.keys(SNOW_HUES) as SnowKind[]).map((k) => ({ colour: SNOW_HUES[k], label: `${SNOW_KIND_NAMES[k]} (soft ${SNOW_PACK.softness[k]})` })),
      { colour: C.snowShallow, label: `paler = shallower (full from ${SNOW_FULL_DEPTH * 100} cm)` },
      { colour: C.noSnow, label: 'no snow' },
    ],
  },
};

const col = Object.fromEntries(Object.entries(C).map(([k, v]) => [k, new THREE.Color(v)])) as Record<keyof typeof C, THREE.Color>;
/**
 * The plain mountain slope already faces the sun (exposure ≈0.7, measured median), so the exposure
 * view centres on that and shows faces turned toward or away from the sun relative to it.
 */
const PLAIN_EXPOSURE = 0.7;
const EXPOSURE_RANGE = 0.35;
/** Contour interval (m) in the landforms view. */
const CONTOUR = 5;
/** A valley shallower than this (m) is too faint to count: the ground counts as open slope. */
const FAINT_VALLEY = 8;
/** Ledge strength (0..1) from which a flank is marked as ledge. */
const LEDGE_MARK = 0.5;
/** Gully groove depth (m) shown at full colour. */
const GULLY_MARK = 1.5;
/** Ground within this height (m) of the ridge tops counts as ridge top. */
const RIDGE_TOP = 1.5;
/** A descent's face is marked from this steepness (rise over run, on top of the slope's), at full colour by `DESCENT_FULL`. */
const DESCENT_MARK = 0.05;
const DESCENT_FULL = 0.5;

/** Colours a terrain face (corners a, b, c, with this normal) for the inspection view. */
export function inspectColour(
  field: TerrainField,
  mode: InspectMode,
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  normal: THREE.Vector3,
  env: EnvSample,
  out: THREE.Color,
): THREE.Color {
  const x = (a.x + b.x + c.x) / 3;
  const z = (a.z + b.z + c.z) / 3;
  if (mode === 'steepness') {
    const deg = (Math.acos(Math.min(1, normal.y)) * 180) / Math.PI;
    return out.copy(deg < 15 ? col.steep0 : deg < 25 ? col.steep15 : deg < 30 ? col.steep25 : deg < 35 ? col.steep30 : col.steep35);
  }

  if (mode === 'moisture') return scale(col.dry, col.middling, col.wet, env.moisture * 2 - 1, out);
  if (mode === 'curvature') return scale(col.concave, col.flat, col.convex, env.curvature, out);
  if (mode === 'exposure') return scale(col.shaded, col.middling, col.sunny, (env.exposure - PLAIN_EXPOSURE) / EXPOSURE_RANGE, out);

  if (mode === 'sand') return sandColour(field, x, z, out);
  if (mode === 'snow') return snowColour(field, x, z, out);

  if (mode === 'layers') {
    const s = field.surface(x, z);
    out.copy(col.moguls).lerp(col.base, THREE.MathUtils.clamp(0.5 + s.moguls / 3, 0, 1));
    if (s.kickers > 0.3) out.lerp(col.kicker, Math.min(1, 0.35 + s.kickers / KICKER_HEIGHT));
    const p = field.features.parts(x, z);
    const dropSlope = (field.features.parts(x, z + 1).drop - field.features.parts(x, z - 1).drop) / 2;
    if (p.bell < -0.5) out.copy(col.setValley);
    if (p.bell > 0.5) out.copy(col.setHill);
    if (dropSlope > 0.03) out.copy(col.dropFace);
    if (p.lip > 0.15) out.copy(col.hump);
    desertLayers(field, x, z, out);
    out.lerp(col.plain, 0.8 * field.plains.calm(x, z));
    return out;
  }

  const spot = field.landforms.inspect(x, z);
  if (spot.depth < FAINT_VALLEY) out.copy(col.openSlope);
  else if (spot.below < RIDGE_TOP) out.copy(col.ridgeTop);
  else if (spot.fromLine < 2.5) out.copy(col.valleyLine);
  else if (spot.flank < 0) out.copy(col.valleyFloor);
  else out.copy(col.lowerFlank).lerp(col.upperFlank, Math.min(1, spot.flank));
  if (spot.ledge > LEDGE_MARK && spot.depth >= FAINT_VALLEY) out.copy(col.ledge);
  // Gully grooves shade in over the landform colour: full colour at GULLY_MARK m deep.
  if (spot.gully < 0) out.lerp(col.gully, Math.min(1, -spot.gully / GULLY_MARK));
  // Contours of the smooth landform (moguls left out), so the lines run clean.
  const ha = field.landform(a.x, a.z);
  const hb = field.landform(b.x, b.z);
  const hc = field.landform(c.x, c.z);
  if (Math.floor(Math.min(ha, hb, hc) / CONTOUR) !== Math.floor(Math.max(ha, hb, hc) / CONTOUR)) out.multiplyScalar(0.55);
  return out;
}

/**
 * The desert's layers over the rest: the dunes as they've grown in (each kind stronger the taller
 * it stands), where a descent smooths them away, and the descents' faces (stronger the steeper).
 */
function desertLayers(field: TerrainField, x: number, z: number, out: THREE.Color): void {
  const share = field.dunes.share(z);
  if (share > 0) {
    const d = field.dunes.parts(x, z);
    const keep = share * (1 - d.calm);
    const big = d.big * keep;
    const medium = d.medium * keep;
    if (big > 0.3) out.lerp(col.bigDune, Math.min(1, 0.3 + (0.7 * big) / DUNES.big.height[1]));
    if (medium > 0.2) out.lerp(col.mediumDune, Math.min(1, 0.3 + (0.7 * medium) / DUNES.medium.height[1]));
    if (d.calm > 0.02) out.lerp(col.duneCalm, 0.8 * d.calm);
  }
  // Downhill is −z: on a descent's face the height it takes off grows that way.
  const steep = (field.descents.height(x, z + 1) - field.descents.height(x, z - 1)) / 2;
  if (steep > DESCENT_MARK) out.lerp(col.descentFace, Math.min(1, 0.4 + (0.6 * steep) / DESCENT_FULL));
}

const _hue = new THREE.Color();

/**
 * Sand from firm (pale) to loose (full colour), hued by why it's loose: each reason's hue weighed by
 * how loose it makes the sand. As the car samples it (see TerrainField.sandLooseness).
 */
function sandColour(field: TerrainField, x: number, z: number, out: THREE.Color): THREE.Color {
  const s = field.sandLooseness(x, z);
  if (!s) return out.copy(col.noSand);
  const patch = Math.max(0, s.patch);
  const weight = s.lee + s.crest + s.steep + patch;
  if (weight <= 0) return out.copy(col.firm);
  _hue.r = (col.looseLee.r * s.lee + col.looseCrest.r * s.crest + col.looseSteep.r * s.steep + col.loosePatch.r * patch) / weight;
  _hue.g = (col.looseLee.g * s.lee + col.looseCrest.g * s.crest + col.looseSteep.g * s.steep + col.loosePatch.g * patch) / weight;
  _hue.b = (col.looseLee.b * s.lee + col.looseCrest.b * s.crest + col.looseSteep.b * s.steep + col.loosePatch.b * patch) / weight;
  return out.copy(col.firm).lerp(_hue, s.total);
}

const snowHue = Object.fromEntries(Object.entries(SNOW_HUES).map(([k, v]) => [k, new THREE.Color(v)])) as Record<SnowKind, THREE.Color>;

/**
 * Snow hued by its kinds (each kind's hue weighed by its share), from pale where it's shallow to
 * full colour at SNOW_FULL_DEPTH. As the car samples it (see TerrainField.snowPack).
 */
function snowColour(field: TerrainField, x: number, z: number, out: THREE.Color): THREE.Color {
  const pack = field.snowPack(x, z);
  if (!pack) return out.copy(col.noSnow);
  _hue.setRGB(0, 0, 0);
  for (const k of Object.keys(snowHue) as SnowKind[]) {
    _hue.r += snowHue[k].r * pack[k];
    _hue.g += snowHue[k].g * pack[k];
    _hue.b += snowHue[k].b * pack[k];
  }
  return out.copy(col.snowShallow).lerp(_hue, Math.min(1, pack.depth / SNOW_FULL_DEPTH));
}

/** A three-colour scale: low at −1, mid at 0, high at 1. */
function scale(low: THREE.Color, mid: THREE.Color, high: THREE.Color, t: number, out: THREE.Color): THREE.Color {
  return t < 0 ? out.copy(mid).lerp(low, Math.min(1, -t)) : out.copy(mid).lerp(high, Math.min(1, t));
}
