// Quick fights and saved setups give magic items to anyone: ready-made characters, characters with
// a sheet and creatures.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFight } from '../../src/rules/fight.js';
import { itemOf, itemTitle } from '../../src/rules/gear.js';
import { loadContent } from '../../src/run/content.js';
import { checkSetup } from '../../src/run/formats.js';
import { carriable } from '../../src/run/content.js';
import { choices, makeFight, withCharacters } from '../../src/run/quick.js';
import { readMembers } from '../../src/run/request.js';
import { unfinishedIn } from '../../src/run/unfinished.js';

const content = await loadContent();
const asked = (words) => readMembers(words, content).map((x) => x.hero?.gear ?? x.carry);

test('every kind of name for an item is understood', () => {
  const said = {
    'a fighter with a flame tongue': { 'flame-tongue': 1 },
    'a fighter with a flame tongue greatsword': { 'flame-tongue:greatsword': 1 },
    'a fighter with a vorpal longsword': { 'vorpal-sword:longsword': 1 },
    'a fighter with mithral plate armor': { 'mithral-armor:plate-armor': 1 },
    'a barbarian with a longsword of warning': { 'weapon-of-warning:longsword': 1 },
    'a fighter with a potion of fire resistance and two potions of speed': { 'potion-of-resistance:fire': 1, 'potion-of-speed': 2 },
    'a fighter with a potion of hill giant strength': { 'potion-of-giant-strength:hill': 1 },
    'a fighter with a belt of storm giant strength': { 'belt-of-giant-strength-storm': 1 },
    'a fighter with plate armor of fire resistance': { 'armor-of-resistance:fire:plate-armor': 1 },
    // Red Dragons breathe fire (page 218).
    'a fighter with red dragon scale mail': { 'dragon-scale-mail:fire': 1 },
    'a ranger with 5 arrows of dragon slaying': { 'ammunition-of-slaying:dragon:arrow': 5 },
    'a cleric with a silver horn of valhalla': { 'horn-of-valhalla:silver': 1 },
    'a wizard with an ioun stone of agility': { 'ioun-stone:agility': 1 },
    'a wizard with a wand of fireballs and two scrolls of fireball': { 'wand-of-fireballs': 1, 'spell-scroll:fireball': 2 },
    'a wizard with a rod of absorption and a fly scroll': { 'rod-of-absorption': 1, 'spell-scroll:fly': 1 },
    'a cleric with a spell scroll of cure wounds': { 'spell-scroll:cure-wounds': 1 },
    'a wizard with a +2 wand of the war mage': { 'wand-of-the-war-mage-2': 1 },
  };
  for (const [words, gear] of Object.entries(said)) assert.deepEqual(asked(words), [gear], words);
  assert.throws(() => asked('a wizard with a ring of resistance'), /several kinds of Ring of Resistance: Acid, .* Say which, such as "ring of acid resistance"\./);
  assert.throws(() => asked('a wizard with a scroll'), /Say which spell is on the scroll/);
});

test('creatures and characters with a sheet can be given magic items, and nothing else', () => {
  assert.deepEqual(asked('an ogre with a flame tongue'), [{ 'flame-tongue': 1 }]);
  assert.deepEqual(asked('three bandits with potions of healing'), Array(3).fill({ 'potion-of-healing': 1 }));
  assert.deepEqual(asked('a bandit captain with a +1 scimitar and a cloak of protection'), [{ 'weapon-1:scimitar': 1, 'cloak-of-protection': 1 }]);
  assert.deepEqual(asked('halvard with a necklace of fireballs'), [{ 'necklace-of-fireballs': 1 }]);
  assert.throws(() => asked('an ogre with a longsword'), /Magic items can be given to anyone/);
  assert.throws(() => asked('an ogre with fireball'), /Magic items can be given to anyone/);
});

test('a saved setup can name the kind and the weapon of an item, and mistakes are named', () => {
  const { catalog } = content;
  assert.deepEqual(itemOf('ammunition-of-slaying:dragon:arrow', catalog), { item: 'ammunition-of-slaying', variant: 'dragon', base: 'arrow' });
  assert.equal(itemTitle('potion-of-resistance:fire', catalog), 'Potion of Resistance (Fire)');
  assert.match(itemOf('potion-of-resistance', catalog).problem, /fire/i);
  assert.match(itemOf('flame-tongue:longbow', catalog).problem, /longbow/i);
  const items = new Set(['weapons', 'armor', 'gear', 'magic_items'].flatMap((table) => Object.keys(catalog[table])));
  const check = (use, item) => checkSetup({
    id: 'x', name: 'X', map: 'open-field-20x12', sides: [{ name: 'a', members: [{ use, at: 'C3', carry: { [item]: 1 } }] }, { name: 'b', members: [{ use: 'ogre', at: 'H3' }] }],
  }, { maps: content.maps, profiles: content.profiles, sizes: new Map([['ogre', 'Large'], ['halvard', 'Medium']]), items, ...carriable(catalog) });
  assert.deepEqual(check('halvard', 'flame-tongue:greatsword'), []);
  assert.deepEqual(check('ogre', 'potion-of-healing'), []);
  assert.match(check('halvard', 'potion-of-resistance:chocolate').join(), /chocolate/);
  assert.match(check('ogre', 'longsword').join(), /can't carry "longsword"/);
});

test('all 275 magic items can be given to a character and to a creature', () => {
  const { catalog, coverage } = content;
  const mine = Object.values(catalog.magic_items).filter(({ source }) => source === 'srd-5.2.1');
  assert.equal(mine.length, 275);
  for (const { id, variants } of mine) {
    assert.notEqual(coverage.items[id].mark, 'missing', id);
    const carry = { [variants.length ? `${id}:${variants[0].id}` : id]: 1 };
    const members = (use, at) => [{ use, at, carry }];
    const state = createFight({ id: 't', map: 'open-field-20x12', sides: [{ name: 'a', members: members('halvard', 'C3') }, { name: 'b', members: members('ogre', 'M3') }] }, content, 1);
    assert.ok(state.characters.halvard.state.inventory.some(({ item }) => item === id), id);
    assert.ok(state.encounter.combatants.find((x) => x.id === 'ogre').items.some(({ item }) => item === id), id);
  }
});

test('a result says which items are missing or simplified, for characters and creatures', () => {
  const sides = [
    { name: 'a', members: [{ use: 'halvard', carry: { 'wand-of-fireballs': 1, 'necklace-of-fireballs': 1, 'bag-of-holding': 1 } }] },
    { name: 'b', members: [{ use: 'ogre', carry: { 'flame-tongue': 1, 'cloak-of-the-bat': 1 } }] },
  ];
  // No item is missing any more, so this list says that one is.
  const { coverage } = content;
  const items = { ...coverage.items, 'wand-of-fireballs': { mark: 'missing', plan: 'full' } };
  const { missing, simplified, unlisted } = unfinishedIn({ sides }, { ...content, coverage: { ...coverage, items } });
  const names = (list) => list.map(({ who, what }) => `${who}: ${what}`);
  assert.ok(names(missing).includes('Halvard: Wand of Fireballs'), names(missing).join());
  assert.ok(names(simplified).includes('Halvard: Necklace of Fireballs'));
  assert.ok(names(simplified).includes('the Ogre: Cloak of the Bat'));
  const all = [...names(missing), ...names(simplified), ...names(unlisted)].join();
  assert.doesNotMatch(all, /Bag of Holding|Flame Tongue/);
  assert.deepEqual(unfinishedIn({ sides }, content).missing, []);
});

test('a magic Shield helps nobody without training either, and the setup says so (SRD page 92)', () => {
  const shown = (words) => {
    const { setup } = makeFight(words, content);
    return choices(setup, withCharacters(content, [setup])).join('\n');
  };
  assert.match(shown('a level 5 wizard with a +1 shield against an ogre'), /Isn't trained with Shields/);
  assert.doesNotMatch(shown('a level 5 cleric with a +1 shield against an ogre'), /Isn't trained with/);
  assert.doesNotMatch(shown('a level 5 fighter with a flame tongue greatsword against an ogre'), /Isn't trained with/);
});
