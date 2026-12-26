// The Celestial Patron (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { content } from './arena.js';
import { duel, get, has, hp, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const warlock = (level) => hero('warlock', level, { wanted: ['celestial-patron', 'eldritch-blast', 'sacred-flame', 'burning-hands'], name: `celestial-${level}` });
const field = (level, foes = ['ogre D3'], more = {}) => duel([`${warlock(level)} C3`, 'guard C5'], foes, more);
const cha = (state, level) => viewOf(state, warlock(level)).modifiers.cha;
const wound = (level, to = 5) => (copy) => { copy.characters[warlock(level)].state.hp.current = to; };
const temp = (state, id) => viewOf(state, id).temp_hp;

test('Celestial Spells, by Warlock level', () => {
  const always = (level) => sheet(field(level), warlock(level)).spells.filter((x) => x.always_prepared).map(({ id }) => id);
  assert.ok(['aid', 'cure-wounds', 'guiding-bolt', 'lesser-restoration'].every((id) => always(3).includes(id)));
  assert.ok(!always(4).includes('revivify') && always(5).includes('revivify') && always(9).includes('summon-celestial'));
  assert.ok(['light', 'sacred-flame'].every((id) => sheet(field(3), warlock(3)).spells.some((x) => x.id === id)));
});

test('Healing Light: a pool of d6s, one more than the level, up to the Charisma modifier at once', () => {
  const start = field(5, ['ogre D3'], { change: wound(5) });
  assert.equal(left(start, warlock(5), 'healing-light'), 6);
  const most = cha(start, 5);
  const done = take(start, `feature:warlock:healing-light:${warlock(5)}`, { dice: Array(most).fill([6, 4]) });
  assert.equal(hp(done.state, warlock(5)), 5 + 4 * most);
  assert.equal(left(done.state, warlock(5), 'healing-light'), 6 - most);
  assert.equal(get(done.state, warlock(5)).used.bonus_action, true);
  const option = legalOptions(start).find(({ id }) => id.startsWith('feature:warlock:healing-light'));
  assert.throws(() => take(start, option, { change: { amount: most + 1 } }));
  assert.ok(!legalOptions(field(5)).some(({ id }) => id.startsWith('feature:warlock:healing-light')), 'nobody is hurt');
});

test('Radiant Soul: Radiant and Fire damage is higher by the Charisma modifier, for one target once a turn', () => {
  const burn = (level) => {
    const start = field(level, ['ogre D3']);
    return { start, done: take(start, 'spell:sacred-flame', { dice: [[20, 1], [8, 5], [8, 5]] }) };
  };
  const six = burn(6);
  assert.equal(lost(six.start, six.done, 'ogre'), 10 + cha(six.start, 6));
  const five = burn(5);
  assert.equal(lost(five.start, five.done, 'ogre'), 10);
  assert.ok(viewOf(six.start, warlock(6)).defenses.resistances.includes('radiant'));
  assert.ok(get(six.done.state, warlock(6)).features_used.includes('Radiant Soul'));
});

test('Radiant Soul: an area gives the extra damage to one creature only, and Force damage gets none', () => {
  // Burning Hands isn't on the Warlock's list, so it is written in by hand.
  const who = hero('warlock', 6, { wanted: ['celestial-patron', 'eldritch-blast'], name: 'burning-6' });
  const build = structuredClone(content.characters.get(who));
  for (const key in build.choices) if (key.startsWith('class') && key.endsWith('#prepared')) build.choices[key] = ['burning-hands'];
  content.characters.set(who, build);
  const start = duel([`${who} C3`, 'guard C5'], ['bandit D3', 'bandit E3']);
  const cast = legalOptions(start).find(({ action }) => action.spell === 'burning-hands');
  assert.ok(cast);
  const done = take(start, cast, { dice: [[6, 3], [6, 3], [6, 3], [20, 1], [20, 1]] });
  const [a, b] = ['bandit-1', 'bandit-2'].map((id) => lost(start, done, id));
  assert.ok(a > 0 && b > 0);
  assert.equal(Math.abs(a - b), viewOf(start, who).modifiers.cha);
  const blast = take(start, 'spell:eldritch-blast');
  assert.ok(!get(blast.state, who).features_used.includes('Radiant Soul'));
});

test('Celestial Resilience: Temporary Hit Points after the Long Rest, for others too', () => {
  const start = field(10, ['ogre D3']);
  assert.equal(temp(start, warlock(10)), 10 + cha(start, 10));
  assert.equal(temp(field(9), warlock(9)), 0);
  const friend = hero('fighter', 5);
  const pair = duel([`${warlock(10)} C3`, `${friend} C5`], ['ogre D3']);
  assert.equal(temp(pair, friend), 5 + cha(pair, 10));
});

test('Searing Vengeance: up again instead of a Death Saving Throw, with a burst', () => {
  const who = warlock(14);
  const down = (copy) => { const { state } = copy.characters[who]; state.hp.current = 0; state.conditions = ['unconscious', 'prone']; };
  const start = duel([`guard C5`, `${who} C3`], ['ogre D3', 'bandit N3'], { change: down });
  const done = take(start, 'end-turn', { answers: { 'Searing Vengeance': 'use' }, dice: [[8, 3], [8, 4]] });
  assert.equal(hp(done.state, who), Math.floor(viewOf(start, who).max_hp / 2));
  assert.equal(lost(start, done, 'ogre'), 7 + cha(start, 14));
  assert.ok(has(done.state, 'ogre', 'blinded') && !has(done.state, who, 'prone'));
  assert.equal(left(done.state, who, 'searing-vengeance'), 0);
  assert.equal(only(done.events, 'death-save').length, 0);
  const ended = take(done.state, 'end-turn');
  assert.ok(!has(ended.state, 'ogre', 'blinded'));
  assert.equal(lost(start, done, 'bandit'), 0);
  const not = take(start, 'end-turn');
  assert.equal(only(not.events, 'death-save').length, 1);
  assert.equal(left(not.state, who, 'searing-vengeance'), 1);
});
