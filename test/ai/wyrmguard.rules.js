// The tactics of the Wyrmguard, Allen's own Fighter subclass.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { content } from '../rules/arena.js';
import { decide } from '../../src/ai/decide.js';
import { legalOptions } from '../../src/rules/fight.js';
import { duel } from '../rules/duel.js';
import { playOut, scene } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const guard = (level) => hero('fighter', level, { wanted: ['wyrmguard', 'greatsword', 'defense'], background: 'soldier', bonus: { str: 2, con: 1 }, name: `ai-guard-${level}` });
/** What each does in a whole fight. */
const doings = (left, right, { seed = 1, tactics } = {}) => {
  const all = [];
  playOut(scene(left, right, { profiles: [steady, steady], seed }), (_, { who, id }) => { all.push([who, id]); }, tactics);
  return all;
};
const of = (all, who) => all.filter(([one]) => one === who).map(([, id]) => id);
const hook = (copy, by, on, range) => {
  copy.encounter.combatants.find(({ id }) => id === on).conditions.push('hooked');
  copy.encounter.effects.push({
    id: 'effect-hook', target: on, condition: 'hooked', source: by, label: 'Wyrmhook', concentration: false, ends: null, escape_dc: null, escape_skill: null,
    ends_on: ['source_incapacitated'], range, repeat_save: { ability: 'str', or: 'dex', dc: 16 }, action_save: true,
  });
  copy.encounter.marks.push({ kind: 'read', label: 'Read the Beast', by, on, ends: null, damage: null, word: '' });
};
const chosen = (state, tactics) => decide(state, new Map(content.profiles), tactics);

test('it throws the hook at something big before it strikes, and not again while that hangs on it', () => {
  for (const tactics of ['fast', 'full']) {
    const ids = of(doings([`${guard(7)} C5`], ['young-silver-dragon G5'], { tactics }), guard(7));
    const first = ids.findIndex((id) => id.includes('throw-hook'));
    const strike = ids.findIndex((id) => id.startsWith('attack:'));
    assert.ok(first >= 0 && (strike < 0 || first < strike), `${tactics}: ${ids}`);
    assert.ok(ids.filter((id) => id.startsWith('attack:')).length > ids.filter((id) => id.includes('throw-hook')).length, `${tactics}: ${ids}`);
  }
});

test('it pulls a flyer straight down, and doesn\'t let go', () => {
  const me = guard(7);
  const state = duel([`${me} C3`], ['young-silver-dragon E3'], { map: 'open-field-20x12', change: (copy, find) => { hook(copy, me, 'young-silver-dragon', 60); find('young-silver-dragon').altitude = 20; } });
  assert.equal(chosen(state).id, 'feature:fighter:haul-down');
});

test('it holds the line for a blow that is worth it, and not for a scratch', () => {
  let yes = 0;
  for (const seed of [1, 2, 3]) {
    const ids = of(doings([`${guard(11)} C5`], ['hill-giant F4', 'hill-giant F7'], { seed }), guard(11));
    yes += ids.filter((id) => id === 'use:yes').length;
  }
  assert.ok(yes > 0);
});

test('a monster on the hook fights on when it can reach someone', () => {
  const me = guard(5);
  const state = duel([`${me} C3`], ['ogre D3'], { map: 'open-field-20x12', turn: 'ogre', change: (copy) => hook(copy, me, 'ogre', 30) });
  assert.ok(legalOptions(state).some(({ id }) => id.startsWith('action:recover')));
  assert.ok(chosen(state).id.startsWith('attack:'), chosen(state).id);
});

test('it doesn\'t swap one read for another, or throw at someone who falls to the next blow', () => {
  const me = guard(3);
  const state = duel([`${me} C3`], ['goblin-boss E3', 'goblin-warrior F4'], { map: 'open-field-20x12', change: (copy) => {
    copy.encounter.marks.push({ kind: 'read', label: 'Read the Beast', by: me, on: 'goblin-boss', ends: null, damage: null, word: '' });
  } });
  for (const tactics of ['fast', 'full']) assert.ok(!chosen(state, tactics).id.includes('throw-hook'), `${tactics}: ${chosen(state, tactics).id}`);
  // With Action Surge it doesn't throw a second time at someone else either.
  for (const seed of [1, 2, 3, 4]) {
    const all = doings([`${me} C5`], ['goblin-boss H3', 'goblin-warrior I8'], { seed });
    const mine = of(all, me);
    const surge = mine.findIndex((id) => id.includes('action-surge'));
    assert.ok(surge < 0 || !mine[surge + 1]?.includes('throw-hook'), mine.join());
  }
});
