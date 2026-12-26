// Aberrant Sorcery (content/arbanis/subclasses/aberrant-sorcery.json), from the sheet that Allen
// checked: Psionic Sorcery, Psychic Defenses, Revelation in Flesh and Warping Implosion.

import assert from 'node:assert/strict';
import test from 'node:test';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { changed } from './arena.js';
import { duel, get, left, lost, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const aberrant = (level) => hero('sorcerer', level, { wanted: ['aberrant-sorcery'], name: `aberrant-${level}` });
const casts = (state, id, free = true) => legalOptions(state).filter(({ kind, action }) => kind === 'spell' && action.spell === id && Boolean(action.free) === free);

test('Psionic Sorcery casts with points, and only its own spells', () => {
  const me = aberrant(6);
  const state = duel([`${me} C3`], ['ogre D3']);
  const [arms] = casts(state, 'arms-of-hadar');
  assert.ok(arms);
  const points = left(state, me, 'sorcery-points');
  const done = take(state, arms);
  assert.equal(left(done.state, me, 'sorcery-points'), points - 1);
  assert.deepEqual(sheet(done.state, me).play.spell_slots, sheet(state, me).play.spell_slots);
  assert.ok(lost(state, done, 'ogre') > 0);
  const own = new Set(legalOptions(state).filter(({ action }) => action.free?.includes('psionic')).map(({ action }) => action.spell));
  assert.ok([...own].every((id) => ['arms-of-hadar', 'calm-emotions', 'detect-thoughts', 'dissonant-whispers', 'hunger-of-hadar', 'sending'].includes(id)), [...own].join());
});

test('Psionic Sorcery wants enough points, and no words', () => {
  const me = aberrant(6);
  const state = duel([`${me} C3`], ['ogre D3']);
  const use = sheet(state, me).play.uses.find(({ key }) => key.endsWith(':sorcery-points'));
  const poor = changed(state, (copy) => { copy.characters[me].state.uses_spent[use.key] = use.max - 1; });
  assert.ok(casts(poor, 'arms-of-hadar').length);
  assert.ok(!casts(poor, 'hunger-of-hadar').length, 'a level 3 spell takes 3');
  const hushed = changed(state, (copy) => copy.encounter.marks.push({
    kind: 'modifier', label: 'Silence', by: 'ogre', on: me, ends: null, damage: null, concentration: false,
    modifier: { rolls: [], abilities: [], dice: null, bonus: 0, sign: 'add', mode: null, against: false, ac: 0, ac_min: null, speed: 0, no_verbal: true },
  }));
  assert.ok(casts(hushed, 'arms-of-hadar').length, 'without words');
  assert.ok(!casts(hushed, 'arms-of-hadar', false).length, 'a slot needs them');
});

test('Psychic Defenses', () => {
  const { advantages, defenses } = viewOf(duel([`${aberrant(6)} C3`], ['ogre D3']), aberrant(6));
  assert.ok(advantages.includes('save_against.frightened') && advantages.includes('save_against.charmed'));
  assert.ok(defenses.resistances.includes('psychic'));
});

test('Revelation in Flesh: one change for each point', () => {
  const me = aberrant(14);
  const state = duel([`${me} C3`], ['ogre H3']);
  const option = legalOptions(state).find(({ id }) => id.includes('revelation-in-flesh'));
  const { state: after } = take(state, option, { change: { amount: 2 }, answers: { 'with Fly': 'wings', 'See Invisible': 'sight' } });
  assert.equal(left(after, me, 'sorcery-points'), left(state, me, 'sorcery-points') - 2);
  const labels = after.encounter.marks.filter(({ on }) => on === me).map(({ label }) => label).sort();
  assert.deepEqual(labels, ['Revelation in Flesh: Fly', 'Revelation in Flesh: See Invisible']);
  assert.ok(legalOptions(after).some(({ kind, action }) => kind === 'move' && (action.to?.altitude ?? 0) > 0) || after.encounter.marks.some(({ modifier }) => modifier?.speeds?.fly === 'speed'));
});

test('Warping Implosion pulls in what it left behind', () => {
  const me = aberrant(18);
  const state = duel([`${me} C3`], ['ogre F3', 'goblin-warrior C8']);
  const option = legalOptions(state).find(({ id }) => id.includes(':warping-implosion'));
  const ogre = structuredClone(get(state, 'ogre').position);
  const from = structuredClone(get(state, me).position);
  const done = take(state, option, { dice: [[10, 5], [10, 6], [10, 7], [20, 2]] });
  assert.notDeepEqual(get(done.state, me).position, from);
  assert.equal(lost(state, done, 'ogre'), 18);
  const now = get(done.state, 'ogre').position;
  assert.ok(now.x < ogre.x, 'pulled toward the place');
  assert.equal(left(done.state, me, 'warping-implosion'), 0);
  const again = take(done.state, legalOptions(done.state).find(({ id }) => id.includes('restore-warping-implosion')));
  assert.equal(left(again.state, me, 'warping-implosion'), 1);
  assert.equal(left(again.state, me, 'sorcery-points'), 13);
});
