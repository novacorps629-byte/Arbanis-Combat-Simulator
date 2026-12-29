// The tactics of the Oath of the Fallen Spire, Allen's own Paladin subclass.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { content, withDice } from '../rules/arena.js';
import { caster } from '../rules/casters.js';
import { decide } from '../../src/ai/decide.js';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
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
