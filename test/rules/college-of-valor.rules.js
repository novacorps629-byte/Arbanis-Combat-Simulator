// The College of Valor (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { duel, get, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const CANTRIPS = ['vicious-mockery', 'true-strike', 'starry-wisp'];
const valor = (level) => hero('bard', level, { wanted: ['college-of-valor', ...CANTRIPS, 'healing-word', 'faerie-fire'], name: `valor-${level}` });
const lore = (level) => hero('bard', level, { wanted: ['college-of-lore', ...CANTRIPS, 'healing-word'], name: `lore-${level}` });
const inspired = (me, turn) => {
  const { state } = take(duel([`${me} C3`, 'guard D2'], ['ogre D3']), 'feature:bard:bardic-inspiration:guard');
  let now = take(state, 'end-turn').state;
  if (turn === 'ogre') now = take(now, 'end-turn').state;
  return now;
};

test('Martial Training: Martial weapons, Medium armor and Shields', () => {
  const me = sheet(duel([`${valor(3)} C3`], ['ogre D3']), valor(3));
  assert.ok(me.weapon_proficiencies.includes('martial'));
  assert.ok(me.armor_training.includes('medium') && me.armor_training.includes('shield'));
});

test('Combat Inspiration, Offense: the die on the damage of a hit', () => {
  const start = inspired(valor(5));
  const done = take(start, 'attack:Spear:ogre', { dice: [[20, 15], [6, 3], [8, 7]], answers: { 'Combat Inspiration': 'use' } });
  assert.equal(lost(start, done, 'ogre'), 3 + viewOf(start, 'guard').modifiers.str + 7);
  assert.equal(get(done.state, 'guard').inspiration, null);
  const other = inspired(lore(5));
  assert.equal(take(other, 'attack:Spear:ogre', { dice: [[20, 15], [6, 3]] }).asked.join().includes('Combat Inspiration'), false);
});

test('Combat Inspiration, Defense: the die on the AC against one attack', () => {
  const start = inspired(valor(5), 'ogre');
  const { armor_class: ac } = viewOf(start, 'guard');
  const { attack_bonus: bonus } = viewOf(start, 'ogre').attacks.find(({ name }) => name === 'Greatclub');
  const blow = (die) => take(start, 'attack:Greatclub:guard', { dice: [[20, ac - bonus + 2], [8, die]], answers: { 'Combat Inspiration': 'use' } });
  const stopped = blow(3);
  assert.equal(only(stopped.events, 'attack')[0].hit, false);
  assert.equal(get(stopped.state, 'guard').used.reaction, true);
  assert.equal(get(stopped.state, 'guard').inspiration, null);
  assert.equal(only(blow(2).events, 'attack')[0].hit, true);
});

test('Extra Attack: two attacks, one of which can be a cantrip', () => {
  const me = valor(6);
  const before = duel([`${me} C3`], ['ogre D3']);
  const mock = legalOptions(before).find(({ id, action }) => action.in_attack && id.includes('vicious-mockery'));
  assert.equal(mock.cost, 'attack');
  const first = take(before, mock).state;
  assert.equal(get(first, me).attacks_left, 1);
  assert.equal(legalOptions(first).some(({ action }) => action.in_attack), false, 'one cantrip only');
  const dagger = legalOptions(first).find(({ kind, action }) => kind === 'attack' && action.type === 'attack' && !action.light_extra);
  const second = take(first, dagger).state;
  assert.equal(get(second, me).attacks_left, 0);
  const after = take(before, dagger).state;
  assert.ok(legalOptions(after).some(({ action }) => action.in_attack), 'also after an attack');
  assert.equal(legalOptions(duel([`${valor(5)} C3`], ['ogre D3'])).some(({ action }) => action.in_attack), false);
});

test('Battle Magic: a weapon attack as a Bonus Action after a spell that takes an action', () => {
  const me = valor(14);
  const before = duel([`${me} C3`], ['ogre D3']);
  const magic = (state) => legalOptions(state).find(({ id }) => id.endsWith(':battle-magic'));
  assert.equal(magic(before), undefined);
  const cast = legalOptions(before).find(({ kind, action, cost }) => kind === 'spell' && cost === 'action' && action.spell === 'vicious-mockery');
  const after = take(before, cast).state;
  const ready = take(after, magic(after)).state;
  assert.equal(get(ready, me).used.bonus_action, true);
  const strike = legalOptions(ready).find(({ kind, action }) => kind === 'attack' && action.granted && action.attack !== 'Unarmed Strike');
  assert.ok(strike);
  assert.equal(legalOptions(ready).some(({ action }) => action.granted && (action.type === 'unarmed' || action.attack === 'Unarmed Strike')), false, 'with a weapon');
  assert.equal(only(take(ready, strike).events, 'attack').length, 1);
});

test('Combat Inspiration goes with a spell attack roll too, on both sides', () => {
  const me = valor(5);
  const bolt = hero('wizard', 5, { wanted: ['fire-bolt', 'shocking-grasp'] });
  const given = (caster) => {
    const sides = caster ? [[`${me} C3`, `${bolt} D2`], ['ogre H3']] : [[`${me} C3`, 'guard D2'], [`${bolt} H3`]];
    const { state } = take(duel(...sides), `feature:bard:bardic-inspiration:${caster ? bolt : 'guard'}`);
    const next = take(state, 'end-turn').state;
    return caster ? next : take(next, 'end-turn').state;
  };
  const mine = given(true);
  const [plain, more] = [{}, { 'Combat Inspiration': 'use' }].map((answers) =>
    take(mine, 'spell:fire-bolt:ogre', { dice: [[20, 15], [10, 4], [10, 4], [8, 7]], answers }));
  assert.equal(lost(mine, more, 'ogre') - lost(mine, plain, 'ogre'), 7);
  const theirs = given(false);
  const [{ attack_bonus: bonus }] = sheet(theirs, bolt).spellcasting;
  const { armor_class: ac } = viewOf(theirs, 'guard');
  const stopped = take(theirs, 'spell:fire-bolt:guard', { dice: [[20, ac - bonus + 2], [8, 3]], answers: { 'Combat Inspiration': 'use' } });
  assert.equal(only(stopped.events, 'attack')[0].hit, false);
  assert.equal(get(stopped.state, 'guard').used.reaction, true);
});
