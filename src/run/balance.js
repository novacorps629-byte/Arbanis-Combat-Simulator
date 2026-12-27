// The Arbanis balance report (P39): which fights belong to it, and playing those that are missing.
// balance-limits.js judges them.
//
//   npm run balance                          plays every run that isn't finished yet
//   npm run balance -- --only class-5        only those whose name starts with "class-5"
//   npm run balance -- --srd                 only the SRD's classes and monsters
//   npm run balance -- --minutes 9           starts no new run after 9 minutes
//   npm run balance -- --report              judges what is finished, without playing
//
// Every run is a small file in results/balance with its totals, its seed and the whole fight, so
// that any of its fights can be played again. All of them use the fast tactics.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Worker } from 'node:worker_threads';
import { judge } from './balance-limits.js';
import { CLASS_FIGHTS, CREATURE_FIGHTS } from './balance-fights.js';
import { loadContent } from './content.js';
import { preparePlan } from './fight.js';
import { joinMembers, tacticsOf } from './quick.js';
import { RESULTS } from './results.js';
import { addTally, createTotals } from './totals.js';

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
export const SEED = 39;
/** How often a class plays each of its fights, a creature of Allen's, and an SRD monster it is compared with. */
export const FIGHTS = { class: 100, arbanis: 100, srd: 40 };
const FIGHTS_PER_JOB = 5;

/** The three who are there whoever has the fourth seat, and the fourth when creatures are compared. */
export const PARTY = ['fighter', 'cleric', 'wizard'];
const FOURTH = 'rogue';
/** Arbanis classes, each with the SRD classes it is compared with. */
export const SEATS = {
  casters: { arbanis: ['witch/seer', 'witch/cauldron-witch', 'witch/malefic-witch'], srd: ['bard', 'cleric', 'druid', 'sorcerer', 'warlock', 'wizard'] },
  fighters: { arbanis: ['monk/warrior-of-the-weird-sisterhood'], srd: ['barbarian', 'fighter', 'monk/warrior-of-the-open-hand', 'paladin', 'ranger', 'rogue'] },
};

/** An SRD monster's Challenge Rating as a number. */
export const rating = ({ cr }) => (String(cr).includes('/') ? 1 / Number(cr.split('/')[1]) : Number(cr));
/** Each Challenge Rating in the order they come, for "up to two ratings away". */
const LADDER = [0, 0.125, 0.25, 0.5, ...Array.from({ length: 30 }, (_, i) => i + 1)];
const ENOUGH = 10;
const AWAY = 2;

/** The SRD monsters that a creature of this Challenge Rating is compared with. */
export function peersOf(cr, catalog) {
  const srd = Object.values(catalog.monsters).filter(({ source }) => source !== 'arbanis').sort((a, b) => (a.id < b.id ? -1 : 1));
  const at = LADDER.indexOf(cr);
  let peers = [];
  for (let away = 0; away <= AWAY && peers.length < ENOUGH; away++) {
    const near = LADDER.slice(Math.max(0, at - away), at + away + 1);
    peers = srd.filter((monster) => near.includes(rating(monster)));
  }
  return peers.map(({ id }) => id);
}

/** Every run by name: who fights what, and how often. */
export function runsFor(content) {
  const { monsters } = content.catalog;
  const runs = [];
  for (const [level, fights] of Object.entries(CLASS_FIGHTS)) for (const [kind, { arbanis, srd }] of Object.entries(SEATS)) for (const seat of [...arbanis, ...srd]) {
    for (const [fight, enemies] of Object.entries(fights)) {
      runs.push({ name: `class-${level}-${fight}-${seat.replace('/', '-')}`, part: 'class', kind, seat, isArbanis: arbanis.includes(seat), level: Number(level), fight, enemies, fights: FIGHTS.class });
    }
  }
  const ours = Object.values(monsters).filter(({ source }) => source === 'arbanis').sort((a, b) => rating(a) - rating(b) || (a.id < b.id ? -1 : 1));
  for (const cr of new Set(ours.map(rating))) {
    const { level, count } = CREATURE_FIGHTS[cr];
    const mine = ours.filter((monster) => rating(monster) === cr).map(({ id }) => id);
    for (const [isArbanis, ids] of [[true, mine], [false, peersOf(cr, content.catalog)]]) for (const id of ids) {
      runs.push({ name: `creature-${cr}-${id}`, part: 'creature', cr, creature: id, isArbanis, level, enemies: { [id]: count }, fights: isArbanis ? FIGHTS.arbanis : FIGHTS.srd });
    }
  }
  return runs;
}

const heroOf = (words, level) => {
  const [id, subclass] = words.split('/');
  return { hero: { class: id, level, ...(subclass && level >= 3 ? { subclass } : {}) } };
};

/** A run as a plan. */
export function planOf({ name, seat = FOURTH, level, enemies }, content) {
  const setup = {
    id: name, name, type: 'setup', source: 'quick fight', request: name, map: 'open-field-20x12',
    sides: [{ name: 'party', members: [] }, { name: 'enemies', members: [] }],
    limits: { maxRounds: 30 }, options: { attackDowned: false },
  };
  joinMembers(setup, 'party', [...PARTY, seat].map((words) => heroOf(words, level)), content);
  for (const [use, count] of Object.entries(enemies)) {
    joinMembers(setup, 'enemies', Array.from({ length: count }, () => ({ use, profile: tacticsOf(content.catalog.monsters[use]) })), content);
  }
  return preparePlan({ ...content, setups: new Map([[name, setup]]), days: new Map() }, name);
}

/**
 * Plays runs on every core, one after another, and gives each one's result to `finished`. A run that
 * stops with a mistake in the simulator has a `problem` instead of totals, and the others go on.
 */
export async function play(runs, content, finished, { cores = availableParallelism(), until = Infinity, seed = SEED } = {}) {
  const jobs = (function* () {
    for (const run of runs) {
      if (performance.now() > until) return;
      const plan = planOf(run, content);
      open.set(run.name, { run, plan, started: performance.now(), totals: createTotals('party'), rules: {}, left: run.fights });
      for (let first = 1; first <= run.fights; first += FIGHTS_PER_JOB) {
        yield { plan, name: run.name, seed, first, last: Math.min(run.fights, first + FIGHTS_PER_JOB - 1) };
      }
    }
  })();
  const open = new Map();
  await Promise.all(Array.from({ length: cores }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./balance-worker.js', import.meta.url), { resourceLimits: { maxYoungGenerationSizeMb: 96 } });
    const next = () => {
      const { value, done } = jobs.next();
      if (done) worker.terminate().then(resolve, reject);
      else worker.postMessage(value);
    };
    worker.on('error', reject);
    worker.on('message', ({ ready, name, tallies = [], rules, problem }) => {
      try {
        if (!ready) {
          const entry = open.get(name);
          if (problem) entry.problem ??= problem;
          for (const tally of tallies) addTally(entry.totals, tally);
          Object.assign(entry.rules, rules);
          entry.left -= Math.min(FIGHTS_PER_JOB, entry.left);
          if (!entry.left) {
            open.delete(name);
            const { run, plan, started, totals, problem: wrong } = entry;
            finished({ ...run, simulator: version, rules: entry.rules, tactics: 'fast', seed, seconds: Math.round((performance.now() - started) / 100) / 10, plan, ...(wrong ? { problem: wrong } : { totals }) });
          }
        }
        next();
      } catch (error) {
        reject(error);
      }
    });
  })));
}

/** What every finished run says, by its name. */
function readAll(root, runs) {
  return runs.map(({ name }) => join(root, `${name}.json`)).filter((file) => existsSync(file)).map((file) => JSON.parse(readFileSync(file, 'utf8')));
}

async function main() {
  const { values: { only = '', report, srd, minutes, results: root = join(RESULTS, 'balance') } } = parseArgs({
    options: { only: { type: 'string' }, report: { type: 'boolean' }, srd: { type: 'boolean' }, minutes: { type: 'string' }, results: { type: 'string' } },
  });
  const content = await loadContent();
  if (content.problems.length) throw new Error('Some content has problems. Run "sim check" to see them.');
  const runs = runsFor(content);
  mkdirSync(root, { recursive: true });
  if (!report) {
    const wanted = runs.filter(({ name, isArbanis }) => name.startsWith(only) && !(srd && isArbanis) && !existsSync(join(root, `${name}.json`)));
    let done = 0;
    await play(wanted, content, (result) => {
      writeFileSync(join(root, `${result.name}.json`), `${JSON.stringify(result)}\n`);
      console.log(`${++done} of ${wanted.length}, ${result.name}: ${result.problem ? result.problem.split('\n')[0] : `won ${result.totals.won} of ${result.fights}`}, ${result.seconds} seconds`);
    }, { until: minutes ? performance.now() + Number(minutes) * 60_000 : Infinity });
  }
  const verdict = judge(readAll(root, runs));
  writeFileSync(join(root, 'balance.json'), `${JSON.stringify(verdict, null, 1)}\n`);
  if (report) for (const line of verdict.lines) console.log(line);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
