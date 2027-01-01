// The tactics of Witch 2.0 (Allen's draft of 31 December 2026), and whole fights with each of her traditions.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../../src/ai/decide.js';
import { onTurnOf } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { changed } from '../rules/arena.js';
import { playOut, scene } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const witch = (tradition, level, ...wanted) => hero('witch-2', level, { wanted: [tradition, ...wanted], name: `ai-two-${[tradition, level, ...wanted].join('-')}` });
const petOf = (state) => state.encounter.combatants.find(({ summon }) => summon?.source === 'witch-2:familiar-bond');
const carrying = (items) => (copy, who) => {
  const { inventory } = copy.characters[who].state;
  items.forEach((item, n) => inventory.push({ ...inventory[0], id: `brew-${n}`, item, variant: null, base: null, qty: 1, equipped: false }));
};

test('with no Curse Points left, she spends her Bonus Action on sending her familiar', () => {
  const me = witch('seer-2', 5, 'evil-eye');
  const made = scene([`${me} C5`], ['ogre H5'], { profiles: [steady, steady] });
  const { id } = petOf(made.state);
  const state = onTurnOf(made.state, me, (copy, get) => {
    copy.characters[me].state.uses_spent['witch-2:curse-points'] = 4;
    get(id).position = { x: 6, y: 3 };
    Object.assign(get(me).used, { action: true });
  }, made.from);
  const { action } = decide(state, made.profiles, 'fast');
  assert.deepEqual([action.feature, action.commands], ['witch-2:command-familiar', id]);
});

test('all her traditions fight to the end at every tier, with every die explained, and use what is theirs', () => {
  const used = new Set();
  for (const [tradition, brews] of [['seer-2', []], ['cauldron-witch-2', ['smoke-pot', 'vigor-broth', 'healing-draught']], ['malefic-witch-2', []]]) {
    for (const [level, foes] of [[3, ['ogre H5']], [5, ['ogre H5', 'bandit H7']], [11, ['ettin H5', 'ogre H8']], [17, ['fire-giant I5']]]) {
      const me = witch(tradition, level);
      const made = scene([`${me} C5`, 'fighter D5'], foes, { profiles: [steady, steady], seed: level });
      made.state = changed(made.state, (copy) => carrying(brews)(copy, me), made.from);
      const { events, state } = playOut(made, undefined, 'fast');
      assert.ok(state.over, `${tradition} ${level}`);
      assert.deepEqual(events.filter(({ type }) => type === 'unexplained-dice'), [], `${tradition} ${level}`);
      const text = JSON.stringify(events);
      for (const word of ['Ill-Wishing', 'Boil Over', 'Malign Bite', 'uses:witch-2:curse-points', 'Claw']) if (text.includes(word)) used.add(word);
    }
  }
  assert.deepEqual([...used].sort(), ['Boil Over', 'Claw', 'Ill-Wishing', 'Malign Bite', 'uses:witch-2:curse-points'].sort());
});
