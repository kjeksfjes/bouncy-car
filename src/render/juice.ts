import * as THREE from 'three';
import { GRAVITY } from '../constants';
import type { Car, CarEvents, ContactSurface, Grind, GroundTouch, TyreState } from '../vehicle/car';
import { SNOW_KINDS, type SnowKind, type SnowPack } from '../world/biome';
import { bodyFloor, bodyTop } from '../vehicle/blueprint';
import { SnowCover } from '../vehicle/snowCover';
import { DUST_PUFF_COLOR, DustCover, type DustyLamps } from '../vehicle/dustCover';
import { DESERT_WIND, GROUND, type GroundMix } from '../world/biome';
import type { BedGround } from '../world/imprints';
import { SOD_AREA, type Clods } from '../world/clods';
import { emptySample } from '../world/environment';
import { GRAVEL, roadColour } from '../world/roadMesh';
import type { TerrainField } from '../world/terrainField';
import { BODY_MARKS, gougeReach, GroundScars, RUBBER_MARKS, SAND_SPLATS, SAND_TRACKS, SNOW_TRACKS, type SnowRut, type SplatShape } from './groundScars';
import { IceGlints } from './iceGlints';
import type { OrbitCamera } from './orbitCamera';
import { LENS, type LensDirt } from './lensDirt';
import { Particles, type LensWatch } from './particles';
import { Sparks } from './sparks';
import { activeDesertLook } from './desertLook';
import { SUN_DIR } from './stage';

/** Feel values for all the feedback effects. */
const JUICE = {
  /**
   * Other cars throw particles and leave tracks only this close to the camera (m); the player's car
   * always does, however far the camera is (the map, photo or helicopter view).
   */
  effectRange: 120,
  /** A car's wipers are drawn this close to the camera (m): beyond, their arms are thinner than a pixel. */
  wipersSeen: 45,
  /**
   * A boulder under snow (where the ground round it is snow): a hit throws `buriedRockSnow` puffs
   * of its snow (more the harder) with the sparks, and a scrape `buriedRockScrape` per spark.
   */
  buriedRockSnow: 10,
  buriedRockScrape: 0.6,
  /**
   * Thrown-up snow ("føyke"): powder clouds `snowCloud` × the other grounds' powder in size,
   * growing `snowGrow` m/s as they drift, hanging `snowHang` × as long; light enough to float
   * (`snowAir`: the share of gravity it feels and its drag, 1/s); ice crystals glitter
   * in it (see IceGlints).
   */
  snowCloud: 2.2,
  snowGrow: 1.6,
  snowHang: 3.2,
  snowAir: { gravity: 0.015, drag: 1.4 },
  /**
   * A snow puff fades while it overlaps a car's body (see clearOfCars): counting `puffCore` of its
   * radius as solid (its soft edge is nearly clear), it shows fully once `puffClear` m clear.
   * Dust (drawn in slices, see SmokeBody, so it doesn't cut through the paint) only does so while
   * small, less and less from the first of `dustClear` m in radius to the second: a plume's old
   * puffs are tens of metres across, and would vanish whole as a car drives into them.
   */
  puffCore: 0.6,
  puffClear: 0.5,
  /**
   * What the tyres throw up stays out of the cars (see outsideCars): a small puff under a car fades
   * nearer its floor than `puffReach` of its radius, as deep as SmokeBody spreads it (its slices
   * would come up through the floor). Only checked within `carReach` m of a car's middle (longer
   * than from there to its corners).
   */
  puffReach: 0.76,
  carReach: 3,
  dustClear: [1.5, 4] as const,
  /**
   * Sand: heavy, thrown and falling back, not floating like dust. Tyres in sand throw `sand.rate` ×
   * the usual spray, as a rooster tail: back at `back` (min..max) of the car's speed (so behind it,
   * as the tread flings it) and `up` m/s up, rising 1–2 m and falling back within about a second
   * (`life` s), `spread` m/s to the sides; the undriven wheels throw `undriven` as much. A sliding
   * tyre throws a wall of sand the way it slides, `wall` (min..max) × the car's sideways speed, as
   * it ploughs it. Each particle is heavy sand (`size` m, `alpha`), or now and then a grain (clods,
   * `grains` of them) or fine dust that hangs a little (`dust`). A landing splashes it out round
   * each tyre, `splash` m/s outward and up per m/s of landing.
   */
  sand: {
    rate: 14,
    back: [0.6, 1] as const,
    up: [2.5, 5.5] as const,
    spread: 1.2,
    undriven: 0.4,
    wall: [0.5, 1.1] as const,
    wallFrom: 2,
    size: [0.4, 0.75] as const,
    life: [0.8, 1.3] as const,
    alpha: 0.9,
    grains: 0.2,
    /**
     * Grains you can see fly: besides the rest, each particle of thrown sand sends grains flying,
     * crisp-edged, falling straight back (little drag) within `life` s; how many, how big, how fast
     * and in what shade by the kind in use (see GRAIN_LOOKS). Faded out closer to the camera than `nearFade[1]` m, gone by
     * `nearFade[0]` (else big specks on the lens). Drawn after the dust plume so they show at the
     * edge of the cloud.
     */
    grain: {
      life: [0.6, 1.2] as const,
      nearFade: [1.5, 4] as const,
      /**
       * The heavy sand's texture (see ParticleOptions' grainy): grains `size` m across, `shade`
       * lighter or darker, only on sand nearer the camera than `near` (full..gone, m); how much of
       * it by the kind in use (GRAIN_LOOKS' `cloud`).
       */
      cloud: { size: 0.025, shade: 0.22, near: [3, 7] as const },
    },
    dust: 0.15,
    /** Thrown sand come to rest on the ground fades into it over this many s (see ParticleOptions.landFade). */
    landFade: 0.25,
    /** On firm sand the tyres throw this share of the spray (coarse sand is loose sand's; see plume). */
    firmSpray: 0.5,
    /**
     * The dust plume: firm desert ground holds fine dust (loose dune sand has had its dust blown
     * away), so a car on it raises a long, dense tube of dust behind it, from about its own size at
     * the rear wheels, swelling as it falls behind and hanging along the way it drove for many
     * seconds before thinning away. Puffs leave from between the rear wheels (on sand, on the
     * ground), `perMetre` per m driven on firm sand: the plume is full up to softness `soft[0]`
     * (Car.sandSoft) and fades to loose sand's faint trace by `soft[1]`, `loose` as many puffs at
     * `looseAlpha` of the opacity. Slow tyres stir little dust: it eases in from `from[0]` to `from[1]`
     * m/s, in how many puffs per m, their opacity (from `slowAlpha` of it) and their size and
     * growth (from `slowSize` of them). A puff starts `size` m across, `lift` m up, carried
     * along at `carry` of the car's velocity, rising `up` m/s and `spread` m/s to the sides; it
     * grows `grow` m/s, faster as it ages (by `swell`, see ParticleOptions: it widens into a local
     * haze over where the cars drove), and lives `life` s, at `alpha` for `hold` of it, then thins away; slowed by
     * the air (`drag`, 1/s) toward the wind (`wind` m/s along DESERT_WIND), not falling (`gravity`,
     * of g). Its colour is the ground's dust, each puff `shade` (min..max) of it, lit `light`
     * lighter at its top and darker underneath, with a body `firm` of the way to solid (see
     * ParticleOptions): billows in light and shade. Puffs in the line of sight from the camera to
     * the player's car thin to `sight.keep` of their opacity (by how far they reach into a corridor
     * `sight.corridor` m round it, a puff counting `sight.reach` of its size across), so the car
     * shows through its own cloud; the dust beside it and behind the car stays. Only while the car
     * is on firm sand (as the plume is full, see `soft`): in loose sand the faint dust gives its
     * heavy spray body, and stays. The player's engine smoke thins likewise, only to `sight.smoke`:
     * at full strength it would outshine the thinned dust it drifts in.
     */
    plume: {
      perMetre: 1.5,
      soft: [0.15, 0.4] as const,
      loose: 0.15,
      looseAlpha: 0.35,
      from: [3, 18] as const,
      slowAlpha: 0.35,
      slowSize: 0.4,
      size: [1.8, 2.6] as const,
      lift: 0.8,
      carry: 0.1,
      up: [1, 2.5] as const,
      spread: 0.6,
      grow: [0.8, 1.2] as const,
      swell: 0.2,
      life: [16, 24] as const,
      alpha: 0.75,
      hold: 0.3,
      drag: 0.8,
      wind: 0.3,
      gravity: 0,
      shade: [0.85, 1.05] as const,
      sight: { keep: 0.25, smoke: 0.6, corridor: 3, reach: 0.4 },
      light: 0.18,
      firm: 0.35,
    },
    /** Thrown from `lift` m above the tyre's contact, so the sand doesn't start half sunk in the ground. */
    splash: { count: 10, perSpeed: 2.5, max: 45, out: [0.25, 0.6] as const, up: [0.3, 0.7] as const, lift: 0.35 },
    /**
     * Sand a slide throws (the wall, see `wall`) settles where it lands: now and then (`chance` of
     * the wall's particles) one is followed through the air (as the sand pool flies it: `gravity`
     * of g, `drag` 1/s) to where it comes down, and leaves a splat there (see GroundScars.splat):
     * `length` m out from where it was thrown, longer by `skid` per m/s it was going, `width` of that
     * across; with `bits` more small ones (`bitSize` of it) scattered `scatter` m round it now and
     * then (`bitChance`). Big, soft and see-through, they overlap into one sheet of lighter, loose
     * sand beside the track with an uneven edge, not separate flecks. Some of the wall (`gentle` of
     * it) is only pushed aside: `gentleWall` × the slide sideways and `gentleUp` m/s up, it drops
     * 0.5–3 m from the tyre, so the spray starts at the track. Some (`fling` of
     * it) is flung further, `flingBy` × as hard, and leaves fewer and smaller splats in proportion,
     * so the spray thins out at its edge instead of stopping. Thinning out far from the tyre: most
     * of it lands 3–10 m out; past `falloffFrom` m, `beyond` m further, a splat is
     * 1 / (1 + beyond / `falloff`) the size and that to the `thinning` as likely (at 15 m: half
     * the size, half as many). Within `clumpWithin` m, `clump` of them
     * are clumps instead of streaks: `clumpLength` as long, `clumpWidth` of that across. Not on
     * rock, nor off the sand.
     */
    settle: {
      chance: 0.09,
      gravity: 1,
      drag: 0.8,
      length: [1.2, 3] as const,
      skid: 0.11,
      width: [0.22, 0.4] as const,
      bits: [1, 2] as const,
      bitChance: 0.15,
      bitSize: [0.3, 0.5] as const,
      scatter: 0.8,
      falloffFrom: 5,
      falloff: 10,
      thinning: 1,
      clump: 0.1,
      clumpWithin: 2.5,
      clumpLength: 0.6,
      clumpWidth: [0.6, 0.9] as const,
      gentle: 0.35,
      gentleWall: [0.05, 0.3] as const,
      gentleUp: [0.8, 2] as const,
      fling: 0.12,
      flingBy: [1.2, 1.6] as const,
      shape: {
        spokes: 9,
        ragged: 0.3,
        slope: 6,
        shade: 1.22,
        opacity: 0.75,
        core: 0.35,
        head: 0.6,
        tail: [1.3, 2] as const,
        narrow: 0.4,
        fade: 0.85,
      } satisfies SplatShape,
    },
    /**
     * Thrown sand takes the ground's colour where it's thrown up (particles aren't lit, so that's
     * brightened to about how the sunlit ground looks, paled toward white and warmed toward a richer
     * ochre (`ochre`), as much as the desert's look says: see DESERT_LOOKS' `plume`). Grains are
     * `grainShade` of it, the hanging dust `dustShade` (a paler dust, thin and hanging over the
     * sand, reads as white smoke).
     */
    ochre: new THREE.Color('#d6a868'),
    grainShade: 0.85,
    dustShade: 0.95,
    /**
     * And it's lit as the ground under it is: brighter on a slope facing the sun, darker on one
     * turned from it or in a dune's shadow, against plain level ground. In full shade it gets the
     * desert look's shade light (DESERT_LOOKS' `plume.shade`, per colour channel: the golden look's
     * shade is warm, red-brown), rising to full light × how square it faces the sun. The extra
     * warmth (`warm`) only goes with the sunlight.
     *
     * In a shadow another dune casts, it gets only the shade light, as the ground does: found by
     * stepping from the spot toward the sun (`shadowStep` m first, each step `shadowGrowth` × the
     * last, out to `shadowReach` m: past the tallest dune's shadow) and seeing whether the ground
     * rises above the line. Not the car's own shadow. Remembered per spot `shadowCell` m across
     * (the land and the sun stand still), in a table of 2^`shadowBits` spots.
     */
    shadowCell: 0.5,
    shadowBits: 14,
    shadowStep: 1.5,
    shadowGrowth: 1.15,
    shadowReach: 150,
  },
  /**
   * Tyre spray, particles per second per tyre: per m/s of slip (sideways, and a wheel spinning)
   * past `sprayFromSlip` (under it a standing tyre's creep, from the solver or the slope's pull,
   * would puff now and then), up to `sprayMostSlip`: a wheel spinning flat out where it stands
   * throws as much as a hard slide, not dozens of times more (that would fill the particle pools and
   * the screen, and the frame rate drops). A spinning wheel throws it back off its tread,
   * `spinThrow` of its spin's speed.
   */
  sprayPerSlip: 9,
  sprayFromSlip: 0.3,
  sprayMostSlip: 8,
  spinThrow: 0.3,
  sprayPerSpeed: 0.7,
  sprayFromSpeed: 6,
  /**
   * The tread's fling, besides (per tyre): a tyre rolling on soft ground (snow, grass, gravel) picks
   * some of it up and flings it off up and back, a low rooster tail the camera behind drives into.
   * From `from` m/s of tread speed (the ground's speed under it, and a wheel's spin), `rate` bits a
   * second per m/s past it, at most `most`. Each leaves the tread `angle`° (from..to) round from
   * the ground behind the tyre, along it at `keep` of the tread's speed (it slips off). Feel values.
   */
  tread: { from: 8, rate: 0.6, most: 18, angle: [20, 55] as const, keep: 0.5 },
  /** Screen shake (trauma 0..1) per m/s of impact severity / landing speed. */
  shakePerSeverity: 0.08,
  maxImpactShake: 0.8,
  shakePerLanding: 0.08,
  landingShakeFrom: 3,
  maxLandingShake: 0.7,
  /** Camera dip per m/s of landing speed. */
  kickPerLanding: 0.13,
  /**
   * A hard landing of the player's car throws what it lands in (snow, or soil and turf) at the
   * camera, if it's within `near` m: from `from` m/s into the ground (square to its slope, so not
   * the speed it runs down a steep slope at), `bits[0]` bits, rising to `bits[1]` at `full` m/s.
   * They fly from under the tyres back the way the car goes, to `past` m further back than the
   * camera is from where the car will have gone on to by the time they get there, as high as the
   * camera settles above it (see OrbitCamera.settledAbove), in a fan `side` m to either side and
   * `rise` m above and below. They take the camera's distance at `fly` m/s, each up to `spread` s
   * longer. A camera behind the car gets some of them, and those that fly into the lens stick
   * there (see watchLens); one off to the side gets none. Not off rock or sand (neither sticks to the lens). Feel values.
   */
  landingLens: { from: 12, full: 19, bits: [12, 60], near: 25, fly: 14, spread: 0.4, side: 3.5, rise: 1.2, past: 3 },
  /** Crashes of other cars this close still rattle the camera a little (m). */
  nearbyShakeRange: 40,
  /**
   * Sparks from the body grinding along rock or another car: per second per m/s of slide over
   * `sparkFrom`, per grinding contact. Torn off between the car and what it grinds on, they leave
   * with `sparkCarry` (min..max) of the slide, so they trail out behind the car; spread
   * `sparkSpread` m/s across it and up to `sparkLift` m/s off the surface.
   */
  sparksPerSlide: 30,
  sparkFrom: 2,
  sparkCarry: [0.3, 0.9],
  sparkSpread: 2,
  sparkLift: 2,
  /** Sparks on a hard hit: a base count plus more per m/s of severity, flung in a wide fan. */
  /**
   * Dust puffs meeting the ground slide over it, their middle this far above it (m, see
   * ParticleOptions.glide): small puffs (landings, knocks), and the sand's dust plume (as high as
   * it starts, see sand.plume.lift).
   */
  dustGlide: { small: 0.3, plume: 0.8 },
  /**
   * A hit shaking dust off the car (see DUST_COVER.hit) puffs it out once more than `from` came off
   * (summed over the car's vertices): `per` puffs per unit, at most `max`, from all over the car
   * (anywhere from the hit to its middle, `spread` m either way), billowing as the plume's dust
   * does (and carried off by a sandstorm's wind with it): `size` m across, growing `grow` m/s,
   * living `life` s, at `alpha`; thrown `out` m/s every way and `up` m/s up, on 0.3 of the car's
   * velocity. Few and faint, in all sizes, so they make an uneven cloud, not a ball.
   */
  /**
   * Lightning striking sand close by (see Juice.strike): a burst of its dust, `puffs` billowing puffs
   * `size` m across (min..max), thrown `up` m/s up and `out` m/s every way, growing `grow` m/s and
   * living `life` s at `alpha`; and `sand` particles of heavy sand flung out of it (`fling` m/s).
   */
  strikeBurst: {
    puffs: 14,
    size: [1.5, 3.5] as const,
    up: [2, 7] as const,
    out: 3,
    grow: [1.2, 2.2] as const,
    life: [3, 5] as const,
    alpha: 0.55,
    sand: 30,
    fling: 6,
    /** At a car right by (see strike's `toward`): `count` more grains blasted at it, `speed` m/s (min..max), `up` m/s up, within `spread` rad of its way. */
    blast: { count: 70, speed: [7, 14] as const, up: [1, 4] as const, spread: 0.35 },
  },
  dustShake: {
    from: 2,
    per: 0.4,
    max: 12,
    spread: 1,
    size: [0.7, 1.6] as const,
    grow: [0.8, 1.5] as const,
    life: [2.5, 4.5] as const,
    alpha: 0.4,
    out: 1.5,
    up: [0.3, 1.2] as const,
  },
  hitSparks: 15,
  hitSparksPerSeverity: 6,
  /**
   * Tracks in sand (see SAND_TRACKS), `sandTrack` m wide. The rear tyres run in the front ones'
   * tracks unless the car drifts sideways: they start pressing their own past `trackDrift[1]` m/s
   * and stop once it has stayed under `trackDrift[0]` for `trackHold` s, so a drift hovering
   * round the limit doesn't chop their track into short pieces.
   */
  sandTrack: 0.45,
  /** How deep the tracks press into firm sand, as a share of loose sand's (see Car.sandSoft): a faint print. */
  trackFirm: 0.35,
  /**
   * And by the weight on the tyre (TyreState.load: 1 standing), kept within `trackLoad`: deep where
   * it lands or the car compresses, shallow over crests and as it unloads before taking off. The
   * load is followed at once as it grows and over `trackRelease` s as it falls (a landing's spike
   * presses in fully).
   */
  trackLoad: [0.15, 1.6] as const,
  trackRelease: 0.08,
  trackDrift: [0.75, 1.5] as const,
  trackHold: 0.3,
  /**
   * Ruts in snow (see SNOW_TRACKS), `snowTrack` m wide (the tyre's own): as deep as the tyre sinks
   * in there (the car's tire.snow, as the car itself is drawn), pressed by its load as the sand
   * tracks are (trackLoad) up to `deepest` × that, and at least `print` m (a print on packed
   * snow). None where `iceFrom` of the snow is ice. How clearly the tread prints (`tread`) and how
   * broken the edges are (`ragged`), by the kinds of snow (each weighed by its share); a tyre
   * sliding smears its print away, gone as its slip angle passes `smearAngle` (from .. gone, °) or
   * as it skids locked past `smearSkid` (m/s). The body
   * dragging through snow ploughs a rut as deep as `bodyDepth` × the snow's depth (at most `bodyMax`
   * m), without a print; a hit presses a dent `dentTint` blue in its shade.
   */
  snowTrack: 0.42,
  snowRut: {
    deepest: 1.3,
    print: 0.012,
    iceFrom: 0.5,
    tread: { powder: 0.35, loaded: 0.7, crust: 0.6, scoured: 1, ice: 0.3, slush: 0.25 } satisfies Record<SnowKind, number>,
    smearAngle: [8, 20] as const,
    smearSkid: [1, 3] as const,
    ragged: { powder: 0.12, loaded: 0.06, crust: 0.3, scoured: 0.02, ice: 0, slush: 0.04 } satisfies Record<SnowKind, number>,
    bodyDepth: 0.5,
    bodyMax: 0.4,
    dentTint: new THREE.Color(0.86, 0.92, 1),
  },
  /**
   * The body in sand (see BODY_MARKS). Sliding, each of its boxes touching the ground smears a mark
   * as wide as it touches across the way it slides (`width`, plus `pad` m: the sand it pushes
   * aside), its middle and width eased over `ease` s (the touching corners come and go as the car
   * rocks and tumbles). A hit on sand harder than `dentFrom` (m/s of severity) presses a dent
   * the size of what touched (plus `pad`), a round one `dent` m across for a single corner, deeper
   * by `dentDepth` per m/s of severity up to 1 (see `dent`). Pressed as deep as the tyres' tracks
   * (trackFirm on firm sand) times `depth`.
   */
  bodyMarks: {
    width: [0.35, 2.4] as const,
    pad: 0.25,
    ease: 0.08,
    depth: 1.2,
    dentFrom: 2.5,
    dent: 0.5,
    dentDepth: 0.12,
    /** A dent: a hollow, its sides leaning in (negative slope), darker than the sand, softly edged. */
    shape: {
      spokes: 12,
      ragged: 0.2,
      slope: -16,
      shade: 0.9,
      opacity: 0.9,
      core: 0.55,
      head: 1,
      tail: [1, 1.2] as const,
      narrow: 0,
      fade: 0.2,
    } satisfies SplatShape,
  },
  /**
   * Torn turf (see GroundScars). Only a tyre in a real slide tears the grass: its sideways slip,
   * held over `tearHold` s (bumps and body roll only spike it), past `tearSlip[0]` m/s, and its
   * slip angle past `tearAngle[0]`°, now and then; past both upper ends all the time. A wheel
   * locked by the handbrake skids along instead, and a spinning one churns: it tears from
   * `lockedTear[0]` m/s of skid or spin (held the same way), all the time from `lockedTear[1]`. It leaves a rut `tyreScar` m wide.
   */
  tearSlip: [3.5, 7.5],
  tearAngle: [12, 25],
  lockedTear: [4, 8],
  tearHold: 0.3,
  /**
   * Rubber marks on rock (see RUBBER_MARKS), `width` m wide: a tyre skidding locked or spinning,
   * from `skid[0]` m/s (held as the turf's, over `tearHold`), full strength from `skid[1]`; or
   * sliding sideways from `slip[0]` m/s and `angle[0]`°, full from both `[1]`s. Under `from`
   * strength, none.
   */
  rubber: { width: 0.22, skid: [1, 4], slip: [1.5, 4], angle: [6, 15], from: 0.1 },
  tyreScar: 0.25,
  /** Ground tears only where at least this share of it shows grass (see TerrainField.softShare). */
  tearableFrom: 0.6,
  /**
   * A hit on grass harder than `gougeFrom` (m/s of severity) presses the body into it where it
   * touches: a small gouge at each touching point, `gouge` m across plus `gougePerSeverity` per
   * m/s of severity (up to `maxGouge`), stretched along the car's way by up to `gougeStretch` at
   * `stretchSpeed` m/s.
   */
  gougeFrom: 4.5,
  gouge: 0.1,
  gougePerSeverity: 0.015,
  maxGouge: 0.3,
  gougeStretch: 0.8,
  stretchSpeed: 15,
  /** A body in contact reports a hit every physics step: a car's next gouge waits this long (s), unless it's moved on by its width. */
  gougeGap: 0.25,
  /**
   * Landings that hit grass faster than `landingTearFrom` m/s (into it, square to its slope:
   * running down a steep slope is fast downward too) tear a rut under each tyre as it rolls on from
   * where it struck (tyreScar wide, throwing turf along): `landingTear[0]` m long landing slowly,
   * up to `landingTear[1]` m at `landingTearSpeed` m/s along the ground.
   */
  landingTearFrom: 7.5,
  landingTear: [1, 3] as const,
  landingTearSpeed: 25,
  /** Sods torn out of a tyre's rut and thrown: per new piece of it, × how hard it slides. (Every gouge throws out its own.) */
  sodPerRut: 0.35,
};

const COLOR = {
  snow: new THREE.Color('#f4f8fc'),
  snowShade: new THREE.Color('#dce6f1'),
  /** Torn turf: the dark soil under the grass bits (those are the ground's own colour), and the faint dust they raise. */
  soil: new THREE.Color('#5e4330'),
  grassDust: new THREE.Color('#b9b48f'),
  dirtDust: new THREE.Color('#9a7a5a'),
  stoneChip: new THREE.Color('#7f7b74'),

  rockDust: new THREE.Color('#9a9ca3'),
};

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const _across = new THREE.Vector3();
const _out = new THREE.Vector3();
const _slide = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _lensForward = new THREE.Vector3();
const _lensEye = new THREE.Vector3();
const _lensLastEye = new THREE.Vector3();
const _lensLastForward = new THREE.Vector3();
const _lensAt = new THREE.Vector3();
/** A clod's tag (see Emission.tag): soil or turf, wet enough to leave mud on the lens. */
const MUDDY = 1;
/** A bit thrown at the camera by a hard landing (see landingSpray): it sticks to the lens for sure. */
const THROWN = 2;
/** How the clods and the snow powder move (see ParticleOptions), for aiming them too (see launchToward). */
const CLOD_AIR = { gravity: 1, drag: 0.6 };
const _aimAt = new THREE.Vector3();
const _aimGoing = new THREE.Vector3();
const _aimBack = new THREE.Vector3();
const _aimSide = new THREE.Vector3();
const _smearAt = new THREE.Vector3();
const _rut: SnowRut = { depth: 0, tread: 0, ragged: 0, wet: 0 };
const _dentAlong = new THREE.Vector3();
const WHITE = new THREE.Color(1, 1, 1);
const _light = new THREE.Color();
/** The thrown sand's colours, from the ground it's thrown from (see Juice.sandTint). */
const _sandTint = new THREE.Color();
const _turfTint = new THREE.Color();
const _sandGrain = new THREE.Color();
const _sandDust = new THREE.Color();
const _plumeTint = new THREE.Color();
const _puffTint = new THREE.Color();
const _splashAt = new THREE.Vector3();
const _grainV = new THREE.Vector3();
const _grainTint = new THREE.Color();
const _shadeLight = new THREE.Color();
const _stoneTint = new THREE.Color();
const _land = new THREE.Vector3();
const _flight = new THREE.Vector3();
const _side = new THREE.Vector3();
/** Each tyre's sand emitter key (its fractions carry over apart from its usual spray's). */
const sandKeys = new WeakMap<object, object>();
const _sandKey = (tyre: object): object => {
  let key = sandKeys.get(tyre);
  if (!key) sandKeys.set(tyre, (key = {}));
  return key;
};
/** Each tyre's dust plume emitter key (see JUICE.sand.plume). */
const plumeKeys = new WeakMap<object, object>();
const _plumeKey = (tyre: object): object => {
  let key = plumeKeys.get(tyre);
  if (!key) plumeKeys.set(tyre, (key = {}));
  return key;
};

/**
 * Two kinds of grain in the sand spray (see JUICE.sand.grain), to compare over a while (dev: Y
 * switches; the choice is kept in the browser): `fine`, many tiny grains in soft contrast, so the
 * spray reads grainy; `coarse`, fewer, bigger grains in stronger contrast, read as dots. Each:
 * grains per particle of thrown sand (`extra`), their size (m), speed (× the sand's) and shade
 * (× the sand's colour), min..max; and how much of sand's texture the heavy sand shows (`cloud`, 0
 * smooth .. 1; see JUICE.sand.grain.cloud).
 */
const GRAIN_LOOKS = {
  fine: { extra: 4, size: [0.012, 0.028] as const, faster: [0.8, 1.4] as const, shade: [0.78, 1.12] as const, cloud: 1 },
  coarse: { extra: 0.6, size: [0.025, 0.06] as const, faster: [1, 1.35] as const, shade: [0.6, 1.2] as const, cloud: 0 },
};

type GrainLook = keyof typeof GRAIN_LOOKS;

const GRAIN_STORE = 'bouncy.sandGrains';

/** The grains chosen last time (fine if none, or if the browser keeps nothing). */
function storedGrainLook(): GrainLook {
  try {
    return localStorage.getItem(GRAIN_STORE) === 'coarse' ? 'coarse' : 'fine';
  } catch {
    return 'fine';
  }
}

/** A sandstorm's dust on the cars, as puffs of their own plume per second at its worst (see Juice.sandstorm): a full coat in about a minute. */
const STORM_DUST = 40;
const _stormHue = new THREE.Color();
/**
 * The thrown sand in a sandstorm's light at its thickest (see Juice.stormDust): `dim` darker, and
 * `toward` of the way to the haze's brown (`hue`, the dust's horizon, see Stage's DUST) at its own
 * brightness, so it reads as the same dust as the haze. Toward plain grey instead, the sand's
 * orange-red left in it shows pink when pale, or lilac when greyed further. Feel values.
 */
const STORM_SAND = { dim: 0.6, toward: 0.6, hue: '#8a5a2c' };
/** STORM_SAND.hue scaled to brightness 1, for the thrown sand's colour in a storm at its own brightness. */
const STORM_HUE = (() => {
  const c = new THREE.Color(STORM_SAND.hue);
  return c.multiplyScalar(1 / (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b));
})();

/**
 * Crest plumes: in a sandstorm's wind, sand blows off the big dunes' knife-edge crests in soft
 * plumes, streaming downwind out over their slip faces (more of them as the storm's wind rises:
 * none up to `from[0]` of it, all by `from[1]`, so they're there in the breeze ahead of its wall).
 * Up to `rate` puffs a second, each on the crest nearest a random spot `reach` m (from..to) round
 * the camera, drawn in to `hazed` m (from..to) as the storm's haze closes the view (see
 * Dunes.crestNear), only on dunes over `tall[0]` m (fully from `tall[1]`). A puff
 * starts `size` m across, `lift` m over the crest, rising `up` m/s; carried on the wind as it
 * speeds up over the crest (`speedUp` × the storm's), starting at `carry` of it; growing `grow`
 * m/s, faster as it ages (`swell`); living `life` s, at `alpha` for `hold` of it, then thinning
 * away. Coloured as the cars' plume (the sand's dust there, each puff `shade` of it: paler, lit
 * dust in the air; lit as the ground there is, dimmed in the storm's light). Feel values.
 *
 * Fewer of them while those in view already cover more than `budget[0]` screens, none past
 * `budget[1]` (see Particles.screensCovered): with tall dunes all round in a thick storm they pile up some 150
 * screens deep, every layer blended in at a cost to the frame rate, where past a few dozen soft
 * layers more show no difference (measured at x 3, z −11128 with a storm all round, 13.12.2026).
 */
const CREST_PLUMES = {
  rate: 220,
  reach: [40, 380] as const,
  hazed: [15, 80] as const,
  tall: [6, 16] as const,
  size: [8, 14] as const,
  lift: 0.5,
  up: [0.3, 1.2] as const,
  speedUp: 1.8,
  carry: 0.6,
  drag: 0.6,
  grow: [3, 6] as const,
  swell: 0.3,
  life: [3, 5] as const,
  alpha: 0.4,
  hold: 0.25,
  shade: [1.15, 1.35] as const,
  from: [0.03, 0.18] as const,
  budget: [20, 30] as const,
};
const _crest = { x: 0, z: 0 };
/** The crest plumes' emitter key (see Juice.take). */
const CREST_KEY = {};

/** A random number in [lo, hi). */
function between([lo, hi]: readonly [number, number]): number {
  return lo + Math.random() * (hi - lo);
}
const _mix: GroundMix = { snow: 0, grass: 0, gravel: 0, sand: 0, stone: 0 };
const _env = emptySample();
/** What can be thrown up: whatever the ground is made of, or the bare soil under it. */
type Ground = keyof GroundMix | 'soil';

/** How fast the ice crystals' sunshine comes and goes (s). */
const SUN_ON_ICE_EASE = 0.4;

/**
 * "Juice": feedback that makes driving and crashing feel physical. Spray from
 * tyres and puffs on landings and impacts that match the ground (snow powder,
 * torn turf, dirt, stone dust), sparks from metal on rock or metal, screen
 * shake and a landing dip. (What a hit tree drops is the Litter's.)
 */
export class Juice implements CarEvents {
  /** Light stuff that hangs in the air: dust. */
  private readonly snow: Particles;
  /** Snow powder, lighter still: it floats and drifts. */
  private readonly powder: Particles;
  /** Ice crystals glittering in the thrown-up snow. */
  private readonly ice: IceGlints;
  /** Snow building up on the cars' paint. */
  private readonly carSnow = new SnowCover();
  /** Dust from driving in sand on the cars (see DustCover). */
  private readonly carDust = new DustCover();
  /** Each car's lamps, for their dust (see lampsOf). */
  private readonly dustyLamps = new WeakMap<Car, DustyLamps>();
  /** Each car's body box in its own space (see bodyBox). */
  private readonly bodyBoxes = new WeakMap<Car, THREE.Box3>();
  /** Heavy bits that fall straight back: turf, soil clods, stone chips. */
  private readonly clods: Particles;
  /** Thrown sand: heavy, dense, falling back within a second. */
  private readonly sand: Particles;
  /** Sand grains you can see fly (see JUICE.sand.grain). */
  private readonly grains: Particles;
  /** The fine dust firm sand raises, hanging and drifting downwind (see JUICE.sand.plume). */
  private readonly dust: Particles;
  /** The air the plume's puffs drift with: the desert's light breeze, or a sandstorm's wind as it blows (see stormWind). */
  private readonly plumeWind = new THREE.Vector3(DESERT_WIND.x, 0, DESERT_WIND.y).multiplyScalar(JUICE.sand.plume.wind);
  private readonly sparks: Sparks;
  /** Sand blown off the dunes' crests in a sandstorm (see CREST_PLUMES), and the wind that carries it. */
  private readonly crestSand: Particles;
  private readonly crestWind = new THREE.Vector3();
  /** Fractional particles carried between frames, per emitter. */
  private readonly carry = new WeakMap<object, number>();
  /** Emitter keys for a car's grinding contacts, by index (shared between cars: they only carry fractions). */
  private readonly grindKeys = Array.from({ length: 8 }, () => ({}));
  private readonly scars: GroundScars;
  /** Tracks pressed into sand, kept apart from the torn turf (they last longer: see SAND_TRACKS). */
  private readonly tracks: GroundScars;
  /** Sand thrown by slides, settled on the ground (see JUICE.sand.settle). */
  private readonly splats: GroundScars;
  /** Smears and dents the car's body leaves in sand (see JUICE.bodyMarks). */
  private readonly marks: GroundScars;
  /** Ruts in snow, the tyres' and the body's (see JUICE.snowRut). */
  private readonly snowTracks: GroundScars;
  /** Rubber the tyres leave on rock (see JUICE.rubber). */
  private readonly rubber: GroundScars;
  /** Each body box's smear under way: its eased middle and width (see JUICE.bodyMarks.ease). */
  private readonly smears = new WeakMap<object, { at: THREE.Vector3; width: number }>();
  /** Thrown sand still in the air: where and when it lands, and the splat it leaves (see settleSand). */
  private landing: { at: THREE.Vector3; along: THREE.Vector3; length: number; width: number; due: number }[] = [];
  /** Each car's last gouge: where, how wide, and when (see `time`). */
  private readonly lastGouge = new WeakMap<Car, { at: THREE.Vector3; radius: number; time: number }>();
  /** Each tyre's slip (m/s), slip angle (°) and locked skid (m/s), held over JUICE.tearHold. */
  private readonly heldSlip = new WeakMap<object, { slip: number; angle: number; skid: number }>();
  /** A tyre tearing its landing rut (see JUICE.landingTear): where it struck, and how long the rut runs. */
  private readonly landingTears = new WeakMap<object, { from: THREE.Vector3; length: number }>();
  /** How long (s) each rear tyre's drift has stayed calm (see JUICE.trackDrift); Infinity before it ever drifted. */
  private readonly trackCalm = new WeakMap<object, number>();
  /** Each tyre's load as its track presses it (see JUICE.trackLoad). */
  private readonly trackLoad = new WeakMap<object, number>();
  /** Seconds of game time so far. */
  private time = 0;
  /** The camera's lens, which spray flying into it sticks to (see LensDirt), if there is one. */
  lens: LensDirt | null = null;
  /** Each kind of spray watched for flying into the lens, with what it leaves there (see watchLens). */
  private lensPools: { pool: Particles; watch: LensWatch }[] = [];
  /** Each tyre's own count for its tread's fling (see take, treadFling). */
  private readonly treadKeys = new WeakMap<TyreState, object>();
  private lensSeen = false;

  constructor(
    scene: THREE.Scene,
    private readonly field: TerrainField,
    private readonly orbit: OrbitCamera,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly isPlayer: (car: Car) => boolean,
    /** The drawn ground's height at (x, z) (see Terrain.surfaceHeight), for laying scars on it. */
    surfaceHeight: (x: number, z: number) => number,
    /** Lasting clods and sods, for the turf the car tears up. */
    private readonly groundBits: Clods,
  ) {
    /** The colour of what's drawn at (x, z): a road's strip where there is one, else the ground. */
    const drawnColour = (x: number, z: number, out: THREE.Color) => roadColour(field, x, z, out) ?? field.groundColour(x, z, out);
    this.scars = new GroundScars(scene, surfaceHeight, drawnColour);
    this.tracks = new GroundScars(
      scene,
      surfaceHeight,
      drawnColour,
      SAND_TRACKS,
    );
    this.splats = new GroundScars(
      scene,
      surfaceHeight,
      drawnColour,
      SAND_SPLATS,
    );
    this.snowTracks = new GroundScars(
      scene,
      surfaceHeight,
      drawnColour,
      SNOW_TRACKS,
    );
    this.marks = new GroundScars(
      scene,
      surfaceHeight,
      drawnColour,
      BODY_MARKS,
    );
    this.rubber = new GroundScars(
      scene,
      surfaceHeight,
      drawnColour,
      RUBBER_MARKS,
    );
    this.snow = new Particles(scene, field, { capacity: 2500, blending: THREE.NormalBlending, gravity: 0.25, drag: 2.5, glide: JUICE.dustGlide.small, body: true });
    this.powder = new Particles(scene, field, { capacity: 4500, blending: THREE.NormalBlending, ...JUICE.snowAir, quads: true });
    this.clods = new Particles(scene, field, { capacity: 1500, blending: THREE.NormalBlending, ...CLOD_AIR, stopped: true });
    this.sand = new Particles(scene, field, {
      capacity: 3000,
      blending: THREE.NormalBlending,
      gravity: 1,
      drag: 0.8,
      landFade: JUICE.sand.landFade,
      stopped: true,
      grainy: { ...JUICE.sand.grain.cloud, depth: GRAIN_LOOKS[this.grainLook].cloud },
    });
    // Crisp little dots, after the dust plume (11.5) and before the falling snow's near flakes (12).
    this.grains = new Particles(scene, field, {
      capacity: 16000,
      blending: THREE.NormalBlending,
      gravity: 1,
      drag: 0.25,
      firm: 1,
      stopped: true,
      renderOrder: 11.7,
      nearFade: JUICE.sand.grain.nearFade,
    });
    const P = JUICE.sand.plume;
    this.dust = new Particles(scene, field, {
      capacity: 3000,
      blending: THREE.NormalBlending,
      gravity: P.gravity,
      drag: P.drag,
      hold: P.hold,
      swell: P.swell,
      dissolve: true,
      sort: true,
      shade: P.light,
      firm: P.firm,
      body: true,
      // Before the falling snow's near flakes (12).
      renderOrder: 11.5,
      wind: this.plumeWind,
      glide: JUICE.dustGlide.plume,
    });
    this.sparks = new Sparks(scene, field, 1500);
    const C = CREST_PLUMES;
    this.crestSand = new Particles(scene, field, {
      capacity: 2500,
      blending: THREE.NormalBlending,
      gravity: 0,
      drag: C.drag,
      hold: C.hold,
      swell: C.swell,
      dissolve: true,
      quads: true,
      wind: this.crestWind,
      // Before the cars' own plume (11.5), which is nearer the camera as a rule.
      renderOrder: 11.4,
    });
    this.ice = new IceGlints(scene, (x, z) => field.quickHeight(x, z));
  }

  /** How clear the sun shines where the camera is (0..1, see Stage.sunShining), and that eased, for the ice crystals. */
  sunshine = 0;
  private sunOnIce = 0;
  /** How hard it snows now (0..1): falling snow settles on the cars (see SNOW_FALL). */
  snowfall = 0;
  /**
   * How hard a sandstorm blows now (0..1, see Sandstorm): its dust settles on the cars as fast as
   * `STORM_DUST` puffs of their own plume a second would (see DustCover.plume), at its worst.
   */
  sandstorm = 0;
  /** Calls `pressed` wherever a tyre or the car's body presses a track into sand (see GroundScars.onPressed). */
  onSandPressed(pressed: GroundScars['onPressed']): void {
    this.tracks.onPressed = this.marks.onPressed = pressed;
  }

  /**
   * How thick a sandstorm's dust is in the air (0..1, see Sandstorm.haze): it hides the sun, so the
   * sand the cars throw is lit as in shade, and dims and dulls it in the flat light (see STORM_SAND);
   * the tracks in the sand lose their lit and shaded halves (see GroundScars.flatten).
   */
  stormDust = 0;
  /**
   * How much of the sun's light a sandstorm's darkened sky takes away (0..1, see Stage.sunShade):
   * the sand the cars throw is lit by that much less sun, as the land is.
   */
  stormShade = 0;
  /** How thick a sandstorm's haze is (0..1, see Sandstorm.haze): the crest plumes keep within it (see CREST_PLUMES). */
  stormHaze = 0;
  /**
   * A sandstorm's wind (m/s): the dust the cars raise is carried off on it as it blows (by
   * `sandstorm`), streaming away downwind into the haze instead of hanging where it rose.
   */
  readonly stormWind = new THREE.Vector3();

  update(dt: number, cars: readonly Car[], halfHeight: number): void {
    this.time += dt;
    this.watchLens();
    const P = JUICE.sand.plume;
    this.plumeWind.set(DESERT_WIND.x, 0, DESERT_WIND.y).multiplyScalar(P.wind).lerp(this.stormWind, this.sandstorm);
    this.tracks.flatten(this.stormDust);
    this.splats.flatten(this.stormDust);
    this.marks.flatten(this.stormDust);
    for (const car of cars) {
      if (!this.inRange(car)) continue;
      this.tyreSpray(dt, car);
      this.sandPlume(dt, car);
      this.carSnow.update(dt, car, car.model.pieces, car.model.root, car.velocity, car.tyreGround.snow, this.field.biome.warmth(car.position.z), this.snowfall);
      car.model.wipers.update(dt, this.snowfall, car.position.distanceTo(this.camera.position) > JUICE.wipersSeen);
      if (this.sandstorm > 0) this.carDust.plume(car, STORM_DUST * this.sandstorm * dt);
      this.carDust.update(dt, car, car.model.pieces, car.model.root, car.velocity, this.lampsOf(car));
      this.scrape(dt, car);
      this.tear(dt, car);
      for (const touch of car.groundTouches) this.smear(dt, car, touch);
    }
    this.scars.update();
    this.tracks.update();
    this.marks.update();
    this.snowTracks.update();
    this.rubber.update();
    this.laySplats();
    this.splats.update();
    const outside = this.outsideCars(cars);
    this.snow.update(dt, halfHeight, outside);
    const clear = this.clearOfCars(cars);
    this.powder.update(dt, halfHeight, clear);
    const inSight = this.inSight(cars);
    const { keep, smoke } = JUICE.sand.plume.sight;
    this.dust.update(dt, halfHeight, (x, y, z, radius) => {
      const big = THREE.MathUtils.smoothstep(radius, JUICE.dustClear[0], JUICE.dustClear[1]);
      return (big < 1 ? big + (1 - big) * clear(x, y, z, radius) : 1) * (1 - (1 - keep) * inSight(x, y, z, radius));
    }, this.camera.position);
    const player = cars.find((c) => this.isPlayer(c));
    // (off the sand there's no thinned dust to match)
    if (player) player.thinSmoke((x, y, z, radius) => 1 - (1 - smoke) * player.tyreGround.sand * inSight(x, y, z, radius));
    // Eased: a ridge comes between the camera and the sun from one frame to the next.
    this.sunOnIce += (this.sunshine - this.sunOnIce) * (1 - Math.exp(-dt / SUN_ON_ICE_EASE));
    this.ice.update(dt, halfHeight, this.sunOnIce);
    this.clods.update(dt, halfHeight, outside);
    this.sand.update(dt, halfHeight, outside);
    this.grains.update(dt, halfHeight, outside);
    this.crestPlumes(dt);
    this.crestSand.update(dt, halfHeight);
    this.sparks.update(dt, halfHeight);
  }

  /**
   * How clear of the cars near the camera a puff at (x, y, z), `radius` m round, is (see
   * Particles.update): it fades while it overlaps a car's body (its box, see bodyBox) and shows once
   * it has drifted `JUICE.puffClear` m past touching, so no flat sprite cuts through the paint.
   */
  private clearOfCars(cars: readonly Car[]): (x: number, y: number, z: number, radius: number) => number {
    const near = cars.filter((c) => this.inRange(c));
    const toLocal = near.map((c) => new THREE.Matrix4().copy(c.model.root.matrixWorld).invert());
    const boxes = near.map((c) => this.bodyBox(c));
    return (x, y, z, radius) => {
      let clear = 1;
      for (let k = 0; k < near.length; k++) {
        _p.set(x, y, z).applyMatrix4(toLocal[k]);
        const gap = boxDistance(_p, boxes[k]) - radius * JUICE.puffCore;
        clear = Math.min(clear, THREE.MathUtils.smoothstep(gap, 0, JUICE.puffClear));
      }
      return clear;
    };
  }

  /**
   * How much of a small puff or a bit of sand at (x, y, z), `radius` m round, is outside the cars
   * near the camera (see Particles.update): none inside the body (as undamaged), less close under
   * its floor (see JUICE.puffReach), all of it above and beside the car and in its wheel arches.
   */
  private outsideCars(cars: readonly Car[]): (x: number, y: number, z: number, radius: number) => number {
    const near = cars.filter((c) => this.inRange(c)).map((c) => ({ at: c.position, bp: c.cfg.blueprint, toLocal: new THREE.Matrix4().copy(c.model.root.matrixWorld).invert() }));
    const reach = JUICE.carReach ** 2;
    return (x, y, z, radius) => {
      let shows = 1;
      for (const { at, bp, toLocal } of near) {
        if ((x - at.x) ** 2 + (y - at.y) ** 2 + (z - at.z) ** 2 > reach) continue;
        _p.set(x, y, z).applyMatrix4(toLocal);
        const top = bodyTop(bp, _p.x, _p.z);
        if (top === null || _p.y >= top) continue;
        const under = bodyFloor(bp, _p.x, _p.z) - _p.y;
        if (under <= 0) return 0;
        shows = Math.min(shows, THREE.MathUtils.smoothstep(under, 0, radius * JUICE.puffReach));
      }
      return shows;
    };
  }

  /** The car's body as a box in its own space (measured once from its model). */
  private bodyBox(car: Car): THREE.Box3 {
    let box = this.bodyBoxes.get(car);
    if (!box) {
      box = new THREE.Box3();
      const root = car.model.root;
      root.updateMatrixWorld(true);
      const toLocal = new THREE.Matrix4().copy(root.matrixWorld).invert();
      const part = new THREE.Box3();
      root.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || !o.visible) return;
        o.geometry.computeBoundingBox();
        part.copy(o.geometry.boundingBox!).applyMatrix4(_m.multiplyMatrices(toLocal, o.matrixWorld));
        box!.union(part);
      });
      this.bodyBoxes.set(car, box);
    }
    return box;
  }

  /** A car's lamps, for the dust on them (see DustyLamps): headlights at the front, taillights at the back. */
  private lampsOf(car: Car): DustyLamps {
    let lamps = this.dustyLamps.get(car);
    if (!lamps) {
      const m = car.model;
      lamps = {
        front: [m.headLight, ...m.dustyFixtures.front],
        back: [m.brakeLight, ...m.dustyFixtures.back],
        glows: m.lampGlows.map(({ glow, brake }) => ({ glow, front: !brake })),
        wheels: m.wheels.map((w) => ({ at: w.pivot.position.clone(), materials: w.dusty })),
        under: m.dustyUnder,
      };
      this.dustyLamps.set(car, lamps);
    }
    return lamps;
  }

  /** Which grains the sand spray throws (see GRAIN_LOOKS); dev: Y switches. */
  private grainLook: GrainLook = storedGrainLook();

  /** Dev: switches the sand spray's grains (see GRAIN_LOOKS), kept for the next visit; returns the one now in use. */
  toggleGrainLook(): GrainLook {
    this.grainLook = this.grainLook === 'fine' ? 'coarse' : 'fine';
    this.sand.grainDepth = GRAIN_LOOKS[this.grainLook].cloud;
    try {
      localStorage.setItem(GRAIN_STORE, this.grainLook);
    } catch {
      // Not kept: it applies until the page reloads.
    }
    return this.grainLook;
  }

  /** Dev: covers `car` in dust, or wipes it off (see DustCover.coat). */
  dustCar(car: Car, full: boolean): void {
    this.carDust.coat(car.model.pieces, full, this.lampsOf(car));
  }

  // --- CarEvents

  impact(car: Car, at: THREE.Vector3, severity: number, surface: ContactSurface): void {
    // A hit into snow packs it on round the hit.
    if (surface === 'ground' && !this.isHard(at) && this.groundAt(at).snow > 0.5) this.carSnow.hit(car, car.model.pieces, car.model.root, at, severity);
    // A hard hit shakes dust off the car, as a puff (see DUST_COVER.hit).
    const shaken = this.carDust.hit(car.model.pieces, car.model.root, at, severity, this.lampsOf(car));
    if (shaken > JUICE.dustShake.from && this.inRange(car)) this.shakeDust(car, at, shaken);
    if (this.inRange(car)) {
      const k = Math.min(1, severity / 12);
      if (surface === 'metal' || surface === 'rock' || (surface === 'ground' && this.isHard(at))) {
        this.burstSparks(at, car.velocity, JUICE.hitSparks + Math.round(JUICE.hitSparksPerSeverity * severity));
        // A boulder under snow throws its snow too, so a buried rock reads as one.
        if (surface === 'rock' && this.groundAt(at).snow > 0.5) this.burstSnow(at, car.velocity, JUICE.buriedRockSnow + Math.round(20 * k), 1.5 + 3 * k);
        else if (surface !== 'metal') this.burstDust(at, car.velocity, 6, 1.5, COLOR.rockDust);
      } else if (surface !== 'tree') {
        this.burstGround(at, car.velocity, 8 + Math.round(40 * k), 2 + 4 * k);
        if (surface === 'ground' && severity > JUICE.gougeFrom && grassy(this.groundAt(at))) this.gouges(car, at, severity);
        if (surface === 'ground' && severity > JUICE.bodyMarks.dentFrom) this.dent(car, at, severity);
      }
    }

    const J = JUICE;
    if (this.isPlayer(car)) {
      this.orbit.addTrauma(Math.min(J.maxImpactShake, severity * J.shakePerSeverity));
    } else {
      const d = at.distanceTo(this.camera.position);
      if (d < J.nearbyShakeRange) this.orbit.addTrauma((1 - d / J.nearbyShakeRange) * severity * J.shakePerSeverity * 0.5);
    }
  }

  /** A boulder tearing out of its bed: soil clods and a brown cloud (stone chips and grey dust from rock, sand from sand), more for a bigger one. */
  uproot(at: THREE.Vector3, velocity: THREE.Vector3, radius: number, ground: BedGround): void {
    const kind: Ground = ground === 'rock' ? 'stone' : ground === 'sand' ? 'sand' : 'soil';
    const count = Math.round(6 + 10 * radius);
    for (let i = 0; i < count; i++) {
      _v.copy(velocity).multiplyScalar(0.5);
      _v.x += (Math.random() - 0.5) * 3;
      _v.y += 1 + Math.random() * 2.5;
      _v.z += (Math.random() - 0.5) * 3;
      _p.set(at.x + (Math.random() - 0.5) * radius, at.y + 0.1, at.z + (Math.random() - 0.5) * radius);
      this.emitGround(kind, _p, _v, 0.3 + 0.2 * radius);
    }
  }

  glass(): void {}

  clank(): void {}

  land(car: Car, _at: THREE.Vector3, strength: number): void {
    if (this.inRange(car)) {
      for (const tyre of car.tyres) {
        if (!tyre.attached || !tyre.grounded || this.isRock(tyre.contact)) continue;
        if (this.groundAt(tyre.contact).sand > 0.5) this.splashSand(tyre.contact, car.velocity, strength);
        else this.burstGround(tyre.contact, car.velocity, Math.min(25, 6 + Math.round(strength * 1.5)), 1 + strength * 0.25);
      }
      const J = JUICE;
      const p = car.position;
      const into = Math.max(0, -car.velocity.dot(this.field.normalUnder(p, _n)));
      if (into > J.landingTearFrom && grassy(car.tyreGround)) {
        const along = Math.hypot(car.velocity.x, car.velocity.z);
        const length = THREE.MathUtils.lerp(J.landingTear[0], J.landingTear[1], Math.min(1, along / J.landingTearSpeed));
        for (const tyre of car.tyres) {
          if (tyre.attached && tyre.grounded && this.tearable(tyre.contact)) this.landingTears.set(tyre, { from: tyre.contact.clone(), length });
        }
      }
    }
    if (!this.isPlayer(car)) return;
    const J = JUICE;
    this.landingSpray(car);
    if (strength > J.landingShakeFrom) this.orbit.addTrauma(Math.min(J.maxLandingShake, (strength - J.landingShakeFrom) * J.shakePerLanding));
    this.orbit.kick(strength * J.kickPerLanding);
  }

  /** A hard landing's spray thrown at the camera (see JUICE.landingLens). */
  private landingSpray(car: Car): void {
    const L = JUICE.landingLens;
    const p = car.position;
    const into = Math.max(0, -car.velocity.dot(this.field.normalUnder(p, _n)));
    const cam = this.camera;
    const far = cam.position.distanceTo(p);
    if (!this.lens?.visible || into < L.from || far > L.near) return;
    const g = car.tyreGround;
    const snow = g.snow > 0.5;
    if (!snow && g.grass <= 0.5) return;
    const tyres = car.tyres.filter((t) => t.attached && t.grounded);
    if (tyres.length === 0) return;
    const count = Math.round(THREE.MathUtils.lerp(L.bits[0], L.bits[1], Math.min(1, (into - L.from) / (L.full - L.from))));
    // How it goes on along the ground (not down into it, as it is landing), and back from that.
    _aimGoing.copy(car.velocity).addScaledVector(_n, into);
    _aimBack.set(-_aimGoing.x, 0, -_aimGoing.z);
    if (_aimBack.lengthSq() < 1e-4) return;
    _aimBack.normalize();
    _aimSide.set(_aimBack.z, 0, -_aimBack.x);
    const behind = Math.hypot(cam.position.x - p.x, cam.position.z - p.z);
    // The car's origin above the ground, for where the camera settles above it (see settledAbove).
    const carAbove = p.y - this.field.heightUnder(p);
    for (let i = 0; i < count; i++) {
      const tyre = tyres[i % tyres.length];
      _p.copy(tyre.contact);
      _p.y += 0.15;
      const t = far / L.fly + Math.random() * L.spread;
      // As far back as the camera is from where the car will be by then, a little further: so it's
      // still flying as it gets there, even if the camera slows.
      _aimAt
        .copy(p)
        .addScaledVector(_aimGoing, t)
        .addScaledVector(_aimBack, behind + L.past)
        .addScaledVector(_aimSide, (Math.random() * 2 - 1) * L.side);
      _aimAt.y = this.field.height(_aimAt.x, _aimAt.z) + carAbove + this.orbit.settledAbove + (Math.random() * 2 - 1) * L.rise;
      if (snow) {
        const J = JUICE;
        launchToward(_v, _p, _aimAt, t, J.snowAir);
        this.powder.emit({ position: _p, velocity: _v, size: 0.3 * J.snowCloud, grow: J.snowGrow, life: t + J.snowHang, color: COLOR.snow, alpha: 0.7, tag: THROWN });
        this.ice.emit(_p, _v);
      } else {
        launchToward(_v, _p, _aimAt, t, CLOD_AIR);
        const turf = Math.random() < 0.45;
        const colour = turf ? this.field.groundColour(_p.x, _p.z, _turfTint) : COLOR.soil;
        this.clods.emit({ position: _p, velocity: _v, size: 0.07 + Math.random() * 0.07, grow: 0, life: t + 0.5, color: colour, alpha: 1, tag: THROWN });
      }
    }
  }

  // --- Continuous emitters

  private tyreSpray(dt: number, car: Car): void {
    const speed = Math.abs(car.forwardSpeed);
    const boost = car.lastInput.handbrake ? 1.5 : 1;
    _fwd.set(0, 0, -1).applyQuaternion(car.model.root.quaternion);
    for (const tyre of car.tyres) {
      if (!tyre.attached || !tyre.grounded) continue;
      this.treadFling(dt, car, tyre);
      const slip = Math.hypot(tyre.slip, tyre.spin);
      const rate = (THREE.MathUtils.clamp(slip - JUICE.sprayFromSlip, 0, JUICE.sprayMostSlip) * JUICE.sprayPerSlip + Math.max(0, speed - JUICE.sprayFromSpeed) * JUICE.sprayPerSpeed) * boost;
      const n = this.take(tyre, rate * dt);
      if (n === 0 || this.isRock(tyre.contact)) continue;
      const ground = this.groundAt(tyre.contact);
      if (ground.snow > 0) this.carSnow.spray(car, car.model.root, tyre.contact, n * ground.snow);
      if (ground.sand > 0.5) {
        this.sandSpray(car, tyre, n);
        continue;
      }
      _p.copy(tyre.contact).setY(tyre.contact.y + 0.1);
      for (let i = 0; i < n; i++) {
        _v.copy(car.velocity).multiplyScalar(0.35).addScaledVector(_fwd, -tyre.spin * JUICE.spinThrow);
        _v.x += (Math.random() - 0.5) * 3;
        _v.y += 1 + Math.random() * (1 + slip * 0.3);
        _v.z += (Math.random() - 0.5) * 3;
        this.emitGround(pickGround(), _p, _v, 0.25);
      }
    }
  }

  /** What a tyre's tread flings off up and back as it rolls on soft ground (see JUICE.tread). */
  private treadFling(dt: number, car: Car, tyre: TyreState): void {
    const T = JUICE.tread;
    // Sand has its own rooster tail (see sandSpray); rock gives nothing up.
    if (tyre.locked || this.isRock(tyre.contact) || this.groundAt(tyre.contact).sand > 0.5) return;
    const tread = car.forwardSpeed + tyre.spin;
    let key = this.treadKeys.get(tyre);
    if (!key) this.treadKeys.set(tyre, (key = {}));
    const n = this.take(key, Math.min(T.most, Math.max(0, Math.abs(tread) - T.from) * T.rate) * dt);
    const way = Math.sign(tread);
    for (let i = 0; i < n; i++) {
      // Off the tread `angle` round from the ground behind it: back along the car and up, carried on with the car.
      const a = THREE.MathUtils.degToRad(between(T.angle));
      const fling = Math.abs(tread) * T.keep;
      _v.copy(car.velocity).addScaledVector(_fwd, -way * fling * Math.cos(a));
      _v.y += fling * Math.sin(a);
      _v.x += (Math.random() - 0.5) * 1.5;
      _v.z += (Math.random() - 0.5) * 1.5;
      _p.copy(tyre.contact).addScaledVector(_fwd, -way * 0.3).setY(tyre.contact.y + 0.25);
      this.emitGround(pickGround(), _p, _v, 0.2);
    }
  }

  /**
   * The body grinding along rock or another car throws sparks from each contact (see grind); a
   * body dragging through snow, grass or gravel throws a plume of it.
   */
  private scrape(dt: number, car: Car): void {
    const grinds = car.grinds;
    for (let i = 0; i < grinds.length; i++) {
      if (grinds[i].surface !== 'tree') this.grind(dt, grinds[i], this.grindKeys[i]);
    }
    const speed = car.velocity.length();
    if (!car.scraping || speed < 3) return;
    const at = car.scrapePoint;
    if (car.scrapeSurface !== 'ground' || this.isHard(at)) return;
    const n = this.take(car, speed * 2 * dt);
    if (n > 0) this.burstGround(at, car.velocity, n, 1.5);
  }

  /**
   * Tyres sliding hard on grass, or skidding locked by the handbrake, tear it up behind them,
   * patchily at first and all the way at full slide.
   */
  private tear(dt: number, car: Car): void {
    const J = JUICE;
    const onGrass = grassy(car.tyreGround);
    const hold = Math.min(1, dt / J.tearHold);
    // How fast the car drifts sideways (m/s).
    _fwd.set(0, 0, -1).applyQuaternion(car.model.root.quaternion);
    const drift = Math.sqrt(Math.max(0, car.velocity.lengthSq() - car.velocity.dot(_fwd) ** 2));
    for (const tyre of car.tyres) {
      let held = this.heldSlip.get(tyre);
      if (!held) this.heldSlip.set(tyre, (held = { slip: 0, angle: 0, skid: 0 }));
      const rolling = tyre.attached && tyre.grounded;
      const angle = rolling ? THREE.MathUtils.radToDeg(Math.atan2(tyre.slip, Math.abs(car.forwardSpeed))) : 0;
      held.slip += ((rolling ? tyre.slip : 0) - held.slip) * hold;
      held.angle += (angle - held.angle) * hold;
      const skid = !rolling ? 0 : tyre.locked ? Math.hypot(car.forwardSpeed, tyre.slip) : Math.abs(tyre.spin);
      held.skid += (skid - held.skid) * hold;
      // Rubber on rock, as dark as it skids, spins or slides.
      const R = J.rubber;
      const rubber =
        rolling && this.isHard(tyre.contact)
          ? Math.max(
              THREE.MathUtils.smoothstep(held.skid, R.skid[0], R.skid[1]),
              Math.min(THREE.MathUtils.smoothstep(held.slip, R.slip[0], R.slip[1]), THREE.MathUtils.smoothstep(held.angle, R.angle[0], R.angle[1])),
            )
          : 0;
      this.rubber.streak(tyre, tyre.contact, car.velocity, R.width, rubber > R.from, rubber);
      if (onGrass && rolling) {
        const sliding = Math.min(
          THREE.MathUtils.smoothstep(held.slip, J.tearSlip[0], J.tearSlip[1]),
          THREE.MathUtils.smoothstep(held.angle, J.tearAngle[0], J.tearAngle[1]),
        );
        let torn = Math.max(sliding, THREE.MathUtils.smoothstep(held.skid, J.lockedTear[0], J.lockedTear[1]));
        // Tearing its landing rut, until it has rolled its length on from where it struck.
        const landed = this.landingTears.get(tyre);
        if (landed && landed.from.distanceTo(tyre.contact) < landed.length) torn = 1;
        else if (landed) this.landingTears.delete(tyre);
        // A patchy tear: streaks start and break off at random, holding longer the harder it slides;
        // never onto rock or snow under this very tyre.
        const tearing = torn > 0 && this.tearable(tyre.contact) && (torn >= 1 || (this.scars.streaking(tyre) ? Math.random() > (1 - torn) * 4 * dt : Math.random() < torn * 6 * dt));
        if (this.scars.streak(tyre, tyre.contact, car.velocity, J.tyreScar, tearing) && Math.random() < J.sodPerRut * torn) {
          this.groundBits.sods(tyre.contact, car.velocity, 1, 0.16 + 0.1 * Math.random());
        }
      } else {
        this.scars.streak(tyre, tyre.contact, car.velocity, J.tyreScar, false);
        // Bounced off again before it tore its landing rut: none.
        this.landingTears.delete(tyre);
      }
      // A rolling tyre presses a track into sand; the rear ones only off the front ones' (see trackDrift).
      let own = tyre.front;
      if (!own) {
        let since = this.trackCalm.get(tyre) ?? Infinity;
        if (drift > J.trackDrift[1]) since = 0;
        else if (drift < J.trackDrift[0] || since > 0) since += dt;
        this.trackCalm.set(tyre, since);
        own = since < J.trackHold;
      }
      const inSand = rolling && own && !this.isRock(tyre.contact) && this.groundAt(tyre.contact).sand > 0.5;
      const was = this.trackLoad.get(tyre) ?? 1;
      const load = rolling ? (tyre.load >= was ? tyre.load : was + (tyre.load - was) * Math.min(1, dt / J.trackRelease)) : 0;
      this.trackLoad.set(tyre, load);
      const pressed = THREE.MathUtils.clamp(load, J.trackLoad[0], J.trackLoad[1]);
      this.tracks.streak(tyre, tyre.contact, car.velocity, J.sandTrack, inSand, (J.trackFirm + (1 - J.trackFirm) * car.sandSoft) * pressed);
      // And a rut into snow, as deep as the tyre sinks in there (see JUICE.snowRut).
      const inSnow = rolling && own && !this.isRock(tyre.contact) && this.groundAt(tyre.contact).snow > 0.5;
      const pack = inSnow ? this.field.snowPack(tyre.contact.x, tyre.contact.z) : null;
      // Sliding sideways or skidding locked, the tyre smears its print away.
      const smear = Math.max(
        THREE.MathUtils.smoothstep(held.angle, J.snowRut.smearAngle[0], J.snowRut.smearAngle[1]),
        THREE.MathUtils.smoothstep(held.skid, J.snowRut.smearSkid[0], J.snowRut.smearSkid[1]),
      );
      const rut = pack && pack.ice < J.snowRut.iceFrom ? this.tyreRut(car, pack, pressed, smear) : null;
      this.snowTracks.streak(tyre, tyre.contact, car.velocity, J.snowTrack, rut !== null, 1, rut ?? undefined);
    }
  }

  /**
   * A hit on grass presses the body into it: a small gouge where each corner or edge touched
   * (see Car.hitPoints), stretched along the car's way, throwing out turf.
   */
  private gouges(car: Car, at: THREE.Vector3, severity: number): void {
    const J = JUICE;
    const radius = Math.min(J.maxGouge, J.gouge + J.gougePerSeverity * severity);
    const last = this.lastGouge.get(car);
    if (last && this.time - last.time < J.gougeGap && last.at.distanceTo(at) < last.radius) return;
    this.lastGouge.set(car, { at: at.clone(), radius, time: this.time });
    const velocity = car.velocity;
    const speed = Math.hypot(velocity.x, velocity.z);
    const stretch = 1 + J.gougeStretch * Math.min(1, speed / J.stretchSpeed);
    const points = car.hitPoints;
    const marked: THREE.Vector3[] = [];
    for (const point of points.length > 0 ? points : [at]) {
      // Points closer than a gouge's width make one gouge.
      if (marked.some((m) => m.distanceTo(point) < radius * 1.5)) continue;
      marked.push(point);
      this.hole(point, velocity, radius * (0.8 + 0.4 * Math.random()), stretch * (0.8 + 0.4 * Math.random()));
    }
    this.groundBits.burst(at, velocity, radius, 'grass');
  }

  /**
   * A body box dragging through sand smears it (see JUICE.bodyMarks): carried on from frame to
   * frame while it touches, ended where it lifts off or leaves the sand.
   */
  private smear(dt: number, car: Car, touch: GroundTouch): void {
    const B = JUICE.bodyMarks;
    const v = car.velocity;
    let mid: THREE.Vector3 | null = null;
    let width = 0;
    if (touch.count > 0 && Math.hypot(v.x, v.z) > 0.5) {
      mid = _smearAt.set(0, 0, 0);
      for (let i = 0; i < touch.count; i++) mid.add(touch.points[i]);
      mid.divideScalar(touch.count);
      // Its reach across the slide (horizontal): how wide a band it sweeps.
      const sx = -v.z;
      const sz = v.x;
      const s = Math.hypot(sx, sz);
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < touch.count; i++) {
        const across = (touch.points[i].x * sx + touch.points[i].z * sz) / s;
        lo = Math.min(lo, across);
        hi = Math.max(hi, across);
      }
      width = THREE.MathUtils.clamp(hi - lo + B.pad, B.width[0], B.width[1]);
      if (this.isRock(mid)) mid = null;
    }
    // In sand a smear, in snow a rut ploughed through it (none on ice).
    const ground = mid ? this.groundAt(mid) : null;
    const sandy = ground !== null && ground.sand > 0.5;
    const pack = ground !== null && !sandy && ground.snow > 0.5 ? this.field.snowPack(mid!.x, mid!.z) : null;
    const snowy = pack !== null && pack.ice < JUICE.snowRut.iceFrom;
    if (!sandy) this.marks.streak(touch.key, _smearAt, v, 0, false);
    if (!snowy) this.snowTracks.streak(touch.key, _smearAt, v, 0, false);
    if (!sandy && !snowy) {
      this.smears.delete(touch.key);
      return;
    }
    mid = mid!;
    let eased = this.smears.get(touch.key);
    if (!eased) this.smears.set(touch.key, (eased = { at: mid.clone(), width }));
    const k = Math.min(1, dt / B.ease);
    eased.at.lerp(mid, k);
    eased.width += (width - eased.width) * k;
    if (snowy) {
      this.snowTracks.streak(touch.key, eased.at, v, eased.width, true, 1, this.bodyRut(pack!));
      return;
    }
    const soft = this.field.sandSoftness(eased.at.x, eased.at.z);
    this.marks.streak(touch.key, eased.at, v, eased.width, true, (JUICE.trackFirm + (1 - JUICE.trackFirm) * soft) * B.depth);
  }

  /**
   * A tyre's rut into this snow (see JUICE.snowRut): as deep as it sinks in, pressed by its load,
   * its print smeared away by `smear` (0 rolling .. 1 sliding). Shared result.
   */
  private tyreRut(car: Car, pack: Readonly<SnowPack>, pressed: number, smear: number): SnowRut {
    const R = JUICE.snowRut;
    const W = car.cfg.tire.snow;
    const sinks = Math.min(W.sink, pack.depth * W.pack) * pack.softness;
    _rut.depth = Math.max(R.print, Math.min(W.sink * R.deepest, sinks * pressed));
    _rut.tread = 0;
    _rut.ragged = 0;
    for (const k of SNOW_KINDS) {
      _rut.tread += pack[k] * R.tread[k];
      _rut.ragged += pack[k] * R.ragged[k];
    }
    _rut.tread *= 1 - smear;
    _rut.wet = pack.slush;
    return _rut;
  }

  /** The rut the body ploughs through this snow (see JUICE.snowRut): no tread, a little crumbly. Shared result. */
  private bodyRut(pack: Readonly<SnowPack>): SnowRut {
    const R = JUICE.snowRut;
    _rut.depth = Math.max(R.print, Math.min(R.bodyMax, pack.depth * R.bodyDepth * pack.softness));
    _rut.tread = 0;
    _rut.ragged = R.ragged.powder;
    _rut.wet = pack.slush;
    return _rut;
  }

  /**
   * A hit on sand presses a dent where the body touched (see Car.hitPoints): one hollow over all
   * of it, as long and wide as the points spread (plus a pad), lying along the farthest two.
   */
  private dent(car: Car, at: THREE.Vector3, severity: number): void {
    const B = JUICE.bodyMarks;
    if (this.isRock(at)) return;
    const ground = this.groundAt(at);
    const pack = ground.sand <= 0.5 && ground.snow > 0.5 ? this.field.snowPack(at.x, at.z) : null;
    // Sand takes a dent, and snow that isn't ice.
    const ring = ground.sand > 0.5 ? this.marks : pack && pack.ice < JUICE.snowRut.iceFrom ? this.snowTracks : null;
    if (!ring) return;
    const points = car.hitPoints.length > 0 ? car.hitPoints : [at];
    const mid = _smearAt.set(0, 0, 0);
    for (const p of points) mid.add(p);
    mid.divideScalar(points.length);
    // Its long way: between the two points farthest apart (horizontally).
    let reach = 0;
    _dentAlong.set(car.velocity.x, 0, car.velocity.z);
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const dx = points[j].x - points[i].x;
        const dz = points[j].z - points[i].z;
        const d = Math.hypot(dx, dz);
        if (d > reach) {
          reach = d;
          _dentAlong.set(dx, 0, dz);
        }
      }
    }
    if (_dentAlong.lengthSq() < 1e-6) _dentAlong.set(1, 0, 0);
    _dentAlong.normalize();
    let across = 0;
    for (const p of points) across = Math.max(across, Math.abs((p.x - mid.x) * -_dentAlong.z + (p.z - mid.z) * _dentAlong.x));
    const deep = Math.min(1, (severity - B.dentFrom) * B.dentDepth + 0.3);
    const soft = pack ? pack.softness : this.field.sandSoftness(mid.x, mid.z);
    const shape = { ...B.shape, slope: B.shape.slope * deep * (JUICE.trackFirm + (1 - JUICE.trackFirm) * soft), shade: 1 - (1 - B.shape.shade) * deep, tint: pack ? JUICE.snowRut.dentTint : undefined };
    ring.splat(mid, _dentAlong, Math.max(B.dent, reach + B.pad), Math.max(B.dent, 2 * across + B.pad), shape);
  }

  /** Whether the ground at `at` is grass the car can tear up: not snow, stone or rock face, nor within `reach` m (how far the tear goes) of a road. */
  private tearable(at: THREE.Vector3, reach = JUICE.tyreScar): boolean {
    return this.field.softShare(at.x, at.z) > JUICE.tearableFrom && !this.field.roads.touches(at.x, at.z, reach);
  }

  /** A gouge, and the sod torn out of it thrown on: about as big as the hole it leaves. Only in grass, clear of the roads. */
  private hole(at: THREE.Vector3, velocity: THREE.Vector3, radius: number, stretch: number): void {
    if (!this.tearable(at, gougeReach(radius, stretch))) return;
    this.scars.gouge(at, velocity, radius, stretch);
    this.groundBits.sods(at, velocity, 1, Math.sqrt((Math.PI * radius * radius * stretch) / SOD_AREA), false);
  }

  /** Sparks streaming off one grinding contact, along the slide, with fractions carried per `key`. */
  private grind(dt: number, grind: Grind, key: object): void {
    const J = JUICE;
    const speed = grind.slide.length();
    if (speed < J.sparkFrom) return;
    const n = this.take(key, (speed - J.sparkFrom) * J.sparksPerSlide * dt);
    if (n === 0) return;
    // The surface they fly off, facing out of it: on the ground its own (a box edge landing on it
    // reports a slanted contact normal, which would send the sparks steeply up); on anything else
    // the contact's (which points out of the car, into it).
    if (grind.surface === 'ground') this.field.normalUnder(grind.at, _out);
    else _out.copy(grind.normal).negate();
    // Along it: the slide laid onto the surface.
    _slide.copy(grind.slide).addScaledVector(_out, -grind.slide.dot(_out));
    _across.crossVectors(_out, _slide).normalize();
    for (let i = 0; i < n; i++) {
      _v.copy(_slide).multiplyScalar(J.sparkCarry[0] + (J.sparkCarry[1] - J.sparkCarry[0]) * Math.random());
      _v.addScaledVector(_across, (Math.random() - 0.5) * 2 * J.sparkSpread);
      _v.addScaledVector(_out, Math.random() * J.sparkLift);
      // Spread along the last step's slide, so a stream doesn't come out of one point, and start
      // just off the surface.
      _p.copy(grind.at).addScaledVector(_slide, -Math.random() * 0.02).addScaledVector(_out, 0.03);
      this.sparks.emit({ position: _p, velocity: _v, life: 0.25 + Math.random() * 0.45 });
    }
    // Scraping a boulder under snow scrapes its snow off as well.
    if (grind.surface === 'rock' && this.groundAt(grind.at).snow > 0.5) this.burstSnow(grind.at, grind.slide, Math.ceil(n * J.buriedRockScrape), 1);
  }

  /** A puff of snow (powder and glitter, see emitGround) thrown from `at`. */
  private burstSnow(at: THREE.Vector3, carry: THREE.Vector3, count: number, spread: number): void {
    for (let i = 0; i < count; i++) {
      _v.copy(carry).multiplyScalar(0.3);
      _v.x += (Math.random() - 0.5) * 2 * spread;
      _v.y += Math.random() * spread;
      _v.z += (Math.random() - 0.5) * 2 * spread;
      this.emitGround('snow', at, _v, 0.3);
    }
  }

  // --- Bursts

  /** A puff of whatever the ground at `at` is made of (see emitGround). */
  /**
   * A tyre in sand throws `n` × JUICE.sand.rate particles (fewer from an undriven wheel): a rooster
   * tail back and up, and while the car slides, a wall of sand the way it slides.
   */
  private sandSpray(car: Car, tyre: Car['tyres'][number], n: number): void {
    const S = JUICE.sand;
    const firm = S.firmSpray + (1 - S.firmSpray) * car.sandSoft;
    const count = this.take(_sandKey(tyre), n * S.rate * firm * (tyre.driven ? 1 : S.undriven));
    if (count === 0) return;
    this.carDust.spray(car, car.model.root, tyre.contact, count);
    _fwd.set(0, 0, -1).applyQuaternion(car.model.root.quaternion);
    _fwd.y = 0;
    _fwd.normalize();
    // The car's sideways drift, the way a slide ploughs the sand.
    _side.copy(car.velocity).addScaledVector(_fwd, -car.velocity.dot(_fwd));
    _side.y = 0;
    const drift = _side.length();
    if (drift > 0) _side.divideScalar(drift);
    const speed = Math.abs(car.forwardSpeed);
    _p.copy(tyre.contact).setY(tyre.contact.y + 0.15);
    this.sandTint(tyre.contact);
    for (let i = 0; i < count; i++) {
      _v.copy(car.velocity).addScaledVector(_fwd, -speed * between(S.back) * Math.sign(car.forwardSpeed || 1));
      const wall = drift > S.wallFrom && Math.random() < 0.5;
      // Some of it only pushed aside, dropping just beside the tyre (see settle.gentle); some flung
      // further, settling sparser and smaller (see settle.fling).
      const gentle = wall && Math.random() < S.settle.gentle;
      const flung = wall && !gentle && Math.random() < S.settle.fling ? between(S.settle.flingBy) : 1;
      if (wall) _v.addScaledVector(_side, drift * (gentle ? between(S.settle.gentleWall) : between(S.wall) * flung));
      _v.x += (Math.random() - 0.5) * 2 * S.spread;
      _v.z += (Math.random() - 0.5) * 2 * S.spread;
      _v.y += between(gentle ? S.settle.gentleUp : S.up);
      this.emitSand(_p, _v, 1);
      if (wall && Math.random() < S.settle.chance / flung) this.settleSand(_p, _v, 1 / flung);
    }
  }

  /**
   * How far a puff at (x, y, z), `radius` m round, is in the way of seeing the player's car (0..1:
   * squarely between it and the camera), to thin it by (see JUICE.sand.plume.sight). On firm sand
   * only, as firm as the plume reckons it.
   */
  private inSight(cars: readonly Car[]): (x: number, y: number, z: number, radius: number) => number {
    const player = cars.find((c) => this.isPlayer(c));
    if (!player) return () => 0;
    const P = JUICE.sand.plume;
    const S = P.sight;
    const firm = 1 - THREE.MathUtils.smoothstep(player.sandSoft, P.soft[0], P.soft[1]);
    if (firm <= 0) return () => 0;
    const from = this.camera.position;
    const ax = from.x;
    const ay = from.y;
    const az = from.z;
    // To the middle of the car, a little above its root.
    const dx = player.position.x - ax;
    const dy = player.position.y + 0.6 - ay;
    const dz = player.position.z - az;
    const far = dx * dx + dy * dy + dz * dz;
    if (far < 1e-6) return () => 0;
    const length = Math.sqrt(far);
    return (x, y, z, radius) => {
      const along = (x - ax) * dx + (y - ay) * dy + (z - az) * dz;
      // Beside the camera's back or past the car: not in the way.
      if (along <= 0 || along >= far) return 0;
      const t = along / far;
      const off = Math.hypot(x - (ax + dx * t), y - (ay + dy * t), z - (az + dz * t)) - radius * 2 * S.reach;
      // Eased in from either end, over more metres the bigger it is, so a big puff doesn't thin all
      // at once as its middle passes the car or the camera.
      const ease = Math.min(Math.max(1, radius * 0.5), length / 2);
      const inWay = THREE.MathUtils.smoothstep(t * length, 0, ease) * THREE.MathUtils.smoothstep((1 - t) * length, 0, ease);
      return firm * inWay * (1 - THREE.MathUtils.smoothstep(off, 0, S.corridor));
    };
  }

  /** Follows thrown sand from `from` at `velocity` to where it lands, and leaves a splat there, `scale` × the usual size (see JUICE.sand.settle). */
  private settleSand(from: THREE.Vector3, velocity: THREE.Vector3, scale = 1): void {
    const D = JUICE.sand.settle;
    const step = 0.04;
    _land.copy(from);
    _flight.copy(velocity);
    let flying = 0;
    for (let i = 0; i < 100; i++) {
      _flight.y -= GRAVITY * D.gravity * step;
      _flight.multiplyScalar(Math.max(0, 1 - D.drag * step));
      _land.addScaledVector(_flight, step);
      flying += step;
      if (_land.y <= this.field.quickHeight(_land.x, _land.z)) break;
    }
    if (this.isRock(_land) || this.groundAt(_land).sand <= 0.5) return;
    // Laid when the sand gets there, not when it's thrown.
    const due = this.time + flying;
    // Stretched out away from where it was thrown (from the tyre to where it lands), as it skids on.
    const along = new THREE.Vector3(_land.x - from.x, 0, _land.z - from.z);
    // Heaviest close to the tyre: further out, fewer and smaller (see `falloff`).
    const out = along.length();
    const near = 1 / (1 + Math.max(0, out - D.falloffFrom) / D.falloff);
    if (Math.random() > near ** D.thinning) return;
    if (along.lengthSq() < 1e-4) along.set(_flight.x, 0, _flight.z);
    const going = Math.hypot(_flight.x, _flight.z);
    // Close to the tyre, now and then a clump instead of a streak: shorter and wider.
    const clump = out < D.clumpWithin && Math.random() < D.clump;
    const length = between(D.length) * (clump ? D.clumpLength : 1 + D.skid * going) * scale * near;
    this.landing.push({ at: _land.clone(), along, length, width: length * between(clump ? D.clumpWidth : D.width), due });
    if (Math.random() >= D.bitChance) return;
    const bits = Math.round(between(D.bits));
    for (let i = 0; i < bits; i++) {
      const size = length * between(D.bitSize);
      const at = new THREE.Vector3(_land.x + (Math.random() - 0.5) * 2 * D.scatter, 0, _land.z + (Math.random() - 0.5) * 2 * D.scatter);
      this.landing.push({ at, along, length: size, width: size * between(D.width), due });
    }
  }

  /** Lays the splats whose sand has landed by now (see settleSand). */
  private laySplats(): void {
    if (this.landing.length === 0) return;
    const shape = JUICE.sand.settle.shape;
    this.landing = this.landing.filter((s) => {
      if (s.due > this.time) return true;
      this.splats.splat(s.at, s.along, s.length, s.width, shape);
      return false;
    });
  }

  /** The dust plume a car raises on firm sand, from between its rear wheels (see JUICE.sand.plume). */
  private sandPlume(dt: number, car: Car): void {
    const P = JUICE.sand.plume;
    const speed = Math.abs(car.forwardSpeed);
    const pace = THREE.MathUtils.smoothstep(speed, P.from[0], P.from[1]);
    if (pace <= 0 || car.tyreGround.sand <= 0) return;
    // 1 on firm sand .. 0 on loose (see P.soft).
    const firm = 1 - THREE.MathUtils.smoothstep(car.sandSoft, P.soft[0], P.soft[1]);
    const rate = P.loose + (1 - P.loose) * firm;
    const alpha = P.alpha * (P.looseAlpha + (1 - P.looseAlpha) * firm) * (P.slowAlpha + (1 - P.slowAlpha) * pace);
    const scale = P.slowSize + (1 - P.slowSize) * pace;
    const n = this.take(_plumeKey(car), P.perMetre * speed * dt * pace * rate);
    if (n === 0) return;
    this.carDust.plume(car, n);
    const rear = car.tyres.filter((t) => !t.front && t.attached && t.grounded && !this.isRock(t.contact) && this.groundAt(t.contact).sand > 0.5);
    if (rear.length === 0) return;
    for (let i = 0; i < n; i++) {
      // Anywhere across the rear: between the two rear wheels when both are down.
      const from = rear[i % rear.length].contact;
      const to = rear[(i + 1) % rear.length].contact;
      _p.lerpVectors(from, to, Math.random());
      this.sandTint(_p);
      _plumeTint.copy(_sandDust).multiplyScalar(between(P.shade));
      _p.y += P.lift;
      _v.copy(car.velocity).multiplyScalar(P.carry);
      _v.x += (Math.random() - 0.5) * 2 * P.spread;
      _v.z += (Math.random() - 0.5) * 2 * P.spread;
      _v.y += between(P.up);
      this.dust.emit({ position: _p, velocity: _v, size: between(P.size) * scale, grow: between(P.grow) * scale, life: between(P.life), color: _plumeTint, alpha });
    }
  }

  /** A landing in sand: a splash thrown out round the tyre, more and further the harder it landed. */
  private splashSand(at: THREE.Vector3, carry: THREE.Vector3, strength: number): void {
    const S = JUICE.sand.splash;
    const count = Math.min(S.max, S.count + Math.round(S.perSpeed * strength));
    this.sandTint(at);
    _splashAt.copy(at);
    _splashAt.y += S.lift;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const out = strength * between(S.out);
      _v.copy(carry).multiplyScalar(0.3);
      _v.x += Math.cos(a) * out;
      _v.z += Math.sin(a) * out;
      _v.y += 1 + strength * between(S.up);
      this.emitSand(_splashAt, _v, 1.2);
    }
  }

  /** Sand blowing off the dunes' crests round the camera in a sandstorm's wind (see CREST_PLUMES). */
  private crestPlumes(dt: number): void {
    const C = CREST_PLUMES;
    const strength = THREE.MathUtils.smoothstep(this.sandstorm, C.from[0], C.from[1]);
    this.crestWind.copy(this.stormWind).multiplyScalar(this.sandstorm * C.speedUp);
    if (strength <= 0) return;
    const room = 1 - THREE.MathUtils.smoothstep(this.crestSand.screensCovered(this.camera), C.budget[0], C.budget[1]);
    const n = this.take(CREST_KEY, C.rate * strength * room * dt);
    const eye = this.camera.position;
    const dunes = this.field.dunes;
    for (let i = 0; i < n; i++) {
      // A random spot round the camera, evenly over the ring's area, within the haze.
      const near = THREE.MathUtils.lerp(C.reach[0], C.hazed[0], this.stormHaze);
      const far = THREE.MathUtils.lerp(C.reach[1], C.hazed[1], this.stormHaze);
      const r = Math.sqrt(near ** 2 + Math.random() * (far ** 2 - near ** 2));
      const a = Math.random() * 2 * Math.PI;
      const tall = dunes.crestNear(eye.x + r * Math.cos(a), eye.z + r * Math.sin(a), _crest);
      const k = THREE.MathUtils.smoothstep(tall, C.tall[0], C.tall[1]);
      // (the nearest crest may lie up to half a dune's spacing on from the spot)
      if (k <= 0 || Math.hypot(_crest.x - eye.x, _crest.z - eye.z) > far) continue;
      _p.set(_crest.x, this.field.quickHeight(_crest.x, _crest.z) + C.lift, _crest.z);
      this.sandTint(_p);
      _plumeTint.copy(_sandDust).multiplyScalar(between(C.shade));
      _v.copy(this.crestWind).multiplyScalar(C.carry);
      _v.y += between(C.up);
      this.crestSand.emit({ position: _p, velocity: _v, size: between(C.size), grow: between(C.grow), life: between(C.life), color: _plumeTint, alpha: C.alpha * k });
    }
  }

  /**
   * The sand's dust at `at`, coloured as the cars' plume is (see sandTint), but standing in the sun
   * (up in the air, the ground's slope and shadows don't reach it).
   */
  dustAt(at: THREE.Vector3, out: THREE.Color): THREE.Color {
    this.sandTint(at, true);
    return out.copy(_sandDust);
  }

  /** Sets the thrown sand's colours (see JUICE.sand.light) from the ground at `at`. */
  private sandTint(at: THREE.Vector3, inSun = false): void {
    const S = JUICE.sand;
    const f = this.field;
    // The normal over a mesh cell, as the ground's faces are lit (sunAt sets it). In the sun: as on
    // level ground, unshaded (dust up in the air), dimmed only by a sandstorm.
    let sun = this.sunAt(at);
    if (inSun) sun = (1 - this.stormDust) * (1 - this.stormShade);
    if (!roadColour(f, at.x, at.z, _sandTint)) f.biome.colour(at.x, at.z, _n, f.environment.at(at.x, at.z, _env), _sandTint);
    // How it's lit, brightened, paled and warmed follows the desert's look (see DESERT_LOOKS' plume).
    const P = activeDesertLook().plume;
    this.lightAt(sun);
    _sandTint.multiplyScalar(P.light).lerp(WHITE, P.pale).lerp(S.ochre, P.warm * Math.min(1, sun)).multiply(_light);
    // Duller in shade: toward its own grey.
    const grey = 0.2126 * _sandTint.r + 0.7152 * _sandTint.g + 0.0722 * _sandTint.b;
    _sandTint.lerp(_shadeLight.setRGB(grey, grey, grey), P.shadeGrey * Math.max(0, 1 - sun));
    // In a sandstorm's flat, dim light.
    this.inStorm(_sandTint);
    _sandGrain.copy(_sandTint).multiplyScalar(S.grainShade);
    _sandDust.copy(_sandTint).multiplyScalar(S.dustShade);
  }

  /** How much sun falls at `at` against plain level ground (0 in shadow or under a sandstorm's dust or cloud); sets _n to the ground's normal there. */
  private sunAt(at: THREE.Vector3): number {
    this.field.normal(at.x, at.z, _n, 1);
    return (this.sunHidden(at) ? 0 : Math.max(0, _n.dot(SUN_DIR)) / SUN_DIR.y) * (1 - this.stormDust) * (1 - this.stormShade);
  }

  /** Sets _light to the light per channel on unlit particles with `sun` of the sun (see DESERT_LOOKS' plume shade). */
  private lightAt(sun: number): void {
    const [sr, sg, sb] = activeDesertLook().plume.shade;
    _light.setRGB(sr + (1 - sr) * sun, sg + (1 - sg) * sun, sb + (1 - sb) * sun);
  }

  /** `colour` (a surface's own, as dust) as particles at `at` show it: lit as the ground is there, dimmed in a sandstorm. */
  private lit(at: THREE.Vector3, colour: THREE.Color, out: THREE.Color): THREE.Color {
    this.lightAt(this.sunAt(at));
    return this.inStorm(out.copy(colour).multiply(_light));
  }

  /** Dims `colour` (in place) and turns it toward the haze's brown for a sandstorm's light, by how thick its dust is (see STORM_SAND). */
  private inStorm(colour: THREE.Color): THREE.Color {
    const d = this.stormDust;
    if (d <= 0) return colour;
    const brightness = 0.2126 * colour.r + 0.7152 * colour.g + 0.0722 * colour.b;
    return colour.lerp(_stormHue.copy(STORM_HUE).multiplyScalar(brightness), STORM_SAND.toward * d).multiplyScalar(1 - STORM_SAND.dim * d);
  }

  /** Whether the ground hides the sun from `at` (see JUICE.sand.shadowStep). */
  private sunHidden(at: THREE.Vector3): boolean {
    const S = JUICE.sand;
    const ix = Math.floor(at.x / S.shadowCell);
    const iz = Math.floor(at.z / S.shadowCell);
    const m = this.shadowMemo;
    const slot = (Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663)) & (m.hidden.length - 1);
    if (m.x[slot] === ix && m.z[slot] === iz && m.hidden[slot] >= 0) return m.hidden[slot] === 1;
    let hidden = false;
    for (let d = S.shadowStep; d < S.shadowReach; d *= S.shadowGrowth) {
      if (this.field.quickHeight(at.x + SUN_DIR.x * d, at.z + SUN_DIR.z * d) > at.y + SUN_DIR.y * d) {
        hidden = true;
        break;
      }
    }
    m.x[slot] = ix;
    m.z[slot] = iz;
    m.hidden[slot] = hidden ? 1 : 0;
    return hidden;
  }

  /** Spots whose sun shadow is known (see JUICE.sand.shadowCell): their grid position, and 1 hidden, 0 lit, −1 not yet. */
  private readonly shadowMemo = {
    x: new Int32Array(1 << JUICE.sand.shadowBits),
    z: new Int32Array(1 << JUICE.sand.shadowBits),
    hidden: new Int8Array(1 << JUICE.sand.shadowBits).fill(-1),
  };

  /**
   * One particle of thrown sand: mostly heavy sand, now and then a grain or a little fine dust, in
   * the colours sandTint last set.
   */
  private emitSand(at: THREE.Vector3, velocity: THREE.Vector3, scale: number): void {
    const S = JUICE.sand;
    const r = Math.random();
    if (r < S.grains) {
      this.clods.emit({ position: at, velocity, size: 0.05 + Math.random() * 0.05, grow: 0, life: 0.7 + Math.random() * 0.5, color: _sandGrain, alpha: 1 });
    } else if (r < S.grains + S.dust) {
      this.snow.emit({ position: at, velocity, size: 0.5 * scale * (1 + Math.random()), grow: 0.8, life: 1.4 + Math.random() * 0.8, color: _sandDust, alpha: 0.35 });
    } else {
      this.sand.emit({ position: at, velocity, size: between(S.size) * scale, grow: 0.5, life: between(S.life), color: Math.random() < 0.5 ? _sandGrain : _sandTint, alpha: S.alpha });
    }
    // Grains you can see fly (see grain).
    const G = GRAIN_LOOKS[this.grainLook];
    for (let n = G.extra; n > 0 && Math.random() < n; n--) {
      _grainV.copy(velocity).multiplyScalar(between(G.faster));
      _grainTint.copy(_sandTint).multiplyScalar(between(G.shade));
      this.grains.emit({ position: at, velocity: _grainV, size: between(G.size), grow: 0, life: between(S.grain.life), color: _grainTint, alpha: 1 });
    }
  }

  private burstGround(at: THREE.Vector3, carry: THREE.Vector3, count: number, spread: number): void {
    this.groundAt(at);
    for (let i = 0; i < count; i++) {
      _v.copy(carry).multiplyScalar(0.3);
      _v.x += (Math.random() - 0.5) * 2 * spread;
      _v.y += Math.random() * spread;
      _v.z += (Math.random() - 0.5) * 2 * spread;
      this.emitGround(pickGround(), at, _v, 0.3);
    }
  }

  /**
   * Lightning striking the ground at `at`: a burst of sand and its dust there (see
   * JUICE.strikeBurst); with a car right by at `toward`, sand blasted at it too.
   */
  strike(at: THREE.Vector3, toward?: THREE.Vector3): void {
    const S = JUICE.strikeBurst;
    if (this.groundAt(at).sand < 0.5) return;
    this.sandTint(at);
    for (let i = 0; i < S.puffs; i++) {
      _v.set((Math.random() - 0.5) * 2 * S.out, between(S.up), (Math.random() - 0.5) * 2 * S.out);
      _plumeTint.copy(_sandDust).multiplyScalar(between(JUICE.sand.plume.shade));
      this.dust.emit({ position: at, velocity: _v, size: between(S.size), grow: between(S.grow), life: between(S.life), color: _plumeTint, alpha: S.alpha });
    }
    for (let i = 0; i < S.sand; i++) {
      const a = Math.random() * Math.PI * 2;
      const out = S.fling * (0.3 + 0.7 * Math.random());
      _v.set(Math.cos(a) * out, S.fling * (0.5 + Math.random()), Math.sin(a) * out);
      this.emitSand(at, _v, 1);
    }
    if (!toward) return;
    const B = S.blast;
    const way = Math.atan2(toward.x - at.x, toward.z - at.z);
    for (let i = 0; i < B.count; i++) {
      const a = way + (Math.random() * 2 - 1) * B.spread;
      const speed = between(B.speed);
      _v.set(Math.sin(a) * speed, between(B.up), Math.cos(a) * speed);
      this.emitSand(at, _v, 1);
    }
  }

  /** Dust shaken off the car by a hit at `at` (see JUICE.dustShake), `shaken` the amount that came off. */
  private shakeDust(car: Car, at: THREE.Vector3, shaken: number): void {
    const S = JUICE.dustShake;
    const count = Math.min(S.max, Math.round(shaken * S.per));
    this.lit(at, DUST_PUFF_COLOR, _puffTint);
    for (let i = 0; i < count; i++) {
      _p.lerpVectors(at, car.position, Math.random());
      _p.x += (Math.random() - 0.5) * 2 * S.spread;
      _p.y += (Math.random() - 0.5) * S.spread;
      _p.z += (Math.random() - 0.5) * 2 * S.spread;
      _v.copy(car.velocity).multiplyScalar(0.3);
      _v.x += (Math.random() - 0.5) * 2 * S.out;
      _v.z += (Math.random() - 0.5) * 2 * S.out;
      _v.y += between(S.up);
      _plumeTint.copy(_puffTint).multiplyScalar(between(JUICE.sand.plume.shade));
      this.dust.emit({ position: _p, velocity: _v, size: between(S.size), grow: between(S.grow), life: between(S.life), color: _plumeTint, alpha: S.alpha });
    }
  }

  private burstDust(at: THREE.Vector3, carry: THREE.Vector3, count: number, spread: number, color: THREE.Color): void {
    for (let i = 0; i < count; i++) {
      _v.copy(carry).multiplyScalar(0.3);
      _v.x += (Math.random() - 0.5) * 2 * spread;
      _v.y += Math.random() * spread;
      _v.z += (Math.random() - 0.5) * 2 * spread;
      this.snow.emit({ position: at, velocity: _v, size: 0.3 + Math.random() * 0.3, grow: 1.1, life: 0.8 + Math.random() * 0.8, color, alpha: 0.75 });
    }
  }

  /**
   * One particle of thrown-up ground, `size` the base for powder: snow is light powder that
   * hangs; grass tears into turf and soil bits that fall back, with a faint dust; soil raises a
   * brown cloud and clods; gravel gives pebbles and their dust; stone gives grey dust and chips.
   */
  private emitGround(ground: Ground, at: THREE.Vector3, velocity: THREE.Vector3, size: number): void {
    const r = Math.random();
    const powder = (color: THREE.Color, scale: number, alpha: number, life: number) =>
      this.snow.emit({ position: at, velocity, size: size * scale * (1 + Math.random() * 0.8), grow: 1, life: life * (0.8 + Math.random() * 0.6), color, alpha });
    // Soil and turf are wet enough to leave mud on the camera's lens (see watchLens); stone chips aren't.
    const clod = (color: THREE.Color, tag = 0) =>
      this.clods.emit({ position: at, velocity, size: 0.07 + Math.random() * 0.07, grow: 0, life: 0.7 + Math.random() * 0.5, color, alpha: 1, tag });
    if (ground === 'snow') {
      const J = JUICE;
      this.powder.emit({
        position: at,
        velocity,
        size: size * J.snowCloud * (1 + Math.random() * 0.8),
        grow: J.snowGrow,
        life: J.snowHang * (0.8 + Math.random() * 0.6),
        color: r < 0.5 ? COLOR.snow : COLOR.snowShade,
        alpha: 0.7,
      });
      this.ice.emit(at, velocity);
    }
    // Turf bits are the grass they were torn from.
    else if (ground === 'grass') r < 0.7 ? clod(r < 0.45 ? this.field.groundColour(at.x, at.z, _turfTint) : COLOR.soil, MUDDY) : powder(COLOR.grassDust, 1, 0.3, 0.9);
    else if (ground === 'gravel') r < 0.6 ? clod(_stoneTint.copy(GRAVEL).multiplyScalar(0.75 + 0.35 * Math.random())) : powder(GRAVEL, 1, 0.45, 1.2);
    else if (ground === 'soil') r < 0.4 ? clod(COLOR.soil, MUDDY) : powder(COLOR.dirtDust, 1.4, 0.5, 1.6);
    else if (ground === 'sand') {
      this.sandTint(at);
      this.emitSand(at, velocity, size / 0.25);
    }
    else {
      // Grey rock, turning to sandstone toward the desert (as the ground's colour does).
      const dry = this.field.biome.dryness(at.z);
      if (r < 0.5) clod(_stoneTint.copy(COLOR.stoneChip).lerp(GROUND.sandstoneDark, dry));
      else powder(_stoneTint.copy(COLOR.rockDust).lerp(GROUND.sandstone, dry), 0.9, 0.5, 0.9);
    }
  }

  /** A hard hit's fan of sparks, carried on with the car and flung wide. */
  private burstSparks(at: THREE.Vector3, carry: THREE.Vector3, count: number): void {
    for (let i = 0; i < count; i++) {
      _v.copy(carry).multiplyScalar(0.4 + 0.4 * Math.random());
      _v.x += (Math.random() - 0.5) * 10;
      _v.y += 1 + Math.random() * 5;
      _v.z += (Math.random() - 0.5) * 10;
      this.sparks.emit({ position: at, velocity: _v, life: 0.25 + Math.random() * 0.5 });
    }
  }

  // --- Helpers

  /**
   * Watches the spray for what flies into the camera's lens this frame (see Particles.lens): snow
   * and soil or turf (tagged MUDDY) leave spots; stone chips, sand and dust nothing.
   */
  private watchLens(): void {
    if (this.lensPools.length === 0) {
      const watch = (hit: LensWatch['hit']): LensWatch => ({
        eye: this.camera.position,
        forward: _lensForward,
        lastEye: _lensLastEye,
        lastForward: _lensLastForward,
        depth: LENS.reach,
        hit,
      });
      this.lensPools = [
        { pool: this.clods, watch: watch((x, y, z, tag) => (tag === MUDDY || tag === THROWN) && this.lens?.hit('dirt', _lensAt.set(x, y, z), tag === THROWN)) },
        { pool: this.powder, watch: watch((x, y, z, tag) => this.lens?.hit('snow', _lensAt.set(x, y, z), tag === THROWN)) },
      ];
    }
    const on = this.lens?.visible ?? false;
    // Where the camera was last frame (where it is, the first time or after a jump to another camera).
    const fresh = !this.lensSeen || _lensLastEye.distanceTo(this.camera.position) > LENS.cut;
    _lensLastEye.copy(fresh ? this.camera.position : _lensEye);
    _lensLastForward.copy(fresh ? this.camera.getWorldDirection(_lensForward) : _lensForward);
    this.camera.getWorldDirection(_lensForward);
    _lensEye.copy(this.camera.position);
    this.lensSeen = true;
    for (const { pool, watch } of this.lensPools) pool.lens = on ? watch : null;
  }

  /** Whole particles to emit now for `amount` (fractions carry over per emitter). */
  private take(emitter: object, amount: number): number {
    const total = (this.carry.get(emitter) ?? 0) + amount;
    const n = Math.floor(total);
    this.carry.set(emitter, total - n);
    return n;
  }

  private isRock(at: THREE.Vector3): boolean {
    return Number.isNaN(this.field.deckUnder(at)) && this.field.isRockFace(at.x, at.z);
  }

  /** Hard ground that metal sparks against (see TerrainField.isHard). */
  private isHard(at: THREE.Vector3): boolean {
    return this.field.hardUnder(at);
  }

  /** What the ground at `at` is made of; also leaves it in the shared mix that pickGround reads. */
  private groundAt(at: THREE.Vector3): GroundMix {
    if (!Number.isNaN(this.field.deckUnder(at))) return Object.assign(_mix, this.field.mixUnder(at));
    return this.field.biome.mix(at.x, at.z, this.field.normal(at.x, at.z, _n), this.field.environment.at(at.x, at.z, _env), _mix);
  }

  private near(at: THREE.Vector3): boolean {
    return at.distanceTo(this.camera.position) < JUICE.effectRange;
  }

  /** Whether `car` makes its effects (see JUICE.effectRange). */
  private inRange(car: Car): boolean {
    return this.isPlayer(car) || this.near(car.position);
  }
}

/** How far `p` is outside `box` (m; negative inside). */
function boxDistance(p: THREE.Vector3, box: THREE.Box3): number {
  const dx = Math.max(box.min.x - p.x, p.x - box.max.x);
  const dy = Math.max(box.min.y - p.y, p.y - box.max.y);
  const dz = Math.max(box.min.z - p.z, p.z - box.max.z);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0), Math.max(dz, 0));
  return outside + Math.min(Math.max(dx, dy, dz), 0);
}

/** Mostly grass, not hard ground (stone counts 1 there on top of its cover): ground that tears. */
function grassy(g: GroundMix): boolean {
  const total = g.snow + g.grass + g.gravel + g.sand + g.stone;
  return total > 0 && g.stone < 0.5 && g.grass / total > 0.5;
}

/** A random ground material, weighted by the shared mix (set by Juice.groundAt). */
function pickGround(): Ground {
  let r = Math.random();
  for (const g of ['snow', 'grass', 'gravel', 'sand', 'stone'] as const) {
    r -= _mix[g];
    if (r < 0) return g;
  }
  return 'grass';
}

/**
 * Sets `out` to the velocity that carries a particle from `from` to `to` in `t` s, moving as
 * Particles moves it (`air`: the share of gravity it feels, and its drag toward still air).
 */
function launchToward(out: THREE.Vector3, from: THREE.Vector3, to: THREE.Vector3, t: number, air: { gravity: number; drag: number }): THREE.Vector3 {
  const fall = GRAVITY * air.gravity;
  out.subVectors(to, from);
  if (air.drag < 1e-3) {
    out.divideScalar(t);
    out.y += 0.5 * fall * t;
    return out;
  }
  // With drag k it falls toward its terminal speed fall / k: x(t) = (v₀ − v∞)(1 − e^(−kt))/k + v∞·t.
  const terminal = fall / air.drag;
  const reach = (1 - Math.exp(-air.drag * t)) / air.drag;
  out.y += terminal * t;
  out.divideScalar(reach);
  out.y -= terminal;
  return out;
}
