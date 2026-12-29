// The Spellwise, Allen's own Fighter subclass, from the text as revised on 29 December 2026. Every
// feature is tested, also where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readableLog } from '../../src/log/readable.js';
import { applyOption, createFight, legalOptions, viewOf } from '../../src/rules/fight.js';
import { content } from './arena.js';
import { caster } from './casters.js';
import { duel, get, hp, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const SCORES = { str: 15, int: 14, con: 13, dex: 12, wis: 10, cha: 8 };
const wise = (level) => hero('fighter', level, { wanted: ['spellwise', 'greatsword', 'defense'], background: 'soldier', bonus: { str: 2, con: 1 }, scores: SCORES, name: `wise-${level}` });
const SPELLS = ['fire-bolt', 'fireball', 'hold-person', 'shield', 'magic-missile', 'haste', 'counterspell', 'web'];
content.characters.set('wizard', caster('Wizard', 'wizard', 9, SPELLS));
content.characters.set('cleric', caster('Cleric', 'cleric', 9, ['hold-person', 'bless', 'shield-of-faith', 'guiding-bolt']));

const STUDY = 'feature:fighter:study-opponent';
const SWORD = 'attack:Greatsword:';
const TECHNIQUE = 'use Spellwise Techniques';
const REACTION = 'use Reaction';
const WARNED = 'use Forewarning';
/** A hit for 6 and Strength, whatever Savage Attacker rolls again. */
const HIT = [[20, 15], [6, 3], [6, 3], [6, 3], [6, 3]];
const MISS = [[20, 1]];
const ids = (state) => legalOptions(state).map(({ id }) => id);
const studied = (by, ...on) => on.map((id) => ({ kind: 'studied', label: 'Study Opponent', by, on: id, ends: null, damage: null }));
/** Whom it has studied when the fight is there. */
const knowing = (me, ...on) => ({ change: (copy) => copy.encounter.marks.push(...studied(me, ...on)) });
const studies = (state, by) => state.encounter.marks.filter((m) => m.kind === 'studied' && m.by === by).map(({ on }) => on);
const int = (state, id) => viewOf(state, id).modifiers.int;
const str = (state, id) => viewOf(state, id).modifiers.str;
const slots = (state, id, level) => sheet(state, id).play.spell_slots.find((x) => x.level === level).spent;
const uses = (state, id) => left(state, id, 'interrupting-strike');
const asks = (done, text) => done.asked.filter((x) => x.includes(text));
const withoutShield = { Shield: 'decline' };

test('its features come at levels 3, 7, 10, 15 and 18', () => {
  const at = { arcane_education: 3, spellwise_techniques: 3, forewarning: 7, interrupting_strike: 10, unraveling_technique: 15, complete_mastery: 18 };
  for (const level of [3, 6, 7, 9, 10, 14, 15, 17, 18, 20]) {
    const me = wise(level);
    const { rules } = sheet(duel([`${me} C3`], ['ogre D3']), me);
    for (const [rule, from] of Object.entries(at)) assert.equal(rules.includes(rule), level >= from, `${rule} at ${level}`);
  }
});

test('Arcane Education: proficiency and Expertise in Arcana', () => {
  const me = wise(5);
  const state = duel([`${me} C3`], ['ogre D3']);
  const arcana = sheet(state, me).skills.find(({ skill }) => skill === 'arcana');
  assert.equal(arcana.expertise, true);
  assert.equal(arcana.modifier, int(state, me) + 2 * viewOf(state, me).proficiency_bonus);
});

test('Study Opponent: a Bonus Action within 60 feet, one at a time, however far it goes', () => {
  const me = wise(3);
  const before = duel([`${me} C3`], ['ogre D3', 'guard O3', 'bandit P3']);
  assert.ok(ids(before).includes(`${STUDY}:ogre`) && ids(before).includes(`${STUDY}:guard`), '60 feet');
  assert.ok(!ids(before).includes(`${STUDY}:bandit`), '65 feet');
  const { state } = take(before, `${STUDY}:ogre`);
  assert.deepEqual(studies(state, me), ['ogre']);
  assert.equal(get(state, me).used.bonus_action, true);
  const next = duel([`${me} C3`], ['ogre D3', 'guard O3'], knowing(me, 'ogre'));
  assert.ok(!ids(next).includes(`${STUDY}:ogre`), 'studied already');
  assert.deepEqual(studies(take(next, `${STUDY}:guard`).state, me), ['guard']);
});

test('Study Opponent ends when the Fighter is Unconscious', () => {
  const me = wise(3);
  const down = duel([`${me} C3`], ['ogre D3'], { turn: 'ogre', change: (copy) => {
    copy.encounter.marks.push(...studied(me, 'ogre'));
    copy.characters[me].state.hp.current = 1;
  } });
  const done = take(down, 'attack:Greatclub:', { dice: [[20, 18], [8, 4], [8, 4]] });
  assert.ok(viewOf(done.state, me).conditions.includes('unconscious'));
  assert.deepEqual(studies(done.state, me), []);
});

test('Study Opponent as a Reaction to a spell within 60 feet, and not once it is studied', () => {
  const me = wise(3);
  const fire = `spell:fire-bolt:${me}`;
  const near = duel([`${me} C3`], ['wizard O3'], { turn: 'wizard' });
  const done = take(near, fire, { dice: MISS, answers: { [REACTION]: 'study' } });
  assert.deepEqual(studies(done.state, me), ['wizard']);
  assert.equal(get(done.state, me).used.reaction, true);
  assert.equal(only(done.events, 'spell-stopped').length, 0);
  assert.equal(asks(done, REACTION).length, 1, 'no second Reaction for that casting');
  const far = duel([`${me} C3`], ['wizard P3'], { turn: 'wizard' });
  assert.equal(asks(take(far, fire, { dice: MISS }), REACTION).length, 0, '65 feet');
  const known = duel([`${me} C3`], ['wizard D3'], { turn: 'wizard', ...knowing(me, 'wizard') });
  assert.equal(asks(take(known, `spell:hold-person:${me}`), REACTION).length, 0, 'below level 7');
  const spent = duel([`${me} C3`], ['wizard O3'], { turn: 'wizard', change: (_, find) => { find(me).used.reaction = true; } });
  assert.equal(asks(take(spent, fire, { dice: MISS }), REACTION).length, 0, 'no Reaction left');
});

/** A hit on a studied enemy with one technique, or several. */
const hits = (level, technique, { foe = 'ogre', dice = HIT, friends = [], also, ...setup } = {}) => {
  const me = wise(level);
  const before = duel([`${me} C3`, ...friends], [`${foe} D3`], { ...knowing(me, foe), ...setup });
  const done = take(before, `${SWORD}${foe}`, { dice, answers: { ...also, ...withoutShield, [TECHNIQUE]: technique } });
  return { me, before, ...done, dealt: lost(before, done, foe) };
};

test('Exploit: a die and Intelligence in damage, once per turn, and only against someone it has studied', () => {
  // The die goes from a d4 to a d6 at level 10 and a d8 at level 18.
  for (const [level, sides] of [[3, 4], [9, 4], [10, 6], [17, 6], [18, 8]]) {
    // With two techniques at level 18, the second one is another.
    const { events, me, before } = hits(level, 'exploit', { also: { 'Yes, with Exploit': 'exploit', 'Yes, with Anticipate': 'anticipate' } });
    const [, extra] = only(events, 'damage')[0].parts;
    assert.equal(extra.formula, `1d${sides}`, `level ${level}`);
    assert.equal(extra.total, extra.dice[0] + int(before, me));
    assert.equal(extra.type, 'slashing');
  }
  const one = hits(5, 'exploit');
  const again = take(one.state, `${SWORD}ogre`, { dice: HIT, answers: { [TECHNIQUE]: 'exploit' } });
  assert.equal(asks(again, TECHNIQUE).length, 0);
  const stranger = hits(5, 'exploit', { change: () => {} });
  assert.equal(asks(stranger, TECHNIQUE).length, 0);
  const missed = hits(5, 'exploit', { dice: MISS });
  assert.equal(asks(missed, TECHNIQUE).length, 0);
  assert.equal(asks(take(missed.state, `${SWORD}ogre`, { dice: HIT, answers: { [TECHNIQUE]: 'exploit' } }), TECHNIQUE).length, 1, 'a miss uses nothing up');
});

test('the techniques need a weapon', () => {
  const me = wise(5);
  const before = duel([`${me} C3`], ['ogre D3'], knowing(me, 'ogre'));
  assert.equal(asks(take(before, 'attack:Unarmed Strike:ogre', { dice: [[20, 15]] }), TECHNIQUE).length, 0);
});

test('Anticipate: +2 AC against that creature alone, with attacks and spells, until its next turn', () => {
  const { me, state, before } = hits(5, 'anticipate', { foe: 'wizard' });
  const ac = viewOf(before, me).armor_class;
  assert.equal(viewOf(state, me).armor_class, ac);
  const theirs = take(state, 'end-turn').state;
  const [bolt] = only(take(theirs, `spell:fire-bolt:${me}`, { dice: MISS }).events, 'attack');
  assert.equal(bolt.ac, ac + 2);
  const [blow] = only(take(theirs, `attack:Dagger:${me}`, { dice: MISS }).events, 'attack');
  assert.equal(blow.ac, ac + 2);
  assert.ok(!take(theirs, 'end-turn').state.encounter.marks.some(({ kind }) => kind === 'anticipated'));
  const two = duel([`${me} C3`], ['ogre D3', 'guard C4'], { turn: 'guard', change: (copy) => {
    copy.encounter.marks.push({ kind: 'anticipated', label: 'Anticipate', by: me, on: 'ogre', ends: null, damage: null });
  } });
  assert.equal(only(take(two, `attack:Spear:${me}`, { dice: MISS }).events, 'attack')[0].ac, ac);
});

test('Disrupt: Disadvantage on the save for this very attack, and on no save after it', () => {
  const change = (copy) => {
    copy.encounter.marks.push(...studied(wise(5), 'wizard'));
    copy.characters.wizard.state.concentration = 'Haste';
  };
  const done = hits(5, 'disrupt', { foe: 'wizard', change, dice: [...HIT, [20, 19], [20, 18]] });
  const [first] = only(done.events, 'save');
  assert.equal(first.cause, 'Concentration');
  assert.equal(first.mode, 'disadvantage');
  assert.equal(first.dice.length, 2);
  // The higher of 10 and half the damage, and its Intelligence modifier on top.
  assert.equal(first.dc, 10 + int(done.before, done.me));
  const again = take(done.state, `${SWORD}wizard`, { dice: [...HIT, [20, 19]], answers: withoutShield });
  assert.equal(only(again.events, 'save')[0].mode, undefined);
  assert.equal(only(again.events, 'save')[0].dc, 10);
  assert.equal(only(hits(5, 'exploit', { foe: 'wizard', change, dice: [...HIT, [20, 19]] }).events, 'save')[0].mode, undefined);
});

/** The Wizard, whom the Fighter has studied, casts something on its turn. */
const casting = (level, spell, { foe = 'wizard', at = 'D3', friends = [], answers = {}, dice = [], change: more = () => {}, knows = true, action, ...setup } = {}) => {
  const me = wise(level);
  const before = duel([`${me} C3`, ...friends], [`${foe} ${at}`], { turn: foe, ...setup, change: (copy, find) => {
    if (knows) copy.encounter.marks.push(...studied(me, foe));
    more(copy, find, me);
  } });
  return { me, before, ...take(before, spell, { dice, answers, ...(action ? { change: action } : {}) }) };
};
const HOLD = `spell:hold-person:${wise(10)}`;

test('Interrupting Strike: a hit and a failed save end the spell, and take its slot and a use', () => {
  const done = casting(10, HOLD, { dice: [...HIT, [20, 2]], answers: { [REACTION]: 'strike:Greatsword' } });
  const { me, before, state, events } = done;
  assert.equal(lost(before, state, 'wizard'), 6 + str(before, me));
  const [save] = only(events, 'save');
  const { proficiency_bonus: bonus } = viewOf(before, me);
  assert.deepEqual([save.ability, save.dc, save.success], ['con', 8 + bonus + int(before, me), false]);
  assert.equal(only(events, 'spell-stopped').length, 1);
  assert.equal(asks(done, TECHNIQUE).length, 1, 'a technique goes with it, on another turn too');
  assert.equal(only(events, 'damage')[0].who, me);
  assert.ok(!viewOf(state, me).conditions.includes('paralyzed'));
  assert.equal(slots(state, 'wizard', 2), 1);
  assert.equal(uses(state, me), uses(before, me) - 1);
  assert.equal(get(state, me).used.reaction, true);
});

test('Interrupting Strike: a miss or a save made lets the spell go on, and takes no use', () => {
  for (const [dice, saves] of [[[...MISS, [20, 2]], 1], [[...HIT, [20, 20], [20, 2]], 2]]) {
    const { me, before, state, events } = casting(10, HOLD, { dice, answers: { [REACTION]: 'strike:Greatsword' } });
    assert.equal(only(events, 'save').length, saves);
    assert.equal(only(events, 'save').at(-1).cause, 'Hold Person');
    assert.ok(viewOf(state, me).conditions.includes('paralyzed'));
    assert.equal(uses(state, me), uses(before, me));
    assert.equal(slots(state, 'wizard', 2), 1);
  }
});

test('Interrupting Strike: a caster that drops can not go on, and that takes no use', () => {
  const { me, before, state, events } = casting(10, HOLD, {
    dice: HIT, answers: { [REACTION]: 'strike:Greatsword' }, change: (copy) => { copy.characters.wizard.state.hp.current = 3; },
  });
  assert.equal(only(events, 'save').length, 0);
  assert.equal(hp(state, 'wizard'), 0);
  assert.ok(!viewOf(state, me).conditions.includes('paralyzed'));
  assert.equal(uses(state, me), uses(before, me));
});

test('Interrupting Strike: not out of reach, nor without a use, nor against someone it has not studied', () => {
  const strikes = (done) => asks(done, 'strike:').length;
  assert.equal(strikes(casting(10, HOLD)), 1);
  assert.equal(strikes(casting(10, HOLD, { at: 'F3' })), 0);
  assert.equal(strikes(casting(10, HOLD, { knows: false })), 0);
  assert.equal(strikes(casting(10, HOLD, { change: (copy, _, me) => { copy.characters[me].state.uses_spent['fighter:interrupting-strike'] = 5; } })), 0);
  assert.equal(strikes(casting(9, `spell:hold-person:${wise(9)}`)), 0, 'below level 10');
});

test('Interrupting Strike can be tried on any spell, and stops only an arcane one', () => {
  // A Cleric's is divine: the attack lands, and then the spell goes on without a word about why.
  const cleric = casting(10, HOLD, { foe: 'cleric', dice: [...HIT, [20, 2]], answers: { [REACTION]: 'strike:Greatsword' } });
  assert.ok(lost(cleric.before, cleric.state, 'cleric') > 0);
  assert.deepEqual(only(cleric.events, 'save').map(({ cause }) => cause), ['Hold Person']);
  assert.equal(only(cleric.events, 'spell-stopped').length, 0);
  assert.equal(uses(cleric.state, cleric.me), uses(cleric.before, cleric.me));
  // A monster's go by the ability it casts them with, unless a setting says otherwise.
  const saves = (foe, changes) => {
    const me = wise(10);
    const before = duel([`${me} C3`], [`${foe} D3`], { turn: foe, changes, ...knowing(me, foe) });
    const spell = legalOptions(before).find(({ id, action }) => id.startsWith('spell:') && action.type === 'cast' && !action.bonus_action);
    const done = take(before, spell, { dice: [[20, 19], [6, 3], [6, 3], [6, 3], [6, 3]], answers: { 'Use Shield': 'decline', [REACTION]: 'strike:Greatsword' } });
    return only(done.events, 'save').some(({ cause }) => cause === 'Interrupting Strike');
  };
  assert.equal(saves('mage'), true, 'Intelligence');
  assert.equal(saves('priest'), false, 'Wisdom');
  assert.equal(saves('mage', { 'spellwise.notArcane': 'mage' }), false);
  assert.equal(saves('priest', { 'spellwise.arcane': 'priest' }), true);
});

test('innate magic of a species is not arcane, and the magic of an Eldritch Knight is', () => {
  const saves = (foe, spell) => {
    const done = casting(10, spell, { foe, dice: HIT, answers: { [REACTION]: 'strike:Greatsword' } });
    assert.equal(asks(done, 'strike:').length, 1, foe);
    return only(done.events, 'save').some(({ cause }) => cause === 'Interrupting Strike');
  };
  const drow = hero('fighter', 3, { species: 'elf', wanted: ['drow', 'champion'], name: 'drow-3' });
  assert.equal(saves(drow, 'spell:dancing-lights'), false);
  const knight = hero('fighter', 3, { wanted: ['eldritch-knight', 'magic-missile', 'burning-hands', 'fire-bolt'], name: 'knight-3' });
  assert.equal(saves(knight, 'spell:'), true);
});

test('Interrupting Strike can stop a Shield in the middle of its own attack', () => {
  const me = wise(10);
  const before = duel([`${me} C3`], ['wizard D3'], knowing(me, 'wizard'));
  const done = take(before, `${SWORD}wizard`, { dice: [[20, 15], ...HIT, [20, 2]], answers: { 'Use Shield': 'use', [REACTION]: 'strike:Greatsword' } });
  const attacks = only(done.events, 'attack');
  assert.equal(attacks.length, 2);
  assert.ok(attacks.every(({ hit }) => hit));
  assert.ok(attacks.every(({ ac }) => ac === viewOf(before, 'wizard').armor_class));
  assert.equal(slots(done.state, 'wizard', 1), 1);
  assert.equal(viewOf(done.state, 'wizard').armor_class, viewOf(before, 'wizard').armor_class);
});

test('a caster struck down over its Shield is not hit once more by the attack it answered', () => {
  const me = wise(10);
  const { change } = knowing(me, 'mage');
  const before = duel([`${me} C3`], ['mage D3', 'guard H3'], { change: (copy, find) => { change(copy); find('mage').hp = 3; } });
  const done = take(before, `${SWORD}mage`, { dice: [[20, 11], ...HIT], answers: { 'Use Shield': 'use', [REACTION]: 'strike:Greatsword' } });
  assert.equal(get(done.state, 'mage').defeated, true);
  assert.equal(only(done.events, 'damage').length, 1);
  assert.deepEqual(only(done.events, 'attack').map(({ hit, late }) => [hit, late]), [[true, undefined], [false, true]]);
  assert.equal(uses(done.state, me), uses(before, me));
});

test('Forewarning: Brace gives Advantage on the first save against that spell', () => {
  const friends = ['cleric E9'];
  const spell = 'spell:hold-person:cleric';
  const done = casting(7, spell, { friends, dice: [[20, 3], [20, 19]], answers: { [REACTION]: 'warn:cleric', [WARNED]: 'brace' } });
  const [save] = only(done.events, 'save');
  assert.deepEqual([save.who, save.mode, save.dice.length], ['cleric', 'advantage', 2]);
  assert.equal(get(done.state, done.me).used.reaction, true);
  assert.equal(get(done.state, 'cleric').used.reaction, false);
  assert.equal(only(casting(7, spell, { friends }).events, 'save')[0].mode, undefined);
  assert.equal(asks(casting(6, spell, { friends }), 'warn:').length, 0, 'below level 7');
  assert.equal(asks(casting(7, spell, { friends: ['cleric J3'] }), 'warn:').length, 0, '35 feet');
  assert.equal(asks(casting(7, spell, { friends, knows: false }), 'warn:').length, 0, 'not studied');
});

/** A Fireball in the middle of the field, with a friend at its edge. */
const fireball = (who, how = {}) => casting(7, 'spell:fireball', {
  at: 'O3', friends: [`cleric ${who}`], action: { area: { point: { x: 5, y: 3 } }, targets: [] }, map: 'open-field-20x12', ...how,
});

test('Forewarning: Evade takes a friend out of an area, with its own Reaction', () => {
  const stays = fireball('F6');
  assert.ok(only(stays.events, 'save').some(({ who }) => who === 'cleric'));
  const done = fireball('F6', { answers: { [REACTION]: 'warn:cleric', [WARNED]: 'use:out:' } });
  assert.equal(hp(done.state, 'cleric'), hp(done.before, 'cleric'));
  assert.ok(!only(done.events, 'save').some(({ who }) => who === 'cleric'));
  assert.equal(get(done.state, 'cleric').used.reaction, true);
  const [move] = only(done.events, 'move').filter(({ who }) => who === 'cleric');
  assert.equal(move.cause, 'Evade');
  assert.equal(only(done.events, 'reaction').filter(({ who }) => who === 'wizard').length, 0);
  // The others are still in it, and the slot is gone.
  assert.ok(only(done.events, 'save').some(({ who }) => who === done.me));
  assert.equal(slots(done.state, 'wizard', 3), 1);
});

test('Forewarning: Evade goes half its Speed at most, and needs a Reaction and a free way', () => {
  const places = (how) => fireball('F6', { answers: { [REACTION]: 'warn:cleric' }, ...how }).asked
    .filter((x) => x.includes(WARNED)).flatMap((x) => [...x.matchAll(/use:(?:out|to):(\d+),(\d+)/g)].map(([, x2, y]) => [Number(x2), Number(y)]));
  const free = places();
  assert.ok(free.length > 0);
  assert.ok(free.every(([x, y]) => Math.max(Math.abs(x - 5), Math.abs(y - 5)) <= 3), '15 of its 30 feet');
  assert.equal(places({ change: (_, find) => { find('cleric').used.reaction = true; } }).length, 0);
  assert.equal(places({ change: (copy) => { copy.characters.cleric.state.conditions = ['restrained']; } }).length, 0);
});

test('Forewarning: whoever gets out of range of a spell is safe, and the spell is spent', () => {
  // Hold Person reaches 60 feet: from O3 to C5 that is all of it.
  const done = casting(7, 'spell:hold-person:cleric', { at: 'O3', friends: ['cleric C5'], answers: { [REACTION]: 'warn:cleric', [WARNED]: 'use:out:' } });
  assert.equal(only(done.events, 'save').length, 0);
  assert.equal(slots(done.state, 'wizard', 2), 1);
});

/** Something that lasts on the ogre, whom the Fighter has studied. */
const lasting = (level, label, modifier, known = true) => ({ change: (copy) => {
  if (known) copy.encounter.marks.push(...studied(wise(level), 'ogre'));
  copy.encounter.marks.push({ kind: 'modifier', label, by: 'ogre', on: 'ogre', ends: { at: 'end', of: 'ogre', count: 9, skip_current: false }, damage: null, modifier: { rolls: [], ac: 0, ...modifier } });
} });

test('Unhindered Strikes: the weapon goes through Resistance, but not its technique, from level 15', () => {
  const dealt = (level, known) => hits(level, 'decline', lasting(level, 'Stoneskin', { resistances: ['slashing'] }, known));
  const full = 6 + str(dealt(15).before, wise(15));
  assert.equal(dealt(15).dealt, full);
  assert.equal(dealt(14).dealt, Math.floor(full / 2));
  assert.equal(dealt(15, false).dealt, Math.floor(full / 2), 'not studied');
});

test('Unhindered Strikes: every attack ignores the AC that spells add, and nothing else', () => {
  const ac = (level, label, more, known) => only(hits(level, 'decline', { ...lasting(level, label, more, known), dice: MISS }).events, 'attack')[0].ac;
  const plain = ac(15, 'Bless', {});
  assert.equal(ac(15, 'Shield of Faith', { ac: 2 }), plain);
  assert.equal(ac(14, 'Shield of Faith', { ac: 2 }), plain + 2);
  assert.equal(ac(15, 'Shield of Faith', { ac: 2 }, false), plain + 2, 'not studied');
  assert.equal(ac(15, 'Something else', { ac: 2 }), plain + 2, 'not from a spell');
});

test('Unhindered Strikes: a Shield in response makes no difference, for all the attacks that follow', () => {
  const me = wise(15);
  const before = duel([`${me} C3`], ['wizard D3'], knowing(me, 'wizard'));
  const { armor_class: ac } = viewOf(before, 'wizard');
  // The roll that would only just hit without the Shield.
  const roll = Math.max(2, ac - viewOf(before, me).attacks.find(({ name }) => name === 'Greatsword').attack_bonus);
  const dice = [[20, roll], ...HIT.slice(1)];
  const first = take(before, `${SWORD}wizard`, { dice, answers: { 'Use Shield': 'use' } });
  assert.equal(only(first.events, 'attack')[0].hit, true);
  assert.equal(viewOf(first.state, 'wizard').armor_class, ac + 5, 'the spell is there');
  assert.equal(only(take(first.state, `${SWORD}wizard`, { dice }).events, 'attack')[0].hit, true);
});

test('Expose: Advantage for the next two attack rolls of its friends, and not its own', () => {
  const { state } = hits(15, 'expose', { friends: ['guard D2', 'cleric D8'] });
  const left2 = (x) => x.encounter.marks.filter(({ label }) => label === 'Expose').length;
  const own = take(state, `${SWORD}ogre`, { dice: MISS });
  assert.equal(only(own.events, 'attack')[0].mode, undefined);
  assert.equal(left2(own.state), 2);
  const guard = take(take(own.state, 'end-turn').state, 'attack:Spear:ogre', { dice: [[20, 2], [20, 3]] });
  assert.equal(only(guard.events, 'attack')[0].mode, 'advantage');
  assert.equal(left2(guard.state), 1);
  // A spell attack counts too.
  const bolt = take(take(guard.state, 'end-turn').state, 'spell:guiding-bolt:ogre', { dice: [[20, 2], [20, 3]] });
  assert.equal(only(bolt.events, 'attack')[0].mode, 'advantage');
  assert.equal(left2(bolt.state), 0);
  assert.ok(!asks(hits(14, 'exploit'), TECHNIQUE)[0].includes('expose'));
});

test('Stagger: no Reactions until the start of its next turn', () => {
  const me = wise(15);
  const { state } = hits(15, 'stagger', { foe: 'wizard' });
  const next = take(state, `${SWORD}wizard`, { dice: HIT, answers: { 'Use Shield': 'use' } });
  assert.equal(asks(next, 'Use Shield').length, 0);
  assert.ok(asks(take(hits(15, 'exploit', { foe: 'wizard' }).state, `${SWORD}wizard`, { dice: HIT }), 'Use Shield').length > 0);
  let later = take(state, 'end-turn').state;
  assert.ok(later.encounter.marks.some(({ label }) => label === 'Stagger'), 'through its own turn');
  later = take(later, 'end-turn').state;
  assert.equal(later.encounter.combatants[later.encounter.combatants.findIndex(({ id }) => id === me)].id, me);
  assert.ok(!later.encounter.marks.some(({ label }) => label === 'Stagger'));
  assert.ok(!asks(hits(14, 'exploit'), TECHNIQUE)[0].includes('stagger'));
});

test('Complete Mastery: two opponents, and it chooses whom to stop studying for a third', () => {
  const me = wise(18);
  const before = duel([`${me} C3`], ['ogre D3', 'bandit C4', 'guard D2'], knowing(me, 'ogre'));
  const two = take(before, `${STUDY}:bandit`);
  assert.deepEqual(studies(two.state, me), ['ogre', 'bandit']);
  const third = duel([`${me} C3`], ['ogre D3', 'bandit C4', 'guard D2'], knowing(me, 'ogre', 'bandit'));
  assert.deepEqual(studies(take(third, `${STUDY}:guard`, { answers: { 'Stop studying': 'bandit' } }).state, me), ['ogre', 'guard']);
});

test('Complete Mastery: two different techniques on one attack, once per turn', () => {
  const me = wise(18);
  const before = duel([`${me} C3`], ['ogre D3'], knowing(me, 'ogre'));
  const done = take(before, `${SWORD}ogre`, { dice: HIT, answers: { 'use:exploit': 'use:exploit', 'use:anticipate': 'use:anticipate' } });
  const asked = asks(done, TECHNIQUE);
  assert.equal(asked.length, 2);
  assert.ok(!asked[1].includes('use:exploit'));
  assert.equal(only(done.events, 'damage')[0].parts.length, 2);
  assert.ok(done.state.encounter.marks.some(({ kind }) => kind === 'anticipated'));
  assert.equal(asks(take(done.state, `${SWORD}ogre`, { dice: HIT }), TECHNIQUE).length, 0);
});

/** The questions that a new fight begins with. */
const begins = (level, enemies, answer) => {
  const me = wise(level);
  const members = (list) => list.map((text) => ({ use: text.split(' ')[0], at: text.split(' ')[1] }));
  let state = createFight({ id: 'test', map: 'open-field-20x12', sides: [{ name: 'left', members: members([`${me} C3`]) }, { name: 'right', members: members(enemies) }] }, content, 1);
  const asked = [];
  const events = [...state.opening];
  while (state.encounter.pending?.about?.feature === 'Study Opponent') {
    const ways = legalOptions(state);
    asked.push(ways.map(({ id }) => id));
    const done = applyOption(state, ways.find(({ id }) => id === answer[asked.length - 1]) ?? ways.at(-1));
    events.push(...done.events);
    ({ state } = done);
  }
  return { asked, log: readableLog(events), studies: studies(state, me), bonus: get(state, me).used.bonus_action, reaction: get(state, me).used.reaction };
};

test('Study Opponent when it rolls Initiative: free, one that it sees within 60 feet, and two at level 18', () => {
  const foes = ['ogre D3', 'guard O3', 'bandit P3'];
  const one = begins(3, foes, ['use:guard']);
  assert.deepEqual(one.asked, [['use:ogre', 'use:guard', 'decline']]);
  assert.deepEqual([one.studies, one.bonus, one.reaction], [['guard'], false, false]);
  assert.match(one.log, /^- Study Opponent: .+ studies Guard\.$/m);
  assert.deepEqual(begins(3, foes, []).studies, []);
  assert.deepEqual(begins(17, foes, ['use:ogre', 'use:guard']).studies, ['ogre']);
  assert.deepEqual(begins(18, foes, ['use:ogre', 'use:guard']).studies, ['ogre', 'guard']);
});

test('Guard: +2 AC for a friend against one attack, before the roll', () => {
  const me = wise(7);
  const attacks = (setup, answers = { 'use Guard': 'guard' }, at = 'E2', wanted = 'attack:Greatclub:guard') => {
    const before = duel([`${me} C3`, `guard ${at}`], ['ogre D3'], { turn: 'ogre', ...knowing(me, 'ogre'), ...setup });
    return { before, ...take(before, wanted, { dice: MISS, answers }) };
  };
  const plain = attacks({}, {});
  const done = attacks({});
  assert.equal(only(done.events, 'attack')[0].ac, only(plain.events, 'attack')[0].ac + 2);
  assert.equal(get(done.state, me).used.reaction, true);
  assert.equal(get(done.state, 'guard').used.reaction, false);
  assert.ok(done.events.findIndex(({ type }) => type === 'answer') < done.events.findIndex(({ type }) => type === 'attack'));
  assert.equal(viewOf(done.state, 'guard').armor_class, viewOf(done.before, 'guard').armor_class);
  const asked = (setup, ...rest) => asks(attacks(setup, ...rest), 'use Guard').length;
  assert.equal(asked({}), 1);
  assert.equal(asked({}, {}, 'E2', `attack:Greatclub:${me}`), 0, 'not for itself');
  assert.equal(asked({ change: () => {} }), 0, 'not studied');
  assert.equal(asked({ change: (copy, find) => { knowing(me, 'ogre').change(copy); find(me).used.reaction = true; } }), 0);
});

test('Guard works against a spell attack too', () => {
  const bolt = (answers) => only(casting(7, 'spell:fire-bolt:cleric', { friends: ['cleric E9'], dice: MISS, answers }).events, 'attack')[0].ac;
  assert.equal(bolt({ 'use Guard': 'guard' }), bolt({}) + 2);
});

test('Brace against a breath weapon, but not against the save that comes with a hit', () => {
  const me = wise(7);
  const breath = (answers, level = 7) => {
    const foe = 'young-red-dragon';
    const before = duel([`${wise(level)} F3`, 'cleric F4'], [`${foe} C3`], { turn: foe, ...knowing(wise(level), foe) });
    const option = legalOptions(before).find(({ action }) => action.type === 'save_action');
    return take(before, option, { answers });
  };
  const modes = (done) => Object.fromEntries(only(done.events, 'save').map(({ who, mode }) => [who, mode]));
  const plain = breath({});
  assert.deepEqual(Object.keys(modes(plain)).sort(), ['cleric', me].sort(), 'both are in it');
  const done = breath({ 'use Forewarning': 'warn:cleric' });
  assert.equal(modes(done).cleric, 'advantage');
  assert.equal(modes(done)[me], undefined);
  assert.equal(get(done.state, me).used.reaction, true);
  assert.ok(!asks(done, 'use Forewarning')[0].includes('brace') && !asks(done, 'use Forewarning')[0].includes('out:'), 'no Evade');
  assert.equal(asks(breath({}, 6), 'use Forewarning').length, 0, 'below level 7');
});

test('Brace against a feature that forces a save, such as Turn Undead', () => {
  const me = wise(7);
  const before = duel([`${me} C3`, 'zombie D4'], ['cleric E3'], { turn: 'cleric', ...knowing(me, 'cleric') });
  const done = take(before, legalOptions(before).find(({ id }) => id.includes('turn-undead')), { answers: { 'use Forewarning': 'warn:zombie' } });
  assert.deepEqual(only(done.events, 'save').map(({ who, mode }) => [who, mode]), [['zombie', 'advantage']]);
});

test('Evade: as many times as its Intelligence modifier, and Brace after that', () => {
  const spend = (n) => (copy) => { copy.characters[wise(7)].state.uses_spent['fighter:evade'] = n; };
  const answers = { [REACTION]: 'warn:cleric' };
  const done = fireball('F6', { answers: { ...answers, [WARNED]: 'use:out:' } });
  assert.equal(left(done.before, done.me, 'evade'), int(done.before, done.me));
  assert.equal(left(done.state, done.me, 'evade'), int(done.before, done.me) - 1);
  const out = asks(fireball('F6', { answers, change: spend(2) }), WARNED)[0];
  assert.ok(out.includes('use:brace') && !out.includes('use:out:') && !out.includes('use:to:'));
  const braced = fireball('F6', { answers: { ...answers, [WARNED]: 'brace' } });
  assert.equal(left(braced.state, braced.me, 'evade'), int(braced.before, braced.me));
});
