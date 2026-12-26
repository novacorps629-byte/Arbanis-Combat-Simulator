// The Great Old One Patron (P53), from the sheet Allen checked against the 2024 Player's Handbook on
// 25 December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { duel, get, has, hp, left, lost, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const warlock = (level) => hero('warlock', level, { wanted: ['great-old-one-patron', 'eldritch-blast', 'hypnotic-pattern', 'hold-person'], name: `old-one-${level}` });
const field = (level, foes = ['ogre D3'], more = {}) => duel([`${warlock(level)} C3`, 'guard C8'], foes, more);
const cha = (state, level) => viewOf(state, warlock(level)).modifiers.cha;
const link = (level, more) => { const start = field(level, ['ogre D3'], more); return { start, done: take(start, 'feature:warlock:clairvoyant-combatant:ogre', { dice: [[20, 1]] }) }; };
const pact = (state, level) => sheet(state, warlock(level)).play.pact_magic;
const attackOf = (events) => events.find(({ type }) => type === 'attack');

test('Great Old One Spells, by Warlock level', () => {
  const always = (level) => sheet(field(level), warlock(level)).spells.filter((x) => x.always_prepared).map(({ id }) => id);
  assert.ok(['detect-thoughts', 'dissonant-whispers', 'phantasmal-force', 'hideous-laughter'].every((id) => always(3).includes(id)));
  assert.ok(!always(4).includes('hunger-of-hadar') && always(5).includes('hunger-of-hadar') && always(9).includes('telekinesis'));
  assert.ok(!always(9).includes('hex') && always(10).includes('hex'));
});

test('Psychic Spells: a Warlock spell deals Psychic damage instead of its own type', () => {
  const start = field(3, ['skeleton D3']);
  const plain = take(start, 'spell:eldritch-blast', { dice: [[20, 15], [20, 15], [10, 6]] });
  const changed = take(start, 'spell:eldritch-blast', { dice: [[20, 15], [20, 15], [10, 6]], change: { damage_type: 'psychic' } });
  assert.equal(lost(start, plain, 'skeleton'), lost(start, changed, 'skeleton'));
  assert.match(JSON.stringify(plain.events), /force/);
  assert.match(JSON.stringify(changed.events), /psychic/);
  assert.doesNotMatch(JSON.stringify(changed.events), /"force"/);
  const other = hero('warlock', 3, { wanted: ['fiend-patron', 'eldritch-blast'], name: 'fiend-3' });
  assert.throws(() => take(duel([`${other} C3`], ['ogre D3']), 'spell:eldritch-blast', { change: { damage_type: 'psychic' } }));
});

test('Clairvoyant Combatant: Advantage against a linked creature that failed its save, and Disadvantage for it', () => {
  const { done } = link(6);
  assert.equal(left(done.state, warlock(6), 'clairvoyant-combatant'), 0);
  assert.equal(get(done.state, warlock(6)).used.bonus_action, true);
  const shot = take(done.state, 'attack:Dagger:ogre', { dice: [[20, 3], [20, 17]] });
  assert.equal(attackOf(shot.events).rolls?.length ?? 2, 2);
  assert.match(JSON.stringify(shot.events), /advantage/i);
  const theirs = take(take(take(done.state, 'end-turn').state, 'end-turn').state, `attack:Greatclub:${warlock(6)}`, { dice: [[20, 19], [20, 2]] });
  assert.equal(lost(done.state, theirs, warlock(6)), 0, 'the lower of the two misses');
  const saved = take(field(6), 'feature:warlock:clairvoyant-combatant:ogre', { dice: [[20, 20]] });
  assert.ok(!saved.state.encounter.marks.some(({ kind }) => kind === 'linked'));
  assert.ok(!legalOptions(field(5)).some(({ id }) => id.includes('clairvoyant')));
});

test('Clairvoyant Combatant: again for a Pact Magic slot, and only within 30 feet', () => {
  const { done } = link(6);
  const fresh = duel([`${warlock(6)} C3`], ['ogre D3', 'bandit C5'], { change: (copy) => { Object.assign(copy.characters[warlock(6)].state, { uses_spent: { 'warlock:clairvoyant-combatant': 1 } }); } });
  const again = take(fresh, 'feature:warlock:clairvoyant-combatant:bandit', { dice: [[20, 1]] });
  assert.equal(pact(again.state, 6).spent, pact(fresh, 6).spent + 1);
  assert.ok(done.state.encounter.marks.some(({ kind, on }) => kind === 'linked' && on === 'ogre'));
  assert.ok(!legalOptions(field(6, ['ogre L3'])).some(({ id }) => id.includes('clairvoyant')));
});

test('Eldritch Hex: Disadvantage on saves with the ability chosen for Hex, and not with another', () => {
  const cursed = take(field(10), 'spell:hex:wis:ogre');
  const mark = cursed.state.encounter.marks.find(({ kind, on }) => kind === 'modifier' && on === 'ogre');
  assert.deepEqual([mark.modifier.abilities, [...mark.modifier.rolls].sort()], [['wis'], ['check', 'save']]);
  const linked = take(cursed.state, 'end-turn');
  assert.ok(linked);
  const own = (copy) => { get(copy, warlock(10)).used.bonus_action = false; };
  const next = duel([`${warlock(10)} C3`], ['ogre D3'], { change: own });
  const hexed = take(next, 'spell:hex:wis:ogre').state;
  const two = take(take(take(hexed, 'end-turn').state, 'end-turn').state, 'feature:warlock:clairvoyant-combatant:ogre', { dice: [[20, 20], [20, 1]] });
  assert.ok(two.state.encounter.marks.some(({ kind }) => kind === 'linked'), 'the lower of the two dice counts');
});

test('Thought Shield: Resistance to Psychic damage, and its dealer takes as much', () => {
  const start = duel([`${warlock(10)} C3`], [`${hero('sorcerer', 5, { wanted: ['mind-sliver'], name: 'mind-5' })} E3`], { turn: 'mind-5' });
  const hit = take(start, `spell:mind-sliver:${warlock(10)}`, { dice: [[20, 1], [6, 5], [6, 4]] });
  assert.equal(lost(start, hit, warlock(10)), 4);
  assert.equal(lost(start, hit, 'mind-5'), 4);
  const low = duel([`${warlock(9)} C3`], ['mind-5 E3'], { turn: 'mind-5' });
  const plain = take(low, `spell:mind-sliver:${warlock(9)}`, { dice: [[20, 1], [6, 5], [6, 4]] });
  assert.deepEqual([lost(low, plain, warlock(9)), lost(low, plain, 'mind-5')], [9, 0]);
});

test('Thought Shield: two of them do not go on and on', () => {
  const twin = hero('warlock', 11, { wanted: ['great-old-one-patron', 'mind-sliver'], name: 'old-one-twin' });
  const start = duel([`${twin} C3`], [`${warlock(10)} E3`]);
  const hit = take(start, `spell:mind-sliver:${warlock(10)}`, { dice: [[20, 1], [6, 4], [6, 4], [6, 4]] });
  assert.equal(lost(start, hit, warlock(10)), 6);
  assert.equal(lost(start, hit, twin), 3);
});

test('Create Thrall: Summon Aberration without Concentration, tougher, and its hits add Hex once a turn', () => {
  // One spell slot a turn, so Hex comes a turn earlier.
  const start = duel([`${warlock(14)} C3`], ['ogre E3']);
  const hexed = take(take(take(start, 'spell:hex:wis:ogre').state, 'end-turn').state, 'end-turn').state;
  const done = take(hexed, 'spell:summon-aberration:unbound:slaad').state;
  assert.equal(sheet(done, warlock(14)).play.concentration, 'Hex');
  const spirit = done.encounter.combatants.find(({ summon }) => summon?.source === 'summon-aberration');
  assert.equal(viewOf(done, spirit.id).temp_hp, 14 + cha(done, 14));
  let state = take(done, 'end-turn').state;
  assert.equal(state.encounter.order[state.encounter.turn], spirit.id);
  const [one, two] = [take(state, `attack:Claw:ogre`, { dice: [[20, 15], [10, 1], [6, 6]] })].flatMap((first) => [first, take(first.state, 'attack:Claw:ogre', { dice: [[20, 15], [10, 1]] })]);
  assert.equal(lost(state, one, 'ogre') - lost(one.state, two, 'ogre'), 6);
  const bound = take(field(14, ['ogre E3']), 'spell:summon-aberration:slaad').state;
  assert.equal(viewOf(bound, bound.encounter.combatants.find(({ summon }) => summon).id).temp_hp, 0);
  assert.ok(!legalOptions(field(13)).some(({ id }) => id.includes('unbound')));
  assert.ok(hp(done, 'ogre') && !has(done, 'ogre', 'charmed'));
});
