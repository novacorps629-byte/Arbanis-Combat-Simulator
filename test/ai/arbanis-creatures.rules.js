// The computer uses what the creatures of Arbanis can do when it helps, and leaves it when it doesn't
// (Build Plan, P38). The abilities themselves are tested in test/rules/arbanis-creatures.rules.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../../src/ai/decide.js';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { changed, withDiceIn } from '../rules/arena.js';
import { attackWith, from as people, hold } from '../rules/dummies.js';
import { scene, turn } from './tactics.js';

const set = (left, right, change, map) => {
  const made = scene(left, right, { profiles: [{}, {}], map, from: people });
  return change ? { ...made, state: changed(made.state, change, people) } : made;
};
const used = (made, tactics) => turn(made, tactics).done.map(({ action }) => action.ability ?? action.type);
const each = (title, run) => { for (const tactics of ['fast', 'full']) test(`${title} (${tactics})`, () => run(tactics)); };

each('a knight uses its Battle Surge beside an enemy, and not out of reach of everyone', (tactics) => {
  assert.ok(used(set(['ravenguard-knight C3'], ['ogre D3']), tactics).includes('Battle Surge (1/Day)'));
  assert.ok(!used(set(['ravenguard-knight A3'], ['ogre S3']), tactics).includes('Battle Surge (1/Day)'));
});

each('a trooper puts Manacles on whoever is held beside it', (tactics) => {
  const held = set(['stara-kru-trooper C3'], ['bandit-captain D3'], (copy) => hold(copy, 'stara-kru-trooper', 'bandit-captain', { label: 'Seize' }));
  assert.ok(used(held, tactics).includes('Manacles'));
});

test('a monk takes a hit for a friend about to fall, and not when it is about to fall itself', () => {
  const answers = (monk) => {
    const { state, profiles } = set(['ogre C3'], ['blood-hawk-monk E6', 'mage E3'], (copy, get) => {
      get('blood-hawk-monk').hp = monk;
      get('mage').hp = 12;
      get('mage').used.reaction = true;
    });
    let now = applyOption(withDiceIn(people, state, [20, 19]), attackWith('ogre', 'Greatclub', 'mage')).state;
    for (let i = 0; i < 5; i++) {
      const [first] = legalOptions(now);
      if (first.label.includes('Into the Wind')) return decide(now, profiles).id !== legalOptions(now).at(-1).id;
      now = applyOption(now, legalOptions(now).at(-1)).state;
    }
    throw new Error('Nobody asked about Into the Wind.');
  };
  assert.equal(answers(58), true);
  assert.equal(answers(4), false);
});

each('a spinwheel comes up out of the ground to fight', (tactics) => {
  const made = set(['spinwheel C3'], ['bandit F3'], (_, get) => { get('spinwheel').altitude = -5; });
  assert.ok(turn(made, tactics).state.encounter.combatants.find(({ id }) => id === 'spinwheel').altitude === 0
    || used(made, tactics).includes('attack'));
});
