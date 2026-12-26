// The Trickery Domain (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { duel, get, left, lost, sheet, take } from './duel.js';
import { changed } from './arena.js';
import { hero } from './heroes.js';

const cleric = (level) => hero('cleric', level, { wanted: ['trickery-domain', 'sacred-flame', 'guiding-bolt', 'inflict-wounds', 'cure-wounds', 'toll-the-dead'], name: `trickster-${level}` });
const field = (level, foes = ['ogre D3'], more = {}) => duel([`${cleric(level)} C3`, 'guard C8'], foes, more);
const ids = (state) => legalOptions(state).map(({ id }) => id);
const doubleOf = (state) => state.encounter.zones.find(({ double }) => double);
const make = (state, x, y, more = {}) => take(state, 'feature:cleric:invoke-duplicity', { change: { to: { x, y } }, ...more });
const melee = (state, on) => legalOptions(state).find(({ id }) => /^attack:(Mace|Quarterstaff|Unarmed Strike|Club|Warhammer)/.test(id) && id.endsWith(`:${on}`));
// The Cleric's next turn, with nobody else doing anything.
const round = (state) => { let now = state; do now = take(now, 'end-turn').state; while (!now.encounter.order[now.encounter.turn].startsWith('trickster')); return now; };

test('Trickery Domain Spells, by Cleric level', () => {
  const always = (level) => sheet(field(level), cleric(level)).spells.filter((x) => x.always_prepared).map(({ id }) => id);
  assert.ok(['charm-person', 'disguise-self', 'invisibility', 'pass-without-trace'].every((id) => always(3).includes(id)));
  assert.ok(!always(3).includes('hypnotic-pattern') && always(5).includes('hypnotic-pattern'));
  assert.ok(always(7).includes('dimension-door') && always(9).includes('modify-memory'));
});

test('Blessing of the Trickster: Advantage on Stealth, on one creature at a time', () => {
  const start = duel([`${cleric(3)} C3`, 'guard C5'], ['ogre H3']);
  const mine = take(start, `feature:cleric:blessing-of-the-trickster:${cleric(3)}`).state;
  assert.ok(viewOf(mine, cleric(3)).advantages.includes('check.stealth'));
  assert.equal(get(mine, cleric(3)).used.action, true);
  const next = take(round(mine), 'feature:cleric:blessing-of-the-trickster:guard').state;
  assert.ok(viewOf(next, 'guard').advantages.includes('check.stealth'));
  assert.ok(!viewOf(next, cleric(3)).advantages.includes('check.stealth'));
  assert.ok(!ids(start).includes('feature:cleric:blessing-of-the-trickster:ogre'));
});

test('Invoke Duplicity: a Bonus Action and a use of Channel Divinity, for an illusion within 30 feet', () => {
  const start = field(3);
  const { state } = make(start, 5, 2);
  assert.deepEqual(doubleOf(state).point, { x: 5, y: 2 });
  assert.equal(get(state, cleric(3)).used.bonus_action, true);
  assert.equal(left(state, cleric(3), 'channel-divinity'), left(start, cleric(3), 'channel-divinity') - 1);
  assert.throws(() => make(start, 9, 2), 'farther than 30 feet');
  assert.throws(() => make(start, 3, 2), 'where the ogre is');
  assert.ok(!ids(start).some((id) => id.includes('move-duplicity') || id.includes('end-duplicity')));
});

test('Invoke Duplicity: Advantage while both are beside the target, and not otherwise', () => {
  const start = field(3);
  const beside = make(start, 5, 2).state;
  const hit = take(beside, melee(beside, 'ogre'), { dice: [[20, 2], [20, 19]] });
  assert.ok(lost(beside, hit, 'ogre') > 0, 'the better of two dice');
  const away = make(start, 5, 7).state;
  const miss = take(away, melee(away, 'ogre'), { dice: [[20, 2], [20, 19]] });
  assert.equal(lost(away, miss, 'ogre'), 0);
  const blind = changed(beside, (copy) => { get(copy, 'ogre').conditions = ['blinded', 'prone']; });
  assert.ok(viewOf(blind, 'ogre').conditions.includes('blinded'));
  assert.doesNotMatch(JSON.stringify(take(blind, melee(blind, 'ogre'), { dice: [[20, 19], [20, 19]] }).events), /Invoke Duplicity/);
});

test('Invoke Duplicity: spells from the illusion\'s space, with the Cleric\'s own eyes', () => {
  const start = field(5, ['ogre M3']);
  assert.ok(!ids(start).some((id) => id.startsWith('spell:inflict-wounds') && id.includes('ogre')));
  const { state } = make(start, 8, 2);
  // Forty feet more and the illusion is beside it.
  const near = take(round(state), 'feature:cleric:move-duplicity', { change: { to: { x: 11, y: 2 } } }).state;
  const id = ids(near).find((x) => x.startsWith('spell:inflict-wounds:ogre') && x.endsWith('from-illusion'));
  assert.ok(id);
  const done = take(near, id, { dice: [[20, 1]] });
  assert.ok(lost(near, done, 'ogre') > 0);
  assert.deepEqual(get(done.state, cleric(5)).position, get(near, cleric(5)).position);
  assert.ok(!ids(near).some((x) => x.endsWith('from-illusion') && x.startsWith('spell:guiding-bolt')), 'it reaches that far itself');
});

test('Invoke Duplicity: moves 30 feet, no farther than 120 from the Cleric', () => {
  const { state } = make(field(3, ['ogre H8']), 5, 2);
  const next = round(state);
  assert.deepEqual(doubleOf(take(next, 'feature:cleric:move-duplicity', { change: { to: { x: 11, y: 2 } } }).state).point, { x: 11, y: 2 });
  assert.throws(() => take(next, 'feature:cleric:move-duplicity', { change: { to: { x: 12, y: 2 } } }));
});

test('Invoke Duplicity: ends after a minute, when told to, and when the Cleric is Incapacitated', () => {
  let { state } = make(field(3, ['ogre M8']), 5, 2);
  assert.equal(doubleOf(take(state, 'feature:cleric:end-duplicity').state), undefined);
  const stunned = changed(state, (copy) => { copy.characters[cleric(3)].state.conditions = ['stunned']; });
  assert.equal(doubleOf(take(stunned, 'end-turn').state), undefined);
  for (let i = 0; i < 9; i++) state = round(state);
  assert.ok(doubleOf(state));
  state = round(state);
  assert.equal(doubleOf(state), undefined);
  assert.ok(!state.encounter.marks.some(({ kind }) => kind === 'doubled'));
});

test('Trickster\'s Transposition: changes places with the illusion, from level 6', () => {
  const start = field(6);
  const { state } = make(start, 6, 7, { answers: { "Trickster's Transposition": 'use' } });
  assert.deepEqual(get(state, cleric(6)).position, { x: 6, y: 7 });
  assert.deepEqual(doubleOf(state).point, { x: 2, y: 2 });
  assert.ok(!make(field(5), 6, 7).asked.join().includes('Transposition'));
});

test('Improved Duplicity: Advantage for friends too, and healing when the illusion ends', () => {
  const hurt = (copy) => { copy.characters[cleric(17)].state.hp.current = 20; };
  const start = duel([`${cleric(17)} C8`, 'guard C3'], ['ogre D3'], { change: hurt });
  const { state } = make(start, 5, 3);
  const ended = take(state, 'feature:cleric:end-duplicity').state;
  assert.equal(viewOf(ended, cleric(17)).hp, 37);
  let now = state;
  while (now.encounter.order[now.encounter.turn] !== 'guard') now = take(now, 'end-turn').state;
  const strike = legalOptions(now).find(({ id }) => id.startsWith('attack:') && id.endsWith(':ogre'));
  const done = take(now, strike, { dice: [[20, 2], [20, 19]] });
  assert.ok(lost(now, done, 'ogre') > 0);
});
