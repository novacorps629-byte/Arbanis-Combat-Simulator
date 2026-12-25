// The Arcane Trickster (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions } from '../../src/rules/fight.js';
import { duel, get, has, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const wanted = ['arcane-trickster', 'fire-bolt', 'ray-of-frost', 'burning-hands', 'magic-missile', 'rapier'];
const trickster = (level) => hero('rogue', level, { wanted, name: `trickster-${level}` });
// The guard beside the ogre makes Sneak Attack possible.
const field = (level, foes = ['ogre D3'], more = {}) => duel([`${trickster(level)} C3`, 'guard E2'], foes, more);
const ids = (state) => legalOptions(state).map(({ id }) => id);

test('Spellcasting: Mage Hand, two more cantrips and a third at level 10', () => {
  for (const [level, cantrips, prepared] of [[3, 3, 3], [10, 4, 7]]) {
    const { spells } = sheet(field(level), trickster(level));
    assert.ok(spells.some(({ id }) => id === 'mage-hand'));
    assert.deepEqual([spells.filter(({ level: l }) => l === 0).length, spells.filter(({ level: l }) => l > 0).length], [cantrips, prepared]);
  }
});

test('Magical Ambush: a spell cast while Invisible is hard to save against', () => {
  for (const [level, unseen, dice] of [[9, true, 2], [9, false, 1], [8, true, 1]]) {
    const start = field(level, ['ogre D3'], { change: (copy) => { if (unseen) copy.characters[trickster(level)].state.conditions.push('invisible'); } });
    assert.equal(has(start, trickster(level), 'invisible'), unseen);
    const [save] = only(take(start, 'spell:burning-hands').events, 'save');
    assert.equal(save.dice.length, dice, `level ${level}, ${unseen}`);
  }
});

test('Versatile Trickster: a Trip also goes for the creature beside the Mage Hand', () => {
  const foes = ['ogre D3', 'bandit D5'];
  const trip = (start, hand) => {
    const state = hand ? take(start, 'feature:rogue:mage-hand-legerdemain:bandit').state : start;
    const option = legalOptions(state).find(({ id }) => id.startsWith('attack:') && !id.includes('Unarmed') && id.endsWith(':ogre'));
    return take(state, option, { dice: [[20, 18], [20, 18], [20, 1], [20, 1]], change: { riders: [{ rider: 'sneak-attack' }], cunning: ['trip'] }, answers: { 'Versatile Trickster': 'yes' } }).state;
  };
  const both = trip(field(13, foes), true);
  assert.deepEqual([has(both, 'ogre', 'prone'), has(both, 'bandit', 'prone')], [true, true]);
  assert.equal(has(trip(field(13, foes), false), 'bandit', 'prone'), false);
  assert.ok(!ids(field(12, foes)).some((id) => id.includes('mage-hand-legerdemain')));
});

test('Spell Thief: a spell does nothing to the thief, who can cast it instead', () => {
  const me = trickster(17);
  const caster = hero('sorcerer', 5, { wanted: ['burning-hands', 'fire-bolt'], name: 'robbed-5' });
  const start = duel([`${me} C3`], [`${caster} D3`], { turn: caster });
  const robbed = take(start, 'spell:burning-hands', { dice: [[20, 1]], answers: { 'Spell Thief': 'yes' } });
  assert.equal(lost(start, robbed, me), 0);
  assert.equal(left(robbed.state, me, 'spell-thief'), 0);
  assert.equal(get(robbed.state, me).used.reaction, true);
  const mine = take(robbed.state, 'end-turn').state;
  assert.ok(ids(mine).some((id) => id.startsWith('spell:burning-hands')));
  const again = take(mine, 'end-turn').state;
  assert.ok(!ids(again).some((id) => id.startsWith('spell:burning-hands')));
  const kept = take(start, 'spell:burning-hands', { dice: [[20, 20]], answers: { 'Spell Thief': 'yes' } });
  assert.ok(ids(take(take(kept.state, 'end-turn').state, 'end-turn').state).some((id) => id.startsWith('spell:burning-hands')), 'a save keeps it');
  const early = duel([`${trickster(16)} C3`], [`${caster} D3`], { turn: caster });
  assert.ok(!take(early, 'spell:burning-hands').asked.join().includes('Spell Thief'));
});
