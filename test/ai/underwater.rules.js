// The tactics in deep water (D231): most weapons and Fire do less there, and everyone can see it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { squareName } from '../../src/core/grid.js';
import { observe } from '../../src/rules/fight.js';
import { from } from '../rules/dummies.js';
import { scene, turn } from './tactics.js';

const { bandit } = from.catalog.monsters;
from.catalog.monsters.swordsman = { ...bandit, id: 'swordsman', name: 'Swordsman', actions: bandit.actions.filter(({ name }) => name === 'Scimitar') };
const wade = (left, right, changes = {}) => scene(left, right, { profiles: [{ aggression: 1 }, {}], from, map: 'lake', changes });

test('whoever swings a sword leaves the water first, when the enemy can be reached from the shore', () => {
  for (const tactics of ['fast', 'full']) {
    const { state, ids } = turn(wade(['swordsman N6'], ['weak Q6']), tactics);
    assert.ok(ids.some((id) => id.startsWith('attack:Scimitar')), `${tactics}: ${ids}`);
    const at = squareName(state.encounter.combatants.find(({ id }) => id === 'swordsman').position);
    assert.ok(at[0] > 'O', `${tactics}: it attacked from ${at}`);
  }
});

test('nobody plans a shot that the water stops', () => {
  for (const tactics of ['fast', 'full']) {
    const { events } = turn(wade(['bandit A6'], ['weak T6']), tactics);
    for (const { type, mode } of events) assert.ok(type !== 'attack' || mode === 'disadvantage', tactics);
  }
});

test('a side sees that Fire does less to an enemy in deep water, and not once it is out', () => {
  const shrugs = (at, changes) => observe(wade(['bandit A6'], [`weak ${at}`], changes).state, 'left').creatures.find(({ id }) => id === 'weak').shrugs;
  assert.deepEqual(shrugs('F6'), ['fire']);
  assert.deepEqual(shrugs('R6'), []);
  assert.deepEqual(shrugs('F6', { 'water.swimmers': 'surface' }), []);
});
