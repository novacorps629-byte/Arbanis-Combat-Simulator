// Magic items on creatures with a stat block. "You may equip monsters with additional gear however
// you like", and "Monsters have proficiency with their equipment" (SRD page 255). The numbers in the
// tests come from the stat blocks and the items (pages 209 to 254).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFight } from '../../src/rules/fight.js';
import { canSee } from '../../src/rules/senses.js';
import { content } from './arena.js';
import { carrying, creature, nextTurn, rolled, seen, use } from './items.js';

const holding = (who, carry) => {
  const state = carrying(carry, { who, foe: 'ogre H3' });
  return seen(state, who);
};
const ac = (who, ...items) => holding(who, Object.fromEntries(items.map((item) => [item, 1]))).ac;

test('Cloak and Ring of Protection add 1 each to the Armor Class of a creature', () => {
  assert.equal(ac('zombie'), 8);
  assert.equal(ac('zombie', 'cloak-of-protection', 'ring-of-protection'), 10);
});

test('A magic Shield counts in full for a creature without one, and only adds its bonus for one with a Shield', () => {
  assert.equal(ac('bandit'), 12);
  assert.deepEqual([ac('bandit', 'shield-1'), ac('bandit', 'shield-3'), ac('zombie', 'shield-1')], [15, 17, 11]);
  assert.equal(ac('guard'), 16);
  assert.equal(ac('guard', 'shield-1'), 17);
});

test('Magic armor of a certain type gives a creature that armor, unless its own is better', () => {
  // Its own Leather Armor made magic, Plate Armor (18) and Elven Chain, which is Chain Mail (16).
  assert.deepEqual([ac('bandit', 'armor-1'), ac('bandit', 'armor-1:plate-armor'), ac('bandit', 'elven-chain')], [13, 19, 17]);
  assert.equal(ac('knight'), 18);
  assert.deepEqual([ac('knight', 'armor-1'), ac('knight', 'armor-1:leather-armor')], [19, 18]);
  // The Guard keeps its own Shield.
  assert.equal(ac('guard', 'armor-1:plate-armor'), 21);
});

test('Bracers of Defense add 2 for a creature without armor and Shield, and nothing with them', () => {
  assert.equal(ac('zombie', 'bracers-of-defense'), 10);
  assert.equal(ac('guard', 'bracers-of-defense'), 16);
  assert.equal(ac('zombie', 'bracers-of-defense', 'shield-1'), 11);
  assert.equal(ac('zombie', 'bracers-of-defense', 'armor-1'), 9);
});

test('Bracers of Archery add 2 to the damage of a creature with a Longbow, and not with a Shortsword', () => {
  const hit = (name) => rolled(use(carrying({ 'bracers-of-archery': 1 }, { who: 'scout', foe: name === 'Longbow' ? 'ogre H3' : 'ogre D3' }), `attack:${name}`, [20, 15]).events);
  assert.deepEqual(hit('Longbow').slice(0, 2), ['1d8+2 piercing', '2 piercing']);
  assert.deepEqual(hit('Shortsword').slice(0, 1), ['1d6+2 piercing']);
});

test('Helm of Brilliance: the weapons of a creature deal 1d6 Fire damage more, and its other attacks do not', () => {
  const burning = (who) => {
    const { state } = use(carrying({ 'helm-of-brilliance': 1 }, { who, foe: 'ogre D3' }), 'item:helm-of-brilliance:blaze');
    return nextTurn(state, who);
  };
  assert.deepEqual(rolled(use(burning('bandit'), 'attack:Scimitar', [20, 15]).events), ['1d6+1 slashing', '1d6 fire']);
  assert.deepEqual(rolled(use(burning('zombie'), 'attack:Slam', [20, 15]).events), ['1d8+1 bludgeoning']);
});

test('Goggles of Night: 60 feet of Darkvision, or 60 feet more', () => {
  const map = 'open-field-20x12';
  const dark = { ...content, maps: new Map(content.maps).set(map, { ...content.maps.get(map), light: 'dark' }) };
  const sees = (who, at, carry) => {
    const sides = [{ name: 'left', members: [{ use: who, at: 'A3', carry }] }, { name: 'right', members: [{ use: 'ogre', at }] }];
    return canSee(createFight({ id: 'test', map, sides }, dark, 1), who, 'ogre');
  };
  // The Ogre at H3 is 35 feet away, and at R3 it is 85.
  assert.deepEqual([sees('bandit', 'H3', {}), sees('bandit', 'H3', { 'goggles-of-night': 1 }), sees('bandit', 'R3', { 'goggles-of-night': 1 })], [false, true, false]);
  assert.deepEqual([sees('zombie', 'H3', {}), sees('zombie', 'R3', {}), sees('zombie', 'R3', { 'goggles-of-night': 1 })], [true, false, true]);
});

test('Amulet of Health raises the Hit Point maximum of a creature, 1 for each Hit Die and point of its modifier', () => {
  // The Zombie has 2d8 + 6: with a Constitution of 19 instead of 16 that is 2d8 + 8.
  assert.deepEqual([holding('zombie', {}).max, holding('zombie', { 'amulet-of-health': 1 }).max], [15, 17]);
  assert.equal(creature(carrying({ 'amulet-of-health': 1 }, { who: 'zombie', foe: 'ogre H3' }), 'zombie').hp, 17);
});

test('A creature with a class tag is of that class for Attunement (pages 255 and 256)', () => {
  const attuned = (who, item) => creature(carrying({ [item]: 1 }, { who, foe: 'ogre H3' }), who).items[0].attuned;
  assert.deepEqual([attuned('mage', 'robe-of-the-archmagi'), attuned('priest', 'robe-of-the-archmagi'), attuned('bandit', 'robe-of-the-archmagi')], [true, false, false]);
  assert.deepEqual([attuned('priest', 'talisman-of-pure-good'), attuned('mage', 'talisman-of-pure-good')], [true, false]);
  // 15 plus its Dexterity modifier of 2.
  assert.equal(ac('mage', 'robe-of-the-archmagi'), 17);
});
