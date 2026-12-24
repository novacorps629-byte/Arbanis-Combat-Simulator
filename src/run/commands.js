// The commands that play fights and answer questions about them. Each one gives back a sentence,
// fit to be read aloud, the details as lines, and the same thing as data for --json.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readableLog, readableRest } from '../log/readable.js';
import { compareResults } from './compare.js';
import { listing } from './names.js';
import { askResult } from './query.js';
import { count, details, headline } from './report.js';
import { findResult, listResults, readFights } from './results.js';

const text = { type: 'string' };
const many = { type: 'string', multiple: true };
const RUNNING = { fights: text, seed: text, tactics: text, set: many, add: many, without: many, cores: text, name: text };

/** Every command: how it is written, the options it knows, and what it does. */
const COMMANDS = {
  list: { usage: 'sim list setups', words: [0, 1], options: {}, act: list },
  run: { usage: 'sim run the-crowd --fights 1000 --seed 7', words: [1, 1], options: RUNNING, act: (words, options, at) => run(words, options, at) },
  day: { usage: 'sim day the-long-day --fights 1000', words: [1, 1], options: RUNNING, act: (words, options, at) => run(words, options, at, 'day') },
  replay: { usage: 'sim replay latest --fight 12', words: [0, 1], options: { fight: text }, act: replay },
  page: { usage: 'sim page latest --out replay.html', words: [0, 9], options: { fight: text, kind: many, who: text, out: text }, act: page },
  marks: { usage: 'sim marks marks.txt', words: [1, 1], options: { folder: text }, act: marks },
  ask: { usage: 'sim ask latest --count hagstone --where changed-result', words: [0, 1], options: { about: text, count: text, where: many, who: text, part: text }, act: ask },
  compare: { usage: 'sim compare <result> <result>', words: [2, 2], options: {}, act: compare },
};
export const isCommand = (name) => Object.hasOwn(COMMANDS, name);

/**
 * @param {string} name
 * @param {string[]} args what was typed after it
 * @param {{ onProgress?: (done: number, all: number) => void }} [how]
 * @returns {Promise<{ sentence: string, lines: string[], data: object, json: boolean }>}
 */
export async function runCommand(name, args, how = {}) {
  const { usage, words: [least, most], options, act } = COMMANDS[name];
  let read;
  try {
    read = parseArgs({ args, allowPositionals: true, options: { ...options, json: { type: 'boolean' }, results: text } });
  } catch (error) {
    const unknown = /Unknown option '([^']+)'/.exec(error.message)?.[1];
    const known = Object.keys(options).map((option) => `--${option}`);
    throw new Error(unknown
      ? `"sim ${name}" has no ${unknown}. ${known.length ? `It knows ${listing([...known, '--json'])}.` : 'It knows --json.'}`
      : `That isn't clear: ${error.message.split('\n')[0]} Write it like "${usage}".`);
  }
  const { values, positionals } = read;
  if (positionals.length < least || positionals.length > most) {
    const quotes = positionals.length > most ? ' Put quotes around a name of more than one word.' : '';
    throw new Error(`Write it like "${usage}".${quotes}`);
  }
  const { json = false, results: root, ...rest } = values;
  return { lines: [], ...await act(positionals, rest, { root, ...how }), json };
}

/** A whole number from 1 up. */
function whole(value, option, otherwise) {
  if (value === undefined) return otherwise;
  const n = Number(value.replaceAll(',', ''));
  if (!Number.isInteger(n) || n < 1) throw new Error(`"--${option} ${value}" has to be a whole number, 1 or more.`);
  return n;
}

const named = ({ id, name }) => ({ id, name: name ?? id });
async function list([what = 'setups'], _, { root }) {
  if (what === 'results') {
    const results = listResults(root).map(({ name, summary }) => ({ id: name, name: headline(summary) }));
    return table(results, 'result');
  }
  const { loadContent } = await import('./content.js');
  const { catalog, characters, setups, days, profiles, maps, problems } = await loadContent();
  if (problems.length) throw new Error(`Some content has problems, so it can't be listed. Run "sim check" to see them.`);
  const lists = {
    setups: () => table([...[...setups.values()].map(named), ...[...days.values()].map((day) => ({ ...named(day), about: 'a day' }))], 'saved fight', 'saved fights and days'),
    creatures: () => table([
      ...[...characters].map(([id, { name }]) => ({ id, name, about: 'character' })),
      ...Object.values(catalog.monsters).map((c) => ({ ...named(c), about: `CR ${{ 0.125: '1/8', 0.25: '1/4', 0.5: '1/2' }[c.cr] ?? c.cr}` })),
    ], 'creature'),
    spells: () => table(Object.values(catalog.spells).map((s) => ({ ...named(s), about: s.level ? `level ${s.level}` : 'cantrip' })), 'spell'),
    profiles: () => table([...profiles.values()].map(named), 'tactics profile'),
    maps: () => table([...maps.values()].map(named), 'map'),
  };
  if (!Object.hasOwn(lists, what)) throw new Error(`There is no list of "${what}". There are lists of ${listing([...Object.keys(lists), 'results'])}.`);
  return lists[what]();
}
function table(entries, one, several) {
  const width = Math.max(0, ...entries.map(({ id }) => id.length));
  return {
    sentence: `There ${entries.length === 1 ? 'is' : 'are'} ${count(entries.length, one, several)}.`,
    lines: entries.map(({ id, name, about }) => `${id.padEnd(width)}  ${name}${about ? ` (${about})` : ''}`),
    data: { entries },
  };
}

async function run([said], options, { root, onProgress }, kind) {
  const fights = whole(options.fights, 'fights', 100);
  const cores = whole(options.cores, 'cores');
  const { seed: given = '1' } = options;
  const seed = /^\d{1,15}$/.test(given) ? Number(given) : given;
  const { tactics } = options;
  if (tactics !== undefined && !['fast', 'full'].includes(tactics)) throw new Error(`"--tactics ${tactics}" has to be fast or full. The full ones look ahead.`);
  if (options.name !== undefined && !/^[a-z0-9][a-z0-9-]*$/.test(options.name)) throw new Error(`"--name ${options.name}" has to be small letters, digits and hyphens.`);
  const [{ loadContent }, { preparePlan }, { runBatch }] = await Promise.all([import('./content.js'), import('./fight.js'), import('./batch.js')]);
  const content = await loadContent();
  if (content.problems.length) throw new Error(`Some content has problems, so nothing was run. Run "sim check" to see them.`);
  const plan = preparePlan(content, said, { ...options, kind });
  const { name, folder, summary, seconds, cores: used } = await runBatch(plan, {
    fights, seed, tactics, cores, root, name: options.name, onProgress: onProgress && ((done) => onProgress(done, fights)),
  });
  const each = plan.kind === 'day' ? 'day' : 'fight';
  return {
    sentence: headline(summary),
    lines: [
      ...details(summary, name),
      `Read a ${each} with: sim replay ${name} --fight 1`,
      `It took ${Number(seconds.toFixed(1))} seconds on ${count(used, 'core')}.`,
    ],
    data: { result: name, folder, seconds: Number(seconds.toFixed(1)), cores: used, summary },
  };
}

async function replay([said], options, { root }) {
  const wanted = whole(options.fight, 'fight', 1);
  const result = findResult(said, root);
  const { plan, fights, kind, seed } = result.summary;
  const each = kind === 'day' ? 'day' : 'fight';
  if (wanted > fights) throw new Error(`${result.name} has ${count(fights, each)}, so there is no number ${wanted}.`);
  for await (const { fight, parts } of readFights(result)) {
    if (fight !== wanted) continue;
    const names = new Map(parts.flatMap((events) => events.find(({ type }) => type === 'fight')?.creatures.map(({ id, name }) => [id, name]) ?? []));
    const logs = parts.map((events) => (events[0].type === 'rest' ? readableRest(events, names) : readableLog(events)));
    const end = parts.at(-1).findLast(({ type }) => type === 'end');
    const party = end?.winner === result.summary.side;
    return {
      sentence: `This is ${each} ${wanted} of ${fights} of ${plan.name}, which the party ${party ? 'won' : "didn't win"}.`,
      lines: [`From ${result.name}, seed ${seed}.${plan.changes.length ? ` Changes: ${plan.changes.map(({ change }) => change).join(', ')}.` : ''}`, '', ...logs.join('\n').trimEnd().split('\n')],
      data: { result: result.name, fight, parts },
    };
  }
  throw new Error(`${result.name} has no log of number ${wanted}. Its files may be damaged, so run it again.`);
}

/** The replay page. Each result can name its own fights: "the-crowd-100-seed-1:12,40", or ":loss". */
async function page(said, { fight, kind = [], who, out = 'replay.html' }, { root }) {
  const [{ loadContent }, { chooseFights, kindsOfFight, makePage }] = await Promise.all([import('./content.js'), import('./page.js')]);
  const unknown = kind.find((word) => !kindsOfFight.includes(word));
  if (unknown) throw new Error(`"--kind ${unknown}" has to be ${listing(kindsOfFight, 'or')}.`);
  const { maps, problems } = await loadContent();
  if (problems.length) throw new Error('Some content has problems, so no page was made. Run "sim check" to see them.');
  const chosen = [];
  const missing = [];
  for (const words of said.length ? said : ['latest']) {
    const [, name, own] = /^(.*?)(?::([a-z0-9,]+))?$/.exec(words);
    const result = findResult(name, root);
    const asked = own?.split(',') ?? [];
    const numbers = [...asked.filter((x) => !kindsOfFight.includes(x)), ...(fight ? [fight] : [])].map((x) => whole(x, 'fight'));
    const kinds = [...asked.filter((x) => kindsOfFight.includes(x)), ...kind];
    const everything = !numbers.length && !kinds.length;
    const creatures = result.summary.totals.creatures;
    const star = who ?? ('ailsa-kit' in creatures ? 'ailsa-kit' : null);
    const { found, missing: none } = await chooseFights(result, { numbers, kinds: everything ? kindsOfFight.filter((x) => x !== 'star' || star) : kinds, star });
    chosen.push(...found.map((x) => ({ ...x, result })));
    missing.push(...none.map((x) => ({ kind: x, result: result.name })));
  }
  if (!chosen.length) throw new Error(`There was no such fight in ${listing([...new Set(missing.map(({ result }) => result))])}.`);
  const file = resolve(out);
  writeFileSync(file, makePage(chosen, maps));
  return {
    sentence: `The replay page has ${count(chosen.length, 'fight')}. Open ${file} in a browser.`,
    lines: [
      ...chosen.map(({ title, about, fight: number, result }) => `${title}: ${result.name}, number ${number}. ${about}`),
      ...missing.map(({ kind: x, result }) => `${result} has no fight of the kind "${x}".`),
    ],
    data: { file, fights: chosen.map(({ title, about, fight: number, result }) => ({ title, about, result: result.name, fight: number })), missing },
  };
}

/** Saves the turns that were marked on the page as tests. */
async function marks([file], { folder }) {
  if (!existsSync(file)) throw new Error(`There is no file "${file}". Paste what the page's "Copy my marks" button gave into a file first.`);
  const [{ loadContent }, { MARKS, saveMarks }] = await Promise.all([import('./content.js'), import('./marks.js')]);
  const content = await loadContent();
  if (content.problems.length) throw new Error('Some content has problems, so no marks were saved. Run "sim check" to see them.');
  const saved = saveMarks(readFileSync(file, 'utf8'), content, folder ?? MARKS);
  const fresh = saved.filter(({ isNew }) => isNew);
  return {
    sentence: `${count(fresh.length, 'marked turn was', 'marked turns were')} saved as ${fresh.length === 1 ? 'a test' : 'tests'}${fresh.length < saved.length ? `, and ${count(saved.length - fresh.length, 'was', 'were')} there already` : ''}.`,
    lines: [...saved.map(({ file: at, says, isNew }) => `${isNew ? 'New' : 'Known'}: ${at}\n  "${says}"`), ...(fresh.length ? ['Now write what each one should do in its "expect". Until then "npm run test:rules" fails and names it.'] : [])],
    data: { marks: saved },
  };
}

async function ask([said], { part, ...options }, { root }) {
  const { sentence, lines, data, ...rest } = await askResult(said, { ...options, part: whole(part, 'part'), root });
  return { sentence, lines, data: { ...rest, ...data, details: lines } };
}

async function compare([first, second], _, { root }) {
  const { sentence, lines, ...data } = compareResults(first, second, root);
  return { sentence, lines, data: { ...data, details: lines } };
}
