// Test positions for magic items: what a careful player would do with them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../../src/ai/decide.js';
import { applyOption } from '../../src/rules/fight.js';
import { carrying } from '../rules/items.js';

/** What the computer does in this creature's turn, by the ids of its options. */
function turnOf(state, id = 'fighter') {
  const did = [];
  let now = state;
  for (let n = 0; n < 20 && !now.over; n++) {
    const next = decide(now);
    const isAnswer = ['reaction', 'choice'].includes(next.kind);
    if (next.who !== id && !isAnswer) break;
    if (!isAnswer) did.push(next.id);
    now = applyOption(now, next).state;
  }
  return did;
}
const withHp = (id, hp) => (copy, get) => {
  if (copy.characters[id]) copy.characters[id].state.hp.current = hp;
  else get(id).hp = hp;
};
const at = (did, start) => did.findIndex((id) => id.startsWith(start));
/** The first comes before the second, and both are done. */
const inOrder = (did, first, second) => assert.ok(at(did, first) >= 0 && at(did, first) < at(did, second), did.join(' | '));
const never = (did, start) => assert.equal(at(did, start), -1, did.join(' | '));
const surely = (did, start) => assert.ok(at(did, start) >= 0, did.join(' | '));

test('a Flame Tongue is lit before the attack, by characters and by creatures', () => {
  inOrder(turnOf(carrying({ 'flame-tongue': 1 }, { foe: 'ogre D3, ogre D5' })), 'item:flame-tongue', 'attack:Flame Tongue');
  inOrder(turnOf(carrying({ 'flame-tongue': 1 }, { who: 'ogre', foe: 'fighter E3' }), 'ogre'), 'item:flame-tongue', 'attack:');
});

test('a Fireball bead goes into a group, and not at a friend or a single Bandit', () => {
  surely(turnOf(carrying({ 'necklace-of-fireballs': 1 }, { foe: 'bandit J3, bandit K3, bandit J4, bandit K4, tough K5' })), 'item:necklace');
  never(turnOf(carrying({ 'necklace-of-fireballs': 1 }, { foe: 'bandit J3, bandit K3', friends: 'cleric J4, ranger K4' })), 'item:necklace');
  never(turnOf(carrying({ 'necklace-of-fireballs': 1 }, { foe: 'bandit D3' })), 'item:necklace');
  // One Tough is worth a bead, because all of its damage counts.
  surely(turnOf(carrying({ 'necklace-of-fireballs': 1 }, { foe: 'tough J3' })), 'item:necklace');
  never(turnOf(carrying({ 'necklace-of-fireballs': 1 }, { foe: 'bandit J3' })), 'item:necklace');
});

test('a potion for the attacks is drunk before them, and only one of each', () => {
  for (const item of ['potion-of-speed', 'potion-of-giant-strength:storm']) {
    const did = turnOf(carrying({ [item]: 3 }, { foe: 'ogre D3, ogre D5' }));
    inOrder(did, 'item:potion', 'attack:');
    assert.equal(did.filter((id) => id.startsWith('item:potion')).length, 1, item);
  }
  const drunk = carrying({ 'potion-of-speed': 3 }, { foe: 'ogre D3, ogre D5' });
  let now = drunk;
  let drinks = 0;
  for (let n = 0; n < 60 && !now.over && now.encounter.round < 4; n++) {
    const next = decide(now);
    if (next.id.startsWith('item:potion')) drinks += 1;
    now = applyOption(now, next).state;
  }
  assert.equal(drinks, 1, 'its effect goes on');
});

test('healing potions wait until someone is hurt, and go first to a friend who is down', () => {
  const potion = { 'potion-of-healing-superior': 1 };
  never(turnOf(carrying(potion)), 'feature:potion');
  surely(turnOf(carrying(potion, { foe: 'ogre D3, ogre D5', change: withHp('fighter', 4) })), 'feature:potion-of-healing-superior:fighter');
  surely(turnOf(carrying(potion, { foe: 'ogre F3', friends: 'cleric C4', change: withHp('cleric', 0) })), 'feature:potion-of-healing-superior:cleric');
  surely(turnOf(carrying({ 'potion-of-healing': 2 }, { who: 'bandit-captain', foe: 'fighter D3', change: withHp('bandit-captain', 8) }), 'bandit-captain'), 'feature:potion-of-healing:bandit-captain');
});

test('an Elixir of Health is for someone it can cure, before the attack', () => {
  const change = (copy) => { copy.characters.fighter.state.conditions = ['poisoned']; };
  inOrder(turnOf(carrying({ 'elixir-of-health': 1 }, { change })), 'item:elixir', 'attack:');
  never(turnOf(carrying({ 'elixir-of-health': 1 })), 'item:elixir');
});

test('a Potion of Resistance is only drunk against that kind of damage', () => {
  never(turnOf(carrying({ 'potion-of-resistance:fire': 1 })), 'item:potion');
});

test('a Dragon Slayer goes for the Dragon', () => {
  surely(turnOf(carrying({ 'dragon-slayer': 1 }, { foe: 'ogre D3, black-dragon-wyrmling D5' })), 'attack:Dragon Slayer (Greatsword):black-dragon-wyrmling');
});

test('helpers are called early: a djinni and an elemental', () => {
  surely(turnOf(carrying({ 'ring-of-djinni-summoning': 1 }, { foe: 'ogre H3, ogre H5' })), 'item:ring-of-djinni-summoning');
  surely(turnOf(carrying({ 'elemental-gem:fire': 1 }, { foe: 'ogre H3, ogre H5' })), 'item:elemental-gem');
});

test('protection is used in time: Animated Shield and Armor of Invulnerability', () => {
  surely(turnOf(carrying({ 'animated-shield': 1 })), 'item:animated-shield');
  surely(turnOf(carrying({ 'armor-of-invulnerability': 1 }, { foe: 'ogre D3, ogre D5' })), 'item:armor-of-invulnerability');
});

test('an Oathbow marks its enemy before the first arrow', () => {
  inOrder(turnOf(carrying({ oathbow: 1 }, { who: 'ranger', foe: 'ogre H3, bandit J5' }), 'ranger'), 'item:oathbow', 'attack:Oathbow');
});

test('nobody throws Dust of Sneezing and Choking at their own feet, or takes off in front of a grounded enemy', () => {
  never(turnOf(carrying({ 'dust-of-sneezing-and-choking': 1 })), 'item:dust');
  never(turnOf(carrying({ 'winged-boots': 1 })), 'item:winged');
});

// --- charges against spell slots (P46) ---------------------------------------------------------------

/** What a Wizard with a Wand of Fireballs that has so many charges left casts, and how many it spends. */
function casts(charges, foe) {
  const who = 'comparison-wizard';
  const change = (copy) => { copy.characters[who].state.inventory.find((x) => x.item === 'wand-of-fireballs').charges_spent = 7 - charges; };
  let now = carrying({ 'wand-of-fireballs': 1 }, { who, foe, change });
  for (let n = 0; n < 20; n++) {
    const next = decide(now);
    if (next.who !== who) break;
    if (['item', 'spell'].includes(next.kind)) return next.kind === 'item' ? next.action.charges : next.id.split(':')[1];
    now = applyOption(now, next).state;
  }
  return null;
}

test('a Wizard weighs a wand\'s charges against its own spell slots', () => {
  const bandits = 'bandit J3, bandit K3, bandit J4, bandit K4';
  // A charge comes back with the dawn, and gives a better spell than the Wizard's best slot.
  assert.equal(casts(7, bandits), 1);
  // The last charge may cost it the wand. A slot is enough for Bandits, but not for Ogres.
  assert.equal(casts(1, bandits), 'shatter');
  assert.equal(casts(1, 'ogre J3, ogre J5'), 1);
});

test('more charges only go into enemies that are worth them, and none into one Bandit', () => {
  assert.equal(casts(7, 'ogre J3, ogre L3, ogre J5, ogre L5'), 3);
  assert.equal(casts(7, 'tough J3'), 1);
  assert.equal(casts(7, 'bandit J3'), 'magic-missile');
});

test('a staff\'s power goes into a hit on someone who is still standing after it, and no charge into one who falls anyway', () => {
  const spent = (hp) => {
    let now = carrying({ 'staff-of-striking': 1 }, { foe: 'ogre D3', change: withHp('ogre', hp) });
    for (let n = 0; n < 20 && !now.over; n++) {
      const next = decide(now);
      if (next.who !== 'fighter') break;
      now = applyOption(now, next).state;
    }
    return now.characters.fighter.state.inventory.find((x) => x.item === 'staff-of-striking').charges_spent;
  };
  assert.ok(spent(68) >= 3);
  assert.equal(spent(4), 0);
});
