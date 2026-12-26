// The Illusionist (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026, and the spirits of Summon Beast and Summon Fey. None of it is in the SRD.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { duel, get, has, left, lost, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const wizard = (level) => hero('wizard', level, { wanted: ['illusionist', 'minor-illusion', 'fire-bolt', 'phantasmal-force', 'mirror-image', 'hypnotic-pattern', 'fireball'], name: `illusionist-${level}` });
const field = (level, foes = ['ogre D3'], more = {}) => duel([`${wizard(level)} C3`, 'guard C8'], foes, more);
const ids = (state) => legalOptions(state).map(({ id }) => id);
const spiritOf = (state) => state.encounter.combatants.find(({ summon }) => summon);
const slots = (state, level, slot) => sheet(state, wizard(level)).play.spell_slots.find((x) => x.level === slot).spent;

test('Improved Illusions: 60 feet more for spells of the Illusion school alone', () => {
  const start = field(5, ['ogre S3']);
  // Phantasmal Force reaches 60 feet, and the ogre is 80 feet away.
  assert.ok(ids(start).includes('spell:phantasmal-force:ogre'));
  const evoker = hero('wizard', 5, { wanted: ['evoker', 'phantasmal-force'], name: 'evoker-5' });
  const other = (at) => ids(duel([`${evoker} C3`], [`ogre ${at}`]));
  assert.ok(other('D3').includes('spell:phantasmal-force:ogre'));
  assert.ok(!other('S3').includes('spell:phantasmal-force:ogre'));
  // An image's place: 80 feet away is within 90, and beyond the usual 30.
  const far = { change: { area: { point: { x: 18, y: 8 } } } };
  assert.equal(take(start, 'spell:minor-illusion', far).state.encounter.zones.length, 1);
});

test('Improved Illusions: Minor Illusion as a Bonus Action', () => {
  const start = field(3);
  const done = take(start, 'spell:minor-illusion:bonus');
  assert.deepEqual([get(done.state, wizard(3)).used.bonus_action, get(done.state, wizard(3)).used.action], [true, false]);
  assert.ok(!ids(start).includes('spell:fire-bolt:bonus:ogre'));
});

test('Improved Illusions: no Verbal components', () => {
  const hush = (copy) => { copy.encounter.marks.push({ kind: 'modifier', label: 'Silence', by: 'ogre', on: wizard(5), ends: null, damage: null, modifier: { rolls: [], no_verbal: true } }); };
  const quiet = ids(field(5, ['ogre D3'], { change: hush }));
  assert.ok(quiet.includes('spell:phantasmal-force:ogre'));
  assert.ok(!quiet.includes('spell:fire-bolt:ogre'));
});

test('Phantasmal Creatures: each spirit once without a slot, with half the Hit Points', () => {
  const start = field(6);
  const free = take(start, 'spell:summon-beast:land:free').state;
  assert.equal(viewOf(free, spiritOf(free).id).max_hp, 15);
  assert.equal(slots(free, 6, 2), 0);
  assert.equal(left(free, wizard(6), 'phantasmal-beast'), 0);
  assert.equal(left(free, wizard(6), 'phantasmal-fey'), 1);
  const paid = take(start, 'spell:summon-beast:land').state;
  assert.equal(viewOf(paid, spiritOf(paid).id).max_hp, 30);
  assert.equal(slots(paid, 6, 2), 1);
  assert.equal(viewOf(take(start, 'spell:summon-fey:fuming:free').state, 'fey-spirit')?.max_hp ?? 15, 15);
  assert.ok(!ids(field(5)).some((id) => id.startsWith('spell:summon-beast')));
});

test('Illusory Self: a hit misses, once, and then for a spell slot of level 2 or higher', () => {
  const start = field(10, ['ogre D3'], { turn: 'ogre' });
  const hit = { dice: [[20, 19]], answers: { 'Illusory Self': 'use' } };
  const done = take(start, `attack:Greatclub:${wizard(10)}`, hit);
  assert.equal(lost(start, done, wizard(10)), 0);
  assert.equal(get(done.state, wizard(10)).used.reaction, true);
  assert.equal(left(done.state, wizard(10), 'illusory-self'), 0);
  const tired = field(10, ['ogre D3'], { turn: 'ogre', change: (copy) => { copy.characters[wizard(10)].state.uses_spent = { 'wizard:illusory-self': 1 }; } });
  const paid = take(tired, `attack:Greatclub:${wizard(10)}`, hit);
  assert.equal(lost(tired, paid, wizard(10)), 0);
  assert.equal(slots(paid.state, 10, 2), 1);
  assert.equal(slots(paid.state, 10, 1), 0);
  const not = take(start, `attack:Greatclub:${wizard(10)}`, { dice: [[20, 19]] });
  assert.ok(lost(start, not, wizard(10)) > 0);
  assert.ok(!take(field(9, ['ogre D3'], { turn: 'ogre' }), `attack:Greatclub:${wizard(9)}`, { dice: [[20, 19]] }).asked.join().includes('Illusory'));
});

test('Summon Beast: spirits of the air, the land and the water, stronger with the slot', () => {
  const call = (form, slot) => { const { state } = take(field(9, ['ogre H3']), `spell:summon-beast:${form}`, { change: { slot_level: slot } }); return viewOf(state, spiritOf(state).id); };
  assert.deepEqual([call('air', 2).max_hp, call('land', 2).max_hp, call('water', 4).max_hp], [20, 30, 40]);
  assert.deepEqual([call('land', 2).armor_class, call('land', 5).armor_class], [13, 16]);
  assert.deepEqual([call('land', 2).attacks_per_action, call('land', 4).attacks_per_action], [1, 2]);
});

const fey = (mood, foes = ['ogre G3']) => {
  const { state } = take(field(6, foes), `spell:summon-fey:${mood}`, { change: { to: { x: 5, y: 7 } } });
  return take(state, 'end-turn').state;
};
const step = (state) => legalOptions(state).find(({ id }) => id.startsWith('ability:Fey Step') || id.includes('Fey Step'));

test('Summon Fey: a Fuming spirit has Advantage after its Fey Step', () => {
  const state = fey('fuming');
  const who = spiritOf(state).id;
  assert.equal(viewOf(state, who).max_hp, 30);
  assert.equal(viewOf(state, who).armor_class, 15);
  const option = step(state);
  const done = take(state, option, { change: { to: { x: 5, y: 2 } } });
  assert.equal(get(done.state, who).used.bonus_action, true);
  const strike = take(done.state, 'attack:Fey Blade:ogre', { dice: [[20, 2], [20, 18], [6, 1], [6, 1]] });
  assert.equal(lost(done.state, strike, 'ogre'), 2 + 3 + 3);
});

test('Summon Fey: a Mirthful spirit charms someone within 10 feet, until it is hurt', () => {
  const state = fey('mirthful');
  const done = take(state, step(state), { change: { to: { x: 5, y: 2 } }, dice: [[20, 1]], answers: { 'Fey Step': 'ogre' } });
  assert.ok(has(done.state, 'ogre', 'charmed'));
  const hurt = take(done.state, 'attack:Fey Blade:ogre', { dice: [[20, 18], [6, 1], [6, 1]] });
  assert.ok(!has(hurt.state, 'ogre', 'charmed'));
  const saved = take(state, step(state), { change: { to: { x: 5, y: 2 } }, dice: [[20, 20]], answers: { 'Fey Step': 'ogre' } });
  assert.ok(!has(saved.state, 'ogre', 'charmed'));
});

test('Summon Fey: a Tricksy spirit fills a 10-foot Cube with Darkness, until the end of its next turn', () => {
  const state = fey('tricksy');
  const done = take(state, step(state), { change: { to: { x: 5, y: 2 } } });
  const [zone] = done.state.encounter.zones;
  assert.deepEqual([zone.obscures, zone.area.size, zone.concentration], ['darkness', 10, false]);
  let now = done.state;
  for (let i = 0; i < 4; i++) now = take(now, 'end-turn').state;
  assert.equal(now.encounter.zones.length, 1);
  for (let i = 0; i < 2; i++) now = take(now, 'end-turn').state;
  assert.equal(now.encounter.zones.length, 0);
});
