// "sim coverage": one mark for every spell, every class feature, every magic item and every ability
// of a monster in the SRD, from two files. content/srd/coverage.json has four parts:
//
//   spells     by spell id
//   features   by class or subclass, level and name, such as "rogue:1:sneak-attack"
//   options    the Eldritch Invocations and Metamagic options, which are choices inside a feature
//   items      by magic item id
//
// content/srd/coverage-monsters.json is a fifth, "monsters": every trait, action, Bonus Action,
// Reaction and Legendary Action, by monster, section and name, such as "troll:traits:regeneration".
//
// An entry holds:
//
//   mark     one of MARKS
//   proof    for "works" and "simplified": the tests that prove it, as "file: name of the test"
//   simple   what the simplified version does or leaves out
//   plan     for "missing": "full" or "simplified", which is how it will be built
//   piece    for "missing" at a monster, instead of "plan": the piece of the Build Plan it waits for
//   note     anything else worth knowing, such as the part that is still missing
//
// A mark without its proof is a problem, so nothing counts as working on someone's word alone.
// This only looks whether the tests are there. "npm run test:rules" runs them.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COVERAGE_FILE, loadContent, MONSTERS_FILE } from './content.js';

const HOME = fileURLToPath(new URL('../../', import.meta.url));
export const MARKS = ['works', 'simplified', 'no combat use', 'missing'];
const PROVEN = ['works', 'simplified'];
const PLANS = ['full', 'simplified'];
const PIECES = ['P30', 'P31', 'P32', 'P33'];
const PARTS = ['spells', 'features', 'options', 'items', 'monsters'];
const FIELDS = ['name', 'mark', 'plan', 'piece', 'simple', 'note', 'proof'];
/** The parts of a stat block that hold abilities, and what they are called in an id and in the list. */
const SECTIONS = {
  traits: ['traits', 'trait'],
  actions: ['actions', 'action'],
  bonus_actions: ['bonus-actions', 'Bonus Action'],
  reactions: ['reactions', 'Reaction'],
  legendary_actions: ['legendary-actions', 'Legendary Action'],
};

/** The id of a monster's ability on the list, such as "troll:traits:regeneration". */
export const abilityId = (monster, section, name) =>
  `${monster.id}:${SECTIONS[section][0]}:${name.toLowerCase().replaceAll("'", '').replace(/[^a-z0-9]+/g, '-').replace(/-$/, '')}`;

/** Reads the list, checks it and counts the marks. The first sentence is short enough to be read aloud. */
export async function coverage(root = HOME) {
  const { catalog, problems } = await loadContent(root);
  if (problems.length) throw new Error('The content has problems, so the list can\'t be made. Run "node bin/sim.js check" to see them.');
  const read = (file) => {
    try {
      return JSON.parse(readFileSync(join(root, file), 'utf8'));
    } catch (error) {
      throw new Error(`${file} can't be read: ${error.message}`, { cause: error });
    }
  };
  const list = { ...read(COVERAGE_FILE), monsters: read(MONSTERS_FILE) };
  const readTest = (file) => (existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : undefined);
  return judge(list, catalog, readTest);
}

/**
 * Checks a list against the rules it is about.
 * @param {(file: string) => string | undefined} readTest gives the text of a test file
 */
export function judge(list, catalog, readTest) {
  const problems = [];
  const entries = Object.fromEntries(PARTS.map((part) => [part, []]));
  const srd = (table) => Object.values(table).filter(({ source }) => source === 'srd-5.2.1');
  const spells = new Map(srd(catalog.spells).filter((spell) => !spell.item_power && !spell.item_version).map((spell) => [spell.id, { name: spell.name, level: spell.level }]));
  const options = new Map(srd(catalog.features).map(({ id, name, category }) => [id, { name, category }]));
  const items = new Map(srd(catalog.magic_items).map(({ id, name, category }) => [id, { name, category }]));

  const monsters = new Map(srd(catalog.monsters).flatMap((monster) => Object.entries(SECTIONS).flatMap(([section, [, kind]]) =>
    monster[section].map(({ name }) => [abilityId(monster, section, name), { name, owner: monster.name, kind }]))));

  for (const part of PARTS) {
    const known = { spells, options, items, monsters }[part];
    for (const id of known?.keys() ?? []) {
      if (!list[part]?.[id]) problems.push(`${part}, ${id}: it has no mark.`);
    }
    for (const [id, entry] of Object.entries(list[part] ?? {})) {
      const about = known ? known.get(id) : aboutFeature(id, entry, catalog);
      if (!about) problems.push(`${part}, ${id}: the rules have nothing with this id.`);
      else if (part === 'monsters' && entry.name !== about.name) problems.push(`${part}, ${id}: its name is "${about.name}".`);
      for (const message of wrongWith(entry, part, readTest)) problems.push(`${part}, ${id}: ${message}`);
      entries[part].push({ id, ...about, ...entry });
    }
  }

  const counts = Object.fromEntries(PARTS.map((part) => [part, countMarks(entries[part])]));
  const working = (part, what) => `${counts[part].works + counts[part].simplified} of ${counts[part].all} ${what}`;
  const sentence = problems.length
    ? `The coverage list has ${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}.`
    : `${working('spells', 'spells')}, ${working('features', 'class features')}, ${working('items', 'magic items')} and ${working('monsters', 'abilities of monsters')} work.`;
  return { ok: !problems.length, sentence, counts, ...entries, problems };
}

function aboutFeature(id, { name }, catalog) {
  const [owner, level] = id.split(':');
  const found = catalog.classes[owner] ?? catalog.subclasses[owner];
  if (!found || !name || !(level >= 1 && level <= 20)) return undefined;
  return { owner: found.name, class: found.class ?? owner, level: Number(level) };
}

function wrongWith({ mark, plan, piece, simple, proof, ...others }, part, readTest) {
  const wrong = [];
  if (!MARKS.includes(mark)) wrong.push(`the mark should be one of: ${MARKS.join(', ')}.`);
  for (const field of Object.keys(others)) if (!FIELDS.includes(field)) wrong.push(`"${field}" means nothing here.`);
  if (part === 'monsters') {
    if (mark === 'missing' && !PIECES.includes(piece)) wrong.push(`"piece" should be one of: ${PIECES.join(', ')}.`);
    if (plan) wrong.push('a monster\'s ability has a "piece" instead of a "plan".');
  } else {
    if (mark === 'missing' && !PLANS.includes(plan)) wrong.push('"plan" should be "full" or "simplified".');
    if (piece) wrong.push('only a monster\'s ability has a "piece".');
  }
  if (mark !== 'missing' && (plan || piece)) wrong.push(`only something missing has a "${plan ? 'plan' : 'piece'}".`);
  const isSimple = mark === 'simplified' || plan === 'simplified';
  if (isSimple !== Boolean(simple)) wrong.push(isSimple ? '"simple" should say what the simplified version does.' : 'it has "simple", but isn\'t simplified.');
  if (PROVEN.includes(mark) !== Boolean(proof?.length)) {
    wrong.push(PROVEN.includes(mark) ? 'no test proves it.' : 'it has a proof, but isn\'t marked as working.');
  }
  for (const line of proof ?? []) {
    const [file, ...rest] = line.split(': ');
    const text = readTest(file);
    if (text === undefined) wrong.push(`there is no file ${file}.`);
    else if (/\.(skip|todo)\(|\b(skip|todo):/.test(text)) wrong.push(`${file} skips tests, so it proves nothing.`);
    else if (!hasTest(text, rest.join(': '))) wrong.push(`${file} has no test called "${rest.join(': ')}".`);
  }
  return wrong;
}

/**
 * Whether a test has this name, written out in full as the first thing between the brackets:
 * test('Bless ...', or a function of the file's own that makes tests, such as does('Fireball ...'.
 */
function hasTest(text, name) {
  return ["'", '"', '`'].some((quote) => {
    const written = quote + name.replaceAll(quote, `\\${quote}`) + quote;
    return text.split(/\r?\n/).some((line) => /^\s*\w+\(/.test(line) && line.trimStart().replace(/^\w+\(/, '').startsWith(written));
  });
}

function countMarks(entries) {
  const counts = { all: entries.length };
  for (const mark of MARKS) counts[mark] = entries.filter((entry) => entry.mark === mark).length;
  counts['missing, to be simplified'] = entries.filter(({ plan }) => plan === 'simplified').length;
  return counts;
}

/** The list as text for a person: the sentence, the numbers, then every spell, feature, item and ability. */
export function describeCoverage({ ok, sentence, counts, spells, features, options, items, monsters, problems }) {
  if (!ok) return [sentence, '', ...problems].join('\n');
  const lines = [sentence, ''];
  const titles = { spells: 'Spells', features: 'Class features', options: 'Eldritch Invocations and Metamagic', items: 'Magic items', monsters: 'Abilities of monsters' };
  for (const part of PARTS) {
    const found = counts[part];
    const marks = MARKS.map((mark) => `${found[mark]} ${mark}`).join(', ');
    const later = part === 'monsters'
      ? PIECES.map((piece) => `${monsters.filter((entry) => entry.piece === piece).length} in ${piece}`).join(', ')
      : `${found['missing, to be simplified']} of those will be simplified`;
    lines.push(`${titles[part]}: ${found.all}. ${marks} (${later}).`);
  }
  const section = (title, entries) => {
    lines.push('', title);
    for (const entry of entries) lines.push(`  ${lineFor(entry)}`);
  };
  for (const level of new Set(spells.map((spell) => spell.level))) {
    section(level ? `Level ${level} spells` : 'Cantrips', spells.filter((spell) => spell.level === level));
  }
  for (const owner of new Set(features.map((feature) => feature.owner))) {
    section(owner, features.filter((feature) => feature.owner === owner));
  }
  section(titles.options, options);
  section(titles.items, items);
  for (const owner of new Set(monsters.map((ability) => ability.owner))) {
    section(owner, monsters.filter((ability) => ability.owner === owner));
  }
  return lines.join('\n');
}

function lineFor({ name, owner, level, kind, mark, plan, piece, simple, note }) {
  const title = owner ? `${name} (${kind ?? `level ${level}`})` : name;
  const what = plan === 'simplified' ? 'missing, will be simplified' : piece ? `missing until ${piece}` : mark;
  return [`${title}: ${what}.`, simple, note].filter(Boolean).join(' ');
}
