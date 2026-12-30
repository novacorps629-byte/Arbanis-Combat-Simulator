// Witchfire, Allen's spell of 30 December 2026: fire in a Sphere, and a curse like Bane on whoever fails,
// until the end of the witch's next turn. A level 3 slot makes it larger and twice as strong.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { effectOf } from '../../src/rules/effects.js';
import { content, onTurnOf } from './arena.js';
import { caster } from './casters.js';
import { duel, has, hp, lost, only, take } from './duel.js';

const { catalog } = content;
content.characters.set('firewitch', caster('Fire Witch', 'witch', 9, ['witchfire', 'bane']));
const SPELL = 'spell:witchfire';
const FAIL = [20, 1];
const SAVE = [20, 20];
/** Its dice: each save, and then as many sixes as the slot gives. */
const at = (state, x, y, { slot = 2, dice }) => take(state, SPELL, { dice, change: { area: { point: { x, y } }, slot_level: slot } });
const laid = (state, id) => state.encounter.marks.filter(({ kind, on }) => kind === 'modifier' && on === id);
const cursed = (state, id) => laid(state, id).filter(({ label }) => label === 'Witchfire').length;
/** Ends turns until it is this creature's. */
const until = (state, id) => {
  let now = state;
  do now = take(now, 'end-turn').state; while (legalOptions(now)[0].who !== id);
  return now;
};
const field = (...foes) => duel(['firewitch C5', 'fighter C9'], foes);

test('it is a level 2 spell for witches only, and not the brew', () => {
  const { witchfire, 'witchfire-flask': flask } = catalog.spells;
  assert.deepEqual([witchfire.level, witchfire.lists, witchfire.concentration], [2, ['witch'], false]);
  assert.deepEqual([flask.brew, flask.lists, witchfire.brew], [true, [], undefined]);
  assert.notEqual(witchfire.name, flask.name);
});

test('a failed save takes 3d6 Fire damage and the curse, and a successful one half and no curse', () => {
  const start = field('ogre J5', 'ogre J7');
  const { state } = at(start, 10, 6, { dice: [FAIL, SAVE, [6, 4], [6, 4], [6, 5]] });
  assert.deepEqual(['ogre-1', 'ogre-2'].map((id) => [lost(start, state, id), cursed(state, id)]), [[13, 1], [6, 0]]);
  assert.ok(!viewOf(state, 'firewitch').concentrating);
});

test('the slot sets the dice and the size: 3d6 and 10 feet, 6d6 and 20 feet, then 1d6 more', () => {
  const start = field('ogre J5');
  const { action } = legalOptions(start).find(({ id }) => id.startsWith(SPELL));
  const does = [2, 3, 4].map((slot) => effectOf(start, { ...action, slot_level: slot }));
  assert.deepEqual(does.map(({ damage: { dice }, area: { size } }) => [dice, size]), [[10.5, 10], [21, 20], [24.5, 20]]);
  for (const [slot, count] of [[2, 3], [3, 6], [4, 7]]) {
    const { state } = at(start, 9.5, 4.5, { slot, dice: [FAIL, ...Array(count).fill([6, 2])] });
    assert.equal(lost(start, state, 'ogre'), 2 * count, `slot ${slot}`);
  }
});

test('the larger Sphere reaches whoever is 20 feet away, and a friend as well', () => {
  const start = field('ogre J5', 'bandit M5');
  const small = at(start, 9.5, 4.5, { dice: [FAIL] }).state;
  assert.equal(lost(start, small, 'bandit'), 0);
  const large = at(start, 9.5, 4.5, { slot: 3, dice: [FAIL, FAIL] }).state;
  assert.ok(lost(start, large, 'bandit') > 0);
  const near = duel(['firewitch C5', 'fighter J7'], ['ogre J5']);
  assert.ok(lost(near, at(near, 9.5, 5.5, { dice: [FAIL, FAIL] }).state, 'fighter') > 0);
});

test('the curse takes a d4 off attacks and saves', () => {
  const start = duel(['firewitch C5', 'fighter G7'], ['ogre G5']);
  const { state } = at(start, 7, 3, { dice: [FAIL] });
  const [{ modifier }] = laid(state, 'ogre');
  assert.deepEqual([[...modifier.rolls].sort(), modifier.dice, modifier.sign], [['attack', 'save'], '1d4', 'subtract']);
  // An 11 and the ogre's +6 hit the fighter's AC of 17, and with a 1 on the d4 they don't.
  const strikes = (from) => only(take(onTurnOf(from, 'ogre'), 'attack:Greatclub:fighter', { dice: [[20, 11], [4, 1]] }).events, 'attack')[0];
  assert.deepEqual([strikes(start), strikes(state)].map(({ hit }) => hit), [true, false]);
});

test('it lasts until the end of her next turn, and not longer', () => {
  const { state } = at(field('ogre J5'), 9.5, 4.5, { dice: [FAIL] });
  const mine = until(state, 'firewitch');
  assert.equal(cursed(mine, 'ogre'), 1);
  assert.equal(cursed(take(mine, 'end-turn').state, 'ogre'), 0);
});

test('it adds up with Bane, but not with itself', () => {
  const start = field('ogre I5');
  const both = take(until(at(start, 8.5, 4.5, { dice: [FAIL] }).state, 'firewitch'), 'spell:bane', { dice: [FAIL] }).state;
  assert.deepEqual(laid(both, 'ogre').map(({ label }) => label).sort(), ['Bane', 'Witchfire']);
  const twice = at(until(at(start, 8.5, 4.5, { dice: [FAIL] }).state, 'firewitch'), 8.5, 4.5, { dice: [FAIL] }).state;
  assert.equal(cursed(twice, 'ogre'), 1);
});

test('its fire stops a troll from closing its wounds, and it is none of her curses', () => {
  const start = duel(['firewitch C5'], ['troll J5'], { change: (_, find) => { find('troll').hp = 80; find('troll').max_hp = 94; } });
  const burnt = at(start, 9.5, 4.5, { dice: [SAVE] }).state;
  const left = hp(burnt, 'troll');
  assert.ok(left < 80);
  assert.equal(hp(take(burnt, 'end-turn').state, 'troll'), left);
  assert.equal(hp(take(start, 'end-turn').state, 'troll'), 94);
  assert.ok(!has(burnt, 'troll', 'evil-eye') && !burnt.encounter.marks.some(({ kind }) => kind === 'curse'));
});
