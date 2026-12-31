// The extra attack of the Light property, and Nick, which makes it part of the Attack action (SRD
// 5.2.1, pages 89 and 90): the tactics open with the other blade, so that Nick's comes for nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changed, content, fight, onTurnOf } from '../rules/arena.js';
import { duel } from '../rules/duel.js';
import { hero } from '../rules/heroes.js';
import * as engine from '../../engine/dist/index.js';
import { decide } from '../../src/ai/decide.js';
import { applyOption } from '../../src/rules/fight.js';
import { nicksAfter } from '../../src/rules/hands.js';

const add = (copy, id, item) => {
  const { build, state } = copy.characters[id];
  copy.characters[id].state = engine.applyAction(build, state, content.catalog, { type: 'add_item', item, qty: 1 }).state;
};

const without = (copy, name) => {
  const { state } = copy.characters.dual;
  state.inventory = state.inventory.filter(({ item }) => item !== name);
};

/** Thalion with a Shortsword and what else is named, but no Longbow, beside a Berserker, with these masteries. */
function blades(masteries, { items = ['scimitar'], change = () => {} } = {}) {
  const dual = structuredClone(content.characters.get('thalion'));
  dual.choices['class:ranger#weapon_mastery'] = masteries;
  const from = { ...content, characters: new Map([...content.characters, ['dual', dual]]) };
  return onTurnOf(fight(['dual C3'], ['berserker D3'], { from }), 'dual', (copy) => {
    for (const item of items) add(copy, 'dual', item);
    without(copy, 'longbow');
    change(copy);
  }, from);
}

/** The attacks it makes in its turn, "+" for the extra one, and the state after. */
function attacksOf(state, tactics) {
  const who = state.encounter.order[state.encounter.turn];
  const made = [];
  for (let i = 0; i < 40; i++) {
    const option = decide(state, content.profiles, tactics);
    if (option.id === 'end-turn') return { made, state };
    if (option.action.type === 'attack') made.push(`${option.action.attack}${option.action.light_extra ? ' +' : ''}${option.action.from_image ? ' image' : ''}`);
    ({ state } = applyOption(state, option));
    if (state.encounter.order[state.encounter.turn] !== who) break;
  }
  return { made, state };
}

for (const tactics of ['fast', 'full']) {
  test(`with Nick on the Scimitar it opens with the Shortsword, and the Scimitar's attack is free (${tactics})`, () => {
    const { made, state } = attacksOf(blades(['scimitar', 'shortsword']), tactics);
    assert.equal(made[0], 'Shortsword');
    assert.equal(made.filter((name) => name === 'Scimitar +').length, 1, made.join(', '));
    assert.equal(state.encounter.combatants.find(({ id }) => id === 'dual').nick_used, true);
  });
}

test('without that mastery there is nothing to plan for', () => {
  const start = blades(['longbow', 'shortsword']);
  assert.deepEqual(nicksAfter(start, 'dual'), []);
  assert.equal(attacksOf(start).state.encounter.combatants.find(({ id }) => id === 'dual').nick_used, false);
});

test('only another blade brings it, and it comes once', () => {
  const start = blades(['scimitar', 'shortsword']);
  assert.deepEqual(nicksAfter(start, 'dual'), [{ first: 'Shortsword', nick: 'Scimitar' }]);
  const used = changed(start, (copy) => { copy.encounter.combatants.find(({ id }) => id === 'dual').light_extra_used = true; });
  assert.deepEqual(nicksAfter(used, 'dual'), []);
});

test('a Scimitar alone has no other blade to open with', () => {
  assert.deepEqual(nicksAfter(blades(['scimitar', 'longsword'], { change: (copy) => without(copy, 'shortsword') }), 'dual'), []);
});

test('A Blow from Elsewhere waits for Nick, because it can need the same hand', () => {
  const me = hero('ranger', 11, { wanted: ['mirage-walker', 'scimitar', 'shortsword', 'archery'], background: 'criminal', bonus: { dex: 2, con: 1 }, scores: { dex: 15, wis: 14, con: 13, str: 12, int: 10, cha: 8 }, name: 'two-blades-11' });
  const state = duel([`${me} C5`], ['ogre D5', 'ogre D3'], { turn: me, change: (copy) => { add(copy, me, 'scimitar'); } });
  const { made } = attacksOf(state);
  const nick = made.indexOf('Scimitar +');
  const blow = made.findIndex((name) => name.endsWith('image'));
  assert.ok(nick >= 0, made.join(', '));
  assert.ok(blow < 0 || nick < blow, made.join(', '));
  assert.ok(blow >= 0, made.join(', '));
});
