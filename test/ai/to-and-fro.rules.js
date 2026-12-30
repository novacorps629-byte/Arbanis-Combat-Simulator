// Nobody walks to and fro in its own turn (Antigravity's review of the screens, 29 December 2026: a Monk
// went from N7 to M6 and back three times before it threw its Daggers). It was the tactics that look
// ahead: what they thought of a place changed once the creature stood there.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, createFight } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { makeFight, withCharacters } from '../../src/run/quick.js';
import { content } from '../rules/arena.js';
import { get } from '../rules/duel.js';
import { scene, turn } from './tactics.js';

test('a Monk that has drunk a potion goes somewhere and stays there', () => {
  const said = 'level 7 warrior-of-the-blood-hawk monk, level 7 oath-of-the-fallen-spire paladin, level 7 stillhand rogue, level 7 college-of-the-cant bard vs mage, 4 bandit-captain';
  const { setup } = makeFight(said, content, { map: 'light-woodland-16x12' });
  let state = createFight(setup, withCharacters(content, [setup]), '704');
  const steps = [];
  while (state.encounter.round === 1 && !state.over) {
    const option = decide(state, content.profiles, 'full');
    const next = applyOption(state, option);
    // Each place somebody has been, until it does something else.
    for (const e of next.events) if (e.type === 'move') steps.push({ who: e.who, from: e.from, to: e.to, on: option.kind === 'move' });
    if (option.kind !== 'move') steps.push({ who: null });
    state = next.state;
  }
  const back = steps.filter((step, i) => step.on && steps[i - 1]?.on && steps[i - 1].who === step.who && steps[i - 1].from === step.to);
  assert.ok(steps.some(({ who }) => who === 'monk'));
  assert.deepEqual(back, []);
});

test('where it has just been is forgotten once it does something else', () => {
  const { state } = scene(['ogre C5'], ['guard M5'], { map: 'open-field-20x12' });
  const go = (from, x) => applyOption(from, { who: 'ogre', kind: 'move', action: { type: 'move', id: 'ogre', path: [{ x, y: 4 }] } }).state;
  const one = go(state, 3);
  assert.deepEqual(one.trail, { who: 'ogre', been: [{ to: 'C5', altitude: 0 }] });
  const two = go(one, 4);
  assert.deepEqual(two.trail.been.map(({ to }) => to), ['C5', 'D5']);
  assert.equal(applyOption(two, { who: 'ogre', kind: 'action', action: { type: 'dash', id: 'ogre' } }).state.trail, null);
});

/** Its whole turn while it is Stunned: it can move, but it can't act. */
const stunned = (who, tactics) => {
  const made = scene([`${who} C5`], ['guard G5', 'guard G7'], { map: 'open-field-20x12' });
  get(made.state, who).conditions.push('stunned');
  return turn(made, tactics);
};

for (const tactics of ['fast', 'full']) {
  test(`whoever is Stunned plans no attacks and doesn't fly up (${tactics} tactics)`, () => {
    for (const who of ['ogre', 'gargoyle', 'assassin']) {
      const { done, state } = stunned(who, tactics);
      assert.ok(done.filter(({ kind }) => kind === 'move').length <= 1, `${who}: ${done.map(({ id }) => id)}`);
      assert.equal(get(state, who).altitude, 0);
      assert.ok(!get(state, who).conditions.includes('prone'));
    }
  });
}
