// The Wizard's and Sorcerer's level 2 spells do what the SRD 5.2.1 PDF says (Build Plan, P23). Every
// spell is cast through the options of a fight. Page numbers are the PDF's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, context, legalOptions, observe, viewOf, whyNot } from '../../src/rules/fight.js';
import { attack, changed, content, fight, onTurnOf } from './arena.js';
import { moverOf } from '../../engine/dist/index.js';
import { mage } from './heroes.js';
import { at, FAIL, find, formulas, has, ids, later, lost, MAKE, only, plainly, scene, take, tough, until } from './spell-scenes.js';

/** Feet it can go with each of its Speeds. */
const speedsOf = (state, id) => moverOf(state.encounter, context(state), at(state, id), { extra: 0 }).budgets;

// --- Acid Arrow, p. 107 ------------------------------------------------------------------------------

test('Acid Arrow: 4d4 now and 2d4 at the end of the target\'s next turn, or half of the first on a miss', () => {
  mage(3, 'acid-arrow');
  const state = scene(['mage C3'], ['bandit E3'], 'mage', tough('bandit'));
  const hit = take(state, 'spell:acid-arrow:bandit', { dice: [[20, 15], [4, 1], [4, 2], [4, 3], [4, 4]] });
  assert.equal(lost(hit.events, 'bandit'), 10);
  const turn = later(hit.state, 'bandit');
  const after = take(turn, 'end-turn', { dice: [[4, 3], [4, 4]] });
  assert.equal(lost(after.events, 'bandit'), 7);
  assert.equal(lost(take(later(after.state, 'bandit'), 'end-turn').events, 'bandit'), 0, 'only once');
  const miss = take(state, 'spell:acid-arrow:bandit', { dice: [[20, 2], [4, 1], [4, 2], [4, 3], [4, 4]] });
  assert.equal(lost(miss.events, 'bandit'), 5);
  assert.equal(lost(take(later(miss.state, 'bandit'), 'end-turn').events, 'bandit'), 0);
});

test('Acid Arrow: 1d4 more of both for each slot level above 2', () => {
  mage(5, 'acid-arrow');
  const state = scene(['mage C3'], ['bandit E3'], 'mage', tough('bandit'));
  const hit = take(state, 'spell:acid-arrow:bandit', { change: { slot_level: 3 }, dice: [[20, 15], ...Array(5).fill([4, 2])] });
  assert.equal(lost(hit.events, 'bandit'), 10);
  assert.equal(lost(take(later(hit.state, 'bandit'), 'end-turn', { dice: Array(3).fill([4, 2]) }).events, 'bandit'), 6);
});

// --- Alter Self, p. 107 ------------------------------------------------------------------------------

test('Alter Self: claws of 1d6 with the spellcasting ability, or a Swim Speed, and a Magic action to change', () => {
  mage(3, 'alter-self');
  const state = scene(['mage C3'], ['bandit D3'], 'mage', tough('bandit'));
  const { state: clawed } = take(state, 'spell:alter-self:claws');
  const turn = later(clawed, 'mage');
  const claw = viewOf(turn, 'mage').attacks.find(({ name }) => name === 'Unarmed Strike');
  const { modifier, attack_bonus: bonus } = viewOf(turn, 'mage').spellcasting[0];
  assert.deepEqual([claw.attack_bonus, claw.damage_parts[0].dice, claw.damage_parts[0].bonus, claw.damage_parts[0].type], [bonus, '1d6', modifier, 'slashing']);
  const { state: finned } = take(turn, 'spell:wield:alter-self:swimming');
  assert.equal(at(finned, 'mage').used.action, true);
  assert.notEqual(viewOf(finned, 'mage').attacks.find(({ name }) => name === 'Unarmed Strike').damage_parts[0].dice, '1d6');
  assert.equal(speedsOf(finned, 'mage').swim, 30);
  assert.equal(speedsOf(clawed, 'mage').swim, 0);
  assert.equal(finned.characters.mage.state.concentration, 'Alter Self');
});

// --- Blur, p. 114, and Mirror Image, p. 150 --------------------------------------------------------------

test('Blur: attacks against its caster have Disadvantage, but not those of someone with Blindsight', () => {
  mage(3, 'blur');
  const state = scene(['mage C3'], ['bandit D3', 'giant-bat C4'], 'mage');
  const { state: blurred } = take(state, 'spell:blur');
  const turn = later(blurred, 'bandit');
  assert.equal(only(take(turn, 'attack:Scimitar:mage').events, 'attack')[0].mode, 'disadvantage');
  const bat = later(blurred, 'giant-bat');
  const bite = legalOptions(bat).find(({ kind, target }) => kind === 'attack' && target === 'mage');
  assert.equal(only(take(bat, bite).events, 'attack')[0].mode, undefined);
});

test('Mirror Image: any d6 of 3 or more puts a hit on one of three duplicates', () => {
  mage(3, 'mirror-image');
  const state = scene(['mage C3'], ['bandit D3'], 'mage');
  const { state: many } = take(state, 'spell:mirror-image');
  assert.equal(many.characters.mage.state.concentration, null);
  const copies = (s) => s.encounter.marks.find(({ modifier }) => modifier?.duplicates)?.modifier.duplicates ?? 0;
  assert.equal(copies(many), 3);
  const saved = take(later(many, 'bandit'), 'attack:Scimitar:mage', { dice: [[20, 19], [6, 1], [6, 1], [6, 3]] });
  assert.equal(lost(saved.events, 'mage'), 0);
  assert.equal(only(saved.events, 'attack')[0].hit, false);
  assert.deepEqual(only(saved.events, 'attack')[0].decoy, { cause: 'Mirror Image', dice: [1, 1, 3] });
  assert.equal(copies(saved.state), 2);
  const hit = take(later(saved.state, 'bandit'), 'attack:Scimitar:mage', { dice: [[20, 19], [6, 2], [6, 2]] });
  assert.ok(lost(hit.events, 'mage') > 0);
  assert.equal(copies(hit.state), 2);
  // A miss does nothing to them, and the last one ends the spell.
  assert.equal(copies(take(later(hit.state, 'bandit'), 'attack:Scimitar:mage', { dice: [[20, 1]] }).state), 2);
  const one = take(later(hit.state, 'bandit'), 'attack:Scimitar:mage', { dice: [[20, 19], [6, 6], [6, 2]] }).state;
  const none = take(later(one, 'bandit'), 'attack:Scimitar:mage', { dice: [[20, 19], [6, 6]] }).state;
  assert.equal(copies(none), 0);
  assert.deepEqual(only(take(later(none, 'bandit'), 'attack:Scimitar:mage', { dice: [[20, 19]] }).events, 'attack')[0].decoy, undefined);
});

test('Mirror Image does nothing against Blindsight or the Blinded', () => {
  mage(3, 'mirror-image');
  const state = scene(['mage C3'], ['bandit D3', 'giant-bat C4'], 'mage');
  const { state: many } = take(state, 'spell:mirror-image');
  const bat = later(many, 'giant-bat');
  const bite = legalOptions(bat).find(({ kind, target }) => kind === 'attack' && target === 'mage');
  assert.ok(lost(take(bat, bite, { dice: [[20, 19]] }).events, 'mage') > 0);
  const blind = later(many, 'bandit', (copy, get) => { get('bandit').conditions = ['blinded']; });
  const swing = take(blind, 'attack:Scimitar:mage', { dice: [[20, 19], [20, 19]] });
  assert.ok(lost(swing.events, 'mage') > 0);
});

// --- Darkness, p. 122, and Darkvision, p. 122 --------------------------------------------------------------

test('Darkness: nobody sees into or out of a Sphere of 15 feet, Darkvision or not', () => {
  mage(3, 'darkness');
  const state = scene(['mage C6'], ['bandit I6', 'zombie I7'], 'mage');
  const { state: dark } = take(state, 'spell:darkness');
  assert.equal(dark.map.clouds.length, 1);
  assert.equal(dark.map.clouds[0].magical, true);
  const shot = later(dark, 'mage');
  const { action } = legalOptions(shot).find(({ kind, target }) => kind === 'attack' && target === 'bandit');
  const [{ mode, why }] = only(take(shot, attack(shot, action.attack, 'bandit')).events, 'attack');
  assert.equal(mode, undefined, 'neither sees the other');
  assert.ok(why.length >= 2);
  assert.equal(dark.characters.mage.state.concentration, 'Darkness');
});

test('Darkness ends light from a spell of level 2 or lower that it touches', () => {
  mage(3, 'faerie-fire');
  content.characters.set('fairy', structuredClone(content.characters.get('mage')));
  mage(3, 'darkness');
  const state = scene(['mage C6'], ['fairy N6', 'fighter C7'], 'fairy', (copy, get) => { get('fighter').side = 'left'; });
  const lit = take(state, 'spell:faerie-fire', { change: { area: { point: { x: 2, y: 5 } } }, dice: [FAIL, FAIL] }).state;
  assert.ok(lit.encounter.marks.some(({ kind }) => kind === 'outlined'));
  const { state: dark } = take(later(lit, 'mage'), 'spell:darkness', { change: { area: { point: { x: 3, y: 6 } } } });
  assert.ok(!dark.encounter.marks.some(({ kind }) => kind === 'outlined'));
});

test('Darkvision: 150 feet of it for whoever is touched', () => {
  mage(3, 'darkvision');
  const from = { ...content, maps: new Map(content.maps) };
  const [name, open] = [...content.maps].find(([id]) => id.startsWith('open-field'));
  from.maps.set(name, { ...open, light: 'dark' });
  const state = onTurnOf(fight(['mage C3'], ['bandit H3'], { from, map: name }), 'mage', plainly, from);
  const sees = (s) => observe(s, 'left').creatures.find(({ id }) => id === 'bandit').seen;
  assert.equal(sees(state), false);
  assert.equal(sees(applyOption(state, find(state, 'spell:darkvision:mage')).state), true);
});

// --- See Invisibility, p. 160 -------------------------------------------------------------------------

test('See Invisibility: its caster sees Invisible creatures as if they were visible', () => {
  mage(3, 'see-invisibility');
  const state = scene(['mage C3'], ['bandit E3'], 'mage', (copy, get) => { get('bandit').conditions = ['invisible']; });
  const shoots = (s) => {
    const turn = later(s, 'mage');
    const { action } = legalOptions(turn).find(({ kind, target }) => kind === 'attack' && target === 'bandit');
    return only(take(turn, attack(turn, action.attack, 'bandit')).events, 'attack')[0].mode;
  };
  assert.equal(shoots(state), 'disadvantage');
  assert.equal(shoots(take(state, 'spell:see-invisibility').state), undefined);
});

// --- Spider Climb, p. 164 -----------------------------------------------------------------------------

test('Spider Climb: a Climb Speed equal to its Speed, for one more creature a slot level', () => {
  mage(5, 'spider-climb');
  const state = scene(['mage C3', 'fighter C4'], ['bandit R3'], 'mage');
  const { state: climbs } = take(state, 'spell:spider-climb:fighter');
  assert.equal(speedsOf(climbs, 'fighter').climb, 30);
  assert.equal(speedsOf(state, 'fighter').climb, 0);
  const { action } = find(state, 'spell:spider-climb:fighter');
  assert.ok(whyNot(state, { action: { ...action, targets: ['mage', 'fighter'] } }).length);
  assert.equal(whyNot(state, { action: { ...action, targets: ['mage', 'fighter'], slot_level: 3 } }).length, 0);
});

// --- Dragon's Breath, p. 126, and Flame Blade, p. 132 -------------------------------------------------------

test('Dragon\'s Breath: a friend breathes 3d6 in a 15-foot Cone with its own Magic action, at the caster\'s DC', () => {
  mage(3, 'dragons-breath');
  const state = scene(['mage C3', 'fighter D3'], ['bandit F3', 'bandit F4'], 'mage', tough('bandit-1', 'bandit-2'));
  const { state: given, events } = take(state, 'spell:dragons-breath:acid:fighter', { change: { damage_type: 'cold' } });
  assert.equal(only(events, 'damage').length, 0);
  assert.equal(at(given, 'mage').used.bonus_action, true);
  const turn = later(given, 'fighter');
  const breath = take(turn, 'spell:wield:dragons-breath', { dice: [[20, 1], [20, 20]] });
  const saves = only(breath.events, 'save');
  assert.deepEqual(saves.map(({ who }) => who).sort(), ['bandit-1', 'bandit-2']);
  assert.ok(saves.every(({ ability, dc }) => ability === 'dex' && dc === viewOf(state, 'mage').spellcasting[0].save_dc));
  assert.deepEqual(formulas(breath.events)[0], '3d6 cold');
  const [{ total }] = only(breath.events, 'damage');
  assert.deepEqual(saves.map(({ success }) => success), [false, true]);
  for (const { who, success } of saves) assert.equal(lost(breath.events, who), success ? Math.floor(total / 2) : total);
  assert.equal(at(breath.state, 'fighter').used.action, true);
  assert.ok(ids(later(breath.state, 'fighter')).includes('spell:wield:dragons-breath'), 'again on its next turn');
});

test('Dragon\'s Breath: 1d6 more for each slot level above 2', () => {
  mage(5, 'dragons-breath');
  const state = scene(['mage C3'], ['bandit E3'], 'mage', tough('bandit'));
  const { state: own } = take(state, 'spell:dragons-breath:acid:mage', { change: { slot_level: 3 } });
  assert.equal(formulas(take(own, 'spell:wield:dragons-breath').events)[0], '4d6 acid');
});

test('Flame Blade: a melee spell attack for 3d6 plus the modifier, 1d6 more for each slot level above 2', () => {
  mage(5, 'flame-blade');
  const state = scene(['mage C3'], ['bandit D3', 'bandit H3'], 'mage', tough('bandit-1', 'bandit-2'));
  for (const [level, dice] of [[2, 3], [3, 4]]) {
    const { state: armed } = take(state, 'spell:flame-blade', { change: { slot_level: level } });
    assert.ok(!ids(armed).includes('spell:wield:flame-blade:bandit-2'), 'too far away');
    const hit = take(armed, 'spell:wield:flame-blade:bandit-1', { dice: [[20, 15], ...Array(dice).fill([6, 1])] });
    const { attack_bonus: bonus, modifier } = viewOf(state, 'mage').spellcasting[0];
    assert.equal(only(hit.events, 'attack')[0].total, 15 + bonus);
    assert.equal(lost(hit.events, 'bandit-1'), dice + modifier);
    assert.ok(ids(later(hit.state, 'mage')).includes('spell:wield:flame-blade:bandit-1'));
  }
});

// --- Flaming Sphere, p. 132 ---------------------------------------------------------------------------

test('Flaming Sphere: a Bonus Action rolls it up to 30 feet, into a creature that then saves', () => {
  mage(3, 'flaming-sphere');
  const state = scene(['mage C3'], ['bandit I3', 'bandit R3'], 'mage', tough('bandit-1', 'bandit-2'));
  const { state: lit } = take(state, 'spell:flaming-sphere:bandit-1', { change: { area: { point: { x: 4, y: 2 } } } });
  const [{ id }] = lit.encounter.zones;
  const turn = later(lit, 'mage');
  const rolled = take(turn, `spell:move_zone:${id}:bandit-1`);
  assert.equal(at(rolled.state, 'mage').used.bonus_action, true);
  assert.equal(at(rolled.state, 'mage').used.action, false);
  assert.deepEqual(only(rolled.events, 'save').map(({ who, ability }) => [who, ability]), [['bandit-1', 'dex']]);
  assert.deepEqual(formulas(rolled.events), ['2d6 fire']);
  assert.match(whyNot(turn, { action: { type: 'move_zone', id: 'mage', zone: id, point: { x: 17, y: 2 } } }).join(), /30/);
  // Whoever ends a turn beside it saves too.
  assert.equal(only(take(later(rolled.state, 'bandit-1'), 'end-turn').events, 'save').length, 1);
});

// --- Gust of Wind, p. 138 -----------------------------------------------------------------------------

test('Gust of Wind: whoever is in the Line saves or is pushed 15 feet, and again when a turn ends there', () => {
  mage(3, 'gust-of-wind');
  const state = scene(['mage C3'], ['bandit E3', 'bandit E8'], 'mage');
  const { state: blows, events } = take(state, 'spell:gust-of-wind', { dice: [FAIL] });
  assert.deepEqual(only(events, 'save').map(({ who, ability }) => [who, ability]), [['bandit-1', 'str']]);
  assert.deepEqual(at(blows, 'bandit-1').position, { x: 7, y: 2 });
  const again = take(later(blows, 'bandit-1'), 'end-turn', { dice: [FAIL] });
  assert.deepEqual(at(again.state, 'bandit-1').position, { x: 10, y: 2 });
  assert.deepEqual(at(take(later(blows, 'bandit-1'), 'end-turn', { dice: [MAKE] }).state, 'bandit-1').position, { x: 7, y: 2 });
});

test('Gust of Wind: walking against it costs twice as much, and it blows fog away', () => {
  mage(3, 'gust-of-wind', 'fog-cloud');
  content.characters.set('fogger', structuredClone(content.characters.get('mage')));
  const state = scene(['mage C6'], ['bandit H6', 'fogger N6'], 'fogger');
  const foggy = take(state, 'spell:fog-cloud', { change: { area: { point: { x: 10, y: 6 } } } }).state;
  assert.equal(foggy.map.clouds.length, 1);
  const { state: blows } = take(later(foggy, 'mage'), 'spell:gust-of-wind', { dice: [MAKE] });
  assert.equal(blows.map.clouds.length, 0);
  const turn = later(blows, 'bandit');
  const { x } = at(turn, 'bandit').position;
  const option = legalOptions(turn).find(({ action }) => action.type === 'move' && action.path.length === 1 && action.path[0].x === x - 1 && action.path[0].y === 5);
  assert.equal(option.feet, 10);
});

test('Gust of Wind turns with a Bonus Action on a later turn, and the setting "wind.turned" says when they save', () => {
  mage(3, 'gust-of-wind');
  for (const [turned, count] of [['end_of_turn', 0], ['at_once', 1]]) {
    const state = scene(['mage C6'], ['bandit H6', 'bandit C11'], 'mage', () => {}, { changes: { 'wind.turned': turned } });
    const { state: blows } = take(state, 'spell:gust-of-wind', { dice: [MAKE] });
    const [{ id }] = blows.encounter.zones;
    assert.ok(!ids(blows).includes(`spell:move_zone:${id}:bandit-2`), 'not on the turn it was cast');
    const next = until(blows, 'mage').state;
    const done = take(next, `spell:move_zone:${id}:bandit-2`);
    assert.equal(at(done.state, 'mage').used.bonus_action, true);
    assert.equal(only(done.events, 'save').length, count, turned);
    assert.equal(only(take(later(done.state, 'bandit-2'), 'end-turn').events, 'save').length, 1);
  }
});

// --- Mind Spike, p. 149 -------------------------------------------------------------------------------

test('Mind Spike: 3d8 Psychic, half on a save, and nobody it hurt can hide from its caster', () => {
  mage(3, 'mind-spike');
  const state = scene(['mage C3'], ['bandit E3'], 'mage', tough('bandit'));
  const { state: spiked, events } = take(state, 'spell:mind-spike:bandit', { dice: [FAIL] });
  assert.deepEqual(formulas(events), ['3d8 psychic']);
  const unseen = (s) => changed(s, (copy, get) => {
    get('bandit').conditions = ['invisible'];
    get('bandit').hidden = 30;
  });
  const placed = (s) => observe(s, 'left').creatures.find(({ id }) => id === 'bandit').at;
  assert.equal(placed(unseen(spiked)), 'E3');
  assert.equal(placed(unseen(state)), null);
  const { state: saved } = take(state, 'spell:mind-spike:bandit', { dice: [MAKE] });
  assert.equal(placed(unseen(saved)), null);
});

// --- Phantasmal Force, p. 151 -------------------------------------------------------------------------

test('Phantasmal Force: 2d8 Psychic on each of the caster\'s turns, until a Study action sees through it', () => {
  mage(3, 'phantasmal-force');
  const state = scene(['mage C3'], ['bandit E3'], 'mage', tough('bandit'));
  const { state: haunted, events } = take(state, 'spell:phantasmal-force:bandit', { dice: [FAIL] });
  assert.equal(only(events, 'save')[0].ability, 'int');
  const next = until(haunted, 'mage');
  assert.deepEqual(formulas(next.events), ['2d8 psychic']);
  const turn = later(next.state, 'bandit');
  const fooled = take(turn, 'action:study:phantasm:mage', { dice: [FAIL] }).state;
  assert.equal(fooled.characters.mage.state.concentration, 'Phantasmal Force');
  const free = take(turn, 'action:study:phantasm:mage', { dice: [MAKE] }).state;
  assert.equal(free.characters.mage.state.concentration, null);
  assert.deepEqual(formulas(until(free, 'mage').events), []);
});

// --- Ray of Enfeeblement, p. 157 ----------------------------------------------------------------------

test('Ray of Enfeeblement: Strength fails it and its damage is 1d8 less, until it saves', () => {
  mage(3, 'ray-of-enfeeblement');
  const state = scene(['mage C3'], ['ogre D3'], 'mage');
  const { state: weak, events } = take(state, 'spell:ray-of-enfeeblement:ogre', { dice: [FAIL] });
  assert.equal(only(events, 'save')[0].ability, 'con');
  const swing = take(later(weak, 'ogre'), 'attack:Greatclub:mage', { dice: [[20, 19], [20, 19]] });
  assert.equal(only(swing.events, 'attack')[0].mode, 'disadvantage');
  const [{ less }] = only(swing.events, 'damage');
  assert.equal(less[0].source, 'Ray of Enfeeblement');
  assert.ok(less[0].value <= -1 && less[0].value >= -8);
  const recovered = take(later(weak, 'ogre'), 'end-turn', { dice: [MAKE] }).state;
  assert.equal(only(take(later(recovered, 'ogre'), 'attack:Greatclub:mage').events, 'attack')[0].mode, undefined);
});

test('Ray of Enfeeblement: whoever saves has Disadvantage on one attack before the caster\'s next turn', () => {
  mage(3, 'ray-of-enfeeblement');
  const state = scene(['mage C3'], ['ogre D3'], 'mage');
  const { state: shaken } = take(state, 'spell:ray-of-enfeeblement:ogre', { dice: [MAKE] });
  const first = take(later(shaken, 'ogre'), 'attack:Greatclub:mage', { dice: [[20, 2], [20, 2]] });
  assert.equal(only(first.events, 'attack')[0].mode, 'disadvantage');
  assert.equal(only(take(later(first.state, 'ogre'), 'attack:Greatclub:mage').events, 'attack')[0].mode, undefined);
});

// --- Enlarge/Reduce, p. 127 ---------------------------------------------------------------------------

test('Enlarge: a willing friend is Large and hits for 1d4 more, and Reduce makes an enemy hit for 1d4 less', () => {
  mage(3, 'enlarge-reduce');
  const state = scene(['mage C3', 'fighter E5'], ['ogre G5'], 'mage');
  const { state: big, events } = take(state, 'spell:enlarge-reduce:enlarge:fighter');
  assert.equal(only(events, 'save').length, 0);
  assert.equal(viewOf(big, 'fighter').size.toLowerCase(), 'large');
  const cut = take(later(big, 'fighter'), 'attack:Greatsword:ogre', { dice: [[20, 19]] });
  assert.ok(only(cut.events, 'damage')[0].parts.some(({ formula }) => /1d4/.test(formula)));
  const { state: small, events: saved } = take(state, 'spell:enlarge-reduce:reduce:ogre', { dice: [FAIL] });
  assert.equal(only(saved, 'save')[0].ability, 'con');
  assert.equal(viewOf(small, 'ogre').size.toLowerCase(), 'medium');
  const swing = take(later(small, 'ogre', (copy, get) => { get('ogre').position = { x: 5, y: 4 }; }), 'attack:Greatclub:fighter', { dice: [[20, 19]] });
  assert.ok(only(swing.events, 'damage')[0].less?.[0].value < 0 || only(swing.events, 'damage')[0].parts.some(({ formula }) => /1d4/.test(formula)));
});
