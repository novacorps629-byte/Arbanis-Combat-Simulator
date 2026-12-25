// The Circle of the Stars (P53), from the sheet Allen checked against the 2024 Player's Handbook on
// 25 December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { fight } from './arena.js';
import { duel, get, hp, left, lost, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const stars = (level) => hero('druid', level, { wanted: ['circle-of-the-stars', 'cure-wounds'], name: `stars-${level}` });
const field = (level, foes = ['ogre D3'], more = [], setup) => duel([`${stars(level)} C3`, ...more], foes, setup);
const ids = (state) => legalOptions(state).map(({ id }) => id);
const again = (state, id, how) => { let next = state; do next = take(next, 'end-turn', how).state; while (next.encounter.order[next.encounter.turn] !== id); return next; };
const form = (name) => `feature:druid:starry-${name}`;
const arrow = (state) => ids(state).filter((id) => id.includes('Luminous Arrow') && id.startsWith('attack:'));
const now = (state, me) => sheet(state, me).toggles.filter(({ active, key }) => active && key.includes('starry-')).map(({ key }) => key.split('starry-')[1]);

test('Star Map: Guiding Bolt without a slot, as often as its Wisdom modifier', () => {
  const me = stars(3);
  const start = field(3);
  assert.ok(sheet(start, me).cantrips.includes('guidance'));
  const free = ids(start).find((id) => id.startsWith('spell:guiding-bolt') && id.includes('free'));
  const done = take(start, free, { dice: [[20, 15]] }).state;
  assert.equal(left(done, me, 'star-map'), viewOf(start, me).modifiers.wis - 1);
  assert.equal(sheet(done, me).play.spell_slots[0].spent, 0);
});

test('Archer: an arrow at once, and one as a Bonus Action later, but never with the action', () => {
  const me = stars(3);
  const start = field(3, ['ogre I3']);
  assert.deepEqual(arrow(start), []);
  const lit = take(start, form('archer')).state;
  assert.equal(left(lit, me, 'wild-shape'), left(start, me, 'wild-shape') - 1);
  assert.equal(arrow(lit).length, 1);
  const shot = take(lit, arrow(lit)[0], { dice: [[20, 15], [8, 5]] });
  assert.equal(lost(lit, shot, 'ogre'), 5 + viewOf(lit, me).modifiers.wis);
  assert.deepEqual(arrow(shot.state), []);
  const next = again(shot.state, me);
  assert.deepEqual(arrow(next), []);
  const more = take(next, 'feature:druid:luminous-arrow').state;
  assert.equal(arrow(more).length, 1);
  assert.equal(get(more, me).used.action, false);
});

test('Chalice: healing with a slot heals someone near as well', () => {
  const me = stars(3);
  const hurt = { change: (copy, find) => { find('guard').hp = 2; copy.characters[me].state.hp.current = 5; } };
  const start = field(3, ['ogre I3'], ['guard C4'], hurt);
  const cure = (state) => take(state, `spell:cure-wounds:${me}`, { answers: { Chalice: 'guard' } });
  const plain = cure(start);
  assert.equal(plain.asked.length, 0);
  const lit = take(start, form('chalice')).state;
  const done = cure(lit);
  assert.ok(hp(done.state, 'guard') > 2);
});

test('Dragon: 9 or lower counts as 10 on Wisdom checks and on saves for Concentration', () => {
  const me = stars(3);
  const plain = viewOf(field(3), me);
  const dragon = viewOf(take(field(3), form('dragon')).state, me);
  const three = { int: () => 3, next: () => 0.1 };
  const roll = (view, ability, why) => engine.rollSavingThrow(view, ability, 10, { rng: three, ...(why ? { why } : {}) }).roll.d20;
  assert.equal(roll(plain, 'con', 'Concentration'), 3);
  assert.equal(roll(dragon, 'con', 'Concentration'), 10);
  assert.equal(roll(dragon, 'con'), 3);
});

test('one constellation at a time', () => {
  const me = stars(3);
  const lit = take(field(3), form('dragon')).state;
  assert.deepEqual(now(lit, me), ['dragon']);
  const other = take(again(lit, me), form('archer')).state;
  assert.deepEqual(now(other, me), ['archer']);
});

test('Cosmic Omen: a die for a friend or against an enemy, whichever the map says', () => {
  const me = stars(6);
  const words = new Set();
  for (let seed = 1; seed <= 12 && words.size < 2; seed++) {
    const start = duel([`${me} C3`], ['ogre D3'], { seed });
    const omen = start.encounter.marks.find(({ kind }) => kind === 'omen')?.word;
    assert.ok(['weal', 'woe'].includes(omen));
    if (words.has(omen)) continue;
    words.add(omen);
    const theirs = take(start, 'end-turn').state;
    const blow = ids(theirs).find((id) => id.startsWith('attack:') && id.endsWith(`:${me}`));
    const asked = take(theirs, blow).asked.some((text) => text.includes('Cosmic Omen'));
    assert.equal(asked, omen === 'woe', omen);
  }
  assert.equal(words.size, 2);
  assert.equal(fight([`${stars(5)} C3`], ['ogre D3']).encounter.marks.length, 0);
});

test('Twinkling Constellations: 2d8, wings for the Dragon, and a new form as its turn starts', () => {
  const me = stars(10);
  const lit = take(field(10, ['ogre I3']), form('dragon')).state;
  assert.equal(sheet(lit, me).special_speeds.fly, 20);
  assert.equal(sheet(take(field(9), form('dragon')).state, stars(9)).special_speeds.fly, 0);
  const next = again(lit, me, { answers: { Twinkling: 'archer' } });
  assert.deepEqual(now(next, me), ['archer']);
  const line = sheet(next, me).attacks.find(({ name }) => name === 'Luminous Arrow');
  assert.equal(line.damage_parts[0].dice, '2d8');
});

test('Full of Stars: Resistance to weapons, from level 14', () => {
  for (const [level, more] of [[13, false], [14, true]]) {
    const { resistances } = sheet(take(field(level), form('archer')).state, stars(level));
    assert.equal(['bludgeoning', 'piercing', 'slashing'].every((x) => resistances.includes(x)), more);
  }
});
