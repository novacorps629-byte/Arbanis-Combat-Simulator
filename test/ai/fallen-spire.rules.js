// The tactics of the Oath of the Fallen Spire, Allen's own Paladin subclass.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { content, withDice } from '../rules/arena.js';
import { caster } from '../rules/casters.js';
import { decide } from '../../src/ai/decide.js';
import { fallenSpireSteps } from '../../src/ai/fallen-spire.js';
import { lookAt } from '../../src/ai/score.js';
import { applyOption, legalOptions, observe } from '../../src/rules/fight.js';
import { duel, get } from '../rules/duel.js';

const guard = (level) => hero('paladin', level, { wanted: ['oath-of-the-fallen-spire', 'longsword', 'defense'], background: 'soldier', bonus: { str: 2, con: 1 }, scores: { str: 15, cha: 14, con: 13, wis: 12, dex: 10, int: 8 }, name: `ai-spire-${level}` });
const friend = hero('wizard', 7, { name: 'ai-spire-friend' });
content.characters.set('ai-hexer', caster('Hexer', 'wizard', 9, ['hold-person', 'fire-bolt']));
const choosing = (state) => decide(state, new Map(content.profiles));

/** What the one whose turn it is does with all of it. */
function turnOf(state) {
  const who = state.encounter.order[state.encounter.turn];
  const taken = [];
  for (let i = 0; i < 25; i++) {
    const option = choosing(state);
    if (option.id === 'end-turn') break;
    if (option.who === who) taken.push(option);
    ({ state } = applyOption(state, option));
  }
  return { state, taken };
}

test('it draws a line between its friends and the enemies that come for them', () => {
  const me = guard(5);
  const { state, taken } = turnOf(duel([`${me} D5`, `${friend} B5`], ['guard H4', 'guard H5', 'guard H6', 'guard H7'], { map: 'open-field-20x12' }));
  assert.ok(taken.some(({ id }) => id.includes('hold-the-threshold')), taken.map(({ id }) => id).join());
  assert.ok(state.encounter.zones.some(({ threshold }) => threshold));
});

test('it moves its line, without another use, when the enemies come from elsewhere', () => {
  const me = guard(5);
  const places = [[`${me} D5`, `${friend} B5`], ['guard H4', 'guard H5', 'guard H6', 'guard H7']];
  const old = structuredClone(turnOf(duel(...places, { map: 'open-field-20x12' })).state.encounter.zones.find((x) => x.threshold));
  // The same line, but off to the side.
  old.threshold.lines = [{ from: { x: 0, y: 9 }, to: { x: 1, y: 9 } }];
  const { taken } = turnOf(duel(...places, { map: 'open-field-20x12', change: (copy) => { copy.encounter.zones.push(old); } }));
  assert.ok(taken.some(({ id }) => id.includes('move-the-line')), taken.map(({ id }) => id).join());
  assert.ok(!taken.some(({ id }) => id.includes('hold-the-threshold')));
});

test('it draws no line when everybody is fighting hand to hand already', () => {
  const me = guard(5);
  const { taken } = turnOf(duel([`${me} D5`, `${friend} B5`], ['ogre E5'], { map: 'open-field-20x12' }));
  assert.ok(!taken.some(({ id }) => id.includes('hold-the-threshold')), taken.map(({ id }) => id).join());
});

test('it moves its line to a stronger enemy, when both places keep one off', () => {
  const me = guard(5);
  const line = (from, to) => (copy) => {
    copy.encounter.zones.push({
      id: 'line', spell: 'hold-the-threshold', label: 'Hold the Threshold', by: me, area: { shape: 'cube', size: 5, width: 5 }, point: null, save: null, triggers: [], squares: [],
      damage: [], conditions: [], escape_dc: null, escape_skill: null, until: null, once_per_turn: true, optional: false, space: 1, difficult: false, segments: [], wall_squares: [], cover: null, cost: 1, speed_halved: false, no_save: false, ram: false, on_fail: [], unaffected: [], concentration: false, saved: [],
      threshold: { ring: false, lines: [{ from, to }], dc: 13, passed: [], held: [] }, ends: { at: 'start', of: me, count: 10, skip_current: false },
    });
  };
  // The line stands before the kobold in the south, and the ogre comes from the east.
  const state = duel([`${me} H5`, `${friend} F5`], ['ogre M5', 'kobold-warrior H9'], { map: 'open-field-20x12', change: line({ x: 7, y: 7 }, { x: 8, y: 7 }) });
  const { side } = get(state, me);
  const steps = fallenSpireSteps(lookAt(observe(state, side), me, content.profiles.values().next().value), { options: legalOptions(state) });
  const { threshold } = steps.filter(({ option }) => option.id.includes('move-the-line')).sort((a, b) => b.value - a.value)[0].option;
  assert.deepEqual([threshold.now.length, threshold.keeps.length], [1, 1]);
});

test('level 15: a ring around whoever it has seen teleport, while its friends are beside them', () => {
  const me = guard(15);
  const rogue = hero('rogue', 15, { name: 'ai-spire-rogue' });
  const start = duel([`${me} F5`, `${rogue} I5`], ['archmage H5'], { turn: 'archmage', map: 'open-field-20x12' });
  const side = start.encounter.combatants.find(({ id }) => id === me).side;
  const seen = (state) => observe(state, side).creatures.find(({ id }) => id === 'archmage');
  assert.ok(!seen(start).hops);
  const step = legalOptions(start).find(({ id }) => id.startsWith('spell:misty-step'));
  const { state } = applyOption(start, step);
  assert.equal(seen(state).hops, true);
  // Back beside them, on the paladin's turn.
  const back = duel([`${me} F5`, `${rogue} I5`], ['archmage H5'], { map: 'open-field-20x12', change: (copy) => {
    copy.learnt = structuredClone(state.learnt);
    // Without slots, so that Divine Favor doesn't want the same Bonus Action.
    copy.characters[me].state.spell_slots_spent = [4, 3, 3, 2];
  } });
  const rings = legalOptions(back).filter(({ id }) => id.startsWith('feature:paladin:close-the-ring'));
  assert.ok(rings.some(({ threshold }) => threshold.caught.includes('archmage')), 'offered though they fight hand to hand');
  assert.equal(seen(back).hops, true);
  const { taken } = turnOf(back);
  assert.ok(taken.some(({ id }) => id.includes('close-the-ring')), taken.map(({ id }) => id).join());
});

test('it stands between a friend and Hold Person when it can shake that off, and not for one who is down', () => {
  const says = (down) => {
    const me = guard(9);
    const before = duel([`${me} G5`, `${friend} H5`], ['ai-hexer L5'], { turn: 'ai-hexer', map: 'open-field-20x12', change: (copy) => { if (down) copy.characters[friend].state.conditions = ['stunned']; } });
    const option = legalOptions(before).find(({ id }) => id === `spell:hold-person:${friend}`);
    let { state } = applyOption(withDice(before, [20, 1]), option);
    assert.ok(legalOptions(state).some(({ label }) => label.includes('Stand Between')));
    return choosing(state).id;
  };
  assert.equal(says(false), 'use:yes');
  assert.equal(says(true), 'decline');
});

test('level 20: it is the Last of the Guard as soon as there is somebody to stand against', () => {
  const me = guard(20);
  const { state, taken } = turnOf(duel([`${me} D5`, `${friend} B5`], ['ogre I5', 'ogre I8'], { map: 'open-field-20x12' }));
  assert.ok(taken.some(({ id }) => id.includes('last-of-the-guard')), taken.map(({ id }) => id).join());
  assert.equal(get(state, me).used.bonus_action, true);
});
