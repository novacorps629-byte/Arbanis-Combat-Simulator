// The Circle of the Sea (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { changed } from './arena.js';
import { duel, get, left, lost, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const sea = (level) => hero('druid', level, { wanted: ['circle-of-the-sea'], name: `sea-${level}` });
const field = (level, foes = ['ogre D3'], more = []) => duel([`${sea(level)} C3`, ...more], foes);
const ids = (state) => legalOptions(state).map(({ id }) => id);
const strike = { dice: [[20, 1]], answers: { 'Wrath of the Sea': 'ogre' } };
const again = (state, id) => { let next = state; do next = take(next, 'end-turn').state; while (next.encounter.order[next.encounter.turn] !== id); return next; };
const RISE = 'feature:druid:wrath-of-the-sea';
const WAVES = 'feature:druid:crashing-waves';

test('Wrath of the Sea: Cold damage and a push, now and on later turns', () => {
  const me = sea(3);
  const start = field(3);
  assert.ok(!ids(start).includes(WAVES));
  const done = take(start, RISE, strike);
  assert.ok(lost(start, done, 'ogre') >= Math.max(1, viewOf(start, me).modifiers.wis));
  assert.ok(get(done.state, 'ogre').position.x > get(start, 'ogre').position.x);
  assert.equal(get(done.state, me).used.bonus_action, true);
  assert.equal(left(done.state, me, 'wild-shape'), left(start, me, 'wild-shape') - 1);
  // A success takes nothing.
  const saved = take(start, RISE, { ...strike, dice: [[20, 20]] });
  assert.equal(lost(start, saved, 'ogre'), 0);
  const next = again(saved.state, me);
  assert.ok(!ids(next).includes(RISE));
  assert.ok(lost(next, take(next, WAVES, strike), 'ogre') > 0);
});

test('Wrath of the Sea ends when its Druid is Incapacitated', () => {
  const me = sea(3);
  const on = take(field(3), RISE).state;
  assert.equal(on.encounter.marks.filter(({ label }) => label === 'Wrath of the Sea').length, 1);
  const down = changed(on, (copy) => copy.characters[me].state.conditions.push('incapacitated'));
  const later = take(down, 'end-turn').state;
  assert.equal(later.encounter.marks.filter(({ label }) => label === 'Wrath of the Sea').length, 0);
});

test('Aquatic Affinity: 10 feet, and a Swim Speed', () => {
  assert.equal(sheet(field(5), sea(5)).special_speeds.swim, 0);
  assert.equal(sheet(field(6), sea(6)).special_speeds.swim, 30);
  const far = (level) => take(field(level, ['ogre E3']), RISE, strike);
  assert.equal(far(5).asked.length, 0);
  assert.ok(far(6).asked.length > 0);
});

test('Stormborn: it flies and resists the storm while the spray is around it', () => {
  const fly = (state, id) => legalOptions(state).some(({ kind, action }) => kind === 'move' && action.altitude > 0) || state.encounter.marks.some(({ on, modifier }) => on === id && modifier?.speeds?.fly);
  for (const [level, more] of [[9, false], [10, true]]) {
    const on = take(field(level), RISE).state;
    assert.equal(fly(on, sea(level)), more);
    const mark = on.encounter.marks.find(({ label }) => label === 'Wrath of the Sea');
    assert.deepEqual(mark.modifier.resists ?? [], more ? ['cold', 'lightning', 'thunder'] : []);
  }
  assert.equal(fly(field(10), sea(10)), false);
});

test('Oceanic Gift: around a friend, or around both for two uses', () => {
  const me = sea(14);
  const start = field(14, ['ogre H3'], ['guard G3']);
  const around = (state) => state.encounter.marks.filter(({ label }) => label === 'Wrath of the Sea').map(({ on }) => on).sort();
  const given = take(start, 'feature:druid:oceanic-gift:guard', strike);
  assert.deepEqual(around(given.state), ['guard']);
  assert.ok(lost(start, given, 'ogre') > 0);
  const both = take(start, 'feature:druid:oceanic-gift-for-both:guard').state;
  assert.deepEqual(around(both), ['guard', me].sort());
  assert.equal(left(both, me, 'wild-shape'), left(start, me, 'wild-shape') - 2);
  assert.ok(!ids(field(13, ['ogre H3'], ['guard G3'])).some((id) => id.includes('oceanic-gift')));
});
