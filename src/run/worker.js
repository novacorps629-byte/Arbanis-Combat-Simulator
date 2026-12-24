// One core's share of a batch (batch.js): it takes the next few fights until there are none left.

import { parentPort, workerData } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';
import { FIGHTS_PER_JOB } from './batch.js';
import { loadContent } from './content.js';
import { playPlan } from './day.js';
import { contentFor, seedOf } from './fight.js';
import { tallyFight } from './tally.js';

const { plan, fights, seed, tactics, next, contentRoot } = workerData;
const content = contentFor(await loadContent(contentRoot), plan);

for (;;) {
  const index = Atomics.add(next, 0, 1);
  const first = index * FIGHTS_PER_JOB + 1;
  if (first > fights) break;
  const lines = [];
  const tallies = [];
  const rules = {};
  try {
    for (let fight = first; fight < first + FIGHTS_PER_JOB && fight <= fights; fight++) {
      const parts = play(fight);
      parts.forEach((events, i) => {
        const part = plan.kind === 'day' ? { part: i + 1 } : {};
        for (const event of events) lines.push(JSON.stringify({ fight, ...part, ...event }));
        Object.assign(rules, events[0].rules);
      });
      tallies.push(parts.map(tallyFight));
    }
  } catch (error) {
    parentPort.postMessage({ problem: error.message });
    break;
  }
  parentPort.postMessage({ index, tallies, rules, packed: gzipSync(`${lines.join('\n')}\n`, { level: 6 }) });
}

function play(fight) {
  try {
    return playPlan(plan, content, seedOf(seed, fight), tactics);
  } catch (error) {
    throw new Error(`Fight ${fight} of ${plan.name} (seed ${seed}) stopped with a mistake in the simulator: ${error.stack}`);
  }
}
