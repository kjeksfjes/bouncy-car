# AI pace

How fast the AI cars get down the mountain, run by run, against the user's best runs. The goal
(bc-099): the top tier (skill 1) about 5 % faster than the user's best, with wear like a player's
and no wrecks.

New rows come from `node scripts/aiPace.mjs` (dev server running; see the script for options). Each
biome is a grid start at that skill, every car on the AI (the player's car on autopilot), 150 s of
game time, sampled once a second.

- **Cars**: how many were sampled (the autopilot and the grid cars).
- **1000 m … 2500 m**: the cars' median time to get that far down from the start. A car that never
  got there counts as slowest; – when half or more never did.
- **Best**: the fastest car to 2500 m.
- **vs you**: the median to 2500 m against the user's best (+ slower, − faster).
- **Lost**: the median integrity a car lost in the run (1 = all of it; the autopilot's summed over
  the cars it was given after wrecks).
- **Wrecks**: cars that ran out of integrity or lost their engine at some point.
- **Commit**: the code it ran (+: with uncommitted changes under src/).

Run-to-run spread is large (about ±7 s to 2500 m), so one run can't tell a 3–5 % change.

## The user's best

Split timer, 06.12.2026. Desert with mixed descents (the default).

| Biome | Start | 1000 m | 1500 m | 2000 m | 2500 m |
|---|---|---|---|---|---|
| snow | 0 | 0:33.6 | 0:55.1 | 1:22.2 | 1:55.8 |
| grass | 5000 | 1:02.2 | 1:29.1 | 1:53.9 | 2:10.6 |
| desert | 11000 | 0:51.4 | 1:13.1 | 1:29.2 | 1:47.6 |

## Runs

The 06.12.2026 rows are from before this log; their code was never committed as such.

| Date | Commit | Skill | Biome | Cars | 1000 m | 1500 m | 2000 m | 2500 m | Best | vs you | Lost | Wrecks | Note |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 06.12.2026 | – | 1 | snow | 5 | 0:43.4 | 1:07.6 | 1:35.3 | 2:03.7 | 1:56.4 | +6.8 % | 0.39 | 0/5 | first guess at the top tier (cruise 34) |
| 06.12.2026 | – | 1 | grass | 5 | 1:00.6 | 1:23.7 | 1:47.0 | 2:15.7 | 2:10.2 | +3.9 % | 0.81 | 2/5 | first guess at the top tier (cruise 34) |
| 06.12.2026 | – | 1 | desert | 5 | 0:44.9 | 1:05.1 | 1:28.3 | 1:55.1 | 1:42.6 | +6.9 % | 0.21 | 0/5 | first guess at the top tier (cruise 34) |
| 06.12.2026 | – | 1 | snow | 5 | 0:45.4 | 1:10.5 | 1:36.3 | 2:03.5 | 1:56.9 | +6.6 % | 0.37 | 0/5 | same, rerun |
| 06.12.2026 | – | 1 | grass | 5 | 0:58.4 | 1:26.9 | 1:51.7 | 2:19.5 | 2:07.0 | +6.8 % | 0.61 | 1/5 | same, rerun |
| 06.12.2026 | – | 1 | desert | 5 | 0:40.9 | 0:56.6 | 1:26.1 | 1:50.0 | 1:35.0 | +2.2 % | 0.28 | 0/5 | same, rerun |
| 06.12.2026 | – | 1 | snow | 5 | 0:53.0 | 1:11.9 | 1:45.0 | 2:22.2 | 2:02.7 | +22.8 % | 0.67 | 1/5 | cruise 40, harder braking and bends (not kept) |
| 06.12.2026 | – | 1 | grass | 5 | 1:05.4 | 1:33.0 | 1:58.8 | – | 2:08.8 | – | 0.84 | 2/5 | cruise 40, harder braking and bends (not kept) |
| 06.12.2026 | – | 1 | desert | 5 | 0:45.2 | 1:05.6 | 1:30.1 | 1:49.2 | 1:43.9 | +1.5 % | 0.11 | 0/5 | cruise 40, harder braking and bends (not kept) |
| 06.12.2026 | – | 1 | snow | 5 | 0:46.8 | 1:16.9 | 1:43.5 | 2:13.6 | 2:08.9 | +15.4 % | 0.44 | 1/5 | bump cost in the route (dropped) |
| 06.12.2026 | – | 1 | grass | 5 | 1:02.8 | 1:35.7 | 2:05.3 | – | 2:13.8 | – | 0.96 | 3/5 | bump cost in the route (dropped) |
| 06.12.2026 | – | 1 | desert | 5 | 0:44.6 | 1:05.4 | 1:27.6 | 1:54.9 | 1:45.9 | +6.8 % | 0.19 | 0/5 | bump cost in the route (dropped) |
| 06.12.2026 | – | 1 | snow | 5 | 0:46.8 | 1:12.9 | 1:46.4 | 2:22.2 | 2:00.1 | +22.8 % | 0.39 | 1/5 | same, rerun |
| 06.12.2026 | – | 1 | grass | 5 | 1:03.4 | 1:32.6 | 2:07.6 | 2:29.5 | 2:23.4 | +14.5 % | 1.00 | 3/5 | same, rerun |
| 06.12.2026 | – | 1 | desert | 5 | 0:44.2 | 1:03.2 | 1:28.8 | 1:52.6 | 1:48.3 | +4.6 % | 0.25 | 0/5 | same, rerun |
| 08.12.2026 | da795c3 | 1 | snow | 5 | 0:37.7 | 1:02.5 | 1:29.9 | 1:58.7 | 1:40.5 | +2.5 % | 0.63 | 2/5 | after tree and steering fixes |
| 08.12.2026 | da795c3 | 1 | grass | 5 | 0:51.6 | 1:11.9 | 1:33.8 | 1:55.6 | 1:49.9 | −11.5 % | 1.00 | 5/5 | after tree and steering fixes |
| 08.12.2026 | da795c3 | 1 | desert | 5 | 0:42.3 | 0:58.5 | 1:19.5 | 1:38.8 | 1:33.0 | −8.2 % | 0.53 | 0/5 | after tree and steering fixes |
| 08.12.2026 | da795c3+ | 1 | snow | 5 | 0:38.1 | 1:01.0 | 1:23.8 | 1:50.7 | 1:45.4 | −4.4 % | 0.67 | 1/5 | headings along reachable turns; room 0.03 per m/s; drive-out toward route |
| 08.12.2026 | da795c3+ | 1 | grass | 5 | 0:54.7 | 1:12.3 | 1:40.3 | 2:09.0 | 1:58.7 | −1.3 % | 1.00 | 3/5 | headings along reachable turns; room 0.03 per m/s; drive-out toward route |
| 08.12.2026 | da795c3+ | 1 | desert | 5 | 0:40.7 | 1:01.6 | 1:22.4 | 1:43.5 | 1:30.0 | −3.9 % | 0.24 | 0/5 | headings along reachable turns; room 0.03 per m/s; drive-out toward route |
