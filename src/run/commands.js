// The commands that play fights and answer questions about them. Each one gives back a sentence,
// fit to be read aloud, the details as lines, and the same thing as data for --json.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readableLog, readableRest } from '../log/readable.js';
import { compareResults } from './compare.js';
import { DM_OPTIONS } from './dm-commands.js';
import { listing, slug } from './names.js';
import { askResult } from './query.js';
import { count, details, headline } from './report.js';
import { caution, cautions } from './caution.js';
import { findResult, listResults, readFights } from './results.js';

const text = { type: 'string' };
const flag = { type: 'boolean' };
const many = { type: 'string', multiple: true };
const RUNNING = { fights: text, seed: text, tactics: text, set: many, add: many, without: many, cores: text, name: text };

/** Every command: how it is written, the options it knows, and what it does. */
const COMMANDS = {
  list: { usage: 'sim list setups', words: [0, 1], options: {}, act: list },
  run: { usage: 'sim run the-crowd --fights 1000 --seed 7', words: [1, 1], options: RUNNING, act: (words, options, at) => run(words, options, at) },
  day: { usage: 'sim day the-long-day --fights 1000', words: [1, 1], options: RUNNING, act: (words, options, at) => run(words, options, at, 'day') },
  fight: { usage: 'sim fight "four level 5 characters against two trolls"', words: [1, 1], options: { fights: text, seed: text, tactics: text, cores: text, name: text, map: text }, act: fight },
  change: { usage: 'sim change <saved fight> --set wizard.level=6', words: [1, 1], options: { ...RUNNING, name: undefined, map: text, as: text }, act: change },
  replay: { usage: 'sim replay latest --fight 12', words: [0, 1], options: { fight: text }, act: replay },
  page: { usage: 'sim page latest --out replay.html', words: [0, 9], options: { fight: text, kind: many, who: text, out: text }, act: page },
  marks: { usage: 'sim marks marks.txt', words: [1, 1], options: { folder: text }, act: marks },
  ask: { usage: 'sim ask latest --count hagstone --where changed-result', words: [0, 1], options: { about: text, count: text, where: many, who: text, part: text }, act: ask },
  compare: { usage: 'sim compare <result> <result>', words: [2, 2], options: {}, act: compare },
  'import-monster': { usage: 'sim import-monster creature.txt [--save] [--name "New Name"] [--id new-name] [--replace]', words: [1, 1], options: { save: flag, replace: flag, name: text, id: text }, act: importMonster },
  dm: { usage: 'sim dm status --game <folder>', words: [1, 41], options: DM_OPTIONS, act: dungeonMaster },
};
export const isCommand = (name) => Object.hasOwn(COMMANDS, name);

/**
 * @param {string} name
 * @param {string[]} args what was typed after it
 * @param {{ onProgress?: (done: number, all: number) => void, contentRoot?: string, root?: string, load?: Function, signal?: AbortSignal }} [how] `contentRoot` is the
 *   folder with the content and saved fights, when it isn't this one, `root` the one with the results,
 *   `load` gives the content when it is loaded already, and `signal` stops a run
 * @returns {Promise<{ sentence: string, lines: string[], data: object, json: boolean }>}
 */
export async function runCommand(name, args, how = {}) {
  const { usage, words: [least, most], act } = COMMANDS[name];
  const options = Object.fromEntries(Object.entries(COMMANDS[name].options).filter(([, kind]) => kind));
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
async function list([what = 'setups'], _, { root, contentRoot, load }) {
  if (what === 'results') {
    const results = listResults(root).map(({ name, summary }) => ({ id: name, name: headline(summary) }));
    return table(results, 'result');
  }
  const { loadContent } = await import('./content.js');
  const { catalog, characters, setups, days, profiles, maps, problems } = await (load ?? loadContent)(contentRoot);
  if (problems.length) throw new Error(`Some content has problems, so it can't be listed. Run "sim check" to see them.`);
  const lists = {
    setups: () => table([...[...setups.values()].map(named), ...[...days.values()].map((day) => ({ ...named(day), about: 'a day', isDay: true }))], 'saved fight', 'saved fights and days'),
    creatures: () => table([
      ...[...characters].map(([id, { name }]) => ({ id, name, about: 'character' })),
      ...Object.values(catalog.monsters).map((c) => ({ ...named(c), about: `CR ${{ 0.125: '1/8', 0.25: '1/4', 0.5: '1/2' }[c.cr] ?? c.cr}${c.counts_as ? `, counts as CR ${c.counts_as.cr}` : ''}` })),
    ], 'creature'),
    spells: () => table(Object.values(catalog.spells).filter((s) => !s.item_power && !s.item_version).map((s) => ({ ...named(s), about: s.level ? `level ${s.level}` : 'cantrip' })), 'spell'),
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

async function readContent(contentRoot) {
  const { loadContent } = await import('./content.js');
  const content = await loadContent(contentRoot);
  if (content.problems.length) throw new Error(`Some content has problems, so nothing was run. Run "sim check" to see them.`);
  return content;
}

/** Makes a fight from a request, saves it and plays it. */
async function fight([said], options, how) {
  const { makeFight, choices, saveFile, HOME } = await import('./quick.js');
  const { preparePlan } = await import('./fight.js');
  const content = await readContent(how.contentRoot);
  const { setup, filled, isNew } = makeFight(said, content, options);
  content.setups.set(setup.id, setup);
  preparePlan(content, setup.id); // Refuses a fight that can't be played, before it is saved.
  if (isNew) saveFile(how.contentRoot ?? HOME, 'setups', setup);
  const chosen = [...filled, ...choices(setup, content)];
  return playSaved(setup, chosen, isNew ? `Saved in setups/${setup.id}.json.` : `This fight was saved already, in setups/${setup.id}.json.`, options, how);
}

/** Changes a saved fight for good, or a copy of it, and plays it. */
async function change([said], { as, map, ...options }, how) {
  const { choices, isQuick, nameOf, saveFile, withCharacters, HOME } = await import('./quick.js');
  const { preparePlan } = await import('./fight.js');
  const content = await readContent(how.contentRoot);
  const { set = [], add, without } = options;
  const plan = preparePlan(content, said, { kind: 'fight', set: [...(map ? [`map=${map}`] : []), ...set], add, without });
  if (!plan.changes.length) throw new Error('Say what to change, such as "--set wizard.level=6", "--add enemies:troll", "--without troll-2" or "--map stone-yard".');
  const [{ setup }] = plan.parts;
  if (!isQuick(content.setups.get(setup.id)) && !as) {
    throw new Error(`${plan.name} wasn't made from a request, so it stays as it is. Add "--as" and a new name to save the changed fight beside it, or use "sim run" with the same changes for one time.`);
  }
  for (const [name, value] of Object.entries(plan.settings)) {
    if (name === 'limits.maxRounds') setup.limits = { ...setup.limits, maxRounds: value };
    else if (name === 'attackDowned') setup.options = { ...setup.options, attackDowned: value };
    else throw new Error(`"${name}" can't be saved in a fight. Use it with "sim run ${setup.id} --set ${name}=${value}".`);
  }
  if (as) {
    setup.id = slug(as);
    if (!setup.id) throw new Error(`"${as}" isn't a name that a fight can be saved under.`);
    if (content.setups.has(setup.id) || content.days.has(setup.id)) throw new Error(`There is already a saved fight called "${setup.id}". Take another name.`);
    delete setup.sayAs;
  }
  // A name that says who is in it has to stay true.
  const old = content.setups.get(plan.id);
  if (as) setup.name = as;
  else if (old.name === nameOf(old, content)) setup.name = nameOf(setup, content);
  for (const [id, profile] of Object.entries(plan.profiles)) {
    if (profile && !content.profiles.has(id)) {
      saveFile(how.contentRoot ?? HOME, 'profiles', profile);
      content.profiles.set(id, profile);
    }
  }
  saveFile(how.contentRoot ?? HOME, 'setups', setup, { isChange: !as });
  const chosen = [`Changed: ${plan.changes.map((x) => x.change).join(', ')}.`, ...choices(setup, withCharacters(content, [setup]))];
  return playSaved(setup, chosen, `Saved in setups/${setup.id}.json.`, options, how);
}

async function playSaved(setup, chosen, saved, { fights, seed, tactics, cores }, how) {
  const next = `Change anything with: sim change ${setup.id} --set wizard.level=6`.replace('wizard', Object.keys(setup.characters ?? {})[0] ?? 'wizard');
  const about = [saved, ...chosen, setup.characters ? next : `Change anything with: sim change ${setup.id} --add enemies:troll`];
  if (fights === '0') return { sentence: `The fight is saved: ${setup.name}.`, lines: about, data: { setup: setup.id, chosen } };
  const { sentence, lines, data } = await run([setup.id], { fights, seed, tactics, cores }, how, 'fight');
  return { sentence, lines: [...lines, '', ...about], data: { setup: setup.id, chosen, ...data } };
}

/** A sentence, and after it what everyone should know about a quick fight. */
const withCaution = (sentence, plan) => [sentence, caution(plan)].filter(Boolean).join(' ');

async function run([said], options, { root, onProgress, contentRoot, signal }, kind) {
  const fights = whole(options.fights, 'fights', 100);
  const cores = whole(options.cores, 'cores');
  const { seed: given = '1' } = options;
  const seed = /^\d{1,15}$/.test(given) ? Number(given) : given;
  const { tactics } = options;
  if (tactics !== undefined && !['fast', 'full'].includes(tactics)) throw new Error(`"--tactics ${tactics}" has to be fast or full. The full ones look ahead.`);
  if (options.name !== undefined && !/^[a-z0-9][a-z0-9-]*$/.test(options.name)) throw new Error(`"--name ${options.name}" has to be small letters, digits and hyphens.`);
  const [{ preparePlan }, { runBatch }, content] = await Promise.all([import('./fight.js'), import('./batch.js'), readContent(contentRoot)]);
  const plan = preparePlan(content, said, { ...options, kind });
  const { name, folder, summary, seconds, cores: used } = await runBatch(plan, {
    fights, seed, tactics, cores, root, contentRoot, name: options.name, onProgress: onProgress && ((done) => onProgress(done, fights)), signal,
  });
  const each = plan.kind === 'day' ? 'day' : 'fight';
  return {
    sentence: withCaution(headline(summary), plan),
    lines: [
      ...details(summary, name),
      ...cautions(plan),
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
      sentence: withCaution(`This is ${each} ${wanted} of ${fights} of ${plan.name}, which the party ${party ? 'won' : "didn't win"}.`, plan),
      lines: [`From ${result.name}, seed ${seed}.${plan.changes.length ? ` Changes: ${plan.changes.map(({ change }) => change).join(', ')}.` : ''}`, '', ...logs.join('\n').trimEnd().split('\n')],
      data: { result: result.name, fight, parts },
    };
  }
  throw new Error(`${result.name} has no log of number ${wanted}. Its files may be damaged, so run it again.`);
}

/** The replay page. Each result can name its own fights: "the-crowd-100-seed-1:12,40", or ":loss". */
async function page(said, { fight, kind = [], who, out = 'replay.html' }, { root, contentRoot, load }) {
  const [{ loadContent }, { chooseFights, kindsOfFight, makePage }] = await Promise.all([import('./content.js'), import('./page.js')]);
  const unknown = kind.find((word) => !kindsOfFight.includes(word));
  if (unknown) throw new Error(`"--kind ${unknown}" has to be ${listing(kindsOfFight, 'or')}.`);
  const { maps, problems } = await (load ?? loadContent)(contentRoot);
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
  writeFileSync(file, makePage(chosen, maps, contentRoot));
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
  const { plan } = findResult(said, root).summary;
  const all = [...lines, ...cautions(plan)];
  return { sentence: withCaution(sentence, plan), lines: all, data: { ...rest, ...data, details: all } };
}

async function compare([first, second], _, { root }) {
  const { sentence, lines, ...data } = compareResults(first, second, root);
  // One caution is enough for two: the one that has more to say.
  const plans = [first, second].map((name) => findResult(name, root).summary.plan).filter(({ quick }) => quick);
  const [worst] = plans.sort((a, b) => b.quick.unfinished.missing.length - a.quick.unfinished.missing.length);
  const all = [...lines, ...(worst ? cautions(worst) : [])];
  return { sentence: worst ? withCaution(sentence, worst) : sentence, lines: all, data: { ...data, details: all } };
}

/** The commands of a dungeon master who runs a game's fights here (dm.js). */
async function dungeonMaster(words, options, { contentRoot }) {
  const { dm } = await import('./dm.js');
  return dm(words, options, await readContent(contentRoot));
}

/** Reads a plain-text monster stat block for checking, and saves it only when told to with --save. */
async function importMonster([file], { save = false, replace = false, name, id }, { contentRoot }) {
  if (!existsSync(file)) throw new Error(`Cannot find the file "${file}".`);
  const [{ importMonsterText }, content] = await Promise.all([import('./import-monster.js'), readContent(contentRoot)]);
  const rawText = readFileSync(file, 'utf8');
  const result = await importMonsterText(rawText, content, {
    save,
    replace,
    name,
    id,
    contentRoot,
    fileLabel: file,
  });
  const { sentence, lines, ...data } = result;
  return { sentence, lines, data };
}
