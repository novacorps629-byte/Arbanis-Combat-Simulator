// Corrections after Antigravity's review of the eight subclasses on the screens (29 December 2026):
// what one feature does to another. Rulings D276.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { content } from './arena.js';
import { caster } from './casters.js';
import { duel, get, lost, only, take } from './duel.js';
import { hero } from './heroes.js';

const debtor = hero('barbarian', 10, { wanted: ['path-of-the-inked-debt', 'greataxe', 'handaxe', 'persuasion'], background: 'soldier', bonus: { str: 2, con: 1 }, name: 'screens-debtor' });
const hawk = hero('monk', 5, { wanted: ['warrior-of-the-blood-hawk'], background: 'soldier', bonus: { dex: 2, con: 1 }, scores: { dex: 15, wis: 14, con: 13, str: 12, int: 10, cha: 8 }, name: 'screens-hawk' });
const master = hero('fighter', 5, { wanted: ['battle-master', 'parry', 'greatsword'], background: 'soldier', bonus: { str: 2, con: 1 }, name: 'screens-master' });
const spire = hero('paladin', 15, { wanted: ['oath-of-the-fallen-spire', 'longsword', 'defense'], background: 'soldier', bonus: { str: 2, con: 1 }, name: 'screens-spire' });
const friend = hero('fighter', 5, { name: 'screens-friend', wanted: ['defense', 'champion'] });
content.characters.set('screens-mage', caster('Mage', 'wizard', 9, ['fire-bolt', 'scorching-ray', 'shocking-grasp']));

const WIND = 'use Into the Wind';
const asks = (done, text) => done.asked.filter((x) => x.includes(text));
const spot = (state, id) => { const { x, y } = get(state, id).position; return `${String.fromCharCode(65 + x)}${y + 1}`; };
const ironed = (on) => (copy) => { copy.encounter.marks.push({ kind: 'ironed', label: 'Iron', by: debtor, on, ends: null, damage: null }); };

test('Iron halves what the hit deals before Into the Wind takes anything off', () => {
  // Greatclub: 2d8 + 4 = 18, half of it is 9. The monk takes 1 + 2 + 5 = 8 off that, not off the 18.
  const before = duel([`${hawk} G5`, `${friend} H5`, `${debtor} A1`], ['ogre I5'], { turn: 'ogre', change: ironed('ogre') });
  const done = take(before, `attack:Greatclub:${friend}`, { dice: [[20, 18], [8, 7], [8, 7], [8, 1]], answers: { [WIND]: 'yes' } });
  assert.equal(lost(before, done, friend), 0);
  assert.equal(lost(before, done, hawk), 1);
  assert.equal(done.state.encounter.marks.filter(({ kind }) => kind === 'ironed').length, 0);
});

test('Iron comes before Into the Wind and Parry with a spell attack as well', () => {
  const winded = duel([`${hawk} G5`, `${friend} H5`, `${debtor} A1`], ['screens-mage M5'], { turn: 'screens-mage', change: ironed('screens-mage') });
  const bolt = take(winded, `spell:fire-bolt:${friend}`, { dice: [[20, 19], [10, 9], [10, 9], [8, 1]], answers: { [WIND]: 'yes' } });
  assert.equal(lost(winded, bolt, hawk), 1);
  const parried = duel([`${master} G5`, `${debtor} A1`], ['screens-mage H5'], { turn: 'screens-mage', change: ironed('screens-mage') });
  const plain = take(parried, `spell:shocking-grasp:${master}`, { dice: [[20, 19], [8, 8], [8, 8]] });
  assert.equal(lost(parried, plain, master), 8);
  const less = take(parried, `spell:shocking-grasp:${master}`, { dice: [[20, 19], [8, 8], [8, 8], [8, 1]], answers: { Parry: 'use' } });
  // 16 halved is 8, less the die's 1 and Strength's 4.
  assert.equal(lost(parried, less, master), 3);
});

/** A Threshold of the paladin's, already there: a line on the west side of a column, or a ring. */
const drawn = (lines, point = null) => (copy) => {
  copy.characters[debtor].state.active = ['barbarian:rage'];
  copy.characters[debtor].state.inked = 4;
  copy.encounter.zones.push({
    id: 'line', spell: 'hold-the-threshold', label: point ? 'Close the Ring' : 'Hold the Threshold', by: spire, area: { shape: 'cube', size: 5, width: 5 }, point, save: null, triggers: [], squares: [],
    damage: [], conditions: [], escape_dc: null, escape_skill: null, until: null, once_per_turn: true, optional: false, space: 1, difficult: false, segments: [], wall_squares: [], cover: null, cost: 1, speed_halved: false, no_save: false, ram: false, on_fail: [], unaffected: [], concentration: false, saved: [],
    threshold: { ring: point !== null, lines, dc: 30, passed: [], held: [] }, ends: { at: 'start', of: spire, count: 10, skip_current: false },
  });
};
const upright = (x, from, to) => Array.from({ length: to - from }, (_, i) => ({ from: { x, y: from + i }, to: { x, y: from + i + 1 } }));
const level = (y, from, to) => Array.from({ length: to - from }, (_, i) => ({ from: { x: from + i, y }, to: { x: from + i + 1, y } }));
const SERVES = { 'Goats, Iron and Service': 'service', 'use Service': 'go:5,4' };

for (const [name, lines, point] of [
  ['Hold the Threshold', upright(7, 0, 12), null],
  // From H4 to K7, with the guard inside.
  ['Close the Ring', [...upright(7, 3, 7), ...upright(11, 3, 7), ...level(3, 7, 11), ...level(7, 7, 11)], { x: 9, y: 5 }],
]) {
  test(`Service takes an enemy over ${name} without a save or The Guard's Blow`, () => {
    const before = duel([`${debtor} H4`, `${spire} G6`], ['guard H5'], { change: drawn(lines, point), map: 'open-field-20x12' });
    const done = take(before, 'attack:Greataxe:guard', { dice: [[20, 15], [12, 5], [12, 5], [20, 1]], answers: SERVES });
    assert.equal(spot(done.state, 'guard'), 'F5');
    assert.deepEqual(only(done.events, 'save').map(({ dc }) => dc).filter((dc) => dc === 30), []);
    assert.equal(asks(done, "The Guard's Blow").length, 0);
    assert.equal(get(done.state, spire).used.reaction, false);
    const { threshold } = done.state.encounter.zones.find(({ id }) => id === 'line');
    assert.deepEqual([threshold.passed, threshold.held], [[], []], 'its next step across still needs a save');
  });
}

/** Three rays at the ogre, which all miss, for whoever answers yes to everything of this kind. */
const rays = (change, answers) => {
  const before = duel(['screens-mage C5'], ['ogre H5'], { change });
  return take(before, 'spell:scorching-ray', { change: { targets: ['ogre', 'ogre', 'ogre'] }, dice: [[20, 2], [20, 2], [20, 2]], answers });
};

test('Heroic Inspiration rerolls one ray of a Scorching Ray, not every one that misses', () => {
  const done = rays((copy) => { copy.characters['screens-mage'].state.heroic_inspiration = true; }, { 'Heroic Inspiration': 'use' });
  assert.equal(asks(done, 'Heroic Inspiration').length, 1);
  assert.equal(done.state.characters['screens-mage'].state.heroic_inspiration, false);
});

test('a ray that Heroic Inspiration was not spent on leaves it for the next one', () => {
  const done = rays((copy) => { copy.characters['screens-mage'].state.heroic_inspiration = true; }, {});
  assert.ok(asks(done, 'Heroic Inspiration').length > 1);
  assert.equal(done.state.characters['screens-mage'].state.heroic_inspiration, true);
});

test('a Bardic Inspiration die goes on one ray', () => {
  const done = rays((_, find) => { find('screens-mage').inspiration = { die: 6, by: 'screens-mage' }; }, { 'Bardic Inspiration': 'use' });
  assert.equal(only(done.events, 'attack').flatMap(({ mods }) => mods).filter(({ source }) => source === 'Bardic Inspiration').length, 1);
  assert.equal(get(done.state, 'screens-mage').inspiration, null);
});
