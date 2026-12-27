// What the players may hear: no numbers, and nothing about enemies that they can't see.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tellPlayers } from '../../src/log/players.js';

const creatures = [
  { id: 'mira', name: 'Mira', side: 'party', hp: 20, max: 20 },
  { id: 'orc', name: 'Orc', side: 'enemies', hp: 15, max: 15 },
];
const tell = (events, seen = {}) => tellPlayers([{ hiddenBefore: [], hiddenAfter: [], ...seen, events }], creatures, 'party');

test('an attack is told without its dice, Armor Class or Hit Points', () => {
  assert.deepEqual(tell([
    { type: 'attack', who: 'mira', target: 'orc', with: 'Longsword', dice: [14], d20: 14, mods: [], total: 19, ac: 13, hit: true },
    { type: 'damage', who: 'mira', parts: [{ type: 'slashing', dice: [8], total: 11 }], total: 11 },
    { type: 'hp', who: 'orc', change: 'damage', from: 15, to: 4, parts: [{ type: 'slashing', amount: 11, taken: 11 }] },
  ]), ['Mira attacks Orc with Longsword and hits.', 'Orc takes slashing damage and is now badly hurt.']);
  assert.deepEqual(tell([
    { type: 'hp', who: 'orc', change: 'damage', from: 4, to: 0, parts: [{ type: 'fire', amount: 9, taken: 9 }] },
    { type: 'status', who: 'orc', status: 'dead' },
  ]), ['Orc dies.']);
  assert.deepEqual(tell([{ type: 'save', who: 'orc', ability: 'dex', cause: 'Burning Hands', dc: 14, total: 3, success: false }]), ["Orc doesn't resist Burning Hands."]);
});

test('an enemy that nobody sees gives nothing away', () => {
  const hidden = { hiddenBefore: ['orc'], hiddenAfter: ['orc'] };
  assert.deepEqual(tell([
    { type: 'action', who: 'orc', does: 'Hide' },
    { type: 'check', who: 'orc', ability: 'dex', skill: 'stealth', total: 19 },
    { type: 'condition', who: 'orc', condition: 'invisible', gained: true },
    { type: 'move', who: 'orc', from: 'A1', to: 'C1', feet: 10 },
    { type: 'hp', who: 'orc', change: 'healing', from: 4, to: 9 },
  ], hidden), []);
  assert.deepEqual(tell([{ type: 'attack', who: 'orc', target: 'mira', with: 'Shortbow', hit: false }], hidden), ['Someone unseen attacks Mira with Shortbow and misses.']);
  assert.deepEqual(tell([{ type: 'order', order: ['orc', 'mira'] }], hidden), ['The order is Mira.']);
});

test('coming into view and going out of sight', () => {
  const move = { type: 'move', who: 'orc', from: 'A1', to: 'C1', feet: 10 };
  assert.deepEqual(tell([move], { hiddenBefore: ['orc'] }), ['Orc comes into view at C1.']);
  assert.deepEqual(tell([move], { hiddenAfter: ['orc'] }), ['Orc moves out of sight.']);
  assert.deepEqual(tell([{ type: 'door', who: 'mira', where: 'between C3 and D3' }], { hiddenBefore: ['orc'], inView: [{ id: 'orc', at: 'D5' }] }), ['Mira opens the door between C3 and D3.', 'Orc is in view at D5.']);
  // It hid: that it is Invisible now would say so.
  assert.deepEqual(tell([{ type: 'condition', who: 'orc', condition: 'invisible', gained: true }], { hiddenAfter: ['orc'] }), []);
});

test('a new round is told once, and an enemy\'s own spells and checks are left to the dungeon master', () => {
  assert.deepEqual(tell([
    { type: 'decision', who: 'orc', round: 1 },
    { type: 'turn', who: 'mira', round: 2 },
    { type: 'turn', who: 'orc', round: 2 },
    { type: 'effect', who: 'orc', effect: 'Shield', gained: true, round: 2 },
    { type: 'concentration', who: 'orc', on: 'Bane', round: 2 },
    { type: 'resource', who: 'mira', round: 2 },
  ]), ['Round 2 begins.']);
});
