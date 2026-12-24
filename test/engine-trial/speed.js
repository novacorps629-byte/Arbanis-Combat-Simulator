// P02 engine trial: how fast is Fight 1, with full logs saved?
//
//   node test/engine-trial/speed.js [fights] [workers]
//
// Plays seeds 1 to [fights] and saves every fight's log in results/engine-trial/fight-1.jsonl.gz,
// one event per line. The log is the same whatever the number of workers.

import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

const FIGHTS_PER_JOB = 5;

if (isMainThread) await main();
else await work();

async function main() {
  const fights = Number(process.argv[2] ?? 1000);
  const workers = Number(process.argv[3] ?? availableParallelism());
  const folder = fileURLToPath(new URL('../../results/engine-trial/', import.meta.url));
  mkdirSync(folder, { recursive: true });
  const file = openSync(`${folder}fight-1.jsonl.gz`, 'w');

  const next = new Int32Array(new SharedArrayBuffer(4));
  const totals = { fights: 0, rounds: 0, actions: 0, hagstone: 0, bytes: 0, saved: 0, busy: 0, wins: {} };
  const waiting = new Map();
  const hash = createHash('sha256');
  let written = 0;
  const started = performance.now();
  await Promise.all(Array.from({ length: workers }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { fights, next } });
    worker.on('message', (job) => {
      waiting.set(job.index, job);
      // Written in the order of the seeds, so the file doesn't depend on which worker was quicker.
      for (let ready; (ready = waiting.get(written)); written++) {
        waiting.delete(written);
        writeSync(file, ready.packed);
        hash.update(ready.hash);
        totals.saved += ready.packed.length;
        for (const key of ['fights', 'rounds', 'actions', 'hagstone', 'bytes', 'busy']) totals[key] += ready[key];
        for (const side in ready.wins) totals.wins[side] = (totals.wins[side] ?? 0) + ready.wins[side];
      }
    });
    worker.on('error', reject);
    worker.on('exit', resolve);
  })));
  const seconds = (performance.now() - started) / 1000;
  closeSync(file);

  console.log(`${totals.fights} fights took ${seconds.toFixed(1)} seconds on ${workers} workers (${availableParallelism()} cores available).`);
  console.log(`Per fight, on one core: ${(totals.busy / totals.fights).toFixed(1)} ms, ${(totals.actions / totals.fights).toFixed(0)} actions, ${(totals.rounds / totals.fights).toFixed(1)} rounds.`);
  console.log(`Per action, with its log and the tactics: ${(totals.busy / totals.actions).toFixed(2)} ms.`);
  console.log(`Logs: ${(totals.bytes / 1e6).toFixed(1)} MB, saved as ${(totals.saved / 1e6).toFixed(1)} MB.`);
  console.log(`Won by: ${JSON.stringify(totals.wins)}. Hagstone used ${totals.hagstone} times.`);
  console.log(`Fingerprint of all logs: ${hash.digest('hex')}`);
}

async function work() {
  const { logText, runFight1 } = await import('./fight.js');
  const { fights, next } = workerData;
  for (;;) {
    const index = Atomics.add(next, 0, 1);
    const first = index * FIGHTS_PER_JOB + 1;
    if (first > fights) return;
    const job = { index, fights: 0, rounds: 0, actions: 0, hagstone: 0, bytes: 0, busy: 0, wins: {} };
    const started = performance.now();
    let text = '';
    for (let seed = first; seed < first + FIGHTS_PER_JOB && seed <= fights; seed++) {
      const fight = runFight1(seed);
      text += logText(seed, fight.log);
      job.fights++;
      job.rounds += fight.rounds;
      job.actions += fight.actions;
      job.hagstone += fight.log.filter((x) => x.text.some((t) => t.includes('uses Hagstone'))).length;
      job.wins[fight.winner] = (job.wins[fight.winner] ?? 0) + 1;
    }
    job.bytes = Buffer.byteLength(text);
    job.hash = createHash('sha256').update(text).digest('hex');
    job.packed = gzipSync(text);
    job.busy = performance.now() - started;
    parentPort.postMessage(job);
  }
}
