import * as THREE from 'three';
import { GRAVITY } from '../constants';
import type { Obstacles } from '../world/details';
import type { Varde } from '../world/landmarks';
import type { TerrainField } from '../world/terrainField';
import type { Car, CarInput } from './car';
import { circleBlocked, FOOTPRINT } from './clearPose';
import { WoodsPlanner, WOODS, type PathPoint } from './woodsPath';
import { r2, TRACE, type AiTrace, type RouteCandidate } from './aiTrace';

/**
 * Tuning for the AI driver. Yaw is measured from straight downhill (−Z),
 * positive = turned left (toward −X).
 */
const AI = {
  /** Short range: candidate headings ±spread around the route, `candidates` of them. */
  spread: 1.0,
  candidates: 17,
  /** How far ahead to look: base + per m/s of speed. */
  lookBase: 15,
  lookPerSpeed: 1.6,
  /** Cap on the look-ahead (m); also bounds the scan if speed is ever garbage. */
  lookMax: 80,
  sampleStep: 2.5,
  /**
   * On open ground each heading is looked along the way the car can get onto it: from the way it's
   * going, turning as hard as its steering lock allows and, at speed, as the tyres hold at
   * `swerveGrip` m/s² (× the grip, and × the share of the last `groundShareTime` s or so it had a
   * wheel on the ground: in the air it can't turn), then straight on. A swerve it can't make in time runs into
   * whatever it would pass on the way. In forest mode, slow, headings are straight lines from the car.
   */
  swerveGrip: 10,
  groundShareTime: 2,
  /**
   * Gap to keep between the car's centre line and a trunk (≈ half car width + margin), on open
   * ground `clearancePerSpeed` m more per m/s it's going: fast, it can't hold a line that finely
   * (it slides, the slope pulls it, and braking hard takes the grip it would turn with), so a
   * heading that only just misses a trunk isn't clear. Already closer than that to one (after a
   * knock, or getting loose), it keeps only what it has, less `clearanceStep` m (down to
   * `clearanceMin`): else every heading is blocked from the start, leading away from the trunk or
   * into it alike.
   */
  clearance: 2.2,
  clearancePerSpeed: 0.03,
  clearanceStep: 0.25,
  clearanceMin: 0.5,
  /**
   * Cost weights for picking a heading: off the route, turning (on open ground little, so having
   * gone off to the side doesn't keep it there; among trees `costForestTurn`), a tree in the way.
   */
  costOffRoute: 0.8,
  costTurn: 0.3,
  costForestTurn: 0.6,
  costTree: 6,
  /**
   * On open ground, a heading whose turn comes within `hitClearance` m of a trunk or boulder (the
   * body's own, see FOOTPRINT: it would hit it, not just pass close) costs `costHit` more, by how
   * near (as costTree), looked for every `hitStep` m. Going that way, it slows to `hitSpeed` m/s
   * `hitStop` m short of it: a knock that slow does no damage (under the car's toughness, 4.5 m/s),
   * and it still creeps on, so up against it, it gets stuck and works its way loose. So with every
   * heading passing too close, it still takes one that gets by.
   */
  hitClearance: FOOTPRINT.clearance,
  hitStep: 1,
  costHit: 12,
  hitStop: 2,
  hitSpeed: 3,
  /**
   * Company: headings toward other cars within `companyRange` (m) cost less, nearer
   * cars pulling harder. Inside `personalSpace` (m) the pull flips to a gentle push,
   * so they run as a pack instead of ramming each other on purpose.
   */
  costCompany: 1.2,
  companyRange: 100,
  personalSpace: 10,
  /**
   * A cairn or car to go for has to be in sight: no trunk or boulder within `goalSight` m of the
   * straight way to it (checked every sampleStep m, each time the route is planned). A cairn that
   * goes out of sight is given up; a car out of sight doesn't pull (but one too close still pushes).
   */
  goalSight: 1.6,
  /**
   * Long range: every `routeEvery` s the route is planned `routeRange` m out, along `routeCandidates`
   * headings ±`routeSpread` around downhill, sampled every `routeStep` m in a corridor ±`routeWidth`
   * m wide. Each heading costs its turn off downhill, plus what it runs through (nearer counts more):
   * forest (share of the corridor's samples a trunk blocks), bare rock face, and side slopes that
   * tip the car (sideways tilt from `tiltFrom` to `tiltFull`, as the sine of the angle), and
   * ground rising above where the car is by more than its speed carries it up (v²/2g), full cost at
   * `climbFull` m more: a hill on the way down that a slow car (just landed, or getting going)
   * would have to grind up. The highest hill on the way costs up to `costRouteHill` more whatever
   * the speed, by how far it rises above the lowest ground before it (from `hill[0]` to `hill[1]` m),
   * so it goes round by the valley, also where a dip hides the hill. A new route has to beat the current one by `routeKeep` to replace it.
   */
  routeEvery: 0.4,
  routeRange: 180,
  routeStep: 10,
  routeCandidates: 13,
  routeSpread: 1.3,
  routeWidth: 4,
  routeClearance: 2.5,
  costRouteOff: 0.8,
  costRouteTrees: 5,
  costRouteRock: 2,
  costRouteTilt: 2.5,
  costRouteClimb: 3,
  climbFull: 4,
  costRouteHill: 1.5,
  hill: [3, 12],
  tiltFrom: 0.3,
  tiltFull: 0.55,
  /**
   * Bare rock face, read from the slope alone (normal Y from `rockFrom` to `rockFull`): the terrain
   * shows rock on ground that steep (SNOW_SURFACE rockFrom/rockTo), and the full test (cover, wind
   * scour) costs an environment sample per point.
   */
  rockFrom: 0.6,
  rockFull: 0.47,
  routeKeep: 0.15,
  /**
   * Speed: `cruiseSpeed` on snow, scaled by the grip under the tyres to the power `gripSpeed` (so
   * faster on grass and rock), and never over the car's top speed. A fully bold driver has
   * no cruising speed of its own: with nothing ahead to slow for it goes flat out. What lies ahead caps it (see speedLimit): down to `cautiousSpeed`
   * (also scaled by grip) by the time a tree on the chosen path is `cautionDistance` m off; to
   * × `hazardSlow` by the time rock face or a tipping side slope on the route is `hazardDistance` m off.
   */
  cruiseSpeed: 24,
  cautiousSpeed: 12,
  cautionDistance: 25,
  gripSpeed: 0.7,
  hazardDistance: 30,
  hazardSlow: 0.7,
  /**
   * Looking ahead for the speed (see speedLimit): along the chosen heading, every `planStep` m, as
   * far as it takes to stop from its speed plus `planBase` m (at most `planMax` m). Each thing ahead
   * caps the speed there, and it slows in time for it, counting on braking `brakeDecel` m/s² (× the
   * grip; less what the slope takes back, but at least `brakeMin`): well under what the tyres
   * manage (about 11 m/s² on snow), as it's often bouncing over bumps, light on its tyres.
   */
  planStep: 2.5,
  planBase: 20,
  planMax: 120,
  brakeDecel: 5,
  brakeMin: 1.5,
  /**
   * Braking as it finds it: going over `brakeSeenFrom` m/s with the brakes hard on (at least
   * `brakeSeenHard`), how fast it actually slows, averaged over about `brakeSeenTime` s. In the
   * air it can't brake, and on a slope it speeds up there, so over bumps it slows far less than
   * the tyres could (on steep grass at 30 m/s it's in the air most of the time and gains speed
   * with the brakes on). Whenever that's less than the braking it counts on above, it counts on
   * that (but at least `brakeSeenMin`); when it isn't braking, what it found fades back to the
   * tyres' own over about `brakeSeenFade` s.
   */
  brakeSeenFrom: 10,
  brakeSeenHard: 0.9,
  brakeSeenTime: 2,
  brakeSeenFade: 20,
  brakeSeenMin: 0.5,
  /**
   * Crests: it may leave the ground over one, but not by more than `crestGap` m: from each spot
   * ahead, going on at the slope it comes up to it on (the last 2 planSteps), the way a car thrown
   * off there would fall, it mustn't come more than that over the ground in the next `crestRange`
   * m, or as far as it goes in `crestTime` s if that's further (ground that keeps falling away past a
   * crest throws a fast car far). Never capped under `crestFloor` m/s (a drop that steep it can't
   * be slow enough for anyway).
   */
  crestGap: 2.5,
  crestRange: 25,
  crestTime: 1.5,
  crestFloor: 18,
  /**
   * Steering for the flatter line: each heading it tries costs `costCrest` × the share of its
   * cruise speed it would have to give up now for the crests that way (the crest check above, from
   * its cruise speed and without crestFloor, so a worse drop costs more). The share of its way
   * along the route a heading loses by going off to the side (1 − the cosine) costs as much: across
   * the slope is always flatter, but there it gets on no faster. Worked out every
   * `crestEvery` s, as it samples the ground all along every heading.
   */
  costCrest: 2,
  crestEvery: 0.1,
  /**
   * Bends: turning off the way it's going (its velocity) onto the chosen heading, it should get
   * round within `bendRun` m, cornering at `bendGrip` m/s² (× the grip): v = sqrt(a · bendRun / angle).
   * With a trunk or boulder closer than that on the way it's going (the body's clearance off it), it
   * must be round before it: within that far instead (at least `bendRoomMin` m; looked for every metre).
   */
  bendRun: 30,
  bendRoomMin: 2,
  bendGrip: 5,
  /**
   * A car ahead (within `laneWidth` m of its line) going slower: by `followGap` m behind it, it's
   * down to that car's speed (the way it's going) plus `passSpeed` m/s, coming up on it gently
   * enough for the company push (AI.personalSpace) to steer it past.
   */
  laneWidth: 2.5,
  followGap: 10,
  passSpeed: 3,
  /**
   * In the air: it works out where it comes down (thrown on from where it is, gravity only, in
   * `landStep` s steps out to `landLook` s, until its middle is within `landClear` m of the
   * ground) and turns the car to sit flat on the ground there (CarInput.airUp: the ground's
   * normal, sampled `landSpan` m apart). Nowhere in sight: it levels to its flight path, as S does.
   */
  landStep: 0.05,
  landLook: 3,
  landClear: 0.7,
  landSpan: 2,
  /**
   * Up on one side's wheels for `tipAfter` s: it steers hard toward the side still on the ground
   * and lifts off the throttle, so the car drops back onto all four.
   */
  tipAfter: 0.1,
  /**
   * Turned round (spun, sliding tail first down the slope): with the way it wants to go more than
   * `jTurnFrom` rad off its nose and not driving forward faster than `jTurnForward` m/s, it reverses
   * with the wheels turned so the nose swings round (a J-turn), until it's within `jTurnTo` rad;
   * then it drives off forward. Out on open ground only (in the woods it backs and turns with care,
   * see planEscape). At most `jTurnMax` s at a time, then not again for `jTurnWait` s; nor with a
   * trunk or boulder at its tail (as for a pinned nose, AI.noseReach and AI.noseClearance behind
   * it), nor once it has backed for `jTurnStall` s and is still slower than stillSpeed (backed
   * against something, or on ground too steep to back up): it turns forward instead.
   */
  jTurnFrom: 2,
  jTurnTo: 1,
  jTurnForward: 2,
  jTurnMax: 5,
  jTurnWait: 3,
  jTurnStall: 1,
  /**
   * Blocked: another car's middle within `blockAhead` m in front of its own (and `blockWidth` m to
   * either side), while it can't go faster than `blockSpeed` m/s either way, for `blockAfter` s.
   * The other drivers hear about it (see AiDriver.blocked: it leans on the horn).
   */
  blockAhead: 6,
  blockWidth: 2,
  blockSpeed: 2,
  blockAfter: 1,
  /**
   * Steering: `steerGain` steer input per radian of heading error, less what it's turning already
   * (rad/s) × `steerDamp` s, so it eases onto a heading instead of swinging past it. Over bumps
   * that matters most: a car leaves the ground still turning as it was, and lands crooked.
   */
  steerGain: 2.2,
  steerDamp: 0.4,
  /**
   * Sliding (on the ground, the way it moves more than `slideFrom` rad off the way it faces, at
   * over `slideSpeed` m/s): it steers for the way it's moving instead of its heading, fully from
   * `slideFull` rad, and lets off throttle and up to `slideBrakeCut` of the brake, so the tyres'
   * grip goes into catching the slide rather than speeding up or slowing down. An imprecise driver
   * is worse at it (each × 1 − precise, see DriverStyle): it notices the slide `slideLate` rad
   * later and catches only 1 − `slideMiss` of it. Feel values.
   */
  slideFrom: 0.15,
  slideFull: 0.45,
  slideSpeed: 6,
  slideBrakeCut: 0.8,
  slideLate: 0.15,
  slideMiss: 0.5,
  /**
   * Allowed overspeed before braking (m/s); gravity alone keeps pushing downhill. `carefulMargin`
   * where it's taking care (something other than a crest caps it, or among many trees): the slope would carry
   * it well past the careful speed otherwise. The pedals go in proportionally: full throttle
   * `throttleBand` m/s under the target, full brake `brakeBand` m/s past the margin.
   */
  brakeMargin: 5,
  carefulMargin: 1.5,
  /**
   * How close to what lies ahead allows it goes: every speed limit ahead (crests, bends, trees,
   * rock, see speedLimit) taken at this share. Where it's the terrain that holds the pace down
   * (crests and bumps keep a car to 20–30 m/s whatever its cruising speed), this is what makes a
   * less bold driver slower (see TOP_TIER).
   */
  limitScale: 0.75,
  /**
   * An imprecise driver (see DriverStyle.precise) gets it wrong, the more so the less precise
   * (each of these × 1 − precise): it takes every limit ahead `sloppyPush` faster than it is
   * (0.15: 15 %); it's `sloppyReaction` s late to brake (but eases off as soon as it means
   * to, so it doesn't over-brake; on the throttle it's as quick as anyone), its steering (and
   * its lining up in the air) `sloppySteerLag` of that (a longer lag in the steering just weaves);
   * now and then it drifts off its line: every `sloppyDrift` s (between these, at random) it
   * picks a new drift, with chance `sloppyDriftChance` one of up to `sloppySteer` of full lock
   * either way, else none, and eases onto it over about `sloppyWobble` s; it
   * counts on `sloppyOverconfidence` more braking and cornering grip than it gets (0.6: 60 % more),
   * so it comes in too fast now and then; it looks `sloppyLook` less far ahead on open ground
   * (0.3: 30 % less), so it sees a trunk later and has to swerve harder; and each time it leaves
   * the ground it misjudges the landing, lining up as much as `sloppyLanding` rad off (picked at
   * random each flight). Feel values.
   */
  sloppyPush: 0.15,
  sloppyReaction: 0.4,
  sloppySteerLag: 0.25,
  sloppySteer: 0.25,
  sloppyDrift: [2, 6] as const,
  sloppyDriftChance: 0.5,
  sloppyWobble: 2,
  sloppyOverconfidence: 0.6,
  sloppyLook: 0.3,
  sloppyLanding: 0.35,
  /**
   * A timid driver (bold under 1, see DriverStyle.bold) lets its speed rise by at most
   * `timidSpeedUp` m/s a second at bold 0 (÷ (1 − bold) above it; the engine alone gives
   * 10 m/s², the slope more), from the speed it's at, so after slowing for anything it takes a
   * while to get going again, and it brakes rather than let a steep slope run away with it.
   * Feel value.
   */
  timidSpeedUp: 2.5,
  /**
   * A driver at least this bold (see DriverStyle.bold) drives through young trees (see isYoung:
   * they bend and break under a car) as if they weren't there, slowing for them no more than for
   * open ground; a less bold one steers round them as round any tree. Feel value.
   */
  youngThrough: 0.5,
  throttleBand: 1,
  brakeBand: 3,
  /**
   * Cairns: a standing varde ahead, `cairnRange` (min..max) m away and within `cairnCone` rad of
   * downhill, becomes the target: the route aims at it (`costCairn` per radian off it, downhill
   * mattering only `cairnDownhill` as much) and it isn't an obstacle any more. Given up once
   * knocked over, passed (`cairnPassed` m uphill of the car) or after `cairnGiveUp` s.
   */
  cairnRange: [20, 160],
  cairnCone: 0.9,
  costCairn: 3,
  cairnDownhill: 0.3,
  cairnPassed: 3,
  cairnGiveUp: 25,
  /**
   * Stuck: on the throttle for `stuckTime` s without getting `stuckProgress` m from where it was.
   * Judged by progress, not speed: a car pinned nose-first against a trunk on a steep slope bounces
   * off it and back at ±2 m/s for ever. Stuck again within `stuckArea` m and `stuckMemory` s is the
   * next attempt (see `stuck`). Backing out ends early after `reverseTime` s, or once it stops
   * making headway (`reverseStall` s without `reverseStallProgress` m).
   */
  stuckProgress: 2.5,
  stuckTime: 2,
  stuckArea: 15,
  stuckMemory: 30,
  reverseTime: 5,
  reverseStall: 1,
  reverseStallProgress: 0.5,
  /**
   * Getting loose (see planEscape), with the car's body as FOOTPRINT's circles. Reversing arcs are tried at
   * `backSteers`, stopping at `backStops` m (out to `maxBack`, or `maxBackLater` from the second
   * attempt); from the stops at `swapStops`, it also tries backing on with the steering the other
   * way (pulling the nose off a trunk, then swinging it round); from each stop, forward arcs at
   * `outSteers`, out to `outLength` m in `outStep` m steps,
   * turning at most `outTurn` rad before going straight (an arc turning toward the route's way also
   * tries stopping its turn there, if that's nearer: so it doesn't swing on past it). A way out runs clear at least `minOut`
   * m; it scores its clear run (up to outLength, or, aiming for a point on its path, outDistance: as
   * far as it drives out before following the path), `exitRoute` × how well it heads the way the
   * route goes (or toward that point), less `costBack` per m reversed. While backing it stops short of a trunk
   * `backLookout` m behind its tail. Driving out it creeps at `outSpeed` m/s for up to `outDistance`
   * m, then holds that heading `exitHold` s, unless it heads more than a right angle off the route
   * (and it isn't escaping any way it can): then it plans its route again at once. `replans` more reverses are tried before it counts as stuck again.
   * Ground rising more than `maxClimb` (rise per m) the way it's going, at its leading edge, blocks
   * an arc like a trunk does: it can't drive up a rock face. On every arc the body keeps `planMargin`
   * m more off the trunks than touching (the car doesn't follow an arc that exactly), or as much of it,
   * in `planMarginStep` m steps, as it has where the arc starts.
   */
  backSteers: [-1, -0.5, 0, 0.5, 1],
  backStops: [1.5, 3, 4.5, 6, 8, 10, 12],
  backStep: 0.5,
  swapStops: [1.5, 3],
  planMargin: 0.3,
  planMarginStep: 0.1,
  maxBack: 8,
  maxBackLater: 12,
  outSteers: [-1, -0.5, 0, 0.5, 1],
  outLength: 12,
  outStep: 1,
  outTurn: 1.3,
  minOut: 5,
  exitRoute: 6,
  costBack: 0.4,
  backLookout: 0.8,
  outSpeed: 3.5,
  outDistance: 8,
  outTime: 4,
  exitHold: 2,
  replans: 2,
  maxClimb: 1,
  /** After an attempt, the heading that got it stuck is shunned (± `tabooWidth` rad, growing per attempt) for `tabooTime` s. */
  tabooWidth: 0.35,
  tabooGrowth: 0.2,
  tabooTime: 8,
  costTaboo: 5,
  /** The third attempt drives off any way it can, across the slope too (± `escapeSpread` rad) for `escapeTime` s. */
  escapeSpread: 1.9,
  escapeTime: 6,
  /**
   * Forest mode, among many trees: checked every routeEvery s by counting the trees within
   * `forestRadius` m of the car. It goes in at `forestEnter` of them and out under `forestExit`;
   * but not while any of the route's headings (see routeCandidates) is clear of trunks (`clearance`
   * m off them) for `forestClearAhead` m: a wide gap through the trees, or open ground beside them,
   * which the long-range route can take.
   * Trees about cap its speed, by how many stand within forestRadius m: `treeSpeeds[n]` m/s with n
   * of them (none past the list: forestSpeed). They're looked for at the same time where it is and
   * `woodsStep` m at a time out to `woodsLook` m the way it's going (further, up to `woodsLookMax`
   * m, as far as it takes to stop from its speed with the braking it finds, see AI.brakeSeenTime),
   * and it slows in time to be down
   * to each spot's cap there, counting on braking only `woodsBrake` m/s² (it's often in the air
   * over the bumps, where it can neither brake nor steer), less what the slope down to the spot
   * takes back (but at least brakeMin). With the way it's going clear of trunks
   * as far as it looks, a few trees about (fewer than `woodsFrom`) don't slow it: it isn't in a wood.
   * (Trees stand at most one to a 6 m cell, so a full wood has about 12 within 12 m; 4 is about a
   * tree every 10 m, measured over the map.)
   * In it, the car drives at most `forestSpeed` m/s (`forestCreep` with a trunk within
   * `forestCaution` m ahead), and instead of the long-range route it seeks the nearest open ground
   * (see seekOpen), steering among the trunks with a closer, finer look (`forestLook` m in
   * `forestStep` m steps, `forestCandidates` headings ±`forestSpread`, `forestTreeClearance` m off a trunk).
   */
  forestRadius: 12,
  treeSpeeds: [Infinity, Infinity, 16, 12],
  woodsFrom: 3,
  woodsLook: 120,
  woodsLookMax: 300,
  woodsStep: 8,
  woodsBrake: 3,
  forestEnter: 4,
  forestExit: 3,
  forestClearAhead: 30,
  forestSpeed: 8,
  forestCreep: 4,
  forestCaution: 8,
  forestLook: 20,
  forestStep: 1,
  forestCandidates: 25,
  forestSpread: 1.4,
  forestTreeClearance: 1.6,
  costForestTree: 9,
  /**
   * In forest mode it plans a way out of the wood through the gaps (see WoodsPlanner) every
   * routeEvery s, and follows it, steering for the furthest point of the path within `pathLook` m
   * that it can see past the trunks (keeping `pathSight` m off them: the car's half width, about
   * 1 m, and half a metre to spare). Should that point lie more
   * than `pathBehind` rad off the way the car faces, it brakes to under `pathTurnSpeed` m/s, then
   * backs and turns to face it (see planEscape, the path's way weighing `exitPath` there: the way
   * to that point, from wherever each way out starts), trying that at most every `pathTurnEvery` s. It creeps where the path bends more than `pathBend` rad within `pathBendLook` m.
   * With no way out within reach, it seeks open ground along straight lines instead (see seekOpen).
   */
  pathLook: 8,
  pathSight: 1.5,
  pathBehind: 1.9,
  pathTurnSpeed: 3,
  exitPath: 6,
  pathTurnEvery: 1.5,
  /**
   * Pinned: slower than `pinnedSpeed` m/s with a trunk or boulder within `noseClearance` m of the
   * way straight ahead, out to `noseReach` m (the nose is about 2.45 m from the middle, see
   * carConfig halfWidth), and its path more than `pinnedTurn` rad off the way it faces. Pushing on
   * only wedges it against the trunk: it backs and turns to face the path at once, as for a path behind.
   */
  pinnedSpeed: 1.5,
  /**
   * A way out planned more than `pathFresh` s ago is planned again before it backs and turns for
   * it: at speed the car may have run well past the way's start, which then lies behind it.
   */
  pathFresh: 0.1,
  noseReach: 3,
  noseClearance: 1,
  pinnedTurn: 0.3,
  pathBend: 0.6,
  pathBendLook: 10,
  /**
   * Seeking open ground: `openCandidates` headings ±`openSpread` round downhill, walked out to
   * `openRange` m in `openStep` m steps; open ground is a spot with no trunk within `openRadius`
   * m (checked at its middle and `openRing` spots round it). Each heading costs how far its open
   * ground is (per `openRange`), `costOpenTrunk` per trunk on the way, and its turn off downhill;
   * one with no open ground costs `costNoOpen`.
   */
  openCandidates: 19,
  openSpread: 1.8,
  openRange: 60,
  openStep: 4,
  openRadius: 6,
  openRing: 6,
  costOpenFar: 2,
  costOpenTrunk: 0.6,
  costOpenOff: 0.4,
  costNoOpen: 6,
  /** Upside down / on its side for this long → reset. */
  flippedTime: 1.5,
  /** No wheel on the ground yet slower than `stillSpeed` m/s (hung up on a stump or a rock, not flying) this long → reset. */
  hungTime: 1.5,
  /**
   * Engine dead for `brokenTime` s: ask for a new car, once a wheel is on the ground, even rolling on
   * downhill (the new car takes its place, and can drive). The new car starts afresh: whatever it was
   * doing to get loose was the old one's. `stillSpeed` m/s: slower counts as still (see hungTime).
   */
  stillSpeed: 1.5,
  brokenTime: 2,
  /**
   * Limping on lost wheels: with n gone, `limp[n − 1]` (the last entry for more). `after` s from
   * losing the latest, it asks for a new car as soon as it's slower than `speed` m/s; going well, it limps on.
   */
  limp: [
    { after: 15, speed: 5 },
    { after: 5, speed: 8 },
  ],
};

/**
 * Boldness (DriverStyle.bold): how close to the limit a driver goes. At bold 0 it drives as AI says;
 * at 1 as TOP_TIER says, and in between each value part way. Only the values that hold its pace
 * down change: cruising speed, how hard it counts on braking and cornering, how big a jump it
 * accepts, how much it slows for trees, rock and side slopes, and how close to every limit ahead
 * it goes (limitScale: on most ground the one that tells them apart). A timid driver also picks
 * up speed gently (see AI.timidSpeedUp).
 *
 * Untuned first guesses: to be set against the player's best times (bc-099).
 */
const TOP_TIER = {
  cruiseSpeed: 40,
  cautiousSpeed: 18,
  hazardSlow: 0.9,
  brakeDecel: 8,
  bendGrip: 8,
  crestGap: 3,
  crestFloor: 20,
  treeSpeeds: [Infinity, Infinity, 20, 15],
  woodsBrake: 4,
  forestSpeed: 11,
  forestCreep: 5,
  brakeMargin: 7,
  carefulMargin: 2.5,
  limitScale: 1,
} satisfies Partial<typeof AI>;

/**
 * How a driver drives: how bold and how precise it is (each 0..1), and whether it's racing. Both
 * at 1 is the top tier; bold and imprecise, it's fast and crashes; timid and precise, slow and
 * clean; neither, slow and clumsy.
 */
export interface DriverStyle {
  /** How close to the limit it goes (see TOP_TIER). */
  bold: number;
  /** How well it does what it means to (see AI.sloppyPush and AI.slideLate). */
  precise: number;
  /** Racing: it doesn't go out of its way for cairns (see AiDriver.racing). */
  racing?: boolean;
}

/** The AI table for a driver as `bold` as this (see TOP_TIER). */
function tuningFor(bold: number): typeof AI {
  const k = Math.min(1, Math.max(0, bold));
  const mix = (a: number, b: number) => (a === b ? a : a + (b - a) * k);
  const tuned = { ...AI };
  for (const key of Object.keys(TOP_TIER) as (keyof typeof TOP_TIER)[]) {
    const top = TOP_TIER[key];
    const base = AI[key];
    (tuned as Record<string, unknown>)[key] = Array.isArray(top) ? top.map((v, i) => mix((base as number[])[i], v)) : mix(base as number, top);
  }
  return tuned;
}

/**
 * What the driver weighed, for the debug view: filled only while `AiDriver.debug` is set.
 * - `fan`: the headings it tried this frame (yaw), how far each ran clear of trees, out to `look` m,
 *   and whether crests that way would slow it (`bumpy`, see AI.costCrest); each looked along the
 *   turn onto it from `fanFrom`, at most `fanCurve` rad per m (see AI.swerveGrip and turnOnto).
 * - `chosen`: the heading it went for; `route`: the long-range route's.
 * - `squares`: the squares the woods planner last looked at (blocked by a trunk or not), and `plans`
 *   counts the plans, so a view knows when they've changed.
 * - `reason`: what mainly sets the way it's going (see RouteReason), and what it's slowing for;
 *   `cairn`: the cairn it's going for; `company`: the cars pulling it toward them (pull > 0) or
 *   pushing it off (< 0).
 * - `limit`: what ahead holds its speed down (see speedLimit): where, the speed it has to be down to
 *   there, and why; null when nothing does.
 */
export interface AiDebug {
  fan: { yaw: number; clear: number; bumpy: boolean }[];
  fanFrom: number;
  fanCurve: number;
  look: number;
  chosen: number;
  route: number;
  squares: { x: number; z: number; blocked: boolean }[];
  plans: number;
  reason: string;
  cairn: { x: number; z: number } | null;
  company: { x: number; z: number; pull: number }[];
  limit: { x: number; z: number; speed: number; why: SlowReason } | null;
}

/** An empty AiDebug, to hand a driver. */
export function emptyAiDebug(): AiDebug {
  return { fan: [], fanFrom: 0, fanCurve: Infinity, look: 0, chosen: 0, route: 0, squares: [], plans: 0, reason: '', cairn: null, company: [], limit: null };
}

/**
 * Walks the way from (x, z), heading `from`, onto heading `to`: turning at most `curve` rad per m
 * (Infinity: at once), then straight on, `step` m at a time out to `length` m. Calls `visit` at
 * each step with the point and how far along; stops early if it returns true.
 */
export function turnOnto(
  x: number,
  z: number,
  from: number,
  to: number,
  curve: number,
  step: number,
  length: number,
  visit: (x: number, z: number, d: number) => boolean | void,
): void {
  let heading = from;
  for (let d = step; d <= length + 1e-6; d += step) {
    const left = wrapAngle(to - heading);
    heading += Math.sign(left) * Math.min(Math.abs(left), curve * step);
    x -= Math.sin(heading) * step;
    z -= Math.cos(heading) * step;
    if (visit(x, z, d)) return;
  }
}

/** What ahead holds the speed down (see speedLimit). */
export type SlowReason = 'crest' | 'bend' | 'tree' | 'rock or side slope' | 'trees ahead' | 'car ahead';

/** The fastest it may go now (m/s; Infinity: nothing ahead holds it), and what sets that: where, and the speed there. */
interface SpeedLimit {
  speed: number;
  why: SlowReason | null;
  at: number;
  there: number;
}

/**
 * What mainly sets the long-range route's way (see planRoute): downhill, a cairn, or what makes
 * straight downhill dearer (trees, rock face, a tipping side slope, the heading it got stuck on);
 * or none of those, when it keeps a route that's no longer the cheapest (AI.routeKeep).
 */
type RouteReason = 'downhill' | 'cairn' | 'round the trees' | 'off rock' | 'off side slope' | 'round a hill' | 'away from where it got stuck' | 'keeping its route';

/** What a heading runs through (see pathCost), each part as it adds to the cost. */
interface PathParts {
  trees: number;
  rock: number;
  tilt: number;
  climb: number;
}

export interface AiDecision {
  input: CarInput;
  /**
   * The car should be put back on its wheels: clear of anything it's against (see clearPose),
   * otherwise at `resetTo` if given (where it is, facing the most open way), or where it is.
   */
  reset: boolean;
  resetTo?: { x: number; z: number; yaw: number };
  /** The car is wrecked (its engine dead, or limping too slowly on lost wheels): it wants a new one. */
  newCar?: boolean;
}

/**
 * Getting loose: backing `back` m along the arc at `backSteer` (then on `back2` m at `backSteer2`),
 * then driving out `out` m along the arc at `outSteer` toward `exitYaw`. `from` is where the current
 * phase (or part of the reverse) started, `time` how long it's run.
 */
interface Manoeuvre {
  phase: 'back' | 'out';
  back: number;
  backSteer: number;
  back2: number;
  backSteer2: number;
  outSteer: number;
  exitYaw: number;
  out: number;
  from: THREE.Vector3;
  time: number;
  /** How much heading the route's way counts for, choosing the way out (see bestOut). */
  routeWeight: number;
  /** The point on its path out of the woods it's getting loose toward, if any (see bestOut). */
  aim: Aim | null;
}

/** A point to drive out toward, ground-plane. */
type Aim = { x: number; z: number };

const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3();
const _tiltAxis = new THREE.Vector3();
const _n = new THREE.Vector3();

/**
 * Look-ahead driver. A long-range route (a few times a second) finds the open way far ahead: lanes
 * through forest or round it, off rock faces and steep side slopes, or at a cairn to knock over.
 * Each frame it picks the clearest heading near that route and steers for it, at a speed for the
 * grip under its tyres. Among many trees it slows right down and follows a path it plans through
 * the gaps between the trunks to the nearest open ground, backing and turning first if that path
 * lies behind it. Stuck, it tries something new each time.
 */
export class AiDriver {
  /** Set it to have the driver report what it weighs (see AiDebug); null, the default, costs nothing. */
  debug: AiDebug | null = null;
  /** Dev: set to keep a record of what it did and weighed (see AiTrace). */
  trace: AiTrace | null = null;
  /** What it's doing (the debug view's ticker line), kept up to date for the trace too. */
  private doing = '';
  /** The heading it last steered for, and the speed it was after (for the trace). */
  private chosenYaw = 0;
  private targetSpeed = 0;
  /** How hard it found it slows braking (m/s², see AI.brakeSeenTime), or null before it has braked hard; its brake and speed the step before. */
  private brakeSeen: number | null = null;
  /** The share of the last AI.groundShareTime s or so it had a wheel on the ground. */
  private groundShare = 1;
  private lastBrake = 0;
  private lastSpeed = 0;
  /** The long-range route's yaw, when it was last planned, and how far along it the first hazard is (m). */
  private routeYaw = 0;
  /** Starts at a random point of its period, so the cars don't all plan in the same frame. */
  private routeTimer = Math.random() * AI.routeEvery;
  private hazardAt = Infinity;
  /** The cairn it's going for, and for how long. */
  private cairn: Varde | null = null;
  private cairnTime = 0;

  /** Getting loose: backing out, then driving out (see planEscape), and how many reverses it has planned there. */
  private manoeuvre: Manoeuvre | null = null;
  private replanned = 0;
  /** Where the car last made progress, and how long it's been on the throttle since without making more. */
  private readonly anchor = new THREE.Vector3();
  private sinceProgress = 0;
  /** Where it last got stuck, when (s of its own time), and which attempt that was there. */
  private readonly stuckAt = new THREE.Vector3();
  private stuckWhen = -Infinity;
  private attempts = 0;
  private time = 0;
  /** A heading to shun for a while, and how widely. */
  private tabooYaw = 0;
  private tabooWidth = 0;
  private tabooLeft = 0;
  /** Seconds left of driving off any way it can. */
  private escape = 0;
  private flipped = 0;
  /** How long it has had no wheel down while all but still (see AI.hungTime). */
  private hung = 0;
  /** Among many trees: slow, careful, seeking open ground (see AI forest mode). */
  private forest = false;
  /** The speed the trees about allow, here and ahead (m/s; see AI.treeSpeeds), and the woods alone (AI.woodsFrom). */
  private treeCap = Infinity;
  private woodsCap = Infinity;
  /** Cars it can't see for trees (see AI.goalSight). */
  private readonly hidden = new Set<Car>();
  /** What mainly sets the route's way, worked out only for the debug view. */
  private routeReason: RouteReason = 'downhill';
  /** How long the car has lain with its engine dead and still (s). */
  private wrecked = 0;
  /** How many wheels the car had lost when last looked, and how long since it lost the latest (s; see AI.limp). */
  private wheelsLost = 0;
  private limping = 0;
  /** In forest mode, the way out of the wood it's following (see AI.pathLook), and the point of it nearest the car. */
  private readonly woods: WoodsPlanner;
  private path: PathPoint[] | null = null;
  private pathAt = 0;
  /** When it last planned its way out (its own time, s). */
  private pathPlanned = -Infinity;
  /** Seconds until it may back and turn to face its path again. */
  private turnWait = 0;
  /** The ground's height along a heading, kept to fill each time (see sampleAhead). */
  private readonly heights: number[] = [];
  /** What crests cost each heading of the fan, by its place in it, and seconds until worked out again (see AI.costCrest). */
  private readonly crestCosts: number[] = [];
  private crestTimer = Math.random() * AI.crestEvery;
  /** How long it has been up on one side's wheels (s; see AI.tipAfter). */
  private tipped = 0;
  /** How long it has been reversing round (s), and from when (its own time) it may again (see AI.jTurnFrom). */
  private jTurning = 0;
  private jTurnAgain = 0;
  /** The ground's normal where it'll come down (see landing). */
  private readonly landUp = new THREE.Vector3();
  /** How long another car has stood in its way (s; see AI.blockAhead). */
  private blockedFor = 0;

  /** Its tuning: the AI table at its boldness (see TOP_TIER). */
  private readonly A: typeof AI;
  /**
   * An imprecise driver's mistakes (see AI.sloppyPush): its share of every limit ahead, how late it
   * brakes and steers (s), how far its steering drifts, and how much more braking
   * and grip it counts on (× this). A precise one's: 1, 0, 0, 0, 1.
   */
  private readonly push: number;
  private readonly brakeLag: number;
  private readonly steerLag: number;
  private readonly wobble: number;
  /** The drift it's easing onto (−1..1 of `wobble`), where it is on the way, and seconds till it picks another. */
  private driftTo = 0;
  private drift = 0;
  private driftTimer = 0;
  private readonly overconfidence: number;
  /** How far off it may line up a landing (rad, see AI.sloppyLanding), and this flight's error (null on the ground). */
  private readonly misjudge: number;
  private landTilt: THREE.Quaternion | null = null;
  /** What it decided lately and when (its own time), for acting `brakeLag` and `steerLag` s late. */
  private readonly decided: { t: number; input: CarInput }[] = [];
  /** Preferred speed on snow (m/s), by its boldness. Infinity: none of its own, flat out (see AI.cruiseSpeed). */
  private readonly cruiseSpeed: number;
  /**
   * A timid driver's speed limit and how fast it may rise (m/s², see AI.timidSpeedUp; Infinity: as fast
   * as the car goes), null till its first look round.
   */
  private readonly speedUp: number;
  private pace: number | null = null;
  /** How much less far it looks ahead on open ground (see AI.sloppyLook). */
  private readonly shortSight: number;
  /** How much later it notices a slide (rad), and how much of it it catches (see AI.slideLate). */
  private readonly slideLate: number;
  private readonly slideCatch: number;
  /** Racing: cairns are only obstacles to it, never something to go for (see pickCairn). */
  racing: boolean;
  /** How bold and precise it is (see DriverStyle). */
  readonly level: { bold: number; precise: number };

  /** What's in its way: young trees aren't, to a bold driver (see AI.youngThrough). */
  private readonly obstacles: Obstacles;

  constructor(
    private readonly field: TerrainField,
    obstacles: Obstacles,
    style: DriverStyle,
  ) {
    const bold = THREE.MathUtils.clamp(style.bold, 0, 1);
    const precise = THREE.MathUtils.clamp(style.precise, 0, 1);
    this.A = tuningFor(bold);
    this.obstacles = bold >= this.A.youngThrough ? obstacles.passingYoung() : obstacles;
    const timid = 1 - bold;
    const sloppy = 1 - precise;
    this.push = 1 + this.A.sloppyPush * sloppy;
    this.brakeLag = this.A.sloppyReaction * sloppy;
    this.steerLag = this.brakeLag * this.A.sloppySteerLag;
    this.wobble = this.A.sloppySteer * sloppy;
    this.overconfidence = 1 + this.A.sloppyOverconfidence * sloppy;
    this.misjudge = this.A.sloppyLanding * sloppy;
    this.shortSight = 1 - this.A.sloppyLook * sloppy;
    this.slideLate = this.A.slideLate * sloppy;
    this.slideCatch = 1 - this.A.slideMiss * sloppy;
    this.speedUp = timid > 0 ? this.A.timidSpeedUp / timid : Infinity;
    this.cruiseSpeed = bold >= 1 ? Infinity : this.A.cruiseSpeed;
    this.racing = style.racing ?? false;
    this.level = { bold, precise };
    this.woods = new WoodsPlanner(
      (x, z, clearance) => !this.obstacles.blocking(x, z, clearance),
      (x, z) => field.height(x, z),
      (x, z) => this.open(x, z),
    );
  }

  /** The way out of the wood it's following, for the debug view. */
  get woodsPath(): readonly PathPoint[] | null {
    return this.forest ? this.path : null;
  }

  /** Whether another car has stood in its way for a while (see AI.blockAhead): a driver would honk. */
  get blocked(): boolean {
    return this.blockedFor > this.A.blockAfter;
  }

  /** Whether a car whose middle is at `at` stands right in front of this one, at `pos` (see AI.blockAhead). */
  private inFront(pos: THREE.Vector3, at: THREE.Vector3): boolean {
    const dx = at.x - pos.x;
    const dz = at.z - pos.z;
    const along = dx * _fwd.x + dz * _fwd.z;
    return along > 0 && along < this.A.blockAhead && Math.abs(dx * _fwd.z - dz * _fwd.x) < this.A.blockWidth;
  }

  /** @param others the other cars (the player's included) */
  update(dt: number, car: Car, others: readonly Car[]): AiDecision {
    this.learnFooting(dt, car);
    const decided = this.decide(dt, car, others);
    const decision = this.steerLag > 0 ? { ...decided, input: this.late(decided) } : decided;
    // In the air it holds the brake only to pitch the nose (see CarInput.airUp): what counts is
    // whether it was braking when it left the ground.
    if (car.groundedWheels > 0) this.lastBrake = decision.input.brake;
    if (this.trace && (decision.reset || decision.newCar)) this.trace.forgetStep();
    if (this.trace && (this.trace.driveDue() || decision.reset || decision.newCar)) this.traceDrive(this.trace, car, decision);
    return decision;
  }

  /**
   * What a late driver does now (see AI.sloppyReaction): the brake no
   * further down than it decided `brakeLag` s ago, nor than it decides now (late to brake, quick
   * to ease off); the throttle as it decides now; the steering (and the lining up in the air) as
   * it decided `steerLag` s ago. A reset or a new car starts it afresh.
   */
  private late(decision: AiDecision): CarInput {
    const q = this.decided;
    if (decision.reset || decision.newCar) q.length = 0;
    q.push({ t: this.time, input: decision.input });
    while (q.length > 1 && q[1].t <= this.time - Math.max(this.brakeLag, this.steerLag)) q.shift();
    const decidedAgo = (lag: number): CarInput => {
      let input = q[0].input;
      for (const d of q) {
        if (d.t > this.time - lag) break;
        input = d.input;
      }
      return input;
    };
    const now = decision.input;
    const then = decidedAgo(this.brakeLag);
    const steering = decidedAgo(this.steerLag);
    return {
      ...then,
      throttle: now.throttle,
      brake: Math.min(then.brake, now.brake),
      steer: steering.steer,
      airUp: steering.airUp,
    };
  }

  /** How hard the car slowed since the step before, if it was braking hard then (see AI.brakeSeenTime), and how much of the time it's on the ground (see AI.groundShareTime). */
  private learnFooting(dt: number, car: Car): void {
    const A = this.A;
    const speed = car.velocity.length();
    const tyres = A.brakeDecel * car.grip;
    this.groundShare += ((car.groundedWheels > 0 ? 1 : 0) - this.groundShare) * Math.min(1, dt / A.groundShareTime);
    if (dt > 0 && this.lastBrake >= A.brakeSeenHard && this.lastSpeed > A.brakeSeenFrom) {
      // A knock slows it far more than braking does: at most what the tyres can.
      const slowed = THREE.MathUtils.clamp((this.lastSpeed - speed) / dt, -GRAVITY, tyres);
      const seen = this.brakeSeen ?? tyres;
      this.brakeSeen = seen + (slowed - seen) * Math.min(1, dt / A.brakeSeenTime);
    } else if (this.brakeSeen !== null) this.brakeSeen += (tyres - this.brakeSeen) * Math.min(1, dt / A.brakeSeenFade);
    this.lastSpeed = speed;
  }

  /** An imprecise driver's drift off its line now (see AI.sloppySteer), `dt` s on. */
  private wobbleNow(dt: number): number {
    if (this.wobble === 0) return 0;
    const A = this.A;
    this.driftTimer -= dt;
    if (this.driftTimer <= 0) {
      this.driftTimer = A.sloppyDrift[0] + Math.random() * (A.sloppyDrift[1] - A.sloppyDrift[0]);
      this.driftTo = Math.random() < A.sloppyDriftChance ? Math.random() * 2 - 1 : 0;
    }
    this.drift += (this.driftTo - this.drift) * Math.min(1, dt / A.sloppyWobble);
    return this.wobble * this.drift;
  }

  /** The braking to count on: `a` m/s², or less if that's more than it has found it gets (see AI.brakeSeenTime); more if it's imprecise (see AI.sloppyOverconfidence). */
  private braking(a: number): number {
    const found = this.brakeSeen === null ? a : Math.min(a, Math.max(this.A.brakeSeenMin, this.brakeSeen));
    return found * this.overconfidence;
  }

  /** Dev: a drive record of the car and what it just decided (see AiTrace). */
  private traceDrive(trace: AiTrace, car: Car, decision: AiDecision): void {
    const p = car.position;
    const v = car.velocity;
    _fwd.set(0, 0, -1).applyQuaternion(car.model.root.quaternion);
    const { throttle, brake, steer } = decision.input;
    trace.push({
      t: trace.now,
      kind: 'drive',
      x: r2(p.x),
      y: r2(p.y),
      z: r2(p.z),
      speed: r2(Math.hypot(v.x, v.z)),
      facing: r2(Math.atan2(-_fwd.x, -_fwd.z)),
      steerFor: r2(this.chosenYaw),
      route: r2(this.routeYaw),
      target: r2(this.targetSpeed),
      throttle: r2(throttle),
      brake: r2(brake),
      steer: r2(steer),
      doing: this.doing,
      forest: this.forest,
      integrity: r2(car.integrity),
      braking: this.brakeSeen === null ? null : r2(this.brakeSeen),
      ...(decision.reset ? { reset: true } : {}),
      ...(decision.newCar ? { newCar: true } : {}),
    });
  }

  private decide(dt: number, car: Car, others: readonly Car[]): AiDecision {
    this.time += dt;
    this.tabooLeft = Math.max(0, this.tabooLeft - dt);
    this.escape = Math.max(0, this.escape - dt);
    this.turnWait = Math.max(0, this.turnWait - dt);
    if (this.debug) this.debug.limit = null;
    const q = car.model.root.quaternion;
    _fwd.set(0, 0, -1).applyQuaternion(q);
    _up.set(0, 1, 0).applyQuaternion(q);
    const pos = car.position;
    const speed = car.forwardSpeed;
    const idle: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    const inTheWay = car.engineAlive && Math.abs(speed) < this.A.blockSpeed && others.some((other) => this.inFront(pos, other.position));
    this.blockedFor = inTheWay ? this.blockedFor + dt : 0;

    // Engine dead: ask for a new car (see AI.brokenTime).
    const moving = car.velocity.length();
    this.wrecked = !car.engineAlive ? this.wrecked + dt : 0;
    // On lost wheels: a while to limp on, then a new car unless it's going well (see AI.limp).
    if (car.wheelsLost !== this.wheelsLost) {
      this.wheelsLost = car.wheelsLost;
      this.limping = 0;
    } else this.limping += dt;
    const limp = this.wheelsLost > 0 ? this.A.limp[Math.min(this.wheelsLost, this.A.limp.length) - 1] : null;
    if ((this.wrecked > this.A.brokenTime && car.groundedWheels > 0) || (limp && this.limping > limp.after && moving < limp.speed)) {
      this.wrecked = 0;
      this.manoeuvre = null;
      this.escape = 0;
      this.madeProgress(pos);
      return { input: idle, reset: false, newCar: true };
    }

    // Upside down or on its side and not getting anywhere: reset.
    this.flipped = _up.y < 0.3 && car.velocity.length() < 3 ? this.flipped + dt : 0;
    if (this.flipped > this.A.flippedTime) {
      this.flipped = 0;
      this.manoeuvre = null;
      this.madeProgress(pos);
      return { input: idle, reset: true };
    }

    // Hung up on something with no wheel down, going nowhere: reset.
    this.hung = car.groundedWheels === 0 && moving < this.A.stillSpeed ? this.hung + dt : 0;
    if (this.hung > this.A.hungTime) {
      this.hung = 0;
      this.manoeuvre = null;
      this.madeProgress(pos);
      this.trace?.event('hung up with no wheel down: back on its wheels', pos);
      return { input: idle, reset: true };
    }

    // Airborne: turn to land flat on the ground where it comes down (or level to its flight path,
    // as holding S does, with no ground in sight). Flying isn't being stuck.
    if (car.groundedWheels === 0) {
      this.madeProgress(pos);
      this.tipped = 0;
      const airUp = this.landing(pos, car.velocity) ?? undefined;
      // An imprecise driver lines up off by this flight's error (see AI.sloppyLanding).
      if (this.misjudge > 0) {
        if (!this.landTilt) {
          const across = Math.random() * Math.PI * 2;
          this.landTilt = new THREE.Quaternion().setFromAxisAngle(_tiltAxis.set(Math.cos(across), 0, Math.sin(across)), Math.random() * this.misjudge);
        }
        airUp?.applyQuaternion(this.landTilt);
      }
      this.doing = airUp ? 'in the air: lining up to land' : 'in the air: levelling';
      if (this.debug) {
        this.debug.reason = this.doing;
        this.debug.fan.length = 0;
      }
      return { input: { ...idle, brake: 1, airUp }, reset: false };
    }

    this.landTilt = null;
    const carYaw = Math.atan2(-_fwd.x, -_fwd.z);
    // Getting loose: backing out, then driving out, each step looked over first.
    if (this.manoeuvre) {
      const decision = this.loosen(dt, car, pos, carYaw);
      if (decision) return decision;
    }

    this.routeTimer -= dt;
    if (this.routeTimer <= 0) {
      this.routeTimer = this.A.routeEvery;
      this.hidden.clear();
      for (const other of others) {
        const o = other.position;
        const d = Math.hypot(o.x - pos.x, o.z - pos.z);
        if (d < this.A.companyRange && d >= this.A.personalSpace && !this.inSightOf(pos, o.x, o.z)) this.hidden.add(other);
      }
      const trees = this.obstacles.treesWithin(pos.x, pos.z, this.A.forestRadius);
      this.treeCap = this.treeLimit(pos, car.velocity, trees, 0);
      this.woodsCap = this.treeLimit(pos, car.velocity, trees, this.A.woodsFrom);
      const crowded = trees >= (this.forest ? this.A.forestExit : this.A.forestEnter);
      this.forest = crowded && !this.clearWay(pos);
      if (this.forest) {
        this.cairn = null;
        this.planWayOut(pos);
      } else {
        this.path = null;
        this.pickCairn(pos);
        this.planRoute(pos, car.velocity.length());
      }
    }

    // In the wood with a way out: follow it, first backing and turning to face it if it lies behind,
    // or off to the side with the nose against a trunk (see AI.pinnedSpeed).
    let { way, behind, pinned } = this.wayOut(pos, carYaw, speed);
    // Before turning round for it, a way planned a while back is planned again from here: the car
    // may have run on past where it started (see AI.pathFresh).
    if ((behind || pinned) && this.time - this.pathPlanned > this.A.pathFresh) {
      this.planWayOut(pos);
      ({ way, behind, pinned } = this.wayOut(pos, carYaw, speed));
    }
    // Swinging round at speed would throw it into the trunks: straight on, braking, first.
    if (behind && Math.abs(speed) > this.A.pathTurnSpeed) {
      this.madeProgress(pos);
      return { input: { ...idle, brake: speed > 0 ? 1 : 0, throttle: speed < 0 ? 1 : 0 }, reset: false };
    }
    if ((behind || pinned) && this.turnWait <= 0) {
      this.turnWait = this.A.pathTurnEvery;
      this.trace?.event(behind ? 'way out lies behind: backing and turning to face it' : 'nose against a trunk: backing and turning to its way out', pos);
      this.routeYaw = way!.yaw;
      const plan = this.planEscape(car, pos, carYaw, this.A.maxBack, this.A.exitPath, way!.to);
      if (plan) {
        this.manoeuvre = plan;
        this.replanned = 0;
        const decision = this.loosen(0, car, pos, carYaw);
        if (decision) return decision;
      }
    }

    const company = this.companyBearings(pos, others);
    const forest = this.forest;
    const look = forest ? this.A.forestLook : Math.min(this.A.lookMax, this.A.lookBase + Math.max(0, speed) * this.A.lookPerSpeed) * this.shortSight;
    const step = forest ? this.A.forestStep : this.A.sampleStep;
    let clearance = forest ? this.A.forestTreeClearance : this.A.clearance + Math.max(0, speed) * this.A.clearancePerSpeed;
    // Already that close to a trunk: what it has, less a step, so headings into it are blocked and those away clear.
    if (this.obstacles.blocking(pos.x, pos.z, clearance, this.cairn ?? undefined)) {
      while (clearance > this.A.clearanceMin && this.obstacles.blocking(pos.x, pos.z, clearance, this.cairn ?? undefined)) clearance -= this.A.clearanceStep;
      clearance = Math.max(this.A.clearanceMin, clearance - this.A.clearanceStep);
    }
    // On open ground, each heading along the turn onto it from the way the car is going (see AI.swerveGrip).
    const v = car.velocity;
    const level = Math.hypot(v.x, v.z);
    const from = forest || level < 2 ? carYaw : Math.atan2(-v.x, -v.z);
    const curve = forest ? Infinity : this.turnCurve(car, level);
    const candidates = forest ? this.A.forestCandidates : this.A.candidates;
    const spread = this.escape > 0 ? this.A.escapeSpread : forest ? this.A.forestSpread : this.A.spread;
    const costTree = forest ? this.A.costForestTree : this.A.costTree;
    const costTurn = forest ? this.A.costForestTurn : this.A.costTurn;
    // The way lost by going off to the side counts where crests do; not getting loose, which may take any way.
    const costLostWay = forest || this.escape > 0 ? 0 : this.A.costCrest;
    // Faster where the tyres grip.
    const grip = car.grip;
    const gripScale = Math.pow(grip, this.A.gripSpeed);
    const cruise = Math.min(this.cruiseSpeed * gripScale, car.cfg.engine.maxSpeed);
    // Crests cost a heading out on open ground only, worked out a few times a second.
    this.crestTimer -= dt;
    const crests = !forest && !way;
    const recrest = crests && this.crestTimer <= 0;
    if (recrest) this.crestTimer = this.A.crestEvery;
    let bestYaw = way ? way.yaw : this.routeYaw;
    let bestCost = Infinity;
    let bestTreeDist = Infinity;
    let bestHitDist = Infinity;
    const debug = this.debug;
    if (debug) {
      debug.fan.length = 0;
      debug.fanFrom = from;
      debug.fanCurve = curve;
      debug.look = look;
    }
    for (let i = 0; i < (way ? 0 : candidates); i++) {
      const off = -spread + (2 * spread * i) / (candidates - 1);
      const yaw = wrapAngle(this.routeYaw + off);
      const treeDist = this.firstTreeOnTurn(pos, from, yaw, curve, look, step, clearance);
      // Nothing comes within the hit clearance before something comes within the wider one.
      const hitDist = !forest && treeDist < look ? this.firstTreeOnTurn(pos, from, yaw, curve, look, this.A.hitStep, Math.min(clearance, this.A.hitClearance), treeDist - step) : Infinity;
      if (recrest) this.crestCosts[i] = this.crestCost(car, pos, yaw, cruise);
      const crestCost = crests ? (this.crestCosts[i] ?? 0) : 0;
      debug?.fan.push({ yaw, clear: Math.min(treeDist, look), bumpy: crestCost > 0 });
      const cost =
        Math.abs(off) * this.A.costOffRoute +
        (1 - Math.cos(off)) * costLostWay +
        Math.abs(wrapAngle(yaw - carYaw)) * costTurn +
        (treeDist < look ? ((look - treeDist) / look) * costTree : 0) +
        (hitDist < look ? ((look - hitDist) / look) * this.A.costHit : 0) +
        crestCost +
        this.companyCost(yaw, company) +
        this.tabooCost(yaw);
      if (cost < bestCost) {
        bestCost = cost;
        bestYaw = yaw;
        bestTreeDist = treeDist;
        bestHitDist = hitDist;
      }
    }
    this.doing = this.escape > 0 ? 'escaping, any way it can' : way ? 'path out of the woods' : forest ? 'to open ground' : this.routeReason;
    if (debug) {
      debug.chosen = bestYaw;
      debug.route = this.routeYaw;
      debug.cairn = this.cairn && { x: this.cairn.x, z: this.cairn.z };
      debug.company.length = 0;
      for (const other of others) {
        const o = other.position;
        const d = Math.hypot(o.x - pos.x, o.z - pos.z);
        if (d >= this.A.companyRange || d < 0.1 || this.hidden.has(other)) continue;
        debug.company.push({ x: o.x, z: o.z, pull: d < this.A.personalSpace ? -(1 - d / this.A.personalSpace) : 1 - d / this.A.companyRange });
      }
    }

    // Sliding: catch it first, steering the way it's moving (see AI.slideFrom).
    const slide = level > this.A.slideSpeed ? wrapAngle(Math.atan2(-v.x, -v.z) - carYaw) : 0;
    const catching =
      Math.abs(slide) < Math.PI / 2 ? THREE.MathUtils.smoothstep(Math.abs(slide), this.A.slideFrom + this.slideLate, this.A.slideFull + this.slideLate) * this.slideCatch : 0;
    const error = THREE.MathUtils.lerp(wrapAngle(bestYaw - carYaw), slide, catching);
    // Yaw here turns toward −x from −z, as the body's spin about +y does.
    const turning = car.body.angvel().y;
    const steer = THREE.MathUtils.clamp((error - turning * this.A.steerDamp) * this.A.steerGain + this.wobbleNow(dt), -1, 1);

    // Slow in time for what lies ahead.
    const limit = this.speedLimit(car, pos, bestYaw, cruise, bestTreeDist, bestHitDist, others);
    // Taken at its boldness's share (see AI.limitScale), and an imprecise driver's push (see AI.sloppyPush).
    limit.speed *= this.A.limitScale * this.push;
    limit.there *= this.A.limitScale * this.push;
    let target = Math.min(cruise, limit.speed);
    // Among many trees: slowly, creeping past a trunk close ahead or round a bend in its path.
    const creep = way ? way.bend > this.A.pathBend : bestTreeDist < this.A.forestCaution;
    if (forest) target = Math.min(target, creep ? this.A.forestCreep : this.A.forestSpeed * gripScale);
    // A timid driver picks up speed gently, from the speed it's at (see AI.timidSpeedUp).
    if (this.speedUp < Infinity) {
      const going = Math.max(0, speed);
      this.pace = Math.min(target, Math.min(this.pace ?? going, going + this.A.throttleBand) + this.speedUp * dt);
      target = this.pace;
    }
    // Crests keep the usual margin, as gravity pulls it on past them.
    const careful = forest || (limit.speed < cruise && limit.why !== 'crest');
    const margin = careful ? this.A.carefulMargin : this.A.brakeMargin;
    const input: CarInput = {
      throttle: THREE.MathUtils.clamp((target - speed) / this.A.throttleBand, 0, 1) * (1 - catching),
      brake: THREE.MathUtils.clamp((speed - target - margin) / this.A.brakeBand, 0, 1) * (1 - this.A.slideBrakeCut * catching),
      steer,
      handbrake: false,
    };
    // Turned round: reverse round, swinging the nose to the way it wants to go, rather than drive
    // on up the slope to turn (see AI.jTurnFrom).
    const turnedRound = Math.abs(error) > (this.jTurning > 0 ? this.A.jTurnTo : this.A.jTurnFrom);
    const jTurn = !forest && turnedRound && speed < this.A.jTurnForward && this.time > this.jTurnAgain;
    // Backing would get it nowhere: a trunk at its tail, or it has stalled.
    const backedUp =
      jTurn &&
      ((this.jTurning > this.A.jTurnStall && Math.abs(speed) < this.A.stillSpeed) ||
        this.firstTree(pos, carYaw + Math.PI, this.A.noseReach, 0.25, this.A.noseClearance) < Infinity);
    if (backedUp) this.jTurnAgain = this.time + this.A.jTurnWait;
    if (jTurn && !backedUp) {
      this.jTurning += dt;
      if (this.jTurning > this.A.jTurnMax) this.jTurnAgain = this.time + this.A.jTurnWait;
      // Backing, the steering turns it the other way.
      Object.assign(input, { throttle: 0, brake: 1, steer: -Math.sign(error) });
      this.doing = 'turned round: reversing round';
    } else this.jTurning = 0;
    if (backedUp) this.trace?.event('reversing round would get nowhere: turning forward', pos);
    // Up on one side's wheels: steer toward the side still down and lift off, to drop back on all four.
    const side = car.onOneSide;
    this.tipped = side !== 0 ? this.tipped + dt : 0;
    const tipping = this.tipped > this.A.tipAfter;
    if (tipping) {
      input.steer = -side;
      input.throttle = 0;
    }
    if (tipping) this.doing += ' · on two wheels: steering into it';
    const held = !forest && limit.why !== null && limit.speed < cruise;
    if (held) this.doing += ` · ${input.brake > 0 ? 'braking' : 'slow'} for ${limit.why}`;
    this.chosenYaw = bestYaw;
    this.targetSpeed = target;
    if (debug) {
      debug.reason = this.doing;
      debug.limit = held ? { x: pos.x - Math.sin(bestYaw) * limit.at, z: pos.z - Math.cos(bestYaw) * limit.at, speed: limit.there, why: limit.why! } : null;
    }

    // Stuck: pushing without getting anywhere.
    if (input.throttle === 0 || pos.distanceTo(this.anchor) > this.A.stuckProgress) this.madeProgress(pos);
    else this.sinceProgress += dt;
    if (this.sinceProgress > this.A.stuckTime) return this.stuck(car, pos, carYaw, input);
    return { input, reset: false };
  }

  /**
   * Got stuck. It shuns the heading that got it stuck and plans a way loose (see planEscape),
   * reversing further from the second attempt; the third also drives off any way it can for a
   * while, across the slope too. With no way loose, or on the fourth attempt in the same spot, it
   * goes back on its wheels where it is, facing the most open way.
   */
  private stuck(car: Car, pos: THREE.Vector3, yaw: number, input: CarInput): AiDecision {
    const again = this.time - this.stuckWhen < this.A.stuckMemory && pos.distanceTo(this.stuckAt) < this.A.stuckArea;
    this.attempts = again ? this.attempts + 1 : 1;
    this.stuckAt.copy(pos);
    this.stuckWhen = this.time;
    this.madeProgress(pos);
    // Whatever it tries, it stops going for the heading that got it stuck.
    this.tabooYaw = yaw;
    this.tabooWidth = this.A.tabooWidth + this.A.tabooGrowth * (this.attempts - 1);
    this.tabooLeft = this.A.tabooTime;
    this.trace?.event(`stuck (attempt ${this.attempts})`, pos);
    if (this.attempts >= 4) return this.giveUp(pos, input);
    // A cairn it keeps getting stuck going for isn't worth it.
    if (this.attempts >= 2) this.cairn = null;
    // Counted from now, so it runs on after getting loose.
    if (this.attempts >= 3) this.escape = this.A.reverseTime + this.A.outTime + this.A.escapeTime;
    this.replanned = 0;
    const plan = this.planEscape(car, pos, yaw, this.attempts >= 2 ? this.A.maxBackLater : this.A.maxBack);
    if (!plan) return this.giveUp(pos, input);
    this.manoeuvre = plan;
    return this.loosen(0, car, pos, yaw) ?? { input, reset: false };
  }

  /** No way loose: back on its wheels where it is, facing the most open way. */
  private giveUp(pos: THREE.Vector3, input: CarInput): AiDecision {
    this.attempts = 0;
    this.cairn = null;
    this.manoeuvre = null;
    const to = { x: pos.x, z: pos.z, yaw: this.openestYaw(pos) };
    this.routeYaw = to.yaw;
    this.trace?.event('gave up: back on its wheels where it is, facing the most open way', pos);
    return { input, reset: true, resetTo: to };
  }

  /**
   * One step of getting loose. Backing out: along the planned arc until it has reversed far
   * enough, sees a trunk close behind, stalls or runs out of time; then it looks over the ways out
   * from where it actually is, and drives out along the best (or plans another reverse, or gives
   * up as stuck). Driving out: creeping along that arc until it has gone far enough or faces the
   * way out, which it then holds for a moment. Null when it's done and normal driving takes over.
   */
  private loosen(dt: number, car: Car, pos: THREE.Vector3, yaw: number): AiDecision | null {
    const m = this.manoeuvre!;
    const A = this.A;
    m.time += dt;
    this.doing = m.phase === 'back' ? 'getting loose: backing' : 'getting loose: driving out';
    if (this.debug) {
      this.debug.reason = this.doing;
      this.debug.fan.length = 0;
    }
    const idle: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    if (m.phase === 'back' && m.back2 > 0 && pos.distanceTo(m.from) >= m.back) {
      // On to the reverse's second part, steering the other way.
      Object.assign(m, { back: m.back2, backSteer: m.backSteer2, back2: 0, time: 0 });
      m.from.copy(pos);
    }
    const moved = pos.distanceTo(m.from);
    if (m.phase === 'back') {
      // Its tail, and a little further back: stop before backing into a trunk.
      const tail = FOOTPRINT.circles[FOOTPRINT.circles.length - 1] + A.backLookout;
      const behind = circleBlocked(this.obstacles, pos.x, pos.z, yaw, tail, FOOTPRINT.clearance * 0.8);
      const stalled = m.time > A.reverseStall && moved < A.reverseStallProgress;
      if (moved < m.back && !behind && !stalled && m.time < A.reverseTime) {
        return { input: { ...idle, brake: 1, steer: m.backSteer }, reset: false };
      }
      // Look over the ways out from where it actually ended up.
      const out = this.bestOut(car, pos.x, pos.z, yaw, m.routeWeight, m.aim);
      if (!out || out.clear < A.minOut) {
        if (this.replanned++ < A.replans) {
          const again = this.planEscape(car, pos, yaw, A.maxBackLater, m.routeWeight, m.aim);
          if (again) {
            this.manoeuvre = again;
            return this.loosen(0, car, pos, yaw);
          }
        }
        this.manoeuvre = null;
        return this.stuck(car, pos, yaw, idle);
      }
      Object.assign(m, { phase: 'out', outSteer: out.steer, exitYaw: out.exitYaw, out: Math.min(A.outDistance, out.clear * 0.8), time: 0 });
      m.from.copy(pos);
      this.madeProgress(pos);
      return this.loosen(0, car, pos, yaw);
    }
    // Driving out: along the arc, then straighten onto the way out.
    const facing = Math.abs(wrapAngle(m.exitYaw - yaw)) < 0.15;
    if (moved < m.out && !facing && m.time < A.outTime) {
      const speed = car.forwardSpeed;
      const input: CarInput = { throttle: speed < A.outSpeed ? 1 : 0, brake: speed > A.outSpeed + 2 ? 1 : 0, steer: m.outSteer, handbrake: false };
      if (pos.distanceTo(this.anchor) > A.stuckProgress) this.madeProgress(pos);
      else this.sinceProgress += dt;
      if (this.sinceProgress > A.stuckTime) {
        this.manoeuvre = null;
        return this.stuck(car, pos, yaw, input);
      }
      return { input, reset: false };
    }
    this.manoeuvre = null;
    const backwards = Math.abs(wrapAngle(m.exitYaw - this.routeYaw)) > Math.PI / 2 && this.escape <= 0;
    this.routeYaw = m.exitYaw;
    this.routeTimer = backwards ? 0 : A.exitHold;
    this.madeProgress(pos);
    return null;
  }

  /**
   * Plans a way loose from (pos, yaw): a reverse (or none) and the arc to drive out along. Each
   * reversing arc runs until its tail would touch a trunk; from points along it, the forward arcs
   * are looked over (see bestOut), and the best pair wins, shorter reverses preferred. A reverse can
   * also swap its steering partway (see AI.swapStops). With its tail against a trunk it can't
   * reverse at all (nor drive out forwards with its nose against one: see bestOut, nor while its
   * body touches a trunk or boulder anywhere: the footprint's circles leave gaps along the sides,
   * and pulling away there scrapes along it). Null if no way out runs clear far enough. `routeWeight`: how much heading the route's way counts, and
   * `aim` the point on its path it's getting loose toward, if any (see bestOut).
   */
  private planEscape(car: Car, pos: THREE.Vector3, yaw: number, maxBack: number, routeWeight = this.A.exitRoute, aim: Aim | null = null): Manoeuvre | null {
    const A = this.A;
    const pick: { best: { score: number; back: number; backSteer: number; back2: number; backSteer2: number } | null } = { best: null };
    const consider = (pose: { x: number; z: number; yaw: number }, back: number, backSteer: number, back2: number, backSteer2: number) => {
      const out = this.bestOut(car, pose.x, pose.z, pose.yaw, routeWeight, aim);
      if (!out || out.clear < A.minOut) return;
      const score = out.score - A.costBack * (back + back2);
      if (!pick.best || score > pick.best.score) pick.best = { score, back, backSteer, back2, backSteer2 };
    };
    // Driving straight out, without reversing, if a way is open and it isn't up against anything.
    const against = car.stepSample().touching.some((t) => t.surface === 'tree' || t.surface === 'rock');
    if (!against) consider({ x: pos.x, z: pos.z, yaw }, 0, 0, 0, 0);
    const F = FOOTPRINT.circles;
    const tailAgainst = circleBlocked(this.obstacles, pos.x, pos.z, yaw, F[F.length - 1]);
    for (const backSteer of tailAgainst ? [] : A.backSteers) {
      this.backArc(car, { x: pos.x, z: pos.z, yaw }, this.armed(pos.x, pos.z, yaw), backSteer, maxBack, (pose, armed, d) => {
        consider(pose, d, backSteer, 0, 0);
        if (backSteer === 0 || !A.swapStops.includes(d)) return;
        this.backArc(car, { ...pose }, [...armed], -backSteer, maxBack - d, (then, _, d2) => consider(then, d, backSteer, d2, -backSteer));
      });
    }
    const best = pick.best;
    if (!best) return null;
    return { phase: 'back', ...best, outSteer: 0, exitYaw: yaw, out: 0, from: pos.clone(), time: 0, routeWeight, aim };
  }

  /**
   * Backs `pose` along the arc at `steer` until the body (`armed`, see footprintBlocked) would touch
   * a trunk or the ground behind it is too steep, out to `maxBack` m, calling `visit` at each of
   * AI.backStops on the way (with the pose and arming there, and how far it has backed).
   */
  private backArc(
    car: Car,
    pose: { x: number; z: number; yaw: number },
    armed: number[],
    steer: number,
    maxBack: number,
    visit: (pose: { x: number; z: number; yaw: number }, armed: number[], d: number) => void,
  ): void {
    const A = this.A;
    let stop = 0;
    for (let d = A.backStep; d <= maxBack + 1e-6 && stop < A.backStops.length; d += A.backStep) {
      this.advance(car, pose, -A.backStep, steer, Math.PI);
      if (this.footprintBlocked(pose.x, pose.z, pose.yaw, armed) || this.tooSteep(pose.x, pose.z, pose.yaw, -1)) return;
      if (Math.abs(d - A.backStops[stop]) > 1e-6) continue;
      stop++;
      visit(pose, armed, d);
    }
  }

  /**
   * The best arc to drive off along from (x, z, yaw): each of AI.outSteers held until it has
   * turned AI.outTurn (or, turning toward the route's way, just to it), then straight, as far as it runs clear (up to AI.outLength). It scores that
   * run, how well it ends up heading the route's way (× `routeWeight`), and none toward the shunned
   * heading. Getting loose toward `aim` (a point on its path out of the woods), the route's way is
   * the way to it from (x, z), and its run counts only as far as it drives out (AI.outDistance). Null with its nose against a
   * trunk: pulling on would only push into it (the body's other circles may start against one, and
   * count once they've come clear).
   */
  private bestOut(car: Car, x: number, z: number, yaw: number, routeWeight: number, aim: Aim | null = null): { steer: number; clear: number; exitYaw: number; score: number } | null {
    const A = this.A;
    if (circleBlocked(this.obstacles, x, z, yaw, FOOTPRINT.circles[0])) return null;
    let best: { steer: number; clear: number; exitYaw: number; score: number } | null = null;
    const routeYaw = aim ? Math.atan2(-(aim.x - x), -(aim.z - z)) : this.routeYaw;
    const enough = aim ? A.outDistance : A.outLength;
    const toRoute = wrapAngle(routeYaw - yaw);
    for (const steer of A.outSteers) {
      // Turning toward the route's way, it may also stop turning once it heads that way.
      const turns = steer !== 0 && Math.sign(steer) === Math.sign(toRoute) && Math.abs(toRoute) < A.outTurn ? [Math.abs(toRoute), A.outTurn] : [A.outTurn];
      for (const turn of turns) {
        const armed = this.armed(x, z, yaw);
        const pose = { x, z, yaw };
        let clear = 0;
        for (let d = A.outStep; d <= A.outLength + 1e-6; d += A.outStep) {
          this.advance(car, pose, A.outStep, steer, turn, yaw);
          if (this.footprintBlocked(pose.x, pose.z, pose.yaw, armed) || this.tooSteep(pose.x, pose.z, pose.yaw, 1)) break;
          clear = d;
        }
        const score = Math.min(clear, enough) + routeWeight * Math.cos(wrapAngle(pose.yaw - routeYaw)) - this.tabooCost(pose.yaw);
        if (!best || score > best.score) best = { steer, clear, exitYaw: pose.yaw, score };
      }
    }
    return best;
  }

  /**
   * Moves `pose` `ds` m along (negative: backwards) with the steering at `steer` (−1..1), the car's
   * full lock and wheelbase giving the turn; it stops turning once `turn` rad from `fromYaw`.
   */
  private advance(car: Car, pose: { x: number; z: number; yaw: number }, ds: number, steer: number, turn: number, fromYaw = pose.yaw): void {
    const W = car.cfg.wheels;
    const wheelbase = W.rearZ - W.frontZ;
    if (Math.abs(wrapAngle(pose.yaw - fromYaw)) < turn) pose.yaw += (Math.tan(steer * car.cfg.steering.maxAngle) / wheelbase) * ds;
    pose.x += -Math.sin(pose.yaw) * ds;
    pose.z += -Math.cos(pose.yaw) * ds;
  }

  /**
   * How far each of the body's circles (FOOTPRINT) keeps off the trunks on an arc from (x, z, yaw):
   * its clearance plus AI.planMargin, or as much of the margin as it has there (see AI.planMarginStep);
   * 0 for one already against a trunk, which doesn't count until it's off it.
   */
  private armed(x: number, z: number, yaw: number): number[] {
    const A = this.A;
    const base = FOOTPRINT.clearance;
    return FOOTPRINT.circles.map((local) => {
      for (let m = A.planMargin; m > -1e-6; m -= A.planMarginStep) {
        if (!circleBlocked(this.obstacles, x, z, yaw, local, base + m)) return base + Math.max(0, m);
      }
      return 0;
    });
  }

  /**
   * Whether the body at (x, z, yaw) comes closer to a trunk than its circles keep (see armed),
   * arming those that have come clear (at no margin).
   */
  private footprintBlocked(x: number, z: number, yaw: number, armed: number[]): boolean {
    const F = FOOTPRINT.circles;
    for (let i = 0; i < F.length; i++) {
      if (armed[i] === 0) {
        if (!circleBlocked(this.obstacles, x, z, yaw, F[i])) armed[i] = FOOTPRINT.clearance;
      } else if (circleBlocked(this.obstacles, x, z, yaw, F[i], armed[i])) return true;
    }
    return false;
  }

  /**
   * Whether the ground at the body's leading edge (its nose going forward, `dir` 1; its tail
   * reversing, −1) rises more than AI.maxClimb per m the way it's going.
   */
  private tooSteep(x: number, z: number, yaw: number, dir: 1 | -1): boolean {
    const F = FOOTPRINT;
    const edge = dir > 0 ? F.circles[0] - F.clearance : F.circles[F.circles.length - 1] + F.clearance;
    const n = this.field.normal(x + Math.sin(yaw) * edge, z + Math.cos(yaw) * edge, _n, 1);
    const ux = -Math.sin(yaw) * dir;
    const uz = -Math.cos(yaw) * dir;
    return -(n.x * ux + n.z * uz) / n.y > this.A.maxClimb;
  }

  private madeProgress(pos: THREE.Vector3): void {
    this.anchor.copy(pos);
    this.sinceProgress = 0;
  }

  /** Keeps the cairn it's going for while it's in sight, or looks for a new one ahead in sight (see AI.goalSight); none while racing. */
  private pickCairn(pos: THREE.Vector3): void {
    const A = this.A;
    if (this.racing) {
      this.cairn = null;
      return;
    }
    const landmarks = this.field.landmarks;
    if (this.cairn) {
      this.cairnTime += A.routeEvery;
      const passed = this.cairn.z > pos.z + A.cairnPassed;
      const hidden = !this.inSightOf(pos, this.cairn.x, this.cairn.z, this.cairn);
      if (!landmarks.standing(this.cairn) || passed || hidden || this.cairnTime > A.cairnGiveUp) this.cairn = null;
      return;
    }
    const [near, far] = A.cairnRange;
    let best: Varde | null = null;
    let bestDist = Infinity;
    for (const v of landmarks.vardesWithin(pos.x - far, pos.z - far, 2 * far)) {
      const dx = v.x - pos.x;
      const dz = v.z - pos.z;
      const d = Math.hypot(dx, dz);
      if (d < near || d > far || d >= bestDist) continue;
      if (Math.abs(Math.atan2(-dx, -dz)) > A.cairnCone) continue;
      if (!this.inSightOf(pos, v.x, v.z, v)) continue;
      best = v;
      bestDist = d;
    }
    this.cairn = best;
    this.cairnTime = 0;
  }

  /** Plans the long-range route: the heading with the least forest, rock face and tipping slope ahead (or the cairn). */
  /** @param speed how fast the car's going (m/s): what it can roll up (see AI.climbFull) */
  private planRoute(pos: THREE.Vector3, speed: number): void {
    const A = this.A;
    const cairn = this.cairn;
    const cairnYaw = cairn ? Math.atan2(-(cairn.x - pos.x), -(cairn.z - pos.z)) : 0;
    const cairnDist = cairn ? Math.hypot(cairn.x - pos.x, cairn.z - pos.z) : Infinity;
    const spread = this.escape > 0 ? this.A.escapeSpread : A.routeSpread;
    let best = this.routeYaw;
    let bestCost = Infinity;
    let bestHazard = Infinity;
    let currentCost = Infinity;
    let currentHazard = Infinity;
    // The current route is weighed too, so it only changes for a clearly better one.
    const yaws = Array.from({ length: A.routeCandidates }, (_, i) => -spread + (2 * spread * i) / (A.routeCandidates - 1));
    yaws.push(this.routeYaw);
    if (cairn) yaws.push(cairnYaw);
    const parts: PathParts[] = [];
    const weighed: RouteCandidate[] | null = this.trace ? [] : null;
    const was = this.routeYaw;
    for (let i = 0; i < yaws.length; i++) {
      const yaw = yaws[i];
      const { cost: path, hazard, parts: through } = this.pathCost(pos, yaw, Math.min(A.routeRange, cairnDist), (speed * speed) / (2 * GRAVITY));
      parts.push(through);
      const taboo = this.tabooCost(yaw);
      const off = Math.abs(yaw) * A.costRouteOff * (cairn ? A.cairnDownhill : 1);
      const toCairn = cairn ? Math.abs(wrapAngle(yaw - cairnYaw)) * A.costCairn : 0;
      const cost = path + taboo + off + toCairn;
      weighed?.push({ yaw: r2(yaw), total: r2(cost), off: r2(off), trees: r2(through.trees), rock: r2(through.rock), tilt: r2(through.tilt), climb: r2(through.climb), taboo: r2(taboo), cairn: r2(toCairn) });
      if (i === A.routeCandidates) {
        currentCost = cost;
        currentHazard = hazard;
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = yaw;
        bestHazard = hazard;
      }
    }
    if (bestCost < currentCost - A.routeKeep) {
      this.routeYaw = best;
      this.hazardAt = bestHazard;
    } else this.hazardAt = currentHazard;
    if (this.debug || this.trace) this.routeReason = this.reasonFor(yaws, parts);
    if (this.trace && weighed) this.trace.push({ t: this.trace.now, kind: 'route', x: r2(pos.x), z: r2(pos.z), was: r2(was), chosen: r2(this.routeYaw), reason: this.routeReason, candidates: weighed });
  }

  /**
   * Why the route goes the way it does (see RouteReason): what costs straight downhill (the
   * candidate nearest it) more than the route's own heading, by the most.
   */
  private reasonFor(yaws: readonly number[], parts: readonly PathParts[]): RouteReason {
    if (this.cairn) return 'cairn';
    if (Math.abs(this.routeYaw) < 0.15) return 'downhill';
    const nearest = (target: number) => {
      let best = 0;
      for (let i = 1; i < yaws.length; i++) if (Math.abs(wrapAngle(yaws[i] - target)) < Math.abs(wrapAngle(yaws[best] - target))) best = i;
      return best;
    };
    const down = parts[nearest(0)];
    const route = parts[nearest(this.routeYaw)];
    const extra: [RouteReason, number][] = [
      ['round the trees', down.trees - route.trees],
      ['off rock', down.rock - route.rock],
      ['off side slope', down.tilt - route.tilt],
      ['round a hill', down.climb - route.climb],
      ['away from where it got stuck', this.tabooCost(0) - this.tabooCost(this.routeYaw)],
    ];
    extra.sort((a, b) => b[1] - a[1]);
    return extra[0][1] > 0 ? extra[0][0] : 'keeping its route';
  }

  /**
   * What heading `yaw` runs through out to `range` m (nearer counts more): forest, bare rock face,
   * side slopes that tip the car, ground rising more than `carry` m above where it is (see
   * AI.climbFull) and the highest hill (AI.hill); and how far along the first rock face or tipping slope is.
   */
  private pathCost(from: THREE.Vector3, yaw: number, range: number, carry: number): { cost: number; hazard: number; parts: PathParts } {
    const A = this.A;
    const dx = -Math.sin(yaw);
    const dz = -Math.cos(yaw);
    const parts: PathParts = { trees: 0, rock: 0, tilt: 0, climb: 0 };
    const ground = this.field.quickHeight(from.x, from.z) + carry;
    let weights = 0;
    let hazard = Infinity;
    let lowest = ground - carry;
    let hill = 0;
    for (let d = A.routeStep; d <= range; d += A.routeStep) {
      const x = from.x + dx * d;
      const z = from.z + dz * d;
      let trees = 0;
      for (const side of [-1, 0, 1]) {
        if (this.obstacles.blocking(x + dz * side * A.routeWidth, z - dx * side * A.routeWidth, A.routeClearance, this.cairn ?? undefined)) trees++;
      }
      const n = this.field.normal(x, z, _n, 1);
      // Sideways tilt: how much the ground leans across the way (the sine of the angle).
      const tilt = THREE.MathUtils.smoothstep(Math.abs(n.x * dz - n.z * dx), A.tiltFrom, A.tiltFull);
      const rock = 1 - THREE.MathUtils.smoothstep(n.y, A.rockFull, A.rockFrom);
      if ((rock > 0.5 || tilt > 0.5) && hazard === Infinity) hazard = d;
      const w = 1 - (0.5 * d) / A.routeRange;
      parts.trees += w * (trees / 3) * A.costRouteTrees;
      parts.rock += w * rock * A.costRouteRock;
      parts.tilt += w * tilt * A.costRouteTilt;
      const height = this.field.quickHeight(x, z);
      parts.climb += w * THREE.MathUtils.smoothstep(height - ground, 0, A.climbFull) * A.costRouteClimb;
      lowest = Math.min(lowest, height);
      hill = Math.max(hill, w * THREE.MathUtils.smoothstep(height - lowest, A.hill[0], A.hill[1]));
      weights += w;
    }
    if (weights > 0) {
      parts.trees /= weights;
      parts.rock /= weights;
      parts.tilt /= weights;
      parts.climb /= weights;
    }
    parts.climb += hill * A.costRouteHill;
    return { cost: parts.trees + parts.rock + parts.tilt + parts.climb, hazard, parts };
  }

  /** The heading round the car with the longest clear run, leaning toward its route: where a reset faces. */
  private openestYaw(pos: THREE.Vector3): number {
    let best = this.routeYaw;
    let bestScore = -Infinity;
    // Among many trees, with the closer look's narrower margin (a lane it can drive counts as clear).
    const clearance = this.forest ? this.A.forestTreeClearance : this.A.clearance;
    for (let i = 0; i < 24; i++) {
      const yaw = wrapAngle((i / 24) * Math.PI * 2);
      const clear = Math.min(30, this.firstTree(pos, yaw, 30, this.A.sampleStep, clearance));
      // Turning off the route (to open ground, or downhill) costs, not off downhill as such.
      const score = clear - Math.abs(wrapAngle(yaw - this.routeYaw)) * 4 - this.tabooCost(yaw) * 4;
      if (score > bestScore) {
        bestScore = score;
        best = yaw;
      }
    }
    return best;
  }

  /** Extra cost for heading toward the yaw that got it stuck, while that's still fresh. */
  private tabooCost(yaw: number): number {
    if (this.tabooLeft <= 0) return 0;
    const off = Math.abs(wrapAngle(yaw - this.tabooYaw));
    return off < this.tabooWidth ? (1 - off / this.tabooWidth) * this.A.costTaboo : 0;
  }

  /** Yaw toward each nearby car and how strongly it pulls (+) or pushes (−); cars out of sight for trees don't pull. */
  private companyBearings(from: THREE.Vector3, others: readonly Car[]): { yaw: number; pull: number }[] {
    const out: { yaw: number; pull: number }[] = [];
    for (const other of others) {
      const o = other.position;
      const dx = o.x - from.x;
      const dz = o.z - from.z;
      const d = Math.hypot(dx, dz);
      if (d >= this.A.companyRange || d < 0.1 || this.hidden.has(other)) continue;
      const pull = d < this.A.personalSpace ? -(1 - d / this.A.personalSpace) : 1 - d / this.A.companyRange;
      out.push({ yaw: Math.atan2(-dx, -dz), pull });
    }
    return out;
  }

  /** Lower for headings that point toward pulling cars (and away from pushing ones). */
  private companyCost(yaw: number, company: readonly { yaw: number; pull: number }[]): number {
    let cost = 0;
    for (const c of company) cost += (Math.abs(wrapAngle(yaw - c.yaw)) / Math.PI) * c.pull * this.A.costCompany;
    return cost;
  }

  /**
   * Whether no trunk or boulder comes within AI.goalSight m of the straight way from `from` to
   * (x, z), short of its last couple of m (the cairn `except` doesn't count).
   */
  private inSightOf(from: THREE.Vector3, x: number, z: number, except?: Varde): boolean {
    const dist = Math.hypot(x - from.x, z - from.z);
    for (let d = this.A.sampleStep; d < dist - 2; d += this.A.sampleStep) {
      const t = d / dist;
      if (this.obstacles.blocking(from.x + (x - from.x) * t, from.z + (z - from.z) * t, this.A.goalSight, except)) return false;
    }
    return true;
  }

  /** Whether any of the route's headings (see AI.routeCandidates) is clear of trunks for AI.forestClearAhead m. */
  private clearWay(pos: THREE.Vector3): boolean {
    const A = this.A;
    for (let i = 0; i < A.routeCandidates; i++) {
      const yaw = -A.routeSpread + (2 * A.routeSpread * i) / (A.routeCandidates - 1);
      if (this.firstTree(pos, yaw, A.forestClearAhead) === Infinity) return true;
    }
    return false;
  }

  /** How tightly (rad per m) the car can turn at `speed` m/s: its steering lock's, or what the tyres hold (AI.swerveGrip). */
  private turnCurve(car: Car, speed: number): number {
    const S = car.cfg.steering;
    const W = car.cfg.wheels;
    const lock = THREE.MathUtils.lerp(S.maxAngle, S.minAngle, Math.min(1, speed / S.fullSpeed));
    return Math.min(Math.tan(lock) / (W.rearZ - W.frontZ), (this.A.swerveGrip * car.grip * this.groundShare) / Math.max(1, speed * speed));
  }

  /**
   * Distance along the way onto heading `yaw` (see turnOnto) to the first tree or boulder within
   * `clearance` m of it, checked every `step` m from `start` m on (the cairn it's going for doesn't
   * count), or Infinity.
   */
  private firstTreeOnTurn(pos: THREE.Vector3, from: number, yaw: number, curve: number, look: number, step: number, clearance: number, start = 0): number {
    let hit = Infinity;
    turnOnto(pos.x, pos.z, from, yaw, curve, step, look, (x, z, d) => {
      if (d < start || !this.obstacles.blocking(x, z, clearance, this.cairn ?? undefined)) return false;
      hit = d;
      return true;
    });
    return hit;
  }

  /**
   * Distance along heading `yaw` to the first tree or boulder within `clearance` m of the way,
   * checked every `step` m (the cairn it's going for doesn't count), or Infinity.
   */
  private firstTree(from: THREE.Vector3, yaw: number, look: number, step = this.A.sampleStep, clearance = this.A.clearance): number {
    const dx = -Math.sin(yaw);
    const dz = -Math.cos(yaw);
    for (let d = step; d <= look; d += step) {
      if (this.obstacles.blocking(from.x + dx * d, from.z + dz * d, clearance, this.cairn ?? undefined)) return d;
    }
    return Infinity;
  }

  /**
   * The speed the trees allow (see AI.treeSpeeds): `here` of them round the car, and ahead the way
   * `velocity` goes along the ground, each spot's cap raised by what braking can take off before
   * it's there (on the slope down to it, see AI.woodsBrake). Spots with fewer than `from` trees don't count.
   */
  private treeLimit(pos: THREE.Vector3, velocity: THREE.Vector3, here: number, from: number): number {
    const A = this.A;
    const cap = (trees: number) => (trees < from ? Infinity : (A.treeSpeeds[trees] ?? A.forestSpeed));
    let limit = cap(here);
    const along = Math.hypot(velocity.x, velocity.z);
    if (along < 1) return limit;
    const dx = velocity.x / along;
    const dz = velocity.z / along;
    const here0 = this.field.quickHeight(pos.x, pos.z);
    const look = THREE.MathUtils.clamp((along * along) / (2 * this.braking(A.woodsBrake)), A.woodsLook, A.woodsLookMax);
    for (let d = A.woodsStep; d <= look; d += A.woodsStep) {
      const x = pos.x + dx * d;
      const z = pos.z + dz * d;
      const at = cap(this.obstacles.treesWithin(x, z, A.forestRadius));
      if (at === Infinity) continue;
      const fall = (here0 - this.field.quickHeight(x, z)) / d;
      const a = this.braking(Math.max(A.brakeMin, A.woodsBrake - GRAVITY * fall));
      limit = Math.min(limit, Math.sqrt(at * at + 2 * a * d));
    }
    return limit;
  }

  /**
   * The fastest it may go now, for what lies ahead along `yaw` (the chosen heading): each thing caps
   * the speed where it is, and it may go as fast as it can still brake down from in time, v =
   * sqrt(cap² + 2·a·d) (see AI.planStep). Caps come from crests (AI.crestGap), the bend onto `yaw`
   * (AI.bendRun), a trunk or boulder it would hit `hitDist` m off (AI.hitSpeed), a tree on the way `treeDist` m off and rock face or a tipping side slope on the
   * route (AI.cautiousSpeed, AI.hazardSlow, both only when it isn't going for a cairn), the trees about
   * (treeLimit, worked out a few times a second) and slower cars ahead (AI.followGap).
   * `cruise`: its speed here with nothing ahead.
   */
  private speedLimit(car: Car, pos: THREE.Vector3, yaw: number, cruise: number, treeDist: number, hitDist: number, others: readonly Car[]): SpeedLimit {
    const A = this.A;
    const grip = car.grip;
    const dx = -Math.sin(yaw);
    const dz = -Math.cos(yaw);
    const { a, reach, steps, crestSteps } = this.sampleAhead(pos, yaw, Math.max(0, car.forwardSpeed), grip);
    const limit: SpeedLimit = { speed: Infinity, why: null, at: 0, there: Infinity };
    const cap = (d: number, v: number, why: SlowReason) => {
      const now = Math.sqrt(v * v + 2 * a * Math.max(0, d));
      if (now >= limit.speed) return;
      limit.speed = now;
      limit.why = why;
      limit.at = Math.max(0, d);
      limit.there = v;
    };

    this.forEachCrest(steps, crestSteps, A.crestFloor, (d, v) => cap(d, v, 'crest'));

    // The bend from the way it's going onto the chosen heading.
    const v = car.velocity;
    if (Math.hypot(v.x, v.z) > 2) {
      const going = Math.atan2(-v.x, -v.z);
      const turn = Math.abs(wrapAngle(yaw - going));
      if (turn > 0.01) {
        const room = Math.max(A.bendRoomMin, this.firstTree(pos, going, A.bendRun, 1, FOOTPRINT.clearance));
        cap(0, Math.sqrt((A.bendGrip * grip * this.overconfidence * Math.min(A.bendRun, room)) / turn), 'bend');
      }
    }

    // A trunk or boulder it would hit: down to a harmless knock short of it (see AI.hitStop).
    if (hitDist < Infinity) cap(hitDist - A.hitStop, A.hitSpeed, 'tree');
    // A tree on the way, and rock face or a tipping side slope on the route (unless it's after a cairn).
    if (!this.cairn) {
      if (treeDist < Infinity) cap(treeDist - A.cautionDistance, A.cautiousSpeed * Math.pow(grip, A.gripSpeed), 'tree');
      if (this.hazardAt < Infinity) cap(this.hazardAt - A.hazardDistance, cruise * A.hazardSlow, 'rock or side slope');
    }
    // The trees about, here and ahead (already braked in time for); only a wood's, with its way clear.
    const trees = treeDist === Infinity ? this.woodsCap : this.treeCap;
    if (!this.forest && trees < limit.speed) Object.assign(limit, { speed: trees, why: 'trees ahead', at: 0, there: trees });

    // Slower cars ahead on its line.
    for (const other of others) {
      const o = other.position;
      const along = (o.x - pos.x) * dx + (o.z - pos.z) * dz;
      if (along <= 0 || along > reach) continue;
      if (Math.abs((o.x - pos.x) * dz - (o.z - pos.z) * dx) > A.laneWidth) continue;
      const ov = other.velocity;
      cap(along - A.followGap, Math.max(0, ov.x * dx + ov.z * dz) + A.passSpeed, 'car ahead');
    }
    return limit;
  }

  /**
   * Fills `heights` with the ground every AI.planStep m along `yaw` from `pos`, as far as it takes
   * to stop from `speed` plus AI.planBase m (at most AI.planMax), and the crest range (AI.crestRange,
   * AI.crestTime) more for the crests out there. Returns how hard it can brake that way (a, m/s²),
   * how far it looks (reach, m), the steps to there and how many steps past each spot a crest
   * check looks.
   */
  private sampleAhead(pos: THREE.Vector3, yaw: number, speed: number, grip: number): { a: number; reach: number; steps: number; crestSteps: number } {
    const A = this.A;
    const dx = -Math.sin(yaw);
    const dz = -Math.cos(yaw);
    const height = (d: number) => this.field.quickHeight(pos.x + dx * d, pos.z + dz * d);
    // Braking downhill, the slope (over the first planBase m) takes some of it back.
    const fall = (height(0) - height(A.planBase)) / A.planBase;
    const a = this.braking(Math.max(A.brakeMin, A.brakeDecel * grip - GRAVITY * fall));
    const reach = Math.min(A.planMax, (speed * speed) / (2 * a) + A.planBase);
    const steps = Math.ceil(reach / A.planStep);
    const crestSteps = Math.round(Math.max(A.crestRange, speed * A.crestTime) / A.planStep);
    const heights = this.heights;
    heights.length = 0;
    for (let i = 0; i <= steps + crestSteps; i++) heights.push(height(i * A.planStep));
    return { a, reach, steps, crestSteps };
  }

  /**
   * Each crest in the first `steps` of `heights` (see sampleAhead): thrown off there, the speed it
   * may be going to come down within AI.crestGap of the ground over the next `crestSteps` (at least
   * `floor`), and how far off it is (m).
   */
  private forEachCrest(steps: number, crestSteps: number, floor: number, visit: (d: number, v: number) => void): void {
    const A = this.A;
    const heights = this.heights;
    for (let i = 1; i <= steps; i++) {
      const slope = (heights[i] - heights[Math.max(0, i - 2)]) / ((i - Math.max(0, i - 2)) * A.planStep);
      let v2 = Infinity;
      for (let j = 1; j <= crestSteps; j++) {
        const s = j * A.planStep;
        const over = heights[i] + slope * s - heights[i + j] - A.crestGap;
        if (over > 0) v2 = Math.min(v2, (GRAVITY * s * s) / (2 * over));
      }
      if (v2 < Infinity) visit(i * A.planStep, Math.max(floor, Math.sqrt(v2)));
    }
  }

  /**
   * What the crests along `yaw` cost that heading (see AI.costCrest): the share of `cruise` it would
   * have to give up now to come over them all within AI.crestGap, braking in time.
   */
  private crestCost(car: Car, pos: THREE.Vector3, yaw: number, cruise: number): number {
    const { a, steps, crestSteps } = this.sampleAhead(pos, yaw, cruise, car.grip);
    let allowed = cruise;
    this.forEachCrest(steps, crestSteps, 0, (d, v) => {
      allowed = Math.min(allowed, Math.sqrt(v * v + 2 * a * d));
    });
    return this.A.costCrest * (1 - allowed / cruise);
  }

  /**
   * The ground's normal where the car, thrown on from `pos` at `velocity` under gravity alone,
   * comes down (see AI.landStep); null if it doesn't within AI.landLook s.
   */
  private landing(pos: THREE.Vector3, velocity: THREE.Vector3): THREE.Vector3 | null {
    const A = this.A;
    let { x, y, z } = pos;
    let vy = velocity.y;
    for (let t = 0; t < A.landLook; t += A.landStep) {
      vy -= GRAVITY * A.landStep;
      x += velocity.x * A.landStep;
      y += vy * A.landStep;
      z += velocity.z * A.landStep;
      if (y - this.field.quickHeight(x, z) < A.landClear) return this.field.normal(x, z, this.landUp, A.landSpan / 2);
    }
    return null;
  }

  /**
   * Where to steer along the path out of the wood: the yaw to the furthest point of it within
   * AI.pathLook m that it can see past the trunks, and how sharply the path bends after that point
   * (rad). Null once it has come to the path's end.
   */
  /**
   * In forest mode, plans its way out of the wood from `pos` (see WoodsPlanner), or failing one,
   * heads for open ground (see seekOpen).
   */
  private planWayOut(pos: THREE.Vector3): void {
    this.path = this.woods.plan(pos.x, pos.z, this.A.forestTreeClearance);
    this.pathAt = 0;
    this.pathPlanned = this.time;
    if (this.debug) {
      const squares: AiDebug['squares'] = [];
      this.woods.forEachSquare((x, z, blocked) => squares.push({ x, z, blocked }));
      this.debug.squares = squares;
      this.debug.plans++;
    }
    if (this.path) this.hazardAt = Infinity;
    else this.seekOpen(pos);
    if (this.trace) {
      const path = this.path && this.path.filter((_, i) => i % TRACE.pathEvery === 0).map((q): [number, number] => [r2(q.x), r2(q.z)]);
      this.trace.push({ t: this.trace.now, kind: 'woods', x: r2(pos.x), z: r2(pos.z), path, openYaw: this.path ? null : r2(this.routeYaw) });
    }
  }

  /**
   * In forest mode with a way out: where on it to steer for (see followPath), and whether that lies
   * behind (AI.pathBehind) or off to the side with its nose against a trunk (AI.pinnedSpeed).
   */
  private wayOut(pos: THREE.Vector3, carYaw: number, speed: number): { way: { yaw: number; bend: number; to: Aim } | null; behind: boolean; pinned: boolean } {
    const A = this.A;
    const way = this.forest && this.path ? this.followPath(pos) : null;
    if (!way) return { way, behind: false, pinned: false };
    const off = Math.abs(wrapAngle(way.yaw - carYaw));
    const behind = off > A.pathBehind;
    const pinned = !behind && off > A.pinnedTurn && Math.abs(speed) < A.pinnedSpeed && this.firstTree(pos, carYaw, A.noseReach, 0.25, A.noseClearance) < Infinity;
    return { way, behind, pinned };
  }

  private followPath(pos: THREE.Vector3): { yaw: number; bend: number; to: Aim } | null {
    const A = this.A;
    const path = this.path!;
    // The point nearest the car, from the last one on: it moves along the path.
    let near = this.pathAt;
    let nearDist = Infinity;
    for (let i = this.pathAt; i < Math.min(path.length, this.pathAt + (4 * A.pathLook) / WOODS.cell); i++) {
      const d = Math.hypot(path[i].x - pos.x, path[i].z - pos.z);
      if (d < nearDist) {
        nearDist = d;
        near = i;
      }
    }
    this.pathAt = near;
    if (near >= path.length - 1) return null;
    let aim = near + 1;
    for (let i = near + 1; i < path.length; i++) {
      const d = Math.hypot(path[i].x - pos.x, path[i].z - pos.z);
      if (d > A.pathLook) break;
      if (this.inSight(pos, path[i], d)) aim = i;
    }
    const to = path[aim];
    const yaw = Math.atan2(-(to.x - pos.x), -(to.z - pos.z));
    const on = path[Math.min(path.length - 1, aim + Math.round(A.pathBendLook / WOODS.cell))];
    const bend = on === to ? 0 : Math.abs(wrapAngle(Math.atan2(-(on.x - to.x), -(on.z - to.z)) - yaw));
    return { yaw, bend, to };
  }

  /** Whether the straight way from `from` to `to`, `dist` m off, keeps AI.pathSight m off every trunk (from 1 m out). */
  private inSight(from: THREE.Vector3, to: PathPoint, dist: number): boolean {
    for (let d = 1; d < dist; d += 0.5) {
      const t = d / dist;
      if (this.obstacles.blocking(from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t, this.A.pathSight)) return false;
    }
    return true;
  }

  /** Whether (x, z) is open ground: no trunk within AI.openRadius of it. */
  private open(x: number, z: number): boolean {
    const A = this.A;
    if (this.obstacles.blocking(x, z, A.openRadius * 0.5)) return false;
    for (let k = 0; k < A.openRing; k++) {
      const angle = (k / A.openRing) * Math.PI * 2;
      if (this.obstacles.blocking(x + Math.cos(angle) * A.openRadius, z + Math.sin(angle) * A.openRadius, A.openRadius * 0.5)) return false;
    }
    return true;
  }

  /** Points the route at the nearest open ground it can reach past the fewest trunks, leaning downhill. */
  private seekOpen(pos: THREE.Vector3): void {
    const A = this.A;
    const spread = this.escape > 0 ? A.escapeSpread : A.openSpread;
    let best = this.routeYaw;
    let bestCost = Infinity;
    for (let i = 0; i < A.openCandidates; i++) {
      const yaw = -spread + (2 * spread * i) / (A.openCandidates - 1);
      const dx = -Math.sin(yaw);
      const dz = -Math.cos(yaw);
      let trunks = 0;
      let found = Infinity;
      for (let d = A.openStep; d <= A.openRange; d += A.openStep) {
        const x = pos.x + dx * d;
        const z = pos.z + dz * d;
        if (this.open(x, z)) {
          found = d;
          break;
        }
        if (this.obstacles.blocking(x, z, this.A.clearance)) trunks++;
      }
      const cost =
        (found === Infinity ? A.costNoOpen : (found / A.openRange) * A.costOpenFar) +
        trunks * A.costOpenTrunk +
        Math.abs(yaw) * A.costOpenOff +
        this.tabooCost(yaw) +
        // A little loyalty to the current way, so it doesn't swing between two openings.
        Math.abs(wrapAngle(yaw - this.routeYaw)) * 0.2;
      if (cost < bestCost) {
        bestCost = cost;
        best = yaw;
      }
    }
    this.routeYaw = best;
    this.hazardAt = Infinity;
  }
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
