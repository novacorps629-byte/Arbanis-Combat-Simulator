// The Path of the Zealot (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { context, legalOptions, viewOf } from '../../src/rules/fight.js';
import { duel, get, hp, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const zealot = (level) => hero('barbarian', level, { wanted: ['path-of-the-zealot', 'greataxe', 'handaxe'], name: `zealot-${level}` });
const RAGE = 'feature:barbarian:rage';
const raging = (state) => take(state, RAGE).state;
const AXE = 'attack:Greataxe:ogre';

test('Divine Fury: 1d6 and half its level on the first hit of its turn, in a Rage', () => {
  const me = zealot(5);
  const before = duel([`${me} C3`], ['ogre D3']);
  const base = 6 + viewOf(before, me).modifiers.str;
  assert.equal(lost(before, take(before, AXE, { dice: [[20, 15], [12, 6]] }), 'ogre'), base, 'not without a Rage');
  const state = raging(before);
  const first = take(state, AXE, { dice: [[20, 15], [12, 6], [6, 4]] });
  assert.equal(lost(state, first, 'ogre'), base + 2 + 4 + 2);
  const dealt = JSON.stringify(only(first.events, 'damage'));
  assert.ok(/radiant/i.test(dealt), dealt);
  const second = take(first.state, AXE, { dice: [[20, 15], [12, 6]] });
  assert.equal(lost(first.state, second, 'ogre'), base + 2);
});

test('Divine Fury: Necrotic damage when it chooses so', () => {
  const me = zealot(5);
  const state = raging(duel([`${me} C3`], ['ogre D3']));
  const done = take(state, AXE, { dice: [[20, 15], [12, 6], [6, 4]], change: { riders: [{ rider: 'divine-fury', type: 'necrotic' }] } });
  assert.ok(/necrotic/i.test(JSON.stringify(only(done.events, 'damage'))));
});

test('Warrior of the Gods: a pool of d12s that heals it', () => {
  for (const [level, dice] of [[3, 4], [5, 4], [6, 5], [12, 6], [17, 7]]) assert.equal(left(duel([`${zealot(level)} C3`], ['ogre D3']), zealot(level), 'warrior-of-the-gods'), dice);
  const me = zealot(5);
  const before = duel([`${me} C3`], ['ogre D3'], { change: (copy) => { copy.characters[me].state.hp.current = 10; } });
  const now = hp(before, me);
  const heal = legalOptions(before).find(({ id }) => id.endsWith(':warrior-of-the-gods'));
  const done = take(before, heal, { change: { amount: 2 }, dice: [[12, 7], [12, 4]] });
  assert.equal(hp(done.state, me), now + 11);
  assert.equal(left(done.state, me, 'warrior-of-the-gods'), 2);
  assert.equal(get(done.state, me).used.bonus_action, true);
  assert.equal(legalOptions(duel([`${me} C3`], ['ogre D3'])).some(({ id }) => id.endsWith(':warrior-of-the-gods')), false, 'nothing to heal');
});

/** The turn of a dragon, whose breath makes the Zealot save. */
const saving = (me, { rage = true } = {}) => {
  const start = duel([`${me} C3`], ['adult-red-dragon H3']);
  const state = rage ? raging(start) : start;
  return take(state, 'end-turn').state;
};
const breathe = (state, dice, answers) => {
  const option = legalOptions(state).find(({ id }) => id.includes('Breath'));
  return take(state, option, { dice, answers });
};

test('Fanatical Focus: one reroll of a failed save in each Rage, with the Rage Damage bonus', () => {
  const me = zealot(6);
  const state = saving(me);
  const { asked } = breathe(state, [[20, 2]], {});
  assert.equal(asked.join().includes('Fanatical Focus'), true);
  const done = breathe(state, [], { 'Fanatical Focus': 'use' });
  assert.equal(get(done.state, me).refocused, true);
  assert.equal(breathe(saving(me, { rage: false }), [], {}).asked.join().includes('Fanatical Focus'), false, 'only in a Rage');
  assert.equal(breathe(saving(zealot(5)), [], {}).asked.join().includes('Fanatical Focus'), false, 'from level 6');
});

test('Zealous Presence: Advantage on attacks and saves for others, until its next turn', () => {
  const me = zealot(10);
  const before = duel([`${me} C3`, 'guard D2'], ['ogre D3']);
  const { state } = take(before, 'feature:barbarian:zealous-presence');
  assert.equal(left(state, me, 'zealous-presence'), 0);
  assert.equal(only(take(state, AXE).events, 'attack')[0].mode, undefined, 'not for itself');
  const guard = take(state, 'end-turn').state;
  assert.equal(only(take(guard, 'attack:Spear:ogre').events, 'attack')[0].mode, 'advantage');
  const later = take(take(guard, 'end-turn').state, 'end-turn').state;
  const next = take(later, 'end-turn').state;
  assert.equal(only(take(next, 'attack:Spear:ogre').events, 'attack')[0].mode, undefined);
  const restored = take(state, 'feature:barbarian:restore-zealous-presence').state;
  assert.equal(left(restored, me, 'zealous-presence'), 1);
  assert.equal(left(restored, me, 'rage'), left(before, me, 'rage') - 1);
});

const divine = (state) => take(raging(state), 'feature:barbarian:rage-of-the-gods').state;

test('Rage of the Gods: only as a Rage starts, with a Fly Speed and three Resistances', () => {
  const me = zealot(14);
  const before = duel([`${me} C3`], ['ogre H3']);
  assert.equal(legalOptions(before).some(({ id }) => id.endsWith(':rage-of-the-gods')), false);
  const state = divine(before);
  const { defenses } = viewOf(state, me);
  for (const type of ['necrotic', 'psychic', 'radiant']) assert.ok(defenses.resistances.includes(type), type);
  const { walk, fly } = engine.moverOf(state.encounter, context(state), get(state, me), { extra: 0 }).budgets;
  assert.equal(fly, walk);
  let later = raging(before);
  for (let i = 0; i < 2; i++) later = take(later, 'end-turn').state;
  assert.equal(legalOptions(later).some(({ id }) => id.endsWith(':rage-of-the-gods')), false, 'not on a later turn');
});

test('Rage of the Gods: someone within 30 feet keeps standing, for a use of Rage and the Reaction', () => {
  const me = zealot(14);
  const start = divine(duel([`${me} C3`, 'guard D2'], ['ogre D3'], { change: (copy, find) => { find('guard').hp = 3; } }));
  const turn = take(take(start, 'end-turn').state, 'end-turn').state;
  const club = (answers) => take(turn, 'attack:Greatclub:guard', { dice: [[20, 19], [8, 5], [8, 5]], answers });
  const saved = club({ 'Rage of the Gods': 'use' });
  assert.equal(hp(saved.state, 'guard'), 14, 'its Barbarian level');
  assert.equal(get(saved.state, me).used.reaction, true);
  assert.equal(left(saved.state, me, 'rage'), left(turn, me, 'rage') - 1);
  assert.equal(hp(club({}).state, 'guard'), 0);
});

test('Rage of the Gods: the Zealot can save themselves the same way', () => {
  const me = zealot(14);
  const start = divine(duel([`${me} C3`], ['ogre D3'], { change: (copy) => { copy.characters[me].state.hp.current = 3; } }));
  const turn = take(start, 'end-turn').state;
  const saved = take(turn, `attack:Greatclub:${me}`, { dice: [[20, 19], [20, 19], [8, 5], [8, 5]], answers: { 'Rage of the Gods': 'use' } }).state;
  assert.equal(hp(saved, me), 14, 'its Barbarian level');
  assert.equal(get(saved, me).used.reaction, true);
  assert.equal(left(saved, me, 'rage'), left(turn, me, 'rage') - 1);
});

test('Rage of the Gods: it ends when the Zealot drops to 0 Hit Points', () => {
  const me = zealot(14);
  const on = (now) => sheet(now, me).toggles.find(({ key }) => key.endsWith(':rage-of-the-gods')).active;
  const state = divine(duel([`${me} C3`], ['ogre D3'], { change: (copy) => { copy.characters[me].state.hp.current = 3; } }));
  assert.equal(on(state), true);
  const down = take(take(state, 'end-turn').state, `attack:Greatclub:${me}`, { dice: [[20, 19], [20, 19], [8, 8], [8, 8]] }).state;
  assert.equal(hp(down, me), 0);
  assert.equal(on(down), false);
});
