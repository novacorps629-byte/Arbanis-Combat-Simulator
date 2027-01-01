// The balance report's adventuring days (P39): four fights in a row with a Short Rest between them,
// so that what a class spends stays spent. The last of them, which decides nearly every day, can also
// be played by a party that is fully rested, to see what the day itself changes.
//
//   node src/run/balance-days.js --srd              only the SRD casters of the comparison
//   node src/run/balance-days.js --level 5          one level
//   node src/run/balance-days.js --days 100         how many days for each class at each level
//   node src/run/balance-days.js --rested           only the last fight of each day, by a rested party
//
// Everyone else is as in balance.js: the same Fighter, Cleric and Wizard, ready-made characters, the
// fast tactics and the open field. Each result is a file in results/balance-days with one line a day.

import { mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { planOf, SEED } from './balance.js';
import { DAY_FIGHTS } from './balance-fights.js';
import { loadContent } from './content.js';
import { playPlan } from './day.js';
import { contentFor, seedOf } from './fight.js';
import { tallyFight } from './tally.js';

export const DAY_SEATS = { arbanis: ['witch/seer', 'witch/cauldron-witch', 'witch/malefic-witch'], srd: ['sorcerer', 'cleric', 'warlock'] };

/** A day as a plan: four fights with the same party, and a Short Rest between them. */
export function dayOf({ name, seat, party, level, fights }, content) {
  const plans = fights.map((enemies, i) => planOf({ name: `${name}-${i + 1}`, seat, party, level, enemies }, content));
  const parts = plans.flatMap(({ parts: [part] }, i) => (i ? [{ rest: 'short' }, part] : [part]));
  // Both Clerics can cast Cure Wounds and Prayer of Healing between fights.
  // In a party of its own (balance-party-days.js) that is anyone who knows the spells.
  const healers = party ? healersOf(plans[0].parts[0].setup) : seat === 'cleric' ? ['cleric', 'cleric-2'] : ['cleric'];
  return { ...plans[0], id: name, name, kind: 'day', parts, healers, profiles: Object.assign({}, ...plans.map(({ profiles }) => profiles)) };
}

const HEALERS = ['cleric', 'druid', 'bard', 'witch', 'witch-2', 'paladin', 'ranger'];
/** Everyone in a party who may know Cure Wounds, the best healers first. The rest passes over whoever doesn't. */
export function healersOf({ sides: [{ members }], characters }) {
  const place = ({ use }) => HEALERS.indexOf(characters[use].class);
  return members.filter((member) => place(member) >= 0).sort((a, b) => place(a) - place(b)).map(({ id, use }) => id ?? use);
}

const partyOf = ({ creatures }) => Object.values(creatures).filter(({ side, owner }) => side === 'party' && !owner);

/** What one fight came to: whether it was won, and the Hit Points the party had left as a share. */
function outcome(events) {
  const tally = tallyFight(events);
  const all = partyOf(tally);
  const start = events[0].creatures.filter(({ side, id }) => side === 'party' && all.some((c) => c.name === tally.creatures[id]?.name));
  return {
    won: tally.winner === 'party',
    hp: all.reduce((sum, { hp }) => sum + hp, 0) / all.reduce((sum, { max }) => sum + max, 0),
    from: start.reduce((sum, { hp }) => sum + hp, 0) / start.reduce((sum, { max }) => sum + max, 0),
    dead: all.filter(({ died }) => died).length,
    spent: Object.fromEntries(start.map(({ id, has = {} }) => [id, Object.fromEntries(Object.entries(has).filter(([, { max, left }]) => left < max).map(([what, { max, left }]) => [what, max - left]))])),
  };
}

/** Plays one day, or only its last fight, by a rested party with the same dice. */
export function playOne(plan, content, day, rested) {
  const seed = seedOf(SEED, day);
  if (!rested) return playPlan(plan, content, seed, 'fast').filter((events) => events[0]?.type === 'fight').map(outcome);
  const last = plan.parts.length;
  return [outcome(playPlan({ ...plan, kind: 'fight', parts: [plan.parts.at(-1)] }, content, `${seed}-${last}`, 'fast')[0])];
}

/** Every run: a class at a level, as a day or rested. */
export function runsOf({ level, srd, rested }) {
  const seats = srd ? DAY_SEATS.srd : [...DAY_SEATS.srd, ...DAY_SEATS.arbanis];
  return Object.entries(DAY_FIGHTS).filter(([at]) => !level || Number(at) === level).flatMap(([at, fights]) => seats.map((seat) =>
    ({ name: `day-${at}-${seat.replace('/', '-')}${rested ? '-rested' : ''}`, level: Number(at), seat, fights, rested: Boolean(rested) })));
}

async function main() {
  const { values } = parseArgs({ options: { srd: { type: 'boolean' }, rested: { type: 'boolean' }, level: { type: 'string' }, days: { type: 'string', default: '100' }, results: { type: 'string', default: 'results/balance-days' } } });
  const days = Number(values.days);
  const runs = runsOf({ ...values, level: values.level && Number(values.level) });
  const jobs = runs.flatMap((run) => Array.from({ length: days }, (_, i) => ({ run, day: i + 1 })));
  const done = new Map(runs.map(({ name }) => [name, []]));
  mkdirSync(values.results, { recursive: true });
  await Promise.all(Array.from({ length: availableParallelism() }, () => new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url));
    const next = () => {
      const job = jobs.shift();
      if (job) worker.postMessage(job);
      else worker.terminate().then(resolve, reject);
    };
    worker.on('error', reject);
    worker.on('message', (result) => {
      if (result) {
        const { run, day, fights, problem, rules } = result;
        const all = done.get(run.name);
        all.push({ day, fights, ...(problem ? { problem } : {}) });
        if (problem) console.log(problem);
        if (all.length === days) {
          all.sort((a, b) => a.day - b.day);
          writeFileSync(join(values.results, `${run.name}.json`), `${JSON.stringify({ ...run, enemies: run.fights, seed: SEED, tactics: 'fast', rules, days: all })}\n`);
          console.log(line(run, all));
        }
      }
      next();
    });
  })));
}

/** One line for a finished run. */
export function line({ name, fights, rested }, all) {
  const good = all.filter(({ problem }) => !problem);
  if (rested) return `${name}: the last fight won ${good.filter((d) => d.fights[0].won).length} of ${good.length}`;
  const each = fights.map((_, i) => {
    const played = good.filter((d) => d.fights[i]);
    return `${played.filter((d) => d.fights[i].won).length}/${played.length}`;
  });
  const whole = good.filter((d) => d.fights.length === fights.length && d.fights.every(({ won }) => won)).length;
  const won = good.reduce((sum, d) => sum + d.fights.filter((f) => f.won).length, 0) / good.length;
  return `${name}: all four won ${whole} of ${good.length}, fights won ${won.toFixed(2)} on average, by fight ${each.join('  ')}`;
}

if (!isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) {
  const content = await loadContent();
  const plans = new Map();
  parentPort.on('message', ({ run, day }) => {
    try {
      if (!plans.has(run.name)) {
        const plan = dayOf(run, content);
        plans.clear();
        plans.set(run.name, { plan, content: contentFor(content, plan) });
      }
      const { plan, content: own } = plans.get(run.name);
      parentPort.postMessage({ run, day, fights: playOne(plan, own, day, run.rested) });
    } catch (error) {
      parentPort.postMessage({ run, day, fights: [], problem: `${run.name}, day ${day}: ${error.stack}` });
    }
  });
  parentPort.postMessage(null);
} else if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
