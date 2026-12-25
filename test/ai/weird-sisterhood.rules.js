// The tactics of a Warrior of the Weird Sisterhood (P37): when she spends Focus Points on a spell, and
// when a foretelling roll goes in the place of a die.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { onTurnOf, strike, withDice } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { playOut, scene, turn } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const sister = (level) => hero('monk', level, { name: `ai-sister-${level}`, wanted: ['warrior-of-the-weird-sisterhood'] });

const position = (who, left, foes, { rolls = [], on = who, spent = 0, change = () => {}, profile = steady } = {}) => {
  const made = scene(left, foes, { profiles: [profile, {}] });
  made.state = onTurnOf(made.state, on, (copy, get) => {
    for (const { state } of Object.values(copy.characters)) state.heroic_inspiration = false;
    Object.assign(copy.characters[who].state, { foretold: rolls });
    copy.characters[who].state.uses_spent['monk:focus-points'] = spent;
    change(copy, get);
  }, made.from);
  return made;
};
const both = (look) => { for (const tactics of ['fast', 'full']) look(tactics); };
const casts = ({ ids }) => ids.filter((id) => id.startsWith('spell:'));

test('she takes a strong enemy out of the fight with a spell, and still has her Bonus Action', () => both((tactics) => {
  const me = sister(6);
  const done = turn(position(me, [`${me} C5`, 'fighter C7'], ['ogre E5', 'ogre J5']), tactics);
  assert.ok(casts(done).length === 1, `${tactics}: ${done.ids}`);
}));

test('she keeps her points when a weak enemy is nearly down', () => both((tactics) => {
  const me = sister(6);
  const made = position(me, [`${me} C5`], ['bandit D5'], { change: (_, get) => { get('bandit').hp = 2; } });
  const done = turn(made, tactics);
  assert.deepEqual(casts(done), [], tactics);
  assert.ok(done.ids[0].startsWith('attack:'), `${tactics}: ${done.ids}`);
}));

/** What she answers when this creature strikes at that one, with one foretelling roll left. */
const foresees = (d20, striker, target, attackName, { left, right, change } = {}) => {
  const me = sister(11);
  const made = position(me, left(me), right, { rolls: [d20], on: striker(me), change });
  const { state } = strike(made.state, attackName, target(me));
  assert.equal(state.encounter.pending.combatant, me);
  return decide(state, made.profiles, 'fast').id;
};

test('a high number goes to an attack of her side, and a low one does not', () => {
  const where = { left: (me) => [`${me} C5`, 'fighter D5'], right: ['ogre E5'] };
  assert.equal(foresees(20, () => 'fighter', () => 'ogre', 'Greatsword', where), 'use');
  assert.equal(foresees(3, () => 'fighter', () => 'ogre', 'Greatsword', where), 'decline');
});

test("a low number goes to an enemy's attack that could drop a friend, and a high one does not", () => {
  const where = { left: (me) => [`${me} C5`, 'fighter D5'], right: ['ogre E5'], change: (copy) => { copy.characters.fighter.state.hp.current = 6; } };
  assert.equal(foresees(3, () => 'ogre', () => 'fighter', 'Greatclub', where), 'use');
  assert.equal(foresees(19, () => 'ogre', () => 'fighter', 'Greatclub', where), 'decline');
});

test('neither is spent on an attack that hardly matters', () => {
  const where = { left: (me) => [`${me} C5`, 'fighter D5'], right: ['bandit E5', 'ogre J5'] };
  assert.equal(foresees(2, () => 'bandit', () => 'fighter', 'Scimitar', where), 'decline');
});

test("a low number goes to an enemy's save against her own spell", () => {
  const me = sister(11);
  const answerWith = (d20) => {
    const made = position(me, [`${me} C5`], ['ogre E5'], { rolls: [d20] });
    const option = legalOptions(made.state).find(({ id }) => id === 'spell:suggestion:free:ogre');
    return decide(applyOption(made.state, option).state, made.profiles, 'fast').id;
  };
  assert.equal(answerWith(3), 'use');
  assert.equal(answerWith(18), 'decline');
});

test('a 20 goes to her own Death Saving Throw', () => {
  const me = sister(11);
  const made = position(me, [`${me} C5`, 'fighter C7'], ['ogre J5'], { rolls: [20], on: 'ogre', change: (copy) => { copy.characters[me].state.hp.current = 0; } });
  let { state } = made;
  for (let i = 0; i < 3 && !state.encounter.pending; i++) state = applyOption(state, legalOptions(state).at(-1)).state;
  assert.match(state.encounter.pending.question, /death/i);
  assert.equal(decide(state, made.profiles, 'fast').id, 'use');
});

test('whole fights end at the levels where she gains something, and every die is explained', () => {
  for (const [level, foes] of [[3, ['ogre J5']], [6, ['ogre J3', 'ogre J7']], [11, ['troll J3', 'ogre J8']], [17, ['fire-giant J3', 'troll J8']], [20, ['fire-giant J3', 'troll J8']]]) {
    const me = sister(level);
    const made = scene([`${me} C5`, 'halvard C7'], foes, { profiles: ['disciplined-soldiers', 'cowardly-raiders'], seed: level });
    const { state, events } = playOut(made, () => {}, 'fast');
    assert.ok(state.over);
    assert.deepEqual(events.filter(({ type }) => type === 'unexplained-dice'), []);
    assert.ok(state.characters[me].state.uses_spent['monk:focus-points'] <= level);
  }
});

test('whoever is under her Suggestion is left alone while there is another enemy', () => both((tactics) => {
  const me = sister(11);
  const made = position(me, [`${me} C5`, 'fighter C7'], ['troll D5', 'troll J5']);
  const charm = legalOptions(made.state).find(({ id }) => id === 'spell:suggestion:free:troll-1');
  const { state } = applyOption(withDice(made.state, [20, 1]), charm);
  assert.ok(state.encounter.marks.some(({ on, modifier }) => on === 'troll-1' && modifier?.charmed));
  const hers = turn({ ...made, state: onTurnOf(state, me, (_, get) => Object.assign(get(me).used, { action: false }), made.from) }, tactics);
  assert.ok(hers.done.every(({ kind, target }) => kind === 'move' || target !== 'troll-1'), `${tactics}: ${hers.ids}`);
  assert.ok(!hers.ids.includes('spell:suggestion:free:troll-2'), `${tactics}: ${hers.ids}`);
  const friend = turn({ ...made, state: onTurnOf(state, 'fighter', () => {}, made.from) }, tactics);
  assert.ok(friend.done.every(({ target }) => target !== 'troll-1'), `${tactics}: ${friend.ids}`);
}));
