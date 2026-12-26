// The Oath of Vengeance (P51), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { context, legalOptions } from '../../src/rules/fight.js';
import { duel, get, has, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const avenger = (level) => hero('paladin', level, { wanted: ['oath-of-vengeance', 'longsword', 'defense'], name: `avenger-${level}` });
const vow = (state, target) => take(state, `feature:paladin:vow-of-enmity:${target}`).state;
const swing = (state, target, dice) => take(state, `attack:Longsword:${target}`, dice ? { dice } : {});
const flying = (state, id) => engine.moverOf(state.encounter, context(state), get(state, id), { extra: 0 }).budgets.fly;
const modeOf = ({ events }) => only(events, 'attack')[0].mode;

test('Vow of Enmity: Advantage against one creature, for a use of Channel Divinity', () => {
  const me = avenger(5);
  const before = duel([`${me} C3`], ['ogre D3', 'knight D2']);
  assert.equal(modeOf(swing(before, 'ogre')), undefined);
  const state = vow(before, 'ogre');
  assert.equal(left(state, me, 'channel-divinity'), left(before, me, 'channel-divinity') - 1);
  assert.equal(modeOf(swing(state, 'ogre')), 'advantage');
  assert.equal(modeOf(swing(state, 'knight')), undefined);
  assert.equal(legalOptions(duel([`${me} C3`], ['ogre L3'])).some(({ id }) => id.includes('vow-of-enmity')), false, 'within 30 feet');
});

test('Vow of Enmity: it lasts a minute', () => {
  const me = avenger(3);
  const state = vow(duel([`${me} C3`], ['ogre D3']), 'ogre');
  const [{ ends }] = state.encounter.marks.filter(({ kind }) => kind === 'vowed');
  assert.deepEqual([ends.at, ends.of, ends.count], ['start', me, 10]);
});

test('Vow of Enmity: it moves on when the creature drops to 0 Hit Points', () => {
  const me = avenger(5);
  const before = duel([`${me} C3`], ['guard D3', 'ogre F5'], { change: (copy, find) => { find('guard').hp = 1; } });
  const done = take(vow(before, 'guard'), 'attack:Longsword:guard', { dice: [[20, 15], [20, 15], [8, 5]], answers: { 'Vow of Enmity': 'ogre' } });
  assert.deepEqual(done.state.encounter.marks.filter(({ kind }) => kind === 'vowed').map(({ on }) => on), ['ogre']);
  assert.equal(left(done.state, me, 'channel-divinity'), left(before, me, 'channel-divinity') - 1);
  const declined = take(vow(before, 'guard'), 'attack:Longsword:guard', { dice: [[20, 15], [20, 15], [8, 5]] });
  assert.equal(declined.state.encounter.marks.some(({ kind }) => kind === 'vowed'), false);
});

test('Relentless Avenger: an Opportunity Attack stops the target, and it moves half its Speed', () => {
  const me = avenger(7);
  const before = duel([`${me} C3`], ['guard D3'], { turn: 'guard' });
  const done = take(before, 'move:H3', { dice: [[20, 15], [8, 5]], answers: { 'opportunity:': 'Longsword', 'to C2': 'C2' } });
  assert.equal(only(done.events, 'attack')[0].hit, true);
  assert.ok(get(done.state, 'guard').position.x <= 4, 'it got no further');
  assert.equal(legalOptions(done.state).some(({ id }) => id.startsWith('move:') && id !== 'move:leave'), false, 'its Speed is 0');
  assert.deepEqual({ ...get(done.state, me).position }, { x: 2, y: 1 });
  const plain = avenger(6);
  const six = take(duel([`${plain} C3`], ['guard D3'], { turn: 'guard' }), 'move:H3', { dice: [[20, 15], [8, 5]], answers: { 'opportunity:': 'Longsword' } });
  assert.equal(get(six.state, 'guard').position.x, 7);
});

test('Soul of Vengeance: a melee attack back when the vowed creature attacks', () => {
  const me = avenger(15);
  const start = vow(duel([`${me} C3`, 'guard D2'], ['ogre D3']), 'ogre');
  let state = take(start, 'end-turn').state;
  state = take(state, 'end-turn').state;
  const done = take(state, 'attack:Greatclub:guard', { dice: [[20, 2], [20, 15], [20, 14], [8, 5]], answers: { 'Soul of Vengeance': 'Longsword' } });
  assert.deepEqual(only(done.events, 'attack').map(({ who }) => who), ['ogre', me]);
  assert.equal(get(done.state, me).used.reaction, true);
  assert.ok(lost(state, done, 'ogre') > 0);
  const unsworn = duel([`${me} C3`, 'guard D2'], ['ogre D3'], { turn: 'ogre' });
  assert.equal(take(unsworn, 'attack:Greatclub:guard').asked.join().includes('Soul of Vengeance'), false);
});

test('Avenging Angel: wings, and an aura that frightens', () => {
  const me = avenger(20);
  const before = duel([`${me} C3`], ['ogre F3', 'knight N9']);
  const { state } = take(before, 'feature:paladin:avenging-angel');
  assert.equal(get(state, me).used.bonus_action, true);
  assert.equal(flying(state, me), 60);
  const start = (d20) => take(state, 'end-turn', { dice: [[20, d20]] });
  const failed = start(1);
  assert.equal(has(failed.state, 'ogre', 'frightened'), true);
  assert.equal(only(failed.events, 'save')[0].dc, sheet(before, me).spellcasting[0].save_dc);
  assert.equal(has(start(20).state, 'ogre', 'frightened'), false);
  assert.equal(has(failed.state, 'knight', 'frightened'), false);
});

test('Avenging Angel: Advantage against whoever it frightened, until damage ends it', () => {
  const me = avenger(20);
  const on = take(duel([`${me} C3`], ['ogre D3']), 'feature:paladin:avenging-angel').state;
  const scared = take(on, 'end-turn', { dice: [[20, 1]] }).state;
  const mine = take(scared, 'end-turn').state;
  const done = swing(mine, 'ogre', [[20, 15], [20, 15], [8, 5]]);
  assert.equal(modeOf(done), 'advantage');
  assert.equal(has(done.state, 'ogre', 'frightened'), false);
});

test('Avenging Angel: once per Long Rest, or for a level 5 spell slot', () => {
  const me = avenger(20);
  const { state } = take(duel([`${me} C3`], ['ogre H3']), 'feature:paladin:avenging-angel');
  assert.equal(left(state, me, 'avenging-angel'), 0);
  const restored = take(state, 'feature:paladin:avenging-angel-restore').state;
  assert.equal(left(restored, me, 'avenging-angel'), 1);
});

test('its spells are always prepared', () => {
  const me = avenger(17);
  const spells = sheet(duel([`${me} C3`], ['ogre H3']), me).spells.map(({ id }) => id);
  for (const id of ['bane', 'hunters-mark', 'hold-person', 'misty-step', 'haste', 'protection-from-energy', 'banishment', 'dimension-door', 'hold-monster', 'scrying']) assert.ok(spells.includes(id), id);
});

test('Vow of Enmity: only with the Attack action', () => {
  const me = avenger(5);
  const vows = (state) => legalOptions(state).some(({ id }) => id.includes('vow-of-enmity'));
  const before = duel([`${me} C3`], ['ogre D3']);
  assert.equal(vows(before), true);
  assert.equal(vows(take(before, 'action:dash').state), false);
  assert.equal(vows(swing(before, 'ogre').state), true, 'also after the first of its attacks');
});

test('Avenging Angel: a save when an enemy starts its turn in the aura, and not when either walks up', () => {
  const me = avenger(20);
  const far = take(duel([`${me} C3`], ['ogre L3']), 'feature:paladin:avenging-angel').state;
  const saves = ({ events }) => only(events, 'save').length;
  assert.equal(saves(take(far, 'move:G3')), 0, 'the Paladin comes to it');
  const theirs = take(far, 'end-turn').state;
  const near = take(theirs, 'move:D3');
  assert.equal(saves(near), 0, 'it walks in');
  const round = take(near.state, 'end-turn').state;
  assert.equal(saves(take(round, 'end-turn', { dice: [[20, 1]] })), 1);
});
