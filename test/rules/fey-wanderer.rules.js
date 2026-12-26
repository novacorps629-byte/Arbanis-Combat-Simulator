// The Fey Wanderer (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { duel, get, has, left, lost, sheet, take } from './duel.js';
import { hero, mage } from './heroes.js';

const ranger = (level) => hero('ranger', level, { wanted: ['fey-wanderer', 'longbow', 'persuasion'], name: `wanderer-${level}` });
const field = (level, foes = ['ogre D3'], more = {}) => duel([`${ranger(level)} C3`, 'guard C8'], foes, more);
const ids = (state) => legalOptions(state).map(({ id }) => id);
const bow = (state, on = 'ogre') => legalOptions(state).find(({ id }) => /^attack:(Longbow|Shortbow)/.test(id) && id.endsWith(`:${on}`));

test('Fey Wanderer Spells, by Ranger level', () => {
  const always = (level) => sheet(field(level), ranger(level)).spells.filter((x) => x.always_prepared).map(({ id }) => id);
  assert.ok(always(3).includes('charm-person') && !always(3).includes('misty-step'));
  assert.ok(always(5).includes('misty-step') && always(9).includes('summon-fey') && !always(9).includes('dimension-door'));
  assert.ok(always(13).includes('dimension-door') && always(17).includes('mislead'));
});

test('Dreadful Strikes: 1d4 Psychic for each creature hit, once per turn, and 1d6 from level 11', () => {
  const start = field(5, ['ogre H3', 'bandit H6']);
  const one = take(start, bow(start), { dice: [[20, 15], [8, 1], [4, 3]] });
  assert.match(JSON.stringify(one.events), /psychic/);
  const again = take(one.state, bow(one.state), { dice: [[20, 15], [8, 1]] });
  assert.doesNotMatch(JSON.stringify(again.events), /psychic/);
  assert.equal(lost(start, one, 'ogre') - lost(one.state, again, 'ogre'), 3);
  const other = take(one.state, bow(one.state, 'bandit'), { dice: [[20, 15], [8, 1], [4, 2]] });
  assert.match(JSON.stringify(other.events), /psychic/);
  const high = field(11, ['ogre H3']);
  assert.match(JSON.stringify(take(high, bow(high), { dice: [[20, 15], [8, 1], [6, 5]] }).events), /psychic/);
});

test('Otherworldly Glamour: the Wisdom modifier on every Charisma check, and on no other', () => {
  const state = field(3);
  const { modifiers, ability_checks: checks, proficiency_bonus: bonus } = viewOf(state, ranger(3));
  const extra = Math.max(1, modifiers.wis);
  assert.equal(checks.cha, modifiers.cha + extra);
  assert.equal(checks.wis, modifiers.wis);
  const skill = (id) => sheet(state, ranger(3)).skills.find((x) => x.skill === id);
  const spoken = ['deception', 'performance', 'persuasion'].filter((id) => skill(id).modifier === modifiers.cha + extra + bonus);
  assert.ok(spoken.length >= 1);
  assert.equal(skill('intimidation').modifier - (skill('intimidation').proficient_from ? bonus : 0), modifiers.cha + extra);
});

// A Wizard's Charm Person at the Ranger or someone else, who saves.
const charmer = mage(5, 'charm-person', 'hold-person');
const charm = (level, { at = ranger(level), answers, dice, more = [] } = {}) => {
  const start = duel([`${ranger(level)} C3`, 'guard C5'], [`${charmer} F3`, 'ogre F6', ...more], { turn: charmer });
  return { start, done: take(start, `spell:charm-person:${at}`, { dice, ...(answers ? { answers } : {}) }) };
};
// The longer question first: the shorter name is in both.
const twist = { 'Beguiling Twist: condition': 'frightened', 'Beguiling Twist': 'ogre' };

test('Beguiling Twist: a save against Charmed turns the magic on another creature', () => {
  // Advantage on the save, and Charm Person in a fight gives one more reason for it.
  const { done } = charm(7, { answers: twist, dice: [[20, 19], [20, 19], [20, 1]] });
  assert.ok(!has(done.state, ranger(7), 'charmed'));
  assert.ok(has(done.state, 'ogre', 'frightened'));
  assert.equal(get(done.state, ranger(7)).used.reaction, true);
  const effect = done.state.encounter.effects.find(({ target }) => target === 'ogre');
  assert.equal(effect.source, ranger(7));
  assert.equal(effect.repeat_save.ability, 'wis');
});

test('Beguiling Twist: a friend\'s save counts, the new target can save, and Charmed is the other choice', () => {
  const friend = charm(7, { at: 'guard', answers: { 'Beguiling Twist: condition': 'charmed', 'Beguiling Twist': 'ogre' }, dice: [[20, 19], [20, 19], [20, 1]] });
  assert.ok(has(friend.done.state, 'ogre', 'charmed'));
  const saved = charm(7, { answers: twist, dice: [[20, 19], [20, 19], [20, 20]] }).done;
  assert.ok(!has(saved.state, 'ogre', 'frightened'));
  assert.equal(get(saved.state, ranger(7)).used.reaction, true);
});

test('Beguiling Twist: not on a failed save, not against another condition, and not before level 7', () => {
  const failed = charm(7, { answers: {}, dice: [[20, 1], [20, 1]] }).done;
  assert.ok(!failed.asked.join().includes('Beguiling Twist'));
  const start = duel([`${ranger(7)} C3`], [`${charmer} F3`, 'ogre F6'], { turn: charmer });
  const held = take(start, `spell:hold-person:${ranger(7)}`, { dice: [[20, 20]] });
  assert.ok(!held.asked.join().includes('Beguiling Twist'));
  const low = charm(5, { answers: {}, dice: [[20, 19], [20, 19]] }).done;
  assert.ok(!low.asked.join().includes('Beguiling Twist'));
});

test('Fey Reinforcements: Summon Fey once without a slot, and without Concentration if you like', () => {
  const start = field(11);
  const done = take(start, 'spell:summon-fey:unbound:fuming:free').state;
  assert.equal(left(done, ranger(11), 'fey-reinforcements'), 0);
  assert.equal(sheet(done, ranger(11)).play.concentration ?? null, null);
  assert.ok(sheet(done, ranger(11)).play.spell_slots.every(({ spent }) => !spent));
  const bound = take(start, 'spell:summon-fey:mirthful').state;
  assert.equal(sheet(bound, ranger(11)).play.concentration, 'Summon Fey');
  assert.ok(!ids(field(9)).some((id) => id.includes('unbound') || (id.startsWith('spell:summon-fey') && id.endsWith(':free'))));
});

test('Misty Wanderer: Misty Step without a slot, and with a friend', () => {
  const start = duel([`${ranger(15)} C3`, 'guard C4'], ['ogre H3']);
  const free = ids(start).find((id) => id.startsWith('spell:misty-step') && id.includes('free'));
  const go = { change: { to: { x: 2, y: 7 } } };
  const both = take(start, free, { ...go, answers: { 'Misty Wanderer': 'guard' } });
  const uses = Math.max(1, viewOf(start, ranger(15)).modifiers.wis);
  assert.equal(left(both.state, ranger(15), 'misty-wanderer'), uses - 1);
  const { position: me } = get(both.state, ranger(15));
  const { position: friend } = get(both.state, 'guard');
  assert.deepEqual([me.x, me.y], [2, 7]);
  assert.ok(Math.max(Math.abs(me.x - friend.x), Math.abs(me.y - friend.y)) === 1);
  const alone = take(start, free, { ...go, answers: { 'Misty Wanderer': 'decline' } });
  assert.deepEqual(get(alone.state, 'guard').position, get(start, 'guard').position);
  const far = duel([`${ranger(15)} C3`, 'guard C6'], ['ogre H3']);
  assert.ok(!take(far, free, go).asked.join().includes('Misty Wanderer'));
  const low = duel([`${ranger(13)} C3`, 'guard C4'], ['ogre H3']);
  assert.ok(!ids(low).some((id) => id.startsWith('spell:misty-step') && id.includes('free')));
});
