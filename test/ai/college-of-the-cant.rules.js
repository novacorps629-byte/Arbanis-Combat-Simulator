// The tactics of the College of the Cant, Allen's own Bard subclass, and of whoever carries its verses.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { content, fight, withDice } from '../rules/arena.js';
import { decide } from '../../src/ai/decide.js';
import { applyOption, createFight, legalOptions } from '../../src/rules/fight.js';
import { duel, get } from '../rules/duel.js';
import { playOut } from './tactics.js';

const cant = (level) => hero('bard', level, { wanted: ['college-of-the-cant', 'hypnotic-pattern', 'healing-word', 'shatter'], background: 'acolyte', bonus: { cha: 2, wis: 1 }, scores: { cha: 15, dex: 14, con: 13, wis: 12, int: 10, str: 8 }, name: `ai-cant-${level}` });
const friend = hero('fighter', 5, { name: 'ai-carrier', wanted: ['defense', 'champion'] });
const choosing = (state) => decide(state, new Map(content.profiles));
const sides = (left, right) => [{ name: 'left', members: left }, { name: 'right', members: right }];
const plays = (state) => {
  const taken = [];
  const { events } = playOut({ state, profiles: new Map(content.profiles) }, (_, { who, id }) => taken.push({ who, id }));
  return { taken, events };
};

test('without a word in the setup, the fighter gets a verse, and uses it on a crowd', () => {
  const bandits = ['F4', 'F6', 'G4', 'G6', 'H5'];
  const state = fight([], [], { seed: 3, sides: sides([{ use: cant(5), at: 'A5' }, { use: friend, at: 'C5' }], bandits.map((at) => ({ use: 'bugbear-warrior', at }))) });
  assert.equal(get(state, friend).verse.spell, 'hypnotic-pattern');
  const { taken } = plays(state);
  assert.ok(taken.some(({ who, id }) => who === friend && id.startsWith('item:planted-verse:')), taken.map(({ id }) => id).join());
});

test('a Bard played by hand plants only what the player says', () => {
  const state = createFight({ id: 'test', map: 'open-field-20x12', sides: sides([{ use: cant(5), at: 'A5' }, { use: friend, at: 'C5' }], [{ use: 'ogre', at: 'K5' }]) }, content, 3, {}, {}, { byHand: [cant(5)] });
  assert.equal(get(state, friend).verse, undefined);
});

test('a carrier with the bard\'s Inspiration uses it for Strong Delivery', () => {
  const before = duel([`${cant(5)} B2`, `${friend} D5`], ['ogre G5'], {
    turn: friend,
    sides: sides([{ use: cant(5), at: 'B2', verses: [{ to: friend, spell: 'shatter', level: 3 }] }, { use: friend, at: 'D5' }], [{ use: 'ogre', at: 'G5' }]),
    change: (_, find) => { find(friend).inspiration = { die: 8, by: cant(5) }; },
  });
  const { state } = applyOption(before, legalOptions(before).find(({ id }) => id.startsWith('item:planted-verse:')));
  assert.ok(legalOptions(state).some(({ label }) => label.includes('Strong Delivery')));
  assert.match(choosing(state).id, /^use/);
});

test('the bard doesn\'t spend its Reaction on Lifted Lines in a fight', () => {
  const foe = hero('wizard', 5, { name: 'ai-cant-caster', wanted: ['magic-missile'] });
  const before = duel([`${cant(6)} D5`], [`${foe} H5`], { turn: foe });
  const { state } = applyOption(withDice(before), legalOptions(before).find(({ id }) => id.startsWith('spell:magic-missile:')));
  assert.ok(legalOptions(state).some(({ label }) => label.includes('Lifted Lines')));
  assert.equal(choosing(state).id, 'decline');
});

test('it speaks the line of its Earworm early on', () => {
  for (let seed = 1; seed < 30; seed++) {
    const state = fight([], [], { seed, sides: sides([{ use: cant(14), at: 'B5', verses: [], earworm: { to: 'ogre-1', spell: 'shatter', level: 3 } }], [{ use: 'ogre', at: 'I5' }, { use: 'ogre', at: 'K5' }]) });
    if (!get(state, 'ogre-1').verse) continue;
    const { taken } = plays(state);
    assert.equal(taken.filter(({ id }) => id.startsWith('earworm:shatter:')).length, 1);
    return;
  }
  assert.fail('no ogre ever failed its save');
});
