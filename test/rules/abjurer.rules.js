// The Abjurer (content/arbanis/subclasses/abjurer.json), from the sheet that Allen checked: Arcane
// Ward, Projected Ward, Spell Breaker and Spell Resistance.

import assert from 'node:assert/strict';
import test from 'node:test';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { changed } from './arena.js';
import { duel, get, left, lost, sheet, take } from './duel.js';
import { hero, mage } from './heroes.js';

const WANTED = ['abjurer', 'mage-armor', 'shield', 'protection-from-energy'];
const abjurer = (level) => hero('wizard', level, { wanted: WANTED, name: `abjurer-${level}` });
const spell = (state, id, more = () => true) => legalOptions(state).find(({ kind, action }) => kind === 'spell' && action.spell === id && more(action));
const turnOf = (state, id, more = () => {}) => changed(state, (copy) => {
  copy.encounter.turn = copy.encounter.order.indexOf(id);
  more(copy);
});
const spent = (state, id, uses) => changed(state, (copy) => Object.assign(copy.characters[id].state.uses_spent, uses));
const club = (state, id) => legalOptions(state).find(({ kind, action }) => kind === 'attack' && action.target === id);
test('the ward has twice the level plus Intelligence', () => {
  const me = abjurer(3);
  const state = duel([`${me} C3`], ['ogre D3']);
  const { max } = sheet(state, me).play.uses.find(({ key }) => key.endsWith(':arcane-ward'));
  assert.equal(max, 6 + viewOf(state, me).modifiers.int);
});

test('the ward takes the damage first', () => {
  const me = abjurer(3);
  const state = turnOf(duel([`${me} C3`], ['ogre D3']), 'ogre');
  const plain = take(state, club(state, me), { dice: [[20, 18], [8, 3], [8, 3]] });
  assert.equal(lost(state, plain, me), 10, 'no ward yet');
  const [use] = sheet(state, me).play.uses.filter(({ key }) => key.endsWith(':arcane-ward'));
  const ready = spent(state, me, { [`${use.key}-made`]: 1 });
  const kept = take(ready, club(ready, me), { dice: [[20, 18], [8, 3], [8, 3]] });
  assert.equal(lost(ready, kept, me), Math.max(0, 10 - use.max));
  assert.equal(left(kept.state, me, 'arcane-ward'), Math.max(0, use.max - 10));
});

test('a slot spent as a Bonus Action mends the ward', () => {
  const me = abjurer(6);
  const fresh = duel([`${me} C3`], ['ogre H3']);
  const [use] = sheet(fresh, me).play.uses.filter(({ key }) => key.endsWith(':arcane-ward'));
  const state = spent(fresh, me, { [`${use.key}-made`]: 1, [use.key]: 9 });
  const done = take(state, legalOptions(state).find(({ id, action }) => id.includes('arcane-ward') && action.amount === 3)).state;
  assert.equal(left(done, me, 'arcane-ward'), use.max - 3);
  assert.equal(get(done, me).used.bonus_action, true);
});

test('Projected Ward takes a friend’s damage', () => {
  const me = abjurer(6);
  const friend = hero('fighter', 5);
  const fresh = turnOf(duel([`${me} C4`, `${friend} C3`], ['ogre D3']), 'ogre');
  const [use] = sheet(fresh, me).play.uses.filter(({ key }) => key.endsWith(':arcane-ward'));
  const state = spent(fresh, me, { [`${use.key}-made`]: 1 });
  const done = take(state, club(state, friend), { dice: [[20, 19], [8, 3], [8, 3]], answers: { 'Projected Ward': 'yes' } });
  assert.equal(lost(state, done, friend), 0);
  assert.equal(left(done.state, me, 'arcane-ward'), use.max - 10);
  assert.equal(get(done.state, me).used.reaction, true);
});

test('Spell Breaker: Dispel Magic as a Bonus Action, a better check, and the slot back when it fails', () => {
  const me = abjurer(10);
  const bless = { label: 'Bless', kind: 'modifier', by: 'ogre', on: 'ogre', ends: null, damage: null, level: 5, concentration: false, modifier: { rolls: ['attack'], abilities: [], dice: '1d4', bonus: 0, sign: 'add', mode: null, against: false, ac: 0, ac_min: null, speed: 0 } };
  const state = duel([`${me} C3`], ['ogre F3'], { change: (copy) => copy.encounter.marks.push(bless) });
  const way = spell(state, 'dispel-magic', (action) => action.bonus_action && action.targets?.[0] === 'ogre');
  assert.ok(way);
  const slots = (s) => sheet(s, me).play.spell_slots.find(({ level }) => level === 3).spent;
  const { int } = viewOf(state, me).modifiers;
  // DC 15: a d20 of 11 with Intelligence alone would do without the 4 of its Proficiency Bonus.
  const need = 15 - int - 4;
  const good = take(state, way, { dice: [[20, need]] });
  assert.equal(good.state.encounter.marks.length, 0);
  assert.equal(slots(good.state), 1);
  const bad = take(state, way, { dice: [[20, need - 1]] });
  assert.equal(bad.state.encounter.marks.length, 1);
  assert.equal(slots(bad.state), 0, 'the slot isn’t spent');
  assert.equal(get(bad.state, me).used.bonus_action, true);
});

test('Spell Resistance halves a spell’s damage, and not a club’s', () => {
  const me = abjurer(14);
  const state = duel([`${me} C3`], [`${mage(5, 'magic-missile')} H3`, 'ogre D3'], { turn: 'mage' });
  assert.ok(viewOf(state, me).rules.includes('spell_resistance'));
  const missile = legalOptions(state).find(({ kind, action }) => kind === 'spell' && action.spell === 'magic-missile' && action.targets.every((id) => id === me));
  // Three darts of 1d4 + 1, 4 each: 2 each with Resistance.
  assert.equal(lost(state, take(state, missile, { dice: [[4, 3], [4, 3], [4, 3]] }), me), 6);
  const next = turnOf(state, 'ogre');
  assert.equal(lost(next, take(next, club(next, me), { dice: [[20, 19], [8, 3], [8, 3]] }), me), 10);
});
