// The tactics of the third group of subclasses outside the SRD (P53): the Eldritch Knight, Arcane
// Trickster, Light, Glamour, and the Circles of the Moon, the Sea and the Stars.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestForms } from '../../src/rules/shapes.js';
import { content, onTurnOf } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { playOut, scene, turn } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const knight = (level) => hero('fighter', level, { wanted: ['eldritch-knight', 'longsword', 'defense', 'fire-bolt', 'burning-hands', 'shield', 'magic-missile'], name: `ai-knight-${level}` });
const trickster = (level) => hero('rogue', level, { wanted: ['arcane-trickster', 'shortsword', 'fire-bolt', 'magic-missile', 'shield'], name: `ai-trickster-${level}` });
const light = (level) => hero('cleric', level, { wanted: ['light-domain', 'sacred-flame', 'cure-wounds'], name: `ai-light-${level}` });
const glamour = (level) => hero('bard', level, { wanted: ['college-of-glamour', 'vicious-mockery', 'healing-word'], name: `ai-glamour-${level}` });
const sea = (level) => hero('druid', level, { wanted: ['circle-of-the-sea', 'healing-word'], name: `ai-sea-${level}` });
const stars = (level) => hero('druid', level, { wanted: ['circle-of-the-stars', 'healing-word'], name: `ai-stars-${level}` });
const moon = (level) => {
  const name = hero('druid', level, { wanted: ['circle-of-the-moon', 'healing-word'], name: `ai-moon-${level}` });
  content.characters.set(name, { ...content.characters.get(name), forms: bestForms(content.catalog, level, true) });
  return name;
};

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

test('a Druid of the Stars shoots with its Bonus Action', () => {
  both(position(stars(6), ['C5'], ['ogre I5', 'ogre I8']), (done, tactics) => {
    assert.ok(uses(done, 'starry-archer') && done.ids.some((id) => id.includes('Luminous Arrow')), `${tactics}: ${done.ids}`);
  });
});

test('a Druid of the Sea raises the sea beside an enemy, and not far from everyone', () => {
  both(position(sea(6), ['C5'], ['ogre D5']), (done, tactics) => assert.ok(uses(done, 'wrath-of-the-sea'), `${tactics}: ${done.ids}`));
  both(position(sea(6), ['A1'], ['ogre R10']), (done, tactics) => assert.ok(!uses(done, 'wrath-of-the-sea'), `${tactics}: ${done.ids}`));
});

test('a Druid of the Moon takes a form to fight in', () => {
  both(position(moon(6), ['C5'], ['ogre E5', 'ogre E7']), (done, tactics) => assert.ok(done.ids.some((id) => id.startsWith('shape:')), `${tactics}: ${done.ids}`));
});

test('a Cleric of the Light burns a crowd of enemies', () => {
  both(position(light(5), ['C5'], ['bandit E4', 'bandit E5', 'bandit E6', 'bandit F4', 'bandit F6']), (done, tactics) => {
    assert.ok(uses(done, 'radiance-of-the-dawn') || done.ids.some((id) => id.startsWith('spell:fireball')), `${tactics}: ${done.ids}`);
  });
});

/** Every die told in the log, and a fight that ends. */
const foes = {
  5: ['ogre I5', 'bandit J7'],
  11: ['ogre I5', 'bandit-captain J7', 'ogre I9'],
  20: ['stone-giant I5', 'stone-giant I9', 'mage L2'],
};
for (const [name, make] of Object.entries({ 'Eldritch Knight': knight, 'Arcane Trickster': trickster, 'Cleric of the Light': light, 'Bard of Glamour': glamour, 'Druid of the Moon': moon, 'Druid of the Sea': sea, 'Druid of the Stars': stars })) {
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
    const made = scene([`${knight(15)} C4`, `${trickster(17)} A6`, `${moon(14)} C6`, `${light(14)} B5`, `${glamour(14)} A4`, `${sea(14)} B7`, `${stars(14)} A8`], ['stone-giant I5', 'ogre I8', 'mage L3', 'stone-giant L5'], { profiles: [steady, {}], seed: 3 });
    assert.ok(playOut(made, undefined, tactics).state.over.winner);
  }
});
