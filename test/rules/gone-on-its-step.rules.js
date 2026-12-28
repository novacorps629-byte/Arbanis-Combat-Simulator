// A creature that was called or raised is gone from the fight as soon as it drops. When a Reaction to
// its own step kills it, nobody else is asked about that step, and the fight goes on (Allen's test of the
// Witch at level 15, 28 December 2026: a Specter that ran from Fear past a Rogue).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../../src/ai/decide.js';
import { legalOptions } from '../../src/rules/fight.js';
import { hero, mage } from './heroes.js';
import { at, FAIL, has, ids, later, only, scene, take } from './spell-scenes.js';

/** A Wraith's Specter at C2 with 1 Hit Point, on its own turn, among these characters. */
const raised = (others) => {
  const start = scene(['wraith A1'], ['bandit C2', ...others], 'wraith', (copy, get) => {
    copy.encounter.round = 2;
    Object.assign(get('bandit'), { hp: 0, defeated: true, died: 1 });
  });
  const { state } = take(start, legalOptions(start).find(({ action }) => action.ability === 'Create Specter'));
  const { id } = state.encounter.combatants.find(({ monster }) => monster === 'specter');
  return { id, state: later(state, id, (_, get) => { get(id).hp = 1; }) };
};
const HIT = [20, 19];
/** Walks to a square, and everyone who can react does, with what `chosen` allows. */
const walk = ({ state, id }, square, chosen) => {
  const asked = [];
  const done = take(state, `move:${square}`, {
    dice: [HIT],
    yes: (option) => {
      if (!asked.includes(option.who)) asked.push(option.who);
      return chosen(option);
    },
  });
  return { ...done, asked, id };
};
const goesOn = ({ state, events, id }) => {
  assert.equal(at(state, id), undefined);
  assert.ok(only(events, 'hp').some(({ who, to }) => who === id && to === 0));
  assert.ok(!state.over && legalOptions(state).length > 0);
  assert.equal(state.asking.length, 0);
};

test('a summoned creature killed by an Opportunity Attack sets off nothing more, with or without a witch', () => {
  const witch = hero('witch', 9, { wanted: ['knotted-cord', 'iron-nail'], name: 'corded' });
  for (const others of [['fighter C3'], ['fighter C3', `${witch} D3`], [`${witch} D3`, 'fighter C3']]) {
    const made = raised(others);
    const done = walk(made, 'C1', ({ id }) => /opportunity:Greatsword|opportunity:Longsword|opportunity:Greataxe/.test(id));
    assert.ok(done.asked.includes('fighter'));
    goesOn(done);
  }
});

test('nor does one that an Iron Nail kills as it comes near', () => {
  const witch = hero('witch', 9, { wanted: ['knotted-cord', 'iron-nail'], name: 'corded' });
  const done = walk(raised([`${witch} F2`, 'fighter F3']), 'E2', ({ id }) => id.includes('iron-nail'));
  assert.ok(done.asked.includes(witch));
  goesOn(done);
});

test('a Paladin whose hit ends a summoned creature goes on with the turn, with nobody left to smite', () => {
  const paladin = hero('paladin', 9, { name: 'smiter' });
  const { state: made, id } = raised([`${paladin} C3`, 'fighter T12']);
  const turn = later(made, paladin);
  const strike = legalOptions(turn).find(({ kind, target }) => kind === 'attack' && target === id);
  const { state } = take(turn, strike, { dice: [HIT] });
  assert.equal(at(state, id), undefined);
  assert.equal(at(state, paladin).last_hit.target, id);
  assert.ok(ids(state).includes('end-turn'));
  for (const tactics of ['fast', 'full']) assert.ok(decide(state, undefined, tactics).id);
});

test('nor is there anyone left for what a Warlock adds to a hit', () => {
  for (const [level, wanted] of [[14, ['fiend-patron']], [9, ['pact-of-the-blade', 'eldritch-smite', 'lifedrinker', 'thirsting-blade']]]) {
    const warlock = hero('warlock', level, { wanted, name: `hurler-${level}` });
    const { state: made, id } = raised([`${warlock} C3`, 'fighter T12']);
    // As right after a hit of its own that took the creature to 0 Hit Points.
    const state = later(made, warlock, ({ encounter }, get) => {
      encounter.combatants = encounter.combatants.filter((c) => c.id !== id);
      encounter.order = encounter.order.filter((one) => one !== id);
      encounter.turn = encounter.order.indexOf(warlock);
      Object.assign(get(warlock), { hits: [id], pact_hits: [{ on: id, critical: false }] });
    });
    assert.equal(at(state, id), undefined);
    assert.ok(ids(state).includes('end-turn'));
  }
});

// A Deep Mother's stalkers came straight back, and once she was dead the fight stopped (28 December 2026).
test('a summoned creature that is banished stays away until the spell ends, whether its summoner lives or not (page 112)', () => {
  for (const summonerDies of [false, true]) {
    const made = raised([`${mage(9, 'banishment')} E3`, 'fighter T12']);
    const { id } = made;
    const turn = later(made.state, 'mage', ({ encounter }) => {
      if (!summonerDies) return;
      encounter.order = encounter.order.filter((one) => one !== 'wraith');
      encounter.combatants = encounter.combatants.filter((one) => one.id !== 'wraith');
      encounter.turn = encounter.order.indexOf('mage');
    });
    const was = at(turn, id).position;
    const sent = take(turn, `spell:banishment:${id}`, { dice: [FAIL] });
    assert.equal(only(sent.events, 'away')[0].gone, true);
    assert.equal(at(sent.state, id).position, null);
    // What anyone does next doesn't bring it back.
    const next = take(sent.state, 'end-turn');
    assert.deepEqual([sent, next].flatMap(({ events }) => only(events, 'joins')), []);
    assert.equal(at(next.state, id).position, null);
    assert.ok(has(next.state, id, 'incapacitated'));
    // It is back where it was once the caster keeps another spell going.
    const again = later(next.state, 'mage');
    const { state } = take(again, legalOptions(again).find(({ action }) => action.type === 'cast' && action.spell === 'banishment' && action.targets?.[0] !== id) ?? 'action:end_concentration', { dice: [FAIL] });
    assert.deepEqual(at(state, id).position, was);
  }
});
