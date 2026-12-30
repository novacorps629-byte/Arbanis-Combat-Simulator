// Test positions for Allen's four magic weapons: when the computer uses what they can do.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../../src/ai/decide.js';
import { applyOption, legalOptions, observe } from '../../src/rules/fight.js';
import { changed, withDice } from '../rules/arena.js';
import { carrying, choose, nextTurn, optionsOf } from '../rules/items.js';

const share = (options) => carrying({ 'ploughwifes-share': 1 }, options);
const first = (options) => decide(share(options));

test('a furrow is cut in the way of strong enemies who are still coming, and not for a Bandit or beside an enemy', () => {
  const cut = first({ foe: 'troll M3, troll M6', friends: 'cleric B4' });
  assert.equal(cut.id, 'item:ploughwifes-share:furrow');
  // It lies between them, and spares its own side.
  const { state } = applyOption(share({ foe: 'troll M3, troll M6', friends: 'cleric B4' }), cut);
  assert.deepEqual(state.encounter.zones[0].unaffected, ['fighter', 'cleric']);
  assert.ok(state.encounter.zones[0].squares.every(({ x }) => x > 2 && x < 12));
  assert.ok(!first({ foe: 'bandit M3', friends: 'cleric B4' }).id.includes('furrow'));
  assert.ok(!first({ foe: 'troll D3', friends: 'cleric B4' }).id.includes('furrow'));
});

test('Bring It Down is used on every flier that is hit, high or low', () => {
  for (const altitude of [5, 10]) {
    const state = share({ foe: 'griffon D3', change: (_, get) => { Object.assign(get('griffon'), { altitude, hp: 500, max_hp: 500 }); } });
    const { state: asked } = applyOption(withDice(state, [20, 15]), optionsOf(state, "attack:The Ploughwife's Share")[0]);
    assert.equal(legalOptions(asked)[0].kind, 'choice');
    assert.equal(decide(asked).id, 'use:bring-it-down');
  }
});

test('to stand in a furrow harms nobody, so nobody runs out of it', () => {
  const { state } = choose(share({ foe: 'ogre J9' }), 'item:ploughwifes-share:furrow', { area: { toward: { x: 2, y: 9 } } });
  assert.equal(observe(state, 'right').zones[0].harms, false);
});

test('the Gate-Biter opens the attack on someone who will be attacked again, before another weapon', () => {
  assert.equal(decide(carrying({ 'gate-biter': 1 })).id, 'attack:The Gate-Biter:ogre');
});

test('the Knotted Spear is thrown at someone too far away to reach', () => {
  assert.equal(decide(carrying({ 'wardens-knotted-spear': 1 }, { foe: 'ogre M3' })).id, "attack:The Warden's Knotted Spear:thrown:ogre");
});

test('a whole fight with each of the weapons comes to an end', () => {
  for (const item of ['gate-biter', 'ploughwifes-share', 'wardens-knotted-spear', 'answering-star']) {
    let state = carrying({ [item]: 1 }, { foe: 'ogre H3' });
    let steps = 0;
    for (; !state.over && steps < 500; steps++) ({ state } = applyOption(state, decide(state)));
    assert.ok(state.over, item);
  }
});

test('whoever a furrow stops does not Dash, which would add nothing to a Speed of 0', () => {
  const { state } = choose(share({ foe: 'berserker M3' }), 'item:ploughwifes-share:furrow', { area: { toward: { x: 12, y: 2 } } });
  // Held where it stands, with nobody in reach.
  const held = changed(nextTurn(state, 'berserker'), (copy, get) => {
    get('berserker').moved = 10;
    copy.encounter.marks.push({ kind: 'modifier', label: "The Ploughwife's Share", by: 'fighter', on: 'berserker', ends: { at: 'end', of: 'berserker', count: 1, skip_current: false }, damage: null, modifier: { rolls: [], abilities: [], dice: null, bonus: 0, sign: 'add', mode: null, against: false, ac: 0, ac_min: null, speed: 0, speed_zero: true } });
  });
  assert.ok(legalOptions(held).some(({ id }) => id.startsWith('action:dash')));
  assert.ok(!decide(held).id.includes('dash'), decide(held).id);
});
