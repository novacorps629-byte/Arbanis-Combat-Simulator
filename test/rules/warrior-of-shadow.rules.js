// The Warrior of Shadow (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { context, legalOptions } from '../../src/rules/fight.js';
import { content } from './arena.js';
import { duel, get, has, left, lost, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const field = content.maps.get('open-field-20x12');
content.maps.set('shadow-night', { ...field, id: 'shadow-night', light: 'dark' });
const monk = (level) => hero('monk', level, { wanted: ['warrior-of-shadow'], name: `shadow-${level}` });
const night = (level, foes = ['ogre J3'], more = {}) => duel([`${monk(level)} C3`], foes, { map: 'shadow-night', ...more });
const day = (level, foes = ['ogre J3']) => duel([`${monk(level)} C3`], foes);
const ids = (state) => legalOptions(state).map(({ id }) => id);
const points = (state, id) => left(state, id, 'focus-points');
const step = (state) => ids(state).filter((id) => id.includes('shadow-step'));
const end = (state) => take(state, 'end-turn').state;

test('Shadow Arts: Darkness for a Focus Point, seen through and moved', () => {
  const me = monk(3);
  const before = day(3);
  const option = legalOptions(before).find(({ action }) => action.spell === 'darkness');
  const cast = take(before, option, { change: { area: { point: { x: 10, y: 3 } } } }).state;
  assert.equal(points(cast, me), points(before, me) - 1);
  assert.equal(cast.characters[me].state.concentration, 'Darkness');
  const sees = (state, a, b) => engine.canSee(state.encounter, context(state), get(state, a), get(state, b));
  assert.deepEqual([sees(cast, me, 'ogre'), sees(cast, 'ogre', me)], [true, false]);
  assert.equal(ids(cast).some((id) => id.includes('move-darkness')), false, 'only as its turn starts');
  const next = end(end(cast));
  const moved = take(next, 'feature:monk:move-darkness', { change: { to: { x: 14, y: 8 } } }).state;
  assert.deepEqual(moved.encounter.zones[0].point, { x: 14, y: 8 });
  assert.equal(get(moved, me).used.bonus_action, false);
  assert.equal(sheet(before, me).darkvision, 60);
});

test('Shadow Step: from shadow to shadow, with Advantage on the next melee attack', () => {
  const me = monk(6);
  assert.deepEqual([step(day(6)).length, step(night(6)).length, step(night(5)).length], [0, 1, 0]);
  const gone = take(night(6), 'feature:monk:shadow-step').state;
  assert.equal(engine.feetApart(context(gone), get(gone, me), get(gone, 'ogre')), 5);
  assert.equal(get(gone, me).used.bonus_action, true);
  const hit = take(gone, 'attack:Unarmed Strike:ogre', { dice: [[20, 2], [20, 18]] });
  assert.ok(lost(gone, hit, 'ogre') > 0);
  assert.equal(lost(hit.state, take(hit.state, 'attack:Unarmed Strike:ogre', { dice: [[20, 2], [20, 18]] }), 'ogre'), 0, 'only the first');
});

test('Improved Shadow Step: in any light for a Focus Point, with an Unarmed Strike', () => {
  const me = monk(11);
  const light = day(11);
  assert.equal(step(light).length, 1);
  const paid = take(light, 'feature:monk:shadow-step').state;
  assert.equal(points(paid, me), points(light, me) - 1);
  assert.ok(ids(paid).includes('attack:Unarmed Strike:granted:ogre'));
  // In the shade the point is a choice, and the strike comes only with it.
  const dark = night(11);
  const [free, bought] = legalOptions(dark).filter(({ id }) => id.includes('shadow-step'));
  const strikes = (state) => ids(state).includes('attack:Unarmed Strike:granted:ogre');
  const saved = take(dark, free).state;
  assert.deepEqual([points(saved, me), strikes(saved)], [points(dark, me), false]);
  const spent = take(dark, bought).state;
  assert.deepEqual([points(spent, me), strikes(spent)], [points(dark, me) - 1, true]);
});

test('Cloak of Shadows: Invisible, through others, and a free Flurry of Blows, out of Bright Light', () => {
  const me = monk(17);
  assert.equal(ids(day(17)).some((id) => id.includes('cloak-of-shadows')), false);
  const before = night(17, ['ogre D3']);
  assert.equal(ids(before).some((id) => id.includes('shadow-flurry')), false);
  const state = take(before, 'feature:monk:cloak-of-shadows').state;
  assert.equal(points(state, me), points(before, me) - 3);
  assert.equal(has(state, me, 'invisible'), true);
  const flurry = take(state, 'feature:monk:shadow-flurry').state;
  assert.equal(points(flurry, me), points(state, me));
  assert.equal(get(flurry, me).granted_attacks.count, 3);
  assert.equal(has(take(flurry, 'attack:Unarmed Strike:granted:ogre').state, me, 'invisible'), true, 'it goes on after an attack');
  assert.equal(has(end(state), me, 'invisible'), true);
});

test('Cloak of Shadows: it can pass through the spaces of others, and not stop there', () => {
  const me = monk(17);
  const start = duel([`${me} A1`], ['guard B1', 'bandit A2', 'bandit-captain B2'], { map: 'shadow-night' });
  const moves = (state) => ids(state).filter((id) => /^move:[A-Z]\d/.test(id));
  assert.deepEqual(moves(start), []);
  const out = moves(take(start, 'feature:monk:cloak-of-shadows').state);
  assert.ok(out.includes('move:C3'), out.join());
  for (const taken of ['B1', 'A2', 'B2']) assert.equal(out.includes(`move:${taken}`), false, taken);
});

test('Cloak of Shadows ends as a turn ends in Bright Light', () => {
  const me = monk(17);
  const state = take(night(17), 'feature:monk:cloak-of-shadows').state;
  state.map.id = 'open-field-20x12';
  const copy = duel([`${me} C3`], ['ogre J3'], { change: (made) => {
    made.characters[me] = structuredClone(state.characters[me]);
    made.encounter.effects = structuredClone(state.encounter.effects);
  } });
  assert.equal(has(copy, me, 'invisible'), true);
  assert.equal(has(end(copy), me, 'invisible'), false);
});
