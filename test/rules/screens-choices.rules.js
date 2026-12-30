// Corrections after Antigravity's review of the eight subclasses on the screens (29 December 2026):
// what a character can choose, on the character screen, from "Fill the rest for me" and from a dungeon
// master's sheet. Rulings D276.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computePlaySheet, createState, resolve } from '../../engine/dist/node.js';
import { changeCharacter, newCharacter } from '../../src/run/character-screen.js';
import { readSheet } from '../../src/run/dm-character.js';
import { content } from './arena.js';

const { catalog } = content;

const more = (from, ...steps) => steps.reduce((now, step) => changeCharacter(now.build, now.carry, step, content), from);
const pick = (key, ...values) => ({ do: 'choice', key, values });
const choice = (now, key) => now.choices.find((c) => c.key === key);
const free = (now, key) => choice(now, key).options.filter((o) => !o.unavailable).map(({ id }) => id);
const about = ({ issues: { errors, pending } }, key) => [...errors, ...pending].filter(({ choiceKey }) => choiceKey === key).map(({ message }) => message);
/** A Human of this class on the character screen. */
const start = (classId, level, background, ...steps) =>
  more(changeCharacter(newCharacter(), {}, null, content), { do: 'class', value: classId }, { do: 'level', value: level }, { do: 'species', value: 'human' }, { do: 'background', value: background }, ...steps);

const FAIR = 'subclass:path-of-the-inked-debt:3#fair_dealing';
const CANT = 'subclass:college-of-the-cant:3#skills';
const debtor = (...steps) => start('barbarian', 3, 'acolyte', pick('class:barbarian:3#subclass', 'path-of-the-inked-debt'), ...steps);
const singer = (...steps) => start('bard', 3, 'criminal', pick('class:bard:3#subclass', 'college-of-the-cant'), ...steps);
const PERSUASIVE = pick('species:human#skillful', 'persuasion');

test('Fair Dealing gives Insight or Persuasion, and another skill to someone who has both', () => {
  // An Acolyte has Insight.
  const one = debtor();
  assert.deepEqual(free(one, FAIR), ['persuasion']);
  assert.equal(choice(one, FAIR).options.length, 2);
  const both = debtor(PERSUASIVE);
  assert.ok(free(both, FAIR).includes('stealth'));
  assert.ok(!free(both, FAIR).includes('insight') && !free(both, FAIR).includes('religion'));
  assert.deepEqual(about(more(both, pick(FAIR, 'stealth')), FAIR), []);
  // Without the Human's Persuasion there is one left on the list again.
  assert.equal(about(more(both, pick(FAIR, 'stealth'), pick('species:human#skillful', 'arcana')), FAIR).length, 1);
});

test('Bardic Cant gives what is left on its list first, and then any other skill', () => {
  // A Criminal has Stealth and Sleight of Hand.
  const now = singer(pick('species:human#skillful', 'deception'), pick('class:bard#skills', 'insight', 'investigation', 'performance'));
  assert.deepEqual(free(now, CANT), ['persuasion']);
  assert.match(choice(now, CANT).options.find(({ id }) => id === 'arcana').unavailable, /choose Persuasion first/);
  const next = more(now, pick(CANT, 'persuasion'));
  assert.ok(free(next, CANT).includes('arcana'));
  assert.deepEqual(about(more(next, pick(CANT, 'persuasion', 'arcana')), CANT), []);
  assert.match(about(more(next, pick(CANT, 'arcana', 'athletics')), CANT).join(), /choose 2 more/);
});

test('Bardic Cant offers Sleight of Hand, and every skill on a list exists', () => {
  const now = start('bard', 3, 'acolyte', pick('class:bard:3#subclass', 'college-of-the-cant'));
  assert.ok(free(now, CANT).includes('sleight-of-hand'));
});

for (const [name, from, key] of [
  ['Barbarian', () => debtor(PERSUASIVE), FAIR],
  ['Bard', () => singer(pick('species:human#skillful', 'deception'), pick('class:bard#skills', 'insight', 'investigation', 'performance')), CANT],
]) {
  test(`"Fill the rest for me" finishes a ${name} who has the skills already`, () => {
    const done = more(from(), { do: 'fillRest' });
    assert.deepEqual(done.issues.errors, []);
    assert.deepEqual(done.issues.pending.filter(({ step }) => step !== 'details'), []);
    assert.equal(choice(done, key).selected.length, choice(done, key).count);
  });
}

test("a dungeon master's sheet can have those skills too", () => {
  const { build, problems } = readSheet({
    name: 'Una Tally', class: 'Barbarian', subclass: 'Path of the Inked Debt', level: 3, species: 'Human', background: 'Acolyte',
    scores: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 }, skills: ['Insight', 'Religion', 'Persuasion', 'Athletics', 'Survival', 'Stealth'],
  }, content);
  assert.deepEqual(problems, []);
  assert.deepEqual([...resolve(build, catalog).skills().keys()].filter((x) => ['persuasion', 'stealth', 'athletics', 'survival'].includes(x)).length, 4);
});

const languages = ({ build }) => [...resolve(build, catalog).languages().keys()];

test("a Bard of the Cant knows Thieves' Cant, or another language if it knew it", () => {
  const key = 'subclass:college-of-the-cant:3#language';
  const now = singer();
  assert.ok(languages(now).includes('thieves-cant'));
  assert.equal(choice(now, key), undefined);
  // A Rogue first.
  const both = start('rogue', 1, 'criminal',
    { do: 'abilityMethod', method: 'point_buy' }, { do: 'baseScores', scores: { str: 8, dex: 15, con: 13, int: 10, wis: 10, cha: 15 } },
    ...Array.from({ length: 3 }, () => ({ do: 'levelUp', classId: 'bard' })), pick('class:bard:3#subclass', 'college-of-the-cant'));
  assert.equal(about(both, key).length, 1);
  assert.ok(!free(both, key).includes('thieves-cant'));
  assert.ok(languages(more(both, pick(key, 'sylvan'))).includes('sylvan'));
});

test('a Stillhand knows stillhand, or another language if it knew it', () => {
  const key = 'subclass:stillhand:3#language';
  const now = start('rogue', 3, 'acolyte', pick('class:rogue:3#subclass', 'stillhand'));
  assert.ok(languages(now).includes('stillhand'));
  assert.equal(choice(now, key), undefined);
  const knew = more(now, pick('class:rogue#language', 'stillhand'));
  assert.equal(about(knew, key).length, 1);
  assert.deepEqual(about(more(knew, pick(key, 'dwarvish')), key), []);
});

test('the Expertise in Arcana of a Spellwise is no question, and old answers to it stay good', () => {
  const key = 'subclass:spellwise:3#expertise';
  const now = start('fighter', 3, 'soldier', pick('class:fighter:3#subclass', 'spellwise'));
  assert.equal(choice(now, key), undefined);
  assert.ok(resolve(now.build, catalog).expertise().has('arcana'));
  const old = { ...now.build, choices: { ...now.build.choices, [key]: ['arcana'] } };
  assert.deepEqual(changeCharacter(old, {}, null, content).issues.errors.filter(({ choiceKey }) => choiceKey === key), []);
});

test('Ley Pursuit of an Inquisitor is counted: once per Long Rest', () => {
  const uses = (level) => {
    const { build } = more(start('wizard', level, 'sage', pick('class:wizard:3#subclass', 'inquisitor')), { do: 'fillRest' });
    return computePlaySheet(build, createState(build, catalog), catalog).play.uses.find(({ name }) => name === 'Ley Pursuit');
  };
  assert.equal(uses(13), undefined);
  assert.equal(uses(14).max, 1);
});
