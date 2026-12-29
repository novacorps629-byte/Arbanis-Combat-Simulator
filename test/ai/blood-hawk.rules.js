// The tactics of the Warrior of the Blood Hawk, Allen's own Monk subclass.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { content, withDice } from '../rules/arena.js';
import { decide } from '../../src/ai/decide.js';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { duel } from '../rules/duel.js';
import { playOut, scene } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const hawk = (level) => hero('monk', level, { wanted: ['warrior-of-the-blood-hawk'], background: 'soldier', bonus: { dex: 2, con: 1 }, scores: { dex: 15, wis: 14, con: 13, str: 12, int: 10, cha: 8 }, name: `ai-hawk-${level}` });
const friend = hero('fighter', 5, { name: 'ai-friend', wanted: ['defense', 'champion'] });

const choosing = (state) => decide(state, new Map(content.profiles));

test('it takes a hit for a friend who is nearly down, and not when it is nearly down itself', () => {
  const says = (monk, ally) => {
    const before = duel([`${hawk(5)} G5`, `${friend} H5`], ['ogre I5'], { turn: 'ogre', change: (copy) => {
      copy.characters[hawk(5)].state.hp.current = monk;
      copy.characters[friend].state.hp.current = ally;
    } });
    const option = legalOptions(before).find(({ id }) => id === `attack:Greatclub:${friend}`);
    const { state } = applyOption(withDice(before, [20, 18]), option);
    assert.ok(legalOptions(state).some(({ label }) => label.includes('Into the Wind')));
    return choosing(state).id;
  };
  assert.equal(says(38, 9), 'use:yes');
  assert.equal(says(3, 44), 'decline');
});

test('it steps on the wind to come down on somebody it could not walk to, and strikes', () => {
  const state0 = duel([`${hawk(6)} A5`], ['ogre M5'], { map: 'open-field-20x12' });
  let state = state0;
  const ids = [];
  for (let i = 0; i < 20; i++) {
    const option = choosing(state);
    if (option.id === 'end-turn') break;
    ids.push(option.id);
    ({ state } = applyOption(state, option));
  }
  const step = ids.findIndex((id) => id.includes('step-of-the-wind'));
  const run = ids.findIndex((id) => id.startsWith('move:straight'));
  const strike = ids.findIndex((id) => id.includes('Unarmed Strike'));
  assert.ok(step >= 0 && run > step && strike > run, ids.join());
  assert.equal(ids.filter((id) => id.startsWith('attack:')).length, 3, ids.join());
});

test('with somebody in reach it keeps to a Flurry of Blows, with a Talon Strike', () => {
  const ids = [];
  for (const seed of [1, 2, 3]) {
    playOut(scene([`${hawk(6)} C5`], ['ogre F5'], { profiles: [steady, steady], seed }), (_, { who, id }) => { if (who === hawk(6)) ids.push(id); });
  }
  assert.ok(ids.some((id) => id.includes('flurry-of-blows')), ids.join());
  assert.ok(!ids.some((id) => id.includes('step-of-the-wind')), ids.join());
});
