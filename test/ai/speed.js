// P09 and P12: how long do fights take with the tactics on both sides?
//
//   node test/ai/speed.js [fights] [workers] [fast|full] [level]
//
// Plays seeds 1 to [fights] of a saved fight, "The crowd", first with the fast tactics and then with the
// full ones, which look ahead, or with only one of them. Every choice and every roll is logged, as in
// a real run. With a level, 5, 11 or 17, it is a whole party of that level instead (P28). D9's line between the two is a setting, tactics.fullUpTo.

import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

/** A whole party of four, and what it is up against, for the levels that P28 times. */
const PARTIES = {
  5: 'a troll and two ogres',
  11: 'a fire giant and two trolls',
  17: 'an adult red dragon and two fire giants',
};
const partyOf = (level) => ['Champion fighter', 'Life Domain cleric', 'Evoker wizard', 'Thief rogue'].map((name) => `a level ${level} ${name}`).join(', ');

const FIGHTS_PER_JOB = 5;

if (isMainThread) await main();
else await work();

async function main() {
  const fights = Number(process.argv[2] ?? 100);
  const workers = Number(process.argv[3] ?? availableParallelism());
  const level = process.argv[5] && Number(process.argv[5]);
  if (level && !PARTIES[level]) throw new Error(`There is no party of level ${level} here. The levels are ${Object.keys(PARTIES).join(', ')}.`);
  for (const tactics of process.argv[4] ? [process.argv[4]] : ['fast', 'full']) await time(tactics, fights, workers, level);
}

async function time(tactics, fights, workers, level) {
  const next = new Int32Array(new SharedArrayBuffer(4));
  const totals = { fights: 0, rounds: 0, choices: 0, events: 0, deciding: 0, busy: 0, party: 0 };
  const started = performance.now();
  await Promise.all(Array.from({ length: workers }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { fights, next, tactics, level } });
    worker.on('message', (job) => {
      for (const key in totals) totals[key] += job[key];
    });
    worker.on('error', reject);
    worker.on('exit', resolve);
  })));
  const seconds = (performance.now() - started) / 1000;
  const each = (key, digits = 0) => (totals[key] / totals.fights).toFixed(digits);

  console.log(`The ${tactics} tactics: ${totals.fights} fights took ${seconds.toFixed(1)} seconds on ${workers} workers (${availableParallelism()} cores available).`);
  console.log(`Per fight, on one core: ${each('busy')} ms, ${each('choices')} choices, ${each('rounds', 1)} rounds, ${each('events')} lines of log.`);
  console.log(`Per choice: ${(totals.deciding / totals.choices).toFixed(2)} ms to decide, ${((totals.busy - totals.deciding) / totals.choices).toFixed(2)} ms to carry out.`);
  console.log(`The party won ${((100 * totals.party) / totals.fights).toFixed(0)}% of them.`);
}

async function partyFight(content, level) {
  const { makeFight, withCharacters } = await import('../../src/run/quick.js');
  const { setup } = makeFight(`${partyOf(level)} against ${PARTIES[level]}`, content, { name: `Party of level ${level}`, map: 'stone-yard-16x12' });
  return { setup, from: withCharacters(content, [setup]) };
}

async function work() {
  const { applyOption, createFight } = await import('../../src/rules/fight.js');
  const { decide } = await import('../../src/ai/decide.js');
  const { content } = await import('../rules/arena.js');
  const { fights, next, tactics, level } = workerData;
  const { setup, from } = level ? await partyFight(content, level) : { setup: content.setups.get('the-crowd'), from: content };
  for (;;) {
    const first = Atomics.add(next, 0, 1) * FIGHTS_PER_JOB + 1;
    if (first > fights) return;
    const job = { fights: 0, rounds: 0, choices: 0, events: 0, deciding: 0, busy: 0, party: 0 };
    const started = performance.now();
    for (let seed = first; seed < first + FIGHTS_PER_JOB && seed <= fights; seed++) {
      let state = createFight(setup, from, seed);
      while (!state.over) {
        const asked = performance.now();
        const option = decide(state, from.profiles, tactics);
        job.deciding += performance.now() - asked;
        const done = applyOption(state, option);
        state = done.state;
        job.choices++;
        job.events += done.events.length;
      }
      job.fights++;
      job.rounds += state.over.rounds;
      job.party += state.over.winner === 'party' ? 1 : 0;
    }
    job.busy = performance.now() - started;
    parentPort.postMessage(job);
  }
}
