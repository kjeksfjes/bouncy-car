import * as THREE from 'three';
import { frameTimes } from '../frameTimes';
import type { LensDirt } from './lensDirt';
import { CLOUD_SKY_GLSL, cloudSky } from './clouds';
import { cloudShadow, installCloudShadow } from './cloudShadow';
import { fogFade, fogSky, fogSun, fogThick, installFogFade, SKY_GLSL, SUN_GLOW } from './fogFade';
import { groundDust } from './sandRipples';
import { updateSnowGlitter } from './snowGlitter';
import { smokeBody } from './smokeBody';
import { createSunFlare } from './sunFlare';
import { stormFront } from './stormFront';
import { STORM_SKY, STORM_SKY_GLSL, stormSky, stormSkyDarkAt, stormSkyUniforms } from './stormSky';
import { DESERT_LOOKS, type DesertLook } from './desertLook';

const PALETTE = {
  skyTop: '#4a7fc1',
  horizon: '#d6e2ee',
  belowHorizon: '#c4d2e0',
  sun: '#fff0d9',
};

/**
 * The summer end of the atmosphere (Stage.setWarmth): a deeper blue that comes in lower (a
 * steeper gradient `curve`), above a light blue haze that gives distant hills a bluish aerial
 * perspective. Keep the horizon pale and bluish:
 * most of a normal view is horizon colour, and the fog takes it too, so a cream horizon turns the
 * scene sepia and a neutral one reads as overcast.
 */
const WARM = {
  skyTop: '#3f80d0',
  horizon: '#d2e2ee',
  belowHorizon: '#c6d6df',
  curve: 0.4,
};
/**
 * The desert end (Stage.setDryness), over the summer: a cloudless, paler blue that fades softly to
 * a pale lavender horizon. The fog takes the horizon's colour, so distant ochre dunes fade toward a
 * pink-lavender, as in desert photos; keep it pale and cool for the same reason as WARM's (a cream
 * horizon turns the whole scene sepia). The sun brighter (`sunLight` × its usual strength) and its
 * shadows crisper (`shadowRadius`), the ambient a little stronger (`ambient` ×) with the bright sand
 * bouncing light back up (the look's `bounce`, see DESERT_LOOKS).
 */
const DESERT = {
  /**
   * The desert's clear, dry air: the haze builds over `hazeScale` × the usual distance, reaches
   * `hazeReach` × as far toward full, and drains `drain` × as much colour, so distant dunes keep
   * their ochre (fading toward a pink-lavender, not white) until the last stretch melts into the sky.
   */
  hazeScale: 1.6,
  hazeReach: 0.75,
  drain: 0.3,
  /**
   * The desert's light, from the chosen look (see DESERT_LOOKS): the sun `sunLight` × as strong and
   * warmed toward `sunWarm` (share `sunWarmth`); the light from the sky all round (what fills the
   * shade) `ambient` × as strong and warmed `ambientWarmth` of the way toward `ambientWarm`, as the
   * sand all round bounces its colour (`bounce`) into the shadows; the haze over distant dunes
   * leaning `hazePink` toward `hazeTint` (pink-lavender), while the sky itself stays blue.
   */
  sunWarm: '#ffd9a8',
  ambientWarm: '#f0b47c',
  hazeTint: '#e9c3bd',
  skyTop: '#4d8edb',
  horizon: '#d3dff0',
  belowHorizon: '#d6d3d6',
  curve: 0.42,
  shadowRadius: 1.2,
};
/**
 * The ground as the ambient light sees it below the horizon (see bakeEnvironment): the light it
 * bounces up onto whatever faces down, the undersides of cars and crowns. In the snow (warmth 0) to
 * grass (1), then sand (dryness 1). Estimated as albedo / π × the light falling on the ground (the
 * sun's 2.6 at ≈33° up, plus roughly the sky's 0.75): snow (albedo ≈0.8) bounces about as much as
 * the pale haze, grass (≈0.2, greenish) far less, sand (≈0.4, warm) in between.
 */
const GROUND_BOUNCE = { snow: '#c2c5ca', grass: '#596d4a' };
/**
 * Overcast, as when it snows (Stage.setOvercast): a flat grey-white sky, brightest overhead, that
 * the snowy ground's light bounces back into; the sun hidden, through thinning cloud first a pale
 * disc (`hazyDisc`) in a soft halo, its sharp disc, glow and flare coming back only as the cloud
 * clears; its light down to `sunLight` of its strength (no sharp shadows), more of the light from
 * the sky all round (the ambient × `ambient`); shadows softer (`shadowRadius`); the haze closing in:
 * starting `hazeNear` m from the camera, building over `hazeScale` m (in place of the clear air's,
 * see fogFade) all the way to white (`hazeReach`), everything gone by `fogFar` of the view. At
 * full: ≈20% haze at 50 m, ≈65% at 100 m, nearly white by 200 m, as in heavy snow.
 */
const OVERCAST = {
  skyTop: '#c9d1da',
  horizon: '#dbe1e7',
  belowHorizon: '#cfd5dc',
  curve: 1.4,
  hazyDisc: 0.45,
  sunLight: 0.3,
  ambient: 1.6,
  shadowRadius: 8,
  fogFar: 0.55,
  hazeNear: 8,
  hazeScale: 70,
  hazeReach: 1,
};
/**
 * A sandstorm's dust in the air (Stage.setDust, see Sandstorm): the sky and the haze turn a murky
 * orange-brown (`skyTop`, `horizon`, `belowHorizon`, `curve`), the sun dims to `sunLight` of its
 * light and warms toward `sunWarm` (its disc, glow and flare gone), the light all round to
 * `ambient` ×, shadows soft (`shadowRadius`); the haze starts `near` m from the camera, builds
 * over `hazeScale` m toward `hazeReach` of the way, and the rest by `far` m (well past, so
 * the view fades out rather than stopping at a line; eased in by distance on a log scale, so the
 * view shrinks steadily as the dust thickens). Ahead of the storm (its tint without
 * the dust, see setDust) the distance haze thins by up to `clearAhead`. Feel values: scary to start with.
 */
const DUST = {
  skyTop: '#6a4526',
  horizon: '#8a5a2c',
  belowHorizon: '#7a4f2a',
  curve: 1.2,
  sunLight: 0.1,
  sunWarm: '#f0c090',
  ambient: 0.5,
  shadowRadius: 12,
  near: 6,
  far: 90,
  hazeScale: 18,
  hazeReach: 0.95,
  /** The air ahead of a storm front is clear: the distance haze thins by this share at full tint (see setDust). */
  clearAhead: 0.4,
  /**
   * On the way from the clear day's colours to the dust's, at `at` of the storm's tint (the air
   * ahead of its wall browns to about there, see SANDSTORM.approach.tint), the sky and the haze pass
   * through these warm ambers rather than straight across: the pale day sky and the brown dust mixed
   * half and half make a washed-out grey-beige, where the light ahead of a real sandstorm goes amber
   * as the dust first dims the sun. The sand starts dulling as the light does, `groundDull` of the
   * way by then (see groundDust: amber light on orange sand goes brick red otherwise). Feel values.
   */
  amber: { at: 0.55, skyTop: '#76563a', horizon: '#9a6c42', belowHorizon: '#8a5f3c', groundDull: 0.5 },
};

const _amber = new THREE.Color();
/**
 * `colour` taken `c` (0..1) of the way to the dust's `dust`, through DUST.amber's `amber` at
 * DUST.amber.at (see there).
 */
function towardDust(colour: THREE.Color, amber: string, dust: string, c: number): THREE.Color {
  const at = DUST.amber.at;
  if (c <= at) return colour.lerp(_amber.set(amber), c / at);
  return colour.set(amber).lerp(_amber.set(dust), (c - at) / (1 - at));
}
/**
 * Lightning in a sandstorm's dust (Stage.setFlash, see StormLightning): at a full flash the sky and
 * the haze go `sky` of the way to `colour` (the dust lit up from inside), and the light all round
 * rises by `ambient` × (the land lit up with it). Feel values.
 */
const FLASH = { colour: '#e9c49a', sky: 0.5, ambient: 2 };
/** The renderer's exposure, looking anywhere but into the sun. */
const EXPOSURE = 1.05;
/**
 * Looking into the sun: the land and the car darken toward a silhouette against the bright sky,
 * as a camera exposing for the sky shows them (the sky isn't tone mapped, so it stays as it is).
 * The exposure drops by up to `depth`: fully with the sun within `inner` rad of the view's centre,
 * not at all past `outer` rad. It darkens over `darken` s and recovers over `recover` s (the time
 * to go two thirds of the way). Only while the terrain leaves the sun showing: checked along the
 * sun's direction from the camera out to `reach` m, `firstStep` m first, each step `stepGrowth`
 * times the last. Trees and the car itself don't count: around them the sky still glares.
 */
const GLARE = { depth: 0.45, inner: 0.17, outer: 0.8, darken: 0.25, recover: 0.6, reach: 2000, firstStep: 2, stepGrowth: 1.15 };
/** The sky gradient's curve in the snow: how quickly it turns from horizon to top colour (lower = sooner). */
const COOL_CURVE = 0.6;
/** The haze starts this far from the camera (m), so the car and the ground around it stay clear (see fogFade's HAZE). */
const HAZE_NEAR = 30;
/** Fog pushed out beyond anything the camera reaches (m): no haze at all (see setHaze). */
const CLEAR_AIR = 1e6;
/** The ambient light (baked from the sky) is re-baked when the warmth or overcast has moved this much. */
const REBAKE_STEP = 0.1;

/** Colour of sunlight (the sun light, its disc in the sky, glints and flares). */
export const SUN_COLOR = new THREE.Color(PALETTE.sun);

/** Device pixels per CSS pixel the renderer draws at (capped for fill rate). */
export const pixelRatio = () => Math.min(window.devicePixelRatio, 2);

/** How much flatter smoke is lit (0..1) under thick cloud or a sandstorm's dust, with no sun to come from one side. */
const SMOKE_FLAT = 0.6;

/** Direction *towards* the sun: right-front, fairly low for long shadows. */
export const SUN_DIR = new THREE.Vector3(0.6, 0.55, -0.45).normalize();

/**
 * The sun's colour encoded for output (sRGB). The haze's sun glow is added after the colour-space
 * conversion, both in the fog (three applies fog in output space) and in the sky, so they match.
 */
const SUN_GLOW_COLOR = (() => {
  const c = { r: 0, g: 0, b: 0 };
  SUN_COLOR.getRGB(c, THREE.SRGBColorSpace);
  return new THREE.Color().setRGB(c.r, c.g, c.b, THREE.LinearSRGBColorSpace);
})();

const SHADOW_EXTENT = 45;
/** The sun light's strength, the ambient light's (baked from the sky), and the shadows' blur, in clear weather. */
const SUN_LIGHT = 2.6;
const AMBIENT = 0.75;
const SHADOW_RADIUS = 2;
const _warm = new THREE.Color();
const _view = new THREE.Vector3();
/** The lens flare's anchor sits this far from the camera toward the sun: inside the sky dome and the far plane. */
const FLARE_DISTANCE = 800;

/**
 * The sky dome: its gradient and the sun, and (`live`) its horizon following the mountain (see
 * SKY_GLSL), the clouds (see Clouds) and a sandstorm's darkening (see stormSky). Not on the sky the
 * ambient light is baked from: the dust dims its light already, see DUST.
 */
function makeSky(radius: number, live: boolean): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    // Untonemapped so the horizon matches the fog colour exactly (fog is applied post-tonemap).
    toneMapped: false,
    uniforms: {
      top: { value: new THREE.Color(PALETTE.skyTop) },
      horizon: { value: new THREE.Color(PALETTE.horizon) },
      below: { value: new THREE.Color(PALETTE.belowHorizon) },
      sunColor: { value: new THREE.Color(PALETTE.sun) },
      glowColor: { value: SUN_GLOW_COLOR.clone() },
      sunDir: { value: SUN_DIR },
      curve: { value: COOL_CURVE },
      tilt: live ? fogSky.tilt : { value: 0 },
      overcast: { value: 0 },
      sunBehind: { value: 0 },
      stormCentre: stormFront.centre,
      stormRadius: stormFront.radius,
      stormAmount: live ? stormFront.strength : { value: 0 },
      ...stormSkyUniforms(),
      ...cloudSky,
      ...(live ? {} : { cloudShown: { value: 0 } }),
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 top;
      uniform vec3 horizon;
      uniform vec3 below;
      uniform vec3 sunColor;
      uniform vec3 glowColor;
      uniform vec3 sunDir;
      uniform float curve;
      uniform float tilt;
      uniform float overcast;
      uniform float sunBehind;
      uniform vec2 stormCentre;
      uniform float stormRadius;
      uniform float stormAmount;
      ${STORM_SKY_GLSL}
      ${SKY_GLSL}
      ${CLOUD_SKY_GLSL}
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = skyGradient(d, top, horizon, below, curve, tilt);
        float s = max(dot(d, sunDir), 0.0);
        // The sun's disc; through thin cloud a pale, soft-edged disc in a halo instead; behind thick cloud nothing.
        float clear = 1.0 - overcast;
        float hazy = overcast * clear * 4.0;
        col += sunColor * pow(s, 900.0) * 3.0 * clear * clear * clear;
        col += sunColor * (1.0 - sunBehind) * (smoothstep(0.99955, 0.9999, s) * ${OVERCAST.hazyDisc.toFixed(3)} + pow(s, 60.0) * 0.12) * hazy;
        col = withClouds(col, d, sunDir);
        // A sandstorm darkening it toward the storm, the sun and its glow with it (see stormSky).
        float dark = stormSkyDark(d, stormCentre, stormRadius, stormAmount);
        col = stormSkyTint(col, dark);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
        // The glow around the sun, in output space like the haze's (see SUN_GLOW_COLOR).
        gl_FragColor.rgb += glowColor * pow(s, ${SUN_GLOW.power.toFixed(1)}) * ${SUN_GLOW.amount.toFixed(3)} * (1.0 - dark);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 16), material);
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  return mesh;
}

/** Whether `object` and everything it hangs from are shown. */
function shown(object: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** Renderer, scene, camera and lighting. */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  /** Fog end: nothing further from the camera than this is visible (the far view reaches past it: see FarTerrain). */
  readonly viewDistance = 1000;
  private readonly sun: THREE.DirectionalLight;
  private readonly sky: THREE.Mesh;
  private readonly flare: THREE.Object3D & { setStrength(k: number): void };
  /**
   * The sun's light, its flare's strength and the haze's glow toward it for the weather (see
   * setStrengths), and how far a sandstorm's darkened sky hides it (0..1, see follow).
   */
  private sunLight = 0;
  private flareStrength = 1;
  /** The share of its light that's straight from it (see cloudShadow), before a sandstorm's sky hides any. */
  private sunStraight = 1;
  private readonly fogSunGlow = new THREE.Color();
  private sunHidden = 0;
  /** The sky the ambient light is baked from, and the warmth it was last baked at. */
  private readonly envSky: THREE.Mesh;
  private bakedWarmth = 0;
  private bakedOvercast = 0;
  private bakedDust = 0;
  /** How thick a sandstorm's dust is (0 .. 1: see setDust), and how far its colour and gloom reach. */
  private dust = 0;
  private dustTint = 0;
  /** A lightning flash in the dust now (0 .. about 1: see setFlash). */
  private flash = 0;
  private bakedDryness = 0;
  /** How far toward the desert the atmosphere is (0 .. 1: see setDryness). */
  private dryness = 0;
  /** The desert's look (see DESERT_LOOKS). */
  private look: DesertLook = DESERT_LOOKS.reference;
  /** How overcast it is (0 clear .. 1 thick cloud: see setOvercast). */
  private overcast = 0;
  /** How far the sun is hidden behind clouds at the camera, and how heavy the weather is (0..1: see setSunBehind). */
  private sunBehind = 0;
  private heavy = 0;
  /** The haze's build-up and reach in clear air (see fogThick), read once it's installed. */
  private readonly clearHaze: { scale: number; reach: number };
  private readonly raycaster = new THREE.Raycaster();

  constructor(container: HTMLElement) {
    installFogFade();
    installCloudShadow();
    this.clearHaze = { scale: fogThick.scale.value, reach: fogThick.reach.value };
    // The stencil marks where a car is drawn (see carLid).
    const renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = EXPOSURE;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    // Far out (past the land, which the haze ends by viewDistance) for a sandstorm's front, whose
    // flanks run off toward the horizon kilometres away (see StormWall). Depth precision is set by
    // the near plane, so this costs the near ground none.
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 15000);

    // Fog far must stay inside the far view's reach (see FarTerrain).
    this.scene.fog = new THREE.Fog(PALETTE.horizon, HAZE_NEAR, this.viewDistance);
    fogSun.dir.value.copy(SUN_DIR);
    fogSun.color.value.copy(SUN_GLOW_COLOR);
    fogSky.top.value.set(PALETTE.skyTop);
    fogSky.horizon.value.set(PALETTE.horizon);
    fogSky.below.value.set(PALETTE.belowHorizon);
    fogSky.curve.value = COOL_CURVE;
    this.sky = makeSky(900, true);
    this.scene.add(this.sky);

    // Image-based ambient light from the same sky gradient: cool fill in the shadows, and the
    // ground's bounce from below.
    this.envSky = makeSky(50, false);
    (this.envSky.material as THREE.ShaderMaterial).uniforms.below.value.set(GROUND_BOUNCE.snow);
    this.bakeEnvironment();
    this.scene.environmentIntensity = AMBIENT;

    const sun = new THREE.DirectionalLight(PALETTE.sun, SUN_LIGHT);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const cam = sun.shadow.camera;
    cam.left = -SHADOW_EXTENT;
    cam.right = SHADOW_EXTENT;
    cam.top = SHADOW_EXTENT;
    cam.bottom = -SHADOW_EXTENT;
    cam.near = 1;
    cam.far = 300;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    sun.shadow.radius = SHADOW_RADIUS;
    this.scene.add(sun, sun.target);
    this.sun = sun;
    this.flare = createSunFlare(pixelRatio(), SUN_COLOR);
    this.setStrengths();
    this.scene.add(this.flare);
    this.scene.add(smokeBody.mesh);

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });
  }

  /**
   * Shifts the sky, horizon and fog from wintry (0) toward summer (1), keeping the fog matched to
   * the horizon; in summer the haze also drains distant colours a little (see fogFade).
   * Re-bakes the ambient light now and then (it costs a few ms).
   */
  setWarmth(warmth: number): void {
    const t = THREE.MathUtils.clamp(warmth, 0, 1);
    // A sandstorm's darkened sky lit up with a flash, as the rest of the sky (see stormSky).
    stormSky.colour.value.copy(STORM_SKY.colour).lerp(_warm.set(FLASH.colour), Math.min(1, FLASH.sky * this.flash));
    for (const sky of [this.sky, this.envSky]) {
      const u = (sky.material as THREE.ShaderMaterial).uniforms;
      const k = this.overcast;
      const d = this.dryness;
      u.top.value.set(PALETTE.skyTop).lerp(_warm.set(WARM.skyTop), t).lerp(_warm.set(DESERT.skyTop), d).lerp(_warm.set(OVERCAST.skyTop), k);
      u.horizon.value.set(PALETTE.horizon).lerp(_warm.set(WARM.horizon), t).lerp(_warm.set(DESERT.horizon), d).lerp(_warm.set(OVERCAST.horizon), k);
      u.below.value.set(PALETTE.belowHorizon).lerp(_warm.set(WARM.belowHorizon), t).lerp(_warm.set(DESERT.belowHorizon), d).lerp(_warm.set(OVERCAST.belowHorizon), k);
      const curve = THREE.MathUtils.lerp(THREE.MathUtils.lerp(COOL_CURVE, WARM.curve, t), DESERT.curve, d);
      u.curve.value = THREE.MathUtils.lerp(curve, OVERCAST.curve, k);
      // A sandstorm's dust over all of it.
      const s = this.dustTint;
      const A = DUST.amber;
      towardDust(u.top.value, A.skyTop, DUST.skyTop, s);
      towardDust(u.horizon.value, A.horizon, DUST.horizon, s);
      towardDust(u.below.value, A.belowHorizon, DUST.belowHorizon, s);
      u.curve.value = THREE.MathUtils.lerp(u.curve.value, DUST.curve, s);
      u.overcast.value = Math.max(k, s);
      // A lightning flash lights up the sky (and with it the haze) but not the ambient light's
      // sky, which would need baking again each frame: the light all round rises instead (see setStrengths).
      if (sky === this.sky && this.flash > 0) {
        const lit = Math.min(1, FLASH.sky * this.flash);
        u.top.value.lerp(_warm.set(FLASH.colour), lit);
        u.horizon.value.lerp(_warm.set(FLASH.colour), lit);
        u.below.value.lerp(_warm.set(FLASH.colour), lit);
      }
    }
    // The light filling the shade in the desert: warmed, as the sand bounces its colour all round.
    const env = (this.envSky.material as THREE.ShaderMaterial).uniforms;
    const fill = this.look.ambientWarmth * this.dryness * (1 - this.overcast) * (1 - this.dustTint);
    env.top.value.lerp(_warm.set(DESERT.ambientWarm), fill);
    env.horizon.value.lerp(_warm.set(DESERT.ambientWarm), fill);
    // The ambient light sees the ground below the horizon, not the haze.
    (this.envSky.material as THREE.ShaderMaterial).uniforms.below.value
      .set(GROUND_BOUNCE.snow)
      .lerp(_warm.set(GROUND_BOUNCE.grass), t)
      .lerp(_warm.set(this.look.bounce), this.dryness);
    const fog = this.scene.fog as THREE.Fog;
    const sky = (this.sky.material as THREE.ShaderMaterial).uniforms;
    // Distant dunes fade toward a pink-lavender in the desert (the sky's own horizon stays as it is).
    fog.color.copy(sky.horizon.value).lerp(_warm.set(DESERT.hazeTint), this.look.hazePink * this.dryness * (1 - this.overcast) * (1 - this.dustTint));
    fogSky.top.value.copy(sky.top.value);
    fogSky.horizon.value.copy(sky.horizon.value);
    fogSky.below.value.copy(sky.below.value);
    fogSky.curve.value = sky.curve.value;
    // Level as a sandstorm comes in: its wall stands up out of the pale haze at eye level.
    fogSky.tilt.value = 1 - Math.max(stormFront.strength.value, this.dustTint);
    fogFade.value = t * THREE.MathUtils.lerp(1, DESERT.drain, this.dryness);
    const k = this.overcast;
    const settled = (now: number, baked: number) => Math.abs(now - baked) < REBAKE_STEP && (now === baked || (now !== 0 && now !== 1));
    if (!settled(t, this.bakedWarmth) || !settled(k, this.bakedOvercast) || !settled(this.dryness, this.bakedDryness) || !settled(this.dustTint, this.bakedDust)) {
      this.bakedDust = this.dustTint;
      this.bakedWarmth = t;
      this.bakedOvercast = k;
      this.bakedDryness = this.dryness;
      this.bakeEnvironment();
    }
  }

  /** Switches the desert's look (see DESERT_LOOKS): the light at once, the sky's at the next setWarmth. */
  setDesertLook(look: DesertLook): void {
    this.look = look;
    // Re-bake the ambient light at the next setWarmth.
    this.bakedDryness = -1;
    this.setStrengths();
  }

  /**
   * How far toward the desert the atmosphere is, 0 .. 1 (see DESERT). Takes effect in the sky's
   * colours at the next setWarmth.
   */
  setDryness(dryness: number): void {
    this.dryness = THREE.MathUtils.clamp(dryness, 0, 1);
    this.setStrengths();
  }

  /**
   * How overcast it is, 0 (clear) .. 1 (thick cloud, as when it snows hard): see OVERCAST. Takes
   * effect in the sky's colours at the next setWarmth.
   */
  setOvercast(overcast: number): void {
    this.overcast = THREE.MathUtils.clamp(overcast, 0, 1);
    this.setStrengths();
  }

  /**
   * How far clouds hide the sun from the camera, 0 (shining) .. 1 (see Clouds.sunBehind): its glow,
   * flare and glare go, and shadows soften, as when it's overcast (see OVERCAST); under `heavy`
   * weather (0..1) more of the light comes from all round too, as there. Its light on the land goes
   * by each place's own clouds (see cloudShadow).
   */
  setSunBehind(behind: number, heavy: number): void {
    if (behind === this.sunBehind && heavy === this.heavy) return;
    this.sunBehind = behind;
    this.heavy = heavy;
    (this.sky.material as THREE.ShaderMaterial).uniforms.sunBehind.value = behind;
    this.setStrengths();
  }

  /** How much of the sun cloud leaves, 0 .. 1: falling snow's (see setOvercast) or clouds' (see setSunBehind). */
  private get sunClear(): number {
    return 1 - Math.max(this.overcast, this.sunBehind);
  }

  /**
   * How thick a sandstorm's dust is, 0 (none) .. 1 (at its worst): see DUST. Takes effect in the
   * sky's colours at the next setWarmth.
   * @param tint how far its colour and gloom reach (the sky, the light), at least `dust`: more as its
   *   wall comes in, the air ahead of it already brown and the sun dimming, while the view stays clear
   */
  setDust(dust: number, tint = dust): void {
    const s = THREE.MathUtils.clamp(dust, 0, 1);
    const c = THREE.MathUtils.clamp(Math.max(s, tint), 0, 1);
    if (s === this.dust && c === this.dustTint) return;
    this.dust = s;
    this.dustTint = c;
    this.setStrengths();
  }

  /**
   * A lightning flash in a sandstorm's dust, 0 (none) .. about 1 (a near strike): see FLASH. Takes
   * effect in the sky's colours at the next setWarmth.
   */
  setFlash(flash: number): void {
    const f = Math.max(0, flash);
    if (f === this.flash) return;
    this.flash = f;
    this.setStrengths();
  }

  /** The sun's light, glow, flare and shadows, and the haze, for how overcast it is and how thick the dust. */
  private setStrengths(): void {
    const O = OVERCAST;
    const k = this.overcast;
    const clear = this.sunClear;
    const d = this.dryness;
    const lerp = THREE.MathUtils.lerp;
    // A cloud's shadow is as dark as overcast is, and no darker where it's both.
    cloudShadow.dark.value = 1 - O.sunLight / lerp(1, O.sunLight, k);
    this.sun.intensity = SUN_LIGHT * lerp(1, this.look.sunLight, d) * lerp(1, O.sunLight, k);
    this.sun.color.set(PALETTE.sun).lerp(_warm.set(DESERT.sunWarm), this.look.sunWarmth * d);
    this.sun.shadow.radius = lerp(lerp(SHADOW_RADIUS, DESERT.shadowRadius, d), O.shadowRadius, 1 - clear);
    this.scene.environmentIntensity = AMBIENT * lerp(1, this.look.ambient, d) * lerp(1, O.ambient, Math.max(k, this.sunBehind * this.heavy));
    this.flareStrength = clear * clear * clear;
    // The glow round the sun, in the sky and in the haze.
    (this.sky.material as THREE.ShaderMaterial).uniforms.glowColor.value.copy(SUN_GLOW_COLOR).multiplyScalar(clear * clear);
    fogSun.color.value.copy(SUN_GLOW_COLOR).multiplyScalar(clear * clear);
    const clearScale = this.clearHaze.scale * lerp(1, DESERT.hazeScale, d);
    const clearReach = this.clearHaze.reach * lerp(1, DESERT.hazeReach, d);
    fogThick.scale.value = lerp(clearScale, O.hazeScale, k);
    fogThick.reach.value = lerp(clearReach, O.hazeReach, k);
    const fog = this.scene.fog as THREE.Fog;
    if (fog.near !== CLEAR_AIR) {
      fog.near = THREE.MathUtils.lerp(HAZE_NEAR, O.hazeNear, k);
      fog.far = this.viewDistance * THREE.MathUtils.lerp(1, O.fogFar, k);
    }
    // A sandstorm's dust: the sun dims and warms, the light goes flat and the view closes in.
    const s = this.dust;
    const c = this.dustTint;
    if (c > 0) {
      const D = DUST;
      const murk = (1 - c) * (1 - c);
      this.sun.intensity *= lerp(1, D.sunLight, c);
      this.sun.color.lerp(_warm.set(D.sunWarm), c);
      this.sun.shadow.radius = lerp(this.sun.shadow.radius, D.shadowRadius, c);
      this.scene.environmentIntensity *= lerp(1, D.ambient, c);
      this.flareStrength = clear * clear * clear * murk * (1 - c);
      (this.sky.material as THREE.ShaderMaterial).uniforms.glowColor.value.multiplyScalar(murk);
      fogSun.color.value.multiplyScalar(murk);
      // Clear air only ahead of the dust: the tint the dust hasn't matched yet.
      fogThick.reach.value *= 1 - D.clearAhead * Math.max(0, c - s);
    }
    this.scene.environmentIntensity *= 1 + FLASH.ambient * this.flash;
    // The sand dulls with the dust, and partly already ahead of it, as the light goes amber (see DUST.amber).
    groundDust.value = Math.max(s, (DUST.amber.groundDull * Math.min(c, DUST.amber.at)) / DUST.amber.at);
    if (s > 0) {
      const D = DUST;
      fogThick.scale.value = lerp(fogThick.scale.value, D.hazeScale, s);
      fogThick.reach.value = lerp(fogThick.reach.value, D.hazeReach, s);
      if (fog.near !== CLEAR_AIR) {
        // On a log scale, so the view shrinks steadily rather than all at the end.
        const toward = (from: number, to: number) => Math.exp(lerp(Math.log(from), Math.log(to), s));
        fog.near = toward(fog.near, D.near);
        fog.far = toward(fog.far, D.far);
      }
    }
    // As its glow goes: nothing mirrors it as a spot then.
    this.sunStraight = (1 - k) * (1 - k) * (1 - c) * (1 - c);
    this.sunLight = this.sun.intensity;
    this.fogSunGlow.copy(fogSun.color.value);
    this.hideSun();
  }

  /** How much of the sun's light a sandstorm's darkened sky (see stormSky) and the clouds take away (0..1): for what's lit by hand, as the thrown sand. */
  get sunShade(): number {
    return 1 - (1 - STORM_SKY.sunLight * this.sunHidden) * (1 - cloudShadow.dark.value * this.sunBehind);
  }

  /** The sun hidden as far as a sandstorm's darkened sky hides it (see stormSky). */
  private hideSun(): void {
    const h = this.sunHidden;
    this.sun.intensity = this.sunLight * (1 - STORM_SKY.sunLight * h);
    this.flare.setStrength(this.flareStrength * (1 - h));
    cloudShadow.straight.value = this.sunStraight * (1 - h);
    fogSun.color.value.copy(this.fogSunGlow).multiplyScalar(1 - h);
  }

  /** The ambient light's baker and the scene it bakes from (see bakeEnvironment). */
  private pmrem: THREE.PMREMGenerator | null = null;
  private readonly envScene = new THREE.Scene();

  /**
   * Bakes the ambient light from the sky gradient. One generator for the whole game: its shaders
   * and working target stay, so a re-bake (as the weather, the desert or a sandstorm's dust moves
   * the sky's colours) only renders, rather than recompiling them each time.
   */
  private bakeEnvironment(): void {
    if (!this.pmrem) {
      this.pmrem = new THREE.PMREMGenerator(this.renderer);
      this.envScene.add(this.envSky);
    }
    const old = this.scene.environment;
    this.scene.environment = this.pmrem.fromScene(this.envScene, 0.04).texture;
    old?.dispose();
  }

  /**
   * What's visible first under `ndc` (−1..1 screen coordinates), where being written into `out`, or
   * null where there is only sky. One raycast through the whole scene: fine for a click, too slow for
   * every frame.
   */
  surfaceAt(ndc: THREE.Vector2, out: THREE.Vector3): THREE.Object3D | null {
    this.raycaster.setFromCamera(ndc, this.camera);
    this.raycaster.far = this.camera.far;
    for (const hit of this.raycaster.intersectObject(this.scene, true)) {
      const o = hit.object;
      if (o === this.sky || !(o as THREE.Mesh).isMesh || !shown(o)) continue;
      out.copy(hit.point);
      return o;
    }
    return null;
  }

  /** Keeps the shadow frustum, the sky and the sun's flare centred on the action. Call after the camera moves. */
  /** Dev map view: off clears the haze, so the ground shows its own colours however high the camera is. */
  setHaze(on: boolean): void {
    const fog = this.scene.fog as THREE.Fog;
    fog.near = on ? HAZE_NEAR : CLEAR_AIR;
    fog.far = on ? this.viewDistance : CLEAR_AIR + 1;
    if (on) this.setStrengths();
  }

  follow(target: THREE.Vector3): void {
    this.sun.position.copy(target).addScaledVector(SUN_DIR, 150);
    this.sun.target.position.copy(target);
    this.sky.position.copy(this.camera.position);
    this.flare.position.copy(this.camera.position).addScaledVector(SUN_DIR, FLARE_DISTANCE);
    const hidden = stormSkyDarkAt(SUN_DIR, this.camera.position) / STORM_SKY.amount;
    if (hidden !== this.sunHidden) {
      this.sunHidden = hidden;
      this.hideSun();
    }
  }

  /**
   * Darkens the exposure while the camera looks into the sun (see GLARE). Call after the camera moves.
   * @param dt real time (s)
   * @param groundAt the terrain's height at (x, z), which can hide the sun
   */
  expose(dt: number, groundAt: (x: number, z: number) => number): void {
    const G = GLARE;
    this.camera.getWorldDirection(_view);
    const toward = THREE.MathUtils.smoothstep(_view.dot(SUN_DIR), Math.cos(G.outer), Math.cos(G.inner));
    const above = this.sunAbove(groundAt);
    const into = toward > 0 && above ? toward : 0;
    // Behind cloud there's no sun to glare.
    const clear = this.sunClear * (1 - this.dustTint) * (1 - this.sunHidden);
    this.sunShining = above ? clear : 0;
    updateSnowGlitter(dt, this.camera.position, SUN_DIR, this.sunShining, this.renderer.domElement.height);
    const goal = EXPOSURE * (1 - G.depth * into * clear);
    const now = this.renderer.toneMappingExposure;
    this.renderer.toneMappingExposure = goal + (now - goal) * Math.exp(-dt / (goal < now ? G.darken : G.recover));
  }

  /** Whether the sun stands above the terrain as seen from the camera (see GLARE). */
  private sunAbove(groundAt: (x: number, z: number) => number): boolean {
    const G = GLARE;
    const eye = this.camera.position;
    for (let d = G.firstStep; d <= G.reach; d *= G.stepGrowth) {
      if (groundAt(eye.x + SUN_DIR.x * d, eye.z + SUN_DIR.z * d) > eye.y + SUN_DIR.y * d) return false;
    }
    return true;
  }

  /** What's stuck on the camera's lens, drawn over the picture (see LensDirt). */
  lens: LensDirt | null = null;
  /** How strongly the sun shines on the camera now (0 hidden by the ground, cloud or dust .. 1 clear: see expose). */
  sunShining = 0;

  render(): void {
    frameTimes.time('drawing', () => this.draw());
  }

  private draw(): void {
    smokeBody.strength = 1 - SMOKE_FLAT * Math.max(this.overcast, this.dustTint);
    smokeBody.prepare(this.renderer, this.camera, this.scene.fog);
    this.renderer.render(this.scene, this.camera);
    this.lens?.draw(this.renderer, this.sunShining);
  }

  /**
   * Compiles the shaders of everything in the scene (on screen or not), plus `extra` objects that
   * only show up later (put in the scene just for this), so they don't compile mid-game in a
   * visible hitch. The sun's lens flare draws with materials of its own, outside the scene, and
   * only while the sun is in view: it's drawn once here in front of the camera to compile them
   * (else the first look toward the sun, as a crash swings the camera round, stalls on them).
   */
  warmUp(extra: THREE.Object3D[]): void {
    const group = new THREE.Group();
    group.add(...extra);
    this.scene.add(group);
    this.renderer.compile(this.scene, this.camera);
    smokeBody.warmUp(this.renderer, this.camera, this.scene.fog);
    this.scene.remove(group);

    const at = this.flare.position.clone();
    const visible = this.flare.visible;
    this.flare.position.copy(this.camera.position).addScaledVector(this.camera.getWorldDirection(_view), FLARE_DISTANCE);
    this.flare.visible = true;
    this.renderer.render(this.scene, this.camera);
    this.flare.position.copy(at);
    this.flare.visible = visible;
  }
}
