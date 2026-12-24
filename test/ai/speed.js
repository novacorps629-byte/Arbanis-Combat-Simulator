// P09: how long do fights take with the tactics on both sides?
//
//   node test/ai/speed.js [fights] [workers]
//
// Plays seeds 1 to [fights] of a fight like the playtest's first one: three characters of level 3
// against three Toughs and six Bandits, on open ground. The characters are the tests' own until
// the party is in. Every choice and every roll is logged, as in a real run.

import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

const FIGHTS_PER_JOB = 5;
const SETUP = {
  id: 'the-crowd',
  map: 'open-field-20x12',
  sides: [
    {
      name: 'party',
      members: [
        { use: 'fighter', at: 'E6', profile: 'careful-halvard' },
        { use: 'cleric', at: 'E8', profile: 'careful-karzith' },
        { use: 'ranger', at: 'C9', profile: 'careful-thalion' },
      ],
    },
    {
      name: 'enemies',
      profile: 'eager-raiders',
      members: [
        ...['O4', 'O6', 'O8'].map((at) => ({ use: 'tough', at })),
        ...['P3', 'P4', 'P5', 'P7', 'P8', 'P9'].map((at) => ({ use: 'bandit', at })),
      ],
    },
  ],
};

if (isMainThread) await main();
else await work();

async function main() {
  const fights = Number(process.argv[2] ?? 1000);
  const workers = Number(process.argv[3] ?? availableParallelism());
  const next = new Int32Array(new SharedArrayBuffer(4));
  const totals = { fights: 0, rounds: 0, choices: 0, events: 0, deciding: 0, busy: 0, party: 0 };
  const started = performance.now();
  await Promise.all(Array.from({ length: workers }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { fights, next } });
    worker.on('message', (job) => {
      for (const key in totals) totals[key] += job[key];
    });
    worker.on('error', reject);
    worker.on('exit', resolve);
  })));
  const seconds = (performance.now() - started) / 1000;
  const each = (key, digits = 0) => (totals[key] / totals.fights).toFixed(digits);

  console.log(`${totals.fights} fights took ${seconds.toFixed(1)} seconds on ${workers} workers (${availableParallelism()} cores available).`);
  console.log(`Per fight, on one core: ${each('busy')} ms, ${each('choices')} choices, ${each('rounds', 1)} rounds, ${each('events')} lines of log.`);
  console.log(`Per choice: ${(totals.deciding / totals.choices).toFixed(2)} ms to decide, ${((totals.busy - totals.deciding) / totals.choices).toFixed(2)} ms to carry out.`);
  console.log(`The party won ${((100 * totals.party) / totals.fights).toFixed(0)}% of them.`);
}

async function work() {
  const { applyOption, createFight } = await import('../../src/rules/fight.js');
  const { decide } = await import('../../src/ai/decide.js');
  const { content } = await import('../rules/arena.js');
  const { fights, next } = workerData;
  for (;;) {
    const first = Atomics.add(next, 0, 1) * FIGHTS_PER_JOB + 1;
    if (first > fights) return;
    const job = { fights: 0, rounds: 0, choices: 0, events: 0, deciding: 0, busy: 0, party: 0 };
    const started = performance.now();
    for (let seed = first; seed < first + FIGHTS_PER_JOB && seed <= fights; seed++) {
      let state = createFight(SETUP, content, seed);
      while (!state.over) {
        const asked = performance.now();
        const option = decide(state, content.profiles);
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
