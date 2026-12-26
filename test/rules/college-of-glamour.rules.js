// The College of Glamour (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions } from '../../src/rules/fight.js';
import { duel, get, has, left, lost, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const bard = (level) => hero('bard', level, { wanted: ['college-of-glamour', 'vicious-mockery', 'hideous-laughter', 'healing-word'], name: `glamour-${level}` });
const field = (level, foes = ['ogre D3'], more = {}) => duel([`${bard(level)} C3`, 'guard C5'], foes, more);
const ids = (state) => legalOptions(state).map(({ id }) => id);

test('Beguiling Magic: a creature is Charmed or Frightened after an Enchantment spell with a slot', () => {
  const me = bard(3);
  const start = field(3, ['bandit D3', 'ogre E5']);
  const cast = (answers) => take(start, 'spell:charm-person:bandit', { dice: [[20, 1], [20, 1], [20, 1]], answers }).state;
  const done = cast({ frightened: 'frightened', ogre: 'ogre' });
  assert.equal(has(done, 'ogre', 'frightened'), true);
  assert.equal(left(done, me, 'beguiling-magic'), 0);
  assert.equal(has(cast({}), 'ogre', 'frightened'), false);
  const mocked = take(start, 'spell:vicious-mockery:bandit');
  assert.ok(!mocked.asked.join().includes('Beguiling'), 'not after a cantrip');
});

test('Mantle of Inspiration: twice the die in Temporary Hit Points, and a move without a blow', () => {
  const start = field(5);
  const done = take(start, 'feature:bard:mantle-of-inspiration', { dice: [[8, 6]], answers: { 'Mantle of Inspiration': 'yes' } }).state;
  assert.equal(get(done, 'guard').temp_hp, 12);
  assert.equal(get(done, 'guard').used.reaction, true);
  assert.equal(done.characters[bard(5)].state.hp.temp, 0);
  assert.equal(left(start, bard(5), 'bardic-inspiration') - left(done, bard(5), 'bardic-inspiration'), 1);
});

test('Mantle of Majesty: Command as a Bonus Action, again and again, with Concentration', () => {
  const me = bard(6);
  const start = field(6);
  const command = (state) => ids(state).find((id) => id.startsWith('spell:command') && id.includes(':free'));
  assert.ok(command(start));
  const done = take(start, command(start), { dice: [[20, 1]] }).state;
  assert.equal(get(done, me).used.bonus_action, true);
  assert.equal(get(done, me).used.action, false);
  assert.equal(left(done, me, 'mantle-of-majesty'), 0);
  assert.equal(done.characters[me].state.concentration, 'Mantle of Majesty');
  assert.equal(command(done), undefined);
  let next = done;
  do next = take(next, 'end-turn').state; while (next.encounter.order[next.encounter.turn] !== me);
  assert.ok(command(next));
  const other = take(next, 'spell:bane', { dice: [[20, 1]] }).state;
  assert.equal(sheet(other, me).toggles.some(({ key, active }) => active && key.endsWith(':mantle-of-majesty')), false);
  assert.equal(command(field(5)), undefined);
});

test('Unbreakable Majesty: the first hit of a turn misses, unless the attacker saves', () => {
  const me = bard(14);
  const start = duel([`${me} C3`], ['ogre D3']);
  const proud = take(take(start, 'feature:bard:unbreakable-majesty').state, 'end-turn').state;
  const blow = (state, save) => take(state, `attack:Greatclub:${me}`, { dice: [[20, 18], [20, save]] });
  assert.equal(lost(proud, blow(proud, 1), me), 0);
  assert.ok(lost(proud, blow(proud, 20), me) > 0);
  const plain = take(start, 'end-turn').state;
  assert.ok(lost(plain, blow(plain, 1), me) > 0);
});
