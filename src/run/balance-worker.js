// One core's share of the balance report's fights (balance.js). It keeps the content between runs,
// and gives back each fight's tally. The events aren't kept: the same seed gives them again.

import { parentPort } from 'node:worker_threads';
import { loadContent } from './content.js';
import { playPlan } from './day.js';
import { contentFor, seedOf } from './fight.js';
import { tallyFight } from './tally.js';

const content = await loadContent();
let latest = {};

parentPort.on('message', ({ plan, name, seed, first, last }) => {
  const tallies = [];
  const rules = {};
  try {
    if (latest.name !== name) latest = { name, content: contentFor(content, plan) };
    for (let fight = first; fight <= last; fight++) {
      const [events] = playPlan(plan, latest.content, seedOf(seed, fight), 'fast');
      Object.assign(rules, events[0].rules);
      tallies.push(tallyFight(events));
    }
    parentPort.postMessage({ name, first, tallies, rules });
  } catch (error) {
    parentPort.postMessage({ name, first, problem: `${name}, one of the fights ${first} to ${last}, seed ${seed}: ${error.stack}` });
  }
});
parentPort.postMessage({ ready: true });
