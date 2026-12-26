// The Path of the World Tree (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { context, legalOptions, viewOf } from '../../src/rules/fight.js';
import { duel, get, has, left, take } from './duel.js';
import { hero } from './heroes.js';

const tree = (level) => hero('barbarian', level, { wanted: ['path-of-the-world-tree', 'greataxe', 'handaxe'], name: `tree-${level}` });
const RAGE = 'feature:barbarian:rage';
const temp = (state, id) => viewOf(state, id).temp_hp;
const end = (state, how) => take(state, 'end-turn', how).state;

test('Vitality of the Tree: Temporary Hit Points for itself, then for a friend until the Rage ends', () => {
  const me = tree(5);
  const before = duel([`${me} C3`, 'guard D2'], ['ogre D3']);
  assert.equal(temp(before, me), 0);
  const state = take(before, RAGE).state;
  assert.equal(temp(state, me), 5);
  const struck = take(state, 'attack:Greataxe:ogre', { dice: [[20, 2]] }).state;
  assert.equal(temp(end(end(end(struck))), 'guard'), 0, 'only when it wants to');
  const last = end(end(struck));
  const helped = take(last, 'end-turn', { answers: { 'Vitality of the Tree': 'guard' } }).state;
  assert.ok(temp(helped, 'guard') >= 2 && temp(helped, 'guard') <= 12, String(temp(helped, 'guard')));
  // It does nothing in this turn, so its Rage ends, and what it gave with it.
  const over = end(helped);
  assert.deepEqual(over.characters[me].state.active, []);
  assert.deepEqual([temp(over, me), temp(over, 'guard')], [5, 0], 'its own stay');
});

test('Branches of the Tree: an enemy that starts its turn near is pulled beside it, and stands still', () => {
  const me = tree(6);
  const go = (at, d20, rage = true) => {
    const start = duel([`${me} C3`], [`ogre ${at}`]);
    const state = rage ? take(start, RAGE).state : start;
    return take(state, 'end-turn', { dice: [[20, d20]], answers: { 'Branches of the Tree': 'hold' } });
  };
  const pulled = go('G3', 1).state;
  const feet = (state) => engine.feetApart(context(state), get(state, me), get(state, 'ogre'));
  assert.equal(feet(pulled), 5);
  assert.equal(engine.moverOf(pulled.encounter, context(pulled), get(pulled, 'ogre'), { extra: 0 }).budgets.walk, 0);
  assert.equal(get(pulled, me).used.reaction, true);
  const held = go('G3', 20).state;
  assert.deepEqual(get(held, 'ogre').position, { x: 6, y: 2 });
  assert.equal(get(held, me).used.reaction, true);
  for (const [at, rage] of [['K3', true], ['G3', false]]) assert.equal(go(at, 1, rage).asked.length, 0, `${at}, ${rage}`);
});

test('Battering Roots: 10 feet more reach on its turn, and Push or Topple besides Cleave', () => {
  const me = tree(10);
  const before = duel([`${me} C3`], ['ogre F3']);
  const ids = (state) => legalOptions(state).map(({ id }) => id);
  assert.ok(ids(before).includes('attack:Greataxe:ogre'));
  assert.equal(ids(before).includes('attack:Handaxe:ogre'), false, 'neither Heavy nor Versatile');
  assert.equal(ids(duel([`${tree(9)} C3`], ['ogre F3'])).includes('attack:Greataxe:ogre'), false, 'not at level 9');
  const pushed = take(before, 'attack:Greataxe:ogre', { dice: [[20, 18]], answers: { 'Battering Roots': 'push' } }).state;
  assert.equal(get(pushed, 'ogre').position.x, 7);
  const near = duel([`${me} C3`], ['ogre D3']);
  const down = take(near, 'attack:Greataxe:ogre', { dice: [[20, 18], [12, null], [20, 1]], answers: { 'Battering Roots': 'topple' } }).state;
  assert.equal(has(down, 'ogre', 'prone'), true);
});

test('Travel Along the Tree: 60 feet as a Bonus Action, and 150 feet with friends once in a Rage', () => {
  const me = tree(14);
  const before = duel([`${me} C3`, 'guard D2'], ['ogre R10']);
  const ids = (state) => legalOptions(state).map(({ id }) => id).filter((id) => id.includes(':travel'));
  assert.deepEqual(ids(before), [], 'not without a Rage');
  const state = take(before, RAGE).state;
  assert.equal(ids(state).filter((id) => id.includes('as-rage-starts')).length, 2);
  const alone = take(state, 'feature:barbarian:travel-as-rage-starts', { change: { to: { x: 10, y: 6 } } }).state;
  assert.deepEqual(get(alone, me).position, { x: 10, y: 6 });
  assert.equal(left(alone, me, 'travel-along-the-tree'), 1);
  assert.deepEqual(ids(alone), [], 'once, and the Rage took the Bonus Action');
  const far = legalOptions(state).find(({ label }) => label.includes('150 feet'));
  const both = take(state, far).state;
  assert.equal(left(both, me, 'travel-along-the-tree'), 0);
  const feet = (a, b) => engine.feetApart(context(both), get(both, a), get(both, b));
  assert.equal(feet(me, 'ogre'), 5);
  assert.ok(feet(me, 'guard') <= 10);
  const later = end(end(end(both)));
  assert.equal(ids(later).length, 1, 'only 60 feet are left');
  assert.equal(get(take(later, 'feature:barbarian:travel-along-the-tree').state, me).used.bonus_action, true);
});
