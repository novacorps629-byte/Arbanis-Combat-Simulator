// The coverage lists: everything in the SRD is on it once, and every "works" has its test.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadContent } from '../../src/run/content.js';
import { coverage, describeCoverage, judge } from '../../src/run/coverage.js';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const listFile = here('../../content/srd/coverage.json');
const text = readFileSync(listFile, 'utf8');
const monstersText = readFileSync(here('../../content/srd/coverage-monsters.json'), 'utf8');
const found = await coverage();
const { catalog } = await loadContent();
const slug = (name) => name.toLowerCase().replaceAll("'", '').replace(/[^a-z0-9]+/g, '-');

test('the coverage list has no problems', () => {
  assert.deepEqual(found.problems, []);
  assert.equal(found.ok, true);
});

test('all 339 spells of the SRD are on the list', () => {
  assert.equal(found.spells.length, 339);
  assert.equal(new Set(found.spells.map(({ name }) => name)).size, 339);
});

test('every class and subclass feature of the SRD is on the list', () => {
  // Taken from the class chapter of the SRD 5.2.1: the class or subclass, the level and the name.
  const srd = readFileSync(here('srd-class-features.txt'), 'utf8').trim().split(/\r?\n/).map((line) => {
    const [, owner, level, name] = /^(\S+) (\d+) (.+)$/.exec(line);
    return `${owner}:${level}:${slug(name)}`;
  });
  assert.equal(srd.length, 232);
  assert.deepEqual(found.features.map(({ id }) => id).sort(), srd.sort());
});

test('all 275 magic items of the SRD are on the list, and only wands, staffs, rods and scrolls are missing', () => {
  assert.equal(found.items.length, 275);
  const missing = found.items.filter(({ mark }) => mark === 'missing');
  assert.deepEqual([...new Set(missing.map(({ category }) => category))].sort(), ['rod', 'scroll', 'staff', 'wand']);
  assert.equal(missing.length, 35);
  // Whatever is of no use in a fight says why.
  assert.deepEqual(found.items.filter(({ mark, note }) => mark === 'no combat use' && !note), []);
});

test('every ability of the 330 monsters in the SRD is on the list', () => {
  // Taken from the PDF's own text: in each section, the names are the ones the PDF sets off with a full stop.
  const pdf = readFileSync(here('srd-monsters.txt'), 'utf8').split(/^== /m).slice(1);
  assert.equal(pdf.length, 330);
  assert.equal(found.monsters.length, 1329);
  const squeeze = (words) => words.replaceAll('\u2019', "'").replaceAll('\u2013', '-').replace(/\s+/g, '');
  const kinds = { Traits: 'trait', Actions: 'action', 'Bonus Actions': 'Bonus Action', Reactions: 'Reaction', 'Legendary Actions': 'Legendary Action' };
  for (const block of pdf) {
    const [heading, ...lines] = block.trim().split('\n');
    const monster = heading.split(', page ')[0].replaceAll('\u2019', "'");
    const sections = {};
    let now;
    for (const line of lines) {
      if (line in kinds) sections[(now = kinds[line])] = '';
      else if (now) sections[now] += `${line}\n`;
    }
    const mine = found.monsters.filter(({ owner }) => owner === monster);
    assert.deepEqual([...new Set(mine.map(({ kind }) => kind))].toSorted(), Object.keys(sections).toSorted(), monster);
    for (const { name, kind } of mine) assert.ok(squeeze(sections[kind]).includes(squeeze(name)), `${monster}: ${name}`);
  }
});

test('a monster\'s ability waits for a piece of the Build Plan, and has the name of its stat block', () => {
  const problemsAfter = (entry) => {
    const list = { ...JSON.parse(text), monsters: { ...JSON.parse(monstersText), 'ogre:actions:greatclub': entry } };
    if (!entry) delete list.monsters['ogre:actions:greatclub'];
    return judge(list, catalog, (file) => readFileSync(here(`../../${file}`), 'utf8')).problems;
  };
  const name = 'Greatclub';
  assert.deepEqual(problemsAfter({ name, mark: 'missing', piece: 'P31' }), []);
  assert.deepEqual(problemsAfter({ name, mark: 'missing' }), ['monsters, ogre:actions:greatclub: "piece" should be one of: P30, P31, P32, P33.']);
  assert.deepEqual(problemsAfter({ name, mark: 'no combat use', piece: 'P31' }), ['monsters, ogre:actions:greatclub: only something missing has a "piece".']);
  assert.deepEqual(problemsAfter({ name: 'Club', mark: 'no combat use' }), ['monsters, ogre:actions:greatclub: its name is "Greatclub".']);
  assert.deepEqual(problemsAfter(), ['monsters, ogre:actions:greatclub: it has no mark.']);
});

test('nothing is on the list twice', () => {
  // JSON would quietly keep the last of two entries with one id, so this reads the lines.
  const ids = [...text.matchAll(/^ {4}"([^"]+)": \{/gm)].map(([, id]) => id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.length, found.spells.length + found.features.length + found.options.length + found.items.length);
  const abilities = [...monstersText.matchAll(/^ {2}"([^"]+)": \{/gm)].map(([, id]) => id);
  assert.equal(new Set(abilities).size, abilities.length);
  assert.equal(abilities.length, found.monsters.length);
});

test('a mark without its test, or a missing entry, is a problem', () => {
  const problemsAfter = (change, tests = 'test(\'It works\', () => {});') => {
    const list = JSON.parse(text);
    const before = new Set(judge(list, catalog, () => tests).problems);
    change(list);
    return judge(list, catalog, () => tests).problems.filter((problem) => !before.has(problem));
  };
  const proven = { mark: 'works', proof: ['a.js: It works'] };
  const mark = (entry) => ({ spells }) => { spells.fly = entry; };
  assert.deepEqual(problemsAfter(mark(proven)), []);
  assert.deepEqual(problemsAfter(mark({ mark: 'works' })), ['spells, fly: no test proves it.']);
  assert.deepEqual(problemsAfter(mark({ mark: 'works', proof: ['a.js: It'] })), ['spells, fly: a.js has no test called "It".']);
  assert.deepEqual(problemsAfter(mark(proven), "test.skip('It works', () => {});"), ['spells, fly: a.js skips tests, so it proves nothing.']);
  assert.deepEqual(problemsAfter(mark(proven), "// test('It works', () => {});"), ['spells, fly: a.js has no test called "It works".']);
  assert.deepEqual(problemsAfter(mark({ mark: 'simplified', proof: proven.proof })), ['spells, fly: "simple" should say what the simplified version does.']);
  assert.deepEqual(problemsAfter(mark({ mark: 'missing' })), ['spells, fly: "plan" should be "full" or "simplified".']);
  assert.deepEqual(problemsAfter(mark({ mark: 'fine' })), ['spells, fly: the mark should be one of: works, simplified, no combat use, missing.']);
  assert.deepEqual(problemsAfter(({ spells }) => { delete spells.fly; }), ['spells, fly: it has no mark.']);
  assert.deepEqual(problemsAfter(({ spells }) => { spells.flyy = proven; }), ['spells, flyy: the rules have nothing with this id.']);
});

test('the text says each thing once, with its mark', () => {
  const lines = describeCoverage(found).split('\n');
  assert.match(lines[0], /^\d+ of 339 spells, \d+ of 232 class features, \d+ of 275 magic items and \d+ of 1329 abilities of monsters work\.$/);
  assert.equal(lines.filter((line) => line.startsWith('  ')).length, 339 + 232 + 38 + 275 + 1329);
  assert.ok(lines.includes('  Fireball: works.'));
  assert.ok(lines.includes('  Bite (action): works.'));
  assert.ok(lines.includes("  Thieves' Cant (level 1): no combat use."));
});

test('sim coverage prints the list, and the same as data with --json', () => {
  const sim = (...args) => spawnSync(process.execPath, [here('../../bin/sim.js'), 'coverage', ...args], { encoding: 'utf8' });
  const plain = sim();
  assert.equal(plain.status, 0);
  assert.equal(plain.stdout.trimEnd(), describeCoverage(found));
  assert.deepEqual(JSON.parse(sim('--json').stdout), found);
});
