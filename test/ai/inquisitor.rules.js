// The tactics of the Inquisitor, Allen's own Wizard subclass.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { caster } from '../rules/casters.js';
import { content, withDice } from '../rules/arena.js';
import { decide } from '../../src/ai/decide.js';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { duel, get } from '../rules/duel.js';

const inq = (level) => hero('wizard', level, {
  wanted: ['inquisitor', 'fire-bolt', 'ray-of-frost', 'burning-hands', 'hold-person', 'web'], background: 'sage', bonus: { int: 2, con: 1 },
  scores: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 }, name: `ai-inq-${level}`,
});
content.characters.set('ai-foe', caster('Foe', 'wizard', 9, ['fire-bolt', 'fireball', 'misty-step']));

const FAILED = [[20, 1]];
/** What the tactics answer to each question about one feature after this option, by feature. */
const answers = (before, wanted, { dice = FAILED, change = {} } = {}) => {
  const option = legalOptions(before).find(({ id }) => id.startsWith(wanted));
  assert.ok(option, wanted);
  let { state } = applyOption(withDice(before, ...dice), { ...option, action: { ...option.action, ...change } });
  const said = {};
  for (let i = 0; i < 20 && ['choice', 'reaction'].includes(legalOptions(state)[0]?.kind); i++) {
    const { feature } = state.encounter.pending?.about ?? {};
    const way = decide(state, new Map(content.profiles));
    said[feature] ??= way.id;
    ({ state } = applyOption(state, way));
  }
  return { said, state };
};

test('it holds an enemy that failed its save, but not one that is held already', () => {
  const me = inq(5);
  // Whoever is Paralyzed can do nothing already.
  assert.equal(answers(duel([`${me} C3`, 'fighter C5'], ['bandit-captain G3']), 'spell:hold-person:bandit-captain').said['Arcane Restraint'], 'decline');
  const cone = { change: { area: { toward: { x: 7, y: 2 } } }, dice: [[20, 1], [20, 1]] };
  const both = (change) => answers(duel([`${me} C3`, 'fighter C5'], ['bandit E3', 'ogre E4'], { change }), 'spell:burning-hands', cone).said['Arcane Restraint'];
  assert.equal(both(), 'use:ogre', 'the stronger one');
  assert.notEqual(both((_, find) => { find('ogre').conditions.push('restrained'); }), 'use:ogre');
});

test('Arcane Interference: Broken Focus for whoever strikes, Weakened Casting for whoever casts', () => {
  const me = inq(10);
  const said = (foe, spells) => answers(duel([`${me} C3`], [`${foe} G3`], { change: (copy) => {
    if (spells) copy.learnt.left = { [foe]: { ...copy.learnt.left[foe], spells: true } };
  } }), `spell:hold-person:${foe}`).said['Arcane Interference'];
  assert.equal(said('bandit-captain'), 'use:broken:bandit-captain');
  assert.equal(said('ai-foe', true), 'use:weakened:ai-foe');
});

test('it takes its enemies alive, and gets its Counterspell slot back', () => {
  const me = inq(6);
  const weak = duel([`${me} C3`], ['bandit G3', 'guard G5'], { change: (_, find) => { find('bandit').hp = 1; } });
  const done = answers(weak, 'spell:fire-bolt:bandit', { dice: [[20, 19]] });
  assert.equal(done.said['Nonlethal Spellcasting'], 'use:yes');
  assert.equal(get(done.state, 'bandit').captured, true);
  const ball = duel([`${me} C3`], ['ai-foe L3'], { turn: 'ai-foe' });
  const { said } = answers(ball, 'spell:fireball', { dice: [[20, 20]], change: { area: { point: { x: 3, y: 3 } } } });
  assert.equal(said.Counterspell, 'use');
  assert.equal(said['Investigative Counterspell'], 'use:yes');
});
