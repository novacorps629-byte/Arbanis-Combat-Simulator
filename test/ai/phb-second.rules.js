// The tactics of the second group of subclasses outside the SRD (P53): the Wild Heart, World Tree,
// Dance, Elements, Mercy, Shadow, Glory and Ancients.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onTurnOf } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { playOut, scene, turn } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const heart = (level) => hero('barbarian', level, { wanted: ['path-of-the-wild-heart', 'greataxe'], name: `ai-heart-${level}` });
const tree = (level) => hero('barbarian', level, { wanted: ['path-of-the-world-tree', 'greataxe'], name: `ai-tree-${level}` });
const dancer = (level) => hero('bard', level, { wanted: ['college-of-dance', 'vicious-mockery', 'healing-word'], name: `ai-dancer-${level}` });
const elements = (level) => hero('monk', level, { wanted: ['warrior-of-the-elements'], name: `ai-elements-${level}` });
const mercy = (level) => hero('monk', level, { wanted: ['warrior-of-mercy'], name: `ai-mercy-${level}` });
const shadow = (level) => hero('monk', level, { wanted: ['warrior-of-shadow'], name: `ai-shadow-${level}` });
const glory = (level) => hero('paladin', level, { wanted: ['oath-of-glory', 'longsword', 'defense'], name: `ai-glory-${level}` });
const ancient = (level) => hero('paladin', level, { wanted: ['oath-of-the-ancients', 'longsword', 'defense'], name: `ai-ancient-${level}` });

const position = (who, [me, ...friends], foes, change = () => {}) => {
  const made = scene([`${who} ${me}`, ...friends], foes, { profiles: [steady, {}] });
  made.state = onTurnOf(made.state, who, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    change(copy, copy.characters[who].state, get);
  }, made.from);
  return made;
};
const both = (made, look) => { for (const tactics of ['fast', 'full']) look(turn(made, tactics), tactics); };
const uses = ({ ids }, name) => ids.some((id) => id.startsWith('feature:') && id.includes(`:${name}`));

test('a Warrior of the Elements attunes before it strikes', () => {
  both(position(elements(5), ['C5'], ['stone-giant D5']), (done, tactics) => {
    const attunes = done.ids.findIndex((id) => id.includes('elemental-attunement'));
    const blow = done.done.findIndex(({ kind }) => kind === 'attack');
    assert.ok(attunes >= 0 && attunes < blow, `${tactics}: ${done.ids}`);
  });
});

test('a Warrior of Mercy heals a friend who is badly hurt, and nobody who is well', () => {
  for (const [hp, wants] of [[12, true], [null, false]]) {
    const friend = hero('fighter', 5, { name: 'ai-friend-5' });
    const made = position(mercy(5), ['C5', `${friend} C6`], ['ogre D5'], (copy) => { copy.characters[friend].state.hp.current = hp ?? copy.characters[friend].state.hp.current; });
    both(made, (done, tactics) => assert.equal(uses(done, 'hand-of-healing'), wants, `${hp}, ${tactics}: ${done.ids}`));
  }
});

test('a champion of the Ancients or of Glory takes its last form against strong enemies', () => {
  for (const [who, name] of [[ancient(20), 'elder-champion'], [glory(20), 'living-legend']]) {
    both(position(who, ['C5'], ['stone-giant D5', 'stone-giant H8']), (done, tactics) => assert.ok(uses(done, name), `${tactics}: ${done.ids}`));
  }
});

/** Every die told in the log, and a fight that ends. */
const foes = {
  5: ['ogre I5', 'bandit J7'],
  11: ['ogre I5', 'bandit-captain J7', 'ogre I9'],
  20: ['stone-giant I5', 'stone-giant I9', 'mage L2'],
};
for (const [name, make] of Object.entries({ 'Wild Heart': heart, 'World Tree': tree, Dancer: dancer, 'Warrior of the Elements': elements, 'Warrior of Mercy': mercy, 'Warrior of Shadow': shadow, 'Paladin of Glory': glory, 'Paladin of the Ancients': ancient })) {
  for (const level of [5, 11, 20]) {
    test(`a level ${level} ${name} finishes test fights`, () => {
      for (const seed of [1, 2]) {
        const { state, events } = playOut(scene([`${make(level)} C5`, 'guard C7'], foes[level], { profiles: [steady, {}], seed }));
        assert.ok(state.over.winner, `seed ${seed}`);
        assert.deepEqual(events.filter(({ type }) => type === 'unexplained-dice'), []);
      }
    });
  }
}

test('the group fights side by side, with both kinds of tactics', () => {
  for (const tactics of ['fast', 'full']) {
    const made = scene([`${heart(14)} C4`, `${tree(14)} A6`, `${glory(15)} C6`, `${elements(17)} C5`, `${dancer(14)} B5`], ['stone-giant I5', 'ogre I8', 'mage L3', 'stone-giant L5'], { profiles: [steady, {}], seed: 3 });
    assert.ok(playOut(made, undefined, tactics).state.over.winner);
  }
});
