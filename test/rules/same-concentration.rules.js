// "You lose Concentration on an effect the moment you start casting a spell that requires
// Concentration" (SRD 5.2.1 page 179): also when it is the same spell again.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, viewOf } from '../../src/rules/fight.js';
import { fight, onTurnOf, withDice } from './arena.js';

const veterans = ['warrior-veteran-1', 'warrior-veteran-2'];
const heldOnes = (state) => veterans.filter((id) => viewOf(state, id).conditions.includes('paralyzed'));

/** Karzith holds the first Veteran, and casts Hold Person again with this roll of the save. */
function again(target, d20) {
  const option = (state, id) => legalOptions(state).find((o) => o.id === `spell:hold-person:${id}`);
  const start = onTurnOf(fight(['karzith C5'], ['warrior-veteran E5', 'warrior-veteran E6']), 'karzith');
  const { state } = applyOption(withDice(start, [20, 1]), option(start, veterans[0]));
  assert.deepEqual(heldOnes(state), [veterans[0]]);
  const next = onTurnOf(state, 'karzith', (_, get) => {
    get('karzith').used = { action: false, bonus_action: false, reaction: false };
    get('karzith').cast_this_turn = { slot: false, quickened: false, leveled: false };
  });
  return applyOption(withDice(next, [20, d20]), option(next, target)).state;
}

test('a second Hold Person frees whoever the first one held', () => {
  const state = again(veterans[1], 1);
  assert.deepEqual(heldOnes(state), [veterans[1]]);
  assert.equal(state.characters.karzith.state.concentration, 'Hold Person');
});

test('the first one is free also when the second one fails, and nothing is left to concentrate on', () => {
  const state = again(veterans[1], 20);
  assert.deepEqual(heldOnes(state), []);
  assert.equal(state.characters.karzith.state.concentration, null);
});

test('cast on the same creature again, it starts anew', () => {
  assert.deepEqual(heldOnes(again(veterans[0], 1)), [veterans[0]]);
  assert.deepEqual(heldOnes(again(veterans[0], 20)), []);
});
