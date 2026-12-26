// Clockwork Sorcery (content/arbanis/subclasses/clockwork-sorcery.json), from the sheet that Allen
// checked: Restore Balance, Bastion of Law, Trance of Order and Clockwork Cavalcade.

import assert from 'node:assert/strict';
import test from 'node:test';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { changed } from './arena.js';
import { duel, get, left, lost, only, take } from './duel.js';
import { hero } from './heroes.js';

const clock = (level) => hero('sorcerer', level, { wanted: ['clockwork-sorcery', 'fire-bolt'], name: `clockwork-${level}` });

const turnOf = (state, id, more = () => {}) => changed(state, (copy) => {
  copy.encounter.turn = copy.encounter.order.indexOf(id);
  more(copy);
});

function ogreHits(state, answers, dice = [[20, 18], [8, 3], [8, 3]]) {
  const option = legalOptions(state).find(({ kind, action }) => kind === 'attack' && action.target === clock(3));
  return take(state, option, { dice, answers });
}

test('Restore Balance takes the Advantage off an attack', () => {
  const me = clock(3);
  // Prone: attacks from beside it have Advantage.
  const state = duel([`${me} C3`], ['ogre D3'], { turn: 'ogre', change: (copy) => copy.characters[me].state.conditions.push('prone') });
  const told = ogreHits(state, { 'Restore Balance': 'use' }, [[20, 4]]);
  assert.ok(told.asked.some((text) => text.includes('Restore Balance')), told.asked.join('\n---\n'));
  assert.equal(lost(state, told, me), 0, 'one d20, a 4');
  assert.equal(left(told.state, me, 'restore-balance'), left(state, me, 'restore-balance') - 1);
  assert.equal(get(told.state, me).used.reaction, true);
  const plain = ogreHits(state, {}, [[20, 4], [20, 18], [8, 3], [8, 3]]);
  assert.ok(lost(state, plain, me) > 0, 'the 18 counts');
});

test('Restore Balance isn’t offered for a normal roll', () => {
  const state = duel([`${clock(3)} C3`], ['ogre D3'], { turn: 'ogre' });
  assert.ok(!ogreHits(state, {}).asked.some((text) => text.includes('Restore Balance')));
});

test('Bastion of Law takes dice off the damage, and keeps the rest', () => {
  const me = clock(6);
  const state = duel([`${me} C3`], ['ogre D3']);
  const points = left(state, me, 'sorcery-points');
  const option = legalOptions(state).find(({ id }) => id.includes('bastion-of-law'));
  const warded = take(state, option, { change: { amount: 3 } }).state;
  assert.equal(left(warded, me, 'sorcery-points'), points - 3);
  const mark = warded.encounter.marks.find(({ kind }) => kind === 'bastion');
  assert.equal(mark.word, '3');
  const next = turnOf(warded, 'ogre');
  const hit = legalOptions(next).find(({ kind, action }) => kind === 'attack' && action.target === me);
  // 2d8 + 4 = 10, less 5 and 2.
  const done = take(next, hit, { dice: [[20, 18], [8, 3], [8, 3], [8, 5], [8, 2]], answers: { 'Bastion of Law': 'dice:2' } });
  assert.equal(lost(next, done, me), 3);
  assert.equal(done.state.encounter.marks.find(({ kind }) => kind === 'bastion').word, '1');
});

test('Trance of Order: a low d20 counts as a 10, and nobody has Advantage', () => {
  const me = clock(14);
  const state = duel([`${me} C3`], ['ogre D3']);
  const calm = take(state, legalOptions(state).find(({ id }) => id.includes('trance-of-order'))).state;
  assert.ok(viewOf(calm, me).rules.includes('trance_of_order'));
  const bolt = legalOptions(calm).find(({ kind, action }) => kind === 'spell' && action.spell === 'fire-bolt' && action.targets[0] === 'ogre');
  const done = take(calm, bolt, { dice: [[20, 2], [10, 5], [10, 5], [10, 5]] });
  assert.ok(lost(calm, done, 'ogre') > 0, 'a 2 is a 10, and hits AC 11');
  const next = turnOf(calm, 'ogre', (copy) => copy.characters[me].state.conditions.push('prone'));
  const club = legalOptions(next).find(({ kind, action }) => kind === 'attack' && action.target === me);
  const swing = take(next, club, { dice: [[20, 2]] });
  assert.equal(lost(next, swing, me), 0, 'one d20 only');
});

test('Clockwork Cavalcade shares out 100 Hit Points, and comes back for 7 points', () => {
  const me = clock(18);
  const friend = hero('fighter', 10);
  const state = duel([`${me} C3`, `${friend} D3`], ['ogre L3'], {
    change: (copy) => {
      copy.characters[me].state.hp.current = 60;
      copy.characters[friend].state.hp.current = 5;
    },
  });
  const done = take(state, legalOptions(state).find(({ id }) => id.includes(':clockwork-cavalcade')));
  const healed = -lost(state, done, me) - lost(state, done, friend);
  const missing = [me, friend].reduce((sum, id) => sum + viewOf(state, id).max_hp - viewOf(state, id).hp, 0);
  assert.equal(healed, Math.min(100, missing));
  assert.equal(left(done.state, me, 'clockwork-cavalcade'), 0);
  const again = take(done.state, legalOptions(done.state).find(({ id }) => id.includes('restore-clockwork-cavalcade')));
  assert.equal(left(again.state, me, 'clockwork-cavalcade'), 1);
  assert.equal(left(again.state, me, 'sorcery-points'), 11);
  assert.deepEqual(only(again.events, 'refused'), []);
});
