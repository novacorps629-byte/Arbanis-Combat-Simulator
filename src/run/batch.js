// Runs a fight or a day many times, spread over the processor's cores.
//
// Each fight's dice come from the batch's seed and the fight's own number, and the fights are
// written down in the order of their numbers. So the files are the same, byte for byte, however
// many cores there were and whichever was quicker.

import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { ourSide, tacticsFor } from './fight.js';
import { folderFor, putInPlace, RESULTS } from './results.js';
import { joinTallies } from './tally.js';
import { addTally, createTotals } from './totals.js';

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
/** How many fights a core takes at a time. They are packed together, so this must never depend on the cores. */
export const FIGHTS_PER_JOB = 5;

/**
 * @param {object} plan from preparePlan
 * @param {object} how
 * @param {number} how.fights
 * @param {number|string} how.seed
 * @param {'fast'|'full'} [how.tactics] instead of the ones that go with the number of fights
 * @param {number} [how.cores] how many cores to use: all of them unless told otherwise
 * @param {string} [how.root] the folder for results
 * @param {string} [how.name] the result's name, when it shouldn't be made from the fight's
 * @param {string} [how.contentRoot] where the content is read from, as in loadContent
 * @param {(done: number) => void} [how.onProgress]
 * @param {AbortSignal} [how.signal] stops the batch, which then leaves nothing behind
 * @returns {Promise<{ name: string, folder: string, summary: object, seconds: number, cores: number }>}
 */
export async function runBatch(plan, { fights, seed, tactics: asked, cores = availableParallelism(), root = RESULTS, name, contentRoot, onProgress, signal }) {
  const side = ourSide(plan.parts[0].setup);
  const tactics = tacticsFor(fights, asked, plan.settings);
  const summary = {
    format: 1,
    simulator: version,
    kind: plan.kind,
    plan,
    tactics,
    seed,
    fights,
    rules: {},
    side,
    totals: createTotals(side),
    // A day also has the totals of each of its fights.
    ...(plan.kind === 'day' ? { parts: plan.parts.map(({ setup, rest }) => (rest ? { rest } : { id: setup.id, name: setup.name ?? setup.id, totals: createTotals(ourSide(setup)) })) } : {}),
  };
  const jobs = Math.ceil(fights / FIGHTS_PER_JOB);
  const used = Math.max(1, Math.min(cores, jobs));
  mkdirSync(root, { recursive: true });
  const making = join(root, `.making-${process.pid}-${Math.floor(performance.now())}`);
  mkdirSync(making);
  const file = openSync(join(making, 'events.jsonl.gz'), 'w');
  const started = performance.now();
  try {
    const next = new Int32Array(new SharedArrayBuffer(4));
    const waiting = new Map();
    let written = 0;
    const workers = [];
    signal?.throwIfAborted();
    const take = (job) => {
      waiting.set(job.index, job);
      for (let ready; (ready = waiting.get(written)); written++) {
        waiting.delete(written);
        writeSync(file, ready.packed);
        Object.assign(summary.rules, ready.rules);
        for (const tallies of ready.tallies) {
          addTally(summary.totals, tallies.length === 1 ? tallies[0] : joinTallies(tallies));
          if (summary.parts) tallies.forEach((tally, i) => summary.parts[i].totals && addTally(summary.parts[i].totals, tally));
        }
        onProgress?.(summary.totals.fights);
      }
    };
    try {
      await Promise.all(Array.from({ length: used }, () => new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./worker.js', import.meta.url), { workerData: { plan, fights, seed, tactics: tactics.used, next, contentRoot } });
        workers.push(worker);
        worker.on('message', (job) => (job.problem ? reject(new Error(job.problem)) : take(job)));
        worker.on('error', reject);
        worker.on('exit', resolve);
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      })));
    } catch (error) {
      await Promise.all(workers.map((worker) => worker.terminate()));
      throw error;
    }
    if (summary.totals.fights !== fights) throw new Error(`Only ${summary.totals.fights} of ${fights} fights were finished.`);
    summary.rules = Object.fromEntries(Object.entries(summary.rules).sort(([a], [b]) => (a < b ? -1 : 1)));
    closeSync(file);
  } catch (error) {
    try {
      closeSync(file);
    } catch {
      // It was closed already.
    }
    rmSync(making, { recursive: true, force: true });
    throw error;
  }
  const seconds = (performance.now() - started) / 1000;
  writeFileSync(join(making, 'summary.json'), `${JSON.stringify(summary, null, 1)}\n`);
  writeFileSync(join(making, 'timing.json'), `${JSON.stringify({ seconds: Number(seconds.toFixed(1)), cores: used, finished: new Date().toISOString() })}\n`);
  const chosen = folderFor(summary, root, name);
  const folder = join(root, chosen);
  putInPlace(making, folder);
  return { name: chosen, folder, summary, seconds, cores: used };
}
