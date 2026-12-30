import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { BIOME_CLOUDS, type Biome } from '../world/biome';
import { MOUNTAIN_SLOPE } from '../world/slope';
import { cloudShadow } from './cloudShadow';
import { SUN_DIR } from './stage';

/** A layer of clouds between two heights (m, over the car's own height, wherever it is on the mountain). */
interface Layer {
  base: number;
  top: number;
}

/**
 * Clouds from the snow to the steppe: real volumes of cloud, marched through and lit by the sun.
 *
 * As the snow eases, its one grey cloud (see OVERCAST) breaks up into heavy weather, dark and nearly
 * closing the sky, coming out as the overcast goes from `emerge[0]` to `emerge[1]`; it blows over
 * into the thaw's big ones and those into the grassland's fair-weather heaps, which thin out and
 * dissolve toward the desert, whose sky is empty (where: see BIOME_CLOUDS).
 *
 * They lie in one layer, between the heights `fair` or in heavy weather `heavy`. It bends down with
 * the earth, one of `earth` m radius (far smaller than the real one, so it reaches the horizon
 * sooner), and down with the mountain ahead (by `sink` × the metres downhill, squared), so the clouds
 * go on down to where the land ends. None lies in the mountainside (`slope`, rise over run; whole
 * from `free` m over it), and seen from down on it they fade out before it, where they'd be cut off
 * by land that has itself melted into the sky (out at `edge` m: see Stage.viewDistance).
 *
 * `cover` is how much of the sky they take ([heavy, thaw, grassland], 0..1), wandering by ± `patchy`
 * over `patches` m. While it still snows they close the sky (`closed`: over 1, as
 * they're thinner and thicker here and there); toward the desert it goes down to `last`, where the
 * last of them is gone (measured). Where they are comes from two noises seen from above,
 * `groups` of them (repeating every so many m) and single ones (`size`, `apart` of the say, [fair,
 * heavy]), so they're of all sizes, with open sky between, both without their finest detail (their
 * `smooth`th level, [fair, heavy], each half as fine as the last), which would only eat small holes in them
 * (nor have heavy weather's billows); each is flat below and heaped higher the further in
 * from its side, all the way up from `heaped` in (as a share of the cover; [fair, heavy]: so heavy
 * weather is thick right in from its edges, and no sun gets through but there). Out of their sides and
 * tops bulge billows (every `billows` m) with finer ones on them (`fine`, `small` of
 * the say; each of them of three sizes, `octaves`), eating into them by up to
 * `eaten` of the layer's height; in heavy weather their undersides hang down in lumps (by up to
 * `hang` of it). They're as thick as they get (`dense` per m) within 1 / `crisp` of the fair layer's
 * height. They blow at `wind` m/s (x, z), `heavyWind` × in heavy weather, and change shape as they
 * go, through the noise at `churn` m/s, the finer billows `boil` × faster. They fade into the haze
 * over about `haze` m, in heavy weather `heavyHaze` (or the dark ones far off seem to stand in front
 * of those overhead). They hide the sun as they pass in front of it, and throw their shadows on the
 * land (see SHADOW).
 *
 * What the camera sees of them is kept in a map of the whole sky round it, drawn anew a strip at a
 * time over `strips` frames, the last whole map fading into the next meanwhile: far off as they are,
 * they look the same from one frame to the next. At most `steps` through the layer. Feel values.
 */
const CLOUDS = {
  emerge: [0.95, 0.5] as const,
  fair: { base: 620, top: 1500 } as Layer,
  heavy: { base: 480, top: 1900 } as Layer,
  earth: 250_000,
  sink: 2.6e-5,
  slope: MOUNTAIN_SLOPE,
  free: 300,
  edge: 1000,
  cover: [0.66, 0.48, 0.27] as const,
  closed: 1.45,
  last: 0.08,
  patchy: 0.25,
  patches: 17_000,
  groups: 11_000,
  size: 4300,
  apart: [0.4, 0.2] as const,
  smooth: [1, 2] as const,
  heaped: [0.45, 0.15] as const,
  billows: 1900,
  fine: 650,
  small: 0.3,
  octaves: [0.7, 0.22, 0.08] as const,
  eaten: 0.42,
  hang: 0.3,
  dense: 0.014,
  crisp: 5,
  wind: [20, -7] as const,
  heavyWind: 2,
  churn: 5,
  boil: 2.5,
  haze: 12_000,
  heavyHaze: 5000,
  far: 26_000,
  steps: 72,
  strips: 40,
  map: [3072, 768] as const,
  /** The map's rows go from `down`° below the horizon to straight up, closest together low down. */
  down: 24,
  noise: 96,
  /** Changes with the car's place are eased at this rate (1/s). */
  ease: 0.8,
};

/**
 * Their shadows (see cloudShadow): a map of `map` texels a side over `size` m round the camera
 * (more than the land shows, with the mountainside's height against the sun's slant), each looking
 * for the sun through the layer in `steps`. How much the sun is hidden at the camera is read back
 * from it, a few frames late, and eased at `ease` (1/s, real time). Feel values.
 */
const SHADOW = { map: 256, size: 3072, steps: 20, ease: 5 };

/** The sunlight on them and the light from the sky all round, in fair and heavy weather; and how much more shines through toward the sun. */
const LIGHT = {
  sun: new THREE.Color('#fff6e8').multiplyScalar(0.8),
  sky: new THREE.Color('#b3c6de'),
  heavySun: new THREE.Color('#dfe4ea').multiplyScalar(0.5),
  heavySky: new THREE.Color('#8b98a9'),
  through: 0.45,
};

/**
 * They're drawn as if painted, simpler than real ones, to go with the low-poly land. A cloud's outline is where it covers `outline` of what's
 * behind it, blurred by `edge` either way. Inside it are three tones, darkest first: `tones` is how
 * much of the sun and of the sky's light each sends this way, `steps` the shares of sunlight where
 * one goes over into the next, blurred by `soft` either way. Fair-weather ones are lit from above:
 * `under` of the light is left on their undersides. Hardly any sun gets through heavy weather: the
 * lumps hanging lowest from it are darker, those highest up lighter (`lumps` × a tone).
 *
 * Falling snow veils them: the tones run together into the middle one, leaving (1 − how hard it
 * snows)^`veil` of the difference between them.
 *
 * The shapes are evened out over `round` texels of the map (near the horizon more: the wide ones
 * too, up to `high` rad), so they have no crumbs along their edges; each of `round` a half and a
 * whole number, which cancels the march's uneven starts, differing from one texel to the next. Feel
 * values.
 */
const PAINT = {
  outline: 0.5,
  edge: 0.22,
  tones: {
    fair: [[0.3, 0.84], [0.6, 0.92], [0.92, 1]] as const,
    heavy: [[0.2, 0.8], [0.52, 0.86], [0.92, 1]] as const,
  },
  steps: { fair: [0.22, 0.5] as const, heavy: [0.45, 0.8] as const },
  soft: 0.26,
  under: 0.4,
  lumps: [0.84, 1.08] as const,
  veil: 2,
  round: [1.5, 3.5] as const,
  high: 0.4,
};

const f = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));
const vec = (v: readonly number[]) => `vec${v.length}(${v.map(f)})`;
/** GLSL: one of PAINT's tones, by how heavy the weather is in the sky's shader. */
const tone = (i: 0 | 1 | 2) => `mix(${vec(PAINT.tones.fair[i])}, ${vec(PAINT.tones.heavy[i])}, cloudHeavy)`;

/** Shared uniforms the sky shader draws the clouds from (see CLOUD_SKY_GLSL): this module sets them. */
export const cloudSky = {
  cloudMapFrom: { value: null as THREE.Texture | null },
  cloudMapTo: { value: null as THREE.Texture | null },
  /** How far the one map has faded into the other, and how much the clouds show. */
  cloudFade: { value: 0 },
  cloudShown: { value: 0 },
  /** How high the camera is over the mountainside (m): over the plain slope through the car. */
  cloudOver: { value: 0 },
  /** How far under the clouds the camera is (m), and how far it has moved among them since each map was begun. */
  cloudUnder: { value: 0 },
  cloudMovedFrom: { value: new THREE.Vector3() },
  cloudMovedTo: { value: new THREE.Vector3() },
  /** How heavy the weather is (0..1). */
  cloudHeavy: { value: 0 },
  /** How much of the difference between their tones is seen through the falling snow (0..1: see PAINT.veil). */
  cloudContrast: { value: 1 },
  cloudSun: { value: new THREE.Color() },
  cloudAmbient: { value: new THREE.Color() },
};

/** The map's rows: elevation (rad) ↔ v (0..1), by a logarithm, so the rows near the horizon lie closest. */
const LOW = (-CLOUDS.down * Math.PI) / 180;
const BEND = 0.6;
const SPAN = Math.log((Math.PI / 2 + BEND) / (LOW + BEND));

/** GLSL: how the layer bends down looking along `d` (its height × the distance squared), and where a line of sight meets it. */
const BENT_GLSL = /* glsl */ `
  float bent(vec3 d) {
    float ahead = max(-d.z, 0.0);
    return ${f(0.5 / CLOUDS.earth)} * (1.0 - d.y * d.y) + ${f(CLOUDS.sink)} * ahead * ahead;
  }
  // Where a line from the height y, rising dy a metre, crosses the height h bent by k, on its way down (side −1) or up (1); −1 nowhere.
  float crossing(float y, float dy, float h, float side, float k) {
    float disc = dy * dy - 4.0 * k * (y - h);
    return disc < 0.0 ? -1.0 : (-dy + side * sqrt(disc)) / (2.0 * k);
  }`;

/**
 * GLSL for the sky: `vec3 cloudsAt( vec3 d )`, the clouds looking along `d` (world, unit): the
 * sunlight and the sky's light they send this way (0..1), and how much they cover the sky (see PAINT); and
 * `vec3 withClouds( vec3 sky, vec3 d, vec3 sunDir )`, the sky's colour there with them over it.
 */
export const CLOUD_SKY_GLSL = /* glsl */ `
  uniform sampler2D cloudMapFrom;
  uniform sampler2D cloudMapTo;
  uniform float cloudFade;
  uniform float cloudShown;
  uniform float cloudOver;
  uniform float cloudUnder;
  uniform float cloudHeavy;
  uniform float cloudContrast;
  uniform vec3 cloudMovedFrom;
  uniform vec3 cloudMovedTo;
  ${BENT_GLSL}
  uniform vec3 cloudSun;
  uniform vec3 cloudAmbient;
  vec4 cloudRound(sampler2D map, vec2 uv, vec2 o) {
    return 0.25 * (textureLod(map, uv + o, 0.0) + textureLod(map, uv - o, 0.0)
      + textureLod(map, uv + vec2(o.x, -o.y), 0.0) + textureLod(map, uv + vec2(-o.x, o.y), 0.0));
  }
  // A map looking along p (any length), evened out (see PAINT).
  // Level 0: across the seam behind, where u jumps, the slopes would ask for a small one.
  vec4 cloudMap(sampler2D map, vec3 p) {
    float up = max(asin(clamp(normalize(p).y, -1.0, 1.0)), ${f(LOW)});
    vec2 uv = vec2(atan(p.x, -p.z) / 6.2831853 + 0.5, log((up + ${f(BEND)}) / ${f(LOW + BEND)}) / ${f(SPAN)});
    vec2 texel = 1.0 / vec2(${f(CLOUDS.map[0])}, ${f(CLOUDS.map[1])});
    return mix(cloudRound(map, uv, texel * ${f(PAINT.round[1])}), cloudRound(map, uv, texel * ${f(PAINT.round[0])}), 0.4 + 0.6 * smoothstep(0.0, ${f(PAINT.high)}, up));
  }
  vec3 cloudsAt(vec3 d) {
    float up = asin(clamp(d.y, -1.0, 1.0));
    if (cloudShown < 0.002 || up < ${f(LOW)}) return vec3(0.0);
    // About how far off the clouds are there: seen from where each map was begun, they lie in a slightly other direction.
    float off = cloudUnder > 0.0 ? crossing(-cloudUnder, d.y, 0.0, 1.0, bent(d)) : ${f(CLOUDS.far)};
    off = max(off, 600.0);
    vec4 c = mix(cloudMap(cloudMapFrom, d * off + cloudMovedFrom), cloudMap(cloudMapTo, d * off + cloudMovedTo), cloudFade);
    // Before the mountainside: how far over it the view's line still is where the land ends (rise over run).
    float clear = smoothstep(0.02, 0.14, d.y - ${f(CLOUDS.slope)} * d.z + cloudOver / ${f(CLOUDS.edge)});
    float haze = clamp(c.b / max(c.a, 0.02), 0.001, 1.0);
    float edge = max(${f(PAINT.edge)}, clamp(fwidth(c.a), 0.004, 0.2));
    float shows = smoothstep(${f(PAINT.outline)} - edge, ${f(PAINT.outline)} + edge, c.a) * haze;
    // How high up in the cloud it is, by the sky's light: fair weather is lit from above, heavy weather's lumps hang down.
    float high = smoothstep(0.52, 0.85, c.g / max(c.b, 0.02));
    float sunlit = c.r / max(c.b, 0.02) * mix(mix(${f(PAINT.under)}, 1.0, high), 1.0, cloudHeavy);
    float w = max(${f(PAINT.soft)}, clamp(fwidth(sunlit), 0.004, 0.2));
    vec2 steps = mix(${vec(PAINT.steps.fair)}, ${vec(PAINT.steps.heavy)}, cloudHeavy);
    vec2 tone = ${tone(0)};
    tone = mix(tone, ${tone(1)}, smoothstep(steps.x - w, steps.x + w, sunlit));
    tone = mix(tone, ${tone(2)}, smoothstep(steps.y - w, steps.y + w, sunlit));
    tone *= mix(1.0, ${`mix(${f(PAINT.lumps[0])}, ${f(PAINT.lumps[1])}, high)`}, cloudHeavy);
    tone = mix(${tone(1)}, tone, cloudContrast);
    return vec3(tone, 1.0) * shows * cloudShown * clear * smoothstep(${f(LOW)}, ${f(LOW + 0.08)}, up);
  }
  vec3 withClouds(vec3 sky, vec3 d, vec3 toSun) {
    vec3 c = cloudsAt(d);
    float s = max(dot(d, toSun), 0.0);
    return sky * (1.0 - c.b) + cloudSun * c.r * (0.8 + ${f(LIGHT.through)} * pow(s, 6.0)) + cloudAmbient * c.g;
  }
`;

const FULLSCREEN = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

/** How many different skies there are: seeds go round after so many, kept low as the noise adds them to its small coordinates as floats. */
export const CLOUD_SEEDS = 1000;

/** The noise the clouds are made of, tiling: r soft heaps (Perlin's noise puffed up with Worley's), gba Worley's, ever finer. */
const NOISE = /* glsl */ `
  varying vec2 vUv;
  uniform float slice;
  uniform float seed;
  vec3 hash33(vec3 p) {
    uvec3 q = uvec3(ivec3(p + seed)) * uvec3(1597334673u, 3812015801u, 2798796415u);
    q = (q.x ^ q.y ^ q.z) * uvec3(1597334673u, 3812015801u, 2798796415u);
    return -1.0 + 2.0 * vec3(q) * (1.0 / float(0xffffffffu));
  }
  float gradient(vec3 x, float freq) {
    vec3 p = floor(x);
    vec3 w = fract(x);
    vec3 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
    #define CORNER(o) dot(hash33(mod(p + o, freq)), w - o)
    return mix(
      mix(mix(CORNER(vec3(0, 0, 0)), CORNER(vec3(1, 0, 0)), u.x), mix(CORNER(vec3(0, 1, 0)), CORNER(vec3(1, 1, 0)), u.x), u.y),
      mix(mix(CORNER(vec3(0, 0, 1)), CORNER(vec3(1, 0, 1)), u.x), mix(CORNER(vec3(0, 1, 1)), CORNER(vec3(1, 1, 1)), u.x), u.y), u.z);
  }
  float worley(vec3 x, float freq) {
    vec3 id = floor(x);
    vec3 p = fract(x);
    float least = 10.0;
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) for (int k = -1; k <= 1; k++) {
      vec3 o = vec3(i, j, k);
      vec3 h = hash33(mod(id + o, freq)) * 0.5 + 0.5 + o;
      least = min(least, dot(p - h, p - h));
    }
    return 1.0 - least;
  }
  float worleyFbm(vec3 p, float freq) {
    return worley(p * freq, freq) * 0.625 + worley(p * freq * 2.0, freq * 2.0) * 0.25 + worley(p * freq * 4.0, freq * 4.0) * 0.125;
  }
  void main() {
    vec3 p = vec3(vUv, slice);
    float amp = 1.0;
    float freq = 4.0;
    float soft = 0.0;
    for (int i = 0; i < 5; i++) {
      soft += amp * gradient(p * freq, freq);
      freq *= 2.0;
      amp *= 0.55;
    }
    soft = abs(mix(1.0, soft, 0.5) * 2.0 - 1.0);
    vec3 w = vec3(worleyFbm(p, 4.0), worleyFbm(p, 8.0), worleyFbm(p, 16.0));
    gl_FragColor = vec4(clamp(w.x + soft * (1.0 - w.x), 0.0, 1.0), clamp(w, 0.0, 1.0));
  }`;

/** GLSL: the clouds themselves, `float cloud( vec3 p, bool fine )`, how thick they are at a place. */
const CLOUD_GLSL = /* glsl */ `
  precision highp sampler3D;
  varying vec2 vUv;
  uniform sampler3D noise;
  uniform vec2 drift;     // of the clouds against the car's place
  uniform float clock;
  uniform float cover;
  uniform float heavy;    // how heavy the weather is, 0 .. 1
  uniform vec2 layer;     // its base and top
  uniform vec3 sunDir;
  ${BENT_GLSL}

  float remap(float v, float a, float b) { return clamp((v - a) / (b - a), 0.0, 1.0); }

  vec2 turned(vec2 p, float a) { return vec2(p.x * cos(a) - p.y * sin(a), p.x * sin(a) + p.y * cos(a)); }

  // How thick the cloud is at p (its height over the bent earth), in the layer.
  float cloud(vec3 p, bool fine) {
    float h = (p.y - layer.x) / (layer.y - layer.x);
    if (h <= 0.0 || h >= 1.0) return 0.0;
    vec2 xz = p.xz - drift;
    float patches = textureLod(noise, vec3(turned(xz, 0.61) / ${f(CLOUDS.patches)}, 0.31 + clock * 0.0004).xzy, 0.0).r;
    float much = cover + ${f(CLOUDS.patchy)} * (patches - 0.77) * 4.0 * min(1.0, cover * 4.0);
    if (much <= 0.0) return 0.0;
    // Where they are, seen from above: the same all the way up.
    float place = mix(
      textureLod(noise, vec3(turned(xz, 1.13) / ${f(CLOUDS.groups)}, 0.17 + clock * ${f(CLOUDS.churn / CLOUDS.groups)}).xzy, mix(${f(CLOUDS.smooth[0])}, ${f(CLOUDS.smooth[1])}, heavy)).r,
      textureLod(noise, vec3(turned(xz, 2.47) / ${f(CLOUDS.size)}, 0.63 + clock * ${f(CLOUDS.churn / CLOUDS.size)}).xzy, mix(${f(CLOUDS.smooth[0])}, ${f(CLOUDS.smooth[1])}, heavy)).r, mix(${f(CLOUDS.apart[0])}, ${f(CLOUDS.apart[1])}, heavy));
    // Spread out evenly over 0 .. 1 (measured: nineteen twentieths of it lie between these), so the cover is about the share of the sky.
    place = remap(place, 0.66, 0.85);
    // How far inside a cloud: 0 at its side .. 1. The further in, the higher it's heaped.
    float inside = remap(place, 1.0 - much, 1.0 - much + mix(${f(CLOUDS.heaped[0])}, ${f(CLOUDS.heaped[1])}, heavy));
    if (inside <= 0.0) return 0.0;
    // Steep sides in fair weather; in heavy, so much deeper, they'd stand like walls: sloping ones the billows can break up.
    float d = pow(inside, mix(0.5, 0.9, heavy)) - h;
    if (d <= 0.0) return 0.0;
    float base = smoothstep(0.0, 0.06, h);
    // The last of them, as the cover goes, thin out to wisps.
    float wisps = 1.0 - smoothstep(0.05, 0.3, cover);
    float crisp = mix(${f(CLOUDS.crisp)} * (layer.y - layer.x) / ${f(CLOUDS.fair.top - CLOUDS.fair.base)}, 0.35, wisps);
    if (!fine) return min(1.0, max(0.0, d - 0.5 * ${f(CLOUDS.eaten)}) * crisp) * base;
    // Billows bulging out of its sides and top, big ones with finer ones on them; drawn out along the wind as they go.
    vec3 q = vec3(xz.x * mix(1.0, 0.4, wisps), p.y - clock * ${f(CLOUDS.churn)}, xz.y);
    float bulge = dot(textureLod(noise, q / ${f(CLOUDS.billows)}, ${f(CLOUDS.smooth[1])} * heavy).gba, ${vec(CLOUDS.octaves)});
    vec3 q2 = vec3(turned(q.xz, 0.9), q.y - clock * ${f(CLOUDS.churn * CLOUDS.boil)}).xzy;
    float small = dot(textureLod(noise, q2 / ${f(CLOUDS.fine)}, ${f(CLOUDS.smooth[1])} * heavy).gba, ${vec(CLOUDS.octaves)});
    float edge = remap(1.0 - mix(bulge, small, ${f(CLOUDS.small)}), 0.13, 0.5);
    // In heavy weather it hangs down in lumps.
    base *= smoothstep(0.0, 0.08, h - ${f(CLOUDS.hang)} * edge * heavy);
    return min(1.0, max(0.0, d - edge * mix(${f(CLOUDS.eaten)}, 0.8, wisps)) * crisp) * base;
  }
`;

/** What's seen of the clouds in every direction of the map: r the sunlight, g the sky's light, b how much they cover through the haze, a without it. */
const MARCH = /* glsl */ `
  ${CLOUD_GLSL}
  uniform vec3 eye;       // from the car's place: its height is over the car's
  // The clouds along d: the sunlight and the sky's light they send this way, and how much they cover, through the haze and without it.
  vec4 march(vec3 d) {
    vec2 l = layer;
    vec3 seen = vec3(0.0);
    float left = 1.0;
    float k = bent(d);
    float s0 = 0.0;
    float s1;
    float under = crossing(eye.y, d.y, l.x, -1.0, k);
    if (eye.y < l.x) {
      s0 = crossing(eye.y, d.y, l.x, 1.0, k);
      s1 = crossing(eye.y, d.y, l.y, 1.0, k);
    } else {
      if (eye.y > l.y) {
        s0 = crossing(eye.y, d.y, l.y, -1.0, k);
        if (s0 < 0.0) return vec4(0.0);
      }
      s1 = under > 0.0 ? under : crossing(eye.y, d.y, l.y, 1.0, k);
    }
    s1 = min(s1, ${f(CLOUDS.far)});
    if (s1 <= s0) return vec4(0.0);
    // Ever longer steps, as what's far is seen smaller; started off at one of four places in turn, which even out as the map is
    // looked up (see PAINT.round), so they don't show as bands.
    vec2 odd = mod(floor(gl_FragCoord.xy), 2.0);
    float speck = 0.125 + 0.5 * abs(odd.x - odd.y) + 0.25 * odd.y;
    float step = max((s1 - s0) / 56.0, 18.0);
    float grow = 1.0;
    if (s1 - s0 > 3000.0) {
      step = max(45.0, s0 * 0.012);
      grow = 1.022;
    }
    float s = s0 + step * speck;
    // Where the long steps come into a cloud: back over the last one, and on in short ones, or its
    // edges and shading would show how the steps happen to fall.
    bool within = false;
    float met = 0.0;
    for (int i = 0; i < ${CLOUDS.steps}; i++) {
      if (s > s1 || left < 0.02) break;
      vec3 p = eye + d * s;
      // In the mountainside: none.
      float free = smoothstep(0.0, ${f(CLOUDS.free)}, p.y - ${f(CLOUDS.slope)} * p.z);
      p.y += k * s * s;
      float thick = free > 0.0 ? cloud(p, true) * free : 0.0;
      if (!within && thick > 0.001 && step > 40.0) {
        within = true;
        met = s;
        s = max(s0, s - step * 0.6667);
        step /= 3.0;
        continue;
      }
      if (within && thick <= 0.001 && s > met) {
        within = false;
        step *= 3.0;
      }
      if (thick > 0.001) {
        float through = 0.0;
        float reach = 40.0;
        vec3 q = p;
        for (int j = 0; j < 5; j++) {
          q += sunDir * reach;
          through += cloud(q, j < 2) * reach;
          reach *= 1.7;
        }
        through *= ${f(CLOUDS.dense)};
        // Straight through, and what's scattered about in it on the way, which gets further.
        float sun = max(exp(-through), 0.55 * exp(-0.22 * through));
        float h = (p.y - l.x) / (l.y - l.x);
        float sky = 0.5 + 0.5 * smoothstep(0.0, 0.5, h);
        float part = left * (1.0 - exp(-thick * ${f(CLOUDS.dense)} * step));
        float shows = part * exp(-pow(s / mix(${f(CLOUDS.haze)}, ${f(CLOUDS.heavyHaze)}, heavy), 2.0));
        seen += shows * vec3(sun, sky, 1.0);
        left -= part;
      }
      s += step;
      step *= grow;
    }
    return vec4(seen, 1.0 - left);
  }

  void main() {
    float up = ${f(LOW + BEND)} * exp(vUv.y * ${f(SPAN)}) - ${f(BEND)};
    float turn = (vUv.x - 0.5) * 6.2831853;
    vec3 d = vec3(sin(turn) * cos(up), sin(up), -cos(turn) * cos(up));
    gl_FragColor = march(d);
  }`;

/** How much of the sun they hide from each spot of the map (see SHADOW), as far as the sky shows them (see PAINT). */
const SHADE = /* glsl */ `
  ${CLOUD_GLSL}
  uniform vec2 centre;    // the map's middle, from the car
  void main() {
    vec2 on = centre + (vUv - 0.5) * ${f(SHADOW.size)};
    float k = bent(sunDir);
    float s0 = layer.x / sunDir.y;
    float step = (layer.y - layer.x) / sunDir.y / ${f(SHADOW.steps)};
    float through = 0.0;
    for (int i = 0; i < ${SHADOW.steps}; i++) {
      float s = s0 + (float(i) + 0.5) * step;
      vec3 p = vec3(on.x, 0.0, on.y) + sunDir * s;
      float free = smoothstep(0.0, ${f(CLOUDS.free)}, p.y - ${f(CLOUDS.slope)} * p.z);
      p.y += k * s * s;
      through += cloud(p, true) * free * step;
    }
    float covers = 1.0 - exp(-through * ${f(CLOUDS.dense)});
    gl_FragColor = vec4(smoothstep(${f(PAINT.outline - PAINT.edge)}, ${f(PAINT.outline + PAINT.edge)}, covers));
  }`;

/** What's seen of the clouds from below lies about this far up in the layer (m). */
const BASE_SEEN = 100;
const _size = new THREE.Vector4();

/** The clouds round the car (see CLOUDS). */
export class Clouds {
  private readonly noise: THREE.WebGL3DRenderTarget;
  /** The map before, the latest whole one, and the one being drawn. */
  private maps: THREE.WebGLRenderTarget[];
  /** Where the camera was among the clouds (from where they've blown) as each was begun. */
  private from = [0, 1, 2].map(() => new THREE.Vector3());
  private strip = 0;
  private readonly march: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;
  /** Their shadows: the map, what draws it, how much of the sun they hide at the camera (read back, and eased), and whether a reading is on its way. */
  private readonly shadow = new THREE.WebGLRenderTarget(SHADOW.map, SHADOW.map, { depthBuffer: false });
  private readonly shade: THREE.ShaderMaterial;
  private readonly shadeQuad: FullScreenQuad;
  private readonly read = new Uint8Array(4);
  private reading = false;
  private hidden = 0;
  private easedAt = 0;
  /** How much of the sun they hide at the camera, 0 (shining) .. 1: for its glare, flare and glow (see Stage.setSunBehind). */
  sunBehind = 0;
  /** How far the clouds have blown (m), and the time they change shape by (s). */
  private readonly drift = new THREE.Vector2();
  private clock = 0;
  /** Where the camera is among the clouds (from where they've blown, its height over the car's). */
  private readonly at = new THREE.Vector3();
  /** The weather, eased: how much cover, how heavy; and the height the layer goes by. Null before the first look. */
  private cover = 0;
  heavy = 0;
  private level: number | null = null;
  /** Whole maps drawn since there was last nothing to see, up to the two it takes to show them. */
  private whole = 0;

  /** @param seed which sky it is, a whole number from 0 (see CLOUD_SEEDS) */
  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly biome: Biome,
    seed: number,
  ) {
    const n = CLOUDS.noise;
    this.noise = new THREE.WebGL3DRenderTarget(n, n, n, { depthBuffer: false });
    const t = this.noise.texture;
    t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    // Its smaller levels are the same noise without the fine detail (see CLOUDS.smooth).
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    this.maps = [0, 1, 2].map(() => new THREE.WebGLRenderTarget(CLOUDS.map[0], CLOUDS.map[1], { depthBuffer: false, wrapS: THREE.RepeatWrapping, scissorTest: true } as THREE.RenderTargetOptions));
    const plain = { vertexShader: FULLSCREEN, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending };
    const making = new THREE.ShaderMaterial({ ...plain, fragmentShader: NOISE, uniforms: { slice: { value: 0 }, seed: { value: seed % CLOUD_SEEDS } } });
    this.quad = new FullScreenQuad(making);
    const before = renderer.getRenderTarget();
    for (let i = 0; i < n; i++) {
      making.uniforms.slice.value = (i + 0.5) / n;
      renderer.setRenderTarget(this.noise, i);
      this.quad.render(renderer);
    }
    renderer.setRenderTarget(before);
    making.dispose();
    // What CLOUD_GLSL reads, each shader its own: the sky's map keeps the weather it was begun in.
    const weather = () => ({
      noise: { value: t },
      drift: { value: new THREE.Vector2() },
      clock: { value: 0 },
      cover: { value: 0 },
      heavy: { value: 0 },
      layer: { value: new THREE.Vector2() },
      sunDir: { value: SUN_DIR },
    });
    this.march = new THREE.ShaderMaterial({
      ...plain,
      fragmentShader: MARCH,
      uniforms: { ...weather(), eye: { value: new THREE.Vector3() } },
    });
    this.quad.material = this.march;
    this.shade = new THREE.ShaderMaterial({ ...plain, fragmentShader: SHADE, uniforms: { ...weather(), centre: { value: new THREE.Vector2() } } });
    this.shadeQuad = new FullScreenQuad(this.shade);
    cloudShadow.map.value = this.shadow.texture;
    cloudShadow.size.value = SHADOW.size;
    cloudShadow.lean.value.set(SUN_DIR.x, SUN_DIR.z).divideScalar(SUN_DIR.y);
  }

  /** The car is somewhere else at once: the sky there as it is, not eased into. */
  settle(): void {
    this.level = null;
  }

  /**
   * @param dt game time (s)
   * @param car where the car is
   * @param eye where the camera is
   * @param overcast how overcast it is (0..1, see Stage.setOvercast)
   */
  update(dt: number, car: THREE.Vector3, eye: THREE.Vector3, overcast: number): void {
    const C = CLOUDS;
    const smooth = THREE.MathUtils.smoothstep;
    const lerp = THREE.MathUtils.lerp;
    const at = this.biome.distance(car.z);
    const { closed: S, heavy: H, thaw: T, gone: G } = BIOME_CLOUDS;
    const closed = 1 - smooth(at, S[0], S[1]);
    const heavy = 1 - smooth(at, H[0], H[1]);
    const cover = lerp(lerp(lerp(C.cover[1], C.cover[2], smooth(at, T[0], T[1])), lerp(C.cover[0], C.closed, closed), heavy), C.last, smooth(at, G[0], G[1]));
    const fresh = this.level === null;
    const share = fresh ? 1 : 1 - Math.exp(-C.ease * dt);
    this.level = this.level === null ? car.y : lerp(this.level, car.y, share);
    this.cover += (cover - this.cover) * share;
    this.heavy += (heavy - this.heavy) * share;
    this.clock += dt;
    const blown = lerp(1, C.heavyWind, this.heavy) * dt;
    this.drift.x += C.wind[0] * blown;
    this.drift.y += C.wind[1] * blown;
    const shown = this.cover < C.last + 0.002 ? 0 : 1 - smooth(overcast, C.emerge[1], C.emerge[0]);
    if (shown === 0) {
      cloudSky.cloudShown.value = 0;
      cloudShadow.shown.value = 0;
      this.sunBehind = 0;
      this.whole = 0;
      this.strip = 0;
      return;
    }
    cloudSky.cloudOver.value = Math.max(0, eye.y - this.level - C.slope * (eye.z - car.z));
    this.at.set(eye.x - this.drift.x, eye.y - this.level, eye.z - this.drift.y);
    cloudSky.cloudHeavy.value = this.heavy;
    cloudSky.cloudContrast.value = Math.pow(1 - overcast, PAINT.veil);
    cloudSky.cloudSun.value.copy(LIGHT.sun).lerp(LIGHT.heavySun, this.heavy);
    cloudSky.cloudAmbient.value.copy(LIGHT.sky).lerp(LIGHT.heavySky, this.heavy);
    if (fresh) {
      this.strip = 0;
      for (let i = 0; i < C.strips; i++) this.draw(car, eye);
      this.next();
      cloudSky.cloudMapFrom.value = cloudSky.cloudMapTo.value;
      this.from[0].copy(this.from[1]);
      this.whole = 2;
    }
    this.draw(car, eye);
    if (this.strip === C.strips) {
      this.next();
      this.whole = Math.min(2, this.whole + 1);
    }
    // Coming out as the car drives on, they start out hardly there: the second or so till the maps are drawn doesn't show.
    cloudSky.cloudShown.value = this.whole < 2 ? 0 : shown;
    cloudSky.cloudFade.value = this.strip / C.strips;
    // After the maps have moved on: each goes by where the camera was as that very one was begun.
    cloudSky.cloudUnder.value = lerp(C.fair.base, C.heavy.base, this.heavy) + BASE_SEEN - this.at.y;
    cloudSky.cloudMovedFrom.value.subVectors(this.at, this.from[0]);
    cloudSky.cloudMovedTo.value.subVectors(this.at, this.from[1]);
    this.drawShadow(car, eye, fresh);
  }

  /** Draws their shadows as they lie now, and reads how much of the sun they hide at the camera (at once if `fresh`). */
  private drawShadow(car: THREE.Vector3, eye: THREE.Vector3, fresh: boolean): void {
    const u = this.shade.uniforms;
    this.setWeather(u, car);
    const { centre, lean, level, shown } = cloudShadow;
    level.value = this.level!;
    shown.value = cloudSky.cloudShown.value;
    // Where the camera's line to the sun crosses the map's plane; by whole texels among the clouds, so their edges don't crawl.
    const texel = SHADOW.size / SHADOW.map;
    const x = eye.x + lean.value.x * (level.value - eye.y);
    const z = eye.z + lean.value.y * (level.value - eye.y);
    centre.value.set(
      this.drift.x + Math.round((x - this.drift.x) / texel) * texel,
      this.drift.y + Math.round((z - this.drift.y) / texel) * texel,
    );
    u.centre.value.set(centre.value.x - car.x, centre.value.y - car.z);
    const before = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.shadow);
    this.shadeQuad.render(this.renderer);
    this.renderer.setRenderTarget(before);
    // The camera is at the map's middle, within a texel.
    const mid = SHADOW.map / 2;
    if (fresh) {
      this.renderer.readRenderTargetPixels(this.shadow, mid, mid, 1, 1, this.read);
      this.hidden = this.read[0] / 255;
    } else if (!this.reading) {
      this.reading = true;
      void this.renderer.readRenderTargetPixelsAsync(this.shadow, mid, mid, 1, 1, this.read).then(() => {
        this.hidden = this.read[0] / 255;
        this.reading = false;
      });
    }
    const now = performance.now();
    const goal = this.hidden * shown.value;
    this.sunBehind = fresh ? goal : this.sunBehind + (goal - this.sunBehind) * (1 - Math.exp((-SHADOW.ease * (now - this.easedAt)) / 1000));
    this.easedAt = now;
  }

  /** Sets what the weather is now, and where the clouds have blown, for a shader with CLOUD_GLSL. */
  private setWeather(u: Record<string, THREE.IUniform>, car: THREE.Vector3): void {
    const C = CLOUDS;
    const lerp = THREE.MathUtils.lerp;
    u.drift.value.set(this.drift.x - car.x, this.drift.y - car.z);
    u.clock.value = this.clock;
    u.cover.value = this.cover;
    u.heavy.value = this.heavy;
    u.layer.value.set(lerp(C.fair.base, C.heavy.base, this.heavy), lerp(C.fair.top, C.heavy.top, this.heavy));
  }

  /** The map just drawn is the latest whole one, to fade into from the one before. */
  private next(): void {
    this.maps = [this.maps[1], this.maps[2], this.maps[0]];
    this.from = [this.from[1], this.from[2], this.from[0]];
    cloudSky.cloudMapFrom.value = this.maps[0].texture;
    cloudSky.cloudMapTo.value = this.maps[1].texture;
    cloudSky.cloudFade.value = 0;
    this.strip = 0;
  }

  /** Draws the next strip of the map; all of a map is as it was seen when it was begun. */
  private draw(car: THREE.Vector3, eye: THREE.Vector3): void {
    const C = CLOUDS;
    const u = this.march.uniforms;
    if (this.strip === 0) {
      this.from[2].copy(this.at);
      u.eye.value.set(eye.x - car.x, eye.y - this.level!, eye.z - car.z);
      this.setWeather(u, car);
    }
    const target = this.maps[2];
    const from = Math.round((this.strip * C.map[0]) / C.strips);
    const to = Math.round(((this.strip + 1) * C.map[0]) / C.strips);
    target.scissorTest = true;
    target.scissor.copy(_size.set(from, 0, to - from, C.map[1]));
    const before = this.renderer.getRenderTarget();
    const clears = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.renderer.setRenderTarget(target);
    this.quad.render(this.renderer);
    this.renderer.setRenderTarget(before);
    this.renderer.autoClear = clears;
    this.strip++;
  }
}
