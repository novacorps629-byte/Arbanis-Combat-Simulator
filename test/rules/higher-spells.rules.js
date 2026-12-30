// The Wizard's and Sorcerer's spells of levels 3 to 5 that need no summoned creature do what the SRD
// 5.2.1 PDF says (Build Plan, P24). Every spell is cast through the options of a fight. Page numbers
// are the PDF's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { context, createFight, legalOptions, viewOf } from '../../src/rules/fight.js';
import { moverOf } from '../../engine/dist/index.js';
import { content, onTurnOf } from './arena.js';
import { hero, mage } from './heroes.js';
import { at, FAIL, formulas, has, ids, later, lost, MAKE, only, scene, slotsSpent, take, tough, until } from './spell-scenes.js';

const speedsOf = (state, id) => moverOf(state.encounter, context(state), at(state, id), { extra: 0 }).budgets;
const holds = (state) => state.characters.mage.state.concentration;
const marks = (state, id, label) => state.encounter.marks.filter((m) => m.on === id && m.label === label);
/** What the damage dice came to, before any defenses. */
const rolled = (events) => only(events, 'damage').reduce((sum, { total }) => sum + total, 0);
const half = (number) => Math.floor(number / 2);

// --- Blight, p. 113 ------------------------------------------------------------------------------------

test('Blight: 8d8, half on a success, 1d8 more for each slot level, and a Plant fails without a roll', () => {
  mage(9, 'blight');
  const state = scene(['mage C3'], ['bandit E3', 'awakened-tree H3'], 'mage', tough('bandit', 'awakened-tree'));
  const failed = take(state, 'spell:blight:bandit', { dice: [FAIL] }).events;
  assert.deepEqual(formulas(failed), ['8d8 necrotic']);
  assert.equal(lost(failed, 'bandit'), rolled(failed));
  const made = take(state, 'spell:blight:bandit', { dice: [MAKE] }).events;
  assert.equal(lost(made, 'bandit'), half(rolled(made)));
  assert.deepEqual(formulas(take(state, 'spell:blight:bandit', { change: { slot_level: 5 } }).events), ['9d8 necrotic']);
  const tree = take(state, 'spell:blight:awakened-tree', { dice: [[8, 1]] }).events;
  assert.equal(lost(tree, 'awakened-tree'), rolled(tree));
});

// --- Blink, p. 113 -------------------------------------------------------------------------------------

test('Blink: on a 4 or more at the end of its turn it is gone until its next turn', () => {
  mage(5, 'blink');
  const state = scene(['mage C3'], ['bandit D3'], 'mage', tough('bandit'));
  const cast = take(state, 'spell:blink').state;
  assert.equal(holds(cast), null);
  const stays = take(cast, 'end-turn', { dice: [[6, 3]] });
  assert.ok(at(stays.state, 'mage').position);
  const goes = take(cast, 'end-turn', { dice: [[6, 4]] });
  assert.equal(at(goes.state, 'mage').position, null);
  assert.equal(goes.state.over, null, 'the fight goes on');
  assert.ok(!ids(goes.state).some((id) => id.startsWith('attack:') && id.endsWith(':mage')));
  const back = take(goes.state, 'end-turn');
  assert.deepEqual(at(back.state, 'mage').position, { x: 2, y: 2 });
  assert.ok(ids(back.state).length > 5, 'it has its whole turn');
});

// --- Charm Monster, p. 114 -------------------------------------------------------------------------------

test('Charm Monster: any creature, with Advantage on the save in a fight, until it is hurt', () => {
  mage(7, 'charm-monster');
  const state = scene(['mage C3'], ['ogre E3', 'bandit H8'], 'mage', tough('ogre'));
  const charmed = take(state, 'spell:charm-monster:ogre', { dice: [[20, 1], [20, 2]] });
  assert.ok(has(charmed.state, 'ogre', 'charmed'));
  assert.equal(holds(charmed.state), null);
  const turn = later(charmed.state, 'ogre');
  assert.ok(!ids(turn).some((id) => id.startsWith('attack:') && id.endsWith(':mage')));
});

// --- Cloudkill, p. 116 ------------------------------------------------------------------------------------

test('Cloudkill: 5d8 as it appears and as a turn ends in it, and 10 feet further away each turn', () => {
  mage(9, 'cloudkill');
  const state = scene(['mage A3'], ['ogre J3'], 'mage', tough('ogre'));
  const cast = take(state, 'spell:cloudkill', { change: { area: { point: { x: 9.5, y: 2.5 } } }, dice: [FAIL] });
  assert.deepEqual(formulas(cast.events), ['5d8 poison']);
  assert.equal(lost(cast.events, 'ogre'), rolled(cast.events));
  const [zone] = cast.state.encounter.zones;
  assert.equal(zone.obscures, 'heavy');
  const ogre = later(cast.state, 'ogre');
  const ends = take(ogre, 'end-turn', { dice: [MAKE] });
  assert.equal(lost(ends.events, 'ogre'), half(rolled(ends.events)));
  assert.deepEqual(ends.state.encounter.zones[0].point, { x: 11.5, y: 2.5 });
});

// --- Confusion, p. 117 --------------------------------------------------------------------------------------

test('Confusion: a d10 for each turn, no Bonus Actions or Reactions, and a new save as the turn ends', () => {
  mage(7, 'confusion');
  const state = scene(['mage A1'], ['ogre G5', 'bandit I5'], 'mage', tough('ogre', 'bandit'));
  const cast = take(state, 'spell:confusion', { change: { area: { point: { x: 7.5, y: 5 } } }, dice: [FAIL, MAKE] }).state;
  assert.equal(marks(cast, 'ogre', 'Confusion').length, 1);
  assert.equal(marks(cast, 'bandit', 'Confusion').length, 0);
  const before = (rolls) => {
    const order = later(cast, 'mage', (copy) => {
      copy.encounter.order = ['mage', 'ogre', 'bandit'];
      copy.encounter.turn = 0;
    });
    return take(order, 'end-turn', { dice: rolls });
  };
  const nothing = before([[10, 4], FAIL]);
  assert.equal(nothing.state.encounter.order[nothing.state.encounter.turn], 'bandit', 'its turn is over');
  const free = before([[10, 9]]);
  assert.equal(at(free.state, 'ogre').used.bonus_action, true);
  assert.equal(free.state.encounter.order[free.state.encounter.turn], 'ogre');
  const strikes = before([[10, 7], [20, 15]]);
  assert.ok(lost(strikes.events, 'bandit') > 0, 'the only one in reach, whoever that is');
  const wanders = before([[10, 1], [4, 1], FAIL]);
  assert.deepEqual(at(wanders.state, 'ogre').position, { x: 6, y: 0 });
  const over = before([[10, 4], MAKE]);
  assert.equal(marks(over.state, 'ogre', 'Confusion').length, 0);
  assert.equal(holds(over.state), null, 'it holds nobody any more');
});

test('Confusion: a Monk who strikes at random does it with its fists, as an attack', () => {
  mage(7, 'confusion');
  const monk = hero('monk', 7);
  const state = scene(['mage A1'], [`${monk} G5`, 'bandit H5'], 'mage', tough('bandit'));
  const cast = take(state, 'spell:confusion', { change: { area: { point: { x: 7.5, y: 5 } } }, dice: [FAIL, MAKE] }).state;
  assert.equal(marks(cast, monk, 'Confusion').length, 1);
  const order = later(cast, 'mage', (copy) => {
    copy.encounter.order = ['mage', monk, 'bandit'];
    copy.encounter.turn = 0;
  });
  const { events } = take(order, 'end-turn', { dice: [[10, 7], [20, 15]] });
  const [strike] = only(events, 'attack');
  assert.equal(strike.who, monk);
  assert.equal(strike.with, 'Unarmed Strike');
  assert.ok(lost(events, 'bandit') > 0);
});

// --- Fear, p. 130 --------------------------------------------------------------------------------------------

test('Fear: whoever fails drops its weapons, is Frightened, and runs on each of its turns', () => {
  mage(5, 'fear');
  const state = scene(['mage A3'], ['ogre D3'], 'mage', tough('ogre'));
  const cast = take(state, 'spell:fear', { dice: [FAIL] });
  assert.ok(has(cast.state, 'ogre', 'frightened'));
  assert.equal(only(cast.events, 'drops').length, 1);
  const turn = take(cast.state, 'end-turn');
  const ran = only(turn.events, 'action').some(({ does }) => does === 'runs away');
  assert.ok(ran);
  assert.ok(at(turn.state, 'ogre').position.x > 6);
  assert.equal(at(turn.state, 'ogre').used.action, true);
  assert.equal(only(take(turn.state, 'end-turn').events, 'save').length, 0, 'no save while it sees the caster');
});

// --- Fire Shield, p. 132 ----------------------------------------------------------------------------------------

test('Fire Shield: Resistance to one of the two, and 2d8 of the other to whoever hits it up close', () => {
  mage(7, 'fire-shield');
  const state = scene(['mage C3'], ['bandit D3'], 'mage', tough('bandit'));
  const warm = take(state, 'spell:fire-shield:warm').state;
  assert.equal(holds(warm), null);
  const turn = later(warm, 'bandit');
  const hit = take(turn, 'attack:Scimitar:mage', { dice: [[20, 19], [6, 3], [8, 4], [8, 5]] });
  assert.equal(lost(hit.events, 'bandit'), 9);
  assert.match(formulas(hit.events).join(), /2d8 fire/);
  const chill = later(take(state, 'spell:fire-shield:chill').state, 'bandit');
  assert.match(formulas(take(chill, 'attack:Scimitar:mage', { dice: [[20, 19]] }).events).join(), /2d8 cold/);
  assert.equal(lost(take(turn, 'attack:Scimitar:mage', { dice: [[20, 1]] }).events, 'bandit'), 0);
});

// --- Fly, p. 133 ----------------------------------------------------------------------------------------------------

test('Fly: a Fly Speed of 60 feet, for one more creature with each slot level', () => {
  mage(7, 'fly');
  hero('fighter', 5);
  const state = scene(['mage C3', 'fighter-5 D3'], ['bandit J9'], 'mage');
  const one = take(state, 'spell:fly:fighter-5').state;
  assert.equal(speedsOf(one, 'fighter-5').fly, 60);
  const two = take(state, 'spell:fly:fighter-5', { change: { slot_level: 4, targets: ['fighter-5', 'mage'] } }).state;
  assert.equal(speedsOf(two, 'mage').fly, 60);
  assert.ok(!ids(state).includes('spell:fly:bandit'));
});

// --- Gaseous Form, p. 134 ----------------------------------------------------------------------------------------------

test('Gaseous Form: it flies 10 feet, resists weapons, does nothing else, and can end it', () => {
  mage(5, 'gaseous-form');
  const state = scene(['mage C3'], ['bandit D3'], 'mage', tough('bandit'));
  const gas = later(take(state, 'spell:gaseous-form:mage').state, 'mage');
  assert.deepEqual([speedsOf(gas, 'mage').walk, speedsOf(gas, 'mage').fly], [0, 10]);
  assert.ok(!ids(gas).some((id) => id.startsWith('attack:') || (id.startsWith('spell:') && id !== 'spell:take-shape')));
  const hit = take(later(gas, 'bandit'), 'attack:Scimitar:mage', { dice: [[20, 19], [6, 5]] });
  assert.equal(lost(hit.events, 'mage'), 3, '1d6+1, halved');
  const solid = take(gas, 'spell:take-shape').state;
  assert.equal(speedsOf(solid, 'mage').walk, 30);
  assert.equal(holds(solid), null);
});

// --- Greater Invisibility, p. 137 ------------------------------------------------------------------------------------------

test('Greater Invisibility: it stays through attacks', () => {
  mage(7, 'greater-invisibility');
  hero('fighter', 5);
  const state = scene(['mage C3', 'fighter-5 D3'], ['bandit E3'], 'mage', tough('bandit'));
  const cast = take(state, 'spell:greater-invisibility:fighter-5').state;
  assert.ok(has(cast, 'fighter-5', 'invisible'));
  const turn = later(cast, 'fighter-5');
  const swing = ids(turn).find((id) => id.startsWith('attack:') && id.endsWith(':bandit'));
  assert.ok(has(take(turn, swing).state, 'fighter-5', 'invisible'));
});

// --- Hypnotic Pattern, p. 141 --------------------------------------------------------------------------------------------------

test('Hypnotic Pattern: Charmed, Incapacitated and still, until hurt or shaken, and not for the Blinded', () => {
  mage(5, 'hypnotic-pattern');
  const state = scene(['mage A1'], ['ogre G5', 'bandit I5', 'cultist G8'], 'mage', (copy, get) => {
    tough('ogre', 'bandit', 'cultist')(copy, get);
    get('cultist').conditions.push('blinded');
  });
  const cast = take(state, 'spell:hypnotic-pattern', { change: { area: { point: { x: 5, y: 3 } } }, dice: [FAIL, FAIL] });
  assert.equal(only(cast.events, 'save').length, 2);
  for (const id of ['ogre', 'bandit']) assert.ok(has(cast.state, id, 'incapacitated') && has(cast.state, id, 'charmed'));
  assert.equal(speedsOf(cast.state, 'ogre').walk, 0);
  const shaken = later(cast.state, 'cultist', (copy, get) => { get('cultist').position = { x: 8, y: 5 }; });
  const wake = legalOptions(shaken).find(({ action }) => action.type === 'wake' && action.target === 'bandit');
  const woke = take(shaken, wake).state;
  assert.ok(!has(woke, 'bandit', 'incapacitated') && !has(woke, 'bandit', 'charmed'));
  assert.equal(speedsOf(woke, 'bandit').walk, 30);
  assert.ok(has(woke, 'ogre', 'charmed'));
});

test('Hypnotic Pattern: whoever can\'t be Charmed is not Incapacitated either', () => {
  mage(5, 'hypnotic-pattern');
  const state = scene(['mage A1'], ['zombie G5'], 'mage');
  const elf = scene(['mage A1'], ['animated-armor G5'], 'mage');
  assert.ok(has(take(state, 'spell:hypnotic-pattern', { change: { area: { point: { x: 5, y: 3 } } }, dice: [FAIL] }).state, 'zombie', 'charmed'));
  const armor = take(elf, 'spell:hypnotic-pattern', { change: { area: { point: { x: 5, y: 3 } } }, dice: [FAIL] }).state;
  assert.ok(!has(armor, 'animated-armor', 'incapacitated'));
  assert.ok(speedsOf(armor, 'animated-armor').walk > 0);
});

// --- Ice Storm, p. 141 ------------------------------------------------------------------------------------------------------------

test('Ice Storm: 2d10 and 4d6, and Difficult Terrain until the end of the caster\'s next turn', () => {
  mage(9, 'ice-storm');
  const state = scene(['mage A1'], ['ogre G5'], 'mage', tough('ogre'));
  const cast = take(state, 'spell:ice-storm', { change: { area: { point: { x: 7, y: 5 } } }, dice: [FAIL] });
  assert.deepEqual(formulas(cast.events), ['2d10 bludgeoning + 4d6 cold']);
  assert.equal(lost(cast.events, 'ogre'), rolled(cast.events));
  assert.equal(cast.state.encounter.zones[0].difficult, true);
  assert.equal(holds(cast.state), null);
  const next = until(cast.state, 'mage').state;
  assert.equal(next.encounter.zones.length, 1);
  assert.equal(take(next, 'end-turn').state.encounter.zones.length, 0);
});

// --- Major Image, p. 147 ---------------------------------------------------------------------------------------------------------------

test('Major Image: a larger image, without Concentration from a level 4 slot', () => {
  mage(7, 'major-image');
  const state = scene(['mage A3'], ['ogre G3'], 'mage');
  const option = legalOptions(state).find(({ id }) => id.startsWith('spell:major-image'));
  assert.equal(holds(take(state, option).state), 'Major Image');
  const higher = take(state, option, { change: { slot_level: 4 } }).state;
  assert.equal(holds(higher), null);
  assert.equal(higher.encounter.zones[0].area.size, 20);
});

// --- Modify Memory, p. 150 ----------------------------------------------------------------------------------------------------------------

test('Modify Memory: Charmed and Incapacitated until it is hurt or another spell is cast at it', () => {
  mage(9, 'modify-memory', 'light', 'bane');
  const state = scene(['mage C3'], ['ogre E3'], 'mage', tough('ogre'));
  const cast = take(state, 'spell:modify-memory:ogre', { dice: [[20, 1], [20, 1]] }).state;
  assert.ok(has(cast, 'ogre', 'incapacitated'));
  const turn = later(cast, 'mage');
  const bane = take(turn, 'spell:bane:ogre', { dice: [MAKE] }).state;
  assert.ok(!has(bane, 'ogre', 'incapacitated') && !has(bane, 'ogre', 'charmed'));
});

// --- Phantasmal Killer, p. 152 ---------------------------------------------------------------------------------------------------------------

test('Phantasmal Killer: 4d10, Disadvantage, and the damage again at the end of each turn it fails', () => {
  mage(9, 'phantasmal-killer');
  const state = scene(['mage C3'], ['ogre E3'], 'mage', tough('ogre'));
  const cast = take(state, 'spell:phantasmal-killer:ogre', { change: { slot_level: 5 }, dice: [FAIL] });
  assert.deepEqual(formulas(cast.events), ['5d10 psychic']);
  assert.equal(lost(cast.events, 'ogre'), rolled(cast.events));
  const turn = later(cast.state, 'ogre');
  const again = take(turn, 'end-turn', { dice: [FAIL] });
  assert.deepEqual(formulas(again.events), ['5d10 psychic']);
  assert.equal(lost(again.events, 'ogre'), rolled(again.events));
  const over = take(turn, 'end-turn', { dice: [MAKE] });
  assert.equal(lost(over.events, 'ogre'), 0);
  assert.equal(holds(over.state), null);
  const saved = take(state, 'spell:phantasmal-killer:ogre', { dice: [MAKE] });
  assert.equal(lost(saved.events, 'ogre'), half(rolled(saved.events)));
  assert.equal(holds(saved.state), null, 'the spell ends');
});

// --- Sleet Storm, p. 163, and Stinking Cloud, p. 165 -----------------------------------------------------------------------------------------------

test('Sleet Storm: Prone and no Concentration for whoever starts a turn in it, out of sight', () => {
  mage(5, 'sleet-storm');
  const state = scene(['mage A1'], ['ogre G5'], 'mage');
  const cast = take(state, 'spell:sleet-storm', { change: { area: { point: { x: 7, y: 5 } } } }).state;
  assert.equal(cast.encounter.zones[0].obscures, 'heavy');
  assert.ok(has(take(cast, 'end-turn', { dice: [FAIL] }).state, 'ogre', 'prone'));
});

test('Stinking Cloud: Poisoned, with no action, for whoever starts a turn in it', () => {
  mage(5, 'stinking-cloud');
  const state = scene(['mage A1'], ['ogre G5'], 'mage');
  const cast = take(state, 'spell:stinking-cloud', { change: { area: { point: { x: 7, y: 5 } } } }).state;
  assert.equal(cast.encounter.zones[0].obscures, 'heavy');
  const turn = take(cast, 'end-turn', { dice: [FAIL] }).state;
  assert.ok(has(turn, 'ogre', 'poisoned') && at(turn, 'ogre').used.action);
});

// --- Stoneskin, p. 165 -------------------------------------------------------------------------------------------------------------------------------

test('Stoneskin: Resistance to weapons, for diamond dust that it uses up', () => {
  mage(7, 'stoneskin');
  const bare = scene(['mage C3'], ['bandit D3'], 'mage');
  assert.ok(!ids(bare).includes('spell:stoneskin:mage'), 'not without the dust');
  const state = scene(['mage C3'], ['bandit D3'], 'mage', (copy) => {
    copy.characters.mage.state.inventory.push({ id: 'dust', item: 'diamond-dust', qty: 1, equipped: false, attuned: false, base: null });
  });
  const cast = take(state, 'spell:stoneskin:mage').state;
  assert.ok(!cast.characters.mage.state.inventory.some(({ item }) => item === 'diamond-dust'));
  const hit = take(later(cast, 'bandit'), 'attack:Scimitar:mage', { dice: [[20, 19], [6, 5]] });
  assert.equal(lost(hit.events, 'mage'), 3);
});

// --- Vampiric Touch, p. 171 ---------------------------------------------------------------------------------------------------------------------------------

test('Vampiric Touch: 3d6, half of it back, and again on later turns', () => {
  mage(7, 'vampiric-touch');
  const state = scene(['mage C3'], ['bandit D3', 'ogre G3'], 'mage', (copy, get) => {
    tough('bandit')(copy, get);
    copy.characters.mage.state.hp.current = 10;
  });
  const hpOf = (from) => from.characters.mage.state.hp.current;
  const cast = take(state, 'spell:vampiric-touch:bandit', { change: { slot_level: 4 }, dice: [[20, 15]] });
  assert.deepEqual(formulas(cast.events), ['4d6 necrotic']);
  assert.equal(hpOf(cast.state), 10 + half(rolled(cast.events)));
  assert.ok(!ids(state).includes('spell:vampiric-touch:ogre'), 'out of reach');
  const spent = slotsSpent(cast.state);
  const again = take(later(cast.state, 'mage'), 'spell:again:vampiric-touch:bandit', { dice: [[20, 15]] });
  assert.equal(hpOf(again.state), hpOf(cast.state) + half(rolled(again.events)));
  assert.deepEqual(slotsSpent(again.state), spent);
});

// --- Vitriolic Sphere, p. 172 -------------------------------------------------------------------------------------------------------------------------------------

test('Vitriolic Sphere: 10d4, and 5d4 at the end of the next turn of whoever failed', () => {
  mage(9, 'vitriolic-sphere');
  const state = scene(['mage A1'], ['ogre G5', 'bandit I5'], 'mage', tough('ogre', 'bandit'));
  const cast = take(state, 'spell:vitriolic-sphere', { change: { area: { point: { x: 7, y: 5 } } }, dice: [FAIL, MAKE] });
  assert.deepEqual(formulas(cast.events), ['10d4 acid']);
  assert.deepEqual([lost(cast.events, 'ogre'), lost(cast.events, 'bandit')], [rolled(cast.events), half(rolled(cast.events))]);
  const burns = take(later(cast.state, 'ogre'), 'end-turn').events;
  assert.deepEqual(formulas(burns), ['5d4 acid']);
  assert.equal(lost(burns, 'ogre'), rolled(burns));
  assert.equal(lost(take(later(cast.state, 'bandit'), 'end-turn').events, 'bandit'), 0);
});

// --- Animate Objects, p. 108 -------------------------------------------------------------------------------------

const brought = (state) => state.encounter.combatants.filter(({ summon }) => summon?.by === 'mage');
const zoneOf = (state) => state.encounter.zones[0];

test('Animate Objects: as many as the modifier, a Large one for two, and 1d6 more a slot level', () => {
  mage(11, 'animate-objects');
  const state = scene(['mage C3'], ['bandit G3'], 'mage', tough('bandit'));
  const { modifier, attack_bonus: bonus } = viewOf(state, 'mage').spellcasting[0];
  const many = take(state, 'spell:animate-objects:medium').state;
  assert.equal(brought(many).length, modifier);
  assert.ok(brought(many).every(({ id, side, position }) => side === 'left' && position && viewOf(many, id).max_hp === 10));
  const few = take(state, 'spell:animate-objects:large', { change: { slot_level: 6 } }).state;
  assert.equal(brought(few).length, Math.floor(modifier / 2));
  const [{ id }] = brought(few);
  assert.equal(few.encounter.order[few.encounter.order.indexOf('mage') + 1], id, 'right after its caster');
  const [slam] = viewOf(few, id).attacks;
  assert.deepEqual([slam.attack_bonus, slam.damage_parts[0].bonus], [bonus, 3 + modifier]);
  const hit = take(later(few, id), 'attack:Slam:bandit', { dice: [[20, 19]] });
  assert.deepEqual(formulas(hit.events), ['2d6 force + 1d6 force']);
  const over = take(later(few, 'mage', (copy) => { copy.characters.mage.state.concentration = null; }), 'end-turn').state;
  assert.equal(brought(over).length, 0, 'they end with the Concentration');
});

// --- Arcane Hand, p. 110 ------------------------------------------------------------------------------------------

test('Arcane Hand: a fist at once and as a Bonus Action, a push, and a grip that crushes', () => {
  mage(11, 'arcane-hand');
  const state = scene(['mage C3'], ['bandit G3', 'ogre K8'], 'mage', tough('bandit', 'ogre'));
  const { save_dc: dc, modifier } = viewOf(state, 'mage').spellcasting[0];
  const fist = take(state, 'spell:arcane-hand:bandit', { dice: [[20, 19]] });
  assert.deepEqual(formulas(fist.events), ['5d8 force']);
  assert.deepEqual(formulas(take(state, 'spell:arcane-hand:bandit', { change: { slot_level: 6 }, dice: [[20, 19]] }).events), ['7d8 force']);
  const next = later(fist.state, 'mage');
  const id = `spell:strike:zone-1:ogre`;
  const zone = zoneOf(next).id;
  const again = take(next, id.replace('zone-1', zone), { dice: [[20, 19]] });
  assert.deepEqual(formulas(again.events), ['5d8 force']);
  assert.ok(at(again.state, 'mage').used.bonus_action && !at(again.state, 'mage').used.action);
  // Forceful Hand: 5 feet and five times the modifier, and the hand goes along.
  const pushed = take(state, 'spell:arcane-hand:forceful:bandit', { change: { area: { point: { x: 4, y: 2 } } }, dice: [FAIL] }).state;
  assert.equal(at(pushed, 'bandit').position.x, 6 + 1 + modifier);
  assert.equal(zoneOf(pushed).point.x, 4 + 1 + modifier);
  // Grasping Hand: Grappled, with the caster's DC to get out, and 4d6 and the modifier each turn.
  const held = take(state, 'spell:arcane-hand:grasping:bandit', { dice: [FAIL] }).state;
  assert.ok(has(held, 'bandit', 'grappled'));
  assert.equal(held.encounter.effects[0].escape_dc, dc);
  const crushed = take(later(held, 'mage'), `spell:strike:crush:${zoneOf(held).id}:bandit`);
  assert.deepEqual(formulas(crushed.events), ['4d6 bludgeoning']);
  assert.ok(has(crushed.state, 'bandit', 'grappled'));
  assert.ok(ids(later(held, 'bandit')).some((x) => x.startsWith('action:escape') || x.startsWith('attack:escape')));
  const elsewhere = take(later(held, 'mage'), `spell:strike:${zoneOf(held).id}:ogre`).state;
  assert.ok(!has(elsewhere, 'bandit', 'grappled'), 'it lets go to strike someone else');
});

// --- Conjure Elemental, p. 118 ---------------------------------------------------------------------------------------

test('Conjure Elemental: whoever starts its turn beside it saves, one at a time, and again as its turns start', () => {
  mage(11, 'conjure-elemental');
  const state = scene(['mage A1'], ['bandit G3', 'ogre G5'], 'mage', tough('bandit', 'ogre'));
  const cast = take(state, 'spell:conjure-elemental:lightning:bandit', { change: { damage_type: 'fire', area: { point: { x: 7, y: 2 } } } });
  assert.deepEqual(formulas(cast.events), [], 'nothing as it appears');
  const start = (from, who, how) => {
    const before = later(from, 'mage', (copy) => { copy.encounter.order = ['mage', who, who === 'ogre' ? 'bandit' : 'ogre']; copy.encounter.turn = 0; });
    return take(before, 'end-turn', { yes: () => true, ...how });
  };
  const caught = start(cast.state, 'bandit', { dice: [FAIL] });
  assert.deepEqual(formulas(caught.events), ['8d8 fire']);
  assert.ok(has(caught.state, 'bandit', 'restrained'));
  assert.deepEqual(formulas(start(caught.state, 'ogre', {}).events), [], 'it holds someone already');
  const again = start(caught.state, 'bandit', { dice: [FAIL] });
  assert.deepEqual(formulas(again.events), ['4d8 fire']);
  const free = start(caught.state, 'bandit', { dice: [MAKE, MAKE] }); // with Disadvantage, Restrained
  assert.ok(!has(free.state, 'bandit', 'restrained'));
  assert.equal(holds(free.state), 'Conjure Elemental');
  assert.equal(only(take(later(caught.state, 'bandit'), 'end-turn', { yes: () => false }).events, 'save').length, 0, 'not as its turn ends');
});

// --- Conjure Minor Elementals, p. 118 -----------------------------------------------------------------------------------

test('Conjure Minor Elementals: 2d8 more on each hit within 15 feet, and rough ground for enemies', () => {
  mage(9, 'conjure-minor-elementals', 'fire-bolt');
  const state = scene(['mage C3', 'fighter C4'], ['bandit E3', 'ogre L3'], 'mage', tough('bandit', 'ogre'));
  const cast = take(state, 'spell:conjure-minor-elementals', { change: { slot_level: 5 } }).state;
  const turn = later(cast, 'mage');
  const near = take(turn, 'spell:fire-bolt:bandit', { change: { element: 'cold' }, dice: [[20, 19], [20, 19]] });
  assert.match(formulas(near.events).join(), /3d8 cold/);
  assert.doesNotMatch(formulas(take(turn, 'spell:fire-bolt:ogre', { dice: [[20, 19]] }).events).join(), /3d8/);
  const [dagger] = ids(later(cast, 'fighter')).filter((id) => id.startsWith('attack:') && id.endsWith(':bandit'));
  if (dagger) assert.doesNotMatch(formulas(take(later(cast, 'fighter'), dagger, { dice: [[20, 19]] }).events).join(), /3d8/);
  const reach = (who) => legalOptions(later(cast, who)).find(({ to }) => to === 'D3')?.feet;
  assert.equal(reach('bandit'), 10);
  assert.equal(reach('fighter'), 5);
});

// --- Dimension Door, p. 123 ------------------------------------------------------------------------------------------------

test('Dimension Door: anywhere within 500 feet, with a friend, and 4d6 each into someone unseen', () => {
  mage(7, 'dimension-door');
  const state = scene(['mage C3', 'fighter C4'], ['bandit E3'], 'mage', tough('mage'));
  const gone = take(state, 'spell:dimension-door:fighter', { change: { to: { x: 18, y: 10 } } }).state;
  assert.deepEqual(at(gone, 'mage').position, { x: 18, y: 10 });
  const { x, y } = at(gone, 'fighter').position;
  assert.ok(Math.max(Math.abs(x - 18), Math.abs(y - 10)) === 1);
  assert.deepEqual(at(take(state, 'spell:dimension-door').state, 'fighter').position, { x: 2, y: 3 });
  const into = take(state, 'spell:dimension-door:fighter', { change: { to: { x: 4, y: 2 } } });
  assert.deepEqual(at(into.state, 'mage').position, { x: 2, y: 2 });
  assert.deepEqual(formulas(into.events), ['4d6 force', '4d6 force']);
  assert.equal(slotsSpent(into.state)[3], 1);
});

// --- Dominate Beast and Person, pp. 125 and 126 ------------------------------------------------------------------------------

test('Dominate Person: it fights for its caster until a save that comes with each damage', () => {
  mage(9, 'dominate-person');
  const state = scene(['mage C3', 'fighter G4'], ['bandit G3', 'bandit H8', 'ogre M3'], 'mage', tough('bandit-1'));
  assert.ok(!ids(state).includes('spell:dominate-person:ogre'), 'only a Humanoid');
  assert.equal(only(take(state, 'spell:dominate-person:bandit-1', { dice: [[20, 1], [20, 20]] }).events, 'save')[0].success, true, 'with Advantage in a fight');
  const cast = take(state, 'spell:dominate-person:bandit-1', { dice: [[20, 1], [20, 2]] }).state;
  assert.equal(at(cast, 'bandit-1').side, 'left');
  const turn = later(cast, 'bandit-1');
  assert.ok(!ids(turn).some((id) => id.endsWith(':fighter') && id.startsWith('attack:')));
  const mine = later(cast, 'fighter');
  assert.ok(!ids(mine).some((id) => id.endsWith(':bandit-1') && id.startsWith('attack:')));
  const other = later(cast, 'bandit-2', (_, get) => { get('bandit-2').position = { x: 7, y: 2 }; });
  const swing = ids(other).find((id) => /^attack:Scimitar.*:bandit-1$/.test(id));
  const free = take(other, swing, { dice: [[20, 19], [6, 3], MAKE] });
  assert.equal(at(free.state, 'bandit-1').side, 'right');
  assert.equal(holds(free.state), null);
  const stays = take(other, swing, { dice: [[20, 19], [6, 3], FAIL] }).state;
  assert.equal(at(stays, 'bandit-1').side, 'left');
});

test('Dominate Beast: a Beast, for longer with a higher slot; a side with nobody else left has lost', () => {
  mage(13, 'dominate-beast');
  const state = scene(['mage C3'], ['lion G3'], 'mage', tough('lion'));
  const won = take(state, 'spell:dominate-beast:lion', { dice: [[20, 1], [20, 2]] });
  assert.deepEqual([won.state.over?.winner, won.state.over?.reason], ['left', 'dominated']);
  const goes = scene(['mage C3'], ['lion G3'], 'mage', tough('lion'), { changes: { 'dominated.alone': 'fights_on' } });
  const on = take(goes, 'spell:dominate-beast:lion', { dice: [[20, 1], [20, 2]] }).state;
  assert.equal(on.over, null);
  const lasts = (level) => take(goes, 'spell:dominate-beast:lion', { change: { slot_level: level }, dice: [[20, 1], [20, 2]] }).state.encounter.effects[0].ends.count;
  assert.deepEqual([4, 5, 6, 7].map(lasts), [10, 100, 600, 4800]);
});

// --- Faithful Hound, p. 129 -------------------------------------------------------------------------------------------------------

test('Faithful Hound: it bites one enemy beside it as each of its caster’s turns starts, and moves 30 feet', () => {
  mage(7, 'faithful-hound');
  const state = scene(['mage C3'], ['bandit G3', 'ogre K3'], 'mage', tough('bandit', 'ogre'));
  const cast = take(state, 'spell:faithful-hound:bandit').state;
  assert.equal(holds(cast), null);
  const before = later(cast, 'ogre', (copy) => { copy.encounter.order = ['ogre', 'mage', 'bandit']; copy.encounter.turn = 0; });
  const bite = take(before, 'end-turn', { dice: [FAIL] });
  assert.deepEqual(formulas(bite.events), ['4d8 force']);
  assert.equal(lost(bite.events, 'bandit'), rolled(bite.events));
  assert.equal(lost(take(before, 'end-turn', { dice: [MAKE] }).events, 'bandit'), 0);
  assert.ok(!ids(later(cast, 'mage', (copy) => { copy.encounter.zones[0].fresh = true; })).some((id) => id.startsWith('spell:move_zone')));
  const moved = take(bite.state, `spell:move_zone:${zoneOf(cast).id}:ogre`);
  assert.ok(at(moved.state, 'mage').used.action);
});

// --- Mislead, p. 150 --------------------------------------------------------------------------------------------------------------------

test('Mislead: Invisible until it acts, and the first hit of each enemy goes through the double', () => {
  mage(9, 'mislead', 'fire-bolt');
  const state = scene(['mage C3'], ['bandit D3'], 'mage', tough('bandit'));
  const cast = take(state, 'spell:mislead').state;
  assert.ok(has(cast, 'mage', 'invisible'));
  const hit = [[20, 19], [20, 19]];
  const first = take(later(cast, 'bandit'), 'attack:Scimitar:mage', { dice: hit });
  assert.equal(lost(first.events, 'mage'), 0);
  const second = take(later(first.state, 'bandit'), 'attack:Scimitar:mage', { dice: hit });
  assert.ok(lost(second.events, 'mage') > 0);
  const acts = take(later(cast, 'mage'), 'spell:fire-bolt:bandit').state;
  assert.ok(!has(acts, 'mage', 'invisible'));
  assert.ok(lost(take(later(acts, 'bandit'), 'attack:Scimitar:mage', { dice: hit }).events, 'mage') > 0);
});

// --- Resilient Sphere, p. 158 ---------------------------------------------------------------------------------------------------------------

test('Resilient Sphere: nothing gets in or out, and whoever is in it stays where it is', () => {
  mage(7, 'resilient-sphere', 'fireball');
  const state = scene(['mage C3', 'fighter G4'], ['bandit G3', 'bandit I3', 'young-red-dragon M3'], 'mage', tough('bandit-1', 'bandit-2'));
  assert.equal(take(state, 'spell:resilient-sphere:bandit-1', { dice: [MAKE] }).state.characters.mage.state.concentration, null);
  const cast = take(state, 'spell:resilient-sphere:bandit-1', { dice: [FAIL] }).state;
  const turn = later(cast, 'bandit-1');
  assert.ok(!ids(turn).some((id) => /^(attack|move):/.test(id)));
  assert.ok(!ids(later(cast, 'fighter')).some((id) => id.startsWith('attack:') && id.endsWith(':bandit-1')));
  const burst = take(later(cast, 'mage'), 'spell:fireball', { change: { area: { point: { x: 7.5, y: 2.5 } } } }).events;
  assert.equal(lost(burst, 'bandit-1'), 0);
  assert.ok(lost(burst, 'bandit-2') > 0);
  // A willing friend makes no save.
  const kept = take(state, 'spell:resilient-sphere:fighter');
  assert.equal(only(kept.events, 'save').length, 0);
  assert.equal(marks(kept.state, 'fighter', 'Resilient Sphere').length, 1);
});

// --- Summon Dragon, p. 166 ---------------------------------------------------------------------------------------------------------------------

test('Summon Dragon: AC, Hit Points and Rends by the slot, and a Resistance shared with its caster', () => {
  mage(13, 'summon-dragon');
  const state = scene(['mage C3'], ['bandit J3'], 'mage', tough('bandit'));
  const cast = take(state, 'spell:summon-dragon:spirit', { change: { slot_level: 6, summon: { forms: ['spirit'], choices: { resistance: 'cold' } } } }).state;
  const [dragon] = brought(cast);
  const view = viewOf(cast, dragon.id);
  assert.deepEqual([view.armor_class, view.max_hp, view.attacks_per_action, view.attacks[0].damage_parts[0].bonus], [20, 60, 3, 10]);
  assert.ok(marks(cast, 'mage', 'Summon Dragon').some(({ modifier }) => modifier.resists.includes('cold')));
  const turn = later(cast, dragon.id);
  assert.match(formulas(take(turn, 'attack:Rend:bandit', { dice: [[20, 19]] }).events).join(), /1d6 piercing/);
  assert.equal(holds(cast), 'Summon Dragon');
});

// --- Passwall, p. 151 ------------------------------------------------------------------------------------------------------------

/** Two rooms: one with a thin wall between them, and one with ten feet of stone. */
const ROOMS = { id: 'two-rooms', name: 'Two Rooms', type: 'map', size: [12, 6], light: 'bright' };
content.maps.set('thin-wall', { ...ROOMS, id: 'thin-wall', walls: [{ from: [6, 0], to: [6, 6], blocks: ['move', 'sight'] }] });
content.maps.set('thick-wall', { ...ROOMS, id: 'thick-wall', squares: { wall: ['F', 'G'].flatMap((x) => [1, 2, 3, 4, 5, 6].map((y) => `${x}${y}`)) } });

test('Passwall: a way five feet wide through a wall, up to 20 feet deep, that everyone can use', () => {
  mage(9, 'passwall', 'fire-bolt');
  for (const [map, from, to] of [['thin-wall', { x: 5, y: 2 }, { x: 6, y: 2 }], ['thick-wall', { x: 4, y: 2 }, { x: 7, y: 2 }]]) {
    const state = scene(['mage C3'], ['bandit K3'], 'mage', tough('bandit'), { map });
    assert.ok(!ids(state).includes('spell:fire-bolt:bandit'), 'the wall is in the way');
    const { state: open } = take(state, 'spell:passwall', { change: { passage: { from, to } } });
    const turn = later(open, 'mage');
    assert.ok(ids(turn).includes('spell:fire-bolt:bandit'), map);
    const bandit = later(open, 'bandit', (_, get) => { get('bandit').position = { x: to.x, y: 2 }; });
    assert.ok(legalOptions(bandit).some(({ to: at }) => at === 'E3'), 'and it can walk through');
    const beside = later(open, 'bandit', (_, get) => { get('bandit').position = { x: to.x, y: 4 }; });
    assert.ok(legalOptions(beside).filter(({ to: at }) => at === 'E3').every(({ feet }) => feet > 15), 'only there');
  }
});

// --- Phantom Steed, p. 152 ------------------------------------------------------------------------------------------------------------

test('Phantom Steed: cast before the fight, a Speed of 100 feet for its rider, and gone once it is hurt', () => {
  mage(5, 'phantom-steed');
  const profiles = new Map(content.profiles).set('ready', { rules: [{ if: 'before-fight', do: 'phantom-steed', strength: 'always', on: true }] });
  const from = { ...content, profiles };
  const sides = [{ name: 'left', members: [{ use: 'mage', at: 'B5', profile: 'ready' }] }, { name: 'right', members: [{ use: 'ogre', at: 'R5' }] }];
  const state = createFight({ id: 'test', map: 'open-field-20x12', sides }, from, 1);
  const [steed] = brought(state);
  assert.equal(at(state, 'mage').rides, steed.id);
  const mine = onTurnOf(state, 'mage', () => {}, from);
  assert.ok(Math.max(...legalOptions(mine).map(({ feet = 0 }) => feet)) > 60);
  assert.equal(speedsOf(mine, 'mage').walk, 100);
  const hurt = onTurnOf(state, 'mage', (_, get) => { get(steed.id).hp -= 1; }, from);
  const after = take(hurt, 'end-turn').state;
  assert.equal(brought(after).length, 0);
  assert.equal(at(after, 'mage').rides, undefined);
});
