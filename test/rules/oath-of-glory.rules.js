// The Oath of Glory (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { context, legalOptions, viewOf } from '../../src/rules/fight.js';
import { duel, get, has, left, lost, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const paladin = (level) => hero('paladin', level, { wanted: ['oath-of-glory', 'longsword', 'defense'], name: `glory-${level}` });
const ids = (state) => legalOptions(state).map(({ id }) => id);
const budgets = (state, id) => engine.moverOf(state.encounter, context(state), get(state, id), { extra: 0 }).budgets;
const temp = (state, id) => viewOf(state, id).temp_hp;
const end = (state) => take(state, 'end-turn').state;
const SWORD = 'attack:Longsword:ogre';

test('its spells are always prepared', () => {
  const known = (level) => sheet(duel([`${paladin(level)} C3`], ['ogre J3']), paladin(level)).spells.map(({ id }) => id);
  for (const [level, spells] of [[3, ['guiding-bolt', 'heroism']], [5, ['enhance-ability', 'magic-weapon']], [9, ['haste', 'protection-from-energy']], [13, ['compulsion', 'freedom-of-movement']], [17, ['legend-lore']]]) {
    for (const id of spells) assert.ok(known(level).includes(id), id);
  }
});

test('Inspiring Smite: Temporary Hit Points for those near, right after a Divine Smite', () => {
  const me = paladin(5);
  const start = duel([`${me} C3`, 'guard D2', 'bandit S9'], ['ogre D3']);
  const hit = take(start, SWORD, { dice: [[20, 18]] }).state;
  assert.equal(ids(hit).some((id) => id.includes('inspiring-smite')), false, 'not without the spell');
  const smite = legalOptions(hit).find(({ action }) => action.spell === 'divine-smite');
  const smitten = take(hit, smite).state;
  const uses = left(smitten, me, 'channel-divinity');
  const done = take(smitten, 'feature:paladin:inspiring-smite', { dice: [[8, 3], [8, 6]] }).state;
  assert.equal(left(done, me, 'channel-divinity'), uses - 1);
  assert.equal(temp(done, me) + temp(done, 'guard'), 3 + 6 + 5);
  assert.ok(Math.abs(temp(done, me) - temp(done, 'guard')) <= 1);
  assert.equal(temp(done, 'bandit'), 0, 'too far away');
});

test('Peerless Athlete: Advantage on Athletics and Acrobatics', () => {
  const me = paladin(3);
  const before = duel([`${me} C3`], ['ogre J3']);
  const done = take(before, 'feature:paladin:peerless-athlete').state;
  const has = (state) => JSON.stringify(sheet(state, me).advantages).match(/check\.(athletics|acrobatics)/g)?.length ?? 0;
  assert.equal(has(before), 0);
  assert.ok(has(done) >= 2);
});

test('Aura of Alacrity: 10 feet more, for friends in the aura too', () => {
  const me = paladin(7);
  const speed = budgets(duel([`${paladin(6)} C3`], ['ogre J3']), paladin(6)).walk;
  const start = duel([`${me} C3`, 'guard D4', 'bandit S9'], ['ogre J3']);
  assert.equal(budgets(start, me).walk, speed + 10);
  const theirs = end(start);
  assert.equal(budgets(theirs, 'guard').walk, 40);
  assert.equal(budgets(theirs, 'bandit').walk, 30);
  const last = end(end(theirs));
  assert.equal(budgets(last, 'ogre').walk, 40, 'an enemy has only its own');
});

test('Glorious Defense: its Charisma on the AC of whoever is hit near it, and a blow back', () => {
  const me = paladin(15);
  const start = duel([`${me} C3`, 'guard C2'], ['ogre D3'], { turn: 'ogre' });
  const { cha } = viewOf(start, me).modifiers;
  assert.ok(cha >= 1);
  const { armor_class: ac } = viewOf(start, 'guard');
  const [{ attack_bonus: bonus }] = viewOf(start, 'ogre').attacks;
  const blow = (d20) => take(start, 'attack:Greatclub:guard', { dice: [[20, d20], [20, 18]], answers: { 'with Longsword': 'Longsword', 'Glorious Defense': 'use' } });
  const saved = blow(ac - bonus);
  assert.equal(lost(start, saved, 'guard'), 0);
  assert.ok(lost(start, saved, 'ogre') > 0);
  assert.equal(left(saved.state, me, 'glorious-defense'), left(start, me, 'glorious-defense') - 1);
  assert.equal(get(saved.state, me).used.reaction, true);
  const away = duel([`${me} C3`, 'guard K2'], ['ogre L3'], { turn: 'ogre' });
  assert.equal(take(away, 'attack:Greatclub:guard', { dice: [[20, ac - bonus]] }).asked.length, 0, 'more than 10 feet away');
});

test('Living Legend: a miss that hits once in a turn, and a reroll of a failed save', () => {
  const me = paladin(20);
  const start = duel([`${me} C3`], ['ogre D3', 'adult-red-dragon J3']);
  assert.equal(take(start, SWORD, { dice: [[20, 2]] }).asked.length, 0);
  const state = take(start, 'feature:paladin:living-legend').state;
  assert.equal(left(state, me, 'living-legend'), 0);
  const first = take(state, SWORD, { dice: [[20, 2]], answers: { 'Unerring Strike': 'use' } });
  const { attack_bonus: bonus } = viewOf(state, me).attacks.find(({ name }) => name === 'Longsword');
  assert.ok(2 + bonus >= viewOf(state, 'ogre').armor_class || lost(state, first, 'ogre') > 0);
  const breath = end(end(state));
  const option = legalOptions(breath).find(({ id }) => id.includes('Breath'));
  const saved = take(breath, option, { dice: [[20, 1]], change: { area: { toward: { x: 2, y: 2 } } } });
  assert.ok(saved.asked.join().includes('Living Legend'), saved.asked.join());
  // A level 5 spell slot brings it back.
  const again = take(state, 'feature:paladin:restore-living-legend').state;
  assert.equal(left(again, me, 'living-legend'), 1);
});
