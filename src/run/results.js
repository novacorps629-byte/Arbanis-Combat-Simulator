// Results on disk. Each batch has a folder of its own in results/:
//
//   summary.json       what was run, with which rules and tactics, and the totals
//   events.jsonl.gz    every event of every fight, one per line, with the fight's number
//   timing.json        how long it took, apart from the rest because it is never the same twice

import { createReadStream, existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';
import { listing, plainly } from './names.js';

export const RESULTS = fileURLToPath(new URL('../../results/', import.meta.url));
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** What makes two batches the same one. */
const sameRun = (a, b) =>
  ['simulator', 'seed', 'fights'].every((key) => a[key] === b[key]) && JSON.stringify([a.rules, a.plan]) === JSON.stringify([b.rules, b.plan]);

/**
 * The folder for a new result. The same batch run again takes the place of the old one, and
 * anything else gets a name of its own.
 */
export function folderFor(summary, root = RESULTS, wanted) {
  const base = wanted ?? `${summary.plan.id}-${summary.fights}-seed-${summary.seed}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base}-${i}`;
    const file = join(root, name, 'summary.json');
    if (!existsSync(join(root, name)) || (existsSync(file) && sameRun(read(file), summary))) return name;
  }
}

/** Puts a finished folder in its place, so that a batch that was stopped never looks finished. */
export function putInPlace(from, to) {
  rmSync(to, { recursive: true, force: true });
  renameSync(from, to);
}

/** Every finished result, newest first. */
export function listResults(root = RESULTS) {
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .map((name) => ({ name, file: join(root, name, 'summary.json') }))
    .filter(({ name, file }) => !name.startsWith('.') && existsSync(file))
    .map(({ name, file }) => ({ name, folder: join(root, name), when: statSync(file).mtimeMs, summary: read(file) }))
    .filter(({ summary }) => summary.format === 1)
    .sort((a, b) => b.when - a.when || (a.name < b.name ? 1 : -1));
}

/** A result by its name, its folder, "latest", or the name of its fight: then the newest of those. */
export function findResult(said = 'latest', root = RESULTS) {
  const all = listResults(root);
  if (isAbsolute(said) || said.includes('/') || said.includes('\\')) {
    const file = join(said, 'summary.json');
    if (!existsSync(file)) throw new Error(`There is no result in ${said}.`);
    return { name: basename(said), folder: said, summary: read(file) };
  }
  if (!all.length) throw new Error('There are no results yet. Run a fight first, such as "sim run the-crowd".');
  if (['latest', 'last'].includes(plainly(said))) return all[0];
  const found = all.find(({ name }) => name === said)
    ?? all.find(({ summary: { plan } }) => [plan.id, plan.name, ...(plan.sayAs ?? [])].map(plainly).includes(plainly(said)));
  if (found) return found;
  throw new Error(`There is no result called "${said}". There are ${listing(all.slice(0, 8).map(({ name }) => name))}.`);
}

/**
 * Reads the fights of a result one after another.
 * @yields {{ fight: number, parts: object[][] }} each fight's events, by part
 */
export async function* readFights({ folder }) {
  const lines = createInterface({ input: createReadStream(join(folder, 'events.jsonl.gz')).pipe(createGunzip()), crlfDelay: Infinity });
  let now = null;
  for await (const line of lines) {
    const { fight, part = 1, ...event } = JSON.parse(line);
    if (now?.fight !== fight) {
      if (now) yield now;
      now = { fight, parts: [] };
    }
    (now.parts[part - 1] ??= []).push(event);
  }
  if (now) yield now;
}
