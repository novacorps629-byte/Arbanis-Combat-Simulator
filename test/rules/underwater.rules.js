// Fighting in deep water (SRD 5.2.1, page 16, and D231): Disadvantage with most weapons, no shots beyond
// normal range, and Resistance to Fire.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { namesWeapon } from '../../engine/dist/index.js';
import { hero } from './heroes.js';
import './casters.js';
import { attackWith, dice, fight, from, hold, roll, standing, taking } from './dummies.js';

from.catalog.monsters.swimmer = { ...from.catalog.monsters.bandit, id: 'swimmer', name: 'Swimmer', speed: { ...from.catalog.monsters.bandit.speed, swim: 30 } };

/** Someone in the lake (columns A to O), or on the shore, with a target. */
const beside = (who, at, target, to, more = {}) => standing(fight([`${who} ${at}`], [`${target} ${to}`], { map: 'lake', ...more }), who);
const modeOf = (state, who, attack, target, more) => roll(taking(dice(state, [15, 3], [15, 3]), attackWith(who, attack, target, more)).events, 'attack', who).mode ?? 'normal';

test('A melee weapon has Disadvantage underwater, unless it deals Piercing damage', () => {
  // A Bandit's Scimitar slashes. A Guard's Spear pierces.
  assert.equal(modeOf(beside('bandit', 'C3', 'weak', 'D3'), 'bandit', 'Scimitar', 'weak'), 'disadvantage');
  assert.equal(modeOf(beside('guard', 'C3', 'weak', 'D3'), 'guard', 'Spear', 'weak'), 'normal');
  assert.equal(modeOf(beside('bandit', 'Q3', 'weak', 'R3'), 'bandit', 'Scimitar', 'weak'), 'normal', 'on the shore');
  assert.equal(modeOf(beside('bandit', 'C3', 'weak', 'D3', { changes: { 'water.swimmers': 'surface' } }), 'bandit', 'Scimitar', 'weak'), 'normal', 'the setting');
});

test('Claws, teeth and fists are no weapons, and a Swim Speed helps with a melee weapon', () => {
  assert.equal(modeOf(beside('troll', 'C3', 'weak', 'E3'), 'troll', 'Rend', 'weak'), 'normal');
  assert.equal(modeOf(beside('bandit', 'C3', 'weak', 'D3'), 'bandit', 'Unarmed Strike', 'weak'), 'normal');
  assert.equal(modeOf(beside('swimmer', 'C3', 'weak', 'D3'), 'swimmer', 'Scimitar', 'weak'), 'normal');
  const held = standing(beside('swimmer', 'C3', 'weak', 'D3'), 'swimmer', (copy) => hold(copy, 'weak', 'swimmer'));
  assert.equal(viewOf(held, 'swimmer').conditions.includes('grappled'), true);
  assert.equal(modeOf(held, 'swimmer', 'Scimitar', 'weak'), 'normal', 'also while it is held');
  assert.equal(modeOf(beside('merfolk-skirmisher', 'C3', 'weak', 'E3'), 'merfolk-skirmisher', 'Ocean Spear', 'weak', { thrown: true }), 'disadvantage', 'a throw is a ranged attack');
});

test("A stat block's weapon counts also when the weapons table doesn't have it", () => {
  const { catalog } = from;
  for (const name of ['Harpoon', 'Bone Bow', 'Great Bow', 'Necrotic Bow', 'Enchanting Bow', 'Flame Sword', 'Frost Axe', 'Storm Sword', 'Necrotic Sword', 'Withering Sword', 'Radiant Sword', 'Flying Sword', 'Needle Sword', 'Burning Hammer', 'Hammer Throw', 'Vine Staff', 'Chain', 'Bone Cudgel', 'Searing Fork', 'Pact Blade', 'Ritual Sickle']) assert.ok(namesWeapon(catalog, name), name);
  for (const name of ['Bite', 'Claw', 'Rend', 'Slam', 'Tail', 'Bladed Arm', 'Snake Hair', 'Rock', 'Unarmed Strike']) assert.ok(!namesWeapon(catalog, name), name);
  assert.equal(modeOf(beside('wight', 'C3', 'weak', 'D3'), 'wight', 'Necrotic Sword', 'weak'), 'disadvantage');
  // A Merrow's Harpoon: 20 and 60 feet. In its hand its Swim Speed helps, and it is a Piercing weapon.
  const merrow = beside('merrow', 'C3', 'weak', 'G3');
  assert.equal(modeOf(merrow, 'merrow', 'Harpoon', 'weak', { thrown: true }), 'disadvantage');
  assert.deepEqual(viewOf(merrow, 'merrow').attacks.find(({ name }) => name === 'Harpoon').range, { normal: 20, long: 20 });
});

test('True Strike with a Piercing weapon has no Disadvantage, also when it deals Radiant damage', () => {
  const wizard = hero('wizard', 5, { wanted: ['true-strike', 'dagger'], name: 'wet-striker' });
  const start = beside(wizard, 'C3', 'weak', 'D3');
  const strikes = legalOptions(start, { moves: false }).filter(({ action }) => action.spell === 'true-strike' && /Dagger/.test(action.weapon));
  assert.ok(strikes.length > 0);
  const option = { ...strikes[0], action: { ...strikes[0].action, damage_type: 'radiant' } };
  assert.equal(roll(taking(dice(start, [15, 3], [15, 3]), option).events, 'attack', wizard).mode ?? 'normal', 'normal');
});

test('A ranged weapon has Disadvantage within its normal range, and reaches no farther', () => {
  // A Light Crossbow: 80 and 320 feet.
  const near = beside('bandit', 'C3', 'weak', 'H3');
  assert.equal(modeOf(near, 'bandit', 'Light Crossbow', 'weak'), 'disadvantage');
  assert.deepEqual(viewOf(near, 'bandit').attacks.find(({ name }) => name === 'Light Crossbow').range, { normal: 80, long: 80 });
  const shots = (state) => legalOptions(state, { moves: false }).filter(({ action, target }) => action.attack === 'Light Crossbow' && target === 'weak');
  assert.equal(shots(beside('bandit', 'A3', 'weak', 'T3')).length, 0, '95 feet away');
  assert.ok(shots(beside('bandit', 'T3', 'weak', 'A3')).length > 0, 'from the shore');
});

test('Anything underwater has Resistance to Fire', () => {
  assert.ok(viewOf(beside('bandit', 'C3', 'weak', 'D3'), 'weak').defenses.resistances.includes('fire'));
  assert.ok(!viewOf(beside('bandit', 'C3', 'weak', 'R3'), 'weak').defenses.resistances.includes('fire'));
});

test("A dragon turtle's steam isn't lessened by the water", () => {
  const breath = (to) => {
    const start = beside('dragon-turtle', to === 'wet' ? 'A3' : 'P3', 'weak', to === 'wet' ? 'F3' : 'T3');
    const option = legalOptions(start, { moves: false }).find(({ action }) => action.ability === 'Steam Breath');
    const { events } = taking(dice(start, [1, 1]), option);
    return events.find((e) => e.type === 'hp' && e.who === 'weak').parts[0];
  };
  const { amount, taken } = breath('wet');
  assert.ok(amount > 0);
  assert.equal(taken, amount);
});
