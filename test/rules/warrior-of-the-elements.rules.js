// The Warrior of the Elements (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { context, legalOptions, viewOf } from '../../src/rules/fight.js';
import { duel, get, left, lost, only, take } from './duel.js';
import { hero } from './heroes.js';

const monk = (level) => hero('monk', level, { wanted: ['warrior-of-the-elements'], name: `elements-${level}` });
const FIST = 'attack:Unarmed Strike:ogre';
const BURNS = 'attack:Unarmed Strike:fire:ogre';
const attune = (state, answers = {}) => take(state, 'feature:monk:elemental-attunement', { answers }).state;
const ids = (state) => legalOptions(state).map(({ id }) => id);
const budgets = (state, me) => engine.moverOf(state.encounter, context(state), get(state, me), { extra: 0 }).budgets;
const ends = (state, times = 1) => { for (let i = 0; i < times; i++) state = take(state, 'end-turn').state; return state; };

test('Elemental Attunement: 10 feet more reach, an element, and a push or a pull', () => {
  const me = monk(3);
  const before = duel([`${me} C3`], ['ogre F3']);
  assert.equal(ids(before).some((id) => id.startsWith('attack:Unarmed')), false);
  const state = attune(before);
  assert.equal(left(state, me, 'focus-points'), left(before, me, 'focus-points') - 1);
  assert.equal(get(state, me).used.action, false);
  const hit = (d20, way) => take(state, BURNS, { dice: [[20, 18], [6, 4], [20, d20]], answers: { 'Elemental Attunement': way }, change: { damage_type: 'cold' } });
  const pulled = hit(1, 'pull');
  assert.ok(/cold/.test(JSON.stringify(only(pulled.events, 'damage'))));
  assert.equal(get(pulled.state, 'ogre').position.x, 3);
  assert.equal(get(hit(1, 'push').state, 'ogre').position.x, 7);
  assert.equal(get(hit(20, 'push').state, 'ogre').position.x, 5);
  assert.equal(ids(take(state, BURNS).state).includes('feature:monk:elemental-attunement'), false);
});

test('Elemental Attunement: only at the start of its turn, and without it no element', () => {
  const me = monk(3);
  const before = duel([`${me} C3`], ['ogre D3']);
  const struck = take(before, FIST, { dice: [[20, 18]] });
  assert.equal(struck.asked.length, 0);
  assert.equal(ids(struck.state).includes('feature:monk:elemental-attunement'), false);
});

test('Elemental Burst: 2 Focus Points for a Sphere of 20 feet, half on a success', () => {
  const me = monk(6);
  const before = duel([`${me} C3`], ['ogre L3', 'guard M5', 'knight S9']);
  const option = legalOptions(before).find(({ id }) => id.startsWith('feature:monk:elemental-burst'));
  const done = take(before, option);
  assert.equal(left(done.state, me, 'focus-points'), left(before, me, 'focus-points') - 2);
  assert.equal(get(done.state, me).used.action, true);
  for (const id of ['ogre', 'guard']) assert.ok(lost(before, done, id) >= 1 && lost(before, done, id) <= 24, id);
  assert.equal(lost(before, done, 'knight'), 0);
  assert.equal(ids(duel([`${monk(5)} C3`], ['ogre L3'])).some((id) => id.includes('elemental-burst')), false);
});

test('Stride of the Elements: it flies and swims while attuned', () => {
  const me = monk(11);
  const before = duel([`${me} C3`], ['ogre L3']);
  assert.equal(budgets(before, me).fly ?? 0, 0);
  const { walk, fly, swim } = budgets(attune(before), me);
  assert.deepEqual([fly, swim], [walk, walk]);
});

test('Elemental Epitome: Resistance, one more die in a turn, and a stride that burns', () => {
  const me = monk(17);
  const before = duel([`${me} C3`], ['ogre D3', 'guard H3']);
  const state = attune(before, { 'Elemental Epitome': 'cold' });
  assert.ok(viewOf(state, me).defenses.resistances.includes('cold'));
  assert.equal((viewOf(before, me).defenses.resistances ?? []).includes('cold'), false);
  const { dex } = viewOf(state, me).modifiers;
  const first = take(state, BURNS, { dice: [[20, 18], [12, 4], [12, 5]] });
  assert.equal(lost(state, first, 'ogre'), 4 + 5 + dex);
  const second = take(first.state, BURNS, { dice: [[20, 18], [12, 4]] });
  assert.equal(lost(first.state, second, 'ogre'), 4 + dex);
  const windy = take(state, ids(state).find((id) => id.includes('step-of-the-wind'))).state;
  assert.equal(budgets(windy, me).walk, budgets(state, me).walk + 20);
  const passed = take(windy, 'move:G4').state;
  assert.ok(lost(windy, passed, 'guard') >= 1 && lost(windy, passed, 'guard') <= 12);
  const turned = take(passed, 'move:G2').state;
  assert.equal(lost(passed, turned, 'guard'), 0, 'once in a turn');
});
