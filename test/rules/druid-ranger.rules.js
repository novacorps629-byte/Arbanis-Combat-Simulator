// The Druid's and the Ranger's spells and features do what the SRD 5.2.1 PDF says. Changing shape
// has a file of its own (shapes.rules.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { readableLog } from '../../src/log/readable.js';
import { tallyFight } from '../../src/run/tally.js';
import { calmly, changed, content, endTurn, fight, onTurnOf, strike, withDice } from './arena.js';
import { mage } from './heroes.js';

const only = (events, type) => events.filter((event) => event.type === type);
const at = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const ids = (state) => legalOptions(state).map(({ id }) => id);
const find = (state, id) => {
  const found = legalOptions(state).find((o) => o.id === id);
  assert.ok(found, `${id} isn't an option. These are: ${ids(state).filter((x) => !x.startsWith('move:')).join(', ')}`);
  return found;
};
/** "You can force that creature to make a saving throw": whoever is asked says yes. */
const agreed = (done) => {
  while (done.state.encounter.pending) {
    const { state, events } = applyOption(done.state, legalOptions(done.state)[0]);
    done = { state, events: [...done.events, ...events] };
  }
  return done;
};
const take = (state, id, change = {}) => {
  const option = find(state, id);
  return agreed(calmly(state, { ...option, action: { ...option.action, ...change } }));
};
const FRESH = { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, cast_this_turn: { slot: false, quickened: false, leveled: false } };
/** The next round, on this creature's turn, with nothing used yet. */
const later = (state, who, change = () => {}) => onTurnOf(state, who, (copy, get) => {
  copy.encounter.round += 1;
  Object.assign(get(who), structuredClone(FRESH));
  change(copy, get);
});
const start = (left, right, who = 'mage', setup) => onTurnOf(fight(left, right, setup), who);
const feetTo = (state, square) => legalOptions(state).find(({ to }) => to === square)?.feet;
const damageTo = (events, who) => only(events, 'damage').filter((e) => e.target === who || e.who === who);

// --- Call Lightning, p. 114 --------------------------------------------------------------------------

test('Call Lightning: a bolt at once, and another with a Magic action on each later turn', () => {
  mage(5, 'call-lightning');
  let state = start(['mage C5'], ['ogre H5', 'bandit M5']);
  const first = take(state, 'spell:call-lightning', { area: { point: { x: 7.5, y: 4.5 } } });
  assert.equal(only(first.events, 'save')[0].ability, 'dex');
  state = later(first.state, 'mage');
  const slots = viewOf(state, 'mage').spell_slots;
  const again = take(state, 'spell:again:call-lightning:ogre');
  assert.equal(only(again.events, 'save').length, 1);
  assert.deepEqual(viewOf(again.state, 'mage').spell_slots, slots, 'no slot is spent');
  assert.equal(at(again.state, 'mage').used.action, true);
  assert.equal(only(again.events, 'action')[0].does, 'Call Lightning');
  // Not from outside the cloud, which has a radius of 60 feet.
  const far = changed(state, (copy, get) => { get('bandit').position = { x: 19, y: 4 }; });
  assert.ok(!ids(far).includes('spell:again:call-lightning:bandit'));
  // And not without Concentration.
  const ended = changed(state, (copy) => { copy.characters.mage.state.concentration = null; });
  assert.ok(whyNot(ended, find(state, 'spell:again:call-lightning:ogre')).length);
});

// --- Heat Metal, p. 139 ---------------------------------------------------------------------------------

test('Heat Metal: Fire damage at once and with later Bonus Actions, for metal only', () => {
  mage(3, 'heat-metal');
  const state = start(['mage C5'], ['bandit G5', 'zombie H7', 'guard G7']);
  assert.ok(!ids(state).includes('spell:heat-metal:zombie'), 'a Zombie has nothing of metal');
  const failed = take(changed(withDice(state, [8, 2], [8, 2], [20, 1]), (copy, get) => { get('bandit').hp = 11; }), 'spell:heat-metal:bandit');
  assert.equal(only(failed.events, 'hp').find(({ who }) => who === 'bandit').to, 7);
  assert.equal(only(failed.events, 'drops')[0].who, 'bandit');
  assert.ok(!ids(later(failed.state, 'mage')).includes('spell:again:heat-metal:bandit'), 'its weapon lies on the ground');
  const kept = take(changed(withDice(state, [8, 2], [8, 2], [20, 20]), (copy, get) => { get('bandit').hp = 11; }), 'spell:heat-metal:bandit');
  assert.equal(only(kept.events, 'drops').length, 0);
  const next = later(kept.state, 'mage');
  const again = find(next, 'spell:again:heat-metal:bandit');
  assert.equal(again.cost, 'bonus_action');
  assert.ok(only(applyOption(withDice(next, [8, 1], [8, 1], [20, 20]), again).events, 'damage').length);
});

test('Heat Metal: armor stays on, so its wearer has Disadvantage until the caster\'s next turn', () => {
  mage(3, 'heat-metal');
  const state = start(['mage C5'], ['guard D5']);
  const { state: hot } = take(withDice(state, [8, 1], [8, 1], [20, 20]), 'spell:heat-metal:guard');
  const { events } = strike(later(hot, 'guard'), 'Spear', 'mage');
  assert.equal(only(events, 'attack')[0].mode ?? only(events, 'attack')[0].how, 'disadvantage');
});

// --- Barkskin, p. 112 -------------------------------------------------------------------------------------

test('Barkskin: an AC of at least 17, without Concentration', () => {
  mage(3, 'barkskin');
  const state = start(['mage C5', 'fighter D5'], ['zombie H5']);
  const before = viewOf(state, 'mage').armor_class;
  assert.ok(before < 17);
  const { state: tough } = take(state, 'spell:barkskin:mage');
  assert.equal(viewOf(tough, 'mage').armor_class, 17);
  assert.equal(at(tough, 'mage').used.bonus_action, true);
  assert.equal(tough.characters.mage.state.concentration, null);
});

// --- Shillelagh, p. 162 -------------------------------------------------------------------------------------

test('Shillelagh: the spellcasting ability and a better die for a Club or Quarterstaff in hand', () => {
  mage(5, 'shillelagh');
  const armed = (state) => changed(state, (copy) => {
    copy.characters.mage.state.inventory.push({ ...copy.characters.mage.state.inventory[0], uid: 'staff', item: 'quarterstaff', qty: 1 });
  });
  assert.ok(!ids(start(['mage C5'], ['zombie D5'])).some((id) => id.startsWith('spell:shillelagh')));
  const state = armed(start(['mage C5'], ['zombie D5']));
  const { state: ready } = take(state, 'spell:shillelagh:Quarterstaff');
  const line = viewOf(ready, 'mage').attacks.find(({ name }) => name === 'Quarterstaff');
  const [{ attack_bonus: spells, modifier }] = viewOf(ready, 'mage').spellcasting;
  assert.equal(line.attack_bonus, spells);
  assert.deepEqual([line.damage_parts[0].dice, line.damage_parts[0].bonus, line.damage_parts[0].type], ['1d10', modifier, 'force']);
});

// --- Pass without Trace, p. 151 -------------------------------------------------------------------------------

test('Pass without Trace: +10 to Stealth for the caster\'s side within 30 feet', () => {
  mage(3, 'pass-without-trace');
  content.maps.set('night', { ...content.maps.get('open-field-20x12'), id: 'night', light: 'dark' });
  const state = start(['mage B2', 'ranger C2'], ['bandit L7'], 'mage', { map: 'night' });
  const { state: quiet } = take(state, 'spell:pass-without-trace');
  const hides = (from) => only(take(withDice(later(from, 'ranger'), [20, 10]), 'action:hide').events, 'check')[0].total;
  assert.equal(hides(quiet), hides(state) + 10);
  const apart = changed(quiet, (copy, get) => { get('mage').position = { x: 10, y: 1 }; });
  assert.equal(hides(apart), hides(state));
});

// --- Conjure Animals, p. 117, and Conjure Woodland Beings, p. 118 -----------------------------------------------

test('Conjure Animals: the pack hurts who it moves to, and moves along with its caster', () => {
  mage(5, 'conjure-animals');
  const state = start(['mage C5'], ['ogre H5', 'ogre P5']);
  const { state: cast } = take(state, 'spell:conjure-animals:ogre-1');
  assert.ok(!ids(later(cast, 'mage')).some((id) => id.startsWith('spell:move')), 'only when the caster moves');
  const walked = take(later(cast, 'mage'), 'move:D5').state;
  const moved = walked.encounter.zones[0].point;
  const farther = changed(walked, (copy, get) => { get('ogre-2').position = { x: moved.x + 6, y: moved.y }; });
  const { state: after, events } = take(farther, `spell:move:${walked.encounter.zones[0].id}:ogre-2`);
  assert.deepEqual(only(events, 'save').map(({ who }) => who), ['ogre-2']);
  assert.ok(!ids(after).some((id) => id.startsWith('spell:move')), 'once a turn');
});

test('Conjure Woodland Beings: damage in the Emanation, and Disengage as a Bonus Action', () => {
  mage(7, 'conjure-woodland-beings');
  const state = start(['mage C5'], ['zombie D5']);
  const disengages = (from) => legalOptions(from).some(({ action, cost }) => action.type === 'disengage' && cost === 'bonus_action');
  assert.equal(disengages(state), false);
  const { state: cast } = take(state, 'spell:conjure-woodland-beings');
  assert.equal(disengages(cast), true);
  const { events } = agreed(endTurn(later(cast, 'zombie')));
  const [save] = only(events, 'save');
  assert.equal(save.who, 'zombie');
});

// --- Giant Insect, pp. 135-136 -----------------------------------------------------------------------------------

test('Giant Insect: a Large ally on the map that acts after its caster and ends with the spell', () => {
  mage(9, 'giant-insect');
  const state = start(['mage C5'], ['zombie H5']);
  const { state: cast, events } = take(state, 'spell:giant-insect:wasp', { slot_level: 5 });
  const [{ who, creature }] = only(events, 'arrives');
  // "AC 11 + the spell's level", "HP 30 + 10 for each spell level above 4".
  assert.deepEqual([creature.ac, creature.max, creature.side], [16, 40, 'left']);
  assert.equal(viewOf(cast, who).size, 'large');
  const { order } = cast.encounter;
  assert.equal(order.indexOf(who), order.indexOf('mage') + 1);
  assert.equal(endTurn(cast).state.encounter.order[endTurn(cast).state.encounter.turn], who);
  const log = [...fight(['mage C5'], ['zombie H5']).opening, ...events];
  assert.match(readableLog(log), /Giant Insect appears at/);
  assert.equal(tallyFight(log).creatures[who].side, 'left');
  // Not where someone stands, nor out of range.
  const option = find(state, 'spell:giant-insect:wasp');
  assert.ok(whyNot(state, { ...option, action: { ...option.action, to: { x: 7, y: 4 } } }).length);
  assert.ok(whyNot(state, { ...option, action: { ...option.action, to: { x: 17, y: 4 } } }).length);
});

// --- Wind Wall, p. 174, and Antilife Shell, p. 109 -----------------------------------------------------------------

test('Wind Wall: damage where it rises, and no arrow gets through', () => {
  mage(5, 'wind-wall');
  const state = start(['mage C5', 'ranger D5'], ['bandit K5']);
  const { state: cast } = take(state, 'spell:wind-wall:straight', { wall: { from: { x: 7, y: 0 }, to: { x: 7, y: 9 } } });
  const shot = (from) => legalOptions(later(from, 'ranger')).filter(({ kind, action, target }) => kind === 'attack' && action.attack === 'Longbow' && target === 'bandit');
  assert.equal(shot(state).length, 1);
  assert.equal(shot(cast).length, 0);
});

test('Antilife Shell: the living can\'t come in, or reach in, but can shoot', () => {
  mage(9, 'antilife-shell');
  const state = start(['mage C5'], ['bandit G5', 'zombie G7', 'ogre D5']);
  const { state: cast } = take(state, 'spell:antilife-shell');
  const inside = ({ to }) => ['B4', 'C4', 'D4', 'D6', 'E5', 'E4'].includes(to);
  assert.equal(legalOptions(later(cast, 'bandit')).filter(inside).length, 0);
  assert.ok(legalOptions(later(cast, 'zombie')).filter(inside).length > 0, 'the Undead walk through it');
  assert.ok(legalOptions(later(cast, 'bandit')).some(({ action, target }) => action.attack === 'Light Crossbow' && target === 'mage'));
});

// --- plants and trees: pp. 153, 164 and 170 --------------------------------------------------------------------------

test('Plant Growth: four feet for every foot, where there are plants and nobody of one\'s own', () => {
  mage(5, 'plant-growth');
  const state = start(['mage B5'], ['bandit L5']);
  const { state: grown } = take(state, 'spell:plant-growth');
  assert.equal(grown.characters.mage.state.concentration, null, 'it is Instantaneous');
  assert.equal(feetTo(later(state, 'bandit'), 'K5'), 5);
  assert.equal(feetTo(later(grown, 'bandit'), 'K5'), 20);
  assert.equal(feetTo(later(grown, 'bandit'), 'J5'), undefined);
  assert.equal(feetTo(later(grown, 'mage'), 'C5'), 5, 'it left out its own side');
  // Nothing grows on bare stone.
  const bare = start(['mage B5'], ['bandit H5'], 'mage', { map: 'stone-yard-16x12' });
  assert.ok(!ids(bare).some((id) => id.startsWith('spell:plant-growth')));
});

test('Speak with Plants: undergrowth makes way, or plants get in the way', () => {
  mage(5, 'speak-with-plants');
  const state = start(['mage C2'], ['bandit K5'], 'mage', { map: 'forest-road-12x8' });
  assert.equal(feetTo(state, 'D2'), 10, 'undergrowth is Difficult Terrain');
  const { state: clear } = take(state, 'spell:speak-with-plants:clear');
  assert.equal(feetTo(clear, 'D2'), 5);
  const open = start(['mage C5'], ['bandit K5']);
  const { state: thick } = take(open, 'spell:speak-with-plants:thicken');
  assert.equal(feetTo(thick, 'D5'), 10);
});

test('Tree Stride: into one tree and out of another, for 10 feet of movement, once a turn', () => {
  mage(9, 'tree-stride');
  const setup = { map: 'forest-road-12x8' };
  const state = start(['mage B2'], ['bandit J4'], 'mage', setup);
  assert.ok(!ids(state).some((id) => id.startsWith('spell:stride')));
  const { state: cast } = take(state, 'spell:tree-stride');
  const { state: gone, events } = take(cast, 'spell:stride:tree-stride', { to: { x: 9, y: 6 } });
  assert.deepEqual(at(gone, 'mage').position, { x: 9, y: 6 });
  assert.equal(at(gone, 'mage').moved, 10);
  assert.equal(only(events, 'move')[0].to, 'J7');
  assert.ok(!ids(gone).some((id) => id.startsWith('spell:stride')));
  // Out in the open there is no tree to step into.
  const option = find(cast, 'spell:stride:tree-stride');
  assert.ok(whyNot(cast, { ...option, action: { ...option.action, from: { x: 1, y: 4 } } }).length);
});

// --- Produce Flame, p. 156, and Animal Friendship, p. 107 -------------------------------------------------

test('Produce Flame: a Bonus Action to have it, then a Magic action each turn to hurl fire up to 60 feet', () => {
  mage(5, 'produce-flame');
  const state = start(['mage C5'], ['bandit I5', 'bandit R5']);
  const { state: lit } = take(state, 'spell:produce-flame');
  assert.equal(at(lit, 'mage').used.bonus_action, true);
  assert.ok(!ids(lit).includes('spell:wield:produce-flame:bandit-2'), '75 feet away');
  const { state: thrown, events } = take(withDice(lit, [20, 15], [8, 3], [8, 4]), 'spell:wield:produce-flame:bandit-1');
  assert.equal(only(events, 'attack')[0].total, 15 + viewOf(state, 'mage').spellcasting[0].attack_bonus);
  assert.equal(only(events, 'damage')[0].parts[0].type, 'fire');
  assert.equal(only(events, 'hp').find(({ who }) => who === 'bandit-1').from - only(events, 'hp').find(({ who }) => who === 'bandit-1').to, 7, '2d8 at level 5');
  assert.ok(ids(later(thrown, 'mage', (_, get) => { get('bandit-1').hp = 11; get('bandit-1').defeated = false; })).includes('spell:wield:produce-flame:bandit-1'), 'again on the next turn');
});

test('Animal Friendship: Charms a Beast until the caster or an ally hurts it', () => {
  mage(3, 'animal-friendship');
  const state = start(['mage C5', 'fighter C6'], ['wolf D5', 'wolf D6', 'bandit E5']);
  assert.ok(!ids(state).includes('spell:animal-friendship:bandit'), 'only a Beast');
  const { state: tame } = take(withDice(state, [20, 1], [20, 1]), 'spell:animal-friendship:wolf-1', { targets: ['wolf-1', 'wolf-2'], slot_level: 2 });
  const charmed = (from) => ['wolf-1', 'wolf-2'].filter((id) => viewOf(from, id).conditions.includes('charmed'));
  assert.deepEqual(charmed(tame), ['wolf-1', 'wolf-2']);
  const attacks = legalOptions(later(tame, 'wolf-1')).filter(({ kind }) => kind === 'attack').map(({ target }) => target);
  assert.ok(attacks.includes('fighter') && !attacks.includes('mage'), 'it spares only its charmer');
  const other = strike(withDice(later(tame, 'bandit', (_, get) => { get('wolf-1').side = 'left'; get('wolf-1').hp = 11; }), [20, 19]), 'Scimitar', 'wolf-1');
  assert.deepEqual(charmed(other.state), ['wolf-1', 'wolf-2'], 'someone else may hurt it');
  const { state: over } = strike(withDice(later(tame, 'fighter', (_, get) => { get('wolf-1').hp = 60; }), [20, 19]), 'Greatsword', 'wolf-1');
  assert.deepEqual(charmed(over), [], '"the spell ends"');
});
