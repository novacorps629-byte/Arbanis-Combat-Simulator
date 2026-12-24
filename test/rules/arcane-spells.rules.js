// The Wizard's and Sorcerer's cantrips and level 1 spells do what the SRD 5.2.1 PDF says (Build Plan,
// P23). Every spell is cast through the options of a fight. Page numbers are the PDF's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, observe, viewOf, whyNot } from '../../src/rules/fight.js';
import { attack, content, fight, onTurnOf } from './arena.js';
import { mage } from './heroes.js';
import { at, FAIL, find, formulas, has, ids, later, lost, MAKE, only, plainly, scene, slotsSpent, take, takeUntil, tough, until } from './spell-scenes.js';

// --- Sorcerous Burst, p. 163 ------------------------------------------------------------------------

test('Sorcerous Burst: 1d8 of a chosen type, and an 8 adds another d8, up to the spellcasting modifier', () => {
  mage(1, 'sorcerous-burst');
  const state = scene(['mage C3'], ['bandit E3'], 'mage', tough('bandit'));
  const option = find(state, 'spell:sorcerous-burst:acid:bandit');
  assert.deepEqual([...option.choose.damage_type].sort(), ['acid', 'cold', 'fire', 'lightning', 'poison', 'psychic', 'thunder']);
  const usual = take(state, option, { dice: [[20, 15], [8, 5]], change: { damage_type: 'cold' } });
  assert.deepEqual(only(usual.events, 'damage')[0].parts.map(({ type, dice }) => [type, dice]), [['cold', [5]]]);
  const again = take(state, option, { dice: [[20, 15], [8, 8], [8, 3]] });
  assert.equal(lost(again.events, 'bandit'), 11);
  // A modifier of 3 lets it add three dice, and no more.
  const { modifier } = viewOf(state, 'mage').spellcasting[0];
  const most = take(state, option, { dice: [[20, 15], ...Array(modifier + 1).fill([8, 8])] });
  assert.equal(lost(most.events, 'bandit'), 8 * (modifier + 1));
});

test('Sorcerous Burst: 2d8 at level 5, 3d8 at 11 and 4d8 at 17', () => {
  for (const [level, dice] of [[5, 2], [11, 3], [17, 4]]) {
    mage(level, 'sorcerous-burst');
    const state = scene(['mage C3'], ['bandit E3'], 'mage', tough('bandit'));
    const { events } = take(state, 'spell:sorcerous-burst:acid:bandit', { dice: [[20, 15], ...Array(dice).fill([8, 2])] });
    assert.equal(lost(events, 'bandit'), 2 * dice);
  }
});

// --- True Strike, p. 171 ----------------------------------------------------------------------------

test('True Strike attacks with a weapon and the spellcasting ability, for Radiant damage or its own', () => {
  mage(1, 'true-strike');
  const state = scene(['mage C3'], ['bandit D3'], 'mage', tough('bandit'));
  const option = legalOptions(state).find(({ id }) => id.startsWith('spell:true-strike:'));
  const { weapon } = option.action;
  const view = viewOf(state, 'mage');
  const { modifier, attack_bonus: bonus } = view.spellcasting[0];
  const { events } = take(state, option, { dice: [[20, 15]] });
  const [hit] = only(events, 'attack');
  assert.equal(hit.total, 15 + bonus);
  assert.equal(hit.with, weapon);
  const [{ parts }] = only(events, 'damage');
  assert.equal(parts[0].type, 'radiant');
  assert.equal(parts[0].mods.reduce((sum, { value }) => sum + value, 0), modifier);
  const own = view.attacks.find(({ name }) => name === weapon).damage_type;
  assert.equal(only(take(state, option, { dice: [[20, 15]], change: { damage_type: own } }).events, 'damage')[0].parts[0].type, own);
  assert.match(whyNot(state, { action: { ...option.action, damage_type: 'cold' } }).join(), /cold/i);
});

test('True Strike does 1d6 more Radiant damage at levels 5, 11 and 17, whatever type it has', () => {
  for (const [level, extra] of [[5, '1d6'], [11, '2d6'], [17, '3d6']]) {
    mage(level, 'true-strike');
    const state = scene(['mage C3'], ['bandit D3'], 'mage', tough('bandit'));
    const option = legalOptions(state).find(({ id }) => id.startsWith('spell:true-strike:'));
    const own = viewOf(state, 'mage').attacks.find(({ name }) => name === option.action.weapon).damage_type;
    const { events } = take(state, option, { dice: [[20, 15]], change: { damage_type: own } });
    const [{ parts }] = only(events, 'damage');
    assert.equal(parts[0].type, own);
    assert.deepEqual([parts[1].formula, parts[1].type], [extra, 'radiant']);
  }
});

// --- Minor Illusion, p. 149, and Silent Image, p. 162 ---------------------------------------------------

const imaged = (spell, change = {}, changes = {}) => {
  mage(3, spell);
  const state = scene(['mage C6'], ['bandit G6'], 'mage', tough('bandit'), { changes });
  return take(state, `spell:${spell}`, { change });
};

test('an image stops the sight of whoever takes it for real, and not that of its caster', () => {
  for (const spell of ['minor-illusion', 'silent-image']) {
    const { state } = imaged(spell);
    assert.equal(state.encounter.zones.length, 1, spell);
    const shot = take(later(state, 'mage'), attack(later(state, 'mage'), legalOptions(later(state, 'mage')).find(({ kind }) => kind === 'attack').action.attack, 'bandit'));
    assert.equal(only(shot.events, 'attack')[0].mode, 'advantage', 'the bandit does not see the shot coming');
    const turn = later(state, 'bandit');
    const { events } = take(turn, 'attack:Light Crossbow:mage');
    assert.equal(only(events, 'attack')[0].mode, 'disadvantage');
  }
});

test('with the setting "images.caster" the caster is fooled as well', () => {
  const { state } = imaged('minor-illusion', {}, { 'images.caster': 'fooled' });
  const turn = later(state, 'mage');
  const { action } = legalOptions(turn).find(({ kind }) => kind === 'attack');
  assert.notEqual(only(take(turn, attack(turn, action.attack, 'bandit')).events, 'attack')[0].mode, 'advantage');
});

test('a Study action with Intelligence (Investigation) against the save DC sees through an image', () => {
  const { state } = imaged('minor-illusion');
  const [{ id }] = state.encounter.zones;
  const turn = later(state, 'bandit');
  const { save_dc: dc } = viewOf(state, 'mage').spellcasting[0];
  const wrong = take(turn, `action:study:${id}`, { dice: [FAIL] });
  assert.equal(only(wrong.events, 'check')[0].dc, dc);
  assert.equal(only(wrong.events, 'check')[0].skill, 'investigation');
  assert.ok(ids(later(wrong.state, 'bandit')).includes(`action:study:${id}`));
  const right = later(take(turn, `action:study:${id}`, { dice: [MAKE] }).state, 'bandit');
  assert.ok(!ids(right).includes(`action:study:${id}`));
  assert.notEqual(only(take(right, 'attack:Light Crossbow:mage').events, 'attack')[0].mode, 'disadvantage');
});

test('whoever walks into an image finds out what it is', () => {
  const { state } = imaged('minor-illusion');
  const [{ id, point }] = state.encounter.zones;
  const turn = later(state, 'bandit');
  const path = Array.from({ length: 6 - point.x }, (_, i) => ({ x: 5 - i, y: point.y }));
  const { state: there } = take(turn, { action: { type: 'move', id: 'bandit', path } });
  assert.ok(there.encounter.zones.find((z) => z.id === id).unaffected.includes('bandit'));
});

test('a second Minor Illusion ends the first, and Silent Image needs Concentration and can be moved', () => {
  const { state } = imaged('minor-illusion');
  assert.equal(take(later(state, 'mage'), 'spell:minor-illusion').state.encounter.zones.length, 1);
  const { state: big } = imaged('silent-image');
  assert.equal(big.characters.mage.state.concentration, 'Silent Image');
  const turn = later(big, 'mage');
  const moved = take(turn, `spell:move_zone:${big.encounter.zones[0].id}`, { change: { point: { x: 9, y: 1 } } });
  assert.deepEqual(moved.state.encounter.zones[0].point, { x: 9, y: 1 });
  assert.equal(at(moved.state, 'mage').used.action, true);
});

// --- Charm Person, p. 115, and Suggestion, p. 166 --------------------------------------------------------

test('Charm Person: a Humanoid saves with Advantage in a fight, and then spares its new friends', () => {
  mage(1, 'charm-person');
  const state = scene(['mage C3', 'fighter C4'], ['bandit D3', 'zombie E5'], 'mage');
  assert.ok(!ids(state).includes('spell:charm-person:zombie'));
  const { state: charmed, events } = take(state, 'spell:charm-person:bandit', { dice: [FAIL, FAIL] });
  assert.equal(only(events, 'save')[0].mode, 'advantage');
  assert.ok(has(charmed, 'bandit', 'charmed'));
  const turn = later(charmed, 'bandit');
  assert.ok(!legalOptions(turn).some(({ kind }) => kind === 'attack'), 'neither the caster nor the caster\'s allies');
});

test('Charm Person ends when the caster\'s side hurts its target', () => {
  mage(1, 'charm-person');
  const state = scene(['mage C3', 'fighter C4'], ['bandit D3'], 'mage', tough('bandit'));
  const { state: charmed } = take(state, 'spell:charm-person:bandit', { dice: [FAIL, FAIL] });
  const { state: hurt } = take(later(charmed, 'fighter'), 'attack:Greatsword:bandit', { dice: [[20, 19]] });
  assert.ok(!has(hurt, 'bandit', 'charmed'));
  assert.ok(legalOptions(later(hurt, 'bandit')).some(({ kind }) => kind === 'attack'));
});

test('Charm Person ends when a friend breathes on its target, or a Flaming Sphere burns it', () => {
  mage(3, 'charm-person', 'dragons-breath', 'flaming-sphere');
  const state = scene(['mage C3', 'fighter D4'], ['bandit E4'], 'mage', tough('bandit'));
  const { state: charmed } = take(state, 'spell:charm-person:bandit', { dice: [FAIL, FAIL] });
  const given = take(later(charmed, 'mage'), 'spell:dragons-breath:acid:fighter').state;
  assert.ok(has(given, 'bandit', 'charmed'));
  const breath = take(later(given, 'fighter'), 'spell:wield:dragons-breath');
  assert.equal(only(breath.events, 'save').length, 1);
  assert.ok(!has(breath.state, 'bandit', 'charmed'));

  const lit = take(later(charmed, 'mage'), 'spell:flaming-sphere:bandit', { change: { area: { point: { x: 4, y: 4 } } } }).state;
  assert.ok(has(lit, 'bandit', 'charmed'));
  const burnt = take(later(lit, 'bandit'), 'end-turn');
  assert.equal(only(burnt.events, 'save').length, 1);
  assert.ok(!has(burnt.state, 'bandit', 'charmed'));
});

test('Charm Person takes one more creature for each slot level above 1', () => {
  mage(3, 'charm-person');
  const state = scene(['mage C3'], ['bandit D3', 'bandit E3'], 'mage');
  const both = { targets: ['bandit-1', 'bandit-2'] };
  const { action } = find(state, 'spell:charm-person:bandit-1');
  assert.ok(whyNot(state, { action: { ...action, ...both, slot_level: 1 } }).length);
  assert.equal(whyNot(state, { action: { ...action, ...both, slot_level: 2 } }).length, 0);
});

test('Suggestion: whoever fails the save only leaves, until the caster\'s side hurts it', () => {
  mage(3, 'suggestion');
  const state = scene(['mage C3', 'fighter C4'], ['bandit D3'], 'mage', tough('bandit'));
  const { state: told, events } = take(state, 'spell:suggestion:bandit', { dice: [FAIL] });
  assert.equal(only(events, 'save')[0].ability, 'wis');
  assert.equal(told.characters.mage.state.concentration, 'Suggestion');
  const turn = later(told, 'bandit');
  const kinds = new Set(legalOptions(turn).map(({ action }) => action.type));
  assert.ok(kinds.has('move') && kinds.has('dash'));
  assert.ok(!kinds.has('attack') && !kinds.has('help') && !kinds.has('ready'));
  const { state: hurt } = take(later(told, 'fighter'), 'attack:Greatsword:bandit', { dice: [[20, 19]] });
  assert.ok(legalOptions(later(hurt, 'bandit')).some(({ kind }) => kind === 'attack'));
  assert.equal(hurt.characters.mage.state.concentration, null);
});

// --- Chromatic Orb, p. 115 ---------------------------------------------------------------------------

const orb = (level, right = ['bandit E3', 'bandit F3', 'bandit G3']) => {
  mage(level, 'chromatic-orb');
  return scene(['mage C3'], right, 'mage', tough(...right.map((_, i) => `bandit-${i + 1}`)));
};

const dieFaces = (events) => only(events, 'damage').map(({ parts }) => parts[0].dice);
const twins = (faces) => new Set(faces).size < faces.length;

test('Chromatic Orb: 3d8 of a chosen type, and it leaps when two dice show the same', () => {
  const state = orb(1);
  const id = 'spell:chromatic-orb:acid:bandit-1';
  const alone = take(state, id, { dice: [[20, 15], [8, 1], [8, 2], [8, 3]], change: { damage_type: 'thunder' }, yes: () => true });
  assert.equal(only(alone.events, 'attack').length, 1);
  assert.equal(only(alone.events, 'damage')[0].parts[0].type, 'thunder');
  assert.equal(formulas(alone.events)[0], '3d8 thunder');
  // With a level 1 slot it leaps once, whatever the new dice show.
  const leaps = takeUntil(state, id, { yes: (o) => o.id === 'use:bandit-2' || o.action.use === true }, ({ events }) => dieFaces(events).length === 2 && dieFaces(events).every(twins));
  assert.deepEqual(only(leaps.events, 'attack').map(({ target }) => target), ['bandit-1', 'bandit-2']);
  assert.equal(lost(leaps.events, 'bandit-2'), dieFaces(leaps.events)[1].reduce((a, b) => a + b), 'a new damage roll');
  const declined = take(state, id, { dice: [[20, 15], [8, 2], [8, 2], [8, 3]] });
  assert.equal(only(declined.events, 'attack').length, 1);
});

test('Chromatic Orb: a level 2 slot does 4d8 and leaps up to twice, to each creature once', () => {
  const { events } = takeUntil(orb(3), 'spell:chromatic-orb:acid:bandit-1', { change: { slot_level: 2 }, yes: ({ id }) => id.startsWith('use') },
    ({ events: found }) => dieFaces(found).length === 3);
  const targets = only(events, 'attack').map(({ target }) => target);
  assert.deepEqual([...targets].sort(), ['bandit-1', 'bandit-2', 'bandit-3']);
  assert.ok(formulas(events).every((formula) => formula === '4d8 acid'));
});

test('Chromatic Orb leaps only to someone within 30 feet of its last target', () => {
  const state = orb(1, ['bandit E3', 'bandit L3']);
  const { events } = take(state, 'spell:chromatic-orb:acid:bandit-1', { dice: [[20, 15], [8, 2], [8, 2], [8, 3]], yes: () => true });
  assert.equal(only(events, 'choice').filter(({ kind }) => kind === 'leap').length, 0);
});

// --- Expeditious Retreat, p. 129 ---------------------------------------------------------------------

test('Expeditious Retreat is a Dash, and another as a Bonus Action on each turn', () => {
  mage(1, 'expeditious-retreat');
  const state = scene(['mage C3'], ['bandit R3'], 'mage');
  const { state: ran } = take(state, 'spell:expeditious-retreat');
  assert.equal(at(ran, 'mage').extra_movement, 30);
  assert.equal(at(ran, 'mage').used.bonus_action, true);
  assert.equal(at(ran, 'mage').used.action, false);
  const next = later(ran, 'mage');
  const { state: again } = take(next, 'action:dash:bonus');
  assert.equal(at(again, 'mage').extra_movement, 30);
  assert.equal(at(again, 'mage').used.action, false);
  assert.ok(!ids(state).includes('action:dash:bonus'));
});

// --- False Life, p. 129 ------------------------------------------------------------------------------

test('False Life: 2d4 + 4 Temporary Hit Points, and 5 more for each slot level above 1', () => {
  mage(3, 'false-life');
  const state = scene(['mage C3'], ['bandit R3'], 'mage');
  const { state: one, events } = take(state, 'spell:false-life', { dice: [[4, 1], [4, 3]] });
  assert.equal(viewOf(one, 'mage').temp_hp, 8);
  assert.equal(only(events, 'temporary-hp')[0].to, 8);
  assert.equal(viewOf(take(state, 'spell:false-life', { change: { slot_level: 2 }, dice: [[4, 1], [4, 3]] }).state, 'mage').temp_hp, 13);
});

// --- Feather Fall, p. 130 ----------------------------------------------------------------------------

test('Feather Fall: a Reaction and a slot, and the fall does no damage', () => {
  mage(1, 'feather-fall');
  const state = scene(['mage C3', 'fighter E3'], ['bandit R3'], 'mage', (copy, get) => { get('fighter').altitude = 40; });
  const falls = take(state, 'end-turn', { yes: ({ action }) => action.use === true });
  assert.equal(at(falls.state, 'fighter').altitude, 0);
  assert.equal(lost(falls.events, 'fighter'), 0);
  assert.ok(!has(falls.state, 'fighter', 'prone'));
  assert.equal(at(falls.state, 'mage').used.reaction, true);
  assert.deepEqual(only(falls.events, 'reaction').map(({ used, target }) => [used, target]), [['Feather Fall', 'fighter']]);
  const hurt = take(state, 'end-turn');
  assert.ok(lost(hurt.events, 'fighter') > 0);
  assert.ok(has(hurt.state, 'fighter', 'prone'));
});

// --- Jump, p. 143 ------------------------------------------------------------------------------------

test('Jump: once a turn, up to 30 feet for 10 feet of movement', () => {
  mage(1, 'jump');
  const state = scene(['mage C3', 'fighter C4'], ['bandit R3'], 'mage');
  const { state: jumpy } = take(state, 'spell:jump:fighter');
  const turn = later(jumpy, 'fighter');
  const far = find(turn, 'jump:I4');
  assert.equal(far.feet, 10);
  const { state: there } = take(turn, far);
  assert.deepEqual(at(there, 'fighter').position, { x: 8, y: 3 });
  assert.equal(at(there, 'fighter').moved, 10);
  assert.ok(!ids(there).some((id) => id.startsWith('jump:')), 'once on each of its turns');
  assert.ok(ids(later(there, 'fighter', (copy, get) => { delete get('fighter').bounded; })).some((id) => id.startsWith('jump:')));
});

test('Jump takes one more creature for each slot level above 1', () => {
  mage(3, 'jump');
  const state = scene(['mage C3', 'fighter C4'], ['bandit R3'], 'mage');
  const { action } = find(state, 'spell:jump:fighter');
  assert.ok(whyNot(state, { action: { ...action, targets: ['mage', 'fighter'] } }).length);
  assert.equal(whyNot(state, { action: { ...action, targets: ['mage', 'fighter'], slot_level: 2 } }).length, 0);
});

// --- Shield, p. 161 ----------------------------------------------------------------------------------

test('Shield can be cast when Magic Missile is aimed at someone, and takes none of the darts', () => {
  mage(1, 'shield');
  content.characters.set('rival', structuredClone(content.characters.get('mage')));
  mage(1, 'magic-missile');
  const state = scene(['mage C3'], ['rival E3'], 'mage');
  const { state: safe, events } = take(state, 'spell:magic-missile:rival', { yes: ({ action }) => action.use === true });
  assert.equal(lost(events, 'rival'), 0);
  assert.equal(viewOf(safe, 'rival').armor_class, viewOf(state, 'rival').armor_class + 5);
  assert.ok(lost(take(state, 'spell:magic-missile:rival').events, 'rival') > 0);
});

// --- Chill Touch, p. 115 -----------------------------------------------------------------------------

test('Chill Touch: 1d10 Necrotic, and no Hit Points from features and potions until its caster\'s next turn ends', () => {
  mage(1, 'chill-touch');
  const wounded = (copy) => { copy.characters.fighter.state.hp.current = 9; };
  const state = scene(['mage C3'], ['fighter D3'], 'mage', wounded);
  const { state: chilled, events } = take(state, 'spell:chill-touch:fighter', { dice: [[20, 19], [10, 2]] });
  assert.deepEqual(formulas(events), ['1d10 necrotic']);
  const wind = (s) => legalOptions(later(s, 'fighter')).find(({ id }) => id.includes('second-wind'));
  const tried = take(later(chilled, 'fighter'), wind(chilled));
  assert.equal(viewOf(tried.state, 'fighter').hp, 7);
  assert.ok(viewOf(take(later(state, 'fighter'), wind(state)).state, 'fighter').hp > 9);
});

// --- Find Familiar, p. 130 ----------------------------------------------------------------------------

const withOwl = (spells, familiar, change = () => {}, rightSide = ['bandit H3']) => {
  mage(3, 'find-familiar', ...spells);
  const members = (list) => list.map((text) => ({ use: text.split(' ')[0], at: text.split(' ')[1] }));
  const sides = [{ name: 'left', members: [{ use: 'mage', at: 'C3', familiar }, { use: 'fighter', at: 'C5' }] }, { name: 'right', members: members(rightSide) }];
  return onTurnOf(fight([], [], { sides }), 'mage', (copy, get) => {
    plainly(copy);
    change(copy, get);
  });
};

test('Find Familiar: a fight can start with one, which has its own turn, can Help and can not attack', () => {
  const state = withOwl([], { form: 'owl', at: 'G3' });
  const owl = state.encounter.combatants.find(({ summon }) => summon);
  assert.equal(owl.name.includes('Owl'), true);
  assert.equal(observe(state, 'left').creatures.find(({ id }) => id === owl.id).kind, 'fey');
  assert.deepEqual(slotsSpent(state), slotsSpent(fight(['mage C3'], ['bandit H3'])), 'it was cast before, as a Ritual');
  assert.ok(state.encounter.order.includes(owl.id));
  const turn = later(state, owl.id);
  const options = legalOptions(turn);
  assert.ok(!options.some(({ kind, action }) => kind === 'attack' && action.type === 'attack'));
  const helped = take(turn, options.find(({ action, target }) => action.type === 'help' && target === 'bandit')).state;
  const shot = later(helped, 'fighter', (copy, get) => { get('fighter').position = { x: 7, y: 3 }; });
  assert.equal(only(take(shot, 'attack:Greatsword:bandit').events, 'attack')[0].mode, 'advantage');
});

test('Find Familiar: the familiar delivers a touch spell with its Reaction, within 100 feet', () => {
  const state = withOwl(['shocking-grasp', 'cure-wounds'], { form: 'owl', at: 'G3' }, tough('bandit'));
  const owl = state.encounter.combatants.find(({ summon }) => summon).id;
  assert.ok(!ids(state).includes('spell:shocking-grasp:bandit'));
  const { state: done, events } = take(state, 'spell:familiar:shocking-grasp:bandit', { dice: [[20, 19]] });
  assert.ok(lost(events, 'bandit') > 0);
  assert.equal(at(done, owl).used.reaction, true);
  assert.equal(at(done, 'mage').used.action, true);
  assert.ok(!ids(later(done, 'mage')).some((id) => id.startsWith('spell:familiar')), 'until its Reaction is back');
});

test('Find Familiar: only for those who know the spell, and in one of its forms', () => {
  assert.throws(() => withOwl([], { form: 'ogre' }), /can't be a "ogre"/);
  const sides = [{ name: 'left', members: [{ use: 'fighter', at: 'C3', familiar: { form: 'owl' } }] }, { name: 'right', members: [{ use: 'bandit', at: 'H3' }] }];
  assert.throws(() => fight([], [], { sides }), /doesn't know Find Familiar/);
});
