// The spells outside the SRD that the fourth group of subclasses brings (P53): three that call a
// spirit, Arms of Hadar and Mind Sliver. A mage casts them, so that only the spell counts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { viewOf } from '../../src/rules/fight.js';
import { mage } from './heroes.js';
import { at, find, has, ids, later, only, scene, take, until } from './spell-scenes.js';

const hp = (state, id) => viewOf(state, id).hp;
const lasting = (copy, get) => { get('ogre').hp = 400; get('ogre').max_hp = 400; };
const call = (spell, form, level = 20, foes = ['ogre G5'], change = lasting) => {
  const who = mage(level, spell);
  const start = scene([`${who} C5`], foes, who, change);
  const id = ids(start).find((x) => x.startsWith(`spell:${spell}`) && x.includes(form));
  if (!id) assert.fail(`${form} isn't among: ${ids(start).filter((x) => x.startsWith('spell:')).join(', ')}`);
  const { state } = take(start, id);
  const spirit = state.encounter.combatants.find(({ summon }) => summon?.source === spell);
  return { start, state, spirit: spirit.id, slot: find(start, id).action.slot_level ?? 0 };
};

test('Summon Celestial: an Avenger or a Defender, stronger with the slot', () => {
  const { state, spirit, slot } = call('summon-celestial', 'avenger');
  const view = viewOf(state, spirit);
  assert.equal(view.max_hp, 40 + 10 * (slot - 5));
  assert.equal(view.armor_class, 11 + slot);
  assert.equal(view.attacks_per_action, Math.floor(slot / 2));
  const defender = call('summon-celestial', 'defender');
  assert.equal(viewOf(defender.state, defender.spirit).armor_class, 13 + defender.slot);
  assert.deepEqual(viewOf(defender.state, defender.spirit).attacks.map(({ name }) => name).filter((x) => x !== 'Unarmed Strike'), ['Radiant Mace']);
});

test("a Defender's mace shields whoever is worst off near the target", () => {
  const { state, spirit, slot } = call('summon-celestial', 'defender');
  const turn = later(state, spirit);
  const done = take(turn, `attack:Radiant Mace:ogre`, { dice: [[20, 15], [10, 6], [10, 7]] });
  assert.equal(hp(turn, 'ogre') - hp(done.state, 'ogre'), 6 + 3 + slot);
  assert.equal(viewOf(done.state, spirit).temp_hp, 7);
});

test("a Celestial Spirit's Healing Touch, once", () => {
  const { state, spirit, slot } = call('summon-celestial', 'avenger', 20, ['ogre G5'], (copy, get) => { lasting(copy, get); copy.characters.mage.state.hp.current = 5; });
  const turn = later(state, spirit, (_, get) => { get(spirit).position = { x: 3, y: 4 }; });
  const id = ids(turn).find((x) => x.includes('celestial-healing-touch'));
  assert.ok(id, ids(turn).filter((x) => !x.startsWith('move')).join(', '));
  const done = take(turn, id, { dice: [[8, 3], [8, 4]] });
  assert.equal(hp(done.state, 'mage'), 5 + 7 + slot);
  assert.ok(!ids(later(done.state, spirit)).some((x) => x.includes('celestial-healing-touch')));
});

test('Summon Aberration: a Slaad heals and stops healing, a Mind Flayer whispers', () => {
  const slaad = call('summon-aberration', 'slaad', 8);
  const turn = later(slaad.state, slaad.spirit);
  const done = take(turn, 'attack:Claw:ogre', { dice: [[20, 15], [10, 6]] });
  assert.equal(hp(turn, 'ogre') - hp(done.state, 'ogre'), 6 + 3 + slaad.slot);
  assert.ok(done.state.encounter.marks.some(({ kind, on }) => kind === 'no_healing' && on === 'ogre'));
  const flayer = call('summon-aberration', 'mind-flayer', 8);
  assert.ok(viewOf(flayer.state, flayer.spirit).defenses.immunities.includes('psychic'));
  const whispered = until(flayer.state, flayer.spirit, { dice: undefined });
  const saves = only(whispered.events, 'save').filter(({ who }) => who === 'ogre');
  assert.equal(saves.length, 1);
  assert.ok(!only(whispered.events, 'save').some(({ who }) => who === 'mage'));
  assert.equal(viewOf(call('summon-aberration', 'beholderkin', 8).state, 'mage').hp > 0, true);
});

test('Summon Construct: clay strikes back, metal burns, and stone slows', () => {
  const near = (state, spirit) => later(state, 'ogre', (_, get) => { const { x, y } = get('ogre').position; get(spirit).position = { x: x - 1, y }; });
  const swing = (form, dice, yes) => {
    const made = call('summon-construct', form, 8);
    const turn = near(made.state, made.spirit);
    const done = take(turn, `attack:Greatclub:${made.spirit}`, { dice, yes });
    return { ...made, lost: hp(turn, 'ogre') - hp(done.state, 'ogre'), done };
  };
  const metal = swing('metal', [[20, 19], [8, 1], [8, 1], [10, 6]]);
  assert.equal(metal.lost, 6);
  const clay = swing('clay', [[20, 19], [8, 1], [8, 1], [20, 19], [8, 5]], ({ id }) => id.includes('use') || id.includes('yes'));
  assert.equal(clay.lost, 5 + 4 + clay.slot);
  assert.equal(swing('stone', [[20, 19]]).lost, 0);
  const stone = call('summon-construct', 'stone', 8);
  const placed = later(stone.state, 'mage', (_, get) => { const { x, y } = get('ogre').position; get(stone.spirit).position = { x: x - 1, y }; });
  const slowed = until(placed, 'ogre', { dice: [[20, 1]] });
  assert.ok(slowed.state.encounter.marks.some(({ kind, on }) => kind === 'no_opportunity_attacks' && on === 'ogre'));
});

test('Arms of Hadar: half on a success, and no Reactions after a failure', () => {
  const who = mage(1, 'arms-of-hadar');
  const cast = (d20) => {
    const start = scene([`${who} C5`], ['ogre D5'], who, lasting);
    return { start, ...take(start, ids(start).find((x) => x.startsWith('spell:arms-of-hadar')), { dice: [[20, d20], [6, 4], [6, 5]] }) };
  };
  const failed = cast(1);
  assert.equal(hp(failed.start, 'ogre') - hp(failed.state, 'ogre'), 9);
  assert.ok(failed.state.encounter.marks.some(({ on, modifier }) => on === 'ogre' && modifier?.no_reactions));
  const saved = cast(20);
  assert.equal(hp(saved.start, 'ogre') - hp(saved.state, 'ogre'), 4);
  assert.ok(!saved.state.encounter.marks.some(({ on, modifier }) => on === 'ogre' && modifier?.no_reactions));
  const next = until(failed.state, 'ogre');
  assert.ok(!next.state.encounter.marks.some(({ on, modifier }) => on === 'ogre' && modifier?.no_reactions));
});

test('Mind Sliver: 1d6, and 1d4 off the next save', () => {
  const who = mage(1, 'mind-sliver');
  const start = scene([`${who} C5`], ['ogre G5'], who, lasting);
  const done = take(start, 'spell:mind-sliver:ogre', { dice: [[20, 1], [6, 4]] });
  assert.equal(hp(start, 'ogre') - hp(done.state, 'ogre'), 4);
  assert.ok(done.state.encounter.marks.some(({ on, modifier }) => on === 'ogre' && modifier?.dice === '1d4' && modifier.sign === 'subtract'));
  assert.ok(!has(done.state, 'ogre', 'stunned') && at(done.state, who).used.action);
});
