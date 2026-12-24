// P07: the tactics with the real party: what their own features add to a turn.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { onTurnOf, strike, withDice } from '../rules/arena.js';
import { playOut, scene, turn } from './tactics.js';

const party = ['karzith C4', 'thalion B5', 'halvard D5'];

test('D30: Karzith makes the War Priest attack when an enemy is in reach', () => {
  const one = scene(['karzith C3', 'halvard C4'], ['bandit-captain D3'], { profiles: ['careful-karzith'] });
  // Shield of Faith is up already, so the Bonus Action is free.
  const guarded = applyOption(one.state, legalOptions(one.state).find(({ id }) => id === 'spell:shield-of-faith:halvard')).state;
  const state = onTurnOf(guarded, 'karzith', (_, get) => { get('karzith').used = { action: false, bonus_action: false, reaction: false }; });
  const { ids } = turn({ ...one, state });
  const priest = ids.indexOf('feature:cleric:war-priest');
  assert.ok(priest >= 0, ids.join(', '));
  assert.ok(ids[priest + 1].includes(':granted:'), ids.join(', '));
});

test("Thalion uses a free Hunter's Mark before a spell slot", () => {
  const { ids } = turn(scene(['thalion C3'], ['ogre L3'], { profiles: ['careful-thalion'] }));
  assert.ok(ids.includes('feature:ranger:hunters-mark:ogre'), ids.join(', '));
  assert.ok(!ids.some((id) => id.startsWith('spell:hunters-mark')));
});

test('Karzith aims his Breath Weapon, and sends his Spiritual Weapon out with an attack', () => {
  const like = (id, changes = {}) => ({ rules: [{ if: 'always', do: id, strength: 'always', on: true }], ...changes });
  const breath = turn(scene(['karzith C3'], ['zombie E3', 'zombie E4', 'zombie E2'], { profiles: [like('breath-cone')] }));
  const cone = breath.done.find(({ id }) => id.includes('breath-cone'));
  assert.ok(cone?.action.area.toward, breath.ids.join(', '));
  assert.ok(breath.events.filter(({ type }) => type === 'save').length >= 2);
  const force = turn(scene(['karzith C3'], ['ogre H3'], { profiles: [like('spiritual-weapon')] }));
  assert.ok(force.ids.includes('spell:spiritual-weapon:ogre'), force.ids.join(', '));
  assert.ok(force.events.some(({ type, with: name }) => type === 'attack' && name === 'Spiritual Weapon'));
});

test('after a Critical Hit Halvard only moves to somewhere better', () => {
  const one = scene(['halvard F5'], ['ogre G5'], { profiles: ['careful-halvard'] });
  const start = onTurnOf(one.state, 'halvard', (copy, get) => { get('ogre').hp = 60; });
  const hit = strike(withDice(start, [20, 20]), 'Greatsword', 'ogre').state;
  assert.ok(legalOptions(hit).length > 5);
  // Beside his only enemy he is where he wants to be, or he ends somewhere still within reach.
  const chosen = decide(hit, one.profiles);
  const { state } = applyOption(hit, chosen);
  const { x, y } = state.encounter.combatants.find(({ id }) => id === 'halvard').position;
  assert.ok(chosen.id === 'decline' || (Math.abs(x - 6) <= 2 && Math.abs(y - 4) <= 2), chosen.id);
});

test('the party plays whole fights, and every die is explained', () => {
  for (const seed of [1, 2, 3]) {
    const { state, events } = playOut(scene(party, ['zombie J3', 'goblin-boss K5', 'wolf J6', 'bandit K7'], { profiles: ['careful-party', 'cunning-mastermind'], seed }));
    assert.ok(state.over);
    assert.deepEqual(events.filter(({ type }) => type === 'unexplained-dice'), []);
  }
});
