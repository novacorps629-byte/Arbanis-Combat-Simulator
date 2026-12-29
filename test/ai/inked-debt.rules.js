// The tactics of the Path of the Inked Debt, Allen's own Barbarian subclass.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { content, withDice } from '../rules/arena.js';
import { decide } from '../../src/ai/decide.js';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { duel } from '../rules/duel.js';
import { playOut, scene } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const debtor = (level) => hero('barbarian', level, { wanted: ['path-of-the-inked-debt', 'greataxe'], background: 'soldier', bonus: { str: 2, con: 1 }, name: `ai-debtor-${level}` });
const friend = hero('fighter', 5, { name: 'ai-friend', wanted: ['defense', 'champion'] });
const choosing = (state) => decide(state, new Map(content.profiles));

/** What it answers to each question of a feature after an option was taken. */
function answers(before, id, dice = []) {
  const option = legalOptions(before).find((x) => x.id.startsWith(id));
  assert.ok(option, id);
  let { state } = applyOption(dice.length ? withDice(before, ...dice) : before, option);
  const given = {};
  for (let i = 0; i < 20 && ['choice', 'reaction'].includes(legalOptions(state)[0]?.kind); i++) {
    const { feature } = state.pending?.about ?? {};
    const way = choosing(state);
    given[feature ?? way.label] = way.id;
    ({ state } = applyOption(state, way));
  }
  return { given, state };
}
const raging = (level, left, right, marks, { turn = debtor(level), change = () => {}, ...setup } = {}) =>
  duel(left.map((x) => x.replace('ME', debtor(level))), right, { ...setup, turn, change: (copy, find) => {
    Object.assign(copy.characters[debtor(level)].state, { active: ['barbarian:rage'], inked: marks });
    change(copy, find);
  } });
const HIT = [[20, 15], [12, 5], [12, 5]];
const picked = (given, text) => Object.values(given).find((id) => id?.includes(text));

test('it spends its marks on Blood, and none on an enemy that the hit drops anyway', () => {
  // A side goes by the damage it has seen: Bloodied after 30, and 28 more since, leaves 2.
  const nothing = { damage: 0, acAbove: null, acAtMost: null, whole: 0, bloodiedAt: null, dealt: 0, deals: {}, spells: false, shrugs: [], stops: [], takes: [], saves: {} };
  const fight = (seen) => raging(5, ['ME C5'], ['ogre D5'], 3, { change: (copy) => {
    for (const known of Object.values(copy.learnt)) known.ogre = { ...nothing, ...seen };
  } });
  assert.equal(picked(answers(fight({}), 'attack:Greataxe', HIT).given, 'marks-'), 'use:marks-2');
  assert.equal(picked(answers(fight({ damage: 58, whole: 30, bloodiedAt: 30 }), 'attack:Greataxe', HIT).given, 'marks-'), undefined);
});

test('from level 10 a mark goes to Goats for whoever is worst off, or to Iron', () => {
  const fight = raging(10, ['ME C5', `${friend} C7`], ['ogre D5'], 2, { change: (copy) => { copy.characters[friend].state.hp.current = 6; } });
  const { given } = answers(fight, 'attack:Greataxe', HIT);
  assert.equal(picked(given, 'marks-'), 'use:marks-1');
  assert.equal(picked(given, 'goats:'), `use:goats:${friend}`);
});

test('No Debt Outrun only when its next move would not get it to anybody', () => {
  const after = (at) => {
    const { state } = answers(raging(6, ['ME A5'], [`ogre ${at}`], 2, { turn: 'ogre', map: 'open-field-20x12' }), 'end-turn');
    return state.characters[debtor(6)].state.inked;
  };
  assert.equal(after('L5'), 1);
  assert.equal(after('F5'), 2);
});

test('it calls in every debt when several enemies are near', () => {
  const ids = [];
  for (const seed of [1, 2])
    playOut(scene([`${debtor(14)} C5`], ['ogre F5', 'ogre F8', 'ogre F2'], { profiles: [steady, steady], seed }), (_, { who, id }) => { if (who === debtor(14)) ids.push(id); });
  assert.ok(ids.some((id) => id.endsWith(':the-reckoning')), ids.join());
});
