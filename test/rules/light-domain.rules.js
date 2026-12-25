// The Light Domain (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions } from '../../src/rules/fight.js';
import { duel, get, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const cleric = (level) => hero('cleric', level, { wanted: ['light-domain', 'sacred-flame', 'toll-the-dead'], name: `light-${level}` });
const field = (level, foes = ['ogre D3'], more = {}) => duel([`${cleric(level)} C3`, 'guard C5'], foes, more);

test('Light Domain Spells, by Cleric level', () => {
  const always = (level) => sheet(field(level), cleric(level)).spells.filter((x) => x.always_prepared).map(({ id }) => id);
  assert.ok(['burning-hands', 'faerie-fire', 'scorching-ray', 'see-invisibility'].every((id) => always(3).includes(id)));
  assert.ok(!always(4).includes('fireball') && always(5).includes('fireball'));
  assert.ok(always(9).includes('flame-strike'));
});

test('Radiance of the Dawn: 2d10 plus the Cleric level to every enemy within 30 feet', () => {
  const start = field(5, ['ogre D3', 'bandit E5', 'bandit-captain L3']);
  const done = take(start, 'feature:cleric:radiance-of-the-dawn', { dice: [[10, 6], [10, 7], [20, 1], [20, 1]] });
  assert.equal(lost(start, done, 'ogre'), 18);
  assert.equal(lost(start, done, 'bandit-captain'), 0);
  assert.equal(lost(start, done, 'guard'), 0);
  assert.equal(left(start, cleric(5), 'channel-divinity') - left(done.state, cleric(5), 'channel-divinity'), 1);
  const saved = take(start, 'feature:cleric:radiance-of-the-dawn', { dice: [[10, 6], [10, 7], [20, 20], [20, 20]] });
  assert.equal(lost(start, saved, 'ogre'), 9);
});

test('Radiance of the Dawn ends magical Darkness', () => {
  const dark = hero('sorcerer', 5, { wanted: ['darkness'], name: 'dark-5' });
  const start = field(5, [`${dark} H3`], { turn: dark });
  const option = legalOptions(start).find(({ action }) => action.spell === 'darkness');
  const cast = take(start, option, { change: { area: { point: { x: 5, y: 3 } } } }).state;
  assert.equal(cast.encounter.zones.length, 1);
  const mine = take(cast, 'end-turn').state;
  const done = take(mine, { ...legalOptions(mine).find(({ kind }) => kind === 'end-turn'), id: 'dawn', kind: 'feature', action: { type: 'feature', id: cleric(5), feature: 'cleric:radiance-of-the-dawn', targets: [dark] } });
  assert.equal(done.state.encounter.zones.length, 0);
});

test('Warding Flare: Disadvantage for a Reaction, and Temporary Hit Points from level 6', () => {
  const swing = (level, answers, at = cleric(level)) => {
    const start = field(level, ['ogre D3', 'bandit D5'], { turn: at === 'guard' ? 'bandit' : 'ogre' });
    return { start, ...take(start, legal(start, at), { answers }) };
  };
  const legal = (state, at) => (at === 'guard' ? `attack:Scimitar:${at}` : `attack:Greatclub:${at}`);
  const flared = swing(5, { 'Warding Flare': 'use' });
  assert.equal(only(flared.events, 'attack')[0].mode, 'disadvantage');
  assert.equal(get(flared.state, cleric(5)).used.reaction, true);
  assert.equal(left(flared.start, cleric(5), 'warding-flare') - left(flared.state, cleric(5), 'warding-flare'), 1);
  assert.equal(flared.state.characters[cleric(5)].state.hp.temp, 0);
  assert.notEqual(only(swing(5, {}).events, 'attack')[0].mode, 'disadvantage');
  const better = swing(6, { 'Warding Flare': 'use' }, 'guard');
  assert.ok(get(better.state, 'guard').temp_hp >= 2);
});

test('Corona of Light: enemies within 60 feet save badly against fire and radiance', () => {
  const start = field(17);
  const dice = (state, option) => only(take(state, option).events, 'save')[0].dice.length;
  assert.equal(dice(start, 'spell:burning-hands'), 1);
  const lit = take(start, 'feature:cleric:corona-of-light').state;
  const next = take(take(lit, 'end-turn').state, 'end-turn').state;
  const mine = get(next, 'guard') && next.encounter.order[next.encounter.turn] === cleric(17) ? next : take(next, 'end-turn').state;
  assert.equal(dice(mine, 'spell:burning-hands'), 2);
  assert.equal(dice(mine, 'feature:cleric:radiance-of-the-dawn'), 2);
});
