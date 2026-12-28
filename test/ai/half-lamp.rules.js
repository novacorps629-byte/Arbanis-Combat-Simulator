// The tactics of a half-lamp (Arbanis, Chapter 5): when it bites, and when it draws on a life.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onTurnOf } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { playOut, scene, turn } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const half = (classId, level) => hero(classId, level, { species: 'half-lamp', name: `ai-half-${classId}-${level}` });
const position = (who, me, foes, change = () => {}) => {
  const made = scene([`${who} ${me}`], foes, { profiles: [steady, {}] });
  made.state = onTurnOf(made.state, who, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    change(copy, copy.characters[who].state, get);
  }, made.from);
  return made;
};
const both = (made, look) => { for (const tactics of ['fast', 'full']) look(turn(made, tactics), tactics); };
const bites = ({ ids }) => ids.filter((id) => id.startsWith('attack:Bite')).length;

test('a badly hurt half-lamp bites a Humanoid, and nobody bites an Undead for its life', () => {
  const who = half('monk', 5);
  const hurt = (copy, own) => { own.hp.current = 8; };
  both(position(who, 'C5', ['bandit-captain D5'], hurt), (done, tactics) => assert.ok(bites(done) > 0, `${tactics}: ${done.ids}`));
  both(position(who, 'C5', ['ogre-zombie D5'], hurt), (done, tactics) => assert.equal(bites(done), 0, `${tactics}: ${done.ids}`));
});

for (const [classId, level] of [['monk', 1], ['rogue', 5], ['fighter', 11], ['barbarian', 17]]) {
  test(`a level ${level} half-lamp ${classId} plays a fight to its end, with every die told`, () => {
    const made = position(half(classId, level), 'C5', level < 5 ? ['bandit I5'] : ['bandit-captain I5', 'ogre I9']);
    const { state, events } = playOut(made);
    assert.ok(state.over.winner);
    assert.deepEqual(events.filter(({ type }) => type === 'unexplained-dice'), []);
  });
}
