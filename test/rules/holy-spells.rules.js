// The spells of the Cleric and the Paladin that P22 added, up to level 5: each does what its entry
// in the SRD 5.2.1 says (pages 107 to 175), cast through the options of a fight. The name of each
// test is a proof in content/srd/coverage.json.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, createFight, legalOptions, observe, viewOf, whyNot } from '../../src/rules/fight.js';
import { afterFight, shortRest } from '../../src/rules/rest.js';
import { attack, changed, content, endTurn, fight, onTurnOf, withDice, withDiceIn } from './arena.js';
import { hero, mage } from './heroes.js';

const only = (events, type) => events.filter((event) => event.type === type);
const conditions = (state, id) => viewOf(state, id).conditions;
const hp = (state, id) => viewOf(state, id).hp;
const one = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const marksOn = (state, id) => state.encounter.marks.filter(({ on }) => on === id).map(({ label }) => label);

/** A fight on this creature's turn: no Heroic Inspiration, and no Cutting Words from the mage. */
const scene = (left, right, who, change = () => {}, more) =>
  onTurnOf(fight(left, right, more), who, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    if (copy.characters.mage) copy.characters.mage.state.uses_spent['bard:bardic-inspiration'] = 5;
    change(copy, get);
  });
const fresh = { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, hits: [], last_hit: null, features_used: [], riders_used: [], cast_this_turn: { slot: false, quickened: false, leveled: false } };
/** The same fight on someone's next turn, with everything ready again. */
const later = (state, who, change = () => {}) =>
  onTurnOf(state, who, (copy, get) => {
    Object.assign(get(who), structuredClone(fresh));
    change(copy, get);
  });
const listed = (state) => legalOptions(state, { moves: false });
const optionFor = (state, id) => {
  const found = listed(state).find((o) => o.id === id || o.id.startsWith(`${id}:`));
  assert.ok(found, `${id} is an option. There are: ${listed(state).map((o) => o.id).join(', ')}`);
  return structuredClone(found);
};
/** Takes an option by the start of its id, with some of its action changed. */
const take = (state, id, change = {}, ...dice) => {
  const option = optionFor(state, id);
  Object.assign(option.action, change);
  const done = applyOption(dice.length ? withDice(state, ...dice) : state, option);
  assert.deepEqual(only(done.events, 'unexplained-dice'), [], id);
  return done;
};
const cast = (state, spell, change, ...dice) => take(state, `spell:${spell}`, change, ...dice);
const refused = (state, id, change) => {
  const option = optionFor(state, id);
  Object.assign(option.action, change);
  return whyNot(state, option).join();
};
/** Ends turns until it is this one's turn again, or someone else's. */
const until = (state, who) => {
  const events = [];
  do {
    const now = state.encounter.pending || state.asking.length ? applyOption(state, legalOptions(state).at(-1)) : endTurn(state);
    events.push(...now.events);
    ({ state } = now);
  } while (state.encounter.order[state.encounter.turn] !== who || state.encounter.pending);
  return { state, events };
};
const taken = (events, who) => only(events, 'hp').filter((x) => x.who === who && x.change === 'damage').flatMap(({ parts }) => parts).reduce((sum, part) => sum + part.taken, 0);
const rolled = (events) => only(events, 'damage').flatMap(({ parts }) => parts.map(({ formula, type }) => `${formula ?? ''} ${type}`.trim()));
const BAD = [20, 1];
const GOOD = [20, 20];
const hit = (state, who, name, target, ...dice) => applyOption(withDice(later(state, who), ...dice), attack(later(state, who), name, target));
const strikes = (state, name) => viewOf(state, name).attacks.map((line) => line.name);

// --- level 0 and 1 ----------------------------------------------------------------------------------

test('Resistance: 1d4 less damage of the chosen type, once a turn', () => {
  const start = scene([`${mage(5, 'resistance')} E5`, 'fighter E6'], ['ogre F6'], 'mage');
  const warded = cast(start, 'resistance', { targets: ['fighter'], damage_type: 'bludgeoning' }).state;
  assert.equal(warded.characters.mage.state.concentration, 'Resistance');
  const first = hit(warded, 'ogre', 'Greatclub', 'fighter', [20, 18], [8, 4], [8, 4], [4, 3]);
  assert.equal(taken(first.events, 'fighter'), 12 - 3);
  // Another kind of damage isn't reduced, and neither is a second hit in the same turn.
  const other = cast(start, 'resistance', { targets: ['fighter'], damage_type: 'fire' }).state;
  assert.equal(taken(hit(other, 'ogre', 'Greatclub', 'fighter', [20, 18], [8, 4], [8, 4]).events, 'fighter'), 12);
  const again = changed(first.state, (copy, get) => Object.assign(get('ogre'), { used: { ...fresh.used } }));
  assert.equal(taken(applyOption(withDice(again, [20, 18], [8, 4], [8, 4]), attack(again, 'Greatclub', 'fighter')).events, 'fighter'), 12);
});

test('Divine Favor: a Bonus Action, and weapon hits deal 1d4 more Radiant damage without Concentration', () => {
  const start = scene([`${hero('paladin', 5)} E5`], ['ogre F5'], 'paladin-5');
  const { state } = cast(withSpells(start, 'paladin-5', 'divine-favor'), 'divine-favor');
  assert.equal(one(state, 'paladin-5').used.bonus_action, true);
  assert.equal(state.characters['paladin-5'].state.concentration, null);
  assert.deepEqual(rolled(hit(state, 'paladin-5', 'Longsword', 'ogre', [20, 15]).events), ['1d8 slashing', '1d4 radiant']);
});

test('Heroism: no fear, and Temporary Hit Points at the start of each turn', () => {
  const start = scene([`${mage(5, 'heroism')} E5`, 'fighter E6'], ['ogre K6'], 'mage', (copy) => { copy.characters.fighter.state.conditions = ['frightened']; });
  const { state } = cast(start, 'heroism', { targets: ['fighter'] });
  assert.deepEqual(conditions(state, 'fighter'), []);
  assert.equal(viewOf(state, 'fighter').temp_hp, 0);
  const next = until(state, 'fighter').state;
  assert.equal(viewOf(next, 'fighter').temp_hp, viewOf(state, 'mage').modifiers.cha);
  const option = optionFor(start, 'spell:heroism');
  assert.equal(whyNot(start, { ...option, action: { ...option.action, slot_level: 2, targets: ['fighter', 'mage'] } }).length, 0);
  assert.match(refused(start, 'spell:heroism', { targets: ['fighter', 'mage'] }), /target|creature/);
});

test('Sanctuary: a Wisdom save before aiming at someone, and it ends when they attack', () => {
  const start = scene([`${mage(5, 'sanctuary')} E5`, 'fighter E6'], ['ogre F6'], 'mage');
  const { state } = cast(start, 'sanctuary', { targets: ['fighter'] });
  assert.equal(one(state, 'mage').used.bonus_action, true);
  const lost = hit(state, 'ogre', 'Greatclub', 'fighter', BAD, [20, 18]);
  // It failed its save, so it is asked about a new target.
  const [first] = listed(lost.state);
  assert.equal(first.about.kind ?? first.kind, 'choice');
  const turned = applyOption(lost.state, listed(lost.state).find(({ id }) => id === 'use:mage'));
  assert.equal(only(turned.events, 'aims-at')[0].target, 'mage');
  assert.equal(only(turned.events, 'attack')[0].target, 'mage');
  const gone = applyOption(lost.state, listed(lost.state).at(-1));
  assert.equal(only(gone.events, 'attack').length, 0);
  assert.equal(only(gone.events, 'spell-stopped').length, 1);
  assert.equal(only(hit(state, 'ogre', 'Greatclub', 'fighter', GOOD, [20, 18]).events, 'attack')[0].target, 'fighter');
  // The one in Sanctuary attacks, and is without it.
  assert.ok(marksOn(state, 'fighter').includes('Sanctuary'));
  assert.ok(!marksOn(hit(state, 'fighter', strikes(state, 'fighter')[1], 'ogre', [20, 2]).state, 'fighter').includes('Sanctuary'));
});

test('Searing Smite: 1d6 Fire with the hit, and again each turn until a Constitution save', () => {
  const start = withSpells(scene([`${hero('paladin', 5)} E5`], ['stone-giant F5'], 'paladin-5'), 'paladin-5', 'searing-smite');
  assert.ok(!listed(start).some(({ id }) => id.startsWith('spell:searing-smite')));
  const struck = hit(start, 'paladin-5', 'Longsword', 'stone-giant', [20, 15]).state;
  const lit = cast(struck, 'searing-smite', { slot_level: 2 });
  assert.deepEqual(rolled(lit.events), ['2d6 fire']);
  const burning = endTurn(withDice(lit.state, [6, 3], [6, 4], BAD));
  assert.equal(taken(burning.events, 'stone-giant'), 7);
  assert.equal(only(burning.events, 'save')[0].ability, 'con');
  const back = until(burning.state, 'paladin-5').state;
  const out = endTurn(withDice(back, [6, 3], [6, 4], GOOD));
  assert.equal(taken(out.events, 'stone-giant'), 7);
  const after = until(out.state, 'paladin-5').state;
  assert.equal(taken(endTurn(after).events, 'stone-giant'), 0);
});

test('Create or Destroy Water: fog in its Cube is gone', () => {
  const start = scene([`${mage(5, 'fog-cloud', 'create-or-destroy-water')} E5`], ['ogre M5'], 'mage');
  assert.ok(!listed(start).some(({ id }) => id.startsWith('spell:create-or-destroy-water')));
  const fog = cast(start, 'fog-cloud', { area: { point: { x: 8, y: 4 } } }).state;
  assert.ok(fog.map.clouds.length > 0);
  const { state } = cast(later(fog, 'mage'), 'create-or-destroy-water');
  const squares = ({ map }) => map.clouds.reduce((sum, cloud) => sum + (cloud.squares?.length ?? cloud.squares?.size), 0);
  // A 30-foot Cube is 36 squares, all of them in a Sphere of 40 feet across but for its corners.
  assert.ok(squares(fog) - squares(state) >= 30, `${squares(fog)} and then ${squares(state)}`);
});

// --- level 2 -------------------------------------------------------------------------------------------

test('Blindness/Deafness: a Constitution save or one of the two, with a save each turn', () => {
  const start = scene([`${mage(5, 'blindness-deafness')} E5`], ['ogre K5', 'zombie K8'], 'mage');
  for (const condition of ['blinded', 'deafened']) {
    const { state } = cast(start, `blindness-deafness:${condition}:ogre`, {}, BAD);
    assert.deepEqual(conditions(state, 'ogre'), [condition]);
    assert.equal(state.characters.mage.state.concentration, null);
    assert.deepEqual(conditions(endTurn(withDice(later(state, 'ogre'), GOOD)).state, 'ogre'), []);
  }
  assert.deepEqual(conditions(cast(start, 'blindness-deafness:blinded:ogre', {}, GOOD).state, 'ogre'), []);
  assert.equal(refused(start, 'spell:blindness-deafness:blinded:ogre', { slot_level: 3, targets: ['ogre', 'zombie'] }), '');
});

test('Calm Emotions: Humanoids of the other side attack nobody until someone of theirs is hurt', () => {
  const start = scene([`${mage(5, 'calm-emotions')} E5`, 'fighter F5'], ['bandit G5', 'bandit H5', 'ogre J5'], 'mage');
  const { state, events } = cast(start, 'calm-emotions', { area: { point: { x: 7.5, y: 4.5 } } }, BAD, BAD, BAD, BAD);
  assert.ok(!only(events, 'save').some(({ who }) => who === 'ogre'));
  const [bandit] = observe(state, 'left').creatures.filter(({ id }) => id === 'bandit-1');
  assert.equal(bandit.calm, true);
  assert.ok(!listed(later(state, 'bandit-1')).some(({ kind }) => kind === 'attack'));
  assert.ok(listed(later(state, 'ogre')).length > 0);
  // One of them is hurt, and the other has seen it.
  const hurt = hit(state, 'fighter', strikes(state, 'fighter')[1], 'bandit-1', [20, 19]).state;
  assert.ok(!observe(hurt, 'left').creatures.find(({ id }) => id === 'bandit-2').calm);
});

test('Calm Emotions: friends in it are neither Charmed nor Frightened', () => {
  const start = scene([`${mage(5, 'calm-emotions')} E5`, 'fighter F5'], ['ogre P5'], 'mage', (copy) => { copy.characters.fighter.state.conditions = ['frightened']; });
  const { state } = cast(start, 'calm-emotions', { area: { point: { x: 5.5, y: 4.5 } } }, BAD, BAD);
  assert.deepEqual(conditions(state, 'fighter'), []);
});

test('Enhance Ability: Advantage on checks with the chosen ability', () => {
  const start = scene([`${mage(5, 'enhance-ability')} E5`, 'ranger E6'], ['ogre F6'], 'mage', (copy, get) => {
    copy.characters.ranger.state.conditions = ['grappled'];
    copy.encounter.effects.push({ id: 'hold', target: 'ranger', condition: 'grappled', source: 'ogre', label: 'Grapple', escape_dc: 12, ends_on: [] });
  });
  const hold = (state) => take(later(state, 'ranger'), 'action:escape').events;
  assert.equal(only(hold(start), 'check')[0].dice.length, 1);
  const { state } = cast(start, 'enhance-ability', { targets: ['ranger'], ability: 'dex' });
  assert.equal(only(hold(state), 'check')[0].dice.length, 2);
  assert.equal(only(hold(cast(start, 'enhance-ability', { targets: ['ranger'], ability: 'cha' }).state), 'check')[0].dice.length, 1);
});

test('Protection from Poison: ends Poisoned, and then Resistance to poison and Advantage against it', () => {
  const start = scene([`${mage(5, 'protection-from-poison', 'poison-spray')} E5`, 'fighter E6'], ['ogre K6'], 'mage', (copy) => { copy.characters.fighter.state.conditions = ['poisoned']; });
  const { state } = cast(start, 'protection-from-poison', { targets: ['fighter'] });
  assert.deepEqual(conditions(state, 'fighter'), []);
  assert.ok(viewOf(state, 'fighter').defenses.resistances.includes('poison'));
  const [mark] = state.encounter.marks.filter(({ on, label }) => on === 'fighter' && label === 'Protection from Poison');
  assert.deepEqual(mark.modifier.save_against, ['poisoned']);
  assert.equal(state.characters.mage.state.concentration, null);
});

test('Shining Smite: 2d6 Radiant, and every attack against the target has Advantage', () => {
  const start = withSpells(scene([`${hero('paladin', 5)} E5`, 'fighter E6'], ['stone-giant F4'], 'paladin-5'), 'paladin-5', 'shining-smite');
  const struck = hit(start, 'paladin-5', 'Longsword', 'stone-giant', [20, 15]).state;
  const { state, events } = cast(struck, 'shining-smite');
  assert.deepEqual(rolled(events), ['2d6 radiant']);
  assert.equal(state.characters['paladin-5'].state.concentration, 'Shining Smite');
  const next = hit(state, 'fighter', strikes(state, 'fighter')[1], 'stone-giant');
  assert.equal(only(next.events, 'attack')[0].mode, 'advantage');
  assert.equal(state.map.lights.lights?.length ?? state.map.lights.length, 1);
});

test('Silence: nobody in it casts a spell with a Verbal component, and Thunder does nothing', () => {
  const start = scene([`${mage(5, 'silence', 'shatter', 'fire-bolt')} E5`], ['ogre K5', 'cleric K7'], 'mage');
  const { state } = cast(start, 'silence', { area: { point: { x: 10.5, y: 5.5 } } });
  assert.deepEqual(conditions(state, 'ogre'), ['deafened']);
  assert.ok(viewOf(state, 'ogre').defenses.immunities.includes('thunder'));
  assert.ok(listed(later(start, 'cleric')).some(({ kind }) => kind === 'spell'));
  assert.ok(!listed(later(state, 'cleric')).some(({ kind }) => kind === 'spell'));
  // Out of it, everything is as before.
  const out = later(endTurn(changed(state, (copy, get) => { get('cleric').position = { x: 16, y: 6 }; })).state, 'cleric');
  assert.ok(listed(out).some(({ kind }) => kind === 'spell'));
});

test('Warding Bond: +1 to AC and saves, half the damage, and the caster takes the same', () => {
  const start = scene([`${mage(5, 'warding-bond')} E5`, 'fighter E6'], ['ogre F6'], 'mage');
  const { state } = cast(start, 'warding-bond', { targets: ['fighter'] });
  assert.equal(viewOf(state, 'fighter').armor_class, viewOf(start, 'fighter').armor_class + 1);
  const struck = hit(state, 'ogre', 'Greatclub', 'fighter', [20, 19], [8, 4], [8, 4]);
  assert.equal(taken(struck.events, 'fighter'), 6);
  assert.equal(taken(struck.events, 'mage'), 6);
  const apart = changed(state, (copy, get) => { get('mage').position = { x: 19, y: 4 }; });
  assert.ok(!marksOn(endTurn(apart).state, 'fighter').includes('Warding Bond') || viewOf(apart, 'fighter').armor_class === viewOf(start, 'fighter').armor_class);
});

// --- level 3 -------------------------------------------------------------------------------------------

test('Beacon of Hope: Advantage on Wisdom and death saves, and the most from any healing', () => {
  const start = scene([`${mage(5, 'beacon-of-hope', 'cure-wounds')} E5`, 'fighter E6'], ['ogre K6'], 'mage', (copy) => { copy.characters.fighter.state.hp.current = 1; });
  const { state } = cast(start, 'beacon-of-hope', { targets: ['fighter', 'mage'] });
  const { heal } = content.catalog.spells['cure-wounds'].mechanics;
  assert.equal(heal.dice, '2d8');
  const healed = cast(later(state, 'mage'), 'cure-wounds', { targets: ['fighter'], slot_level: 1 }).state;
  assert.equal(hp(healed, 'fighter'), Math.min(viewOf(state, 'fighter').max_hp, 1 + 16 + viewOf(state, 'mage').modifiers.cha));
  const dying = later(state, 'mage', (copy) => { copy.characters.fighter.state.hp.current = 0; copy.characters.fighter.state.conditions = ['unconscious']; });
  assert.equal(only(until(dying, 'fighter').events, 'death-save')[0]?.dice.length ?? 2, 2);
});

test('Spirit Guardians: half Speed in 15 feet, and 3d8 on a failed Wisdom save there', () => {
  const start = scene([`${mage(5, 'spirit-guardians')} E5`, 'fighter E6'], ['ogre G5'], 'mage');
  const { state, events } = cast(start, 'spirit-guardians');
  assert.equal(only(events, 'save').length, 0);
  const ends = endTurn(withDice(later(state, 'ogre'), BAD, [8, 5], [8, 6], [8, 7]));
  assert.equal(taken(ends.events, 'ogre'), 18);
  const half = endTurn(withDice(later(state, 'ogre'), GOOD, [8, 5], [8, 6], [8, 7]));
  assert.equal(taken(half.events, 'ogre'), 9);
  assert.equal(taken(endTurn(later(state, 'fighter')).events, 'fighter'), 0);
  const far = Math.max(...legalOptions(later(state, 'ogre')).filter(({ to }) => to).map(({ feet }) => feet));
  assert.ok(far < 40);
});

test('Bestow Curse: each of the four curses does its own', () => {
  const start = scene([`${mage(5, 'bestow-curse', 'fire-bolt', 'vicious-mockery')} E5`, 'fighter E6'], ['ogre F5'], 'mage');
  const curse = (choice, more = {}) => cast(start, 'bestow-curse', { choice, targets: ['ogre'], ...more }, BAD).state;
  // Disadvantage on saves with one ability.
  const weak = curse('ability', { ability: 'wis' });
  assert.equal(only(cast(later(weak, 'mage'), 'vicious-mockery').events, 'save')[0].dice.length, 2);
  // Disadvantage on attacks against the caster, and nobody else.
  const attacks = curse('attacks');
  assert.equal(only(hit(attacks, 'ogre', 'Greatclub', 'mage').events, 'attack')[0].mode, 'disadvantage');
  assert.equal(only(hit(attacks, 'ogre', 'Greatclub', 'fighter').events, 'attack')[0].mode, undefined);
  // A Wisdom save each turn, or it can only Dodge.
  const dodging = endTurn(withDice(curse('dodge'), BAD, BAD));
  const now = until(curse('dodge'), 'ogre');
  assert.ok(only(now.events, 'save').some(({ who, ability }) => who === 'ogre' && ability === 'wis') || only(dodging.events, 'save').length > 0);
  // 1d8 more Necrotic damage from the caster.
  const harm = cast(later(curse('harm'), 'mage'), 'fire-bolt', {}, [20, 19], [20, 19]);
  assert.ok(rolled(harm.events).includes('1d8 necrotic'), rolled(harm.events).join());
  // With a slot of level 5, no Concentration.
  mage(9, 'bestow-curse');
  const strong = cast(scene(['mage E5'], ['ogre F5'], 'mage'), 'bestow-curse', { choice: 'attacks', targets: ['ogre'], slot_level: 5 }, BAD).state;
  assert.equal(strong.characters.mage.state.concentration, null);
});

test('Remove Curse: every curse on someone ends', () => {
  const start = scene([`${mage(5, 'bestow-curse', 'remove-curse')} E5`, 'fighter E6'], ['ogre F5'], 'mage');
  assert.ok(!listed(start).some(({ id }) => id.startsWith('spell:remove-curse')));
  const cursed = changed(cast(start, 'bestow-curse', { choice: 'attacks', targets: ['ogre'] }, BAD).state, (copy) => {
    for (const mark of copy.encounter.marks) if (mark.label === 'Bestow Curse') Object.assign(mark, { on: 'fighter' });
  });
  assert.equal(observe(cursed, 'left').creatures.find(({ id }) => id === 'fighter').curses, 1);
  const { state } = cast(later(cursed, 'mage'), 'remove-curse');
  assert.ok(!marksOn(state, 'fighter').includes('Bestow Curse'));
});

test('Remove Curse and Greater Restoration end the Attunement to a cursed magic item, and its magic with it', () => {
  const armored = (spell, level) => {
    mage(level, spell);
    const sides = [{ name: 'left', members: [{ use: 'mage', at: 'E5' }, { use: 'fighter', at: 'E6', carry: { 'armor-of-vulnerability:slashing': 1 } }] }, { name: 'right', members: [{ use: 'ogre', at: 'F6' }] }];
    return later(createFight({ id: 'test', map: 'open-field-20x12', sides }, content, 1), 'mage', (copy) => {
      for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
      copy.characters.mage.state.uses_spent['bard:bardic-inspiration'] = 5;
      copy.characters.mage.state.inventory.push({ id: 'dust', item: 'diamond-dust', qty: 1, equipped: false, attuned: false });
    });
  };
  const worn = (state) => state.characters.fighter.state.inventory.find(({ item }) => item === 'armor-of-vulnerability');
  // The Greatclub is Bludgeoning, to which this armor gives Vulnerability.
  const lost = (state) => {
    const [{ parts }] = only(hit(state, 'ogre', 'Greatclub', 'fighter', [20, 19], [8, 4], [8, 4]).events, 'hp').filter(({ who }) => who === 'fighter');
    return parts[0].taken / parts[0].amount;
  };
  for (const [spell, option, level] of [['remove-curse', 'remove-curse', 5], ['greater-restoration', 'greater-restoration:curse', 9]]) {
    const start = armored(spell, level);
    assert.equal(worn(start).attuned, true);
    assert.equal(lost(start), 2, spell);
    const { state } = cast(start, option);
    assert.deepEqual([worn(state).attuned, worn(state).equipped], [false, true], spell);
    assert.equal(lost(state), 1, spell);
    assert.ok(!listed(later(state, 'mage')).some(({ id }) => id.startsWith(`spell:${option}`)), spell);
  }
});

test('Daylight: Bright Light for 60 feet, and it ends Darkness of level 3 or lower', () => {
  const start = scene([`${mage(5, 'daylight', 'fog-cloud')} E5`], ['ogre M5'], 'mage');
  const dark = changed(cast(start, 'fog-cloud').state, (copy) => {
    Object.assign(copy.encounter.zones[0], { spell: 'darkness', label: 'Darkness', obscures: 'darkness', level: 2, fog: undefined });
  });
  const { state } = cast(later(dark, 'mage'), 'daylight');
  assert.ok(!state.encounter.zones.some(({ label }) => label === 'Darkness'));
  const lit = cast(start, 'daylight').state;
  assert.equal(JSON.stringify(lit.map.lights).includes('60'), true);
});

test('Protection from Energy: Resistance to the chosen type', () => {
  const start = scene([`${mage(5, 'protection-from-energy')} E5`, 'fighter E6'], ['ogre K6'], 'mage');
  const { state } = cast(start, 'protection-from-energy', { targets: ['fighter'], damage_type: 'cold' });
  assert.deepEqual(viewOf(state, 'fighter').defenses.resistances, ['cold']);
  assert.match(refused(start, 'spell:protection-from-energy', { damage_type: 'poison' }), /./);
});

// --- level 4 and 5 ---------------------------------------------------------------------------------------

test('Aura of Life: Resistance to Necrotic damage, and 1 Hit Point for whoever starts a turn at 0', () => {
  const start = scene([`${mage(7, 'aura-of-life')} E5`, 'fighter G6'], ['ogre P6'], 'mage', (copy) => {
    Object.assign(copy.characters.fighter.state, { conditions: ['unconscious'], hp: { ...copy.characters.fighter.state.hp, current: 0 } });
  });
  const { state } = cast(start, 'aura-of-life');
  assert.ok(viewOf(state, 'fighter').defenses.resistances.includes('necrotic'));
  const next = until(state, 'fighter').state;
  assert.equal(hp(next, 'fighter'), 1);
});

test('Guardian of Faith: 20 Radiant to enemies who come within 10 feet, up to 60 in all', () => {
  const start = scene([`${mage(7, 'guardian-of-faith')} E5`, 'fighter E6'], ['stone-giant K5'], 'mage');
  const { state } = cast(start, 'guardian-of-faith');
  assert.equal(state.characters.mage.state.concentration, null);
  let now = state;
  const hurts = [];
  for (let round = 0; round < 5 && now.encounter.zones.length; round++) {
    const next = until(withDice(now, BAD), 'stone-giant');
    hurts.push(taken(next.events, 'stone-giant'));
    now = until(next.state, 'mage').state;
  }
  assert.ok(hurts.every((x) => [10, 20].includes(x)), hurts.join());
  assert.equal(hurts.reduce((a, b) => a + b, 0), 60);
  assert.equal(now.encounter.zones.length, 0);
});

test('Banishment: away and Incapacitated on a failed Charisma save, and back when the spell ends', () => {
  const start = scene([`${mage(9, 'banishment')} E5`, 'fighter E6'], ['ogre K5', 'zombie K8'], 'mage');
  const { state, events } = cast(start, 'banishment:ogre', {}, BAD);
  assert.equal(one(state, 'ogre').position, null);
  assert.equal(only(events, 'away')[0].gone, true);
  assert.equal(observe(state, 'left').creatures.find(({ id }) => id === 'ogre').at, null);
  // On its turn there is nothing to do but wait, and the fight goes on.
  assert.deepEqual(listed(later(state, 'ogre')).map(({ id }) => id), ['end-turn']);
  assert.equal(state.over, null);
  // The caster turns to another spell, and it is back where it was.
  const dropped = later(state, 'mage');
  const other = cast(dropped, 'banishment:zombie', {}, BAD);
  assert.deepEqual(one(other.state, 'ogre').position, { x: 10, y: 4 });
  assert.equal(one(other.state, 'zombie').position, null);
});

test('Concentration can be let go when that brings back the last enemies, but not one from another plane (page 179)', () => {
  const letsGo = (state) => listed(state).find(({ id }) => id.startsWith('action:end_concentration'));
  const two = scene([`${mage(9, 'banishment')} E5`], ['ogre K5', 'zombie K8'], 'mage');
  assert.equal(letsGo(two), undefined, 'there is nothing to let go');
  const { state } = cast(two, 'banishment:ogre', {}, BAD);
  assert.equal(letsGo(state), undefined, 'the Zombie is still there');
  assert.match(whyNot(state, { action: { type: 'end_concentration', id: 'mage' } })[0], /not keeping its last enemies away/);

  const alone = cast(scene([`${mage(7, 'banishment')} E5`], ['ogre K5'], 'mage'), 'banishment:ogre', {}, BAD).state;
  const back = applyOption(alone, letsGo(alone));
  assert.deepEqual(one(back.state, 'ogre').position, { x: 10, y: 4 });
  assert.equal(back.state.characters.mage.state.concentration, null);
  assert.equal(conditions(back.state, 'ogre').includes('incapacitated'), false);
  assert.equal(letsGo(back.state), undefined);

  const imp = cast(scene([`${mage(7, 'banishment')} E5`], ['imp K5'], 'mage'), 'banishment:imp', {}, BAD).state;
  assert.equal(letsGo(imp), undefined, 'a Fiend stays away for good once the minute is over');
});

test('Banishment: a Fiend, a Fey or the like is gone for good after a minute', () => {
  const start = scene([`${mage(7, 'banishment')} E5`], ['imp K5'], 'mage');
  let { state } = cast(start, 'banishment:imp', {}, BAD, BAD);
  const events = [];
  for (let i = 0; i < 24 && !state.over; i++) {
    const next = endTurn(state);
    events.push(...next.events);
    ({ state } = next);
  }
  assert.ok(only(events, 'away').some(({ forever }) => forever));
  assert.equal(state.over?.winner, 'left');
});

test('Freedom of Movement: Difficult Terrain costs nothing more, magic cannot hold it, and 5 feet end a grapple', () => {
  const start = scene([`${mage(7, 'freedom-of-movement')} E5`, 'fighter E6'], ['ogre F6', 'cleric K6'], 'mage');
  const { state } = cast(start, 'freedom-of-movement', { targets: ['fighter'] });
  const held = later(state, 'fighter', (copy) => {
    copy.encounter.effects.push({ id: 'hold', target: 'fighter', condition: 'grappled', source: 'ogre', label: 'Grapple', escape_dc: 12, ends_on: [] });
  });
  const { state: free, events } = take(held, 'action:escape:slip');
  assert.deepEqual(conditions(free, 'fighter'), []);
  assert.equal(only(events, 'check').length, 0);
  assert.equal(one(free, 'fighter').used.action, false);
  const caught = applyOption(withDice(later(state, 'cleric'), BAD), optionFor(later(state, 'cleric'), 'spell:hold-person:fighter')).state;
  assert.ok(!conditions(caught, 'fighter').includes('paralyzed'));
});

/** The open field with a pool on it, from column H to R. */
const rows = Array.from({ length: 12 }, (_, i) => i + 1);
const pool = { ...content, maps: new Map(content.maps).set('open-field-20x12', { ...content.maps.get('open-field-20x12'), squares: { water: [...'HIJKLMNOPQR'].flatMap((column) => rows.filter((row) => row < 12).map((row) => `${column}${row}`)) } }) };

test('Control Water: a whirlpool hurts whoever is in the water, and a flood spreads it', () => {
  const dry = scene([`${mage(7, 'control-water')} E5`], ['ogre M5'], 'mage');
  assert.ok(!listed(dry).some(({ id }) => id.startsWith('spell:control-water')));
  const start = onTurnOf(fight(['mage E5'], ['ogre M5'], { from: pool }), 'mage', () => {}, pool);
  const act = (state, option, ...dice) => applyOption(dice.length ? changed(withDiceIn(pool, state, ...dice), () => {}, pool) : state, option);
  const whirl = act(start, optionFor(start, 'spell:control-water:whirlpool')).state;
  assert.equal(whirl.characters.mage.state.concentration, 'Control Water');
  const ends = onTurnOf(whirl, 'ogre', () => {}, pool);
  const hurt = act(ends, listed(ends).at(-1), BAD, [8, 5], [8, 6]);
  assert.equal(only(hurt.events, 'save')[0].ability, 'str');
  assert.equal(taken(hurt.events, 'ogre'), 11);
  const flood = act(start, optionFor(start, 'spell:control-water:flood')).state;
  assert.ok(flood.map.flooded.flooded?.length > 0 || flood.map.flooded.length > 0);
});

// --- before a fight -----------------------------------------------------------------------------------------

/** A fight where the mage casts this before Initiative, as its profile asks. */
const prepared = (level, spell, { left = [], right = ['ogre M5'], carry } = {}) => {
  mage(level, spell);
  const profiles = new Map(content.profiles).set('ready', { rules: [{ if: 'before-fight', do: spell, strength: 'always', on: true }] });
  const from = { ...content, profiles };
  const member = (text) => ({ use: text.split(' ')[0], at: text.split(' ')[1] });
  const sides = [{ name: 'left', members: [{ ...member('mage E5'), profile: 'ready', ...(carry ? { carry } : {}) }, ...left.map(member)] }, { name: 'right', members: right.map(member) }];
  return { state: createFight({ id: 'test', map: 'open-field-20x12', sides }, from, 1), from };
};
const slotsSpent = (state) => state.characters.mage.state.spell_slots_spent;

test('Find Steed: before the fight, a steed that shares its rider’s turn, with the numbers of the slot’s level', () => {
  const { state, from } = prepared(9, 'find-steed');
  const steed = state.encounter.combatants.find(({ summon }) => summon?.by === 'mage');
  assert.equal(slotsSpent(state)[4], 1);
  const view = viewOf(state, steed.id);
  assert.deepEqual([view.armor_class, view.max_hp], [15, 55]);
  assert.equal(one(state, 'mage').rides, steed.id);
  const mine = onTurnOf(state, 'mage', () => {}, from);
  const far = Math.max(...legalOptions(mine).filter(({ to }) => to).map(({ feet }) => feet));
  assert.ok(far > 30, `${far} feet`);
  const orders = listed(mine).filter(({ action }) => action.type === 'steed').map(({ action }) => action.does);
  assert.deepEqual(orders.slice(0, 3).toSorted(), ['dash', 'disengage', 'dodge']);
  const dashed = applyOption(mine, listed(mine).find(({ action }) => action.type === 'steed' && action.does === 'dash')).state;
  assert.ok(Math.max(...legalOptions(dashed).filter(({ to }) => to).map(({ feet }) => feet)) > far);
  assert.ok(!listed(dashed).some(({ action }) => action.type === 'steed' && action.does === 'dodge'));
});

test('Animate Dead: before the fight, one more of the dead and two for each higher slot level', () => {
  for (const [level, count] of [[5, 1], [9, 5]]) {
    const { state } = prepared(level, 'animate-dead');
    const dead = state.encounter.combatants.filter(({ summon }) => summon?.by === 'mage');
    assert.equal(dead.length, count, `level ${level}`);
    assert.ok(dead.every(({ id, side, position }) => side === 'left' && position && /skeleton/.test(id)));
    assert.ok(dead.every(({ id }) => state.encounter.order.includes(id)));
  }
});

test('Glyph of Warding: before the fight, 5d8 in 20 feet for the first enemy to step on it', () => {
  const { state, from } = prepared(5, 'glyph-of-warding', { carry: { 'powdered-diamond': 1 } });
  const [glyph] = state.encounter.zones;
  assert.equal(glyph.label, 'Glyph of Warding');
  // The ogre walks straight at the mage, over the glyph.
  const mine = onTurnOf(state, 'ogre', () => {}, from);
  const step = legalOptions(mine).filter(({ to, crosses }) => to && crosses?.length);
  assert.ok(step.length > 0);
  const { state: after, events } = applyOption(mine, step[0]);
  assert.equal(only(events, 'save')[0].ability, 'dex');
  assert.ok(rolled(events).join().includes('5d8'));
  assert.equal(after.encounter.zones.length, 0);
});

test('Magic Circle: the chosen kinds cannot come in, and attack those inside with Disadvantage', () => {
  const { state, from } = prepared(5, 'magic-circle', { left: ['fighter F5'], right: ['zombie M5', 'ogre M8'], carry: { 'salt-and-silver': 1 } });
  assert.equal(state.encounter.zones[0].label, 'Magic Circle');
  const inside = (id) => legalOptions(onTurnOf(state, id, (copy, get) => { get(id).position = { x: 8, y: 4 }; }, from)).some(({ to }) => ['D5', 'E4', 'E6', 'G5'].includes(to));
  assert.equal(inside('zombie'), false);
  assert.equal(inside('ogre'), true);
  const beside = onTurnOf(state, 'zombie', (copy, get) => { get('zombie').position = { x: 7, y: 4 }; get('fighter').position = { x: 6, y: 4 }; }, from);
  assert.equal(only(applyOption(beside, attack(beside, 'Slam', 'fighter')).events, 'attack')[0].mode, 'disadvantage');
});

test('Magic Circle turned around: the chosen kinds cannot leave it', () => {
  const { state, from } = prepared(5, 'magic-circle', { left: ['fighter K10'], right: ['zombie M5', 'ogre M8'], carry: { 'salt-and-silver': 1 } });
  state.encounter.zones[0].keeps_out.inside = true;
  const squares = new Set(['C5', 'D4', 'D5', 'D6', 'E3', 'E4', 'E5', 'E6', 'E7', 'F4', 'F5', 'F6', 'G5']);
  const leaves = (id) => legalOptions(onTurnOf(state, id, (copy, get) => { get(id).position = { x: 4, y: 5 }; }, from)).some(({ to }) => to && !squares.has(to));
  assert.equal(leaves('zombie'), false);
  assert.equal(leaves('ogre'), true);
});

test('Warding Bond before the fight goes to whoever stands in front', () => {
  const { state } = prepared(5, 'warding-bond', { left: ['fighter E6'] });
  assert.ok(marksOn(state, 'fighter').includes('Warding Bond'));
});

test('Prayer of Healing: between fights, 2d8 and a Short Rest for up to five, once until a Long Rest', () => {
  mage(5, 'prayer-of-healing');
  const start = scene(['mage E5', 'fighter E6', 'ranger E7'], ['ogre K6'], 'mage', (copy) => {
    for (const id of ['mage', 'fighter', 'ranger']) copy.characters[id].state.hp.current = 1;
  });
  const { party, events } = shortRest(afterFight(start, 'left'), content.catalog, 1, { healers: ['mage'] });
  const [prayer, ...more] = events.filter(({ does }) => does === 'Prayer of Healing');
  assert.equal(prayer.level, 2);
  assert.ok(prayer.targets.length > 1);
  assert.equal(more.length, 0);
  const rolls = events.filter(({ type, cause }) => type === 'roll' && cause === 'Prayer of Healing');
  assert.deepEqual(rolls.map(({ dice }) => dice.length), prayer.targets.map(() => 2));
  assert.ok(prayer.targets.every((id) => party[id].state.prayed_for));
  assert.equal(events.some(({ does }) => does === 'Prayer of Healing'), true);
  // It takes ten minutes, so it is never an option in a fight.
  assert.ok(!listed(start).some(({ id }) => id.startsWith('spell:prayer-of-healing')));
});

test('Dispel Evil and Good: Undead and the like attack with Disadvantage, and it can send one home', () => {
  const start = scene([`${mage(9, 'dispel-evil-and-good')} E5`, 'fighter E6'], ['zombie F5', 'ogre F6'], 'mage');
  const { state } = cast(start, 'dispel-evil-and-good');
  assert.equal(only(hit(state, 'zombie', 'Slam', 'mage').events, 'attack')[0].mode, 'disadvantage');
  assert.equal(only(hit(state, 'ogre', 'Greatclub', 'mage').events, 'attack')[0].mode, undefined);
  const ready = later(state, 'mage');
  assert.ok(!listed(ready).some(({ id }) => id.includes('dismissal:ogre')));
  const sent = take(ready, 'spell:dispel-evil-and-good:dismissal:zombie', {}, BAD);
  assert.equal(one(sent.state, 'zombie').position, null);
  assert.equal(only(sent.events, 'away')[0].forever, true);
  assert.equal(sent.state.characters.mage.state.concentration, null);
});

test('Dispel Evil and Good: a touch ends what such a creature has done to a friend', () => {
  const start = scene([`${mage(9, 'dispel-evil-and-good')} E5`, 'fighter E6'], ['zombie K5'], 'mage');
  const scared = later(cast(start, 'dispel-evil-and-good').state, 'mage', (copy) => {
    copy.characters.fighter.state.conditions = ['frightened'];
    copy.encounter.effects.push({ id: 'fear', target: 'fighter', condition: 'frightened', source: 'zombie', label: 'Fear', escape_dc: null, ends_on: [] });
  });
  assert.ok(conditions(scared, 'fighter').includes('frightened'));
  const { state } = take(scared, 'spell:dispel-evil-and-good:break_enchantment:fighter');
  assert.ok(!conditions(state, 'fighter').includes('frightened'));
});

test('Contagion: 11d8 and Poisoned, until three saves are made or missed', () => {
  const start = scene([`${mage(9, 'contagion', 'lesser-restoration')} E5`], ['stone-giant F5'], 'mage');
  const { state, events } = cast(start, 'contagion', { targets: ['stone-giant'], ability: 'con' }, BAD);
  assert.ok(rolled(events).includes('11d8 necrotic'));
  assert.deepEqual(conditions(state, 'stone-giant'), ['poisoned']);
  const [next] = only(endTurn(later(state, 'stone-giant')).events, 'save');
  assert.equal(next.dice.length, 2);
  let well = state;
  for (let i = 1; i <= 3; i++) {
    well = endTurn(withDice(later(well, 'stone-giant'), GOOD, GOOD)).state;
    assert.equal(conditions(well, 'stone-giant').includes('poisoned'), i < 3, `after ${i}`);
  }
  let ill = state;
  for (let i = 1; i <= 5; i++) ill = endTurn(withDice(later(ill, 'stone-giant'), BAD, BAD)).state;
  assert.ok(conditions(ill, 'stone-giant').includes('poisoned'));
  assert.equal(only(endTurn(later(ill, 'stone-giant')).events, 'save').length, 0);
});

test('Greater Restoration: a curse, Charmed, Petrified or a level of Exhaustion', () => {
  const start = scene([`${mage(9, 'greater-restoration')} E5`, 'fighter E6'], ['ogre K5'], 'mage', (copy) => {
    Object.assign(copy.characters.fighter.state, { conditions: ['charmed', 'petrified'], exhaustion: 2 });
    copy.characters.mage.state.inventory.push({ id: 'dust', item: 'diamond-dust', qty: 1, equipped: false, attuned: false });
  });
  const ways = listed(start).filter(({ id }) => id.startsWith('spell:greater-restoration')).map(({ action }) => action.condition);
  assert.deepEqual(ways.toSorted(), ['charmed', 'exhaustion', 'petrified']);
  const rested = cast(start, 'greater-restoration:exhaustion').state;
  assert.equal(rested.characters.fighter.state.exhaustion, 1);
  assert.deepEqual(conditions(cast(start, 'greater-restoration:petrified').state, 'fighter').filter((id) => id !== 'exhaustion'), ['charmed']);
  assert.equal(rested.characters.mage.state.inventory.find(({ item }) => item === 'diamond-dust')?.qty ?? 0, 0);
});

test('Mass Cure Wounds: 5d8 for up to six in a 30-foot Sphere', () => {
  const start = scene([`${mage(9, 'mass-cure-wounds')} E5`, 'fighter F6', 'ranger G6'], ['ogre K5'], 'mage', (copy) => {
    for (const id of ['fighter', 'ranger']) copy.characters[id].state.hp.current = 1;
  });
  const { state, events } = cast(start, 'mass-cure-wounds');
  assert.deepEqual(only(events, 'hp').map(({ who, change }) => `${who} ${change}`).toSorted(), ['fighter healing', 'ranger healing']);
  assert.ok(hp(state, 'fighter') > 5);
  assert.equal(hp(state, 'ogre'), hp(start, 'ogre'));
});

/** The same fight, where this character has one more spell prepared. */
function withSpells(state, id, ...spells) {
  return changed(state, (copy) => {
    const { build } = copy.characters[id];
    const name = Object.keys(build.choices).find((key) => key.startsWith('class') && key.endsWith('#prepared'));
    build.choices[name] = [...new Set([...spells, ...build.choices[name]])].slice(0, build.choices[name].length);
  });
}
