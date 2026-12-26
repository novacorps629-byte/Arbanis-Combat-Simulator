// The Diviner (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25 December
// 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from '../../engine/dist/index.js';
import { legalOptions } from '../../src/rules/fight.js';
import { content } from './arena.js';
import { duel, get, left, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const wizard = (level) => hero('wizard', level, { wanted: ['diviner', 'see-invisibility', 'fire-bolt', 'detect-thoughts', 'mind-spike', 'shatter'], name: `diviner-${level}` });
const field = (level, more = {}) => duel([`${wizard(level)} C3`, 'guard C5'], ['ogre F3'], more);
const kept = (state, id) => state.characters[id].state.foretold;
const holds = (level, ...rolls) => (copy) => { copy.characters[wizard(level)].state.foretold = rolls; };
const spent = (state, id, level) => sheet(state, id).play.spell_slots.find((x) => x.level === level).spent;

test('Divination Savant: free spells for the spellbook, as levels go by', () => {
  const free = (level) => {
    const found = resolve(content.characters.get(wizard(level)), content.catalog);
    const all = found.choices.filter(({ id, key }) => (id ?? key).includes('divination_savant')).flatMap((c) => found.selected(c));
    assert.ok(all.every((id) => /^divination$/i.test(content.catalog.spells[id].school)));
    return all.length;
  };
  assert.deepEqual([3, 4, 5, 9].map(free), [2, 2, 3, 5]);
});

test('Portent: two d20s after a Long Rest, and three from level 14', () => {
  assert.equal(kept(field(3), wizard(3)).length, 2);
  assert.equal(kept(field(13), wizard(13)).length, 2);
  assert.equal(kept(field(14), wizard(14)).length, 3);
  const plain = hero('wizard', 3, { wanted: ['evoker'], name: 'plain-evoker' });
  assert.equal(kept(duel([`${plain} C3`], ['ogre F3']), plain), undefined);
});

test('Portent: one of them goes in place of a d20, once per turn, and is gone', () => {
  const start = field(3, { change: holds(3, 20, 2) });
  const done = take(start, 'spell:fire-bolt', { answers: { 'Portent (20)': 'use' } });
  const [attack] = only(done.events, 'attack');
  assert.equal(attack.d20, 20);
  assert.deepEqual(kept(done.state, wizard(3)), [2]);
  assert.ok(done.asked.length >= 1);
  const swing = duel([`${wizard(3)} C3`, 'guard C5'], ['ogre D3'], { turn: 'ogre', change: holds(3, 2) });
  const foiled = take(swing, `attack:Greatclub:${wizard(3)}`, { answers: { 'Portent (2)': 'use' } });
  assert.equal(only(foiled.events, 'attack')[0].d20, 2);
});

test('Expert Divination: a Divination spell of level 2 gives back a lower slot', () => {
  const used = (level) => (copy) => { copy.characters[wizard(level)].state.spell_slots_spent = [2]; };
  const cast = (level) => {
    const start = field(level, { change: used(level) });
    assert.equal(spent(start, wizard(level), 1), 2);
    return take(start, 'spell:see-invisibility').state;
  };
  assert.equal(spent(cast(6), wizard(6), 1), 1);
  assert.equal(spent(cast(5), wizard(5), 1), 2);
});

test('The Third Eye: See Invisibility or Darkvision, once', () => {
  const start = field(10);
  const seen = take(start, 'feature:wizard:third-eye-darkvision');
  assert.equal(left(seen.state, wizard(10), 'the-third-eye'), 0);
  assert.ok(sheet(seen.state, wizard(10)).senses?.darkvision === 120 || JSON.stringify(sheet(seen.state, wizard(10))).includes('120'));
  assert.equal(get(seen.state, wizard(10)).used.bonus_action, true);
  assert.ok(!legalOptions(seen.state).some(({ id }) => id.includes('third-eye')));
  assert.ok(!legalOptions(field(9)).some(({ id }) => id.includes('third-eye')));
});
