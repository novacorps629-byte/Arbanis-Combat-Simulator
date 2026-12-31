// The Arbanis balance report (P39): which fights belong to it, and playing those that are missing.
// balance-limits.js judges them.
//
//   npm run balance                          plays every run that isn't finished yet
//   npm run balance -- --only class-5        only those whose name starts with "class-5"
//   npm run balance -- --witch               only the witches and the SRD's casters (--level 5 for one level)
//   npm run balance -- --srd                 only the SRD's classes and monsters
//   npm run balance -- --minutes 9           starts no new run after 9 minutes
//   npm run balance -- --report              judges what is finished, without playing
//
// Every run is a small file in results/balance with its totals, its seed and the whole fight, so
// that any of its fights can be played again. All of them use the fast tactics. The classes play in
// rounds, and one that is clearly within the limits at a level stops there (balance-early.js).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Worker } from 'node:worker_threads';
import { FIRST, isClear, STEP } from './balance-early.js';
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

/** "paladin/oath-of-devotion" as a hero. What follows a colon is a change to their spells, see `withSpells`. */
const heroOf = (words, level, lists = {}) => {
  const [id, subclass] = words.split(':')[0].split('/');
  return { hero: { class: id, level, ...(subclass && level >= 3 ? { subclass } : {}), ...(lists[id] ? { prefers: lists[id] } : {}) } };
};

/** "paladin/oath-of-devotion:command>searing-smite" plays with the second spell in place of the first. Only for
 * tests: the ready-made characters stay as they are. A level at which the first isn't chosen is an error.
 * "monk/warrior-of-the-weird-sisterhood:used>weird-mastery-mass-suggestion" starts with one use of that already spent. */
function withSpells(plan, party) {
  for (const words of party.filter((text) => text.includes(':'))) {
    const [hero, change] = words.split(':');
    const [from, to] = change.split('>');
    for (const { setup } of plan.parts) {
      const [use, character] = Object.entries(setup.characters).find(([, { class: id, subclass }]) => `${id}/${subclass}` === hero);
      if (from === 'used') {
        for (const { members } of setup.sides) for (const member of members) if (member.use === use) member.used = { [`${character.class}:${to}`]: 1 };
        continue;
      }
      const lists = Object.values(character.build.choices);
      if (lists.some((list) => list.includes(to))) throw new Error(`${hero} already has ${to}.`);
      // A wizard has it twice: in the spellbook and among the prepared spells.
      const having = lists.filter((ids) => ids.includes(from));
      if (!having.length) throw new Error(`${hero} doesn't have ${from}.`);
      for (const list of having) list[list.indexOf(from)] = to;
    }
  }
  return plan;
}

/** A run as a plan. `party` names all four, for a run that isn't about the fourth seat. `lists` holds the spells that
 * each class picks from (fair-spells.js). */
export function planOf({ name, seat = FOURTH, party = [...PARTY, seat], level, enemies, map = 'open-field-20x12', lists }, content) {
  const setup = {
    id: name, name, type: 'setup', source: 'quick fight', request: name, map,
    sides: [{ name: 'party', members: [] }, { name: 'enemies', members: [] }],
    limits: { maxRounds: 30 }, options: { attackDowned: false },
  };
  joinMembers(setup, 'party', party.map((words) => heroOf(words, level, lists)), content);
  for (const [use, count] of Object.entries(enemies)) {
    joinMembers(setup, 'enemies', Array.from({ length: count }, () => ({ use, profile: tacticsOf(content.catalog.monsters[use]) })), content);
  }
  return withSpells(preparePlan({ ...content, setups: new Map([[name, setup]]), days: new Map() }, name), party);
}

/** The share of its Hit Points that the party had left, without familiars and the like. */
export function shareLeft({ creatures }) {
  const all = Object.values(creatures).filter(({ side, owner }) => side === 'party' && !owner);
  return all.reduce((sum, { hp }) => sum + hp, 0) / all.reduce((sum, { max }) => sum + max, 0);
}

/**
 * Plays runs on every core, one after another, and gives each one's result to `finished`. A run that
 * stops with a mistake in the simulator has a `problem` instead of totals, and the others go on.
 * @param {object[]} runs each with `upTo` when not all of its fights are wanted yet, and `before`, its result so far
 */
export async function play(runs, content, finished, { cores = availableParallelism(), until = Infinity, seed = SEED } = {}) {
  const open = new Map();
  const jobs = (function* () {
    for (const { before, upTo, ...run } of runs) {
      if (performance.now() > until) return;
      const last = upTo ?? run.fights;
      const from = (before?.totals.fights ?? 0) + 1;
      const plan = before?.plan ?? planOf(run, content);
      const jobsLeft = Math.ceil((last - from + 1) / FIGHTS_PER_JOB);
      open.set(run.name, { run, plan, started: performance.now(), before, totals: before?.totals ?? createTotals('party'), each: before?.each ?? [], rules: { ...before?.rules }, jobsLeft });
      for (let first = from; first <= last; first += FIGHTS_PER_JOB) {
        yield { plan, name: run.name, seed, first, last: Math.min(last, first + FIGHTS_PER_JOB - 1) };
      }
    }
  })();
  await Promise.all(Array.from({ length: cores }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./balance-worker.js', import.meta.url), { resourceLimits: { maxYoungGenerationSizeMb: 96 } });
    const next = () => {
      const { value, done } = jobs.next();
      if (done) worker.terminate().then(resolve, reject);
      else worker.postMessage(value);
    };
    worker.on('error', reject);
    worker.on('message', ({ ready, name, first, tallies = [], rules, problem }) => {
      try {
        if (!ready) {
          const entry = open.get(name);
          if (problem) entry.problem ??= problem;
          tallies.forEach((tally, i) => {
            addTally(entry.totals, tally);
            entry.each[first - 1 + i] = [Number(tally.winner === 'party'), Number(shareLeft(tally).toFixed(4))];
          });
          Object.assign(entry.rules, rules);
          entry.jobsLeft--;
          if (!entry.jobsLeft) {
            open.delete(name);
            const { run, plan, started, before, totals, each, problem: wrong } = entry;
            const seconds = Math.round((performance.now() - started) / 100) / 10 + (before?.seconds ?? 0);
            finished({ ...run, simulator: version, rules: entry.rules, tactics: 'fast', seed, seconds, plan, ...(wrong ? { problem: wrong } : { totals, each }) });
          }
        }
        next();
      } catch (error) {
        reject(error);
      }
    });
  })));
}

/**
 * Plays the classes level by level, in rounds, until every Arbanis class is clearly within the limits
 * at that level or has played all of its fights.
 * @param {object[]} runs the class runs of runsFor
 * @param {(name: string) => object|undefined} read a run's result so far
 * @param {(result: object) => void} write
 */
export async function playClasses(runs, content, read, write, { srdOnly = false, until = Infinity, ...how } = {}) {
  for (const group of Map.groupBy(runs, ({ level, kind }) => `${level} ${kind}`).values()) {
    const seats = [...Map.groupBy(group, ({ seat }) => seat).values()];
    const srd = seats.filter(([{ isArbanis }]) => !isArbanis);
    const results = (seat) => seat.map(({ name }) => read(name) ?? { each: [] });
    let left = seats.filter(([{ isArbanis }]) => isArbanis);
    for (let upTo = FIRST; left.length; upTo += STEP) {
      const wanted = [...srd, ...(srdOnly ? [] : left)].flat().map((run) => ({ ...run, upTo, before: read(run.name) }))
        .filter(({ before }) => !before?.problem && (before?.totals.fights ?? 0) < upTo);
      await play(wanted, content, write, { until, ...how });
      if (performance.now() > until) return;
      if (srdOnly) break;
      if (upTo >= FIGHTS.class) break;
      left = left.filter((seat) => !isClear(results(seat), srd.map(results), FIGHTS.class));
    }
  }
}

/** What every finished run says, by its name. */
function readAll(root, runs) {
  return runs.map(({ name }) => join(root, `${name}.json`)).filter((file) => existsSync(file)).map((file) => JSON.parse(readFileSync(file, 'utf8')));
}

async function main() {
  const { values: { only = '', level, witch, report, srd, minutes, results: root = join(RESULTS, 'balance') } } = parseArgs({
    options: { only: { type: 'string' }, level: { type: 'string' }, witch: { type: 'boolean' }, report: { type: 'boolean' }, srd: { type: 'boolean' }, minutes: { type: 'string' }, results: { type: 'string' } },
  });
  const content = await loadContent();
  if (content.problems.length) throw new Error('Some content has problems. Run "sim check" to see them.');
  const runs = runsFor(content);
  mkdirSync(root, { recursive: true });
  if (!report) {
    const until = minutes ? performance.now() + Number(minutes) * 60_000 : Infinity;
    const file = (name) => join(root, `${name}.json`);
    const read = (name) => (existsSync(file(name)) ? JSON.parse(readFileSync(file(name), 'utf8')) : undefined);
    const write = (result) => {
      writeFileSync(file(result.name), `${JSON.stringify(result)}\n`);
      console.log(`${result.name}: ${result.problem ? result.problem.split('\n')[0] : `won ${result.totals.won} of ${result.totals.fights}`}, ${Math.round(result.seconds)} seconds`);
    };
    const wanted = runs.filter((run) => run.name.startsWith(only) && (!witch || run.kind === 'casters') && (!level || String(run.level) === level));
    await playClasses(wanted.filter(({ part }) => part === 'class'), content, read, write, { srdOnly: srd, until });
    await play(wanted.filter(({ part, name, isArbanis }) => part === 'creature' && !(srd && isArbanis) && !read(name)), content, write, { until });
  }
  const verdict = judge(readAll(root, runs));
  writeFileSync(join(root, 'balance.json'), `${JSON.stringify(verdict, null, 1)}\n`);
  if (report) for (const line of verdict.lines) console.log(line);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
