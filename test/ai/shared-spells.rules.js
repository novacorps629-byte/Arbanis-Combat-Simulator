// The tactics use the effects that many spells share (Build Plan, P20).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { calmly, changed, content, fight, onTurnOf, play } from '../rules/arena.js';
import '../rules/casters.js';

const chosen = (state) => decide(state, content.profiles).id;
const quietly = (who) => (copy) => {
  for (const c of copy.encounter.combatants) if (c.id !== who) c.used.reaction = true;
};
/** What a creature does with its whole turn. */
function turnOf(state, who) {
  const taken = [];
  while (state.encounter.order[state.encounter.turn] === who && taken.length < 12 && !state.over) {
    const option = decide(state, content.profiles);
    taken.push(option);
    state = calmly(state, option).state;
  }
  return { ids: taken.map(({ id }) => id), state };
}

test('a priest with a diamond brings back a friend who has just died', () => {
  const sides = [
    { name: 'left', members: [{ use: 'priest9', at: 'C3', carry: { diamond: 1 } }, { use: 'fighter', at: 'D3' }] },
    { name: 'right', members: [{ use: 'zombie', at: 'N3' }] },
  ];
  const state = changed(onTurnOf(fight([], [], { sides }), 'priest9'), (copy) => {
    copy.characters.fighter.state.hp.current = 0;
    copy.characters.fighter.state.dead = true;
    copy.encounter.combatants.find(({ id }) => id === 'fighter').died = 1;
  });
  assert.ok(turnOf(state, 'priest9').ids.includes('spell:revivify:fighter'));
});

test('someone with Haste attacks with the additional action too', () => {
  const start = onTurnOf(fight(['mage9 C3', 'fighter D3'], ['ogre E3']), 'mage9');
  const option = { action: { type: 'cast', id: 'mage9', spell: 'haste', targets: ['fighter'], slot_level: 3 } };
  const hasted = onTurnOf(calmly(start, option).state, 'fighter');
  const attacks = (state) => turnOf(changed(state, (copy) => {
    copy.encounter.combatants.find(({ id }) => id === 'ogre').hp = 500;
    copy.characters.fighter.state.uses_spent = { ...copy.characters.fighter.state.uses_spent, 'fighter:action-surge': 1 };
  }), 'fighter').ids.filter((id) => id.startsWith('attack:')).length;
  assert.equal(attacks(hasted) - attacks(onTurnOf(start, 'fighter')), 1);
});

test('Counterspell is used against a dangerous caster', () => {
  const state = changed(onTurnOf(fight(['mage9 C3', 'fighter D3'], ['archmage H3']), 'archmage'), quietly('mage9'));
  const asked = applyOption(changed(state, (copy) => {
    copy.encounter.combatants[0].used.reaction = false;
  }), legalOptions(state).find(({ action }) => action.spell === 'misty-step')).state;
  assert.equal(asked.encounter.pending?.kind, 'counterspell');
  assert.equal(chosen(asked), 'use');
});

test('Dispel Magic frees a friend from Slow', () => {
  const start = changed(onTurnOf(fight(['druid9 C3', 'fighter D3', 'fighter D4'], ['mage9 K3']), 'mage9'), quietly('mage9'));
  const slowed = applyOption(changed(start, () => {}), { action: { type: 'cast', id: 'mage9', spell: 'slow', targets: [], slot_level: 3, area: { point: { x: 0, y: 0 } }, unaffected: ['mage9'] } });
  assert.ok(slowed.state.encounter);
  let { state } = slowed;
  while (state.encounter.pending) state = applyOption(state, { action: { type: 'decide', use: false } }).state;
  const on = state.encounter.marks.filter(({ label }) => label === 'Slow').map((mark) => mark.on);
  assert.ok(on.some((id) => id.startsWith('fighter')), on.join());
  const turn = changed(onTurnOf(state, 'druid9'), (copy) => {
    quietly('druid9')(copy);
    // Only a slot of level 3 is left.
    copy.characters.druid9.state.spell_slots_spent = [4, 3, 0, 3, 1];
    copy.encounter.marks = copy.encounter.marks.filter((mark) => mark.on !== 'druid9');
  });
  assert.ok(turnOf(turn, 'druid9').ids.some((id) => id.startsWith('spell:dispel-magic:fighter')), turnOf(turn, 'druid9').ids.join());
});

test('whoever is shut in by Wall of Stone breaks out', () => {
  const start = changed(onTurnOf(fight(['mage9 C3', 'fighter D3'], ['berserker L6']), 'mage9'), quietly('mage9'));
  const { state } = calmly(start, { action: { type: 'cast', id: 'mage9', spell: 'wall-of-stone', targets: [], slot_level: 5, wall: { center: { x: 11, y: 5 }, radius: 10, side: 'in' } } });
  const { ids } = turnOf(onTurnOf(state, 'berserker'), 'berserker');
  assert.ok(ids.some((id) => id.startsWith('attack:batter:')), ids.join());
});

test('casters play whole fights against each other, and every die is explained', () => {
  for (const [left, right] of [[['mage9 C3', 'fighter D3'], ['mage9b L3', 'warrior-veteran K4']], [['priest9 C3', 'fighter D3'], ['mage L3', 'ogre K4']], [['druid9 C6', 'fighter D6'], ['mage O6']]]) {
    const { state, events } = play(fight(left, right, { seed: 5 }), (_, now) => decide(now, content.profiles));
    assert.ok(state.over);
    assert.deepEqual(events.filter(({ type }) => type === 'unexplained-dice'), []);
    assert.ok(!JSON.stringify(events).includes('other effects'), JSON.stringify(events.find((e) => JSON.stringify(e).includes('other effects'))));
  }
});
