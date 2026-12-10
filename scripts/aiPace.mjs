// Dev: how fast the AI gets down the mountain, and what costs its cars integrity.
//
// Each biome: the game at ?dev&start=<start>&skill=<skill> in headed Chrome (the dev server must be
// running: npm run dev), the controls card hidden and the sound muted, the AI cars lined up on
// the grid (Shift+N), and the player's car on autopilot at the same skill (P). Every car is sampled once a second of game time for
// `seconds` s; lined up, they race (see Traffic.lineUp), so none is taken away for falling behind.
// Per car: when it got 1000, 1500, 2000 and 2500 m down from the start (in between two samples,
// interpolated), the integrity it lost, and whether it wrecked (no integrity left, or its engine
// dead). The autopilot's car is replaced after a wreck: it counts as one car, its loss summed over
// all of them. Every physics step that costs a car integrity is recorded too (what it touched, its
// speed, how long it had flown if it just landed, what its driver was doing), and the loss printed by cause. Wear and
// wrecks count from SETTLED s in. Printed per biome: the cars' median time to each mark, the best
// to the last, the median integrity lost (1 = all of it), the wrecks and the loss by cause. Runs
// vary a lot (about ±8 % in time), so one run can't tell a small change. The raw samples and hits
// go to ai-logs/pace-<time>.json (not in git).
//
// Usage: node scripts/aiPace.mjs [--skill 1] [--sloppy] [--seconds 150] [--biomes snow,grass,desert]
// (--sloppy: sloppy drivers rather than careful ones, see DriverStyle.sloppy)
// Takes about `seconds` s of wall time per biome, plus ~10 s to load each.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const BIOMES = [
  { name: 'snow', start: 0 },
  { name: 'grass', start: 5000 },
  { name: 'desert', start: 11000 },
];
const MARKS = [1000, 1500, 2000, 2500];
/** Wear counts from this many s in: the grid start's pile-up isn't what a race is like. */
const SETTLED = 15;
const URL = 'http://localhost:5291';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(' ')
    .split('--')
    .filter(Boolean)
    .map((a) => {
      const [k, ...v] = a.trim().split(' ');
      return [k, v.join(' ')];
    }),
);
const skill = Number(args.skill ?? 1);
const sloppy = 'sloppy' in args;
const seconds = Number(args.seconds ?? 150);
const biomes = args.biomes ? BIOMES.filter((b) => args.biomes.split(',').includes(b.name)) : BIOMES;

const commit = execSync('git rev-parse --short HEAD').toString().trim();
const dirty = execSync('git status --porcelain -- src').toString().trim() !== '';
const started = new Date();

const browser = await chromium.launch({ channel: 'chrome', headless: false });
const raw = { skill, sloppy, seconds, commit, dirty, started: started.toISOString(), biomes: {} };
for (const biome of biomes) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', (e) => console.error(`${biome.name}: page error: ${e.message}`));
  await page.goto(`${URL}/?dev&start=${biome.start}&skill=${skill}${sloppy ? '&sloppy' : ''}`);
  await page.waitForFunction(() => window.__bouncy && window.__bouncy.traffic, null, { timeout: 60000 });
  await page.waitForTimeout(4000);
  await page.click('body');
  // Out of the way while it runs: the controls card hidden (?) and the sound muted (M), each only
  // if it's on, as both are toggles.
  const { legend, muted } = await page.evaluate(() => ({ legend: !window.__bouncy.hud.hidden.dev, muted: window.__bouncy.audio.muted }));
  if (legend) await page.keyboard.press('?');
  if (!muted) await page.keyboard.press('KeyM');
  if (!(await page.evaluate(() => window.__bouncy.devKept.grid))) {
    await page.keyboard.down('Shift');
    await page.keyboard.press('KeyN');
    await page.keyboard.up('Shift');
  }
  await page.waitForFunction(() => window.__bouncy.traffic.cars.length >= 4, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    const g = window.__bouncy;
    // Each car is one entry however often it's replaced (a wreck gets a new car): known by its driver.
    const ids = new Map();
    const pace = (window.__pace = { steps: 0, samples: [], hits: [] });
    const step = g.world.step.bind(g.world);
    // Each car as the step before left it: a car takes a hit's damage after the physics step.
    const last = new Map();
    g.world.step = (...a) => {
      const all = [{ car: g.car, driver: g.ai }, ...g.traffic.cars.map((t) => ({ car: t.car, driver: t.driver }))];
      // Every step that cost a car integrity: what it touched, how fast it went, what the driver was doing.
      for (const { car, driver } of all) {
        const v = car.body.linvel();
        const b = last.get(car);
        // The last flight's length, for a while after it lands (airTime is back to 0 by the landing's hit).
        const since = car.airTime > 0 ? 0 : (b?.since ?? 1) + 1 / 60;
        const flight = car.airTime > 0 ? car.airTime : since < 0.25 ? (b?.flight ?? 0) : 0;
        const now = { integrity: car.integrity, speed: Math.hypot(v.x, v.y, v.z), flight, since };
        last.set(car, now);
        if (!b || now.integrity >= b.integrity || ids.get(driver) === undefined) continue;
        pace.hits.push({
          t: pace.steps / 60,
          id: ids.get(driver),
          loss: b.integrity - now.integrity,
          speed: b.speed,
          after: now.speed,
          air: now.flight,
          touching: car.stepSample().touching.filter((c) => c.part !== 'ground' || c.surface !== 'ground').map((c) => `${c.surface}/${c.part}`),
          forest: driver.forest,
          doing: driver.doing,
          down: -car.body.translation().z,
          // A big hit: the driver's drive records from just before it (see AiTrace).
          ...(b.integrity - now.integrity > 0.1 && driver.trace
            ? { before: driver.trace.records.filter((r) => r.kind === 'drive' && r.t > driver.trace.now - 4) }
            : {}),
        });
      }
      step(...a);
      if (++pace.steps % 60 !== 0) return;
      const cars = [{ car: g.car, driver: g.ai, name: 'autopilot' }, ...g.traffic.cars.map((t) => ({ car: t.car, driver: t.driver, name: t.name ?? t.paint }))];
      pace.samples.push({
        t: pace.steps / 60,
        cars: cars.map(({ car, driver, name }) => {
          if (!ids.has(driver)) ids.set(driver, driver === g.ai ? 'autopilot' : ids.size);
          const p = car.body.translation();
          const v = car.body.linvel();
          return { id: ids.get(driver), name, down: -p.z, x: p.x, speed: Math.hypot(v.x, v.y, v.z), integrity: car.integrity, alive: car.engineAlive };
        }),
      });
    };
  });
  await page.keyboard.press('KeyP');
  const t0 = Date.now();
  await page.waitForFunction((s) => window.__pace.steps >= s * 60, seconds, { timeout: seconds * 6000, polling: 2000 });
  const { samples, hits } = await page.evaluate(() => window.__pace);
  raw.biomes[biome.name] = { start: biome.start, wallSeconds: (Date.now() - t0) / 1000, samples, hits };
  console.log(`${biome.name}: done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  await page.close();
}
await browser.close();

mkdirSync('ai-logs', { recursive: true });
const rawFile = `ai-logs/pace-${started.toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(rawFile, JSON.stringify(raw));

console.log(`\nSkill ${skill}${sloppy ? ' sloppy' : ''}, ${commit}${dirty ? ' (with uncommitted changes under src/)' : ''}`);
for (const [name, b] of Object.entries(raw.biomes)) {
  const r = summarise(name, b);
  console.log(`${r.name}: ${r.cars} cars; ${MARKS.map((m, i) => `${m} m ${clock(r.marks[i])}`).join(', ')}; best ${clock(r.best)}; lost ${r.lost.toFixed(2)}; wrecks ${r.wrecks}`);
}
console.log(`Raw samples: ${rawFile}`);
for (const [name, b] of Object.entries(raw.biomes))
  console.log(`\n${name}: integrity lost by cause (all cars, from ${SETTLED} s)\n${causes(b.hits.filter((h) => h.t > SETTLED))}`);

/** Per biome: the cars' median time to each mark, the best to the last, median integrity lost, wrecks. */
function summarise(name, b) {
  const ids = [...new Set(b.samples.flatMap((s) => s.cars.map((c) => c.id)))];
  const cars = ids.map((id) => b.samples.flatMap((s) => s.cars.filter((c) => c.id === id).map((c) => ({ ...c, t: s.t }))));
  const times = cars.map((track) => MARKS.map((m) => reached(track, b.start + m)));
  return {
    name,
    cars: cars.length,
    marks: MARKS.map((_, i) => median(times.map((t) => t[i]))),
    best: Math.min(...times.map((t) => t[MARKS.length - 1] ?? Infinity)),
    // A rise is a new car (the autopilot's, after a wreck): only the drops count.
    lost: median(cars.map((track) => track.reduce((sum, c, i) => sum + (i && c.t > SETTLED ? Math.max(0, track[i - 1].integrity - c.integrity) : 0), 0))),
    wrecks: `${cars.filter((track) => track.some((c) => c.t > SETTLED && (c.integrity <= 0 || !c.alive))).length}/${cars.length}`,
  };
}

/**
 * The hits' integrity loss summed by cause: what the car touched (a tree, rock, another car,
 * or the ground: a landing after over `LANDING_AIR` s in the air, else a knock), forest mode or open
 * ground, and speed before the hit (10 m/s bands).
 */
function causes(hits) {
  const LANDING_AIR = 0.2;
  const groups = new Map();
  for (const h of hits) {
    const what = ['tree', 'rock', 'metal'].find((w) => h.touching.some((c) => c.startsWith(w))) ?? (h.air > LANDING_AIR ? 'landing' : 'ground');
    const band = `${Math.floor(h.speed / 10) * 10}–${Math.floor(h.speed / 10) * 10 + 10} m/s`;
    const key = `${what.padEnd(8)} ${(h.forest ? 'forest' : 'open').padEnd(7)} ${band}`;
    const g = groups.get(key) ?? { loss: 0, n: 0 };
    g.loss += h.loss;
    g.n++;
    groups.set(key, g);
  }
  const total = hits.reduce((s, h) => s + h.loss, 0);
  return [...groups]
    .sort((a, b) => b[1].loss - a[1].loss)
    .map(([k, g]) => `  ${k.padEnd(32)} ${g.loss.toFixed(2).padStart(5)} (${((g.loss / total) * 100).toFixed(0).padStart(2)} %) in ${g.n} hits`)
    .join('\n');
}

/** When the track first got `down` m down (interpolated between samples), or null. */
function reached(track, down) {
  for (let i = 1; i < track.length; i++) {
    const a = track[i - 1];
    const b = track[i];
    if (b.down >= down) return a.t + ((down - a.down) / (b.down - a.down)) * (b.t - a.t);
  }
  return null;
}

/** The median, a car that never got there counting as slowest; null if half or more never did. */
function median(values) {
  const sorted = values.map((v) => v ?? Infinity).sort((a, b) => a - b);
  const mid = sorted.length / 2;
  const m = sorted.length % 2 ? sorted[Math.floor(mid)] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Number.isFinite(m) ? m : null;
}

function clock(s) {
  if (s == null || !Number.isFinite(s)) return '–';
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}

