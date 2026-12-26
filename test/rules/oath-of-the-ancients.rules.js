// The Oath of the Ancients (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { duel, get, has, hp, left, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const paladin = (level) => hero('paladin', level, { wanted: ['oath-of-the-ancients', 'longsword', 'defense'], name: `ancient-${level}` });
const ids = (state) => legalOptions(state).map(({ id }) => id);
const end = (state) => take(state, 'end-turn').state;

test('its spells are always prepared', () => {
  const known = (level) => sheet(duel([`${paladin(level)} C3`], ['ogre J3']), paladin(level)).spells.map(({ id }) => id);
  for (const [level, spells] of [[3, ['ensnaring-strike', 'speak-with-animals']], [5, ['misty-step', 'moonbeam']], [9, ['plant-growth', 'protection-from-energy']], [13, ['ice-storm', 'stoneskin']], [17, ['commune-with-nature', 'tree-stride']]]) {
    for (const id of spells) assert.ok(known(level).includes(id), id);
  }
});

test("Nature's Wrath: enemies within 15 feet are Restrained until they save", () => {
  const me = paladin(3);
  const before = duel([`${me} C3`], ['ogre D3', 'guard E6', 'knight J9']);
  const option = legalOptions(before).find(({ id }) => id.startsWith("feature:paladin:natures-wrath"));
  const done = take(before, option, { dice: [[20, 1], [20, 20]] }).state;
  assert.deepEqual(['ogre', 'guard', 'knight'].map((id) => has(done, id, 'restrained')), [true, false, false]);
  assert.equal(left(done, me, 'channel-divinity'), left(before, me, 'channel-divinity') - 1);
  assert.equal(get(done, me).used.action, true);
  const later = take(end(done), 'end-turn', { dice: [[20, 20]] }).state;
  assert.equal(has(later, 'ogre', 'restrained'), false);
});

test('Aura of Warding: Resistance to Necrotic, Psychic and Radiant damage in the aura', () => {
  const me = paladin(7);
  const state = duel([`${me} C3`, 'guard D4', 'bandit S9'], ['ogre J3']);
  const resists = (from, id) => ['necrotic', 'psychic', 'radiant', 'fire'].filter((type) => viewOf(from, id).defenses.resistances?.includes(type)).length;
  assert.deepEqual([me, 'guard', 'bandit', 'ogre'].map((id) => resists(state, id)), [3, 3, 0, 0]);
  assert.equal(resists(duel([`${paladin(6)} C3`], ['ogre J3']), paladin(6)), 0);
});

test('Undying Sentinel: 1 Hit Point and three times its level instead of 0, once', () => {
  const me = paladin(15);
  const start = duel([`${me} C3`], ['ogre D3'], { turn: 'ogre', change: (copy) => { copy.characters[me].state.hp.current = 3; } });
  const saved = take(start, `attack:Greatclub:${me}`, { dice: [[20, 19]], answers: { 'Undying Sentinel': 'use' } }).state;
  assert.equal(hp(saved, me), 46);
  assert.equal(left(saved, me, 'undying-sentinel'), 0);
  const down = take(start, `attack:Greatclub:${me}`, { dice: [[20, 19]] }).state;
  assert.equal(hp(down, me), 0, 'when it is turned down');
});

test('Elder Champion: 10 Hit Points a turn, spells as a Bonus Action, and worse saves in its aura', () => {
  const me = paladin(20);
  const before = duel([`${me} C3`], ['ogre D3'], { change: (copy) => { copy.characters[me].state.hp.current = 50; } });
  const state = take(before, 'feature:paladin:elder-champion').state;
  assert.equal(left(state, me, 'elder-champion'), 0);
  const next = take(end(state), 'end-turn').state;
  assert.equal(hp(next, me), 60);
  const quick = (from) => ids(from).filter((id) => id.startsWith('spell:') && id.includes(':bonus'));
  assert.ok(quick(next).length > 0);
  assert.equal(quick(before).length, 0);
  const option = (from) => legalOptions(from).find(({ id }) => id.startsWith('feature:paladin:natures-wrath'));
  const wrath = (from) => has(take(from, option(from), { dice: [[20, 20], [20, 1]] }).state, 'ogre', 'restrained');
  assert.deepEqual([wrath(before), wrath(state)], [false, true]);
});
