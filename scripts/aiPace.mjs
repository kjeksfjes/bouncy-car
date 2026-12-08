// Dev: how fast the AI gets down the mountain, against the user's best runs, logged run by run in
// docs/ai-pace.md (see there for how to read it).
//
// Each biome: the game at ?dev&start=<start>&skill=<skill> in headed Chrome (the dev server must be
// running: npm run dev), the AI cars lined up on the grid (Shift+N), and the player's car on
// autopilot at the same skill (P). Every car is sampled once a second of game time for
// `seconds` s; traffic is told it can see every car, so none is taken away for falling behind.
// Per car: when it got 1000, 1500, 2000 and 2500 m down from the start (in between two samples,
// interpolated), the integrity it lost, and whether it wrecked (no integrity left, or its engine
// dead). The autopilot's car is replaced after a wreck: it counts as one car, its loss summed over
// all of them. The raw samples go to ai-logs/pace-<time>.json (not in git); a row per biome is added to
// docs/ai-pace.md.
//
// Usage: node scripts/aiPace.mjs [--skill 1] [--seconds 150] [--biomes snow,grass,desert] [--note "…"]
// Takes about `seconds` s of wall time per biome, plus ~10 s to load each.
import { chromium } from '@playwright/test';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const BIOMES = [
  { name: 'snow', start: 0 },
  { name: 'grass', start: 5000 },
  { name: 'desert', start: 11000 },
];
const MARKS = [1000, 1500, 2000, 2500];
/** The user's best runs (split timer, 06.12.2026; desert with mixed descents), s to each of MARKS. */
const USER_BEST = {
  snow: [33.6, 55.1, 82.2, 115.8],
  grass: [62.2, 89.1, 113.9, 130.6],
  desert: [51.4, 73.1, 89.2, 107.6],
};
const URL = 'http://localhost:5291';
const LOG = 'docs/ai-pace.md';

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
const seconds = Number(args.seconds ?? 150);
const biomes = args.biomes ? BIOMES.filter((b) => args.biomes.split(',').includes(b.name)) : BIOMES;
const note = args.note ?? '';

const commit = execSync('git rev-parse --short HEAD').toString().trim();
const dirty = execSync('git status --porcelain -- src').toString().trim() !== '';
const started = new Date();

const browser = await chromium.launch({ channel: 'chrome', headless: false });
const raw = { skill, seconds, commit, dirty, started: started.toISOString(), biomes: {} };
for (const biome of biomes) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', (e) => console.error(`${biome.name}: page error: ${e.message}`));
  await page.goto(`${URL}/?dev&start=${biome.start}&skill=${skill}`);
  await page.waitForFunction(() => window.__bouncy && window.__bouncy.traffic, null, { timeout: 60000 });
  await page.waitForTimeout(4000);
  await page.click('body');
  if (!(await page.evaluate(() => window.__bouncy.devKept.grid))) {
    await page.keyboard.down('Shift');
    await page.keyboard.press('KeyN');
    await page.keyboard.up('Shift');
  }
  await page.waitForFunction(() => window.__bouncy.traffic.cars.length >= 4, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    const g = window.__bouncy;
    const update = g.traffic.update.bind(g.traffic);
    g.traffic.update = (dt, player, view) => update(dt, player, { ...view, canSee: () => true });
    const ids = new Map();
    const pace = (window.__pace = { steps: 0, samples: [] });
    const step = g.world.step.bind(g.world);
    g.world.step = (...a) => {
      step(...a);
      if (++pace.steps % 60 !== 0) return;
      const cars = [{ car: g.car, name: 'autopilot' }, ...g.traffic.cars.map((t) => ({ car: t.car, name: t.name ?? t.paint }))];
      pace.samples.push({
        t: pace.steps / 60,
        cars: cars.map(({ car, name }) => {
          // The player's car is one entry however often it's replaced (a wreck gets a new car).
          if (!ids.has(car)) ids.set(car, car === g.car ? 'autopilot' : ids.size);
          const p = car.body.translation();
          const v = car.body.linvel();
          return { id: ids.get(car), name, down: -p.z, x: p.x, speed: Math.hypot(v.x, v.y, v.z), integrity: car.integrity, alive: car.engineAlive };
        }),
      });
    };
  });
  await page.keyboard.press('KeyP');
  const t0 = Date.now();
  await page.waitForFunction((s) => window.__pace.steps >= s * 60, seconds, { timeout: seconds * 6000, polling: 2000 });
  raw.biomes[biome.name] = { start: biome.start, wallSeconds: (Date.now() - t0) / 1000, samples: await page.evaluate(() => window.__pace.samples) };
  console.log(`${biome.name}: done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  await page.close();
}
await browser.close();

mkdirSync('ai-logs', { recursive: true });
const rawFile = `ai-logs/pace-${started.toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(rawFile, JSON.stringify(raw));

const rows = Object.entries(raw.biomes).map(([name, b]) => summarise(name, b));
const date = started.toLocaleDateString('en-GB', { timeZone: 'Europe/Oslo' }).replace(/\//g, '.');
const lines = rows.map(
  (r) =>
    `| ${date} | ${commit}${dirty ? '+' : ''} | ${skill} | ${r.name} | ${r.cars} | ${r.marks.map(clock).join(' | ')} | ${clock(r.best)} | ${versus(r.marks[3], USER_BEST[r.name][3])} | ${r.lost.toFixed(2)} | ${r.wrecks} | ${note} |`,
);
appendFileSync(LOG, lines.join('\n') + '\n');
console.log(lines.join('\n'));
console.log(`Raw samples: ${rawFile}`);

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
    lost: median(cars.map((track) => track.reduce((sum, c, i) => sum + (i ? Math.max(0, track[i - 1].integrity - c.integrity) : 0), 0))),
    wrecks: `${cars.filter((track) => track.some((c) => c.integrity <= 0 || !c.alive)).length}/${cars.length}`,
  };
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

/** How much slower (+) or faster (−) than the user's time, in %. */
function versus(ai, user) {
  if (ai == null) return '–';
  const p = ((ai - user) / user) * 100;
  return `${p >= 0 ? '+' : '−'}${Math.abs(p).toFixed(1)} %`;
}
