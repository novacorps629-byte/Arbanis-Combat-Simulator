// Whole parties over adventuring days: the parties of balance-parties.js, each through the same four
// fights with a Short Rest between them (Allen, 29 December 2026).
//
//   node src/run/balance-party-days.js --days 250        how many days at each level, 250 unless told otherwise
//   node src/run/balance-party-days.js --days 500 --from 251    only days 251 to 500, for new dice
//   node src/run/balance-party-days.js --part 3/18       one of 18 equal shares of the days, for several computers
//   node src/run/balance-party-days.js --only day-wild   only runs whose names start so
//   node src/run/balance-party-days.js --harder 1.5,2     only the classic parties, on days of these sizes
//   node src/run/balance-party-days.js --harder 1.2/0.8    the first three fights at one size and the last at another, with --mixed
//   node src/run/balance-party-days.js --singles         each of Allen's subclasses alone in a classic party
//   node src/run/balance-party-days.js --mixed           the day with undead, fiends, fliers and people
//   node src/run/balance-party-days.js --mastery         the Weird Sisterhood at level 17 with and without Mass Suggestion
//   node src/run/balance-party-days.js --swaps           Allen's parties, and the classic ones with one change
//   node src/run/balance-party-days.js --report a,b      what the days in those files came to
//
// `spent` in a fight is what each character had used up when it began.
// It prints one line of JSON for each day, so that the shares can be put together from their logs. A day ends
// at the first fight that is lost. Everything else is as in balance-days.js.

import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Worker } from 'node:worker_threads';
import { DAY_FIGHTS, mixedDay, partyDay } from './balance-fights.js';
import { PAIRS, partiesOf } from './balance-parties.js';
import { limitsOf } from './totals.js';

/** How much harder than the witch's days each pair's are. Chosen from 36 days of the classic party at each of
 * four sizes: the size at which it won nearest to half of them. */
const HARDER = {
  martial: { 3: 1.2, 5: 1.1, 11: 1.2, 17: 1.2 },
  wild: { 3: 1.2, 5: 1.25, 11: 1.4, 17: 1.25 },
  sworn: { 3: 1.2, 5: 1.25, 11: 1.2, 17: 1.1 },
  hunters: { 3: 1.2, 5: 1.2, 11: 1.2, 17: 1.1 },
};

/** The same for the day with other enemies (mixedDay). Two numbers are for the first three fights and for the last. */
const HARDER_MIXED = {
  martial: { 3: [1, 0.7], 5: 0.6, 11: [1, 0.7], 17: 0.8 },
  wild: { 3: 0.8, 5: 0.8, 11: 1, 17: 1 },
  sworn: { 3: 0.7, 5: 0.8, 11: 0.8, 17: 0.7 },
  hunters: { 3: [1, 0.7], 5: 0.6, 11: [1, 0.7], 17: 0.8 },
};

/** Every party at every level, or with `harder` the classic ones on days of several sizes, to choose a fair one. */
export function runsOf({ only = '', harder, swaps, singles, mastery, mixed } = {}) {
  const [start, table, dayFor] = mixed ? ['mixed', HARDER_MIXED, mixedDay] : ['day', HARDER, partyDay];
  const sizes = harder?.split(',').map((size) => (size.includes('/') ? size.split('/').map(Number) : Number(size)));
  return Object.entries(PAIRS).flatMap(([pair, both]) => Object.entries(partiesOf(both, { swaps, singles, mastery })).filter(([who]) => !sizes || who === 'classic').flatMap(([who, party]) =>
    Object.keys(DAY_FIGHTS).map(Number).filter((level) => !mastery || level === 17).flatMap((level) => (sizes ?? [table[pair][level]]).map((size) =>
      ({ name: `${start}-${pair}-${who}-${level}${sizes ? `-x${[size].flat().join('-then-').replaceAll('.', '-')}` : ''}`, pair, who, party, level, fights: dayFor(level, mixed ? [size].flat() : size) })))))
    .filter(({ name }) => only.split(',').some((words) => name.startsWith(words)));
}

/** One of several shares of the days: each has every party at every level, so all take about as long. */
export function daysOf(days, part = '1/1', from = 1) {
  const [, which, count] = /^(\d+)\/(\d+)$/.exec(part)?.map(Number) ?? [];
  if (!(which >= 1 && which <= count)) throw new Error(`A part is written like "3/18", not "${part}".`);
  return Array.from({ length: days }, (_, i) => i + 1).filter((day) => day >= from && day % count === which % count);
}

/** What days came to: how many were won to the end, and how many fights were won in each. */
export function sumOf(days) {
  const good = days.filter(({ problem }) => !problem);
  const whole = good.filter(({ fights }) => fights.length === 4 && fights.every(({ won }) => won)).length;
  return {
    days: good.length, whole, ...limitsOf(whole, good.length), problems: days.length - good.length,
    fights: good.reduce((sum, { fights }) => sum + fights.filter(({ won }) => won).length, 0) / good.length,
    lasted: [0, 1, 2, 3].map((i) => good.filter(({ fights }) => fights[i]?.won).length),
  };
}

async function main() {
  const { values } = parseArgs({ options: { days: { type: 'string', default: '250' }, part: { type: 'string' }, from: { type: 'string', default: '1' }, only: { type: 'string' }, harder: { type: 'string' }, swaps: { type: 'boolean' }, singles: { type: 'boolean' }, mastery: { type: 'boolean' }, mixed: { type: 'boolean' }, report: { type: 'string' } } });
  if (values.report) {
    const all = values.report.split(',').flatMap((file) => readFileSync(file, 'utf8').split('\n').filter((text) => text.includes('DAY {')).map((text) => JSON.parse(text.slice(text.indexOf('DAY {') + 4))));
    for (const [name, days] of Map.groupBy(all, (day) => day.name)) {
      const { whole, low, high, fights, lasted, problems, days: n } = sumOf(days);
      console.log(`${name}: all four won on ${whole} of ${n} days (${Math.round(100 * low)} to ${Math.round(100 * high)}%), ${fights.toFixed(2)} fights won a day, by fight ${lasted.join(' ')}${problems ? `, ${problems} stopped with an error` : ''}`);
    }
    return;
  }
  const jobs = runsOf(values).flatMap((run) => daysOf(Number(values.days), values.part, Number(values.from)).map((day) => ({ run, day })));
  await Promise.all(Array.from({ length: availableParallelism() }, () => new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(new URL('./balance-days.js', import.meta.url)));
    worker.on('error', reject);
    worker.on('message', (result) => {
      if (result) {
        const { run: { name }, day, fights, problem } = result;
        console.log(`DAY ${JSON.stringify({ name, day, fights: fights.map((f) => ({ ...f, hp: Number(f.hp.toFixed(3)), from: Number(f.from.toFixed(3)) })), ...(problem ? { problem } : {}) })}`);
      }
      const job = jobs.shift();
      if (job) worker.postMessage(job);
      else worker.terminate().then(resolve, reject);
    });
  })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
