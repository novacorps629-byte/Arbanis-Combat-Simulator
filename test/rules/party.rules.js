// P07: the party, the War Domain and the stage 1 spells, through the options of a fight.
//
// Numbers come from characters_stage1.md, house_rules.md and spells_stage1.md in Drive. Page
// numbers are the SRD 5.2.1's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { applyOption, context, legalOptions, observe, viewOf, whyNot } from '../../src/rules/fight.js';
import { readableLog, tellEach } from '../../src/log/readable.js';
import { attack, calmly, changed, content, endTurn, fight, onTurnOf, strike, withDice } from './arena.js';
import { character } from '../engine-trial/fight.js';

const only = (events, type) => events.filter((event) => event.type === type);
const faces = (sides) => Array.from({ length: sides }, (_, i) => i + 1);
const at = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const conditions = (state, id) => viewOf(state, id).conditions;
const hp = (state, id) => viewOf(state, id).hp;
const ids = (state) => legalOptions(state).map(({ id }) => id);

// Two casters with the witch's spells. Their choices are written in by hand.
const caster = (id, classId, bonus, spells) => {
  const build = structuredClone(character(id, classId, 'sage', bonus, []));
  for (const key in build.choices) {
    if (key.endsWith('#cantrips') && key.startsWith('class')) build.choices[key] = spells.cantrips;
    if (key.endsWith('#prepared')) build.choices[key] = spells.prepared;
  }
  content.characters.set(id, build);
};
caster('bard', 'bard', { con: 1, wis: 2 }, { cantrips: ['vicious-mockery', 'light'], prepared: ['bane', 'sleep', 'hideous-laughter', 'command', 'healing-word', 'hold-person'] });
caster('druid', 'druid', { con: 1, wis: 2 }, { cantrips: ['thorn-whip', 'druidcraft'], prepared: ['entangle', 'fog-cloud', 'goodberry', 'cure-wounds', 'healing-word', 'speak-with-animals'] });

/** A fight on this creature's turn. Nobody has Heroic Inspiration unless a test is about it. */
const scene = (left, right, who, change = () => {}, setup) =>
  onTurnOf(fight(left, right, setup), who, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    change(copy, get);
  });
/** The same fight on someone's next turn, with everything ready again. */
const later = (state, who, change = () => {}) =>
  onTurnOf(state, who, (copy, get) => {
    Object.assign(get(who), { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, cast_this_turn: { slot: false, quickened: false, leveled: false } });
    change(copy, get);
  });
function option(state, id) {
  const found = legalOptions(state).find((o) => o.id === id);
  if (!found) throw new Error(`${id} isn't an option. There are: ${ids(state).filter((x) => !x.startsWith('move')).join(', ')}`);
  return found;
}
/** Takes the option with this id, with some of its action changed. */
const take = (state, id, change = {}) => {
  const found = structuredClone(option(state, id));
  Object.assign(found.action, change);
  const done = applyOption(state, found);
  assert.deepEqual(only(done.events, 'unexplained-dice'), [], id);
  return done;
};
const down = (id) => (copy) => {
  Object.assign(copy.characters[id].state.hp, { current: 0 });
  copy.characters[id].state.conditions = ['unconscious', 'prone'];
};

// --- the characters -----------------------------------------------------------------------------

const SHEETS = {
  karzith: {
    scores: [17, 8, 13, 8, 18, 14], saves: [3, -1, 1, -1, 6, 4], ac: 14, hp: 22, initiative: -1, speed: 30, passive: 14, darkvision: 60,
    attacks: { Longsword: [5, '1d8', 3, null], Mace: [5, '1d6', 3, null] },
    dc: 14, spellAttack: 6, slots: [4, 2],
    spells: ['bless', 'command', 'cure-wounds', 'guidance', 'guiding-bolt', 'healing-word', 'hold-person', 'lesser-restoration', 'light', 'magic-weapon', 'protection-from-evil-and-good', 'sacred-flame', 'shield-of-faith', 'spare-the-dying', 'spiritual-weapon', 'thaumaturgy'],
    uses: { 'Breath Weapon': 2, 'Channel Divinity': 2, 'War Priest': 4, 'Magic Initiate (free level 1 spell)': 1 },
  },
  thalion: {
    scores: [14, 19, 16, 10, 17, 9], saves: [4, 6, 3, 0, 3, -1], ac: 16, hp: 26, initiative: 4, speed: 35, passive: 15, darkvision: 60,
    attacks: { Longbow: [8, '1d8', 4, 'Slow'], Shortbow: [8, '1d6', 4, null], Shortsword: [6, '1d6', 4, 'Vex'], Scimitar: [6, '1d6', 4, null] },
    dc: 13, spellAttack: 5, slots: [3],
    // Longstrider isn't on the sheet: the SRD's Wood Elf has it from level 3 (page 85).
    spells: ['cure-wounds', 'druidcraft', 'ensnaring-strike', 'goodberry', 'hunters-mark', 'longstrider', 'speak-with-animals'],
    uses: { "Favored Enemy (free Hunter's Mark)": 2, 'Longstrider (once without a slot)': 1 },
  },
  halvard: {
    scores: [17, 13, 16, 11, 13, 12], saves: [5, 1, 5, 0, 1, 1], ac: 17, hp: 33, initiative: 1, speed: 30, passive: 13, darkvision: 0,
    attacks: { Greatsword: [5, '2d6', 3, 'Graze'], Flail: [5, '1d8', 3, 'Sap'], Javelin: [5, '1d6', 3, 'Slow'], Spear: [5, '1d6', 3, null], Shortbow: [3, '1d6', 1, null] },
    slots: [], spells: [], uses: { 'Second Wind': 2, 'Action Surge': 1 },
  },
};
const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

for (const [id, wanted] of Object.entries(SHEETS)) {
  test(`${id} has the numbers of characters_stage1.md`, () => {
    const build = content.characters.get(id);
    const sheet = engine.computePlaySheet(build, engine.createState(build, content.catalog), content.catalog);
    assert.deepEqual(ABILITIES.map((a) => sheet.saving_throws[a].modifier), wanted.saves);
    assert.deepEqual(ABILITIES.map((a) => sheet.modifiers[a]), wanted.scores.map((score) => Math.floor((score - 10) / 2)));
    assert.deepEqual(ABILITIES.map((a) => build.base_scores[a] + (build.background_bonus[a] ?? 0)), wanted.scores);
    const total = (x) => x?.total ?? x;
    assert.deepEqual(
      [sheet.armor_class, sheet.max_hp, sheet.initiative, sheet.speed, sheet.passive_perception, sheet.darkvision ?? 0].map(total),
      [wanted.ac, wanted.hp, wanted.initiative, wanted.speed, wanted.passive, wanted.darkvision],
    );
    const attacks = sheet.attacks.filter(({ weapon }) => weapon);
    assert.deepEqual(
      Object.fromEntries(attacks.map((a) => [a.name, [a.attack_bonus, a.damage_parts[0].dice, a.damage_parts[0].bonus, a.mastery]])),
      wanted.attacks,
    );
    assert.deepEqual([...sheet.cantrips, ...sheet.spells.map((s) => s.id)].filter((x, i, all) => all.indexOf(x) === i).sort(), wanted.spells);
    assert.deepEqual(sheet.spell_slots, wanted.slots);
    if (wanted.dc) assert.deepEqual([sheet.spellcasting[0].save_dc, sheet.spellcasting[0].attack_bonus], [wanted.dc, wanted.spellAttack]);
    assert.deepEqual(Object.fromEntries(sheet.play.uses.map(({ name, max }) => [name, max])), wanted.uses);
  });
}

test('they carry what their sheets say', () => {
  const carried = (id) => Object.fromEntries(engine.createState(content.characters.get(id), content.catalog).inventory.map(({ item, qty }) => [item, qty]));
  assert.equal(carried('karzith')['potion-of-healing'], 1);
  assert.equal(carried('thalion').arrow, 36);
  assert.deepEqual([carried('halvard').javelin, carried('halvard').arrow, carried('halvard')['healers-kit']], [8, 20, 1]);
});

test('Halvard rolls Initiative with Advantage, and starts with Heroic Inspiration', () => {
  const state = fight(['halvard C3', 'karzith C4'], ['bandit H3']);
  const [halvard, karzith] = ['halvard', 'karzith'].map((id) => state.opening.find((e) => e.type === 'initiative' && e.who === id));
  assert.deepEqual([halvard.dice.length, halvard.mode, karzith.dice.length], [2, 'advantage', 1]);
  assert.deepEqual(['halvard', 'karzith'].map((id) => state.characters[id].state.heroic_inspiration), [true, false]);
});

// --- "Done when" ----------------------------------------------------------------------------------

test('Hold Person from Karzith (DC 14) paralyzes the Veteran 65 percent of the time', () => {
  const state = scene(['karzith C3'], ['warrior-veteran H3'], 'karzith');
  const held = faces(20).filter((d20) => {
    const done = take(withDice(state, [20, d20]), 'spell:hold-person:warrior-veteran');
    assert.equal(only(done.events, 'save')[0].dc, 14);
    return conditions(done.state, 'warrior-veteran').includes('paralyzed');
  });
  assert.equal(held.length / 20, 0.65);
});

test('Hold Person only takes Humanoids', () => {
  const state = scene(['karzith C3'], ['zombie H3', 'bandit H5'], 'karzith');
  assert.deepEqual(ids(state).filter((id) => id.startsWith('spell:') && id.includes('hold-person')), ['spell:hold-person:bandit']);
});

test("Halvard's Graze deals 3 on a miss", () => {
  const { events } = strike(withDice(scene(['halvard C3'], ['warrior-veteran D3'], 'halvard'), [20, 2]), 'Greatsword', 'warrior-veteran');
  assert.equal(only(events, 'attack')[0].hit, false);
  assert.deepEqual(only(events, 'hp').map(({ from, to, graze }) => [from - to, graze]), [[3, true]]);
  const told = tellEach([{ type: 'fight', creatures: [{ id: 'halvard', name: 'Halvard' }, { id: 'warrior-veteran', name: 'Warrior Veteran', hp: 65, max: 65 }] }, ...events]);
  assert.ok(told.some((words) => /^\(Graze deals 3 damage; Warrior Veteran \d+\/65\)$/.test(words)), told.join('\n'));
});

/** The engine's own result for an attack, with dice given one by one. */
function rolled(state, name, target, dice) {
  const left = [...dice];
  const rng = { int: () => left.shift() };
  return engine.applyEncounterAction(state.encounter, { type: 'attack', id: 'halvard', attack: name, target }, { ...context(state), rng }).result;
}

test('his greatsword with Savage Attacker averages 11.37 on a normal hit', () => {
  const state = scene(['halvard C3'], ['ogre D3'], 'halvard');
  // Every pair of 2d6 totals, with how many of the 1,296 rolls give it.
  const pairs = (sum) => [[Math.max(1, sum - 6), sum - Math.max(1, sum - 6)], 6 - Math.abs(7 - sum)];
  let total = 0;
  for (let one = 2; one <= 12; one++) {
    for (let two = 2; two <= 12; two++) {
      const [[a, b], many] = pairs(one);
      const [[c, d], times] = pairs(two);
      total += rolled(state, 'Greatsword', 'ogre', [12, a, b, c, d]).damage.total * many * times;
    }
  }
  assert.equal((total / 1296).toFixed(2), '11.37');
});

test('Savage Attacker is once per turn, and its log shows every die', () => {
  const state = scene(['halvard C3'], ['ogre D3'], 'halvard');
  const first = strike(withDice(state, [20, 12]), 'Greatsword', 'ogre');
  assert.equal(only(first.events, 'damage')[0].unused.length, 2);
  assert.deepEqual(only(first.events, 'unexplained-dice'), []);
  const surged = take(first.state, 'feature:fighter:action-surge').state;
  const second = strike(withDice(surged, [20, 12]), 'Greatsword', 'ogre');
  assert.equal(only(second.events, 'damage')[0].unused, undefined);
});

test('Guided Strike turns a miss by 10 or less into a hit, but not into a Critical Hit', () => {
  // The Veteran has AC 17 and Karzith +5, so 2 to 11 misses by 10 to 1.
  const state = scene(['karzith C3'], ['warrior-veteran D3'], 'karzith', (_, get) => { get('warrior-veteran').used.reaction = true; });
  for (const d20 of [2, 10, 11]) {
    const asked = strike(withDice(state, [20, d20]), 'Longsword', 'warrior-veteran');
    assert.equal(asked.events[0].kind, 'roll_reaction');
    assert.deepEqual([legalOptions(asked.state)[0].about.total, legalOptions(asked.state)[0].about.amount], [d20 + 5, 10]);
    const { state: after, events } = applyOption(asked.state, legalOptions(asked.state)[0]);
    const [roll] = only(events, 'attack');
    assert.deepEqual([roll.hit, roll.critical, roll.total], [true, undefined, d20 + 15]);
    assert.equal(at(after, 'karzith').used.reaction, false, 'his own roll takes no Reaction');
    assert.equal(after.characters.karzith.state.uses_spent['cleric:channel-divinity'], 1);
  }
  // A natural 1 misses whatever is added.
  const one = strike(withDice(state, [20, 1]), 'Longsword', 'warrior-veteran');
  const after = one.state.encounter.pending ? applyOption(one.state, legalOptions(one.state)[0]) : one;
  assert.equal(only(after.events, 'attack')[0].hit, false);
});

test('a miss by 11 stays a miss, and Guided Strike for someone else takes the Reaction', () => {
  const state = scene(['halvard C3', 'karzith C5'], ['animated-armor D3'], 'halvard');
  // Animated Armor has AC 18, so Halvard's 2 misses by 11.
  const far = strike(withDice(state, [20, 2]), 'Greatsword', 'animated-armor');
  const missed = far.state.encounter.pending ? applyOption(far.state, legalOptions(far.state)[0]) : far;
  assert.equal(only(missed.events, 'attack')[0].hit, false);
  const near = strike(withDice(state, [20, 3]), 'Greatsword', 'animated-armor');
  assert.equal(legalOptions(near.state)[0].who, 'karzith');
  const done = applyOption(near.state, legalOptions(near.state)[0]);
  assert.equal(only(done.events, 'attack')[0].hit, true);
  assert.equal(at(done.state, 'karzith').used.reaction, true);
  // More than 30 feet away he can't.
  const away = strike(withDice(scene(['halvard C3', 'karzith K3'], ['animated-armor D3'], 'halvard'), [20, 3]), 'Greatsword', 'animated-armor');
  assert.equal(away.state.encounter.pending, null);
});

test("Hunter's Mark moves only after its target drops", () => {
  const start = scene(['thalion C3'], ['bandit H3', 'bandit H5'], 'thalion');
  const marked = take(start, 'feature:ranger:hunters-mark:bandit-1').state;
  assert.deepEqual(marked.characters.thalion.state.spell_slots_spent.filter(Boolean), [], 'no slot is spent');
  assert.equal(marked.characters.thalion.state.concentration, "Hunter's Mark");
  const move = { action: { type: 'move_mark', id: 'thalion', target: 'bandit-2' } };
  assert.match(whyNot(later(marked, 'thalion'), move).join(), /drop/i);
  assert.ok(!ids(later(marked, 'thalion')).some((id) => id.includes('move_mark')));
  const hit = strike(withDice(later(marked, 'thalion'), [20, 12]), 'Longbow', 'bandit-1');
  assert.deepEqual(only(hit.events, 'damage')[0].parts.map(({ type }) => type), ['piercing', 'force']);
  const dropped = later(marked, 'thalion', (_, get) => Object.assign(get('bandit-1'), { hp: 0, defeated: true }));
  const moved = take(dropped, "spell:move_mark:bandit-2").state;
  assert.deepEqual(moved.encounter.marks.filter(({ kind }) => kind === 'quarry').map(({ on }) => on), ['bandit-2']);
  assert.equal(at(moved, 'thalion').used.bonus_action, true);
});

test('Animated Armor always succeeds against Sleep, and so does an elf', () => {
  const state = scene(['bard C3'], ['animated-armor H3', 'thalion H4'], 'bard');
  for (const d20 of [1, 20]) {
    const { state: after, events } = take(withDice(state, [20, d20]), 'spell:sleep');
    assert.deepEqual(only(events, 'save').map(({ who, success, dice }) => [who, success, dice]), [['animated-armor', true, []], ['thalion', true, []]]);
    assert.deepEqual(conditions(after, 'animated-armor'), []);
  }
});

test('Sacred Flame ignores Half and Three-Quarters Cover', () => {
  const start = scene(['karzith C3', 'halvard F3'], ['bandit H3'], 'karzith');
  const sacred = take(withDice(start, [20, 10]), 'spell:sacred-flame:bandit');
  const [save] = only(sacred.events, 'save');
  // The Bandit's own +1 and nothing else, though Halvard stands in the way.
  assert.deepEqual(save.mods.map(({ value }) => value), [1]);
  // His body does give Half Cover from what doesn't ignore it.
  const { events } = strike(scene(['thalion C3', 'halvard F3'], ['bandit H3'], 'thalion'), 'Longbow', 'bandit');
  assert.equal(only(events, 'attack')[0].cover.degree, 'half');
  // The same for someone behind the wagon, which gives Three-Quarters Cover from an arrow.
  const behind = (id) => scene([`${id} C4`], ['bandit H4'], id, undefined, { map: 'forest-road-12x8' });
  const shot = strike(behind('thalion'), 'Longbow', 'bandit');
  assert.equal(only(shot.events, 'attack')[0].cover.degree, 'three_quarters');
  const [again] = only(take(withDice(behind('karzith'), [20, 10]), 'spell:sacred-flame:bandit').events, 'save');
  assert.deepEqual(again.mods.map(({ value }) => value), [1]);
});

// --- features and items -----------------------------------------------------------------------------

test('War Priest gives one attack with a weapon or an Unarmed Strike, for a Bonus Action', () => {
  const state = scene(['karzith C3'], ['ogre D3'], 'karzith');
  const ready = take(state, 'feature:cleric:war-priest').state;
  assert.equal(at(ready, 'karzith').used.bonus_action, true);
  for (const how of ['Longsword', 'Mace', 'Unarmed Strike', 'grapple', 'push']) option(ready, `attack:${how}:granted:ogre`);
  const after = strike(withDice(ready, [20, 15]), 'Longsword', 'ogre').state;
  const granted = take(withDice(ready, [20, 15]), 'attack:Longsword:granted:ogre').state;
  assert.deepEqual([at(after, 'karzith').used.action, at(granted, 'karzith').used.action], [true, false]);
  assert.ok(!ids(granted).some((id) => id.includes('granted')), 'only one');
  assert.ok(ids(granted).includes('attack:Longsword:ogre'), 'the Attack action is still there');
});

test('Breath Weapon replaces an attack, is a Cone or a Line, and does half on a save', () => {
  const state = scene(['karzith C3'], ['bandit D3', 'bandit E3'], 'karzith');
  const { state: after, events } = take(withDice(state, [10, 9], [20, 2], [20, 19]), 'feature:species:dragonborn#ancestry=bronze:breath-cone');
  assert.deepEqual(only(events, 'save').map(({ ability, dc, success }) => [ability, dc, success]), [['dex', 11, false], ['dex', 11, true]]);
  assert.deepEqual(only(events, 'hp').map(({ from, to }) => from - to), [9, 4]);
  assert.deepEqual([at(after, 'karzith').used.action, after.characters.karzith.state.uses_spent['species:dragonborn#ancestry=bronze:breath-weapon']], [true, 1]);
  const used = later(after, 'karzith', (copy) => { copy.characters.karzith.state.uses_spent['species:dragonborn#ancestry=bronze:breath-weapon'] = 2; });
  assert.ok(!ids(used).some((id) => id.includes('breath')), 'twice per Long Rest');
});

test('Divine Spark asks for its damage type, and Turn Undead takes the Undead near enough', () => {
  const state = scene(['karzith C3'], ['zombie E3', 'skeleton G3', 'bandit F3', 'zombie L3'], 'karzith');
  assert.deepEqual(option(state, 'feature:cleric:turn-undead').action.targets, ['zombie-1', 'skeleton']);
  const { events } = take(withDice(state, [8, 5], [20, 1]), 'feature:cleric:divine-spark:radiant:bandit');
  assert.deepEqual(only(events, 'hp').map(({ from, to }) => from - to), [9]);
});

test('Potion of Healing is a Bonus Action, for himself or someone within 5 feet, and is used up', () => {
  const state = scene(['karzith C3', 'halvard D3', 'thalion F3'], ['bandit L3'], 'karzith', down('halvard'));
  assert.ok(!ids(state).includes('feature:potion-of-healing:thalion'), 'too far');
  const { state: after, events } = take(withDice(state, [4, 3], [4, 2]), 'feature:potion-of-healing:halvard');
  assert.deepEqual([hp(after, 'halvard'), conditions(after, 'halvard')], [7, ['prone']]);
  assert.deepEqual(only(events, 'roll')[0].dice, [3, 2]);
  assert.deepEqual([at(after, 'karzith').used.action, at(after, 'karzith').used.bonus_action], [false, true]);
  assert.ok(!ids(later(after, 'karzith')).some((id) => id.includes('potion')));
});

test("a Healer's Kit makes someone at 0 Hit Points Stable, ten times", () => {
  let state = scene(['halvard C3', 'karzith D3'], ['bandit L3'], 'halvard', down('karzith'));
  for (let i = 0; i < 10; i++) {
    ({ state } = take(later(state, 'halvard', (copy) => { copy.characters.karzith.state.stable = false; }), 'feature:healers-kit:karzith'));
    assert.equal(state.characters.karzith.state.stable, true);
    assert.equal(state.characters.karzith.state.hp.current, 0);
  }
  assert.ok(!ids(later(state, 'halvard', (copy) => { down('karzith')(copy); copy.characters.karzith.state.stable = false; })).some((id) => id.includes('healers-kit')));
  assert.ok(!ids(scene(['halvard C3', 'karzith D3'], ['bandit L3'], 'halvard')).some((id) => id.includes('healers-kit')), 'only at 0');
});

test('right after a Critical Hit Halvard moves up to 15 feet, and nobody gets an Opportunity Attack', () => {
  const state = scene(['halvard E3'], ['bandit-captain F3', 'bandit E4'], 'halvard', (_, get) => { get('bandit-captain').used.reaction = true; });
  const hit = strike(withDice(state, [20, 19]), 'Greatsword', 'bandit-captain');
  assert.equal(only(hit.events, 'attack')[0].critical, true, '19 is enough');
  const places = legalOptions(hit.state);
  assert.deepEqual([places[0].kind, places[0].cost, places.at(-1).id], ['reaction', 'free', 'decline']);
  assert.equal(Math.max(...places.filter((o) => o.feet).map((o) => o.feet)), 15);
  const { state: after, events } = applyOption(hit.state, places.find(({ to }) => to === 'B3'));
  assert.deepEqual([at(after, 'halvard').position, at(after, 'halvard').moved, after.asking.length], [{ x: 1, y: 2 }, 0, 0]);
  assert.deepEqual(only(events, 'reaction').map(({ who }) => who), ['halvard']);
  // His own movement is untouched, and an ordinary hit gives nothing.
  assert.equal(Math.max(...legalOptions(after).filter((o) => o.feet).map((o) => o.feet)), 30);
  assert.deepEqual(strike(withDice(state, [20, 12]), 'Greatsword', 'bandit-captain').state.asking, []);
  assert.deepEqual(applyOption(hit.state, places.at(-1)).state.asking, []);
});

test('Heroic Inspiration rolls a failed attack again, once, and the log shows both dice', () => {
  const start = onTurnOf(fight(['halvard C3'], ['ogre D3']), 'halvard');
  const asked = strike(withDice(start, [20, 2], [20, 14]), 'Greatsword', 'ogre');
  const [yes, no] = legalOptions(asked.state);
  assert.deepEqual([asked.events[0].kind, yes.about.total, yes.about.amount], ['heroic_inspiration', 7, undefined]);
  const again = applyOption(asked.state, yes);
  const [roll] = only(again.events, 'attack');
  assert.deepEqual([roll.dice, roll.heroic, roll.d20, roll.hit], [[2, 14], { from: 2, again: 14 }, 14, true]);
  assert.equal(again.state.characters.halvard.state.heroic_inspiration, false);
  assert.match(readableLog([...start.opening, ...asked.events, ...again.events]), /Heroic Inspiration rolls the 2 again, 14/);
  assert.equal(only(applyOption(asked.state, no).events, 'attack')[0].hit, false);
});

test('a Versatile weapon can be held in two hands, but not beside a Shield', () => {
  const spear = scene(['halvard C3'], ['ogre D3'], 'halvard');
  assert.equal(only(take(withDice(spear, [20, 15]), 'attack:Spear:two_handed:ogre').events, 'damage')[0].parts[0].formula, '1d8');
  const shield = scene(['karzith C3'], ['ogre D3'], 'karzith');
  assert.ok(!ids(shield).some((id) => id.includes('two_handed')));
  assert.match(whyNot(shield, { action: { type: 'attack', id: 'karzith', attack: 'Longsword', target: 'ogre', two_handed: true } }).join(), /Shield/);
});

test("Magic Initiate casts Protection from Evil and Good once without a slot", () => {
  const free = 'feature:feat:magic-initiate@background:acolyte:spell:karzith';
  const { state } = take(scene(['karzith C3'], ['zombie D3', 'bandit C4'], 'karzith'), free);
  assert.deepEqual([state.characters.karzith.state.concentration, state.characters.karzith.state.spell_slots_spent.filter(Boolean)], ['Protection from Evil and Good', []]);
  assert.ok(!ids(later(state, 'karzith')).includes(free));
  const mode = (who, name) => only(strike(later(state, who), name, 'karzith').events, 'attack')[0].mode;
  assert.deepEqual([mode('zombie', 'Slam'), mode('bandit', 'Scimitar')], ['disadvantage', undefined]);
});

test('Longstrider adds 10 feet', () => {
  const start = scene(['thalion C3'], ['bandit L3'], 'thalion');
  const { state } = take(start, 'feature:species:elf#lineage=wood-elf@3:longstrider:thalion');
  assert.equal(Math.max(...legalOptions(state).filter((o) => o.feet).map((o) => o.feet)), 45);
});

// --- spells -----------------------------------------------------------------------------------------

test('Bless and Bane change attack rolls and saves by a d4', () => {
  const blessed = take(scene(['karzith C3', 'halvard C4'], ['ogre D4'], 'karzith'), 'spell:bless:halvard', { targets: ['karzith', 'halvard'] }).state;
  const [roll] = only(strike(withDice(later(blessed, 'halvard'), [20, 9], [4, 3]), 'Greatsword', 'ogre').events, 'attack');
  assert.equal(roll.total, 9 + 5 + 3);
  const start = scene(['bard C3'], ['ogre D3', 'bandit H3', 'bandit H4', 'bandit H5'], 'bard');
  assert.equal(option(start, 'spell:bane:ogre').choose.count, 3);
  const baned = take(withDice(start, [20, 1]), 'spell:bane:ogre');
  assert.equal(only(baned.events, 'save')[0].ability, 'cha');
  const [hit] = only(strike(withDice(later(baned.state, 'ogre', (_, get) => { get('bard').used.reaction = true; }), [20, 15], [4, 4]), 'Greatclub', 'bard').events, 'attack');
  assert.equal(hit.total, 15 + 6 - 4);
});

test('Bless counts for a Death Saving Throw', () => {
  const start = scene(['karzith C3', 'halvard C4'], ['bandit L3'], 'karzith', down('halvard'));
  const blessed = take(start, 'spell:bless:karzith', { targets: ['karzith', 'halvard'] }).state;
  for (const [d20, successes, failures] of [[8, 1, 0], [5, 0, 1], [1, 0, 2]]) {
    let state = withDice(blessed, [4, 3], [20, d20]);
    const events = [];
    while (!events.some(({ type }) => type === 'death-save')) {
      const done = endTurn(state);
      ({ state } = done);
      events.push(...done.events);
    }
    assert.deepEqual(state.characters.halvard.state.death_saves, { successes, failures });
    const [save] = only(events, 'death-save');
    assert.deepEqual([save.total, save.success], [d20 + 3, successes === 1]);
  }
});

test('Shield of Faith gives +2 AC as a Bonus Action, and Magic Weapon +1 to one weapon', () => {
  const start = scene(['karzith C3', 'halvard C4'], ['ogre D4'], 'karzith');
  const shielded = take(start, 'spell:shield-of-faith:halvard').state;
  assert.deepEqual([viewOf(shielded, 'halvard').armor_class, at(shielded, 'karzith').used.action], [19, false]);
  const magic = take(start, 'spell:magic-weapon:Greatsword:halvard').state;
  assert.equal(magic.characters.karzith.state.concentration, null);
  const bonus = (name) => {
    const line = viewOf(magic, 'halvard').attacks.find((x) => x.name === name);
    return [line.attack_bonus, line.damage_parts[0].bonus];
  };
  assert.deepEqual([bonus('Greatsword'), bonus('Flail')], [[6, 4], [5, 3]]);
});

test('Command: each word is followed on the target\'s next turn, which then ends', () => {
  const start = scene(['karzith C3'], ['bandit H3'], 'karzith');
  const obey = (word) => {
    const told = take(withDice(start, [20, 1]), `spell:command:${word}:bandit`).state;
    const first = told.encounter.order[0];
    // Whoever is first, the Bandit's turn is played by the word alone.
    const at = first === 'karzith' ? told : onTurnOf(told, 'karzith');
    const done = calmly(at, option(at, 'end-turn'));
    let { state } = done;
    if (at.encounter.order[1] === undefined) throw new Error('two creatures');
    return { state, events: done.events };
  };
  const place = (state) => at(state, 'bandit').position;
  assert.deepEqual(place(obey('halt').state), { x: 7, y: 2 });
  assert.ok(conditions(obey('grovel').state, 'bandit').includes('prone'));
  assert.deepEqual(place(obey('approach').state), { x: 3, y: 2 });
  const fled = obey('flee');
  assert.equal(only(fled.events, 'move')[0].feet, 60, 'it Dashes');
  assert.ok(place(fled.state).x >= 18);
  for (const word of ['halt', 'grovel', 'approach', 'flee', 'drop']) {
    const { state } = obey(word);
    assert.equal(state.encounter.order[state.encounter.turn], 'karzith', word);
    assert.deepEqual(state.encounter.marks, [], word);
  }
});

test('Command: what is dropped can\'t make an Opportunity Attack until the next turn', () => {
  const start = scene(['karzith D3'], ['bandit E3'], 'karzith');
  const told = take(withDice(start, [20, 1]), 'spell:command:drop:bandit').state;
  const { state } = calmly(told, option(told, 'end-turn'));
  assert.deepEqual(state.dropped, ['bandit']);
  const away = legalOptions(state).find(({ to }) => to === 'B3');
  const asked = applyOption(state, away).state;
  assert.deepEqual(ids(asked), ['opportunity:Unarmed Strike', 'opportunity:grapple', 'opportunity:prone', 'opportunity:push', 'decline']);
  const armed = changed(state, (copy) => { copy.dropped = []; });
  assert.ok(ids(applyOption(armed, away).state).includes('opportunity:Scimitar'));
  const kinder = changed(told, (copy) => { copy.settings['command.drop'] = 'at_once'; });
  assert.ok(!calmly(kinder, option(kinder, 'end-turn')).state.dropped?.length);
  // It can pick its weapon up on its next turn, and then has it for Opportunity Attacks.
  const next = calmly(state, option(state, 'end-turn')).state;
  assert.deepEqual(next.dropped, []);
  assert.ok(ids(next).includes('attack:Scimitar:karzith'));
  const again = applyOption(onTurnOf(next, 'karzith'), away).state;
  assert.ok(ids(again).includes('opportunity:Scimitar'));
});

/** The start of the turn of someone whose hands are empty. */
const emptyHanded = (start, who, change = () => {}) => {
  const before = changed(onTurnOf(start, 'karzith'), (copy, get) => {
    copy.dropped = [who];
    copy.encounter.order = ['karzith', who];
    copy.encounter.turn = 0;
    change(copy, get);
  });
  return calmly(before, option(before, 'end-turn')).state;
};

test('after a Drop, a monster gets one weapon back on its turn, and a character one more with each attack', () => {
  const captain = emptyHanded(scene(['karzith D3'], ['bandit-captain E3'], 'karzith'), 'bandit-captain');
  const [first, second] = [...new Set(legalOptions(captain).filter((o) => o.action.type === 'attack').map((o) => o.action.attack))];
  assert.ok(first && second, 'it can pick up either weapon');
  const armed = strike(withDice(captain, [20, 2]), first, 'karzith').state;
  const left = [...new Set(legalOptions(armed).filter((o) => o.action.type === 'attack').map((o) => o.action.attack))];
  assert.deepEqual(left, [first], 'its Multiattack goes on with the one it has');
  assert.match(whyNot(armed, { action: { type: 'attack', id: 'bandit-captain', attack: second, target: 'karzith' } }).join(), /dropped/);
  assert.ok(observe(armed, 'right').can.every(({ action }) => action.type !== 'attack' || [first, 'Unarmed Strike'].includes(action.attack)), 'and it can always hit unarmed');

  const halvard = emptyHanded(scene(['karzith D3', 'halvard E4'], ['bandit E3'], 'karzith'), 'halvard');
  assert.deepEqual(halvard.hands.halvard, { held: [], left: 1, fired: [] });
  const asked = strike(withDice(halvard, [20, 2]), 'Greatsword', 'bandit').state;
  const swung = take(asked, 'decline').state; // Karzith keeps Guided Strike
  // The Attack action equipped the Greatsword, so the free interaction is still there.
  assert.deepEqual(swung.hands.halvard, { held: ['Greatsword'], left: 1, fired: [] });
});

test('someone who can\'t act, or is told to halt, picks nothing up', () => {
  const start = scene(['karzith D3'], ['bandit E3'], 'karzith');
  const held = emptyHanded(start, 'bandit', (_, get) => { get('bandit').conditions = ['paralyzed']; });
  assert.deepEqual([held.dropped, held.regained], [['bandit'], undefined]);
  const told = take(withDice(start, [20, 1]), 'spell:command:halt:bandit').state;
  const halted = changed(told, (copy) => { copy.dropped = ['bandit']; });
  assert.deepEqual(calmly(halted, option(halted, 'end-turn')).state.dropped, ['bandit']);
});

test('a creature that saves, or can\'t act, doesn\'t follow a Command', () => {
  const start = scene(['karzith C3'], ['bandit H3'], 'karzith');
  assert.deepEqual(take(withDice(start, [20, 20]), 'spell:command:halt:bandit').state.encounter.marks, []);
});

test('Ensnaring Strike hurts at the start of each turn until someone breaks it', () => {
  const start = scene(['thalion C3'], ['ogre H3', 'bandit H5'], 'thalion');
  const hit = strike(withDice(start, [20, 15], [8, 1]), 'Longbow', 'ogre').state;
  const cast = take(withDice(hit, [20, 8], [20, 2]), 'spell:ensnaring-strike');
  assert.equal(only(cast.events, 'save')[0].mode, 'advantage', 'a Large creature');
  assert.ok(conditions(cast.state, 'ogre').includes('restrained'));
  let { state } = cast;
  const hurt = [];
  for (let i = 0; i < 6; i++) {
    const done = endTurn(state);
    ({ state } = done);
    hurt.push(...only(done.events, 'hp').filter(({ who, cause }) => who === 'ogre' && cause === 'Ensnaring Strike'));
  }
  assert.equal(hurt.length, 2);
  const bandit = later(cast.state, 'bandit');
  const free = legalOptions(bandit).find((o) => o.action.type === 'escape');
  assert.equal(free.target, 'ogre');
  const { state: freed } = applyOption(withDice(bandit, [20, 20]), free);
  assert.deepEqual([conditions(freed, 'ogre'), freed.characters.thalion.state.concentration], [[], null]);
  const saved = take(withDice(hit, [20, 19], [20, 2]), 'spell:ensnaring-strike').state;
  assert.equal(saved.characters.thalion.state.concentration, null, 'a save ends the spell');
});

test('Entangle covers 20 feet with Difficult Terrain, and a Restrained creature can break free', () => {
  const start = scene(['druid C3'], ['bandit H3', 'bandit I3', 'bandit N3'], 'druid');
  const { state, events } = take(withDice(start, [20, 1], [20, 20]), 'spell:entangle');
  assert.deepEqual(only(events, 'save').map(({ who, ability }) => [who, ability]), [['bandit-1', 'str'], ['bandit-2', 'str']]);
  assert.deepEqual([conditions(state, 'bandit-1'), conditions(state, 'bandit-2')], [['restrained'], []]);
  const freeToGo = later(state, 'bandit-2');
  const step = legalOptions(freeToGo).filter((o) => o.kind === 'move' && o.action.path?.length === 1);
  assert.ok(step.some(({ feet }) => feet === 10), 'a step costs double');
  const held = later(state, 'bandit-1');
  const { state: freed } = applyOption(withDice(held, [20, 20]), legalOptions(held).find((o) => o.action.type === 'escape'));
  assert.deepEqual(conditions(freed, 'bandit-1'), []);
  assert.equal(freed.characters.druid.state.concentration, 'Entangle', 'the plants stay');
});

test('Fog Cloud is a Heavily Obscured Sphere of 20 feet that nobody sees into', () => {
  const start = scene(['druid C3', 'thalion C4'], ['bandit L3'], 'druid');
  const { state } = take(start, 'spell:fog-cloud');
  assert.equal(state.map.clouds.length, 1);
  assert.equal(state.map.clouds[0].level, 'heavy');
  assert.equal(observe(start, 'left').creatures.find(({ id }) => id === 'bandit').seen, true);
  assert.equal(observe(state, 'left').creatures.find(({ id }) => id === 'bandit').seen, false);
});

test('Goodberry makes ten berries, and eating one is a Bonus Action for 1 Hit Point', () => {
  const start = scene(['thalion C3'], ['bandit L3'], 'thalion', (copy) => { copy.characters.thalion.state.hp.current = 5; });
  const made = take(start, 'spell:goodberry').state;
  const berries = (state) => state.characters.thalion.state.inventory.find(({ item }) => item === 'goodberry').qty;
  assert.equal(berries(made), 10);
  const eaten = take(made, 'feature:goodberry:thalion').state;
  assert.deepEqual([berries(eaten), hp(eaten, 'thalion'), at(eaten, 'thalion').used.bonus_action], [9, 6, true]);
});

test('Hideous Laughter: no standing up, and a new save each turn and, with Advantage, when hurt', () => {
  const start = scene(['bard C3', 'halvard G3'], ['ogre H3'], 'bard');
  const { state } = take(withDice(start, [20, 1]), 'spell:hideous-laughter:ogre');
  assert.deepEqual(conditions(state, 'ogre').sort(), ['incapacitated', 'prone']);
  assert.ok(!ids(later(state, 'ogre')).includes('move:stand'), "it can't stand up");
  const hit = strike(withDice(later(state, 'halvard'), [20, 15], [20, 10], [6, 1], [6, 1], [6, 1], [6, 1], [20, 1], [20, 1]), 'Greatsword', 'ogre');
  const [again] = only(hit.events, 'save');
  assert.deepEqual([again.who, again.ability, again.mode], ['ogre', 'wis', 'advantage']);
  assert.ok(conditions(hit.state, 'ogre').includes('incapacitated'));
  const over = endTurn(withDice(later(state, 'ogre'), [20, 20]));
  assert.equal(only(over.events, 'save').length, 1, 'one save for the whole spell');
  assert.ok(!conditions(over.state, 'ogre').includes('incapacitated'));
  assert.equal(over.state.characters.bard.state.concentration, null);
});

test('Lesser Restoration ends one condition of four', () => {
  const start = scene(['karzith C3', 'halvard D3'], ['bandit L3'], 'karzith', (copy) => { copy.characters.halvard.state.conditions = ['poisoned', 'blinded', 'prone']; });
  assert.deepEqual(ids(start).filter((id) => id.includes('restoration')), ['spell:lesser-restoration:blinded:halvard', 'spell:lesser-restoration:poisoned:halvard']);
  assert.deepEqual(conditions(take(start, 'spell:lesser-restoration:poisoned:halvard').state, 'halvard').sort(), ['blinded', 'prone']);
});

test('Sleep: Incapacitated, then Unconscious on a second failure, until hurt or shaken awake', () => {
  const start = scene(['bard C3', 'halvard G3'], ['ogre H3', 'bandit L3'], 'bard');
  const first = take(withDice(start, [20, 1]), 'spell:sleep').state;
  assert.deepEqual(conditions(first, 'ogre'), ['incapacitated']);
  assert.deepEqual(conditions(first, 'halvard'), [], 'the caster chooses who it touches');
  const asleep = endTurn(withDice(later(first, 'ogre'), [20, 1])).state;
  assert.deepEqual(conditions(asleep, 'ogre').sort(), ['incapacitated', 'prone', 'unconscious']);
  const awake = endTurn(withDice(later(first, 'ogre'), [20, 20])).state;
  assert.deepEqual(conditions(awake, 'ogre'), []);
  const near = later(asleep, 'bandit', (_, get) => { get('bandit').position = { x: 7, y: 1 }; });
  const shaken = take(near, 'feature:wake:ogre').state;
  assert.deepEqual(conditions(shaken, 'ogre'), ['prone']);
  const hurt = strike(withDice(later(asleep, 'halvard'), [20, 15], [20, 15]), 'Greatsword', 'ogre');
  assert.equal(only(hurt.events, 'attack')[0].critical, true, 'within 5 feet of someone Unconscious');
  assert.deepEqual(conditions(hurt.state, 'ogre'), ['prone']);
});

test('Spare the Dying makes someone at 0 Hit Points Stable from 15 feet away', () => {
  const start = scene(['karzith C3', 'halvard F3', 'thalion H3'], ['bandit L3'], 'karzith', (copy) => { down('halvard')(copy); down('thalion')(copy); });
  assert.deepEqual(ids(start).filter((id) => id.includes('spare')), ['spell:spare-the-dying:halvard']);
  const { state } = take(start, 'spell:spare-the-dying:halvard');
  assert.deepEqual([state.characters.halvard.state.stable, hp(state, 'halvard')], [true, 0]);
});

test('Spiritual Weapon attacks when cast, and again after moving up to 20 feet', () => {
  const start = scene(['karzith C3'], ['ogre H3', 'bandit L3', 'bandit T3'], 'karzith');
  const { state, events } = take(withDice(start, [20, 15], [8, 5]), 'spell:spiritual-weapon:ogre');
  assert.deepEqual(only(events, 'damage').map(({ total, parts }) => [total, parts[0].type]), [[9, 'force']]);
  assert.equal(at(state, 'karzith').used.action, false);
  const next = later(state, 'karzith');
  const strikes = legalOptions(next).filter((o) => o.action.type === 'strike');
  assert.deepEqual(strikes.map(({ target }) => target), ['ogre', 'bandit-1'], 'the last is too far');
  assert.ok(!ids(later(state, 'karzith', (_, get) => { get('karzith').used.bonus_action = true; })).some((id) => id.startsWith('spell:strike')));
  const again = applyOption(withDice(next, [20, 15], [8, 5]), strikes[1]);
  assert.deepEqual([hp(again.state, 'bandit-1'), again.state.characters.karzith.state.spell_slots_spent], [2, state.characters.karzith.state.spell_slots_spent]);
});

test('Thorn Whip pulls a Large or smaller creature 10 feet', () => {
  const start = scene(['druid C3'], ['bandit H3'], 'druid');
  const { state, events } = take(withDice(start, [20, 15], [6, 2]), 'spell:thorn-whip:bandit');
  assert.deepEqual(only(events, 'damage')[0].parts.map(({ type, total }) => [type, total]), [['piercing', 2]]);
  assert.deepEqual(at(state, 'bandit').position, { x: 5, y: 2 });
  const giant = take(withDice(scene(['druid C3'], ['hill-giant H3'], 'druid'), [20, 19], [6, 2]), 'spell:thorn-whip:hill-giant');
  assert.deepEqual(at(giant.state, 'hill-giant').position, { x: 7, y: 2 });
});

test('Vicious Mockery gives Disadvantage on the next attack roll only', () => {
  const start = scene(['bard C3'], ['warrior-veteran D3'], 'bard');
  const { state } = take(withDice(start, [20, 1]), 'spell:vicious-mockery:warrior-veteran');
  const first = strike(later(state, 'warrior-veteran', (_, get) => { get('bard').used.reaction = true; }), 'Greatsword', 'bard');
  assert.equal(only(first.events, 'attack')[0].mode, 'disadvantage');
  const second = first.state.encounter.pending ? applyOption(first.state, legalOptions(first.state).at(-1)).state : first.state;
  assert.equal(only(strike(second, 'Greatsword', 'bard').events, 'attack')[0].mode, undefined);
});

test('options that only this simulator adds say what they do, for the tactics', () => {
  const start = scene(['karzith C3', 'halvard D3'], ['ogre H3'], 'karzith', down('halvard'));
  assert.equal(option(start, 'feature:potion-of-healing:halvard').does.heal, 7);
  const cast = later(take(start, 'spell:spiritual-weapon:ogre').state, 'karzith');
  const { roll, bonus, damage } = legalOptions(cast).find((o) => o.action.type === 'strike').does;
  assert.deepEqual([roll, bonus, damage], ['attack', 6, { dice: 4.5, flat: 4, types: ['force'] }]);
});

test('the spells with no combat effect are listed once and marked', () => {
  const marked = (who, state) => legalOptions(state).filter((o) => o.noEffect).map((o) => o.action.spell).sort();
  assert.deepEqual(marked('karzith', scene(['karzith C3'], ['bandit H3'], 'karzith')), ['guidance', 'light', 'thaumaturgy']);
  assert.deepEqual(marked('thalion', scene(['thalion C3'], ['bandit H3'], 'thalion')), ['druidcraft', 'speak-with-animals']);
  for (const id of ['mage-hand', 'detect-magic']) assert.equal(content.catalog.spells[id].mechanics.no_combat_effect, true);
});

test('the same seed gives the same fight with the party in it', () => {
  const run = () => {
    let state = fight(['karzith C3', 'thalion C5', 'halvard D4'], ['tough H3', 'bandit H4', 'zombie H5'], { seed: 11 });
    const events = [...state.opening];
    for (let i = 0; i < 120 && !state.over; i++) {
      const options = legalOptions(state);
      // A different pick each time, so that the features, spells and items all get their turn.
      const done = applyOption(state, options[(i * 7) % options.length]);
      events.push(...done.events);
      state = done.state;
    }
    return events;
  };
  const events = run();
  assert.deepEqual(run(), events);
  assert.deepEqual(only(events, 'unexplained-dice'), []);
  assert.ok(readableLog(events).length > 500);
});
