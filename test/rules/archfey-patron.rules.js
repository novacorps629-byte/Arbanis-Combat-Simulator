// The Archfey Patron (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { duel, get, has, hp, left, lost, sheet, take } from './duel.js';
import { hero, mage } from './heroes.js';

const warlock = (level) => hero('warlock', level, { wanted: ['archfey-patron', 'eldritch-blast', 'hold-person', 'sleep'], name: `archfey-${level}` });
const field = (level, foes = ['ogre D3'], more = {}) => duel([`${warlock(level)} C3`, 'guard H9'], foes, more);
const weak = (level, to) => (copy) => { copy.characters[warlock(level)].state.hp.current = to; };
const step = (state, to = 'C8', more = {}) => {
  const option = legalOptions(state).find(({ action }) => action.spell === 'misty-step' && action.free);
  assert.ok(option, 'a Misty Step without a slot');
  const [x, y] = [to.charCodeAt(0) - 65, Number(to.slice(1)) - 1];
  return take(state, option, { ...more, change: { to: { x, y } } });
};

test('Archfey Spells, by Warlock level', () => {
  const always = (level) => sheet(field(level), warlock(level)).spells.filter((x) => x.always_prepared).map(({ id }) => id);
  assert.ok(['calm-emotions', 'faerie-fire', 'misty-step', 'phantasmal-force', 'sleep'].every((id) => always(3).includes(id)));
  assert.ok(!always(3).includes('blink') && always(5).includes('blink') && always(9).includes('seeming'));
});

test('Steps of the Fey: Misty Step without a slot, with Temporary Hit Points', () => {
  const start = field(3);
  const uses = Math.max(1, viewOf(start, warlock(3)).modifiers.cha);
  assert.equal(left(start, warlock(3), 'steps-of-the-fey'), uses);
  const done = step(start, 'C8', { answers: { 'Steps of the Fey': 'refreshing' }, dice: [[10, 7]] });
  assert.equal(viewOf(done.state, warlock(3)).temp_hp, 7);
  assert.equal(left(done.state, warlock(3), 'steps-of-the-fey'), uses - 1);
  assert.deepEqual([get(done.state, warlock(3)).position.y, get(done.state, warlock(3)).used.bonus_action], [7, true]);
  assert.ok(done.asked.every((text) => !text.includes('Dreadful') && !text.includes('Disappearing')), 'those come at level 6');
});

test('Taunting Step: Disadvantage against anyone else for who fails the save', () => {
  const start = field(3);
  const say = { answers: { 'Steps of the Fey': 'taunting' } };
  const failed = step(start, 'C8', { ...say, dice: [[20, 1]] });
  const saved = step(start, 'C8', { ...say, dice: [[20, 20]] });
  const taunted = ({ state }) => state.encounter.marks.filter((m) => m.label === 'Steps of the Fey: Taunting Step' && m.on === 'ogre');
  assert.equal(taunted(failed).length, 1);
  assert.equal(taunted(failed)[0].modifier.spares_source, true);
  assert.equal(taunted(saved).length, 0);
});

test('Dreadful Step: 2d10 Psychic beside the space it left, and Disappearing Step until it acts', () => {
  const start = field(6);
  const dread = step(start, 'C8', { answers: { 'Steps of the Fey': 'dreadful-left' }, dice: [[20, 1], [10, 6], [10, 5]] });
  assert.equal(lost(start, dread, 'ogre'), 11);
  const far = step(field(6, ['ogre D3', 'bandit D8']), 'C8', { answers: { 'Steps of the Fey': 'dreadful-here' }, dice: [[20, 1], [10, 6], [10, 5]] });
  assert.equal(hp(far.state, 'bandit'), 500 - 11);
  assert.equal(hp(far.state, 'ogre'), 500);
  const gone = step(start, 'C8', { answers: { 'Steps of the Fey': 'disappearing' } });
  assert.ok(has(gone.state, warlock(6), 'invisible'));
  const blast = take(gone.state, 'spell:eldritch-blast');
  assert.ok(!has(blast.state, warlock(6), 'invisible'));
});

test('Misty Escape: away as a Reaction to damage, from level 6', () => {
  const hit = (level) => {
    const start = field(level, ['ogre D3'], { turn: 'ogre', change: weak(level, 30) });
    return { start, done: take(start, `attack:Greatclub:${warlock(level)}`, { dice: [[20, 15], [8, 2], [8, 2]], answers: { 'Misty Escape': 'use', 'Steps of the Fey': 'refreshing', 'Come back': ':2,1' } }) };
  };
  const { start, done } = hit(6);
  const me = get(done.state, warlock(6));
  assert.equal(me.used.reaction, true);
  assert.notDeepEqual(me.position, get(start, warlock(6)).position);
  assert.equal(left(done.state, warlock(6), 'steps-of-the-fey'), left(start, warlock(6), 'steps-of-the-fey') - 1);
  assert.equal(get(hit(5).done.state, warlock(5)).used.reaction, false);
});

test('Beguiling Defenses: half the damage, and as much for the attacker if it fails its save', () => {
  const start = field(10, ['ogre D3'], { turn: 'ogre' });
  const how = { dice: [[20, 15], [8, 5], [8, 6], [20, 1]], answers: { 'Beguiling Defenses': 'use' } };
  const done = take(start, `attack:Greatclub:${warlock(10)}`, how);
  const taken = lost(start, done, warlock(10));
  assert.equal(taken, 7, 'half of 2d8 + 4 = 15');
  assert.equal(lost(start, done, 'ogre'), 7);
  assert.equal(left(done.state, warlock(10), 'beguiling-defenses'), 0);
  const saved = take(start, `attack:Greatclub:${warlock(10)}`, { ...how, dice: [...how.dice.slice(0, 3), [20, 20]] });
  assert.equal(lost(start, saved, 'ogre'), 0);
  assert.ok(viewOf(start, warlock(10)).condition_immunities.includes('charmed'));
  assert.ok(!viewOf(field(9), warlock(9)).condition_immunities.includes('charmed'));
});

test('Beguiling Defenses: against the attack roll of a spell too', () => {
  const foe = mage(5, 'fire-bolt');
  const start = duel([`${warlock(10)} C3`], [`${foe} H3`], { turn: foe });
  const done = take(start, 'spell:fire-bolt', { dice: [[20, 15], [10, 8], [10, 6], [20, 1]], answers: { 'Beguiling Defenses': 'use' } });
  assert.equal(lost(start, done, warlock(10)), 7);
  assert.equal(lost(start, done, foe), 7);
});

test('Bewitching Magic: a free Misty Step after an Enchantment or Illusion spell', () => {
  const start = field(14, ['bandit D3']);
  const cast = legalOptions(start).find(({ action }) => action.spell === 'hold-person' && !action.free);
  assert.ok(cast);
  const done = take(start, cast, { answers: { 'Bewitching Magic': 'use', 'Steps of the Fey': 'refreshing', 'Come back': ':2,1' } });
  assert.notDeepEqual(get(done.state, warlock(14)).position, get(start, warlock(14)).position);
  assert.equal(left(done.state, warlock(14), 'steps-of-the-fey'), left(start, warlock(14), 'steps-of-the-fey'));
  assert.equal(get(done.state, warlock(14)).used.bonus_action, false);
  const blast = take(start, 'spell:eldritch-blast');
  assert.ok(!blast.asked.some((text) => text.includes('Bewitching')));
});
