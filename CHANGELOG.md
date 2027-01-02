# Changelog

Releases are named plainly after what they bring (the first three after
game-development milestones).

## v0.18.0 – "Roads, Clouds and a Real V8" (2027-01-02)

Old roads wind down through the grassland and the desert, real clouds
drift over the mountain, and there's a proper V8 to look at under a hood
you can open.

- **Roads:** now and then you come upon an old asphalt road through the
  grassland, with bends, ups and downs and stone bridges over the deep
  gullies. In the desert it goes on as packed sand.
- **Clouds and weather:** the grey snow sky breaks up into clouds on the
  way down, with sun between them and shade on the land. Every game gets
  a new sky. Sandstorms stay in the desert.
- **Under the hood:** press 9 to open the hood. The V8 is rebuilt in
  detail: fan and belts turn, the engine rocks, the throttle linkage
  follows the pedal and fluid sloshes in the bottles. Stand with the
  handbrake on to rev it.
- **The car:** license plates with a number for every car, signal lights
  under the front bumper, an open hood scoop, gaps round the panels and
  a trunk lid that folds over the back edge.
- **Windshield:** curved, slightly dirty glass that catches the sun, and
  wipers that clear the snow.
- **Photo mode:** start it while driving with a Shift-drag or right-drag,
  fix the camera to the car with 4, and zoom in on the part you point at.
- **AI cars:** they keep to their route and go round hills by the valley.
- **Fixes:** snow, sand and tyres no longer show inside the car, the
  crash cam ignores slopes you only skim, and snow on the car looks more
  like powder.

## v0.17.0 – "Crash Cam and Controllers" (2026-12-25)

Big crashes play out in slow motion, a PlayStation controller works,
every car has its own engine sound, and smoke, dust and sandstorms look
better.

- **Crash cam:** big crashes and tumbles cut to a letterboxed
  slow-motion camera. It can be switched off in Settings.
- **Controller:** play and use the menus with a PlayStation controller,
  with a setup guide in Settings.
- **Engines:** a new V8 for your car with smooth gear shifts and engine
  braking (the old sound is "Legacy" in Settings). AI cars each sound
  different, and drop in pitch as they pass. The exhaust pops and spits
  flames when you lift off.
- **Smoke, dust and leaks:** smoke and dust drift as one body, keep
  their colours and fade out. Engine smoke goes over the car, and tyre
  spray stays out of the cabin. Coolant and oil stains suit the ground.
- **Sandstorms and snow:** darker, amber storms with headlight beams in
  the dust. Snow glitters in the sun.
- **Driving:** a heavier car that bounces less and slides smoothly on
  its roof and sides. The brake no longer runs on into reverse after
  high speed, and the handbrake can be set.
- **Menus and dashboard:** resume, restart or start in any biome from
  the pause menu. Clearer dial and compass, and the position board only
  shows in races.
- **World and sounds:** cacti snap more easily, knocked-loose rocks stay
  put, the spiky grass is gone, and stones and glass sound more real.
- **Fixes:** resets out of dips, missing doors, jerking loose panels and
  the air freshener on a crushed roof.

## v0.16.0 – "Brakes, Mud and Chrome" (2026-12-15)

Brakes that can lock like a 70s car's, more mud flying at the camera,
and a coupe dressed up with period details – down to an air freshener
on the mirror.

- **Brakes:** an ABS setting, on by default. Off, the brakes lock past
  grip, the fronts first, and locked wheels skid audibly on every ground
  and squeal on stone; a locked wheel rolls again once its weight
  returns. Traction control and ABS are per car: the AI and the
  autopilot always drive with both. A button resets the settings to
  their defaults.
- **Mud on the lens:** tyres fling a low rooster tail off their treads
  at speed (more from a spinning wheel), and a really hard landing
  throws a clump at the chase camera. Spray crossing the middle of the
  picture is likelier to stick, and each mud smudge has its own shape
  and focus.
- **The coupe:** wheel arches cut cleanly into the side, a hood scoop,
  slimmer windshield and rear-glass pillars, bullet door mirrors, a
  rear-view mirror, reshaped chrome bumper guards with rubber strips,
  and side markers set flush in deeper amber and ruby. A pine air
  freshener swings from the player's mirror. Side markers stay on a crumpled
  panel, and leave a proper hole once knocked out.
- **The world:** cacti snap low, leaving stumps cars clear; bedded
  rocks are easier to knock loose; only the trees actually hiding the
  car go see-through.
- **Dev:** 6 launches the car up as it goes; Shift+4 cleans the lens.

## v0.15.1 – "Runs in Firefox" (2026-12-14)

- **Fix:** the game runs in Firefox. Placing the sound's listener used a
  part of Web Audio that Firefox doesn't have, so the game stopped with
  "Something broke" on its first frame; it now uses the older way there.

## v0.15.0 – "Races and Rivals" (2026-12-14)

The mountain gets rivals: races against a mixed field of AI drivers to a
finish, with a dashboard to follow them by. Pausing gets a proper menu
with settings, the camera's lens catches what the tyres throw, and the
storm's lightning sets the ground alight.

- **Races:** Shift+R lines you up with four AI drivers and races them
  3 km down the mountain to a checked finish band. The board counts down
  the distance, shows each car's time as it crosses, and turns into the
  results once you're in. The start is calm: AI cars honk only when
  blocked.
- **AI drivers with character:** each has its own boldness (how close to
  the limit it goes) and precision (how well it does what it means to).
  A race lines up a top driver, a reckless one, a timid one and one drawn
  freely; free-ride traffic draws from every kind. They plan their speed
  ahead, take the flatter line, find their way round and out of the
  trees, land flat, countersteer and j-turn out of trouble, and honk at
  each other (angrily when blocked). Each gets a paint of its own and a
  colour name.
- **Dashboard:** a position board ranks every car on the road, rows
  sliding as cars pass; a speedometer with an integrity arc and warning
  lights; a compass strip with downhill as south and a marker for each
  car; name plates sit in the scene behind nearer things. The HUD's ink
  turns light or dark with what's behind it.
- **Pause menu:** Esc opens a side panel with three tabs – Pause,
  Controls and Settings – switched with the arrow keys. Settings: traction
  control, camera shake, dirt on the lens, km/h or mph, and volume. The
  controls live there now, with a short hint at the start instead of a
  card.
- **Driving:** driven wheels spin past their grip, the car launches from
  the rear, and traction control is a setting. Holding the brake now runs
  straight into reverse once stopped, and the tap that parked the car is
  gone. Hits and landings shake the camera much harder.
- **Trees that give:** living trees sway when hit, small trees bend over
  and get run over (only smaller spruces), and shrubs bend and spring back.
- **The camera's lens:** snow and dirt that fly into it stick as
  out-of-focus spots – bright bokeh, dark smudges of mud – and snow melts
  into drops that run down the glass. Photo mode has a lens of its own.
- **Photo mode:** Esc leaves it and Enter plays and pauses; with the
  autopilot driving, a Shift-drag goes straight to photo mode following
  the car.
- **Storm lightning:** four kinds, from far flashes to a near miss that
  whites out and blasts the car with sand. Strikes set the ground on fire
  with embers on the wind and leave it charred; sparks drift through the
  storm. Taillights glow faintly all the time.
- **Fixes:** snow no longer shows inside a sunk car's cabin; dangling
  lights no longer shake at speed or poke into the body; torn-off parts no
  longer wreck the car from inside; cars aren't flung back off a trunk;
  resets turn a car away from walls; one crash counts once, not once per
  step; no sky at the edge of the loaded ground; horns sound like real
  cars; the rush of air no longer loops audibly.
- **Smoother:** a paused game stops redrawing a still picture, crashing
  into a tree no longer stalls, and tyre spray and crest plumes are
  capped.
- **Dev:** a split timer, an AI log (Shift+S), AI pace runs, a grid start
  (Shift+N), brakes that lock as a 70s car's (5, Shift+5), the AI's
  reasons as a ticker by the car, dev shortcuts grouped on the card and
  kept across reloads.

## v0.14.1 – "Unstuck in Deep Snow" (2026-12-04)

- **Fix:** the car no longer gets stuck in deep snow. Its body box sank
  into the ground with the drawn car and lifted it off its wheels; now
  only the box's top comes down.

## v0.14.0 – "Deep Snow and Horns" (2026-12-04)

The snow is no longer the grassland painted white: it lies where wind,
sun and shelter put it, it's deep enough to sink into, and the two snowy
biomes get a lie of the land of their own. The cars get horns, too.

- **Snow that lies like snow:** every spot has a depth, a softness and a
  kind – powder where it's sheltered, wind-loaded drifts in lees and
  hollows, thin scoured snow on crests, sun crust, ice, slush in the thaw.
  (Dev: a snow inspection view, and the snow under the car in the readout.)
- **Driving in snow:** the car sinks in by depth and softness, to its belly
  in deep powder, riding up at speed. Deep snow holds it back, the front
  tyres plough, slides brake themselves, bumps and landings are soaked up,
  and hits on soft snow do as little as half the harm. Grip follows the
  kind of snow, ice slipperiest.
- **Snow tracks:** ruts with steep walls, berms of pushed-aside snow, a
  packed floor darker and bluer the deeper they go, and the tread printed
  in it (smeared away when sliding) – crumbly in powder, chunky in crust,
  wet in slush. The body ploughs ruts and dents of its own.
- **The snowy mountain:** the top 1.2 km is steeper, laid out as wide bowls
  between sharp icy ridges, with cliff bands cut by ramp gaps and narrow
  couloirs, cornices on the lee ridges and sastrugi in scoured snow. Loose
  funnels of red and blue poles lead into the couloirs, one near the spawn
  line on the first band; they bend away from anything and spring back.
- **The snowy forest:** a gentler slope in benches and roll-overs, broader
  valleys, winding half-pipe creeks through the trees, and fields of soft
  snow pillows over buried boulders.
- **Horns:** AI cars honk now and then as they pass – a honk-honk, a long
  blast or honk-honk-hooonk, bent by Doppler. Hold H to honk your own
  (a little deeper); nearby cars may answer, some in kind. The controls
  legend moves to ?.
- **Sand:** the body marks the sand wherever it touches – bands from slides
  on the roof or side, dents from hits – and driving slowly raises less dust.
- **Fixes:** the car's hitbox and hanging panels sink into sand and snow
  with it, so rocks no longer rest above the boot; the suspension settles
  faster in snow. (Dev: a view of the colliders near the car, 0.)

## v0.13.0 – "Into the Desert" (2026-11-28)

Below the grassland the mountain dries out into a steppe and then an
endless desert: dunes to fly off, long steep descents, sand that drives
and sounds like sand, cacti and dead trees that snap, dust devils, and
once a descent a sandstorm rolling in as a wall of dust with dry
lightning inside.

- **Steppe:** from 10 km the grass yellows to straw, tufts and shrubs
  dry out and the woods end, dead trees stand scattered about, young
  column cacti appear, and sand spreads in patches until it's all sand
  from 11 km.
- **Desert:** sand drifting between pale and red ochre, wind ripples
  that run up to the crests and stop dead, smooth loose sand, and red
  sandstone on faces too steep for sand. Transverse dunes 18–34 m tall
  (now and then a giant), and descents dropping away from a sharp
  edge: gentle ones with the dunes on them, and now and then a long
  steep stretch of 250–400 m. (Dev: O for only steep or only gentle.) A cloudless pale sky, a bright sun and dry haze, so
  distant dunes fade toward pink-lavender.
- **Driving in sand:** wind-packed sand is firm, crests and lee sides
  loose: less grip, ploughing front tyres and drag, slides that brake
  themselves and softer landings. The car settles into the sand, and
  hits on sand do less damage.
- **Sand everywhere:** tyres throw heavy sand and fine grains, a slide
  fans splats out from its track, firm sand raises a long dust plume
  that spreads into haze (thinned so the car stays in sight), and the
  tyres press tracks as deep as the load and the sand's softness. The
  car gathers dust, inside too once it's opened up, and keeps it.
- **Sandstorm:** once a descent, at about 13 km, a towering wall of
  churning dust rolls in out of the distance under a darkening sky,
  with dry lightning in it and now and then a bolt to the ground.
  Inside, murky brown haze, a dimmed sun, streaking grit, sand blowing
  off the crests and along the ground, and thunder that cracks close by
  and rolls from afar.
- **Dust devils** rise ahead now and then in clear weather and drift
  with the wind.
- **Cacti and dead trees:** a knock leans a cactus or shakes a dead
  tree; a hard hit snaps it where it was hit, in pieces that topple,
  break again and land with a thud, and costs the car the hit. A dead
  tree hit on a limb loses just that limb.
- **Sounds:** tyres roll in sand with a dull roar and slide with a soft
  whoosh, the body ploughs loose sand and rubs firm, landings whumpf,
  stones hiss into sand, cacti and dead trees crack and thud, and the
  tyre squeal is rebuilt from a recorded slide.
- **Smashed lights** look broken: a jagged hole showing the reflector
  or the bulbs and wiring behind. A lamp sometimes pops out whole and
  hangs on a real wire, its metal back showing.
- **Faster:** terrain is worked out in a background worker, and the
  sandstorm's cost is cut down, so driving into the desert and the
  storm stays smooth.
- **Fixes:** dunes no longer rise out of passes as walls that trap the
  car, cairns stand only on real tops, tracks don't twist when
  reversing or flicker where they cross, glass shards show the storm
  behind them, torn turf takes the grass's colour, and the player's car
  keeps its effects at any camera distance.
- **Dev:** K switches the desert look, O the descents (steep, gentle or
  mixed), Y fine or coarse sand grains, U and Shift+U dust and wipe the
  car, X and Shift+X a sandstorm, Z a lightning strike, Q a dust devil,
  Shift+L smashes the lights.

## v0.12.1 – "Smoother Running" (2026-11-17)

A performance pass, from an audit of what each frame costs.

- **Snow effects:** powder, ice glints, sparks and glass shards find the
  ground from a cached height grid, halving the effects' cost per frame
  in the snow.
- **No more freeze on a new car:** a car arriving (traffic, or N) no
  longer stalls the game for about a tenth of a second.
- **Steadier streaming:** the terrain builds one chunk a frame instead
  of two, so driving fast doesn't spike frames.

## v0.12.0 – "Settling Snow, Smoother Slow Motion" (2026-11-17)

Falling snow now settles on the cars, and a round of fixes makes crashes
look right, in slow motion especially.

- **Snow on the roof:** while it snows, snow builds up on whatever faces
  the open sky (roof, bonnet, boot lid, the screens), much faster in
  heavy snow. It melts from the thaw down, blows off at speed and stays
  out of the engine bay and cabin.
- **Snow and smoke:** flakes pass in front of a burning car's smoke and
  sink into it, instead of showing through it from behind.
- **Slow motion:** a crash no longer makes the car jump forward, and the
  wheels and steering move smoothly instead of in steps.
- **Loose panels:** a bent bumper or crumpled bonnet keeps its whole
  shape solid, so it no longer sinks into the ground or passes through
  things.
- **Leaks** drip steadily from one spot, and **empty lamp sockets**
  don't fill with snow.
- **Dev:** Shift+F drops the car on its nose from 15 m.

## v0.11.0 – "Into the Snowstorm" (2026-11-16)

The top of the mountain gets real weather: a gusting snowstorm under a
grey sky that clears on the way down, snow that settles on the car and
glitters in the air, and trees that drop their leaves when hit. The game
is also playable online.

- **Snowfall:** heavy snow at the top in big clumps falling fast, easing
  toward the thaw into small crystals that flutter and flicker. Flakes
  streak as you drive into them and glow toward the sun.
- **Storm and sky:** a gusting wind blows the snow sideways at the top,
  with a roaring, faintly howling sound, easing to a light breeze by
  1.5 km. While it snows the sky turns grey-white, the sun hides and
  then shows as a pale disc, light goes flat, shadows soft, and the
  view closes in to a couple of hundred metres.
- **Hush:** heavy snow muffles the world: distant sounds fade and dull
  faster, the whole mix dips a little.
- **Snow on the car:** the tyres' spray builds up textured snow on the
  sides, arches, front and rear (glass, bumpers and trim too), creeping
  a little over the edges, never on the roof, underside or inside. It
  melts from the thaw down and blows off at speed.
- **Snow spray:** the powder thrown up is bigger and floats; ice
  crystals in it glint in the sun and settle out, fluttering, onto the
  ground.
- **Snowy trees:** spruces wear snow mantles with wavy hems, heavier where
  the land holds snow, the first ones nearly buried.
- **Falling leaves:** hitting a tree shakes loose leaves that flutter
  down like real ones, and twigs, cones and snow lumps that tumble.
  They stay where they land.
- **Buried boulders** throw their snow when hit or scraped, with the
  sparks.
- **Online:** a README with a screenshot, and the game deploys to GitHub
  Pages on every push.

## v0.10.0 – "Lights, Glass and the Woods" (2026-11-15)

Headlights, brake lights and a parking handbrake, glass that sounds and
breaks like car glass, leaks you can see dripping, and an autopilot that
finds its way through the woods.

- **Lights and handbrake:** tap Space to park on all four wheels, hold
  it to lock the rear and slide. Brake lights glow while braking (not
  while levelling in the air). Headlights look like lamps, glow as
  running lights, and L switches them. A brake press from rolling only
  brakes; reverse takes a new press.
- **Breaking glass:** sounds like toughened car glass: a sharp, weighty
  pop and a rush of small cubes. Each shard comes with three small
  crumbs that hang back as the shards fly on and glitter in the sun.
- **Leaks:** slow or standing still, drops form under the radiator or
  sump, let go and fall, staining where they land. They move with the
  crushed body. A dead car's puddle gets drops falling into it.
- **Sparks:** a soft warm glow and round ends; the smallest slow to
  dashes and dots, skidding along the ground.
- **Boulder hollows** take the stone's shape: they open at its outline
  and slope in at about 50°, following the stone, not the grid.
- **Trees hiding the car** thin out as a whole, in a coarse dot
  pattern, instead of a car-sized hole.
- **Birds:** flocks cross more often (every 15–40 s). About one crossing
  in three is a lone bird or a pair, and stragglers wander off on their
  own.
- **Autopilot in the woods:** it slows for trees and plans a path
  through the gaps to open ground, backing round to face it. It backs
  off a trunk it has nosed into and swings its nose round it, and swaps
  a limping car sooner. Shift+P shows what it weighs and why.
- **Photo mode:** 1 frees the camera, 2 watches the car from where the
  camera stands, 3 follows it. Esc pauses and plays, and C goes back to
  your view.
- **Controls:** the cards list the action first, with Shift variants
  indented under it. Shift+' speeds slow motion back up.
- **Dev mode** survives a reload: typing "dev" adds `?dev` to the
  address. E toggles the engine sound (was Shift+M).

## v0.9.0 – "Rooks, Maps and Controls" (2026-11-14)

Rooks that live in the trees and on the meadows and take off when you
come crashing through, a controls card on screen, and a dev mode with
map views of the mountain.

- **Rookeries:** some big broadleaf trees, every great oak, and a few
  pines and spruces hold rooks. Any touch on the tree sends them up and
  away from the car: they climb on fast wingbeats, then flap and glide
  off. An emptied tree stays empty.
- **Rook flocks:** flocks of 8–25 feed on open grass, walking, pecking
  and looking round. A car within 22 m or a crash within 60 m sends
  them up in a ripple. Now and then a loose flock crosses the sky in
  green country.
- **Rook sounds:** whirring wingbeats as a group lifts off, alarm caws
  (their resonances measured from a rook recording), and calls from
  birds in the air. The sounds follow the birds as they fly.
- **Controls card:** the controls move from the line along the top into
  a card in the bottom left corner, with Esc (pause and photo mode) set
  apart. Photo mode shows only its own card. H hides the card in front
  of you, and each card remembers it.
- **Airtime popup:** gone.
- **Dev mode:** `?dev` in the address, or typing "dev" while playing,
  turns on the test tools, listed on a card on the right: terrain
  inspection views (I, Shift+I back, also while paused), a camera
  straight down over the car (V), a 4 km 2D map with trees, boulders
  and the loaded area (Shift+V), a rook flock (G, Shift+G), engine sound
  off (Shift+M), a blast under the car (F) and Go to (J, which also
  updates the address). F was a hidden key anyone could press before.

## v0.8.0 – "Smarter Autopilot, Clearer View" (2026-11-14)

An autopilot that plans its way down the mountain, hunts cairns and
works itself loose when stuck, and a car you can always see: through
the trees that hide it, and as a silhouette against the sun.

- **Autopilot route:** the AI plans far ahead for the open way through
  or round forest, off rock faces and tipping slopes, sets its speed by
  the grip, and goes for a cairn ahead to knock it over.
- **Getting loose:** when stuck, the AI backs out and drives away round
  trunks and steep rock instead of pushing on, avoids the heading that
  got it stuck, and picks its way to open ground in dense forest.
  Resets put a car on the nearest spot clear of trunks, and slippery
  bark keeps cars from hanging on trees.
- **New car when wrecked:** a broken autopilot car that has lain still
  for a few seconds is swapped for a new one, as N would.
- **See through trees:** when trees hide most of the car, they dissolve
  in front of it. A tree covering only a corner or a side stays whole,
  and photo mode always shows trees whole.
- **Backlight:** undersides catch the ground's light, bright on snow
  and darker on grass, and looking into the sun darkens the land and
  the car toward a silhouette against the sky.
- **Photo mode:** a right-drag turns the camera the way the cursor
  goes, and faster.
- **Brakes:** much stronger; on snow they now use all the grip there is.
- **Fixes:** a wheel torn off on landing no longer counts as touching
  the ground (it could break the tyre grip reading).

## v0.7.0 – "Muscle Rumble and Torn Turf" (2026-11-13)

A darker muscle-car V8 with a lumpy idle, tyres that grip by the ground
under them, and grass that tears up under slides and hard hits.

- **Engine sound:** the V8 fires each cylinder bank into its own
  exhaust pipe, so it burbles unevenly like a cross-plane muscle car,
  and a big cam makes the idle surge and stumble. Darker overall, and
  a little louder in the mix.
- **Grip by ground:** grass grips more than snow and rock most, blended
  where grounds meet.
- **Torn turf:** tyres sliding hard or skidding with the handbrake
  locked cut ruts in grass, and hard hits gouge small holes where the
  body touches. Each hole throws out its sod, which lands flat,
  sometimes grass down. Only grass and dirt tear, never snow or rock.
- **Tougher on landings:** landings cost an engine a third of what a
  crash does and can't push it into the red on their own, and wheels
  no longer come off on ordinary landings.
- **Fixes:** icy, snow-covered slopes no longer spark and squeal like
  bare rock.

## v0.6.0 – "Photo Mode and Engine Bay" (2026-11-12)

Pause and frame the wreck with a full photo mode, open the hood to a
filled engine bay, and watch slides grind the paint where the body
rests on the ground.

- **Photo mode:** from the pause, a right-drag, Shift+drag or
  Option+drag hands over the camera. Drag orbits the point under the
  cursor, right-drag turns the camera, Shift+drag pans, scroll moves
  towards the point under the cursor and Shift+scroll zooms the lens;
  the arrow keys pan and move. Every move eases in, and the camera
  stays above the ground, sliding along it when orbiting low. In slow
  motion, Esc plays the action on as seen from the photo camera.
- **Controls card:** a small card lists photo mode's controls while
  paused (H hides it), in the new Barlow typeface, with the keys named
  for a Mac or a PC.
- **Engine bay:** inner fender aprons with spring towers, a radiator
  support, a painted firewall, power steering pump, brake lines,
  battery cables and hoses. Panel insides are shaded in the bay and
  trunk and trimmed dark round the cabin.
- **Grind marks:** sliding scratches cover every panel resting on what
  the car slides along: straight streaks, ragged gouges down to primer
  and metal, and rock dust ground in.
- **Smoother crashes:** crumpling does about 5× less work per crash,
  and breaking glass no longer stalls a frame.
- **Fixes:** the rear bench and the engine bay no longer flicker in or
  show through the wheel wells and front fenders.

## v0.5.0 – "Old Oak, Smooth Crashes" (2026-11-12)

The great oak is rebuilt to look its age, and big crashes no longer
freeze the game.

- **Great oak:** a twisting trunk with roots that grow smoothly out of
  it and run down into the ground, following the slope it stands on;
  crooked limbs carry the crown as separate rounded masses of chunky,
  faceted leaves in fresh yellow-greens.
- **No hit-stop:** big crashes used to freeze the simulation for
  50–120 ms; it read as a hitch, so the game now runs straight through.
  The camera shake on impact stays.

## v0.4.0 – "Sights and Sounds" (2026-11-11)

The car wears its crashes and sounds like what it touches: paint that
chips, flakes and scratches, sparks off grinding metal, and new sounds
for scraping, tyres and the engine.

- **Paint wear:** hits chip the paint down to primer and bare metal,
  concentrated where the hit landed and flaking off in big ragged flakes
  on hard and head-on hits; glancing hits mostly scratch. Dragging along
  rock scratches hard, bark and other cars far less, snow never chips.
  Folds crack the paint too, and only faces turned toward the contact wear.
- **Sparks:** streaks that cool from white-hot to dull red, fall and
  bounce off the ground, thrown along the slide wherever metal grinds on
  rock or another car, and fanned out by hard hits.
- **Scraping sounds by surface:** a heavy, damped metal grind on rock, a
  smoother rub against other cars, a duller grind on bark, and soft drags
  over grass, snow and dirt.
- **Tyres by ground:** rolling and sliding sound like snow, grass, dirt
  or stone; on stone the rubber squeals. The load on the tyres sets their
  loudness and the squeal's pitch, and wild slides turn rougher.
- **Engine:** deeper, with a cross-plane V8 burble and a loping idle;
  overrun pops only just after lifting off; a dying engine sputters,
  backfires and knocks to a stop.
- **Testing:** F tips the car onto its side.

## v0.3.0 – "World Building" (2026-11-10)

The mountain becomes a landscape: real landforms, ground and growth that
follow them, a kilometre of view, and a sturdier, more detailed car.

- **Landforms:** ridges and valleys meander down the fall line, with level
  floors and flanks up to 60 m high; gullies fork and join down the valley
  flanks; ledges where a flank levels off; rocky knolls with a gentle ramp
  up and a short rock face to fly off; about one in five kicker ridges comes
  up bigger.
- **Shared environment:** slope, curvature, moisture, sun exposure and
  elevation are worked out from the landforms, and ground cover, trees and
  details all read them instead of separate noise.
- **Ground cover across the biomes:** some country is rocky, rock on its
  upper flanks and ridge tops; drop walls are grassy banks with rock
  outcrops instead of a bare stone band; rock shifts slowly between greys;
  grass leans lush in moist ground and drier on sunny slopes; snow lingers in
  hollows and scours off crests.
- **Trees:** woods grow where the ground suits them, old and big in their
  cores and young at the fringe, with each species on its own ground (spruce
  in moist, shaded hollows, pine on dry, sunny ridges, broadleaf low and
  sheltered). Open and wooded stretches alternate down the slope in the snow
  forest and the grassland, valley floors stay open meadow, now and then a
  great forest closes in, and winding lanes keep a way through every wood.
- **Details:** boulders lie about on rock and convex grass, snow-topped in
  the snow; a hard enough hit knocks one loose to tumble off, leaving its
  hollow and thrown clods. Shrubs gather along wood edges, grass clumps on
  moist ground.
- **Landmarks:** vardes of loose stones on cliff tops and knoll crowns
  topple when knocked; rare great oaks stand alone on rises in the grassland.
- **Far view and haze:** low-detail terrain and trees carry the view out to
  1 km; the haze builds gently by distance, glows warmer toward the sun and
  melts into the sky's own colour at the edge.
- **Sound:** modal-synthesis stone sounds: the knock of a toppling varde,
  stones clacking and thudding as they tumble.
- **The car:** a low-poly V8 engine bay that the crush shoves back whole; a
  tree-hit nose stays wrapped round the trunk instead of shrinking away from
  it; end panels that crumple; dangling lights that settle and tear off in
  crashes; closed wheel housings; overlapping fluid stains blend instead of
  flickering; no freeze on the first broken window.
- **Camera:** in slow motion the orbit camera stays where you leave it.
- **AI:** the autopilot and traffic steer clear of boulders as well as trees.
- **Faster:** chunk builds are about a third cheaper (6.0 → 4.3 ms).
- **Dev tools:** I cycles terrain inspection views (landforms, gullies,
  steepness, moisture, curvature, exposure); `scripts/terrain-map.mjs` draws
  relief and tree maps; a HUD line shows where the car is, and `?x=` spawns
  there.

## v0.2.0 – "Biome Blending" (2026-11-08)

The mountain thaws into summer: three biomes along the descent.

- **Biomes:** below the snowy mountain and forest, a thaw where the snow
  breaks up into patches on flat and shaded ground, then grassland with
  stone on the steepest faces.
- **Trees:** spruces keep their snow only where the ground is snowy;
  broadleaf trees and Scots pines join through the thaw, and the grassland's
  trees stand in woods and small groups of mostly one kind, with open
  meadow between.
- **Ground effects:** tyre spray, landing and impact puffs and scrapes throw
  whatever the ground is made of (snow powder, torn turf, stone dust and
  chips); metal sparks on stone; trees shed snow, leaves or needles.
- **Sky:** the wintry sky shifts to a deeper summer blue, and distance fades
  the landscape instead of whitening it.
- **Biome jumps:** B makes the next biome start just beyond the fog ahead;
  Shift+B puts you straight at its start.
- **Terrain:** the classic mountain (drops and launch humps) is back as the
  default; the varied set pieces (kickers, valleys, hills) are kept as a
  preset for later.

## v0.1.0 – "First Playable" (2026-11-08)

The sandbox: a floaty, destructible 70s coupe on an endless snowy mountain.

- **Driving:** custom raycast suspension with soft, bouncy body roll, an arcade
  tyre model with handbrake slides, air levelling on S, reset and new car.
- **The car:** a 70s coupe built from a blueprint traced from reference
  drawings (hips, shark nose, leaning tail, wrap-around bumpers, a full
  underbody with a moving axle), with an engine bay and cabin.
- **Damage:** dents, front/rear crumple zones and a caving roof; panels that
  hang on hinges and tear off; cracking and shattering glass; lights that smash,
  dangle on wires and fall off; knock-off trim; wheels that break off; coolant
  and oil leaks.
- **World:** endless streamed terrain with a treeline, meadows, and set pieces
  (drops, ski-jump lips, kickers, valleys, hills).
- **Cameras and time:** an orbitable chase camera, a cinematic helicopter
  camera, pause, and slow motion.
- **Juice and sound:** snow spray, sparks, screen shake, a sun lens flare and
  glass shards that flash in the sun; synthesised positional engine, tyre and
  impact sound.
- **AI:** traffic that comes and goes out of sight, and an autopilot.
