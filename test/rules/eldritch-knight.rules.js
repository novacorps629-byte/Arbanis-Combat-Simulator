// The Eldritch Knight (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions } from '../../src/rules/fight.js';
import { duel, get, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const wanted = ['eldritch-knight', 'fire-bolt', 'ray-of-frost', 'burning-hands', 'magic-missile', 'longsword', 'defense'];
const knight = (level) => hero('fighter', level, { wanted, name: `knight-${level}` });
const field = (level, foes = ['ogre D3']) => duel([`${knight(level)} C3`], foes);
const ids = (state) => legalOptions(state).map(({ id }) => id);
const swing = (state) => ids(state).find((id) => id.startsWith('attack:') && !id.includes('Unarmed') && id.endsWith(':ogre'));

test('Spellcasting: Wizard cantrips, prepared spells and slots by Fighter level', () => {
  const table = [[3, 2, 3, [2]], [7, 2, 5, [4, 2]], [10, 3, 7, [4, 3]], [13, 3, 9, [4, 3, 2]], [20, 3, 13, [4, 3, 3, 1]]];
  for (const [level, cantrips, prepared, slots] of table) {
    const { spells, spell_slots: has, spellcasting } = sheet(field(level), knight(level));
    assert.deepEqual([spells.filter(({ level: l }) => l === 0).length, spells.filter(({ level: l }) => l > 0).length], [cantrips, prepared], `level ${level}`);
    assert.deepEqual(has.filter(Boolean), slots, `level ${level}`);
    assert.equal(spellcasting[0].ability, 'int');
  }
});

test('War Magic: one cantrip in place of one attack, from level 7', () => {
  const instead = (state) => ids(state).filter((id) => id.startsWith('spell:') && id.includes('in_attack'));
  assert.deepEqual(instead(field(6)), []);
  const start = field(7);
  assert.ok(instead(start).some((id) => id.includes('fire-bolt')));
  assert.ok(!instead(start).some((id) => id.includes('burning-hands')));
  const cast = take(start, instead(start).find((id) => id.includes('fire-bolt'))).state;
  assert.equal(get(cast, knight(7)).attacks_left, 1);
  assert.deepEqual(instead(cast), []);
  assert.ok(swing(cast));
});

test('Eldritch Strike: a weapon hit spoils the next save against a spell, once', () => {
  for (const [level, spoiled] of [[9, false], [10, true]]) {
    const start = field(level);
    const hit = take(start, swing(start), { dice: [[20, 18]] });
    assert.ok(lost(start, hit, 'ogre') > 0);
    assert.equal(hit.state.encounter.marks.some(({ kind }) => kind === 'opened'), spoiled);
    if (!spoiled) continue;
    const surged = take(take(hit.state, swing(hit.state), { dice: [[20, 2]] }).state, 'end-turn');
    const mine = take(surged.state, 'end-turn').state;
    assert.ok(mine.encounter.marks.some(({ kind }) => kind === 'opened'), 'until the end of its next turn');
    const cast = take(mine, 'spell:burning-hands', { dice: [[20, 19], [20, 1]] });
    const [save] = only(cast.events, 'save');
    assert.equal(save.dice.length, 2);
    assert.equal(cast.state.encounter.marks.some(({ kind }) => kind === 'opened'), false);
  }
});

test('Arcane Charge: 30 feet, only with Action Surge, once', () => {
  const start = field(15, ['ogre H3']);
  const charges = (state) => ids(state).filter((id) => id.includes('arcane-charge'));
  assert.deepEqual(charges(start), []);
  const attacked = take(start, 'action:dodge').state;
  const surged = take(attacked, 'feature:fighter:action-surge').state;
  assert.equal(charges(surged).length, 1);
  const { position } = get(surged, knight(15));
  const gone = take(surged, 'feature:fighter:arcane-charge').state;
  assert.notDeepEqual(get(gone, knight(15)).position, position);
  assert.deepEqual(charges(gone), []);
  assert.deepEqual(charges(take(take(field(14, ['ogre H3']), 'action:dodge').state, 'feature:fighter:action-surge').state), []);
});

test('Improved War Magic: a level 1 or 2 spell in place of two attacks, from level 18', () => {
  const instead = (state) => ids(state).filter((id) => id.includes('in_attack') && id.includes('burning-hands'));
  assert.deepEqual(instead(field(17)), []);
  const start = field(18);
  assert.equal(instead(start).length, 1);
  const cast = take(start, instead(start)[0]).state;
  assert.equal(get(cast, knight(18)).attacks_left, 1);
  assert.ok(swing(cast));
  const [one, two] = [take(start, swing(start)).state].flatMap((state) => [state, take(state, swing(state)).state]);
  assert.equal(instead(one).length, 1);
  assert.deepEqual(instead(two), [], 'with one attack left');
});
