// Reads every content file and checks it. Creatures, spells and classes are in the engine's
// formats, one entry per file; maps, setups and profiles are in ours (formats.js).
//
//   content/srd/       corrections to the engine's SRD data, and the two lists of what works
//                      (coverage.json and coverage-monsters.json, see coverage.js)
//   content/arbanis/   Allen's material
//     pack.json                   the pack's id, version and source
//     patches.json                small changes to entries that are loaded earlier
//     magic-items.json            what magic items do beyond the engine's data, by item, each with
//                                 its page in the SRD
//     monsters/<id>.json          one folder per kind of entry: monsters, spells, feats...
//     characters/<id>.json        character builds
//   content/maps/      maps, with their pictures beside them
//   setups/, profiles/   a setup is one fight, or with "type": "day" several with rests between

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONDITIONS, DEEDS, TARGETS } from '../ai/profile.js';
import { itemOf } from '../rules/gear.js';
import { checkCreature } from './creatures.js';
import { checkDay, checkMap, checkProfile, checkSetup, ID, show } from './formats.js';
import { isForBefore } from '../rules/holy.js';

const HOME = fileURLToPath(new URL('../../', import.meta.url));
const PACKS = ['srd', 'arbanis'];
export const COVERAGE_FILE = 'content/srd/coverage.json';
export const MONSTERS_FILE = 'content/srd/coverage-monsters.json';
const SRD_FILE = 'engine/content/srd-5.2.1';

/** The rules engine. Our own copy has to be built once before it can be used. */
export async function loadEngine() {
  try {
    return await import('../../engine/dist/node.js');
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    throw new Error(
      'The rules engine isn\'t built yet. Run "npm run engine:install", then "npm run engine:build".',
      { cause: error },
    );
  }
}

/**
 * Loads all the content in a folder (this repository, unless told otherwise).
 * @returns {Promise<{ catalog: object, maps: Map, setups: Map, days: Map, profiles: Map, characters: Map,
 *   coverage: object, problems: { file: string, message: string }[] }>} `catalog` holds the engine's SRD with our
 *   packs on top. When a pack has problems it is left out, so check `problems` first.
 */
export async function loadContent(root = HOME) {
  if (!existsSync(join(root, 'content'))) throw new Error(`There is no "content" folder in ${root}.`);
  const engine = await loadEngine();
  const problems = [];
  const report = (file, message) => problems.push({ file, message });

  const list = (folder) =>
    existsSync(join(root, folder))
      ? readdirSync(join(root, folder), { withFileTypes: true })
          .filter((entry) => entry.name !== '.gitkeep')
          .sort((a, b) => (a.name < b.name ? -1 : 1))
      : [];
  const read = (file) => {
    const text = readFileSync(join(root, file), 'utf8');
    try {
      return JSON.parse(text);
    } catch (error) {
      report(file, `This isn't valid JSON${lineOf(error, text)}. Look for a missing or extra comma, quote or bracket.`);
      return undefined;
    }
  };

  /** Reads a folder of files that each hold one thing, named after its id. */
  const readFolder = (folder, check, otherFiles = /$^/) => {
    const found = new Map();
    for (const entry of list(folder)) {
      const file = `${folder}/${entry.name}`;
      if (otherFiles.test(entry.name)) continue;
      if (entry.isDirectory() || !entry.name.endsWith('.json')) {
        report(file, "The simulator doesn't read this. Content files end in .json.");
        continue;
      }
      const data = read(file);
      if (data === undefined) continue;
      const messages = check(data, file);
      const id = basename(entry.name, '.json');
      if (typeof data?.id === 'string' && ID.test(data.id) && data.id !== id) {
        messages.push(`The file is called "${id}", but its "id" is "${data.id}". They should be the same.`);
      }
      for (const message of messages) report(file, message);
      found.set(id, { file, data, isGood: messages.length === 0 });
    }
    return found;
  };
  const goodOnes = (found) =>
    new Map([...found].filter(([, { isGood }]) => isGood).map(([id, { data }]) => [id, data]));

  // --- the packs, in the engine's formats ---
  const srd = engine.createCatalog(engine.srdPack);
  const packs = [];
  let coverage = { spells: {}, features: {}, options: {}, monsters: {} };
  const entryFiles = new Map(); // "monsters/tough" to the file it comes from
  const characterFiles = new Map();
  for (const entry of list('content')) {
    if (!entry.isDirectory() || ![...PACKS, 'maps'].includes(entry.name)) {
      report(`content/${entry.name}`, 'The simulator doesn\'t read this. "content" holds srd, arbanis and maps.');
    }
  }
  for (const name of PACKS) {
    const folder = `content/${name}`;
    const pack = { name };
    for (const entry of list(folder)) {
      const file = `${folder}/${entry.name}`;
      const tableName = entry.name.replaceAll('-', '_');
      if (entry.isDirectory() && entry.name === 'characters') {
        const found = readFolder(file, (data) => tryEngine(() => engine.parseBuild(data)));
        for (const [id, character] of found) characterFiles.set(id, character);
      } else if (entry.isDirectory() && engine.TABLE_NAMES.includes(tableName)) {
        const found = readFolder(file, (data) => plainIssues(engine.TABLE_SCHEMAS[tableName], { source: name, ...data }, data));
        for (const [id, { file: from }] of found) {
          entryFiles.set(`${tableName}/${id}`, from); // An entry with the id of an earlier one replaces it.
        }
        pack[tableName] = [...goodOnes(found).values()];
      } else if (entry.name === 'pack.json') {
        const data = read(file);
        if (data === undefined) continue;
        for (const message of plainIssues(engine.PackManifestSchema, data)) report(file, message);
        if (!data?.version) report(file, '"version" is missing. Every result records the version of the rules it used.');
        pack.manifest = data;
      } else if (entry.name === 'patches.json') {
        const data = read(file);
        if (data === undefined) continue;
        if (!Array.isArray(data)) {
          report(file, `This should be a list of changes, but it is ${show(data)}.`);
          continue;
        }
        data.forEach((patch, i) => {
          for (const message of plainIssues(engine.PatchSchema, patch)) report(file, `Change ${i + 1}: ${message}`);
        });
        pack.changes = data;
      } else if (entry.name === 'magic-items.json') {
        const data = read(file);
        if (data === undefined) continue;
        if (data === null || typeof data !== 'object' || Array.isArray(data)) {
          report(file, `This should be a group of items in { }, but it is ${show(data)}.`);
          continue;
        }
        for (const [id, { page }] of Object.entries(data)) {
          if (!Number.isInteger(page)) report(file, `${id}: "page" is missing. It is where the SRD describes the item.`);
        }
        pack.itemChanges = Object.entries(data).flatMap(([id, item]) => itemPatches(id, item));
      } else if (file === COVERAGE_FILE) {
        // Not rules, but the list of what works. "sim coverage" checks it.
        coverage = { ...coverage, ...read(file) };
      } else if (file === MONSTERS_FILE) {
        coverage = { ...coverage, monsters: read(file) ?? {} };
      } else {
        report(file, "The simulator doesn't read this. A pack holds pack.json, patches.json and folders such as monsters and spells.");
      }
    }
    if (Object.keys(pack).length === 1) continue;
    if (pack.changes || pack.itemChanges) pack.patches = [...(pack.changes ?? []), ...(pack.itemChanges ?? [])];
    if (!pack.manifest) report(`${folder}/pack.json`, 'This file is missing. It gives the pack its id, version and source.');
    packs.push(pack);
  }

  let catalog = srd;
  if (!problems.length) {
    try {
      catalog = engine.createCatalog(engine.srdPack, ...packs);
    } catch (error) {
      if (!(error instanceof engine.ContentError)) throw error;
      for (const line of error.message.split(/\n(?!\s)/)) report(...explainLink(line, packs, entryFiles));
    }
  }
  // Without our packs the engine's creatures still have the mistakes that patches.json corrects.
  for (const creature of catalog === srd ? [] : Object.values(catalog.monsters)) {
    const file = entryFiles.get(`monsters/${creature.id}`) ?? `${SRD_FILE}/monsters.yaml`;
    for (const message of checkCreature(creature, (id) => Boolean(engine.lookup(catalog.spells, id)))) {
      report(file, `${creature.name}: ${message}`);
    }
  }

  // --- our own formats ---
  const maps = readFolder(
    'content/maps',
    (data) => {
      const messages = checkMap(data);
      const picture = data?.picture?.file;
      if (!messages.length && picture && !existsSync(join(root, 'content/maps', picture))) {
        messages.push(`The picture "${picture}" isn't in content/maps.`);
      }
      return messages;
    },
    /\.(png|jpe?g|webp)$/i,
  );
  const problemsWith = profileChecker(catalog, characterFiles);
  const profiles = readFolder('profiles', problemsWith);

  // A file with a mistake in it is still there, so naming it isn't a second mistake.
  const sizes = new Map(Object.values(catalog.monsters).map(({ id, size }) => [id, size]));
  for (const key of entryFiles.keys()) {
    const [tableName, id] = key.split('/');
    if (tableName === 'monsters' && !sizes.has(id)) sizes.set(id, undefined);
  }
  for (const [id, found] of characterFiles) {
    if (sizes.has(id)) report(found.file, `A creature is also called "${id}". Setups couldn't tell them apart.`);
    sizes.set(id, 'Medium');
    if (found.isGood && found.data.carry !== undefined) {
      const carry = found.data.carry;
      if (carry === null || typeof carry !== 'object' || Array.isArray(carry)) {
        report(found.file, `"carry" should be a group of items and counts in { }, not ${show(carry)}.`);
        found.isGood = false;
      } else {
        for (const [written, qty] of Object.entries(carry)) {
          if (!Number.isInteger(qty) || qty < 1) {
            report(found.file, `"carry.${written}" should be a whole number, 1 or more.`);
            found.isGood = false;
          }
          const { problem } = itemOf(written, catalog);
          if (problem) {
            report(found.file, problem);
            found.isGood = false;
          }
        }
      }
    }
  }
  const itemTables = ['weapons', 'armor', 'gear', 'tools', 'magic_items'];
  const items = new Set(itemTables.flatMap((name) => Object.keys(catalog[name])));
  for (const key of entryFiles.keys()) {
    const [tableName, id] = key.split('/');
    if (itemTables.includes(tableName)) items.add(id);
  }
  const brokenMaps = [...maps].filter(([, { isGood }]) => !isGood).map(([id]) => id);
  const saved = readFolder('setups', (data) => {
    if (data?.type === 'day') return []; // Checked below, once every fight is known.
    // The map's own mistakes come first: nothing on it can be checked until they are fixed.
    if (brokenMaps.includes(data?.map)) return [`Its map, "${data.map}", has mistakes that need fixing first.`];
    return checkSetup(data, { maps: goodOnes(maps), profiles, sizes, items, ...carriable(catalog), readBuild: engine.parseBuild });
  });
  const [setups, days] = [false, true].map((isDay) => new Map([...saved].filter(([, { data }]) => (data?.type === 'day') === isDay)));
  for (const found of days.values()) {
    const messages = checkDay(found.data, { setups: goodOnes(setups), characters: characterFiles });
    for (const message of messages) report(found.file, message);
    found.isGood &&= messages.length === 0;
  }
  for (const found of [saved, profiles]) {
    const spoken = new Map();
    for (const { file, data, isGood } of found.values()) {
      if (!isGood) continue;
      for (const words of data.sayAs ?? []) {
        const same = spoken.get(words.toLowerCase());
        if (same) report(file, `It is spoken as "${words}", and so is ${same}.`);
        else spoken.set(words.toLowerCase(), file);
      }
    }
  }

  return {
    catalog,
    maps: goodOnes(maps),
    setups: goodOnes(setups),
    days: goodOnes(days),
    profiles: goodOnes(profiles),
    characters: goodOnes(characterFiles),
    coverage,
    problems,
  };
}

/**
 * loadContent for a program that keeps running and asks again and again. It reads the content again only when a file
 * was added, changed or removed since the last time. Everyone who asks gets the same maps, creatures and so on, so
 * they have to be copied before they are changed. The lists of them are new each time.
 * @returns {() => ReturnType<typeof loadContent>}
 */
export function keepContent(root = HOME) {
  let kept = {};
  return async () => {
    // Looked at before the files are read, so that a change made meanwhile is seen the next time.
    const files = filesNow(root);
    if (kept.files !== files) {
      const own = { files, loading: loadContent(root) };
      kept = own;
      own.loading.catch(() => { if (kept === own) kept = {}; });
    }
    const content = await kept.loading;
    const lists = ['maps', 'setups', 'days', 'profiles', 'characters'].map((name) => [name, new Map(content[name])]);
    return { ...content, ...Object.fromEntries(lists) };
  };
}

/** Every file that loadContent can read, with its size and when it was changed. */
const filesNow = (root) =>
  ['content', 'setups', 'profiles'].filter((folder) => existsSync(join(root, folder))).flatMap((folder) =>
    readdirSync(join(root, folder), { recursive: true }).sort().map((name) => {
      const file = statSync(join(root, folder, name), { throwIfNoEntry: false });
      return `${folder}/${name} ${file?.size} ${file?.mtimeMs} ${file?.ctimeMs}`;
    })).join('\n');

/** A function that says what is wrong with a tactics profile, its words too. */
export function profileChecker(catalog, characters) {
  const deeds = featureIds(catalog);
  const has = (table, word) => Object.hasOwn(catalog[table], word);
  return (data) => [...tooEarly(data, catalog), ...checkProfile(data, {
    isTarget: (word) => word in TARGETS || has('monsters', word) || characters.has(word),
    isCondition: (word) => word in CONDITIONS,
    isDeed: (word) => word in DEEDS || has('spells', word) || has('magic_items', word) || deeds.has(word),
  })];
}

/** What checkSetup needs to know about what someone carries. */
export const carriable = (catalog) => ({ readItem: (written) => itemOf(written, catalog), magic: catalog.magic_items, creatures: catalog.monsters });

/** One item of magic-items.json as changes to the engine's item. What it grants is set key by key. */
function itemPatches(id, { page, grants = {}, ...item }) {
  const set = (path, value) => ({ target: `magic_items/${id}`, op: 'set', path, value });
  return [
    ...Object.entries(grants).map(([key, value]) => set(`grants.${key}`, value)),
    ...Object.entries(item).map(([key, value]) => set(key, value)),
  ];
}

/** Rules for before a fight that aren't about a spell that is still there when it starts. */
function tooEarly({ rules } = {}, { spells }) {
  if (!Array.isArray(rules)) return [];
  return rules
    .filter((rule) => rule?.if === 'before-fight' && !isForBefore(spells[rule.do]))
    .map((rule) => `"${rule.do}" can't be done before a fight. Only spells that last for hours or that bring a creature can, such as "mage-armor" or "find-steed".`);
}

/** The ids of everything characters can do with their class, species or feats. */
function featureIds({ classes, subclasses, species, feats, features }) {
  const ids = new Set();
  const collect = (value) => {
    if (value === null || typeof value !== 'object') return;
    if (typeof value.id === 'string') ids.add(value.id);
    Object.values(value).forEach(collect);
  };
  [classes, subclasses, species, feats, features].forEach(collect);
  return ids;
}

/** " near line 12", from the place JSON.parse names, or nothing when it names none. */
function lineOf(error, text) {
  const at = /position (\d+)/.exec(error.message)?.[1];
  if (at === undefined) return /end of JSON/.test(error.message) ? ': it stops too early' : '';
  return ` near line ${text.slice(0, Number(at)).split('\n').length}`;
}

function tryEngine(run) {
  try {
    run();
    return [];
  } catch (error) {
    return [`The engine can't read this character: ${error.message}`];
  }
}

const KINDS = {
  number: 'a number',
  int: 'a whole number',
  string: 'some text',
  boolean: 'true or false',
  array: 'a list',
  object: 'a group of settings in { }',
  record: 'a group of settings in { }',
};

/**
 * What the engine's format says is wrong, in plain words. `written` is the entry as it is in the
 * file, before a default source was filled in.
 */
function plainIssues(schema, data, written = data) {
  if (written === null || typeof written !== 'object' || Array.isArray(written)) {
    return [`This should be one entry in { }, but it is ${show(written)}.`];
  }
  const { success, error } = schema.safeParse(data);
  if (success) return [];
  return error.issues.map((issue) => {
    const { value, where } = follow(data, issue.path);
    switch (issue.code) {
      case 'invalid_type':
        if (value === undefined) return `${where} is missing.`;
        return `${where} should be ${KINDS[issue.expected] ?? issue.expected}, but it is ${show(value)}.`;
      case 'invalid_value':
        if (value === undefined) return `${where} is missing.`;
        return `${where} is ${show(value)}. It should be one of: ${issue.values.join(', ')}.`;
      case 'unrecognized_keys':
        return `${issue.keys.map((key) => `"${key}"`).join(' and ')} isn't a setting ${where ? `of ${where}` : 'used here'}.`;
      case 'invalid_format':
        if (/^dice/.test(issue.message)) return `${where} is ${show(value)}. Write dice like "2d6".`;
        return `${where} is ${show(value)}. The engine says: ${issue.message}.`;
      default:
        return `${where || 'This entry'}: ${issue.message}.`;
    }
  });
}

/** The value at a path, and the path in words: `"dice" (actions, Scimitar, attack, damage 1)`. */
function follow(data, path) {
  let value = data;
  const steps = [];
  for (const step of path) {
    value = value?.[step];
    if (typeof step !== 'number') steps.push(String(step));
    else if (typeof value?.name === 'string') steps.push(value.name);
    else steps.push(`${steps.pop()} ${step + 1}`);
  }
  const last = steps.pop();
  if (last === undefined) return { value, where: '' };
  return { value, where: `"${last}"${steps.length ? ` (${steps.join(', ')})` : ''}` };
}

/** One line of the engine's cross-check, as the file it is about and a message. */
function explainLink(line, packs, entryFiles) {
  // "srd-corrections/patches[0] (monsters/tough): ..." or "bandit: unknown condition 'blinded'"
  const [, where, what] = /^(\S+(?: \([^)]*\))*):\s+([\s\S]*)$/.exec(line) ?? [null, '', line];
  const patched = packs.find(({ manifest }) => where.startsWith(`${manifest?.id}/patches`));
  const words = where.split(/[^a-z0-9-]+/);
  const index = Number(/\[(\d+)\]/.exec(where)?.[1]);
  const inItems = patched && index >= (patched.changes?.length ?? 0);
  const file = patched
    ? `content/${patched.name}/${inItems ? 'magic-items' : 'patches'}.json`
    : [...entryFiles].find(([key]) => words.includes(key.split('/')[1]))?.[1];

  let place = patched ? `Change ${index + 1}: ` : '';
  if (inItems) place = `${patched.patches[index].target.split('/')[1]}: `;
  const missing = /^unknown (.+) '(.+)'$/.exec(what);
  const nothingToPatch = /^no (\S+) '(.+)' loaded before this pack$/.exec(what);
  let message = what.replace(/✖ /g, '').replace(/\s*→ at (\S+)/g, ' ("$1")').replace(/\s*\n\s*/g, ' ').trim();
  if (missing) message = `There is no ${missing[1]} called "${missing[2]}".`;
  if (nothingToPatch) message = `There is nothing called "${nothingToPatch[2]}" in ${nothingToPatch[1]} to change.`;
  return [file ?? 'content', place + message];
}
