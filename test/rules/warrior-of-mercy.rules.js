// The Warrior of Mercy (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { duel, get, has, hp, left, lost, only, take } from './duel.js';
import { hero } from './heroes.js';

const monk = (level) => hero('monk', level, { wanted: ['warrior-of-mercy'], name: `mercy-${level}` });
const FIST = 'attack:Unarmed Strike:ogre';
const ids = (state) => legalOptions(state).map(({ id }) => id);
const points = (state, id) => left(state, id, 'focus-points');
const start = (me, change) => duel([`${me} C3`, 'guard D2'], ['ogre D3'], { change });

test('Hand of Harm: Necrotic damage for a Focus Point, once in a turn', () => {
  const me = monk(5);
  const state = start(me);
  const { dex, wis } = viewOf(state, me).modifiers;
  const first = take(state, FIST, { dice: [[20, 18], [8, 4], [8, 7]], answers: { 'Hand of Harm': 'use' } });
  assert.equal(lost(state, first, 'ogre'), 4 + dex + 7 + wis);
  assert.ok(/necrotic/.test(JSON.stringify(only(first.events, 'damage'))));
  assert.equal(points(first.state, me), points(state, me) - 1);
  assert.equal(has(first.state, 'ogre', 'poisoned'), false, 'not before level 6');
  assert.equal(take(first.state, FIST, { dice: [[20, 18]] }).asked.length, 0);
  assert.equal(take(state, FIST, { dice: [[20, 1]] }).asked.length, 0, 'not on a miss');
});

test('Hand of Healing: a Magic action and a Focus Point', () => {
  const me = monk(5);
  assert.equal(ids(start(me)).some((id) => id.includes('hand-of-healing')), false, 'nobody is hurt');
  const state = start(me, (copy, find) => { find('guard').hp = 100; });
  const done = take(state, 'feature:monk:hand-of-healing:guard', { dice: [[8, 6]] });
  assert.equal(hp(done.state, 'guard'), 106 + viewOf(state, me).modifiers.wis);
  assert.equal(points(done.state, me), points(state, me) - 1);
  assert.equal(get(done.state, me).used.action, true);
});

test('Hand of Healing takes the place of one strike of a Flurry of Blows, for free', () => {
  const me = monk(5);
  const state = start(me, (copy, find) => { find('guard').hp = 100; });
  assert.equal(ids(state).some((id) => id.includes('in-flurry')), false);
  const flurry = take(state, 'feature:monk:flurry-of-blows').state;
  const done = take(flurry, 'feature:monk:hand-of-healing-in-flurry:guard', { dice: [[8, 6]] });
  assert.ok(hp(done.state, 'guard') > 100);
  assert.equal(points(done.state, me), points(flurry, me));
  assert.equal(get(done.state, me).granted_attacks.count, 1);
  assert.equal(ids(done.state).some((id) => id.includes('in-flurry')), false, 'one of them');
});

test("Physician's Touch: Hand of Harm poisons, and Hand of Healing ends a condition", () => {
  const me = monk(6);
  const state = start(me);
  const harmed = take(state, FIST, { dice: [[20, 18]], answers: { 'Hand of Harm': 'use' } }).state;
  assert.equal(has(harmed, 'ogre', 'poisoned'), true);
  const next = take(take(take(harmed, 'end-turn').state, 'end-turn').state, 'end-turn').state;
  assert.equal(has(next, 'ogre', 'poisoned'), true);
  assert.equal(has(take(next, 'end-turn').state, 'ogre', 'poisoned'), false, 'until the end of its next turn');
  const ill = start(me, (copy, find) => { find('guard').conditions.push('blinded'); });
  assert.equal(has(take(ill, 'feature:monk:hand-of-healing:guard', { answers: { "Physician's Touch": 'blinded' } }).state, 'guard', 'blinded'), false);
});

test('Flurry of Healing and Harm: every strike can heal, and Hand of Harm is free, a few times a day', () => {
  const me = monk(11);
  const state = start(me, (copy, find) => { find('guard').hp = 100; });
  const flurry = take(state, 'feature:monk:flurry-of-blows').state;
  const many = 'flurry-of-healing-and-harm';
  const heal = (from) => take(from, 'feature:monk:hand-of-healing-in-flurry:guard').state;
  const one = heal(flurry);
  assert.equal(left(one, me, many), left(state, me, many));
  const two = heal(one);
  assert.equal(left(two, me, many), left(state, me, many) - 1);
  assert.equal(get(two, me).granted_attacks?.count ?? 0, get(flurry, me).granted_attacks.count - 2);
  const harm = take(flurry, 'attack:Unarmed Strike:granted:ogre', { dice: [[20, 18]], answers: { 'Hand of Harm': 'use' } }).state;
  assert.equal(points(harm, me), points(flurry, me));
  assert.equal(left(harm, me, many), left(state, me, many) - 1);
});
