// What a Sorcerer and an Evoker do to their spells (Build Plan, P24): Metamagic, Innate Sorcery,
// Sorcery Incarnate, Arcane Apotheosis, Sculpt Spells and Overchannel. Pages from the SRD 5.2.1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { shortRest } from '../../src/rules/rest.js';
import { content } from './arena.js';
import { hero } from './heroes.js';
import { FAIL, find, later, lost, MAKE, only, scene, take, tough, until } from './spell-scenes.js';

const sorcerer = (level, ...wanted) => hero('sorcerer', level, { name: `sorcerer-${level}-${wanted.join('-')}`, wanted: ['draconic-sorcery', 'fire-bolt', 'burning-hands', 'fireball', 'charm-person', ...wanted.map((x) => `${x}-spell`)] });
const evoker = (level) => hero('wizard', level, { name: `evoker-${level}`, wanted: ['evoker', 'burning-hands', 'fireball', 'fire-bolt'] });
const points = (state, id) => state.characters[id].state.uses_spent['sorcerer:sorcery-points'] ?? 0;
const innate = (who) => (copy) => { copy.characters[who].state.active.push('sorcerer:innate-sorcery'); };
const both = (...changes) => (copy, get) => changes.forEach((change) => change(copy, get));

test('Quickened Spell: a Bonus Action, two points, and one spell with a slot in a turn (page 67)', () => {
  const me = sorcerer(5, 'quickened', 'subtle');
  const state = scene([`${me} C3`], ['ogre G3'], me, tough('ogre'));
  const { state: one } = take(state, `spell:fireball:quickened`, { change: { area: { point: { x: 7.5, y: 2.5 } } }, dice: [FAIL] });
  assert.equal(points(one, me), 2);
  assert.ok(find(one, `spell:fire-bolt:ogre`), 'the action is still there for a cantrip');
  assert.ok(!legalOptions(one).some(({ id }) => id.startsWith('spell:burning-hands')));
  assert.deepEqual(legalOptions(one).map(({ id }) => id).filter((id) => id.includes(':quickened')), []);
});

test('Heightened Spell: Disadvantage on the save, for two points', () => {
  const me = sorcerer(5, 'heightened', 'subtle');
  const state = scene([`${me} C3`], ['ogre G3'], me, tough('ogre'));
  const option = find(state, 'spell:fireball');
  assert.deepEqual(option.choose.metamagic.map(({ option: name }) => name), ['heightened', 'subtle']);
  const { state: after, events } = take(state, option, { change: { area: { point: { x: 7.5, y: 2.5 } }, metamagic: { option: 'heightened', targets: ['ogre'] } } });
  assert.equal(only(events, 'save')[0].mode, 'disadvantage');
  assert.equal(points(after, me), 2);
});

test('Careful Spell: whoever it spares succeeds and takes nothing', () => {
  const me = sorcerer(5, 'careful', 'subtle');
  const state = scene([`${me} C3`, 'fighter G5'], ['ogre G3'], me, tough('ogre'));
  const { events } = take(state, 'spell:fireball', { change: { area: { point: { x: 7.5, y: 2.5 } }, metamagic: { option: 'careful', targets: ['fighter'] } } });
  assert.equal(lost(events, 'fighter'), 0);
  assert.ok(lost(events, 'ogre') > 0);
});

test('Distant Spell: an option for whoever is out of range', () => {
  const me = sorcerer(5, 'distant', 'subtle');
  const state = scene([`${me} A3`], ['bandit J3'], me);
  const { state: after } = take(state, 'spell:charm-person:distant:bandit');
  assert.equal(points(after, me), 1);
});

test('Transmuted and Twinned Spell', () => {
  const me = sorcerer(5, 'transmuted', 'twinned');
  const state = scene([`${me} C3`], ['bandit F3', 'bandit F5'], me, tough('bandit-1', 'bandit-2'));
  const { events } = take(state, 'spell:fire-bolt:bandit-1', { change: { metamagic: { option: 'transmuted', damage_type: 'cold' } }, dice: [MAKE] });
  assert.equal(only(events, 'damage')[0].parts[0].type, 'cold');
  const { events: two } = take(state, 'spell:charm-person:bandit-1', { change: { targets: ['bandit-1', 'bandit-2'], metamagic: { option: 'twinned' } } });
  assert.equal(only(two, 'save').length, 2);
});

test('Empowered and Seeking Spell are asked after the roll, beside another option', () => {
  const me = sorcerer(5, 'empowered', 'seeking');
  const state = scene([`${me} C3`], ['ogre G3'], me, tough('ogre'));
  const yes = (o) => o.id === 'use';
  const { events, state: after } = take(state, 'spell:fireball', { change: { area: { point: { x: 7.5, y: 2.5 } } }, dice: [[6, 1], [6, 1], [6, 1]], yes });
  assert.ok(only(events, 'roll').some(({ cause }) => cause === 'Empowered Spell'));
  assert.equal(points(after, me), 1);
  const bolt = take(state, 'spell:fire-bolt:ogre', { dice: [[20, 1], [20, 19]], yes });
  assert.equal(only(bolt.events, 'attack')[0].hit, true);
  assert.equal(only(bolt.events, 'attack')[0].reroll.cause, 'Seeking Spell');
});

test('Innate Sorcery: a DC one higher and Advantage on spell attacks (page 65)', () => {
  const me = sorcerer(5, 'subtle', 'extended');
  const state = scene([`${me} C3`], ['ogre G3'], me, tough('ogre'));
  const [{ save_dc: before }] = viewOf(state, me).spellcasting;
  const { state: after } = take(state, 'feature:sorcerer:innate-sorcery');
  assert.equal(viewOf(after, me).spellcasting[0].save_dc, before + 1);
  const { events } = take(after, 'spell:fire-bolt:ogre');
  assert.equal(only(events, 'attack')[0].mode, 'advantage');
});

test('Sorcery Incarnate: two points for Innate Sorcery, and two options on a spell (page 67)', () => {
  const me = sorcerer(7, 'heightened', 'extended');
  const spent = scene([`${me} C3`], ['ogre G3'], me, both(tough('ogre'), (copy) => { copy.characters[me].state.uses_spent['sorcerer:innate-sorcery'] = 2; }));
  const { state } = take(spent, 'feature:sorcerer:sorcery-incarnate');
  assert.equal(points(state, me), 2);
  assert.ok(state.characters[me].state.active.includes('sorcerer:innate-sorcery'));
});

test('Sorcery Incarnate lets two options go on one spell, and nobody else has that', () => {
  const me = sorcerer(7, 'heightened', 'subtle');
  const state = scene([`${me} C3`], ['bandit F3'], me, both(tough('bandit'), innate(me)));
  const option = structuredClone(find(state, 'spell:charm-person:bandit'));
  const change = { metamagic: { option: 'heightened', targets: ['bandit'] }, metamagic_more: { option: 'subtle' } };
  const { state: after } = take(state, option, { change });
  assert.equal(points(after, me), 3);
  const plain = scene([`${me} C3`], ['bandit F3'], me);
  assert.notDeepEqual(whyNot(plain, { ...option, action: { ...option.action, ...change } }), []);
});

test('Arcane Apotheosis: one option on each turn costs nothing (page 67)', () => {
  const me = sorcerer(20, 'subtle', 'heightened');
  const state = scene([`${me} C3`], ['ogre G3'], me, both(tough('ogre'), innate(me)));
  const change = { metamagic: { option: 'subtle' } };
  const { state: one } = take(state, 'spell:fire-bolt:ogre', { change });
  assert.equal(points(one, me), 0);
  assert.equal(points(take(until(one, me).state, 'spell:fire-bolt:ogre', { change }).state, me), 0, 'again on the next turn');
});

test('Sculpt Spells: friends the Evoker sees take nothing, one more than the level (page 83)', () => {
  const me = evoker(6);
  const state = scene([`${me} C3`, 'fighter G5'], ['ogre G3'], me, tough('ogre'));
  const option = find(state, 'spell:fireball');
  assert.deepEqual(option.choose.sculpt, { count: 4 });
  const { events } = take(state, option, { change: { area: { point: { x: 7.5, y: 2.5 } }, sculpt: ['fighter'] } });
  assert.equal(lost(events, 'fighter'), 0);
});

test('Overchannel: the highest dice, and from the second time on Necrotic damage (page 83)', () => {
  const me = evoker(14);
  const state = scene([`${me} C3`], ['ogre G3'], me, tough('ogre', me));
  const change = { area: { point: { x: 7.5, y: 2.5 } }, overchannel: true };
  const { state: one, events } = take(state, 'spell:fireball', { change, dice: [FAIL] });
  const rolled = (list) => only(list, 'damage')[0].parts[0].dice;
  assert.deepEqual(rolled(events), Array(8).fill(6));
  assert.equal(lost(events, me), 0);
  const { events: again } = take(later(one, me), 'spell:fireball', { change, dice: [FAIL] });
  assert.deepEqual(rolled(again), Array(8).fill(6));
  assert.equal(only(again, 'damage')[1].parts[0].dice.length, 6, '2d12 for each level of the slot');
  assert.ok(lost(again, me) >= 6);
});

test('Sorcerous Restoration: half the level in points on a Short Rest (page 66)', () => {
  const me = sorcerer(6, 'subtle', 'heightened');
  const state = scene([`${me} C3`], ['ogre G3'], me, (copy) => { copy.characters[me].state.uses_spent['sorcerer:sorcery-points'] = 5; });
  const { party } = shortRest({ [me]: state.characters[me] }, content.catalog, 1);
  assert.equal(party[me].state.uses_spent['sorcerer:sorcery-points'], 2);
});
