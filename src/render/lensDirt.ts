import * as THREE from 'three';
import { THAW_START } from '../world/biome';
import { SUN_DIR } from './stage';

/** What spray leaves on the lens: snow or dirt. */
export type LensSpot = 'snow' | 'dirt';

/**
 * What spray leaves on the camera's lens, as a camera focused far away sees it: discs of light
 * (bokeh). They add light, never take it, screened over the picture (lighter, never past white):
 * they glow with the light that reaches them, from the picture round them (`light` × how bright it
 * is there, `ambient` always) and from the sun when it's behind them (`sun` rad from its way: full
 * within the first, none past the second, × how clear it shines, × `sunGlow`; its light splits
 * into a rainbow at their rim, × `rainbow`), so where they overlap they're brighter. None is
 * clean: each its own brightness and edge, smudged and specked inside, its rim brighter on one
 * side and slightly uneven, its light a little split at the rim; toward the picture's edges (past
 * `catsEye.from`, in screen heights from its middle) they're cut mildly into cat's eyes, as a
 * lens's barrel cuts them. Some (`blurry` of them) are much blurrier, their edge soft over up to
 * `blur` of their radius; some (`splitShare` of them) have their colours split, red outward and
 * blue inward by `split` of their radius, more toward the picture's edges. Each kind its own
 * (sizes as a share of the screen's height, radius from..to; times in s, from..to):
 * - dirt (soil or turf): round discs, their edge `edge` of their radius soft, flat inside and a
 *   little brighter at the rim, warm (`colour`, in the screen's colours); one per particle that
 *   sticks; fading over the last `fade` s. Some of it (`mud.share`) is a lump of mud instead, too
 *   near the lens to be in focus: a soft, lumpy, dark smudge over the picture (`mud`: radius
 *   `size`; its edge soft over `edge` of its radius, from..to, so some nearer focus than others;
 *   lumpy by `lumps` of its radius, from..to, in lumps of `lumpSize` (its radius over it, from..to);
 *   squashed `squash` times narrower one way than the other, from..to, turned any way; `opacity`
 *   from..to, thinner in places), mud's
 *   `colour` lit by the picture round it (`light` × how bright it is there, `ambient` always),
 *   and where it's thin the picture shows through, browned (`tint`); it lasts as dirt does;
 * - snow: a round disc as dirt's, white, with a bright rim, and by chance (`blob`) a soft white
 *   blob under it (its edge soft over `blobEdge`); the blob melts away
 *   over `melt` s. Some discs (up to `watery` of them: none
 *   above `melting[0]` m downhill, rising to all of that share by `melting[1]`, where the thaw
 *   begins) melt to water after `wetAfter` s, over `wetting`
 *   s: their white fill fades into a drop (`clear` opaque) showing the picture behind it turned
 *   over and magnified (`lensing` × its radius), still blurred; their rim stays bright, tinted by
 *   what's behind them; they last `wetLife` s more. As drops they creep down in fits: now still,
 *   now sliding (`slide` screens/s, from..to, a little aside by `drift` of it), switching about
 *   `fits` times a second (stopping seldom once it's bigger than the biggest `size`: by its size
 *   cubed), its speed easing in and out at `ease` per s; once one first moves visibly (at least
 *   `visible` screens/s, sliding or blown by the air), it grows over `stretching` s longer (`tall`
 *   of its size more, from..to) along the way it's going, round at its front and narrower behind
 *   (`taper`), turning with its way at `turn` per s, as much as it visibly moves. A drop's edge
 *   is soft over at least `dropEdge` of its radius, and what it shows is blurred over `dropBlur`
 *   of it. Two drops that touch (`touch` of their radii apart) merge in a snap: the smaller pulled
 *   into the larger at `snap` per s, the larger grown to hold both (their water kept: radius as
 *   its cube root), heavier, so it runs (`merged` × as fast, at most twice
 *   the fastest `slide`).
 * Only spray that really reaches the lens leaves anything (see Particles.lens: through a plane
 * `reach` m in front of it, in view), by chance (`stick`), likelier near the middle of the
 * picture, where it's headed into the glass rather than past it: up to `centre.boost` × as likely
 * dead centre, easing back to `stick` by `centre.radius` (in half the picture's height). The air blows spots outward from the
 * middle of the screen once the camera moves faster than `windFrom` m/s: `wind` screens/s per
 * (m/s past it)², × each kind's `blow` (mud sticks: dirt stays put). At most `most` at once: a full lens takes no more, so
 * none vanish before their time. A new spot never lands on top of another (the blobs aside): they
 * may overlap, but their centres stay `apart` × the larger one's radius from each other, so
 * neither covers the other; where it would, it's tried `fitTries` times nearby (from half its
 * radius away to twice it), and else left off. A camera that jumps further than `cut` m in a frame is another
 * camera: a clean lens. The picture is seen in a small copy (`copyHeight` px high). Feel values.
 */
export const LENS = {
  reach: 1,
  centre: { radius: 0.5, boost: 3 },
  most: 60,
  apart: 1,
  fitTries: 8,
  cut: 6,
  copyHeight: 120,
  sun: [0.2, 1.2],
  rainbow: { snow: 1, dirt: 0.6 },
  windFrom: 8,
  wind: 0.0004,
  blurry: 0.4,
  blur: 0.55,
  splitShare: 0.5,
  split: 0.06,
  catsEye: { from: 0.6, shift: 0.4 },
  dirt: {
    size: [0.07, 0.11],
    stick: 0.2,
    edge: 0.06,
    colour: new THREE.Color(1, 0.68, 0.4),
    ambient: 0.06,
    light: 0.22,
    sunGlow: 0.8,
    life: [8, 16],
    fade: 3,
    blow: 0,
  },
  mud: {
    share: 0.3,
    size: [0.09, 0.15],
    edge: [0.5, 0.95],
    lumps: [0.2, 0.5],
    lumpSize: [1, 2.2],
    squash: [1, 1.5],
    opacity: [0.4, 0.7],
    colour: new THREE.Color(0.16, 0.11, 0.07),
    ambient: 0.05,
    light: 0.3,
    tint: new THREE.Color(0.75, 0.55, 0.38),
  },
  snow: {
    size: [0.05, 0.08],
    stick: 0.1,
    blob: 0.25,
    blobSize: [0.06, 0.1],
    blobEdge: 0.8,
    ambient: 0.07,
    light: 0.26,
    sunGlow: 1,
    melt: [3, 6],
    life: [4, 8],
    watery: 0.5,
    melting: [THAW_START - 1000, THAW_START],
    lensing: 1.4,
    clear: 0.85,
    wetAfter: [2, 5],
    wetting: 1.5,
    wetLife: [2, 4],
    tall: [0.2, 0.4],
    taper: 0.18,
    slide: [0.01, 0.04],
    drift: 0.3,
    fits: 0.8,
    ease: 3,
    stretching: 1,
    turn: 4,
    visible: 0.008,
    touch: 0.8,
    snap: 30,
    merged: 1.5,
    dropEdge: 0.3,
    dropBlur: 0.35,
    fade: 2,
    blow: 0.2,
  },
};

/** How the shader draws a spot. */
const DIRT = 0;
const SNOW = 1;
const BLOB = 2;
const MUD = 3;

interface Spot {
  kind: typeof DIRT | typeof SNOW | typeof BLOB | typeof MUD;
  x: number;
  y: number;
  /** Radius, as a share of the screen's height (its whole height 2, as y runs). */
  r: number;
  age: number;
  life: number;
  /** Snow: when it starts melting to water (s), or never (Infinity). */
  wetAt: number;
  /** A drop: how fast it slides down when it does (screens/s), sideways too, and whether it's sliding now. */
  slide: number;
  drift: number;
  sliding: boolean;
  /** A drop: how fast it's sliding down now (screens/s), easing toward `slide` or still. */
  speed: number;
  /** A drop: how far into its running shape (0 round, until it first slides .. 1). */
  running: number;
  /** A drop: the way it's going across the screen (unit, screen-shaped: x across, y up). */
  headingX: number;
  headingY: number;
  /** A drop being pulled into another as they merge, or none. */
  into: Spot | null;
  /** A drop growing to hold what merged into it: the radius it grows to. */
  grow: number;
  seed: number;
}

/** How far past a spot's radius its quad reaches (in radii). */
const MARGIN = 1.05;
/** How far past its radius a lump of mud's quad reaches: room for its lumps at their biggest (LENS.mud.lumps). */
const MUD_ROOM = 1 + LENS.mud.lumps[1] / 2;

const VERTEX = /* glsl */ `
  attribute vec2 center;
  attribute float radius;
  attribute float kind;
  attribute float strength;
  attribute float seed;
  attribute float sun;
  attribute float wet;
  attribute float running;
  attribute vec2 heading;
  uniform float aspect;
  varying vec2 vP;
  varying vec2 vCenter;
  varying float vRadius;
  varying float vKind;
  varying float vStrength;
  varying float vSeed;
  varying float vSun;
  varying float vWet;
  varying float vRunning;
  varying vec2 vHeading;
  void main() {
    // Taller than wide, for a drop's room; and mud's lumps reach out past its radius.
    vP = position.xy * ${MARGIN.toFixed(2)} * (kind > 0.5 && kind < 1.5 ? 1.45 : kind > 2.5 ? ${MUD_ROOM.toFixed(2)} : 1.0);
    vCenter = center;
    vRadius = radius;
    vKind = kind;
    vStrength = strength;
    vSeed = seed;
    vSun = sun;
    vWet = wet;
    vRunning = running;
    vHeading = heading;
    gl_Position = vec4(center + vP * radius * vec2(1.0 / aspect, 1.0), 0.0, 1.0);
  }`;

/** What both passes share: the picture, the spot, its noise, its edge and its cat's eye. */
const SHARED = /* glsl */ `
  uniform sampler2D picture;
  uniform float aspect;
  varying vec2 vP;
  varying vec2 vCenter;
  varying float vRadius;
  varying float vKind;
  varying float vStrength;
  varying float vSeed;
  varying float vSun;
  varying float vWet;
  varying float vRunning;
  varying vec2 vHeading;

  vec3 at(vec2 ndc) {
    return texture2D(picture, clamp(ndc * 0.5 + 0.5, vec2(0.002), vec2(0.998))).rgb;
  }

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  // Smooth noise (0..1), its own for each spot.
  float noise(vec2 p) {
    p += vSeed * 91.7;
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }

  // The lens's barrel cuts discs toward the edges of the picture into a cat's eye: the disc as
  // seen through a second circle shifted toward the middle of the picture.
  float catsEye(vec2 p, float soft) {
    // Only out toward the picture's edges, and mildly.
    vec2 toEdge = vec2(vCenter.x * aspect, vCenter.y);
    float far = smoothstep(${LENS.catsEye.from.toFixed(2)}, 1.6, length(toEdge));
    float cut = length(p - toEdge * ${LENS.catsEye.shift.toFixed(2)} * far) / 1.3;
    return 1.0 - smoothstep(1.0 - soft, 1.0, cut);
  }

  // How soft its edge is: some much blurrier than the rest.
  float discEdge() {
    float blur = hash(vec2(vSeed, 5.7)) < ${LENS.blurry.toFixed(2)} ? ${LENS.blur.toFixed(2)} * (0.6 + 0.4 * hash(vec2(vSeed, 6.1))) : 0.0;
    return max(blur, ${LENS.dirt.edge.toFixed(3)} * (0.6 + 1.6 * hash(vec2(vSeed, 8.3))));
  }

  // A drop that has started running is longer along its way, round at its front and narrower
  // behind: where p falls within that shape, as within a round one.
  vec2 dropShape(vec2 p) {
    float w = vKind > 0.5 && vKind < 1.5 ? smoothstep(0.0, 1.0, vRunning) : 0.0;
    float tall = 1.0 + w * mix(${LENS.snow.tall[0].toFixed(2)}, ${LENS.snow.tall[1].toFixed(2)}, hash(vec2(vSeed, 4.4)));
    // In the drop's own frame: its way is down.
    vec2 back = -vHeading;
    p = vec2(dot(p, vec2(back.y, -back.x)), dot(p, back));
    vec2 q = vec2(p.x, p.y / tall);
    q.x /= 1.0 - w * ${LENS.snow.taper.toFixed(2)} * clamp(q.y, -1.0, 1.0);
    return q;
  }

  // Its edge a little uneven.
  float edgeWobble() {
    return (noise(vec2(atan(vP.y, vP.x) * 1.6, 0.0)) - 0.5) * 0.06;
  }
`;

const FRAGMENT = /* glsl */ `
  ${SHARED}
  uniform vec3 dirtColour;
  uniform vec4 dirtLight;
  uniform vec4 snowLight;
  uniform vec2 rainbow;
  uniform float blobEdge;
  // The picture round its middle.
  vec3 around() {
    vec2 s = vec2(vRadius / aspect, vRadius) * 0.7;
    return (at(vCenter) * 2.0 + at(vCenter + vec2(s.x, 0.0)) + at(vCenter - vec2(s.x, 0.0))
      + at(vCenter + vec2(0.0, s.y)) + at(vCenter - vec2(0.0, s.y))) / 6.0;
  }

  float glow(vec4 k) {
    float light = dot(around(), vec3(0.3, 0.59, 0.11));
    return k.x + k.y * light + k.z * vSun;
  }

  // Dirt's face: a round disc, smudged inside, its rim brighter on one side, its edge uneven.
  float dirtFace(vec2 p, float edge, float side, float smudge, float specks, float wobble) {
    float d = length(p) + wobble;
    float disc = (1.0 - smoothstep(1.0 - edge, 1.0, d)) * catsEye(p, edge);
    float rim = smoothstep(0.72, 0.97, d) * side;
    return disc * (0.6 + 0.5 * smudge - 0.12 * specks + 0.45 * rim * (1.0 - edge));
  }

  // Snow's face: a round disc, its rim bright.
  float snowFace(vec2 p, float edge, float side, float smudge, float specks, float wobble, out float rim, out float d) {
    d = length(p) + wobble;
    float disc = (1.0 - smoothstep(1.0 - edge, 1.0, d)) * catsEye(p, edge);
    rim = smoothstep(0.7, 0.94, d) * side * (1.0 - edge);
    // Melted to water, it's clear: its fill all but gone, its rim brighter.
    float fill = (0.6 + 0.45 * smudge - 0.11 * specks) * (1.0 - 0.9 * vWet);
    return disc * (fill + 0.5 * rim * (1.0 + 0.4 * vWet));
  }

  // With the sun behind it, its rim splits into a rainbow (d: how far out, 1 at its edge), × strength.
  vec3 sunColours(float d, float strength) {
    float band = smoothstep(0.62, 0.88, d) * (1.0 - smoothstep(0.98, 1.06, d));
    vec3 spectrum = 0.5 + 0.5 * cos(6.2832 * (clamp((d - 0.66) / 0.36, 0.0, 1.0) + vec3(0.0, 0.33, 0.67)));
    return mix(vec3(1.0), spectrum * 2.0, strength * vSun * band);
  }

  void main() {
    vec3 c;
    // Each its own: how bright (0.6..1.2), the light on its rim from one side.
    float own = 0.6 + 0.6 * hash(vec2(vSeed, 3.1));
    float side = 0.75 + 0.5 * dot(normalize(vP + 1e-4), vec2(cos(vSeed * 40.0), sin(vSeed * 40.0)));
    // Some with their colours split a little, red outward and blue inward, more toward the edges.
    vec2 outward = normalize(vec2(vCenter.x * aspect, vCenter.y) + 1e-4);
    float split = hash(vec2(vSeed, 9.2)) < ${LENS.splitShare.toFixed(2)} ? ${LENS.split.toFixed(3)} * (0.5 + length(vCenter)) : 0.0;
    vec2 shift = outward * split;
    // Dirt in it: smudges and specks over its face, its edge a little uneven.
    float smudge = noise(vP * 2.2) * 0.6 + noise(vP * 5.5 + 7.0) * 0.4;
    float specks = smoothstep(0.78, 0.9, noise(vP * 11.0 + 3.0));
    float wobble = edgeWobble();
    float edge = discEdge();
    if (vKind < 0.5) {
      vec3 face = vec3(
        dirtFace(vP - shift, edge, side, smudge, specks, wobble),
        dirtFace(vP, edge, side, smudge, specks, wobble),
        dirtFace(vP + shift, edge, side, smudge, specks, wobble));
      c = dirtColour * sunColours(length(vP) + wobble, rainbow.y) * glow(dirtLight) * face * own;
    } else if (vKind < 1.5) {
      float rim;
      float d;
      vec2 q = dropShape(vP);
      edge = max(edge, ${LENS.snow.dropEdge.toFixed(2)} * vWet);
      float g = snowFace(q, edge, side, smudge, specks, wobble, rim, d);
      float rimShifted;
      float dShifted;
      vec3 face = vec3(snowFace(q - shift, edge, side, smudge, specks, wobble, rimShifted, dShifted), g, snowFace(q + shift, edge, side, smudge, specks, wobble, rimShifted, dShifted));
      vec3 tint = sunColours(d, rainbow.x);
      // Water takes the colour of what's behind it.
      vec3 seen = around();
      tint *= mix(vec3(1.0), seen / max(0.05, dot(seen, vec3(0.3, 0.59, 0.11))), vWet * 0.8);
      c = tint * glow(snowLight) * face * own;
    } else if (vKind > 2.5) {
      // Mud adds no light (see REFRACT).
      discard;
    } else {
      // Snow: a soft white blob, lumpy, brightest in its middle.
      float d = length(vP) + (smudge - 0.5) * 0.35;
      float disc = 1.0 - smoothstep(1.0 - blobEdge, 1.0, d);
      c = vec3(1.0, 0.99, 0.97) * glow(snowLight) * 1.4 * disc * (0.7 + 0.5 * smudge) * own;
    }
    gl_FragColor = vec4(min(c * vStrength, vec3(1.0)), 1.0);
  }`;

/**
 * The drops melted from snow, drawn first, over the picture: each a little lens on the glass,
 * showing the picture behind it turned over and magnified (more toward its rim), blurred as the
 * small copy is; it comes in as the snow melts. And mud, out of focus: a soft dark smudge.
 */
const REFRACT = /* glsl */ `
  ${SHARED}
  uniform float lensing;
  uniform float clear;
  uniform vec3 mudColour;
  uniform vec3 mudTint;
  uniform vec2 mudLight;
  uniform vec2 mudOpacity;
  uniform vec2 mudEdge;
  uniform vec2 mudLumps;
  uniform vec2 mudLumpSize;
  uniform vec2 mudSquash;

  // The picture behind this point of the spot, blurred over blur × its radius.
  vec3 behind(float blur) {
    vec2 c = vCenter + vec2(vP.x / aspect, vP.y) * vRadius;
    vec2 b = vec2(1.0 / aspect, 1.0) * vRadius * blur;
    return (at(c) * 2.0 + at(c + vec2(b.x, 0.0)) + at(c - vec2(b.x, 0.0)) + at(c + vec2(0.0, b.y)) + at(c - vec2(0.0, b.y))) / 6.0;
  }

  void main() {
    if (vKind > 2.5) {
      // Lumpy all round, and far softer than any disc: each its own softness, lumps and squash.
      float edge = mix(mudEdge.x, mudEdge.y, hash(vec2(vSeed, 3.1)));
      float lumps = mix(mudLumps.x, mudLumps.y, hash(vec2(vSeed, 3.7)));
      float lumpSize = mix(mudLumpSize.x, mudLumpSize.y, hash(vec2(vSeed, 4.9)));
      float squash = mix(mudSquash.x, mudSquash.y, hash(vec2(vSeed, 5.3)));
      float turn = hash(vec2(vSeed, 6.7)) * 3.14159;
      vec2 way = vec2(cos(turn), sin(turn));
      vec2 q = vec2(dot(vP, way), dot(vP, vec2(-way.y, way.x)) * squash);
      float d = length(q) + (noise(vP * lumpSize) - 0.5) * lumps;
      float body = (1.0 - smoothstep(1.0 - edge, 1.0, d)) * catsEye(vP, edge);
      if (body <= 0.0) discard;
      // Thicker in places, thinner in others, only broadly: out of focus, it shows no grain.
      float thick = 0.6 + 0.4 * noise(vP * 2.0 + 11.0);
      float opacity = mix(mudOpacity.x, mudOpacity.y, hash(vec2(vSeed, 2.3)));
      vec3 seen = behind(0.5);
      vec3 mud = mudColour * (mudLight.x + mudLight.y * dot(seen, vec3(0.3, 0.59, 0.11)) * 4.0);
      // Where it's thin, the light comes through it, browned.
      vec3 colour = mix(seen * mudTint, mud, smoothstep(0.4, 0.95, thick * body));
      gl_FragColor = vec4(colour, body * thick * opacity * vStrength);
      return;
    }
    if (vKind < 0.5 || vKind > 1.5 || vWet <= 0.0) discard;
    float edge = discEdge();
    vec2 q = dropShape(vP);
    edge = max(edge, ${LENS.snow.dropEdge.toFixed(2)} * vWet);
    float d = length(q) + edgeWobble();
    float disc = (1.0 - smoothstep(1.0 - edge, 1.0, d)) * catsEye(q, edge);
    if (disc <= 0.0) discard;
    vec2 bend = -vP * (0.7 + 0.5 * d * d) * vRadius * lensing;
    // Blurred: the picture there, and round it.
    vec2 c = vCenter + vec2(bend.x / aspect, bend.y);
    vec2 b = vec2(1.0 / aspect, 1.0) * vRadius * ${LENS.snow.dropBlur.toFixed(2)};
    vec3 seen = at(c) * 0.2;
    seen += (at(c + vec2(b.x, 0.0)) + at(c - vec2(b.x, 0.0)) + at(c + vec2(0.0, b.y)) + at(c - vec2(0.0, b.y))) * 0.12;
    seen += (at(c + b * 0.7) + at(c - b * 0.7) + at(c + vec2(b.x, -b.y) * 0.7) + at(c + vec2(-b.x, b.y) * 0.7)) * 0.08;
    gl_FragColor = vec4(seen, disc * vWet * clear * vStrength);
  }`;

/** Shrinks the picture into the small copy the spots see, averaging 4 × 4 samples per pixel. */
const SHRINK_FRAGMENT = /* glsl */ `
  uniform sampler2D source;
  uniform vec2 step;
  varying vec2 vUv;
  void main() {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      for (int j = 0; j < 4; j++) {
        sum += texture2D(source, vUv + (vec2(float(i), float(j)) - 1.5) * step).rgb;
      }
    }
    gl_FragColor = vec4(sum / 16.0, 1.0);
  }`;

const _at = new THREE.Vector3();
const _ray = new THREE.Vector3();
const _size = new THREE.Vector2();
const lerpIn = (range: readonly number[]) => THREE.MathUtils.lerp(range[0], range[1], Math.random());

/**
 * Spots of snow and dirt on the camera's lens (see LENS), added over the finished picture: the
 * picture is copied first and shrunk, for the spots to glow with the light round them.
 */
export class LensDirt {
  /** Drawn (not in photo mode or the map view): hidden, it keeps what's on it for later. */
  visible = true;
  /** How far down the biome progression the car is (m, see Biome.distance): snow melts on the lens only toward the thaw (see LENS.snow.melting). */
  downhill = 0;
  private readonly spots: Spot[] = [];
  /** The spots of the camera put away while another is in use (see putAway). */
  private away: Spot[] = [];
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private readonly refract: THREE.ShaderMaterial;
  private readonly attributes: Record<'center' | 'radius' | 'kind' | 'strength' | 'seed' | 'sun' | 'wet' | 'running' | 'heading', THREE.InstancedBufferAttribute>;
  /** The picture as drawn, and shrunk (see LENS.copyHeight). */
  private frame: THREE.FramebufferTexture | null = null;
  private small: THREE.WebGLRenderTarget | null = null;
  private readonly shrinkScene = new THREE.Scene();
  private readonly shrink: THREE.ShaderMaterial;
  private readonly lastEye = new THREE.Vector3();
  private readonly moving = new THREE.Vector3();
  private seen = false;

  constructor(private readonly view: THREE.PerspectiveCamera) {
    const quad = new THREE.PlaneGeometry(2, 2);
    this.geometry.index = quad.index;
    this.geometry.setAttribute('position', quad.getAttribute('position'));
    const n = LENS.most;
    const attribute = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage);
    this.attributes = { center: attribute(2), radius: attribute(1), kind: attribute(1), strength: attribute(1), seed: attribute(1), sun: attribute(1), wet: attribute(1), running: attribute(1), heading: attribute(2) };
    for (const [name, a] of Object.entries(this.attributes)) this.geometry.setAttribute(name, a);
    this.geometry.instanceCount = 0;
    const D = LENS.dirt;
    const S = LENS.snow;
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        picture: { value: null },
        aspect: { value: 1 },
        dirtColour: { value: D.colour },
        dirtLight: { value: new THREE.Vector4(D.ambient, D.light, D.sunGlow, 0) },
        snowLight: { value: new THREE.Vector4(S.ambient, S.light, S.sunGlow, 0) },
        rainbow: { value: new THREE.Vector2(LENS.rainbow.snow, LENS.rainbow.dirt) },
        blobEdge: { value: S.blobEdge },
      },
      // Light screened over the picture: lighter, overlapping spots more so, never past white.
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneMinusDstColorFactor,
      blendDst: THREE.OneFactor,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    // First the drops melted from snow, showing the picture through themselves; then the light.
    this.refract = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: REFRACT,
      uniforms: {
        picture: { value: null },
        aspect: { value: 1 },
        lensing: { value: LENS.snow.lensing },
        clear: { value: LENS.snow.clear },
        mudColour: { value: LENS.mud.colour },
        mudTint: { value: LENS.mud.tint },
        mudLight: { value: new THREE.Vector2(LENS.mud.ambient, LENS.mud.light) },
        mudOpacity: { value: new THREE.Vector2(...LENS.mud.opacity) },
        mudEdge: { value: new THREE.Vector2(...LENS.mud.edge) },
        mudLumps: { value: new THREE.Vector2(...LENS.mud.lumps) },
        mudLumpSize: { value: new THREE.Vector2(...LENS.mud.lumpSize) },
        mudSquash: { value: new THREE.Vector2(...LENS.mud.squash) },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const drops = new THREE.Mesh(this.geometry, this.refract);
    drops.frustumCulled = false;
    drops.renderOrder = 0;
    this.scene.add(drops);
    const mesh = new THREE.Mesh(this.geometry, this.material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    this.scene.add(mesh);

    this.shrink = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: SHRINK_FRAGMENT,
      uniforms: { source: { value: null }, step: { value: new THREE.Vector2() } },
      depthTest: false,
      depthWrite: false,
    });
    const shrinkQuad = new THREE.Mesh(quad, this.shrink);
    shrinkQuad.frustumCulled = false;
    this.shrinkScene.add(shrinkQuad);
  }

  /**
   * Spray of `kind` flew into the lens through `at` (world, on the plane `LENS.reach` in front of
   * it): it leaves spots, by chance (see LENS), or for `sure`.
   */
  hit(kind: LensSpot, at: THREE.Vector3, sure = false): void {
    if (!this.visible) return;
    this.view.updateMatrixWorld();
    _at.copy(at).project(this.view);
    if (Math.abs(_at.x) > 1 || Math.abs(_at.y) > 1 || _at.z > 1) return;
    if (!sure) {
      const C = LENS.centre;
      const off = Math.hypot(_at.x * this.view.aspect, _at.y);
      const chance = LENS[kind].stick * THREE.MathUtils.lerp(C.boost, 1, THREE.MathUtils.smoothstep(off, 0, C.radius));
      if (Math.random() >= chance) return;
    }
    this.splat(kind, _at.x, _at.y);
  }

  /** Dev: a few hits of each across the lens at once. */
  splash(): void {
    for (let i = 0; i < 16; i++) this.splat(i % 2 === 0 ? 'dirt' : 'snow', Math.random() * 1.6 - 0.8, Math.random() * 1.6 - 0.8);
  }

  /** A clean lens. */
  clear(): void {
    this.spots.length = 0;
    this.away = [];
  }

  /**
   * Another camera takes over for a while (photo mode's): this one's spots are put away, as they
   * are, and the other starts with a clean lens of its own.
   */
  putAway(): void {
    this.away = this.spots.splice(0);
    this.seen = false;
  }

  /** Back to the camera put away (see putAway): its spots again, the other's gone. */
  bringBack(): void {
    this.spots.splice(0, this.spots.length, ...this.away);
    this.away = [];
    this.seen = false;
  }

  /** Each frame (game time): spots fade and blow off; a camera that jumped (another one) starts clean. */
  update(dt: number): void {
    const eye = this.view.position;
    if (this.seen && eye.distanceTo(this.lastEye) > LENS.cut) {
      // This camera's lens only: one put away keeps its spots.
      this.spots.length = 0;
      this.seen = false;
    }
    if (this.seen && dt > 0) this.moving.copy(eye).sub(this.lastEye).divideScalar(dt);
    else this.moving.set(0, 0, 0);
    this.lastEye.copy(eye);
    this.seen = true;
    const blowing = LENS.wind * Math.max(0, this.moving.length() - LENS.windFrom) ** 2;
    const aspect = this.view.aspect;
    let i = 0;
    while (i < this.spots.length) {
      const s = this.spots[i];
      s.age += dt;
      const x0 = s.x;
      const y0 = s.y;
      // A drop creeps down in fits, a little aside.
      const drop = this.isDrop(s);
      if (drop && !s.into) {
        // Starting by chance; stopping too, but a big, heavy drop seldom stops.
        const heavy = Math.min(1, (LENS.snow.size[1] / s.r) ** 3);
        if (Math.random() < LENS.snow.fits * (s.sliding ? heavy : 1) * dt) s.sliding = !s.sliding;
        // Gathering speed and losing it smoothly.
        s.speed += ((s.sliding ? s.slide : 0) - s.speed) * (1 - Math.exp(-LENS.snow.ease * dt));
        s.y -= s.speed * dt;
        s.x += s.drift * (s.speed / s.slide) * dt;
      }
      const blow = blowing * (s.kind === DIRT || s.kind === MUD ? LENS.dirt.blow : LENS.snow.blow) * dt;
      if (blow > 0) {
        const out = Math.hypot(s.x, s.y) || 1;
        s.x += (s.x / out) * blow;
        s.y += (s.y / out) * blow;
      }
      // A drop on the move stretches along its way, turning with it.
      if (drop) {
        const dx = (s.x - x0) * aspect;
        const dy = s.y - y0;
        const moved = Math.hypot(dx, dy);
        // How visibly it moves (1 from `visible` screens/s): a drop crawling too slowly to see keeps its shape.
        const visibly = dt > 0 ? Math.min(1, moved / dt / LENS.snow.visible) : 0;
        if (moved > 1e-6) {
          const k = 1 - Math.exp(-LENS.snow.turn * visibly * dt);
          s.headingX += (dx / moved - s.headingX) * k;
          s.headingY += (dy / moved - s.headingY) * k;
          const length = Math.hypot(s.headingX, s.headingY) || 1;
          s.headingX /= length;
          s.headingY /= length;
        }
        if (visibly >= 1 || s.running > 0) s.running = Math.min(1, s.running + dt / LENS.snow.stretching);
      }
      // Merging: pulled into the other in a snap, shrinking as it goes; the other grows.
      const snap = 1 - Math.exp(-LENS.snow.snap * dt);
      if (s.into) {
        s.x += (s.into.x - s.x) * snap;
        s.y += (s.into.y - s.y) * snap;
        s.r += (s.r * 0.2 - s.r) * snap;
      }
      if (s.grow > s.r) s.r += (s.grow - s.r) * snap;
      const off = Math.abs(s.x) > 1 + s.r || Math.abs(s.y) > 1 + s.r;
      const swallowed = s.into !== null && (Math.hypot((s.into.x - s.x) * aspect, s.into.y - s.y) < s.into.r * 0.1 || !this.spots.includes(s.into));
      if (off || s.age >= s.life || swallowed) {
        this.spots.splice(i, 1);
        continue;
      }
      i++;
    }
    this.merge(aspect);
  }

  /** A snow spot melted to a drop (past half its melting). */
  private isDrop(s: Spot): boolean {
    return s.kind === SNOW && s.age > s.wetAt + LENS.snow.wetting * 0.5;
  }

  /** Drops that touch start merging: the smaller into the larger (see LENS.snow.touch). */
  private merge(aspect: number): void {
    const S = LENS.snow;
    for (let i = 0; i < this.spots.length; i++) {
      const a = this.spots[i];
      if (a.into || !this.isDrop(a)) continue;
      for (let j = i + 1; j < this.spots.length; j++) {
        const b = this.spots[j];
        if (b.into || !this.isDrop(b)) continue;
        if (Math.hypot((a.x - b.x) * aspect, a.y - b.y) > (a.r + b.r) * S.touch) continue;
        const [big, small] = a.grow >= b.grow ? [a, b] : [b, a];
        small.into = big;
        // Their water together, heavier: it runs, and lasts as long as the longer-lived.
        big.grow = Math.cbrt(big.grow ** 3 + small.grow ** 3);
        big.sliding = true;
        big.slide = Math.min(big.slide * S.merged, S.slide[1] * 2);
        big.life = Math.max(big.life, big.age + (small.life - small.age));
        if (small === a) break;
      }
    }
  }

  /** Over the picture just drawn (see Stage.render), `sunShining` how clear the sun is (0..1). */
  draw(renderer: THREE.WebGLRenderer, sunShining: number): void {
    if (!this.visible || this.spots.length === 0) return;
    const size = renderer.getDrawingBufferSize(_size);
    this.copyPicture(renderer, size);
    for (const material of [this.refract, this.material]) {
      material.uniforms.picture.value = this.small?.texture ?? null;
      material.uniforms.aspect.value = size.x / size.y;
    }
    const A = this.attributes;
    const [full, none] = LENS.sun.map(Math.cos);
    this.view.updateMatrixWorld();
    this.spots.forEach((s, i) => {
      A.center.setXY(i, s.x, s.y);
      A.radius.setX(i, s.r);
      A.kind.setX(i, s.kind);
      // A blob melts away over its life; the others fade at the end of theirs.
      const fade = s.kind === DIRT || s.kind === MUD ? LENS.dirt.fade : LENS.snow.fade;
      A.strength.setX(i, s.kind === BLOB ? 1 - s.age / s.life : Math.min(1, (s.life - s.age) / fade));
      A.seed.setX(i, s.seed);
      // The sun behind it, on (or near) its ray through the lens.
      _ray.set(s.x, s.y, 0.5).unproject(this.view).sub(this.view.position).normalize();
      A.sun.setX(i, sunShining * THREE.MathUtils.smoothstep(_ray.dot(SUN_DIR), none, full));
      A.wet.setX(i, THREE.MathUtils.clamp((s.age - s.wetAt) / LENS.snow.wetting, 0, 1));
      A.running.setX(i, s.running);
      A.heading.setXY(i, s.headingX, s.headingY);
    });
    for (const a of Object.values(A)) a.needsUpdate = true;
    this.geometry.instanceCount = this.spots.length;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.scene, this.camera);
    renderer.autoClear = autoClear;
  }

  /** A particle's spot at (x, y): dirt a round disc or a smudge of mud; snow a white disc, by chance on a blob. */
  private splat(kind: LensSpot, x: number, y: number): void {
    const K = LENS[kind];
    if (kind === 'dirt' && Math.random() < LENS.mud.share) {
      this.add(MUD, x, y, lerpIn(LENS.mud.size), lerpIn(K.life));
      return;
    }
    if (kind === 'snow' && Math.random() < LENS.snow.blob) this.add(BLOB, x, y, lerpIn(LENS.snow.blobSize), lerpIn(LENS.snow.melt));
    const at = this.add(kind === 'dirt' ? DIRT : SNOW, x, y, lerpIn(K.size), lerpIn(K.life));
    // Some snow melts to water, and stays a while longer.
    if (at && kind === 'snow' && Math.random() < LENS.snow.watery * THREE.MathUtils.smoothstep(this.downhill, LENS.snow.melting[0], LENS.snow.melting[1])) {
      at.wetAt = lerpIn(LENS.snow.wetAfter);
      at.life = Math.max(at.life, at.wetAt + LENS.snow.wetting) + lerpIn(LENS.snow.wetLife);
    }
  }

  /** The picture just drawn, copied and shrunk for the spots (see LENS.copyHeight). */
  private copyPicture(renderer: THREE.WebGLRenderer, size: THREE.Vector2): void {
    if (!this.frame || !this.small || this.frame.image.width !== size.x || this.frame.image.height !== size.y) {
      this.frame?.dispose();
      this.frame = new THREE.FramebufferTexture(size.x, size.y);
      this.frame.minFilter = THREE.LinearFilter;
      this.frame.magFilter = THREE.LinearFilter;
      const height = LENS.copyHeight;
      this.small?.dispose();
      this.small = new THREE.WebGLRenderTarget(Math.round((height * size.x) / size.y), height, { depthBuffer: false });
    }
    renderer.copyFramebufferToTexture(this.frame);
    this.shrink.uniforms.source.value = this.frame;
    // A small pixel covers many of the picture's: its 4 × 4 samples spread across them.
    this.shrink.uniforms.step.value.set(1 / (this.small.width * 4), 1 / (this.small.height * 4));
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(this.small);
    renderer.render(this.shrinkScene, this.camera);
    renderer.setRenderTarget(before);
  }

  /** A new spot, or none (null) on a full lens. */
  private add(kind: Spot['kind'], x: number, y: number, r: number, life: number): Spot | null {
    if (this.spots.length >= LENS.most) return null;
    if (kind !== BLOB) {
      const at = this.room(x, y, r);
      if (!at) return null;
      [x, y] = at;
    }
    const S = LENS.snow;
    const slide = lerpIn(S.slide);
    const spot = { kind, x, y, r, age: 0, life, wetAt: Infinity, slide, drift: slide * S.drift * (Math.random() * 2 - 1), sliding: false, speed: 0, running: 0, headingX: 0, headingY: -1, into: null, grow: r, seed: Math.random() };
    this.spots.push(spot);
    return spot;
  }

  /** Where near (x, y) a spot of radius `r` sits on top of none of the others (see LENS.apart), or null. */
  private room(x: number, y: number, r: number): [number, number] | null {
    const aspect = this.view.aspect;
    for (let t = 0; t <= LENS.fitTries; t++) {
      let px = x;
      let py = y;
      if (t > 0) {
        const a = Math.random() * Math.PI * 2;
        const d = r * (0.5 + (1.5 * t) / LENS.fitTries);
        px += (Math.cos(a) * d) / aspect;
        py += Math.sin(a) * d;
        if (Math.abs(px) > 1 || Math.abs(py) > 1) continue;
      }
      if (this.spots.every((s) => s.kind === BLOB || this.apart(s, px, py, r, aspect))) return [px, py];
    }
    return null;
  }

  /** Whether a spot at (x, y) of radius `r` and `s` are far enough apart not to sit on top of each other (see LENS.apart). */
  private apart(s: Spot, x: number, y: number, r: number, aspect: number): boolean {
    // In units of the screen's half height, as the radii are (x is stretched by the aspect).
    const dx = (x - s.x) * aspect;
    const dy = y - s.y;
    const least = LENS.apart * Math.max(s.r, r);
    return dx * dx + dy * dy >= least * least;
  }
}
