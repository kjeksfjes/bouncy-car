import * as THREE from 'three';
import { withBreak } from './smashedLens';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bendEnds, buildPanels, endShift, sample, sideHalfWidth, type Bumper, type CarBlueprint, type PanelMaterial, type Panels, type Plate } from './blueprint';
import type { CarConfig } from './carConfig';
import type { LightFixtureDef, LightKind } from './lights';
import { engineParts } from './engine';
import { BottleFluid } from './bottleFluid';
import { EngineMotion, fanBlur } from './engineMotion';
import { HoodHinges } from './hoodHinges';
import { hoodCarried } from './hoodLinkage';
import { bulge, withFilm } from './paneShine';
import { newWiped, Wipers } from './wipers';
import { plateSolids, plateTexture } from './licensePlate';
import { addGapAttributes, withGapShade } from './panelGaps';
import { addWearAttributes, paintWithWear } from './paintWear';
import { addDustAttribute, addSnowAttributes, withSnow } from './snowCover';
import { TyreWell } from './tyreWell';
import { withFixtureDust, withLampDust, withWheelDust } from './dustCover';
import { Linkage, underbodyParts } from './underbody';
import { softDotTexture } from '../render/smoke';
import { CAR_LID_ORDER, CAR_MARK } from '../render/groundOrder';

/**
 * The glow round a lit lamp (there's no bloom to give one): light falling on the body round the
 * lens, a soft patch lying flat on it in the lens's plane, `size` times the lens, added onto what's
 * there at `opacity` (at most). Drawn just in front of the body (so its facets don't cut it). The
 * brake lights glow faintly all the time and fully while braking (see Car.syncVisual); the
 * headlights, on all the time (as running lights), softly and warm.
 * Feel values.
 */
const BRAKE_GLOW = { colour: '#ff1a0a', size: { x: 1.4, y: 2.4 }, opacity: 0.6 };
const HEAD_GLOW = { colour: '#ffe2a8', size: 3.2, opacity: 0.45 };
/**
 * A taillight's inside, seen through its smashed lens (see lampInside), as a classic car's is: a
 * chrome housing (`housing`, as rough as `rough`) `depth` m deep behind the lens, its floor stepped
 * up in a raised panel (`panel`: its share of the floor's width and height, standing `panelRise`
 * m proud); two bulbs `bulb` m in radius (tail and brake: `bulbsAt`, shares of its half width out
 * either way from the middle), each in a socket `socket` m in radius and `socketLength` m long
 * through it, ringed (`ring` m thick), a wire (`wire` m thick) running from one down off the panel;
 * a screw boss in each corner (`boss` m in radius, `bossAt` shares of its half sizes out, a dark
 * screw hole in it), and a rib across over the panel (`rib`: m thick). Seen from outside (a lamp
 * knocked loose, hanging on its wire), the housing is dull stamped steel (`back`, as rough as
 * `backRough`, `backMetal` metallic: a mirror would only show the sky), its outside `backGap` m out
 * from its inside, with a rib stamped across it (`backRib` m wide and proud); through its floor
 * stick the bulbs' sockets (`socketBack` m long), each with its wire
 * (`backWire` m long) out of the back; and a mounting stud (`stud` m thick, `studLength` m long)
 * with its nut (`nut` m across, as thick as `nutHeight`) at each corner boss. Feel values.
 */
const LAMP_INSIDE = {
  depth: 0.018,
  housing: '#d4d6d8',
  rough: 0.22,
  back: '#9c9a96',
  backRough: 0.6,
  backMetal: 0.55,
  backGap: 0.002,
  backRib: 0.006,
  socketBack: 0.016,
  backWire: 0.045,
  stud: 0.0035,
  studLength: 0.014,
  nut: 0.007,
  nutHeight: 0.004,
  panel: [0.82, 0.62] as const,
  panelRise: 0.003,
  socket: 0.018,
  socketLength: 0.012,
  ring: 0.004,
  socketColour: '#8a8682',
  bulb: 0.015,
  bulbColour: '#efe9e0',
  bulbsAt: [-0.4, 0.35] as const,
  /**
   * The light through the whole lens comes from its bulbs: brightest in front of each (`hot` ×),
   * falling to `cool` × between and toward its ends, over `spread` of its half width round each.
   */
  hot: 1.9,
  cool: 0.25,
  spread: 0.28,
  wire: 0.003,
  wireColour: '#3a2a22',
  boss: 0.007,
  bossAt: [0.86, 0.7] as const,
  rib: 0.004,
  holeColour: '#141313',
};

/**
 * A round headlamp seen through its glass, drawn once and shared: a dark rim, the reflector
 * brightening toward the middle, the glass's faint rings and flutes, and the bulb's bright spot.
 */
let headlampLook: THREE.Texture | null = null;
let taillampLook: THREE.Texture | null = null;
let markerHoleLook: THREE.Texture | null = null;

/**
 * Lights a taillight lens `w` m wide from its bulbs (see LAMP_INSIDE.hot): its glow stronger in
 * front of each, weaker between and toward its ends. The lens's UVs are m from its middle (see
 * extrude); on top of what its shader already does (its dust).
 */
function withBulbLight(material: THREE.MeshStandardMaterial, w: number): void {
  const I = LAMP_INSIDE;
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey.bind(material);
  material.customProgramCacheKey = () => `${key()}-bulbLight`;
  const f = (n: number) => n.toFixed(4);
  const spots = I.bulbsAt.map((k) => f((k * w) / 2));
  const reach = f((I.spread * w) / 2);
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vBulbX;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBulbX = uv.x;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vBulbX;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
float bulbNear = 0.0;
${spots.map((x) => `bulbNear = max( bulbNear, exp( - pow( ( vBulbX - ${x} ) / ${reach}, 2.0 ) ) );`).join('\n')}
totalEmissiveRadiance *= mix( ${f(I.cool)}, ${f(I.hot)}, bulbNear );`,
      );
  };
}

/**
 * A taillight lens's moulded prisms (TAIL_PRISMS): a grid of small square facets, each lit along
 * its upper edge and shaded along its lower, as light catches its sloped faces; a tile of `cells`
 * × `cells` of them, repeated every `cell` × `cells` m across the lens (its UVs are in metres: see
 * extrude). White modulates the lens's own red.
 */
const TAIL_PRISMS = { cell: 0.015, cells: 4, light: 1, shade: 0.62, flat: 0.84 };

function taillampTexture(): THREE.Texture {
  if (taillampLook) return taillampLook;
  const P = TAIL_PRISMS;
  const px = 16;
  const n = px * P.cells;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const g = canvas.getContext('2d')!;
  const grey = (k: number) => `rgb(${Math.round(255 * k)} ${Math.round(255 * k)} ${Math.round(255 * k)})`;
  for (let i = 0; i < P.cells; i++) {
    for (let j = 0; j < P.cells; j++) {
      const x = i * px;
      const y = j * px;
      // A pyramid facet: top face lit, bottom shaded, sides between, a flat centre.
      const m = px / 2;
      const tri = (ax: number, ay: number, bx: number, by: number, k: number) => {
        g.fillStyle = grey(k);
        g.beginPath();
        g.moveTo(x + ax, y + ay);
        g.lineTo(x + bx, y + by);
        g.lineTo(x + m, y + m);
        g.closePath();
        g.fill();
      };
      tri(0, 0, px, 0, P.light);
      tri(px, 0, px, px, (P.light + P.shade) / 2 + 0.05);
      tri(px, px, 0, px, P.shade);
      tri(0, px, 0, 0, (P.light + P.shade) / 2 - 0.05);
      g.fillStyle = grey(P.flat);
      g.fillRect(x + m - 2, y + m - 2, 4, 4);
    }
  }
  taillampLook = new THREE.CanvasTexture(canvas);
  taillampLook.colorSpace = THREE.SRGBColorSpace;
  taillampLook.wrapS = taillampLook.wrapT = THREE.RepeatWrapping;
  taillampLook.repeat.setScalar(1 / (P.cell * P.cells));
  taillampLook.anisotropy = 4;
  return taillampLook;
}
/**
 * The hole a side marker leaves in the panel, across its whole patch (see SIDE_MARKER_HOLE): a
 * rounded slot, outside it see-through. Its edge is the panel's cut lip (`lip` of the patch's
 * height), inside it's dark, blackest under the upper lip, whose shadow falls in, and with the
 * bulb's holder (`holder`, its share of the height) in the middle. Colours by eye.
 */
const MARKER_HOLE_LOOK = { lip: 0.09, corner: 0.35, holder: 0.42, lipColour: '#4a4540', shade: ['#000000', '#141313', '#2a2826'], holderColour: '#3b3936' };

function markerHoleTexture(): THREE.Texture {
  if (markerHoleLook) return markerHoleLook;
  const L = MARKER_HOLE_LOOK;
  const w = 192;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d')!;
  const slot = (inset: number) => {
    g.beginPath();
    g.roundRect(inset, inset, w - 2 * inset, h - 2 * inset, Math.max(1, (h / 2 - inset) * L.corner * 2));
  };
  g.fillStyle = L.lipColour;
  slot(1);
  g.fill();
  const inside = g.createLinearGradient(0, 0, 0, h);
  L.shade.forEach((c, i) => inside.addColorStop(i / (L.shade.length - 1), c));
  g.fillStyle = inside;
  slot(1 + L.lip * h);
  g.fill();
  const r = (L.holder * h) / 2;
  g.fillStyle = L.holderColour;
  g.beginPath();
  g.arc(w / 2, h / 2, r, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#000000';
  g.beginPath();
  g.arc(w / 2, h / 2, r * 0.55, 0, Math.PI * 2);
  g.fill();
  markerHoleLook = new THREE.CanvasTexture(canvas);
  markerHoleLook.colorSpace = THREE.SRGBColorSpace;
  markerHoleLook.anisotropy = 4;
  return markerHoleLook;
}

function headlampTexture(): THREE.Texture {
  if (headlampLook) return headlampLook;
  const n = 128;
  const c = n / 2;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const g = canvas.getContext('2d')!;
  const reflector = g.createRadialGradient(c, c, 0, c, c, c);
  reflector.addColorStop(0, '#fffaf0');
  reflector.addColorStop(0.5, '#eee7d6');
  reflector.addColorStop(0.86, '#b9b1a0');
  reflector.addColorStop(0.94, '#77716a');
  reflector.addColorStop(1, '#4a4743');
  g.fillStyle = reflector;
  g.fillRect(0, 0, n, n);
  g.save();
  g.beginPath();
  g.arc(c, c, c * 0.88, 0, Math.PI * 2);
  g.clip();
  g.strokeStyle = 'rgb(90 80 60 / 0.3)';
  g.lineWidth = 1.5;
  for (const r of [0.22, 0.4, 0.58, 0.74]) {
    g.beginPath();
    g.arc(c, c, c * r, 0, Math.PI * 2);
    g.stroke();
  }
  g.strokeStyle = 'rgb(90 80 60 / 0.14)';
  for (let x = 6; x < n; x += 9) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, n);
    g.stroke();
  }
  g.restore();
  const bulb = g.createRadialGradient(c, c, 0, c, c, c * 0.2);
  bulb.addColorStop(0, 'rgb(255 255 255 / 1)');
  bulb.addColorStop(1, 'rgb(255 255 255 / 0)');
  g.fillStyle = bulb;
  g.fillRect(0, 0, n, n);
  headlampLook = new THREE.CanvasTexture(canvas);
  headlampLook.colorSpace = THREE.SRGBColorSpace;
  return headlampLook;
}

/** A dentable mesh on the car. Detachable pieces can be knocked off. */
export interface CarPiece {
  name: string;
  mesh: THREE.Mesh;
  /** Rest-state vertex positions (piece-local), as built. */
  original: Float32Array;
  /** Car-local position of the piece's origin as built (its mesh moves off the car once it breaks loose). */
  origin: THREE.Vector3;
  /** Doesn't crumple: the crush moves it as a whole, by the displacement at its origin (the engine). */
  rigid: boolean;
  /** Rest shape after crumple-zone crush (see Crush); dents are capped against it. */
  base: Float32Array;
  /** Car-local bounds at build time, for hit proximity. */
  bounds: THREE.Box3;
  detachable: boolean;
  /** Debris mass (kg) once it's knocked off without a hinge. */
  mass: number;
  /** Another piece this one is mounted on (mirrors on doors); it only takes hits while that one is closed. */
  rides?: string;
  /** closed = on the car and dentable; hinged = hanging on its hinge; gone = torn off. */
  state: 'closed' | 'hinged' | 'gone';
  hp: number;
  /** Where a detachable panel hangs once it breaks loose. */
  hinge?: HingeSpec;
  /** Set for glass panes, which crack and shatter instead of denting. */
  glass?: GlassPane;
}

export interface GlassPane {
  /** Planar UV projection of the pane (geometry-local), for placing the crack pattern. */
  u: THREE.Vector3;
  v: THREE.Vector3;
  min: THREE.Vector2;
  size: THREE.Vector2;
  /** The cracked material, once cracked. */
  cracked: THREE.Material | null;
  /** A pane that rides on another piece (door glass on its door) and shatters when that tears off. */
  follows?: string;
}

/** Tint of intact glass; cracked panes reuse it under the crack pattern. */
export const GLASS_TINT = '#1e2a33';
/** Per surface; solidified panes have two surfaces, so they look about twice as dark. */
export const GLASS_OPACITY = 0.45;

/** A revolute hinge in car-local space. Angles are relative to the closed position. */
export interface HingeSpec {
  anchor: THREE.Vector3;
  axis: THREE.Vector3;
  min: number;
  max: number;
  /** Panel mass (kg) once it hangs as its own body. */
  mass: number;
  /** Hinge friction (motor damping factor). */
  damping: number;
  /** The hood: how far [back, up] its hinges carry the hinge's line itself, swung open by `angle` (rad). Drawn only: the physics just swing it. */
  carried?: (angle: number) => readonly [z: number, y: number];
  /** Bumpers: the hinge flips to the far end when the anchor end is the one that's hit. */
  mirrorable?: boolean;
}

export interface WheelVisual {
  /** Positioned at the wheel centre; yaws for steering. */
  pivot: THREE.Group;
  /** Child of pivot; rolls about X. */
  spin: THREE.Group;
  /** Chrome cover on the outer face (child of spin); pops off on hard knocks. */
  hubcap: THREE.Mesh;
  /** This wheel's own tyre, steel and hubcap materials, for the dust on them (see withWheelDust). */
  dusty: THREE.Material[];
  /** Keeps its tyre from showing through its housing. */
  well: TyreWell;
}

export interface CarModel {
  root: THREE.Group;
  /** Its license plates' own material. */
  number: THREE.MeshStandardMaterial;
  /** The exhaust tips' mouths, left then right (car-local), and the way each points (unit). */
  exhaustMouths: { at: THREE.Vector3; dir: THREE.Vector3 }[];
  pieces: CarPiece[];
  wheels: WheelVisual[];
  lights: LightFixtureDef[];
  /** Lens material once a light is smashed, per kind. */
  smashedLens: Record<LightKind, THREE.Material>;
  /** The taillight lenses' own lamp, this car's alone, lit while it brakes (see Car.syncVisual). */
  brakeLight: THREE.MeshStandardMaterial;
  /** The headlight lenses' own lamp, this car's alone, lit while its headlights are on. */
  headLight: THREE.MeshStandardMaterial;
  /** The front signal lights' lenses', this car's alone, lit with the headlights (as parking lights). */
  signalLight: THREE.MeshStandardMaterial;
  /** The front lights' chrome rings, and the side markers' and signal lights' lenses, this car's own, for the dust at each end (see withFixtureDust). */
  dustyFixtures: { front: THREE.MeshStandardMaterial[]; back: THREE.MeshStandardMaterial[] };
  /** The tail- and signal lights' insides' own materials, each lamp's bulbs included (see lampInside), for disposal. */
  lampInsides: THREE.Material[];
  /** The linkage's steel and alloy, this car's own, for the dust under it. */
  dustyUnder: THREE.MeshStandardMaterial[];
  /**
   * A glow round each lamp, with its lens and the lens's lit material (it glows only while the lens
   * has that: not once smashed); the brake lights' faint all the time and full while braking (see
   * Car.syncVisual), the headlights' while on; `opacity`, its full strength.
   */
  lampGlows: { glow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>; lens: THREE.Mesh; lamp: THREE.Material; brake: boolean; opacity: number }[];
  /** Axle, driveshaft and A-arms that follow the wheels (see Linkage). */
  linkage: Linkage;
  /** Turns the fan, pulleys and belts, and rocks the engine on its mounts. */
  engineMotion: EngineMotion;
  hoodHinges: HoodHinges;
  wipers: Wipers;
  /** Moves the fluid in the coolant bottle and the washer tank. */
  bottleFluid: BottleFluid;
}

interface CarMaterials {
  paint: THREE.Material;
  /** The inside of painted panels in the engine bay and trunk: the paint in shade (see LINING). */
  lining: THREE.Material;
  /** The inside of the hood scoop: the paint, darker the further in (see panelShade). */
  throat: THREE.Material;
  /** The inside of painted panels round the cabin: dark trim. */
  trim: THREE.Material;
  /** Painted sheet metal in the engine bay (aprons, strut towers, radiator support): the lining's shade, evenly. */
  bay: THREE.Material;
  /** The edges rolled over into the gaps round the panels that open: the paint, darker the further in (see withGapShade). */
  gap: THREE.Material;
  glass: THREE.Material;
  /** The windshield's and the rear window's own glass (see paneShine). */
  windshield: THREE.Material;
  rearGlass: THREE.Material;
  chrome: THREE.Material;
  steel: THREE.Material;
  dark: THREE.Material;
  /**
   * Openings (the taillight and plate recesses, side marker sockets, headlight buckets, exhaust
   * mouths): dark, and neither snow nor dust settles in them (they're holes once a lamp is gone).
   */
  recess: THREE.Material;
  /** The nose's recessed surround and the grille's backing: dark; dust settles on them, snow doesn't. */
  surround: THREE.Material;
  /** An empty light socket: a hole, so unlit and near black (a lit dark face catches the sky's sheen). */
  hole: THREE.Material;
  /** The hole a side marker leaves (see markerHoleTexture): unlit as `hole`, see-through round its slot. */
  markerHole: THREE.Material;
  tire: THREE.Material;
  headlight: THREE.Material;
  taillight: THREE.Material;
  marker: THREE.Material;
  rearMarker: THREE.Material;
  signal: THREE.Material;
  /** Smashed lenses: a bare reflector bowl for headlights, unlit coloured plastic for the rest. */
  brokenHead: THREE.Material;
  brokenTail: THREE.Material;
  brokenMarker: THREE.Material;
  brokenSignal: THREE.Material;
  /** Engine: cast-iron block and oil pan, painted valve covers, bare aluminium (intake, air cleaner, alternator), heat-bleached headers. */
  engineBlock: THREE.Material;
  /** The wipers': satin black. */
  wiper: THREE.Material;
  valveCover: THREE.Material;
  aluminium: THREE.Material;
  /** The air cleaner's paper filter. */
  filterPaper: THREE.Material;
  header: THREE.Material;
  radiator: THREE.Material;
  upholstery: THREE.Material;
  plate: THREE.Material;
  /** The brakes' valve block. */
  brass: THREE.Material;
  /** Unpainted cast and galvanised metal: gearbox, differential, fuel tank. */
  alloy: THREE.Material;
  /** The license plates, with this car's own number (see licensePlate). */
  number: THREE.MeshStandardMaterial;
}

/** Pieces the crush moves as a whole instead of crumpling: an engine block doesn't fold. */
const RIGID = new Set(['engine', 'engine-moving']);

/** Glass panes (from the blueprint's part names). */
const GLASS = /glass|windshield/;
/** Panes lit as one curved sheet, with a film of dirt (see paneShine). */
export const BULGING: ReadonlySet<string> = new Set(['windshield', 'rear-glass']);

/**
 * Projects a pane onto its own plane and stores the result as UVs, so a crack
 * texture can be centred on a hit point. The basis comes from the pane's
 * average facing (inner faces are flipped to agree with the outer ones).
 */
function planarProjection(geometry: THREE.BufferGeometry): GlassPane {
  const pos = geometry.getAttribute('position');
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const sum = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1).sub(a);
    c.fromBufferAttribute(pos, i + 2).sub(a);
    n.crossVectors(b, c);
    sum.addScaledVector(n, sum.dot(n) < 0 ? -1 : 1);
  }
  const normal = sum.normalize();
  const u = new THREE.Vector3().crossVectors(normal, Math.abs(normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
  const v = new THREE.Vector3().crossVectors(normal, u);
  const uv = new Float32Array(pos.count * 2);
  const min = new THREE.Vector2(Infinity, Infinity);
  const max = new THREE.Vector2(-Infinity, -Infinity);
  for (let i = 0; i < pos.count; i++) {
    a.fromBufferAttribute(pos, i);
    uv[i * 2] = a.dot(u);
    uv[i * 2 + 1] = a.dot(v);
    min.min(new THREE.Vector2(uv[i * 2], uv[i * 2 + 1]));
    max.max(new THREE.Vector2(uv[i * 2], uv[i * 2 + 1]));
  }
  const size = max.clone().sub(min);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (uv[i * 2] - min.x) / size.x;
    uv[i * 2 + 1] = (uv[i * 2 + 1] - min.y) / size.y;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return { u, v, min, size, cracked: null };
}

/** Body parts that can be knocked off. Everything else stays on and only dents. */
/** Small trim that gets knocked clean off: fewer hit points, light debris. */
const TRIM = new Set([
  'grille', 'plate-front', 'mirror-left', 'mirror-right', 'exhaust-tip-left', 'exhaust-tip-right', 'plate-rear', 'trunk-lock',
  'wiper-left', 'wiper-right',
]);
const DETACHABLE = new Set(['hood', 'trunk', 'door-left', 'door-right', 'bumper-front', 'bumper-rear', ...TRIM]);
const PANEL_MASS = 20;
const TRIM_MASS = 3;

// The lofted, solidified body is identical for every car of a blueprint, so it's built once.
// Each car still gets its own geometry buffers (copied from these arrays) to dent.
const panelCache = new WeakMap<CarBlueprint, Panels>();
function panelsFor(bp: CarBlueprint): Panels {
  let panels = panelCache.get(bp);
  if (!panels) panelCache.set(bp, (panels = buildPanels(bp)));
  return panels;
}

/**
 * The painted inside of the engine bay and trunk, shaded as the pit it is (nothing here darkens a
 * cavity on its own): the paint × `shade` (linear) at the deck, down to × `shade` × `floorShade`
 * at the rocker, and matte. The bay's own sheet metal (see engineParts) is evenly `bayShade` of
 * the paint. Feel values.
 */
const LINING = { shade: 0.3, floorShade: 0.35, bayShade: 0.24, roughness: 0.7 };

/** How far (m) into the hood scoop the light falls to e⁻¹ of what's outside (feel value). */
const THROAT_FADE = 0.035;

/**
 * Vertex colours for a part's surfaces, shading those whose materials use them: the lining, darker
 * the lower it sits between rocker and deck (see LINING). The hood scoop's throat gets how far in it is
 * (m) instead (see shadeThroat). White on the others.
 */
function panelShade(bp: CarBlueprint, positions: number[], m: PanelMaterial): THREE.Float32BufferAttribute {
  const colors = new Float32Array(positions.length).fill(1);
  if (m === 'throat') {
    for (let i = 0; i < positions.length; i += 3) colors.fill(Math.max(0, positions[i + 2] - bp.hoodScoop.z[0]), i, i + 3);
  }
  if (m === 'lining') {
    for (let i = 0; i < positions.length; i += 3) {
      const z = positions[i + 2];
      const rocker = sample(bp.rocker, z);
      const h = (positions[i + 1] - bp.groundY - rocker) / (sample(bp.deck, z) - rocker);
      const k = LINING.shade * THREE.MathUtils.lerp(LINING.floorShade, 1, THREE.MathUtils.smoothstep(h, 0, 1));
      colors[i] = colors[i + 1] = colors[i + 2] = k;
    }
  }
  return new THREE.Float32BufferAttribute(colors, 3);
}

// The paint's own materials (see PaintedMaterial) are made for each car, as an AI car's paint is
// made for it (see newPaint); a car and its debris share them, and they go with the last of those.
// The rest are shared between every car built from the same config, so they are never disposed
// with an individual car.
const materialCache = new WeakMap<CarConfig, Omit<CarMaterials, PaintedMaterial>>();

/** The materials whose colour is the car's paint. */
type PaintedMaterial = 'paint' | 'lining' | 'throat' | 'bay' | 'gap' | 'number' | 'windshield';

const std = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.55, metalness: 0.1, ...extra });

/** Darkens the hood scoop's throat by how far in it is (its vertex colour, see panelShade), its shine too: no sky mirrors deep in there. */
function shadeThroat(material: THREE.MeshStandardMaterial): void {
  material.customProgramCacheKey = () => 'throat';
  material.onBeforeCompile = (shader, renderer) => {
    THREE.Material.prototype.onBeforeCompile.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', '')
      .replace('#include <opaque_fragment>', `outgoingLight *= exp(-vColor.r / ${THROAT_FADE.toFixed(4)});\n#include <opaque_fragment>`);
  };
}

function materialsFor(cfg: CarConfig, paint: string, plate: string, wiped: THREE.Vector4[]): CarMaterials {
  // Panels are solid (see solidify), so ordinary front-face rendering is enough.
  const paintMaterial = std(paint, { roughness: 0.4, metalness: 0.25 });
  // Chips and scratches (see paintWear).
  paintWithWear(paintMaterial);
  const gap = std(paint, { roughness: 0.4, metalness: 0.25, side: THREE.DoubleSide });
  paintWithWear(gap);
  withGapShade(gap);
  const throat = std(paint, { roughness: 0.4, metalness: 0.25, vertexColors: true });
  shadeThroat(throat);
  const bay = std(paint, { color: new THREE.Color(paint).multiplyScalar(LINING.bayShade), roughness: LINING.roughness, metalness: 0.1 });
  withSnow(bay, false);
  const number = std('#ffffff', { map: plateTexture(plate), roughness: 0.6 });
  withSnow(number);
  // Its own, for what its wipers do.
  const windshield = std(GLASS_TINT, { metalness: 0.5, transparent: true, opacity: GLASS_OPACITY });
  withSnow(windshield);
  withFilm(windshield, wiped);
  return {
    ...sharedMaterials(cfg),
    windshield,
    paint: paintMaterial,
    throat,
    lining: std(paint, { roughness: LINING.roughness, metalness: 0.1, vertexColors: true }),
    bay,
    gap,
    number,
  };
}

function sharedMaterials(cfg: CarConfig): Omit<CarMaterials, PaintedMaterial> {
  let m = materialCache.get(cfg);
  if (!m) {
    m = {
      trim: std('#2a2b2f', { roughness: 0.75 }),
      glass: std(GLASS_TINT, { roughness: 0.05, metalness: 0.5, transparent: true, opacity: GLASS_OPACITY }),
      rearGlass: std(GLASS_TINT, { metalness: 0.5, transparent: true, opacity: GLASS_OPACITY }),
      chrome: std('#d9dde2', { roughness: 0.2, metalness: 0.9 }),
      steel: std('#4b5056', { roughness: 0.5, metalness: 0.6 }),
      dark: std('#1c1d20', { roughness: 0.7 }),
      recess: std('#1c1d20', { roughness: 0.7 }),
      surround: std('#1c1d20', { roughness: 0.7 }),
      hole: new THREE.MeshBasicMaterial({ color: '#0b0b0c' }),
      markerHole: new THREE.MeshBasicMaterial({ map: markerHoleTexture(), alphaTest: 0.5 }),
      tire: std('#1a1a1c', { roughness: 0.9 }),
      headlight: std('#ffffff', { map: headlampTexture(), emissive: '#ffe9bd', emissiveMap: headlampTexture(), emissiveIntensity: 0.7, roughness: 0.25 }),
      taillight: std('#c4161f', { map: taillampTexture(), emissive: '#7a0a10', emissiveMap: taillampTexture(), emissiveIntensity: 0.5, roughness: 0.35 }),
      // Side markers: glassy lenses in deep amber at the front and dark ruby at the rear, clearly
      // darker than any paint round them, glowing only faintly (bright, they blend into a light
      // paint and read as paint stuck on).
      marker: std('#b4571c', { emissive: '#3a1a06', emissiveIntensity: 0.2, roughness: 0.25 }),
      rearMarker: std('#7a1a20', { emissive: '#2a0508', emissiveIntensity: 0.2, roughness: 0.25 }),
      // The front signal lights: orange glass moulded in rings, brightest over its bulb, as a headlight's.
      signal: std('#e07a1c', { map: headlampTexture(), emissive: '#ff8a1e', emissiveMap: headlampTexture(), emissiveIntensity: 0.6, roughness: 0.3 }),
      // The glass left in a smashed headlight: the lens's own patterned glass, without its light (see smashedLens).
      brokenHead: std('#ffffff', { map: headlampTexture(), roughness: 0.25 }),
      // The glass left in smashed tail- and marker lights: their lenses' own colour, without the bulb's glow.
      brokenTail: std('#c4161f', { map: taillampTexture(), roughness: 0.6 }),
      brokenMarker: std('#b4571c', { roughness: 0.6 }),
      brokenSignal: std('#e07a1c', { map: headlampTexture(), roughness: 0.6 }),
      wiper: std('#1d1e21', { roughness: 0.5, metalness: 0.3 }),
      engineBlock: std('#2c2d31', { roughness: 0.65, metalness: 0.35 }),
      valveCover: std('#df6328', { roughness: 0.45, metalness: 0.15 }),
      aluminium: std('#b7bdc4', { roughness: 0.45, metalness: 0.5 }),
      header: std('#d6d0c6', { roughness: 0.55, metalness: 0.3 }),
      radiator: std('#5c5f63', { roughness: 0.6, metalness: 0.4 }),
      upholstery: std('#5a2e24', { roughness: 0.75 }),
      filterPaper: std('#dcc794', { roughness: 0.95, metalness: 0 }),
      plate: std('#e6e1cc', { roughness: 0.6 }),
      alloy: std('#8b8e91', { roughness: 0.45, metalness: 0.5 }),
      brass: std('#b08a45', { roughness: 0.45, metalness: 0.4 }),
    };
    // Snow settles on the outside's other surfaces too (the paint has it built in).
    for (const outside of [m.glass, m.rearGlass, m.chrome, m.trim, m.dark, m.plate, m.steel]) withSnow(outside as THREE.MeshStandardMaterial);
    withFilm(m.rearGlass as THREE.MeshStandardMaterial, null);
    // The grille's dark bars show the dust's light film more strongly (see DUST_VEIL).
    m.steel.userData.dustVeil = 0.65;
    // Dust on the surround, as on the grille's bars: a light film shows faintly on dark.
    m.surround.userData.dustVeil = 0.5;
    // Dark and deep red show a light film faintly too: the floor, the dash, the seats.
    m.dark.userData.dustVeil = 0.6;
    m.upholstery.userData.dustVeil = 0.55;
    withSnow(m.surround as THREE.MeshStandardMaterial, false);
    // The cabin's, the engine bay's and the boot's own: dust gets in once they're open (see DustCover).
    for (const inside of [m.upholstery, m.engineBlock, m.valveCover, m.header, m.aluminium, m.radiator, m.alloy, m.brass, m.filterPaper]) {
      withSnow(inside as THREE.MeshStandardMaterial, false);
    }
    materialCache.set(cfg, m);
  }
  return m;
}

/**
 * Hinges along the blueprint's cut lines: doors at their front edge (swing out),
 * hood at the windshield and trunk at the rear glass (open upward), bumpers at
 * one end (dangle). Masses and friction are feel values.
 *
 * A hanging panel doesn't collide with its own car, so its closed-side limit stops
 * a little short of fully shut (`ajar`); otherwise airflow or gravity pressing it
 * against the limit pushes it slightly into the body.
 */
function hingesFor(cfg: CarConfig): Record<string, HingeSpec> {
  const bp = cfg.blueprint;
  const v = (x: number, h: number, z: number) => new THREE.Vector3(x, h + bp.groundY, z);
  const X = new THREE.Vector3(1, 0, 0);
  const Y = new THREE.Vector3(0, 1, 0);
  const Z = new THREE.Vector3(0, 0, 1);
  const doorZ = bp.door[0];
  const doorH = (sample(bp.rocker, doorZ) + sample(bp.deck, doorZ)) / 2;
  const doorX = sideHalfWidth(bp, doorZ, doorH);
  const ajar = 0.05;
  const door = { axis: Y, mass: 35, damping: 4 };
  const lid = { axis: X, damping: 3 };
  const bumper = { axis: Z, min: ajar, max: 1.4, mass: 15, damping: 1, mirrorable: true };
  // A bumper hangs from its corner, near where the straight part turns into the wrap.
  const bumperAnchor = (spec: Bumper, z: number) => v(0.95, spec.h, z + endShift(bp, 0.95, spec.h, z));
  return {
    'door-right': { ...door, anchor: v(doorX, doorH, doorZ), min: ajar, max: 1.2 },
    'door-left': { ...door, anchor: v(-doorX, doorH, doorZ), min: -1.2, max: -ajar },
    hood: {
      ...lid, anchor: v(0, sample(bp.deck, bp.hood[1]), bp.hood[1]), min: ajar, max: 1.25, mass: 25,
      carried: (angle) => hoodCarried(angle, [bp.hood[1], sample(bp.deck, bp.hood[1])]),
    },
    trunk: { ...lid, anchor: v(0, sample(bp.deck, bp.trunk[0]), bp.trunk[0]), min: -1.25, max: -ajar, mass: 20 },
    'bumper-front': { ...bumper, anchor: bumperAnchor(bp.bumpers.front, bp.front - bp.bumpers.front.gap) },
    'bumper-rear': { ...bumper, anchor: bumperAnchor(bp.bumpers.rear, bp.rear + bp.bumpers.rear.gap) },
  };
}

/**
 * The bumper's section as (out, up) pairs, as fractions of its depth and height: a flat top and
 * bottom, a vertical face, and chamfers between them. A flat chrome face just mirrors one patch
 * of sky and reads as pale plastic; the chamfers catch light and shadow.
 */
const BUMPER_SECTION: readonly (readonly [number, number])[] = [
  [-0.5, 0.5], [0.2, 0.5], [0.5, 0.25], [0.5, -0.25], [0.2, -0.5], [-0.5, -0.5],
];
/**
 * A bumper guard's levels, from its bottom up (at the heights bumperGeometry gives them: the
 * guard's bottom, part way up to the bumper, the bumper's lower edge, centre and upper edge, just
 * under the guard's top, its top): how far its front and back stand in front of the bumper's face
 * (m; negative is behind it) and its half width. Widest and furthest out on the bumper, rounding
 * over at the top, and its lower end curving back under the bumper. By eye, after 70s guards.
 */
const GUARD: readonly (readonly [number, number, number])[] = [
  [-0.01, -0.045, 0.022],
  [0.012, -0.04, 0.027],
  [0.028, -0.05, 0.032],
  [0.034, -0.05, 0.034],
  [0.03, -0.05, 0.031],
  [0.016, -0.04, 0.026],
  [0, -0.03, 0.016],
];
/** The guard's front corners are cut back by this share of its half width, leaving a face `GUARD_FACE` of it. */
const GUARD_CHAMFER = 0.4;
const GUARD_FACE = 0.45;
/** The rubber strip down the guard's face: its half width as a share of the guard's, and how far (m) it stands proud (and sinks in). */
const GUARD_RUBBER = { width: 0.35, proud: 0.004 };

/** How far (m) past its half width a bumper's notch takes to come down to the lower edge. */
const NOTCH_SHOULDER = 0.05;

/**
 * A bumper (see Bumper) in car-local space, before the end shapes: its section swept along the
 * path in plan, subdivided so it bends with dents and crush, with the guards merged in.
 */
function bumperGeometry(bp: CarBlueprint, end: 'front' | 'rear'): THREE.BufferGeometry {
  const spec = bp.bumpers[end];
  const { halfStraight: S, wrapRadius: R, wrapReturn: B } = spec;
  // Path points in plan as (x, d, normal x, normal d): d runs back toward the car, the normal
  // points away from it. Right half: straight, corner arc, return; mirrored for the left.
  const half: [number, number, number, number][] = [];
  const notch = spec.notch;
  // Evenly along the straight, and at the notch's shoulders (without even points crowding those).
  const shoulders = notch ? [0, 0.5, 1].map((k) => notch.halfWidth + k * NOTCH_SHOULDER) : [];
  const straight = Array.from({ length: 9 }, (_, i) => (S * i) / 8).filter((x) => shoulders.every((s) => Math.abs(x - s) > NOTCH_SHOULDER / 2));
  for (const x of [...straight, ...shoulders].sort((a, b) => a - b)) half.push([x, 0, 0, -1]);
  for (let i = 1; i <= 4; i++) {
    const a = (i / 4) * (Math.PI / 2);
    half.push([S + R * Math.sin(a), R - R * Math.cos(a), Math.sin(a), -Math.cos(a)]);
  }
  for (let i = 1; i <= 2; i++) half.push([S + R, R + (B * i) / 2, 1, 0]);
  const path = [...half.slice(1).reverse().map(([x, d, nx, nd]) => [-x, d, -nx, nd]), ...half];

  const zc = end === 'front' ? bp.front - spec.gap : bp.rear + spec.gap;
  const back = end === 'front' ? 1 : -1;
  const y0 = spec.h + bp.groundY;
  /** How far the section rises over the plate at x: all of it at its lower edge, none at its upper. */
  const lift = (x: number, up: number) =>
    notch ? notch.rise * (1 - THREE.MathUtils.smoothstep(Math.abs(x), notch.halfWidth, notch.halfWidth + NOTCH_SHOULDER)) * (0.5 - up) : 0;
  const rings = path.map(([x, d, nx, nd]) =>
    BUMPER_SECTION.map(([out, up]) => {
      const u = out * spec.depth;
      return new THREE.Vector3(x + nx * u, y0 + up * spec.height + lift(x, up), zc + back * (d + nd * u));
    }),
  );
  const centres = rings.map((ring) => ring.reduce((c, p) => c.add(p), new THREE.Vector3()).divideScalar(ring.length));

  const positions: number[] = [];
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  // Winds each triangle so it faces away from `ref` (a point inside the bumper).
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, ref: THREE.Vector3) => {
    const n = ab.subVectors(b, a).cross(ac.subVectors(c, a));
    const flip = n.dot(ac.copy(a).add(b).add(c).divideScalar(3).sub(ref)) < 0;
    for (const p of flip ? [a, c, b] : [a, b, c]) positions.push(p.x, p.y, p.z);
  };
  const m = BUMPER_SECTION.length;
  for (let i = 0; i < rings.length - 1; i++) {
    const ref = centres[i].clone().add(centres[i + 1]).multiplyScalar(0.5);
    for (let j = 0; j < m; j++) {
      const k = (j + 1) % m;
      tri(rings[i][j], rings[i + 1][j], rings[i + 1][k], ref);
      tri(rings[i][j], rings[i + 1][k], rings[i][k], ref);
    }
  }
  // End caps (the section is convex, so a fan), facing away from the neighbouring ring.
  for (const [i, next] of [[0, 1], [rings.length - 1, rings.length - 2]]) {
    for (let j = 1; j < m - 1; j++) tri(rings[i][0], rings[i][j], rings[i][j + 1], centres[next]);
  }
  const sweep = new THREE.BufferGeometry();
  sweep.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));

  // Guards (see GUARD), lofted through their levels with a rubber strip down the face: chrome
  // (with the sweep) and rubber, as two material groups.
  const g = spec.guards;
  const lo = spec.h - spec.height / 2;
  const hi = spec.h + spec.height / 2;
  const heights = [g.bottom, g.bottom + 0.4 * (lo - g.bottom), lo, spec.h, hi, g.top - 0.006, g.top];
  const chrome: number[] = [];
  const rubber: number[] = [];
  /** A point `p` m in front of the bumper's face (negative: behind it), at x and height h. */
  const ahead = (x: number, h: number, p: number) => new THREE.Vector3(x, h + bp.groundY, zc - back * (spec.depth / 2 + p));
  const loft = (into: number[], rings: THREE.Vector3[][]) => {
    const centre = (ring: THREE.Vector3[]) => ring.reduce((c, p) => c.add(p), new THREE.Vector3()).divideScalar(ring.length);
    const put = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, ref: THREE.Vector3) => {
      const n = ab.subVectors(b, a).cross(ac.subVectors(c, a));
      const flip = n.dot(ac.copy(a).add(b).add(c).divideScalar(3).sub(ref)) < 0;
      for (const p of flip ? [a, c, b] : [a, b, c]) into.push(p.x, p.y, p.z);
    };
    for (let i = 0; i < rings.length - 1; i++) {
      const ref = centre(rings[i]).add(centre(rings[i + 1])).multiplyScalar(0.5);
      for (let j = 0; j < rings[i].length; j++) {
        const k = (j + 1) % rings[i].length;
        put(rings[i][j], rings[i + 1][j], rings[i + 1][k], ref);
        put(rings[i][j], rings[i + 1][k], rings[i][k], ref);
      }
    }
    for (const [i, next] of [[0, 1], [rings.length - 1, rings.length - 2]]) {
      const ref = centre(rings[next]);
      for (let j = 1; j < rings[i].length - 1; j++) put(rings[i][0], rings[i][j], rings[i][j + 1], ref);
    }
  };
  for (const side of [-1, 1]) {
    const x = side * g.x;
    loft(chrome, GUARD.map(([front, behind, half], i) => {
      const c = half * GUARD_CHAMFER;
      return [
        ahead(x - half, heights[i], behind), ahead(x + half, heights[i], behind), ahead(x + half, heights[i], front - c),
        ahead(x + half * GUARD_FACE, heights[i], front), ahead(x - half * GUARD_FACE, heights[i], front), ahead(x - half, heights[i], front - c),
      ];
    }));
    loft(rubber, GUARD.slice(1, -1).map(([front, , half], k) => {
      const r = half * GUARD_RUBBER.width;
      const h = heights[k + 1];
      const t = GUARD_RUBBER.proud;
      return [ahead(x - r, h, front - t), ahead(x + r, h, front - t), ahead(x + r, h, front + t), ahead(x - r, h, front + t)];
    }));
  }
  const geometry = (positions: number[]) => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const metal = mergeGeometries([sweep, geometry(chrome)]);
  if (!metal) throw new Error(`Bumper "${end}" failed to merge`);
  const merged = mergeGeometries([metal, geometry(rubber)], true);
  if (!merged) throw new Error(`Bumper "${end}" failed to merge`);
  return merged;
}

/**
 * A 5-spoke chrome hubcap: rolled outer lip, twisted spokes dished toward a raised centre cap,
 * open between the spokes so the steel wheel and lug nuts show through. Built around +Y, then
 * turned so its face points out along the axle (+X on the right, −X on the left). The spokes
 * sit between the lug nuts (which are at 0°, 72°, … around the axle).
 */
function hubcapGeometry(radius: number, side: number): THREE.BufferGeometry {
  const r = radius;
  const parts: THREE.BufferGeometry[] = [];
  // Rolled lip: (radius, height) profile swept around the axle.
  const lip = [[1, 0], [1.03, 0.04], [0.98, 0.08], [0.84, 0.085], [0.8, 0.05]].map(([u, h]) => new THREE.Vector2(u * r, h * r));
  parts.push(new THREE.LatheGeometry(lip, 15));
  // Spokes: tapered slats, widening toward the lip, twisted about their length and dished.
  const slat = new THREE.Shape([
    new THREE.Vector2(0.2 * r, -0.07 * r),
    new THREE.Vector2(0.85 * r, -0.15 * r),
    new THREE.Vector2(0.85 * r, 0.15 * r),
    new THREE.Vector2(0.2 * r, 0.07 * r),
  ]);
  // Lug nuts sit at 0°, 72°, …; the frame turns differently per side, so the offset differs.
  const offset = side > 0 ? 0 : Math.PI / 5;
  for (let i = 0; i < 5; i++) {
    parts.push(
      new THREE.ExtrudeGeometry(slat, { depth: 0.06 * r, bevelEnabled: false })
        .rotateX(Math.PI / 2) // shape's width onto Z, thickness along −Y
        .rotateX(0.35) // twist: facets catch the light
        .rotateZ(-0.14) // dish: the hub end stands proud of the lip
        .translate(0, 0.14 * r, 0)
        .rotateY(offset + (i * 2 * Math.PI) / 5),
    );
  }
  // Raised centre cap.
  parts.push(new THREE.CylinderGeometry(0.2 * r, 0.24 * r, 0.1 * r, 10).translate(0, 0.17 * r, 0));
  const merged = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => {
    g.deleteAttribute('uv');
    return g;
  }));
  parts.forEach((g) => g.dispose());
  if (!merged) throw new Error('Hubcap failed to merge');
  return merged.rotateZ(side > 0 ? -Math.PI / 2 : Math.PI / 2);
}

/** Pieces inside the car, by name, that snow never reaches (see snowCover): the cabin, the engine bay's engine and the spare in the boot. */
const SNOW_INSIDE = /^(interior|engine|spare)/;

/**
 * Builds the car from its blueprint: lofted body parts plus lights, grille, bumpers and wheels.
 * @param number what its license plates say
 */
export function buildCarModel(cfg: CarConfig, paint: string, number: string): CarModel {
  const wiped = newWiped();
  const mat = materialsFor(cfg, paint, number, wiped);
  const bp = cfg.blueprint;
  const gy = bp.groundY;
  const root = new THREE.Group();
  const pieces: CarPiece[] = [];
  const hinges = hingesFor(cfg);

  /** Adds a piece. Geometry is recentred on its bounds so the mesh position is the part's centre. */
  const add = (
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material | THREE.Material[],
    at?: THREE.Vector3,
  ) => {
    geometry.computeBoundingBox();
    const center = at ?? geometry.boundingBox!.getCenter(new THREE.Vector3());
    if (!at) geometry.translate(-center.x, -center.y, -center.z);
    geometry.computeVertexNormals();
    if (BULGING.has(name)) bulge(geometry);
    geometry.computeBoundingBox();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(center);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    const glass = GLASS.test(name) ? planarProjection(geometry) : undefined;
    const original = Float32Array.from(geometry.getAttribute('position').array);
    if (Array.isArray(material) ? material.includes(mat.paint) : material === mat.paint) addWearAttributes(geometry, original);
    if (!SNOW_INSIDE.test(name)) addSnowAttributes(geometry, original);
    else addDustAttribute(geometry, original);
    pieces.push({
      name,
      mesh,
      original,
      origin: mesh.position.clone(),
      rigid: RIGID.has(name),
      base: Float32Array.from(geometry.getAttribute('position').array),
      bounds: geometry.boundingBox!.clone().translate(mesh.position),
      detachable: DETACHABLE.has(name),
      state: 'closed',
      hp: glass ? cfg.damage.glassHp : TRIM.has(name) ? cfg.damage.trimHp : cfg.damage.partHp,
      mass: TRIM.has(name) ? TRIM_MASS : PANEL_MASS,
      hinge: hinges[name],
      glass,
    });
  };

  // Lofted body parts, one mesh per part with a material group per surface type.
  for (const [part, byMaterial] of panelsFor(bp)) {
    const geos: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    for (const [m, positions] of byMaterial) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute('color', panelShade(bp, positions, m));
      addGapAttributes(g, positions, m === 'gap');
      geos.push(g);
      materials.push(m === 'glass' && part === 'windshield' ? mat.windshield : m === 'glass' && part === 'rear-glass' ? mat.rearGlass : mat[m]);
    }
    const merged = mergeGeometries(geos, true);
    if (!merged) throw new Error(`Body part "${part}" failed to merge`);
    add(part, merged, materials);
  }

  // Door windows and mirrors ride on their doors: they swing and fly off with them.
  for (const side of ['left', 'right']) {
    const door = pieces.find((p) => p.name === `door-${side}`)!;
    const pane = pieces.find((p) => p.name === `door-glass-${side}`)!;
    door.mesh.attach(pane.mesh);
    pane.glass!.follows = door.name;
    const mirror = pieces.find((p) => p.name === `mirror-${side}`)!;
    door.mesh.attach(mirror.mesh);
    mirror.rides = door.name;
  }

  const box = (w: number, h: number, d: number, segX = 1) => new THREE.BoxGeometry(w, h, d, segX, 1, 1);
  const at = (x: number, h: number, z: number) => new THREE.Vector3(x, h + gy, z);
  /** A point at an end of the car: `at`, moved by the end shapes like the panels around it. */
  const onEnd = (x: number, h: number, z: number) => at(x, h, z + endShift(bp, x, h, z));

  // Chrome bumpers, wrapping round the corners. A bumper is rigid: it follows the end shape at
  // its own centre height (the V in plan), not the lean of the panel behind it, or its face and
  // guards would kink back with the receding valance.
  for (const end of ['front', 'rear'] as const) {
    const geometry = bumperGeometry(bp, end);
    const pos = geometry.getAttribute('position');
    const h = bp.bumpers[end].h;
    for (let i = 0; i < pos.count; i++) pos.setZ(i, pos.getZ(i) + endShift(bp, pos.getX(i), h, pos.getZ(i)));
    add(`bumper-${end}`, geometry, [mat.chrome, mat.tire]);
  }

  // Lights are rigid fixtures (see CarLights), posed relative to their mount point. Headlights sit
  // in the nose's recessed surround and taillights in their own openings (see the blueprint's
  // openings); side markers get a flat dark socket patch just proud of the body surface instead, and
  // headlights one down in the bucket (laid on the surround's back wall once the lamp is out, so
  // it leaves a hole there rather than the dusty wall).
  const lights: LightFixtureDef[] = [];
  const fixture = (
    name: string,
    kind: LightKind,
    mount: THREE.Vector3,
    normal: THREE.Vector3,
    parts: [THREE.BufferGeometry, THREE.Material, THREE.Vector3][],
    socketGeometry?: THREE.BufferGeometry,
    /** How far in front of the mount (m, along `normal`) the socket starts; negative is behind it. */
    socketAt = 0.003,
    /** On the panel's outside rather than in an opening (see LightFixtureDef.onSurface). */
    onSurface = false,
    socketMaterial = mat.hole,
  ) => {
    const group = new THREE.Group();
    group.position.copy(mount);
    const meshes = parts.map(([geometry, material, offset]) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.copy(offset);
      mesh.castShadow = true;
      group.add(mesh);
      return mesh;
    });
    root.add(group);
    let socket: THREE.Mesh | undefined;
    if (socketGeometry) {
      socket = new THREE.Mesh(socketGeometry, socketMaterial);
      socket.position.copy(mount).addScaledVector(normal, socketAt);
      root.add(socket);
    }
    // The lens is the last part (the ring, if any, comes first).
    lights.push({ name, kind, group, lens: meshes[meshes.length - 1], socket, normal, onSurface });
  };
  /**
   * Tilt (about X) of the end panel at `z` (front or rear) at (x, h): the slope the end shape
   * gives it. rotateX(tilt) lines a part's local Y axis up with the panel.
   */
  const endTilt = (z: number, x: number, h: number) =>
    Math.atan((endShift(bp, x, h + 0.01, z) - endShift(bp, x, h - 0.01, z)) / 0.02);
  /** The rear-facing direction tilted by `tilt` about X (what +Z becomes under rotateX(tilt)). */
  const facingAt = (tilt: number) => new THREE.Vector3(0, -Math.sin(tilt), Math.cos(tilt));
  /** One half (`up` = 1 upper, −1 lower) of a w × h rounded rectangle, cut across its middle with a `seam` gap. */
  const lensHalf = (w: number, h: number, r: number, seam: number, up: number) => {
    const shape = new THREE.Shape();
    const y = (v: number) => up * v;
    shape.moveTo(-w / 2, y(seam / 2));
    shape.lineTo(w / 2, y(seam / 2));
    shape.lineTo(w / 2, y(h / 2 - r));
    shape.absarc(w / 2 - r, y(h / 2 - r), r, 0, up * Math.PI / 2, up < 0);
    shape.lineTo(-w / 2 + r, y(h / 2));
    shape.absarc(-w / 2 + r, y(h / 2 - r), r, up * Math.PI / 2, up * Math.PI, up < 0);
    shape.lineTo(-w / 2, y(seam / 2));
    return shape;
  };
  const extrude = (shape: THREE.Shape, depth: number) =>
    new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 3 });
  const disc = (r: number, depth: number) => new THREE.CylinderGeometry(r, r, depth, 10).rotateX(Math.PI / 2);
  const forward = new THREE.Vector3(0, 0, -1);
  const lampGlows: CarModel['lampGlows'] = [];
  const glowMaterial = (look: { colour: string; opacity: number }) =>
    new THREE.MeshBasicMaterial({
      map: softDotTexture(),
      color: look.colour,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: look.opacity,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
  /**
   * Adds a glow (`geometry`, built round the mount in car-local orientation) for the fixture just
   * made. On the body at the lamp's mount rather than in the lamp, so the lamp's size (its hit box,
   * see CarLights) stays its own; and light, not a thing, so the photo camera's point picking looks past it.
   */
  const addGlow = (geometry: THREE.PlaneGeometry, material: THREE.MeshBasicMaterial, brake: boolean) => {
    const { group, lens } = lights[lights.length - 1];
    const glow = new THREE.Mesh(geometry, material);
    glow.visible = false;
    glow.raycast = () => {};
    glow.position.copy(group.position);
    root.add(glow);
    lampGlows.push({ glow, lens, lamp: lens.material as THREE.Material, brake, opacity: material.opacity });
  };
  // On the flat surround, behind the lens and ring (so they cover its middle): nothing to win against.
  // This car's own, so its headlights switch on and off by themselves (see Car.syncVisual).
  const headLight = (mat.headlight as THREE.MeshStandardMaterial).clone();
  withLampDust(headLight);
  // This car's own (for the dust at each end): the headlights' rings and the markers' lenses.
  const own = (material: THREE.Material, chrome: boolean) => {
    const copy = (material as THREE.MeshStandardMaterial).clone();
    withFixtureDust(copy, chrome);
    return copy;
  };
  const headRing = own(mat.chrome, true);
  const frontMarker = own(mat.marker, false);
  const rearMarker = own(mat.rearMarker, false);
  // Smashed lenses (see CarLights.smash) dusty too, as the end they're on.
  const smashed = { head: own(mat.brokenHead, false), tail: own(mat.brokenTail, false), marker: own(mat.brokenMarker, false) };
  // Each draws the break in the lens it's on (see smashedLens).
  withBreak(smashed.head, true);
  withBreak(smashed.tail, false);
  withBreak(smashed.marker, false);
  const headGlow = glowMaterial(HEAD_GLOW);
  headGlow.polygonOffset = false;
  // Headlights at the surround's face: a dark bucket reaching back to the recess's back wall (so
  // they don't float in the cavity), a chrome ring and the lens. The ring is a torus with a
  // 4-sided (diamond) tube, faceted so it catches light: a flat chrome face reads as pale plastic.
  const head = bp.openings.head;
  for (const side of [-1, 1]) {
    for (const hx of head.x) {
      const x = side * hx;
      const r = head.radius;
      fixture(`headlight-${x}`, 'head', onEnd(x, head.h, bp.front), forward, [
        [new THREE.CylinderGeometry(r * 1.05, r * 1.05, 0.045, 10).rotateX(Math.PI / 2), mat.recess, new THREE.Vector3(0, 0, 0.035)],
        [new THREE.TorusGeometry(r * 1.08, 0.009, 4, 10), headRing, new THREE.Vector3(0, 0, -0.004)],
        [disc(r * 0.98, 0.03), headLight, new THREE.Vector3(0, 0, 0.01)],
      ], new THREE.CircleGeometry(r * 1.02, 12).rotateY(Math.PI), -0.05);
      // Facing forward (−Z), just in front of the surround's face, behind the lens's.
      addGlow(new THREE.PlaneGeometry(r * HEAD_GLOW.size, r * HEAD_GLOW.size).rotateY(Math.PI).translate(0, 0, -0.002), headGlow, false);
    }
  }
  // Taillights: a red lens in two sections (upper and lower, with a seam where the dark recess
  // shows through), one per side in its own rounded opening. The lens is a little smaller than
  // the opening, so the recess also shows as a thin outline around it. Tilted back with the
  // leaning tail panel (built facing +Z, then tilted).
  const tail = bp.openings.tail;
  const origin = new THREE.Vector3();
  // A taillight's inside (see lampInside): the housing seen from within, the bulb's socket and the bulb.
  const insideMats = {
    housing: new THREE.MeshStandardMaterial({ color: LAMP_INSIDE.housing, roughness: LAMP_INSIDE.rough, metalness: 1, side: THREE.BackSide }),
    back: new THREE.MeshStandardMaterial({ color: LAMP_INSIDE.back, roughness: LAMP_INSIDE.backRough, metalness: LAMP_INSIDE.backMetal }),
    panel: new THREE.MeshStandardMaterial({ color: LAMP_INSIDE.housing, roughness: LAMP_INSIDE.rough, metalness: 1 }),
    socket: new THREE.MeshStandardMaterial({ color: LAMP_INSIDE.socketColour, roughness: 0.5, metalness: 0.6 }),
    bulb: new THREE.MeshStandardMaterial({ color: LAMP_INSIDE.bulbColour, roughness: 0.1, metalness: 0.2 }),
    wire: new THREE.MeshStandardMaterial({ color: LAMP_INSIDE.wireColour, roughness: 0.6 }),
    hole: new THREE.MeshStandardMaterial({ color: LAMP_INSIDE.holeColour, roughness: 0.9 }),
  };
  const bulbOwn: THREE.MeshStandardMaterial[] = [];
  const tailSmashed: THREE.MeshStandardMaterial[] = [];
  /**
   * A taillight's inside (see LightFixtureDef.inside): a housing `w` × `h` (as the lens) and
   * LAMP_INSIDE.depth deep behind the lens's back (22 mm in), seen from inside (light grey, matte),
   * with its bulb in its socket on its floor, in the middle; tilted as the lens, in `group`, hidden.
   */
  const lampInside = (w: number, h: number, tilt: number, group: THREE.Group): { inside: THREE.Object3D; bulbs: THREE.MeshStandardMaterial; tie: THREE.Vector3 } => {
    const I = LAMP_INSIDE;
    // This lamp's own bulbs (lit or not on their own, see CarLights.lightBulbs).
    const bulbs = insideMats.bulb.clone();
    bulbOwn.push(bulbs);
    const inside = new THREE.Group();
    const back = -0.022;
    // An open tray: a box without its front face (seen from within: its walls drawn on their back side).
    const tray = new THREE.BoxGeometry(w, h, I.depth).translate(0, 0, back - I.depth / 2);
    const index = tray.getIndex()!;
    // BoxGeometry's faces in order +x, −x, +y, −y, +z, −z, 6 indices each: drop +z (the front).
    tray.setIndex(Array.from(index.array).filter((_, i) => Math.floor(i / 6) !== 4));
    const housing = new THREE.Mesh(tray, insideMats.housing);
    // The housing seen from outside, always there: hidden in the recess behind the lens, it shows
    // once the lamp is knocked loose. `backGap` m outside the inside's walls and floor, so the
    // panel, sockets and bosses standing on the floor don't fight it for the same plane.
    const g = I.backGap;
    const shell = new THREE.BoxGeometry(w + 2 * g, h + 2 * g, I.depth + g).translate(0, 0, back - (I.depth + g) / 2);
    shell.setIndex(Array.from(shell.getIndex()!.array).filter((_, i) => Math.floor(i / 6) !== 4));
    const rear = back - I.depth - g;
    const outside: THREE.Mesh[] = [new THREE.Mesh(shell, insideMats.back)];
    // A rib stamped across its back.
    outside.push(new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, I.backRib, I.backRib).translate(0, h * 0.12, rear - I.backRib / 2), insideMats.back));
    // The lamp's own wire to the car comes out of the first socket (see LightFixtureDef.tie).
    const tie = new THREE.Vector3(I.bulbsAt[0] * w * 0.5, 0, rear - I.socketBack).applyAxisAngle(new THREE.Vector3(1, 0, 0), tilt);
    I.bulbsAt.forEach((k, n) => {
      const x = k * w * 0.5;
      // The socket through the floor; the others' wires out of their backs, hanging down.
      const end = rear - I.socketBack;
      outside.push(new THREE.Mesh(new THREE.CylinderGeometry(I.socket * 0.85, I.socket, I.socketBack, 12).rotateX(Math.PI / 2).translate(x, 0, rear - I.socketBack / 2), insideMats.socket));
      if (n === 0) return;
      const wire = new THREE.CylinderGeometry(I.wire, I.wire, I.backWire, 5).rotateX(0.5).translate(x, -I.backWire * 0.44, end - I.backWire * 0.2);
      outside.push(new THREE.Mesh(wire, insideMats.wire));
    });
    // A mounting stud and its nut at each corner boss.
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const x = sx * I.bossAt[0] * w * 0.5;
        const y = sy * I.bossAt[1] * h * 0.5;
        outside.push(
          new THREE.Mesh(new THREE.CylinderGeometry(I.stud, I.stud, I.studLength, 6).rotateX(Math.PI / 2).translate(x, y, rear - I.studLength / 2), insideMats.socket),
          new THREE.Mesh(new THREE.CylinderGeometry(I.nut, I.nut, I.nutHeight, 6).rotateX(Math.PI / 2).translate(x, y, rear - I.nutHeight / 2), insideMats.socket),
        );
      }
    }
    for (const mesh of outside) {
      mesh.geometry.rotateX(tilt);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    const floor = back - I.depth;
    // The raised panel on the floor (its back face hidden against the floor), and the ringed socket through it.
    const panel = new THREE.Mesh(new THREE.BoxGeometry(w * I.panel[0], h * I.panel[1], I.panelRise).translate(0, 0, floor + I.panelRise / 2), insideMats.panel);
    const parts: THREE.Mesh[] = [housing, panel];
    const top = floor + I.panelRise;
    for (const k of I.bulbsAt) {
      const x = k * w * 0.5;
      parts.push(
        new THREE.Mesh(new THREE.TorusGeometry(I.socket, I.ring, 6, 16).translate(x, 0, top), insideMats.panel),
        new THREE.Mesh(new THREE.CylinderGeometry(I.socket, I.socket, I.socketLength, 12).rotateX(Math.PI / 2).translate(x, 0, floor + I.socketLength / 2), insideMats.socket),
        new THREE.Mesh(new THREE.SphereGeometry(I.bulb, 12, 8).translate(x, 0, floor + I.socketLength + I.bulb * 0.6), bulbs),
      );
    }
    // A wire from the first socket down off the panel's edge.
    const wireLength = h * 0.5 - I.socket;
    parts.push(new THREE.Mesh(new THREE.CylinderGeometry(I.wire, I.wire, wireLength, 5).translate(I.bulbsAt[0] * w * 0.5 + I.socket * 0.6, -I.socket - wireLength / 2, top + I.wire), insideMats.wire));
    // Screw bosses in the corners, each with its hole.
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const x = sx * I.bossAt[0] * w * 0.5;
        const y = sy * I.bossAt[1] * h * 0.5;
        parts.push(
          new THREE.Mesh(new THREE.CylinderGeometry(I.boss, I.boss * 1.2, I.panelRise * 2, 8).rotateX(Math.PI / 2).translate(x, y, floor + I.panelRise), insideMats.panel),
          new THREE.Mesh(new THREE.CircleGeometry(I.boss * 0.45, 8).translate(x, y, floor + I.panelRise * 2 + 0.0005), insideMats.hole),
        );
      }
    }
    // A rib across, over the panel.
    parts.push(new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, I.rib, I.rib).translate(0, h * I.panel[1] * 0.5 + I.rib, floor + I.rib / 2), insideMats.panel));
    for (const mesh of parts) {
      mesh.geometry.rotateX(tilt);
      // In the shadows of the glass left round the hole, the panel and the bulb itself.
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      inside.add(mesh);
    }
    inside.visible = false;
    group.add(inside);
    return { inside, bulbs, tie };
  };

  /**
   * A round lamp's inside (as lampInside), its lens `r` m in radius: a round housing with one bulb
   * in its ringed socket in the middle and a screw either side; turned by `pose` from facing +Z.
   * Each material's parts are one mesh.
   */
  const roundLampInside = (r: number, pose: THREE.Quaternion, group: THREE.Group): { inside: THREE.Object3D; bulbs: THREE.MeshStandardMaterial; tie: THREE.Vector3 } => {
    const I = LAMP_INSIDE;
    const bulbs = insideMats.bulb.clone();
    bulbOwn.push(bulbs);
    const SIDES = 16;
    // Narrower than its lens, clear of the opening's walls: those run straight back, the lamp turned from them.
    const w = r * 0.88;
    const back = -0.022;
    const floor = back - I.depth;
    const rear = floor - I.backGap;
    const rod = (radius: number, from: number, to: number, x = 0, sides = 12) =>
      new THREE.CylinderGeometry(radius, radius, Math.abs(to - from), sides).rotateX(Math.PI / 2).translate(x, 0, (from + to) / 2);
    /** An open cup from the lens's back to `end`, its closed end facing away from the lens. */
    const cup = (radius: number, end: number) => [
      new THREE.CylinderGeometry(radius, radius, back - end, SIDES, 1, true).rotateX(Math.PI / 2).translate(0, 0, (back + end) / 2),
      new THREE.CircleGeometry(radius, SIDES).rotateY(Math.PI).translate(0, 0, end),
    ];
    const put = (into: THREE.Object3D, material: THREE.Material, geometries: THREE.BufferGeometry[]) => {
      const merged = mergeGeometries(geometries);
      geometries.forEach((g) => g.dispose());
      if (!merged) throw new Error('Signal light inside failed to merge');
      const mesh = new THREE.Mesh(merged.applyQuaternion(pose), material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      into.add(mesh);
    };
    const screws = [-1, 1].map((side) => side * w * 0.8);
    // Seen from outside (hanging on its wire): the shell, the socket out of its back, studs and nuts.
    put(group, insideMats.back, cup(w + I.backGap, rear));
    put(group, insideMats.socket, [
      rod(I.socket * 0.9, rear, rear - I.socketBack),
      ...screws.flatMap((x) => [rod(I.stud, rear, rear - I.studLength, x, 6), rod(I.nut, rear, rear - I.nutHeight, x, 6)]),
    ]);
    // Seen through the hole in its lens.
    const inside = new THREE.Group();
    put(inside, insideMats.housing, cup(w, floor));
    put(inside, insideMats.panel, [
      new THREE.TorusGeometry(I.socket, I.ring, 6, 16).translate(0, 0, floor + I.ring / 2),
      ...screws.map((x) => rod(I.boss, floor, floor + I.panelRise, x, 8)),
    ]);
    put(inside, insideMats.socket, [rod(I.socket, floor, floor + I.socketLength)]);
    put(inside, insideMats.hole, screws.map((x) => new THREE.CircleGeometry(I.boss * 0.45, 8).translate(x, 0, floor + I.panelRise + 0.0005)));
    put(inside, bulbs, [new THREE.SphereGeometry(I.bulb, 12, 8).translate(0, 0, floor + I.socketLength + I.bulb * 0.6)]);
    inside.visible = false;
    group.add(inside);
    return { inside, bulbs, tie: new THREE.Vector3(0, 0, rear - I.socketBack).applyQuaternion(pose) };
  };

  const brakeLight = (mat.taillight as THREE.MeshStandardMaterial).clone();
  withLampDust(brakeLight);
  withBulbLight(brakeLight, tail.width - 0.008);
  const brakeGlow = glowMaterial(BRAKE_GLOW);
  const SEAM = 0.006;
  /** How deep (m) the groove across a taillight's middle is moulded into its glass. */
  const GROOVE = 0.008;
  for (const side of [-1, 1]) {
    const tilt = endTilt(bp.rear, side * tail.x, tail.h);
    const w = tail.width - 0.008;
    const h = tail.height - 0.008;
    const r = tail.radius - 0.004;
    // Nearly flush: 8 mm proud of the panel, the rest down in the recess.
    const halves = [1, -1].map((up) => extrude(lensHalf(w, h, r, SEAM, up), 0.03).translate(0, 0, -0.022));
    // Across the middle, the glass moulded in a groove (set back GROOVE from its face) rather than split.
    const groove = new THREE.Shape();
    groove.moveTo(-w / 2, -SEAM / 2);
    groove.lineTo(w / 2, -SEAM / 2);
    groove.lineTo(w / 2, SEAM / 2);
    groove.lineTo(-w / 2, SEAM / 2);
    groove.closePath();
    halves.push(extrude(groove, 0.03 - GROOVE).translate(0, 0, -0.022));
    const lens = mergeGeometries(halves);
    halves.forEach((g) => g.dispose());
    if (!lens) throw new Error('Taillight lens failed to merge');
    const facing = facingAt(tilt);
    fixture(`taillight-${side}`, 'tail', onEnd(side * tail.x, tail.h, bp.rear), facing, [
      [lens.rotateX(tilt), brakeLight, origin],
    ]);
    const built = lampInside(w, h, tilt, lights[lights.length - 1].group);
    lights[lights.length - 1].inside = built.inside;
    lights[lights.length - 1].bulbs = built.bulbs;
    lights[lights.length - 1].tie = built.tie;
    // Its own smashed lens, so its glass can stay lit by its own surviving bulbs (see CarLights.lightBulbs).
    const ownSmashed = own(mat.brokenTail, false);
    withBreak(ownSmashed, false);
    // Lit, it's brightest over its bulbs as a whole lens is.
    withBulbLight(ownSmashed, w);
    tailSmashed.push(ownSmashed);
    lights[lights.length - 1].smashed = ownSmashed;
    // Built facing +Z like the lens, at the panel's face (the lens stands 8 mm proud of it), then tilted.
    addGlow(new THREE.PlaneGeometry(tail.width * BRAKE_GLOW.size.x, tail.height * BRAKE_GLOW.size.y).translate(0, 0, 0.002).rotateX(tilt), brakeGlow, true);
  }
  // Signal lights under the front bumper: a round orange lens in a chrome ring, each in its own
  // round opening, facing the way the nose panel does there (it's a V in plan).
  const signalLight = own(mat.signal, false);
  const signalSmashed: THREE.MeshStandardMaterial[] = [];
  const signalAt = bp.openings.signal;
  for (const side of [-1, 1]) {
    const x = side * signalAt.x;
    const slope = (dx: number, dh: number) =>
      (endShift(bp, x + dx, signalAt.h + dh, bp.front) - endShift(bp, x - dx, signalAt.h - dh, bp.front)) / (2 * (dx + dh));
    const facing = new THREE.Vector3(slope(0.01, 0), slope(0, 0.01), -1).normalize();
    // Built facing +Z, then turned: up stays up.
    const pose = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.asin(facing.y), Math.atan2(facing.x, facing.z), 0, 'YXZ'));
    const r = signalAt.radius;
    // Its lens as deep and as proud of the panel as a taillight's.
    fixture(`signal-${side}`, 'marker', onEnd(x, signalAt.h, bp.front), facing, [
      [new THREE.TorusGeometry(r * 1.1, 0.007, 4, 12).applyQuaternion(pose), headRing, origin],
      [new THREE.CylinderGeometry(r, r, 0.03, 12).rotateX(Math.PI / 2).translate(0, 0, -0.007).applyQuaternion(pose), signalLight, origin],
    ]);
    const lamp = lights[lights.length - 1];
    Object.assign(lamp, roundLampInside(r, pose, lamp.group));
    // Its own smashed lens, lit by its own bulb if that survives (see CarLights.lightBulbs).
    const ownSmashed = own(mat.brokenSignal, false);
    withBreak(ownSmashed, false);
    signalSmashed.push(ownSmashed);
    lamp.smashed = ownSmashed;
  }
  // Side markers near each end, turned with the side as it curves in toward the end (in plan,
  // with the end shapes), standing MARKER_PROUD proud of it.
  const MARKER_PROUD = 0.005;
  /**
   * The hole left once a marker is out: its size (m, a little inside the lamp's 0.14 × 0.05) and
   * its grid (along, up), fine enough to bend onto a crumpled panel (see CarLights.bendSocket).
   */
  const SIDE_MARKER_HOLE = { size: [0.12, 0.04], grid: [10, 3] } as const;
  const marker = (name: string, kind: LightKind, material: THREE.Material, side: number, z: number, h: number) => {
    const sideAt = (zz: number) => {
      const x = sideHalfWidth(bp, zz, h);
      return new THREE.Vector2(x, zz + endShift(bp, x, h, zz));
    };
    const along = sideAt(z + 0.05).sub(sideAt(z - 0.05));
    const turn = side * Math.atan2(along.x, along.y);
    const normal = new THREE.Vector3(side, 0, 0).applyAxisAngle(THREE.Object3D.DEFAULT_UP, turn);
    fixture(name, kind, onEnd(side * sideHalfWidth(bp, z, h), h, z), normal, [
      [box(0.02, 0.05, 0.14).rotateY(turn), material, normal.clone().multiplyScalar(MARKER_PROUD - 0.01)],
    ], new THREE.PlaneGeometry(...SIDE_MARKER_HOLE.size, ...SIDE_MARKER_HOLE.grid).rotateY((side * Math.PI) / 2 + turn), undefined, true, mat.markerHole);
  };
  for (const side of [-1, 1]) {
    marker(`marker-front-${side}`, 'marker', frontMarker, side, bp.front + 0.25, 0.72);
    marker(`marker-rear-${side}`, 'tail', rearMarker, side, bp.rear - 0.25, 0.74);
  }

  /** Merges positioned primitives into one dentable piece with a material group each. */
  const assemble = (name: string, parts: [THREE.BufferGeometry, THREE.Material][]) => {
    const merged = mergeGeometries(parts.map(([g]) => g), true);
    if (!merged) throw new Error(`Piece "${name}" failed to merge`);
    parts.forEach(([g]) => g.dispose());
    add(name, merged, parts.map(([, m]) => m));
  };
  // The grille: horizontal bars over a dark backing, down in the surround's recess, covering the
  // hole into the engine bay. Subdivided across so it bends with the V nose and a crumpled one.
  const grille = bp.openings.grille;
  const barLength = grille.width + 0.02;
  const grilleParts: [THREE.BufferGeometry, THREE.Material][] = [
    // The backing covers the hole into the bay: dark, and dusty with the surround.
    [box(grille.width + 0.04, grille.height + 0.03, 0.015, 8).translate(0, grille.h + gy, bp.front + 0.035), mat.surround],
  ];
  for (let i = 0; i < 5; i++) {
    const h = grille.h + (i - 2) * (grille.height / 5);
    // Diamond-section bars (4-sided cylinders along X), like the headlight rings.
    grilleParts.push([new THREE.CylinderGeometry(0.008, 0.008, barLength, 4, 8).rotateZ(Math.PI / 2).translate(0, h + gy, bp.front + 0.02), mat.steel]);
  }
  grilleParts.forEach(([g]) => bendEnds(bp, g));
  assemble('grille', grilleParts);

  // License plates (the front one on a bracket from the panel under the bumper, the rear one in its
  // recess between the taillights) and the trunk's lock beside it; all small trim that can be knocked off.
  const plateAt = (plate: Plate, place: (g: THREE.BufferGeometry) => THREE.BufferGeometry): [THREE.BufferGeometry, THREE.Material][] => {
    const { sheet, bolts } = plateSolids(plate.width, plate.height, plate.radius);
    return [
      ...sheet.map((g): [THREE.BufferGeometry, THREE.Material] => [place(g), mat.number]),
      ...bolts.map((g): [THREE.BufferGeometry, THREE.Material] => [place(g), mat.chrome]),
    ];
  };
  const front = bp.frontPlate;
  const faceZ = onEnd(0, front.h, bp.front).z - front.proud;
  // Its bracket, one pressed sheet: flat behind the plate, its sides bent back to the panel past the
  // slot, a foot out along the panel from each. Below and across the slot the foot is upright; above
  // it, it's bent to lie on the panel, which leans forward there. Bolted on in both parts (`bolts`:
  // their heights). Laid out by eye, after a period muscle car's.
  const bracket = { half: 0.1, from: 0.325, to: 0.445, sheet: 0.003, foot: 0.028, sunk: 0.006, bolts: [0.339, 0.427], boltRadius: 0.007 };
  const tall = bracket.to - bracket.from;
  const midH = (bracket.from + bracket.to) / 2;
  // The back of the plate's own sheet.
  const behind = faceZ + 0.003;
  const brackets: [THREE.BufferGeometry, THREE.Material][] = [
    [new THREE.BoxGeometry(bracket.half * 2, tall, bracket.sheet).translate(0, midH + gy, behind + bracket.sheet / 2), mat.dark],
  ];
  // The panel as drawn: its facets run straight between their corners, off the end shape's curve.
  const shell = pieces.find((p) => p.name === 'shell')!.mesh;
  shell.updateMatrixWorld();
  const ray = new THREE.Raycaster();
  const panelZ = (x: number, h: number) => {
    ray.set(at(x, h, bp.front - 1), new THREE.Vector3(0, 0, 1));
    const hit = ray.intersectObject(shell, false)[0];
    if (!hit) throw new Error('No nose panel behind the front plate');
    return hit.point.z;
  };
  // Just over the slot's upper edge.
  const slot = bp.openings.slot;
  const bend = slot.h + slot.height / 2 + 0.003;
  for (const side of [-1, 1]) {
    const x = side * (bracket.half - bracket.sheet / 2);
    const to = panelZ(x, bracket.from) + bracket.sunk;
    brackets.push([new THREE.BoxGeometry(bracket.sheet, tall, to - behind).translate(x, midH + gy, (behind + to) / 2), mat.dark]);
    const footX = side * (bracket.half + bracket.foot / 2 - bracket.sheet);
    // Along the panel, which falls back from the middle (the nose is a V in plan).
    const turn = -Math.atan((panelZ(footX + 0.01, bracket.from) - panelZ(footX - 0.01, bracket.from)) / 0.02);
    for (const [k, [h0, h1]] of [[bracket.from, bend], [bend, bracket.to]].entries()) {
      const z0 = panelZ(footX, h0);
      const lean = (panelZ(footX, h1) - z0) / (h1 - h0);
      const onPanel = (g: THREE.BufferGeometry, h: number, out: number) =>
        g.rotateX(Math.atan(lean)).rotateY(turn).translate(footX, h + gy, z0 + lean * (h - h0) - out);
      brackets.push(
        [onPanel(new THREE.BoxGeometry(bracket.foot, Math.hypot(h1 - h0, lean * (h1 - h0)), bracket.sheet), (h0 + h1) / 2, bracket.sheet / 2), mat.dark],
        [onPanel(new THREE.CylinderGeometry(bracket.boltRadius, bracket.boltRadius, 0.005, 6).rotateX(Math.PI / 2), bracket.bolts[k], bracket.sheet + 0.0025), mat.steel],
      );
    }
  }
  assemble('plate-front', [...plateAt(front, (g) => g.rotateY(Math.PI).translate(0, front.h + gy, faceZ)), ...brackets]);
  const rear = bp.openings.plate;
  const rearTilt = endTilt(bp.rear, 0, rear.h);
  const rearAt = onEnd(0, rear.h, bp.rear).addScaledVector(facingAt(rearTilt), -0.02);
  assemble('plate-rear', plateAt(rear, (g) => g.rotateX(rearTilt).translate(rearAt.x, rearAt.y, rearAt.z)));
  // The lock: a chrome barrel up from its dish's floor, a rim round its face, level with the panel,
  // and a dark keyhole.
  const lock = bp.trunkLock;
  const lockTilt = endTilt(bp.rear, lock.x, lock.h);
  const lockAt = onEnd(lock.x, lock.h, bp.rear);
  const onLock = (g: THREE.BufferGeometry) => g.rotateX(lockTilt).translate(lockAt.x, lockAt.y, lockAt.z);
  const barrel = lock.dish.depth + 0.003;
  assemble('trunk-lock', [
    [onLock(new THREE.CylinderGeometry(lock.radius, lock.radius, barrel, 14).rotateX(Math.PI / 2).translate(0, 0, -barrel / 2)), mat.chrome],
    [onLock(new THREE.TorusGeometry(lock.radius, 0.0025, 6, 14)), mat.chrome],
    [onLock(new THREE.BoxGeometry(0.003, lock.radius * 0.9, 0.002)), mat.dark],
  ]);

  /** Primitive placed at (x, height above ground, z), optionally tilted about X then Z. */
  const put = (geo: THREE.BufferGeometry, x: number, h: number, z: number, tiltX = 0, tiltZ = 0) =>
    geo.rotateX(tiltX).rotateZ(tiltZ).translate(x, h + gy, z);

  // Cabin: bucket seats, rear bench, dashboard and a left-hand-drive steering wheel.
  const cabin: [THREE.BufferGeometry, THREE.Material][] = [];
  for (const x of [-0.42, 0.42]) {
    cabin.push(
      [put(new THREE.BoxGeometry(0.5, 0.14, 0.5), x, 0.47, 0.05), mat.upholstery],
      [put(new THREE.BoxGeometry(0.5, 0.6, 0.12), x, 0.82, 0.33, 0.2), mat.upholstery],
      [put(new THREE.BoxGeometry(0.3, 0.16, 0.1), x, 1.2, 0.42, 0.2), mat.upholstery],
    );
  }
  // The rear bench fits between the rear wheel wells, clear of their walls (0.03 thick, see the
  // blueprint's THICKNESS) by 1 cm: ends in a wall's plane flicker against it.
  const bench = 2 * (bp.wellHalf - 0.04);
  cabin.push(
    [put(new THREE.BoxGeometry(bench, 0.14, 0.45), 0, 0.47, 0.95), mat.upholstery],
    [put(new THREE.BoxGeometry(bench, 0.5, 0.12), 0, 0.78, 1.22, 0.35), mat.upholstery],
    // The dash's front face sits inside the firewall's wall (bay face at z −0.77), not in its face.
    [put(new THREE.BoxGeometry(1.5, 0.16, 0.285), 0, 0.92, -0.6125), mat.dark],
    [put(new THREE.TorusGeometry(0.17, 0.022, 6, 14), -0.42, 0.88, -0.38, -0.45), mat.dark],
    [put(new THREE.CylinderGeometry(0.025, 0.025, 0.35, 6), -0.42, 0.9, -0.52, Math.PI / 2 - 0.45), mat.dark],
  );
  assemble('interior', cabin);

  // Engine bay: a V8 and what's in front of it, after the user's reference (09.11.2026). See engineParts.
  const bay = engineParts(cfg, mat);
  assemble('engine', bay.engine);
  assemble('engine-front', bay.front);
  // What turns on it, about the engine's own origin: the crush moves a rigid piece by where its origin is.
  const engineAt = pieces.find((p) => p.name === 'engine')!.origin;
  const turningMat = std('#ffffff', { vertexColors: true, roughness: 0.5, metalness: 0.4 });
  // Dark and steel, so the dust shows on it as on theirs (see sharedMaterials).
  turningMat.userData.dustVeil = 0.6;
  withSnow(turningMat, false);
  add('engine-moving', bay.moving.translate(-engineAt.x, -engineAt.y, -engineAt.z), turningMat, engineAt);
  const turning = pieces[pieces.length - 1].mesh;
  // Its shadow would stand still.
  turning.castShadow = false;
  const blur = fanBlur(bay.blur.translate(-engineAt.x, -engineAt.y, -engineAt.z));
  turning.add(...blur);
  add('engine-hoses', bay.hoses, turningMat);
  const bottleMat = std('#ffffff', { roughness: 0.5 });
  withSnow(bottleMat, false);
  const bottleFluid = new BottleFluid(bottleMat);
  add('engine-bottles', bay.bottles, bottleMat);
  const rocking = pieces.filter((p) => p.rigid).map((p) => p.mesh);
  const engineMotion = new EngineMotion(turningMat, blur.map((b) => b.material), rocking, bay.crank);

  const hoodHinges = new HoodHinges(bp, pieces.find((p) => p.name === 'engine-front')!, mat, root);

  // Underbody (frame, floor ribs, drivetrain, fuel tank) and the suspension parts that follow
  // the wheels, from the underside drawing.
  assemble('underbody', underbodyParts(cfg, mat));
  // This car's own, for the dust under it (see withWheelDust).
  const linkSteel = (mat.steel as THREE.MeshStandardMaterial).clone();
  const linkAlloy = (mat.alloy as THREE.MeshStandardMaterial).clone();
  withWheelDust(linkSteel, 'rim');
  withWheelDust(linkAlloy, 'rim');
  const linkage = new Linkage(cfg, { steel: linkSteel, alloy: linkAlloy }, root);

  // Spare wheel lying in the trunk.
  assemble('spare', [
    [put(new THREE.CylinderGeometry(0.32, 0.32, 0.2, 14), 0.35, 0.5, 2.0), mat.tire],
    [put(new THREE.CylinderGeometry(0.19, 0.19, 0.21, 10), 0.35, 0.5, 2.0), mat.chrome],
  ]);

  const addPiece = (...piece: [string, THREE.BufferGeometry, THREE.Material, THREE.Vector3]) => {
    add(...piece);
    return pieces[pieces.length - 1];
  };
  const behindGlass = pieces.filter((p) => p.name === 'interior' || p.name === 'shell');
  const wipers = new Wipers(pieces.find((p) => p.name === 'windshield')!, panelsFor(bp).get('windshield')!.get('glass')!, behindGlass, addPiece, wiped, mat.wiper);

  // Twin exhaust (see the blueprint): a pipe with its muffler per side, and a chrome tip that
  // can be knocked off, baring the pipe's dark open end. The pipe is subdivided along its
  // length so it dents and crushes with the floor.
  const ex = bp.exhaust;
  const Y = new THREE.Vector3(0, 1, 0);
  const exhaustMouths: CarModel['exhaustMouths'] = [];
  for (const side of [-1, 1]) {
    const name = side > 0 ? 'right' : 'left';
    const route = ex.route.map(([x, h, z]) => at(side * x, h, z));
    const curve = new THREE.CatmullRomCurve3(route, false, 'centripetal');
    const end = route[route.length - 1];
    const dir = end.clone().sub(route[route.length - 2]).normalize();
    const facing = new THREE.Quaternion().setFromUnitVectors(Y, dir);
    const m = ex.muffler;
    assemble(`exhaust-${name}`, [
      [new THREE.TubeGeometry(curve, Math.ceil(curve.getLength() / 0.08), ex.pipeRadius, 6), mat.steel],
      [put(new THREE.CylinderGeometry(0.5, 0.5, m.z[1] - m.z[0], 12, 4).scale(m.width, 1, m.height), side * m.x, m.h, (m.z[0] + m.z[1]) / 2, Math.PI / 2), mat.steel],
      [new THREE.CylinderGeometry(ex.pipeRadius * 0.9, ex.pipeRadius * 0.9, 0.004, 6).applyQuaternion(facing).translate(end.x, end.y, end.z).translate(-dir.x * 0.005, -dir.y * 0.005, -dir.z * 0.005), mat.recess],
    ]);
    // The tip flares toward its mouth; a dark disc just proud of the mouth reads as the opening.
    const tipCentre = end.clone().addScaledVector(dir, ex.tip.length / 2 - 0.04);
    const mouth = end.clone().addScaledVector(dir, ex.tip.length - 0.04 + 0.002);
    exhaustMouths.push({ at: mouth.clone(), dir: dir.clone() });
    assemble(`exhaust-tip-${name}`, [
      [new THREE.CylinderGeometry(ex.tip.radius, ex.tip.radius * 0.85, ex.tip.length, 10).applyQuaternion(facing).translate(tipCentre.x, tipCentre.y, tipCentre.z), mat.chrome],
      [new THREE.CylinderGeometry(ex.tip.radius * 0.8, ex.tip.radius * 0.8, 0.004, 10).applyQuaternion(facing).translate(mouth.x, mouth.y, mouth.z), mat.recess],
    ]);
  }

  // Wheels: tyre, steel wheel with five lug nuts, and a chrome hubcap covering them.
  const W = cfg.wheels;
  const wheels: WheelVisual[] = [];
  for (const z of [W.frontZ, W.rearZ]) {
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(side * W.halfTrack, W.mountY - cfg.suspension.restLength, z);
      const spin = new THREE.Group();
      // Its own tyre, steel and hubcap materials, for the dust on this wheel (see withWheelDust).
      const tireMat = (mat.tire as THREE.MeshStandardMaterial).clone();
      const steelMat = (mat.steel as THREE.MeshStandardMaterial).clone();
      const capMat = (mat.chrome as THREE.MeshStandardMaterial).clone();
      const lugMat = (mat.dark as THREE.MeshStandardMaterial).clone();
      withWheelDust(tireMat, 'tyre', W.radius);
      withWheelDust(steelMat, 'rim');
      withWheelDust(capMat, 'cap');
      withWheelDust(lugMat, 'lug');
      // Per-wheel geometry: a lost wheel takes (and later disposes) its own buffers.
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(W.radius, W.radius, W.width, 16).rotateZ(Math.PI / 2), tireMat);
      const well = new TyreWell(cfg.blueprint, z, tireMat);
      tire.customDepthMaterial = well.shadow;
      const steel = new THREE.Mesh(
        new THREE.CylinderGeometry(W.radius * 0.6, W.radius * 0.6, W.width + 0.01, 10).rotateZ(Math.PI / 2),
        steelMat,
      );
      spin.add(tire, steel);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const lug = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.035, 0.035), lugMat);
        lug.position.set(side * (W.width / 2 + 0.012), Math.cos(a) * W.radius * 0.28, Math.sin(a) * W.radius * 0.28);
        spin.add(lug);
      }
      // Its own geometry centred on the mesh, so it flies off spinning about its middle.
      const hubcap = new THREE.Mesh(hubcapGeometry(W.radius * 0.62, side), capMat);
      // Its base sits against the tyre face; the spokes and cap stand out from there.
      hubcap.position.x = side * (W.width / 2 + 0.002);
      spin.add(hubcap);
      spin.traverse((o) => (o.castShadow = true));
      pivot.add(spin);
      root.add(pivot);
      wheels.push({ pivot, spin, hubcap, dusty: [tireMat, steelMat, capMat, lugMat], well });
    }
  }

  markCar(root);
  root.add(carLid(bp));
  return {
    root,
    number: mat.number,
    exhaustMouths,
    pieces,
    wheels,
    lights,
    smashedLens: smashed,
    brakeLight,
    headLight,
    signalLight,
    dustyFixtures: { front: [headRing, frontMarker, signalLight, smashed.head, smashed.marker, ...signalSmashed], back: [rearMarker, smashed.tail, ...tailSmashed] },
    lampInsides: [...Object.values(insideMats), ...bulbOwn],
    dustyUnder: [linkSteel, linkAlloy],
    lampGlows,
    linkage,
    engineMotion,
    hoodHinges,
    wipers,
    bottleFluid,
  };
}

/**
 * The car's lid: an unseen box over the cabin and trunk, open below, its top just under the window
 * line and its sides just inside the doors' skins, and a lower sheet over the engine bay, under the
 * hood. It draws no colour, only depth, after the car but before the ground (see CAR_LID_ORDER):
 * ground that comes up through the floor (a crest between the wheels, deep snow or sand) lies behind
 * it and doesn't show inside. It works only where a solid part of the car is drawn (see markCar), so
 * the ground seen out through a missing door's opening stays. See-through things in the bay drawn
 * after the ground would vanish under it (see fanBlur).
 * Heights and z as in the blueprint: `below` the window line, `half` its width (the skins stand
 * 0.93 out at the bottom), `front` to `back` (short of the tail panel); `bay` is half the outline over
 * the engine bay ([x, z], from the firewall along the fender to the nose's tip), just inside the body.
 */
const CAR_LID = { below: 0.04, half: 0.92, front: -0.74, back: 2.3, bay: [[0.9, -0.74], [0.9, -2.22], [0.8, -2.31], [0, -2.41]] } as const;
const LID_MATERIAL = new THREE.MeshBasicMaterial({
  colorWrite: false,
  stencilWrite: true,
  stencilRef: CAR_MARK,
  stencilFunc: THREE.EqualStencilFunc,
});

function carLid(bp: CarBlueprint): THREE.Mesh {
  const L = CAR_LID;
  // The window line is lowest at the windshield's foot: the lid stays under it all along.
  const top = Math.min(sample(bp.deck, L.front), sample(bp.deck, L.back), sample(bp.deck, 0)) - L.below + bp.groundY;
  const parts: THREE.BufferGeometry[] = [new THREE.PlaneGeometry(2 * L.half, L.back - L.front).rotateX(-Math.PI / 2).translate(0, top, (L.front + L.back) / 2)];
  const bay = [...L.bay, ...L.bay.slice(0, -1).reverse().map(([x, z]) => [-x, z])].map(([x, z]) => new THREE.Vector2(x, -z));
  // The hood is lowest at the nose.
  const nose = L.bay[L.bay.length - 1][1];
  parts.push(new THREE.ShapeGeometry(new THREE.Shape(bay)).rotateX(-Math.PI / 2).translate(0, sample(bp.deck, nose) - L.below + bp.groundY, 0));
  // The sides only along the doors: further back they'd hide the ground in front of the rear wheels.
  const [from, to] = [L.front, bp.door[1]];
  const floor = sample(bp.rocker, 0) + bp.groundY;
  for (const side of [-1, 1]) {
    parts.push(new THREE.PlaneGeometry(to - from, top - floor).rotateY((side * Math.PI) / 2).translate(side * L.half, (top + floor) / 2, (from + to) / 2));
  }
  const geometry = mergeGeometries(parts);
  if (!geometry) throw new Error('The car\'s lid failed to merge');
  const lid = new THREE.Mesh(geometry, LID_MATERIAL);
  lid.renderOrder = CAR_LID_ORDER;
  // Nor does the mouse find it (see Stage.surfaceAt).
  lid.raycast = () => {};
  return lid;
}

/** The car's solid parts leave CAR_MARK in the stencil where they're drawn, for its lid (see carLid). */
function markCar(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const material of [o.material].flat() as THREE.Material[]) {
      if (material.transparent) continue;
      material.stencilWrite = true;
      material.stencilRef = CAR_MARK;
      material.stencilZPass = THREE.ReplaceStencilOp;
    }
  });
}
