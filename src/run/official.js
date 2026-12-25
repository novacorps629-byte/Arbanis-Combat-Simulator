// The official comparison of stage 1 (P14): which runs belong to it, and playing those that are
// still missing. limits.js judges them.
//
//   npm run official                       plays every run that isn't finished yet
//   npm run official -- --only core        only those whose name starts with "core"
//   npm run official -- --report           judges what is finished, without playing
//
// Every run is a finished result like any other, in results/official, so "sim ask" and "sim replay"
// work on it with "--results results/official".

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { runBatch } from './batch.js';
import { loadContent } from './content.js';
import { preparePlan } from './fight.js';
import { gather, judge } from './limits.js';
import { RESULTS } from './results.js';

export const FIGHTS = 1000;
export const SEED = 14;
/** The six tests of D49: the five playtest fights and the long day. */
export const TESTS = ['the-crowd', 'two-blades', 'empty-armor', 'they-want-the-witch', 'the-forest-road', 'the-long-day'];

const WITCH = 'ailsa-kit';
const use = (id) => [`${WITCH}.use=${id}`];
const plays = (profile) => [`${WITCH}.profile=${profile}`];
/**
 * Who has the seat, and how the healing rule of the tactics notes is switched on and off. "On" is
 * how the approved profiles are saved. The killer and the controller are saved without the rule, so
 * they get it. The healer has a stronger one of its own, which goes off with it. "Off" is off for
 * the whole party.
 */
const OFF = ['party.heal-first=off'];
export const SEATS = {
  careful: { name: 'Ailsa, careful', on: [], off: OFF },
  cleric: { name: 'Comparison Cleric', on: use('comparison-cleric'), off: [...use('comparison-cleric'), ...OFF] },
  druid: { name: 'Comparison Druid', on: use('comparison-druid'), off: [...use('comparison-druid'), ...OFF] },
  wizard: { name: 'Comparison Wizard', on: use('comparison-wizard'), off: [...use('comparison-wizard'), ...OFF] },
  killer: { name: 'Ailsa, killer', on: [...plays('killer-ailsa'), `${WITCH}.heal-first=on`], off: [...plays('killer-ailsa'), ...OFF] },
  controller: { name: 'Ailsa, controller', on: [...plays('controller-ailsa'), `${WITCH}.heal-first=on`], off: [...plays('controller-ailsa'), ...OFF] },
  healer: { name: 'Ailsa, healer', on: plays('healer-ailsa'), off: [...plays('healer-ailsa'), `${WITCH}.rule.ally-hp-at-or-below-three-quarters=off`, ...OFF] },
};

/** The runs that D49's signs about the Knotted Cord and the Smoke Pot need, and the playtest sheet's own second runs. */
const EXTRAS = [
  { name: 'cord-without', test: 'they-want-the-witch', change: { without: 'knotted-cord' } },
  { name: 'smoke-none', test: 'the-forest-road', set: [`${WITCH}.carry.smoke-pot=0`, `${WITCH}.carry.healing-draught=3`] },
  { name: 'smoke-captain', test: 'the-forest-road', change: { opening: { who: WITCH, item: 'smoke-pot', at: 'bandit-captain-hand-crossbow' } } },
  { name: 'smoke-party', test: 'the-forest-road', change: { opening: { who: WITCH, item: 'smoke-pot', at: 'party' } } },
  { name: 'sheet-sleep-dust', test: 'the-crowd', set: [`${WITCH}.carry.smoke-pot=0`, `${WITCH}.carry.sleep-dust=1`] },
  { name: 'sheet-no-draughts', test: 'the-long-day', set: [`${WITCH}.carry.healing-draught=0`, `${WITCH}.carry.sleep-dust=1`, `${WITCH}.carry.vigor-broth=1`] },
];

const group = (heal, who) => (heal === 'off' ? 'off' : ['killer', 'controller', 'healer'].includes(who) ? 'styles' : 'core');
/** Every run by name, in the order they are played: what D49 asks for comes first. */
export const RUNS = [
  ...['on', 'off'].flatMap((heal) => Object.entries(SEATS).flatMap(([who, seat]) =>
    TESTS.map((test) => ({ name: `${group(heal, who)}-${who}-${heal}-${test}`, group: group(heal, who), who, heal, test, set: seat[heal] })))),
  ...EXTRAS.map((run) => ({ group: 'extra', set: [], ...run })),
].sort((a, b) => order(a) - order(b));
function order({ group: g, name }) {
  return ['core', 'extra', 'styles', 'off'].indexOf(g) + (name.startsWith('sheet') ? 2.5 : 0);
}

/** A run as a plan, with what "--set" can't say. */
export function planOf(run, content) {
  const plan = preparePlan(content, run.test, { set: run.set });
  const { without, opening } = run.change ?? {};
  if (without) {
    const build = structuredClone(content.characters.get(WITCH));
    const [key] = Object.entries(build.choices).find(([, chosen]) => chosen.includes(without));
    build.choices[key] = build.choices[key].filter((id) => id !== without);
    plan.characters = { [WITCH]: build };
    plan.changes.push({ change: `${WITCH} without ${without}`, say: `with Ailsa without ${without}` });
  }
  if (opening) {
    plan.opening = opening;
    plan.changes.push({ change: `${opening.who} opens with ${opening.item} at ${opening.at}`, say: `with Ailsa throwing the ${opening.item} at ${opening.at} first` });
  }
  return plan;
}

async function main() {
  const { values: { only = '', report, fights = String(FIGHTS), results = join(RESULTS, 'official') } } = parseArgs({
    options: { only: { type: 'string' }, report: { type: 'boolean' }, fights: { type: 'string' }, results: { type: 'string' } },
  });
  if (!report) {
    const content = await loadContent();
    if (content.problems.length) throw new Error('Some content has problems. Run "sim check" to see them.');
    for (const run of RUNS.filter(({ name }) => name.startsWith(only))) {
      if (existsSync(join(results, run.name, 'summary.json'))) continue;
      // The tactics go by the number of fights (D9), so a short trial has to ask for the fast ones.
      const tactics = Number(fights) === FIGHTS ? undefined : 'fast';
      const { summary, seconds } = await runBatch(planOf(run, content), { fights: Number(fights), seed: SEED, tactics, root: results, name: run.name });
      console.log(`${run.name}: won ${summary.totals.won} of ${summary.fights}, ${Math.round(seconds)} seconds`);
    }
  }
  const found = new Map();
  for (const run of RUNS) {
    const file = join(results, run.name, 'summary.json');
    if (!existsSync(file)) continue;
    // Kept beside the result, because reading every fight again takes a while.
    const kept = join(results, run.name, 'official.json');
    if (!existsSync(kept)) writeFileSync(kept, JSON.stringify(await gather({ run, folder: join(results, run.name), summary: JSON.parse(readFileSync(file, 'utf8')) })));
    found.set(run.name, JSON.parse(readFileSync(kept, 'utf8')));
  }
  const verdict = judge(found);
  writeFileSync(join(results, 'official.json'), `${JSON.stringify({ ...verdict, runs: Object.fromEntries(found) }, null, 1)}\n`);
  for (const line of verdict.lines) console.log(line);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
