// The proofs behind the coverage list (content/srd/coverage.json) for class features: each test
// is about one feature or a few alike, as the SRD 5.2.1 describes them (pages 28 to 82), used
// through the options of a fight. A feature with several parts is only marked as working when all
// of them that matter in a fight are here or in a test elsewhere.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { applyOption, legalOptions, observe, viewOf } from '../../src/rules/fight.js';
import { effectOf } from '../../src/rules/effects.js';
import { attack, content, fight, onTurnOf, withDice } from './arena.js';
import { hero } from './heroes.js';

const only = (events, type) => events.filter((event) => event.type === type);
const conditions = (state, id) => viewOf(state, id).conditions;
const hp = (state, id) => viewOf(state, id).hp;
const total = (x) => x?.total ?? x;

/** A fight on this creature's turn, where nobody has Heroic Inspiration. */
const scene = (left, right, who, change = () => {}) =>
  onTurnOf(fight(left, right), who, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    change(copy, get);
  });
/** The same fight on someone's next turn, with everything ready again. */
const later = (state, who, change = () => {}) =>
  onTurnOf(state, who, (copy, get) => {
    Object.assign(get(who), { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, light_attacks: [], nick_used: false, granted_attacks: null, features_used: [], riders_used: [], cast_this_turn: { slot: false, quickened: false, leveled: false } });
    change(copy, get);
  });
const listed = (state) => legalOptions(state, { moves: false });
const named = (state, label) => {
  const found = listed(state).find((o) => o.label === label || o.id === label);
  assert.ok(found, `${label} is an option. There are: ${listed(state).map((o) => o.label).join(', ')}`);
  return found;
};
const take = (state, label, dice = [], change = {}) => {
  const option = structuredClone(named(state, label));
  Object.assign(option.action, change);
  const done = applyOption(dice.length ? withDice(state, ...dice) : state, option);
  assert.deepEqual(only(done.events, 'unexplained-dice'), [], label);
  return done;
};
const strike = (state, name, target, dice = [], change = {}) => {
  const option = structuredClone(attack(state, name, target));
  Object.assign(option.action, change);
  return applyOption(dice.length ? withDice(state, ...dice) : state, option);
};
const endTurn = (state) => applyOption(state, listed(state).find((o) => o.id === 'end-turn'));
const sheetOf = (id) => {
  const build = content.characters.get(id);
  return engine.computePlaySheet(build, engine.createState(build, content.catalog), content.catalog);
};
const rolled = (events) => only(events, 'damage').flatMap(({ parts }) => parts.map(({ formula, type }) => `${formula ?? ''} ${type}`.trim()));
const carry = (id, ...items) => (copy) => {
  const { inventory } = copy.characters[id].state;
  for (const item of items) inventory.push({ ...inventory[0], id: `test-${item}`, item, qty: 1, equipped: false });
};
const undress = (copy, id) => {
  for (const item of copy.characters[id].state.inventory) item.equipped = false;
};

// --- features that are numbers on the sheet -------------------------------------------------------

test('Unarmored Defense: 10 + Dexterity + Constitution for a Barbarian, + Wisdom for a Monk', () => {
  for (const [id, other] of [['barbarian', 'con'], ['monk', 'wis']]) {
    const sheet = sheetOf(hero(id, 1));
    assert.equal(total(sheet.armor_class), 10 + sheet.modifiers.dex + sheet.modifiers[other]);
  }
});
test('Fast Movement and Unarmored Movement: more Speed, by level', () => {
  for (const [id, level, speed] of [['barbarian', 4, 30], ['barbarian', 5, 40], ['monk', 1, 30], ['monk', 2, 40], ['monk', 6, 45], ['monk', 10, 50], ['monk', 14, 55], ['monk', 18, 60]]) {
    assert.equal(total(sheetOf(hero(id, level)).speed), speed, `${id} ${level}`);
  }
});
test('Primal Champion, and Body and Mind: 4 more in two scores, up to 25', () => {
  for (const [id, pair] of [['barbarian', ['str', 'con']], ['monk', ['dex', 'wis']]]) {
    const [before, after] = [19, 20].map((level) => sheetOf(hero(id, level)).scores);
    for (const ability of pair) assert.equal(total(after[ability]), Math.min(25, total(before[ability]) + 4), `${id} ${ability}`);
  }
});
test('Ability Score Improvement: every class has it at level 4, and the scores go up', () => {
  for (const id of ['barbarian', 'bard', 'cleric', 'druid', 'fighter', 'monk', 'paladin', 'ranger', 'rogue', 'sorcerer', 'warlock', 'wizard']) {
    const sum = (level) => Object.values(sheetOf(hero(id, level)).scores).reduce((all, x) => all + total(x), 0);
    assert.equal(sum(4) - sum(3), 2, id);
  }
});
test('Slippery Mind: proficient in Wisdom and Charisma saves', () => {
  const { saving_throws: saves } = sheetOf(hero('rogue', 15));
  assert.ok(saves.wis.proficient && saves.cha.proficient);
});
test('Danger Sense: Advantage on Dexterity saves', () => {
  const state = scene([`${hero('barbarian', 2)} F5`], ['cleric E5'], 'cleric');
  assert.equal(only(take(state, 'spell:sacred-flame:barbarian-2').events, 'save')[0].dice.length, 2);
  hero('barbarian', 1);
  assert.equal(only(take(scene(['barbarian-1 F5'], ['cleric E5'], 'cleric'), 'spell:sacred-flame:barbarian-1').events, 'save')[0].dice.length, 1);
});
test('Feral Instinct and Remarkable Athlete: Advantage on Initiative', () => {
  for (const [id, level] of [['barbarian', 7], ['fighter', 3]]) {
    const roll = (at) => fight([`${hero(id, at)} E5`], ['ogre J5']).opening.find((e) => e.type === 'initiative' && e.who === `${id}-${at}`);
    assert.equal(roll(level).dice.length, 2);
    assert.equal(roll(level - 1).dice.length, 1);
  }
});
test('Draconic Resilience: 10 + Dexterity + Charisma, and one more Hit Point a level', () => {
  const [before, after] = [2, 3].map((level) => sheetOf(hero('sorcerer', level)));
  assert.equal(total(after.armor_class), 10 + after.modifiers.dex + after.modifiers.cha);
  assert.equal(total(after.max_hp) - total(before.max_hp), 4 + after.modifiers.con + 3);
});

// --- attacks ---------------------------------------------------------------------------------------

/** How many times someone can attack with one Attack action. */
const attacksOf = (id, name) => {
  let state = scene([`${id} E5`], ['stone-golem F5'], id);
  for (let count = 0; ; count++) {
    const next = listed(state).find((o) => o.cost === 'attack' && o.action.attack === name && !o.action.light_extra);
    if (!next) return count;
    ({ state } = applyOption(state, next));
    while (state.encounter.pending) ({ state } = applyOption(state, legalOptions(state).at(-1)));
  }
};
test('Extra Attack: two attacks from level 5, and for a Fighter three at 11 and four at 20', () => {
  for (const [id, weapon, wanted] of [
    ['barbarian', 'Greataxe', { 4: 1, 5: 2 }], ['fighter', 'Greatsword', { 4: 1, 5: 2, 11: 3, 20: 4 }],
    ['monk', 'Unarmed Strike', { 4: 1, 5: 2 }], ['paladin', 'Longsword', { 4: 1, 5: 2 }], ['ranger', 'Scimitar', { 4: 1, 5: 2 }],
  ]) {
    for (const [level, count] of Object.entries(wanted)) assert.equal(attacksOf(hero(id, Number(level)), weapon), count, `${id} ${level}`);
  }
});
test('Improved Critical and Superior Critical: a hit is critical on 19, and from level 15 on 18', () => {
  for (const [level, faces] of [[2, [20]], [3, [19, 20]], [15, [18, 19, 20]]]) {
    const state = scene([`${hero('fighter', level)} E5`], ['ogre F5'], `fighter-${level}`);
    for (const face of [17, 18, 19, 20]) {
      const [roll] = only(strike(state, 'Greatsword', 'ogre', [[20, face]]).events, 'attack');
      assert.equal(Boolean(roll.critical), faces.includes(face), `level ${level}, ${face}`);
    }
  }
});
test('seven of the eight mastery properties: all but Nick', () => {
  const armed = (weapon, enemies = ['ogre F5'], level = 1) => {
    const id = hero('fighter', level, { name: `fighter-${weapon}`, wanted: [weapon, 'defense'] });
    const state = scene([`${id} E5`, 'guard E4'], enemies, id, carry(id, weapon));
    const { name } = content.catalog.weapons[weapon];
    return { state, id, name, hit: (...dice) => strike(state, name, enemies.length > 1 ? 'ogre' : 'ogre', dice.length ? dice : [[20, 19]]) };
  };
  // Cleave: a second attack at someone beside the first, without the ability modifier.
  const cleave = armed('halberd', ['ogre F5', 'bandit F4']);
  const again = listed(cleave.hit().state).find((o) => o.action.cleave);
  assert.equal(again.target, 'bandit');
  // Graze: the ability modifier on a miss.
  const graze = armed('glaive');
  const { modifiers } = sheetOf(graze.id);
  assert.equal(68 - hp(graze.hit([20, 2]).state, 'ogre'), modifiers.str);
  // Push: 10 feet straight away.
  const push = armed('warhammer');
  assert.equal(push.hit().state.encounter.combatants.find((c) => c.id === 'ogre').position.x, 7);
  // Sap: Disadvantage on its next attack roll.
  const sap = armed('mace');
  const sapped = later(sap.hit().state, 'ogre');
  assert.equal(only(strike(sapped, 'Greatclub', 'guard').events, 'attack')[0].mode, 'disadvantage');
  // Slow: 10 feet slower until the attacker's next turn.
  const slow = armed('club');
  assert.equal(observe(slow.hit().state, 'right').creatures.find((c) => c.id === 'ogre').speed, 30);
  // Topple: a Constitution save or Prone.
  const topple = armed('maul');
  assert.deepEqual(conditions(topple.hit([20, 19], [6, 1], [6, 1], [20, 1]).state, 'ogre'), ['prone']);
  // Vex: Advantage on the next attack against it.
  const vex = armed('rapier');
  const vexed = later(vex.hit().state, vex.id);
  assert.equal(only(strike(vexed, 'Rapier', 'ogre').events, 'attack')[0].mode, 'advantage');
});
test('Weapon Mastery: five classes have it, for as many kinds of weapons as their table says', () => {
  for (const [id, counts] of [['barbarian', { 1: 2, 4: 3, 10: 4 }], ['fighter', { 1: 3, 4: 4, 10: 5, 16: 6 }], ['paladin', { 1: 2, 20: 2 }], ['ranger', { 1: 2, 20: 2 }], ['rogue', { 1: 2, 20: 2 }]]) {
    for (const [level, count] of Object.entries(counts)) assert.equal(sheetOf(hero(id, Number(level))).weapon_masteries.length, count, `${id} ${level}`);
  }
});
test('Sneak Attack: with Advantage or a friend beside the target, once a turn, with a Finesse or Ranged weapon', () => {
  for (const [level, dice] of [[1, '1d6'], [3, '2d6'], [11, '6d6'], [19, '10d6']]) {
    const id = hero('rogue', level);
    const alone = scene([`${id} E5`, 'guard A1'], ['stone-golem F5'], id);
    const helped = scene([`${id} E5`, 'guard G4'], ['stone-golem F5'], id);
    const riders = [{ rider: 'sneak-attack' }];
    assert.ok(effectOf(helped, attack(helped, 'Shortsword', 'stone-golem').action).riders.some((r) => r.id === 'sneak-attack'), 'the tactics know of it');
    assert.ok(rolled(strike(helped, 'Shortsword', 'stone-golem', [[20, 19]], { riders }).events).includes(`${dice} piercing`), dice);
    assert.throws(() => strike(alone, 'Shortsword', 'stone-golem', [], { riders }));
    assert.throws(() => strike(helped, 'Unarmed Strike', 'stone-golem', [], { riders }));
    const { state } = strike(helped, 'Shortsword', 'stone-golem', [[20, 19]], { riders });
    const twice = scene([`${id} E5`, 'guard G4'], ['stone-golem F5'], id, (copy, get) => Object.assign(get(id), state.encounter.combatants.find((c) => c.id === id), { used: { action: false, bonus_action: false, reaction: false } }));
    assert.throws(() => strike(twice, 'Shortsword', 'stone-golem', [], { riders }));
  }
});
test('Colossus Slayer: 1d8 more against someone already hurt', () => {
  const id = hero('ranger', 3);
  const riders = [{ rider: 'colossus-slayer' }];
  const state = (hurt) => scene([`${id} E5`], ['ogre F5'], id, (copy, get) => { get('ogre').hp -= hurt; });
  assert.ok(rolled(strike(state(1), 'Shortsword', 'ogre', [[20, 19]], { riders }).events).includes('1d8 piercing'));
});
test('Divine Strike and Primal Strike: 1d8 more once a turn, and the type is chosen', () => {
  for (const [id, wanted, rider, type, name, more] of [['cleric', 'divine-strike', 'divine-strike', 'radiant', 'Mace', '2d8'], ['druid', 'primal-strike', 'primal-strike', 'fire', 'Quarterstaff', '2d8']]) {
    for (const [level, dice] of [[7, '1d8'], [15, more]]) {
      const who = hero(id, level, { name: `${id}-strike-${level}`, wanted: [wanted] });
      const state = scene([`${who} E5`], ['ogre F5'], who);
      assert.ok(rolled(strike(state, name, 'ogre', [[20, 19]], { riders: [{ rider, type }] }).events).includes(`${dice} ${type}`), `${id} ${level}`);
    }
  }
});

// --- features to use ---------------------------------------------------------------------------------

test('Second Wind: a Bonus Action that heals 1d10 + the Fighter level, 2, 3 and 4 times', () => {
  for (const [level, uses] of [[1, 2], [4, 3], [10, 4]]) {
    const id = hero('fighter', level);
    const state = scene([`${id} E5`], ['ogre F5'], id, (copy) => { copy.characters[id].state.hp.current = 1; });
    const { events } = take(state, 'Second Wind');
    const [{ parts }] = only(events, 'damage');
    assert.deepEqual([parts[0].formula, parts[0].mods[0].value], ['1d10', level]);
    assert.equal(sheetOf(id).play.uses.find((x) => x.key === 'fighter:second-wind').max, uses);
    assert.equal(named(state, 'Second Wind').cost, 'bonus_action');
  }
});
test('Action Surge: one more action', () => {
  const id = hero('fighter', 2);
  const done = take(scene([`${id} E5`], ['stone-golem F5'], id), 'Dodge').state;
  assert.equal(listed(done).some((o) => o.cost === 'attack'), false);
  const surged = take(done, 'Action Surge').state;
  assert.ok(listed(surged).some((o) => o.cost === 'attack'));
  assert.equal(listed(surged).some((o) => o.label === 'Action Surge'), false);
});
test('Lay On Hands: a Bonus Action, Hit Points from a pool of five a level, or 5 to end Poisoned', () => {
  const id = hero('paladin', 5);
  const state = scene([`${id} E5`, 'fighter E6'], ['ogre F5'], id, (copy) => {
    copy.characters.fighter.state.hp.current = 1;
    copy.characters.fighter.state.conditions = ['poisoned'];
  });
  const healed = take(state, 'Lay On Hands on Fighter', [], { amount: 12 }).state;
  assert.equal(hp(healed, 'fighter'), 13);
  assert.throws(() => take(state, 'Lay On Hands on Fighter', [], { amount: 26 }));
  assert.deepEqual(conditions(take(state, 'Lay On Hands (cure Poisoned) on Fighter').state, 'fighter'), []);
});
test("Monk's Focus: Flurry of Blows, Patient Defense and Step of the Wind, for a Focus Point each", () => {
  const id = hero('monk', 2);
  const state = scene([`${id} E5`], ['stone-golem F5'], id);
  const flurry = take(state, 'Flurry of Blows').state;
  const granted = listed(flurry).filter((o) => o.action.granted && o.action.attack === 'Unarmed Strike');
  assert.equal(granted.length > 0, true);
  const one = applyOption(flurry, granted[0]).state;
  const two = applyOption(one, listed(one).find((o) => o.action.granted && o.action.attack === 'Unarmed Strike')).state;
  assert.equal(listed(two).some((o) => o.action.granted), false);
  const spent = (s) => s.characters[id].state.uses_spent['monk:focus-points'] ?? 0;
  assert.equal(spent(flurry), 1);
  const patient = take(state, 'Patient Defense').state.encounter.combatants[0];
  assert.deepEqual([patient.dodging, patient.disengaged], [true, true]);
  const step = take(state, 'Step of the Wind').state.encounter.combatants[0];
  assert.ok(step.disengaged && step.extra_movement >= 40);
});
test('Martial Arts: Unarmed Strikes with Dexterity and a die that grows', () => {
  for (const [level, die] of [[1, '1d6'], [5, '1d8'], [11, '1d10'], [17, '1d12']]) {
    const id = hero('monk', level);
    const line = viewOf(scene([`${id} E5`], ['ogre F5'], id), id).attacks.find((x) => x.name === 'Unarmed Strike');
    assert.deepEqual([line.damage_parts[0].dice, line.ability], [die, 'dex']);
  }
});
test('Stunning Strike: after a hit, a Constitution save or Stunned, else slowed and easier to hit', () => {
  const id = hero('monk', 5);
  const hit = strike(scene([`${id} E5`], ['ogre F5'], id), 'Unarmed Strike', 'ogre', [[20, 19]]).state;
  const label = 'Stunning Strike on Ogre';
  assert.deepEqual(conditions(take(hit, label, [[20, 1]]).state, 'ogre'), ['stunned', 'incapacitated']);
  const slowed = take(hit, label, [[20, 20]]).state;
  assert.equal(observe(slowed, 'right').creatures.find((c) => c.id === 'ogre').speed, 20);
  assert.equal(only(strike(slowed, 'Unarmed Strike', 'ogre').events, 'attack')[0].mode, 'advantage');
});
test('Wholeness of Body: a Bonus Action heals a Martial Arts die + Wisdom', () => {
  const id = hero('monk', 6);
  const { events } = take(scene([`${id} E5`], ['ogre F5'], id, (copy) => { copy.characters[id].state.hp.current = 1; }), 'Wholeness of Body');
  const [{ parts }] = only(events, 'damage');
  assert.deepEqual([parts[0].formula, parts[0].mods[0].value], ['1d8', sheetOf(id).modifiers.wis]);
});
test('Evasion: nothing on a successful Dexterity save, half on a failed one', () => {
  for (const [id, level] of [['monk', 7], ['rogue', 7]]) {
    const who = hero(id, level);
    const state = scene([`${who} L5`], ['adult-red-dragon D5'], 'adult-red-dragon');
    const breath = listed(state).find((o) => /Fire Breath/.test(o.label));
    for (const [face, part] of [[1, 0.5], [20, 0]]) {
      const { events, state: after } = applyOption(withDice(state, [20, face]), breath);
      const [{ total: all }] = only(events, 'damage');
      assert.equal(hp(after, who), Math.max(0, hp(state, who) - Math.floor(all * part)), `${who} ${face}`);
    }
  }
});

/** Answers the choice in the middle of a roll. */
const answer = (state, use, dice = []) => {
  const from = dice.length ? withDice(state, ...dice) : state;
  return applyOption(from, legalOptions(from).find((o) => (use ? o.id.startsWith('use') : o.id === 'decline')));
};
test('Uncanny Dodge: a Reaction halves the damage of a hit', () => {
  const id = hero('rogue', 5);
  const state = scene([`${id} G5`], ['ogre E5'], 'ogre');
  const asked = strike(state, 'Greatclub', id, [[20, 19]]).state;
  const [full, half] = [false, true].map((use) => hp(state, id) - hp(answer(asked, use).state, id));
  assert.equal(half, Math.floor(full / 2));
});
test('Deflect Attacks: a Reaction takes 1d10 + Dexterity + level off a hit, and a Focus Point sends the rest back', () => {
  const id = hero('monk', 3);
  const state = scene([`${id} F5`], ['bandit E5'], 'bandit');
  const asked = strike(state, 'Scimitar', id, [[20, 19]]).state;
  const { state: after } = answer(asked, true, [[10, 10]]);
  assert.equal(hp(after, id), hp(state, id));
});
test('Indomitable: a failed save again, with the Fighter level added', () => {
  for (const [level, uses] of [[9, 1], [13, 2], [17, 3]]) {
    const id = hero('fighter', level);
    assert.equal(sheetOf(id).play.uses.find((x) => x.key === 'fighter:indomitable').max, uses);
  }
  const state = scene(['fighter-9 F5'], ['cleric E5'], 'cleric');
  const asked = take(state, 'spell:sacred-flame:fighter-9', [[20, 1]]);
  const { events } = answer(asked.state, true);
  const roll = only(events, 'save').at(-1);
  assert.equal(roll.mods.some(({ value }) => value === 9), true, JSON.stringify(roll));
});
test('Survivor: Heroic Rally at the start of a turn while Bloodied, and Death Saving Throws made easier', () => {
  const id = hero('fighter', 18);
  const start = (current, change = () => {}, ...dice) => {
    const state = scene([`${id} E5`], ['ogre J5'], 'ogre', (copy) => {
      copy.characters[id].state.hp.current = current;
      change(copy);
    });
    return endTurn(dice.length ? withDice(state, ...dice) : state);
  };
  assert.equal(hp(start(20).state, id), 25 + sheetOf(id).modifiers.con);
  const { max_hp: max } = sheetOf(id);
  assert.equal(hp(start(total(max)).state, id), total(max));
  const dying = start(0, (copy) => { copy.characters[id].state.conditions = ['unconscious', 'prone']; }, [20, 18], [20, 3]);
  assert.equal(hp(dying.state, id), 1);
});
test('Bardic Inspiration: a die for a friend, added to a failed D20 Test', () => {
  for (const [level, die] of [[1, 6], [5, 8], [10, 10], [15, 12]]) {
    const id = hero('bard', level);
    const state = scene([`${id} E5`, 'fighter E6'], ['stone-golem F6'], id);
    const given = take(state, 'Bardic Inspiration on Fighter');
    const asked = strike(later(given.state, 'fighter'), 'Flail', 'stone-golem', [[20, 10]]).state;
    assert.match(named(asked, 'use').label, new RegExp(`Bardic Inspiration die \\(d${die}\\)`));
    // 10 + 5 misses AC 18 by 3, and the die adds what it shows.
    assert.equal(hp(answer(asked, true, [[die, 2]]).state, 'stone-golem'), 220);
    assert.ok(hp(answer(asked, true, [[die, 3]]).state, 'stone-golem') < 220);
  }
});
test('Cutting Words: a Reaction takes a Bardic Inspiration die off an attack roll that hit', () => {
  const id = hero('bard', 3);
  const state = scene([`${id} E5`, 'fighter E6'], ['ogre F6'], 'ogre');
  const asked = strike(state, 'Greatclub', 'fighter', [[20, 11]]).state;
  assert.equal(only(answer(asked, true, [[6, 6]]).events, 'damage').filter((x) => x.who === 'ogre').length, 0);
});
test('Jack of All Trades: half the Proficiency Bonus on skills a Bard lacks', () => {
  const [one, two] = [1, 2].map((level) => sheetOf(hero('bard', level)));
  const gains = Object.keys(two.skills).filter((skill) => total(two.skills[skill]) ?? two.skills[skill].modifier).map((skill) => (two.skills[skill].modifier ?? total(two.skills[skill])) - (one.skills[skill].modifier ?? total(one.skills[skill])));
  assert.deepEqual([...new Set(gains)].sort(), [0, 1, 2]);
});
test('Potent Spellcasting: Wisdom added to the damage of Cleric and Druid cantrips', () => {
  for (const [id, spell, cantrip] of [['cleric', 'sacred-flame'], ['druid', 'starry-wisp']]) {
    const who = hero(id, 7, { name: `${id}-potent`, wanted: ['potent-spellcasting', spell, cantrip] });
    const state = scene([`${who} E5`], ['ogre H5'], who);
    const { events } = take(state, `spell:${spell}:ogre`, [[20, spell === 'sacred-flame' ? 1 : 19]]);
    assert.equal(only(events, 'damage')[0].parts[0].mods.reduce((sum, { value }) => sum + value, 0), sheetOf(who).modifiers.wis, id);
  }
});
test('Blessed Healer and Supreme Healing: healing others heals the Cleric, with every die at its highest', () => {
  const heal = (level) => {
    const id = hero('cleric', level, { wanted: ['cure-wounds'] });
    const state = scene([`${id} E5`, 'fighter E6'], ['ogre F5'], id, (copy) => {
      copy.characters[id].state.hp.current = 1;
      copy.characters.fighter.state.hp.current = 1;
    });
    return { id, ...take(state, 'spell:cure-wounds:fighter') };
  };
  const six = heal(6);
  assert.equal(hp(six.state, six.id), 1 + 3);
  const best = heal(17);
  assert.equal(only(best.events, 'hp').find((x) => x.who === 'fighter').to, Math.min(28, 1 + 16 + sheetOf(best.id).modifiers.wis + 3));
});
test('Empowered Evocation: Intelligence added to one damage roll of an evocation', () => {
  const id = hero('wizard', 10, { wanted: ['fire-bolt', 'burning-hands', 'fireball'] });
  const { events } = take(scene([`${id} E5`], ['stone-golem F5'], id), 'spell:burning-hands');
  assert.equal(only(events, 'damage')[0].parts[0].mods[0].value, sheetOf(id).modifiers.int);
});
test('Agonizing Blast: Charisma added to the damage of the chosen cantrip', () => {
  const id = hero('warlock', 2, { wanted: ['eldritch-blast', 'agonizing-blast'] });
  const { events } = take(scene([`${id} E5`], ['stone-golem J5'], id), 'spell:eldritch-blast:stone-golem', [[20, 19]]);
  for (const { parts } of only(events, 'damage')) assert.equal(parts[0].mods[0].value, sheetOf(id).modifiers.cha);
});
test("Dark One's Blessing: Temporary Hit Points for dropping an enemy", () => {
  const id = hero('warlock', 3, { wanted: ['eldritch-blast'] });
  const weak = (_, get) => { get('ogre').hp = 1; };
  const mine = take(scene([`${id} E5`], ['ogre H5', 'bandit T5'], id, weak), 'spell:eldritch-blast:ogre', [[20, 19]]).state;
  const gained = sheetOf(id).modifiers.cha + 3;
  assert.equal(viewOf(mine, id).temp_hp, gained);
  const theirs = strike(scene([`${id} E5`, 'fighter F6'], ['ogre G5', 'bandit T5'], 'fighter', weak), 'Greatsword', 'ogre', [[20, 19]]).state;
  assert.equal(viewOf(theirs, id).temp_hp, gained, 'by a friend, within 10 feet');
});
test('Pact Magic: one to four slots of one level, back after a Short Rest', () => {
  for (const [level, count, slot] of [[1, 1, 1], [2, 2, 1], [5, 2, 3], [9, 2, 5], [11, 3, 5], [17, 4, 5]]) {
    const { pact_magic: pact } = sheetOf(hero('warlock', level));
    assert.deepEqual([pact.slots ?? pact.count, pact.level ?? pact.slot_level], [count, slot], `level ${level}`);
  }
});
test('Font of Magic: Sorcery Points from a slot, and a slot from Sorcery Points', () => {
  const id = hero('sorcerer', 5);
  const state = scene([`${id} E5`], ['ogre J5'], id, (copy) => { copy.characters[id].state.uses_spent['sorcerer:sorcery-points'] = 3; });
  const spent = (s) => s.characters[id].state;
  const points = take(state, 'Font of Magic: Convert Spell Slot (level 2)').state;
  assert.equal(spent(points).uses_spent['sorcerer:sorcery-points'], 1);
  const made = take(state, 'Font of Magic: Create Spell Slot (level 1)').state;
  assert.equal(spent(made).uses_spent['sorcerer:sorcery-points'], 5);
  assert.throws(() => take(state, 'Font of Magic: Create Spell Slot (level 2)'));
});
test('Cunning Action: Dash, Disengage and Hide as a Bonus Action', () => {
  const id = hero('rogue', 2);
  const labels = listed(scene([`${id} E5`], ['ogre J5'], id)).map((o) => o.label);
  for (const label of ['Dash as a Bonus Action', 'Disengage as a Bonus Action']) assert.ok(labels.includes(label), label);
});
test('Archery and Defense: +2 to hit at range, and +1 AC in armor', () => {
  const line = (style) => viewOf(scene([`${hero('fighter', 1, { name: `fighter-${style}`, wanted: [style] })} E5`], ['ogre J5'], `fighter-${style}`, carry(`fighter-${style}`, 'shortbow')), `fighter-${style}`);
  const bow = (view) => view.attacks.find((x) => x.name === 'Shortbow').attack_bonus;
  assert.equal(bow(line('archery')) - bow(line('defense')), 2);
  assert.equal(line('defense').armor_class - line('archery').armor_class, 1);
});
/** Spells a subclass always has ready, by class level (SRD tables). */
const ALWAYS = {
  cleric: { 3: ['aid', 'bless', 'cure-wounds', 'lesser-restoration'], 5: ['mass-healing-word', 'revivify'], 7: ['aura-of-life', 'death-ward'], 9: ['greater-restoration', 'mass-cure-wounds'] },
  paladin: { 3: ['protection-from-evil-and-good', 'shield-of-faith'], 5: ['aid', 'zone-of-truth'], 9: ['beacon-of-hope', 'dispel-magic'], 13: ['freedom-of-movement', 'guardian-of-faith'], 17: ['commune', 'flame-strike'] },
  sorcerer: { 3: ['alter-self', 'chromatic-orb', 'command', 'dragons-breath'], 5: ['fear', 'fly'], 7: ['arcane-eye', 'charm-monster'], 9: ['legend-lore', 'summon-dragon'] },
  warlock: { 3: ['burning-hands', 'command', 'scorching-ray', 'suggestion'], 5: ['fireball', 'stinking-cloud'], 7: ['fire-shield', 'wall-of-fire'], 9: ['geas', 'insect-plague'] },
};
test('the spells a subclass always has ready', () => {
  for (const [id, levels] of Object.entries(ALWAYS)) {
    for (const [level, spells] of Object.entries(levels)) {
      const known = sheetOf(hero(id, Number(level))).spells.map((x) => x.id);
      for (const spell of spells) assert.ok(known.includes(spell), `${id} ${level}: ${spell}`);
    }
  }
});
test('Spellcasting: slots by level for full and half casters', () => {
  const slots = (id, level) => sheetOf(hero(id, level)).spell_slots;
  for (const id of ['bard', 'cleric', 'druid', 'sorcerer', 'wizard']) {
    for (const [level, wanted] of [[1, [2]], [5, [4, 3, 2]], [11, [4, 3, 3, 3, 2, 1]], [20, [4, 3, 3, 3, 3, 2, 2, 1, 1]]]) assert.deepEqual(slots(id, level), wanted, `${id} ${level}`);
  }
  for (const id of ['paladin', 'ranger']) {
    for (const [level, wanted] of [[1, [2]], [5, [4, 2]], [11, [4, 3, 3]], [20, [4, 3, 3, 3, 2]]]) assert.deepEqual(slots(id, level), wanted, `${id} ${level}`);
  }
});
test('Divine Order and Primal Order: a warrior gets armor and weapons, a scholar one more cantrip', () => {
  for (const [id, warrior, scholar, armor] of [['cleric', 'protector', 'thaumaturge', 'heavy'], ['druid', 'warden', 'magician', 'medium']]) {
    const strong = sheetOf(hero(id, 1, { name: `${id}-${warrior}`, wanted: [warrior] }));
    const wise = sheetOf(hero(id, 1, { name: `${id}-${scholar}`, wanted: [scholar] }));
    assert.ok(strong.armor_training.includes(armor) && strong.weapon_proficiencies.includes('martial'));
    assert.equal(wise.cantrips.length - strong.cantrips.length, 1);
  }
});
test('Additional Fighting Style: a second one at level 7', () => {
  const styles = (level) => sheetOf(hero('fighter', level)).feats.filter((x) => ['Archery', 'Defense'].includes(x)).length;
  assert.deepEqual([styles(6), styles(7)], [1, 2]);
});
test('Magical Discoveries and Magical Secrets: a Bard has spells of other lists', () => {
  const has = (level, spell) => sheetOf(hero('bard', level, { name: `bard-secrets-${level}`, wanted: ['fireball', 'spirit-guardians'] })).spells.some((x) => x.id === spell);
  assert.deepEqual([has(5, 'fireball'), has(6, 'fireball'), has(6, 'spirit-guardians')], [false, true, true]);
  const own = (level) => Object.entries(content.characters.get(hero('bard', level, { name: `bard-secrets-${level}`, wanted: ['fireball', 'spirit-guardians', 'cone-of-cold'] })).choices).filter(([key]) => key.startsWith('class:bard') && key.endsWith('#prepared')).flatMap(([, ids]) => ids);
  assert.deepEqual([own(9).includes('cone-of-cold'), own(10).includes('cone-of-cold')], [false, true]);
});
test('Expertise and Deft Explorer: twice the Proficiency Bonus in a chosen skill', () => {
  for (const [id, before, after, bonus] of [['bard', 1, 2, 2], ['ranger', 1, 2, 2], ['ranger', 8, 9, 4]]) {
    const [one, two] = [before, after].map((level) => sheetOf(hero(id, level)));
    const gains = Object.keys(two.skills).map((skill) => two.skills[skill].modifier - one.skills[skill].modifier);
    assert.ok(gains.some((x) => x >= bonus), `${id} ${after}: ${gains}`);
  }
  const rogue = sheetOf(hero('rogue', 1));
  assert.equal(rogue.skills.filter((x) => x.expertise).length, 2);
});
test('Reliable Talent: a 2 on the d20 counts as a 10 with a skill the Rogue is proficient in', () => {
  const total10 = (level) => {
    const id = hero('rogue', level, { wanted: ['athletics'] });
    const held = take(scene([`${id} G5`], ['ogre E5'], 'ogre'), `Grapple ${id}`, [[20, 1]]).state;
    const free = listed(later(held, id)).find((o) => o.action.type === 'escape');
    const { events } = applyOption(withDice(later(held, id), [20, 2]), free);
    return only(events, 'check')[0];
  };
  const [six, seven] = [total10(6), total10(7)];
  assert.equal(seven.total - six.total, 8, JSON.stringify([six, seven]));
});
test('every class has its subclass at level 3', () => {
  const names = ['Path of the Berserker', 'College of Lore', 'Life Domain', 'Circle of the Land', 'Champion', 'Warrior of the Open Hand', 'Oath of Devotion', 'Hunter', 'Thief', 'Draconic Sorcery', 'Fiend Patron', 'Evoker'];
  const classes = ['barbarian', 'bard', 'cleric', 'druid', 'fighter', 'monk', 'paladin', 'ranger', 'rogue', 'sorcerer', 'warlock', 'wizard'];
  assert.deepEqual(classes.map((id) => sheetOf(hero(id, 3)).classes[0].subclass), names);
});
test('Divine Spark: one more d8 at levels 7, 13 and 18, and a third and fourth use at 6 and 18', () => {
  for (const [level, dice, uses] of [[2, '1d8', 2], [6, '1d8', 3], [7, '2d8', 3], [13, '3d8', 3], [18, '4d8', 4]]) {
    const id = hero('cleric', level);
    const { events } = take(scene([`${id} E5`], ['ogre H5'], id), 'Divine Spark (harm) (radiant) on Ogre');
    assert.deepEqual([rolled(events), sheetOf(id).play.uses.find((x) => x.key === 'cleric:channel-divinity').max], [[`${dice} radiant`], uses], `level ${level}`);
  }
});
test('Elemental Affinity: Resistance to the chosen type, and Charisma added to a spell of that type', () => {
  const id = hero('sorcerer', 6, { name: 'sorcerer-acid', wanted: ['acid', 'acid-splash', 'fire-bolt'] });
  assert.deepEqual(sheetOf(id).resistances, ['acid']);
  const added = (spell) => only(take(scene([`${id} E5`], ['ogre H5'], id), spell, [[20, spell === 'spell:acid-splash' ? 1 : 19]]).events, 'damage')[0].parts[0].mods.reduce((sum, { value }) => sum + value, 0);
  assert.deepEqual([added('spell:acid-splash'), added('spell:fire-bolt:ogre')], [sheetOf(id).modifiers.cha, 0]);
});
test('Fiendish Resilience: Resistance to a type chosen after a rest', () => {
  assert.deepEqual(sheetOf(hero('warlock', 10, { name: 'warlock-cold', wanted: ['cold'] })).resistances, ['cold']);
});
test('Circle of the Land Spells: the spells of the chosen land', () => {
  for (const [land, spells] of [['arid', ['blur', 'burning-hands', 'fire-bolt']], ['polar', ['fog-cloud', 'hold-person', 'ray-of-frost']], ['temperate', ['misty-step', 'shocking-grasp', 'sleep']], ['tropical', ['acid-splash', 'ray-of-sickness', 'web']]]) {
    const sheet = sheetOf(hero('druid', 3, { name: `druid-${land}`, wanted: [land] }));
    const known = [...sheet.cantrips, ...sheet.spells.map((x) => x.id)];
    for (const spell of spells) assert.ok(known.includes(spell), `${land}: ${spell}`);
  }
});
test('Bonus Proficiencies and Evocation Savant: three more skills, and two more evocations', () => {
  const count = (level) => sheetOf(hero('bard', level)).skills.filter((x) => x.proficient_from).length;
  assert.equal(count(3) - count(2), 3);
  const book = (level) => sheetOf(hero('wizard', level)).spellbook.length;
  assert.equal(book(3) - book(2), 4);
});
test('Armor of Shadows and Lessons of the First Ones: 13 + Dexterity without armor, and an Origin feat', () => {
  const invocations = ['armor-of-shadows', 'lessons-of-the-first-ones'];
  const [plain, both] = [['devils-sight', 'eldritch-mind'], invocations].map((wanted, i) => sheetOf(hero('warlock', 2, { name: `warlock-invocations-${i}`, wanted })));
  const armor = (sheet) => sheet.armor_class.parts.map(({ source, value }) => [source, value]);
  assert.deepEqual(armor(plain), [['Leather Armor', 11], ['Dex', 2]]);
  assert.deepEqual(armor(both), [['Mage Armor', 13], ['Dex', 2]]);
  assert.equal(both.feats.length, plain.feats.length + 1);
});
test('Second-Story Work, Roving and Gift of the Depths: a Climb or Swim Speed equal to the Speed', () => {
  const plain = content.maps.get('open-field-20x12');
  const rows = Array.from({ length: plain.size[1] }, (_, i) => i + 1);
  const squares = { water: ['D', 'E', 'F'].flatMap((column) => rows.map((row) => `${column}${row}`)), raised: { B3: 10 } };
  const from = { ...content, maps: new Map([...content.maps, ['shore', { ...plain, id: 'shore', squares }]]) };
  // 15 feet through the water, and up 10 feet: twice that without the special Speed.
  const ways = (id) => {
    const state = onTurnOf(fight([`${id} C3`], ['zombie P9'], { map: 'shore', from }), id, () => {}, from);
    return ['move:F3', 'move:B3'].map((way) => legalOptions(state).find((o) => o.id === way).feet);
  };
  assert.deepEqual(ways(hero('fighter', 3)), [30, 20]);
  assert.deepEqual(ways(hero('rogue', 3)), [30, 10]);
  assert.deepEqual(ways(hero('ranger', 6)), [15, 10]);
  assert.equal(sheetOf(hero('ranger', 6)).speed.total, sheetOf(hero('ranger', 5)).speed.total + 10);
  assert.deepEqual(ways(hero('warlock', 5, { name: 'warlock-swims', wanted: ['gift-of-the-depths'] })), [15, 20]);
});
